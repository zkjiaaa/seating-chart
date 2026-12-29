import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {computeRelativeTableRotation,computePlanRotateHandleRects,computeChairLayouts,computePlanGuestLabelLayouts,estimateGuestLabelWidth,getTableRotateHandleRect,getTableRotatedBounds,getTableWorldDims} from '../src/lib/canvas-geometry';
import type {Guest,SeatingTable,RoomDimensions} from '../src/lib/types';
const room:RoomDimensions={width:40,depth:30,unit:'ft'};
const table=(id='a',x=300):SeatingTable=>({id,name:id,shape:'round',sizeLabel:'60',capacity:8,x,y:300,rotation:0,orientation:'horizontal'});
const guest=(id:string):Guest=>({id,name:'Robert Morgan 陈',group:'',household:'',entree:'standard',needs:[],notes:'',avoidIds:[],locked:false,tableId:null,seatIndex:null});
const overlap=(a:{x:number;y:number;width:number;height:number},b:typeof a)=>a.x<=b.x+b.width&&a.x+a.width>=b.x&&a.y<=b.y+b.height&&a.y+a.height>=b.y;
const slots=(tables:SeatingTable[])=>new Map(tables.map(t=>[t.id,Array.from({length:t.capacity},(_,i):Guest|null=>guest(t.id+i))]));
const formatGuestLabel=(g:Guest,i:number,compact:boolean)=>compact?'Robert M.':`#${i+1} ${g.name}`;
test('旋转柄在各种桌型与角度均位于真实桌体和所有椅子上方',()=>{
 for(const shape of ['round','rectangle','head'] as const) for(const rotation of [0,45,90,270]) {
  const t={...table(),shape,rotation};
  const h=getTableRotateHandleRect(t,room),d=getTableWorldDims(t,room);
  assert.equal(h.width,28);assert.equal(h.height,28);
  assert.ok(h.y+h.height<(t.shape==='round'?t.y-d.height/2:getTableRotatedBounds(t,room).y));
  for(const c of computeChairLayouts(t,room)) assert.ok(h.y+h.height<c.worldY-10);
 }
});
test('字符宽度按码点估算并钳制',()=>{
 assert.equal(estimateGuestLabelWidth('',128),28);assert.equal(estimateGuestLabelWidth('abcdef',128),45);
 assert.equal(estimateGuestLabelWidth('陈林陈',128),42);assert.equal(estimateGuestLabelWidth('😀😀😀',128),42);
 assert.equal(estimateGuestLabelWidth('a'.repeat(100),78),78);
});
for(const lod of [2,3] as const) test(`LOD ${lod} 跨桌名牌避让全部静态障碍及彼此，空座不占位`,()=>{
 const tables=[table(),table('b',450)],slotsByTable=slots(tables);slotsByTable.get('b')![3]=null;
 const result=computePlanGuestLabelLayouts({tables,slotsByTable,room,lod,selectedIds:['table:a'],formatGuestLabel});
 assert.equal(result.get('b')!.has(3),false);
 const visible=[...result.values()].flatMap(m=>[...m.values()].filter(i=>!i.hidden));assert.ok(visible.length>0);
 for(const [i,item] of visible.entries()) {
  assert.equal(item.box.width,estimateGuestLabelWidth(item.text,lod===2?78:128));assert.equal(item.box.height,16);
  for(const other of visible.slice(i+1)) assert.equal(overlap(item.box,other.box),false);
  assert.equal(overlap(item.box,getTableRotateHandleRect(tables[0],room)),false);
  for(const t of tables) {
   const d=getTableWorldDims(t,room),b=item.box;
   assert.ok(Math.hypot(t.x-Math.max(b.x,Math.min(t.x,b.x+b.width)),t.y-Math.max(b.y,Math.min(t.y,b.y+b.height)))>d.width/2+2);
   for(const c of computeChairLayouts(t,room)) assert.equal(overlap(b,{x:c.worldX-10,y:c.worldY-10,width:20,height:20}),false);
  }
 }
 assert.equal(computePlanGuestLabelLayouts({tables,slotsByTable,room,lod:1,selectedIds:[],formatGuestLabel}).size,0);
});
test('重合桌的悬停与选中优先权及拥挤隐藏',()=>{
 const tables=[{...table(),capacity:24},{...table('b'),capacity:24}],slotsByTable=slots(tables);
 const solve=(selectedIds:string[],hoveredTableId?:string)=>computePlanGuestLabelLayouts({tables,slotsByTable,room,lod:2,selectedIds,hoveredTableId,formatGuestLabel});
 const count=(r:ReturnType<typeof solve>,id:string)=>[...r.get(id)!.values()].filter(i=>!i.hidden).length;
 const normal=solve([]),hover=solve([], 'b'),selected=solve(['table:b']);
 assert.ok(count(normal,'a')>count(normal,'b'));assert.ok(count(hover,'b')>count(hover,'a'));assert.ok(count(selected,'b')>count(selected,'a'));
 assert.ok([...hover.values()].some(m=>[...m.values()].some(i=>i.hidden)));
 assert.ok(count(solve(['table:a'],'b'),'b')>count(solve(['table:a'],'b'),'a'));
});
test('画布防选字、可视框选、主动焦点与捕获阶段强制平移契约',()=>{
 const floor=readFileSync('src/components/canvas/FloorPlanCanvas.tsx','utf8');
 for(const text of ["useState<CanvasToolMode>('hand')",'select-none overflow-hidden touch-none','removeAllRanges','focus({preventScroll:true})','onPointerDownCapture','start(e,undefined,\'pan\',undefined,true)','setMarqueeBox(box)','border-dashed','g.startWorld','g.forcedPan','!g.moved','>=4','setMarqueeBox(null)']) assert.ok(floor.includes(text),text);
 const node=readFileSync('src/components/canvas/TableNode.tsx','utf8');
 for(const text of ['pointer-events-none select-none','g && showFloorNames && lod > 1','getTableRotateHandleRect','onPointerEnter','onPointerLeave',"'z-20' : 'z-10'",'lineHeight:\'16px\'']) assert.ok(node.includes(text),text);
 assert.ok(!node.includes('max-w-[70px]'));
 assert.ok(readFileSync('src/components/canvas/LandmarkNode.tsx','utf8').includes('select-none'));
});

