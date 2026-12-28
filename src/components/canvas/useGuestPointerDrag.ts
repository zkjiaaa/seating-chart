"use client";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SeatingPlan } from '@/lib/types';
import { applySeatDropAction, resolveSeatDropAction, type SeatDragPayload, type SeatDropTarget, type SeatDropAction } from '@/lib/canvas-interaction';
export interface GuestPointerDrag { startEpoch:number; pointer:number; x:number; y:number; label:string; payload:SeatDragPayload; target:SeatDropTarget; action:SeatDropAction }
interface Options {plan:SeatingPlan;sessionEpoch:number;hit:{current:((x:number,y:number)=>SeatDropTarget)|null};commit:(fn:(p:SeatingPlan)=>SeatingPlan)=>unknown;tableDrop:(payload:SeatDragPayload,tableId:string)=>void;notify:()=>void}
export function useGuestPointerDrag(options:Options) {
 const live=useRef(options), pending=useRef<GuestPointerDrag|null>(null), active=useRef<GuestPointerDrag|null>(null);
 const [drag,setDrag]=useState<GuestPointerDrag|null>(null);
 useLayoutEffect(()=>{live.current=options;});
 // Session invalidation must complete before the next pointer event.
 // eslint-disable-next-line react-hooks/set-state-in-effect
 useLayoutEffect(()=>{pending.current=null;active.current=null;setDrag(null);},[options.sessionEpoch]);
 useEffect(()=>{
  const cancel=(e?:Event)=>{
   const owner=active.current??pending.current;
   if(!owner || (e?.type==='canvas-guest-cancel' && (e as CustomEvent<number>).detail!==owner.pointer)) return;
   pending.current=null;active.current=null;setDrag(null);
   window.dispatchEvent(new CustomEvent('canvas-guest-end',{detail:owner.pointer}));
  };
  const hit=(x:number,y:number):SeatDropTarget=>{
   const card=document.elementsFromPoint(x,y).map(el=>el.closest<HTMLElement>('[data-table-card-id]')).find(Boolean);
   return card?{kind:'table',tableId:card.dataset.tableCardId!}:live.current.hit.current?.(x,y)??null;
  };
  const begin=(e:Event)=>{if(pending.current||active.current) return; const d=(e as CustomEvent).detail; pending.current={...d,startEpoch:live.current.sessionEpoch,target:null,action:'none'}; if(d.activated){active.current=pending.current;setDrag(active.current);}};
  const move=(e:PointerEvent)=>{
   const d=active.current??pending.current;
   if(!d||d.pointer!==e.pointerId) return;
   if(!active.current&&Math.hypot(e.clientX-d.x,e.clientY-d.y)<5) return;
   const target=hit(e.clientX,e.clientY),next={...d,x:e.clientX,y:e.clientY,target,action:resolveSeatDropAction(live.current.plan,d.payload,target)};
   active.current=next;setDrag(next);
  };
  const end=(e:PointerEvent)=>{
   const d=active.current;
   if((d??pending.current)?.pointer!==e.pointerId) return;
   if(d&&d.startEpoch===live.current.sessionEpoch&&e.type==='pointerup') {
    const target=hit(e.clientX,e.clientY);
    if(target?.kind==='table') live.current.tableDrop(d.payload,target.tableId);
    else live.current.commit(p=>{const result=applySeatDropAction(p,d.payload,target);if(result.action==='blocked-capacity')live.current.notify();return result.changed?{...p,guests:result.guests}:p;});
   }
   cancel();
  };
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape')cancel();};
  window.addEventListener('canvas-guest-start',begin);window.addEventListener('canvas-guest-cancel',cancel);window.addEventListener('pointermove',move);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);window.addEventListener('blur',cancel);window.addEventListener('keydown',key);
  return ()=>{window.removeEventListener('canvas-guest-start',begin);window.removeEventListener('canvas-guest-cancel',cancel);window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);window.removeEventListener('blur',cancel);window.removeEventListener('keydown',key);};
 },[options.sessionEpoch]);
 return drag;
}
