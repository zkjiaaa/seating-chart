import type { Metadata } from "next";
import Link from "next/link";
import PricingComparison from "@/components/PricingComparison";
import { PRO_PASS_PRICE } from "@/lib/pricing";
import {
  buildCanonicalUrl,
  buildPageMetadata,
  SITE_NAME,
  SITE_URL,
  SUPPORT_EMAIL,
  SUPPORT_MAILTO,
} from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: `Pricing — Free Planner & ${PRO_PASS_PRICE} One-Time Print-Ready Pass`,
  description: `The seating chart maker is free with watermark-free PDF exports. The optional ${PRO_PASS_PRICE} one-time Print-Ready Pass adds print-shop posters, 6 themes, and the 2D venue floor plan — no subscription, 14-day refunds.`,
  path: "/pricing",
  keywords: [
    "seating chart maker pricing",
    "wedding seating chart printable cost",
    "one-time seating chart pdf",
  ],
});

const PRICING_FAQS = [
  {
    question: "Is the core seating chart maker really free without watermarks?",
    answer:
      "Yes. The full drag-and-drop planner — up to 400 guests and 60 tables, RSVP CSV import from The Knot, Zola, WithJoy, or Excel, household binding, Keep-Apart alerts, JSON backups, and share links — is free with no sign-up and no watermark. The Catering Roster CSV, US Letter/A4 Catering PDF, Minimalist Letter/A4 Poster PDF, and Tent Place Cards PDF all export free.",
  },
  {
    question: `Why is Print-Ready Pass a one-time ${PRO_PASS_PRICE} payment instead of a subscription?`,
    answer: `Because a seating chart is a one-off project, not an ongoing service. The ${PRO_PASS_PRICE} Print-Ready Pass is charged once through Creem and unlocks print-shop poster formats (18×24" and 24×36" foam boards), all 6 stationery themes, the 2D Venue Setup Floor Plan, and 5×7" table number signs. There is no recurring charge, no auto-renewal, and unlimited re-exports for last-minute RSVP changes.`,
  },
  {
    question: "How do I restore my Print-Ready Pass on another device?",
    answer: "Sign in with Google before paying through Creem. The pass gives you permanent access on seating.215lab.com with the same Google account. Sign in on another browser or device to restore access. Your free Google account can sync up to 20 charts across devices through Cloudflare D1. Delete them anytime in My Charts.",
  },
  {
    question: "What is your refund policy?",
    answer: `If a print format or export does not work for you, or you are simply not satisfied, email ${SUPPORT_EMAIL} within 14 days of purchase. After verifying your order (purchase email or Creem order number), we refund the full amount through Creem to your original payment method; how quickly it lands depends on your bank or card issuer. A full refund revokes access for that order. Full details are on our Terms page under Refund Policy.`,
  },
  {
    question: "Do my guest names get uploaded when I buy or export?",
    answer:
      "Payments and exports do not upload your guest list. Signed-out drafts stay entirely in your browser. After Google sign-in, cloud charts auto-save guest lists and layouts. Existing local drafts sync only when you choose.",
  },
];

const breadcrumbLd = {
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    {
      "@type": "ListItem",
      position: 1,
      name: SITE_NAME,
      item: SITE_URL,
    },
    {
      "@type": "ListItem",
      position: 2,
      name: "Pricing",
      item: buildCanonicalUrl("/pricing"),
    },
  ],
};

const faqLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: PRICING_FAQS.map((faq) => ({
    "@type": "Question",
    name: faq.question,
    acceptedAnswer: {
      "@type": "Answer",
      text: faq.answer,
    },
  })),
};

export default function PricingPage() {
  return (
    <article className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd) }}
      />

      <div className="text-center">
        <p className="text-xs font-semibold tracking-wider text-[#3d5a4c] uppercase">
          Pricing
        </p>
        <h1 className="mt-2 font-serif text-3xl font-bold text-stone-900 sm:text-4xl">
          Free Planner &amp; {PRO_PASS_PRICE} One-Time Print-Ready Pass
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-stone-600">
          Plan, arrange, and print your seating chart free. When your venue or
          print shop needs large foam-board formats, the Print-Ready Pass
          unlocks them for your Google account with one {PRO_PASS_PRICE} payment and a
          14-day refund window.
        </p>
      </div>

      <div className="mt-12">
        <PricingComparison />
      </div>

      <section className="mt-16 rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
        <h2 className="font-serif text-2xl font-bold text-stone-900">
          Pricing questions, answered honestly
        </h2>
        <dl className="mt-6 divide-y divide-stone-200">
          {PRICING_FAQS.map((faq) => (
            <div key={faq.question} className="py-4 first:pt-0 last:pb-0">
              <dt className="text-base font-semibold text-stone-900">
                {faq.question}
              </dt>
              <dd className="mt-2 text-sm leading-relaxed text-stone-600">
                {faq.answer}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-6 text-xs leading-relaxed text-stone-500">
          Still unsure which tier fits your event? Email{" "}
          <a
            href={SUPPORT_MAILTO}
            className="font-medium text-stone-700 underline hover:text-stone-950"
          >
            {SUPPORT_EMAIL}
          </a>{" "}
          — we reply within 3 business days. See also our{" "}
          <Link
            href="/terms"
            className="font-medium text-stone-700 underline hover:text-stone-950"
          >
            Terms of Service
          </Link>
          ,{" "}
          <Link
            href="/terms#refunds"
            className="font-medium text-stone-700 underline hover:text-stone-950"
          >
            refund policy
          </Link>
          , and{" "}
          <Link
            href="/privacy"
            className="font-medium text-stone-700 underline hover:text-stone-950"
          >
            Privacy Policy
          </Link>
          .
        </p>
      </section>

      <div className="pt-8">
        <Link
          href="/"
          className="inline-flex rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-[#faf8f4]"
        >
          Back to Seating Chart Maker
        </Link>
      </div>
    </article>
  );
}
