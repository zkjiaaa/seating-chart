import type { CanvasLodLevel } from './types';
export interface CanvasCamera {
    panX: number;
    panY: number;
    zoom: number;
}
export const MANUAL_MIN_ZOOM = 0.25;
export const MANUAL_MAX_ZOOM = 2.5;
export const screenToWorld = (c: CanvasCamera, x: number, y: number) => ({ x: (x - c.panX) / c.zoom, y: (y - c.panY) / c.zoom });
export const worldToScreen = (c: CanvasCamera, x: number, y: number) => ({ x: c.panX + x * c.zoom, y: c.panY + y * c.zoom });
export const clampManualCanvasZoom = (z: number) => Math.max(.25, Math.min(2.5, Number.isFinite(z) ? z : 1));
export function stepCanvasZoom(z: number, direction: 'in' | 'out' | number) { const steps = [.25, .5, .75, 1, 1.25, 1.5, 2, 2.5]; return (direction === 'in' || typeof direction === 'number' && direction > 0) ? steps.find(s => s > z + 1e-9) ?? 2.5 : [...steps].reverse().find(s => s < z - 1e-9) ?? .25; }
export function zoomCameraAtPoint(c: CanvasCamera, z: number, x: number, y: number, minZoom = .25): CanvasCamera { const p = screenToWorld(c, x, y); z = Math.max(minZoom, Math.min(2.5, z)); return { panX: x - p.x * z, panY: y - p.y * z, zoom: z }; }
export function computeFitCamera(w: number, h: number, canvasH: number, padding = 32): CanvasCamera { const zoom = Math.max(.0001, Math.min((w - padding * 2) / 1000, (h - padding * 2) / canvasH)); return { zoom, panX: (w - 1000 * zoom) / 2, panY: (h - canvasH * zoom) / 2 }; }
export function compensateCameraForDockedPanel(c: CanvasCamera, prev: number, next: number, right: number, margin = 32) { return next > 0 && next < prev ? { ...c, panX: c.panX - Math.max(0, c.panX + right * c.zoom - next + margin) } : { ...c }; }
export function resolveLodLevelWithHysteresis(z: number, prev: CanvasLodLevel): CanvasLodLevel { if (z < .62)
    return 1; if (z > 1.18)
    return 3; if (prev === 1)
    return z > .68 ? 2 : 1; if (prev === 3)
    return z < 1.12 ? 2 : 3; return 2; }
export function computeMinimapLayout(w: number, h: number, canvasH: number, pad = 10) { const scale = Math.max(.0001, Math.min((w - 2 * pad) / 1000, (h - 2 * pad) / canvasH)); return { scale, offsetX: (w - 1000 * scale) / 2, offsetY: (h - canvasH * scale) / 2, width: 1000 * scale, height: canvasH * scale }; }
export function minimapPointToCamera(c: CanvasCamera, w: number, h: number, l: ReturnType<typeof computeMinimapLayout>, x: number, y: number) { return { ...c, panX: w / 2 - (x - l.offsetX) / l.scale * c.zoom, panY: h / 2 - (y - l.offsetY) / l.scale * c.zoom }; }
