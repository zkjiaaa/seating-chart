import test from "node:test";
import assert from "node:assert/strict";
import { validateCloudPlanInput } from "../functions/_shared/plans";
import {
  applyBatchGuestAction, applyTabularImportMapping, assignHouseholdToTable,
  computeFitZoom, groupGuestsForSidebar, inspectTabularImport, parseGuestLines, parseRsvpCsv,
  planAdditionalTablesForImport, setTableGuestsLock, tableFootprintsOverlap,
} from "@/lib/seating-utils";
import type { Guest, SeatingTable, RoomLandmark } from "@/lib/types";

function guest(id: string, patch: Partial<Guest> = {}): Guest {
  return { id, name: id, tableId: null, seatIndex: null, group: "Guests", household: "", entree: "standard",
    needs: [], notes: "", locked: false, avoidIds: [], ...patch };
}
const tables = planAdditionalTablesForImport([], 8, 0, true, 4).plannedTables;
const [a, b] = tables.map(t => t.id);
const locked = guest("L", { household: "Lee", tableId: a, seatIndex: 0, locked: true });
const free = guest("F", { household: "Lee" });
const strict = { strictHousehold: true };

function roundTrip(tables: SeatingTable[], guests: Guest[]) {
  const landmarks: RoomLandmark[] = [{ id: "area", kind: "stage", label: "Stage", width: 120, height: 40, x: 100, y: 100 }];
  const plan = validateCloudPlanInput({ version: 2, title: "Import", presetId: "wedding-classic", tables, guests, landmarks });
  assert.ok(plan);
  assert.deepEqual(plan.tables, tables);
  assert.deepEqual(plan.guests, guests);
  assert.deepEqual(plan.landmarks, landmarks);
  assert.ok(new TextEncoder().encode(JSON.stringify(plan)).byteLength <= 480 * 1024);
}

test("compound headers preserve primary and safety roles until explicitly remapped", () => {
  const raw = "\uFEFF\nName;Household Group Allergies;Notes\nAna;sesame;" + "x".repeat(260);
  const inspection = inspectTabularImport(raw);
  assert.deepEqual(inspection.columnRoles, ["fullName", "household", "notes"]);
  assert.deepEqual(inspection.autoExtraRoles[1], ["group", "allergy"]);
  const result = applyTabularImportMapping(inspection.rows, inspection);
  assert.equal(result.householdCount, 1);
  assert.equal(result.truncatedNotesCount, 1);
  const [g] = result.guests;
  assert.equal(g.group, "sesame");
  assert.equal(g.household, "sesame");
  assert.ok(g.notes.startsWith("sesame · "));
  assert.equal(g.notes.length, 240);
  assert.deepEqual(parseRsvpCsv(raw).guests, result.guests);
  inspection.columnRoles[1] = "ignore";
  delete inspection.autoExtraRoles[1];
  const [edited] = applyTabularImportMapping(inspection.rows, inspection).guests;
  assert.equal(edited.group, "Guests");
  assert.equal(edited.household, "");
  assert.ok(!edited.notes.includes("sesame"));
});

test("hidden column 61 and ragged data rows are preserved", () => {
  const raw = "Name" + ",".repeat(60) + "Allergies\nKit" + ",".repeat(60) + "shellfish,extra";
  const inspection = inspectTabularImport(raw);
  assert.equal(inspection.headers.length, 62);
  assert.equal(inspection.columnRoles[60], "allergy");
  assert.match(parseRsvpCsv(raw).guests[0].notes, /shellfish/i);
});

test("custom Sheets mappings skip declines and missing names, never guess email", () => {
  const input = inspectTabularImport("Email\tGiven\tSurname\tRSVP\tSide\tSide\nfoo\tAna\tLi\tYes\tEast\tWest\nbar\t\t\tYes\nbaz\tBob\tLi\tNo");
  assert.equal(applyTabularImportMapping(input.rows, input).guests.length, 0);
  const result = applyTabularImportMapping(input.rows, { hasHeader: true,
    columnRoles: ["ignore", "firstName", "lastName", "rsvp", "group", "group"] });
  assert.equal(result.skippedDeclined, 1);
  assert.equal(result.skippedNoName, 1);
  assert.deepEqual(result.guests.map(g => [g.name, g.group]), [["Ana Li", "East"]]);
});

