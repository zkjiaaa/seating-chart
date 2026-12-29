import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost, onRequestGet, onRequestDelete, onRequestOptions } from "../functions/api/mcp";
import type { Context } from "../functions/_shared/types";
import { decodeSeatFinderToken } from "../src/lib/seat-finder";
import { decodePlanFromShareToken } from "../src/lib/seating-utils";
const modern = "2026-07-28";
function context(request: Request) { return { request } as Context; }
function post(body: unknown, headers: Record<string, string> = {}) { return onRequestPost(context(new Request("https://seating.215lab.com/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }))); }
function rpc(method: string, params: unknown = {}, headers: Record<string, string> = {}) { return post({ jsonrpc: "2.0", id: 1, method, params }, headers); }
function modernRpc(method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) { return rpc(method, { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": modern } }, { "MCP-Protocol-Version": modern, "Mcp-Method": method, ...(method === "tools/call" ? { "Mcp-Name": params.name as string } : {}), ...headers }); }
async function call(name: string, args: unknown) { return (await (await rpc("tools/call", { name, arguments: args })).json()).result; }
test("HTTP methods, CORS, origin security and bounded JSON", async () => {
  for (const [handler, method, status] of [[onRequestOptions, "OPTIONS", 204], [onRequestGet, "GET", 405], [onRequestDelete, "DELETE", 405]] as const) {
    const r = handler(context(new Request("https://example.com", { method })));
    assert.equal(r.status, status); assert.equal(r.headers.get("access-control-allow-origin"), "*"); assert.equal(r.headers.get("cache-control"), "no-store"); assert.equal(r.headers.get("access-control-allow-credentials"), null);
    if (status === 405) assert.equal(r.headers.get("allow"), "POST, OPTIONS");
    for (const origin of ["null", "http://evil.example", "bad", "https://claude.ai/", "https://claude.ai/path"]) assert.equal(handler(context(new Request("https://example.com", { method, headers: { Origin: origin } }))).status, 403);
  }
  for (const Origin of ["null", "http://evil.example", "bad"]) { const r = await rpc("ping", {}, { Origin }); assert.equal(r.status, 403); assert.equal(r.headers.get("access-control-allow-origin"), null); }
  for (const Origin of ["https://claude.ai", "http://localhost:3000", "http://127.0.0.1", "http://[::1]:3000"]) assert.equal((await rpc("ping", {}, { Origin })).status, 200);
  assert.equal((await rpc("ping", {}, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await post("x".repeat(262145))).status, 413);
  for (const body of ["{", "", " "]) { const r = await onRequestPost(context(new Request("https://example.com", { method: "POST", headers: { "Content-Type": "application/json" }, body }))); assert.equal(r.status, 400); assert.equal((await r.json()).error.code, -32700); }
});
test("modern discovery, listing, calls and header consistency", async () => {
  const d = await modernRpc("server/discover"); assert.equal(d.status, 200); assert.equal(d.headers.get("mcp-protocol-version"), modern); const discovery = (await d.json()).result; assert.equal(discovery.resultType, "complete"); assert.equal(discovery.supportedVersions.length, 5); assert.equal(discovery.ttlMs, 3600000);
  const list = (await (await modernRpc("tools/list")).json()).result; assert.equal(list.resultType, "complete"); assert.equal(list.ttlMs, 300000); assert.equal(list.cacheScope, "public"); assert.equal(list.tools.length, 3);
  for (const tool of list.tools) { assert.equal(tool.inputSchema.additionalProperties, false); assert.equal(tool.annotations.readOnlyHint, true); assert.equal(JSON.stringify(tool).includes("x-mcp-header"), false); }
  const params = { name: "create_qr_seat_finder", arguments: { title: "Party", tables: [{ name: "One", guests: ["A"] }] } };
  const encoded = "=?base64?" + Buffer.from(params.name).toString("base64") + "?=";
  assert.equal((await (await modernRpc("tools/call", params, { "Mcp-Name": encoded })).json()).result.isError, false);
  for (const headers of ([{ "Mcp-Method": "wrong" }, { "Mcp-Method": "" }, { "Mcp-Name": "" }, { "Mcp-Name": "=?base64?/w==?=" }, { "Mcp-Name": "=?base64?Y?=" }] as Record<string, string>[])) { const r = await modernRpc("tools/call", params, headers); assert.equal(r.status, 400); assert.equal((await r.json()).error.code, -32020); }
  assert.equal((await rpc("ping", {}, { "MCP-Protocol-Version": modern, "Mcp-Method": "ping" })).status, 400);
  assert.equal((await rpc("ping", { _meta: { "io.modelcontextprotocol/protocolVersion": modern } })).status, 400);
  const unsupported = await rpc("ping", {}, { "MCP-Protocol-Version": "2099-01-01" }); assert.equal(unsupported.status, 400); const e = (await unsupported.json()).error; assert.equal(e.code, -32022); assert.equal(e.data.supported.length, 5);
  const unknown = await modernRpc("unknown"); assert.equal(unknown.status, 404); assert.equal((await unknown.json()).error.code, -32601);
});
test("legacy versions, notifications, batches and JSON-RPC validation", async () => {
  for (const v of ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]) {
    assert.equal((await (await rpc("initialize", { protocolVersion: v })).json()).result.protocolVersion, v);
    const ping = await rpc("ping", {}, { "MCP-Protocol-Version": v }); assert.equal(ping.headers.get("mcp-protocol-version"), v); assert.deepEqual((await ping.json()).result, {});
    assert.equal((await (await rpc("tools/list", {}, { "MCP-Protocol-Version": v })).json()).result.resultType, undefined);
  }
  assert.equal((await (await rpc("initialize", { protocolVersion: modern })).json()).result.protocolVersion, "2025-11-25");
  const n = await post({ jsonrpc: "2.0", method: "notifications/initialized" }); assert.equal(n.status, 202); assert.equal(await n.text(), "");
  const batch = await post([{ jsonrpc: "2.0", method: "ping" }, { jsonrpc: "2.0", id: 3, method: "ping" }], { "MCP-Protocol-Version": "2025-03-26" }); assert.equal(batch.status, 200); assert.equal((await batch.json()).length, 1);
  assert.equal((await post([{ jsonrpc: "2.0", method: "ping" }])).status, 202);
  for (const b of [[], Array(21).fill({}), null, {}, { jsonrpc: "2.0", method: "ping", id: {} }, { jsonrpc: "2.0", method: "ping", result: {} }]) assert.equal((await post(b)).status, 400);
  assert.equal((await rpc("ping", [])).status, 400); assert.equal((await rpc("ping", { _meta: [] })).status, 400);
  assert.equal((await post([{ jsonrpc: "2.0", id: 1, method: "ping" }], { "Mcp-Method": "ping" })).status, 400);
  const unknown = await rpc("unknown"); assert.equal(unknown.status, 200); assert.equal((await unknown.json()).error.code, -32601);
});
test("planning CSV, households, keep-apart and privacy-safe links", async () => {
  const result = await call("plan_seating_chart", { csvOrLines: "Name,RSVP,Meal,Dietary,Notes\nAlice,Accepted,Fish,Nut allergy,PRIVATE NOTE\nBob,Declined,Beef,,", guests: [{ name: "Cara", household: "Family", keepApart: [" alice "] }, { name: "Dan", household: "Family" }], tableCapacity: 4, tableCount: 2 });
  assert.equal(result.isError, false); const s = result.structuredContent; assert.equal(s.summary.guestCount, 3);
  const guests = s.plan.guests; assert.equal(guests.find((g: { name: string }) => g.name === "Cara").tableId, guests.find((g: { name: string }) => g.name === "Dan").tableId); assert.notEqual(guests.find((g: { name: string }) => g.name === "Cara").tableId, guests.find((g: { name: string }) => g.name === "Alice").tableId);
  const decoded = await decodeSeatFinderToken(s.finderUrl.split("#f=")[1]); assert.equal(decoded.ok, true); const publicText = JSON.stringify(decoded); for (const secret of ["PRIVATE NOTE", "nut-allergy", "Family", "entree", "notes"]) assert.equal(publicText.includes(secret), false);
  const editor = decodePlanFromShareToken(s.editorPreviewUrl.split("#plan=")[1]); assert.ok(editor); assert.deepEqual({ ...editor, updatedAt: s.plan.updatedAt }, s.plan);
  const zh = await call("plan_seating_chart", { guests: [{ name: "甲" }], locale: "zh", mode: "classroom", includeEditorUrl: false }); assert.equal(zh.isError, false); assert.equal(zh.structuredContent.editorPreviewUrl, null);
});
test("audit detects and repairs conflict and split household", async () => {
  const plan = { tables: [{ name: "One", capacity: 4 }, { name: "Two", capacity: 4 }], guests: [{ name: "A", table: "One", keepApart: ["B"] }, { name: "B", table: "One", household: "Family" }, { name: "C", table: "Two", household: "Family" }] };
  const audit = await call("audit_seating_plan", { plan, autoFix: true }); assert.equal(audit.isError, false); const s = audit.structuredContent; assert.equal(s.conflicts.length, 1); assert.equal(s.conflicts[0].tableName, "One"); assert.equal(s.splitHouseholds.length, 1); assert.ok(s.afterReadiness); assert.ok(s.finderUrl);
  const again = await call("audit_seating_plan", { plan: s.plan }); assert.equal(again.structuredContent.conflicts.length, 0); assert.equal(again.structuredContent.splitHouseholds.length, 0);
});
test("QR SVG, locale and domain errors", async () => {
  const qr = await call("create_qr_seat_finder", { title: "宴会", locale: "zh", includeQrSvg: true, tables: [{ name: "一", guests: ["甲", { name: "乙", seatNumber: 2 }] }] }); assert.equal(qr.isError, false); const s = qr.structuredContent; assert.match(s.finderUrl, /\/zh\/find#f=/); assert.equal(s.qrReady, true); assert.match(s.qrSvg, /^<svg/); assert.equal(s.seatedGuestCount, 2);
  for (const args of [{ guests: [] }, { guests: Array(401).fill({ name: "A" }) }, { guests: [{ name: "A" }], tableCapacity: 25 }]) assert.equal((await call("plan_seating_chart", args)).isError, true);
  assert.equal((await call("create_qr_seat_finder", { title: "x", tables: [] })).isError, true);
  assert.equal((await call("audit_seating_plan", { plan: {} })).isError, true);
  assert.equal((await (await rpc("tools/call", { name: "unknown" })).json()).error.code, -32602);
});

test("audit locked tables, capacity, explicit indices and version-2 fallback IDs", async () => {
  const tables = [{ name: "One", capacity: 2 }, { name: "Two", capacity: 2 }];
  const locked = await call("audit_seating_plan", { plan: { tables, guests: [{ name: "A", lockedTable: " one " }] }, autoFix: true });
  assert.equal(locked.isError, false); assert.equal(locked.structuredContent.plan.guests[0].tableId, "t1"); assert.equal(locked.structuredContent.plan.guests[0].locked, true);
  for (const guests of [[{ name: "A", lockedTable: "missing" }], [{ name: "A", lockedTable: "One", table: "Two" }], [{ name: "A", lockedTable: "One", tableId: "t2" }], [{ name: "A", table: "One", seatIndex: 2 }], [{ name: "A", table: "One", seatIndex: 0 }, { name: "B", table: "One", seatIndex: 0 }]]) {
    assert.equal((await call("audit_seating_plan", { plan: { tables, guests } })).isError, true);
  }
  const overflow = await call("audit_seating_plan", { plan: { tables: [tables[0]], guests: ["A", "B", "C"].map(name => ({ name, table: "One", locked: true })) }, autoFix: true });
  assert.equal(overflow.isError, false); assert.equal(overflow.structuredContent.finderUrl, null);
  const full = await call("audit_seating_plan", { plan: { version: 2, tables: [{ ...tables[0], x: 300, y: 250, orientation: "vertical", rotation: 90 }], guests: [{ name: "A", table: "One", seatIndex: 1 }, { name: "B", tableId: "t1", seatIndex: 0 }] } });
  assert.equal(full.isError, false); assert.deepEqual(full.structuredContent.plan.guests.map((g: { tableId: string }) => g.tableId), ["t1", "t1"]);
  assert.equal(full.structuredContent.plan.tables[0].orientation, "vertical"); assert.equal(full.structuredContent.plan.tables[0].x, 300); assert.equal(full.structuredContent.plan.tables[0].rotation, 90);
});
test("version-2 audit preserves locked overflow during auto-fix", async () => {
  const result = await call("audit_seating_plan", {
    plan: {
      version: 2,
      tables: [{ name: "One", capacity: 2 }, { name: "Two", capacity: 2 }],
      guests: ["A", "B", "C"].map(name => ({ name, lockedTable: "One" })),
    },
    autoFix: true,
  });
  assert.equal(result.isError, false);
  const s = result.structuredContent;
  for (const readiness of [s.readiness, s.afterReadiness]) {
    assert.ok(readiness.issues.some((issue: { id: string; severity: string }) => issue.id === "over-capacity" && issue.severity === "blocker"));
  }
  const one = s.plan.tables.find((t: { name: string }) => t.name === "One");
  assert.equal(s.plan.guests[2].name, "C");
  assert.deepEqual(s.plan.guests.map((g: { tableId: string; locked: boolean }) => [g.tableId, g.locked]), Array(3).fill([one.id, true]));
  assert.equal(s.finderUrl, null);
});
test("negotiation headers, strict discovery and JSON media types", async () => {
  for (const protocolVersion of ["2024-11-05", "2025-03-26", "unsupported"]) {
    const r = await rpc("initialize", { protocolVersion }); assert.equal(r.headers.get("mcp-protocol-version"), (await r.json()).result.protocolVersion);
  }
  for (const headers of [{}, { "MCP-Protocol-Version": modern }, { "MCP-Protocol-Version": modern, "Mcp-Method": "server/discover" }, { "MCP-Protocol-Version": "2025-11-25", "Mcp-Method": "server/discover" }]) assert.equal((await rpc("server/discover", {}, headers as Record<string, string>)).status, 400);
  for (const contentType of ["application/jsonp", "text/application/json", "application/json-extra"]) assert.equal((await rpc("ping", {}, { "Content-Type": contentType })).status, 415);
  assert.equal((await rpc("ping", {}, { "Content-Type": "Application/JSON; charset=utf-8" })).status, 200);
});
test("mixed explicit QR seats and canonical Chinese editor URL", async () => {
  const result = await call("create_qr_seat_finder", { title: "Party", tables: [{ name: "One", capacity: 4, guests: ["A", { name: "B", seatNumber: 1 }, { name: "C", seatNumber: 4 }, "D"] }] });
  assert.equal(result.isError, false);
  const decoded = await decodeSeatFinderToken(result.structuredContent.finderUrl.split("#f=")[1]); assert.ok(decoded.ok);
  assert.deepEqual(decoded.data.guests.map(g => [g.name, g.seatNumber]).sort(), [["A", 2], ["B", 1], ["C", 4], ["D", 3]]);
  for (const guests of [[{ name: "A", seatNumber: 0 }], [{ name: "A", seatNumber: 5 }], [{ name: "A", seatNumber: 1 }, { name: "B", seatNumber: 1 }]]) assert.equal((await call("create_qr_seat_finder", { title: "P", tables: [{ name: "One", capacity: 4, guests }] })).isError, true);
  const zh = await call("plan_seating_chart", { guests: [{ name: "A" }], locale: "zh" }); assert.match(zh.structuredContent.editorPreviewUrl, /^https:\/\/seating\.215lab\.com\/zh#plan=/);
});
test("structured logs redact unrecognized caller strings", async () => {
  const logs: string[] = []; const original = console.info; console.info = value => { logs.push(String(value)); };
  try {
    await rpc("PRIVATE_METHOD", {}, { "MCP-Protocol-Version": "PRIVATE_VERSION" });
    await rpc("tools/call", { name: "PRIVATE_TOOL" });
    await rpc("ping", {}, { "MCP-Protocol-Version": "PRIVATE_VERSION" });
  } finally { console.info = original; }
  assert.equal(logs.length, 3); assert.equal(logs.join("").includes("PRIVATE_"), false);
  assert.equal(JSON.parse(logs[0]).method, "unknown"); assert.equal(JSON.parse(logs[1]).tool, "unknown"); assert.equal(JSON.parse(logs[2]).protocolVersion, "unknown");
});
