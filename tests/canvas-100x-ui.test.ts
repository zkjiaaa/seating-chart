import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
const source=(name:string)=>readFileSync(new URL(`../src/components/canvas/${name}.tsx`,import.meta.url),'utf8').replace(/\s*([,=:{}()<>+?\-])\s*/g,'$1');
test('modular canvas keeps world camera, privacy and proportional seat geometry contracts',()=>{
 const floor=source('FloorPlanCanvas'),table=source('TableNode'),landmark=source('LandmarkNode');
 assert.match(floor,/translate3d/);
 assert.match(floor,/transformOrigin:'0 0'/);
 assert.match(floor,/overflow-hidden touch-none/);
 assert.match(floor,/compensateCameraForDockedPanel/);
 assert.match(table,/computeChairLayouts/);
 assert.match(table,/getTableWorldDims/);
 assert.match(table,/formatShortGuestName/);
 assert.match(table,/data-canvas-kind="table"/);
 assert.match(landmark,/data-canvas-kind="landmark"/);
 for(const name of ['FloorPlanCanvas','TableNode','ChairPopover','GuestDragLayer'])assert.match(source(name),/data-clarity-mask="true"/);
});
test('chair assignment resolves against latest plan and retains locks and continuous entry',()=>{
 const floor=source('FloorPlanCanvas'),popover=source('ChairPopover');
 assert.match(floor,/commit\(p=>\{const result=applySeatDropAction\(p,/);
 assert.match(floor,/setChair\(next\?/);
 assert.match(popover,/disabled=\{occupant.locked\}/);
 assert.match(popover,/e.key==='Enter'/);
 assert.match(popover,/max-md:fixed/);
});

test('Wave B2 pointer sources share live seat feedback, frame hit testing and atomic commits',()=>{
 const floor=source('FloorPlanCanvas'),planner=readFileSync('src/components/SeatingPlanner.tsx','utf8');
 const controller=readFileSync('src/components/canvas/useGuestPointerDrag.ts','utf8');
 assert.match(planner,/onPointerDown=\{e => beginPointerGuest\(e, h.anchorGuestId, h.members.map/);
 assert.doesNotMatch(planner,/beginGuestDrag|onDragStart=/);
 for(const token of ['canvas-guest-start','setPointerCapture','screenToWorld(cameraRef.current','pointercancel','cancelAnimationFrame'])assert.ok(floor.includes(token),token);
 assert.match(controller,/applySeatDropAction/);
 assert.match(controller,/pointercancel/);
 assert.match(source('TableNode'),/if\(g\)onGuestDrag\(e,g.id\)/);
 assert.match(source('GuestDragLayer'),/household\?/);
});
test('Wave B2 pinch cancels item preview and room resizing fits from the original room',()=>{
 const floor=source('FloorPlanCanvas');
 for(const token of ['preemptForPinch','touches.current.size===2','pinch.current','setPreview(null)','panX:c.panX+x-p.x','marqueeTouch','fitPlanToRoomDimensions(g.plan.tables,g.plan.landmarks,room,g.plan.room)','isTransactionValidForSession',"['e','s','se']"])assert.ok(floor.includes(token),token);
});
test('Wave B2 mobile drawer retains capture outside its collapsible scrolling list',()=>{
 const floor=source('FloorPlanCanvas');
 for(const token of ['setDrawer(false)','lg:hidden','overflow-y-auto touch-pan-y',"touchAction:'none'",'aria-expanded={drawer}','onPointerCancel=','onLostPointerCapture='])assert.ok(floor.includes(token),token);
 assert.match(source('ChairPopover'),/max-md:fixed max-md:bottom-0/);
});
test('Wave B2 blueprint calibration uses shared export transform and translated interaction copy',async()=>{
 const floor=source('FloorPlanCanvas'),planner=readFileSync('src/components/SeatingPlanner.tsx','utf8');
 for(const token of ['Adjust Blueprint','Reset Blueprint','onBlueprint?.','offsetX:b.offsetX+dx','passive:false'])assert.ok(floor.includes(token),token);
 assert.match(planner,/onBlueprint=\{transform => setFloorplanOverlay/);
 const {getPlannerCopy}=await import('../src/lib/i18n/planner');
 for(const key of ['Marquee select','Resize room','Drag guest','Adjust Blueprint','Reset Blueprint','Guests','🔒 Locked seat — cannot replace','Not enough seats','Replace to unseated','⇄ Swap']){
  assert.equal(getPlannerCopy('en').label(key),key);
  assert.notEqual(getPlannerCopy('zh').label(key),key);
  assert.doesNotMatch(getPlannerCopy('zh').label(key),/&(?:#\d+|\w+);/);
 }
});
