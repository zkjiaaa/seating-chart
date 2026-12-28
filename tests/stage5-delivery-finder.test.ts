import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { encode } from "uqr";
import sitemap from "@/app/sitemap";
import type { Guest, SeatingPlan, SeatingTable } from "@/lib/types";
import { auditPlanReadiness, buildEventKitNotice } from "@/lib/seating-utils";
import { buildZipArchive, crc32, MAX_ZIP_BYTES } from "@/lib/zip-writer";
import {
  encodeSeatFinderToken, decodeSeatFinderToken, searchSeatFinderGuests, buildSeatFinderQr, renderQrSignPng,
  MAX_FINDER_DECODED_BYTES, MAX_FINDER_TOKEN_CHARS,
} from "@/lib/seat-finder";

function table(id: string, name = id): SeatingTable {
  return { id, name, capacity: 2, x: 120, y: 150, shape: "round", orientation: "horizontal", sizeLabel: "60" };
}
function guest(name: string, tableId: string | null = "a"): Guest {
  return { id: "id-" + name, name, tableId, seatIndex: null, locked: false,
    group: "", notes: "", needs: [], household: "", avoidIds: [], entree: "standard" };
}
function plan(guests: Guest[], tables = [table("a", "Table 1")]): SeatingPlan {
  return { version: 2, title: "Welcome", subtitle: "Dinner", presetId: "wedding-classic",
    guests, tables, room: { width: 40, depth: 50, unit: "ft" }, landmarks: [], updatedAt: "" };
}

test("readiness handles empty, ready with attention, and warnings alone", () => {
  assert.deepEqual(auditPlanReadiness(plan([])), {
    status: "empty", blockerCount: 0, warningCount: 0, seatedCount: 0, totalGuests: 0,
    specialAttentionCount: 0, issues: [],
  });
  const p = plan([{ ...guest("A"), notes: " ", needs: ["high-chair"] }, { ...guest("B"), notes: "check" }]);
  const ready = auditPlanReadiness(p);
  assert.equal(ready.status, "ready");
  assert.equal(ready.specialAttentionCount, 2);
  assert.deepEqual(ready.issues.map(i => i.severity), ["info"]);
  p.tables.push(table("b"));
  assert.equal(auditPlanReadiness(p).status, "warnings");
});

test("seated guests with empty or whitespace-only names trigger a warning", () => {
  const audit = auditPlanReadiness(plan([guest(""), guest("  ")]));
  assert.equal(audit.status, "warnings");
  assert.equal(audit.warningCount, 1);
  assert.deepEqual(audit.issues.map(i => [i.id, i.severity, i.count]), [["blank-guest-names", "warning", 2]]);
});

