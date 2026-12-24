"use client";

import Link from "next/link";
import { Check } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { SeatingPlan } from "@/lib/types";
import { useAuth } from "./AuthProvider";
import { PRO_PASS_PRICE } from "@/lib/pricing";
import {
  buildGoogleLoginUrl, checkoutFailure, snapshotSharedPlan,
  savePendingReturn, startCreemCheckout, type ExportOptions,
} from "@/lib/auth-client";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/seo";

const FREE_FEATURES = [
  "Full drag-and-drop planner (up to 400 guests, 60 tables)",
  "The Knot, Zola, WithJoy & Excel RSVP CSV upload + bulk paste",
  "Household keep-together binding, locked seats & Keep-Apart alerts",
  "Signed out: browser-only drafts without uploads",
  "Google sign-in: sync up to 20 charts across devices with Cloudflare D1 and delete anytime",
  "JSON backup & shareable plan links",
  'Watermark-free Catering Roster CSV, US Letter / A4 Catering PDF, Minimalist Letter / A4 Poster PDF & Tent Place Cards PDF',
];

const PRO_FEATURES = [
  'Print-shop 18×24" & 24×36" foam-board seating posters (PDF)',
  "All 6 stationery themes (Minimal free + 5 premium themes: Classic Ivory, Botanical Sage, Black-Tie Gold, Terracotta Arch, Romantic Editorial)",
  "2D Venue Setup Floor Plan (PDF & PNG) with room dimensions, rental specs, high chairs & wheelchair markers",
  'Matching 5×7" Table Number Signs PDF (2 per sheet)',
  "Unlimited re-exports for last-minute RSVP changes",
  "Permanent unlock across devices with the same Google account",
];