test('高优桌 LOD 3 冲突后尝试短名，低优桌保留全名且非法位置隐藏',()=>{
 const tables=[{...table(),capacity:24},{...table('b'),capacity:24}],slotsByTable=slots(tables);
 const compactIds=new Set<string>();
 const result=computePlanGuestLabelLayouts({tables,slotsByTable,room,lod:3,selectedIds:['table:b'],formatGuestLabel:(g,i,compact)=>{if(compact) compactIds.add(g.id);return compact?'R.':'Robert Morgan '.repeat(8);}});
 assert.ok(compactIds.size>0);assert.ok([...compactIds].every(id=>id.startsWith('b')));
 assert.ok([...result.values()].some(m=>[...m.values()].some(i=>i.hidden)));
 assert.ok([...result.get('b')!.values()].some(i=>!i.hidden));
});

test('跨桌旋转柄避让邻桌桌体、全部椅子及最终可见名牌',()=>{
 const tables=[{...table('a'),y:400,rotation:45},{...table('b'),y:219,rotation:45}];
 const rotateHandleRects=computePlanRotateHandleRects(tables,['table:a'],room),h=rotateHandleRects.get('a')!;
 assert.ok(overlap(getTableRotateHandleRect(tables[0],room),{x:290,y:281.5,width:20,height:20}));
 assert.notDeepEqual(h,getTableRotateHandleRect(tables[0],room));
 for(const t of tables) {
  const radius=getTableWorldDims(t,room).width/2;
  assert.ok(Math.hypot(t.x-Math.max(h.x,Math.min(t.x,h.x+h.width)),t.y-Math.max(h.y,Math.min(t.y,h.y+h.height)))>radius);
  for(const c of computeChairLayouts(t,room)) assert.equal(overlap(h,{x:c.worldX-10,y:c.worldY-10,width:20,height:20}),false);
 }
 const labels=computePlanGuestLabelLayouts({tables,slotsByTable:slots(tables),room,lod:3,selectedIds:['table:a'],rotateHandleRects,formatGuestLabel});
 const visible=[...labels.values()].flatMap(m=>[...m.values()].filter(i=>!i.hidden));
 assert.ok(visible.length>0);
 for(const item of visible) assert.equal(overlap(item.box,h),false);
});
test('桌子键盘只允许选中根节点 Enter，画布保持 Space 和弹窗捕获边界',()=>{
 const node=readFileSync('src/components/canvas/TableNode.tsx','utf8'),floor=readFileSync('src/components/canvas/FloorPlanCanvas.tsx','utf8');
 const keyboard=node.slice(node.indexOf('onKeyDown={e => {'),node.indexOf('const delta='));
 assert.ok(keyboard.includes('if(!selected || editing || e.target !== e.currentTarget)'));
 assert.ok(node.includes("if(e.key==='Enter')"));assert.ok(!node.includes("e.key===' '"));
 assert.ok(floor.includes("if(e.type==='blur'||(e as KeyboardEvent).code==='Space') space.current=false;"));
 assert.ok(floor.includes('[data-canvas-minimap],[data-canvas-popover]'));
 assert.ok(floor.includes('{chair&&<div data-canvas-popover'));
 assert.ok(floor.includes('tabIndex={-1}'));assert.ok(floor.includes('suppressClick.current=forcedPan&&e.button===0'));
 assert.ok(floor.includes('rotateHandleRect={rotateHandleRects.get(table.id)}'));
});

