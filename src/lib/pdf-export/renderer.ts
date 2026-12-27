import type { Locale } from "../i18n/types";
import { getExportCopy } from "../i18n/export";
import { filterPlaceCardEntries, type PlaceCardFilter } from "../seating-utils";
import { buildJpegPdf, type PdfJpegPage } from "@/lib/pdf-export/pdf-writer";
import {
  computeContainRect,
  buildSeatSlotMap,
  computeEntreeSummary,
  computeSpecialNeedsSummary,
  getAlphabetBucket,
  compareGuestsForAlphabeticalPoster,
  getLastNameSortKey,
  getPlanCanvasHeight,
  ROOM_WIDTH,
} from "@/lib/seating-utils";
import {
  ENTREE_LABELS,
  getGroupColor,
  SPECIAL_NEED_LABELS,
  type ExportKind,
  type Guest,
  type PaperSize,
  type PosterSortMode,
  type PosterThemeId,
  type SeatingPlan,
  type SeatingTable,
} from "@/lib/types";

interface PageDimensions {
  widthPx: number;
  heightPx: number;
  widthPt: number;
  heightPt: number;
}

const PAPER_DIMS: Record<PaperSize, PageDimensions> = {
  letter: { widthPx: 1700, heightPx: 2200, widthPt: 612, heightPt: 792 },
  a4: { widthPx: 1654, heightPx: 2339, widthPt: 595.28, heightPt: 841.89 },
  // 18x24" (150 DPI, 9.7M px) and 24x36" (125 DPI, 13.5M px) — print-shop crisp & iOS Safari safe
  "18x24": { widthPx: 2700, heightPx: 3600, widthPt: 1296, heightPt: 1728 },
  "24x36": { widthPx: 3000, heightPx: 4500, widthPt: 1728, heightPt: 2592 },
};

const LANDSCAPE_DIMS: Record<"letter" | "a4", PageDimensions> = {
  letter: { widthPx: 2200, heightPx: 1700, widthPt: 792, heightPt: 612 },
  a4: { widthPx: 2339, heightPx: 1654, widthPt: 841.89, heightPt: 595.28 },
};

export interface PosterThemeMeta {
  id: PosterThemeId;
  label: string;
  pro: boolean;
  bg: string;
  cardBg: string;
  frame: string;
  ink: string;
  muted: string;
  accent: string;
  subtle: string;
}

export const POSTER_THEMES: Record<PosterThemeId, PosterThemeMeta> = {
  slate: {
    id: "slate",
    label: "Minimal",
    pro: false,
    bg: "#FFFFFF",
    cardBg: "#FFFFFF",
    frame: "#CBD5E1",
    ink: "#0F172A",
    muted: "#475569",
    accent: "#1E293B",
    subtle: "#E2E8F0",
  },
  ivory: {
    id: "ivory",
    label: "Classic Ivory",
    pro: true,
    bg: "#FAF7F0",
    cardBg: "#FFFFFF",
    frame: "#D6CBB8",
    ink: "#1C1917",
    muted: "#6B655D",
    accent: "#B85D3B",
    subtle: "#E7DFD1",
  },
  botanical: {
    id: "botanical",
    label: "Botanical Sage",
    pro: true,
    bg: "#F4F7F4",
    cardBg: "#FFFFFF",
    frame: "#A9C2B3",
    ink: "#1B2A23",
    muted: "#4F645A",
    accent: "#3D5A4C",
    subtle: "#D7E4DC",
  },
  "black-tie": {
    id: "black-tie",
    label: "Black-Tie Gold",
    pro: true,
    bg: "#18181B",
    cardBg: "#222226",
    frame: "#C6A86B",
    ink: "#FAF7F0",
    muted: "#C4BCAE",
    accent: "#DFC07F",
    subtle: "#39352D",
  },
  terracotta: {
    id: "terracotta",
    label: "Terracotta Arch",
    pro: true,
    bg: "#FBF4EC",
    cardBg: "#FFFFFF",
    frame: "#DFBBA1",
    ink: "#2B1E18",
    muted: "#7A5D4D",
    accent: "#B85D3B",
    subtle: "#EEDACD",
  },
  editorial: {
    id: "editorial",
    label: "Romantic Editorial",
    pro: true,
    bg: "#FDF8F7",
    cardBg: "#FFFFFF",
    frame: "#D9B9B3",
    ink: "#2B2123",
    muted: "#755E62",
    accent: "#8E4B57",
    subtle: "#EEDCD8",
  },
};

export interface FloorplanOverlayRender { image: CanvasImageSource; width: number; height: number; opacity: number; }

export interface ExportRenderOptions {
  locale?: Locale;
  placeCardFilter?: PlaceCardFilter | null;
  floorplanOverlay?: FloorplanOverlayRender | null;
  theme: PosterThemeId;
  sortMode: PosterSortMode;
  paperSize: PaperSize;
  showServerCue: boolean;
}

/** Lightweight page plan — computed WITHOUT allocating any full-size canvas. */
export interface ExportPageMeta {
  totalPages: number;
  pageWidthPx: number;
  pageHeightPx: number;
  pageWidthPt: number;
  pageHeightPt: number;
}

function getResolvedFonts(locale: Locale = "en"): { sans: string; serif: string; locale?: Locale } {
  if (typeof window === "undefined") {
    return {
      locale,
      sans: "system-ui, -apple-system, PingFang SC, Hiragino Sans GB, Microsoft YaHei, Noto Sans SC, sans-serif",
      serif: 'Georgia, "Times New Roman", "Songti SC", "STSong", "Noto Serif SC", "PingFang SC", "Microsoft YaHei", serif',
    };
  }
  const style = window.getComputedStyle(document.documentElement);
  const sansVar = style.getPropertyValue("--font-plus-jakarta").trim();
  const serifVar = style.getPropertyValue("--font-playfair").trim();
  return {
    locale,
    sans: sansVar ? `${sansVar}, system-ui, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif` : "system-ui, -apple-system, PingFang SC, Hiragino Sans GB, Microsoft YaHei, Noto Sans SC, sans-serif",
    serif: serifVar ? `${serifVar}, Georgia, "Songti SC", "STSong", "Noto Serif SC", "PingFang SC", "Microsoft YaHei", serif` : 'Georgia, "Times New Roman", "Songti SC", "STSong", "Noto Serif SC", "PingFang SC", "Microsoft YaHei", serif',
  };
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not initialize 2D canvas context.");
  return [canvas, ctx];
}

/**
 * Single 1×1 measuring canvas, created lazily and reused. Both page counting
 * and page rendering measure through it, so the Catering page count is always
 * exactly what gets drawn.
 */
let measureCtx: CanvasRenderingContext2D | null = null;
function getMeasureContext(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  if (!measureCtx) {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    measureCtx = canvas.getContext("2d");
  }
  return measureCtx;
}

function measureWidth(text: string, font: string): number {
  const ctx = getMeasureContext();
  if (!ctx) return text.length * 9;
  ctx.font = font;
  return ctx.measureText(text).width;
}

/** Splits into grapheme clusters so truncation never breaks emoji or surrogate pairs. */
function segmentGraphemes(text: string): string[] {
  try {
    return Array.from(
      new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text),
      (s) => s.segment
    );
  } catch {
    return Array.from(text);
  }
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = segmentGraphemes(text);
  while (clipped.length > 1 && ctx.measureText(`${clipped.join("")}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped.join("")}…`;
}

/** Real word wrapping for allergy/service notes — never ellipsized away. */
function wrapText(text: string, maxWidth: number, font: string): string[] {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (!trimmed) return [];
  if (measureWidth(trimmed, font) <= maxWidth) return [trimmed];
  const words = trimmed.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measureWidth(candidate, font) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = word;
    if (measureWidth(word, font) > maxWidth) {
      let chunk = "";
      for (const grapheme of segmentGraphemes(word)) {
        if (chunk && measureWidth(chunk + grapheme, font) > maxWidth) {
          lines.push(chunk);
          chunk = grapheme;
        } else {
          chunk += grapheme;
        }
      }
      current = chunk;
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function canvasToJpegPage(
  canvas: HTMLCanvasElement,
  dims: PageDimensions
): Promise<PdfJpegPage> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Canvas JPEG encoding failed."))),
      "image/jpeg",
      0.92
    );
  });
  const buf = await blob.arrayBuffer();
  return {
    jpegBytes: new Uint8Array(buf),
    widthPx: dims.widthPx,
    heightPx: dims.heightPx,
    widthPt: dims.widthPt,
    heightPt: dims.heightPt,
  };
}

