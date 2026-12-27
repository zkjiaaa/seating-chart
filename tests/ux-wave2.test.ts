import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { encodeSeatFinderToken, decodeSeatFinderToken, truncateGraphemes, formatFinderTableTag } from '../src/lib/seat-finder';
import { SEATING_PRESETS } from '../src/lib/presets';
import { validateImportedPlan, tableFootprintsOverlap } from '../src/lib/seating-utils';
import { TABLE_SIZE_PRESETS } from '../src/lib/types';
import { UI_ZH } from '../src/lib/i18n/ui';
const read = (p: string) => readFileSync(p, 'utf8');
const token = (wire: unknown) => 'j.' + Buffer.from(JSON.stringify(wire)).toString('base64url');
const wire = () => ({ v: 2, t: '婚宴', s: '', r: [1000, 640], m: 0, tb: [['主桌', 500, 200, 8]], g: [['林晚', 0, 1]], lm: [['入口', 0, 0, 100, 40]] });
test('finder v1 omits landmarks and optional empty maps remain v1', async () => {
  const plan = SEATING_PRESETS[0].build();
  for (const options of [{ showTablemates: false }, { showTablemates: true, showLandmarks: false }, { showTablemates: false, showLandmarks: true }]) {
    const result = await encodeSeatFinderToken(options.showLandmarks ? { ...plan, landmarks: [] } : plan, options);
    assert.ok(result.ok);
    const decoded = await decodeSeatFinderToken(result.token);
    assert.ok(decoded.ok);
    assert.equal('landmarks' in decoded.data, false);
  }
});
test('finder v2 validates exact keys, labels, tuple bounds and sensitive extras', async () => {
  assert.ok((await decodeSeatFinderToken(token(wire()))).ok);
  const invalid = [
    { ...wire(), v: 3 }, { ...wire(), notes: 'private' }, { ...wire(), lm: [] },
    { ...wire(), lm: Array(13).fill(['入口', 0, 0, 100, 40]) },
    ...['', '   ', '中'.repeat(33)].map(lbl => ({ ...wire(), lm: [[lbl, 0, 0, 100, 40]] })),
    ...[[901, 0, 100, 40], [0, 601, 100, 40], [0, 0, 19, 40], [0, 0, 1001, 40], [0, 0, 100, 641], [0, -1, 100, 40], [0, 0, 100, 19]].map(row => ({ ...wire(), lm: [['入口', ...row]] })),
    { ...wire(), lm: [['入口', 0, 0, 100]] },
  ];
  const { lm: omitted, ...missing } = wire();
  assert.ok(omitted);
  invalid.push(missing as ReturnType<typeof wire>, { ...missing, notes: [] } as unknown as ReturnType<typeof wire>);
  for (const bad of invalid) assert.equal((await decodeSeatFinderToken(token(bad))).ok, false, JSON.stringify(bad));
  const { g: guests, ...v1 } = { ...wire(), v: 1 };
  assert.ok(guests);
  assert.equal((await decodeSeatFinderToken(token({ ...v1, lm: undefined, private: [] }))).ok, false);
});
test('v2 encoding clamps UTF-8 labels and rectangles and round trips', async () => {
  const plan = SEATING_PRESETS[0].build('zh');
  plan.landmarks = [{ ...plan.landmarks[0], label: '舞台👩‍👩‍👧‍👦'.repeat(12), x: -40, y: -20, width: 4000, height: 4000 }];
  const result = await encodeSeatFinderToken(plan, { showTablemates: true, showLandmarks: true, locale: 'zh' });
  assert.ok(result.ok);
  const decoded = await decodeSeatFinderToken(result.token);
  assert.ok(decoded.ok);
  const lm = decoded.data.landmarks![0];
  assert.ok(lm.label.length <= 32);
  assert.equal(lm.x, 0); assert.equal(lm.y, 0);
  assert.equal(lm.width, 1000); assert.equal(lm.height, decoded.data.roomHeight);
});
test('graphemes remain intact with and without Segmenter', () => {
  const original = Intl.Segmenter;
  try {
    for (const fallback of [false, true]) {
      if (fallback) Object.defineProperty(Intl, 'Segmenter', { configurable: true, writable: true, value: undefined });
      for (const unit of ['👩‍👩‍👧‍👦', 'e\u0301', '🇨🇳', '👍🏽']) {
        assert.equal(truncateGraphemes(unit + 'x', unit.length - 1), '');
        assert.equal(truncateGraphemes(unit + 'x', unit.length), unit);
      }
    }
  } finally { Object.defineProperty(Intl, 'Segmenter', { configurable: true, writable: true, value: original }); }
});
test('short table tags favor explicit table numbers and whole emoji', () => {
  for (const [name, expected] of [['Table 10','10'], ['Zone 2 Table 10','10'], ['VIP Table 1','1'], ['3 号桌','3'], ['主桌','主桌'], ['Sweetheart Table','H'], ['Table 3 / 4','3'], ['A','A'], ['','3'], ['👩‍👩‍👧‍👦','👩‍👩‍👧‍👦']]) assert.equal(formatFinderTableTag(name, 2), expected);
});
for (const preset of SEATING_PRESETS) test(`${preset.id} Chinese starter is valid and collision free`, () => {
  const plan = preset.build('zh');
  assert.equal(plan.room.unit, 'm'); assert.ok(plan.room.width >= 10 && plan.room.depth >= 10);
  const restored = validateImportedPlan(JSON.parse(JSON.stringify(plan)));
  assert.ok(restored);
  assert.deepEqual({ ...restored, updatedAt: plan.updatedAt }, plan);
  assert.equal(new Set([...plan.tables, ...plan.guests, ...plan.landmarks].map(x => x.id)).size, plan.tables.length + plan.guests.length + plan.landmarks.length);
  for (const [i, t] of plan.tables.entries()) {
    assert.ok(TABLE_SIZE_PRESETS[t.shape].includes(t.sizeLabel));
    for (const other of plan.tables.slice(i + 1)) assert.equal(tableFootprintsOverlap(t, other), false, `${t.name} / ${other.name}`);
  }
  for (const g of plan.guests) {
    for (const id of g.avoidIds) assert.ok(plan.guests.find(other => other.id === id)?.avoidIds.includes(g.id));
    if (g.seatIndex !== null) assert.ok(g.seatIndex < plan.tables.find(t => t.id === g.tableId)!.capacity);
  }
});
test('localization, privacy and workspace persistence contracts', () => {
  const modal = read('src/components/ExportStudioModal.tsx');
  assert.match(modal, /initialExportOptions\?\.paperSize \?\? \(locale === "zh" \? "a4" : "letter"\)/);
  assert.match(modal, /setTheme\("slate"\);\s*setPaperSize\(locale === "zh" \? "a4" : "letter"\)/);
  assert.match(modal, /landmarkPref.epoch === workspaceEpoch/);
  const planner = read('src/components/SeatingPlanner.tsx');
  assert.equal(planner.match(/lastLocalWrite.current = draft.plan/g)?.length, 2);
  assert.match(planner, /planOriginRef.current === "local" && storageWarning && !window.confirm/);
  assert.match(planner, /<QrCode/); assert.match(planner, /copy.t\("QR Finder"\)/);
  const privacy = read('src/components/PrivacyPageContent.tsx');
  assert.match(privacy, /自定义区域名称/); assert.match(privacy, /Review custom area labels/);
  for (const file of ['SeatFinderClient', 'GuestSeatFinderPanel']) {
    for (const match of read(`src/components/${file}.tsx`).matchAll(/translate\(locale, "([^"]+)"\)/g)) {
      const key = JSON.parse(`"${match[1]}"`) as string;
      assert.ok(UI_ZH[key], key); assert.notEqual(UI_ZH[key], key);
    }
  }
  for (const file of readdirSync('src/lib/i18n').filter(f => f.endsWith('.ts'))) assert.doesNotMatch(read(`src/lib/i18n/${file}`), /&(?:amp|quot|nbsp|lt|gt);/);
});

