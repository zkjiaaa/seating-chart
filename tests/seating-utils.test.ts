import { test } from "node:test";
import assert from "node:assert/strict";
import { SEATING_PRESETS } from "@/lib/presets";
import {
  autoArrangeTables,
  autoSeatUnseated,
  buildSeatSlotMap,
  computeSeatDotPositions,
  decodePlanFromShareToken,
  encodePlanToShareToken,
  findFreeTableSpot,
  findTableConflicts,
  getPlanCanvasHeight,
  getTableFootprintVirtual,
  MAX_ROOM_HEIGHT,
  MIN_CANVAS_WIDTH_PX,
  parseGuestLines,
  parseMealText,
  parseRsvpCsv,
  shuffleAllSeats,
  validateImportedPlan,
} from "@/lib/seating-utils";
import type { Guest, SeatingTable } from "@/lib/types";

function mkGuest(o: Partial<Guest> & { id: string; name: string }): Guest {
  return {
    id: o.id,
    name: o.name,
    group: o.group ?? "Guests",
    household: o.household ?? "",
    entree: o.entree ?? "standard",
    needs: o.needs ?? [],
    notes: o.notes ?? "",
    tableId: o.tableId ?? null,
    seatIndex: o.seatIndex ?? null,
    locked: o.locked ?? false,
    avoidIds: o.avoidIds ?? [],
  };
}

function mkTable(o: Partial<SeatingTable> & { id: string }): SeatingTable {
  return {
    id: o.id,
    name: o.name ?? o.id,
    shape: o.shape ?? "round",
    orientation: o.orientation ?? "horizontal",
    sizeLabel: o.sizeLabel ?? '60" Round',
    capacity: o.capacity ?? 8,
    x: o.x ?? 500,
    y: o.y ?? 320,
  };
}

/* ------------------------------------------------------------------ */
/* CSV / bulk paste parsing (P0-03, P1-03, P1-04, P2-02)              */
/* ------------------------------------------------------------------ */

test("CSV keeps an independent Allergies column; negations never tag", () => {
  const csv = "Name,Dietary,Allergies,Notes\nAna,Vegan,Peanut allergy,No wheelchair\n";
  const { guests, error } = parseRsvpCsv(csv);
  assert.equal(error, null);
  assert.equal(guests.length, 1);
  const ana = guests[0];
  assert.equal(ana.name, "Ana");
  assert.equal(ana.entree, "vegan"); // promoted from the dietary column
  assert.ok(ana.needs.includes("nut-allergy"), "Allergies column must be read");
  assert.ok(!ana.needs.includes("wheelchair"), '"No wheelchair" must not tag');
  assert.match(ana.notes, /no wheelchair/i); // user wording preserved honestly
});

test("severity wording is never dropped by word-count heuristics", () => {
  const csv = 'Name,Notes\nAna,Severe nut allergy\nBen,"Peanut allergy (EpiPen)"\nCarl,Shellfish allergy\n';
  const { guests, error } = parseRsvpCsv(csv);
  assert.equal(error, null);
  const ana = guests.find((g) => g.name === "Ana")!;
  assert.deepEqual(ana.needs, ["nut-allergy"]);
  assert.match(ana.notes, /severe nut allergy/i);

  const ben = guests.find((g) => g.name === "Ben")!;
  assert.ok(ben.needs.includes("nut-allergy"));
  assert.match(ben.notes, /epipen/i);

  const carl = guests.find((g) => g.name === "Carl")!;
  assert.deepEqual(carl.needs, []); // shellfish is not a standard tag…
  assert.match(carl.notes, /shellfish allergy/i); // …but the warning survives
});

test("Full Name header is detected and never imported as a guest", () => {
  const { guests, error } = parseRsvpCsv("Full Name,Group\nAna Smith,Bride Family\n");
  assert.equal(error, null);
  assert.equal(guests.length, 1);
  assert.equal(guests[0].name, "Ana Smith");
  assert.equal(guests[0].group, "Bride Family");
});