test("ZIP card and print guide restrict print shop files according to server cues", () => {
  const enabled = buildEventKitNotice(true);
  assert.match(enabled, /05-place-cards\.pdf includes meal and allergy codes/);
  assert.ok(enabled.includes("Send only 01-seating-poster-*.pdf and 06-table-numbers-5x7.pdf to a print shop"));
  assert.match(enabled, /Turn off server cues and export again/);
  const disabled = buildEventKitNotice(false);
  assert.ok(disabled.includes("send 01-seating-poster-*.pdf, 05-place-cards.pdf (server cues off) and 06-table-numbers-5x7.pdf to a print shop"));
  for (const notice of [enabled, disabled]) {
    assert.match(notice, /Catering Roster and Floor Plan only with organizers and caterers/);
  }
  const modal = readFileSync(new URL("../src/components/ExportStudioModal.tsx", import.meta.url), "utf8");
  assert.match(modal, /const guide = getExportCopy\(snapshot.locale\).printGuide\(\{\s*notice: buildEventKitNotice\(snapshot\.showServerCue, snapshot.locale\)/);
  assert.ok(modal.includes("{buildEventKitNotice(showServerCue, locale)}"));
  assert.ok(modal.includes("const exportLocked = busy || Boolean(zipProgress);"));
  const kit = modal.slice(modal.indexOf("async function downloadKit()"));
  assert.match(kit.slice(0, kit.indexOf("await refreshAuth()")), /setZipProgress\(copy.text\("Checking pass\\u2026"\)\)/);
  assert.equal(modal.match(/<input\s+type="checkbox"\s+checked=\{showServerCue\}\s+disabled=\{exportLocked\}/g)?.length, 2);
});

test("readiness counts issue types, all colliding names, raw overflow and unique conflicted tables", () => {
  const p = plan([
    { ...guest("A"), avoidIds: ["id-B", "id-C"], household: "family" },
    guest("B"), guest("C"), { ...guest("D", "b"), household: " FAMILY " },
    ...Array.from({ length: 6 }, (_, i) => guest("U" + i, i ? "missing" : null)),
  ], [table("a", "Oak"), table("b", " oak "), table("c", " ")]);
  const a = auditPlanReadiness(p);
  assert.equal(a.status, "blockers");
  assert.deepEqual([a.blockerCount, a.warningCount, a.seatedCount, a.totalGuests], [3, 3, 4, 10]);
  assert.deepEqual(a.issues.map(i => [i.id, i.count, i.action]), [
    ["unseated", 6, "auto-seat"], ["conflicts", 1, "auto-fix"], ["over-capacity", 1, "return"],
    ["split-households", 1, "auto-fix"], ["empty-tables", 1, "return"], ["duplicate-table-names", 3, "return"],
  ]);
  assert.equal(a.issues[0].detail, "U0, U1, U2, U3, U4");
  assert.equal(a.issues[1].detail, "Oak");
});

test("dangling assignments do not create phantom conflicts or split households", () => {
  const p = plan([{ ...guest("A"), household: "x" },
    { ...guest("B", "gone"), household: "x", avoidIds: ["id-C"] }, guest("C", "gone")]);
  assert.deepEqual(auditPlanReadiness(p).issues.map(i => i.id), ["unseated"]);
  assert.equal(p.guests[1].tableId, "gone");
});

test("ZIP local, central, EOCD, DOS timestamps and Python extraction", () => {
  const data = Buffer.from("123456789");
  assert.equal(crc32(data), 0xcbf43926);
  const zip = buildZipArchive(["../file.pdf", "\\file.pdf", "...", "客\0人.csv."].map((name, i) =>
    ({ name, data, modifiedAt: new Date(i ? 2200 : 1970, 0, 1, 12, 0, 13) })));
  const b = Buffer.from(zip);
  const end = b.length - 22;
  assert.equal(b.readUInt32LE(end), 0x06054b50);
  assert.equal(b.readUInt16LE(end + 10), 4);
  let central = b.readUInt32LE(end + 16);
  assert.equal(central + b.readUInt32LE(end + 12), end);
  for (let i = 0; i < 4; i++) {
    assert.equal(b.readUInt32LE(central), 0x02014b50);
    const local = b.readUInt32LE(central + 42);
    assert.equal(b.readUInt32LE(local), 0x04034b50);
    assert.equal(b.readUInt16LE(local + 6), 0x800);
    assert.equal(b.readUInt16LE(central + 8), 0x800);
    assert.equal(b.readUInt16LE(local + 8), 0);
    assert.equal(b.readUInt16LE(local + 10) & 31, 6);
    assert.equal(b.readUInt16LE(local + 12) >>> 9, i ? 127 : 0);
    assert.equal(b.readUInt32LE(local + 14), 0xcbf43926);
    central += 46 + b.readUInt16LE(central + 28);
  }
  assert.equal(central, end);
  execFileSync("python3", ["-c", `
import io, sys, zipfile
z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
assert z.namelist() == ["file.pdf", "file-2.pdf", "file", "客人.csv"]
assert z.testzip() is None
assert all(f.compress_type == 0 and z.read(f) == b"123456789" for f in z.infolist())
`], { input: zip });
});

test("ZIP rejects unsafe sizes before copying or computing checksums", () => {
  const entry = { name: "a", data: new Uint8Array() };
  assert.equal(buildZipArchive([]).length, 22);
  assert.ok(buildZipArchive(Array(1000).fill(entry)).length);
  assert.throws(() => buildZipArchive(Array(1001).fill(entry)), RangeError);
  assert.throws(() => buildZipArchive([{ ...entry, name: "客".repeat(22000) }]), RangeError);
  const chunk = new Uint8Array(1024 * 1024);
  assert.throws(() => buildZipArchive(Array(MAX_ZIP_BYTES / chunk.length).fill({ ...entry, data: chunk })), RangeError);
});

const opts = { showTablemates: false };
function raw(value: unknown) {
  return "j." + Buffer.from(JSON.stringify(value)).toString("base64url");
}
function compressed(text: string) {
  return "z." + deflateRawSync(text).toString("base64url");
}
async function withoutStream(key: "CompressionStream" | "DecompressionStream", fn: () => Promise<void>) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key)!;
  Object.defineProperty(globalThis, key, { value: undefined, configurable: true });
  try { await fn(); } finally { Object.defineProperty(globalThis, key, original); }
}

