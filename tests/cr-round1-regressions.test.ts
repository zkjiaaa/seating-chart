import test from 'node:test';
import assert from 'node:assert/strict';
import {computeChairLayouts, migrateLegacySeatIndex, writeTableRotation,computePhysicalAisleClearance} from '../src/lib/canvas-geometry';
import {legalizeCanvasPlan} from '../src/lib/canvas-persistence';
import {validateImportedPlan,assignHouseholdToTable} from '../src/lib/seating-utils';
import {applySeatDropAction,resolveSeatDropAction} from '../src/lib/canvas-interaction';
import type {SeatingPlan,Guest} from '../src/lib/types';
const guest=(id:string):Guest=>({id,name:id,household:'Family',group:'',entree:'standard',needs:[],notes:'',tableId:null,seatIndex:null,locked:false,avoidIds:[]});
const fixture=():SeatingPlan=>({version:2,title:'Test',subtitle:'',presetId:'wedding-classic',updatedAt:'',room:{width:40,depth:30,unit:'ft'},tables:[{id:'t',name:'Table',shape:'head',orientation:'vertical',sizeLabel:'8ft Head',capacity:5,x:300,y:300}],landmarks:[],guests:[guest('a'),guest('b')]});
test('legacy vertical first explicit rotation migrates each guest to identical world position',()=>{
 for(const shape of ['head','rectangle'] as const)for(const capacity of [5,6,24]){
 const table={...fixture().tables[0],shape,capacity};
 const before=computeChairLayouts(table),after=computeChairLayouts(writeTableRotation(table,270));
 for(const seat of before){const next=after[migrateLegacySeatIndex(table,seat.seatIndex)];assert.ok(Math.abs(seat.worldX-next.worldX)<1e-9);assert.ok(Math.abs(seat.worldY-next.worldY)<1e-9);}
 }
});
test('all integer rotations persist and fractional rotation retains legacy fallback',()=>{
 for(const rotation of [0,45,90,135,270,359]){const p=fixture();p.tables[0]=writeTableRotation(p.tables[0],rotation);assert.equal(validateImportedPlan(JSON.parse(JSON.stringify(p)))!.tables[0].rotation,rotation);}
 const p=fixture();p.tables[0].rotation=359.8;assert.equal(validateImportedPlan(p)!.tables[0].rotation,undefined);
});
test('raw canvas numeric results are legalized once and stay invariant through JSON import',()=>{
 const p=fixture();p.tables[0].x=100.5;p.tables[0].y=750.5;p.room.width=50.3;
 p.landmarks=[{id:'l',kind:'stage',label:'Stage',x:0,y:0,width:419.5,height:179.8}];
 const edited=legalizeCanvasPlan(p),imported=validateImportedPlan(JSON.parse(JSON.stringify(edited)))!;
 assert.deepEqual({...imported,updatedAt:edited.updatedAt},edited);
 assert.deepEqual(legalizeCanvasPlan(edited),edited);
});
test('household preview and commit reject internal conflict and preserve partial locks',()=>{
 const p=fixture();p.guests[0].avoidIds=['b'];
 assert.equal(resolveSeatDropAction(p,{kind:'household',guestIds:['a','b'],label:'Family'},{tableId:'t',seatIndex:0}),'blocked-conflict');
 assert.equal(applySeatDropAction(p,{kind:'household',guestIds:['a','b'],label:'Family'},{tableId:'t',seatIndex:0}).changed,false);
 p.guests[0].avoidIds=[];p.guests[0].locked=true;p.guests[0].tableId='other';p.guests[0].seatIndex=0;
 const expected=assignHouseholdToTable(p.guests,p.tables,'a','t',{strictHousehold:true});
 const actual=applySeatDropAction(p,{kind:'household',guestIds:['a','b'],label:'Family'},{tableId:'t',seatIndex:0});
 assert.equal(actual.changed,true);assert.deepEqual(actual.guests,expected.guests);assert.deepEqual(actual.guests[0],p.guests[0]);assert.equal(actual.guests[1].tableId,'t');
});
test('round table chair clearance is invariant under rotation',()=>{
 const a={...fixture().tables[0],shape:'round' as const,sizeLabel:'60" Round'},b={...a,id:'b',x:800};
 const room=fixture().room,expected=computePhysicalAisleClearance(a,b,room);
 for(const rotation of [0,45,90,135,270,359])assert.deepEqual(computePhysicalAisleClearance({...a,rotation},b,room),expected);
 assert.equal(expected.distance,12);
});