async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Canvas PNG encoding failed."))),
      "image/png"
    );
  });
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  // Dropping both dimensions frees the backing store immediately
  canvas.width = 0;
  canvas.height = 0;
}

function getExportDims(kind: ExportKind, paperSize: PaperSize): PageDimensions {
  const effective: "letter" | "a4" = paperSize === "a4" ? "a4" : "letter";
  if (kind === "floor-plan" || kind === "table-numbers") return LANDSCAPE_DIMS[effective];
  return PAPER_DIMS[kind === "poster" ? paperSize : effective];
}

/* ------------------------------------------------------------------ */
/* 1. Entrance Seating Poster                                          */
/* ------------------------------------------------------------------ */

type PosterRowItem =
  | { kind: "letter"; letter: string }
  | { kind: "guest"; name: string; tableName: string };

type PosterTableBlock = { table: SeatingTable; guests: Guest[] };

type PosterLayout =
  | { mode: "empty" }
  | { mode: "alpha"; pages: PosterRowItem[][][]; cols: number }
  | { mode: "table"; pages: PosterTableBlock[][][]; cols: number };

function buildPosterLayout(
  plan: SeatingPlan,
  opts: { sortMode: PosterSortMode; paperSize: PaperSize },
  dims: PageDimensions
): PosterLayout {
  const scale = dims.widthPx / 1700;
  const tableNameById = new Map(plan.tables.map((t) => [t.id, t.name]));
  const seatedGuests = plan.guests.filter((g) => g.tableId && tableNameById.has(g.tableId));

  if (opts.sortMode === "alphabetical") {
    const sorted = [...seatedGuests].sort((a, b) =>
      compareGuestsForAlphabeticalPoster(a.name, b.name)
    );
    if (sorted.length === 0) return { mode: "empty" };

    const items: PosterRowItem[] = [];
    let currentLetter = "";
    for (const g of sorted) {
      const sortKey = getLastNameSortKey(g.name);
      const letter = getAlphabetBucket(sortKey);
      if (letter !== currentLetter) {
        currentLetter = letter;
        items.push({ kind: "letter", letter });
      }
      items.push({
        kind: "guest",
        name: g.name,
        tableName: tableNameById.get(g.tableId!) || "",
      });
    }

    const cols = opts.paperSize === "24x36" ? 3 : sorted.length > 48 ? 3 : 2;
    const rowHeight = Math.round((cols === 3 ? 44 : 50) * scale);
    const letterHeight = Math.round((cols === 3 ? 56 : 62) * scale);
    const contentTop = Math.round((plan.subtitle ? 364 : 328) * scale);
    const contentBottom = dims.heightPx - Math.round(140 * scale);

    const pages: PosterRowItem[][][] = [];
    let currentPage: PosterRowItem[][] = Array.from({ length: cols }, () => []);
    let colIdx = 0;
    let y = contentTop;

    for (const item of items) {
      const requiredHeight = item.kind === "letter" ? letterHeight + rowHeight : rowHeight;
      if (y + requiredHeight > contentBottom && currentPage[colIdx].length > 0) {
        colIdx += 1;
        y = contentTop;
        if (colIdx >= cols) {
          pages.push(currentPage);
          currentPage = Array.from({ length: cols }, () => []);
          colIdx = 0;
        }
      }
      currentPage[colIdx].push(item);
      y += item.kind === "letter" ? letterHeight : rowHeight;
    }
    pages.push(currentPage);
    return { mode: "alpha", pages, cols };
  }

  const populatedTables = plan.tables
    .map((t) => ({ table: t, guests: sortGuestsBySeat(t, plan) }))
    .filter((entry) => entry.guests.length > 0);
  if (populatedTables.length === 0) return { mode: "empty" };

  const cols = populatedTables.length >= 6 || opts.paperSize === "24x36" ? 3 : 2;
  const contentTop = Math.round((plan.subtitle ? 364 : 328) * scale);
  const contentBottom = dims.heightPx - Math.round(140 * scale);
  const lineH = Math.round((cols === 3 ? 38 : 42) * scale);
  const cardGap = Math.round(28 * scale);
  const cardBaseH = Math.round(84 * scale);

  const pages: PosterTableBlock[][][] = [];
  let pageCols: PosterTableBlock[][] = Array.from({ length: cols }, () => []);
  let colIdx = 0;
  let y = contentTop;

  for (const block of populatedTables) {
    const cardH = cardBaseH + block.guests.length * lineH;
    const blockH = cardH + cardGap;
    if (y + blockH > contentBottom && pageCols[colIdx].length > 0) {
      colIdx += 1;
      y = contentTop;
      if (colIdx >= cols) {
        pages.push(pageCols);
        pageCols = Array.from({ length: cols }, () => []);
        colIdx = 0;
      }
    }
    pageCols[colIdx].push(block);
    y += blockH;
  }
  pages.push(pageCols);
  return { mode: "table", pages, cols };
}

/** Seat-order guest list honoring real seatIndex slots (sparse seats included). */
function sortGuestsBySeat(table: SeatingTable, plan: SeatingPlan): Guest[] {
  return buildSeatSlotMap(table, plan.guests).filter((g): g is Guest => Boolean(g));
}

function drawPosterFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  palette: PosterThemeMeta,
  title: string,
  subtitle: string,
  pageNumber: number,
  totalPages: number,
  fonts: { sans: string; serif: string; locale?: Locale }
): number {
  const scale = w / 1700;
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, w, h);

  const pad1 = Math.round(54 * scale);
  const pad2 = Math.round(70 * scale);
  ctx.strokeStyle = palette.frame;
  ctx.lineWidth = Math.max(2, 3 * scale);
  ctx.strokeRect(pad1, pad1, w - pad1 * 2, h - pad1 * 2);
  ctx.lineWidth = Math.max(1.2, 1.5 * scale);
  ctx.strokeRect(pad2, pad2, w - pad2 * 2, h - pad2 * 2);

  // Subtle top arch ornament for Terracotta theme (kept cleanly inside inner frame)
  if (palette.id === "terracotta") {
    ctx.strokeStyle = palette.subtle;
    ctx.lineWidth = 2 * scale;
    ctx.beginPath();
    ctx.arc(w / 2, Math.round(245 * scale), Math.round(150 * scale), Math.PI, 0);
    ctx.stroke();
  }

  ctx.textAlign = "center";
  ctx.fillStyle = palette.accent;
  ctx.font = `600 ${Math.round(22 * scale)}px ${fonts.sans}`;
  ctx.fillText(getExportCopy(fonts.locale ?? "en").text("FIND YOUR SEAT"), w / 2, Math.round(146 * scale));

  ctx.fillStyle = palette.ink;
  ctx.font = `700 ${Math.round(62 * scale)}px ${fonts.serif}`;
  ctx.fillText(fitText(ctx, title || getExportCopy(fonts.locale ?? "en").text("Seating Chart"), w - Math.round(260 * scale)), w / 2, Math.round(224 * scale));

  if (subtitle) {
    ctx.fillStyle = palette.muted;
    ctx.font = `400 ${Math.round(26 * scale)}px ${fonts.sans}`;
    ctx.fillText(fitText(ctx, subtitle, w - Math.round(260 * scale)), w / 2, Math.round(272 * scale));
  }

  const divY = Math.round((subtitle ? 308 : 272) * scale);
  ctx.strokeStyle = palette.frame;
  ctx.lineWidth = 2 * scale;
  ctx.beginPath();
  ctx.moveTo(w / 2 - Math.round(140 * scale), divY);
  ctx.lineTo(w / 2 + Math.round(140 * scale), divY);
  ctx.stroke();

  if (totalPages > 1) {
    ctx.fillStyle = palette.muted;
    ctx.font = `400 ${Math.round(18 * scale)}px ${fonts.sans}`;
    ctx.fillText(fonts.locale === "zh" ? `第 ${pageNumber} / ${totalPages} 页` : `Page ${pageNumber} of ${totalPages}`, w / 2, h - Math.round(92 * scale));
  }

  return divY + Math.round(56 * scale);
}

