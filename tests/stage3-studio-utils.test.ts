import test from "node:test";
import assert from "node:assert/strict";
import { getPresetById } from "@/lib/presets";
import { validateCloudPlanInput } from "../functions/_shared/plans";
import {
  autoFixSeatingIssues, buildSeatSlotMap, hasRoomForFloorNamePill, bulkAddTables, duplicateTable, findTableConflicts, formatShortGuestName,
  resizeLandmark, snapCanvasPosition, swapTableGuests, tableFootprintsOverlap,
} from "@/lib/seating-utils";
import type { Guest, RoomLandmark, SeatingTable } from "@/lib/types";

function table(id: string, capacity = 4): SeatingTable {
  return { id, capacity, shape: "round", orientation: "horizontal", name: id, sizeLabel: "Round", x: 200, y: 200 };
}
function guest(id: string, tableId: string | null, seatIndex: number | null, patch: Partial<Guest> = {}): Guest {
  return { id, name: id, tableId, seatIndex, group: "", household: "", entree: "standard",
    needs: [], notes: "", locked: false, avoidIds: [], ...patch };
}
const area: RoomLandmark = { id: "lm", label: "Stage", kind: "stage", width: 120, height: 40, x: 860, y: 7900 };

function roundTrip(tables: SeatingTable[], guests: Guest[], landmarks: RoomLandmark[] = []) {
  const plan = validateCloudPlanInput({ version: 2, title: "Studio", presetId: "wedding-classic", tables, guests, landmarks });
  assert.ok(plan);
  assert.deepEqual(plan.tables, tables);
  assert.deepEqual(plan.guests, guests);
  assert.deepEqual(plan.landmarks, landmarks);
}

test("short names handle whitespace, single names and final surnames", () => {
  assert.deepEqual(["", "   ", " Ana ", " Hannah  Ann\tMiller ", "刘明"].map(formatShortGuestName),
    ["", "", "Ana", "Hannah M.", "刘明"]);
});

test("floor pills clear the next row at the actual Names canvas widths", () => {
  const rows = getPresetById("classroom-rows").build().tables;
  for (const row of rows.slice(0, 2)) {
    assert.equal(hasRoomForFloorNamePill(row, rows, 720), false);
    assert.equal(hasRoomForFloorNamePill(row, rows, 900), true);
  }
  assert.equal(hasRoomForFloorNamePill(rows[2], rows, 900), false);
  assert.equal(hasRoomForFloorNamePill(rows[3], rows, 720), true);
  assert.equal(hasRoomForFloorNamePill(rows[0], [{ ...rows[1], x: 850 }], 720), true);
  const wedding = getPresetById("wedding-classic").build().tables;
  assert.ok(wedding.every(t => hasRoomForFloorNamePill(t, wedding, 720)));
});

test("swap rejects an overbooked source even when the destination can fit everyone", () => {
  const tables = [table("A", 2), table("B", 4)];
  const guests = [guest("a", "A", 0), guest("b", "A", 1), guest("c", "A", null), guest("d", "B", 0)];
  const before = structuredClone(guests);
  for (const [a, b] of [["A", "B"], ["B", "A"]]) {
    const result = swapTableGuests(guests, tables, a, b);
    assert.equal(result.changed, false);
    assert.equal(result.reason, "insufficient-capacity");
    assert.equal(result.guests, guests);
    assert.deepEqual(guests, before);
  }
});

test("swap compacts only the overflowing side in resolved seat order and preserves locks", () => {
  const tables = [table("A", 9), table("B", 4)];
  const guests = [guest("a", "A", 8, { locked: true }), guest("b", "A", 2), guest("c", "B", 3), guest("d", null, null)];
  const before = structuredClone(guests);
  const result = swapTableGuests(guests, tables, "A", "B");
  assert.equal(result.changed, true);
  assert.equal(result.lockedMovedCount, 1);
  assert.deepEqual(result.guests.map(g => [g.tableId, g.seatIndex]), [["B", 1], ["B", 0], ["A", 3], [null, null]]);
  assert.ok(result.guests[0].locked);
  assert.deepEqual(guests, before);
  roundTrip(tables, result.guests);
  const collision = swapTableGuests([guest("e", "A", 2), guest("f", "A", 2, { locked: true })], tables, "A", "B");
  assert.deepEqual(collision.guests.map(g => g.seatIndex), [0, 2]);
});

