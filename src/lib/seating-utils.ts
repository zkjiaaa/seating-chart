import { legalizeLandmark, legalizeRoom } from "./canvas-persistence";
import { getTableRotatedBounds, computeChairLayouts, computePhysicalAisleClearance, normalizeRotationDeg } from "./canvas-geometry";
import type { Locale } from "./i18n/types";
import { getExportCopy } from "./i18n/export";
import {
  ENTREE_LABELS,
  SPECIAL_NEED_LABELS,
  TABLE_SIZE_PRESETS,
  type EntreeChoice,
  type Guest,
  type PresetId,
  type RoomDimensions,
  type RoomLandmark,
  type SeatingPlan,
  type SeatingTable,
  type TableShape,
  type SpecialNeedTag,
} from "./types";

export function segmentGraphemes(value: string): string[] {
  if (typeof Intl.Segmenter !== "undefined") return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value)].map(s => s.segment);
  return value.match(/(?:\p{Regional_Indicator}{2}|[^\p{M}\u200d])(?:[\p{M}\ufe0e\ufe0f\p{Emoji_Modifier}]|\u200d[^\p{M}\u200d])*/gu) ?? [];
}
export function truncateGraphemes(value: string, max: number): string {
  let result = "";
  for (const part of segmentGraphemes(value)) { if (result.length + part.length > max) break; result += part; }
  return result;
}
export const ROOM_WIDTH = 1000;
export const ROOM_HEIGHT = 640;
export const MIN_ROOM_CANVAS_HEIGHT = 360;
/**
 * Extended virtual canvas bound, shared by autoArrangeTables, findFreeTableSpot,
 * getPlanCanvasHeight, and validateImportedPlan. 8000 comfortably fits the
 * deepest supported layout (60 alternating-orientation head tables reach
 * y ≈ 5400), so Align, add-table, canvas growth, and JSON restore all agree on
 * one boundary — a restored coordinate is never clamped back onto other tables.
 */
export const MAX_ROOM_HEIGHT = 8000;

export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

/**
 * Normalizes a legacy single-string entrée value (JSON drafts, old dietary
 * fields). Mixed meal + restriction text goes through parseMealText instead.
 */