test("Finder raw and deflated JSON contain only allowed tuples with actual slot numbers", async () => {
  const p = plan([
    { ...guest("Zoë"), notes: "secret-note", needs: ["nut-allergy"], entree: "fish",
      avoidIds: ["secret-id"], household: "secret-house", group: "secret-group", seatIndex: 1 },
    { ...guest("René"), locked: true, seatIndex: 1 }, guest("secret-overflow"), guest("secret-unseated", null),
  ]);
  p.landmarks.push({ id: "secret", label: "secret-stage", kind: "stage", x: 10, y: 990, width: 30, height: 90 });
  async function check(compress: boolean) {
    const encoded = await encodeSeatFinderToken(p, { showTablemates: compress });
    assert.ok(encoded.ok);
    assert.equal(encoded.compressed, compress);
    assert.equal(encoded.token.slice(0, 2), compress ? "z." : "j.");
    const bytes = Buffer.from(encoded.token.slice(2), "base64url");
    const json = (compress ? inflateRawSync(bytes) : bytes).toString();
    assert.equal(Buffer.byteLength(json), encoded.payloadBytes);
    assert.deepEqual(JSON.parse(json), { v: 1, t: "Welcome", s: "Dinner", r: [1000, 1250],
      m: Number(compress), tb: [["Table 1", 120, 150, 2]], g: [["Zoë", 0, 1], ["René", 0, 2]] });
    const decoded = await decodeSeatFinderToken(encoded.token);
    assert.ok(decoded.ok);
    assert.equal(decoded.data.showTablemates, compress);
    assert.equal(decoded.data.roomHeight, 1250);
    assert.deepEqual(decoded.data.guests.map(g => g.seatNumber), [1, 2]);
    assert.doesNotMatch(json + JSON.stringify(decoded), /secret|nut-allergy|fish|notes|needs|entree|avoidIds|household|group|landmarks/);
    if (compress) await withoutStream("DecompressionStream", async () => {
      assert.deepEqual(await decodeSeatFinderToken(encoded.token), { ok: false, error: "unsupported-browser" });
    });
  }
  await check(true);
  await withoutStream("CompressionStream", () => check(false));
  assert.deepEqual(await encodeSeatFinderToken(plan([guest("A", "gone")]), opts), { ok: false, reason: "no-seated-guests" });
});

