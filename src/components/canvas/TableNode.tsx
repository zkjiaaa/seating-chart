"use client";
import { memo,useState } from "react";
import type { PointerEvent } from "react";
import type { SeatingTable,RoomDimensions,Guest,CanvasLodLevel } from "@/lib/types";

import { getTableRotateHandleRect,type Rect,type PlanGuestLabelItem,computeChairLayouts,getTableWorldDims,getEffectiveTableRotation } from "@/lib/canvas-geometry";
import { buildSeatSlotMap,formatShortGuestName } from "@/lib/seating-utils";
interface Props {
  rotateHandleRect?: Rect;
  labelLayouts?: Map<number,PlanGuestLabelItem>;
  isHovered?: boolean;
  onHover?: (id:string|null)=>void;
  guestColor: (g:Guest)=>string;
  targetSeat?: number;
  showFloorNames: boolean;
  colorMode: "group"|"entree"|"needs";
  table: SeatingTable;
  room: RoomDimensions;
  guests: Guest[];
  lod: CanvasLodLevel;
  selected: boolean;
  t: (s: string) => string;
  onPointerDown: (e: PointerEvent,id: string) => void;
  onRotate: (e: PointerEvent,id: string) => void;
  onRename: (id: string,name: string) => void;
  onChair: (id: string,seat: number) => void;
  onGuestDrag: (e: PointerEvent,id: string) => void;
  onNudge: (id: string,dx: number,dy: number) => void;
}
export const TableNode=memo(function TableNode({ rotateHandleRect,labelLayouts,isHovered,onHover,guestColor,targetSeat,showFloorNames,table,room,guests,lod,selected,t,onPointerDown,onRotate,onRename,onChair,onNudge,onGuestDrag }: Props) {
  const [editing,setEditing]=useState(false),[draft,setDraft]=useState(table.name);
  const handle=rotateHandleRect??getTableRotateHandleRect(table,room);
  const d=getTableWorldDims(table,room),slots=buildSeatSlotMap(table,guests);
  return <div data-canvas-item data-canvas-kind="table" data-canvas-id={table.id} data-clarity-mask="true" tabIndex={0} role="button" aria-label={table.name} onPointerEnter={()=>onHover?.(table.id)} onPointerLeave={()=>onHover?.(null)} className={`absolute select-none outline-none ${isHovered || selected ? 'z-20' : 'z-10'}`} style={{ left: table.x - d.width / 2, top: table.y - d.height / 2, width: d.width, height: d.height }} onPointerDown={e => onPointerDown(e,table.id)} onDoubleClick={() => {
    setDraft(table.name);
    setEditing(true);
  }} onKeyDown={e => {
    if(!selected || editing || e.target !== e.currentTarget)
      return;
    const delta=({ ArrowLeft: [-1,0],ArrowRight: [1,0],ArrowUp: [0,-1],ArrowDown: [0,1] } as Record<string,number[]>)[e.key];
    if(delta) {
      e.preventDefault();
      onNudge(table.id,delta[0]*(e.shiftKey? 10:1),delta[1]*(e.shiftKey? 10:1));
    }
    if(e.key==='Enter') {
      e.preventDefault();
      onChair(table.id,0);
    }
  }}>
    <div className="absolute left-1/2 top-1/2">
    <div className={`absolute flex flex-col items-center justify-center border-2 bg-[#f4efe4] shadow-sm ${selected? 'border-emerald-700':'border-stone-400'}`} style={{ width: d.width,height: d.height,left: -d.width/2,top: -d.height/2,borderRadius: table.shape==='round'? '50%':12,transform: `rotate(${getEffectiveTableRotation(table)}deg)` }} />
    <div className="absolute text-center text-xs font-semibold" style={{ width: d.width,left: -d.width/2,top: -12 }}>{editing? <input data-clarity-mask="true" autoFocus maxLength={48} value={draft} aria-label={t('Table Name')} className="w-full select-text bg-white" onPointerDown={e => e.stopPropagation()} onChange={e => setDraft(e.target.value)} onKeyDown={e => {
      e.stopPropagation();
      if(e.key==='Escape')
        setEditing(false);
      if(e.key==='Enter') {
        onRename(table.id,draft.trim()||table.name);
        setEditing(false);
      }
    }} />:table.name}<div>{slots.filter(Boolean).length}/{table.capacity}</div>
    </div>
    {selected&&<button aria-label={t('Rotate')} className="absolute z-30 flex items-center justify-center rounded-full bg-white border" style={{ left: handle.x-table.x,top: handle.y-table.y,width:28,height:28 }} onPointerDown={e => {
      e.stopPropagation();
      onRotate(e,table.id);
    }}>↻</button>}
    {computeChairLayouts(table,room).map(c => {
      const g=slots[c.seatIndex];
      return <div key={c.seatIndex}>
        <button aria-label={`${table.name} #${c.seatIndex+1}${g? ' '+g.name:''}`} title={g?.name} className={`group absolute ${targetSeat===c.seatIndex? "ring-4 ring-sky-400":""}`} style={{ left: c.worldX-table.x-9,top: c.worldY-table.y-9,width: 18,height: 18 }} onPointerDown={e => {
          e.stopPropagation();
          if(g)
            onGuestDrag(e,g.id);
        }} onClick={e => {
          e.stopPropagation();
          onChair(table.id,c.seatIndex);
        }}>
          <svg width="18" height="18" style={{ transform: `rotate(${c.chairAngleDeg}deg)` }}>
            <path d="M5 3 Q16 3 16 9 Q16 15 5 15" fill={g?guestColor(g):'#fffefb'} stroke="#78716c" />
          </svg>{!g&&<span className="absolute inset-0 opacity-0 group-hover:opacity-100">+</span>}</button></div>;
    })}
    {computeChairLayouts(table,room).map(c=>{
      const g=slots[c.seatIndex],item=labelLayouts?.get(c.seatIndex);
      return g && showFloorNames && lod > 1 && item && !item.hidden && <span key={c.seatIndex} title={g.name} data-clarity-mask="true" className="pointer-events-none select-none absolute overflow-hidden text-ellipsis whitespace-nowrap rounded bg-white/95 px-1 text-[10px] shadow-sm" style={{width:item.box.width,height:item.box.height,lineHeight:'16px',left:item.box.x-table.x,top:item.box.y-table.y}}>{item.text || formatShortGuestName(g.name)}</span>;
    })}
    </div>
  </div>;
});
