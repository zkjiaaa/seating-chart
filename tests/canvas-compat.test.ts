import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateImportedPlan } from '../src/lib/seating-utils';
import { getEffectiveTableRotation, writeTableRotation } from '../src/lib/canvas-geometry';
import type { SeatingTable } from '../src/lib/types';
const t: SeatingTable = { id: 't', name: 'T', shape: 'head', capacity: 5, x: 85, y: 7920, orientation: 'vertical', sizeLabel: '8ft Head' };
test('rotation compatibility and import preserve explicit zero and legal boundaries', () => {
    for (const rotation of [undefined, 0, 45, 90, 270, 359, NaN, Infinity, -1, 360]) {
        const result = validateImportedPlan({ version: 2, tables: [{ ...t, rotation }], guests: [], landmarks: [] });
        assert.ok(result);
        assert.equal(result.tables[0].rotation, rotation !== undefined && Number.isFinite(rotation) && rotation >= 0 && rotation < 360 ? rotation : undefined);
        assert.equal(result.tables[0].x, 85);
        assert.equal(result.tables[0].y, 7920);
    }
    assert.equal(getEffectiveTableRotation(t), 270);
    assert.equal(getEffectiveTableRotation({ ...t, rotation: 0 }), 0);
    assert.equal(writeTableRotation(t, -90).rotation, 270);
    assert.equal(writeTableRotation(t, 360).orientation, 'horizontal');
});