import {commitCanvasEdit} from '../src/lib/canvas-commit';
import {beginGesture,cancelGesture,preemptForPinch} from '../src/lib/canvas-interaction';
test('actual canvas commit rebases only owned fields and refuses expired or cancelled gestures',()=>{
 const before=fixture();
 const transaction=beginGesture({mode:'idle',pointerIds:[],sessionId:'1',cancelled:false},'dragging-items',[7],'1');
 const preview={...before,tables:before.tables.map(t=>({...t,x:t.x+25,y:t.y+10}))};
 const current={...before,title:'New title',room:{...before.room,width:55},tables:before.tables.map(t=>({...t,name:'Renamed',capacity:8,x:400})),guests:[{...guest('latest'),notes:'Keep me'}]};
 const edit={transaction,sessionEpoch:1,before,preview,mode:'items',selected:['table:t'],duplicate:false};
 const committed=commitCanvasEdit(current,edit);
 assert.equal(committed.tables[0].x,425);assert.equal(committed.tables[0].y,310);
 assert.equal(committed.tables[0].name,'Renamed');assert.equal(committed.tables[0].capacity,8);
 assert.deepEqual(committed.guests,current.guests);assert.deepEqual(committed.room,current.room);assert.equal(committed.title,'New title');
 assert.equal(commitCanvasEdit(current,{...edit,sessionEpoch:2}),current);
 assert.equal(commitCanvasEdit(current,{...edit,transaction:cancelGesture(transaction)}),current);
});
test('cancelled Alt drag creates no copy and completed Alt drag preserves newest table fields',()=>{
 const before=fixture(),transaction=beginGesture({mode:'idle',pointerIds:[],sessionId:'2',cancelled:false},'dragging-items',[3],'2');
 const preview={...before,tables:before.tables.map(t=>({...t,x:t.x+20}))};
 const current={...before,tables:before.tables.map(t=>({...t,name:'Latest'}))};
 const edit={transaction,sessionEpoch:2,before,preview,mode:'items',selected:['table:t'],duplicate:true};
 assert.equal(commitCanvasEdit(current,{...edit,transaction:cancelGesture(transaction)}),current);
 const committed=commitCanvasEdit(current,edit);assert.equal(committed.tables.length,2);assert.notEqual(committed.tables[0].id,committed.tables[1].id);assert.equal(committed.tables[1].name,'Latest');assert.equal(committed.tables[0].x,300);assert.equal(committed.tables[1].x,320);
});
test('pinch releases exclusive guest gesture ownership',()=>{
 const transaction=beginGesture({mode:'idle',pointerIds:[],sessionId:'3',cancelled:false},'dragging-guest',[1],'3');
 const pinch=preemptForPinch(transaction,[1,2]);assert.notEqual(pinch.mode,'dragging-guest');assert.deepEqual(pinch.pointerIds,[1,2]);
});

import {resizeCanvasLandmark} from '../src/lib/canvas-geometry';
test('north and west landmark resize keep the opposite edge fixed even at margins',()=>{
 const item={id:'l',kind:'stage' as const,label:'Stage',x:200,y:150,width:180,height:80};
 for(const edge of ['w','n','nw','ne','sw'])for(const delta of [-500,-30,30,500]){
 const next=resizeCanvasLandmark(item,edge,delta,delta,600);
 if(edge.includes('w'))assert.equal(next.x+next.width,item.x+item.width);
 if(edge.includes('n'))assert.equal(next.y+next.height,item.y+item.height);
 assert.ok(next.x>=16&&next.y>=16);assert.ok(next.width>=80&&next.width<=420);assert.ok(next.height>=36&&next.height<=180);
 }
});
test('east artboard resize rebases its width delta and preserves a newer room depth',()=>{
 const before=fixture(),preview={...before,room:{...before.room,width:50}};
 const current={...before,room:{...before.room,width:60,depth:90}};
 const transaction=beginGesture({mode:'idle',pointerIds:[],sessionId:'4',cancelled:false},'resizing-artboard',[1],'4');
 const next=commitCanvasEdit(current,{transaction,sessionEpoch:4,before,preview,mode:'artboard',edge:'e',selected:[],duplicate:false});
 assert.equal(next.room.width,70);assert.equal(next.room.depth,90);
});