function drawPosterEmptyPage(
  ctx: CanvasRenderingContext2D,
  dims: PageDimensions,
  palette: PosterThemeMeta,
  plan: SeatingPlan,
  fonts: { sans: string; serif: string; locale?: Locale }
): void {
  const scale = dims.widthPx / 1700;
  const topY = drawPosterFrame(ctx, dims.widthPx, dims.heightPx, palette, plan.title, plan.subtitle, 1, 1, fonts);
  ctx.textAlign = "center";
  ctx.fillStyle = palette.muted;
  ctx.font = `400 ${Math.round(28 * scale)}px ${fonts.sans}`;
  ctx.fillText(
    getExportCopy(fonts.locale ?? "en").text("Assign guests to tables to populate your entrance seating poster."),
    dims.widthPx / 2,
    topY + Math.round(120 * scale)
  );
}

function drawPosterPage(
  ctx: CanvasRenderingContext2D,
  dims: PageDimensions,
  palette: PosterThemeMeta,
  plan: SeatingPlan,
  layout: Exclude<PosterLayout, { mode: "empty" }>,
  pageIndex: number,
  fonts: { sans: string; serif: string; locale?: Locale }
): void {
  const scale = dims.widthPx / 1700;
  const totalPages = layout.pages.length;
  const startY = drawPosterFrame(
    ctx,
    dims.widthPx,
    dims.heightPx,
    palette,
    plan.title,
    plan.subtitle,
    pageIndex + 1,
    totalPages,
    fonts
  );

  if (layout.mode === "alpha") {
    const { cols } = layout;
    const rowHeight = Math.round((cols === 3 ? 44 : 50) * scale);
    const letterHeight = Math.round((cols === 3 ? 56 : 62) * scale);
    const marginX = Math.round(120 * scale);
    const colGap = Math.round(56 * scale);
    const colWidth = (dims.widthPx - marginX * 2 - colGap * (cols - 1)) / cols;
    const pageCols = layout.pages[pageIndex];

    pageCols.forEach((colItems, cIdx) => {
      const colX = marginX + cIdx * (colWidth + colGap);
      let curY = startY;
      for (const item of colItems) {
        if (item.kind === "letter") {
          ctx.textAlign = "left";
          ctx.fillStyle = palette.accent;
          ctx.font = `700 ${Math.round((cols === 3 ? 30 : 34) * scale)}px ${fonts.serif}`;
          ctx.fillText(item.letter, colX, curY + Math.round(34 * scale));
          ctx.strokeStyle = palette.subtle;
          ctx.lineWidth = 1.5 * scale;
          ctx.beginPath();
          ctx.moveTo(colX, curY + Math.round(44 * scale));
          ctx.lineTo(colX + colWidth, curY + Math.round(44 * scale));
          ctx.stroke();
          curY += letterHeight;
        } else {
          const fontSize = Math.round((cols === 3 ? 21 : 24) * scale);
          ctx.font = `500 ${fontSize}px ${fonts.sans}`;
          const tableMaxW = colWidth * 0.38;
          const tableStr = fitText(ctx, item.tableName, tableMaxW);
          const tableW = ctx.measureText(tableStr).width;
          const nameMaxW = colWidth - tableW - Math.round(24 * scale);
          const nameStr = fitText(ctx, item.name, nameMaxW);

          ctx.textAlign = "left";
          ctx.fillStyle = palette.ink;
          ctx.fillText(nameStr, colX, curY + Math.round(30 * scale));

          ctx.textAlign = "right";
          ctx.fillStyle = palette.muted;
          ctx.font = `600 ${Math.max(14, fontSize - 2)}px ${fonts.sans}`;
          ctx.fillText(tableStr, colX + colWidth, curY + Math.round(30 * scale));

          curY += rowHeight;
        }
      }
    });
    return;
  }

  const { cols } = layout;
  const marginX = Math.round(116 * scale);
  const colGap = Math.round(48 * scale);
  const colWidth = (dims.widthPx - marginX * 2 - colGap * (cols - 1)) / cols;
  const lineH = Math.round((cols === 3 ? 38 : 42) * scale);
  const cardGap = Math.round(28 * scale);
  const cardBaseH = Math.round(84 * scale);
  const pageCols = layout.pages[pageIndex];

  pageCols.forEach((blocks, cIdx) => {
    const colX = marginX + cIdx * (colWidth + colGap);
    let curY = startY;
    for (const block of blocks) {
      const cardH = cardBaseH + block.guests.length * lineH;
      ctx.fillStyle = palette.cardBg;
      ctx.strokeStyle = palette.subtle;
      ctx.lineWidth = 2 * scale;
      ctx.beginPath();
      ctx.roundRect(colX, curY, colWidth, cardH, Math.round(14 * scale));
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.fillStyle = palette.accent;
      ctx.font = `700 ${Math.round((cols === 3 ? 28 : 32) * scale)}px ${fonts.serif}`;
      ctx.fillText(
        fitText(ctx, block.table.name, colWidth - Math.round(36 * scale)),
        colX + colWidth / 2,
        curY + Math.round(42 * scale)
      );

      ctx.strokeStyle = palette.subtle;
      ctx.lineWidth = 1.5 * scale;
      ctx.beginPath();
      ctx.moveTo(colX + Math.round(28 * scale), curY + Math.round(58 * scale));
      ctx.lineTo(colX + colWidth - Math.round(28 * scale), curY + Math.round(58 * scale));
      ctx.stroke();

      ctx.fillStyle = palette.ink;
      ctx.font = `400 ${Math.round((cols === 3 ? 21 : 24) * scale)}px ${fonts.sans}`;
      block.guests.forEach((guest, gIdx) => {
        ctx.fillText(
          fitText(ctx, guest.name, colWidth - Math.round(36 * scale)),
          colX + colWidth / 2,
          curY + Math.round(94 * scale) + gIdx * lineH
        );
      });

      curY += cardH + cardGap;
    }
  });
}

/* ------------------------------------------------------------------ */
/* 2. 2D Venue Setup Floor Plan (Landscape US Letter / A4)             */
/* ------------------------------------------------------------------ */

