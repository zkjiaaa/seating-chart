import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  parseImageHeaderDimensions, validateFloorplanImageMeta, computeRoomDepthForAspect, computeContainRect,
  MAX_FLOORPLAN_FILE_BYTES, MAX_FLOORPLAN_DIM, MAX_FLOORPLAN_PIXELS,
} from "@/lib/seating-utils";

function png(w: number, h: number) {
  const b = new Uint8Array(24);
  b.set([137, 80, 78, 71, 13, 10, 26, 10]); b.set(Buffer.from("IHDR"), 12);
  const v = new DataView(b.buffer); v.setUint32(16, w); v.setUint32(20, h); return b;
}
function webp(kind: string) {
  const b = new Uint8Array(30); b.set(Buffer.from("RIFF")); b.set(Buffer.from("WEBP"), 8);
  b.set(Buffer.from(kind), 12); new DataView(b.buffer).setUint32(16, 10, true); return b;
}
test("PNG and JPEG headers, including progressive and intervening markers", () => {
  assert.deepEqual(parseImageHeaderDimensions(png(1200, 800)), { width: 1200, height: 800 });
  for (const marker of [0xc0, 0xc2]) {
    const b = Uint8Array.from([255,216,255,224,0,4,0,0,255,marker,0,8,8,3,32,4,176,3]);
    assert.deepEqual(parseImageHeaderDimensions(b), { width: 1200, height: 800 });
    assert.equal(parseImageHeaderDimensions(b.slice(0, -1)), null);
  }
});
test("JPEG dimensions after more than 65536 bytes of APP1 metadata", () => {
  // Each APP1 segment stays within JPEG's 16-bit length limit.
  const app1 = new Uint8Array(40004);
  app1.set([255, 225, 156, 66]); // length = 40002 (length bytes + payload)
  const jpeg = Buffer.concat([
    Buffer.from([255, 216]), app1, app1,
    Buffer.from([255, 192, 0, 11, 8, 3, 32, 4, 176, 1, 1, 17, 0, 255, 217]),
  ]);
  assert.equal(parseImageHeaderDimensions(jpeg.subarray(0, 65536)), null);
  assert.deepEqual(parseImageHeaderDimensions(jpeg.subarray(0, Math.min(jpeg.length, 1024 * 1024))), { width: 1200, height: 800 });
});
test("WebP lossy, lossless and extended dimensions", () => {
  const lossy = webp("VP8 "); lossy.set([157,1,42],23);
  new DataView(lossy.buffer).setUint16(26,1200,true); new DataView(lossy.buffer).setUint16(28,800,true);
  const lossless = webp("VP8L"); lossless[20] = 47;
  new DataView(lossless.buffer).setUint32(21,1199 | (799 << 14),true);
  const extended = webp("VP8X"); extended.set([175,4,0,31,3,0],24);
  for (const b of [lossy,lossless,extended]) assert.deepEqual(parseImageHeaderDimensions(b), { width:1200,height:800 });
  for (const b of [lossy,lossless,extended]) assert.equal(parseImageHeaderDimensions(b.slice(0,24)),null);
});
test("malformed, unknown and truncated headers fail safely", () => {
  for (const b of [new Uint8Array(), Uint8Array.of(255), Uint8Array.of(255,216,255), Uint8Array.of(255,216,255,224,0,1), png(1,1).slice(0,23), webp("ABCD")]) {
    assert.equal(parseImageHeaderDimensions(b), null);
  }
  const p = png(1,1); p[0] = 0; assert.equal(parseImageHeaderDimensions(p),null);
  const sub = new Uint8Array(32); sub.set(png(4,5),4);
  assert.deepEqual(parseImageHeaderDimensions(sub.subarray(4,28)),{width:4,height:5});
});
test("metadata bounds are inclusive and reject invalid dimensions and file types", () => {
  for (const mime of ["image/png","image/jpeg","image/webp"]) assert.deepEqual(validateFloorplanImageMeta(mime,MAX_FLOORPLAN_FILE_BYTES,5000,5000),{ok:true});
  assert.equal(MAX_FLOORPLAN_DIM,8000); assert.equal(MAX_FLOORPLAN_PIXELS,25_000_000);
  assert.equal(validateFloorplanImageMeta("image/png",1,8000,1).ok,true);
  for (const args of [["image/svg+xml",1,1,1],["image/png",0,1,1],["image/png",MAX_FLOORPLAN_FILE_BYTES+1,1,1],["image/png",1,8001,1],["image/png",1,5001,5000],["image/png",1,NaN,2],["image/png",1,2,Infinity],["image/png",1,1.5,2],["image/png",1,-1,2]] as const) {
    assert.equal(validateFloorplanImageMeta(args[0], args[1], args[2], args[3]).ok,false);
  }
});
test("aspect matching and object-contain geometry", () => {
  assert.equal(computeRoomDepthForAspect(60,1200,800),40);
  assert.equal(computeRoomDepthForAspect(60,800,1200),90);
  assert.equal(computeRoomDepthForAspect(60,10,10),60);
  assert.equal(computeRoomDepthForAspect(60,10000,1),10);
  assert.equal(computeRoomDepthForAspect(60,1,10000),400);
  assert.equal(computeRoomDepthForAspect(60,0,1),60);
  assert.equal(computeRoomDepthForAspect(60,NaN,1),60);
  assert.deepEqual(computeContainRect(100,100,200,100),{x:0,y:25,w:100,h:50});
  assert.deepEqual(computeContainRect(100,100,100,200),{x:25,y:0,w:50,h:100});
  assert.deepEqual(computeContainRect(100,100,20,20),{x:0,y:0,w:100,h:100});
  assert.deepEqual(computeContainRect(0,100,20,20),{x:0,y:0,w:0,h:0});
});
const planner = readFileSync("src/components/SeatingPlanner.tsx","utf8");
const modal = readFileSync("src/components/ExportStudioModal.tsx","utf8");
const renderer = readFileSync("src/lib/pdf-export/renderer.ts","utf8");
test("pan source guards preserve click threshold, touch and independent space release", () => {
  assert.ok(!planner.includes('onPointerDown={e => { if (e.target === e.currentTarget) clearInspector(); }}'));
  for (const text of ['mode: "space" | "blank"','Math.hypot(e.clientX - pan.current.startX','pan.current.mode === "blank" && !pan.current.moved','onPointerCancel=','onLostPointerCapture=','if (pan.current?.mode === "space") clearPan();']) assert.ok(planner.includes(text),text);
});
test("touch input exits before either pan capture mode", () => {
  const capture = planner.slice(planner.indexOf('onPointerDownCapture={e => {'), planner.indexOf('onPointerMove={e => {', planner.indexOf('onPointerDownCapture={e => {')));
  assert.match(capture, /onPointerDownCapture=\{e => \{\s*if \(e.pointerType === "touch" \|\|[^\n]*\) return;\s*if \(spacePanReady\)/);
});
test("overlay cleanup, validation-before-decode and local UI source guards", () => {
  assert.match(planner,/const invalidateActivePlan = useCallback\(\(\) => \{\s*clearFloorplanOverlay\(\);/);
  for (const ref of ['pendingOverlayUrlRef','activeOverlayUrlRef']) assert.ok(planner.includes(`URL.revokeObjectURL(${ref}.current)`));
  const handler = planner.slice(planner.indexOf('const handleFloorplanUpload'),planner.indexOf('const userId = authenticated'));
  assert.ok(handler.indexOf('validateFloorplanImageMeta') < handler.indexOf('URL.createObjectURL'));
  assert.ok(handler.includes('seq !== overlayLoadSeqRef.current'));
  const validation = handler.indexOf('if (!ALLOWED_FLOORPLAN_MIME_TYPES');
  assert.ok(handler.indexOf('const seq = ++overlayLoadSeqRef.current;') < validation);
  assert.ok(handler.indexOf('URL.revokeObjectURL(pendingOverlayUrlRef.current)') < validation);
  assert.match(handler, /if \(!dims && file.size > 65536\) \{[\s\S]*?Math.min\(file.size, 1024 \* 1024\)[\s\S]*?if \(seq !== overlayLoadSeqRef.current\) return;[\s\S]*?dims = parseImageHeaderDimensions\(largerHeaderBytes\);/);
  assert.match(handler, /if \(!dims \|\| !validateFloorplanImageMeta\(file.type, file.size, dims.width, dims.height\).ok\) \{\s*showToast\(copy.t\("Could not verify image dimensions. Try a standard PNG, JPG, or WebP floorplan."\)\);\s*return;\s*\}\s*const url = URL.createObjectURL\(file\);/);
  assert.ok(handler.indexOf('if (!dims ||') < handler.indexOf('new Image()'));
  for (const text of ['file.slice(0, 65536).arrayBuffer()','pointer-events-none absolute inset-0 z-0','e.target.value = ""','copy.t("Local only")','copy.t("Match ratio")']) assert.ok(planner.includes(text),text);
});
test("all export paths use the overlay and ZIP captures it before awaiting", () => {
  assert.ok(modal.includes('floorplanOverlay: activeFloorplan'));
  assert.match(modal,/\[locale, theme, sortMode, paperSize, showServerCue, activeFloorplan\]/);
  assert.match(modal,/renderExportPage\(plan, kind, exportOpts/);
  assert.match(modal,/exportPagesAsPdf\(\s*plan,\s*kind,\s*exportOpts/);
  assert.match(modal,/exportPageAsPng\(plan, kind, exportOpts/);
  assert.ok(modal.includes('const snapFloorplan = activeFloorplan;'));
  assert.ok(modal.includes('floorplanOverlay: type === "floor-plan" ? snapFloorplan : null'));
  assert.ok(modal.includes('copy.text("Include venue floorplan background")'));
  assert.ok(renderer.indexOf('ctx.drawImage(ov.image') < renderer.indexOf('// Subtle architectural grid'));
  assert.ok(renderer.includes('drawFloorPlanPage(ctx, dims, plan, fonts, opts)'));
});
