"use client";
import { useMemo,useImperativeHandle,useCallback,useLayoutEffect,useEffect,useRef,useState } from 'react';
import type { PointerEvent } from 'react';
import type { SeatingPlan,CanvasLodLevel,CanvasToolMode,BlueprintTransform } from '@/lib/types';
import { computeFitCamera,compensateCameraForDockedPanel,resolveLodLevelWithHysteresis,screenToWorld,zoomCameraAtPoint } from '@/lib/canvas-camera';
import { computeRelativeTableRotation,getEffectiveTableRotation,computePlanRotateHandleRects,computePlanGuestLabelLayouts,canvasSelectionKey,hitCanvasGuestTarget,resizeCanvasLandmark,getTableLegalCenterRange,computePhysicalAisleClearance,getTableRotatedBounds,computeSmartAlignmentSnap,computeChairLayouts,writeTableRotation,rectIntersectsTable,rectIntersectsLandmark,alignCanvasItems,distributeCanvasItems } from '@/lib/canvas-geometry';
import { ENTREE_LABELS,SPECIAL_NEED_LABELS } from '@/lib/types';
import { commitCanvasEdit } from '@/lib/canvas-commit';
import { updateCanvasSelection,beginGesture,cancelGesture,isTransactionValidForSession,type GestureTransaction } from '@/lib/canvas-interaction';

import { applySeatDropAction,preemptForPinch,type SeatDragPayload,type SeatDropTarget } from '@/lib/canvas-interaction';
import { computeContainRect,fitPlanToRoomDimensions,buildSeatSlotMap,formatShortGuestName,getPlanCanvasHeight,getRoomTargetHeight,swapTableGuests } from '@/lib/seating-utils';
import { TableNode } from './TableNode';
import { LandmarkNode } from './LandmarkNode';
import { ChairPopover } from './ChairPopover';
import { CanvasMinimap } from './CanvasMinimap';
import { MultiSelectToolbar } from './MultiSelectToolbar';
export interface CanvasHandle {
  zoom: (value: number|"fit") => void;
}
interface Props {
  guestDrag: import('./useGuestPointerDrag').GuestPointerDrag | null;
  guestHitRef: {current: ((x:number,y:number)=>SeatDropTarget)|null};
  guestColor: (g:import("@/lib/types").Guest)=>string;
  notify: (message:string)=>void;
  onClear: () => void;
  selected: string[];
  setSelected: import("react").Dispatch<import("react").SetStateAction<string[]>>;
  cameraHandle: {
    current: CanvasHandle|null;
  };
  onZoom: (zoom: number, isFit?: boolean) => void;
  sessionEpoch: number;
  showFloorNames: boolean;
  colorMode: "group"|"entree"|"needs";
  plan: SeatingPlan;
  commit: (fn: (p: SeatingPlan) => SeatingPlan) => unknown;
  t: (s: string) => string;
  onSelect: (kind: 'table'|'landmark',id: string) => void;
  onDragActive?: (active: boolean) => void;
  onBlueprint?: (transform: BlueprintTransform) => void;
  overlay?: {
    url: string;
    naturalWidth?: number;
    naturalHeight?: number;
    opacity: number;
    visible: boolean;
    transform?: BlueprintTransform;
  }|null;
}

const toolClass = 'rounded-full border border-stone-300 bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-stone-700 shadow-sm aria-pressed:border-[#3d5a4c] aria-pressed:bg-[#3d5a4c] aria-pressed:text-white';

function fitViewport(width: number, height: number, canvasHeight: number) {
  return computeFitCamera(width, height, canvasHeight, width < 640 ? 12 : 32);
}

