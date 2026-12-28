import test from 'node:test';
import assert from 'node:assert/strict';
import { arrangeTablesByPattern, autoArrangeTables, findTightTablePairs, computeDragTableHints, tableFootprintsOverlap, getTableFootprintVirtual, getTableFootprintCss, MAX_ROOM_HEIGHT, ROOM_WIDTH } from '../src/lib/seating-utils';
import { SEATING_PRESETS } from '../src/lib/presets';
import { getPlannerCopy, type PlannerCopyKey } from '../src/lib/i18n/planner';
import { savePendingReturn, peekPendingReturn } from '../src/lib/auth-client';
import { saveLocaleSwitchSnapshot, peekLocaleSwitchSnapshot } from '../src/lib/i18n/types';
import type { Guest, SeatingTable } from '../src/lib/types';
const table = (id: string, patch: Partial<SeatingTable> = {}): SeatingTable => ({ id, name: id, shape: 'round', capacity: 8, orientation: 'horizontal', sizeLabel: '60" Round', x: 200, y: 200, ...patch });
const guest = (id: string, patch: Partial<Guest> = {}): Guest => ({ id, name: id, group: '', household: '', entree: 'standard', needs: [], notes: '', tableId: null, seatIndex: null, locked: false, avoidIds: [], ...patch });
const hints = (guests: Guest[], source: 'sidebar' | 'chip' | 'seat' | 'household' = 'sidebar', capacity = 8, seatIndex?: number) => computeDragTableHints(guests, [table('t', { capacity }), table('old')], 'a', { dragSource: source, moveHouseholdsTogether: true, hoverTarget: seatIndex === undefined ? null : { tableId: 't', seatIndex } });
test('drag hints: absent anchor/source and old table do not highlight', () => {
  assert.equal(computeDragTableHints([], [], null, { dragSource: null, moveHouseholdsTogether: true }).conflictTableIds.size, 0);
  assert.equal(hints([guest('a', { household: 'F', tableId: 'old' })]).householdTableIds.size, 0);
});
test('single move recognizes case-insensitive family, bidirectional conflicts take priority', () => {
  const a = guest('a', { household: ' Family ' }), b = guest('b', { household: 'family', tableId: 't' });
  assert.ok(hints([a, b], 'chip').householdTableIds.has('t'));
  b.avoidIds = ['a'];
  const result = hints([a, b], 'seat');
  assert.ok(result.conflictTableIds.has('t')); assert.equal(result.householdTableIds.size, 0);
});
test('seat hover swaps away conflict object without false warning', () => {
  const a = guest('a', { avoidIds: ['b'], tableId: 'old', seatIndex: 0 });
  const b = guest('b', { tableId: 't', seatIndex: 0 });
  assert.ok(hints([a, b], 'seat').conflictTableIds.has('t'));
  assert.equal(hints([a, b], 'seat', 8, 0).conflictTableIds.size, 0);
});
test('household previews share real movement and never show green when capacity fails', () => {
  const rows = [guest('a', { household: 'F' }), guest('b', { household: 'f' }), guest('c', { household: 'F', tableId: 't', locked: true })];
  for (const source of ['household', 'sidebar'] as const) {
    assert.ok(hints(rows, source).householdTableIds.has('t'));
    assert.equal(hints(rows, source, 2).householdTableIds.size, 0);
    rows[2].avoidIds = ['a'];
    assert.ok(hints(rows, source, 2).conflictTableIds.has('t'));
    rows[2].avoidIds = [];
  }
});
test('internal household conflict falls back to anchor only; strict household blocks green', () => {
  const rows = [guest('a', { household: 'F', avoidIds: ['b'] }), guest('b', { household: 'F' }), guest('c', { household: 'F', tableId: 't', locked: true })];
  assert.ok(hints(rows).householdTableIds.has('t'));
  assert.equal(hints(rows, 'household').householdTableIds.size, 0);
});
for (const pattern of ['grid', 'staggered', 'u-shape'] as const) for (const count of [0, 1, 3, 7, 12, 20, 60]) test(`${pattern}: ${count} mixed tables stay in bounds without collisions or tight aisles`, () => {
  const tables = Array.from({ length: count }, (_, i) => table(String(i), { shape: (['round', 'rectangle', 'head', 'pod'] as const)[i % 4] }));
  const result = arrangeTablesByPattern(tables, pattern);
  assert.equal(result.length, count);
  if (pattern === 'grid') assert.deepEqual(result, autoArrangeTables(tables));
  result.forEach((t, i) => { assert.ok(t.x >= 60 && t.x <= 940); assert.ok(t.y + getTableFootprintVirtual(t).height / 2 <= MAX_ROOM_HEIGHT); assert.ok(!result.slice(i + 1).some(b => tableFootprintsOverlap(t, b))); });
  assert.equal(findTightTablePairs(result, 660).length, 0);
});
for (const count of [7, 12]) test(`U-shape ${count} has two wings and a bottom`, () => {
  const result = arrangeTablesByPattern(Array.from({ length: count }, (_, i) => table(String(i), count === 7 && i === 0 ? { shape: 'head' } : {})), 'u-shape');
  const regular = result.filter(t => t.shape !== 'head');
  const bottom = Math.max(...regular.map(t => t.y));
  const upper = regular.filter(t => t.y < bottom), lower = regular.filter(t => t.y === bottom);
  assert.equal(new Set(upper.map(t => t.x)).size, 2); assert.ok(lower.length >= 2);
  assert.ok(upper.some(t => t.x === Math.min(...lower.map(t => t.x))));
  assert.ok(upper.some(t => t.x === Math.max(...lower.map(t => t.x))));
});
test('staggered full odd row shifts by half column', () => {
  const result = arrangeTablesByPattern(Array.from({ length: 7 }, (_, i) => table(String(i))), 'staggered');
  const ys = [...new Set(result.map(t => t.y))];
  const first = result.filter(t => t.y === ys[0]), second = result.filter(t => t.y === ys[1]);
  assert.equal(second[0].x - first[0].x, (first[1].x - first[0].x) / 2);
});
test('preset chair clearance at 1000px is zero', () => {
  for (const preset of SEATING_PRESETS) for (const locale of ['en', 'zh'] as const) assert.equal(findTightTablePairs(preset.build(locale).tables, 1000).length, 0, `${preset.id}/${locale}`);
});
test('round radial clearance strictly excludes 12.0px', () => {
  assert.equal(findTightTablePairs([table('a'), table('b', { x: 319.9 })]).length, 1);
  assert.equal(findTightTablePairs([table('a'), table('b', { x: 320 })]).length, 0);
});
test('rectangle clearance uses Euclidean corner distance', () => {
  const a = table('a', { shape: 'rectangle' }); const foot = getTableFootprintCss(a);
  const b = table('b', { shape: 'rectangle', x: a.x + foot.width - 16 + 7, y: a.y + foot.height - 16 + 9 });
  assert.equal(findTightTablePairs([a, b]).length, 1);
  b.y += 2; assert.equal(findTightTablePairs([a, b]).length, 0);
});
test('studio snapshots preserve explicit false and safe return paths', () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window'), oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) } });
  const location = { pathname: '/wedding-seating-chart', search: '?studio=1', hash: '' };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location } });
  try {
    savePendingReturn({ pathname: 'https://evil.example', reopenExport: true });
    assert.equal(peekPendingReturn()?.studioMode, true); assert.ok(!peekPendingReturn()?.pathname.includes('evil'));
    savePendingReturn({ pathname: '/', reopenExport: false, studioMode: false }); assert.equal(peekPendingReturn()?.studioMode, false);
    saveLocaleSwitchSnapshot({ targetPathname: '/zh' }); assert.equal(peekLocaleSwitchSnapshot()?.studioMode, true);
    saveLocaleSwitchSnapshot({ targetPathname: '/zh', studioMode: false }); assert.equal(peekLocaleSwitchSnapshot()?.studioMode, false);
    location.pathname = '/checkout-return'; savePendingReturn({ pathname: '/', reopenExport: true }); assert.equal(peekPendingReturn()?.studioMode, undefined);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (oldStorage) Object.defineProperty(globalThis, 'sessionStorage', oldStorage); else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});