test("delimiter is detected on the first NON-EMPTY row; declined rows are skipped", () => {
  const csv = "\n\nName;RSVP Status\nAna;Declined\nBob;Accepted\n";
  const { guests, skippedDeclined, error } = parseRsvpCsv(csv);
  assert.equal(error, null);
  assert.equal(guests.length, 1);
  assert.equal(guests[0].name, "Bob");
  assert.equal(skippedDeclined, 1);
});

test("rows with no name never fall back to the Email column", () => {
  const csv = "Email,First Name,Last Name,Name\na@example.com,,,\n";
  const { guests, skippedNoName, error } = parseRsvpCsv(csv);
  assert.equal(error, null);
  assert.equal(guests.length, 0);
  assert.equal(skippedNoName, 1);
});

test("mixed meal text yields an entree AND a restriction", () => {
  const { guests, error } = parseRsvpCsv("Name,Meal\nAna,Chicken gluten-free\n");
  assert.equal(error, null);
  assert.equal(guests[0].entree, "chicken");
  assert.deepEqual(guests[0].needs, ["gluten-free"]);
  assert.equal(guests[0].notes, "");
});

test("bulk paste 2-column branch extracts meal and needs together", () => {
  const rows = parseGuestLines("Ana, Chicken gluten-free\nBen, Bride Family");
  const ana = rows.find((r) => r.name === "Ana")!;
  assert.equal(ana.entree, "chicken");
  assert.deepEqual(ana.needs, ["gluten-free"]);
  const ben = rows.find((r) => r.name === "Ben")!;
  assert.equal(ben.group, "Bride Family");
  assert.equal(ben.entree, "standard");
  assert.deepEqual(ben.needs, []);
});

test("parseMealText refuses negated or allergy-adjacent entrees", () => {
  assert.equal(parseMealText("no chicken").entree, "standard");
  assert.equal(parseMealText("not vegan").entree, "standard");
  assert.equal(parseMealText("Seafood allergy").entree, "standard");
  assert.equal(parseMealText("Fish-free").entree, "standard");
  assert.equal(parseMealText("Kids Meal").entree, "kids-meal");
  assert.equal(parseMealText("Beef, no dairy").entree, "beef");
  assert.equal(parseMealText("C").entree, "chicken"); // single-token shorthand
});

test("unclosed CSV quotes return an explicit error instead of silent misparse", () => {
  const { error, guests } = parseRsvpCsv('Name,Notes\n"Ana,unterminated');
  assert.ok(error && /unclosed/i.test(error));
  assert.equal(guests.length, 0);
});

/* ------------------------------------------------------------------ */
/* Round-2 review counterexamples (P0-03, P1-03, P1-04)               */
/* ------------------------------------------------------------------ */

test("mixed dietary text keeps the severe allergy statement in notes", () => {
  const csv = 'Name,Dietary\nAna,"Vegan, severe nut allergy"\n';
  const { guests, error } = parseRsvpCsv(csv);
  assert.equal(error, null);
  const ana = guests[0];
  assert.equal(ana.entree, "vegan");
  assert.ok(ana.needs.includes("nut-allergy"));
  assert.match(ana.notes, /severe nut allergy/i);
  // The pure meal word is consumed; the allergy phrase survives verbatim.
  assert.ok(!/vegan/i.test(ana.notes));
});

test("compound plural Notes headers (Service Notes) are collected", () => {
  const csv = "Name,Service Notes\nAna,Severe nut allergy\n";
  const { guests, error } = parseRsvpCsv(csv);
  assert.equal(error, null);
  const ana = guests[0];
  assert.equal(ana.name, "Ana");
  assert.deepEqual(ana.needs, ["nut-allergy"]);
  assert.match(ana.notes, /severe nut allergy/i);
});

test("a row with only a full Name cell imports that name (never Email)", () => {
  const csv = "Email,First Name,Last Name,Name\na@example.com,,,Ana Doe\n";
  const { guests, skippedNoName, error } = parseRsvpCsv(csv);
  assert.equal(error, null);
  assert.equal(guests.length, 1);
  assert.equal(guests[0].name, "Ana Doe");
  assert.equal(skippedNoName, 0);
});

