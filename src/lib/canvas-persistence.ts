import type { SeatingPlan, SeatingTable, RoomLandmark, RoomDimensions } from './types';
import { getPlanCanvasHeight } from './seating-utils';
import { getTableRotatedBounds } from './canvas-geometry';
export const integerInRange = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(value)));
export function legalizeTable(table: SeatingTable, canvasH = 8000, room?: RoomDimensions): SeatingTable {
 const b = getTableRotatedBounds(table, room);
 return {...table, x: integerInRange(table.x, Math.max(85, Math.ceil(b.width/2+16)), Math.min(915, Math.floor(1000-b.width/2-16))), y: integerInRange(table.y, Math.max(80, Math.ceil(b.height/2+16)), Math.min(7920, Math.floor(canvasH-b.height/2-16)))};
}
export const legalizeRoom = (room: RoomDimensions): RoomDimensions => ({ ...room, width: integerInRange(room.width, 10, 400), depth: integerInRange(room.depth, 10, 400) });
export function legalizeLandmark(item: RoomLandmark, canvasHeight = 8000): RoomLandmark {
 const width = integerInRange(item.width, 80, 420), height = integerInRange(item.height, 36, 180);
 return { ...item, width, height, x: integerInRange(item.x, 16, 1000-width-16), y: integerInRange(item.y, 16, canvasHeight-height-16) };
}
export function legalizeCanvasPlan(plan: SeatingPlan): SeatingPlan {
 const room=legalizeRoom(plan.room), canvasH=getPlanCanvasHeight(plan.tables,plan.landmarks,room);
 return {...plan,room,tables:plan.tables.map(t=>legalizeTable(t,canvasH,room)),landmarks:plan.landmarks.map(item=>legalizeLandmark(item,canvasH))};
}