test('Wave 3 copy has English keys and Chinese translations', () => {
  const keys: PlannerCopyKey[] = ['Full Screen', 'Exit Full Screen', 'Free A4 & CSV · Print Kit $9', '✓ Print Pass Active', 'Print Preview', 'Layout ▾', 'Grid', 'Staggered', 'U-Shape', 'Family here', 'Keep-apart', 'Tight aisle — leave room for chairs & service', 'Collapse guest list ([)', 'Expand guest list ([)', 'Unseated', 'Duplicate', 'Rotate', 'Delete', 'Arranged tables ({0}). ⌘Z to undo.'];
  for (const key of keys) { assert.equal(getPlannerCopy('en').t(key), key); assert.notEqual(getPlannerCopy('zh').t(key), key); }
});
test('full single target never lights green and household toggle uses single-person movement', () => {
  const rows = [guest('a', { household: 'F' }), guest('b', { household: 'F', tableId: 't', seatIndex: 0 })];
  assert.equal(hints(rows, 'chip', 1).householdTableIds.size, 0);
  const result = computeDragTableHints([...rows, guest('c', { household: 'F' })], [table('t', { capacity: 2 })], 'a', { dragSource: 'sidebar', moveHouseholdsTogether: false });
  assert.ok(result.householdTableIds.has('t'));
});
test('strict all-locked household retains anchor conflict guidance', () => {
  const result = hints([guest('a', { household: 'F', locked: true, tableId: 'old', avoidIds: ['b'] }), guest('b', { tableId: 't' })], 'household');
  assert.ok(result.conflictTableIds.has('t'));
});