test("an allergy-named entree is never the guest's meal order", () => {
  // "Allergic to fish" must NOT become entree "fish"; the original words stay.
  const direct = parseMealText("Allergic to fish");
  assert.equal(direct.entree, "standard");
  assert.equal(direct.needs.length, 0);
  assert.match(direct.remainder, /allergic to fish/i);

  const csv = "Name,Meal\nAna,Allergic to fish\n";
  const { guests, error } = parseRsvpCsv(csv);
  assert.equal(error, null);
  assert.equal(guests[0].entree, "standard");
  assert.deepEqual(guests[0].needs, []);
  assert.match(guests[0].notes, /allergic to fish/i);
});

test("identical mixed meal rows parse identically (no cross-row regex state)", () => {
  const csv =
    "Name,Meal\nAna,Chicken severe shellfish allergy\nBob,Chicken severe shellfish allergy\n";
  const { guests, error } = parseRsvpCsv(csv);
  assert.equal(error, null);
  const ana = guests.find((g) => g.name === "Ana")!;
  const bob = guests.find((g) => g.name === "Bob")!;
  assert.equal(ana.entree, "chicken");
  assert.equal(bob.entree, "chicken");
  assert.match(ana.notes, /severe shellfish allergy/i);
  assert.match(bob.notes, /severe shellfish allergy/i);
  assert.deepEqual(
    { entree: ana.entree, needs: ana.needs, notes: ana.notes },
    { entree: bob.entree, needs: bob.needs, notes: bob.notes }
  );

  // Repeated calls in mixed order stay byte-identical (stateless regexes).
  const first = parseMealText("Chicken severe shellfish allergy");
  parseMealText("Vegan, severe nut allergy");
  parseMealText("Allergic to fish");
  const second = parseMealText("Chicken severe shellfish allergy");
  assert.deepEqual(first, second);
});

test("safety-critical notes merge ahead of ordinary remarks under the cap", () => {
  const longRemark = "Prefers a seat near the window with a nice view of the garden";
  const { guests, error } = parseRsvpCsv(
    `Name,Service Notes,Comments\nAna,Severe nut allergy,${longRemark}`
  );
  assert.equal(error, null);
  const ana = guests[0];
  // Allergy statement first, ordinary remark after — both survive.
  assert.ok(ana.notes.indexOf("Severe nut allergy") < ana.notes.indexOf("Prefers a seat"));
  assert.match(ana.notes, /severe nut allergy/i);
  assert.match(ana.notes, /prefers a seat/i);
});

test("oversized share tokens are rejected before decoding", () => {
  assert.equal(decodePlanFromShareToken("x".repeat(40001)), null);
  assert.equal(decodePlanFromShareToken(""), null);
});

/* ------------------------------------------------------------------ */
/* Round-3 review counterexamples (P0-03, P1-04)                        */
/* ------------------------------------------------------------------ */

test("a long same-cell remark never truncates a severe allergy statement", () => {
  // Codex counterexample A: leftover fragments must be classified
  // phrase-by-phrase — never re-joined into one string before testing.
  const csv = `Name,Service Notes\nAna,"${"x".repeat(245)}, severe shellfish allergy"\n`;
  const { guests, error } = parseRsvpCsv(csv);
  assert.equal(error, null);
  const ana = guests[0];
  assert.match(ana.notes, /severe shellfish allergy/i);
});

test("an independent Allergies column outranks long ordinary remarks", () => {
  // Codex counterexample B: a bare allergen name from a dedicated Allergies
  // column is safety-critical BY ORIGIN — no keyword required.
  const csv = `Name,Dietary,Allergies\nAna,${"x".repeat(245)},Shellfish\n`;
  const { guests, error } = parseRsvpCsv(csv);
  assert.equal(error, null);
  const ana = guests[0];
  assert.ok(ana.notes.includes("Shellfish"), "the allergen name must survive the cap");
  assert.ok(
    ana.notes.indexOf("Shellfish") < ana.notes.indexOf("x".repeat(10)),
    "the allergen must merge ahead of the long ordinary remark"
  );
});