test("swap rejects same, missing, empty or undersized tables atomically", () => {
  const tables = [table("A"), table("B", 2)];
  const guests = [0, 1, 2].map(i => guest(String(i), "A", i));
  for (const id of ["A", "missing", "B"]) {
    const result = swapTableGuests(guests, tables, "A", id);
    assert.equal(result.guests, guests);
    assert.equal(result.changed, false);
  }
  assert.equal(swapTableGuests([], tables, "A", "B").changed, false);
  assert.equal(swapTableGuests(guests, tables, "B", "A").reason, "insufficient-capacity");
});

test("duplicate sanitizes dimensions and label without inheriting a colliding ID or name", () => {
  const source = { ...table("tbl-2", 29.7), orientation: "vertical" as const, shape: "head" as const,
    sizeLabel: "  " + "a".repeat(50), name: "Table 2" };
  const copy = duplicateTable([Object.freeze(source)], source.id).addedTable;
  assert.ok(copy);
  assert.equal(copy.orientation, "vertical");
  assert.equal(copy.shape, "head");
  assert.equal(copy.capacity, 24);
  assert.equal(copy.sizeLabel.length, 28);
  assert.notEqual(copy.id, source.id);
  assert.notEqual(copy.name, source.name);
  assert.equal(duplicateTable([], "missing").reason, "not-found");
  roundTrip([copy], []);
});

test("batch registers each ID and footprint, clamps count and stops at 60 with cloud equality", () => {
  const spec = { shape: "round" as const, count: 30, capacity: 0, sizeLabel: " " };
  let tables = bulkAddTables([], spec).tables;
  assert.equal(tables.length, 20);
  assert.equal(tables[0].capacity, 2);
  tables = bulkAddTables(tables, { ...spec, capacity: 8.6 }).tables;
  assert.equal(tables[20].capacity, 9);
  tables = bulkAddTables(tables, { ...spec, count: 18 }).tables;
  tables = bulkAddTables(tables, { ...spec, count: -1 }).tables;
  assert.equal(tables.length, 59);
  const last = bulkAddTables(tables, spec);
  assert.equal(last.requestedCount, 1);
  tables = last.tables;
  assert.equal(tables.length, 60);
  assert.equal(new Set(tables.map(t => t.id)).size, 60);
  tables.forEach((t, i) => {
    assert.ok(t.id.trim() && t.id.length <= 64 && t.name.length <= 48);
    assert.ok(tables.slice(0, i).every(other => !tableFootprintsOverlap(t, other)));
  });
  for (const full of [tables, [...tables, table("extra")]]) {
    assert.deepEqual(bulkAddTables(full, spec), { tables: full, addedTables: [], requestedCount: 0, reason: "limit-reached" });
    assert.equal(duplicateTable(full, "missing").reason, "limit-reached");
  }
  roundTrip(tables, []);
});

test("snap prefers nearest peers independently, drops clipped guides and always rounds", () => {
  const opts = { snapEnabled: true, minX: 16, minY: 16, maxX: 400, maxY: 400 };
  const peers = [{ x: 92, y: 410 }, { x: 103, y: 50 }];
  assert.deepEqual(snapCanvasPosition(100, 400, peers, opts), { x: 103, y: 400, guideX: 103, guideY: null });
  assert.deepEqual(snapCanvasPosition(113, 61, peers, opts), { x: 103, y: 60, guideX: 103, guideY: null });
  assert.deepEqual(snapCanvasPosition(110, 51, peers, { ...opts, gridSize: 25, snapThreshold: 1 }),
    { x: 100, y: 50, guideX: null, guideY: 50 });
  assert.deepEqual(snapCanvasPosition(101.6, -2, peers, { ...opts, snapEnabled: false }),
    { x: 102, y: 16, guideX: null, guideY: null });
});

test("resize and rotate clamp both dimensions and re-bound coordinates", () => {
  const big = resizeLandmark(Object.freeze(area), 500, 201);
  assert.deepEqual(big, { ...area, width: 420, height: 180, x: 564, y: 7804 });
  assert.deepEqual(resizeLandmark({ ...area, x: 0 }, 0, 1, 640), { ...area, x: 16, y: 588, width: 80, height: 36 });
  assert.deepEqual(resizeLandmark(big, big.height, big.width), { ...big, width: 180 });
  assert.equal(resizeLandmark(area, 99.6, 40).width, 100);
  const oversized = resizeLandmark(area, 500, 201, 9000);
  assert.deepEqual(oversized, big);
  roundTrip([table("A")], [], [oversized]);
});