test('imported landmark labels survive finder round trip without dangling surrogates', async () => {
  const plan = SEATING_PRESETS[0].build();
  plan.landmarks[0].label = 'A'.repeat(31) + '😀';
  const imported = validateImportedPlan(plan);
  assert.ok(imported);
  assert.equal(imported.landmarks[0].label, 'A'.repeat(31));
  const encoded = await encodeSeatFinderToken(imported, { showTablemates: false, showLandmarks: true });
  assert.ok(encoded.ok);
  const decoded = await decodeSeatFinderToken(encoded.token);
  assert.ok(decoded.ok);
  for (const label of [imported.landmarks[0].label, decoded.data.landmarks![0].label]) {
    assert.doesNotMatch(label, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u);
  }
  assert.match(read('src/components/SeatingPlanner.tsx'), /label: truncateGraphemes\(e.target.value, 32\)/);
});

test('Chinese starters keep corporate, classroom and wedding vocabulary distinct', () => {
  for (const preset of SEATING_PRESETS) {
    const plan = preset.build('zh');
    const text = JSON.stringify(plan);
    if (preset.id === 'banquet-gala') {
      assert.doesNotMatch(text, /新娘|新郎|新人|婚宴|亲友来宾/);
      for (const term of ['主旨演讲嘉宾', '董事会主席', '贵宾', '赞助商', '主舞台与讲台', '接待水吧']) assert.ok(text.includes(term), term);
    } else if (preset.id.startsWith('classroom')) {
      assert.doesNotMatch(text, /宴会厅|新娘|新郎|婚宴/);
      assert.match(text, /黑板与讲台/);
      if (preset.id === 'classroom-pods') assert.match(text, /教室门/);
      for (const guest of plan.guests) assert.match(guest.group, /^第 [1-4] 组$/);
    } else {
      assert.match(text, /新人亲友/);
      assert.match(text, /主桌/);
    }
  }
});