test("2-column bulk paste sends allergy wording to notes, never the group", () => {
  const rows = parseGuestLines("Ana, Allergic to fish\nBob, Bride Family");
  const ana = rows.find((r) => r.name === "Ana")!;
  assert.equal(ana.entree, "standard");
  assert.equal(ana.group, "Guests", "allergy text must never become a group name");
  assert.match(ana.notes, /Allergic to fish/i);

  const bob = rows.find((r) => r.name === "Bob")!;
  assert.equal(bob.group, "Bride Family");
  assert.equal(bob.notes, "");
});

/* ------------------------------------------------------------------ */
/* Round-4 review counterexamples (P0-03, P1-04)                        */
/* ------------------------------------------------------------------ */

test("a dedicated Allergies column outranks long safety-worded dietary text", () => {
  // Codex counterexample: the Allergies column gets its OWN top-priority
  // bucket, so a long keyword-rich Dietary cell ("Gluten-free" + 245 chars)
  // can never fill the 240-char cap before the allergen merges in.
  const csv = `Name,Dietary,Allergies\nAna,Gluten-free ${"x".repeat(245)},Shellfish\n`;
  const { guests, error } = parseRsvpCsv(csv);
  assert.equal(error, null);
  const ana = guests[0];
  assert.ok(ana.needs.includes("gluten-free"), "the dietary restriction still tags");
  assert.ok(ana.notes.includes("Shellfish"), "the allergen must survive the cap");
  assert.ok(
    ana.notes.startsWith("Shellfish"),
    "the dedicated Allergies column must lead the merged notes"
  );
});

test("2-column bulk paste keeps ordinary social/occupational groups intact", () => {
  // Codex counterexample: broad words inside a group name ("Medical") must
  // never route the group into notes — that would silently change the
  // group Auto-Seat scores guests by.
  const rows = parseGuestLines(
    "Ana, Medical School Friends\nBob, Medical School Friends\nJoe, Medical Team"
  );
  const ana = rows.find((r) => r.name === "Ana")!;
  assert.equal(ana.group, "Medical School Friends");
  assert.equal(ana.notes, "");
  const bob = rows.find((r) => r.name === "Bob")!;
  assert.equal(bob.group, "Medical School Friends");
  assert.equal(bob.notes, "");
  const joe = rows.find((r) => r.name === "Joe")!;
  assert.equal(joe.group, "Medical Team");
  assert.equal(joe.notes, "");
});

test("2-column bulk paste preserves family, social and work groups", () => {
  for (const group of ["Bride Family", "College Friends", "VIP", "Design Team"]) {
    const [guest] = parseGuestLines("Ana, " + group);
    assert.equal(guest.group, group);
    assert.equal(guest.notes, "");
  }
});

test("2-column bulk paste keeps modified restrictions and reactions in notes", () => {
  for (const phrase of [
    "Avoid all dairy", "Avoid all peanuts", "Avoid any tree nuts", "No raw fish",
    "Without any gluten", "Avoid strict dairy", "Severe reaction to sesame",
    "Reaction to shellfish", "Sensitive to dairy", "EpiPen", "Anaphylaxis",
  ]) {
    const [guest] = parseGuestLines("Ana, " + phrase);
    assert.equal(guest.group, "Guests", phrase);
    assert.ok(guest.notes.includes(phrase), phrase);
    assert.equal(guest.entree, "standard", phrase);
  }
});

test("2-column bulk paste still routes strict restriction wording to notes", () => {
  const rows = parseGuestLines(
    "Ana, Allergic to fish\nBob, Cannot eat shellfish\nCara, Celiac"
  );
  const ana = rows.find((r) => r.name === "Ana")!;
  assert.equal(ana.group, "Guests", "allergy wording must never become a group name");
  assert.match(ana.notes, /Allergic to fish/i);

  const bob = rows.find((r) => r.name === "Bob")!;
  assert.equal(bob.group, "Guests");
  assert.match(bob.notes, /Cannot eat shellfish/i);

  const cara = rows.find((r) => r.name === "Cara")!;
  assert.ok(cara.notes.includes("Celiac"));
  assert.equal(cara.group, "Guests", "celiac is a restriction, never a group name");
  assert.deepEqual(cara.needs, ["gluten-free"], "celiac becomes the canonical tag");
});