function drawFloorPlanPage(
  ctx: CanvasRenderingContext2D,
  dims: PageDimensions,
  plan: SeatingPlan,
  fonts: { sans: string; serif: string; locale?: Locale },
  options?: ExportRenderOptions
): void {
  const w = dims.widthPx;
  const h = dims.heightPx;
  const marginX = 88;

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, w, h);

  // Architectural header bar
  ctx.textAlign = "left";
  ctx.fillStyle = "#3D5A4C";
  ctx.font = `700 18px ${fonts.sans}`;
  ctx.fillText(getExportCopy(fonts.locale ?? "en").text("VENUE SETUP FLOOR PLAN"), marginX, 74);

  ctx.fillStyle = "#1C1917";
  ctx.font = `700 44px ${fonts.serif}`;
  ctx.fillText(fitText(ctx, plan.title || getExportCopy(fonts.locale ?? "en").text("Seating Floor Plan"), w - 600), marginX, 126);

  const seatedCount = plan.guests.filter((g) => g.tableId).length;
  const totalCap = plan.tables.reduce((s, t) => s + t.capacity, 0);
  const needs = computeSpecialNeedsSummary(plan.guests);
  const hcCount = needs.find((n) => n.tag === "high-chair")?.count ?? 0;
  const adaCount = needs.find((n) => n.tag === "wheelchair")?.count ?? 0;

  ctx.fillStyle = "#57534E";
  ctx.font = `500 20px ${fonts.sans}`;
  ctx.fillText(
    `${plan.subtitle ? `${plan.subtitle} · ` : ""}${fonts.locale === "zh" ? "场地：" : "Room: "}${plan.room.width} × ${plan.room.depth} ${plan.room.unit} · ${seatedCount}/${totalCap} ${fonts.locale === "zh" ? "席 · 桌数：" : "seats across "}${plan.tables.length} ${fonts.locale === "zh" ? "桌" : "tables"}`,
    marginX,
    162
  );

  // Top-right facility callout box
  const boxW = 460;
  ctx.fillStyle = "#FAF8F4";
  ctx.strokeStyle = "#E7E5E4";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(w - marginX - boxW, 56, boxW, 108, 12);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = "left";
  ctx.fillStyle = "#1C1917";
  ctx.font = `700 17px ${fonts.sans}`;
  ctx.fillText(getExportCopy(fonts.locale ?? "en").text("VENUE & RENTAL SUMMARY"), w - marginX - boxW + 20, 88);

  const specCounts = new Map<string, number>();
  for (const t of plan.tables) {
    specCounts.set(t.sizeLabel, (specCounts.get(t.sizeLabel) || 0) + 1);
  }
  const specLine = Array.from(specCounts.entries())
    .map(([label, cnt]) => `${cnt}× ${label}`)
    .join(" · ");
  ctx.fillStyle = "#57534E";
  ctx.font = `500 17px ${fonts.sans}`;
  ctx.fillText(fitText(ctx, specLine || (fonts.locale === "zh" ? `${plan.tables.length} 桌` : `${plan.tables.length} tables`), boxW - 40), w - marginX - boxW + 20, 118);
  ctx.fillText(
    fonts.locale === "zh" ? `婴儿椅：${hcCount} · 轮椅通道：${adaCount}` : `High Chairs: ${hcCount}   ·   Wheelchair Access: ${adaCount}`,
    w - marginX - boxW + 20,
    146
  );

  // Room blueprint frame, scaled uniformly to the real content bounds so
  // 60-table layouts stay overlap-free on one landscape sheet.
  const canvasH = getPlanCanvasHeight(plan.tables, plan.landmarks, plan.room);
  const roomDrawW = w - marginX * 2;
  const roomDrawH = h - 320;
  const scale = Math.min(roomDrawW / ROOM_WIDTH, roomDrawH / canvasH);
  const frameW = ROOM_WIDTH * scale;
  const frameH = canvasH * scale;
  const frameX = marginX + (roomDrawW - frameW) / 2;
  const frameY = 196 + (roomDrawH - frameH) / 2;
  // Geometry unit (1 = the classic Letter look) and clamped font scale
  const u = scale / 2.024;
  const fk = Math.min(1, Math.max(0.5, u));

  ctx.fillStyle = "#FAF8F4";
  ctx.fillRect(frameX, frameY, frameW, frameH);
  if (options?.floorplanOverlay) {
    const ov = options.floorplanOverlay;
    const r = computeContainRect(frameW, frameH, ov.width, ov.height);
    ctx.save(); ctx.beginPath(); ctx.rect(frameX, frameY, frameW, frameH); ctx.clip();
    ctx.globalAlpha = Math.max(0.05, Math.min(1, ov.opacity));
    ctx.drawImage(ov.image, frameX + r.x, frameY + r.y, r.w, r.h);
    ctx.restore();
  }
  ctx.strokeStyle = "#1C1917";
  ctx.lineWidth = 3;
  ctx.strokeRect(frameX, frameY, frameW, frameH);

  // Subtle architectural grid
  ctx.strokeStyle = "#E7E5E4";
  ctx.lineWidth = 1;
  for (let gx = 100; gx < ROOM_WIDTH; gx += 100) {
    ctx.beginPath();
    ctx.moveTo(frameX + gx * scale, frameY);
    ctx.lineTo(frameX + gx * scale, frameY + frameH);
    ctx.stroke();
  }
  for (let gy = 80; gy < canvasH; gy += 80) {
    ctx.beginPath();
    ctx.moveTo(frameX, frameY + gy * scale);
    ctx.lineTo(frameX + frameW, frameY + gy * scale);
    ctx.stroke();
  }

  // Dimension ticks (both width and depth)
  ctx.fillStyle = "#57534E";
  ctx.font = `600 ${Math.round(17 * Math.max(0.8, fk))}px ${fonts.sans}`;
  ctx.textAlign = "center";
  ctx.fillText(`${plan.room.width} ${plan.room.unit}`, frameX + frameW / 2, frameY + frameH + 30);

  ctx.save();
  ctx.translate(frameX - 28, frameY + frameH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(`${plan.room.depth} ${plan.room.unit}`, 0, 0);
  ctx.restore();

  if (plan.tables.length === 0) {
    ctx.textAlign = "center";
    ctx.fillStyle = "#78716C";
    ctx.font = `500 26px ${fonts.sans}`;
    ctx.fillText(
      getExportCopy(fonts.locale ?? "en").text("Add tables on the Floor Plan to populate your venue setup diagram."),
      frameX + frameW / 2,
      frameY + frameH / 2
    );
  }

  // Draw landmarks
  for (const lm of plan.landmarks) {
    const lx = frameX + lm.x * scale;
    const ly = frameY + lm.y * scale;
    const lw = lm.width * scale;
    const lh = lm.height * scale;
    ctx.save();
    ctx.fillStyle = "#FFFFFF";
    ctx.strokeStyle = "#78716C";
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.roundRect(lx, ly, lw, lh, 12);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.textAlign = "center";
    ctx.fillStyle = "#44403C";
    ctx.font = `700 ${Math.round(18 * Math.max(0.7, fk))}px ${fonts.sans}`;
    ctx.fillText(fitText(ctx, lm.label.toUpperCase(), lw - 16), lx + lw / 2, ly + lh / 2 + 6);
  }

  // Draw tables + seat dots (real seatIndex slots) + facility badges
  for (const table of plan.tables) {
    const cx = frameX + table.x * scale;
    const cy = frameY + table.y * scale;
    const slots = buildSeatSlotMap(table, plan.guests);
    const seated = slots.filter((g): g is Guest => Boolean(g));
    const tableHc = seated.filter((g) => g.needs.includes("high-chair")).length;
    const tableAda = seated.filter((g) => g.needs.includes("wheelchair")).length;
    const isVert = table.orientation === "vertical";

    // Draw seat dots first (scale down slightly for high-capacity 16-24 seat tables)
    const dotRadius = Math.max(3.5, (table.capacity > 14 ? 6.5 : 9) * fk);
    if (table.shape === "round") {
      const r = 84 * u;
      for (let i = 0; i < table.capacity; i++) {
        const angle = (Math.PI * 2 * i) / table.capacity - Math.PI / 2;
        const dx = cx + Math.cos(angle) * r;
        const dy = cy + Math.sin(angle) * r;
        const occupant = slots[i];
        ctx.beginPath();
        ctx.arc(dx, dy, dotRadius, 0, Math.PI * 2);
        ctx.fillStyle = occupant ? getGroupColor(occupant.group) : "#FFFFFF";
        ctx.fill();
        ctx.strokeStyle = occupant ? "#FFFFFF" : "#A8A29E";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(cx, cy, 66 * u, 0, Math.PI * 2);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.strokeStyle = "#3D5A4C";
      ctx.lineWidth = 3;
      ctx.stroke();
    } else {
      const bw =
        (table.shape === "pod"
          ? 148
          : table.shape === "head"
            ? isVert
              ? 92
              : 240
            : isVert
              ? 100
              : 210) * u;
      const bh =
        (table.shape === "pod"
          ? 104
          : table.shape === "head"
            ? isVert
              ? 230
              : 88
            : isVert
              ? 200
              : 96) * u;

      // Seat dots along sides
      const isHead = table.shape === "head";
      const sideA = isHead ? table.capacity : Math.ceil(table.capacity / 2);
      const sideB = table.capacity - sideA;
      let seatCursor = 0;

      const drawDot = (px: number, py: number, occupant: Guest | null) => {
        ctx.beginPath();
        ctx.arc(px, py, dotRadius, 0, Math.PI * 2);
        ctx.fillStyle = occupant ? getGroupColor(occupant.group) : "#FFFFFF";
        ctx.fill();
        ctx.strokeStyle = occupant ? "#FFFFFF" : "#A8A29E";
        ctx.lineWidth = 2;
        ctx.stroke();
      };

      if (isVert && table.shape !== "pod") {
        for (let i = 0; i < sideA; i++) {
          const dy = cy - bh / 2 + 24 * u + ((bh - 48 * u) * i) / Math.max(1, sideA - 1);
          drawDot(cx - bw / 2 - 16 * u, sideA === 1 ? cy : dy, slots[seatCursor++]);
        }
        for (let i = 0; i < sideB; i++) {
          const dy = cy - bh / 2 + 24 * u + ((bh - 48 * u) * i) / Math.max(1, sideB - 1);
          drawDot(cx + bw / 2 + 16 * u, sideB === 1 ? cy : dy, slots[seatCursor++]);
        }
      } else {
        for (let i = 0; i < sideA; i++) {
          const dx = cx - bw / 2 + 24 * u + ((bw - 48 * u) * i) / Math.max(1, sideA - 1);
          drawDot(sideA === 1 ? cx : dx, cy - bh / 2 - 16 * u, slots[seatCursor++]);
        }
        for (let i = 0; i < sideB; i++) {
          const dx = cx - bw / 2 + 24 * u + ((bw - 48 * u) * i) / Math.max(1, sideB - 1);
          drawDot(sideB === 1 ? cx : dx, cy + bh / 2 + 16 * u, slots[seatCursor++]);
        }
      }

      ctx.fillStyle = table.shape === "head" ? "#F0F5F2" : "#FFFFFF";
      ctx.strokeStyle = "#3D5A4C";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(cx - bw / 2, cy - bh / 2, bw, bh, 14 * u);
      ctx.fill();
      ctx.stroke();
    }

    // Table label + spec + occupancy
    const maxLabelW = (table.shape === "round" ? 116 : isVert ? 86 : 185) * Math.max(0.55, u);
    ctx.textAlign = "center";
    ctx.fillStyle = "#1C1917";
    ctx.font = `700 ${Math.round(18 * Math.max(0.6, fk))}px ${fonts.sans}`;
    ctx.fillText(fitText(ctx, table.name, Math.max(50, maxLabelW)), cx, cy - 8 * u);

    ctx.fillStyle = "#57534E";
    ctx.font = `500 ${Math.round(14 * Math.max(0.6, fk))}px ${fonts.sans}`;
    ctx.fillText(fitText(ctx, table.sizeLabel, Math.max(50, maxLabelW)), cx, cy + 12 * u);

    ctx.fillStyle = "#3D5A4C";
    ctx.font = `700 ${Math.round(14 * Math.max(0.6, fk))}px ${fonts.sans}`;
    const facParts: string[] = [];
    if (tableHc > 0) facParts.push(fonts.locale === "zh" ? `${tableHc} 婴儿椅` : `${tableHc} HC`);
    if (tableAda > 0) facParts.push(fonts.locale === "zh" ? `${tableAda} 轮椅` : `${tableAda} ADA`);
    ctx.fillText(
      fitText(
        ctx,
        `${seated.length}/${table.capacity}${facParts.length ? ` · ${facParts.join(" ")}` : ""}`,
        Math.max(50, maxLabelW)
      ),
      cx,
      cy + 30 * u
    );
  }

  // Bottom Legend
  const entreeTotals = computeEntreeSummary(plan.guests);
  const entreeStr =
    entreeTotals.length > 0
      ? `${fonts.locale === "zh" ? "主菜：" : "Entrees: "}${entreeTotals.map((e) => `${getExportCopy(fonts.locale ?? "en").entree(e.entree)} (${e.count})`).join(" · ")}`
      : getExportCopy(fonts.locale ?? "en").text("Standard meal service");
  ctx.textAlign = "left";
  ctx.fillStyle = "#57534E";
  ctx.font = `500 17px ${fonts.sans}`;
  ctx.fillText(fitText(ctx, entreeStr, w - marginX * 2), marginX, h - 52);
}

/* ------------------------------------------------------------------ */
/* 3. Venue & Catering Table Roster (dynamic wrapping, no ellipsis)    */
/* ------------------------------------------------------------------ */

interface CateringRowLayout {
  seat: string;
  name: string;
  household: string;
  entree: string;
  entreeColor: string;
  needsLines: string[];
  notesLines: string[];
  height: number;
}

type CateringEntry =
  | { kind: "header"; title: string; subtitle: string; height: number }
  | { kind: "row"; row: CateringRowLayout; height: number }
  | { kind: "empty"; height: number }
  | { kind: "gap"; height: number };

const CATERING_MARGIN_X = 92;
const CATERING_FIRST_PAGE_START = 334;
const CATERING_LATER_PAGE_START = 184;
const CATERING_HEADER_HEIGHT = 56;
const CATERING_EMPTY_HEIGHT = 58;
const CATERING_GAP_HEIGHT = 22;
const CATERING_LINE_HEIGHT = 22;

const cateringCache = new WeakMap<SeatingPlan, Map<string, CateringEntry[][]>>();
function buildCateringLayout(plan: SeatingPlan, dims: PageDimensions, fonts = getResolvedFonts(), locale: Locale = "en"): CateringEntry[][] {
  const effectiveLocale: Locale = fonts.locale ?? locale;
  const signature = JSON.stringify([dims, fonts, effectiveLocale]);
  const cached = cateringCache.get(plan)?.get(signature);
  if (cached) return cached;
  const contentW = dims.widthPx - CATERING_MARGIN_X * 2;
  const needsFont = `700 17px ${fonts.sans}`;
  const notesFont = `400 17px ${fonts.sans}`;
  const notesWidth = Math.max(140, contentW - 1125 - 8);
  const bottomLimit = dims.heightPx - 110;

  const makeRow = (
    seat: string,
    g: Guest
  ): CateringRowLayout => {
    const needsText = g.needs.map((n) => getExportCopy(effectiveLocale).need(n)).join(", ");
    const needsLines = wrapText(needsText, 270, needsFont);
    const notesLines = wrapText(g.notes, notesWidth, notesFont);
    const maxLines = Math.max(needsLines.length, notesLines.length, 1);
    return {
      seat,
      name: g.name,
      household: g.household || g.group,
      entree: g.entree === "standard" ? "" : getExportCopy(effectiveLocale).entree(g.entree),
      entreeColor: ENTREE_LABELS[g.entree].color,
      needsLines,
      notesLines,
      height: maxLines <= 1 ? 42 : 20 + maxLines * CATERING_LINE_HEIGHT,
    };
  };

  const sections: Array<{ title: string; subtitle: string; rows: CateringRowLayout[] }> = [];
  for (const t of plan.tables) {
    const slots = buildSeatSlotMap(t, plan.guests);
    const rows: CateringRowLayout[] = [];
    slots.forEach((g, idx) => {
      if (g) rows.push(makeRow(`#${idx + 1}`, g));
    });
    sections.push({
      title: t.name,
      subtitle: effectiveLocale === "zh" ? `${rows.length}/${t.capacity} 席 · ${t.sizeLabel}` : `${rows.length}/${t.capacity} seats · ${t.sizeLabel}`,
      rows,
    });
  }

  const unseated = plan.guests.filter((g) => !g.tableId);
  if (unseated.length > 0) {
    sections.push({
      title: getExportCopy(effectiveLocale).text("Unseated Guests"),
      subtitle: effectiveLocale === "zh" ? `${unseated.length} 位宾客尚未排座` : `${unseated.length} guests not yet assigned`,
      rows: unseated.map((g) => makeRow("—", g)),
    });
  }

  const pages: CateringEntry[][] = [];
  let entries: CateringEntry[] = [];
  let y = CATERING_FIRST_PAGE_START;

  const startNewPage = (continuedTitle: string | null) => {
    pages.push(entries);
    entries = [];
    y = CATERING_LATER_PAGE_START;
    if (continuedTitle) {
      entries.push({
        kind: "header",
        title: effectiveLocale === "zh" ? `${continuedTitle}（续）` : `${continuedTitle} (continued)`,
        subtitle: "",
        height: CATERING_HEADER_HEIGHT,
      });
      y += CATERING_HEADER_HEIGHT;
    }
  };

  for (const sec of sections) {
    const firstRowH = sec.rows.length > 0 ? sec.rows[0].height : CATERING_EMPTY_HEIGHT;
    if (y + CATERING_HEADER_HEIGHT + firstRowH > bottomLimit && entries.length > 0) {
      startNewPage(null);
    }
    entries.push({ kind: "header", title: sec.title, subtitle: sec.subtitle, height: CATERING_HEADER_HEIGHT });
    y += CATERING_HEADER_HEIGHT;

    if (sec.rows.length === 0) {
      if (y + CATERING_EMPTY_HEIGHT > bottomLimit && entries.length > 1) {
        startNewPage(sec.title);
      }
      entries.push({ kind: "empty", height: CATERING_EMPTY_HEIGHT });
      y += CATERING_EMPTY_HEIGHT;
    } else {
      const maxLinesPerRow = Math.floor((bottomLimit - CATERING_FIRST_PAGE_START - CATERING_HEADER_HEIGHT - 20) / CATERING_LINE_HEIGHT);
      const safeRows = sec.rows.flatMap(row => {
        const count = Math.max(row.needsLines.length, row.notesLines.length, 1);
        const parts: CateringRowLayout[] = [];
        for (let offset = 0; offset < count; offset += maxLinesPerRow) {
          const needsLines = row.needsLines.slice(offset, offset + maxLinesPerRow);
          const notesLines = row.notesLines.slice(offset, offset + maxLinesPerRow);
          parts.push({ ...row, needsLines, notesLines, height: 20 + Math.max(needsLines.length, notesLines.length, 1) * CATERING_LINE_HEIGHT });
        }
        return count <= maxLinesPerRow ? [row] : parts;
      });
      for (const row of safeRows) {
        if (y + row.height > bottomLimit && entries.length > 0) {
          startNewPage(sec.title);
        }
        entries.push({ kind: "row", row, height: row.height });
        y += row.height;
      }
    }
    entries.push({ kind: "gap", height: CATERING_GAP_HEIGHT });
    y += CATERING_GAP_HEIGHT;
  }
  pages.push(entries);

  const nonEmpty = pages.filter((p) => p.length > 0);
  const result = nonEmpty.length > 0 ? nonEmpty : [[]];
  const layouts = cateringCache.get(plan) ?? new Map<string, CateringEntry[][]>();
  layouts.set(signature, result);
  cateringCache.set(plan, layouts);
  return result;
}

function drawCateringPage(
  ctx: CanvasRenderingContext2D,
  dims: PageDimensions,
  plan: SeatingPlan,
  fonts: { sans: string; serif: string; locale?: Locale },
  entries: CateringEntry[],
  pageNum: number,
  isFirstPage: boolean
): void {
  const marginX = CATERING_MARGIN_X;
  const contentW = dims.widthPx - marginX * 2;
  const entreeTotals = computeEntreeSummary(plan.guests);
  const needTotals = computeSpecialNeedsSummary(plan.guests);
  const seatedCount = plan.guests.filter((g) => g.tableId).length;

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, dims.widthPx, dims.heightPx);

  ctx.textAlign = "left";
  ctx.fillStyle = "#1C1917";
  ctx.font = `700 42px ${fonts.serif}`;
  ctx.fillText(fitText(ctx, `${plan.title} — ${getExportCopy(fonts.locale ?? "en").text("Venue & Catering Roster")}`, contentW), marginX, 114);

  ctx.fillStyle = "#57534E";
  ctx.font = `500 21px ${fonts.sans}`;
  ctx.fillText(
    `${plan.subtitle ? `${plan.subtitle} · ` : ""}${seatedCount}/${plan.guests.length} ${fonts.locale === "zh" ? "已入座 · 场地" : "seated · Room"} ${plan.room.width}×${plan.room.depth} ${plan.room.unit}`,
    marginX,
    152
  );

  let y = 184;
  if (isFirstPage) {
    ctx.fillStyle = "#FAF8F4";
    ctx.strokeStyle = "#E7E5E4";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(marginX, y, contentW, 124, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#3D5A4C";
    ctx.font = `700 17px ${fonts.sans}`;
    ctx.fillText(getExportCopy(fonts.locale ?? "en").text("ENTR\u00c9E COUNTS & ALLERGY / CHAIR TOTALS"), marginX + 24, y + 32);

    ctx.fillStyle = "#1C1917";
    ctx.font = `600 20px ${fonts.sans}`;
    const entreeLine =
      entreeTotals.length > 0
        ? `${fonts.locale === "zh" ? "主菜：" : "Entrees: "}${entreeTotals.map((d) => `${getExportCopy(fonts.locale ?? "en").entree(d.entree)}: ${d.count}`).join("  ·  ")}`
        : getExportCopy(fonts.locale ?? "en").text("Entrees: Standard meal service");
    ctx.fillText(fitText(ctx, entreeLine, contentW - 48), marginX + 24, y + 66);

    ctx.fillStyle = "#9A3412";
    ctx.font = `600 19px ${fonts.sans}`;
    const needsLine =
      needTotals.length > 0
        ? `${fonts.locale === "zh" ? "过敏与座椅：" : "Allergies & Chairs: "}${needTotals.map((n) => `${getExportCopy(fonts.locale ?? "en").need(n.tag)}: ${n.count}`).join("  ·  ")}`
        : getExportCopy(fonts.locale ?? "en").text("Allergies & Venue Needs: None marked");
    ctx.fillText(fitText(ctx, needsLine, contentW - 48), marginX + 24, y + 100);
    y = CATERING_FIRST_PAGE_START;
  }

  let rowIndex = 0;
  for (const entry of entries) {
    if (entry.kind === "gap") {
      y += entry.height;
      continue;
    }
    if (entry.kind === "header") {
      ctx.fillStyle = "#1C1917";
      ctx.beginPath();
      ctx.roundRect(marginX, y, contentW, 48, 10);
      ctx.fill();

      ctx.textAlign = "left";
      ctx.fillStyle = "#FAF8F4";
      ctx.font = `700 21px ${fonts.sans}`;
      ctx.fillText(fitText(ctx, entry.title, contentW * 0.56), marginX + 20, y + 31);

      if (entry.subtitle) {
        ctx.textAlign = "right";
        ctx.fillStyle = "#D6D3D1";
        ctx.font = `500 18px ${fonts.sans}`;
        ctx.fillText(entry.subtitle, marginX + contentW - 20, y + 31);
      }
      y += entry.height;
      continue;
    }
    if (entry.kind === "empty") {
      ctx.textAlign = "left";
      ctx.fillStyle = "#A8A29E";
      ctx.font = `400 19px ${fonts.sans}`;
      ctx.fillText(getExportCopy(fonts.locale ?? "en").text("No guests assigned to this table."), marginX + 20, y + 26);
      y += entry.height;
      continue;
    }

    const r = entry.row;
    if (rowIndex % 2 === 1) {
      ctx.fillStyle = "#FAF8F4";
      ctx.fillRect(marginX, y, contentW, entry.height);
    }
    rowIndex += 1;

    ctx.textAlign = "left";
    ctx.fillStyle = "#78716C";
    ctx.font = `600 17px ${fonts.sans}`;
    ctx.fillText(fitText(ctx, r.seat, 60), marginX + 14, y + 28);

    ctx.fillStyle = "#1C1917";
    ctx.font = `600 19px ${fonts.sans}`;
    ctx.fillText(fitText(ctx, r.name, 330), marginX + 76, y + 28);

    ctx.fillStyle = "#57534E";
    ctx.font = `400 18px ${fonts.sans}`;
    ctx.fillText(fitText(ctx, r.household, 220), marginX + 420, y + 28);

    if (r.entree) {
      ctx.fillStyle = r.entreeColor;
      ctx.font = `700 17px ${fonts.sans}`;
      ctx.fillText(fitText(ctx, r.entree, 165), marginX + 655, y + 28);
    }

    // Special Needs and Notes wrap to real measured lines — never ellipsized
    if (r.needsLines.length > 0) {
      ctx.fillStyle = "#B91C1C";
      ctx.font = `700 17px ${fonts.sans}`;
      r.needsLines.forEach((line, li) => {
        ctx.fillText(line, marginX + 835, y + 28 + li * CATERING_LINE_HEIGHT);
      });
    }
    if (r.notesLines.length > 0) {
      ctx.fillStyle = "#57534E";
      ctx.font = `400 17px ${fonts.sans}`;
      r.notesLines.forEach((line, li) => {
        ctx.fillText(line, marginX + 1120, y + 28 + li * CATERING_LINE_HEIGHT);
      });
    }

    y += entry.height;
  }

  ctx.textAlign = "right";
  ctx.fillStyle = "#78716C";
  ctx.font = `400 18px ${fonts.sans}`;
  ctx.fillText(fonts.locale === "zh" ? `第 ${pageNum} 页` : `Page ${pageNum}`, dims.widthPx - marginX, dims.heightPx - 54);
}

/* ------------------------------------------------------------------ */
/* 4. Printable Tent Place Cards (8 cards per sheet)                   */
/* ------------------------------------------------------------------ */

function getPlaceCardList(plan: SeatingPlan): Guest[] {
  const tableNameById = new Map(plan.tables.map((t) => [t.id, t.name]));
  return plan.guests
    .filter((g) => g.tableId && tableNameById.has(g.tableId))
    .sort((a, b) => {
      const tA = tableNameById.get(a.tableId!) || "";
      const tB = tableNameById.get(b.tableId!) || "";
      return (
        tA.localeCompare(tB) ||
        getLastNameSortKey(a.name).localeCompare(getLastNameSortKey(b.name))
      );
    });
}

function drawPlaceCardPage(
  ctx: CanvasRenderingContext2D,
  dims: PageDimensions,
  palette: PosterThemeMeta,
  plan: SeatingPlan,
  opts: ExportRenderOptions,
  cards: Guest[],
  pageIndex: number,
  pageCount: number,
  fonts: { sans: string; serif: string; locale?: Locale }
): void {
  const marginX = 95;
  const marginY = 120;
  const cardW = (dims.widthPx - marginX * 2) / 2;
  const cardH = (dims.heightPx - marginY * 2) / 4;

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, dims.widthPx, dims.heightPx);

  ctx.textAlign = "center";
  ctx.fillStyle = "#78716C";
  ctx.font = `500 18px ${fonts.sans}`;
  ctx.fillText(
    fonts.locale === "zh" ? `沿外侧虚线裁切 · 沿中央点线对折 · 第 ${pageIndex + 1} / ${pageCount} 页` : `Cut along outer dashed lines · Fold along center dotted line · Sheet ${pageIndex + 1} of ${pageCount}`,
    dims.widthPx / 2,
    72
  );

  const perPage = 8;
  const slice = cards.slice(pageIndex * perPage, pageIndex * perPage + perPage);
  if (slice.length === 0) {
    ctx.fillStyle = "#78716C";
    ctx.font = `400 28px ${fonts.sans}`;
    ctx.fillText(
      getExportCopy(fonts.locale ?? "en").text("No place cards match this selection."),
      dims.widthPx / 2,
      dims.heightPx / 2
    );
    return;
  }

  slice.forEach((guest, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = marginX + col * cardW;
    const y = marginY + row * cardH;
    const midY = y + cardH / 2;

    ctx.fillStyle = palette.bg;
    ctx.fillRect(x, y, cardW, cardH);

    ctx.save();
    ctx.strokeStyle = "#A8A29E";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(x, y, cardW, cardH);

    ctx.strokeStyle = "#D6D3D1";
    ctx.setLineDash([3, 6]);
    ctx.beginPath();
    ctx.moveTo(x, midY);
    ctx.lineTo(x + cardW, midY);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = palette.frame;
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 22, midY + 18, cardW - 44, cardH / 2 - 36);

    ctx.textAlign = "center";
    ctx.fillStyle = palette.muted;
    ctx.font = `500 16px ${fonts.sans}`;
    ctx.fillText(fitText(ctx, plan.title, cardW - 88), x + cardW / 2, midY + 58);

    ctx.fillStyle = palette.ink;
    ctx.font = `700 38px ${fonts.serif}`;
    ctx.fillText(fitText(ctx, guest.name, cardW - 84), x + cardW / 2, midY + 126);

    ctx.fillStyle = palette.accent;
    ctx.font = `600 22px ${fonts.sans}`;
    ctx.fillText(
      fitText(
        ctx,
        plan.tables.find((t) => t.id === guest.tableId)?.name || "",
        cardW - 100
      ),
      x + cardW / 2,
      midY + 174
    );

    if (opts.showServerCue) {
      const codes: string[] = [];
      if (guest.entree !== "standard") codes.push(opts.locale === "zh" ? getExportCopy("zh").entree(guest.entree) : ENTREE_LABELS[guest.entree].short);
      for (const n of guest.needs) codes.push(opts.locale === "zh" ? getExportCopy("zh").need(n) : SPECIAL_NEED_LABELS[n].short);
      if (codes.length > 0) {
        ctx.textAlign = "right";
        ctx.fillStyle =
          guest.needs.includes("nut-allergy")
            ? "#B91C1C"
            : guest.entree !== "standard"
              ? ENTREE_LABELS[guest.entree].color
              : palette.accent;
        ctx.font = `700 15px ${fonts.sans}`;
        ctx.fillText(codes.join(" · "), x + cardW - 34, y + cardH - 28);
      }
    }
  });
}

