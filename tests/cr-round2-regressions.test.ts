import test from 'node:test';
import assert from 'node:assert/strict';
import { commitCanvasEdit, type CanvasEdit } from '../src/lib/canvas-commit';
import { alignCanvasItems, distributeCanvasItems, computeGuestLabelLayouts } from '../src/lib/canvas-geometry';
import { duplicateTable, bulkAddTables, validateImportedPlan } from '../src/lib/seating-utils';
import { legalizeCanvasPlan } from '../src/lib/canvas-persistence';
import { validateCloudPlanInput } from '../functions/_shared/plans';
import { compensateCameraForDockedPanel } from '../src/lib/canvas-camera';
import {applySeatDropAction} from '../src/lib/canvas-interaction';
import type {SeatingPlan} from '../src/lib/types';
const fixture=():SeatingPlan=>({version:2,title:'Test',subtitle:'',presetId:'wedding-classic',updatedAt:'',room:{width:40,depth:30,unit:'ft'},tables:[{id:'t',name:'Table',shape:'head',orientation:'horizontal',rotation:45,sizeLabel:'8ft Head',capacity:24,x:300,y:300}],landmarks:[{id:'l',kind:'stage',label:'Stage',x:100,y:100,width:100,height:60}],guests:[]});
function edit(p:SeatingPlan,selected=['table:t','landmark:l']):CanvasEdit {return {before:p,preview:{...p,tables:p.tables.map(t=>({...t,x:t.x+20})),landmarks:p.landmarks.map(l=>({...l,x:l.x+20}))},transaction:{mode:'dragging-items',pointerIds:[1],sessionId:'1',cancelled:false},sessionEpoch:1,mode:'items',selected,duplicate:true};}
function roundtrip(p:SeatingPlan){const raw=JSON.parse(JSON.stringify(p));assert.deepEqual({...validateImportedPlan(raw),updatedAt:p.updatedAt},p);assert.deepEqual({...validateCloudPlanInput(raw),updatedAt:p.updatedAt},p);}
test('mixed and landmark Alt copy preserve originals, latest fields and cancel atomically',()=>{
 for(const selected of [['landmark:l'],['table:t','landmark:l']]) {const p=fixture(),e=edit(p,selected);const next=commitCanvasEdit(p,e);assert.deepEqual(next.landmarks[0],p.landmarks[0]);assert.equal(next.landmarks[1].x,120);assert.notEqual(next.landmarks[1].id,'l');assert.deepEqual(next.tables[0],p.tables[0]);roundtrip(next);assert.strictEqual(commitCanvasEdit(p,{...e,transaction:{...e.transaction,cancelled:true}}),p);}
});
test('60 tables and 12 landmarks refuse copies atomically and preserve JSON/cloud equality',()=>{
 for(const kind of ['tables','landmarks'] as const){const p=fixture();if(kind==='tables')p.tables=Array.from({length:60},(_,i)=>({...p.tables[0],id:'t'+i}));else p.landmarks=Array.from({length:12},(_,i)=>({...p.landmarks[0],id:'l'+i}));const selected=[(kind==='tables'?'table:':'landmark:')+p[kind][0].id];assert.strictEqual(commitCanvasEdit(p,edit(p,selected)),p);roundtrip(p);}
});
test('45 degree alignment and distribution persist integer coordinates without drift',()=>{
 const p=fixture();p.tables.push({...p.tables[0],id:'t2',x:700,y:600});
 for(const mode of ['align','distribute']){const items=[...p.tables,...p.landmarks],next=mode==='align'?alignCanvasItems(items,'left'):distributeCanvasItems(items,'horizontal');const legal=legalizeCanvasPlan({...p,tables:p.tables.map(t=>({...t,...next.find(n=>n.id===t.id)})),landmarks:p.landmarks.map(l=>({...l,...next.find(n=>n.id===l.id)}))});roundtrip(legal);}
});
test('24 seat label boxes never intersect at 0,45,90,270 degrees',()=>{
 for(const width of [40,100]) for(const rotation of [0,45,90,270]){const p=fixture();p.room.width=width;const boxes=computeGuestLabelLayouts({...p.tables[0],rotation},p.room).flatMap(l=>l.box?[l.box]:[]);assert.equal(boxes.length,24);for(let i=0;i<boxes.length;i++)for(const b of boxes.slice(i+1)){const a=boxes[i];assert.ok(a.x+a.width<b.x||b.x+b.width<a.x||a.y+a.height<b.y||b.y+b.height<a.y);}}
});
test('single copy preserves explicit rotation and batch uses room geometry',()=>{
 const p=fixture();const copied=duplicateTable(p.tables,'t',p.room);assert.equal(copied.addedTable?.rotation,45);const batch=bulkAddTables([],{...p.tables[0],count:4},{width:10,depth:10,unit:'ft'});assert.ok(batch.addedTables.length>0);assert.ok(batch.addedTables.every(t=>t.rotation===45));
});
test('hidden camera observation leaves position stable after showing',()=>{const c={panX:32,panY:32,zoom:1};const hidden=compensateCameraForDockedPanel(c,1000,0,900);assert.deepEqual(hidden,c);assert.deepEqual(compensateCameraForDockedPanel(hidden,1000,1000,900),c);});
test('table-level full drop cannot replace seat zero',()=>{const p=fixture();p.tables[0].capacity=2;const g={name:'Guest',group:'',household:'',entree:'standard' as const,needs:[],notes:'',avoidIds:[],locked:false};p.guests=[{...g,id:'a',tableId:'t',seatIndex:0},{...g,id:'b',tableId:'t',seatIndex:1},{...g,id:'c',tableId:null,seatIndex:null}];const result=applySeatDropAction(p,{kind:'guest',guestId:'c'},{kind:'table',tableId:'t'});assert.equal(result.changed,false);assert.equal(result.action,'blocked-capacity');assert.deepEqual(result.guests,p.guests);});