for (const role of ["firstName", "lastName"] as const) {
  test(`a single ${role} mapping skips email-only rows`, () => {
    const rows = [["Email", "Guest"], ["ana@example.com", "Ana"], ["bob@example.com", ""]];
    const result = applyTabularImportMapping(rows, { hasHeader: true, columnRoles: ["ignore", role] });
    assert.deepEqual(result.guests.map(g => g.name), ["Ana"]);
    assert.equal(result.skippedNoName, 1);
  });
}

test("toggling headers twice without editing roles restores headerless catering and household data", () => {
  const raw = "Ana,Friends,Beef,Lee,avoid sesame\nBob,Guests,Chicken gluten-free,Lee,avoid latex";
  const input = inspectTabularImport(raw);
  assert.equal(input.hasHeader, false);
  const preview = { ...input, userEditedRoles: false };
  const summarize = () => applyTabularImportMapping(input.rows, {
    ...preview, useLineFallbackWhenHeaderless: !preview.userEditedRoles && !input.hasHeader,
  });
  const initial = summarize();
  assert.deepEqual(initial.guests, parseGuestLines(raw));
  assert.equal(initial.guests[0].notes, "avoid sesame");
  assert.equal(initial.guests[0].household, "Lee");
  assert.equal(initial.guests[0].entree, "beef");
  assert.deepEqual(initial.guests[1].needs, ["gluten-free"]);
  preview.hasHeader = true;
  assert.equal(summarize().guests.length, 1);
  preview.hasHeader = false;
  assert.deepEqual(summarize(), initial);
});

test("headerless restrictions and multi-column notes count only guests exceeding 240 characters", () => {
  const restriction = "avoid sesame ".padEnd(240, "x");
  const notes = "x".repeat(240);
  const summarize = (raw: string) => {
    const input = inspectTabularImport(raw);
    assert.equal(input.hasHeader, false);
    return applyTabularImportMapping(input.rows, { ...input, useLineFallbackWhenHeaderless: true });
  };
  const exact = summarize(`Ana,${restriction}\nBob,Guests,Beef,Lee,${notes}`);
  assert.equal(exact.truncatedNotesCount, 0);
  assert.deepEqual(exact.guests.map(g => g.notes), [restriction, notes]);
  const over = summarize(`Ana,${restriction}x\nBob,Guests,Beef,Lee,${notes},avoid sesame`);
  assert.equal(over.truncatedNotesCount, 2);
  assert.deepEqual(over.guests, exact.guests);
});

test("headerless raw lines preserve quotes, delimiters and dietary parsing", () => {
  for (const raw of ['"Smith, Jo",nut-free\nMax,vegan', "Lee\tFriends\tBeef", "Ana;Family;Fish", "Solo"]) {
    const input = inspectTabularImport(raw);
    assert.equal(input.hasHeader, false);
    assert.deepEqual(parseRsvpCsv(raw, "Default").guests, parseGuestLines(raw, "Default"));
    assert.deepEqual(applyTabularImportMapping(input.rows, { ...input, useLineFallbackWhenHeaderless: true }).guests,
      parseGuestLines(raw));
  }
  assert.ok(parseRsvpCsv('Name\n"bad').error);
  assert.ok(inspectTabularImport("a".repeat(2_000_001)).error);
});

for (const ending of ["", "\n"]) {
  test(`logical row limit includes header with trailing newline = ${!!ending}`, () => {
    const raw = '\nName,Notes\n' + 'A,"one\ntwo"\n\n'.repeat(1998) + "B,ok";
    assert.equal(inspectTabularImport(raw + ending).rows.length, 2000);
    assert.match(parseRsvpCsv(raw + "\nC,ok" + ending).error ?? "", /2,000/);
  });
}

test("400 replacements materialize all 50 tables without collisions and survive cloud storage", () => {
  const result = planAdditionalTablesForImport([], 501, 399, true, 8);
  assert.equal(result.effectiveIncomingCount, 400);
  assert.equal(result.targetTotalGuests, 400);
  assert.equal(result.neededTables, 50);
  assert.equal(result.addedTableCount, 50);
  assert.equal(result.addedSeatCount, 400);
  assert.equal(result.remainingSeatShortfall, 0);
  const planned = result.plannedTables;
  assert.equal(new Set(planned.map(t => t.id)).size, 50);
  planned.forEach((t, i) => assert.ok(!planned.slice(i + 1).some(other => tableFootprintsOverlap(t, other))));
  const rows = parseRsvpCsv("Name,Group,Allergies\n" + "王明,Family,sesame\n".repeat(400));
  roundTrip(planned, rows.guests.map((g, i) => guest("guest-" + i, g)));
});