/* ------------------------------------------------------------------ */
/* Seating algorithms (P1-05, P1-06, P1-08, P1-09, P1-15)             */
/* ------------------------------------------------------------------ */

test("Auto-Seat seats family members beside their locked household first", () => {
  const tableA = mkTable({ id: "A", capacity: 2, x: 200, y: 300 });
  const tableB = mkTable({ id: "B", capacity: 2, x: 800, y: 300 });
  const guests: Guest[] = [
    mkGuest({ id: "z", name: "Zoe Z", household: "Zfam", group: "G", tableId: "A", seatIndex: 0, locked: true }),
    mkGuest({ id: "solo", name: "Al Al", group: "G" }),
    mkGuest({ id: "zz", name: "Zack Z", household: "Zfam", group: "G" }),
  ];
  const result = autoSeatUnseated(guests, [tableA, tableB]);
  assert.equal(result.splitCount, 0);
  const zz = result.guests.find((g) => g.id === "zz")!;
  assert.equal(zz.tableId, "A", "household member must join the locked family table");
  const solo = result.guests.find((g) => g.id === "solo")!;
  assert.equal(solo.tableId, "B", "the singleton must take the other table");
});

test("Shuffle never seats a guest at a conflicting table", () => {
  const tableA = mkTable({ id: "A", capacity: 2 });
  const tableB = mkTable({ id: "B", capacity: 2 });
  const guests: Guest[] = [
    mkGuest({ id: "p1", name: "P One", avoidIds: ["p2"] }),
    mkGuest({ id: "p2", name: "P Two", avoidIds: ["p1"] }),
    mkGuest({ id: "n1", name: "N One" }),
    mkGuest({ id: "n2", name: "N Two" }),
  ];
  const result = shuffleAllSeats(guests, [tableA, tableB]);
  assert.equal(result.conflictCount, 0);
  assert.equal(result.unplacedCount, 0);
  assert.equal(findTableConflicts(result.guests).length, 0);
});

test("Shuffle performs a bounded swap into a full conflict-free table (deterministic)", () => {
  const tableA = mkTable({ id: "A", capacity: 1 });
  const tableB = mkTable({ id: "B", capacity: 1 });
  const tableC = mkTable({ id: "C", capacity: 2 });
  const guests: Guest[] = [
    mkGuest({ id: "p", name: "P", tableId: "A", seatIndex: 0, locked: true }),
    mkGuest({ id: "n", name: "N", tableId: "B", seatIndex: 0 }),
    mkGuest({ id: "q", name: "Q", tableId: "C", seatIndex: 0, locked: true }),
    mkGuest({ id: "y", name: "Y", avoidIds: ["p", "q"] }),
  ];
  // Fix Math.random (restored in finally) so the Fisher-Yates pass keeps the
  // unit order [n, y]: n claims B first, so y MUST go through the swap branch.
  const originalRandom = Math.random;
  Math.random = () => 0.9;
  let result: ReturnType<typeof shuffleAllSeats>;
  try {
    result = shuffleAllSeats(guests, [tableA, tableB, tableC]);
  } finally {
    Math.random = originalRandom;
  }
  assert.equal(result.conflictCount, 0);
  assert.equal(result.unplacedCount, 0);
  const y = result.guests.find((g) => g.id === "y")!;
  assert.equal(y.tableId, "B", "y must take the conflict-free full table via swap");
  assert.equal(y.seatIndex, 0, "y inherits the seat freed by the displaced guest");
  const n = result.guests.find((g) => g.id === "n")!;
  assert.equal(n.tableId, "C", "the displaced neutral guest relocates");
  assert.equal(findTableConflicts(result.guests).length, 0);
});

