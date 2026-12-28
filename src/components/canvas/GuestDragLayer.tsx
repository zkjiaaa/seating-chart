import type { SeatDropAction } from "@/lib/canvas-interaction";
export function GuestDragLayer({ x,y,label,action,t,household }: {
  household?: boolean;
  x: number;
  y: number;
  label: string;
  action: SeatDropAction;
  t: (s: string) => string;
}) {
  const labels: Record<SeatDropAction,string>={ 'none': '','blocked-conflict': 'Keep apart conflict','seat-empty': 'Seat guest','seat-household': 'Seat household','swap-seats': '⇄ Swap','replace-to-unseated': 'Replace to unseated','blocked-locked-source': 'Unlock first','blocked-locked-target': '🔒 Locked seat — cannot replace','blocked-capacity': 'Not enough seats' };
  return <div data-clarity-mask="true" className="pointer-events-none fixed z-[100] rounded-xl border bg-white px-4 py-2 shadow-xl" style={{ left: x+16,top: y+16,boxShadow: household? '4px 4px 0 #ddd,8px 8px 0 #eee':undefined }}>{label}<div>{t(labels[action])}</div>
  </div>;
}
