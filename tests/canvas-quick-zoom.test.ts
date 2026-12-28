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
test('real viewport owns native non-passive wheel listener and pointer cancellation',()=>{
 const canvas=readFileSync('src/components/canvas/FloorPlanCanvas.tsx','utf8');
 assert.match(canvas,/addEventListener\('wheel',\s*wheel,\s*\{\s*passive:\s*false\s*\}\)/);
 assert.match(canvas,/onPointerCancel=/);assert.match(canvas,/onLostPointerCapture=/);
 assert.doesNotMatch(source,/canvasScrollRef|roomRef|zoomAnchorRef|handleZoomWheel|handleZoomTouch/);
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

test('actual canvas zoom preserves anchor and clamps manual zoom', async () => {
 const {zoomCameraAtPoint,screenToWorld}=await import('../src/lib/canvas-camera');
 const camera={panX:10,panY:20,zoom:.6};
 const anchor=screenToWorld(camera,200,300);
 for(const zoom of [.25,1,2.5]){const actual=screenToWorld(zoomCameraAtPoint(camera,zoom,200,300),200,300);assert.ok(Math.abs(actual.x-anchor.x)<1e-9);assert.ok(Math.abs(actual.y-anchor.y)<1e-9);}
});

test('pinch preemption cancels transaction ownership before guest drop',async()=>{
 const {beginGesture,preemptForPinch}=await import('../src/lib/canvas-interaction');
 const guest=beginGesture({mode:'idle',pointerIds:[],sessionId:'a',cancelled:false},'dragging-guest',[1],'a');
 const pinch=preemptForPinch(guest,[1,2]);assert.equal(pinch.mode,'pinching');assert.deepEqual(pinch.pointerIds,[1,2]);assert.equal(pinch.preDragSnapshot,undefined);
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
