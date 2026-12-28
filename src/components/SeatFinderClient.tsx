"use client";
import { translate } from "@/lib/i18n/ui";

import { useLocale } from "./LocaleProvider";
import { useId, useEffect, useRef, useState } from "react";
import {
  formatFinderTableTag, segmentGraphemes, decodeSeatFinderToken, searchSeatFinderGuests,
  type FinderDecodeResult, type SeatFinderData,
} from "@/lib/seat-finder";

const messages = {
  empty: "Scan the event QR code or open the full link from your host.",
  invalid: "This link is incomplete or invalid. Ask your host for a new link.",
  "too-large": "This seating list is too large to open. Please check with your host.",
  "unsupported-browser": "Please open the link in an updated browser or ask your host for your seat.",
};

function GuestSearch({ data }: { data: SeatFinderData }) {
  const clipPrefix = useId();
  const landmarks = data.landmarks ?? [];
  const locale = useLocale();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<SeatFinderData["guests"][number]>();
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches && window.innerWidth >= 640) searchRef.current?.focus();
  }, []);
  const results = searchSeatFinderGuests(data.guests, query);
  const guest = selected ?? (results.length === 1 ? results[0] : undefined);
  const table = guest && data.tables[guest.tableIndex];

  return <>
    <h1 className="font-serif text-3xl font-bold">{data.title || translate(locale, "Welcome")}</h1>
    <p className="mt-1 text-stone-600">{data.subtitle}</p>
    <label className="mt-8 block text-left font-semibold">
      {translate(locale, "Find your seat")}
      <input ref={searchRef} type="search" autoComplete="off" value={query} placeholder={translate(locale, "First or last name")}
        className="placeholder:text-stone-600 mt-2 block w-full min-w-0 rounded-xl border border-stone-300 bg-white p-4 text-base outline-emerald-700"
        onChange={e => { setQuery(e.target.value); setSelected(undefined); }} />
    </label>
    <div aria-live="polite" className="mt-4">
      {guest && table ? (
        <section className="rounded-2xl border border-emerald-900/10 bg-white p-5 shadow-sm">
          {selected && <button className="mb-3 text-sm underline" onClick={() => setSelected(undefined)}>{translate(locale, "Back to results")}</button>}
          <p>{guest.name}</p>
          <h2 className="my-2 font-serif text-4xl font-bold text-emerald-900">{table.name || translate(locale, "Unnamed table")}</h2>
          {guest.seatNumber !== null && <strong>{locale === "zh" ? `第 ${guest.seatNumber} 座` : `Seat ${guest.seatNumber}`}</strong>}
          <svg role="img" aria-label={translate(locale, landmarks.length ? "Your table is highlighted in green; dashed boxes mark room areas" : "Your table is highlighted in green")}
            viewBox={`0 0 ${data.roomWidth} ${data.roomHeight}`}
            className="my-5 w-full rounded-xl bg-stone-50 ring-1 ring-stone-200">
            <defs>{landmarks.map((lm, i) => <clipPath key={i} id={`${clipPrefix}-lm-${i}`}><rect x={lm.x} y={lm.y} width={lm.width} height={lm.height} /></clipPath>)}</defs>
            {landmarks.map((lm, i) => {
              const units = (text: string) => segmentGraphemes(text).reduce((n, g) => n + (/\p{Script=Han}/u.test(g) ? 1.8 : 1), 0);
              const heightCap = lm.height * 0.44;
              const widthCap = Math.max(12, lm.width - 16) / Math.max(1, units(lm.label));
              const fontSize = Math.max(14, Math.min(28, Math.round(Math.min(heightCap, widthCap))));
              let label = lm.label;
              if (fontSize === 14 && units(label) * fontSize > lm.width - 12) {
                const parts = segmentGraphemes(label);
                while (parts.length && units(parts.join("") + "…") * fontSize > lm.width - 12) parts.pop();
                label = parts.join("") + "…";
              }
              return <g key={i} clipPath={`url(#${clipPrefix}-lm-${i})`}>
                <title>{lm.label}</title>
                <rect x={lm.x} y={lm.y} width={lm.width} height={lm.height} rx="10" fill="#f5f5f4" stroke="#a8a29e" strokeWidth="2.5" strokeDasharray="8 6" />
                <text x={lm.x + lm.width / 2} y={lm.y + lm.height / 2} textAnchor="middle" dominantBaseline="central" fontSize={fontSize} fill="#57534e">{label}</text>
              </g>;
            })}
            {data.tables.map((t, i) => {
              const tag = formatFinderTableTag(t.name, i);
              return i === guest.tableIndex ? null : <g key={i}>{t.shape && t.width && t.height ? (t.shape === "round" ? <ellipse cx={t.x} cy={t.y} rx={t.width/2} ry={t.height/2} fill="#d6d3d1" transform={`rotate(${t.rotation ?? 0} ${t.x} ${t.y})`} /> : <rect x={t.x-t.width/2} y={t.y-t.height/2} width={t.width} height={t.height} rx={t.shape === "pod" ? 10 : 3} fill="#d6d3d1" transform={`rotate(${t.rotation ?? 0} ${t.x} ${t.y})`} />) : <circle cx={t.x} cy={t.y} r="34" fill="#d6d3d1" />}<text x={t.x} y={t.y} textAnchor="middle" dominantBaseline="central" fontSize={tag.length > 2 ? 22 : 26} fill="#292524" fontWeight="700">{tag}</text></g>;
            })}
            <circle cx={table.x} cy={table.y} r="64" className="motion-safe:animate-pulse" fill="#6ee7b7" />
            {table.shape && table.width && table.height ? (table.shape === "round" ? <ellipse cx={table.x} cy={table.y} rx={table.width/2} ry={table.height/2} fill="#047857" /> : <rect x={table.x-table.width/2} y={table.y-table.height/2} width={table.width} height={table.height} rx={table.shape === "pod" ? 10 : 3} fill="#047857" transform={`rotate(${table.rotation ?? 0} ${table.x} ${table.y})`} />) : <circle cx={table.x} cy={table.y} r="38" fill="#047857" />}
            <text x={table.x} y={table.y} textAnchor="middle" dominantBaseline="central" fontSize={formatFinderTableTag(table.name, guest.tableIndex).length > 2 ? 24 : 28} fill="#ffffff" fontWeight="700">{formatFinderTableTag(table.name, guest.tableIndex)}</text>
          </svg>
          <p className="mb-4 text-xs text-stone-600">{translate(locale, landmarks.length ? "Green circle = your table · Dashed boxes = stage & entrance" : "Green circle = your table")}</p>
          {data.showTablemates && <div>
            <h3 className="font-semibold">{translate(locale, "Seated with\u2026")}</h3>
            <ul>{data.guests.filter(g => g !== guest && g.tableIndex === guest.tableIndex)
              .map((g, i) => <li key={i}>{g.name}</li>)}</ul>
          </div>}
        </section>
      ) : results.length ? results.map((g, i) => (
        <button key={i} className="mb-2 block w-full rounded-xl bg-white p-4 text-left shadow-sm"
          onClick={() => setSelected(g)}>
          <strong>{g.name}</strong> · {data.tables[g.tableIndex].name}
          {g.seatNumber !== null && ` · ${locale === "zh" ? `第 ${g.seatNumber} 座` : `Seat ${g.seatNumber}`}`}
        </button>
      )) : query.trim() ? translate(locale, "No matches. Try part of your name.") : null}
    </div>
  </>;
}

export default function SeatFinderClient() {
  const locale = useLocale();
  const [result, setResult] = useState<FinderDecodeResult>();
  useEffect(() => {
    let seq = 0;
    function load() {
      const job = ++seq;
      setResult(undefined);
      const hash = window.location.hash;
      if (hash && !hash.startsWith("#f=")) {
        setResult({ ok: false, error: "invalid" });
        return;
      }
      void decodeSeatFinderToken(hash.slice(3)).then(next => {
        if (job === seq) setResult(next);
      });
    }
    load();
    window.addEventListener("hashchange", load);
    return () => { seq++; window.removeEventListener("hashchange", load); };
  }, []);
  return <div data-clarity-mask="true" className="mx-auto w-full max-w-lg px-5 py-6 sm:py-12 text-center [overflow-wrap:anywhere]">
    <style>{'body > header, body > footer { display: none }'}</style>
    <p className="mb-5 text-xs font-semibold tracking-widest text-emerald-800 uppercase">{translate(locale, "Guest Seat Finder")}</p>
    {result?.ok ? <GuestSearch key={window.location.hash} data={result.data} /> :
      <p role="status">{result ? translate(locale, messages[result.error]) : translate(locale, "Opening seating list…")}</p>}
  </div>;
}