test('strict household keeps unlocked family already at target in staying', () => {
  assert.ok(hints([guest('a', { household: 'F' }), guest('b', { household: 'F', tableId: 't' })], 'household').householdTableIds.has('t'));
});
test('strict household already seated at target does not highlight it', () => {
  const rows = [guest('a', { household: 'F', tableId: 't', seatIndex: 0 }), guest('b', { household: 'F', tableId: 't', seatIndex: 1 })];
  assert.equal(hints(rows, 'household').householdTableIds.has('t'), false);
});
for (const count of [7, 9, 11, 13]) test(`U-shape pure round ${count} has symmetric wings and no overflow`, () => {
  const result = arrangeTablesByPattern(Array.from({ length: count }, (_, i) => table(String(i))), 'u-shape');
  const bottomY = Math.max(...result.map(t => t.y));
  const bottom = result.filter(t => t.y === bottomY);
  assert.ok(bottom.length >= 2);
  const left = Math.min(...bottom.map(t => t.x)), right = Math.max(...bottom.map(t => t.x));
  const upper = result.filter(t => t.y < bottomY);
  assert.ok(upper.length > 0);
  assert.ok(upper.every(t => t.x === left || t.x === right));
  for (const y of new Set(upper.map(t => t.y))) assert.deepEqual(upper.filter(t => t.y === y).map(t => t.x).sort((a,b) => a-b), [left, right]);
});
for (const count of [6, 8, 10]) test(`staggered partial rows ${count} preserve alternating slots`, () => {
  const result = arrangeTablesByPattern(Array.from({ length: count }, (_, i) => table(String(i))), 'staggered');
  const ys = [...new Set(result.map(t => t.y))].sort((a,b) => a-b);
  for (let i = 1; i < ys.length; i++) {
    const previous = result.filter(t => t.y === ys[i-1]);
    assert.ok(result.filter(t => t.y === ys[i]).every(t => previous.every(p => p.x !== t.x)));
  }
});
for (const pattern of ['grid', 'staggered', 'u-shape'] as const) for (const allHead of [true, false]) test(`${pattern} vertical heads ${allHead} keep complete footprints inside room`, () => {
  const input = Array.from({ length: 12 }, (_, i) => table(String(i), { shape: allHead || i < 3 ? 'head' : 'round', orientation: 'vertical' }));
  for (const result of [autoArrangeTables(input), arrangeTablesByPattern(input, pattern)]) {
    result.forEach((t, i) => {
      const { width, height } = getTableFootprintVirtual(t);
      assert.ok(t.x - width / 2 >= 0 && t.x + width / 2 <= ROOM_WIDTH);
      assert.ok(t.y - height / 2 >= 0 && t.y + height / 2 <= MAX_ROOM_HEIGHT);
      assert.ok(result.slice(i+1).every(b => !tableFootprintsOverlap(t,b)));
    });
    assert.equal(findTightTablePairs(result, 660).length, 0);
  }
});
