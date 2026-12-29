"use client";
import { memo } from "react";
import type { PointerEvent } from "react";
import type { RoomLandmark,RoomDimensions } from "@/lib/types";
export const LandmarkNode=memo(function LandmarkNode({ item,room,selected,resizable,t,onPointerDown,onResize }: {
  resizable: boolean;
  t: (s: string) => string;
  item: RoomLandmark;
  room: RoomDimensions;
  selected: boolean;
  onPointerDown: (e: PointerEvent,id: string) => void;
  onResize: (e: PointerEvent,id: string,edge: string) => void;
}) {
  return <div data-canvas-item data-canvas-kind="landmark" data-canvas-id={item.id} tabIndex={0} role="button" aria-label={t(item.label)} onPointerDown={e => onPointerDown(e,item.id)} className={`absolute select-none flex flex-col items-center justify-center border bg-stone-100/80 text-xs ${selected? 'border-emerald-700':'border-stone-300'}`} style={{ left: item.x,top: item.y,width: item.width,height: item.height }}>{t(item.label)}<span>{(item.width*room.width/1000).toFixed(1)} × {(item.height*room.width/1000).toFixed(1)} {room.unit}</span>{selected&&resizable&&['nw','n','ne','e','se','s','sw','w'].map(edge => <button key={edge} aria-label={t(({ nw: "Resize northwest",n: "Resize north",ne: "Resize northeast",e: "Resize east",se: "Resize southeast",s: "Resize south",sw: "Resize southwest",w: "Resize west" } as Record<string,string>)[edge])} className="absolute size-3 border bg-white" style={{ left: edge.includes('w')? 0:edge.includes('e')? '100%':'50%',top: edge.includes('n')? 0:edge.includes('s')? '100%':'50%',transform: 'translate(-50%,-50%)',cursor: `${edge}-resize` }} onPointerDown={e => {
    e.stopPropagation();
    onResize(e,item.id,edge);
  }} />)}</div>;
});