test('all localization sources contain no HTML entities and conditional map strings translate', () => {
  for (const file of readdirSync('src/lib/i18n').filter(f => f.endsWith('.ts'))) {
    assert.doesNotMatch(read(`src/lib/i18n/${file}`), /&(?:[a-z][a-z0-9]*|#\d+|#x[\da-f]+);/i, file);
  }
  const finder = read('src/components/SeatFinderClient.tsx');
  const conditionalKeys = [...finder.matchAll(/translate\(locale, landmarks.length \? "([^"]+)" : "([^"]+)"\)/g)].flatMap(m => [m[1], m[2]]);
  assert.equal(conditionalKeys.length, 4);
  for (const key of conditionalKeys) {
    assert.ok(UI_ZH[key], key);
    assert.notEqual(UI_ZH[key], key);
  }
});

test('workspace replacement contracts preserve preview edits and reset JSON imports', () => {
  const planner = read('src/components/SeatingPlanner.tsx');
  assert.match(planner, /options\?\.replaceWorkspace !== false && next !== sharedPreviewRef.current/);
  assert.match(planner, /if \(sharedPreviewRef.current\) return showPreview\(plan, \{ replaceWorkspace: false \}\)/);
  assert.match(planner, /setWorkspaceEpoch\(epoch => epoch \+ 1\);\s*applySnapshot\(\{ plan: parsed,/);
  const modal = read('src/components/ExportStudioModal.tsx');
  assert.match(modal, /show: initialExportOptions\?\.showLandmarks \?\? true/);
  assert.equal(modal.match(/exportOptions=\{\{ kind, theme, sortMode, paperSize, showServerCue, showLandmarks \}\}/g)?.length, 2);
});

import { peekPendingReturn } from '../src/lib/auth-client';
test('pending export return accepts false landmark choice and rejects non-booleans', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  let stored: string | null = null;
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: () => stored, removeItem: () => { stored = null; },
  } });
  try {
    for (const choice of [undefined, true, false, 'false', 0, null, {}]) {
      stored = JSON.stringify({ pathname: '/', savedAt: Date.now(), exportOptions: {
        kind: 'poster', theme: 'slate', paperSize: 'letter', sortMode: 'alphabetical', showServerCue: false, showLandmarks: choice,
      } });
      const pending = peekPendingReturn();
      assert.ok(pending);
      if (choice === undefined || typeof choice === 'boolean') {
        assert.ok(pending.exportOptions);
        assert.equal(pending.exportOptions.showLandmarks, choice);
      } else assert.equal(pending.exportOptions, undefined);
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});


test('async export restoration preserves false landmarks across workspace epochs', () => {
  const modal = read('src/components/ExportStudioModal.tsx');
  const start = modal.indexOf('  if (appliedInitialOptions !== initialExportOptions) {');
  const restore = modal.slice(start, modal.indexOf('  const [placeCardMode', start));
  assert.ok(modal.indexOf('const [landmarkPref, setLandmarkPref]') < start);
  assert.match(restore, /if \(initialExportOptions\) \{[\s\S]*if \(typeof initialExportOptions.showLandmarks === "boolean"\) \{\s*setLandmarkPref\(\{ epoch: workspaceEpoch, show: initialExportOptions.showLandmarks \}\);/);
  const resolution = modal.slice(modal.indexOf('  const appliedNow ='), modal.indexOf('  const setShowLandmarks ='));
  const render = new Function('initialExportOptions', 'appliedInitialOptions', 'landmarkPref', 'workspaceEpoch', `
    const updates = [];
    const setLandmarkPref = value => updates.push(value);
    const setAppliedInitialOptions = () => {};
    const setKind = () => {}, setTheme = setKind, setSortMode = setKind, setPaperSize = setKind, setShowServerCue = setKind;
    const locale = "zh";
    ${restore}
    ${resolution.replace(/showLandmarks!/g, 'showLandmarks')}
    return { updates, showLandmarks };
  `);
  for (const previousEpoch of [1, 2]) {
    const result = render({ showLandmarks: false }, undefined, { epoch: previousEpoch, show: true }, 2);
    assert.equal(result.showLandmarks, false);
    assert.ok(result.updates.length > 0);
    for (const update of result.updates) assert.deepEqual(update, { epoch: 2, show: false });
  }
  assert.deepEqual(render(undefined, undefined, { epoch: 1, show: false }, 2), {
    updates: [{ epoch: 2, show: true }], showLandmarks: true,
  });
});
