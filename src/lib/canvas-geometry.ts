import type { SeatDropTarget } from './canvas-interaction';
import type { SeatingTable, RoomDimensions, RoomLandmark } from './types';
export const normalizeRotationDeg = (n: number) => Number.isFinite(n) ? ((Math.round(n) % 360) + 360) % 360 : 0;
export function getEffectiveTableRotation(t: SeatingTable) { return Number.isInteger(t.rotation) && t.rotation! >= 0 && t.rotation! < 360 ? t.rotation! : t.orientation === 'vertical' ? 270 : 0; }
export function writeTableRotation(t: SeatingTable, n: number): SeatingTable { const rotation = normalizeRotationDeg(n); return { ...t, rotation, orientation: rotation >= 45 && rotation < 135 || rotation >= 225 && rotation < 315 ? 'vertical' : 'horizontal' }; }
export function getTablePhysicalSizeFt(t: SeatingTable) { const s = t.sizeLabel; if (t.shape === 'round') {
    const width = (parseFloat(s) || 60) / 12;
    return { width, height: width };
} if (t.shape === 'pod')
    return { width: s.startsWith('6') ? 6.5 : 5, height: 3.5 }; return { width: parseFloat(s) || (t.shape === 'head' ? 8 : 8), height: /Farm|King/i.test(s) ? 3 : 2.5 }; }
