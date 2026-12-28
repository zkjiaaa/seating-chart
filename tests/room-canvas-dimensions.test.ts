import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { getRoomTargetHeight, getPlanCanvasHeight, fitPlanToRoomDimensions,
  getTableFootprintVirtual, MIN_ROOM_CANVAS_HEIGHT } from "@/lib/seating-utils";
import { encodeSeatFinderToken, decodeSeatFinderToken } from "@/lib/seat-finder";
import type { RoomLandmark, SeatingPlan, SeatingTable } from "@/lib/types";

const wide = { width: 100, depth: 40 };
const long = { width: 40, depth: 90 };
const table = (y = 150): SeatingTable => ({ id: `t${y}`, name: "Table", capacity: 8,
  shape: "round", orientation: "horizontal", sizeLabel: '60" Round', x: 250, y });
const landmark = (y = 100, height = 80): RoomLandmark => ({ id: `lm${y}`, label: "Stage",
  kind: "stage", x: 30, y, width: 200, height });

test("room target heights follow proportions, limits, and invalid fallbacks", () => {
  assert.equal(MIN_ROOM_CANVAS_HEIGHT, 360);
  for (const [width, depth, expected] of [[60, 40, 667], [100, 40, 400], [60, 60, 1000],
    [40, 90, 2250], [400, 10, 360], [10, 400, 8000]]) {
    assert.equal(getRoomTargetHeight({ width, depth }), expected);
  }
  for (const room of [undefined, null, { width: 0, depth: 40 }, { width: 40, depth: -1 },
    { width: NaN, depth: 40 }, { width: 40, depth: Infinity },
    { width: Infinity, depth: 40 }, { width: 40, depth: NaN }]) {
    assert.equal(getRoomTargetHeight(room), 640);
  }
});

test("canvas height preserves legacy minimum and expands for content with or without a room", () => {
  assert.equal(getPlanCanvasHeight([], []), 640);
  assert.equal(getPlanCanvasHeight([table()], []), 640);
  assert.equal(getPlanCanvasHeight([], [], wide), 400);
  assert.equal(getPlanCanvasHeight([], [], long), 2250);
  assert.equal(getPlanCanvasHeight([], [], null), 640);
  const t = table(900);
  const bottom = t.y + Math.ceil(getTableFootprintVirtual(t).height / 2) + 20;
  const roomFoot = getTableFootprintVirtual(t, undefined, {...wide,unit:"ft"});
  assert.equal(getPlanCanvasHeight([t], [], wide), t.y + Math.ceil(roomFoot.height/2) + 20);
  assert.equal(getPlanCanvasHeight([t], []), bottom);
  assert.equal(getPlanCanvasHeight([], [landmark(1100)], wide), 1200);
  assert.equal(getPlanCanvasHeight([], [landmark(7990)], long), 8000);
});

test("growing or already-fitting rooms preserve the original arrays and positions", () => {
  for (const next of [long, wide]) {
    const tables = [table()];
    const landmarks = [landmark()];
    const result = fitPlanToRoomDimensions(tables, landmarks, next, wide);
    assert.equal(result.tables, tables);
    assert.equal(result.landmarks, landmarks);
    assert.equal(result.adjustedCount, 0);
  }
});

test("unit-only changes and room growth preserve overflowing entities", () => {
  const previous = { ...wide, unit: "ft" as const };
  for (const next of [{ ...wide, unit: "m" as const }, { ...long, unit: "ft" as const }]) {
    const tables = [table(3000)];
    const landmarks = [landmark(3500)];
    const before = structuredClone({ tables, landmarks });
    const result = fitPlanToRoomDimensions(tables, landmarks, next, previous);
    assert.equal(result.tables, tables);
    assert.equal(result.landmarks, landmarks);
    assert.equal(result.adjustedCount, 0);
    assert.deepEqual({ tables, landmarks }, before);
  }
});

test("vertical head tables keep their entire footprint below the top margin", () => {
  const tall: SeatingTable = { ...table(100), shape: "head", orientation: "vertical" };
  const result = fitPlanToRoomDimensions([tall, { ...table(900), x: 750 }], [], wide, long);
  const halfH = Math.ceil(getTableFootprintVirtual(tall).height / 2);
  assert.ok(halfH + 20 > 80);
  assert.ok(result.tables[0].y >= halfH + 20);
  assert.ok(result.tables[0].y - halfH >= 0);
});

test("stacked round tables stay separated after shrinking and retain array order", () => {
  const tables = [table(900), table(300)];
  const before = structuredClone(tables);
  const result = fitPlanToRoomDimensions(tables, [], wide, long);
  assert.deepEqual(result.tables.map(t => t.id), tables.map(t => t.id));
  const [a, b] = result.tables;
  assert.ok(a.y > b.y);
  assert.ok(Math.abs(a.y - b.y) >=
    (getTableFootprintVirtual(a).height + getTableFootprintVirtual(b).height) / 2 + 12);
  assert.deepEqual(tables, before);
});

