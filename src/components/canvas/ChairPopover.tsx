"use client";
import { useState } from "react";
import type { Guest,SeatingPlan } from "@/lib/types";
import { SPECIAL_NEED_LABELS,type SpecialNeedTag } from "@/lib/types";
import { buildSeatSlotMap } from "@/lib/seating-utils";
export function ChairPopover({ position,plan,tableId,seatIndex,t,onAssign,onGuest,onClose }: {
  position?: {
    x: number;
    y: number;
  };
  plan: SeatingPlan;
  tableId: string;
  seatIndex: number;
  t: (s: string) => string;
  onAssign: (id: string) => void;
  onGuest: (id: string,patch: Partial<Guest>) => void;
  onClose: () => void;
}) {
  const [query,setQuery]=useState('');
  const table=plan.tables.find(t => t.id===tableId);
  if(!table)
    return null;
  const occupant=buildSeatSlotMap(table,plan.guests)[seatIndex],seated=plan.guests.filter(g => g.tableId===tableId);
  const rank=(g: Guest) => seated.some(s => (g.household&&s.household===g.household)||(g.group&&s.group===g.group))? 0:1;
  const choices=plan.guests.filter(g => !g.tableId&&g.name.toLowerCase().includes(query.toLowerCase())).sort((a,b) => rank(a)-rank(b)||a.name.localeCompare(b.name));
  return <div data-clarity-mask="true" style={position? { "--chair-x": `${position.x}px`,"--chair-y": `${position.y}px` } as import("react").CSSProperties:undefined} role="dialog" aria-label={t('Seat guest')} className="absolute md:left-[var(--chair-x,16px)] md:top-[var(--chair-y,16px)] z-50 max-h-[50%] w-72 overflow-auto rounded-xl border bg-white p-3 shadow-xl max-md:fixed max-md:bottom-0 max-md:left-0 max-md:w-full">
    <button className="float-right" onClick={onClose} aria-label={t('Close')}>×</button>
    <b>{table.name} #{seatIndex+1}</b>{occupant? <div>
      <p>{occupant.name}</p>{(Object.keys(SPECIAL_NEED_LABELS) as SpecialNeedTag[]).map(need => <button key={need} aria-pressed={occupant.needs.includes(need)} onClick={() => onGuest(occupant.id,{ needs: occupant.needs.includes(need)? occupant.needs.filter(n => n!==need):[...occupant.needs,need] })}>{t(SPECIAL_NEED_LABELS[need].label)}</button>)}<select disabled={occupant.locked} aria-label={t('Swap seats')} value="" onChange={e => {
        if(e.target.value)
          onAssign(e.target.value);
      }}>
        <option value="">{t('Swap seats')}</option>{plan.guests.filter(g => g.id!==occupant.id&&!g.locked).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
      <button onClick={() => onGuest(occupant.id,{ locked: !occupant.locked })}>{t(occupant.locked? 'Unlock':'Lock')}</button>
      <select aria-label={t('Entree')} value={occupant.entree} onChange={e => onGuest(occupant.id,{ entree: e.target.value as Guest['entree'] })}>{['standard','beef','chicken','fish','vegetarian','vegan','kids-meal'].map(v => <option key={v} value={v}>{t(v)}</option>)}</select>
      <button disabled={occupant.locked} title={occupant.locked? t('Unlock first'):undefined} onClick={() => onGuest(occupant.id,{ tableId: null,seatIndex: null })}>{t('Unseat')}</button>
    </div>:<>
      <input autoFocus aria-label={t('Search guests')} placeholder={t('Search guests')} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => {
        if(e.key==='Enter'&&choices[0]) {
          onAssign(choices[0].id);
          setQuery("");
        }
        if(e.key==='Escape')
          onClose();
      }} />{choices.map(g => <button key={g.id} className="block w-full p-2 text-left" onClick={() => (onAssign(g.id),setQuery(""))}>{g.name}</button>)}</>}</div>;
}
