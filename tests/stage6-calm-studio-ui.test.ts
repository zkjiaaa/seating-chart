import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const read = (path: string) => readFileSync(path, 'utf8');
const planner = read('src/components/SeatingPlanner.tsx');
const modal = read('src/components/ExportStudioModal.tsx');
test('semantic palette preserves the existing print contract', () => {
  const css = read('src/app/globals.css');
  for (const [name, value] of Object.entries({ surface: '#ffffff', canvas: '#fcfbf9', brand: '#233d32', 'brand-mid': '#3d5a4c', 'brand-soft': '#eaf2ee', muted: '#57534e', line: '#e7e5e4', 'focus-ring': '#3d5a4c' })) assert.ok(css.includes(`--${name}: ${value};`));
  const baseline = execFileSync('git', ['show', 'HEAD:src/app/globals.css'], { encoding: 'utf8' });
  assert.equal(css.slice(css.indexOf('@media print')), baseline.slice(baseline.indexOf('@media print')));
  assert.doesNotMatch(css, /(?:^|\n)button\s*\{/);
});
test('navigation preserves header root and both account surfaces', () => {
  const nav = read('src/components/Navbar.tsx');
  assert.match(nav, /return \(\s*<header/);
  assert.equal(nav.match(/<Account \/>/g)?.length, 2);
  assert.match(nav, /aria-current=.*"page"/);
  assert.match(nav, /aria-controls="mobile-navigation"/);
  assert.match(nav, /Templates &amp; Guides/);
  for (const event of ['pointerdown', 'keydown']) assert.ok(nav.includes(`addEventListener("${event}"`));
});
test('export preview has compact readiness, tabs and alert footer', () => {
  assert.match(modal, /max-h-\[92dvh\]/);
  assert.match(modal, /<summary className="[^"]*h-11[^\n]*Pre-Print Readiness/);
  assert.match(modal, /max-h-\[22dvh\]/);
  assert.match(modal, /role="tablist"/);
  assert.match(modal, /role="tabpanel"/);
  assert.match(modal, /sticky bottom-0/);
  assert.match(modal, /role="alert"/);
  assert.doesNotMatch(modal, /68vh/);
  assert.equal(modal.match(/<input\s+type="checkbox"\s+checked=\{showServerCue\}\s+disabled=\{exportLocked\}/g)?.length, 2);
});
test('Finder focuses only fine-pointer desktop after mount', () => {
  const finder = read('src/components/SeatFinderClient.tsx');
  assert.doesNotMatch(finder, /autoFocus/);
  assert.match(finder, /window.matchMedia\("\(pointer: fine\)"\).matches && window.innerWidth >= 640/);
  assert.match(finder, /py-6 sm:py-12/);
});
test('canvas shortcuts require exact node identity and explicit inspector selection', () => {
  assert.match(planner, /\[inspectorTarget, setInspectorTarget\].*null\);/);
  assert.match(planner, /defaultAssignTableId = selectedTableId \?\? activePlan.tables\[0\]/);
  for (const kind of ['table', 'landmark']) assert.ok(planner.includes(`data-canvas-kind="${kind}"`));
  assert.match(planner, /focused.dataset.canvasKind !== kind \|\| focused.dataset.canvasId !== id/);
  assert.doesNotMatch(planner, /activeElement\s*===?\s*document.body|activeElement\s*!==?\s*document.body/);
  assert.match(planner, /effectiveZoom >= 0.75 && getMinSeatDotSpacing/);
  assert.match(planner, /draggable=\{false\} className="pointer-events-none/);
  assert.match(planner, /userSetZoomRef.current = true/);
  assert.match(planner, /const topmostModal = exportOpen/);
  assert.match(planner, /previous.isConnected/);
  assert.equal(planner.match(/ref=\{csvInputRef\}/g)?.length, 1);
});

test('view switches never submit the guest form', () => {
  assert.match(planner, /<button type="button" key=\{view\}/);
});
test('deleting inspector targets clears selection and replacement validates targets', () => {
  assert.match(planner, /if \(selectedTableId === tableId\) clearInspector\(\)/);
  assert.match(planner, /if \(selectedLandmarkId === landmarkId\) clearInspector\(\)/);
  assert.match(planner, /inspectorTarget.kind === "table"[\s\S]*?activePlan.tables.some[\s\S]*?activePlan.landmarks.some[\s\S]*?clearInspector\(\)/);
  assert.doesNotMatch(planner, /if \(!selectedTable\) setSelectedTableId/);
});
test('Finder has its own scroll container at every breakpoint', () => {
  assert.match(modal, /finderTab \? <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain"><GuestSeatFinderPanel/);
});


test('R2 modal focus ignores file inputs and returns through persistent controls', () => {
  assert.match(planner, /target === csvInputRef.current \|\| target.matches\('input\[type="file"\]'\)/);
  assert.match(planner, /previous.isConnected[\s\S]*?\? previous : moreMenuTriggerRef.current/);
  assert.match(planner, /ref=\{moreMenuTriggerRef\}/);
  assert.match(planner, /modalTriggerRef.current = sourceMenu\?\.querySelector\('summary'\) \?\? trigger/);
});

test('R2 mobile More retains charts, focus and sample import without new header rows', () => {
  const more = planner.slice(planner.indexOf('{moreMenuOpen && ('), planner.indexOf('aria-label="Switch seating preset"'));
  assert.match(more, /className="grid gap-1 sm:hidden"/);
  assert.match(more, /userId && <details[\s\S]*?My Charts/);
  assert.match(more, /switchChart\(\(\) => openChart\(row.id\)\)/);
  assert.match(more, /studioMode \? "Exit Focus" : "Focus Mode"/);
  assert.match(more, /isSampleMode[\s\S]*?Start Blank or Import CSV/);
  assert.match(more, /csvInputRef.current\?\.click\(\)/);
  assert.match(planner, /studioMode \? <button[^>]*onClick=\{\(\) => setStudioMode\(false\)\}>Exit Focus/);
  assert.doesNotMatch(planner, /max-sm:row-start-3/);
});

test('R2 desktop toolbar exposes Area and Names while mobile keeps them in Room', () => {
  const toolbar = planner.slice(planner.indexOf('{/* Floorplan Sub-Toolbar */}'));
  const room = toolbar.indexOf('<details ref={roomMenuRef}');
  assert.match(toolbar.slice(0, room), /hidden sm:inline-flex h-8[\s\S]*?\+ Area/);
  assert.match(toolbar.slice(0, room), /studioButton \+ " hidden sm:inline-flex"[\s\S]*?>Names<\/button>/);
  assert.match(toolbar.slice(room), /sm:hidden h-8[\s\S]*?\+ Area/);
  assert.match(toolbar.slice(room), /studioButton \+ " sm:hidden"[\s\S]*?>Names<\/button>/);
  assert.match(toolbar, /right-0 sm:left-0 sm:right-auto[^>]*>Zoom ≥75% for names/);
});

test('R2 Escape closes dialogs before background details and import closes its source', () => {
  const escape = planner.slice(planner.indexOf('if (e.key === "Escape")'), planner.indexOf('if (editingLocked ||'));
  const details = escape.indexOf('[importMenuRef, roomMenuRef, filterMenuRef]');
  for (const state of ['exportOpen', 'confirmState', 'csvPreviewState', 'editingGuestId', 'bulkOpen']) {
    assert.ok(escape.indexOf(state) >= 0 && escape.indexOf(state) < details, state);
  }
  const imports = planner.slice(planner.indexOf('<details ref={importMenuRef}'), planner.indexOf('{/* Search + Filters */}'));
  assert.match(imports, /importMenuRef.current.open = false; csvInputRef.current\?\.click\(\)/);
  assert.match(imports, /importMenuRef.current.open = false; setBulkReplace\(isSampleMode\); setBulkOpen\(true\)/);
});

test('R2 quick filter always represents advanced active values', () => {
  const quick = planner.slice(planner.indexOf('<select aria-label="Guest filter"'), planner.indexOf('<details ref={filterMenuRef}'));
  for (const filter of ['seated', 'split', 'conflicts']) {
    assert.ok(quick.includes(`guestFilter === "${filter}" && <option value="${filter}">`));
  }
});


test('R3-P1-01 mobile focus and auto-seat share one non-wrapping flex cell', () => {
  const actions = planner.slice(planner.indexOf('{/* Primary Action Bar */}'), planner.indexOf('<div ref={moreRef}'));
  const group = actions.slice(actions.indexOf('<div className="flex items-center gap-1.5 min-w-0'));
  assert.match(group, /max-sm:row-start-2 max-sm:col-start-1 sm:contents/);
  assert.match(group, /studioMode \? <button className="shrink-0 whitespace-nowrap[^\n]*>Exit Focus/);
  assert.match(group, /onClick=\{handleAutoSeatUnseated\}/);
  assert.equal(group.match(/max-sm:row-start-2/g)?.length, 1);
  assert.equal(group.match(/max-sm:col-start-1/g)?.length, 1);
  assert.doesNotMatch(group, /justify-self-(?:start|end)|flex-wrap/);
  assert.match(group, /shrink-0 whitespace-nowrap max-sm:px-2 max-sm:text-\[10px\] max-sm:gap-1/);
  assert.match(group, /Sparkles className="h-3.5 w-3.5 max-\[400px\]:hidden"/);
  assert.match(group, /Auto-Seat[\s\S]*?<\/button>\s*<\/div>\s*$/);
});
