"use client";
import { useEffect, useRef, useState } from "react";
import type { Guest,SeatingPlan } from "@/lib/types";
import { ENTREE_LABELS, SPECIAL_NEED_LABELS, type EntreeChoice as EntreeType, type SpecialNeedTag } from "@/lib/types";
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
  const popoverRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!table) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat) return;
      if (document.querySelector('lab215-feedback[aria-modal="true"]')) return;
      const otherModal = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some(el => el !== popoverRef.current);
      if (otherModal) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [table, onClose]);
  if (!table) return null;
  const occupant = buildSeatSlotMap(table, plan.guests)[seatIndex];
  const seated = plan.guests.filter(g => g.tableId === tableId);
  const norm = (s?: string) => (s ?? '').trim().toLowerCase();
  const search = query.trim().toLowerCase();
  const choices = occupant ? [] : plan.guests
    .filter(g => !g.tableId && g.name.toLowerCase().includes(search))
    .map(g => {
      const household = norm(g.household);
      const sameHousehold = Boolean(household && seated.some(s => norm(s.household) === household));
      const sameGroup = Boolean(g.group && seated.some(s => s.group === g.group));
      return { guest: g, sameHousehold, sameGroup };
    })
    .sort((a, b) => Number(b.sameHousehold) - Number(a.sameHousehold)
      || Number(b.sameGroup) - Number(a.sameGroup) || a.guest.name.localeCompare(b.guest.name));
  const assign = (id: string) => {
    onAssign(id);
    setQuery("");
  };
  const badge = "shrink-0 rounded-full bg-[#eaf2ee] px-2 py-1 text-[11px] font-semibold text-[#233d32]";
  const field = "w-full rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#3d5a4c]/40";
  return <div ref={popoverRef} data-clarity-mask="true" role="dialog" aria-modal="true" aria-label={t('Seat guest')}
    style={position ? { "--chair-x": `${position.x}px`, "--chair-y": `${position.y}px` } as React.CSSProperties : undefined}
    className="absolute md:left-[var(--chair-x,16px)] md:top-[var(--chair-y,16px)] z-50 md:w-80 md:max-w-[calc(100%-16px)] md:max-h-[min(328px,calc(100%-16px))] overflow-y-auto overscroll-contain rounded-2xl border border-stone-200 bg-white p-3.5 shadow-2xl max-md:fixed max-md:bottom-0 max-md:left-0 max-md:w-full max-md:max-h-[60dvh] max-md:rounded-b-none">
    <div className="mb-3 flex items-center gap-2">
      <strong className="truncate font-serif text-lg text-stone-900">{table.name}</strong>
      <span className={badge}>#{seatIndex + 1}</span>
      <button type="button" className="ml-auto h-7 w-7 shrink-0 rounded-full bg-stone-100 hover:bg-stone-200" onClick={onClose} aria-label={t('Close')}>×</button>
    </div>
    {occupant ? <div className="grid gap-2">
      <div className="flex items-center gap-2 font-semibold">
        <span className="truncate">{occupant.name}</span>
        {occupant.locked && <span className={badge}>{t('Locked seat')}</span>}
      </div>
      <div className="flex flex-wrap gap-1">
        {(Object.keys(SPECIAL_NEED_LABELS) as SpecialNeedTag[]).map(need => {
          const selected = occupant.needs.includes(need);
          return <button type="button" key={need} aria-pressed={occupant.needs.includes(need)}
            className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${selected
              ? 'bg-[#3d5a4c] border-[#3d5a4c] text-white'
              : 'border-stone-300 bg-white text-stone-700 hover:bg-[#faf8f4]'}`}
            onClick={() => onGuest(occupant.id, { needs: selected ? occupant.needs.filter(n => n !== need) : [...occupant.needs, need] })}>
            {t(SPECIAL_NEED_LABELS[need].label)}
          </button>;
        })}
      </div>
      <select className={field} aria-label={t('Entree')} value={occupant.entree} onChange={e => onGuest(occupant.id, { entree: e.target.value as EntreeType })}>
        {(['standard','beef','chicken','fish','vegetarian','vegan','kids-meal'] as EntreeType[]).map(v => <option key={v} value={v}>{t(ENTREE_LABELS[v].label)}</option>)}
      </select>
      <select className={field} disabled={occupant.locked} aria-label={t('Swap seats')} value="" onChange={e => {
        if (e.target.value) onAssign(e.target.value);
      }}>
        <option value="">{t('Swap seats')}</option>
        {plan.guests.filter(g => g.id !== occupant.id && !g.locked && g.tableId !== null && g.seatIndex !== null).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select>
      <div className="flex justify-between border-t border-stone-200 pt-2 text-xs font-semibold">
        <button type="button" className="rounded-lg border border-stone-300 px-3 py-2 hover:bg-stone-50" onClick={() => onGuest(occupant.id, { locked: !occupant.locked })}>{t(occupant.locked ? 'Unlock' : 'Lock')}</button>
        <button type="button" className="rounded-lg border border-red-200 px-3 py-2 text-red-700 hover:bg-red-50 disabled:opacity-40" disabled={occupant.locked} title={occupant.locked ? t('Unlock first') : undefined} onClick={() => onGuest(occupant.id, { tableId: null, seatIndex: null })}>{t('Unseat')}</button>
      </div>
    </div> : <>
      <input className={field + " mb-2"} autoFocus aria-label={t('Search guests')} placeholder={t('Search guests')} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => {
        if (e.key==='Enter' && !e.nativeEvent.isComposing && choices[0]) assign(choices[0].guest.id);
        if (e.key==='Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }} />
      {choices.map(({ guest, sameHousehold, sameGroup }) => <button type="button" key={guest.id} className="flex w-full items-center justify-between gap-1 rounded-lg p-2 text-left text-sm hover:bg-[#faf8f4]" onClick={() => assign(guest.id)}>
        <span className="truncate">{guest.name}</span>
        {(sameHousehold || sameGroup) && <span className={badge}>{sameHousehold ? t('Same household at table') : t('Same group at table')}</span>}
      </button>)}
      {!choices.length && <p className="py-4 text-center text-sm text-stone-500">{t('No matching unseated guests')}</p>}
    </>}
  </div>;
}