const wire = { v: 1, t: "", s: "", r: [1000, 640], m: 0, tb: [["T", 10, 20, 2]], g: [["A", 0, 1]] };
test("Finder rejects malformed tokens, extra fields and invalid tuple bounds", async () => {
  assert.deepEqual(await decodeSeatFinderToken(""), { ok: false, error: "empty" });
  const bad = [
    { v: 2 }, { notes: "" }, { r: [50, 20] }, { m: true }, { t: "a".repeat(81) },
    { tb: Array(61).fill(wire.tb[0]) }, { g: Array(401).fill(wire.g[0]) },
    ...[1, 25, 2.5].map(n => ({ tb: [["T", 0, 0, n]] })),
    { tb: [["x".repeat(49), 0, 0, 2]] }, { tb: [["T", 1.5, 0, 2]] },
    ...[["A", 1, 1], ["A", -1, 1], ["A", 0, 3], ["A", 0, 0], ["x".repeat(81), 0, 1],
      ["A", 0, 1, "notes"]].map(row => ({ g: [row] })),
  ];
  for (const token of ["a.abc", "j.", "z.abc!", "j.==", "z.AAAA", raw(null),
    ...bad.map(change => raw({ ...wire, ...change }))]) {
    assert.deepEqual(await decodeSeatFinderToken(token), { ok: false, error: "invalid" });
  }
  assert.ok((await decodeSeatFinderToken(raw({ ...wire, g: [["A", 0, null]] }))).ok);
});

test("Finder enforces inclusive decoded and token limits and stops expanding compressed data", async () => {
  assert.equal(MAX_FINDER_DECODED_BYTES, 64000);
  assert.equal(MAX_FINDER_TOKEN_CHARS, 32000);
  const json = JSON.stringify(wire);
  const full = "j." + Buffer.from(json.padEnd(23998)).toString("base64url");
  assert.equal(full.length, 32000);
  assert.ok((await decodeSeatFinderToken(full)).ok);
  assert.ok((await decodeSeatFinderToken(compressed(json.padEnd(64000)))).ok);
  for (const token of [full + "a", compressed(json.padEnd(64001)), compressed("A".repeat(2_000_000))]) {
    assert.deepEqual(await decodeSeatFinderToken(token), { ok: false, error: "too-large" });
  }
  const tables = Array.from({ length: 17 }, (_, i) => ({ ...table(String(i)), capacity: 24 }));
  const p = plan(Array.from({ length: 400 }, (_, i) => ({
    ...guest("界".repeat(80), String(Math.floor(i / 24))), id: String(i),
  })), tables);
  assert.deepEqual(await encodeSeatFinderToken(p, opts), { ok: false, reason: "payload-too-large" });
  p.guests.forEach(g => { g.name = "A".repeat(80); });
  await withoutStream("CompressionStream", async () => {
    assert.deepEqual(await encodeSeatFinderToken(p, opts), { ok: false, reason: "token-too-large" });
  });
  const encoded = await encodeSeatFinderToken(p, opts);
  assert.ok(encoded.ok && (await decodeSeatFinderToken(encoded.token)).ok);
  p.guests.push(guest("extra", "16"));
  assert.deepEqual(await encodeSeatFinderToken(p, opts), { ok: false, reason: "payload-too-large" });
});

test("search ranks exact, first or last prefix, then substring without accents", () => {
  const list = ["Roselia", "Ana Sélina", "Sel", "Sélim Rose"].map(name => ({ name, tableIndex: 0, seatNumber: null }));
  assert.deepEqual(searchSeatFinderGuests(list, " SÉL ").map(g => g.name), ["Sel", "Ana Sélina", "Sélim Rose", "Roselia"]);
  assert.deepEqual(searchSeatFinderGuests(list, " "), []);
});

test("QR shares uqr matrix and four blank modules, measuring full URL in bytes", () => {
  const url = "https://seating.215lab.com/find#f=" + raw(wire);
  const qr = buildSeatFinderQr(url);
  assert.ok(qr.ok);
  assert.deepEqual(qr.matrix, encode(url, { ecc: "L", border: 4 }).data);
  assert.match(qr.svg, /crispEdges/);
  qr.matrix.forEach((row, y) => row.forEach((dark, x) => {
    if (Math.min(x, y, row.length - 1 - x, row.length - 1 - y) < 4) assert.equal(dark, false);
  }));
  assert.equal(buildSeatFinderQr("a".repeat(1400)).density, "normal");
  assert.equal(buildSeatFinderQr("a".repeat(1401)).density, "dense");
  assert.ok(buildSeatFinderQr("a".repeat(2200)).ok);
  assert.deepEqual(buildSeatFinderQr("é".repeat(1101)), {
    ok: false, density: "too-large", matrix: null, svg: null, version: null, urlBytes: 2202,
  });
});

