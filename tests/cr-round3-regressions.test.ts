import test from 'node:test';
import assert from 'node:assert/strict';
import { alignCanvasItems, getTableRotatedBounds, canvasSelectionKey, rectIntersectsTable, hitCanvasGuestTarget } from '../src/lib/canvas-geometry';
import { legalizeTable, legalizeCanvasPlan } from '../src/lib/canvas-persistence';
import { fitPlanToRoomDimensions, tableFootprintsOverlap, validateImportedPlan } from '../src/lib/seating-utils';
import { updateCanvasSelection } from '../src/lib/canvas-interaction';
import { commitCanvasEdit } from '../src/lib/canvas-commit';
import type { SeatingPlan, SeatingTable } from '../src/lib/types';
const room={width:40,depth:30,unit:'ft' as const};
const table:SeatingTable={id:'a',name:'Head',shape:'head',orientation:'horizontal',rotation:0,sizeLabel:'8ft Head',capacity:24,x:300,y:300};
const fixture=():SeatingPlan=>({version:2,title:'Test',subtitle:'',presetId:'wedding-classic',updatedAt:'',room,tables:[table],landmarks:[{id:'a',kind:'stage',label:'Stage',x:16,y:100,width:100,height:60}],guests:[]});
test('room-aware alignment and final legalization preserve 16px rotated body margins and import identity',()=>{
 for(const rotation of [0,45,90,270]) {
  const p=fixture();p.tables=[{...table,rotation}];
  const aligned=alignCanvasItems([...p.tables,...p.landmarks],'left',room);
  const t=aligned.find(a=>'capacity' in a) as SeatingTable;
  const legal=legalizeTable(t,750,room),b=getTableRotatedBounds(legal,room);
  assert.ok(b.x>=16);assert.ok(b.y>=16);assert.ok(b.x+b.width<=984);assert.ok(b.y+b.height<=734);
  if(rotation===0) assert.equal(b.x,16);
  const plan=legalizeCanvasPlan({...p,tables:[legal]});
  assert.deepEqual(validateImportedPlan(plan)?.tables,plan.tables);
 }
});
test('same-aspect room width shrink resolves collisions',()=>{
 const a={...table,shape:'round' as const,sizeLabel:'60" Round',capacity:8,x:300},b={...a,id:'b',x:505};
 assert.equal(tableFootprintsOverlap(a,b,room),false);
 const nextRoom={...room,width:20,depth:15};
 const result=fitPlanToRoomDimensions([a,b],[],nextRoom,room);
 assert.ok(result.adjustedCount>0);
 assert.equal(tableFootprintsOverlap(result.tables[0],result.tables[1],nextRoom),false);
});
test('typed selection copies and moves only the selected kind with identical IDs',()=>{
 for(const selected of [['table:a'],['landmark:a']]) {
  const p=fixture(),preview={...p,tables:p.tables.map(t=>({...t,x:t.x+20})),landmarks:p.landmarks.map(t=>({...t,x:t.x+20}))};
  const edit={before:p,preview,selected,duplicate:true,mode:'items',sessionEpoch:1,transaction:{mode:'dragging-items' as const,pointerIds:[1],sessionId:'1',cancelled:false}};
  const copied=commitCanvasEdit(p,edit);
  assert.equal(copied.tables.length,selected[0]==='table:a'?2:1);
  assert.equal(copied.landmarks.length,selected[0]==='landmark:a'?2:1);
  const moved=commitCanvasEdit(p,{...edit,duplicate:false});
  assert.equal(moved.tables[0].x,p.tables[0].x+(selected.includes(canvasSelectionKey(table))?20:0));
  assert.equal(moved.landmarks[0].x,p.landmarks[0].x+(selected.includes('landmark:a')?20:0));
 }
});

test('low zoom table cores always preserve table-level drop ownership',()=>{
 for(const shape of ['round','head','rectangle'] as const) for(const rotation of [0,45,90,270]) {
  const t={...table,shape,rotation,sizeLabel:shape==='round'?'60" Round':'8ft Head'};
  assert.deepEqual(hitCanvasGuestTarget([t],room,{x:t.x,y:t.y},.4),{kind:'table',tableId:t.id});
 }
});

test('marquee pointer moves activate a single table once until the selection changes',()=>{
 const selection={current:[] as string[]}, calls:string[]=[];
 for(const width of [10,300,320,340,10,15]) {
  const box={x:0,y:0,width,height:400};
  const hits=[table].filter(t=>rectIntersectsTable(box,t,room)).map(canvasSelectionKey);
  updateCanvasSelection(selection,hits,(kind,id)=>calls.push(kind+':'+id),()=>calls.push('clear'),()=>{});
 }
 assert.deepEqual(calls,['table:a','clear']);
});

test('changing only room units rechecks table collisions',()=>{
 const a={...table,shape:'round' as const,sizeLabel:'60" Round',capacity:8},b={...a,id:'b',x:450};
 const metres={...room,unit:'m' as const};
 assert.equal(tableFootprintsOverlap(a,b,metres),false);
 assert.equal(tableFootprintsOverlap(a,b,room),true);
 const result=fitPlanToRoomDimensions([a,b],[],room,metres);
 assert.ok(result.adjustedCount>0);
 assert.equal(tableFootprintsOverlap(result.tables[0],result.tables[1],room),false);
});
