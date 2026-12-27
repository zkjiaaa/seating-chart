import type { Locale } from "@/lib/i18n/types";
import Link from "next/link";
import { PRO_PASS_PRICE } from "@/lib/pricing";
import {
  SUPPORT_EMAIL,
  SUPPORT_MAILTO,
} from "@/lib/seo";



const sectionsZh = ["1. 接受与适用范围", "2. 免费规划与内容权利", "3. 打印通行证与 Google 登录", "4. 付款、税费与交易主体", "5. 退款政策", "6. 合理使用与免责声明", "7. 客服与联系"];

const SECTIONS = [
  { id: "acceptance", label: "1. Acceptance & Scope" },
  { id: "free-planner", label: "2. Free Planner & Ownership of Your Exports" },
  { id: "print-ready-pass", label: "3. Print-Ready Pass & Google Sign-In" },
  { id: "payments", label: "4. Payments, Taxes & Merchant of Record" },
  { id: "refunds", label: "5. Refund Policy" },
  { id: "acceptable-use", label: "6. Acceptable Use & Warranty Disclaimer" },
  { id: "support", label: "7. Customer Support & Contact" },
];

export default function TermsPageContent({ locale = "en" }: { locale?: Locale }) {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-serif text-3xl font-bold text-stone-900">
        {locale === "zh" ? "服务条款与退款政策" : <>
        Terms of Service &amp; Refund Policy
       </>}
      </h1>
      <p className="mt-2 text-sm text-stone-500">{locale === "zh" ? "最后更新：2026 年 12 月 24 日" : "Last updated: December 24, 2026"}</p>

      <nav className="mt-6" aria-label={locale === "zh" ? "条款目录" : "Terms sections"}>
        <ol className="space-y-1 rounded-2xl border border-stone-200 bg-white p-5 text-sm">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                className="text-stone-700 underline-offset-2 hover:text-[#3d5a4c] hover:underline"
              >
                {locale === "zh" ? sectionsZh[SECTIONS.indexOf(s)] : s.label}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="mt-8 space-y-8 text-sm leading-relaxed text-stone-700">
        <section id="acceptance" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
        {locale === "zh" ? "1. 接受与适用范围" : <>
            1. Acceptance &amp; Scope
           </>}
      </h2>
          <p className="mt-2">
            {locale === "zh" ? <> 这些条款适用于您使用由 215lab（“我们”）运营的 seating.215lab.com（“本服务”）。使用即表示同意这些条款。本服务是在浏览器中规划婚礼、宴会、课堂及其他活动座位的工具。如不同意，请停止使用。 </> : <>
            These terms govern your use of{" "}
            <span className="font-medium">seating.215lab.com</span> (the
            &quot;Service&quot;), operated by 215lab (&quot;we&quot;,
            &quot;us&quot;). By using the Service you agree to these terms. The
            Service is a browser-based seating chart planner for weddings,
            banquets, classrooms, and other events. If you do not agree, please
            stop using the Service.
           </>}
          </p>
        </section>

        <section id="free-planner" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
        {locale === "zh" ? "2. 免费规划与导出内容权利" : <>
            2. Free Planner &amp; Ownership of Your Exports
           </>}
      </h2>
          <p className="mt-2">
            {locale === "zh" ? <> 基础规划无需账号。未登录时，方案完全保存在浏览器，不会上传。Google 登录后，新建云端方案自动保存至 Cloudflare D1，最多免费跨设备同步 20 份，可随时在“我的方案”删除。您保留方案和导出文件的全部权利，我们不主张所有权，也不出售或分享您的内容。 </> : <>
            The core planner is free to use without an account. While signed out,
            your charts stay entirely in your browser without uploads. With Google sign-in,
            new cloud charts save automatically to Cloudflare D1. You can sync up to
            20 charts across devices and delete them anytime in My Charts. You retain all
            rights to the seating plans you build and the files you export. We
            claim no ownership over your content and never sell or share it.
           </>}
          </p>
        </section>

        <section id="print-ready-pass" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
        {locale === "zh" ? "3. 打印通行证与 Google 登录" : <>
            3. Print-Ready Pass ({PRO_PASS_PRICE} One-Time) &amp; Google Sign-In
           </>}
      </h2>
          <p className="mt-2">
            {locale === "zh" ? <> 可选打印通行证为一次性 {PRO_PASS_PRICE} 购买，解锁 18×24 和 24×36 英寸海报 PDF、全部六款文具主题、二维场地布置图和 5×7 英寸桌号牌。没有订阅、定期扣费或自动续费。 </> : <>
            The optional Print-Ready Pass is a one-time {PRO_PASS_PRICE} purchase that
            unlocks print-shop export formats (18×24&quot; and 24×36&quot;
            poster PDFs, all 6 stationery themes, the 2D Venue Setup Floor
            Plan, and 5×7&quot; table number signs). It is not a subscription:
            there is no recurring charge and no auto-renewal.
           </>}
          </p>
          <p className="mt-2">
            {locale === "zh" ? <> 付款前请使用 Google 登录。通行证允许购买时使用的 Google 账号在 seating.215lab.com 永久使用相应功能，在其他浏览器或设备登录同一账号即可恢复。云同步免费。本地草稿仅在您主动选择同步时上传。 </> : <>
            Sign in with Google before checkout. The pass grants permanent access
            on seating.215lab.com through the Google account used for purchase.
            Sign in with the same account on another browser or device to restore
            access. Cloud sync is free. Local drafts stay in the original browser unless you choose to sync them.
           </>}
          </p>
          <p className="mt-2">
            {locale === "zh" ? <> 全额退款会撤销对应订单的权限；部分退款在累计退款达到实付金额前保留权限。无法核实退款金额时，权限暂停等待审核。拒付或争议会立即撤销对应订单权限；若争议最终支持我们，请联系客服人工复核，可能恢复权限。 </> : <>
            A full refund revokes access for that order. Partial refunds retain
            access until cumulative refunds reach the amount paid. If we cannot
            verify refund amounts, we suspend access pending review. A chargeback
            or dispute immediately revokes access for the affected order.
            If a dispute is resolved in our favor, contact support for manual review
            and possible reinstatement.
           </>}
          </p>
        </section>

        <section id="payments" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
        {locale === "zh" ? "4. 付款、税费与交易主体" : <>
            4. Payments, Taxes &amp; Merchant of Record
           </>}
      </h2>
          <p className="mt-2">
            {locale === "zh" ? <> 购买由 <a href="https://www.creem.io" target="_blank" rel="noopener noreferrer" className="underline hover:text-stone-950">Creem</a> 作为交易主体（Merchant of Record）处理，负责收款、适用的销售税及增值税、发票和支付安全。标价为美元，本币实付金额可能受汇率和银行手续费影响。 </> : <>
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
           </>}
          </p>
        </section>

        <section id="refunds" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
        {locale === "zh" ? "5. 退款政策" : <>
            5. Refund Policy
           </>}
      </h2>
          <p className="mt-2">
            {locale === "zh" ? <> 如打印通行证导出不适合您的打印机或活动，或您不满意，请在<strong>购买后 14 天内</strong>发送邮件至 <a href={SUPPORT_MAILTO} className="font-medium text-[#3d5a4c] underline hover:text-[#2f473c]">{SUPPORT_EMAIL}</a>，提供购买邮箱或 Creem 订单号。核实后通过 Creem 原路全额退款，到账时间取决于银行或发卡机构，可能需数个工作日。Creem 也有权按自身政策处理拒付和欺诈审查。 </> : <>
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
           </>}
          </p>
        </section>

        <section id="acceptable-use" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
        {locale === "zh" ? "6. 合理使用与免责声明" : <>
            6. Acceptable Use &amp; Warranty Disclaimer
           </>}
      </h2>
          <p className="mt-2">
            {locale === "zh" ? <> 不得处理无权使用的数据、违法使用本服务或破坏、绕过账号验证系统。服务按现状提供，不作任何担保，不保证持续可用；对于使用服务或导出文件产生的间接或后果性损失，我们不承担责任。送印前请核对最终文件。 </> : <>
            Do not use the Service to process data you have no right to, to
            violate any law, or to attempt to disrupt or bypass the account
            verification system. The Service is provided &quot;as is&quot;
            without warranties of any kind. We do not guarantee uninterrupted
            availability, and we are not liable for indirect or consequential
            damages arising from your use of the Service or the files it
            produces — always proofread your final exports before sending them
            to a printer.
           </>}
          </p>
          <p className="mt-2">
            {locale === "zh" ? <> 本站提及的第三方名称和商标（包括用于说明文件兼容性或标准打印尺寸的平台及打印服务）归各自所有者所有，不代表其认可或与 215lab 存在关联。 </> : <>
            Third-party names and trademarks mentioned on this site (including
            RSVP platforms and print providers referenced for file
            compatibility or standard print sizes) belong to their respective
            owners and do not imply endorsement or affiliation with 215lab.
           </>}
          </p>
        </section>

        <section id="support" className="scroll-mt-20">
          <h2 className="font-serif text-xl font-bold text-stone-900">
        {locale === "zh" ? "7. 客服与联系" : <>
            7. Customer Support &amp; Contact
           </>}
      </h2>
          <p className="mt-2">
            {locale === "zh" ? <> 账号、退款及其他问题请发送至 <a href={SUPPORT_MAILTO} className="font-medium text-[#3d5a4c] underline hover:text-[#2f473c]">{SUPPORT_EMAIL}</a>，我们会在 3 个工作日内回复。另请参阅<Link href="/zh/privacy" className="underline hover:text-stone-950">隐私政策</Link>与<Link href="/zh/pricing" className="underline hover:text-stone-950">价格说明</Link>。 </> : <>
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
           </>}
          </p>
        </section>

        <div className="pt-4">
          <Link
            href={locale === "zh" ? "/zh" : "/"}
            className="inline-flex rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-[#faf8f4]"
          >
            {locale === "zh" ? "返回座位安排工具" : "Back to Seating Chart Maker"}
          </Link>
        </div>
      </div>
    </article>
  );
}
