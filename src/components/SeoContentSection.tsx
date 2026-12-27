import { translate } from "@/lib/i18n/ui";
import { buildLocalePath } from "@/lib/i18n/types";
import type { Locale } from "@/lib/i18n/types";
import Link from "next/link";
import PricingComparison from "@/components/PricingComparison";
import {
  getSiblingLandingLinks,
  buildBreadcrumbLd,
  buildFaqLd,
  buildHowToLd,
  buildWebApplicationLd,
  type LandingPageConfig,
} from "@/lib/seo";

export default function SeoContentSection({ page, locale = "en" }: { page: LandingPageConfig; locale?: Locale }) {
  const webAppLd = buildWebApplicationLd(page, locale);
  const howToLd = buildHowToLd(page, locale);
  const faqLd = buildFaqLd(page, locale);
  const breadcrumbLd = buildBreadcrumbLd(page, locale);
  const siblings = getSiblingLandingLinks(locale).filter((item) => item.path !== buildLocalePath(locale, page.path));

  return (
    <section className="print-hide mx-auto mt-14 max-w-6xl space-y-14 px-4 sm:px-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(webAppLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(howToLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }}
      />

      {/* How-To 3 Steps */}
      <div className="rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
        <h2 className="font-serif text-2xl font-bold text-stone-900">
          {page.howToTitle}
        </h2>
        <div className="mt-6 grid gap-6 md:grid-cols-3">
          {page.steps.map((step, idx) => (
            <div key={step.name} className="rounded-xl border border-stone-100 bg-[#faf8f4] p-5">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-stone-900 text-xs font-bold text-[#faf8f4]">
                {idx + 1}
              </span>
              <h3 className="mt-3 text-base font-semibold text-stone-900">
                {step.name}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-stone-600">
                {step.text}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Practical Tips */}
      <div>
        <h2 className="font-serif text-2xl font-bold text-stone-900">
          {page.tipsTitle}
        </h2>
        <div className="mt-5 grid gap-5 md:grid-cols-3">
          {page.tips.map((tip) => (
            <article
              key={tip.title}
              className="rounded-2xl border border-stone-200 bg-white p-5"
            >
              <h3 className="text-base font-semibold text-stone-900">{tip.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-stone-600">{tip.body}</p>
            </article>
          ))}
        </div>
      </div>

      {/* Free vs Print-Ready Pass */}
      <PricingComparison compact />

      {/* FAQs */}
      <div className="rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
        <h2 className="font-serif text-2xl font-bold text-stone-900">
          {translate(locale, "Frequently asked questions")}
        </h2>
        <dl className="mt-6 divide-y divide-stone-200">
          {page.faqs.map((faq) => (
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
      </div>

      {/* Sibling Seating Templates (Internal Links) */}
      <div>
        <h2 className="font-serif text-xl font-bold text-stone-900">
          {locale === "zh" ? "更多免费座位表模板" : "More free seating chart templates"}
        </h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {siblings.map((item) => (
            <Link
              key={item.path}
              href={item.path}
              className="group rounded-xl border border-stone-200 bg-white p-4 transition-colors hover:border-stone-400"
            >
              <p className="text-sm font-semibold text-stone-900 group-hover:text-[#3d5a4c]">
                {item.title}
              </p>
              <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-stone-600">
                {item.description}
              </p>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