export function FloorPlanCanvas({ plan,commit,t,onSelect,overlay,onBlueprint,onDragActive,sessionEpoch,showFloorNames,colorMode,cameraHandle,onZoom,selected,setSelected,onClear,guestDrag: drag,guestHitRef,notify,guestColor }: Props) {
  const viewport=useRef<HTMLDivElement>(null),world=useRef<HTMLDivElement>(null),cameraRef=useRef({ panX: 32,panY: 32,zoom: .6 });
  const [camera,setCamera]=useState({ panX: 32,panY: 32,zoom: .6 }),[size,setSize]=useState({ width: 800,height: 600 }),[lod,setLod]=useState<CanvasLodLevel>(1),[tool,setTool]=useState<CanvasToolMode>('hand'),[chair,setChair]=useState<{
    tableId: string;
    seatIndex: number;
  }|null>(null),[preview,setPreview]=useState<SeatingPlan|null>(null);
  const [adjust,setAdjust]=useState(false),[marqueeTouch,setMarqueeTouch]=useState(false),[drawer,setDrawer]=useState(false);
  const [marqueeBox,setMarqueeBox]=useState<{x:number;y:number;width:number;height:number}|null>(null);
  const [hoveredTableId,setHoveredTableId]=useState<string|null>(null);
  const live=useRef({ plan,commit,drag,sessionEpoch,onZoom });
  useLayoutEffect(() => {
    live.current={ plan,commit,drag,sessionEpoch,onZoom };
  },[plan,commit,drag,sessionEpoch,onZoom]);
  const transaction=useRef<GestureTransaction>({ mode: "idle",pointerIds: [],sessionId: String(sessionEpoch),cancelled: false });
  const [gestureMode,setGestureMode]=useState<string|null>(null);
  const suppressClick=useRef(false);
  const [editing,setEditing]=useState(false);
  const dragging=Boolean(drag)||editing;
  useEffect(() => {
    onDragActive?.(dragging);
  },[dragging,onDragActive]);
  const autopanFrame=useRef(0);
  const touches=useRef(new Map<number,{
    x: number;
    y: number;
  }>()),pinch=useRef<{
    pointerIds: number[];
    distance: number;
    x: number;
    y: number;
    camera: typeof camera;
  }|null>(null);
  const blueprintStart=useRef<BlueprintTransform|null>(null);
  const fitModeRef = useRef(true);
  const lastReportedZoomRef = useRef<{ zoom: number; isFit: boolean } | null>(null);
  const paint=useCallback((c: typeof camera, sync=false, fitTransition: 'fit' | 'manual' | 'preserve' = 'preserve') => {
    if (fitTransition === 'fit') fitModeRef.current = true;
    if (fitTransition === 'manual') fitModeRef.current = false;
    if (c.zoom !== lastReportedZoomRef.current?.zoom || fitModeRef.current !== lastReportedZoomRef.current?.isFit) {
      lastReportedZoomRef.current = { zoom: c.zoom, isFit: fitModeRef.current };
      live.current.onZoom(c.zoom, fitModeRef.current);
    }
    cameraRef.current=c;
    if(world.current)
      world.current.style.transform=`translate3d(${c.panX}px, ${c.panY}px, 0) scale(${c.zoom})`;
    setLod(prev => resolveLodLevelWithHysteresis(c.zoom,prev));
    if(sync)
      setCamera(c);
  },[]);
  useEffect(()=>{
    if(!drag) return;
    const tick=()=>{
      const d=live.current.drag,r=viewport.current?.getBoundingClientRect();
      if(!d||!r||r.width<=0||r.height<=0) return;
      const speed=(v:number,min:number,max:number)=>v<min||v>max?0:v<min+48?(min+48-v)/4:v>max-48?-(v-max+48)/4:0;
      const c=cameraRef.current;
      paint({...c,panX:c.panX+speed(d.x,r.left,r.right),panY:c.panY+speed(d.y,r.top,r.bottom)}, false, 'preserve');
      autopanFrame.current=requestAnimationFrame(tick);
    };
    autopanFrame.current=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(autopanFrame.current);
  },[drag,paint]);
  const minimapPointer=useRef<number|null>(null);
  const transferringCapture=useRef(new Set<number>());
  const capturePointer=(pointerId:number)=>{
    transferringCapture.current.add(pointerId);
    try { viewport.current?.setPointerCapture(pointerId); }
    finally { queueMicrotask(()=>transferringCapture.current.delete(pointerId)); }
  };
  const pendingGuest=useRef<{
    x: number;
    y: number;
    pointer: number;
    payload: SeatDragPayload;
    label: string;
  }|null>(null);
  const gesture=useRef<{
    origin: 'empty'|'item';
    forcedPan: boolean;
    moved: boolean;
    startWorld: {x:number;y:number};
    initialRotation: number;
    startAngle: number;
    pointer: number;
    x: number;
    y: number;
    id?: string;
    edge?: string;
    mode: string;
    plan: SeatingPlan;
    camera: typeof camera;
    shift: boolean;
    duplicate: boolean;
    selection: string[];
  }|null>(null),space=useRef(false);
  useLayoutEffect(() => {
    guestHitRef.current=(x,y) => {
      const r=viewport.current?.getBoundingClientRect();
      if(!r||r.width<=0||r.height<=0||x<r.left||x>r.right||y<r.top||y>r.bottom) return null;
      const w=screenToWorld(cameraRef.current,x-r.left,y-r.top);
      return hitCanvasGuestTarget(live.current.plan.tables,live.current.plan.room,w,cameraRef.current.zoom);
    };
    return ()=>{guestHitRef.current=null;};
  },[guestHitRef]);
  const beginGuest=(e: PointerEvent,payload: SeatDragPayload,label: string) => {
    e.stopPropagation();
    if(minimapPointer.current!==null || transaction.current.mode!=='idle') return;
    touches.current.set(e.pointerId,{ x: e.clientX,y: e.clientY });
    pendingGuest.current={ x: e.clientX,y: e.clientY,pointer: e.pointerId,payload,label };
  };
  useLayoutEffect(() => {
    // Claim sidebar presses before the shared drag hook records a pending guest.
    const claim=(e: Event) => {
      const {pointer,activated}=(e as CustomEvent).detail;
      if(activated) return; // Canvas guests already own the transaction.
      if(minimapPointer.current!==null || transaction.current.mode!=='idle' || touches.current.size>0) {
        e.stopImmediatePropagation();
        return;
      }
      transaction.current=beginGesture(transaction.current,'dragging-guest',[pointer],String(sessionEpoch));
    };
    const release=(e: Event) => {
      const tx=transaction.current;
      if(tx.mode==='dragging-guest' && tx.pointerIds.includes((e as CustomEvent<number>).detail))
        transaction.current=cancelGesture(tx);
    };
    window.addEventListener('canvas-guest-start',claim,true);
    window.addEventListener('canvas-guest-end',release);
    return () => {
      window.removeEventListener('canvas-guest-start',claim,true);
      window.removeEventListener('canvas-guest-end',release);
    };
  },[sessionEpoch]);
  useEffect(() => {
    const move=(e: globalThis.PointerEvent) => {
      const pending=pendingGuest.current;
      if(!pending||pending.pointer!==e.pointerId||Math.hypot(e.clientX-pending.x,e.clientY-pending.y)<5)
        return;
      pendingGuest.current=null;
      if(pending.payload.kind==='guest'&&live.current.plan.guests.find(g => g.id===(pending.payload as {
        guestId: string;
      }).guestId)?.locked)
        return;
      transaction.current=beginGesture(transaction.current,'dragging-guest',[e.pointerId],String(live.current.sessionEpoch));
      capturePointer(e.pointerId);
      setDrawer(false);
      window.dispatchEvent(new CustomEvent('canvas-guest-start',{ detail: { ...pending,activated: true,x: e.clientX,y: e.clientY } }));
    };
    const clear=(e: globalThis.PointerEvent) => {
      if(pendingGuest.current?.pointer===e.pointerId) pendingGuest.current=null;
      touches.current.delete(e.pointerId);
    };
    window.addEventListener('pointermove',move);
    window.addEventListener('pointerup',clear);
    window.addEventListener('pointercancel',clear);
    return () => {
      window.removeEventListener('pointermove',move);
      window.removeEventListener('pointerup',clear);
      window.removeEventListener('pointercancel',clear);
    };
  },[]);
  const shown=preview??plan,height=getPlanCanvasHeight(shown.tables,shown.landmarks,shown.room);
  const slotsByTable=useMemo(()=>new Map(shown.tables.map(table=>[table.id,buildSeatSlotMap(table,plan.guests)])),[shown.tables,plan.guests]);
  const rotateHandleRects=useMemo(()=>computePlanRotateHandleRects(shown.tables,selected,shown.room),[shown.tables,selected,shown.room]);
  const planLabels=useMemo(()=>!showFloorNames||lod<=1?new Map():computePlanGuestLabelLayouts({tables:shown.tables, landmarks: shown.landmarks, slotsByTable,room:shown.room,lod,selectedIds:selected,hoveredTableId,rotateHandleRects,formatGuestLabel:(g,i,compact)=>compact?formatShortGuestName(g.name):[`#${i+1}`,g.name,t(ENTREE_LABELS[g.entree].short),...g.needs.map(n=>t(SPECIAL_NEED_LABELS[n].short)),g.locked?'🔒':''].filter(v=>v.trim()).join(' ')}),[shown.tables,shown.landmarks,slotsByTable,shown.room,lod,selected,hoveredTableId,rotateHandleRects,showFloorNames,t]);
  const blueprintRect=computeContainRect(1000,height,overlay?.naturalWidth??1000,overlay?.naturalHeight??height);
  const selectionRef=useRef(selected);
  useLayoutEffect(() => {
    selectionRef.current=selected;
  },[selected]);
  const prevWidthRef=useRef(0),initialFitRef=useRef(true);
  useEffect(() => {
    const el=viewport.current;
    if(!el)
      return;
    const observer=new ResizeObserver(() => {
      const { width,height: h }=el.getBoundingClientRect();
      if(el.clientWidth<=0||el.clientHeight<=0) return;
      setSize({ width,height: h });
      const item=[...live.current.plan.tables,...live.current.plan.landmarks].find(a => selectionRef.current.includes(canvasSelectionKey(a)));
      const c=initialFitRef.current? fitViewport(width,h,getPlanCanvasHeight(live.current.plan.tables,live.current.plan.landmarks,live.current.plan.room)):compensateCameraForDockedPanel(cameraRef.current,prevWidthRef.current,width,item? ('capacity' in item? getTableRotatedBounds(item,live.current.plan.room).x+getTableRotatedBounds(item,live.current.plan.room).width:item.x+item.width):0);
      paint(c, true, initialFitRef.current ? 'fit' : 'preserve');
      initialFitRef.current=false;
      prevWidthRef.current=width;
    });
    observer.observe(el);
    return () => observer.disconnect();
  },[paint]);
  useImperativeHandle(cameraHandle,() => ({
    zoom(value) {
      paint(value==='fit'? fitViewport(size.width,size.height,height):zoomCameraAtPoint(cameraRef.current,value,size.width/2,size.height/2), true, value === 'fit' ? 'fit' : 'manual');
    }
  }),[size,height,paint]);
  useEffect(() => {
    const el=viewport.current;
    if(!el)
      return;
    const wheel=(event: WheelEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-canvas-popover]')) return;
      event.preventDefault();
      const c=cameraRef.current,r=el.getBoundingClientRect();
      const zooming = event.ctrlKey || event.metaKey;
      paint(zooming ? zoomCameraAtPoint(c,c.zoom*Math.exp(-event.deltaY*.004),event.clientX-r.left,event.clientY-r.top):{ ...c,panX: c.panX-event.deltaX,panY: c.panY-event.deltaY }, true, zooming ? 'manual' : 'preserve');
    };
    el.addEventListener('wheel',wheel,{ passive: false });
    return () => el.removeEventListener('wheel',wheel);
  },[paint]);
  useEffect(() => {
    const down=(e: KeyboardEvent) => {
      if (document.querySelector('lab215-feedback[aria-modal="true"]')) { space.current = false; return; }
      const externalModal = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some(el => !viewport.current?.contains(el));
      if (externalModal) { space.current = false; return; }
      if((e.target as HTMLElement).closest('input,textarea,select,[contenteditable]'))
        return;
      if(e.code==='Space') {
        e.preventDefault();
        space.current=true;
      }
      if(e.key==='Escape') {
        setCamera(cameraRef.current);
        setMarqueeBox(null);
        gesture.current=null;
        transaction.current=cancelGesture(transaction.current);
        setEditing(false);setGestureMode(null);
        setPreview(null);
        onClear();
        setSelected([]);
        viewport.current?.focus({preventScroll:true});
        suppressClick.current=false;setHoveredTableId(null);
        setChair(null);
      }
      if(e.key.toLowerCase()==='v')
        setTool('select');
      if(e.key.toLowerCase()==='h')
        setTool('hand');
    };
    const up=(e: Event) => {
      if(e.type==='blur'||(e as KeyboardEvent).code==='Space') space.current=false;
      if(e.type==='blur') {suppressClick.current=false;setHoveredTableId(null);}
      if(e.type==='blur'&&gesture.current) {
        setCamera(cameraRef.current);
        gesture.current=null;
        transaction.current=cancelGesture(transaction.current);
        setMarqueeBox(null);setPreview(null);setEditing(false);setGestureMode(null);
      }
    };
    window.addEventListener('keydown',down);
    window.addEventListener('keyup',up);
    window.addEventListener('blur',up);
    return () => {
      window.removeEventListener('keydown',down);
      window.removeEventListener('keyup',up);
      window.removeEventListener('blur',up);
    };
  },[setSelected,onClear]);
  const selectItems=(next: string[]) => {
    updateCanvasSelection(selectionRef,next,onSelect,onClear,setSelected);
    if(!next.length) viewport.current?.focus({preventScroll:true});
  };
  const start=(e: PointerEvent,id?: string,mode='items',edge?: string,force=false) => {
    if(e.button!==0&&e.button!==1)
      return;
    const target=e.target as HTMLElement;
    if(target.closest('input,textarea,select,[contenteditable]')) return;
    e.preventDefault();
    window.getSelection?.()?.removeAllRanges();
    const forcedPan=force||space.current||e.button===1;
    suppressClick.current=forcedPan&&e.button===0;
    const origin=id||mode==='artboard'?'item':'empty';
    if(origin==='empty') viewport.current?.focus({preventScroll:true});
    const actualMode=forcedPan?'pan':origin==='empty'?(adjust?'blueprint':(e.shiftKey||tool==='select'||(e.pointerType==='touch'&&marqueeTouch))?'marquee':'pan'):mode;
    if(!forcedPan&&mode==='items'&&id&&!target.closest('button')) target.closest<HTMLElement>('[data-canvas-item]')?.focus({preventScroll:true});
    e.stopPropagation();
    if(minimapPointer.current!==null || (transaction.current.mode!=='idle' && !touches.current.has(e.pointerId))) return;
    if(e.pointerType==='touch') {
      touches.current.set(e.pointerId,{ x: e.clientX,y: e.clientY });
      if(touches.current.size===2) {
        cancelAnimationFrame(autopanFrame.current);
        pendingGuest.current=null;
        transaction.current=preemptForPinch(transaction.current,[...touches.current.keys()]);
        setEditing(false);setGestureMode(null);
        gesture.current=null;
        setMarqueeBox(null);
        setPreview(null);
        const [a,b]=[...touches.current.values()];
        pinch.current={ pointerIds:[...touches.current.keys()],distance: Math.hypot(a.x-b.x,a.y-b.y),x: (a.x+b.x)/2,y: (a.y+b.y)/2,camera: cameraRef.current };
        capturePointer(e.pointerId);
        return;
      }
    }
    blueprintStart.current=overlay?.transform??{ offsetX: 0,offsetY: 0,scale: 1,locked: false };
    capturePointer(e.pointerId);
    if(id&&!forcedPan) {
      const next=e.shiftKey? (selected.includes(id)? selected.filter(v => v!==id):[...selected,id]):selected.includes(id)? selected:[id];
      selectItems(next);
    }

    transaction.current=beginGesture(transaction.current,actualMode==="rotate"? "rotating-table":actualMode==="artboard"? "resizing-artboard":actualMode==="resize"? "resizing-landmark":"dragging-items",[e.pointerId],String(sessionEpoch));
    setEditing(true);
    setGestureMode(actualMode);
    const r=viewport.current!.getBoundingClientRect();
    const startWorld=screenToWorld(cameraRef.current,e.clientX-r.left,e.clientY-r.top);
    const table=actualMode==='rotate'?plan.tables.find(table=>canvasSelectionKey(table)===id):undefined;
    const initialRotation=table?getEffectiveTableRotation(table):0;
    const startAngle=table?Math.atan2(startWorld.y-table.y,startWorld.x-table.x)*180/Math.PI:0;
    gesture.current={ origin,forcedPan,moved:false,startWorld,initialRotation,startAngle,selection: [...selected],pointer: e.pointerId,x: e.clientX,y: e.clientY,id,mode: actualMode,edge,plan,camera: cameraRef.current,shift: e.shiftKey,duplicate: e.altKey&&mode==='items' };
  };
  const nudge=(id: string,dx: number,dy: number) => commit(p => ({
    ...p,tables: p.tables.map(table => {
      if(table.id!==id)
        return table;
      const range=getTableLegalCenterRange(table,p.room);
      return { ...table,x: Math.round(Math.max(range.minX,Math.min(range.maxX,table.x+dx))),y: Math.round(Math.max(range.minY,Math.min(range.maxY,table.y+dy))) };
    })
  }));
  const finish=(pointerId:number,cancel=false) => {
    setHoveredTableId(null);
    if(cancel) suppressClick.current=false;
    if(!transaction.current.pointerIds.includes(pointerId)) return;
    if(transaction.current.mode==='dragging-guest')
      window.dispatchEvent(new CustomEvent('canvas-guest-cancel',{detail:pointerId}));
    pendingGuest.current=null;
    const g=gesture.current;
    if(!cancel&&g&&preview&&isTransactionValidForSession(transaction.current,String(live.current.sessionEpoch))) {
      const transactionSnapshot=transaction.current;
      if(g.duplicate&&(plan.tables.length+plan.tables.filter(a=>selected.includes(canvasSelectionKey(a))).length>60||plan.landmarks.length+plan.landmarks.filter(a=>selected.includes(canvasSelectionKey(a))).length>12)) notify("Limit: 60 tables and 12 room areas. Copy cancelled.");
      commit(current => commitCanvasEdit(current,{ transaction: transactionSnapshot,sessionEpoch: live.current.sessionEpoch,before: g.plan,preview,mode: g.mode,edge: g.edge,id: g.id?.slice(g.id.indexOf(':')+1),selected,duplicate: g.duplicate }));
    }
    if(!cancel&&g?.mode==='artboard'&&preview)
      paint({ ...cameraRef.current,zoom: cameraRef.current.zoom*preview.room.width/g.plan.room.width }, true, preview.room.width !== g.plan.room.width ? 'manual' : 'preserve');
    if(!cancel&&g&&g.origin==='empty'&&!g.forcedPan&&!g.moved&&!g.shift&&(g.mode==='pan'||g.mode==='marquee')) {selectItems([]);setChair(null);}
    if(!cancel&&g?.mode==='marquee'&&selectionRef.current.length===1) {
      const key=selectionRef.current[0];
      [...(viewport.current?.querySelectorAll<HTMLElement>('[data-canvas-item]')??[])].find(el=>el.dataset.canvasKind+':'+el.dataset.canvasId===key)?.focus({preventScroll:true});
    }
    setMarqueeBox(null);
    cancelAnimationFrame(autopanFrame.current);
    transaction.current=cancelGesture(transaction.current);
    gesture.current=null;
    setEditing(false);setGestureMode(null);
    setPreview(null);
    setCamera(cameraRef.current);
  };
  const draggedTable=preview?.tables.find(a => selected.includes(canvasSelectionKey(a)));
  const sourceGuests=drag? plan.guests.filter(g => drag.payload.kind==='guest'? g.id===drag.payload.guestId:drag.payload.guestIds.includes(g.id)):[];
  const targetGuests=drag?.target? plan.guests.filter(g => g.tableId===drag.target?.tableId):[];
  const conflict=sourceGuests.some(g => targetGuests.some(other => g.avoidIds.includes(other.id)||other.avoidIds.includes(g.id)));
  const family=sourceGuests.some(g => g.household&&targetGuests.some(other => other.household.toLowerCase()===g.household.toLowerCase()));
  const artboardScale=preview? preview.room.width/plan.room.width:1;
  return <div ref={viewport} tabIndex={-1} data-clarity-mask="true" className="relative h-full w-full select-none overflow-hidden touch-none outline-none bg-[#ebe7e0]" style={{ backgroundImage: 'radial-gradient(#b9b1a5 1px, transparent 1px)',backgroundSize: '20px 20px',touchAction: 'none',cursor:gestureMode==='pan'?'grabbing':gestureMode==='marquee'||tool==='select'||marqueeTouch?'crosshair':'grab' }} onClickCapture={e=>{if(suppressClick.current){e.preventDefault();e.stopPropagation();suppressClick.current=false;}}} onDragStart={e=>{if(!(e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) e.preventDefault();}} onPointerDownCapture={e => {
    suppressClick.current=false;
    if((e.target as HTMLElement).closest('[data-canvas-minimap],[data-canvas-popover],input,textarea,select,[contenteditable]')) return;
    if(minimapPointer.current!==null || transaction.current.mode==='dragging-guest') {e.stopPropagation();return;}
    if(space.current||e.button===1) {e.stopPropagation();start(e,undefined,'pan',undefined,true);return;}
    if(e.pointerType!=='touch') return;
    if(touches.current.size>=2) {e.stopPropagation();return;}
    touches.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(touches.current.size>=2) { e.stopPropagation(); start(e); }
  }} onPointerDown={e => start(e,undefined,adjust? 'blueprint':e.pointerType==='touch'&&!marqueeTouch? 'pan':'marquee')} onPointerMove={e => {
    if(touches.current.has(e.pointerId))
      touches.current.set(e.pointerId,{ x: e.clientX,y: e.clientY });
    if(pinch.current&&touches.current.size===2) {
      const [a,b]=[...touches.current.values()],p=pinch.current,r=e.currentTarget.getBoundingClientRect(),x=(a.x+b.x)/2,y=(a.y+b.y)/2,c=zoomCameraAtPoint(p.camera,p.camera.zoom*Math.hypot(a.x-b.x,a.y-b.y)/Math.max(1,p.distance),p.x-r.left,p.y-r.top);
      paint({ ...c,panX: c.panX+x-p.x,panY: c.panY+y-p.y }, true, 'manual');
      return;
    }
    const g=gesture.current;
    if(!g||g.pointer!==e.pointerId)
      return;
    if(!g.moved&&Math.hypot(e.clientX-g.x,e.clientY-g.y)>=4) g.moved=true;
    if(g.mode==='pan') {
      if(!g.moved) return;
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      g.x = e.clientX;
      g.y = e.clientY;
      paint({ ...cameraRef.current, panX: cameraRef.current.panX + dx, panY: cameraRef.current.panY + dy }, false, 'preserve');
      return;
    }
    let dx=(e.clientX-g.x)/g.camera.zoom,dy=(e.clientY-g.y)/g.camera.zoom;
    if(g.mode==='blueprint') {
      const b=blueprintStart.current!;
      onBlueprint?.({ ...b,offsetX: b.offsetX+dx,offsetY: b.offsetY+dy });
      return;
    }
    if(g.mode==='artboard') {
      const room={ ...g.plan.room,width: Math.max(10,Math.min(400,g.plan.room.width+(g.edge!=='s'? dx*g.plan.room.width/1000:0))),depth: Math.max(10,Math.min(400,g.plan.room.depth+(g.edge!=='e'? dy*g.plan.room.width/1000:0))) };
      setPreview({ ...g.plan,room,...fitPlanToRoomDimensions(g.plan.tables,g.plan.landmarks,room,g.plan.room) });
      return;
    }
    if(g.mode==='marquee') {
      if(!g.moved) return;
      const r=e.currentTarget.getBoundingClientRect(),a=g.startWorld,b=screenToWorld(cameraRef.current,e.clientX-r.left,e.clientY-r.top),box={ x: Math.min(a.x,b.x),y: Math.min(a.y,b.y),width: Math.abs(a.x-b.x),height: Math.abs(a.y-b.y) };
      setMarqueeBox(box);
      const hits=[...plan.tables.filter(a => rectIntersectsTable(box,a,plan.room)),...plan.landmarks.filter(a => rectIntersectsLandmark(box,a))].map(canvasSelectionKey);
      selectItems(g.shift ? [...new Set([...g.selection,...hits])] : hits);
      return;
    }
    const ids=g.mode==='rotate'||g.mode==='resize'? [g.id!]:(selected.includes(g.id!)? selected:[g.id!]);
    if(g.mode==='items') {
      const items=[...g.plan.tables,...g.plan.landmarks].filter(a => ids.includes(canvasSelectionKey(a)));
      const table=items.length===1&&'capacity' in items[0]? items[0]:null;
      if(table) {
        const snap=computeSmartAlignmentSnap(table.id,table.x+dx,table.y+dy,g.plan.tables);
        dx=snap.x-table.x;
        dy=snap.y-table.y;
      }
      dx=Math.max(...items.map(a => ('capacity' in a? getTableLegalCenterRange(a,g.plan.room).minX:16)-a.x),Math.min(dx,...items.map(a => ('capacity' in a? getTableLegalCenterRange(a,g.plan.room).maxX:984-a.width)-a.x)));
      dy=Math.max(...items.map(a => ('capacity' in a? getTableLegalCenterRange(a,g.plan.room).minY:16)-a.y),Math.min(dy,...items.map(a => ('capacity' in a? getTableLegalCenterRange(a,g.plan.room).maxY:height-a.height-16)-a.y)));
    }
    setPreview({
      ...g.plan,tables: g.plan.tables.map(a => {
        if(!ids.includes(canvasSelectionKey(a)))
          return a;
        if(g.mode==='rotate') {
          const r=e.currentTarget.getBoundingClientRect(),p=screenToWorld(cameraRef.current,e.clientX-r.left,e.clientY-r.top),currentAngle=Math.atan2(p.y-a.y,p.x-a.x)*180/Math.PI;
          return writeTableRotation(a,computeRelativeTableRotation(g.initialRotation,g.startAngle,currentAngle,e.altKey));
        }
        return { ...a,x: Math.max(85,Math.min(915,a.x+dx)),y: Math.max(80,Math.min(7920,a.y+dy)) };
      }),landmarks: g.plan.landmarks.map(a => !ids.includes(canvasSelectionKey(a))? a:g.mode==='resize'? resizeCanvasLandmark(a,g.edge!,dx,dy,height):{ ...a,x: Math.max(0,Math.min(1000-a.width,a.x+dx)),y: Math.max(0,Math.min(8000-a.height,a.y+dy)) })
    });
  }} onPointerUp={e => {
    touches.current.delete(e.pointerId);
    if(pinch.current?.pointerIds.includes(e.pointerId)) {pinch.current=null;transaction.current=cancelGesture(transaction.current);}
    if(gesture.current?.pointer===e.pointerId) finish(e.pointerId);
    else if(transaction.current.pointerIds.includes(e.pointerId)) transaction.current=cancelGesture(transaction.current);
  }} onPointerCancel={e => {
    touches.current.delete(e.pointerId);
    if(pinch.current?.pointerIds.includes(e.pointerId)) pinch.current=null;
    finish(e.pointerId,true);
  }} onLostPointerCapture={e => {
    if(transferringCapture.current.has(e.pointerId)||e.target!==e.currentTarget) return;
    touches.current.delete(e.pointerId);
    if(pinch.current?.pointerIds.includes(e.pointerId)) pinch.current=null;
    finish(e.pointerId,true);
  }}>
    <div ref={world} className="absolute select-none left-0 top-0" style={{ transformOrigin: '0 0',transform: `translate3d(${camera.panX}px, ${camera.panY}px, 0) scale(${camera.zoom*artboardScale})`,width: 1000,height,background: '#fffefb',boxShadow: '0 12px 60px #483b2926' }}>
      <div className="pointer-events-none absolute -bottom-8 left-1/2 text-xs">{shown.room.width} × {shown.room.depth} {shown.room.unit}</div>
      <div className="pointer-events-none select-none absolute -top-6 flex w-full justify-between text-xs">{Array.from({ length: 11 },(_,i) => <span key={i}>{Math.round(i*shown.room.width/10)} {shown.room.unit}</span>)}</div>
      <div className="pointer-events-none select-none absolute -left-12 top-0 text-xs">0 {shown.room.unit}<div style={{ marginTop: getRoomTargetHeight(shown.room)-24 }}>{shown.room.depth} {shown.room.unit}</div>
      </div>
      <div className="pointer-events-none absolute w-full border-b border-dashed border-stone-400" style={{ top: getRoomTargetHeight(shown.room) }} />
      {/* Local object URL: native image preserves the uploaded blueprint. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {overlay?.visible&&<img src={overlay.url} alt="" draggable={false} className="pointer-events-none absolute" style={{ left: blueprintRect.x,top: blueprintRect.y,width: blueprintRect.w,height: blueprintRect.h,transformOrigin: '0 0',opacity: overlay.opacity,transform: `translate(${overlay.transform?.offsetX??0}px,${overlay.transform?.offsetY??0}px) scale(${overlay.transform?.scale??1})` }} />}
      {(['e','s','se'] as const).map(edge => <button key={edge} aria-label={t('Resize room')} className="absolute z-20 h-4 w-4 rounded-sm border border-stone-300 bg-white/90 shadow-xs hover:border-[#3d5a4c] max-sm:hidden" style={{ left: edge === 's' ? 492 : 992, top: edge === 'e' ? height / 2 - 8 : height - 8,cursor: edge==='se'? 'nwse-resize':edge==='e'? 'ew-resize':'ns-resize' }} onPointerDown={e => start(e,undefined,'artboard',edge)} />)}
      {draggedTable&&shown.tables.filter(a => a.id!==draggedTable.id).map(peer => {
        const clearance=computePhysicalAisleClearance(draggedTable,peer,shown.room);
        return <div key={peer.id} className="pointer-events-none absolute text-xs" style={{ left: (peer.x+draggedTable.x)/2,top: (peer.y+draggedTable.y)/2,color: clearance.tight? '#b45309':'#047857' }}>{clearance.distance.toFixed(1)} {clearance.unit}</div>;
      })}
      {draggedTable&&shown.tables.filter(a => a.id!==draggedTable.id&&(a.x===draggedTable.x||a.y===draggedTable.y)).map(peer => <div key={`guide-${peer.id}`} className="pointer-events-none absolute border border-emerald-400" style={{ left: Math.min(peer.x,draggedTable.x),top: Math.min(peer.y,draggedTable.y),width: Math.max(1,Math.abs(peer.x-draggedTable.x)),height: Math.max(1,Math.abs(peer.y-draggedTable.y)) }} />)}
      {drag?.target&&<div className={`pointer-events-none absolute rounded-full border-4 ${conflict? 'border-amber-400':family? 'border-emerald-400':'border-sky-400'}`} style={{ left: (shown.tables.find(a => a.id===drag.target?.tableId)?.x??0)-130,top: (shown.tables.find(a => a.id===drag.target?.tableId)?.y??0)-100,width: 260,height: 200 }} />}
      {marqueeBox&&<div className="pointer-events-none absolute z-40 rounded-sm border-2 border-dashed border-[#3d5a4c] bg-[#3d5a4c]/10" style={{left:marqueeBox.x,top:marqueeBox.y,width:marqueeBox.width,height:marqueeBox.height}} />}
      {shown.landmarks.map(item => <LandmarkNode key={item.id} item={item} room={shown.room} t={t} selected={selected.includes(canvasSelectionKey(item))} resizable={selected.length===1} onPointerDown={(e,id) => start(e,'landmark:'+id)} onResize={(e,id,edge) => start(e,'landmark:'+id,'resize',edge)} />)}
      {shown.tables.map(table => <TableNode rotateHandleRect={rotateHandleRects.get(table.id)} labelLayouts={planLabels.get(table.id)} isHovered={hoveredTableId===table.id} onHover={id=>{if(!gesture.current&&!drag&&!pendingGuest.current) setHoveredTableId(id);}} guestColor={guestColor} key={table.id} targetSeat={drag?.target?.tableId===table.id? drag.target.seatIndex:undefined} table={table} room={shown.room} guests={plan.guests} lod={lod} selected={selected.includes(canvasSelectionKey(table))} showFloorNames={showFloorNames} colorMode={colorMode} t={t} onPointerDown={(e,id) => start(e,'table:'+id)} onRotate={(e,id) => start(e,'table:'+id,'rotate')} onRename={(id,name) => commit(p => ({ ...p,tables: p.tables.map(a => a.id===id? { ...a,name: name.slice(0,48) }:a) }))} onNudge={nudge} onGuestDrag={(e,id) => beginGuest(e,{ kind: 'guest',guestId: id },plan.guests.find(g => g.id===id)?.name??'')} onChair={(tableId,seatIndex) => setChair({ tableId,seatIndex })} />)}
    </div>
    <div className="absolute left-8 top-8 z-30 flex flex-wrap gap-1.5" onPointerDown={e => e.stopPropagation()}>
      <button className={`${toolClass} lg:hidden`} aria-pressed={marqueeTouch} onClick={() => setMarqueeTouch(v => !v)}>{t('Marquee select')}</button>{overlay&&<>
        <button className={toolClass} aria-pressed={adjust} onClick={() => setAdjust(v => !v)}>{t('Adjust Blueprint')}</button>
        <button className={toolClass} onClick={() => onBlueprint?.({ offsetX: 0,offsetY: 0,scale: 1,locked: false })}>{t('Reset Blueprint')}</button>
      </>}</div>

    <div className={`absolute bottom-3 left-3 z-40 lg:hidden ${drawer ? 'w-[min(16.5rem,calc(100%-1.5rem))] rounded-2xl border border-stone-200 bg-white/98 shadow-xl' : ''}`} onPointerDown={e => e.stopPropagation()}>
      {!drawer ? (
        <button className="inline-flex h-8 items-center gap-1.5 rounded-full border border-stone-300 bg-white/95 px-3 text-xs font-semibold text-stone-800 shadow-md" aria-expanded={drawer} onClick={() => setDrawer(true)}>
          {t('Unseated')} ({plan.guests.filter(g => !g.tableId).length})
        </button>
      ) : (
        <>
          <div className="flex items-center justify-between border-b border-stone-200 px-3 py-2 text-sm font-semibold text-stone-800">
            {t('Guests')}
            <button className="h-8 w-8 rounded-full hover:bg-stone-100" aria-label={t('Close')} aria-expanded={drawer} onClick={() => setDrawer(false)}>×</button>
          </div>
          <div className="max-h-[32dvh] overflow-y-auto touch-pan-y">
            {plan.guests.map(g => <div key={g.id} className="flex items-center gap-2 px-3 py-1 text-sm">
              <button className="touch-none p-2" style={{ touchAction: 'none' }} aria-label={t('Drag guest')} onPointerDown={e => beginGuest(e,{ kind: 'guest',guestId: g.id },g.name)}>⠿</button>
              <span>{g.name}</span>
            </div>)}
          </div>
        </>
      )}
    </div>
    <div onPointerDown={e => e.stopPropagation()}>
      <MultiSelectToolbar count={selected.length} twoTables={selected.length===2&&selected.every(id => plan.tables.some(a => canvasSelectionKey(a)===id))} t={t} onAction={action => {
        if(action==='Duplicate') {
          commit(p => ({ ...p,tables: [...p.tables,...p.tables.filter(a => selected.includes(canvasSelectionKey(a))).map(a => ({ ...a,id: crypto.randomUUID(),x: Math.min(915,a.x+24),y: Math.min(7920,a.y+24) }))],landmarks: [...p.landmarks,...p.landmarks.filter(a => selected.includes(canvasSelectionKey(a))).map(a => ({ ...a,id: crypto.randomUUID() }))] }));
          return;
        }
        if(action==='Delete') {
          const locked=plan.guests.filter(g => g.locked&&g.tableId&&selected.includes('table:'+g.tableId)).length;
          if(locked&&!window.confirm(t('Delete tables with locked guests?')))
            return;
          commit(p => ({ ...p,tables: p.tables.filter(a => !selected.includes(canvasSelectionKey(a))),landmarks: p.landmarks.filter(a => !selected.includes(canvasSelectionKey(a))),guests: p.guests.map(g => g.tableId&&selected.includes('table:'+g.tableId)? { ...g,tableId: null,seatIndex: null,locked: false }:g) }));
          selectItems([]);
          return;
        }
        if(action==='Swap Guests') {
          commit(p => {
            const result=swapTableGuests(p.guests,p.tables,selected[0].slice(6),selected[1].slice(6));
            if(result.reason)
              window.alert(t('Not enough seats'));
            else if(result.lockedMovedCount)
              window.alert(`${result.lockedMovedCount} ${t('Locked guests moved')}`);
            return result.changed? { ...p,guests: result.guests }:p;
          });
          return;
        }
        if(['left','center','right','top','middle','bottom','horizontal','vertical'].includes(action)) {
          commit(p => {
            const items=[...p.tables,...p.landmarks].filter(a => selected.includes(canvasSelectionKey(a))),next=action==='horizontal'||action==='vertical'? distributeCanvasItems(items,action,p.room):alignCanvasItems(items,action as 'left',p.room);
            return { ...p,tables: p.tables.map(a => ({ ...a,...next.find(b => canvasSelectionKey(b)===canvasSelectionKey(a)) })),landmarks: p.landmarks.map(a => ({ ...a,...next.find(b => canvasSelectionKey(b)===canvasSelectionKey(a)) })) };
          });
        }
        if(action==='Lock All'||action==='Unlock All')
          commit(p => ({ ...p,guests: p.guests.map(g => g.tableId&&selected.includes('table:'+g.tableId)? { ...g,locked: action==='Lock All' }:g) }));
      }} />
    </div>
    <div onPointerDown={e => e.stopPropagation()}>
      <CanvasMinimap minimapPointer={minimapPointer} onBegin={pointerId=>{if(minimapPointer.current!==null||transaction.current.mode!=='idle'||touches.current.size>0||drag) return false;minimapPointer.current=pointerId;return true;}} onEnd={pointerId=>{if(minimapPointer.current===pointerId)minimapPointer.current=null;}} plan={shown} height={height} camera={camera} width={size.width} viewportHeight={size.height} tool={tool} onTool={setTool} onCamera={c => paint(c, true, 'preserve')} onFit={() => paint(fitViewport(size.width,size.height,height), true, 'fit')} t={t} />
    </div>
    {chair&&<div data-canvas-popover onPointerDown={e => e.stopPropagation()}>
      <ChairPopover key={`${chair.tableId}:${chair.seatIndex}`} position={(() => {
        const table=shown.tables.find(a => a.id===chair.tableId);
        const seat=table&&computeChairLayouts(table,shown.room)[chair.seatIndex];
        return seat? { x: Math.max(8,Math.min(size.width - 332,camera.panX+seat.worldX*camera.zoom*artboardScale)),y: Math.max(8,Math.min(size.height - 340,camera.panY+seat.worldY*camera.zoom*artboardScale)) }:undefined;
      })()} plan={plan} {...chair} t={t} onClose={() => setChair(null)} onGuest={(id,patch) => commit(p => ({ ...p,guests: p.guests.map(g => g.id===id? { ...g,...patch }:g) }))} onAssign={id => {
        commit(p => {
          const result=applySeatDropAction(p,{ kind: 'guest',guestId: id },chair);
          return result.changed? { ...p,guests: result.guests }:p;
        });
        const table=plan.tables.find(a => a.id===chair.tableId)!;
        const slots=buildSeatSlotMap(table,plan.guests);
        const next=Array.from({ length: table.capacity-1 },(_,i) => ({ seatIndex: (chair.seatIndex+i+1)%table.capacity })).find(a => !slots[a.seatIndex]);
        setChair(next? { tableId: table.id,seatIndex: next.seatIndex }:null);
      }} />
    </div>}
  </div>;
}
