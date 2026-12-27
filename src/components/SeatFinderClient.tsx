"use client";
import { translate } from "@/lib/i18n/ui";

import { useLocale } from "./LocaleProvider";
import { useEffect, useRef, useState } from "react";
import {
  decodeSeatFinderToken, searchSeatFinderGuests,
  type FinderDecodeResult, type SeatFinderData,
} from "@/lib/seat-finder";

const messages = {
  empty: "Scan the event QR code or open the full link from your host.",
  invalid: "This link is incomplete or invalid. Ask your host for a new link.",
  "too-large": "This seating list is too large to open. Please check with your host.",
  "unsupported-browser": "Please open the link in an updated browser or ask your host for your seat.",
};

function GuestSearch({ data }: { data: SeatFinderData }) {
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
          <svg role="img" aria-label={locale === "zh" ? "您的桌位以绿色标出" : "Your table is highlighted in green"}
            viewBox={`0 0 ${data.roomWidth} ${data.roomHeight}`}
            className="my-5 w-full rounded-xl bg-stone-50 ring-1 ring-stone-200">
            {data.tables.map((t, i) => <circle key={i} cx={t.x} cy={t.y} r="32" fill="#d6d3d1" />)}
            <circle cx={table.x} cy={table.y} r="64" className="motion-safe:animate-pulse" fill="#6ee7b7" />
            <circle cx={table.x} cy={table.y} r="35" fill="#047857" />
          </svg>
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
