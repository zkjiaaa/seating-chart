import type { SeatingPlan } from './types';
import { assignHouseholdToTable, moveOrSwapSeat, buildSeatSlotMap } from './seating-utils';
export type CanvasGestureMode = 'idle' | 'panning' | 'marquee' | 'dragging-items' | 'rotating-table' | 'resizing-landmark' | 'resizing-artboard' | 'dragging-blueprint' | 'dragging-guest' | 'pinching';
export interface GestureTransaction {
    mode: CanvasGestureMode;
    pointerIds: number[];
    sessionId: string;
    cancelled: boolean;
    preDragSnapshot?: SeatingPlan;
}
export function beginGesture(current: GestureTransaction, mode: CanvasGestureMode, pointerIds: number[], sessionId: string): GestureTransaction { return current.mode !== 'idle' && !current.cancelled ? current : { mode, pointerIds: [...pointerIds], sessionId, cancelled: false }; }
export const cancelGesture = (t: GestureTransaction): GestureTransaction => ({ ...t, mode: 'idle', pointerIds: [], cancelled: true });
export const preemptForPinch = (t: GestureTransaction, pointerIds: number[]): GestureTransaction => ({ ...cancelGesture(t), mode: 'pinching', pointerIds: [...pointerIds], cancelled: false, preDragSnapshot: undefined });
export const isTransactionValidForSession = (t: GestureTransaction, id: string) => !t.cancelled && t.mode !== 'idle' && t.sessionId === id;
export type SeatDragPayload = {
    kind: 'guest';
    guestId: string;
} | {
    kind: 'household';
    guestIds: string[];
    label: string;
};
export type SeatDropTarget = {
    tableId: string;
    kind?: "seat";
    seatIndex: number;
} | { kind: "table"; tableId: string; seatIndex?: never } | null;
export type SeatDropAction = 'blocked-locked-source' | 'blocked-locked-target' | 'replace-to-unseated' | 'swap-seats' | 'seat-empty' | 'seat-household' | 'blocked-conflict' | 'blocked-capacity' | 'none';
export function resolveSeatDropAction(p: SeatingPlan, d: SeatDragPayload, target: SeatDropTarget): SeatDropAction {
 if(target?.kind==='table'&&d.kind==='guest') { const result=moveOrSwapSeat(p.guests,p.tables,d.guestId,target.tableId); return result.changed?'seat-empty':result.reason==='table-full'?'blocked-capacity':'none'; }
 if (d.kind === 'household') {
 const result = assignHouseholdToTable(p.guests, p.tables, d.guestIds[0], target?.tableId ?? null, { strictHousehold: true });
 return !target || result.reason === 'already-seated' ? 'none' : result.changed ? 'seat-household' : result.reason === 'internal-conflict' ? 'blocked-conflict' : 'blocked-capacity';
 }
 const ids = [d.guestId], gs = p.guests.filter(g => ids.includes(g.id)); if (gs.some(g => g.locked))
    return 'blocked-locked-source'; if (!target || !gs.length)
    return 'none'; const t = p.tables.find(t => t.id === target.tableId); if (!t || !Number.isInteger(target.seatIndex) || target.seatIndex! < 0 || target.seatIndex! >= t.capacity)
    return 'none'; const slots = buildSeatSlotMap(t, p.guests), occupant = slots[target.seatIndex!]; if (occupant?.id === gs[0].id)
    return 'none'; if (occupant?.locked)
    return 'blocked-locked-target'; if (!occupant)
    return 'seat-empty'; return gs[0].tableId && p.tables.some(t => t.id === gs[0].tableId && buildSeatSlotMap(t, p.guests).some(g => g?.id === gs[0].id)) ? 'swap-seats' : 'replace-to-unseated'; }
export function applySeatDropAction(p: SeatingPlan, d: SeatDragPayload, target: SeatDropTarget) {
 if(target?.kind==='table'&&d.kind==='guest') { const result=moveOrSwapSeat(p.guests,p.tables,d.guestId,target.tableId); return {...result,action:resolveSeatDropAction(p,d,target),displacedGuestName:undefined}; }

 if(d.kind==='household'&&target){const result=assignHouseholdToTable(p.guests,p.tables,d.guestIds[0],target.tableId,{strictHousehold:true});return {...result,action:resolveSeatDropAction(p,d,target),displacedGuestName:undefined};}
 const action = resolveSeatDropAction(p, d, target); if (!target || action === 'none' || action.startsWith('blocked-'))
    return { changed: false, guests: p.guests, action }; const t = p.tables.find(t => t.id === target.tableId)!, slots = buildSeatSlotMap(t, p.guests), ids = d.kind === 'guest' ? [d.guestId] : d.guestIds, source = p.guests.find(g => g.id === ids[0])!, displaced = slots[target.seatIndex!]; const assignments = new Map<string, {
    tableId: string | null;
    seatIndex: number | null;
}>();{
    assignments.set(source.id, { tableId: t.id, seatIndex: target.seatIndex! });
    if (displaced) {
        const origin = p.tables.find(t => t.id === source.tableId), index = origin ? buildSeatSlotMap(origin, p.guests).findIndex(g => g?.id === source.id) : -1;
        assignments.set(displaced.id, { tableId: action === 'swap-seats' ? source.tableId : null, seatIndex: action === 'swap-seats' ? index : null });
    }
} return { changed: true, guests: p.guests.map(g => assignments.has(g.id) ? { ...g, ...assignments.get(g.id)! } : g), action, displacedGuestName: displaced?.name }; }

export function updateCanvasSelection(
  selection: {current: string[]}, next: string[],
  onSelect: (kind: 'table'|'landmark', id: string) => void,
  onClear: () => void, setSelected: (keys: string[]) => void
) {
  const current=selection.current;
  if(current.length===next.length && next.every(key=>current.includes(key))) return;
  selection.current=next;
  if(next.length===1) onSelect(next[0].startsWith('table:')?'table':'landmark',next[0].slice(next[0].indexOf(':')+1));
  else onClear();
  setSelected(next);
}