test("more than 20 keep-apart rules survive restore and stay symmetric", () => {
  const others = Array.from({ length: 25 }, (_, i) =>
    mkGuest({ id: `o${i}`, name: `Other ${i}` })
  );
  const hub = mkGuest({ id: "hub", name: "Hub", avoidIds: others.map((o) => o.id) });
  const plan = validateImportedPlan({
    version: 2,
    title: "T",
    subtitle: "",
    presetId: "wedding-classic",
    room: { width: 40, depth: 30, unit: "ft" },
    tables: [mkTable({ id: "t1" })],
    guests: [hub, ...others],
    landmarks: [],
    updatedAt: new Date().toISOString(),
  });
  assert.ok(plan);
  const restoredHub = plan!.guests.find((g) => g.id === "hub")!;
  assert.equal(restoredHub.avoidIds.length, 25, "no 20-rule truncation");
  for (const o of plan!.guests) {
    if (o.id === "hub") continue;
    assert.ok(o.avoidIds.includes("hub"), `${o.id} must reference hub back (symmetry)`);
  }
});

test("60-table Align stays overlap-free and extends the canvas height", () => {
  const tables = Array.from({ length: 60 }, (_, i) => mkTable({ id: `t${i}` }));
  const arranged = autoArrangeTables(tables);
  for (let i = 0; i < arranged.length; i++) {
    for (let j = i + 1; j < arranged.length; j++) {
      const a = arranged[i];
      const b = arranged[j];
      const overlaps = Math.abs(a.x - b.x) < 190 && Math.abs(a.y - b.y) < 140;
      assert.ok(!overlaps, `tables ${a.id}/${b.id} overlap at (${a.x},${a.y}) vs (${b.x},${b.y})`);
    }
  }
  const height = getPlanCanvasHeight(arranged, []);
  assert.ok(height > 640, "canvas must extend beyond the default room height");
});

/* ------------------------------------------------------------------ */
/* Real rendered CSS geometry at the 660px canvas (P1-15)             */
/* ------------------------------------------------------------------ */

/** Body CSS px of each shape/orientation, copied from the planner's sm-breakpoint
 *  Tailwind classes (round: sm:h-20 sm:w-20, head-v: sm:h-36 sm:w-14, …). */
const SM_BODY_CSS_PX: Record<string, { w: number; h: number }> = {
  round: { w: 80, h: 80 },
  pod: { w: 80, h: 60 },
  "head-horizontal": { w: 144, h: 52 },
  "head-vertical": { w: 56, h: 144 },
  "rectangle-horizontal": { w: 128, h: 56 },
  "rectangle-vertical": { w: 60, h: 128 },
};

/** The table's REAL rendered rectangle in CSS px at the narrowest 660px canvas. */
function realCssRect(t: SeatingTable): { left: number; right: number; top: number; bottom: number } {
  const key =
    t.shape === "round" || t.shape === "pod" ? t.shape : `${t.shape}-${t.orientation}`;
  const body = SM_BODY_CSS_PX[key];
  const dots = computeSeatDotPositions(t);
  let halfW = body.w / 2;
  let halfH = body.h / 2;
  for (const d of dots) {
    halfW = Math.max(halfW, Math.abs(d.x) + 6); // h-3 w-3 dots → 6px radius
    halfH = Math.max(halfH, Math.abs(d.y) + 6);
  }
  const scale = MIN_CANVAS_WIDTH_PX / 1000; // uniform canvas scale at 660px width
  const cx = t.x * scale;
  const cy = t.y * scale;
  return { left: cx - halfW, right: cx + halfW, top: cy - halfH, bottom: cy + halfH };
}

function assertNoRealCssOverlap(tables: SeatingTable[], label: string): void {
  for (let i = 0; i < tables.length; i++) {
    for (let j = i + 1; j < tables.length; j++) {
      const a = realCssRect(tables[i]);
      const b = realCssRect(tables[j]);
      const overlaps =
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      assert.ok(
        !overlaps,
        `${label}: tables ${tables[i].id}/${tables[j].id} overlap in real CSS px ` +
          `(${JSON.stringify(a)} vs ${JSON.stringify(b)})`
      );
    }
  }
}

function assertFitsCanvasHeight(tables: SeatingTable[], height: number, label: string): void {
  for (const t of tables) {
    const foot = getTableFootprintVirtual(t);
    assert.ok(
      t.y + foot.height / 2 <= height,
      `${label}: ${t.id} extends below the declared canvas height ${height}`
    );
  }
}