function FeatureList({ items, muted }: { items: string[]; muted?: boolean }) {
  return (
    <ul className="mt-5 space-y-2.5">
      {items.map((item) => (
        <li key={item} className="flex items-start gap-2.5">
          <Check
            className={`mt-0.5 h-4 w-4 shrink-0 ${muted ? "text-stone-400" : "text-[#3d5a4c]"}`}
            aria-hidden="true"
          />
          <span
            className={`text-sm leading-relaxed ${muted ? "text-stone-600" : "text-stone-700"}`}
          >
            {item}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function PricingComparison({
  compact = false,
}: {
  compact?: boolean;
}) {
  return (
    <section id="pricing" className="scroll-mt-20">
      <div className="text-center">
        <h2 className="font-serif text-2xl font-bold text-stone-900 sm:text-3xl">
          Free planner, one honest upgrade
        </h2>
        <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-stone-600">
          Everything you need to seat your guests prints free with no watermark.
          The {PRO_PASS_PRICE} Print-Ready Pass is a one-time add-on for
          print-shop formats — never a subscription.
        </p>
      </div>

      <div className="mt-8 grid gap-5 md:grid-cols-2">
        {/* Free Forever */}
        <div className="flex flex-col rounded-2xl border border-stone-200 bg-white p-6 sm:p-7">
          <div>
            <h3 className="text-base font-semibold text-stone-900">Free Forever</h3>
            <p className="mt-1.5 font-serif text-3xl font-bold text-stone-900">$0</p>
            <p className="mt-1 text-xs text-stone-500">
              No sign-up. No watermark. Signed-out guest lists stay on this device.
            </p>
          </div>
          <FeatureList items={FREE_FEATURES} muted />
          {!compact && (
            <div className="mt-6 pt-1">
              <Link
                href="/"
                className="flex w-full items-center justify-center rounded-xl border border-stone-300 bg-white px-4 py-3 text-sm font-semibold text-stone-900 transition-colors hover:border-stone-500 hover:bg-stone-50"
              >
                Start Free Planner
              </Link>
            </div>
          )}
        </div>

        {/* Print-Ready Pass */}
        <div className="flex flex-col rounded-2xl border-2 border-[#3d5a4c] bg-white p-6 shadow-sm sm:p-7">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-stone-900">Print-Ready Pass</h3>
              <span className="rounded-full bg-[#f0f5f2] px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-[#2e4a3e] uppercase">
                One-Time
              </span>
            </div>
            <p className="mt-1.5 font-serif text-3xl font-bold text-stone-900">
              {PRO_PASS_PRICE}
              <span className="ml-1.5 align-middle text-sm font-normal text-stone-500">
                One-Time · No subscription
              </span>
            </p>
            <p className="mt-1 text-xs text-stone-500">
              Unlocks print-shop formats inside the same planner.
            </p>
          </div>
          <FeatureList items={PRO_FEATURES} />

          <div className="mt-6 space-y-3 pt-1">
            <PassAction />
            {compact && (
              <Link href="/pricing" className="block text-center text-sm underline">
                Full pricing &amp; refund details
              </Link>
            )}
            {compact && (
              <p className="text-center text-[11px] leading-relaxed text-stone-500">
                You can preview every Pro format and theme right above in{" "}
                <strong className="font-semibold text-stone-700">Export &amp; Print</strong>{" "}
                using your current guest list before deciding.
              </p>
            )}
          </div>
        </div>
      </div>

      <p className="mt-6 text-center text-xs leading-relaxed text-stone-500">
        Payments, taxes &amp; invoices handled by Creem (Merchant of Record) ·{" "}
        <Link
          href="/terms#refunds"
          className="font-medium text-stone-700 underline hover:text-stone-950"
        >
          14-day refund policy
        </Link>{" "}
        · Support:{" "}
        <a
          href={SUPPORT_MAILTO}
          className="font-medium text-stone-700 underline hover:text-stone-950"
        >
          {SUPPORT_EMAIL}
        </a>
      </p>
    </section>
  );
}

export function PassAction({ exportOptions, sharedPlan }: {
  exportOptions?: ExportOptions;
  sharedPlan?: SeatingPlan | null;
}) {
  const { authenticated, purchaseReady, authReady, hasPro, refreshAuth, sharedPlanRef } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReturnType<typeof checkoutFailure>>();
  const attempt = useRef<AbortController | null>(null);
  const style = "flex w-full justify-center rounded-xl bg-[#3d5a4c] px-4 py-3 text-sm font-semibold text-white hover:bg-[#2f473c]";

  // The modal unmounts PassAction on close and on every switch to a free format.
  useLayoutEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", restore);
    return () => {
      attempt.current?.abort();
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  async function buy() {
    const pathname = window.location.pathname;
    const pending = {
      pathname, reopenExport: !!exportOptions, exportOptions,
      sharedPlanSnapshot: snapshotSharedPlan(sharedPlan === undefined ? sharedPlanRef.current : sharedPlan),
    };
    if (!authenticated || error?.signIn) {
      savePendingReturn({ ...pending, autoCheckout: purchaseReady });
      window.location.assign(buildGoogleLoginUrl(pathname));
      return;
    }
    attempt.current?.abort();
    const controller = new AbortController();
    attempt.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const result = await startCreemCheckout(controller.signal);
      if (controller.signal.aborted) return;
      if ("alreadyUnlocked" in result) {
        const verified = await refreshAuth();
        if (controller.signal.aborted) return;
        if (!verified) setError({ signIn: false, message: "Please refresh to verify your pass." });
        setBusy(false);
        return;
      }
      if (new URL(result.checkoutUrl).protocol !== "https:") throw new Error();
      savePendingReturn({ ...pending, autoCheckout: false });
      window.location.assign(result.checkoutUrl);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(checkoutFailure(err));
      setBusy(false);
    }
  }

  if (hasPro) return <Link href="/" className={style}>Print-Ready Pass Active — Open Planner</Link>;
  if (!purchaseReady && !(exportOptions && authReady && !authenticated)) {
    return exportOptions ? (
      <p className="text-sm">Pro preview · Contact support for purchase help.</p>
    ) : (
      <>
        <Link href="/" className={style}>Open Planner to Preview Pro</Link>
        <a href={SUPPORT_MAILTO} className="block text-center text-sm underline">{SUPPORT_EMAIL}</a>
      </>
    );
  }
  return (
    <>
      <button type="button" className={style} disabled={busy} onClick={buy}>
        {busy ? "Opening checkout…" : error?.signIn ? "Continue with Google"
          : error ? "Retry" : authenticated
          ? `Buy Print-Ready Pass (${PRO_PASS_PRICE})`
          : purchaseReady ? `Continue with Google — ${PRO_PASS_PRICE} One-Time`
          : "Sign in with Google to restore your pass"}
      </button>
      {error && <p role="alert" className="text-sm text-red-700">{error.message}{" "}
        <a href={SUPPORT_MAILTO} className="underline">{SUPPORT_EMAIL}</a>
      </p>}
    </>
  );
}