function fix(guests: Guest[], tables = [table("A", 2), table("B", 2)]) {
  const before = structuredClone({ guests, tables });
  const pairs = (list: Guest[]) => findTableConflicts(list).map(c => JSON.stringify([c.guestA.id, c.guestB.id]));
  const result = autoFixSeatingIssues(guests, tables);
  assert.deepEqual({ guests, tables }, before);
  assert.equal(result.guests.length, guests.length);
  assert.ok(pairs(result.guests).every(pair => pairs(guests).includes(pair)));
  const seats = new Set<string>();
  result.guests.forEach((g, i) => {
    const old = guests[i];
    assert.equal(g.id, old.id);
    if (old.locked || !old.tableId) assert.deepEqual(g, old);
    if (!old.tableId) return;
    const target = tables.find(t => t.id === g.tableId);
    assert.ok(target && g.seatIndex !== null && g.seatIndex >= 0 && g.seatIndex < target.capacity);
    const key = JSON.stringify([g.tableId, g.seatIndex]);
    assert.ok(!seats.has(key));
    seats.add(key);
  });
  return result;
}

test("both fix passes preserve the resolved seat of an undeclared locked guest", () => {
  const tables = [table("A", 2), table("B", 2)];
  for (const conflict of [true, false]) {
    const guests = [
      guest("moving", "A", 0, conflict ? {} : home),
      guest("locked", "A", null, { locked: true, avoidIds: conflict ? ["moving"] : [] }),
      guest("anchor", "B", 0, { ...home, locked: true }),
    ];
    const slot = (list: Guest[]) => buildSeatSlotMap(tables[0], list).findIndex(g => g?.id === "locked");
    const before = slot(guests);
    assert.equal(before, 1);
    const result = autoFixSeatingIssues(guests, tables);
    assert.equal(slot(result.guests), before);
    assert.equal(result.guests[1].tableId, "A");
  }
});

test("fix takes an open seat with group affinity and respects one-sided rules", () => {
  const guests = [guest("a", "A", 0, { locked: true, avoidIds: ["b"] }), guest("b", "A", 1, { group: "X" }),
    guest("c", "C", 1, { group: "X" })];
  const tables = ["A", "B", "C"].map(id => table(id));
  const result = fix(guests, tables);
  assert.equal(result.guests[1].tableId, "C");
  assert.equal(result.resolvedConflicts, 1);
  assert.equal(result.remainingConflicts, 0);
  guests[2].avoidIds = ["b"];
  assert.equal(fix(guests, tables).guests[1].tableId, "B");
});

test("fix uses a safe full-table swap and never trades one conflict for another", () => {
  const guests = [guest("a", "A", 0, { locked: true, avoidIds: ["b"] }), guest("b", "A", 1, { avoidIds: ["a"] }),
    guest("c", "B", 0, { locked: true }), guest("d", "B", 1)];
  const result = fix(guests);
  assert.equal(result.guests[3].tableId, "A");
  roundTrip([table("A", 2), table("B", 2)], result.guests);
  guests[3].avoidIds = ["a"];
  assert.equal(fix(guests).changed, false);
  guests[1].locked = true;
  assert.equal(fix(guests).remainingConflicts, 1);
});

const home = { household: "Family" };
test("reunion prefers contiguous seats and leaves unseated relatives alone", () => {
  const guests = [guest("a", "A", 1, { ...home, locked: true }), guest("b", "B", 0, home),
    guest("c", "B", 1, home), guest("d", null, null, home)];
  const result = fix(guests, [table("A"), table("B")]);
  assert.deepEqual(result.guests.map(g => g.seatIndex), [1, 2, 3, null]);
  assert.equal(result.reunitedHouseholds, 1);
  assert.equal(result.remainingSplits, 0);
  guests[1].locked = true;
  assert.equal(fix(guests, [table("A"), table("B")]).changed, false);
});