/* ------------------------------------------------------------------ */
/* 5. Printable 5x7" Table Number Signs (2 per sheet)                  */
/* ------------------------------------------------------------------ */

function drawTableNumberPage(
  ctx: CanvasRenderingContext2D,
  dims: PageDimensions,
  palette: PosterThemeMeta,
  plan: SeatingPlan,
  tables: SeatingTable[],
  pageIndex: number,
  pageCount: number,
  fonts: { sans: string; serif: string; locale?: Locale }
): void {
  const signW = 1000; // exact 5.00 inches at 200 DPI
  const signH = 1400; // exact 7.00 inches at 200 DPI
  const gap = 64;
  const startX = (dims.widthPx - (signW * 2 + gap)) / 2;
  const startY = (dims.heightPx - signH) / 2 + 24;

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, dims.widthPx, dims.heightPx);

  ctx.textAlign = "center";
  ctx.fillStyle = "#78716C";
  ctx.font = `500 18px ${fonts.sans}`;
  ctx.fillText(
    fonts.locale === "zh" ? `5×7 英寸桌号牌（100% 原尺寸打印）· 沿虚线裁切 · 第 ${pageIndex + 1} / ${pageCount} 页` : `5×7" Table Number Signs (Exact 5×7 in at 100% print scale) · Cut along dashed border · Sheet ${pageIndex + 1} of ${pageCount}`,
    dims.widthPx / 2,
    68
  );

  const perPage = 2;
  const slice = tables.slice(pageIndex * perPage, pageIndex * perPage + perPage);
  if (slice.length === 0) {
    ctx.fillStyle = "#78716C";
    ctx.font = `400 28px ${fonts.sans}`;
    ctx.fillText(
      getExportCopy(fonts.locale ?? "en").text("Add tables to your floor plan first to generate 5\u00d77\" table number signs."),
      dims.widthPx / 2,
      dims.heightPx / 2
    );
    return;
  }

  slice.forEach((table, idx) => {
    const x = startX + idx * (signW + gap);
    const y = startY;

    ctx.fillStyle = palette.bg;
    ctx.fillRect(x, y, signW, signH);

    ctx.save();
    ctx.strokeStyle = "#A8A29E";
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 8]);
    ctx.strokeRect(x, y, signW, signH);
    ctx.restore();

    ctx.strokeStyle = palette.frame;
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 42, y + 42, signW - 84, signH - 84);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 56, y + 56, signW - 112, signH - 112);

    const numMatch = table.name.match(/^table\s+(\d+)$/i);
    ctx.textAlign = "center";
    ctx.fillStyle = palette.muted;
    ctx.font = `600 22px ${fonts.sans}`;
    ctx.fillText(fitText(ctx, plan.title.toUpperCase(), signW - 160), x + signW / 2, y + 176);

    if (numMatch) {
      ctx.fillStyle = palette.accent;
      ctx.font = `600 32px ${fonts.sans}`;
      ctx.fillText(getExportCopy(fonts.locale ?? "en").text("TABLE"), x + signW / 2, y + 530);

      // Long table numbers shrink to fit the sign — they never overflow or clip
      let numFont = 270;
      ctx.font = `700 ${numFont}px ${fonts.serif}`;
      while (numFont > 60 && ctx.measureText(numMatch[1]).width > signW - 200) {
        numFont -= 20;
        ctx.font = `700 ${numFont}px ${fonts.serif}`;
      }
      ctx.fillStyle = palette.ink;
      const baseY = y + 660 + Math.round(numFont * 0.5);
      ctx.fillText(numMatch[1], x + signW / 2, baseY);
    } else {
      ctx.fillStyle = palette.accent;
      ctx.font = `600 24px ${fonts.sans}`;
      ctx.fillText(getExportCopy(fonts.locale ?? "en").text("RESERVED FOR"), x + signW / 2, y + 520);

      // Wrap long table names cleanly into 1-2 balanced lines so preset names never truncate
      const maxTitleW = signW - 160;
      const words = table.name.trim().split(/\s+/);
      let fontSize = 80;
      ctx.font = `700 ${fontSize}px ${fonts.serif}`;
      let lines: string[] = [table.name];

      if (ctx.measureText(table.name).width > maxTitleW && words.length > 1) {
        const mid = Math.ceil(words.length / 2);
        lines = [words.slice(0, mid).join(" "), words.slice(mid).join(" ")];
        fontSize = 68;
        ctx.font = `700 ${fontSize}px ${fonts.serif}`;
        while (
          fontSize > 44 &&
          lines.some((l) => ctx.measureText(l).width > maxTitleW)
        ) {
          fontSize -= 4;
          ctx.font = `700 ${fontSize}px ${fonts.serif}`;
        }
      } else {
        while (fontSize > 46 && ctx.measureText(table.name).width > maxTitleW) {
          fontSize -= 4;
          ctx.font = `700 ${fontSize}px ${fonts.serif}`;
        }
      }

      ctx.fillStyle = palette.ink;
      lines.forEach((line, lIdx) => {
        const lineY =
          lines.length === 1 ? y + 665 : y + 635 + lIdx * Math.round(fontSize * 1.22);
        ctx.fillText(fitText(ctx, line, maxTitleW), x + signW / 2, lineY);
      });
    }

    ctx.strokeStyle = palette.frame;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + signW / 2 - 90, y + 975);
    ctx.lineTo(x + signW / 2 + 90, y + 975);
    ctx.stroke();

    if (plan.subtitle) {
      ctx.fillStyle = palette.muted;
      ctx.font = `400 22px ${fonts.sans}`;
      ctx.fillText(fitText(ctx, plan.subtitle, signW - 160), x + signW / 2, y + 1215);
    }
  });
}

