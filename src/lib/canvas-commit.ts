import type { SeatingPlan } from './types';
import { fitPlanToRoomDimensions } from './seating-utils';
import { legalizeRoom,legalizeCanvasPlan } from './canvas-persistence';
import { canvasSelectionKey, getTableLegalCenterRange, migrateLegacySeatIndex, writeTableRotation } from './canvas-geometry';
import { isTransactionValidForSession, type GestureTransaction } from './canvas-interaction';

export interface CanvasEdit {
    transaction: GestureTransaction;
    sessionEpoch: number;
    before: SeatingPlan;
    preview: SeatingPlan;
    mode: string;
    id?: string;
    edge?: string;
    selected: string[];
    duplicate: boolean;
}

/** Rebase the operation's fields onto the current plan; never merge snapshot objects. */
export function commitCanvasEdit(current: SeatingPlan, edit: CanvasEdit): SeatingPlan {
    if (!isTransactionValidForSession(edit.transaction, String(edit.sessionEpoch))) return current;
    const { before, preview, mode, id, selected, duplicate } = edit;
    if (duplicate && (current.tables.length + current.tables.filter(t => selected.includes(canvasSelectionKey(t))).length > 60 || current.landmarks.length + current.landmarks.filter(t => selected.includes(canvasSelectionKey(t))).length > 12)) return current;
    const room=mode==='artboard'?legalizeRoom({...current.room,
 ...(edit.edge!=='s'?{width:current.room.width+preview.room.width-before.room.width}:{}),
 ...(edit.edge!=='e'?{depth:current.room.depth+preview.room.depth-before.room.depth}:{})
 }):current.room;
    const fitted=mode==='artboard'?fitPlanToRoomDimensions(current.tables,current.landmarks,room,current.room):null;
    const tables = (fitted?.tables??current.tables).map(item => {
        const original = before.tables.find(table => table.id === item.id);
        const next = preview.tables.find(table => table.id === item.id);
        if (!original || !next || duplicate) return item;
        if (mode === 'rotate' && id === item.id) {
 const rotated=writeTableRotation(item,next.rotation!),bounds=getTableLegalCenterRange(rotated,current.room);
 return {...rotated,x:Math.max(bounds.minX,Math.min(bounds.maxX,rotated.x)),y:Math.max(bounds.minY,Math.min(bounds.maxY,rotated.y))};
 }
        if (mode !== 'items' || !selected.includes(canvasSelectionKey(item))) return item;
        return { ...item, x: item.x + next.x - original.x, y: item.y + next.y - original.y };
    });
    if (duplicate) {
        for (const original of current.tables.filter(table => selected.includes(canvasSelectionKey(table)))) {
            const start = before.tables.find(table => table.id === original.id);
            const next = preview.tables.find(table => table.id === original.id);
            if (start && next) tables.push({ ...original, id: crypto.randomUUID(), x: original.x + next.x - start.x, y: original.y + next.y - start.y });
        }
    }
    return legalizeCanvasPlan({
        ...current,
        room,
        tables,
        guests: mode === 'rotate' ? current.guests.map(guest => {
            const table = current.tables.find(table => table.id === id);
            return table && guest.tableId === id && guest.seatIndex !== null
                ? { ...guest, seatIndex: migrateLegacySeatIndex(table, guest.seatIndex) } : guest;
        }) : current.guests,
        landmarks: [...(fitted?.landmarks??current.landmarks).map(item => {
            const original = before.landmarks.find(landmark => landmark.id === item.id);
            const next = preview.landmarks.find(landmark => landmark.id === item.id);
            if ((mode === 'items' && !selected.includes(canvasSelectionKey(item))) || duplicate || !original || !next || (mode !== 'items' && mode !== 'resize')) return item;
            return { ...item, x: item.x + next.x - original.x, y: item.y + next.y - original.y,
                ...(mode === 'resize' && id === item.id ? { width: item.width+next.width-original.width, height: item.height+next.height-original.height } : {}) };
        }), ...(duplicate ? current.landmarks.filter(item => selected.includes(canvasSelectionKey(item))).flatMap(item => {
            const start=before.landmarks.find(a=>a.id===item.id), next=preview.landmarks.find(a=>a.id===item.id);
            return start&&next ? [{...item,id:crypto.randomUUID(),x:item.x+next.x-start.x,y:item.y+next.y-start.y}] : [];
        }) : [])],
    });
}
