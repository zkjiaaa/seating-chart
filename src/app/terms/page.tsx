import type { Metadata } from "next";
import Link from "next/link";
import { PRO_PASS_PRICE } from "@/lib/pricing";
import {
  buildPageMetadata,
  SUPPORT_EMAIL,
  SUPPORT_MAILTO,
} from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Terms of Service & Refund Policy",
  description: `Terms for using Seating Chart Maker on seating.215lab.com, including the ${PRO_PASS_PRICE} one-time Print-Ready Pass linked to your Google account, Creem Merchant of Record payments, and our 14-day refund policy.`,
  path: "/terms",
  keywords: ["seating chart terms of service", "seating chart refund policy"],
});

const SECTIONS = [
  { id: "acceptance", label: "1. Acceptance & Scope" },
  { id: "free-planner", label: "2. Free Planner & Ownership of Your Exports" },
  { id: "print-ready-pass", label: "3. Print-Ready Pass & Google Sign-In" },
  { id: "payments", label: "4. Payments, Taxes & Merchant of Record" },
  { id: "refunds", label: "5. Refund Policy" },
  { id: "acceptable-use", label: "6. Acceptable Use & Warranty Disclaimer" },
  { id: "support", label: "7. Customer Support & Contact" },
];

export default function TermsPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-serif text-3xl font-bold text-stone-900">
        Terms of Service &amp; Refund Policy
      </h1>
      <p className="mt-2 text-sm text-stone-500">Last updated: December 24, 2026</p>

      <nav className="mt-6" aria-label="Terms sections">
        <ol className="space-y-1 rounded-2xl border border-stone-200 bg-white p-5 text-sm">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                className="text-stone-700 underline-offset-2 hover:text-[#3d5a4c] hover:underline"
              >
                {s.label}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="mt-8 space-y-8 text-sm leading-relaxed text-stone-700">
        <section id="acceptance" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
            1. Acceptance &amp; Scope
          </h2>
          <p className="mt-2">
            These terms govern your use of{" "}
            <span className="font-medium">seating.215lab.com</span> (the
            &quot;Service&quot;), operated by 215lab (&quot;we&quot;,
            &quot;us&quot;). By using the Service you agree to these terms. The
            Service is a browser-based seating chart planner for weddings,
            banquets, classrooms, and other events. If you do not agree, please
            stop using the Service.
          </p>
        </section>

        <section id="free-planner" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
            2. Free Planner &amp; Ownership of Your Exports
          </h2>
          <p className="mt-2">
            The core planner is free to use without an account. While signed out,
            your charts stay entirely in your browser without uploads. With Google sign-in,
            new cloud charts save automatically to Cloudflare D1. You can sync up to
            20 charts across devices and delete them anytime in My Charts. You retain all
            rights to the seating plans you build and the files you export. We
            claim no ownership over your content and never sell or share it.
          </p>
        </section>

        <section id="print-ready-pass" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
            3. Print-Ready Pass ({PRO_PASS_PRICE} One-Time) &amp; Google Sign-In
          </h2>
          <p className="mt-2">
            The optional Print-Ready Pass is a one-time {PRO_PASS_PRICE} purchase that
            unlocks print-shop export formats (18×24&quot; and 24×36&quot;
            poster PDFs, all 6 stationery themes, the 2D Venue Setup Floor
            Plan, and 5×7&quot; table number signs). It is not a subscription:
            there is no recurring charge and no auto-renewal.
          </p>
          <p className="mt-2">
            Sign in with Google before checkout. The pass grants permanent access
            on seating.215lab.com through the Google account used for purchase.
            Sign in with the same account on another browser or device to restore
            access. Cloud sync is free. Local drafts stay in the original browser unless you choose to sync them.
          </p>
          <p className="mt-2">
            A full refund revokes access for that order. Partial refunds retain
            access until cumulative refunds reach the amount paid. If we cannot
            verify refund amounts, we suspend access pending review. A chargeback
            or dispute immediately revokes access for the affected order.
            If a dispute is resolved in our favor, contact support for manual review
            and possible reinstatement.
          </p>
        </section>

        <section id="payments" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
            4. Payments, Taxes &amp; Merchant of Record
          </h2>
          <p className="mt-2">
            Purchases are processed by{" "}
            <a
              href="https://www.creem.io"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-stone-950"
            >
              Creem
            </a>
            , acting as the Merchant of Record. Creem handles payment
            collection, sales tax and VAT where applicable, invoicing, and
            payment security. Prices are listed in US dollars; the amount
            charged in your local currency may vary with exchange rates and
            your bank&apos;s fees.
          </p>
        </section>

        <section id="refunds" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
            5. Refund Policy
          </h2>
          <p className="mt-2">
            If a Print-Ready Pass export does not work for your printer or
            event, or you are simply not satisfied, email{" "}
            <a
              href={SUPPORT_MAILTO}
              className="font-medium text-[#3d5a4c] underline hover:text-[#2f473c]"
            >
              {SUPPORT_EMAIL}
            </a>{" "}
            within <strong>14 days of purchase</strong> with your purchase
            email address or Creem order number. Once we verify the order, we
            will issue a full refund through Creem to your original payment
            method. Depending on your bank or card issuer, the credit may take
            several business days to appear. As the Merchant of Record, Creem
            also reserves the right to handle chargebacks and fraud screening
            under its own policies.
          </p>
        </section>

        <section id="acceptable-use" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
            6. Acceptable Use &amp; Warranty Disclaimer
          </h2>
          <p className="mt-2">
            Do not use the Service to process data you have no right to, to
            violate any law, or to attempt to disrupt or bypass the account
            verification system. The Service is provided &quot;as is&quot;
            without warranties of any kind. We do not guarantee uninterrupted
            availability, and we are not liable for indirect or consequential
            damages arising from your use of the Service or the files it
            produces — always proofread your final exports before sending them
            to a printer.
          </p>
          <p className="mt-2">
            Third-party names and trademarks mentioned on this site (including
            RSVP platforms and print providers referenced for file
            compatibility or standard print sizes) belong to their respective
            owners and do not imply endorsement or affiliation with 215lab.
          </p>
        </section>

        <section id="support" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
            7. Customer Support &amp; Contact
          </h2>
          <p className="mt-2">
            Questions, account help, and refund requests go to{" "}
            <a
              href={SUPPORT_MAILTO}
              className="font-medium text-[#3d5a4c] underline hover:text-[#2f473c]"
            >
              {SUPPORT_EMAIL}
            </a>
            . We reply within 3 business days. You may also find our{" "}
            <Link
              href="/privacy"
              className="underline hover:text-stone-950"
            >
              Privacy Policy
            </Link>{" "}
            and{" "}
            <Link
              href="/pricing"
              className="underline hover:text-stone-950"
            >
              pricing details
            </Link>{" "}
            useful.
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
