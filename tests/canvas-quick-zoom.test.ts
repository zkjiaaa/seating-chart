import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clampCanvasZoom, stepCanvasZoom, computeAnchoredScroll } from '../src/lib/seating-utils';

test('zoom clamps and rounds smooth values and steps from fit or intermediate values', () => {
  assert.equal(clampCanvasZoom(-1), 0.4);
  assert.equal(clampCanvasZoom(3), 2);
  assert.equal(clampCanvasZoom(0.83149), 0.831);
  assert.equal(stepCanvasZoom('fit', 1, 0.68), 0.83);
  assert.equal(stepCanvasZoom('fit', -1, 0.68), 0.53);
  assert.equal(stepCanvasZoom(0.83, 1), 0.98);
  assert.equal(stepCanvasZoom(0.83, -1), 0.68);
  let zoom = 0.4;
  for (let i = 0; i < 20; i++) zoom = stepCanvasZoom(zoom, 1);
  assert.equal(zoom, 2);
  for (let i = 0; i < 20; i++) zoom = stepCanvasZoom(zoom, -1);
  assert.equal(zoom, 0.4);
});

test('anchored scroll preserves cursor and center points in both directions', () => {
  for (const size of [500, 1000, 1500]) {
    const scroll = computeAnchoredScroll(0.6, size, 20, 200, 100, 2000);
    assert.equal(20 - (scroll - 100) + 0.6 * size, 200);
  }
  assert.equal(computeAnchoredScroll(0.5, 1000, 0, 250, 0, 750), 250);
  assert.equal(computeAnchoredScroll(0, 500, 0, 250, 0, 100), 0);
  assert.equal(computeAnchoredScroll(1, 2000, 0, 100, 0, 500), 500);
  assert.equal(computeAnchoredScroll(1, 200, 0, 100, 0, -10), 0);
});

const source = readFileSync('src/components/SeatingPlanner.tsx', 'utf8');
test('native gestures preserve normal wheel scrolling and register touch cleanup', () => {
  assert.match(source, /if \(!\(e.ctrlKey \|\| e.metaKey\)/);
  assert.match(source, /addEventListener\("wheel", wheel, \{ passive: false \}\)/);
  assert.match(source, /e.touches.length !== 2/);
  assert.match(source, /Math.hypot\(a.clientX - b.clientX/);
  for (const name of ['touchstart', 'touchmove']) assert.ok(source.includes(`addEventListener("${name}", touch, { passive: false })`));
  for (const name of ['touchend', 'touchcancel']) assert.ok(source.includes(`addEventListener("${name}", touch)`));
  assert.match(source, /\[effectiveZoom, unscaledW, unscaledH\]/);
  assert.doesNotMatch(source, /const scaled =|width: scaled/);
});
test('keyboard zoom precedes interactive guards but excludes text inputs and all toolbar zoom controls have explicit types', () => {
  const guard = source.indexOf('if (isInteractiveTarget(e.target)) return;');
  const shortcuts = source.indexOf('if (key === "="');
  assert.ok(shortcuts < guard);
  const zoomGuard = source.lastIndexOf('if (floorZoomAvailable()', shortcuts);
  assert.match(source.slice(zoomGuard, shortcuts), /!\(e.target instanceof HTMLElement &&\s*\(e.target.isContentEditable \|\| e.target.closest\("input,textarea,select"\)\)\)/);
  assert.ok(source.indexOf('changeCanvasZoom("fit"); return;', shortcuts) < guard);
  for (const key of ['+', '-', '_', '0']) assert.ok(source.slice(shortcuts).includes(`key === "${key}"`));
  assert.match(source, /!command && e.shiftKey && \(e.code === "Digit1" \|\| e.key === "!"\)/);
  for (const title of ['Fit floor plan (Shift+1)', 'Zoom out (-)', 'Reset zoom to 100% (0)', 'Zoom in (+)']) {
    assert.ok(source.includes(`title={copy.t("${title}")}`));
    const button = source.slice(0, source.indexOf(`title={copy.t("${title}")}`)).split('<button').at(-1)!;
    assert.ok(button.includes('type="button"'));
  }
});

test('no-op zoom returns before capturing an anchor or updating zoom state', () => {
  const zoom = source.slice(source.indexOf('function changeCanvasZoom('), source.indexOf('  useLayoutEffect(() => {', source.indexOf('function changeCanvasZoom(')));
  assert.match(zoom, /const nextNumeric = next === "fit"[\s\S]*clampCanvasZoom\(next\)/);
  const noOp = zoom.indexOf('if (next === "fit" ? zoomMode === "fit"');
  const earlyReturn = zoom.indexOf('return;', noOp);
  assert.ok(noOp >= 0 && earlyReturn > noOp);
  assert.match(zoom.slice(noOp, earlyReturn), /zoomMode !== "fit" && Math.abs\(nextNumeric - zoomValueRef.current\) < 0.0005/);
  for (const mutation of ['zoomAnchorRef.current =', 'setZoomMode(']) assert.ok(earlyReturn < zoom.indexOf(mutation));
});

test('gestures block active drags and cancel pointer dragging before pinch availability checks', () => {
  const available = source.slice(source.indexOf('const floorZoomAvailable ='), source.indexOf('const handleZoomWheel ='));
  assert.match(available, /!\(dragTableRef.current \|\| dragLandmarkRef.current \|\| draggedGuestRef.current\)/);
  const touch = source.slice(source.indexOf('const handleZoomTouch ='), source.indexOf('  useEffect(() => {', source.indexOf('const handleZoomTouch =')));
  assert.match(touch, /if \(e.touches.length === 2 && \(dragTableRef.current \|\| dragLandmarkRef.current\)\) \{\s*dragTableRef.current = null;\s*dragLandmarkRef.current = null;\s*clearPointerDrag\(\);/);
  assert.ok(touch.indexOf('clearPointerDrag();') < touch.indexOf('!floorZoomAvailable()'));
  assert.match(touch, /if \(!pinchRef.current\) \{\s*pinchRef.current = \{ distance: Math.max\(1, distance\), zoom: zoomValueRef.current \};\s*return;\s*\}/);
  assert.match(touch, /if \(Math.abs\(distance - pinchRef.current\.distance\) < 2\) return;/);
  assert.ok(touch.indexOf('return;', touch.indexOf('if (!pinchRef.current)')) < touch.indexOf('changeCanvasZoom('));
});

test('mobile toolbar keeps both flex rows unwrapped with compact zoom buttons', () => {
  const toolbar = source.slice(source.indexOf('{/* Floorplan Sub-Toolbar */}'), source.indexOf('{/* Room Dimensions + Stage View Switch */}'));
  assert.equal((toolbar.match(/max-sm:flex-nowrap/g) ?? []).length, 2);
  for (const title of ['Fit floor plan (Shift+1)', 'Zoom out (-)', 'Reset zoom to 100% (0)', 'Zoom in (+)']) {
    assert.ok(source.includes(`title={copy.t("${title}")}`));
    const button = source.slice(source.indexOf(`title={copy.t("${title}")}`)).split('</button>')[0];
    assert.ok(button.includes('px-1.5 sm:px-2'));
  }
});
