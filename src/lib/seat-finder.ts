import { getPlannerCopy } from "./i18n/planner";
import type { Locale } from "./i18n/types";
import { encode } from "uqr";
import { buildSeatSlotMap, segmentGraphemes, truncateGraphemes, getPlanCanvasHeight, MAX_ROOM_HEIGHT, MIN_ROOM_CANVAS_HEIGHT, ROOM_WIDTH } from "./seating-utils";
import { getTableWorldDims, getEffectiveTableRotation } from "./canvas-geometry";
import type { TableShape, SeatingPlan } from "./types";

export const MAX_FINDER_DECODED_BYTES = 64_000;
export const MAX_FINDER_TOKEN_CHARS = 32_000;
export const MAX_QR_URL_BYTES = 2200;
export const DENSE_QR_URL_BYTES = 1400;

interface FinderGuest {
  name: string;
  tableIndex: number;
  seatNumber: number | null;
}

export interface FinderLandmark { label: string; x: number; y: number; width: number; height: number }

export { segmentGraphemes, truncateGraphemes } from "./seating-utils";
export function formatFinderTableTag(name: string, index: number): string {
  const text = name.trim();
  if (!text) return String(index + 1);
  if (/^(?:主桌|sweetheart(?:\s+table|\s*&\s*party)?|head(?:\s+table)?)$/i.test(text)) return text === "主桌" ? "主桌" : "H";
  const number = text.match(/(?:table|pod|row|桌)\s*#?\s*(\d{1,3})/i) ?? text.match(/(\d{1,3})\s*号桌/) ?? text.match(/(?:^|[^\d])(\d{1,3})(?:[^\d]|$)/);
  return number ? number[1] : segmentGraphemes(text).slice(0, /\p{Script=Han}/u.test(text) ? 2 : 3).join("");
}

export interface SeatFinderData {
  title: string;
  subtitle: string;
  roomWidth: number;
  roomHeight: number;
  showTablemates: boolean;
  tables: { name: string; x: number; y: number; capacity: number; shape?: TableShape; width?: number; height?: number; rotation?: number }[];
  guests: FinderGuest[];
  landmarks?: FinderLandmark[];
}

export type FinderEncodeResult =
  | { ok: true; token: string; compressed: boolean; payloadBytes: number }
  | { ok: false; reason: "no-seated-guests" | "payload-too-large" | "token-too-large" };
export type FinderDecodeResult =
  | { ok: true; data: SeatFinderData }
  | { ok: false; error: "empty" | "invalid" | "too-large" | "unsupported-browser" };

const integer = (n: unknown, min: number, max: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
const label = (s: unknown, max: number): s is string => typeof s === "string" && s.length <= max;

const V1_KEYS = new Set(["v", "t", "s", "r", "m", "tb", "g"]);
const V2_KEYS = new Set([...V1_KEYS, "lm"]);

// Validate the same tuples on both sides of the link.
function parseWire(input: unknown): SeatFinderData | null {
  if (!input || typeof input !== "object") return null;
  const { v, t, s, r, m, tb, g, lm } = input as Record<string, unknown>;
  const keys = v === 1 ? V1_KEYS : v === 2 ? V2_KEYS : v === 3 ? (lm === undefined ? V1_KEYS : V2_KEYS) : null;
  if (!keys || Object.keys(input).length !== keys.size || Object.keys(input).some(k => !keys.has(k))) return null;
  if (!label(t, 80) || !label(s, 100) || !integer(m, 0, 1) ||
      !Array.isArray(r) || r.length !== 2 || r[0] !== ROOM_WIDTH || !integer(r[1], MIN_ROOM_CANVAS_HEIGHT, MAX_ROOM_HEIGHT) ||
      !Array.isArray(tb) || !integer(tb.length, 1, 60) ||
      !Array.isArray(g) || !integer(g.length, 1, 400)) return null;
  const tables: SeatFinderData["tables"] = [];
  for (const row of tb) {
    if (!Array.isArray(row) || row.length !== (v === 3 ? 8 : 4)) return null;
    const [name, x, y, capacity] = row;
    if (!label(name, 48) || !integer(x, 0, ROOM_WIDTH) || !integer(y, 0, r[1]) ||
        !integer(capacity, 2, 24)) return null;
    if (v === 3 && (!integer(row[4], 0, 3) || !integer(row[5], 1, 500) || !integer(row[6], 1, 500) || !integer(row[7], 0, 359))) return null;
    tables.push({ name, x, y, capacity, ...(v === 3 ? { shape: (["round", "rectangle", "head", "pod"] as TableShape[])[row[4]], width: row[5], height: row[6], rotation: row[7] } : {}) });
  }
  const guests: FinderGuest[] = [];
  for (const row of g) {
    if (!Array.isArray(row) || row.length !== 3) return null;
    const [name, tableIndex, seatNumber] = row;
    if (!label(name, 80) || !integer(tableIndex, 0, tables.length - 1) ||
        !(seatNumber === null || integer(seatNumber, 1, tables[tableIndex].capacity))) return null;
    guests.push({ name, tableIndex, seatNumber });
  }
  const landmarks: FinderLandmark[] = [];
  if (v === 2 || v === 3 && lm !== undefined) {
    if (!Array.isArray(lm) || !integer(lm.length, 1, 12)) return null;
    for (const row of lm) {
      if (!Array.isArray(row) || row.length !== 5) return null;
      const [lbl, x, y, w, h] = row;
      if (!label(lbl, 32) || !lbl.trim() || !integer(w, 20, ROOM_WIDTH) || !integer(h, 20, r[1]) || !integer(x, 0, ROOM_WIDTH - w) || !integer(y, 0, r[1] - h)) return null;
      landmarks.push({ label: lbl, x, y, width: w, height: h });
    }
  }
  return { ...(v === 2 || v === 3 && lm !== undefined ? { landmarks } : {}), title: t, subtitle: s, roomWidth: r[0], roomHeight: r[1], showTablemates: m === 1, tables, guests };
}

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function encodeSeatFinderToken(plan: SeatingPlan, options: { showTablemates: boolean; showLandmarks?: boolean; locale?: Locale; includeTableGeometry?: boolean; origin?: string }): Promise<FinderEncodeResult> {
  const tooLarge = { ok: false, reason: "payload-too-large" } as const;
  if (plan.tables.length > 60 || plan.tables.some(t => !integer(t.capacity, 2, 24))) return tooLarge;
  const g: [string, number, number][] = [];
  const tb = plan.tables.map((table, index) => {
    if (table.id) buildSeatSlotMap(table, plan.guests).forEach((guest, slot) => {
      if (guest) g.push([guest.name, index, slot + 1]);
    });
    const dims = getTableWorldDims(table, plan.room);
    return [table.name, Math.round(table.x), Math.round(table.y), table.capacity, ...(options.includeTableGeometry === true ? [["round", "rectangle", "head", "pod"].indexOf(table.shape), Math.round(dims.width), Math.round(dims.height), getEffectiveTableRotation(table)] : [])];
  });
  if (!g.length) return { ok: false, reason: "no-seated-guests" };
  const roomHeight = getPlanCanvasHeight(plan.tables, plan.landmarks, plan.room);
  const lm = options.showLandmarks === true && plan.landmarks.length > 0 ? plan.landmarks.slice(0, 12).map(l => {
    const width = Math.max(20, Math.min(ROOM_WIDTH, Math.round(l.width)));
    const height = Math.max(20, Math.min(roomHeight, Math.round(l.height)));
    return [truncateGraphemes(getPlannerCopy(options.locale ?? "en").label(l.label), 32).trim() || (options.locale === "zh" ? "区域" : "Area"),
      Math.max(0, Math.min(ROOM_WIDTH - width, Math.round(l.x))), Math.max(0, Math.min(roomHeight - height, Math.round(l.y))), width, height];
  }) : null;
  const wire = { ...(lm ? { v: 2, lm } : { v: 1 }), ...(options.includeTableGeometry === true ? { v: 3 } : {}), t: plan.title, s: plan.subtitle,
    r: [ROOM_WIDTH, getPlanCanvasHeight(plan.tables, plan.landmarks, plan.room)],
    m: options.showTablemates ? 1 : 0, tb, g };
  if (!parseWire(wire)) return tooLarge;
  const bytes = new TextEncoder().encode(JSON.stringify(wire));
  if (bytes.length > MAX_FINDER_DECODED_BYTES) return tooLarge;
  let token = "j." + base64url(bytes);
  if (typeof CompressionStream !== "undefined") {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      const compressed = "z." + base64url(new Uint8Array(await new Response(stream).arrayBuffer()));
      if (compressed.length < token.length) token = compressed;
    } catch {
      // Some browsers only implement gzip and wrapped deflate.
    }
  }
  if (options.includeTableGeometry === true && new TextEncoder().encode((options.origin ?? "https://seating.215lab.com") + buildSeatFinderPath(token, options.locale)).length > MAX_QR_URL_BYTES) {
    const fallback = await encodeSeatFinderToken(plan, { ...options, includeTableGeometry: false });
    if (fallback.ok && fallback.token.length < token.length && new TextEncoder().encode((options.origin ?? "https://seating.215lab.com") + buildSeatFinderPath(fallback.token, options.locale)).length <= MAX_QR_URL_BYTES) return fallback;
    return tooLarge;
  }
  if (token.length > MAX_FINDER_TOKEN_CHARS) return { ok: false, reason: "token-too-large" };
  return { ok: true, token, compressed: token.startsWith("z."), payloadBytes: bytes.length };
}

export async function decodeSeatFinderToken(token: string): Promise<FinderDecodeResult> {
  const tooLarge = { ok: false, error: "too-large" } as const;
  const invalid = { ok: false, error: "invalid" } as const;
  if (!token) return { ok: false, error: "empty" };
  if (token.length > MAX_FINDER_TOKEN_CHARS) return tooLarge;
  if (!/^[zj]\.[A-Za-z0-9_-]+$/.test(token)) return invalid;
  try {
    const binary = atob(token.slice(2).replace(/-/g, "+").replace(/_/g, "/"));
    let bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    if (token.startsWith("z.")) {
      let inflater: DecompressionStream;
      try {
        inflater = new DecompressionStream("deflate-raw");
      } catch {
        return { ok: false, error: "unsupported-browser" };
      }
      const reader = new Blob([bytes]).stream().pipeThrough(inflater).getReader();
      const output = new Uint8Array(MAX_FINDER_DECODED_BYTES);
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (total + value.length > MAX_FINDER_DECODED_BYTES) {
          void reader.cancel().catch(() => {});
          return tooLarge;
        }
        output.set(value, total);
        total += value.length;
      }
      bytes = output.subarray(0, total);
    }
    if (bytes.length > MAX_FINDER_DECODED_BYTES) return tooLarge;
    const data = parseWire(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    return data ? { ok: true, data } : invalid;
  } catch {
    return invalid;
  }
}

function normalize(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");
}

export function searchSeatFinderGuests(guests: FinderGuest[], query: string) {
  const term = normalize(query);
  if (!term) return [];
  const results: FinderGuest[][] = [[], [], []];
  for (const guest of guests) {
    const name = normalize(guest.name);
    if (!name.includes(term)) continue;
    const prefix = name.startsWith(term) || name.includes(" " + term);
    results[name === term ? 0 : prefix ? 1 : 2].push(guest);
  }
  return results.flat();
}

export function buildSeatFinderQr(url: string) {
  const urlBytes = new TextEncoder().encode(url).length;
  const unavailable = { ok: false, density: "too-large", urlBytes, matrix: null, svg: null, version: null } as const;
  if (urlBytes > MAX_QR_URL_BYTES) return unavailable;
  try {
    const { data: matrix, version, size } = encode(url, { ecc: "L", border: 4 });
    const path = matrix.map((row, y) => row.map((dark, x) =>
      dark ? `M${x} ${y}h1v1h-1z` : "").join("")).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="${path}"/></svg>`;
    return { ok: true, density: urlBytes > DENSE_QR_URL_BYTES ? "dense" : "normal",
      urlBytes, matrix, svg, version } as const;
  } catch {
    return unavailable;
  }
}

export function renderQrSignPng(qr: ReturnType<typeof buildSeatFinderQr>, title: string, subtitle: string, locale: Locale = "en"): Promise<Blob> {
  if (!qr.ok) throw new Error("QR unavailable");
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 1500;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 1200, 1500);
  ctx.fillStyle = "#233d32";
  ctx.textAlign = "center";
  ctx.font = 'bold 64px serif, "Noto Serif CJK SC", "Songti SC"';
  ctx.fillText(title, 600, 100, 1080);
  ctx.font = '38px sans-serif, "Noto Sans CJK SC", "Microsoft YaHei"';
  ctx.fillText(subtitle, 600, 166, 1080);
  ctx.fillText(locale === "zh" ? "扫码查询您的座位" : "Scan to find your seat", 600, 1420, 1080);
  const scale = Math.floor(1080 / qr.matrix.length);
  const left = Math.floor((1200 - scale * qr.matrix.length) / 2);
  ctx.fillStyle = "black";
  qr.matrix.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) ctx.fillRect(left + x * scale, 150 + left + y * scale, scale, scale);
  }));
  return new Promise((resolve, reject) => canvas.toBlob(blob =>
    blob ? resolve(blob) : reject(new Error("PNG unavailable")), "image/png"));
}

export function buildSeatFinderPath(token: string, locale: Locale = "en") { return (locale === "zh" ? "/zh/find#f=" : "/find#f=") + token; }