test("append cap, seat clamping and real shortfall at the 60 table limit", () => {
  const append = planAdditionalTablesForImport(tables, 100, 395, false, 1);
  assert.equal(append.effectiveIncomingCount, 5);
  assert.equal(append.targetTotalGuests, 400);
  assert.equal(append.plannedTables.length, 60);
  assert.equal(append.addedSeatCount, 116);
  assert.equal(append.remainingSeatShortfall, 276);
  assert.equal(planAdditionalTablesForImport(append.plannedTables, 10, 400, false, 8).addedTableCount, 0);
  assert.equal(planAdditionalTablesForImport(tables, -1, 400, true, 8).effectiveIncomingCount, 0);
  assert.equal(planAdditionalTablesForImport([], 1, 0, true, 99).addedSeatCount, 24);
});

test("fit uses unscaled dimensions, both limits and 3 decimal rounding", () => {
  assert.equal(computeFitZoom(600, 1000, 800, true), 0.833);
  assert.equal(computeFitZoom(600, 1000, 800, false), 0.909);
  assert.equal(computeFitZoom(900, 600, 1000), 0.667);
  assert.equal(computeFitZoom(900, 800, 800), 1);
  assert.equal(computeFitZoom(900, 400, 8000), 0.45);
  assert.equal(computeFitZoom(0, 1, 10), 1);
  assert.equal(computeFitZoom(1, 0, 10), 1);
  assert.equal(computeFitZoom(1, 1, 0), 1);
});

test("sidebar counts full families, sorts unseated first and keeps singles", () => {
  const guests = [locked, { ...free, household: " lee " }, guest("S", { household: "Only", group: " " }),
    guest("X", { group: " Team " }), guest("A", { household: "A", tableId: b, seatIndex: 0, locked: true }),
    guest("B", { household: "A", tableId: b, seatIndex: 1, locked: true })];
  const { households, groups, soloGuests } = groupGuestsForSidebar(guests, new Set(["L"]), new Set(["F"]));
  assert.deepEqual(households.map(h => [h.label, h.anchorGuestId, h.allLocked, h.lockedCount, h.unseatedCount]),
    [["Lee", "F", false, 1, 1], ["A", "A", true, 2, 0]]);
  assert.ok(households[0].hasConflict && households[0].isSplit);
  assert.deepEqual(soloGuests, guests.slice(2, 4));
  assert.deepEqual(groups.map(g => [g.label, g.seatedCount, g.unseatedCount]), [["Guests", 3, 2], ["Team", 0, 1]]);
  assert.equal(groupGuestsForSidebar([locked, { ...free, tableId: b }], new Set(), new Set()).households[0].anchorGuestId, "F");
});

test("strict family move protects even a locked anchor, never swaps occupants", () => {
  const occupant = guest("O", { tableId: b, seatIndex: 0 });
  const guests = [locked, free, occupant];
  const moved = assignHouseholdToTable(guests, tables, "L", b, strict);
  assert.equal(moved.skippedLockedCount, 1);
  assert.equal(moved.movedCount, 1);
  assert.equal(moved.guests[0], locked);
  assert.equal(moved.guests[2], occupant);
  assert.equal(moved.guests[1].seatIndex, 1);
  const again = assignHouseholdToTable(moved.guests, tables, "F", b, strict);
  assert.equal(again.changed, false);
  assert.equal(again.alreadySeatedCount, 1);
  assert.equal(assignHouseholdToTable(guests, tables, "L", b).movedCount, 2);
  roundTrip(tables, moved.guests);
});

test("strict household move refuses internal keep-apart rules and insufficient space atomically", () => {
  const guests = [{ ...locked, avoidIds: ["F"] }, { ...free, avoidIds: ["L"] }];
  const move = assignHouseholdToTable(guests, tables, "F", b, strict);
  assert.equal(move.reason, "internal-conflict");
  assert.equal(move.changed, false);
  assert.equal(move.movedCount, 0);
  assert.equal(move.guests, guests);
  const large = Array.from({ length: 5 }, (_, i) => guest(String(i), { household: "Large" }));
  assert.equal(assignHouseholdToTable(large, tables, "0", b, strict).reason, "insufficient-seats");
});

