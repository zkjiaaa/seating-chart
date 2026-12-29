import { readBoundedText } from "../_shared/http";
import type { Context } from "../_shared/types";
import { type EntreeChoice, type Guest, type LandmarkKind, type PresetId, type RoomDimensions, type RoomLandmark, type SeatingPlan, type SeatingTable, type SpecialNeedTag, type TableShape, LANDMARK_PRESETS, TABLE_SIZE_PRESETS } from "../../src/lib/types";
import { arrangeTablesByPattern, auditPlanReadiness, autoFixSeatingIssues, autoSeatUnseated, autoSeatWithAutoTables, computeEntreeSummary, computeSpecialNeedsSummary, encodePlanToShareToken, extractSpecialNeeds, findSplitHouseholds, findTableConflicts, findTightTablePairs, fitPlanToRoomDimensions, normalizeEntree, parseGuestLines, parseRsvpCsv, validateImportedPlan } from "../../src/lib/seating-utils";
import { MAX_QR_URL_BYTES, buildSeatFinderPath, buildSeatFinderQr, decodeSeatFinderToken, encodeSeatFinderToken } from "../../src/lib/seat-finder";

const MODERN_VERSION = "2026-07-28";
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
const SUPPORTED_VERSIONS: readonly string[] = [MODERN_VERSION, ...LEGACY_VERSIONS];
const instructions = "Create and audit seating plans and privacy-safe QR seat finders. Finder links contain public seating information; editor links contain the complete private plan. Share links deliberately.";
const privacyNotice = "Finder links contain names and seating only, without dietary, allergy, household or notes fields. Editor preview links contain the full private plan.";
type Obj = Record<string, unknown>;
const object = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
function check(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message); }
function str(x: unknown, fallback = ""): string { return typeof x === "string" ? x.trim() : fallback; }
function integer(x: unknown, fallback: number, min: number, max: number) { const n = x === undefined ? fallback : x; check(typeof n === "number" && Number.isInteger(n) && n >= min && n <= max, `Expected integer ${min}..${max}`); return n; }
function choice<T extends string>(x: unknown, values: readonly T[], fallback: T): T { if (x === undefined) return fallback; check(values.includes(x as T), `Expected one of ${values.join(", ")}`); return x as T; }
const bool = { type: "boolean" };
const string = { type: "string" };
const enumSchema = (values: string[]) => ({ type: "string", enum: values });
const intSchema = (minimum: number, maximum: number) => ({ type: "integer", minimum, maximum });
const schema = (properties: Obj, required: string[] = []) => ({ type: "object", additionalProperties: false, properties, ...(required.length ? { required } : {}) });
const shapeSchema = enumSchema(["round", "rectangle", "pod"]);
const localeSchema = enumSchema(["en", "zh"]);
const guestProperties = { name: string, group: string, household: string, entree: string, needs: { type: "array", items: string }, notes: string, keepApart: { type: "array", items: string }, lockedTable: string };
const tableProperties = { id: string, name: string, capacity: intSchema(2, 24), shape: enumSchema(["round", "rectangle", "pod", "head"]) };
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const TOOLS = [
  { name: "plan_seating_chart", description: "Plan seating from guests or RSVP CSV, keeping households together and respecting keep-apart rules.", inputSchema: schema({ guests: { type: "array", maxItems: 400, items: schema(guestProperties, ["name"]) }, csvOrLines: string, title: string, subtitle: string, mode: enumSchema(["wedding", "banquet", "classroom"]), tableShape: shapeSchema, tableCapacity: intSchema(2, 24), tableCount: intSchema(1, 60), includeHeadTable: bool, headTableCapacity: intSchema(2, 16), layoutPattern: enumSchema(["grid", "staggered", "u-shape"]), locale: localeSchema, includeEditorUrl: bool }), annotations },
  { name: "audit_seating_plan", description: "Audit a full or simplified plan and optionally repair seating issues.", inputSchema: schema({ plan: schema({ version: { const: 2 }, title: string, subtitle: string, presetId: string, room: schema({ width: { type: "number" }, depth: { type: "number" }, unit: enumSchema(["ft", "m"]) }), updatedAt: string, landmarks: { type: "array", items: schema({ id: string, label: string, kind: string, x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } }) }, tables: { type: "array", items: schema({ ...tableProperties, orientation: string, sizeLabel: string, x: { type: "number" }, y: { type: "number" }, rotation: { type: "number" } }, ["name"]) }, guests: { type: "array", items: schema({ ...guestProperties, id: string, table: string, tableId: { type: ["string", "null"] }, seatIndex: { type: ["integer", "null"] }, locked: bool, avoidIds: { type: "array", items: string } }, ["name"]) } }, ["tables", "guests"]), autoFix: bool, locale: localeSchema }, ["plan"]), annotations },
  { name: "create_qr_seat_finder", description: "Create a public, privacy-safe QR seat finder.", inputSchema: schema({ title: { ...string, maxLength: 80 }, subtitle: { ...string, maxLength: 100 }, tables: { type: "array", minItems: 1, maxItems: 60, items: schema({ name: string, shape: shapeSchema, capacity: intSchema(2, 24), guests: { type: "array", items: { anyOf: [string, schema({ name: string, seatNumber: intSchema(1, 24) }, ["name"])] } } }, ["name", "guests"]) }, showTablemates: bool, locale: localeSchema, includeQrSvg: bool }, ["title", "tables"]), annotations },
];
function table(raw: Obj, i: number): SeatingTable {
  const shape: TableShape = choice(raw.shape, ["round", "rectangle", "pod", "head"], "round");
  return { id: str(raw.id, `t${i + 1}`), name: str(raw.name, `Table ${i + 1}`), shape, capacity: integer(raw.capacity, 8, 2, 24), orientation: "horizontal", sizeLabel: TABLE_SIZE_PRESETS[shape][0], x: 0, y: 0 };
}
function guest(raw: Obj, i: number): Guest {
  check(typeof raw.name === "string" && raw.name.trim(), "Guest name is required");
  const tags: SpecialNeedTag[] = ["gluten-free", "nut-allergy", "dairy-free", "kosher-halal", "high-chair", "wheelchair"];
  const needsText = Array.isArray(raw.needs) ? raw.needs.join(";") : str(raw.needs);
  const entree: EntreeChoice = normalizeEntree(str(raw.entree));
  return { id: str(raw.id, `g${i + 1}`), name: raw.name.trim(), group: str(raw.group, "Guests"), household: str(raw.household), entree, needs: [...new Set([...tags.filter(t => Array.isArray(raw.needs) && raw.needs.includes(t)), ...extractSpecialNeeds(needsText + ";" + str(raw.notes)).needs])], notes: str(raw.notes), tableId: null, seatIndex: null, locked: false, avoidIds: Array.isArray(raw.avoidIds) ? raw.avoidIds.filter((x): x is string => typeof x === "string") : [] };
}
function resolveAvoid(guests: Guest[], rows: Obj[]) {
  rows.forEach((row, i) => { if (row.keepApart !== undefined) check(Array.isArray(row.keepApart) && row.keepApart.every(n => typeof n === "string"), "keepApart must be an array of names");
    for (const name of (row.keepApart ?? []) as string[]) for (const other of guests) if (other.id !== guests[i].id && other.name.trim().toLowerCase() === name.trim().toLowerCase()) { guests[i].avoidIds.push(other.id); other.avoidIds.push(guests[i].id); }
  });
  guests.forEach(g => { g.avoidIds = [...new Set(g.avoidIds)]; });
}
function base(): SeatingPlan {
  const room: RoomDimensions = { width: 80, depth: 60, unit: "ft" };
  const presetId: PresetId = "wedding-classic";
  return { version: 2, title: "Seating Chart", subtitle: "", presetId, room, tables: [], guests: [], landmarks: [], updatedAt: "2026-01-01T00:00:00.000Z" };
}
function layout(plan: SeatingPlan, pattern: "grid" | "staggered" | "u-shape" = "grid") {
  const fitted = fitPlanToRoomDimensions(arrangeTablesByPattern(plan.tables, pattern, plan.room), plan.landmarks, plan.room);
  plan.tables = fitted.tables; plan.landmarks = fitted.landmarks;
}
async function finder(plan: SeatingPlan, locale: "en" | "zh", showTablemates = true) {
  const encoded = await encodeSeatFinderToken(plan, { showTablemates, showLandmarks: true, includeTableGeometry: true, locale, origin: "https://seating.215lab.com" });
  if (!encoded.ok) return { finderUrl: null, urlBytes: 0, compressed: false, qrReady: false, qrDensity: "too-large", qrVersion: null, qrSvg: null };
  const decoded = await decodeSeatFinderToken(encoded.token);
  if (auditPlanReadiness(plan).issues.some(issue => issue.id === "over-capacity") || !decoded.ok || decoded.data.guests.length !== plan.guests.filter(g => g.tableId).length) return { finderUrl: null, urlBytes: 0, compressed: false, qrReady: false, qrDensity: "too-large", qrVersion: null, qrSvg: null };
  const finderUrl = "https://seating.215lab.com" + buildSeatFinderPath(encoded.token, locale);
  const qr = buildSeatFinderQr(finderUrl);
  return { finderUrl, urlBytes: qr.urlBytes, compressed: encoded.compressed, qrReady: qr.ok && qr.urlBytes <= MAX_QR_URL_BYTES, qrDensity: qr.density, qrVersion: qr.version, qrSvg: qr.svg };
}
async function execute(name: string, a: Obj): Promise<Obj> {
  const locale = choice(a.locale, ["en", "zh"], "en");
  for (const key of ["includeHeadTable", "includeEditorUrl", "autoFix", "showTablemates", "includeQrSvg"]) if (a[key] !== undefined) check(typeof a[key] === "boolean", `${key} must be boolean`);
  let plan = base();
  if (name === "plan_seating_chart") {
    const mode = choice(a.mode, ["wedding", "banquet", "classroom"], "wedding");
    const shape = choice(a.tableShape, ["round", "rectangle", "pod"], mode === "classroom" ? "pod" : "round");
    const cap = integer(a.tableCapacity, 8, 2, 24);
    check(a.guests === undefined || Array.isArray(a.guests), "guests must be an array");
    check(a.csvOrLines === undefined || typeof a.csvOrLines === "string", "csvOrLines must be a string");
    const rows: Obj[] = [...(a.guests ?? []) as Obj[]];
    if (typeof a.csvOrLines === "string") {
      if (/[,\t]/.test(a.csvOrLines)) { const parsed = parseRsvpCsv(a.csvOrLines); check(!parsed.error, parsed.error ?? "Invalid CSV"); rows.push(...parsed.guests as unknown as Obj[]); }
      else rows.push(...parseGuestLines(a.csvOrLines) as unknown as Obj[]);
    }
    check(rows.length >= 1 && rows.length <= 400 && rows.every(object), "Expected 1..400 guests");
    plan.guests = rows.map(guest); resolveAvoid(plan.guests, rows);
    plan.title = str(a.title, plan.title); plan.subtitle = str(a.subtitle);
    plan.presetId = mode === "classroom" ? "classroom-pods" : mode === "banquet" ? "banquet-gala" : "wedding-classic";
    const count = integer(a.tableCount, Math.max(1, Math.ceil(rows.length / cap)), 1, 60);
    plan.tables = Array.from({ length: count }, (_, i) => table({ shape, capacity: cap }, i));
    if (a.includeHeadTable) { check(count < 60, "At most 60 tables"); plan.tables.unshift(table({ id: "head", name: "Head Table", shape: "head", capacity: integer(a.headTableCapacity, 2, 2, 16) }, -1)); }
    rows.forEach((r, i) => { if (r.lockedTable !== undefined) { const t = plan.tables.find(t => t.id === r.lockedTable || t.name.toLowerCase() === str(r.lockedTable).toLowerCase()); check(t, "Unknown locked table"); const seat = plan.guests.filter(g => g.tableId === t.id).length; check(seat < t.capacity, "Locked table is full"); Object.assign(plan.guests[i], { tableId: t.id, seatIndex: seat, locked: true }); } });
    const kinds: LandmarkKind[] = [mode === "classroom" ? "whiteboard" : mode === "banquet" ? "stage" : "dance-floor", "entrance"];
    plan.landmarks = kinds.map((kind, i): RoomLandmark => ({ ...LANDMARK_PRESETS.find(l => l.kind === kind)!, id: `l${i}`, x: 500, y: i ? 610 : 50 }));
    const seated = autoSeatWithAutoTables(plan.guests, plan.tables, { defaultShape: shape, defaultCapacity: cap, room: plan.room }); plan.guests = seated.guests; plan.tables = seated.tables;
    if (findTableConflicts(plan.guests).length || findSplitHouseholds(plan.guests).length) plan.guests = autoFixSeatingIssues(plan.guests, plan.tables).guests;
    layout(plan, choice(a.layoutPattern, ["grid", "staggered", "u-shape"] as const, "grid"));
    const link: Obj = { ...await finder(plan, locale) }; delete link.qrSvg;
    const token = a.includeEditorUrl === false ? null : encodePlanToShareToken(plan);
    return { summary: { guestCount: plan.guests.length, seatedGuestCount: plan.guests.filter(g => g.tableId).length, tableCount: plan.tables.length }, tables: plan.tables.map(t => ({ ...t, guests: plan.guests.filter(g => g.tableId === t.id) })), unseatedGuests: plan.guests.filter(g => !g.tableId), readiness: auditPlanReadiness(plan), entreeTotals: computeEntreeSummary(plan.guests), specialNeedsTotals: computeSpecialNeedsSummary(plan.guests), ...link, editorPreviewUrl: token ? `https://seating.215lab.com${locale === "zh" ? "/zh" : ""}${mode === "classroom" ? "/classroom-seating-chart-maker" : locale === "zh" ? "" : "/"}#plan=${token}` : null, privacyNotice, plan };
  }
  if (name === "audit_seating_plan") {
    check(object(a.plan) && Array.isArray(a.plan.tables) && Array.isArray(a.plan.guests), "plan requires tables and guests");
    const p = a.plan; const rows = p.guests as Obj[];
    check(rows.length >= 1 && rows.length <= 400 && rows.every(object) && (p.tables as unknown[]).length >= 1 && (p.tables as unknown[]).length <= 60 && (p.tables as unknown[]).every(object), "Expected 1..400 guests and 1..60 tables");
    const normalizedTables = (p.tables as Obj[]).map((raw, i) => ({ ...raw, id: (str(raw.id) || `t${i + 1}`).slice(0, 64) }));
    plan.tables = normalizedTables.map(table); plan.guests = rows.map(guest); plan.title = str(p.title, plan.title); plan.subtitle = str(p.subtitle);
    check(new Set(plan.tables.map(t => t.id)).size === plan.tables.length && new Set(plan.guests.map(g => g.id)).size === rows.length, "Duplicate IDs");
    const occupied = new Map<string, Set<number>>();
    rows.forEach((r, i) => {
      const byId = r.tableId == null ? undefined : plan.tables.find(t => t.id === r.tableId);
      const byName = r.table === undefined ? undefined : plan.tables.find(t => t.name === r.table);
      const locked = r.lockedTable === undefined ? undefined : plan.tables.find(t => t.id === r.lockedTable || t.name.toLowerCase() === str(r.lockedTable).toLowerCase());
      if (r.lockedTable !== undefined) {
        check(locked, "Unknown locked table");
        check((r.tableId == null || byId?.id === locked.id) && (r.table === undefined || byName?.id === locked.id), "Conflicting locked table assignment");
      }
      const t = locked ?? byId ?? byName;
      if (t) {
        const seats = occupied.get(t.id) ?? new Set<number>();
        let seat: number | null = null;
        if (r.seatIndex != null) { seat = integer(r.seatIndex, 0, 0, t.capacity - 1); check(!seats.has(seat), "Duplicate seat index"); seats.add(seat); }
        occupied.set(t.id, seats);
        Object.assign(plan.guests[i], { tableId: t.id, seatIndex: seat, locked: !!locked || r.locked === true });
      }
    });
    resolveAvoid(plan.guests, rows);
    if (p.version === 2) {
      const full = validateImportedPlan({ ...p, tables: normalizedTables, guests: plan.guests });
      check(full, "Invalid plan");
      // Audit explicit assignments as supplied, including overflow, just as for simplified plans.
      full.guests = plan.guests;
      plan = full;
    } else layout(plan);
    const result: Obj = { readiness: auditPlanReadiness(plan), conflicts: findTableConflicts(plan.guests).map(c => ({ tableId: c.tableId, tableName: plan.tables.find(t => t.id === c.tableId)?.name, guestA: c.guestA.name, guestB: c.guestB.name })), splitHouseholds: findSplitHouseholds(plan.guests), tightTablePairs: findTightTablePairs(plan.tables, undefined, plan.room), entreeTotals: computeEntreeSummary(plan.guests), specialNeedsTotals: computeSpecialNeedsSummary(plan.guests) };
    if (a.autoFix) { plan.guests = autoFixSeatingIssues(plan.guests, plan.tables).guests; plan.guests = autoSeatUnseated(plan.guests, plan.tables).guests; result.afterReadiness = auditPlanReadiness(plan); result.finderUrl = (await finder(plan, locale)).finderUrl; }
    return { ...result, plan, privacyNotice };
  }
  check(typeof a.title === "string" && a.title.trim() && a.title.length <= 80, "title must be 1..80 characters");
  check(a.subtitle === undefined || typeof a.subtitle === "string" && a.subtitle.length <= 100, "subtitle must be at most 100 characters");
  check(Array.isArray(a.tables) && a.tables.length >= 1 && a.tables.length <= 60 && a.tables.every(object), "Expected 1..60 tables");
  plan.title = a.title; plan.subtitle = str(a.subtitle);
  a.tables.forEach((r, i) => {
    check(typeof r.name === "string" && r.name.trim() && Array.isArray(r.guests), "Table name and guests required");
    const t = table(r, i); plan.tables.push(t);
    const seats = new Set<number>();
    const rows = r.guests.map(raw => { const g = typeof raw === "string" ? { name: raw } : raw; check(object(g), "Invalid guest"); return g; });
    for (const g of rows) if (g.seatNumber !== undefined) { const seat = integer(g.seatNumber, 1, 1, t.capacity); check(!seats.has(seat), "Duplicate seat number"); seats.add(seat); }
    for (const g of rows) {
      let seat = g.seatNumber as number | undefined;
      if (seat === undefined) { seat = 1; while (seats.has(seat)) seat++; check(seat <= t.capacity, "Table is full"); seats.add(seat); }
      plan.guests.push({ ...guest(g, plan.guests.length), tableId: t.id, seatIndex: seat - 1 });
    }
  });
  check(plan.guests.length >= 1 && plan.guests.length <= 400, "Expected 1..400 guests"); layout(plan);
  const { qrSvg, ...link } = await finder(plan, locale, a.showTablemates !== false);
  return { ...link, seatedGuestCount: plan.guests.length, tableCount: plan.tables.length, ...(a.includeQrSvg ? { qrSvg } : {}) };
}

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id, Last-Event-ID, Authorization", "Access-Control-Expose-Headers": "MCP-Protocol-Version", "Cache-Control": "no-store" };
function response(body: unknown, status: number, headers: Record<string, string> = {}) { return new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...cors, ...(body === null ? {} : { "Content-Type": "application/json" }), ...headers } }); }
function error(code: number, message: string, id: unknown = null, data?: unknown) { return { jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } }; }
function originError(request: Request) {
  const origin = request.headers.get("origin"); if (origin === null) return null;
  try { const u = new URL(origin); if (u.origin === origin && (u.protocol === "https:" || u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))) return null; } catch { /* invalid origin */ }
  return Response.json({ jsonrpc: "2.0", error: { code: -32600, message: "Forbidden Origin" } }, { status: 403, headers: { "Cache-Control": "no-store" } });
}
export function onRequestOptions({ request }: Context) { return originError(request) ?? response(null, 204); }
function methodDenied({ request }: Context) { return originError(request) ?? response({ jsonrpc: "2.0", error: { code: -32600, message: "Stateless MCP Streamable HTTP endpoint. Send JSON-RPC 2.0 requests via HTTP POST." } }, 405, { Allow: "POST, OPTIONS" }); }
export const onRequestGet = methodDenied;
export const onRequestDelete = methodDenied;
function decodeName(raw: string): string {
  check(!/[\x00-\x08\x0A-\x1F\x7F]/.test(raw), "Invalid header");
  const m = raw.match(/^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/);
  if (!m) { check(!raw.startsWith("=?"), "Invalid encoding"); return raw; }
  const bytes = atob(m[1]); check(btoa(bytes) === m[1], "Invalid base64");
  const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes, c => c.charCodeAt(0)));
  check(!/[\x00-\x08\x0A-\x1F\x7F]/.test(decoded), "Invalid header"); return decoded;
}
export async function onRequestPost({ request }: Context) {
  const forbidden = originError(request); if (forbidden) return forbidden;
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") return response(error(-32600, "Unsupported Media Type"), 415);
  let parsed: unknown;
  try { const text = await readBoundedText(request, 256 * 1024); if (text === null) return response(error(-32600, "Payload Too Large"), 413); parsed = JSON.parse(text); } catch { return response(error(-32700, "Parse error"), 400); }
  const hv = request.headers.get("mcp-protocol-version")?.trim() || null;
  const hm = request.headers.get("mcp-method")?.trim() || null;
  const hn = request.headers.get("mcp-name");
  async function process(msg: unknown) {
    let method: string | null = null, toolName: string | null = null, version = hv ?? LEGACY_VERSIONS[0], modern = hv === MODERN_VERSION;
    const finish = (body: unknown, status: number) => { console.info(JSON.stringify({ event: "mcp_rpc", method: ["initialize", "server/discover", "ping", "tools/list", "tools/call", "notifications/initialized"].includes(method ?? "") ? method : "unknown", tool: TOOLS.some(t => t.name === toolName) ? toolName : "unknown", era: modern ? "modern" : "legacy", protocolVersion: SUPPORTED_VERSIONS.includes(version) ? version : "unknown", status })); return { body, status, version }; };
    if (!object(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string" || !msg.method || "result" in msg || "error" in msg || "id" in msg && !(msg.id === null || typeof msg.id === "string" || typeof msg.id === "number" && Number.isFinite(msg.id))) return finish(error(-32600, "Invalid Request"), 400);
    method = msg.method; const id = msg.id ?? null;
    const fail = (code: number, message: string, status = 400, data?: unknown) => finish(error(code, message, id, data), status);
    if (msg.params !== undefined && !object(msg.params)) return fail(-32602, "Invalid params");
    const p = (msg.params ?? {}) as Obj;
    if (p._meta !== undefined && !object(p._meta)) return fail(-32602, "Invalid params");
    const bv = (p._meta as Obj | undefined)?.["io.modelcontextprotocol/protocolVersion"];
    if (bv !== undefined && (typeof bv !== "string" || !bv.trim())) return fail(-32602, "Invalid params");
    const requested = (bv as string | undefined) ?? hv; modern = requested === MODERN_VERSION || method === "server/discover"; version = modern ? MODERN_VERSION : requested ?? LEGACY_VERSIONS[0];
    let decoded: string | null = null;
    try { if (hn !== null) decoded = decodeName(hn); } catch { return fail(-32020, "HeaderMismatch"); }
    if (method === "server/discover" && (hv !== MODERN_VERSION || hm !== method || bv !== MODERN_VERSION) || hm !== null && hm !== method || bv !== undefined && hv !== bv || hv === MODERN_VERSION && bv !== MODERN_VERSION || hn !== null && (method === "tools/call" ? decoded !== p.name : ["server/discover", "initialize", "ping", "tools/list"].includes(method)) || requested === MODERN_VERSION && (hm !== method || method === "tools/call" && typeof p.name === "string" && (hn === null || decoded !== p.name))) return fail(-32020, "HeaderMismatch");
    if (method !== "initialize" && requested !== null && !SUPPORTED_VERSIONS.includes(requested)) return fail(-32022, "Unsupported protocol version", 400, { supported: SUPPORTED_VERSIONS, requested });
    if (!("id" in msg)) return finish(null, 202);
    let result: unknown;
    if (method === "server/discover") result = { resultType: "complete", supportedVersions: SUPPORTED_VERSIONS, capabilities: { tools: { listChanged: false } }, _meta: { "io.modelcontextprotocol/serverInfo": { name: "seating-chart-maker", version: "1.0.0" } }, instructions, ttlMs: 3600000, cacheScope: "public" };
    else if (method === "initialize") { version = LEGACY_VERSIONS.includes(p.protocolVersion as typeof LEGACY_VERSIONS[number]) ? p.protocolVersion as string : LEGACY_VERSIONS[0]; result = { protocolVersion: LEGACY_VERSIONS.includes(p.protocolVersion as typeof LEGACY_VERSIONS[number]) ? p.protocolVersion : LEGACY_VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: "seating-chart-maker", title: "Seating Chart Maker (215lab)", version: "1.0.0" }, instructions }; }
    else if (method === "ping") result = {};
    else if (method === "tools/list") result = { ...(modern ? { resultType: "complete", ttlMs: 300000, cacheScope: "public" } : {}), tools: TOOLS };
    else if (method === "tools/call") {
      if (typeof p.name !== "string" || !p.name.length || p.arguments !== undefined && !object(p.arguments)) return fail(-32602, "Invalid params");
      if (!TOOLS.some(t => t.name === p.name)) return fail(-32602, `Unknown tool: ${p.name}`);
      toolName = p.name;
      try { const structuredContent = await execute(p.name, (p.arguments ?? {}) as Obj); result = { ...(modern ? { resultType: "complete" } : {}), content: [{ type: "text", text: `### ${p.name}\nCompleted. ${p.name === "create_qr_seat_finder" ? structuredContent.finderUrl ?? "Finder unavailable" : privacyNotice}` }], structuredContent, isError: false }; }
      catch (e) { result = { ...(modern ? { resultType: "complete" } : {}), content: [{ type: "text", text: e instanceof Error ? e.message : "Invalid seating input" }], isError: true }; }
    } else return fail(-32601, "Method not found", modern ? 404 : 200);
    return finish({ jsonrpc: "2.0", id, result }, 200);
  }
  if (Array.isArray(parsed)) {
    if (hv === MODERN_VERSION || hm !== null || hn !== null || !parsed.length || parsed.length > 20) return response(error(-32600, "Invalid Request"), 400);
    const replies = []; for (const msg of parsed) { const r = await process(msg); if (r.body !== null) replies.push(r.body); }
    return response(replies.length ? replies : null, replies.length ? 200 : 202);
  }
  const r = await process(parsed); return response(r.body, r.status, { "MCP-Protocol-Version": r.version });
}