test("60 vertical long tables Align with zero real-size overlap at 660px", () => {
  const tables = Array.from({ length: 60 }, (_, i) =>
    mkTable({ id: `v${i}`, shape: "rectangle", orientation: "vertical", capacity: 10 })
  );
  const arranged = autoArrangeTables(tables);
  assertNoRealCssOverlap(arranged, "60 vertical long tables");
  const height = getPlanCanvasHeight(arranged, []);
  assertFitsCanvasHeight(arranged, height, "60 vertical long tables");
  assert.ok(height > 640, "canvas must extend beyond the default room height");
});

test("60 head tables wrap into rows with zero real-size overlap at 660px", () => {
  const tables = Array.from({ length: 60 }, (_, i) =>
    mkTable({ id: `h${i}`, shape: "head", capacity: 6 })
  );
  const arranged = autoArrangeTables(tables);
  // Head tables must wrap into rows — never one forced row of 60.
  const distinctRows = new Set(arranged.map((t) => t.y));
  assert.ok(distinctRows.size > 1, "60 head tables must occupy more than one row");
  assertNoRealCssOverlap(arranged, "60 head tables");
  const height = getPlanCanvasHeight(arranged, []);
  assertFitsCanvasHeight(arranged, height, "60 head tables");
});

test("60 rounds plus head tables Align with zero real-size overlap at 660px", () => {
  const heads = Array.from({ length: 6 }, (_, i) =>
    mkTable({ id: `head${i}`, shape: "head", capacity: 8 })
  );
  const rounds = Array.from({ length: 54 }, (_, i) => mkTable({ id: `r${i}` }));
  const arranged = autoArrangeTables([...heads, ...rounds]);
  assertNoRealCssOverlap(arranged, "6 heads + 54 rounds");
  const height = getPlanCanvasHeight(arranged, []);
  assertFitsCanvasHeight(arranged, height, "6 heads + 54 rounds");
  // Head block sits above the regular grid with real-gap separation.
  const headMaxY = Math.max(...arranged.filter((t) => t.shape === "head").map((t) => t.y));
  const roundMinY = Math.min(...arranged.filter((t) => t.shape !== "head").map((t) => t.y));
  assert.ok(headMaxY < roundMinY, "heads must stay above the regular tables");
});

test("add-table after 39 vertical head tables stays collision-free and in bounds", () => {
  // Codex counterexample A: with the full grid occupied, the spot must come
  // from a collision-checked row BELOW the deepest table — never a coordinate
  // clamped back into the room that overlaps the bottom row.
  const tables: SeatingTable[] = [];
  for (let i = 0; i <= 12; i++) {
    for (const x of [207, 500, 793]) {
      tables.push(
        mkTable({
          id: `vh${i}-${x}`,
          shape: "head",
          orientation: "vertical",
          capacity: 6,
          x,
          y: 236 + i * 364,
        })
      );
    }
  }
  assert.equal(tables.length, 39);
  const candidate = mkTable({
    id: "new-head",
    shape: "head",
    orientation: "horizontal",
    capacity: 6,
    x: 0,
    y: 0,
  });
  const spot = findFreeTableSpot(tables, candidate);
  assert.ok(spot, "a collision-free row below the deepest table must be found");
  const placed = { ...candidate, x: spot!.x, y: spot!.y };
  const foot = getTableFootprintVirtual(placed);
  assert.ok(
    placed.y + foot.height / 2 <= MAX_ROOM_HEIGHT,
    "the returned center must keep the whole footprint inside MAX_ROOM_HEIGHT"
  );
  assertNoRealCssOverlap([...tables, placed], "39 vertical heads + new horizontal head");
});

