export function MultiSelectToolbar({ count,twoTables,t,onAction }: {
  count: number;
  twoTables: boolean;
  t: (s: string) => string;
  onAction: (s: string) => void;
}) {
  if(count<2)
    return null;
  return <div role="toolbar" className="absolute top-3 left-1/2 z-40 flex max-w-full -translate-x-1/2 flex-wrap gap-2 rounded-xl border bg-white p-2 text-xs shadow-lg">{['left','center','right','top','middle','bottom','horizontal','vertical',...(twoTables? ['Swap Guests']:[]),'Duplicate','Lock All','Unlock All','Delete'].map(s => <button key={s} onClick={() => onAction(s)}>{t(s)}</button>)}</div>;
}
