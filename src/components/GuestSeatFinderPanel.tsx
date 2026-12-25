"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { buildSeatFinderQr, encodeSeatFinderToken, renderQrSignPng } from "@/lib/seat-finder";
import type { SeatingPlan } from "@/lib/types";

interface Props {
  plan: SeatingPlan;
  showTablemates: boolean;
  onChange: (show: boolean) => void;
  download: (blob: Blob, name: string) => void;
}

const errors = {
  "no-seated-guests": "Seat at least one guest to create a link.",
  "payload-too-large": "This plan exceeds Finder limits. Check name lengths, table sizes and guest count.",
  "token-too-large": "The link is too long. Try a smaller guest list or shorter names.",
};

export default function GuestSeatFinderPanel({ plan, showTablemates, onChange, download }: Props) {
  const finderJobSeqRef = useRef(0);
  const [link, setLink] = useState<{ url: string; href: string; qr: ReturnType<typeof buildSeatFinderQr> }>();
  const [message, setMessage] = useState("");
  const [source, setSource] = useState({ plan, showTablemates });
  if (source.plan !== plan || source.showTablemates !== showTablemates) {
    setSource({ plan, showTablemates });
    setLink(undefined);
    setMessage("");
  }

  useLayoutEffect(() => {
    const job = ++finderJobSeqRef.current;
    void encodeSeatFinderToken(plan, { showTablemates }).then(result => {
      if (job !== finderJobSeqRef.current) return;
      if (!result.ok) return setMessage(errors[result.reason]);
      const href = "/find#f=" + result.token;
      const url = window.location.origin + href;
      setLink({ url, href, qr: buildSeatFinderQr(url) });
    }).catch(() => {
      if (job === finderJobSeqRef.current) setMessage("Unable to create this link. Try an updated browser.");
    });
    return () => { finderJobSeqRef.current = job + 1; };
  }, [plan, showTablemates]);

  async function perform(action: "copy" | "png") {
    if (!link) return;
    const job = finderJobSeqRef.current;
    try {
      if (action === "copy") {
        await navigator.clipboard.writeText(link.url);
        if (job === finderJobSeqRef.current) setMessage("Link copied.");
      } else {
        const blob = await renderQrSignPng(link.qr, plan.title, plan.subtitle);
        if (job === finderJobSeqRef.current) download(blob, "find-your-seat.png");
      }
    } catch {
      if (job === finderJobSeqRef.current) setMessage("Action failed. Copy the link manually or try another browser.");
    }
  }

  const button = "rounded-lg border border-stone-300 bg-white px-4 py-3 text-sm font-semibold text-[#233d32] disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#3d5a4c]";
  const qr = link?.qr;
  return <section data-clarity-mask="true" className="mx-auto grid max-w-4xl gap-6 p-5 md:grid-cols-[2fr_3fr]">
    <div className="self-start rounded-2xl bg-white p-4 text-center shadow-sm">
      <h3 className="font-serif text-2xl font-bold">Find your seat</h3>
      {qr?.ok && <div className="mx-auto max-w-xs" role="img" aria-label="Guest Seat Finder QR code"
        dangerouslySetInnerHTML={{ __html: qr.svg }} />}
      <p className="text-sm text-stone-600">{!qr ? "QR preview" : !qr.ok ? "QR unavailable for this link. Share the link directly." :
        qr.density === "dense" ? "Dense QR code. Print large and test before sharing." : "Scan to test before printing."}</p>
    </div>
    <div className="min-w-0 space-y-4">
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" checked={showTablemates} onChange={e => onChange(e.target.checked)} />
        Show tablemates
      </label>
      <p className="rounded-xl bg-amber-50 p-4 text-sm leading-relaxed text-amber-950">
        Anyone with this link can look up all seated guests’ names, table names, and seat numbers
        (plus the event title and subtitle). Turning off tablemates only hides them on the result card.
        Links can be forwarded. Meal choices, dietary or accessibility needs, private notes, and Keep-Apart rules are never included.
      </p>
      {link && <input className="w-full rounded-lg border bg-white p-2 text-sm" aria-label="Guest link"
        readOnly value={link.url} onFocus={e => e.target.select()} />}
      <div className="flex flex-wrap items-center gap-2">
        <button disabled={!link} className={button.replace("focus-visible:ring-inset focus-visible:ring-[#3d5a4c]", "focus-visible:ring-white/90 focus-visible:ring-offset-2 focus-visible:ring-offset-[#233d32]") + " !bg-[#233d32] !text-white"} onClick={() => perform("copy")}>Copy Guest Link</button>
        {link ? <a href={link.href} target="_blank" rel="noopener noreferrer" className={button}>Preview Guest View ↗</a>
          : <button disabled className="text-sm opacity-40">Preview Guest View ↗</button>}
        <button disabled={!qr?.ok} className={button} onClick={() => perform("png")}>Download QR sign (PNG)</button>
        <button disabled={!qr?.ok} className={button} onClick={() => {
          if (qr?.ok) download(new Blob([qr.svg], { type: "image/svg+xml" }), "seat-finder.svg");
        }}>Download QR (SVG)</button>
      </div>
      <p role="status" className="text-sm">{message || (!link && "Preparing link…")}</p>
    </div>
  </section>;
}