export function getTableWorldDims(t: SeatingTable, room?: RoomDimensions) { const p = getTablePhysicalSizeFt(t), k = room ? 1000 / (room.width * (room.unit === 'm' ? 3.280839895 : 1)) : 16; const factor = Math.max(48 / Math.min(p.width, p.height), Math.min(220 / Math.max(p.width, p.height), k)); return { width: p.width * factor, height: p.height * factor }; }
const rotate = (x: number, y: number, d: number) => { const a = d * Math.PI / 180; return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) }; };
export function getTableRotatedBounds(t: SeatingTable, room?: RoomDimensions) { const d = getTableWorldDims(t, room), a = getEffectiveTableRotation(t) * Math.PI / 180; const width = Math.abs(d.width * Math.cos(a)) + Math.abs(d.height * Math.sin(a)), height = Math.abs(d.width * Math.sin(a)) + Math.abs(d.height * Math.cos(a)); return { x: t.x - width / 2, y: t.y - height / 2, width, height }; }
export function computeChairLayouts(t: SeatingTable, room?: RoomDimensions) { const { width: w, height: h } = getTableWorldDims(t, room), deg = getEffectiveTableRotation(t), n = t.capacity, side = t.shape === 'head' ? n : Math.ceil(n / 2); return Array.from({ length: n }, (_, i) => { let x: number, y: number, nx: number, ny: number; if (t.shape === 'round') {
    const a = i * 2 * Math.PI / n - Math.PI / 2;
    nx = Math.cos(a);
    ny = Math.sin(a);
    x = nx * (w / 2 + 12);
    y = ny * (h / 2 + 12);
}
else {
    const top = i < side, j = top ? i : i - side, count = top ? side : n - side;
    x = count === 1 ? 0 : (j / (count - 1) - .5) * (w - 16);
    y = (top ? -1 : 1) * (h / 2 + 12);
    nx = 0;
    ny = top ? -1 : 1;
    if (t.rotation === undefined && t.orientation === 'vertical' && t.shape !== 'pod')
        x = -x;
} const p = rotate(x, y, deg), normal = rotate(nx, ny, deg); return { seatIndex: i, localX: x, localY: y, worldX: t.x + p.x, worldY: t.y + p.y, chairAngleDeg: normalizeRotationDeg(Math.atan2(normal.y, normal.x) * 180 / Math.PI), nx: normal.x, ny: normal.y, anchorX: t.x + p.x + normal.x * 14, anchorY: t.y + p.y + normal.y * 14, align: (normal.x > .3 ? 'left' : normal.x < -.3 ? 'right' : 'center') as 'left' | 'right' | 'center', valign: (normal.y > .3 ? 'top' : normal.y < -.3 ? 'bottom' : 'middle') as 'top' | 'bottom' | 'middle' }; }); }
function physicalCorners(t: SeatingTable, r: RoomDimensions) { const d = getTablePhysicalSizeFt(t), k = r.unit === 'm' ? 3.280839895 : 1; return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => { const p = rotate(x * (d.width / 2 + 1.5), y * (d.height / 2 + 1.5), getEffectiveTableRotation(t)); return { x: p.x + t.x * r.width * k / 1000, y: p.y + t.y * r.width * k / 1000 }; }); }
export function computePhysicalAisleClearance(a: SeatingTable, b: SeatingTable, r: RoomDimensions) {
 if(a.shape==='round'||b.shape==='round'){
 const circle=a.shape==='round'?a:b,other=circle===a?b:a,k=r.unit==='m'?3.280839895:1,scale=r.width*k/1000;
 const radius=getTablePhysicalSizeFt(circle).width/2+1.5;
 let distance:number;
 if(other.shape==='round')distance=Math.hypot(circle.x-other.x,circle.y-other.y)*scale-radius-getTablePhysicalSizeFt(other).width/2-1.5;
 else {const relative=rotate((circle.x-other.x)*scale,(circle.y-other.y)*scale,-getEffectiveTableRotation(other)),d=getTablePhysicalSizeFt(other);distance=Math.hypot(Math.max(0,Math.abs(relative.x)-d.width/2-1.5),Math.max(0,Math.abs(relative.y)-d.height/2-1.5))-radius;}
 distance=Math.max(0,distance)/k;return {distance,unit:r.unit,tight:distance<(r.unit==='m'?1.37:4.5)};
 }
 const A = physicalCorners(a, r), B = physicalCorners(b, r); let overlap = true; for (const P of [A, B])
    for (let i = 0; i < 4; i++) {
        const dx = P[(i + 1) % 4].y - P[i].y, dy = P[i].x - P[(i + 1) % 4].x, pa = A.map(p => p.x * dx + p.y * dy), pb = B.map(p => p.x * dx + p.y * dy);
        if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa))
            overlap = false;
    } let distance = Infinity; for (const [P, Q] of [[A, B], [B, A]])
    for (const p of P)
        for (let i = 0; i < 4; i++) {
            const u = Q[i], v = Q[(i + 1) % 4], dx = v.x - u.x, dy = v.y - u.y, k = Math.max(0, Math.min(1, ((p.x - u.x) * dx + (p.y - u.y) * dy) / (dx * dx + dy * dy)));
            distance = Math.min(distance, Math.hypot(p.x - u.x - k * dx, p.y - u.y - k * dy));
        } distance = overlap ? 0 : distance; if (r.unit === 'm')
    distance /= 3.280839895; return { distance, unit: r.unit, tight: distance < (r.unit === 'm' ? 1.37 : 4.5) }; }
interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}
const intersects = (a: Rect, b: Rect) => a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
export function rectIntersectsTable(r: Rect, t: SeatingTable, room?: RoomDimensions) {
    if (!intersects(r, getTableRotatedBounds(t, room)))
        return false;
    const d = getTableWorldDims(t, room);
    const polygon = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
        const p = rotate(x * d.width / 2, y * d.height / 2, getEffectiveTableRotation(t));
        return { x: t.x + p.x, y: t.y + p.y };
    });
    const rectangle = [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height }];
    for (const vertices of [polygon, rectangle])
        for (let i = 0; i < 4; i++) {
            const a = vertices[i], b = vertices[(i + 1) % 4], nx = b.y - a.y, ny = a.x - b.x;
            const p = polygon.map(v => v.x * nx + v.y * ny), q = rectangle.map(v => v.x * nx + v.y * ny);
            if (Math.max(...p) < Math.min(...q) || Math.max(...q) < Math.min(...p))
                return false;
        }
    return true;
}
export const rectIntersectsLandmark = (r: Rect, l: RoomLandmark) => intersects(r, l);
export type CanvasItem = SeatingTable | RoomLandmark;
export const canvasSelectionKey = (t: CanvasItem) => ('capacity' in t ? 'table:' : 'landmark:') + t.id;
const bounds = (t: CanvasItem, room?: RoomDimensions): Rect => 'capacity' in t ? getTableRotatedBounds(t, room) : t;
function legal<T extends CanvasItem>(t: T, x: number, y: number, room?: RoomDimensions): T {
 const b=bounds(t,room), table='capacity' in t;
 return {...t,x:Math.round(Math.max(table?Math.max(85,Math.ceil(b.width/2+16)):16,Math.min(table?Math.min(915,Math.floor(984-b.width/2)):984-b.width,x))),y:Math.round(Math.max(table?Math.max(80,Math.ceil(b.height/2+16)):16,Math.min(table?Math.min(7920,Math.floor(7984-b.height/2)):7984-b.height,y)))};
}
export function alignCanvasItems<T extends CanvasItem>(items: T[], mode: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom', room?: RoomDimensions): T[] { if (!items.length)
    return []; const bs = items.map(t => bounds(t, room)), horizontal = ['left', 'center', 'right'].includes(mode), start = Math.min(...bs.map(b => horizontal ? b.x : b.y)), end = Math.max(...bs.map(b => horizontal ? b.x + b.width : b.y + b.height)); return items.map((t, i) => { const b = bs[i], pos = mode === 'left' || mode === 'top' ? start : mode === 'right' || mode === 'bottom' ? end - (horizontal ? b.width : b.height) : (start + end - (horizontal ? b.width : b.height)) / 2; return legal(t, t.x + (horizontal ? pos - b.x : 0), t.y + (horizontal ? 0 : pos - b.y), room); }); }
export function distributeCanvasItems<T extends CanvasItem>(items: T[], axis: 'horizontal' | 'vertical', room?: RoomDimensions): T[] { if (items.length < 3)
    return items.map(t => ({ ...t })); const h = axis === 'horizontal', sorted = [...items].sort((a, b) => (h ? bounds(a, room).x - bounds(b, room).x : bounds(a, room).y - bounds(b, room).y)), bs = sorted.map(t => bounds(t, room)), start = h ? bs[0].x : bs[0].y, last = bs.at(-1)!, end = h ? last.x + last.width : last.y + last.height, gap = (end - start - bs.reduce((s, b) => s + (h ? b.width : b.height), 0)) / (items.length - 1); let cursor = start; const result = new Map<string, T>(); sorted.forEach((t, i) => { const b = bs[i]; result.set(canvasSelectionKey(t), legal(t, t.x + (h ? cursor - b.x : 0), t.y + (h ? 0 : cursor - b.y), room)); cursor += (h ? b.width : b.height) + gap; }); return items.map(t => result.get(canvasSelectionKey(t))!); }
export function computeSmartAlignmentSnap(id: string, x: number, y: number, peers: readonly {
    id: string;
    x: number;
    y: number;
}[], threshold = 10) { const p = peers.filter(t => t.id !== id); const candidates = (axis: 'x' | 'y') => [...p.map(t => t[axis]), ...p.flatMap((a, i) => p.slice(i + 1).flatMap(b => [(a[axis] + b[axis]) / 2, 2 * a[axis] - b[axis], 2 * b[axis] - a[axis]]))]; const snap = (v: number, cs: number[]) => cs.reduce((best, c) => Math.abs(c - v) <= threshold && Math.abs(c - v) < Math.abs(best - v) ? c : best, v + threshold + 1); const sx = snap(x, candidates('x')), sy = snap(y, candidates('y')); return { x: Math.abs(sx - x) <= threshold ? sx : x, y: Math.abs(sy - y) <= threshold ? sy : y }; }

export function migrateLegacySeatIndex(table: SeatingTable, seatIndex: number): number {
 if (table.rotation !== undefined || table.orientation !== 'vertical' || table.shape === 'round' || table.shape === 'pod') return seatIndex;
 const side = table.shape === 'head' ? table.capacity : Math.ceil(table.capacity / 2);
 return seatIndex < side ? side - 1 - seatIndex : side + table.capacity - 1 - seatIndex;
}