test("batch seating prioritizes adjacent seats then fills partial capacity, skipping locks", () => {
  const guests = [locked, guest("O", { tableId: b, seatIndex: 1 }), free, guest("Y")];
  const seat = (list: Guest[]) => applyBatchGuestAction(list, tables, new Set(list.map(g => g.id)), { type: "seat-at-table", tableId: b });
  const result = seat(guests);
  assert.equal(result.skippedLockedCount, 1);
  assert.equal(result.affectedCount, 2);
  assert.deepEqual(result.guests.map(g => g.seatIndex), [0, 1, 2, 3]);
  const partial = seat([...guests, guest("Z"), guest("W")]);
  assert.equal(partial.skippedFullCount, 1);
  assert.deepEqual(partial.guests.map(g => g.seatIndex), [0, 1, 0, 2, 3, null]);
  roundTrip(tables, partial.guests);
});

test("lock all, unlock all, batch meals, group and unseat preserve unrelated fields", () => {
  const guests = [locked, { ...free, tableId: b, seatIndex: 0 }];
  const all = setTableGuestsLock(guests, b, true);
  assert.ok(all.every(g => g.locked));
  assert.deepEqual(setTableGuestsLock(all, b, false), guests);
  const ids = new Set(["L"]);
  const grouped = applyBatchGuestAction(all, tables, ids, { type: "set-group", group: "  " + "x".repeat(60) });
  assert.equal(grouped.guests[0].group.length, 40);
  const meal = applyBatchGuestAction(grouped.guests, tables, ids, { type: "set-entree", entree: "vegan" });
  assert.deepEqual(meal.guests[0], { ...locked, group: "x".repeat(40), entree: "vegan" });
  roundTrip(tables, meal.guests);
  const reset = applyBatchGuestAction(meal.guests, tables, ids, { type: "set-group", group: " " });
  const unseated = applyBatchGuestAction(reset.guests, tables, ids, { type: "unseat" });
  assert.equal(unseated.unlockedCount, 1);
  assert.deepEqual(unseated.guests[0], { ...locked, tableId: null, seatIndex: null, locked: false, entree: "vegan" });
  assert.equal(unseated.guests[1], all[1]);
  roundTrip(tables, unseated.guests);
});

test("delete removes references on both sides and preserves remaining symmetric pairs", () => {
  const guests = ["1", "2", "3", "4"].map(id => guest(id, { avoidIds: ["1", "2", "3", "4"].filter(other => other !== id) }));
  const result = applyBatchGuestAction(guests, tables, new Set(["2", "4"]), { type: "delete" });
  assert.equal(result.affectedCount, 2);
  assert.deepEqual(result.guests.map(g => g.avoidIds), [["3"], ["1"]]);
  roundTrip(tables, result.guests);
});

test("blocked floor reports the full shortage even below the table limit", () => {
  const blockers: SeatingTable[] = Array.from({ length: 40 }, (_, i) => ({
    ...tables[0], id: "block-" + i, name: "Block " + i, shape: "head", orientation: "vertical",
    capacity: 2, x: i % 2 ? 720 : 280, y: 145 + 410 * Math.floor(i / 2),
  }));
  const result = planAdditionalTablesForImport(blockers, 160, 0, true, 8);
  assert.equal(result.neededTables, 10);
  assert.equal(result.plannedTables, blockers);
  assert.equal(result.addedTableCount, 0);
  assert.equal(result.addedSeatCount, 0);
  assert.equal(result.remainingSeatShortfall, 80);
});

test("all locked family stays intact even if a strict drop reaches the handler", () => {
  const guests = [locked, { ...free, tableId: a, seatIndex: 1, locked: true }];
  const result = assignHouseholdToTable(guests, tables, "L", b, strict);
  assert.equal(result.changed, false);
  assert.equal(result.skippedLockedCount, 2);
  assert.equal(result.movedCount, 0);
  assert.equal(result.guests, guests);
  roundTrip(tables, result.guests);
});