/* ------------------------------------------------------------------ */
/* Public on-demand rendering API                                      */
/* ------------------------------------------------------------------ */

export function getExportPageMeta(
  plan: SeatingPlan,
  kind: ExportKind,
  opts: ExportRenderOptions
): ExportPageMeta {
  const dims = getExportDims(kind, opts.paperSize);
  let totalPages = 1;
  if (kind === "poster") {
    const layout = buildPosterLayout(plan, { sortMode: opts.sortMode, paperSize: opts.paperSize }, dims);
    totalPages = layout.mode === "empty" ? 1 : layout.pages.length;
  } else if (kind === "catering") {
    totalPages = buildCateringLayout(plan, dims, getResolvedFonts(opts.locale), opts.locale).length;
  } else if (kind === "place-cards") {
    totalPages = Math.max(1, Math.ceil(filterPlaceCardEntries(getPlaceCardList(plan), opts.placeCardFilter).length / 8));
  } else if (kind === "table-numbers") {
    totalPages = Math.max(1, Math.ceil(plan.tables.length / 2));
  }
  return {
    totalPages: Math.max(1, totalPages),
    pageWidthPx: dims.widthPx,
    pageHeightPx: dims.heightPx,
    pageWidthPt: dims.widthPt,
    pageHeightPt: dims.heightPt,
  };
}

