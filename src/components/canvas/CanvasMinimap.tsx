import type { CanvasCamera } from '@/lib/canvas-camera';
import { computeMinimapLayout,minimapPointToCamera } from '@/lib/canvas-camera';
import type { SeatingPlan,CanvasToolMode } from '@/lib/types';

const controlClass = 'rounded-md px-1.5 py-0.5 text-stone-700 hover:bg-stone-100 aria-pressed:bg-[#3d5a4c] aria-pressed:text-white';

export function CanvasMinimap({ minimapPointer,onBegin,onEnd,plan,height,camera,width,viewportHeight,tool,onTool,onCamera,onFit,t }: {
  minimapPointer: {readonly current:number|null};
  onBegin:(pointerId:number)=>boolean;
  onEnd:(pointerId:number)=>void;
  plan: SeatingPlan;
  height: number;
  camera: CanvasCamera;
  width: number;
  viewportHeight: number;
  tool: CanvasToolMode;
  onTool: (v: CanvasToolMode) => void;
  onCamera: (c: CanvasCamera) => void;
  onFit: () => void;
  t: (s: string) => string;
}) {
  const end=(e: React.PointerEvent<SVGSVGElement>) => {
    if(e.pointerId===minimapPointer.current) onEnd(e.pointerId);
  };
  const l=computeMinimapLayout(160,100,height);
  return <div data-canvas-minimap className="absolute bottom-3 right-3 z-30 hidden sm:block rounded-xl border bg-white/95 p-2 shadow-lg">
    <svg width="160" height="100" className="touch-none" onPointerDown={e => {
      if(minimapPointer.current!==null || !onBegin(e.pointerId)) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const r=e.currentTarget.getBoundingClientRect();
      onCamera(minimapPointToCamera(camera,width,viewportHeight,l,e.clientX-r.left,e.clientY-r.top));
    }} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onPointerMove={e => {
      if(e.pointerId!==minimapPointer.current || !e.currentTarget.hasPointerCapture(e.pointerId))
        return;
      const r=e.currentTarget.getBoundingClientRect();
      onCamera(minimapPointToCamera(camera,width,viewportHeight,l,e.clientX-r.left,e.clientY-r.top));
    }}>
      <rect x={l.offsetX} y={l.offsetY} width={l.width} height={l.height} fill="#fffefb" stroke="#a8a29e" />{plan.tables.map(a => <circle key={a.id} cx={l.offsetX+a.x*l.scale} cy={l.offsetY+a.y*l.scale} r="2" fill="#3d5a4c" />)}<rect x={l.offsetX-camera.panX/camera.zoom*l.scale} y={l.offsetY-camera.panY/camera.zoom*l.scale} width={width/camera.zoom*l.scale} height={viewportHeight/camera.zoom*l.scale} fill="#3d5a4c22" stroke="#3d5a4c" />
    </svg>
    <div className="mt-1.5 flex items-center justify-between gap-1 text-[11px] font-semibold">
      <button type="button" className={controlClass} title={t('Drag to pan')} aria-label={t('Drag to pan')} aria-pressed={tool==='hand'} onClick={() => onTool('hand')}>{t('Pan')} (H)</button>
      <button type="button" className={controlClass} title={t('Select multiple tables')} aria-label={t('Select multiple tables')} aria-pressed={tool==='select'} onClick={() => onTool('select')}>{t('Box')} (V)</button>
      <button type="button" className={controlClass} onClick={onFit}>{t('Fit')}</button>
    </div>
  </div>;
}