test("shrinking a long room preserves entities and extends the canvas for collision spacing", () => {
  const tables = [table(150), table(1200), table(2100)];
  const landmarks = [landmark(1600), landmark(2100), landmark(1800, 180)];
  const before = structuredClone({ tables, landmarks });
  const result = fitPlanToRoomDimensions(tables, landmarks, wide, long);
  assert.equal(result.adjustedCount, 6);
  assert.deepEqual(result.tables.map(t => t.id), tables.map(t => t.id));
  assert.deepEqual(result.landmarks.map(l => l.id), landmarks.map(l => l.id));
  result.tables.forEach((t, i) => {
    assert.equal(t.x, tables[i].x);
    assert.ok(t.y >= Math.ceil(getTableFootprintVirtual(t).height / 2) + 20);
    for (const other of result.tables.slice(0, i)) {
      assert.ok(Math.abs(t.y - other.y) >=
        (getTableFootprintVirtual(t).height + getTableFootprintVirtual(other).height) / 2 + 12);
    }
  });
  result.landmarks.forEach((lm, i) => {
    assert.equal(lm.x, landmarks[i].x);
    assert.ok(lm.height <= 368 && lm.y >= 16 && lm.y + lm.height + 16 <= 400);
  });
  assert.ok(getPlanCanvasHeight(result.tables, result.landmarks, wide) > 400);
  assert.deepEqual({ tables, landmarks }, before);
});

test("oversized landmarks retain the specified minimum margins and height clamp", () => {
  const result = fitPlanToRoomDimensions([], [landmark(1800, 600)], wide, long);
  assert.equal(result.landmarks[0].height, 364);
  assert.equal(result.landmarks[0].y, 16);
  assert.equal(result.adjustedCount, 1);
  assert.equal(getPlanCanvasHeight([], result.landmarks, wide), 400);
});

test("seat finder round-trips the wide room and rejects undersized room tuples", async () => {
  const t = table();
  const plan: SeatingPlan = { version: 2, title: "Dinner", subtitle: "", presetId: "wedding-classic",
    room: { ...wide, unit: "ft" }, tables: [t], landmarks: [], updatedAt: "",
    guests: [{ id: "g", name: "Alex", tableId: t.id, seatIndex: 0, locked: false,
      group: "", notes: "", household: "", avoidIds: [], entree: "standard", needs: [] }] };
  const encoded = await encodeSeatFinderToken(plan, { showTablemates: true });
  assert.equal(encoded.ok, true);
  if (!encoded.ok) return;
  const bytes = Buffer.from(encoded.token.slice(2), "base64url");
  const wire = JSON.parse((encoded.compressed ? inflateRawSync(bytes) : bytes).toString());
  assert.deepEqual(wire.r, [1000, 400]);
  const decoded = await decodeSeatFinderToken(encoded.token);
  assert.equal(decoded.ok, true);
  if (decoded.ok) {
    assert.equal(decoded.data.roomHeight, 400);
    assert.equal(decoded.data.roomWidth, 1000);
    assert.equal(decoded.data.guests[0].name, "Alex");
  }
  for (const r of [[1000, 100], [50, 20]]) {
    const payload = Buffer.from(JSON.stringify({ ...wire, r }));
    for (const token of [`j.${payload.toString("base64url")}`,
      `z.${deflateRawSync(payload).toString("base64url")}`]) {
      assert.deepEqual(await decodeSeatFinderToken(token), { ok: false, error: "invalid" });
    }
  }
});

test("single tall vertical head table near top is nudged inside minY on shrink, and dense stacks never introduce overlaps at MAX_ROOM_HEIGHT", () => {
  const tall: SeatingTable = { id: "tall-top", name: "Head", shape: "head", capacity: 12, x: 300, y: 100, sizeLabel: "8ft Head", orientation: "vertical" };
  const topFix = fitPlanToRoomDimensions([tall], [], wide, long);
  const foot = getTableFootprintVirtual(tall);
  const halfH = Math.ceil(foot.height / 2);
  assert.equal(topFix.adjustedCount, 1);
  assert.ok(topFix.tables[0].y - halfH >= 20);

  const stack: SeatingTable[] = Array.from({ length: 31 }, (_, i) => ({
    id: `v-${i}`, name: `Head ${i}`, shape: "head", capacity: 12, x: 300, y: 142 + 255 * i, sizeLabel: "8ft Head", orientation: "vertical",
  }));
  const dense = fitPlanToRoomDimensions(stack, [], wide, { width: 10, depth: 80 });
  assert.deepEqual(dense.tables, stack);
  assert.equal(dense.adjustedCount, 0);
});
