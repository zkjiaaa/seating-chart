import type { Metadata } from "next";
import Link from "next/link";
import {
  buildPageMetadata,
  STUDIO_URL,
  SUPPORT_EMAIL,
  SUPPORT_MAILTO,
} from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Privacy & Chart Storage Policy",
  description:
    "How Seating Chart Maker handles local drafts, cloud charts, optional share links, and aggregate analytics.",
  path: "/privacy",
  keywords: ["seating chart privacy", "local storage seating planner"],
});

export default function PrivacyPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-serif text-3xl font-bold text-stone-900">
        Privacy & Chart Storage Policy
      </h1>
      <p className="mt-2 text-sm text-stone-500">Last updated: December 24, 2026</p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-stone-700">
        <section>
          <h2 className="font-serif text-xl font-bold text-stone-900">
            1. Where your charts are stored
          </h2>
          <p className="mt-2">
            When signed out, your draft stays entirely in this browser and is never uploaded.
            After Google sign-in, new charts and edits to cloud charts save automatically
            to Cloudflare D1, including guest names, dietary notes, keep-apart rules and
            layouts. Sync up to 20 charts across devices for free. Delete any chart
            from My Charts at any time. Existing local drafts stay on this device unless
            you choose Sign in to sync, Save to Cloud, or Duplicate to Cloud.
          </p>
        </section>

        <section>
          <h2 className="font-serif text-xl font-bold text-stone-900">
            2. Share links and JSON backups
          </h2>
          <p className="mt-2">
            When you click Share, your seating plan is encoded directly into the URL fragment
            (the text after <code>#plan=</code>). URL fragments are not transmitted in HTTP
            requests to our hosting provider. The encoded link contains your complete plan:
            the full guest list with names, groups, household/party labels, entrée choices,
            dietary and allergy notes, table assignments, and Keep-Apart rules. Anyone who
            has the full link can view all of it, so share links only with co-organizers you
            trust.
          </p>
          <p className="mt-2">
            Guest Seat Finder links store the event title and subtitle, table layout,
            table names and all seated guests’ names and seats in <code>#f=</code>.
            Anyone can forward a link. Hiding tablemates changes only the result card.
            Meals, needs, notes and Keep-Apart rules are excluded. We disable Google
            Analytics, Cloudflare Web Analytics and Microsoft Clarity on <code>/find</code>.
          </p>
        </section>

        <section>
          <h2 className="font-serif text-xl font-bold text-stone-900">
            3. Aggregate analytics and session masking
          </h2>
          <p className="mt-2">
            On our production domain (<code>seating.215lab.com</code>), we use Cloudflare Web
            Analytics, Google Analytics 4, and Microsoft Clarity to measure page views, layout
            errors, and export completion counts. Every guest input, roster list, floor plan,
            and print preview is marked with <code>data-clarity-mask=&quot;true&quot;</code> so
            personal guest names are masked from session replays.
          </p>
        </section>

        <section>
          <h2 className="font-serif text-xl font-bold text-stone-900">
            4. Google sign-in and optional Print-Ready Pass payments
          </h2>
          <p className="mt-2">
            Planning is free without signing in. If you sign in, Google provides
            your account identifier (<code>sub</code>), email, name and profile picture.
            Creem handles payments and receipts as Merchant of Record. We retain
            account details, Creem order IDs, checkout and refund records in Cloudflare D1
            for as long as needed to restore access, resolve disputes and meet
            recordkeeping obligations. To request deletion, email{" "}
            <a className="underline" href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a>.
          </p>
          <p className="mt-2">
            We use HttpOnly cookies for sign-in verification (<code>seating_oauth</code>,
            up to 10 minutes) and your signed-in session (<code>seating_session</code>,
            up to 30 days). Your tab can store export settings and a shared plan fragment
            in session storage for return trips. We accept those settings for 30 minutes.
            If your session expires and you choose to sign in again from the recovery
            banner, this tab can also store unsaved edits for up to 30 minutes.
            Only the same account can resume syncing them. Sign-out clears pending recovery data.
          </p>
        </section>

        <section>
          <h2 className="font-serif text-xl font-bold text-stone-900">
            5. Contact
          </h2>
          <p className="mt-2">
            Seating Chart Maker is built by{" "}
            <a href={STUDIO_URL} rel="noopener" className="underline hover:text-stone-950">
              215lab
            </a>
            . Questions about this tool or privacy practices can be emailed to{" "}
            <a
              href={SUPPORT_MAILTO}
              className="font-medium text-[#3d5a4c] underline hover:text-[#2f473c]"
            >
              {SUPPORT_EMAIL}
            </a>
            . See also our{" "}
            <Link href="/terms" className="underline hover:text-stone-950">
              Terms of Service
            </Link>{" "}
            (including the{" "}
            <Link href="/terms#refunds" className="underline hover:text-stone-950">
              refund policy
            </Link>
            ) and{" "}
            <Link href="/pricing" className="underline hover:text-stone-950">
              pricing details
            </Link>
            .
          </p>
        </section>

        <div className="pt-4">
          <Link
            href="/"
            className="inline-flex rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-[#faf8f4]"
          >
            Back to Seating Chart Maker
          </Link>
        </div>
      </div>
    </article>
  );
}