test('桌底旋转柄轻拖按相对极角吸附，不突跳 180 度',()=>{
 assert.equal(computeRelativeTableRotation(0,90,92,false),0);
 assert.equal(computeRelativeTableRotation(0,90,105,false),15);
 assert.equal(computeRelativeTableRotation(0,90,92,true),2);
 assert.equal(computeRelativeTableRotation(350,90,110,true),10);
});
test('多选同列双桌旋转柄彼此保留间距',()=>{
 for(const y of [300,319,400]) {
  const tables=[{...table('a'),y:400,rotation:45},{...table('b'),y,rotation:45}];
  const handles=[...computePlanRotateHandleRects(tables,['table:a','table:b'],room).values()];
  assert.equal(handles.length,2);
  for(const [i,h] of handles.entries()) for(const other of handles.slice(i+1)) {
   assert.ok(h);assert.ok(other);
   assert.equal(overlap({...h,x:h.x-2,y:h.y-2,width:h.width+4,height:h.height+4},other),false);
  }
 }
});

test('六张间距 170 的同列圆桌全部多选时旋转柄有效且互不相交',()=>{
 const tables=Array.from({length:6},(_,i)=>({...table(String(i)),y:300+i*170,rotation:45}));
 let result:ReturnType<typeof computePlanRotateHandleRects>=new Map();
 assert.doesNotThrow(()=>{result=computePlanRotateHandleRects(tables,tables.map(t=>'table:'+t.id),room);});
 assert.equal(result.size,6);
 const handles=tables.map(t=>result.get(t.id));
 for(const [i,h] of handles.entries()) {
  assert.ok(h);
  assert.ok(Number.isFinite(h.x)&&Number.isFinite(h.y));
  assert.equal(h.width,28);assert.equal(h.height,28);
  for(const other of handles.slice(i+1)) {
   assert.ok(other);
   assert.equal(overlap(h,other),false);
  }
 }
});
