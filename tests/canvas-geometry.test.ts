import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/lib/canvas-geometry';
import type { SeatingTable } from '../src/lib/types';
const t: SeatingTable = { id: 't', name: 'T', shape: 'head', capacity: 5, x: 300, y: 300, orientation: 'vertical', sizeLabel: '8ft Head' };
test('legacy vertical indices stay top to bottom on left and explicit rotation wins', () => { const chairs = g.computeChairLayouts(t); assert.ok(chairs[0].worldX < t.x); assert.ok(chairs[0].worldY < chairs[4].worldY); assert.equal(chairs.length, 5); for (const shape of ['round', 'rectangle', 'head', 'pod'] as const)
    for (const capacity of [5, 6])
        assert.equal(g.computeChairLayouts({ ...t, shape, capacity, rotation: 45 }).length, capacity); });
test('physical sizes and clearance remain independent of visual clamp', () => { assert.deepEqual(g.getTablePhysicalSizeFt({ ...t, shape: 'round', sizeLabel: '48" Round' }), { width: 4, height: 4 }); const a = { ...t, rotation: 45 }, b = { ...t, id: 'b', x: 800, rotation: 0 }; const ft = g.computePhysicalAisleClearance(a, b, { width: 40, depth: 80, unit: 'ft' }), m = g.computePhysicalAisleClearance(a, b, { width: 12.192, depth: 24.384, unit: 'm' }); assert.ok(Math.abs(ft.distance * .3048 - m.distance) < 1e-7); assert.equal(ft.tight, m.tight); assert.ok(g.rectIntersectsTable({ x: 290, y: 290, width: 20, height: 20 }, a)); });
test('alignment distribution and snap respect persistence limits', () => { const items = [t, { ...t, id: 'b', x: 600, y: 700 }, { ...t, id: 'c', x: 900, y: 900 }]; assert.equal(g.alignCanvasItems(items, 'center')[0].x, g.alignCanvasItems(items, 'center')[2].x); assert.ok(g.distributeCanvasItems(items, 'horizontal').every(t => t.x >= 85 && t.x <= 915)); assert.equal(g.computeSmartAlignmentSnap('a', 599, 702, items).x, 600); });