test("all three production bootstrap scripts return before touching analytics on Finder paths", () => {
  const shell = readFileSync("src/components/HtmlShell.tsx", "utf8");
  const scripts = [...shell.matchAll(/<Script id="([^"]+)"[^>]*>\s*\{`([^`]+)`\}/g)];
  assert.deepEqual(scripts.map(m => m[1]), ["ga4-init", "cf-beacon-init", "ms-clarity"]);
  for (const [, , template] of scripts) {
    const script = template.replaceAll("${JSON.stringify(PROD_HOST)}", '"seating.215lab.com"')
      .replace(/\$\{JSON.stringify.*?\)\}/g, '"test"');
    for (const pathname of ["/find", "/find/", "/find/sub", "/find.html", "/zh/find", "/zh/find/", "/zh/find/sub", "/zh/find.html"]) {
      const window = { location: { hostname: "seating.215lab.com", pathname } };
      runInNewContext(script, { window });
      assert.deepEqual(Object.keys(window), ["location"]);
    }
    for (const pathname of ["/", "/zh"]) assert.throws(() => runInNewContext(script, { window: { location: { hostname: "seating.215lab.com", pathname } } }), /document/);
  }
});

test("Finder is static, noindex, excluded from sixteen sitemap entries and opens as a fresh document", () => {
  for (const path of ["src/app/(en)/find/page.tsx", "src/app/zh/find/page.tsx"]) {
    const page = readFileSync(path, "utf8");
    assert.match(page, /force-static/);
    assert.match(page, /robots: \{ index: false, follow: false \}/);
  }
  assert.equal(sitemap().length, 16);
  assert.ok(sitemap().every(e => !e.url.includes("/find")));
  const panel = readFileSync("src/components/GuestSeatFinderPanel.tsx", "utf8");
  assert.match(panel, /<a href=.*target="_blank" rel="noopener noreferrer"/);
  assert.match(panel, /data-clarity-mask="true"/);
  assert.doesNotMatch(panel, /next\/link|trackEvent/);
});

test("stream overflow cancels immediately without waiting for a further chunk", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "DecompressionStream")!;
  let reads = 0;
  let cancelled = false;
  class MockInflater {
    writable = new WritableStream();
    readable = new ReadableStream({
      pull(controller) {
        reads++;
        if (reads > 2) throw new Error("read past limit");
        controller.enqueue(new Uint8Array(reads === 1 ? 64000 : 1));
      },
      cancel() { cancelled = true; },
    }, { highWaterMark: 0 });
  }
  Object.defineProperty(globalThis, "DecompressionStream", { value: MockInflater, configurable: true });
  try {
    assert.deepEqual(await decodeSeatFinderToken("z.YQ"), { ok: false, error: "too-large" });
    assert.equal(reads, 2);
    assert.ok(cancelled);
  } finally {
    Object.defineProperty(globalThis, "DecompressionStream", original);
  }
});

