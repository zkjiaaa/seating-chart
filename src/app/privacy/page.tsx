import type { Metadata } from "next";
import Link from "next/link";
import {
  buildPageMetadata,
  STUDIO_URL,
  SUPPORT_EMAIL,
  SUPPORT_MAILTO,
} from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Privacy & Local Storage Policy",
  description:
    "How Seating Chart Maker handles browser-local guest lists, optional share links, and aggregate analytics.",
  path: "/privacy",
  keywords: ["seating chart privacy", "local storage seating planner"],
});

export default function PrivacyPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-serif text-3xl font-bold text-stone-900">
        Privacy & Local Storage Policy
      </h1>
      <p className="mt-2 text-sm text-stone-500">Last updated: December 24, 2026</p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-stone-700">
        <section>
          <h2 className="font-serif text-xl font-bold text-stone-900">
            1. Guest lists stay on your device
          </h2>
          <p className="mt-2">
            Seating Chart Maker runs entirely in your browser. Guest names, dietary notes,
            keep-apart rules, and floor-plan positions are saved only in your browser&apos;s
            local storage so your draft stays intact between visits. We do not store guest
            rosters on a remote server.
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
            4. Optional Print-Ready Pass payments
          </h2>
          <p className="mt-2">
            If you choose to purchase the optional one-time Print-Ready Pass, payments and
            receipts are handled directly by Creem (Merchant of Record). When you activate,
            re-verify, restore your unlock session, or release a device slot in Export &
            Print, our verification endpoint receives only your license key, an optional device
            instance ID (<code>instanceId</code>), or a cached signed session token (
            <code>sessionToken</code>) — never your guest list, dietary notes, or table
            assignments. After a successful check, our server issues a short-lived
            cryptographically signed unlock session token (HMAC-SHA256); your browser caches it
            for at most 30 days and sends it back to the server when re-opening Export & Print
            to restore the unlock without a new device activation. This is a commercial unlock
            gate for the print formats — not server-side DRM: all PDF/PNG rendering still
            happens locally in your browser, and no guest data ever leaves your device.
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