export function normalizeEntree(raw: string | undefined): EntreeChoice {
  if (!raw) return "standard";
  const cleaned = raw.trim().toLowerCase().replace(/[_]+/g, " ");
  if (!cleaned || /^(none|standard|regular|default|tbd|n\/a)$/.test(cleaned)) {
    return "standard";
  }
  // Never map allergy or negation phrases to an entrée choice
  if (
    /\b(allerg\w*|no\s+\w+|avoid\w*|without\s+\w+|intoleran\w*|cannot\s+eat|can'?t\s+eat)\b/.test(
      cleaned
    ) ||
    /\b(fish|seafood|beef|chicken|meat|shellfish|dairy|gluten|nut|peanut)[- ]free\b/.test(cleaned)
  ) {
    return "standard";
  }

  // Check Kids Meal before Chicken/Beef so "Kids Chicken Tenders" maps to kids-meal
  if (
    /^(kid|kids|kids[- ]meal|child|child[- ]meal|children'?s[- ]meal)$/.test(cleaned) ||
    /\bkids?\b|\bchild(?:ren)?'?s?\s+meal\b/.test(cleaned)
  ) {
    return "kids-meal";
  }
  if (/^(vg|vegan|plant[- ]based)$/.test(cleaned) || /\bvegan\b|\bplant[- ]based\b/.test(cleaned)) {
    return "vegan";
  }
  if (/^(v|veg|vegetarian)$/.test(cleaned) || /\bvegetarian\b/.test(cleaned)) {
    return "vegetarian";
  }
  if (
    /^(b|beef|steak|filet|short rib|prime rib|ribeye)$/.test(cleaned) ||
    /\bbeef\b|\bsteak\b|\bfilet\b|\bshort\s+rib\b|\bprime\s+rib\b|\bribeye\b/.test(cleaned)
  ) {
    return "beef";
  }
  if (
    /^(c|chicken|poultry|duck)$/.test(cleaned) ||
    /\bchicken\b|\bpoultry\b|\bduck\b/.test(cleaned)
  ) {
    return "chicken";
  }
  if (
    /^(f|fish|salmon|seafood|halibut|sea bass|branzino|cod)$/.test(cleaned) ||
    /\bfish\b|\bsalmon\b|\bhalibut\b|\bseafood\b|\bbranzino\b|\bsea\s+bass\b|\bcod\b/.test(cleaned)
  ) {
    return "fish";
  }
  return "standard";
}

/** Phrases that mean "nothing to report" — no tag and no note. */
const PURE_SKIP_PHRASES = new Set([
  "",
  "none",
  "n/a",
  "na",
  "no",
  "nothing",
  "nil",
  "-",
  "—",
  "not applicable",
  "no allergies",
  "no allergy",
  "no known allergies",
  "no known allergy",
  "no food allergies",
  "no dietary restrictions",
  "no dietary restriction",
  "no dietary needs",
  "no restrictions",
  "no restriction",
  "none known",
  "no special needs",
  "no needs",
  "no accommodations",
  "standard",
  "regular",
]);

/** Explicit negation of an accommodation/allergy — never tags the mentioned need. */
const NEGATED_NEED_RE =
  /\b(no|not|never|without)\s+(wheelchairs?|high[- ]?chairs?|highchairs?|boosters?|nuts?|peanuts?|tree[- ]?nuts?|allergies|allergy|allergic|dietary|restrictions?|accommodations?)\b/i;

/** Wording that marks a phrase as safety-critical (allergy / anaphylaxis /
 *  medical / dietary restriction / accessibility / named allergens). It is
 *  tested PER PHRASE — one comma/semicolon/newline-separated fragment — never
 *  against a whole cell re-joined into a single string, so a long ordinary
 *  remark can never squeeze a severe allergy statement out of the notes cap. */
const SAFETY_PHRASE_RE =
  /\b(allerg\w*|anaphyla\w*|epi[- ]?pen|intoleran\w*|celiac|coeliac|shellfish|peanuts?|tree[- ]?nuts?|nuts?|gluten|dairy|lactose|soy|eggs?|sesame|severe|medical|diabet\w*|seizure\w*|epileps\w*|stroke|heart condition|wheelchairs?|high[- ]?chairs?|accessible|dietary|restrict\w*|kosher|halal|cannot\s+eat|can'?t\s+eat|avoid\w*|free\s+of)\b/i;

/** True when text carries explicit allergy / dietary-restriction / medical /
 *  accessibility wording. Used per-phrase for note PRIORITIZATION only — a
 *  false positive merely promotes a remark within notes. The 2-column
 *  bulk-paste branch deliberately does NOT use this: there a false positive
 *  ("Medical School Friends") would silently rewrite the guest's group. */
export function isSafetyPhraseText(text: string): boolean {
  return SAFETY_PHRASE_RE.test(text);
}

/** STRICT unambiguous restriction wording, used ONLY by parseGuestLines'
 *  2-column branch to decide whether the second field is catering
 *  information (notes) instead of a group name. Deliberately much narrower
 *  than SAFETY_PHRASE_RE and never reused for note prioritization: broad
 *  words that are harmless when reordering notes ("medical", "severe",
 *  "accessible", "dietary", bare "nut"/"egg"/"soy", …) would swallow ordinary
 *  social/occupational group names like "Medical School Friends" and change
 *  what Auto-Seat groups together. */
const BULK_PASTE_RESTRICTION_RE =
  /\b(?:allerg\w*|anaphyla\w*|epi[- ]?pen|intoleran\w*|celiac|coeliac)\b|\b(?:cannot|can'?t|cant)\s+eat\b|\bfree\s+of\b|\b(?:no|not|without|avoid(?:ing)?|reaction\s+to|sensitive\s+to)\s+(?:(?:all|any|raw|strict|strictly)\s+)*(?:fish|shellfish|seafood|peanuts?|tree[- ]?nuts?|nuts?|gluten|dairy|lactose|soy|eggs?|sesame|meat|pork|beef|chicken|wheat|milk)\b|\b(?:shellfish|lactose[- ]?free|dairy[- ]?free|soy[- ]?free|egg[- ]?free|sesame[- ]?free|nut[- ]?free|peanut[- ]?free|gluten[- ]?free|sugar[- ]?free|low[- ]?sodium|kosher|halal|pescatarian|diabetic\s+meal|wheelchair\s*(?:access|seat|spot|space|needed|user)?|high[- ]?chair)\b/i;

/** Exact tag phrases: tagged without echoing the raw text into notes. */
const CANONICAL_NEED_PHRASES: Record<SpecialNeedTag, string[]> = {
  "gluten-free": ["gluten-free", "gluten free", "gf"],
  "nut-allergy": [
    "nut allergy",
    "nut-allergy",
    "nut free",
    "nut-free",
    "nuts",
    "nut",
    "peanut allergy",
    "peanut-allergy",
    "peanut free",
    "peanut-free",
    "tree nut allergy",
    "tree-nut allergy",
    "tree nut free",
    "tree-nut free",
  ],
  "dairy-free": ["dairy-free", "dairy free", "df", "lactose-free", "lactose free", "lactose intolerant"],
  "kosher-halal": ["kosher", "halal", "kosher/halal", "kosher / halal", "kosher-halal", "kh"],
  "high-chair": ["high chair", "high-chair", "highchair", "booster", "booster seat", "hc"],
  wheelchair: [
    "wheelchair",
    "wheelchair access",
    "wheelchair-access",
    "ada",
    "accessible",
    "wheelchair accessible",
    "wheelchair-accessible",
  ],
};

function normalizePhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchNeedTags(low: string): SpecialNeedTag[] {
  const matched: SpecialNeedTag[] = [];
  if (/^(gf|gluten[- ]free|celiac)$/.test(low) || /\bgluten[- ]free\b|\bceliac\b/.test(low)) {
    matched.push("gluten-free");
  }
  if (
    /^(nut|nuts|nut[- ]allergy|peanut[- ]allergy|tree[- ]nut[- ]allergy|nut[- ]free)$/.test(low) ||
    /\b(tree[- ]?nut|peanut|nut)\s*(allergy|allergic|free)\b/.test(low)
  ) {
    matched.push("nut-allergy");
  }
  if (/^(df|dairy[- ]free|lactose[- ]free)$/.test(low) || /\bdairy[- ]free\b|\blactose\b/.test(low)) {
    matched.push("dairy-free");
  }
  if (
    /^(kh|kosher|halal|kosher\s*\/\s*halal|kosher-halal)$/.test(low) ||
    /\bkosher\b|\bhalal\b/.test(low)
  ) {
    matched.push("kosher-halal");
  }
  if (
    /^(hc|high[- ]chair|highchair|booster|booster[- ]seat)$/.test(low) ||
    /\bhigh[- ]?chair\b|\bbooster\s*seat\b/.test(low)
  ) {
    matched.push("high-chair");
  }
  if (
    /^(ada|wheelchair|wheelchair[- ]access|accessible)$/.test(low) ||
    /\bwheelchair\b/.test(low)
  ) {
    matched.push("wheelchair");
  }
  return matched;
}

/**
 * Extracts dietary/allergy/accessibility tags from free text.
 * - Explicit negations ("No wheelchair", "no nut allergy") never tag.
 * - Matched phrases that are MORE than a bare standard tag name (e.g.
 *   "Severe nut allergy", "Peanut allergy (EpiPen)") keep their original
 *   wording in `remainder` so severity details are never lost. Word count is
 *   never used to decide what to drop.
 */
export function extractSpecialNeeds(raw: string | undefined): {
  needs: SpecialNeedTag[];
  remainder: string;
  /** The leftover fragments BEFORE joining, so callers can classify each
   *  phrase's safety priority independently instead of re-testing the joined
   *  string as one unit. */
  remainderParts: string[];
} {
  if (!raw) return { needs: [], remainder: "", remainderParts: [] };
  const tokens = raw
    .split(/[\r\n;,/|]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const found = new Set<SpecialNeedTag>();
  const leftover: string[] = [];

  for (const token of tokens) {
    const low = normalizePhrase(token);
    if (PURE_SKIP_PHRASES.has(low)) continue;
    if (NEGATED_NEED_RE.test(low)) {
      // The user explicitly said NOT this — keep their words, tag nothing.
      leftover.push(token);
      continue;
    }

    const matched = matchNeedTags(low);
    if (matched.length === 0) {
      leftover.push(token);
      continue;
    }
    matched.forEach((tag) => found.add(tag));
    const exactCanonical = matched.some((tag) => CANONICAL_NEED_PHRASES[tag].includes(low));
    if (!exactCanonical) {
      leftover.push(token);
    }
  }

  return {
    needs: Array.from(found),
    remainderParts: leftover,
    remainder: leftover.join(" · "),
  };
}

export interface ParsedGuestInput {
  name: string;
  group: string;
  household: string;
  entree: EntreeChoice;
  needs: SpecialNeedTag[];
  notes: string;
}

export interface MealParse {
  entree: EntreeChoice;
  needs: SpecialNeedTag[];
  remainder: string;
  /** The kept phrases BEFORE joining, for per-phrase safety classification. */
  remainderParts: string[];
}

/** A whole following word that marks the keyword as the ALLERGEN, not the order. */
const ALLERGY_HINT_RE = /^(allerg\w*|intoleran\w*|free)$/;
const X_FREE_RE =
  /^(beef|steak|chicken|poultry|fish|salmon|seafood|meat|dairy|gluten|nut|peanut|shellfish)[- ]free$/i;

/**
 * Unanchored word-boundary scanners for the entrée vocabulary, used to find an
 * order inside mixed free text. NON-global by design: every consumer either
 * calls .test() (which must never see lastIndex state) or builds a fresh
 * throwaway global copy for a single matchAll pass.
 */
const ENTREE_SCAN_RE: Array<[RegExp, EntreeChoice]> = [
  [/\bkids?[- ]?meal\b|\bchild(?:ren)?'?s[- ]?meal\b|\bkids?\b|\bchild\b/i, "kids-meal"],
  [/\bvegan\b|\bplant[- ]based\b/i, "vegan"],
  [/\bvegetarian\b|\bveg\b/i, "vegetarian"],
  [/\bbeef\b|\bsteak\b|\bfilet\b|\bshort\s*rib\b|\bprime\s*rib\b|\bribeye\b/i, "beef"],
  [/\bchicken\b|\bpoultry\b|\bduck\b/i, "chicken"],
  [/\bfish\b|\bsalmon\b|\bhalibut\b|\bseafood\b|\bbranzino\b|\bcod\b|\bsea\s*bass\b/i, "fish"],
];

/** Entree phrases removed when deciding whether a matched phrase was fully
 *  consumed. NON-global (used with .test(), so no lastIndex state may leak)
 *  and NON-capturing (String.split keeps capture groups in the result, which
 *  would resurrect the very words we are removing). */
const ENTREE_REMOVE_RE: Record<Exclude<EntreeChoice, "standard">, RegExp> = {
  "kids-meal": /\b(?:kids?[- ]?meal|child(?:ren)?'?s[- ]?meal|kids?|child)\b/i,
  vegan: /\b(?:vegan|plant[- ]based)\b/i,
  vegetarian: /\b(?:vegetarian|veg)\b/i,
  beef: /\b(?:beef|steak|filet|short\s*rib|prime\s*rib|ribeye)\b/i,
  chicken: /\b(?:chicken|poultry|duck)\b/i,
  fish: /\b(?:fish|salmon|halibut|seafood|branzino|cod|sea\s*bass)\b/i,
};

/**
 * Immediate context that forbids treating the following entrée keyword as this
 * guest's meal order: "Allergic to fish", "allergy: shellfish", "cannot eat
 * beef", "no chicken", "not vegan", "without dairy", "free of nuts"…
 */
const ENTREE_EXCLUDE_BEFORE_RE =
  /\b(?:allergic\s+to|allergies\s+to|allergy\s+to|allergy\s*[:\-]|cannot\s+eat|can'?t\s+eat|cant\s+eat|intolerant\s+to|free\s+of|avoid(?:ing)?|no|not|never|without|reaction\s+to|sensitive\s+to)(?:\s+(?:all|any|raw|strict|strictly))*[\s\-]*$/i;

function tokenizePhrase(low: string): string[] {
  return low
    .split(/[\s,&/+]+/)
    .map((t) => t.replace(/[^a-z0-9' -]/g, "").trim())
    .filter(Boolean);
}

/**
 * Finds the guest's actual entrée order inside mixed free text. A keyword only
 * counts when its immediate context does not exclude it ("no chicken", "not
 * vegan", "Allergic to fish", "allergy: shellfish", "seafood allergy",
 * "fish-free" never become this guest's meal) and the EARLIEST acceptable
 * keyword in reading order wins.
 */
function findEntreeChoice(low: string): EntreeChoice {
  const cleaned = low.trim();
  if (!cleaned) return "standard";

  // Single-token shorthand codes ("B", "C", "V", "VG") only apply in isolation
  const tokens = tokenizePhrase(cleaned);
  if (tokens.length === 1) {
    if (/^(vg|vegan|plant[- ]based)$/.test(tokens[0])) return "vegan";
    if (/^(v|veg|vegetarian)$/.test(tokens[0])) return "vegetarian";
    if (/^(b|beef|steak|filet|short\s*rib|prime\s*rib|ribeye)$/.test(tokens[0])) return "beef";
    if (/^(c|chicken|poultry|duck)$/.test(tokens[0])) return "chicken";
    if (/^(f|fish|salmon|seafood|halibut|branzino|cod|sea\s*bass)$/.test(tokens[0])) return "fish";
    if (/^(kid|kids|kids[- ]meal|child|child[- ]meal|children'?s[- ]?meal)$/.test(tokens[0])) {
      return "kids-meal";
    }
  }

  let best: { index: number; choice: EntreeChoice } | null = null;
  for (const [pattern, choice] of ENTREE_SCAN_RE) {
    // Fresh throwaway global copy, consumed by one matchAll pass — never shared,
    // so no lastIndex state can leak between calls.
    const scanner = new RegExp(pattern.source, `${pattern.flags}g`);
    for (const match of cleaned.matchAll(scanner)) {
      const after = cleaned.slice(match.index + match[0].length);
      // "fish-free" / "fish -free": the keyword is glued to "-free" — restriction.
      const glued = after.match(/^[^\s]+/);
      if (glued && X_FREE_RE.test(`${match[0]}${glued[0]}`)) continue;
      if (ENTREE_EXCLUDE_BEFORE_RE.test(cleaned.slice(0, match.index))) {
        continue; // "no chicken" / "Allergic to fish" / "allergy: shellfish"
      }
      // "seafood allergy" / "fish free": the next whole word names the allergen.
      const nextWord = after.trim().split(/\s+/)[0] ?? "";
      if (ALLERGY_HINT_RE.test(nextWord)) continue;
      if (best === null || match.index < best.index) {
        best = { index: match.index, choice };
      }
      break; // earliest acceptable occurrence of this keyword type
    }
  }
  return best ? best.choice : "standard";
}

/**
 * Parses mixed meal + restriction text ("Chicken gluten-free", "Vegan, severe
 * nut allergy", "Allergic to fish") into an explicit entrée choice plus
 * special-needs tags, preserving every phrase that is not FULLY consumed by a
 * pure meal order or a canonical tag name in `remainder` for notes. All regex
 * matching is stateless, so identical inputs always produce identical output.
 */
export function parseMealText(raw: string | undefined): MealParse {
  const empty: MealParse = { entree: "standard", needs: [], remainder: "", remainderParts: [] };
  if (!raw || !raw.trim()) return empty;
  const cleaned = raw.trim();
  const low = normalizePhrase(cleaned);
  if (PURE_SKIP_PHRASES.has(low) || /^(default|tbd)$/.test(low)) return empty;

  const entree = findEntreeChoice(low);

  const needs = new Set<SpecialNeedTag>();
  const remainderParts: string[] = [];
  const rawSegments = cleaned
    .split(/[\r\n;,|]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const phrases: string[] = [];
  for (const seg of rawSegments) {
    if (!seg.includes("/")) {
      phrases.push(seg);
      continue;
    }
    const segLow = normalizePhrase(seg);
    if (PURE_SKIP_PHRASES.has(segLow) || matchNeedTags(segLow).length > 0) {
      phrases.push(seg);
      continue;
    }
    const slashParts = seg.split("/").map((t) => t.trim()).filter(Boolean);
    const hasMealOrNeedPart = slashParts.length > 1 && slashParts.some((part) => {
      const pLow = normalizePhrase(part);
      if (pLow.length < 2) return false;
      return PURE_SKIP_PHRASES.has(pLow) || findEntreeChoice(pLow) !== "standard" || matchNeedTags(pLow).length > 0;
    });
    if (hasMealOrNeedPart) phrases.push(...slashParts);
    else phrases.push(seg);
  }

  for (const phrase of phrases) {
    const phraseLow = normalizePhrase(phrase);
    if (PURE_SKIP_PHRASES.has(phraseLow)) continue;
    if (NEGATED_NEED_RE.test(phraseLow)) {
      // The user explicitly said NOT this — keep their words, tag nothing.
      remainderParts.push(phrase);
      continue;
    }

    const matched = matchNeedTags(phraseLow);
    if (matched.length === 0) {
      if (entree !== "standard") {
        // Only a phrase FULLY equivalent to the pure meal wording is consumed.
        // "Chicken" / "Beef" disappear; "Chicken severe shellfish allergy"
        // keeps its original words because the allergy part is NOT meal wording.
        const residual = normalizePhrase(phrase.split(ENTREE_REMOVE_RE[entree]).join(" "))
          .replace(/[^a-z0-9()]+/g, " ")
          .trim();
        if (!residual) continue;
      }
      remainderParts.push(phrase);
      continue;
    }
    matched.forEach((tag) => needs.add(tag));

    // A phrase that is EXACTLY a canonical tag name is fully consumed.
    const exactCanonical = matched.some((tag) =>
      CANONICAL_NEED_PHRASES[tag].some((p) => p === phraseLow)
    );
    if (exactCanonical) continue;

    // Decide whether the phrase carried anything beyond the tags + meal order.
    let residual = phraseLow;
    for (const tag of matched) {
      for (const phraseWord of CANONICAL_NEED_PHRASES[tag]) {
        residual = residual.split(phraseWord).join(" ");
      }
    }
    if (entree !== "standard") {
      residual = residual.split(ENTREE_REMOVE_RE[entree]).join(" ");
    }
    residual = residual.replace(/[^a-z0-9()]+/g, " ").trim();
    if (residual) {
      // Modifiers/severity survive: keep the ORIGINAL wording, never a summary.
      remainderParts.push(phrase);
    }
  }

  const keptParts = Array.from(new Set(remainderParts));
  return {
    entree,
    needs: Array.from(needs),
    remainderParts: keptParts,
    remainder: keptParts.join(" · "),
  };
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"' && current.trim() === "") {
      current = "";
      inQuotes = true;
    } else if (ch === delimiter) {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function detectCsvDelimiter(firstLine: string): "," | ";" | "\t" {
  const tabs = (firstLine.match(/\t/g) || []).length;
  const semis = (firstLine.match(/;/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  if (tabs > commas && tabs >= semis) return "\t";
  if (semis > commas) return ";";
  return ",";
}

const MAX_CSV_CHARS = 2_000_000; // 2MB of text, mirroring the pre-read file-size gate
const MAX_CSV_ROWS = 2_000;

interface CsvParseOutcome {
  rows: string[][];
  error: string | null;
}

function parseCsvRows(csvText: string): CsvParseOutcome {
  const text = csvText.replace(/^\uFEFF/, "");
  if (text.length > MAX_CSV_CHARS) {
    return {
      rows: [],
      error: "That CSV is too large to import (over 2MB of text). Split the list and try again.",
    };
  }

  // Detect the delimiter on the first NON-EMPTY logical row (files may start
  // with blank lines, and physical line 1 may carry no data).
  let probeLine = "";
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.trim()) {
      probeLine = line;
      break;
    }
  }
  const delimiter = detectCsvDelimiter(probeLine);

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? "\n"; // EOF flushes through the same row limit.
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === "") {
      cell = "";
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) {
        if (rows.length >= MAX_CSV_ROWS) {
          return {
            rows: [],
            error: "That CSV has too many rows (over 2,000). Split the list and try again.",
          };
        }
        rows.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (inQuotes) {
    return {
      rows: [],
      error: "That CSV has an unclosed quotation mark. Check that quoted cells are closed properly.",
    };
  }
  return { rows, error: null };
}

export interface CsvImportSummary {
  guests: ParsedGuestInput[];
  skippedDeclined: number;
  skippedNoName: number;
  detectedSource: "the-knot" | "zola" | "generic";
  error: string | null;
}

/**
 * Smart RSVP CSV importer supporting exports from The Knot, Zola, WithJoy,
 * Google Sheets, and our own Catering CSV.
 * - Detects the header on the first non-empty row (Full Name / Guest Name /
 *   Student Name / Attendee / Name / First+Last / RSVP / Meal / Dietary /
 *   Allergies / Notes / Email …).
 * - Collects EVERY dietary, allergy, accessibility, and notes column instead
 *   of one, merges their tags, and never falls back to column 0 for names.
 */
export type CsvColumnRole = "ignore" | "fullName" | "firstName" | "lastName" | "group" |
  "household" | "entree" | "allergy" | "dietary" | "accessibility" | "notes" | "rsvp";

export interface TabularImportInspection {
  rawText: string;
  rows: string[][];
  hasHeader: boolean;
  headers: string[];
  columnRoles: CsvColumnRole[];
  autoExtraRoles: Partial<Record<number, CsvColumnRole[]>>;
  detectedSource: CsvImportSummary["detectedSource"];
  error: string | null;
}

export function inspectTabularImport(rawText: string): TabularImportInspection {
  const { rows, error } = parseCsvRows(rawText);
  const count = Math.max(0, ...rows.map(row => row.length));
  const headerRaw = (rows[0] ?? []).map(h => h.toLowerCase().replace(/\s+/g, " ").trim());
  const looksLikeHeader = headerRaw.some((h) =>
    /(full name|guest name|student name|attendee|^name$|first name|last name|rsvp|party|household|meal|entree|entrée|dietary|allerg|\bnotes?\b|email)/i.test(
      h
    )
  );

  const inspection: TabularImportInspection = {
    rows, rawText, error, hasHeader: looksLikeHeader, detectedSource: "generic",
    headers: Array.from({ length: count }, (_, i) => (looksLikeHeader && rows[0][i]) || `Column ${i + 1}`),
    columnRoles: Array(count).fill("ignore"), autoExtraRoles: {},
  };
  if (!looksLikeHeader) {
    if (count) inspection.columnRoles[0] = "fullName";
    return inspection;
  }

  // Pattern-priority column finder: tries each regex in order across ALL headers
  const findCol = (patterns: RegExp[], exclude?: RegExp): number => {
    for (const pattern of patterns) {
      const idx = headerRaw.findIndex(
        (h) => pattern.test(h) && (!exclude || !exclude.test(h))
      );
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const firstNameIdx = findCol(
    [/^first name$/, /^guest first name$/, /\bfirst name\b/],
    /partner|spouse|plus/
  );
  const lastNameIdx = findCol(
    [/^last name$/, /^guest last name$/, /\blast name\b/],
    /partner|spouse|plus/
  );
  const fullNameIdx = findCol([
    /^guest name$/,
    /^full name$/,
    /^student name$/,
    /^attendee$/,
    /^name$/,
  ]);

  const householdIdx = findCol(
    [
      /^household\s*\/\s*party$/,
      /^household(\s+name)?$/,
      /^party(\s+name)?$/,
      /^family(\s+unit|\s+name)?$/,
      /\bhousehold\b/,
      /\bparty\b/,
    ],
    /wedding party|party size|party count|invitation sent|bridal party/
  );

  const groupIdx = findCol([
    /^group$/,
    /^side$/,
    /^circle$/,
    /^category$/,
    /^relationship$/,
    /^guest list$/,
    /\bgroup\b/,
  ]);

  const rsvpIdx = findCol(
    [
      /^reception rsvp$/,
      /^wedding rsvp$/,
      /^rsvp$/,
      /^rsvp status$/,
      /\breception\b.*\b(rsvp|status|attending)\b/,
      /\brsvp\b/,
      /\battending\b/,
    ],
    /rehearsal|welcome|brunch|ceremony|address|invite|invitation|meal|entree|dietary/
  );

  const mealIdx = findCol(
    [
      /^entree$/,
      /^entrée$/,
      /^meal(\s+choice|\s+selection)?$/,
      /^dinner(\s+choice|\s+selection)?$/,
      /\bentree\b|\bentrée\b/,
      /\bmeal\b/,
    ],
    /allerg|dietary|restrict|note/
  );

  // Collect ALL restriction-bearing columns, classified with priority so a
  // single column is never double-counted across categories. The notes bucket
  // accepts compound plural headers ("Service Notes", "Guest Notes",
  // "Dietary Notes", "Allergy Notes", "Special Notes", "Comments", "Remarks",
  // "Special Requests", …).
  const dietaryIdxs: number[] = [];
  const allergyIdxs: number[] = [];
  const accessibilityIdxs: number[] = [];
  const notesIdxs: number[] = [];
  for (let i = 0; i < headerRaw.length; i++) {
    const h = headerRaw[i];
    if (i === mealIdx) continue;
    if (/allerg/.test(h)) {
      allergyIdxs.push(i);
    } else if (/\bdietary\b|\brestriction/.test(h)) {
      dietaryIdxs.push(i);
    } else if (/\bwheelchair\b|\bada\b|accessib|venue needs|facilit|\bhigh[- ]?chair\b/.test(h)) {
      accessibilityIdxs.push(i);
    } else if (/\b(notes?|comments?|remarks?|special\s+requests?)\b|\binstructions?\b/.test(h)) {
      notesIdxs.push(i);
    }
  }

  const isOwnCateringCsv =
    headerRaw.includes("table spec") && headerRaw.includes("household / party");
  const detectedSource: CsvImportSummary["detectedSource"] = isOwnCateringCsv
    ? "generic"
    : headerRaw.includes("party") && headerRaw.includes("first name")
      ? "the-knot"
      : headerRaw.includes("household") || headerRaw.includes("relationship")
        ? "zola"
        : "generic";

  const match = (i: number, role: CsvColumnRole) => {
    if (i < 0) return;
    if (inspection.columnRoles[i] === "ignore") inspection.columnRoles[i] = role;
    else (inspection.autoExtraRoles[i] ??= []).push(role);
  };
  match(firstNameIdx, "firstName");
  match(lastNameIdx, "lastName");
  match(fullNameIdx, "fullName");
  match(householdIdx, "household");
  match(groupIdx, "group");
  match(rsvpIdx, "rsvp");
  match(mealIdx, "entree");
  allergyIdxs.forEach(i => match(i, "allergy"));
  dietaryIdxs.forEach(i => match(i, "dietary"));
  accessibilityIdxs.forEach(i => match(i, "accessibility"));
  notesIdxs.forEach(i => match(i, "notes"));
  return { ...inspection, detectedSource };
}

export function parseRsvpCsv(csvText: string, defaultGroup = "Guests"): CsvImportSummary {
  const inspection = inspectTabularImport(csvText);
  const { detectedSource, error, rows } = inspection;
  if (error || !rows.length) return { detectedSource, error, guests: [], skippedDeclined: 0, skippedNoName: 0 };
  const { guests, skippedDeclined, skippedNoName } = applyTabularImportMapping(rows,
    { ...inspection, defaultGroup, useLineFallbackWhenHeaderless: true });
  return { detectedSource, error, guests, skippedDeclined, skippedNoName };
}

export function applyTabularImportMapping(rows: string[][], options: {
  hasHeader: boolean;
  columnRoles: CsvColumnRole[];
  autoExtraRoles?: TabularImportInspection["autoExtraRoles"];
  defaultGroup?: string;
  rawText?: string;
  useLineFallbackWhenHeaderless?: boolean;
}) {
  const { defaultGroup = "Guests" } = options;
  let skippedDeclined = 0;
  let skippedNoName = 0;
  let truncatedNotesCount = 0;
  const summary = (guests: ParsedGuestInput[]) => ({
    guests, skippedDeclined, skippedNoName, truncatedNotesCount,
    householdCount: new Set(guests.map(g => g.household.trim().toLowerCase()).filter(Boolean)).size,
  });
  if (!options.hasHeader && options.useLineFallbackWhenHeaderless && options.rawText !== undefined) {
    const parsed = parseGuestLinesDetailed(options.rawText, defaultGroup);
    truncatedNotesCount = parsed.truncatedNotesCount;
    return summary(parsed.guests);
  }
  const columns: Partial<Record<CsvColumnRole, number[]>> = {};
  options.columnRoles.forEach((primary, i) => {
    for (const role of [primary, ...(options.autoExtraRoles?.[i] ?? [])]) {
      if (role !== "ignore") (columns[role] ??= []).push(i);
    }
  });
  const firstIndex = (role: CsvColumnRole) => columns[role]?.[0] ?? -1;
  const firstNameIdx = firstIndex("firstName"), lastNameIdx = firstIndex("lastName");
  const fullNameIdx = firstIndex("fullName"), householdIdx = firstIndex("household");
  const groupIdx = firstIndex("group"), rsvpIdx = firstIndex("rsvp"), mealIdx = firstIndex("entree");
  const { dietary: dietaryIdxs = [], allergy: allergyIdxs = [],
    accessibility: accessibilityIdxs = [], notes: notesIdxs = [] } = columns;
  const guests: ParsedGuestInput[] = [];
  for (let i = options.hasHeader ? 1 : 0; i < rows.length; i++) {
    const r = rows[i];
    if (rsvpIdx >= 0) {
      const status = (r[rsvpIdx] || "").toLowerCase().trim();
      if (
        /^(no|declined?|not attending|not coming|regrets?|regretfully declines?|cannot attend|can'?t attend|will not attend|unable)$/.test(
          status
        )
      ) {
        skippedDeclined += 1;
        continue;
      }
    }

    // Strict per-row name assembly from recognized name columns only — never
    // column 0, never Email. Order: both name halves → full Name cell →
    // whichever single half actually has a value; all empty → skip the row.
    const first = firstNameIdx >= 0 ? (r[firstNameIdx] || "").trim() : "";
    const last = lastNameIdx >= 0 && lastNameIdx !== firstNameIdx ? (r[lastNameIdx] || "").trim() : "";
    const full = fullNameIdx >= 0 ? (r[fullNameIdx] || "").trim() : "";
    let name = "";
    if (first && last) {
      name = `${first} ${last}`;
    } else if (full) {
      name = full;
    } else if (first || last) {
      name = first || last;
    }
    if (!name) {
      skippedNoName += 1;
      continue;
    }

    const household =
      householdIdx >= 0 ? (r[householdIdx] || "").trim().slice(0, 48) : "";
    const group =
      (groupIdx >= 0 ? (r[groupIdx] || "").trim() : "") || defaultGroup;

    const mealParsed =
      mealIdx >= 0
        ? parseMealText(r[mealIdx] || "")
        : {
            entree: "standard" as EntreeChoice,
            needs: [] as SpecialNeedTag[],
            remainder: "",
            remainderParts: [] as string[],
          };
    let entree = mealParsed.entree;
    const needSet = new Set<SpecialNeedTag>(mealParsed.needs);
    // Safety classification runs PER PHRASE into THREE priority buckets. A
    // cell is never re-joined into one string before testing, and the merge
    // order is dedicated-Allergies-column → other safety wording → ordinary
    // remarks, so a long earlier column can never squeeze an allergy
    // statement out of the 240-char notes cap.
    const allergyColumnParts: string[] = [];
    const safetyNoteParts: string[] = [];
    const plainNoteParts: string[] = [];
    const pushNoteParts = (parts: string[], allergyColumn: boolean) => {
      for (const part of parts) {
        // Every phrase that survives extractSpecialNeeds from a dedicated
        // Allergies column is safety-critical BY ORIGIN: a bare allergen name
        // ("Shellfish", "Sesame", "Latex") needs no keyword and outranks every
        // other column, while empty-sense values ("none", "no allergies", …)
        // were already dropped, so what remains always goes in the top bucket.
        if (allergyColumn) {
          allergyColumnParts.push(part);
        } else if (isSafetyPhraseText(part)) {
          safetyNoteParts.push(part);
        } else {
          plainNoteParts.push(part);
        }
      }
    };
    pushNoteParts(mealParsed.remainderParts, false);

    for (const idx of dietaryIdxs) {
      const val = (r[idx] || "").trim();
      if (!val) continue;
      // parseMealText splits the cell into phrases, extracts tags, promotes
      // veg/vegan/kids entrées, and keeps any phrase that is not fully
      // consumed ("Vegan, severe nut allergy" → notes "severe nut allergy").
      const parsed = parseMealText(val);
      parsed.needs.forEach((n) => needSet.add(n));
      if (
        entree === "standard" &&
        (parsed.entree === "vegetarian" || parsed.entree === "vegan" || parsed.entree === "kids-meal")
      ) {
        // Only promote vegetarian/vegan/kids-meal from dietary text; never meat/fish
        entree = parsed.entree;
      }
      pushNoteParts(parsed.remainderParts, false);
    }
    for (const idx of allergyIdxs) {
      const val = (r[idx] || "").trim();
      if (!val) continue;
      const res = extractSpecialNeeds(val);
      res.needs.forEach((n) => needSet.add(n));
      pushNoteParts(res.remainderParts, true);
    }
    for (const idx of accessibilityIdxs) {
      const val = (r[idx] || "").trim();
      if (!val) continue;
      const res = extractSpecialNeeds(val);
      res.needs.forEach((n) => needSet.add(n));
      pushNoteParts(res.remainderParts, false);
    }
    for (const idx of notesIdxs) {
      const val = (r[idx] || "").trim();
      if (!val) continue;
      const res = extractSpecialNeeds(val);
      res.needs.forEach((n) => needSet.add(n));
      pushNoteParts(res.remainderParts, false);
    }

    const notes = Array.from(new Set([...allergyColumnParts, ...safetyNoteParts, ...plainNoteParts])).join(" · ");
    if (notes.length > 240) truncatedNotesCount++;
    guests.push({
      name: name.slice(0, 80),
      group: group.slice(0, 40),
      household,
      entree,
      needs: Array.from(needSet),
      // 240-char cap applies only AFTER the three-tier merge (Allergies
      // column → other safety wording → ordinary remarks), so an explicitly
      // recorded allergy is never the part that gets truncated.
      notes: notes.slice(0, 240),
    });
  }
  return summary(guests);
}

/**
 * Parses pasted lines from spreadsheets (TSV), quoted CSV, semicolon/pipe lists, or plain lines.
 */
export function parseGuestLines(rawText: string, defaultGroup = "Guests"): ParsedGuestInput[] {
  return parseGuestLinesDetailed(rawText, defaultGroup).guests;
}

function parseGuestLinesDetailed(rawText: string, defaultGroup: string) {
  let truncatedNotesCount = 0;
  const lines = rawText.split(/\r?\n/);
  const results: ParsedGuestInput[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (
      /^"?(guest\s*name|full\s*name|name|attendee)"?\s*[,\t;|]\s*"?(group|side|party|household|meal|dietary|entree)/i.test(
        trimmed
      )
    ) {
      continue;
    }

    const cleaned = trimmed.replace(/^(?:[•*]|\d+[.)]|-)\s+/, "").trim();
    if (!cleaned) continue;

    let parts: string[];
    if (cleaned.includes("\t")) {
      parts = splitDelimitedLine(cleaned, "\t");
    } else if (cleaned.includes("|")) {
      parts = splitDelimitedLine(cleaned, "|");
    } else if (cleaned.includes(";")) {
      parts = splitDelimitedLine(cleaned, ";");
    } else if (cleaned.includes(",")) {
      parts = splitDelimitedLine(cleaned, ",");
    } else {
      parts = [cleaned];
    }

    const name = (parts[0] || "").trim().slice(0, 80);
    if (!name) continue;

    let group = defaultGroup;
    let household = "";
    let entree: EntreeChoice = "standard";
    let needs: SpecialNeedTag[] = [];
    let notes = "";

    if (parts.length === 2) {
      // "Name, Chicken gluten-free" extracts BOTH the entree and the restriction
      const parsed = parseMealText(parts[1]);
      if (parsed.entree !== "standard" || parsed.needs.length > 0) {
        entree = parsed.entree;
        needs = parsed.needs;
        notes = parsed.remainder;
      } else if (BULK_PASTE_RESTRICTION_RE.test(parts[1])) {
        // Unambiguous allergy / restriction wording that hit no predefined
        // tag and no entrée ("Allergic to fish", "Cannot eat shellfish",
        // "avoid peanuts") is catering information — it goes to notes, NEVER
        // into the group name. The strict regex keeps ordinary group names
        // ("Medical School Friends", "Medical Team") out of this branch.
        notes = parsed.remainder;
      } else if (parts[1].trim()) {
        group = parts[1].trim().slice(0, 40);
      }
    } else if (parts.length >= 3) {
      if (parts[1]) group = parts[1].trim().slice(0, 40);
      const mealParsed = parseMealText(parts[2] || "");
      entree = mealParsed.entree;
      const needSet = new Set<SpecialNeedTag>(mealParsed.needs);
      const extraNotes: string[] = [];
      if (mealParsed.remainder) extraNotes.push(mealParsed.remainder);

      if (parts.length >= 4 && parts[3] && parts[3].trim()) {
        const col3 = parts[3].trim();
        const col3Needs = extractSpecialNeeds(col3);
        if (col3Needs.needs.length > 0) {
          col3Needs.needs.forEach((n) => needSet.add(n));
          if (col3Needs.remainder) extraNotes.push(col3Needs.remainder);
        } else {
          household = col3.slice(0, 48);
        }
      }

      if (parts.length >= 5) {
        const rest = parts
          .slice(4)
          .map((p) => p.trim())
          .filter(Boolean)
          .join(", ");
        if (rest) extraNotes.push(rest);
      }

      needs = Array.from(needSet);
      notes = Array.from(new Set(extraNotes)).join(" · ");
    }

    if (notes.length > 240) truncatedNotesCount++;
    results.push({ name, group, household, entree, needs, notes: notes.slice(0, 240) });
  }

  return { guests: results, truncatedNotesCount };
}

export interface TableConflict {
  tableId: string;
  guestA: Guest;
  guestB: Guest;
}

export function findTableConflicts(guests: Guest[]): TableConflict[] {
  const byTable = new Map<string, Guest[]>();
  for (const g of guests) {
    if (!g.tableId) continue;
    const list = byTable.get(g.tableId) || [];
    list.push(g);
    byTable.set(g.tableId, list);
  }

  const conflicts: TableConflict[] = [];
  for (const [tableId, seated] of byTable.entries()) {
    for (let i = 0; i < seated.length; i++) {
      for (let j = i + 1; j < seated.length; j++) {
        const a = seated[i];
        const b = seated[j];
        if (a.avoidIds.includes(b.id) || b.avoidIds.includes(a.id)) {
          conflicts.push({ tableId, guestA: a, guestB: b });
        }
      }
    }
  }
  return conflicts;
}

export interface SplitHouseholdWarning {
  household: string;
  tableIds: string[];
  guestIds: string[];
}

export function findSplitHouseholds(guests: Guest[]): SplitHouseholdWarning[] {
  const byHousehold = new Map<string, { display: string; members: Guest[] }>();
  for (const g of guests) {
    const trimmed = g.household.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    const entry = byHousehold.get(key) || { display: trimmed, members: [] };
    entry.members.push(g);
    byHousehold.set(key, entry);
  }

  const warnings: SplitHouseholdWarning[] = [];
  for (const { display, members } of byHousehold.values()) {
    const seatedTables = Array.from(
      new Set(members.map((m) => m.tableId).filter((id): id is string => Boolean(id)))
    );
    if (seatedTables.length > 1) {
      warnings.push({
        household: display,
        tableIds: seatedTables,
        guestIds: members.map((m) => m.id),
      });
    }
  }
  return warnings;
}

export function getTableGuests(guests: Guest[], tableId: string): Guest[] {
  return guests
    .filter((g) => g.tableId === tableId)
    .sort((a, b) => (a.seatIndex ?? 999) - (b.seatIndex ?? 999) || a.name.localeCompare(b.name));
}

export function findFirstOpenSeatIndex(guests: Guest[], table: SeatingTable): number | null {
  const index = buildSeatSlotMap(table, guests).indexOf(null);
  return index < 0 ? null : index;
}

/**
 * Maps guests onto the table's REAL seat slots (length = capacity).
 * Guests with a valid unique seatIndex keep their exact slot (locked guests
 * always win collisions); guests without one fill remaining gaps in order.
 * The floor plan, table cards, and PDF renderer all read from this map so a
 * guest at seat #3 stays at seat #3 after seat #2 is removed.
 */
export function buildSeatSlotMap(table: SeatingTable, guests: Guest[]): Array<Guest | null> {
  const slots: Array<Guest | null> = new Array(table.capacity).fill(null);
  const atTable = guests.filter((g) => g.tableId === table.id);
  const declared: Guest[] = [];
  const undeclared: Guest[] = [];
  for (const g of atTable) {
    if (
      g.seatIndex !== null &&
      Number.isInteger(g.seatIndex) &&
      g.seatIndex >= 0 &&
      g.seatIndex < table.capacity
    ) {
      declared.push(g);
    } else {
      undeclared.push(g);
    }
  }

  // Locked guests win their declared slot over unlocked duplicates
  declared.sort(
    (a, b) =>
      (b.locked ? 1 : 0) - (a.locked ? 1 : 0) ||
      (a.seatIndex as number) - (b.seatIndex as number)
  );

  const overflow: Guest[] = [];
  for (const g of declared) {
    const idx = g.seatIndex as number;
    if (slots[idx] === null) {
      slots[idx] = g;
    } else {
      overflow.push(g);
    }
  }
  for (const g of [...overflow, ...undeclared]) {
    const free = slots.findIndex((s) => s === null);
    if (free >= 0) slots[free] = g;
  }
  return slots;
}

/** Splits a household bundle into singletons if two members have an intra-household keep-apart rule. */
function buildHouseholdUnits(guests: Guest[]): Guest[][] {
  const byHousehold = new Map<string, Guest[]>();
  const units: Guest[][] = [];

  for (const g of guests) {
    const hKey = g.household.trim().toLowerCase();
    if (hKey) {
      const list = byHousehold.get(hKey) || [];
      list.push(g);
      byHousehold.set(hKey, list);
    } else {
      units.push([g]);
    }
  }

  for (const bundle of byHousehold.values()) {
    const hasInternalConflict = bundle.some((a, i) =>
      bundle.slice(i + 1).some((b) => a.avoidIds.includes(b.id) || b.avoidIds.includes(a.id))
    );
    if (hasInternalConflict) {
      bundle.forEach((m) => units.push([m]));
    } else {
      units.push(bundle);
    }
  }
  return units;
}

/**
 * Household-aware, non-destructive Auto-Seat:
 * - Never moves already-seated or locked guests.
 * - Units whose household members (including locked ones) already sit at a
 *   table get FIRST pick of that table, so singletons can no longer steal the
 *   last seat next to someone's locked family member.
 * - Remaining multi-member households are placed before singles.
 * - Avoids keep-apart conflicts (including intra-household conflicts).
 */
export function autoSeatUnseated(
  guests: Guest[],
  tables: SeatingTable[]
): { guests: Guest[]; placedCount: number; unplacedCount: number; splitCount: number } {
  const nextGuests = guests.map((g) => ({ ...g }));
  const unseated = nextGuests.filter((g) => !g.tableId);
  const units = buildHouseholdUnits(unseated);

  const householdTables = new Map<string, Set<string>>();
  for (const g of nextGuests) {
    const hKey = g.household.trim().toLowerCase();
    if (!g.tableId || !hKey) continue;
    const set = householdTables.get(hKey) || new Set<string>();
    set.add(g.tableId);
    householdTables.set(hKey, set);
  }

  const seatedAt = (tableId: string) => nextGuests.filter((g) => g.tableId === tableId);
  const hasConflictAt = (unit: Guest[], tableId: string) => {
    const seatedHere = seatedAt(tableId);
    return unit.some((member) =>
      seatedHere.some((o) => member.avoidIds.includes(o.id) || o.avoidIds.includes(member.id))
    );
  };

  const placeUnit = (unit: Guest[], table: SeatingTable): boolean => {
    const seatedHere = seatedAt(table.id);
    if (seatedHere.length + unit.length > table.capacity) return false;
    for (const member of unit) {
      const seatIndex = findFirstOpenSeatIndex(nextGuests, table);
      if (seatIndex === null) return false;
      member.tableId = table.id;
      member.seatIndex = seatIndex;
    }
    return true;
  };

  const placeByScoring = (unit: Guest[]): boolean => {
    const unitHousehold = unit[0].household.trim().toLowerCase();
    const unitGroup = unit[0].group;
    let bestTable: SeatingTable | null = null;
    let bestScore = -Infinity;

    for (const table of tables) {
      const seatedHere = seatedAt(table.id);
      const openSeats = table.capacity - seatedHere.length;
      if (openSeats < unit.length) continue;
      if (hasConflictAt(unit, table.id)) continue;

      const sameHouseholdHere = unitHousehold
        ? seatedHere.filter((o) => o.household.trim().toLowerCase() === unitHousehold).length
        : 0;
      const sameGroupCount = seatedHere.filter((o) => o.group === unitGroup).length;

      const score =
        sameHouseholdHere * 1000 +
        sameGroupCount * 20 +
        (seatedHere.length === 0 ? 5 : 0) +
        openSeats * 0.2;

      if (score > bestScore) {
        bestScore = score;
        bestTable = table;
      }
    }
    return bestTable ? placeUnit(unit, bestTable) : false;
  };

  const anchored = units.filter((u) => {
    const key = u[0].household.trim().toLowerCase();
    return key && householdTables.has(key);
  });
  const rest = units.filter((u) => !anchored.includes(u));

  const sortUnits = (a: Guest[], b: Guest[]) =>
    b.length - a.length ||
    a[0].group.localeCompare(b[0].group) ||
    a[0].name.localeCompare(b[0].name);
  anchored.sort(sortUnits);
  rest.sort(sortUnits);

  for (const unit of anchored) {
    const key = unit[0].household.trim().toLowerCase();
    const targets = Array.from(householdTables.get(key) || [])
      .map((id) => tables.find((t) => t.id === id))
      .filter((t): t is SeatingTable => Boolean(t))
      .map((t) => ({
        table: t,
        householdHere: seatedAt(t.id).filter(
          (o) => o.household.trim().toLowerCase() === key
        ).length,
      }))
      .sort((a, b) => b.householdHere - a.householdHere);

    let placed = false;
    for (const { table } of targets) {
      const seatedHere = seatedAt(table.id);
      if (seatedHere.length + unit.length > table.capacity) continue;
      if (hasConflictAt(unit, table.id)) continue;
      placed = placeUnit(unit, table);
      if (placed) break;
    }
    if (!placed) {
      placeByScoring(unit);
    }
  }

  for (const unit of rest) {
    placeByScoring(unit);
  }

  const unplacedCount = nextGuests.filter((g) => !g.tableId).length;
  const placedCount = unseated.length - unplacedCount;
  const splitCount = findSplitHouseholds(nextGuests).length;
  return { guests: nextGuests, placedCount, unplacedCount, splitCount };
}

/**
 * Lock-aware & Household-aware Shuffle:
 * - Locked guests keep their exact table & seat.
 * - Unlocked household members prioritize joining their locked family/partner's table.
 * - Remaining unlocked units are distributed evenly while respecting Keep-Apart
 *   rules. A unit with no conflict-free open table attempts ONE bounded seat
 *   swap; if that fails it stays Unassigned — we never silently seat a guest at
 *   a conflicting table, and we never claim conflicts were "unavoidable".
 */
export function shuffleAllSeats(
  guests: Guest[],
  tables: SeatingTable[]
): { guests: Guest[]; unplacedCount: number; conflictCount: number } {
  const nextGuests = guests.map((g) =>
    g.locked && g.tableId
      ? { ...g }
      : { ...g, tableId: null as string | null, seatIndex: null as number | null }
  );

  const unlocked = nextGuests.filter((g) => !(g.locked && g.tableId));
  const units = buildHouseholdUnits(unlocked);

  for (let i = units.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [units[i], units[j]] = [units[j], units[i]];
  }
  units.sort((a, b) => b.length - a.length);

  const seatedAt = (tableId: string) => nextGuests.filter((g) => g.tableId === tableId);
  const openSeatsAt = (table: SeatingTable) => table.capacity - seatedAt(table.id).length;
  const conflictsWith = (unit: Guest[], seated: Guest[]) =>
    unit.some((member) =>
      seated.some((o) => member.avoidIds.includes(o.id) || o.avoidIds.includes(member.id))
    );

  const pickBest = (unit: Guest[], candidates: SeatingTable[]) => {
    const unitHousehold = unit[0].household.trim().toLowerCase();
    return [...candidates].sort((a, b) => {
      const seatedA = seatedAt(a.id);
      const seatedB = seatedAt(b.id);
      const hhA = unitHousehold
        ? seatedA.filter((o) => o.household.trim().toLowerCase() === unitHousehold).length
        : 0;
      const hhB = unitHousehold
        ? seatedB.filter((o) => o.household.trim().toLowerCase() === unitHousehold).length
        : 0;
      if (hhA !== hhB) return hhB - hhA; // Keep unlocked partners with locked household members
      return seatedA.length / a.capacity - seatedB.length / b.capacity;
    })[0];
  };

  const placeUnit = (unit: Guest[], table: SeatingTable): boolean => {
    for (const member of unit) {
      const seatIndex = findFirstOpenSeatIndex(nextGuests, table);
      if (seatIndex === null) return false;
      member.tableId = table.id;
      member.seatIndex = seatIndex;
    }
    return true;
  };

  /** One bounded swap: trade seats with an unlocked, household-free guest on a
   * full-but-conflict-free table, relocating that guest to any table where they
   * fit without conflicts. Locks are never broken. */
  const trySwapIntoFullTable = (unit: Guest[]): boolean => {
    if (unit.length !== 1) return false;
    const member = unit[0];
    const fullConflictFree = tables.filter(
      (t) => openSeatsAt(t) < 1 && !conflictsWith(unit, seatedAt(t.id))
    );
    for (const target of fullConflictFree) {
      const movable = seatedAt(target.id).find((g) => !g.locked && !g.household.trim());
      if (!movable) continue;
      for (const other of tables) {
        if (other.id === target.id || openSeatsAt(other) < 1) continue;
        const otherSeated = seatedAt(other.id);
        if (
          movable.avoidIds.some((id) => otherSeated.some((o) => o.id === id)) ||
          otherSeated.some((o) => o.avoidIds.includes(movable.id))
        ) {
          continue;
        }
        const seatElsewhere = findFirstOpenSeatIndex(nextGuests, other);
        if (seatElsewhere === null) continue;
        const freedSeat = movable.seatIndex;
        movable.tableId = other.id;
        movable.seatIndex = seatElsewhere;
        member.tableId = target.id;
        member.seatIndex = freedSeat;
        return true;
      }
    }
    return false;
  };

  for (const unit of units) {
    if (unit[0].tableId) continue; // already seated by an earlier swap
    const openTables = tables.filter((t) => openSeatsAt(t) >= unit.length);
    const conflictFree = openTables.filter((t) => !conflictsWith(unit, seatedAt(t.id)));
    const chosen = pickBest(unit, conflictFree);
    if (chosen) {
      placeUnit(unit, chosen);
      continue;
    }
    // No conflict-free table with space: bounded swap, else stay Unassigned.
    trySwapIntoFullTable(unit);
  }

  return {
    guests: nextGuests,
    unplacedCount: nextGuests.filter((g) => !g.tableId).length,
    conflictCount: findTableConflicts(nextGuests).length,
  };
}

/** Narrowest CSS width the planner floor canvas can shrink to (min-w-[660px]). */
export const MIN_CANVAS_WIDTH_PX = 660;
/** Extra virtual breathing room between aligned footprints. */
const ALIGN_PADDING_V = 30;
/** CSS ring (ring-4) + border (2×2px) + corner badge overflow slack, in px. */
const FOOTPRINT_ALLOWANCE_PX = 16;
/** Rendered seat dot size (h-3 w-3) and its radius, in CSS px. */
const SEAT_DOT_CSS_PX = 12;
const SEAT_DOT_RADIUS_PX = SEAT_DOT_CSS_PX / 2;

/** Exact copy of the planner's seat-dot layout geometry (sm breakpoint, CSS px). */
export function computeSeatDotPositions(table: SeatingTable): Array<{ x: number; y: number }> {
  const count = table.capacity;
  const dots: Array<{ x: number; y: number }> = [];
  if (table.shape === "round") {
    const r = 48;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count - Math.PI / 2;
      dots.push({ x: Math.cos(angle) * r, y: Math.sin(angle) * r });
    }
    return dots;
  }
  if (table.shape === "pod") {
    const perSide = Math.ceil(count / 2);
    const span = Math.min(110, Math.max(44, perSide * 18));
    for (let i = 0; i < count; i++) {
      const isTop = i < perSide;
      const idx = isTop ? i : i - perSide;
      const rowCount = isTop ? perSide : count - perSide;
      const dx = rowCount === 1 ? 0 : -span / 2 + (span * idx) / (rowCount - 1);
      dots.push({ x: dx, y: isTop ? -40 : 40 });
    }
    return dots;
  }

  const isHead = table.shape === "head";
  const isVertical = table.orientation === "vertical";
  const sideACount = isHead ? count : Math.ceil(count / 2);
  const sideBCount = count - sideACount;
  const span = Math.min(118, Math.max(58, sideACount * 16));

  if (isVertical) {
    for (let i = 0; i < sideACount; i++) {
      const dy = sideACount === 1 ? 0 : -span / 2 + (span * i) / (sideACount - 1);
      dots.push({ x: isHead ? -38 : -40, y: dy });
    }
    for (let i = 0; i < sideBCount; i++) {
      const dy = sideBCount === 1 ? 0 : -span / 2 + (span * i) / (sideBCount - 1);
      dots.push({ x: 40, y: dy });
    }
    return dots;
  }

  for (let i = 0; i < sideACount; i++) {
    const dx = sideACount === 1 ? 0 : -span / 2 + (span * i) / (sideACount - 1);
    dots.push({ x: dx, y: isHead ? -36 : -38 });
  }
  for (let i = 0; i < sideBCount; i++) {
    const dx = sideBCount === 1 ? 0 : -span / 2 + (span * i) / (sideBCount - 1);
    dots.push({ x: dx, y: 38 });
  }
  return dots;
}

/** Rendered CSS body size of each table shape/orientation (sm breakpoint classes). */
function getTableBodyCssPx(table: SeatingTable): { width: number; height: number } {
  if (table.shape === "round") return { width: 80, height: 80 }; // sm:h-20 sm:w-20
  if (table.shape === "pod") return { width: 80, height: 60 }; // sm:h-15 sm:w-20
  if (table.shape === "head") {
    return table.orientation === "vertical"
      ? { width: 56, height: 144 } // sm:h-36 sm:w-14
      : { width: 144, height: 52 }; // sm:h-13 sm:w-36
  }
  return table.orientation === "vertical"
    ? { width: 60, height: 128 } // sm:h-32 sm:w-15
    : { width: 128, height: 56 }; // sm:h-14 sm:w-32
}

/**
 * TRUE rendered CSS footprint of a table: body + seat dots + ring/badge
 * allowance, per shape, orientation, and capacity. Tables have fixed CSS
 * sizes while the canvas scales, so overlap is decided in CSS pixels.
 */
export function getTableFootprintCss(table: SeatingTable): { width: number; height: number } {
  const body = getTableBodyCssPx(table);
  const dots = computeSeatDotPositions(table);
  let halfW = body.width / 2;
  let halfH = body.height / 2;
  for (const dot of dots) {
    halfW = Math.max(halfW, Math.abs(dot.x) + SEAT_DOT_RADIUS_PX);
    halfH = Math.max(halfH, Math.abs(dot.y) + SEAT_DOT_RADIUS_PX);
  }
  return {
    width: halfW * 2 + FOOTPRINT_ALLOWANCE_PX,
    height: halfH * 2 + FOOTPRINT_ALLOWANCE_PX,
  };
}

export function hasRoomForFloorNamePill(
  table: SeatingTable, allTables: SeatingTable[], canvasWidthPx: number, pillHeightPx = 20
) {
  const scale = canvasWidthPx / ROOM_WIDTH;
  // Match the 144px pill's edge alignment and top offset in the floor view.
  const left = table.x < 180 ? 0 : table.x > ROOM_WIDTH - 180 ? -144 : -72;
  const bottom = getTableFootprintCss(table).height / 2 - 4 + pillHeightPx;
  return !allTables.some(other => {
    if (other.y <= table.y) return false;
    const dx = (other.x - table.x) * scale;
    const dy = (other.y - table.y) * scale;
    const body = getTableBodyCssPx(other);
    const overlaps = (x: number, halfWidth: number, top: number) =>
      dx + x + halfWidth > left && dx + x - halfWidth < left + 144 && dy + top < bottom;
    return overlaps(0, body.width / 2, -body.height / 2) ||
      computeSeatDotPositions(other).some(dot => overlaps(dot.x, SEAT_DOT_RADIUS_PX, dot.y - SEAT_DOT_RADIUS_PX));
  });
}

/**
 * Virtual-room footprint of a table at the NARROWEST canvas (660 CSS px ⇒
 * scale 0.66): virtual units = real CSS px / 0.66. Align and add-table both
 * space centers by these bounds so the rendered rectangles never overlap.
 */
export function getTableFootprintVirtual(
  table: SeatingTable,
  minCanvasWidthPx = MIN_CANVAS_WIDTH_PX,
  room?: RoomDimensions
): { width: number; height: number } {
  if (room || table.rotation !== undefined) {
    const b = getTableRotatedBounds(table, room), chairs = computeChairLayouts(table, room);
    return { width: Math.ceil(Math.max(b.width/2, ...chairs.map(c=>Math.abs(c.worldX-table.x)+10))*2+20), height: Math.ceil(Math.max(b.height/2, ...chairs.map(c=>Math.abs(c.worldY-table.y)+10))*2+20) };
  }
  const css = getTableFootprintCss(table);
  const scale = minCanvasWidthPx / ROOM_WIDTH;
  return {
    width: Math.ceil(css.width / scale),
    height: Math.ceil(css.height / scale),
  };
}

/** True if two tables' rendered footprints (virtual units) overlap. */
export function tableFootprintsOverlap(a: SeatingTable, b: SeatingTable, room?: RoomDimensions): boolean {
  const fa = getTableFootprintVirtual(a, undefined, room);
  const fb = getTableFootprintVirtual(b, undefined, room);
  return (
    Math.abs(a.x - b.x) < (fa.width + fb.width) / 2 &&
    Math.abs(a.y - b.y) < (fa.height + fb.height) / 2
  );
}

/**
 * Grid-aligns tables using their REAL rendered footprints: head tables wrap
 * into rows (never one forced row), regular tables get columns sized by the
 * batch's largest footprint, and every neighbor keeps at least
 * footprint + padding between centers — zero overlap at the 660px canvas.
 * With many tables the layout extends below the default room; the UI scrolls
 * and the Floor Plan PDF scales to the real content height.
 */
export function autoArrangeTables(tables: SeatingTable[], room?: RoomDimensions): SeatingTable[] {
  if (tables.length === 0) return [];
  const headTables = tables.filter((t) => t.shape === "head");
  const regularTables = tables.filter((t) => t.shape !== "head");

  const next = new Map<string, { x: number; y: number }>();
  const marginX = 60;
  const usableW = ROOM_WIDTH - marginX * 2;

  // Head tables: as many per row as their own footprint allows, then wrap.
  let headBlockBottom = 0;
  if (headTables.length > 0) {
    const headFeet = headTables.map((t) => getTableFootprintVirtual(t, undefined, room));
    const headMaxW = Math.max(...headFeet.map((f) => f.width));
    const headMaxH = Math.max(...headFeet.map((f) => f.height));
    const headPerRow = Math.max(1, Math.floor(usableW / (headMaxW + ALIGN_PADDING_V)));
    const headCellW = usableW / headPerRow;
    const headCellH = headMaxH + ALIGN_PADDING_V;
    const headTopY = Math.max(120, Math.ceil(headMaxH / 2) + 8);
    headTables.forEach((t, idx) => {
      const col = idx % headPerRow;
      const row = Math.floor(idx / headPerRow);
      const x = Math.round(marginX + headCellW * col + headCellW / 2);
      const y = Math.round(headTopY + row * headCellH);
      next.set(t.id, { x, y });
      headBlockBottom = Math.max(headBlockBottom, y + headMaxH / 2);
    });
  }

  // Regular tables: columns/rows sized by the batch's largest footprint.
  let regularStartY = 145;
  if (headTables.length > 0) {
    const regularFeet = regularTables.map((t) => getTableFootprintVirtual(t, undefined, room));
    const regularMaxH =
      regularTables.length > 0 ? Math.max(...regularFeet.map((f) => f.height)) : 0;
    regularStartY = Math.round(headBlockBottom + regularMaxH / 2 + ALIGN_PADDING_V);
  }
  if (regularTables.length > 0) {
    const feet = regularTables.map((t) => getTableFootprintVirtual(t, undefined, room));
    const maxW = Math.max(...feet.map((f) => f.width));
    const maxH = Math.max(...feet.map((f) => f.height));
    const cols = Math.max(1, Math.floor(usableW / (maxW + ALIGN_PADDING_V)));
    const cellW = usableW / cols;
    const cellH = maxH + ALIGN_PADDING_V;
    regularTables.forEach((t, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = Math.round(marginX + cellW * col + cellW / 2);
      const y = Math.round(regularStartY + row * cellH);
      next.set(t.id, { x, y });
    });
  }

  return tables.map((t) => {
    const pos = next.get(t.id);
    return pos ? { ...t, x: Math.max(85, Math.min(915, pos.x)), y: Math.max(80, Math.min(MAX_ROOM_HEIGHT - 80, pos.y)) } : t;
  });
}

/**
 * Next free grid spot for a NEW table, checked against the REAL rendered
 * footprints (shape + orientation + seat dots) of every existing table. Every
 * returned coordinate keeps the whole footprint inside the shared
 * MAX_ROOM_HEIGHT bound AND passes a zero-overlap collision check against all
 * existing tables — including rows opened below the deepest table, which are
 * re-checked rather than clamped back into the room unchecked. Returns null
 * only when no in-bounds, collision-free spot exists at all.
 */
export function findFreeTableSpot(
  tables: SeatingTable[],
  candidate: SeatingTable,
  minCanvasWidthPx = MIN_CANVAS_WIDTH_PX,
  room?: RoomDimensions
): { x: number; y: number } | null {
  const foot = getTableFootprintVirtual(candidate, minCanvasWidthPx, room);
  const marginX = 60;
  const usableW = ROOM_WIDTH - marginX * 2;
  const cols = Math.max(1, Math.floor(usableW / (foot.width + 30)));
  const cellW = usableW / cols;
  const cellH = foot.height + 30;
  // Vertical bounds the returned CENTER must respect so the whole footprint
  // stays inside the one shared canvas bound (validateImportedPlan agrees).
  const minY = Math.max(145, Math.ceil(foot.height / 2) + 20);
  const maxY = MAX_ROOM_HEIGHT - Math.ceil(foot.height / 2) - 40;

  const overlapsExisting = (x: number, y: number) =>
    tables.some((t) => tableFootprintsOverlap({ ...candidate, x, y }, t, room));

  const firstFreeInRow = (y: number): { x: number; y: number } | null => {
    if (y < minY || y > maxY) return null;
    for (let col = 0; col < cols; col++) {
      const x = Math.round(marginX + cellW * col + cellW / 2);
      if (x >= Math.max(85, foot.width / 2) && x <= Math.min(915, ROOM_WIDTH - foot.width / 2) && !overlapsExisting(x, y)) return { x, y };
    }
    return null;
  };

  for (let row = 0; ; row++) {
    const y = Math.round(minY + row * cellH);
    if (y > maxY) break;
    const spot = firstFreeInRow(y);
    if (spot) return spot;
  }
  // Every grid row is occupied: open NEW rows below the deepest table. The
  // canvas height (getPlanCanvasHeight) extends automatically, and each row
  // is still collision-checked — a coordinate is never clamped and returned
  // without passing the same overlap test as the grid scan above.
  const deepestBottom = tables.reduce(
    (max, t) => Math.max(max, t.y + getTableFootprintVirtual(t, minCanvasWidthPx, room).height / 2),
    minY
  );
  let newY = Math.round(deepestBottom + foot.height / 2 + 30);
  while (newY <= maxY) {
    const spot = firstFreeInRow(newY);
    if (spot) return spot;
    newY += cellH;
  }
  return null;
}

export function getRoomTargetHeight(room?: Pick<RoomDimensions, "width" | "depth"> | null): number {
  if (!room || !Number.isFinite(room.width) || !Number.isFinite(room.depth) || room.width <= 0 || room.depth <= 0) return ROOM_HEIGHT;
  return Math.max(MIN_ROOM_CANVAS_HEIGHT, Math.min(MAX_ROOM_HEIGHT, Math.round(ROOM_WIDTH * (room.depth / room.width))));
}

/** Virtual canvas height needed to show all tables and landmarks without overlap. */
export function getPlanCanvasHeight(
  tables: SeatingTable[],
  landmarks: RoomLandmark[],
  room?: (Pick<RoomDimensions,"width"|"depth"> & Partial<Pick<RoomDimensions,"unit">>) | null
): number {
  let h = room ? getRoomTargetHeight(room) : ROOM_HEIGHT;
  for (const t of tables) {
    const foot = getTableFootprintVirtual(t, undefined, room ? {...room,unit:room.unit??"ft"} : undefined);
    h = Math.max(h, t.y + Math.ceil(foot.height / 2) + 20);
  }
  for (const lm of landmarks) h = Math.max(h, lm.y + lm.height + 20);
  return Math.min(MAX_ROOM_HEIGHT, Math.round(h));
}

export const FT_PER_METER = 3.280839895;

export function getRoomDimensionLimits(unit: RoomDimensions["unit"]): { min: number; max: number } {
  return unit === "m" ? { min: 3, max: 122 } : { min: 10, max: 400 };
}

export function clampRoomDimension(value: number, unit: RoomDimensions["unit"]): number {
  const { min, max } = getRoomDimensionLimits(unit);
  const clamped = Math.max(min, Math.min(max, value));
  return unit === "m" ? Math.round(clamped * 10) / 10 : Math.round(clamped);
}

export function convertRoomDimensionUnits(
  room: RoomDimensions,
  nextUnit: RoomDimensions["unit"]
): RoomDimensions {
  if (room.unit === nextUnit) return { ...room };
  const factor = nextUnit === "m" ? 1 / FT_PER_METER : FT_PER_METER;
  return {
    unit: nextUnit,
    width: clampRoomDimension(room.width * factor, nextUnit),
    depth: clampRoomDimension(room.depth * factor, nextUnit),
  };
}

export function fitPlanToRoomDimensions(
  tables: SeatingTable[], landmarks: RoomLandmark[],
  nextRoom: Pick<RoomDimensions, "width" | "depth"> & Partial<Pick<RoomDimensions, "unit">>,
  prevRoom?: Pick<RoomDimensions, "width" | "depth"> & Partial<Pick<RoomDimensions, "unit">> | null
) {
  const targetH = prevRoom && getRoomTargetHeight(nextRoom)>=getRoomTargetHeight(prevRoom) ? Math.max(getRoomTargetHeight(nextRoom),getPlanCanvasHeight(tables,landmarks,prevRoom)) : getRoomTargetHeight(nextRoom);
  if (prevRoom && nextRoom.unit === prevRoom.unit && nextRoom.width === prevRoom.width && targetH >= getRoomTargetHeight(prevRoom)) {
    return { tables, landmarks, adjustedCount: 0 };
  }
  const prevH = getPlanCanvasHeight(tables, landmarks, prevRoom);
  if (tables.every((t,index) => {
        const room={...nextRoom,unit:nextRoom.unit??"ft"};
        const b=getTableRotatedBounds(t,room);
        if(b.x<16 || b.x+b.width>984 || tables.slice(index+1).some(other=>tableFootprintsOverlap(t,other,room))) return false;
        const halfH = Math.ceil(getTableFootprintVirtual(t, undefined, nextRoom.unit ? {unit: nextRoom.unit, ...nextRoom} : undefined).height / 2);
        return t.y >= Math.max(80, halfH + 20) && t.y + halfH + 20 <= targetH;
      }) &&
      landmarks.every(lm => lm.y >= 16 && lm.y + lm.height + 20 <= targetH)) {
    return { tables, landmarks, adjustedCount: 0 };
  }
  const scaleY = Math.min(1, targetH / Math.max(1, prevH));
  let tableAdjusted = 0;
  let unresolvedTableCollision = false;
  const nextTables = [...tables];
  const placed: SeatingTable[] = [];
  const ordered = tables.map((t, index) => ({ t, index })).sort((a, b) => a.t.y - b.t.y);
  for (const { t: original, index } of ordered) {
    const room = {...nextRoom,unit:nextRoom.unit??'ft'};
    const b=getTableRotatedBounds(original,room);
    const x=Math.max(Math.max(85,Math.ceil(b.width/2+16)),Math.min(Math.min(915,Math.floor(984-b.width/2)),original.x));
    const t=x===original.x?original:{...original,x};
    const foot = getTableFootprintVirtual(t, undefined, nextRoom.unit ? {unit: nextRoom.unit, ...nextRoom} : undefined);
    const halfH = Math.ceil(foot.height / 2);
    const minY = Math.max(80, halfH + 20);
    const maxY = Math.max(minY, targetH - halfH - 20);
    const canvasMaxY = MAX_ROOM_HEIGHT - halfH - 20;
    let y = Math.max(minY, Math.min(maxY, Math.round(t.y * scaleY)));
    while (true) {
      const other = placed.find(other => {
        const otherFoot = getTableFootprintVirtual(other, undefined, nextRoom.unit ? {unit: nextRoom.unit, ...nextRoom} : undefined);
        return Math.abs(t.x - other.x) < (foot.width + otherFoot.width) / 2 + 12 &&
          Math.abs(y - other.y) < (foot.height + otherFoot.height) / 2 + 12;
      });
      if (!other) break;
      const otherFoot = getTableFootprintVirtual(other, undefined, nextRoom.unit ? {unit: nextRoom.unit, ...nextRoom} : undefined);
      const nextY = other.y + Math.ceil((otherFoot.height + foot.height) / 2) + 16;
      if (nextY > canvasMaxY) {
        unresolvedTableCollision = true;
        break;
      }
      y = nextY;
    }
    if (unresolvedTableCollision) break;
    const nextTable = y === t.y ? t : { ...t, y };
    if (y !== original.y || x !== original.x) tableAdjusted++;
    nextTables[index] = nextTable;
    placed.push(nextTable);
  }
  let adjustedCount = unresolvedTableCollision ? 0 : tableAdjusted;
  const finalTables = unresolvedTableCollision ? tables : nextTables;
  const nextLandmarks = landmarks.map(lm => {
    const height = Math.min(lm.height, Math.max(32, targetH - 36));
    // Stay within the 16px landmark bounds while reserving the canvas's 20px padding.
    const maxY = Math.max(16, targetH - height - 20);
    const y = Math.max(16, Math.min(maxY, Math.round(lm.y * scaleY)));
    if (y === lm.y && height === lm.height) return lm;
    adjustedCount++;
    return { ...lm, y, height };
  });
  return { tables: finalTables, landmarks: nextLandmarks, adjustedCount };
}

const HAN_START_RE = /^\p{Script=Han}/u;
const POLYPHONIC_SURNAME_INITIALS: Record<string, string> = {
  曾: "Z", 覃: "Q", 翟: "Z", 单: "S", 解: "X", 查: "Z", 仇: "Q", 朴: "P", 区: "O", 缪: "M", 盖: "G", 繁: "P", 𠮷: "J",
};
const PINYIN_BOUNDARIES: ReadonlyArray<readonly [string, string]> = [
  ["A", "吖"], ["B", "丷"], ["C", "嚓"], ["D", "咑"], ["E", "妸"], ["F", "发"], ["G", "旮"], ["H", "哈"], ["J", "丌"], ["K", "咔"], ["L", "垃"], ["M", "呣"], ["N", "拏"], ["O", "喔"], ["P", "妑"], ["Q", "七"], ["R", "呥"], ["S", "仨"], ["T", "他"], ["W", "屲"], ["X", "夕"], ["Y", "丫"], ["Z", "帀"],
];
function pinyinBucket(first: string, collator: Intl.Collator): string {
  for (let i = PINYIN_BOUNDARIES.length - 1; i >= 0; i--) {
    if (collator.compare(first, PINYIN_BOUNDARIES[i][1]) >= 0) return PINYIN_BOUNDARIES[i][0];
  }
  return "#";
}
export function createValidatedPinyinCollator(collatorFactory: typeof Intl.Collator = Intl.Collator): Intl.Collator | null {
  try {
    if (!collatorFactory.supportedLocalesOf(["zh-CN-u-co-pinyin"]).length) return null;
    const collator = new collatorFactory("zh-CN-u-co-pinyin");
    if (!collator.resolvedOptions().locale.toLowerCase().startsWith("zh")) return null;
    for (let i = 1; i < PINYIN_BOUNDARIES.length; i++) {
      if (collator.compare(PINYIN_BOUNDARIES[i - 1][1], PINYIN_BOUNDARIES[i][1]) >= 0) return null;
    }
    for (const [surname, initial] of [["陈", "C"], ["李", "L"], ["王", "W"], ["张", "Z"], ["龘", "D"]]) {
      if (pinyinBucket(surname, collator) !== initial) return null;
    }
    return collator;
  } catch { return null; }
}
const pinyinCollator = createValidatedPinyinCollator();

export function getLastNameSortKey(fullName: string): string {
  const trimmed = fullName.trim();
  if (HAN_START_RE.test(trimmed)) return trimmed.replace(/\s+/g, " ");
  const cleaned = trimmed
    .replace(/\b(jr\.?|sr\.?|ii|iii|iv|phd|md)\s*$/i, "")
    .trim();
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length <= 1) return cleaned.toLowerCase();
  const last = tokens[tokens.length - 1];
  const rest = tokens.slice(0, -1).join(" ");
  return `${last.toLowerCase()}, ${rest.toLowerCase()}`;
}

export function resolveAlphabetBucket(sortKey: string, collator: Intl.Collator | null): string {
  const trimmed = sortKey.trim();
  if (!trimmed) return "#";
  const first = Array.from(trimmed)[0];
  const base = first.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/^[A-Za-z]/.test(base)) return base[0].toUpperCase();
  if (HAN_START_RE.test(first)) {
    if (POLYPHONIC_SURNAME_INITIALS[first]) return POLYPHONIC_SURNAME_INITIALS[first];
    const cp = first.codePointAt(0)!;
    if (0x4e00 <= cp && cp <= 0x9fa5 && collator) return pinyinBucket(first, collator);
  }
  return "#";
}
export function getAlphabetBucket(sortKey: string): string {
  return resolveAlphabetBucket(sortKey, pinyinCollator);
}
export function compareGuestsForAlphabeticalPoster(aName: string, bName: string): number {
  const keyA = getLastNameSortKey(aName), keyB = getLastNameSortKey(bName);
  const bucketRank = (bucket: string) => bucket === "#" ? 26 : bucket.charCodeAt(0) - 65;
  const rankDiff = bucketRank(getAlphabetBucket(keyA)) - bucketRank(getAlphabetBucket(keyB));
  if (rankDiff) return rankDiff;
  const hanA = HAN_START_RE.test(keyA), hanB = HAN_START_RE.test(keyB);
  if (hanA !== hanB) return hanA ? -1 : 1;
  const cmp = hanA && pinyinCollator ? pinyinCollator.compare(keyA, keyB) : keyA.localeCompare(keyB);
  return cmp || aName.localeCompare(bName) || (aName < bName ? -1 : aName > bName ? 1 : 0);
}

export function computeEntreeSummary(
  guests: Guest[]
): Array<{ entree: EntreeChoice; label: string; count: number }> {
  const counts = new Map<EntreeChoice, number>();
  for (const g of guests) {
    counts.set(g.entree, (counts.get(g.entree) || 0) + 1);
  }
  return Array.from(counts.entries())
    .filter(([entree]) => entree !== "standard")
    .map(([entree, count]) => ({ entree, label: ENTREE_LABELS[entree].label, count }))
    .sort((a, b) => b.count - a.count);
}

export function computeSpecialNeedsSummary(
  guests: Guest[]
): Array<{ tag: SpecialNeedTag; label: string; count: number; isFacility: boolean }> {
  const counts = new Map<SpecialNeedTag, number>();
  for (const g of guests) {
    for (const need of g.needs) {
      counts.set(need, (counts.get(need) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .map(([tag, count]) => ({
      tag,
      label: SPECIAL_NEED_LABELS[tag].label,
      count,
      isFacility: Boolean(SPECIAL_NEED_LABELS[tag].isFacility),
    }))
    .sort((a, b) => b.count - a.count);
}

function escapeCsvCell(value: string): string {
  const safe = /^[\s]*[=+\-@]/.test(value) || /^[\t\r\n]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCateringCsv(plan: SeatingPlan, locale: Locale = "en"): string {
  const copy = getExportCopy(locale);
  const tableMap = new Map(plan.tables.map((t) => [t.id, t]));
  const rows: string[][] = [
    copy.csvHeaders,
  ];

  for (const table of plan.tables) {
    const slots = buildSeatSlotMap(table, plan.guests);
    slots.forEach((guest, idx) => {
      if (!guest) return;
      rows.push([
        table.name,
        table.sizeLabel,
        String(idx + 1),
        guest.name,
        guest.household,
        guest.group,
        copy.entree(guest.entree),
        guest.needs.map((n) => copy.need(n)).join("; "),
        guest.notes,
      ]);
    });
  }

  const unseated = plan.guests.filter((g) => !g.tableId || !tableMap.has(g.tableId));
  for (const guest of unseated) {
    rows.push([
      locale === "zh" ? "未排座" : "Unseated",
      "",
      "",
      guest.name,
      guest.household,
      guest.group,
      copy.entree(guest.entree),
      guest.needs.map((n) => copy.need(n)).join("; "),
      guest.notes,
    ]);
  }

  return rows.map((r) => r.map(escapeCsvCell).join(",")).join("\r\n");
}

function defaultSizeLabelForShape(shape: SeatingTable["shape"]): string {
  return TABLE_SIZE_PRESETS[shape][0];
}

export function validateImportedPlan(data: unknown): SeatingPlan | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as Record<string, unknown>;
  if (!Array.isArray(obj.tables) || !Array.isArray(obj.guests)) return null;

  const validShapes = new Set(["round", "rectangle", "head", "pod"]);
  const validPresetIds = new Set<PresetId>([
    "wedding-classic",
    "wedding-banquet",
    "wedding-u-shape",
    "classroom-pods",
    "classroom-rows",
    "banquet-gala",
  ]);

  const seenTableIds = new Set<string>();
  const tables: SeatingTable[] = obj.tables
    .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
    .slice(0, 60)
    .map((t, idx) => {
      let id =
        typeof t.id === "string" && t.id.trim()
          ? t.id.trim().slice(0, 64)
          : makeId(`tbl-${idx}`);
      if (seenTableIds.has(id)) id = makeId(`tbl-${idx}`);
      seenTableIds.add(id);

      const shape: SeatingTable["shape"] =
        typeof t.shape === "string" && validShapes.has(t.shape)
          ? (t.shape as SeatingTable["shape"])
          : "round";

      return {
        id,
        name:
          typeof t.name === "string" && t.name.trim()
            ? t.name.trim().slice(0, 48)
            : `Table ${idx + 1}`,
        shape,
        orientation: t.orientation === "vertical" ? "vertical" : "horizontal",
        ...(typeof t.rotation === "number" && Number.isInteger(t.rotation) && t.rotation >= 0 && t.rotation < 360 ? { rotation: normalizeRotationDeg(t.rotation) } : {}),
        sizeLabel:
          typeof t.sizeLabel === "string" && t.sizeLabel.trim()
            ? t.sizeLabel.trim().slice(0, 28)
            : defaultSizeLabelForShape(shape),
        capacity:
          typeof t.capacity === "number" && Number.isFinite(t.capacity)
            ? Math.max(2, Math.min(24, Math.round(t.capacity)))
            : 8,
        x:
          typeof t.x === "number" && Number.isFinite(t.x)
            ? Math.max(85, Math.min(ROOM_WIDTH - 85, Math.round(t.x)))
            : 200 + (idx % 4) * 200,
        y:
          typeof t.y === "number" && Number.isFinite(t.y)
            ? Math.max(80, Math.min(MAX_ROOM_HEIGHT - 80, Math.round(t.y)))
            : 180 + Math.floor(idx / 4) * 180,
      };
    });

  const tableById = new Map(tables.map((t) => [t.id, t]));
  const rawGuests = obj.guests
    .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === "object"))
    .slice(0, 400);

  const seenGuestIds = new Set<string>();
  const usedSeatsByTable = new Map<string, Set<number>>();
  const validNeeds = new Set<SpecialNeedTag>([
    "gluten-free",
    "nut-allergy",
    "dairy-free",
    "kosher-halal",
    "high-chair",
    "wheelchair",
  ]);

  const provisionalGuests: Guest[] = rawGuests.map((g, idx) => {
    let id =
      typeof g.id === "string" && g.id.trim()
        ? g.id.trim().slice(0, 64)
        : makeId(`g-${idx}`);
    if (seenGuestIds.has(id)) id = makeId(`g-${idx}`);
    seenGuestIds.add(id);

    let tableId: string | null =
      typeof g.tableId === "string" && tableById.has(g.tableId) ? g.tableId : null;
    let seatIndex: number | null = null;

    if (tableId) {
      const table = tableById.get(tableId)!;
      const used = usedSeatsByTable.get(tableId) || new Set<number>();
      if (used.size >= table.capacity) {
        tableId = null;
      } else {
        const requested =
          typeof g.seatIndex === "number" && Number.isFinite(g.seatIndex)
            ? Math.round(g.seatIndex)
            : -1;
        if (requested >= 0 && requested < table.capacity && !used.has(requested)) {
          seatIndex = requested;
        } else {
          for (let s = 0; s < table.capacity; s++) {
            if (!used.has(s)) {
              seatIndex = s;
              break;
            }
          }
        }
        if (seatIndex !== null) {
          used.add(seatIndex);
          usedSeatsByTable.set(tableId, used);
        } else {
          tableId = null;
        }
      }
    }

    let entree: EntreeChoice =
      typeof g.entree === "string" ? normalizeEntree(g.entree) : "standard";
    const needSet = new Set<SpecialNeedTag>();

    if (Array.isArray(g.needs)) {
      for (const item of g.needs) {
        if (typeof item === "string" && validNeeds.has(item as SpecialNeedTag)) {
          needSet.add(item as SpecialNeedTag);
        }
      }
    } else if (typeof g.dietary === "string" && g.dietary !== "none") {
      const migratedEntree = normalizeEntree(g.dietary);
      if (migratedEntree !== "standard") {
        entree = migratedEntree;
      }
      const migratedNeeds = extractSpecialNeeds(g.dietary);
      migratedNeeds.needs.forEach((n) => needSet.add(n));
    }

    return {
      id,
      name:
        typeof g.name === "string" && g.name.trim()
          ? g.name.trim().slice(0, 80)
          : `Guest ${idx + 1}`,
      group: typeof g.group === "string" ? g.group.slice(0, 40) : "Guests",
      household: typeof g.household === "string" ? g.household.slice(0, 48) : "",
      entree,
      needs: Array.from(needSet),
      notes: typeof g.notes === "string" ? g.notes.slice(0, 240) : "",
      tableId,
      seatIndex,
      locked: Boolean(g.locked && tableId),
      // No arbitrary truncation: every keep-apart rule survives restore
      avoidIds: Array.isArray(g.avoidIds)
        ? g.avoidIds.filter((ref): ref is string => typeof ref === "string")
        : [],
    };
  });

  // Validate references, drop self-links and unknown ids, then rebuild the
  // symmetric pair (A→B implies B→A) so conflict detection stays consistent.
  const validGuestIds = new Set(provisionalGuests.map((g) => g.id));
  const avoidSets = new Map<string, Set<string>>();
  for (const g of provisionalGuests) {
    const refs = new Set(
      g.avoidIds.filter((ref) => ref !== g.id && validGuestIds.has(ref))
    );
    avoidSets.set(g.id, refs);
  }
  for (const [guestId, refs] of avoidSets.entries()) {
    for (const ref of refs) {
      avoidSets.get(ref)?.add(guestId);
    }
  }
  const guests: Guest[] = provisionalGuests.map((g) => ({
    ...g,
    avoidIds: Array.from(avoidSets.get(g.id) || []),
  }));

  const validLandmarks = new Set([
    "dance-floor",
    "stage",
    "entrance",
    "bar",
    "dj",
    "cake",
    "whiteboard",
  ]);
  const landmarks = Array.isArray(obj.landmarks)
    ? obj.landmarks
        .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === "object"))
        .slice(0, 12)
        .map((l, idx) => {
          const width =
            typeof l.width === "number" && Number.isFinite(l.width)
              ? Math.max(80, Math.min(420, Math.round(l.width)))
              : 180;
          const height =
            typeof l.height === "number" && Number.isFinite(l.height)
              ? Math.max(36, Math.min(180, Math.round(l.height)))
              : 48;
          const maxX = Math.max(16, ROOM_WIDTH - width - 16);
          const maxY = Math.max(16, MAX_ROOM_HEIGHT - height - 16);
          return {
            id: typeof l.id === "string" ? l.id.slice(0, 64) : makeId(`lm-${idx}`),
            label:
              typeof l.label === "string" && l.label.trim()
                ? truncateGraphemes(l.label.trim(), 32)
                : "Area",
            kind:
              typeof l.kind === "string" && validLandmarks.has(l.kind)
                ? (l.kind as SeatingPlan["landmarks"][number]["kind"])
                : "dance-floor",
            x:
              typeof l.x === "number" && Number.isFinite(l.x)
                ? Math.max(16, Math.min(maxX, Math.round(l.x)))
                : 380,
            y:
              typeof l.y === "number" && Number.isFinite(l.y)
                ? Math.max(16, Math.min(maxY, Math.round(l.y)))
                : 24,
            width,
            height,
          };
        })
    : [];

  const rawRoom =
    obj.room && typeof obj.room === "object" ? (obj.room as Record<string, unknown>) : null;
  const room: RoomDimensions = {
    width:
      rawRoom && typeof rawRoom.width === "number" && Number.isFinite(rawRoom.width)
        ? Math.max(10, Math.min(400, Math.round(rawRoom.width)))
        : 45,
    depth:
      rawRoom && typeof rawRoom.depth === "number" && Number.isFinite(rawRoom.depth)
        ? Math.max(10, Math.min(400, Math.round(rawRoom.depth)))
        : 30,
    unit: rawRoom?.unit === "m" ? "m" : "ft",
  };

  return {
    version: 2,
    title:
      typeof obj.title === "string" && obj.title.trim()
        ? obj.title.trim().slice(0, 80)
        : "Seating Chart",
    subtitle: typeof obj.subtitle === "string" ? obj.subtitle.slice(0, 100) : "",
    presetId:
      typeof obj.presetId === "string" && validPresetIds.has(obj.presetId as PresetId)
        ? (obj.presetId as PresetId)
        : "wedding-classic",
    room: legalizeRoom(room),
    tables,
    guests,
    landmarks: landmarks.map(item => legalizeLandmark(item)),
    updatedAt: new Date().toISOString(),
  };
}

const SHARE_TOKEN_MAX_CHARS = 40000;
const SHARE_DECODED_MAX_BYTES = 40000;

export function encodePlanToShareToken(plan: SeatingPlan): string | null {
  try {
    const json = JSON.stringify(plan);
    const bytes = new TextEncoder().encode(json);
    if (bytes.length > 26000) return null;
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  } catch {
    return null;
  }
}

export function decodePlanFromShareToken(token: string): SeatingPlan | null {
  try {
    if (!token || token.length > SHARE_TOKEN_MAX_CHARS) return null;
    const padded =
      token.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((token.length + 3) % 4);
    const binary = atob(padded);
    if (binary.length > SHARE_DECODED_MAX_BYTES) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return validateImportedPlan(parsed);
  } catch {
    return null;
  }
}

export function getMinSeatDotSpacing(table: SeatingTable): number {
  const dots = computeSeatDotPositions(table);
  let min = Infinity;
  for (const [i, a] of dots.entries()) {
    for (let j = 0; j < i; j++) {
      min = Math.min(min, Math.hypot(a.x - dots[j].x, a.y - dots[j].y));
    }
  }
  return min;
}

export function findContiguousOpenSeats(guests: Guest[], table: SeatingTable, count: number) {
  if (count <= 0) return [];
  const slots = buildSeatSlotMap(table, guests);
  const open = slots.flatMap((g, i) => g ? [] : [i]);
  if (open.length < count) return null;
  const side = Math.ceil(table.capacity / 2);
  for (const start of open) {
    const end = start + count - 1;
    if (table.shape !== "round" && end >= table.capacity) break;
    if ((table.shape === "rectangle" || table.shape === "pod") && start < side && end >= side) continue;
    const run = Array.from({ length: count }, (_, i) => (start + i) % table.capacity);
    if (run.every((i) => !slots[i])) return run;
  }
  return open.slice(0, count);
}

interface SeatMove {
  guests: Guest[];
  changed: boolean;
  swappedWithName?: string;
  reason?: "not-found" | "table-not-found" | "invalid-seat" | "table-full" | "same-seat";
}

export function moveOrSwapSeat(
  guests: Guest[], tables: SeatingTable[], guestId: string, targetTableId: string, targetSeatIndex?: number
): SeatMove {
  const guest = guests.find((g) => g.id === guestId);
  if (!guest) return { guests, changed: false, reason: "not-found" };
  const table = tables.find((t) => t.id === targetTableId);
  if (!table) return { guests, changed: false, reason: "table-not-found" };
  const slots = buildSeatSlotMap(table, guests);
  const same = guest.tableId === targetTableId;
  const index = targetSeatIndex ?? slots.indexOf(null);
  if (targetSeatIndex === undefined) {
    if (same) return { guests, changed: false, reason: "same-seat" };
    if (index < 0) return { guests, changed: false, reason: "table-full" };
  } else if (!Number.isInteger(index) || index < 0 || index >= table.capacity) {
    return { guests, changed: false, reason: "invalid-seat" };
  }
  const occupant = slots[index];
  if (occupant === guest) return { guests, changed: false, reason: "same-seat" };
  const source = tables.find((t) => t.id === guest.tableId);
  const sourceSlots = same ? slots : source ? buildSeatSlotMap(source, guests) : [];
  const back = sourceSlots.indexOf(guest);
  // Pin resolved slots so a duplicate declaration cannot reclaim the moved guest's seat.
  const resolved = new Map<Guest, number>();
  for (const row of [sourceSlots, slots]) {
    row.forEach((g, i) => { if (g) resolved.set(g, i); });
  }
  return {
    changed: true,
    ...(occupant && { swappedWithName: occupant.name }),
    guests: guests.map((g) => {
      if (g === guest) return { ...g, tableId: targetTableId, seatIndex: index, locked: same && g.locked };
      if (g === occupant) return {
        ...g, tableId: back < 0 ? null : guest.tableId,
        seatIndex: back < 0 ? null : back, locked: same && g.locked,
      };
      const seatIndex = resolved.get(g);
      return seatIndex !== undefined && seatIndex !== g.seatIndex ? { ...g, seatIndex } : g;
    }),
  };
}

interface HouseholdMove {
  changed: boolean;
  alreadySeatedCount: number;
  guests: Guest[];
  movedCount: number;
  alreadyThereCount: number;
  skippedLockedCount: number;
  hadInternalConflict: boolean;
  neededSeats: number;
  openSeats: number;
  householdName: string;
  reason?: "not-found" | "table-not-found" | "insufficient-seats" | "already-seated" | "internal-conflict";
}

export function assignHouseholdToTable(
  guests: Guest[], tables: SeatingTable[], guestId: string, targetTableId: string | null,
  options: { strictHousehold?: boolean } = {}
): HouseholdMove {
  const guest = guests.find((g) => g.id === guestId);
  const householdName = guest?.household.trim() ?? "";
  const result: HouseholdMove = {
    guests, householdName, changed: false, alreadySeatedCount: 0, movedCount: 0, alreadyThereCount: 0, skippedLockedCount: 0,
    hadInternalConflict: false, neededSeats: 0, openSeats: 0,
  };
  if (!guest) return { ...result, reason: "not-found" };
  const family = householdName
    ? guests.filter((g) => g.household.trim().toLowerCase() === householdName.toLowerCase())
    : [guest];
  result.hadInternalConflict = buildHouseholdUnits(family).length > 1;
  if (options.strictHousehold && result.hadInternalConflict) return { ...result, reason: "internal-conflict" };
  if (targetTableId === null) {
    if (options.strictHousehold && guest.locked && guest.tableId) return { ...result, skippedLockedCount: 1 };
    if (!guest.tableId && guest.seatIndex === null && !guest.locked) return { ...result, reason: "already-seated" };
    return {
      ...result, changed: true, movedCount: 1,
      guests: guests.map((g) => g === guest ? { ...g, tableId: null, seatIndex: null, locked: false } : g),
    };
  }
  const table = tables.find((t) => t.id === targetTableId);
  if (!table) return { ...result, reason: "table-not-found" };
  const bundle = result.hadInternalConflict ? [guest] : family;
  const toMove: Guest[] = [];
  for (const g of bundle) {
    if (options.strictHousehold && g.locked && g.tableId) result.skippedLockedCount++;
    else if (g.tableId === targetTableId) result.alreadyThereCount++;
    else if (g !== guest && g.locked && g.tableId) result.skippedLockedCount++;
    else toMove.push(g);
  }
  result.alreadySeatedCount = result.alreadyThereCount;
  result.neededSeats = toMove.length;
  result.openSeats = buildSeatSlotMap(table, guests).filter((s) => !s).length;
  if (!toMove.length) return { ...result, reason: "already-seated" };
  const indices = findContiguousOpenSeats(guests, table, toMove.length);
  if (!indices) return { ...result, reason: "insufficient-seats" };
  const seats = new Map(toMove.map((g, i) => [g, indices[i]]));
  return {
    ...result, changed: true, movedCount: toMove.length,
    guests: guests.map((g) => seats.has(g)
      ? { ...g, tableId: targetTableId, seatIndex: seats.get(g)!, locked: false } : g),
  };
}

export function autoSeatWithAutoTables(
  guests: Guest[], tables: SeatingTable[],
  options: { defaultShape?: TableShape; defaultCapacity?: number; room?: RoomDimensions } = {}
) {
  const initialUnseated = guests.filter((g) => !g.tableId).length;
  let nextTables = tables;
  let result = autoSeatUnseated(guests, tables);
  const template = tables.find((t) => t.shape !== "head");
  const shape = options.defaultShape ?? template?.shape ?? "round";
  const capacity = options.defaultCapacity ?? template?.capacity ?? 8;
  const label = shape === "pod" ? "Pod" : shape === "rectangle" ? "Banquet" : "Table";
  let number = tables.length + 1;
  while (result.unplacedCount && nextTables.length < 60) {
    while (nextTables.some((t) => t.id === `auto-${number}` || t.name === `${label} ${number}`)) number++;
    const candidate: SeatingTable = {
      id: `auto-${number}`, name: `${label} ${number}`, shape, capacity,
      sizeLabel: TABLE_SIZE_PRESETS[shape][0], orientation: "horizontal", x: 0, y: 0,
    };
    const spot = findFreeTableSpot(nextTables, candidate, undefined, options.room);
    if (!spot) break;
    const expanded = [...nextTables, { ...candidate, ...spot }];
    const step = autoSeatUnseated(result.guests, expanded);
    if (!step.placedCount) break;
    nextTables = expanded;
    result = step;
  }
  return {
    guests: result.guests, tables: nextTables, addedTablesCount: nextTables.length - tables.length,
    placedCount: initialUnseated - result.unplacedCount, unplacedCount: result.unplacedCount,
    splitCount: findSplitHouseholds(result.guests).length,
  };
}

export function formatShortGuestName(name: string) {
  const words = name.trim().split(/\s+/);
  return words.length === 1 ? words[0] : `${words[0]} ${Array.from(words[words.length - 1])[0]}.`;
}

type Seat = { tableId: string; seatIndex: number };

function occupied(table: SeatingTable, guests: Guest[]) {
  return buildSeatSlotMap(table, guests).flatMap((guest, seatIndex) =>
    guest ? [{ guest, tableId: table.id, seatIndex }] : []
  );
}

function applySeats(guests: Guest[], moves: Map<string, Seat>) {
  return guests.map(g => {
    const seat = moves.get(g.id);
    return seat ? { ...g, tableId: seat.tableId, seatIndex: seat.seatIndex } : g;
  });
}

export function swapTableGuests(guests: Guest[], tables: SeatingTable[], tableAId: string, tableBId: string) {
  const a = tables.find(t => t.id === tableAId);
  const b = tables.find(t => t.id === tableBId);
  const unchanged = { guests, changed: false, lockedMovedCount: 0 };
  if (!a || !b || a === b) return { ...unchanged, reason: "invalid-tables" };
  const rawA = guests.filter(g => g.tableId === tableAId);
  const rawB = guests.filter(g => g.tableId === tableBId);
  const left = occupied(a, rawA);
  const right = occupied(b, rawB);
  if (rawA.length !== left.length || rawB.length !== right.length ||
      rawA.length > b.capacity || rawB.length > a.capacity) {
    return { ...unchanged, reason: "insufficient-capacity",
      neededA: rawA.length, capB: b.capacity, neededB: rawB.length, capA: a.capacity };
  }
  const moves = new Map<string, Seat>();
  let lockedMovedCount = 0;
  function transfer(rows: typeof left, target: SeatingTable) {
    const compact = rows.some(row => row.seatIndex >= target.capacity);
    rows.forEach(({ guest, seatIndex }, i) => {
      moves.set(guest.id, { tableId: target.id, seatIndex: compact ? i : seatIndex });
      if (guest.locked) lockedMovedCount++;
    });
  }
  transfer(left, b);
  transfer(right, a);
  if (!moves.size) return { ...unchanged, reason: "empty" };
  return { guests: applySeats(guests, moves), changed: true, lockedMovedCount, reason: null };
}

function makeUniqueEntityId(prefix: string, usedIds: Set<string>) {
  let n = usedIds.size + 1;
  let id: string;
  do {
    id = `${prefix.trim().slice(0, 48)}-${n++}`;
  } while (usedIds.has(id));
  usedIds.add(id);
  return id;
}

function boundedInt(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.round(value) || 0));
}

type TableBatch = Pick<SeatingTable, "shape" | "capacity"> &
  Partial<Pick<SeatingTable, "sizeLabel" | "orientation" | "rotation">> & { count: number };

export function bulkAddTables(tables: SeatingTable[], spec: TableBatch, room?: RoomDimensions) {
  const addedTables: SeatingTable[] = [];
  if (tables.length >= 60) return { tables, addedTables, requestedCount: 0, reason: "limit-reached" };
  const requestedCount = boundedInt(spec.count, 1, Math.min(20, 60 - tables.length));
  const usedIds = new Set(tables.map(t => t.id.trim()));
  const next = tables.slice();
  let number = tables.length + 1;
  while (addedTables.length < requestedCount) {
    while (next.some(t => t.name.trim().toLowerCase() === `table ${number}`)) number++;
    const candidate: SeatingTable = {
      id: makeUniqueEntityId("tbl", usedIds), name: `Table ${number++}`,
      ...(spec.rotation !== undefined ? {rotation: spec.rotation} : {}),
      shape: spec.shape, orientation: spec.orientation ?? "horizontal",
      sizeLabel: spec.sizeLabel?.trim().slice(0, 28).trim() || defaultSizeLabelForShape(spec.shape),
      capacity: boundedInt(spec.capacity, 2, 24), x: 0, y: 0,
    };
    const spot = findFreeTableSpot(next, candidate, undefined, room);
    if (!spot) break;
    const table = { ...candidate, ...spot };
    next.push(table);
    addedTables.push(table);
  }
  return { tables: addedTables.length ? next : tables, addedTables, requestedCount,
    reason: addedTables.length < requestedCount ? "no-space" : null };
}

export function duplicateTable(tables: SeatingTable[], sourceTableId: string, room?: RoomDimensions) {
  if (tables.length >= 60) return { tables, addedTable: null, reason: "limit-reached" };
  const source = tables.find(t => t.id === sourceTableId);
  if (!source) return { tables, addedTable: null, reason: "not-found" };
  const result = bulkAddTables(tables, { ...source, count: 1 }, room);
  return { tables: result.tables, addedTable: result.addedTables[0] ?? null, reason: result.reason };
}

export function snapCanvasPosition(rawX: number, rawY: number, peers: { x: number; y: number }[],
  opts: { gridSize?: number; snapThreshold?: number; snapEnabled: boolean;
    minX: number; maxX: number; minY: number; maxY: number }) {
  const { gridSize = 20, snapThreshold = 10 } = opts;
  function axis(key: "x" | "y", raw: number, min: number, max: number) {
    let guide: number | null = null;
    let value = raw;
    if (opts.snapEnabled) {
      for (const peer of peers) {
        const delta = Math.abs(peer[key] - raw);
        if (delta <= snapThreshold && (guide === null || delta < Math.abs(guide - raw))) guide = peer[key];
      }
      value = guide ?? Math.round(raw / gridSize) * gridSize;
    }
    value = boundedInt(value, min, max);
    return [value, value === guide ? guide : null] as const;
  }
  const [x, guideX] = axis("x", rawX, opts.minX, opts.maxX);
  const [y, guideY] = axis("y", rawY, opts.minY, opts.maxY);
  return { x, y, guideX, guideY };
}

export function resizeLandmark(landmark: RoomLandmark, nextWidth: number, nextHeight: number, maxCanvasY = MAX_ROOM_HEIGHT) {
  const width = boundedInt(nextWidth, 80, 420);
  const height = boundedInt(nextHeight, 36, 180);
  return { ...landmark, width, height, x: boundedInt(landmark.x, 16, ROOM_WIDTH - width - 16),
    y: boundedInt(landmark.y, 16, Math.min(MAX_ROOM_HEIGHT, Math.round(maxCanvasY)) - height - 16) };
}

export function autoFixSeatingIssues(guests: Guest[], tables: SeatingTable[]) {
  let current = guests;
  let conflicts = findTableConflicts(current);
  const initialCount = conflicts.length;
  const splitKeys = () => new Set(findSplitHouseholds(current).map(s => s.household.toLowerCase()));
  const initialSplits = splitKeys();
  const family = (g: Guest) => g.household.trim().toLowerCase();
  const together = (g: Guest, peers: Guest[]) =>
    peers.filter(p => p !== g && family(g) && family(p) === family(g)).length;
  const avoids = (a: Guest, b: Guest) => a.avoidIds.includes(b.id) || b.avoidIds.includes(a.id);
  const pairKey = ({ guestA, guestB }: TableConflict) => JSON.stringify([guestA.id, guestB.id]);

  const lockedTables = tables.map(table => ({
    table, locks: occupied(table, guests).filter(row => row.guest.locked),
  })).filter(({ locks }) => locks.length);

  // Both passes use the same atomic validation. Guest order (and thus pair order) is stable.
  function accept(moves: Map<string, Seat>, goal: "conflict" | "split") {
    const candidate = applySeats(current, moves);
    for (const { table, locks } of lockedTables) {
      const slots = buildSeatSlotMap(table, candidate);
      if (locks.some(({ guest, seatIndex }) => slots[seatIndex]?.id !== guest.id)) return false;
    }
    const next = findTableConflicts(candidate);
    if (goal === "conflict" && next.length >= conflicts.length) return false;
    const known = new Set(conflicts.map(pairKey));
    if (next.some(pair => !known.has(pairKey(pair)))) return false;
    if (goal === "split" && findSplitHouseholds(candidate).length >= splitKeys().size) return false;
    current = candidate;
    conflicts = next;
    return true;
  }

  function resolveOne() {
    const rooms = tables.map(table => {
      const rows = occupied(table, current);
      return { table, rows, peers: rows.map(r => r.guest), open: findFirstOpenSeatIndex(current, table) };
    });
    const tried = new Set<Guest>();
    for (const { guestA, guestB, tableId } of conflicts) {
      const home = rooms.find(r => r.table.id === tableId);
      if (!home) continue;
      const candidates = [guestA, guestB].filter(g => !g.locked && !tried.has(g))
        .sort((a, b) => together(a, home.peers) - together(b, home.peers));
      for (const g of candidates) {
        tried.add(g);
        const seat = home.rows.find(r => r.guest === g);
        if (!seat) continue;
        const targets = rooms.filter(r => r !== home).map(room => ({
          ...room, score: together(g, room.peers) * 2 + Number(room.peers.some(p => g.group && p.group === g.group)),
          blocked: room.peers.filter(p => avoids(g, p)),
        })).sort((a, b) => b.score - a.score);
        for (const { table, open, blocked } of targets) {
          if (open !== null && !blocked.length &&
            accept(new Map([[g.id, { tableId: table.id, seatIndex: open }]]), "conflict")) return true;
        }
        const swaps = targets.flatMap(({ rows, peers, blocked }) =>
          rows.filter(({ guest }) => !guest.locked && blocked.every(p => p === guest) &&
            !home.peers.some(p => p !== g && avoids(guest, p)))
            .map(row => ({ row, ties: together(row.guest, peers) })));
        for (const { row } of swaps.sort((a, b) => a.ties - b.ties)) {
          if (accept(new Map([[g.id, row], [row.guest.id, seat]]), "conflict")) return true;
        }
      }
    }
    return false;
  }

  for (let step = 0; step < 50 && conflicts.length; step++) {
    if (!resolveOne()) break;
  }
  const afterConflicts = splitKeys();
  for (const { household } of findSplitHouseholds(current)) {
    const key = household.toLowerCase();
    const members = current.filter(g => g.tableId !== null && family(g) === key);
    if (buildHouseholdUnits(members).length !== 1) continue;
    const locked = new Set(members.filter(g => g.locked).map(g => g.tableId));
    if (locked.size > 1) continue;
    const cluster = (t: SeatingTable) => members.filter(g => g.tableId === t.id).length;
    const targets = tables.filter(t => (!locked.size || locked.has(t.id)) && t.capacity >= members.length)
      .sort((a, b) => cluster(b) - cluster(a));
    const rows = tables.flatMap(t => occupied(t, current));
    for (const target of targets) {
      const toMove = members.filter(g => g.tableId !== null && g.tableId !== target.id && !g.locked);
      const freedSeats = rows.filter(r => toMove.includes(r.guest));
      if (!toMove.length || freedSeats.length !== toMove.length) continue;
      const openSeats = buildSeatSlotMap(target, current).flatMap((g, i) => g ? [] : [i]);
      const required = Math.max(0, toMove.length - openSeats.length);
      if (required > freedSeats.length) continue;
      const moves = new Map<string, Seat>();
      if (required) {
        const outsiders = rows.filter(r => r.tableId === target.id && family(r.guest) !== key);
        const mustLeave = (g: Guest) => toMove.some(m => avoids(g, m));
        const priority = (g: Guest) => (mustLeave(g) ? 0 : 2) + Number(together(g, current) > 0);
        outsiders.sort((a, b) => priority(a.guest) - priority(b.guest));
        // Reserve each freed seat once, checking earlier displacements into the same table.
        for (const { guest, seatIndex } of outsiders) {
          if (moves.size === required) break;
          if (guest.locked) continue;
          const index = freedSeats.findIndex(seat => !current.some(p =>
            !toMove.includes(p) && (moves.get(p.id)?.tableId ?? p.tableId) === seat.tableId && avoids(guest, p)));
          if (index < 0) continue;
          moves.set(guest.id, freedSeats.splice(index, 1)[0]);
          openSeats.push(seatIndex);
        }
        if (moves.size !== required) continue;
      }
      const seats = required ? openSeats : findContiguousOpenSeats(current, target, toMove.length);
      if (!seats) continue;
      toMove.forEach((g, i) => moves.set(g.id, { tableId: target.id, seatIndex: seats[i] }));
      if (accept(moves, "split")) break;
    }
  }
  const remaining = splitKeys();
  const allSplits = new Set([...initialSplits, ...afterConflicts]);
  return { guests: current, changed: current !== guests, resolvedConflicts: initialCount - conflicts.length,
    reunitedHouseholds: [...allSplits].filter(k => !remaining.has(k)).length,
    remainingConflicts: conflicts.length, remainingSplits: remaining.size,
    newSplitsFromConflicts: [...afterConflicts].filter(k => !initialSplits.has(k) && remaining.has(k)).length };
}

export function computeFitZoom(containerW: number, containerH: number, canvasH: number, showFloorNames = false) {
  if (containerW <= 0 || containerH <= 0 || canvasH <= 0) return 1;
  const width = Math.max(containerW, showFloorNames ? 720 : 660);
  const ratio = Math.min(containerW / width, containerH / (width * canvasH / ROOM_WIDTH));
  return Math.round(Math.max(0.45, Math.min(1, ratio)) * 1000) / 1000;
}

export function setTableGuestsLock(guests: Guest[], tableId: string, locked: boolean) {
  return guests.map(g => g.tableId === tableId ? { ...g, locked } : g);
}

export function planAdditionalTablesForImport(tables: SeatingTable[], incomingGuestCount: number,
  existingGuestCount: number, replaceExisting: boolean, seatsPerTable: number, room?: RoomDimensions) {
  const existing = replaceExisting ? 0 : existingGuestCount;
  const effectiveIncomingCount = Math.max(0, Math.min(400 - existing, incomingGuestCount));
  const targetTotalGuests = Math.min(400, existing + effectiveIncomingCount);
  const capacity = boundedInt(seatsPerTable, 2, 24);
  const currentSeats = tables.reduce((sum, t) => sum + t.capacity, 0);
  const neededTables = Math.min(Math.max(0, 60 - tables.length),
    Math.ceil(Math.max(0, targetTotalGuests - currentSeats) / capacity));
  let plannedTables = tables;
  let remaining = neededTables;
  while (remaining > 0 && plannedTables.length < 60) {
    const batch = bulkAddTables(plannedTables, { count: Math.min(20, remaining), shape: "round", capacity }, room);
    if (!batch.addedTables.length) break;
    plannedTables = batch.tables;
    remaining -= batch.addedTables.length;
  }
  const addedTableCount = plannedTables.length - tables.length;
  const addedSeatCount = addedTableCount * capacity;
  return { effectiveIncomingCount, targetTotalGuests, neededTables, plannedTables, addedTableCount,
    addedSeatCount, remainingSeatShortfall: Math.max(0, targetTotalGuests - currentSeats - addedSeatCount) };
}

export function groupGuestsForSidebar(guests: Guest[], conflictGuestIds: Set<string>, splitGuestIds: Set<string>) {
  function collect(labelFor: (guest: Guest) => string, ignoreCase = false) {
    const buckets = new Map<string, { label: string; members: Guest[] }>();
    for (const guest of guests) {
      const label = labelFor(guest);
      const key = ignoreCase ? label.toLowerCase() : label;
      const bucket = buckets.get(key) ?? { label, members: [] as Guest[] };
      bucket.members.push(guest);
      buckets.set(key, bucket);
    }
    return [...buckets].map(([key, { label, members }]) => {
      const seatedCount = members.filter(g => g.tableId).length;
      return { key, label, members, seatedCount, unseatedCount: members.length - seatedCount };
    });
  }
  const households = collect(g => g.household.trim(), true).filter(h => h.key && h.members.length >= 2)
    .map(h => {
      const lockedCount = h.members.filter(g => g.locked && g.tableId).length;
      const anchor = h.members.find(g => !g.tableId) ?? h.members.find(g => !g.locked) ?? h.members[0];
      return { ...h, lockedCount, allLocked: lockedCount === h.members.length, anchorGuestId: anchor.id,
        hasConflict: h.members.some(g => conflictGuestIds.has(g.id)), isSplit: h.members.some(g => splitGuestIds.has(g.id)) };
    }).sort((a, b) => Number(!!b.unseatedCount) - Number(!!a.unseatedCount) || a.label.localeCompare(b.label));
  const grouped = new Set(households.flatMap(h => h.members));
  return { households, soloGuests: guests.filter(g => !grouped.has(g)), groups: collect(g => g.group.trim() || "Guests") };
}

export type BatchGuestAction = { type: "seat-at-table"; tableId: string } | { type: "unseat" } |
  { type: "set-group"; group: string } | { type: "set-entree"; entree: EntreeChoice } | { type: "delete" };

export function applyBatchGuestAction(guests: Guest[], tables: SeatingTable[], selectedIds: Set<string>, action: BatchGuestAction) {
  const selected = guests.filter(g => selectedIds.has(g.id));
  const edits = new Map<Guest, Guest>();
  let skippedLockedCount = 0;
  let skippedFullCount = 0;
  let unlockedCount = 0;
  if (action.type === "seat-at-table") {
    const table = tables.find(t => t.id === action.tableId);
    const moving = selected.filter(g => {
      if (g.tableId === action.tableId) return false;
      if (g.tableId !== null && g.locked) {
        skippedLockedCount++;
        return false;
      }
      return true;
    });
    const seats = table ? findContiguousOpenSeats(guests, table, moving.length)
      ?? buildSeatSlotMap(table, guests).flatMap((g, i) => g ? [] : [i]) : [];
    seats.forEach((seatIndex, i) => edits.set(moving[i], { ...moving[i], tableId: action.tableId, seatIndex, locked: false }));
    skippedFullCount = moving.length - seats.length;
  } else if (action.type !== "delete") {
    for (const g of selected) {
      if (action.type === "unseat" && (g.tableId || g.locked || g.seatIndex !== null)) {
        if (g.locked) unlockedCount++;
        edits.set(g, { ...g, tableId: null, seatIndex: null, locked: false });
      } else if (action.type === "set-group") {
        const group = action.group.trim().slice(0, 40).trim() || "Guests";
        if (group !== g.group) edits.set(g, { ...g, group });
      } else if (action.type === "set-entree" && action.entree !== g.entree) {
        edits.set(g, { ...g, entree: action.entree });
      }
    }
  }
  const deleting = action.type === "delete";
  const affectedCount = deleting ? selected.length : edits.size;
  const next = deleting ? guests.filter(g => !selectedIds.has(g.id))
    .map(g => ({ ...g, avoidIds: g.avoidIds.filter(id => !selectedIds.has(id)) }))
    : guests.map(g => edits.get(g) ?? g);
  return { guests: affectedCount ? next : guests, changed: affectedCount > 0, affectedCount,
    skippedLockedCount, skippedFullCount, unlockedCount };
}

export type ReadinessSeverity = "blocker" | "warning" | "info";
export interface ReadinessIssue {
  id: "unseated" | "conflicts" | "over-capacity" | "split-households" |
    "blank-guest-names" | "empty-tables" | "duplicate-table-names" | "special-attention";
  severity: ReadinessSeverity;
  count: number;
  title: string;
  detail: string;
  action?: "auto-seat" | "auto-fix" | "return";
}
export interface ReadinessAuditResult {
  status: "empty" | "ready" | "warnings" | "blockers";
  blockerCount: number;
  warningCount: number;
  seatedCount: number;
  totalGuests: number;
  specialAttentionCount: number;
  issues: ReadinessIssue[];
}

export function auditPlanReadiness(plan: SeatingPlan): ReadinessAuditResult {
  const totalGuests = plan.guests.length;
  if (!totalGuests) return {
    status: "empty", blockerCount: 0, warningCount: 0, seatedCount: 0,
    totalGuests, specialAttentionCount: 0, issues: [],
  };
  const counts = new Map(plan.tables.map(t => [t.id, 0]));
  const guests = plan.guests.map(g => {
    if (!g.tableId || !counts.has(g.tableId)) return { ...g, tableId: null };
    counts.set(g.tableId, counts.get(g.tableId)! + 1);
    return g;
  });
  const unseated = guests.filter(g => !g.tableId);
  const conflicts = new Set(findTableConflicts(guests).map(c => c.tableId));
  const splits = findSplitHouseholds(guests);
  const names = new Map<string, number>();
  for (const table of plan.tables) {
    const key = table.name.trim().toLowerCase();
    names.set(key, (names.get(key) ?? 0) + 1);
  }
  const specialAttentionCount = guests.filter(g => g.needs.length || g.notes.trim()).length;
  const issues: ReadinessIssue[] = [];
  if (unseated.length) issues.push({
    id: "unseated", severity: "blocker", count: unseated.length, title: "Unseated guests",
    detail: unseated.slice(0, 5).map(g => g.name).join(", "), action: "auto-seat",
  });
  function flagTables(id: ReadinessIssue["id"], severity: ReadinessSeverity,
    title: string, tables: SeatingTable[], action: ReadinessIssue["action"] = "return") {
    if (tables.length) issues.push({ id, severity, title, count: tables.length, action,
      detail: tables.map(t => t.name.trim() || "(unnamed)").join(", ") });
  }
  flagTables("conflicts", "blocker", "Tables with Keep-Apart conflicts",
    plan.tables.filter(t => conflicts.has(t.id)), "auto-fix");
  flagTables("over-capacity", "blocker", "Over-capacity tables",
    plan.tables.filter(t => counts.get(t.id)! > t.capacity));
  if (splits.length) issues.push({
    id: "split-households", severity: "warning", count: splits.length, title: "Split households",
    detail: splits.map(s => s.household).join(", "), action: "auto-fix",
  });
  const blankNames = guests.filter(g => !g.name.trim()).length;
  if (blankNames) issues.push({ id: "blank-guest-names", severity: "warning", count: blankNames,
    title: "Blank guest names", detail: "Add names so guests can find their seats.", action: "return" });
  flagTables("empty-tables", "warning", "Empty tables", plan.tables.filter(t => !counts.get(t.id)));
  flagTables("duplicate-table-names", "warning", "Blank or duplicate table names",
    plan.tables.filter(t => !t.name.trim() || names.get(t.name.trim().toLowerCase())! > 1));
  if (specialAttentionCount) issues.push({
    id: "special-attention", severity: "info", count: specialAttentionCount,
    title: "Guests needing special attention", detail: "Review dietary needs, accessibility and notes.",
  });
  const blockerCount = issues.filter(i => i.severity === "blocker").length;
  const warningCount = issues.filter(i => i.severity === "warning").length;
  return { status: blockerCount ? "blockers" : warningCount ? "warnings" : "ready",
    blockerCount, warningCount, seatedCount: totalGuests - unseated.length,
    totalGuests, specialAttentionCount, issues };
}

export function buildEventKitNotice(showServerCue: boolean, locale: Locale = "en"): string {
  if (locale === "zh") return getExportCopy(locale).notice(showServerCue);
  const guidance = showServerCue
    ? "05-place-cards.pdf includes meal and allergy codes. Send only 01-seating-poster-*.pdf and 06-table-numbers-5x7.pdf to a print shop. Turn off server cues and export again before sharing Place Cards."
    : "You can send 01-seating-poster-*.pdf, 05-place-cards.pdf (server cues off) and 06-table-numbers-5x7.pdf to a print shop.";
  return guidance + " Keep the ZIP private. Share the Catering Roster and Floor Plan only with organizers and caterers.";
}

export const MIN_CANVAS_ZOOM = 0.4;
export const MAX_CANVAS_ZOOM = 2;
export const ZOOM_STEP = 0.15;

export function clampCanvasZoom(zoom: number): number {
  return Math.round(Math.min(MAX_CANVAS_ZOOM, Math.max(MIN_CANVAS_ZOOM, zoom)) * 1000) / 1000;
}

export function stepCanvasZoom(zoom: number | "fit", direction: 1 | -1, fitZoom = 1): number {
  return clampCanvasZoom((zoom === "fit" ? fitZoom : zoom) + direction * ZOOM_STEP);
}

/** Canvas point and focal position share viewport coordinates with roomOffset. */
export function computeAnchoredScroll(point: number, size: number, roomOffset: number,
  focal: number, scroll: number, maxScroll: number): number {
  return Math.max(0, Math.min(maxScroll, scroll + roomOffset + point * size - focal));
}

export const MAX_FLOORPLAN_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_FLOORPLAN_DIM = 8000;
export const MAX_FLOORPLAN_PIXELS = 25_000_000;
export const ALLOWED_FLOORPLAN_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

/** Inspect bounded encoded headers before allocating a decoded bitmap. */
export function parseImageHeaderDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const n = bytes.length;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (p: number, s: string) => p + s.length <= n && [...s].every((c, i) => bytes[p + i] === c.charCodeAt(0));
  if (n >= 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v) && tag(12, "IHDR")) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (n >= 2 && bytes[0] === 255 && bytes[1] === 216) {
    let p = 2;
    while (p < n) {
      if (bytes[p++] !== 255) return null;
      while (p < n && bytes[p] === 255) p++;
      if (p >= n) return null;
      const marker = bytes[p++];
      if (marker === 217 || marker === 218 || marker === 0) return null;
      if (marker === 216 || marker === 1 || (marker >= 208 && marker <= 215)) continue;
      if (p + 2 > n) return null;
      const length = view.getUint16(p);
      if (length < 2 || p + length > n) return null;
      if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker)) {
        if (length < 8) return null;
        return { height: view.getUint16(p + 3), width: view.getUint16(p + 5) };
      }
      p += length;
    }
  }
  if (n >= 20 && tag(0, "RIFF") && tag(8, "WEBP")) {
    const size = view.getUint32(16, true);
    if (tag(12, "VP8X") && size >= 10 && n >= 30) {
      const u24 = (p: number) => bytes[p] + bytes[p + 1] * 256 + bytes[p + 2] * 65536;
      return { width: 1 + u24(24), height: 1 + u24(27) };
    }
    if (tag(12, "VP8L") && size >= 5 && n >= 25 && bytes[20] === 47) {
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (tag(12, "VP8 ") && size >= 10 && n >= 30 && bytes[23] === 157 && bytes[24] === 1 && bytes[25] === 42) {
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
  }
  return null;
}

export function validateFloorplanImageMeta(mimeType: string, sizeBytes: number, width: number, height: number): { ok: true } | { ok: false; reason: string } {
  if (!ALLOWED_FLOORPLAN_MIME_TYPES.has(mimeType)) return { ok: false, reason: "Choose a PNG, JPG, or WebP floorplan." };
  if (!(sizeBytes > 0 && sizeBytes <= MAX_FLOORPLAN_FILE_BYTES)) return { ok: false, reason: "Floorplan files must be between 1 byte and 15 MB." };
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return { ok: false, reason: "Invalid floorplan image dimensions." };
  if (width > MAX_FLOORPLAN_DIM || height > MAX_FLOORPLAN_DIM || width * height > MAX_FLOORPLAN_PIXELS) return { ok: false, reason: "Floorplans must be at most 8000 pixels per side and 25 million pixels total." };
  return { ok: true };
}

export function computeRoomDepthForAspect(roomWidth: number, imgWidth: number, imgHeight: number): number {
  if (![roomWidth, imgWidth, imgHeight].every(v => Number.isFinite(v) && v > 0)) return roomWidth;
  return Math.max(10, Math.min(400, Math.round(roomWidth * (imgHeight / imgWidth))));
}

export function computeContainRect(frameW: number, frameH: number, imgW: number, imgH: number): { x: number; y: number; w: number; h: number } {
  if (![frameW, frameH, imgW, imgH].every(v => Number.isFinite(v) && v > 0)) return { x: 0, y: 0, w: 0, h: 0 };
  const scale = Math.min(frameW / imgW, frameH / imgH);
  const w = imgW * scale, h = imgH * scale;
  return { x: (frameW - w) / 2, y: (frameH - h) / 2, w, h };
}

export type TableNameTheme = "numbers" | "botanicals" | "cities" | "custom";
export type PlaceCardFilter = { mode: "all" } | { mode: "table"; tableId: string } | { mode: "guests"; guestIds: string[] };

export const TABLE_NAME_THEMES: Record<Exclude<TableNameTheme, "numbers" | "custom">, readonly string[]> = {
  botanicals: ["Olive", "Sage", "Eucalyptus", "Lavender", "Cedar", "Magnolia", "Willow", "Rosemary", "Fern", "Jasmine", "Camellia", "Laurel", "Cypress", "Dahlia", "Peony", "Ivy", "Wisteria", "Juniper", "Acacia", "Birch", "Clover", "Heather", "Iris", "Lilac", "Maple", "Myrtle", "Orchid", "Poppy", "Thistle", "Verbena"],
  cities: ["Paris", "Kyoto", "Florence", "Santorini", "Lisbon", "Vienna", "Venice", "Prague", "Amalfi", "Zurich", "Barcelona", "Edinburgh", "Stockholm", "Montreal", "Savannah", "Napa", "Sedona", "Carmel", "Aspen", "Kauai", "Oslo", "Dubrovnik", "Seville", "Bruges", "Salzburg", "Tuscany", "Provence", "Big Sur", "Charleston", "Banff"],
};

export function filterPlaceCardEntries<T extends Pick<Guest, "id" | "tableId">>(entries: readonly T[], filter?: PlaceCardFilter | null): T[] {
  if (!filter || filter.mode === "all") return [...entries];
  if (filter.mode === "table") return entries.filter(g => g.tableId === filter.tableId);
  const allowed = new Set(filter.guestIds);
  return entries.filter(g => allowed.has(g.id));
}

export function batchRenameTables(tables: readonly SeatingTable[], options: { mode: TableNameTheme; customNames?: readonly string[]; skipHeadTables?: boolean }): { tables: SeatingTable[]; renamedCount: number; duplicateNames: string[] } {
  const customList = (options.customNames ?? []).map(s => s.trim().slice(0, 48)).filter(Boolean);
  const skipHeadTables = options.skipHeadTables ?? true;
  let idx = 0;
  let renamedCount = 0;
  const nextTables = tables.map(t => {
    let nextName: string;
    if (skipHeadTables && t.shape === "head") nextName = t.name.trim().slice(0, 48);
    else {
      const index = idx++;
      nextName = options.mode === "custom" ? customList[index] ?? t.name
        : options.mode === "numbers" ? `Table ${index + 1}`
        : TABLE_NAME_THEMES[options.mode][index] ?? `Table ${index + 1}`;
    }
    if (nextName !== t.name) renamedCount++;
    return { ...t, name: nextName };
  });
  const counts = new Map<string, number>();
  for (const t of nextTables) {
    const name = t.name.trim().toLowerCase();
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const duplicateNames = [...counts].filter(([, count]) => count > 1).map(([name]) => name);
  return { tables: nextTables, renamedCount, duplicateNames };
}

export type GuestDragSource = "sidebar" | "chip" | "seat" | "household";
export interface DragHoverTarget { tableId: string; seatIndex?: number | null; }
export interface DragTableHints { householdTableIds: Set<string>; conflictTableIds: Set<string>; }
export function computeDragTableHints(guests: readonly Guest[], tables: readonly SeatingTable[], draggedGuestId: string | null,
  options: { dragSource: GuestDragSource | null; moveHouseholdsTogether: boolean; hoverTarget?: DragHoverTarget | null }): DragTableHints {
  const hints: DragTableHints = { householdTableIds: new Set(), conflictTableIds: new Set() };
  const anchor = guests.find(g => g.id === draggedGuestId);
  if (!anchor || !draggedGuestId || !options.dragSource) return hints;
  const familyName = anchor.household.trim().toLowerCase();
  const family = guests.filter(g => familyName ? g.household.trim().toLowerCase() === familyName : g.id === anchor.id);
  const avoid = (a: Guest, b: Guest) => a.avoidIds.includes(b.id) || b.avoidIds.includes(a.id);
  for (const table of tables) {
    const seatHover = options.hoverTarget?.tableId === table.id && options.hoverTarget.seatIndex != null;
    let moving: readonly Guest[] = [anchor];
    let staying = guests.filter(g => g.tableId === table.id && g.id !== anchor.id);
    let green = false;
    if (options.dragSource === "household" || (options.dragSource === "sidebar" && !seatHover && options.moveHouseholdsTogether && familyName)) {
      const strict = options.dragSource === "household";
      const result = assignHouseholdToTable(guests as Guest[], tables as SeatingTable[], anchor.id, table.id, { strictHousehold: strict });
      moving = strict || !result.hadInternalConflict ? family.filter(g => !g.locked && (!strict || g.tableId !== table.id)) : [anchor];
      if (!moving.length && family.every(g => g.locked)) moving = [anchor];
      if (!strict && result.changed) {
        moving = result.guests.filter(g => g.tableId === table.id && guests.find(old => old.id === g.id)?.tableId !== table.id);
        staying = guests.filter(g => g.tableId === table.id && result.guests.some(next => next.id === g.id && next.tableId === table.id));
      } else {
        const ids = new Set(moving.map(g => g.id));
        staying = guests.filter(g => g.tableId === table.id && !ids.has(g.id));
      }
      green = result.changed && (!strict || (result.reason !== "internal-conflict" && result.reason !== "insufficient-seats"));
    } else {
      const result = moveOrSwapSeat(guests as Guest[], tables as SeatingTable[], anchor.id, table.id, seatHover ? options.hoverTarget!.seatIndex! : undefined);
      if (result.changed) staying = result.guests.filter(g => g.tableId === table.id && g.id !== anchor.id);
      green = result.changed;
    }
    if (moving.some(m => staying.some(s => avoid(m, s)))) hints.conflictTableIds.add(table.id);
    else if (green && familyName && staying.some(g => g.household.trim().toLowerCase() === familyName)) hints.householdTableIds.add(table.id);
  }
  return hints;
}

export const TIGHT_AISLE_CLEARANCE_PX = 12;
const ROUND_CHAIR_ENVELOPE_RADIUS_PX = 54;
export interface TightTablePair { tableAId: string; tableBId: string; x1: number; y1: number; x2: number; y2: number; midX: number; midY: number; }
export function findTightTablePairs(tables: readonly SeatingTable[], unscaledCanvasWidthPx = ROOM_WIDTH, room?: RoomDimensions): TightTablePair[] {
  const scale = Math.max(MIN_CANVAS_WIDTH_PX, unscaledCanvasWidthPx) / ROOM_WIDTH;
  const pairs: TightTablePair[] = [];
  tables.forEach((a, i) => tables.slice(i + 1).forEach(b => {
    const dx = Math.abs(a.x - b.x) * scale, dy = Math.abs(a.y - b.y) * scale;
    let tight: boolean;
    if (room) tight = computePhysicalAisleClearance(a, b, room).tight;
    else if (a.shape === "round" && b.shape === "round") tight = Math.hypot(dx, dy) - ROUND_CHAIR_ENVELOPE_RADIUS_PX * 2 < TIGHT_AISLE_CLEARANCE_PX;
    else {
      const fa = getTableFootprintCss(a), fb = getTableFootprintCss(b);
      const gx = dx - (Math.max(20, fa.width - FOOTPRINT_ALLOWANCE_PX) + Math.max(20, fb.width - FOOTPRINT_ALLOWANCE_PX)) / 2;
      const gy = dy - (Math.max(20, fa.height - FOOTPRINT_ALLOWANCE_PX) + Math.max(20, fb.height - FOOTPRINT_ALLOWANCE_PX)) / 2;
      tight = (gx <= 0 && gy <= 0) || Math.hypot(Math.max(0, gx), Math.max(0, gy)) < TIGHT_AISLE_CLEARANCE_PX;
    }
    if (tight) pairs.push({ tableAId: a.id, tableBId: b.id, x1: a.x, y1: a.y, x2: b.x, y2: b.y, midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2 });
  }));
  return pairs;
}

export type TableLayoutPattern = "grid" | "staggered" | "u-shape";
export function arrangeTablesByPattern(tables: SeatingTable[], pattern: TableLayoutPattern, room?: RoomDimensions): SeatingTable[] {
  const grid = autoArrangeTables(tables, room);
  const validate = (result: SeatingTable[]) => {
    if (result.some((t, i) => {
      const { width, height } = getTableFootprintVirtual(t, undefined, room);
      return t.x - width / 2 < 0 || t.x + width / 2 > ROOM_WIDTH || t.y - height / 2 < 0 || t.y + height / 2 > MAX_ROOM_HEIGHT || result.slice(i + 1).some(b => tableFootprintsOverlap(t, b, room));
    })) return tables;
    return result;
  };
  if (pattern === "grid") return validate(grid);
  const regular = grid.filter(t => t.shape !== "head");
  if (!regular.length) return validate(grid);
  const marginX = 60, usableW = ROOM_WIDTH - 120;
  const feet = regular.map(t => getTableFootprintVirtual(t, undefined, room));
  const maxW = Math.max(...feet.map(f => f.width)), maxH = Math.max(...feet.map(f => f.height));
  const startY = Math.min(...regular.map(t => t.y)), stepX = maxW + ALIGN_PADDING_V, stepY = maxH + ALIGN_PADDING_V;
  const cols = Math.max(1, Math.floor(usableW / stepX));
  if (cols < 2) return validate(grid);
  const positions: { x: number; y: number }[] = [];
  if (pattern === "staggered") {
    const cellW = usableW / cols;
    const evenSlots = Array.from({ length: cols }, (_, c) => marginX + cellW * c + cellW / 2);
    const oddSlots = Array.from({ length: cols - 1 }, (_, c) => marginX + cellW * (c + 1));
    for (let row = 0; positions.length < regular.length; row++) {
      const slots = row % 2 ? oddSlots : evenSlots;
      const count = Math.min(regular.length - positions.length, slots.length);
      const start = Math.floor((slots.length - count) / 2);
      slots.slice(start, start + count).forEach(x => positions.push({ x: Math.round(x), y: startY + row * stepY }));
    }
  } else {
    const leftX = Math.round(marginX + maxW / 2), rightX = Math.round(ROOM_WIDTH - marginX - maxW / 2);
    if (regular.length < 4) {
      regular.forEach((_, c) => positions.push({ x: Math.round(ROOM_WIDTH / 2 + (c - (regular.length - 1) / 2) * stepX), y: startY }));
    } else {
      let bottomCount = Math.min(cols, Math.max(2, Math.min(regular.length - 2, cols)));
      const MAX_U_SIDE_ROWS = 8;
      if (regular.length <= cols + 2 * MAX_U_SIDE_ROWS && (regular.length - bottomCount) % 2) {
        bottomCount += bottomCount < cols ? 1 : -1;
      }
      const sideRows = Math.min(MAX_U_SIDE_ROWS, Math.max(1, Math.floor((regular.length - bottomCount) / 2)));
      for (const x of [leftX, rightX]) for (let r = 0; r < sideRows; r++) positions.push({ x, y: startY + r * stepY });
      const bottomY = startY + sideRows * stepY;
      for (let c = 0; c < bottomCount; c++) positions.push({ x: Math.round(leftX + (rightX - leftX) * c / (bottomCount - 1)), y: bottomY });
      for (let i = 0; positions.length < regular.length; i++) positions.push({ x: Math.round(marginX + usableW / cols * (i % cols + 0.5)), y: bottomY + stepY * (1 + Math.floor(i / cols)) });
    }
  }
  const byId = new Map(regular.map((t, i) => [t.id, positions[i]]));
  const result = grid.map(t => ({ ...t, ...byId.get(t.id) }));
  if (result.some((t, i) => t.x < marginX || t.x > ROOM_WIDTH - marginX || t.y + getTableFootprintVirtual(t, undefined, room).height / 2 > MAX_ROOM_HEIGHT || result.slice(i + 1).some(b => tableFootprintsOverlap(t, b, room)))) return validate(grid);
  return validate(result);
}