test("displacement uses only real freed seats and checks occupants on both sides", () => {
  const guests = [guest("a", "A", 1, { ...home, locked: true }), guest("b", "B", 0, home),
    guest("c", "A", 0), guest("d", "B", 1), guest("e", null, null, home)];
  const result = fix(guests);
  assert.deepEqual(result.guests.map(g => g.tableId), ["A", "A", "B", "B", null]);
  guests[3].avoidIds = ["c"];
  assert.equal(fix(guests).changed, false);
  guests[3].avoidIds = [];
  guests[2].locked = true;
  assert.equal(fix(guests).changed, false);
});

test("reunion does not split another family or create conflicts between two displaced guests", () => {
  const guests = [guest("a", "A", 0, { ...home, locked: true }), guest("b", "B", 0, home),
    guest("c", "A", 1, { household: "other" }), guest("d", "A", 2, { household: "other" })];
  const tables = [table("A", 3), table("B", 3)];
  assert.equal(fix(guests, tables).changed, false);
  guests.push(guest("e", "B", 1, home));
  assert.equal(fix(guests, tables).remainingSplits, 0);
  guests[2].avoidIds = ["d"];
  guests[3].avoidIds = ["c"];
  // Keep phase one from separating the pair before the two-seat displacement.
  guests[1].avoidIds = guests[4].avoidIds = ["c", "d"];
  const blocked = fix(guests, [tables[0], table("B", 2)]);
  assert.equal(blocked.changed, false);
  assert.equal(blocked.remainingSplits, 1);
});

test("internal keep-apart rules block reunion and report newly split households", () => {
  const result = fix([guest("a", "A", 0, { ...home, avoidIds: ["b"] }), guest("b", "A", 1, home)]);
  assert.equal(result.newSplitsFromConflicts, 1);
  assert.equal(result.remainingSplits, 1);
  assert.equal(fix(result.guests).changed, false);
});

test("fix stops after fifty successful conflict steps", () => {
  const tables = Array.from({ length: 60 }, (_, i) => table(String(i), 10));
  const guests = tables.slice(0, 51).flatMap(({ id }) => [
    guest("a" + id, id, 0, { locked: true, avoidIds: ["b" + id] }), guest("b" + id, id, 1),
  ]);
  const result = fix(guests, tables);
  assert.equal(result.resolvedConflicts, 50);
  assert.equal(result.remainingConflicts, 1);
});

test("a blocked layout stops before the limit without adding a colliding table", () => {
  const source = { ...table("head", 8), shape: "head" as const, x: 350, y: 145 };
  const blockers = Array.from({ length: 45 }, (_, i) => ({
    ...source, orientation: "vertical" as const, id: "block" + i, x: i % 2 ? 793 : 350,
    y: Math.min(7890, 145 + Math.floor(i / 2) * 360),
  }));
  const tables = [source, ...blockers];
  assert.equal(duplicateTable(tables, source.id).reason, "no-space");
  const result = bulkAddTables(tables, { ...source, count: 5 });
  assert.equal(result.tables, tables);
  assert.equal(result.reason, "no-space");
  assert.equal(result.addedTables.length, 0);
  const gap = tables.filter(t => t.id !== "block1");
  const partial = bulkAddTables(gap, { ...source, count: 5 });
  assert.equal(partial.reason, "no-space");
  assert.equal(partial.requestedCount, 5);
  assert.ok(partial.addedTables.length > 0 && partial.addedTables.length < 5);
  assert.deepEqual(partial.tables, [...gap, ...partial.addedTables]);
  assert.equal(bulkAddTables(partial.tables, { ...source, count: 1 }).addedTables.length, 0);
});

test("the cloud validator retains combined studio edits without normalizing any entity", () => {
  const first = bulkAddTables([], { count: 3, shape: "rectangle", capacity: 8, orientation: "vertical" });
  const { tables, addedTable } = duplicateTable(first.tables, first.tables[0].id);
  assert.ok(addedTable);
  const guests = [
    guest("a", tables[0].id, 6, { ...home, locked: true, needs: ["high-chair"] }),
    guest("b", tables[1].id, 2, { ...home, entree: "fish" }),
    guest("c", tables[1].id, 3, { avoidIds: ["d"] }),
    guest("d", tables[1].id, 4, { avoidIds: ["c"] }),
  ];
  const swapped = swapTableGuests(guests, tables, tables[0].id, addedTable.id);
  const fixed = fix(swapped.guests, tables);
  assert.equal(fixed.remainingSplits + fixed.remainingConflicts, 0);
  roundTrip(tables, fixed.guests, [resizeLandmark(area, 320, 180)]);
});