/** Renders ONE page on demand; the caller owns releasing the returned canvas. */
export function renderExportPage(
  plan: SeatingPlan,
  kind: ExportKind,
  opts: ExportRenderOptions,
  pageIndex: number
): HTMLCanvasElement {
  const dims = getExportDims(kind, opts.paperSize);
  const fonts = getResolvedFonts(opts.locale);
  const meta = getExportPageMeta(plan, kind, opts);
  const page = Math.max(0, Math.min(pageIndex, meta.totalPages - 1));
  const [canvas, ctx] = createCanvas(dims.widthPx, dims.heightPx);

  if (kind === "poster") {
    const palette = POSTER_THEMES[opts.theme];
    const layout = buildPosterLayout(plan, { sortMode: opts.sortMode, paperSize: opts.paperSize }, dims);
    if (layout.mode === "empty") {
      drawPosterEmptyPage(ctx, dims, palette, plan, fonts);
    } else {
      drawPosterPage(ctx, dims, palette, plan, layout, page, fonts);
    }
  } else if (kind === "floor-plan") {
    drawFloorPlanPage(ctx, dims, plan, fonts, opts);
  } else if (kind === "catering") {
    const pages = buildCateringLayout(plan, dims, getResolvedFonts(opts.locale), opts.locale);
    const entries = pages[Math.min(page, pages.length - 1)] || [];
    drawCateringPage(ctx, dims, plan, fonts, entries, page + 1, page === 0);
  } else if (kind === "table-numbers") {
    drawTableNumberPage(
      ctx,
      dims,
      POSTER_THEMES[opts.theme],
      plan,
      plan.tables,
      page,
      meta.totalPages,
      fonts
    );
  } else {
    const cards = filterPlaceCardEntries(getPlaceCardList(plan), opts.placeCardFilter);
    drawPlaceCardPage(
      ctx,
      dims,
      POSTER_THEMES[opts.theme],
      plan,
      opts,
      cards,
      page,
      meta.totalPages,
      fonts
    );
  }
  return canvas;
}