test("PNG sign draws exactly the shared matrix at integer scale with text outside its bounds", async () => {
  const qr = buildSeatFinderQr("https://example.org/find#f=" + raw(wire));
  assert.ok(qr.ok);
  const rects: number[][] = [];
  const baselines: number[] = [];
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({
      fillRect(...rect: number[]) { rects.push(rect); },
      fillText(text: string, x: number, y: number) { baselines.push(y); },
    }),
    toBlob(callback: (blob: Blob) => void, type: string) { callback(new Blob([], { type })); },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => canvas } });
  try {
    const png = await renderQrSignPng(qr, "Title", "Subtitle");
    assert.equal(png.type, "image/png");
    assert.deepEqual([canvas.width, canvas.height], [1200, 1500]);
    assert.deepEqual(rects.shift(), [0, 0, 1200, 1500]);
    const scale = rects[0][2];
    assert.ok(Number.isInteger(scale) && scale > 0);
    const side = qr.matrix.length * scale;
    const left = Math.floor((1200 - side) / 2);
    const top = Math.floor((1500 - side) / 2);
    assert.deepEqual(rects, qr.matrix.flatMap((row, y) => row.flatMap((dark, x) =>
      dark ? [[left + scale * x, top + scale * y, scale, scale]] : [])));
    assert.equal(baselines.length, 3);
    assert.ok(baselines.every(y => y < top || y > top + side));
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test('Finder v3 carries fixed geometry tuples and explicit zero',async()=>{
 const p=plan([guest('A')]);p.tables[0].rotation=0;
 const result=await encodeSeatFinderToken(p,{...opts,includeTableGeometry:true});assert.ok(result.ok);
 const bytes=Buffer.from(result.token.slice(2),'base64url');const w=JSON.parse((result.compressed?inflateRawSync(bytes):bytes).toString());
 assert.equal(w.v,3);assert.equal(w.tb[0].length,8);assert.equal(w.tb[0][7],0);assert.ok(!('lm'in w));
 const decoded=await decodeSeatFinderToken(result.token);assert.ok(decoded.ok);assert.equal(decoded.data.tables[0].shape,'round');
 for(const row of [w.tb[0].slice(0,7),[...w.tb[0],0],[...w.tb[0].slice(0,7),360]])assert.deepEqual(await decodeSeatFinderToken(raw({...w,tb:[row]})),{ok:false,error:'invalid'});
});
test('frozen historical v1 and v2 strings remain readable',async()=>{
 for(const token of ['j.eyJ2IjoxLCJ0IjoiIiwicyI6IiIsInIiOlsxMDAwLDY0MF0sIm0iOjAsInRiIjpbWyJUIiwxMCwyMCwyXV0sImciOltbIkEiLDAsMV1dfQ','j.eyJ2IjoyLCJ0IjoiIiwicyI6IiIsInIiOlsxMDAwLDY0MF0sIm0iOjAsInRiIjpbWyJUIiwxMCwyMCwyXV0sImciOltbIkEiLDAsMV1dLCJsbSI6W1siUyIsMCwwLDgwLDM2XV19'])assert.ok((await decodeSeatFinderToken(token)).ok);
});
test('v3 QR budget falls back without exposing hidden landmarks and rejects oversized fallback',async()=>{
 await withoutStream('CompressionStream',async()=>{
 const p=plan(Array.from({length:20},(_,i)=>guest('A'+i,String(i))),Array.from({length:20},(_,i)=>table(String(i),'Table '+i)));
 p.landmarks=[{id:'stage',label:'Stage',kind:'stage',x:0,y:0,width:80,height:36}];
 const old=await encodeSeatFinderToken(p,opts);assert.ok(old.ok);
 const origin='https://example.org/'+ 'x'.repeat(2200-Buffer.byteLength('https://example.org//find#f='+old.token));
 const result=await encodeSeatFinderToken(p,{...opts,origin,includeTableGeometry:true});assert.ok(result.ok);assert.equal(result.token,old.token);
 const decoded=await decodeSeatFinderToken(result.token);assert.ok(decoded.ok);assert.equal(decoded.data.landmarks,undefined);
 assert.deepEqual(await encodeSeatFinderToken(p,{...opts,origin:origin+'x',includeTableGeometry:true}),{ok:false,reason:'payload-too-large'});
 const visible=await encodeSeatFinderToken(p,{...opts,showLandmarks:true});assert.ok(visible.ok);
 const origin2='https://example.org/'+ 'x'.repeat(2200-Buffer.byteLength('https://example.org//find#f='+visible.token));
 const fallback=await encodeSeatFinderToken(p,{...opts,showLandmarks:true,origin:origin2,includeTableGeometry:true});assert.ok(fallback.ok);assert.equal(fallback.token,visible.token);
 });
});
