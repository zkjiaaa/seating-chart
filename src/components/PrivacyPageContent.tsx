import type { Locale } from "@/lib/i18n/types";
import Link from "next/link";
import {
  STUDIO_URL,
  SUPPORT_EMAIL,
  SUPPORT_MAILTO,
} from "@/lib/seo";



export default function PrivacyPageContent({ locale = "en" }: { locale?: Locale }) {
  if (locale === "zh") return <article className="mx-auto max-w-3xl space-y-6 px-4 py-12"><h1 className="text-3xl font-bold">隐私与方案存储政策</h1><section><h2 className="text-xl font-semibold">隐私与方案存储政策</h2><p className="mt-2 leading-relaxed">最后更新：2026 年 12 月 24 日。</p></section><section><h2 className="text-xl font-semibold">方案存储</h2><p className="mt-2 leading-relaxed">未登录草稿仅保存在当前浏览器，不会上传。Google 登录后，新方案及云端方案的修改自动保存至 Cloudflare D1，包括宾客姓名、饮食备注、分开就座规则及布局。最多免费同步 20 份，可在“我的方案”随时删除。本地旧草稿仅在选择登录同步、保存到云端或复制到云端时上传。</p></section><section><h2 className="text-xl font-semibold">分享链接与 JSON 备份</h2><p className="mt-2 leading-relaxed">分享功能将完整方案编码在 #plan= 片段中，HTTP 请求不会向托管商发送该片段。链接包含姓名、分组、家庭、餐食、饮食和过敏备注、桌位及分开就座规则。持有完整链接的人可查看全部内容，请仅分享给可信的共同组织者。</p></section><section><h2 className="text-xl font-semibold">宾客查座链接</h2><p className="mt-2 leading-relaxed">查座链接的 #f= 包含活动标题、副标题、桌位布局与名称、所有已安排宾客的姓名和席位。链接可以转发；隐藏同桌宾客仅改变结果卡片。链接不包含餐食、特殊需求、备注或分开就座规则。/find 和 /zh/find 均停用 Google Analytics、Cloudflare Web Analytics 和 Microsoft Clarity。</p></section><section><h2 className="text-xl font-semibold">统计与隐私遮罩</h2><p className="mt-2 leading-relaxed">生产域名使用 Cloudflare Web Analytics、Google Analytics 4 和 Microsoft Clarity 统计浏览量、布局错误和导出完成情况。宾客输入、名单、平面图和打印预览均标记隐私遮罩，避免姓名出现在会话回放中。</p></section><section><h2 className="text-xl font-semibold">登录、付款与记录</h2><p className="mt-2 leading-relaxed">Google 登录会提供账号标识 sub、邮箱、姓名及头像。Creem 作为 Merchant of Record 处理付款和收据。为恢复权限、处理争议及履行记录义务，我们按需要在 Cloudflare D1 保留账号、Creem 订单标识、付款和退款记录。可通过下方邮箱请求删除。</p></section><section><h2 className="text-xl font-semibold">Cookie 与临时存储</h2><p className="mt-2 leading-relaxed">登录验证使用 HttpOnly Cookie seating_oauth（最长 10 分钟）及 seating_session（最长 30 天）。标签页可在 sessionStorage 保留导出设置和分享片段 30 分钟；会话过期后选择重新登录恢复时，也可临时保留未保存修改 30 分钟，仅同一账号可继续同步。退出登录清除待恢复数据。语言切换快照在当前标签页保留最多 5 分钟。</p></section><section><h2 className="text-xl font-semibold">联系</h2><p className="mt-2 leading-relaxed">本工具由 215lab 制作，隐私相关问题请发送至下方邮箱。</p></section><p><a href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a></p><nav className="flex gap-4"><Link href="/zh">返回座位安排工具</Link><Link href="/zh/terms#refunds">退款政策</Link><Link href="/zh/privacy">隐私政策</Link><Link href="/zh/pricing">价格</Link></nav></article>;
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