/**
 * Serial PDF export: renders ONE page at a time, encodes it to JPEG, and
 * releases the canvas before the next page so 50-page / 400-guest exports
 * never hold multiple high-resolution canvases in memory.
 */
export async function exportPagesAsPdf(
  plan: SeatingPlan,
  kind: ExportKind,
  opts: ExportRenderOptions,
  title: string
): Promise<Uint8Array> {
  const dims = getExportDims(kind, opts.paperSize);
  const meta = getExportPageMeta(plan, kind, opts);
  const pages: PdfJpegPage[] = [];

  for (let page = 0; page < meta.totalPages; page++) {
    const canvas = renderExportPage(plan, kind, opts, page);
    try {
      pages.push(await canvasToJpegPage(canvas, dims));
    } finally {
      releaseCanvas(canvas);
    }
  }

  return buildJpegPdf(pages, {
    title,
    creator: "Seating Chart Maker",
  });
}

/** Renders a single page and resolves with its PNG blob, releasing the canvas. */
export async function exportPageAsPng(
  plan: SeatingPlan,
  kind: ExportKind,
  opts: ExportRenderOptions,
  pageIndex: number
): Promise<Blob> {
  const meta = getExportPageMeta(plan, kind, opts);
  const page = Math.max(0, Math.min(pageIndex, meta.totalPages - 1));
  const canvas = renderExportPage(plan, kind, opts, page);
  try {
    return await canvasToPngBlob(canvas);
  } finally {
    releaseCanvas(canvas);
  }
}
