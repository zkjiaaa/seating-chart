import type { Locale } from "@/lib/i18n/types";
import Link from "next/link";
import {
  STUDIO_URL,
  SUPPORT_EMAIL,
  SUPPORT_MAILTO,
} from "@/lib/seo";



export default function PrivacyPageContent({ locale = "en" }: { locale?: Locale }) {
  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-serif text-3xl font-bold text-stone-900">
        {locale === "zh" ? "隐私与方案存储政策" : <>
        Privacy & Chart Storage Policy
       </>}
      </h1>
      <p className="mt-2 text-sm text-stone-500">{locale === "zh" ? "最后更新：2026 年 12 月 29 日" : "Last updated: December 29, 2026"}</p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-stone-700">
        <section>
          <h2 className="font-serif text-xl font-bold text-stone-900">
        {locale === "zh" ? "1. 方案存储" : <>
            1. Where your charts are stored
           </>}
      </h2>
          <p className="mt-2">
            {locale === "zh" ? <> 未登录时，草稿完全保存在当前浏览器，不会上传。Google 登录后，新方案及云端方案的修改自动保存至 Cloudflare D1，包括宾客姓名、饮食备注、分开就座规则及布局。最多免费跨设备同步 20 份，可在“我的方案”随时删除。本地旧草稿仅在选择登录同步、保存到云端或复制到云端时上传。 </> : <>
            When signed out, your draft stays entirely in this browser and is never uploaded.
            After Google sign-in, new charts and edits to cloud charts save automatically
            to Cloudflare D1, including guest names, dietary notes, keep-apart rules and
            layouts. Sync up to 20 charts across devices for free. Delete any chart
            from My Charts at any time. Existing local drafts stay on this device unless
            you choose Sign in to sync, Save to Cloud, or Duplicate to Cloud.
           </>}
          </p>
        </section>

        <section>
          <h2 className="font-serif text-xl font-bold text-stone-900">
        {locale === "zh" ? "2. 分享链接与 JSON 备份" : <>
            2. Share links and JSON backups
           </>}
      </h2>
          <p className="mt-2">
            {locale === "zh" ? <> 点击分享会将完整方案编码在 URL 片段（<code>#plan=</code> 之后）中，HTTP 请求不会向托管商发送该片段。链接包含完整名单、姓名、分组、家庭、餐食、饮食和过敏备注、桌位及分开就座规则。持有完整链接的人可查看全部内容，请仅分享给可信的共同组织者。 </> : <>
            When you click Share, your seating plan is encoded directly into the URL fragment
            (the text after <code>#plan=</code>). URL fragments are not transmitted in HTTP
            requests to our hosting provider. The encoded link contains your complete plan:
            the full guest list with names, groups, household/party labels, entrée choices,
            dietary and allergy notes, table assignments, and Keep-Apart rules. Anyone who
            has the full link can view all of it, so share links only with co-organizers you
            trust.
           </>}
          </p>
          <p className="mt-2">
            {locale === "zh" ? <> 可选 v: 2 链接还包含场地参照区（地标）标签与位置框，分享前请检查自定义区域名称。宾客查座链接的 <code>#f=</code> 包含活动标题、副标题、桌位布局与名称、所有已安排宾客的姓名和席位。链接可以转发；隐藏同桌宾客仅改变结果卡片。链接不包含餐食、特殊需求、备注或分开就座规则。<code>/find</code> 和 <code>/zh/find</code> 均停用 Google Analytics、Cloudflare Web Analytics 和 Microsoft Clarity。 </> : <>
            Optional v: 2 links also include room area (landmark) labels and positions. Review custom area labels before sharing. Guest Seat Finder links store the event title and subtitle, table layout,
            table names and all seated guests’ names and seats in <code>#f=</code>.
            Anyone can forward a link. Hiding tablemates changes only the result card.
            Meals, needs, notes and Keep-Apart rules are excluded. We disable Google
            Analytics, Cloudflare Web Analytics and Microsoft Clarity on <code>/find</code>.
           </>}
          </p>
        </section>

        <section>
          <h2 className="font-serif text-xl font-bold text-stone-900">
        {locale === "zh" ? "3. 汇总统计与会话隐私遮罩" : <>
            3. Aggregate analytics and session masking
           </>}
      </h2>
          <p className="mt-2">
            {locale === "zh" ? <> 生产域名（<code>seating.215lab.com</code>）使用 Cloudflare Web Analytics、Google Analytics 4 和 Microsoft Clarity 统计浏览量、布局错误和导出完成情况。宾客输入、名单、平面图和打印预览均标记 <code>data-clarity-mask=&quot;true&quot;</code> 隐私遮罩，避免姓名出现在会话回放中。 </> : <>
            On our production domain (<code>seating.215lab.com</code>), we use Cloudflare Web
            Analytics, Google Analytics 4, and Microsoft Clarity to measure page views, layout
            errors, and export completion counts. Every guest input, roster list, floor plan,
            and print preview is marked with <code>data-clarity-mask=&quot;true&quot;</code> so
            personal guest names are masked from session replays.
           </>}
          </p>
        </section>

        <section>
          <h2 className="font-serif text-xl font-bold text-stone-900">
        {locale === "zh" ? "4. Google 登录、付款、Cookie 与临时存储" : <>
            4. Google sign-in and optional Print-Ready Pass payments
           </>}
      </h2>
          <p className="mt-2">
            {locale === "zh" ? <> 规划无需登录。Google 登录会提供账号标识（<code>sub</code>）、邮箱、姓名及头像。Creem 作为交易主体处理付款和收据。为恢复权限、处理争议及履行记录义务，我们按需要在 Cloudflare D1 保留账号、Creem 订单标识、付款和退款记录。可发送邮件至 <a href={SUPPORT_MAILTO} className="font-medium text-[#3d5a4c] underline hover:text-[#2f473c]">{SUPPORT_EMAIL}</a> 请求删除。 </> : <>
            Planning is free without signing in. If you sign in, Google provides
            your account identifier (<code>sub</code>), email, name and profile picture.
            Creem handles payments and receipts as Merchant of Record. We retain
            account details, Creem order IDs, checkout and refund records in Cloudflare D1
            for as long as needed to restore access, resolve disputes and meet
            recordkeeping obligations. To request deletion, email{" "}
            <a className="font-medium text-[#3d5a4c] underline hover:text-[#2f473c]" href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a>.
           </>}
          </p>
          <p className="mt-2">
            {locale === "zh" ? <> 登录验证使用 HttpOnly Cookie：<code>seating_oauth</code>（最长 10 分钟）及 <code>seating_session</code>（最长 30 天）。认证、支付与导出回跳设置（<code>seating215lab:pending-return</code>）中的导出参数、分享片段与结账回跳意图有效期为 30 分钟。语言切换临时快照（<code>seating215lab:locale-switch</code>）中的分享预览或云端排座表恢复记录有效期为 5 分钟，使用后或下次检测到过期时清除。未同步云端编辑恢复数据（<code>expiredCloudRecovery</code>）仅在会话过期后点击重新登录恢复时存入当前标签页 <code>sessionStorage</code>。只要记录有效且未被清除，即使超过 30 分钟仍会保留在当前标签页，直至同一账号恢复同步、主动退出登录或关闭标签页；仅同一账号可继续同步。 </> : <>
            We use HttpOnly cookies for sign-in verification (<code>seating_oauth</code>, up to 10 minutes) and signed-in sessions (<code>seating_session</code>, up to 30 days).
            Authentication, payment and export return settings (<code>seating215lab:pending-return</code>) accept export options, shared fragments and checkout return intent for 30 minutes.
            Locale-switch snapshots (<code>seating215lab:locale-switch</code>) contain shared previews or cloud chart recovery records that are valid for 5 minutes and cleared when used or when next checked after expiring.
            Unsynced cloud edits (<code>expiredCloudRecovery</code>) are saved in this tab’s <code>sessionStorage</code> only when you choose to sign in again from expired-session recovery.
            While the record remains valid and uncleared, it stays in the current tab even beyond 30 minutes, until the same account resumes syncing, you explicitly sign out, or you close the tab. Only the same account can resume syncing.
           </>}
          </p>
        </section>

        <section>
          <h2 className="font-serif text-xl font-bold text-stone-900">
            {locale === "zh" ? "5. 主动提交反馈" : "5. Feedback submissions"}
          </h2>
          <p className="mt-2">
            {locale === "zh" ? <>主动提交反馈时，填写内容、选填联系邮箱、脱敏后的页面路径及基础环境信息（语言、视口、浏览器）会发送至 <code>feedback.215lab.com</code>。在已登录状态下，还会附带账号标识（用于关联反馈），并预填可自行修改或清空的邮箱。页面地址自动剥离 <code>#plan=</code> / <code>#f=</code> 片段，反馈组件绝不上传宾客名单。反馈组件与表单标记 <code>data-clarity-mask=&quot;true&quot;</code> 隐私遮罩。<code>/find</code> 和 <code>/zh/find</code> 宾客查座页不加载反馈组件。</> : <>When you voluntarily submit feedback, your message, optional contact email, sanitized page path and basic environment information (language, viewport and browser) are sent to <code>feedback.215lab.com</code>. If you are signed in, your account identifier is also included to associate the feedback with your account, and your email is prefilled; you can edit or clear it. Page URLs automatically exclude <code>#plan=</code> / <code>#f=</code> fragments. The feedback widget never uploads guest lists. The feedback widget and form are marked with <code>data-clarity-mask=&quot;true&quot;</code> for session privacy. The widget is not loaded on the <code>/find</code> or <code>/zh/find</code> Guest Seat Finder pages.</>}
          </p>
        </section>

        <section>
          <h2 className="font-serif text-xl font-bold text-stone-900">
        {locale === "zh" ? "6. 联系" : <>
            6. Contact
           </>}
      </h2>
          <p className="mt-2">
            {locale === "zh" ? <> 本工具由 <a href={STUDIO_URL} rel="noopener" className="underline hover:text-stone-950">215lab</a> 制作。隐私相关问题请发送至 <a href={SUPPORT_MAILTO} className="font-medium text-[#3d5a4c] underline hover:text-[#2f473c]">{SUPPORT_EMAIL}</a>。另请参阅<Link href="/zh/terms" className="underline hover:text-stone-950">服务条款</Link>（包括<Link href="/zh/terms#refunds" className="underline hover:text-stone-950">退款政策</Link>）与<Link href="/zh/pricing" className="underline hover:text-stone-950">价格说明</Link>。 </> : <>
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