export function getTableLegalCenterRange(table: SeatingTable, room?: RoomDimensions) {
 const bounds=getTableRotatedBounds({...table,x:0,y:0},room),chairs=computeChairLayouts({...table,x:0,y:0},room);
 const halfWidth=Math.max(bounds.width/2,...chairs.map(c=>Math.abs(c.worldX)+10));
 const halfHeight=Math.max(bounds.height/2,...chairs.map(c=>Math.abs(c.worldY)+10));
 return {minX:Math.ceil(Math.max(85,halfWidth)),maxX:Math.floor(Math.min(915,1000-halfWidth)),minY:Math.ceil(Math.max(80,halfHeight)),maxY:Math.floor(8000-Math.max(80,halfHeight))};
}

/** Resize the dragged edge while keeping its opposite edge fixed and inside the artboard. */
export function resizeCanvasLandmark(item: RoomLandmark, edge: string, dx: number, dy: number, canvasHeight: number): RoomLandmark {
    const right = item.x + item.width, bottom = item.y + item.height;
    const west = edge.includes('w'), east = edge.includes('e'), north = edge.includes('n'), south = edge.includes('s');
    const width = Math.max(80, Math.min(420, west ? right - 16 : 984 - item.x, item.width + (west ? -dx : east ? dx : 0)));
    const height = Math.max(36, Math.min(180, north ? bottom - 16 : canvasHeight - item.y - 16, item.height + (north ? -dy : south ? dy : 0)));
    return { ...item, x: west ? right - width : item.x, y: north ? bottom - height : item.y, width, height };
}

/** Axis-aligned world boxes match the unrotated HTML name pills. */
export function computeGuestLabelLayouts(table: SeatingTable, room?: RoomDimensions) {
 const boxes: Rect[]=[];
 return computeChairLayouts(table,room).map(chair=>{
  const width=table.capacity>=16?48:100,height=14;
  let box:Rect;
  for(let layer=0;true;layer++) {
   const normalStep=Math.floor(layer/3)*18, tangentStep=[0,16,-16][layer%3];
   const x=chair.anchorX+chair.nx*normalStep-chair.ny*tangentStep,y=chair.anchorY+chair.ny*normalStep+chair.nx*tangentStep;
   const candidate={x:x-(chair.align==='right'?width:chair.align==='center'?width/2:0),y:y-(chair.valign==='bottom'?height:chair.valign==='middle'?height/2:0),width,height};
   if(!boxes.some(other=>intersects(candidate,other))) {box=candidate;break;}
  }
  boxes.push(box);
  return {seatIndex:chair.seatIndex,box};
 });
}

/** Table cores take precedence over chairs at every camera zoom. */
export function hitCanvasGuestTarget(tables: SeatingTable[], room: RoomDimensions, w: {x:number;y:number}, zoom:number): SeatDropTarget {
      for(const table of tables) {
        const d=getTableWorldDims(table,room), angle=-getEffectiveTableRotation(table)*Math.PI/180;
        const dx=w.x-table.x,dy=w.y-table.y,lx=dx*Math.cos(angle)-dy*Math.sin(angle),ly=dx*Math.sin(angle)+dy*Math.cos(angle);
        if(table.shape==='round'?Math.hypot(dx,dy)<=d.width/2*.78:Math.abs(lx)<=d.width*.39&&Math.abs(ly)<=d.height*.39) return {kind:'table',tableId:table.id};
      }
      let target: SeatDropTarget=null,best=32/zoom;
      for(const table of tables) for(const chair of computeChairLayouts(table,room)) {
        const distance=Math.hypot(w.x-chair.worldX,w.y-chair.worldY);
        if(distance<Math.min(best,Math.hypot(chair.worldX-table.x,chair.worldY-table.y)*.45)) {best=distance;target={kind:'seat',tableId:table.id,seatIndex:chair.seatIndex};}
      }
      return target??tables.filter(table=>rectIntersectsTable({x:w.x,y:w.y,width:0,height:0},table,room)).map(table=>({kind:'table' as const,tableId:table.id}))[0]??null;
}