test("60 alternating head tables Align then JSON-restore with zero drift and overlap", () => {
  // Codex counterexample B: mixed-orientation head tables reach y ≈ 5300, so
  // Align, getPlanCanvasHeight, and validateImportedPlan must share one
  // MAX_ROOM_HEIGHT bound — the restore may never clamp whole rows onto each
  // other, and the coordinates may never drift.
  const tables = Array.from({ length: 60 }, (_, i) =>
    mkTable({
      id: `alt${i}`,
      shape: "head",
      orientation: i % 2 === 0 ? "horizontal" : "vertical",
      capacity: 6,
    })
  );
  const arranged = autoArrangeTables(tables);
  assertNoRealCssOverlap(arranged, "60 alternating heads after Align");
  const height = getPlanCanvasHeight(arranged, []);
  assertFitsCanvasHeight(arranged, height, "60 alternating heads");
  assert.ok(height < MAX_ROOM_HEIGHT, "the layout must stay inside the shared bound (no clamping)");

  const restored = validateImportedPlan(
    JSON.parse(
      JSON.stringify({
        version: 2,
        title: "T",
        subtitle: "",
        presetId: "wedding-classic",
        room: { width: 40, depth: 30, unit: "ft" },
        tables: arranged,
        guests: [],
        landmarks: [],
        updatedAt: new Date().toISOString(),
      })
    )
  );
  assert.ok(restored, "round-trip restore must succeed");
  for (let i = 0; i < arranged.length; i++) {
    assert.equal(restored!.tables[i].x, arranged[i].x, `${arranged[i].id} x drifted on restore`);
    assert.equal(restored!.tables[i].y, arranged[i].y, `${arranged[i].id} y drifted on restore`);
  }
  assertNoRealCssOverlap(restored!.tables, "60 alternating heads after JSON restore");
});

test("buildSeatSlotMap preserves sparse real seat numbers", () => {
  const table = mkTable({ id: "t", capacity: 4 });
  const guests: Guest[] = [
    mkGuest({ id: "a", name: "A", tableId: "t", seatIndex: 0, locked: true }),
    mkGuest({ id: "c", name: "C", tableId: "t", seatIndex: 2 }),
  ];
  let slots = buildSeatSlotMap(table, guests);
  assert.equal(slots[0]?.id, "a");
  assert.equal(slots[1], null);
  assert.equal(slots[2]?.id, "c", "seat #3 stays at slot 2 after seat #2 was removed");
  assert.equal(slots[3], null);

  // A guest without a seatIndex fills the FIRST gap without displacing #3
  const d = mkGuest({ id: "d", name: "D", tableId: "t" });
  slots = buildSeatSlotMap(table, [...guests, d]);
  assert.equal(slots[1]?.id, "d");
  assert.equal(slots[2]?.id, "c");

  // Duplicate seatIndex: the locked guest wins, the duplicate fills a gap
  const e = mkGuest({ id: "e", name: "E", tableId: "t", seatIndex: 0 });
  slots = buildSeatSlotMap(table, [...guests, e]);
  assert.equal(slots[0]?.id, "a", "locked guest keeps the declared seat");
  assert.equal(slots[1]?.id, "e", "duplicate overflows into the first free slot");
});

/* ------------------------------------------------------------------ */
/* Preset round-trips (P2-07)                                          */
/* ------------------------------------------------------------------ */

test("all six presets round-trip through JSON validation with zero drift", () => {
  for (const preset of SEATING_PRESETS) {
    const built = preset.build();
    const restored = validateImportedPlan(JSON.parse(JSON.stringify(built)));
    assert.ok(restored, `${preset.id} failed to restore`);
    const plan = restored!;
    assert.deepEqual(plan.tables, built.tables, `${preset.id} table coordinates drifted`);
    assert.deepEqual(plan.landmarks, built.landmarks, `${preset.id} landmarks drifted`);
    assert.deepEqual(
      plan.guests.map((g) => ({ ...g, avoidIds: [...g.avoidIds].sort() })),
      built.guests.map((g) => ({ ...g, avoidIds: [...g.avoidIds].sort() })),
      `${preset.id} guests drifted`
    );
    assert.equal(plan.presetId, built.presetId);
    assert.equal(plan.room.width, built.room.width);
    assert.equal(plan.room.depth, built.room.depth);

    // Share-token round trip must be drift-free too
    const token = encodePlanToShareToken(plan);
    assert.ok(token, `${preset.id} must encode to a share token`);
    const decoded = decodePlanFromShareToken(token!);
    assert.ok(decoded, `${preset.id} share decode failed`);
    assert.deepEqual(decoded!.tables, built.tables, `${preset.id} share round-trip drifted`);
  }
});
