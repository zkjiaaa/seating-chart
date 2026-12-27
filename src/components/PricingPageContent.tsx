import { buildLocalePath } from "@/lib/i18n/types";
import type { Locale } from "@/lib/i18n/types";
import Link from "next/link";
import PricingComparison from "@/components/PricingComparison";
import { PRO_PASS_PRICE } from "@/lib/pricing";
import {
  buildCanonicalUrl,
  SITE_NAME,
  SITE_URL,
  SUPPORT_EMAIL,
  SUPPORT_MAILTO,
} from "@/lib/seo";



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

export default function PricingPageContent({ locale = "en" }: { locale?: Locale }) {
  const zh = locale === "zh";
  const faqs = zh ? [
    { question: "免费版包含什么？", answer: "最多 400 位宾客、60 张桌子，支持 CSV 导入、家庭分组、冲突提示、JSON 备份及分享。餐饮 CSV、Letter/A4 基础 PDF 和席位卡免费且无水印。" },
    { question: "打印通行证需要订阅吗？", answer: "一次性支付 9 美元，解锁大幅海报、六款主题、二维场地平面图及桌号牌，无自动续费，可重复导出。" },
    { question: "如何恢复购买权限？", answer: "购买前使用 Google 登录，更换设备后登录同一账号即可恢复权限。免费云同步最多支持 20 份方案。" },
    { question: "如何申请退款？", answer: `购买后 14 天内联系 ${SUPPORT_EMAIL}，提供购买邮箱或订单号，核实后原路全额退款，到账时间取决于银行。退款后撤销对应订单权限。` },
    { question: "付款会上传宾客名单吗？", answer: "付款和导出不会上传名单。未登录草稿保存在浏览器；登录后的云端方案自动保存，本地草稿仅在主动选择后同步。" },
  ] : PRICING_FAQS;
  const localizedBreadcrumb = { ...breadcrumbLd, itemListElement: breadcrumbLd.itemListElement.map((item, i) => ({ ...item, name: i ? (zh ? "价格" : "Pricing") : SITE_NAME, item: buildCanonicalUrl(i ? "/pricing" : "/", locale) })) };
  const localizedFaq = { ...faqLd, mainEntity: faqs.map(faq => ({ "@type": "Question", name: faq.question, acceptedAnswer: { "@type": "Answer", text: faq.answer } })) };

  return (
    <article className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(localizedBreadcrumb) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(localizedFaq) }}
      />

      <div className="text-center">
        <p className="text-xs font-semibold tracking-wider text-[#3d5a4c] uppercase">
          {zh ? "价格" : "Pricing"}
        </p>
        <h1 className="mt-2 font-serif text-3xl font-bold text-stone-900 sm:text-4xl">
          {zh ? "免费规划工具与一次性 9 美元打印通行证" : <>Free Planner &amp; {PRO_PASS_PRICE} One-Time Print-Ready Pass</>}
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-stone-600">
          {zh ? "免费规划、排座并打印。一次性购买打印通行证，为 Google 账号解锁大幅打印格式，享有 14 天退款期。" : <>Plan, arrange, and print your seating chart free. When your venue or
          print shop needs large foam-board formats, the Print-Ready Pass
          unlocks them for your Google account with one {PRO_PASS_PRICE} payment and a
          14-day refund window.</>}
        </p>
      </div>

      <div className="mt-12">
        <PricingComparison />
      </div>

      <section className="mt-16 rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
        <h2 className="font-serif text-2xl font-bold text-stone-900">
          {zh ? "价格常见问题" : "Pricing questions, answered honestly"}
        </h2>
        <dl className="mt-6 divide-y divide-stone-200">
          {faqs.map((faq) => (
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
          {zh ? "如有疑问，请联系 " : "Questions? Email "}<a href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a>{zh ? "，我们会在 3 个工作日内回复。" : " — we reply within 3 business days."}
          <Link href={buildLocalePath(locale, "/terms")}>{zh ? "服务条款" : "Terms of Service"}</Link>{" · "}
          <Link href={`${buildLocalePath(locale, "/terms")}#refunds`}>{zh ? "退款政策" : "refund policy"}</Link>{" · "}
          <Link href={buildLocalePath(locale, "/privacy")}>{zh ? "隐私政策" : "Privacy Policy"}</Link>
        </p>
      </section>

      <div className="pt-8">
        <Link
          href={buildLocalePath(locale, "/")}
          className="inline-flex rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-[#faf8f4]"
        >
          {zh ? "返回座位安排工具" : "Back to Seating Chart Maker"}
        </Link>
      </div>
    </article>
  );
}
