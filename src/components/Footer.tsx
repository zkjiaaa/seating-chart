import { translate } from "@/lib/i18n/ui";
import type { Locale } from "@/lib/i18n/types";
import Link from "next/link";
import {
  SIBLING_LANDING_LINKS, getSiblingLandingLinks,
  STUDIO_URL,
  SUPPORT_EMAIL,
  SUPPORT_MAILTO,
} from "@/lib/seo";

export default function Footer({ locale = "en" }: { locale?: Locale }) {
  if (locale === "zh") return <footer className="print-hide mt-16 border-t bg-white px-4 py-10">
    <div className="mx-auto max-w-7xl space-y-4"><h2 className="text-xl font-bold">座位安排工具</h2>
    <p>适用于婚礼、宴会与教室。免费规划无需登录；未登录名单仅保存在当前设备。一次性打印通行证通过 Google 账号购买。</p>
    <nav className="flex flex-wrap gap-4">{getSiblingLandingLinks(locale).map(item => <Link key={item.path} href={item.path}>{item.label}</Link>)}</nav>
    <nav className="flex flex-wrap gap-4"><Link href="/zh/pricing">价格</Link><Link href="/zh/privacy">隐私政策</Link><Link href="/zh/terms">服务条款</Link><Link href="/zh/terms#refunds">退款政策</Link><a href={SUPPORT_MAILTO}>联系支持：{SUPPORT_EMAIL}</a><a href={STUDIO_URL}>由 215lab 制作</a></nav>
    <p>未登录草稿保存在浏览器，不会上传。使用 Google 登录可通过 Cloudflare D1 免费跨设备同步最多 20 份方案，随时可删除。</p>
    <p>© {new Date().getFullYear()} 215lab</p></div></footer>;
  return (
    <footer className="print-hide mt-16 border-t border-stone-200 bg-white">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <div className="grid gap-8 md:grid-cols-3">
          <div>
            <p className="font-serif text-lg font-bold text-stone-900">
              Seating Chart Maker
            </p>
            <p className="mt-2 max-w-xs text-sm leading-relaxed text-stone-600">
              A seating planner for weddings, banquets, and classrooms.
              Free planning requires no login. Signed-out guest lists stay on this device. The optional one-time Print-Ready Pass uses Google sign-in.
            </p>
          </div>

          <div>
            <p className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
              {translate(locale, "Seating Planners & Guides")}
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              {SIBLING_LANDING_LINKS.map((item) => (
                <li key={item.path}>
                  <Link
                    href={item.path}
                    className="text-stone-700 transition-colors hover:text-stone-950 hover:underline"
                  >
                    {item.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <p className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
              Pricing, Legal &amp; Support
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              <li>
                <Link
                  href="/pricing"
                  className="text-stone-700 transition-colors hover:text-stone-950 hover:underline"
                >
                  {translate(locale, "Pricing")}
                </Link>
              </li>
              <li>
                <Link
                  href="/privacy"
                  className="text-stone-700 transition-colors hover:text-stone-950 hover:underline"
                >
                  {translate(locale, "Privacy Policy")}
                </Link>
              </li>
              <li>
                <Link
                  href="/terms"
                  className="text-stone-700 transition-colors hover:text-stone-950 hover:underline"
                >
                  {translate(locale, "Terms of Service")}
                </Link>
              </li>
              <li>
                <Link
                  href="/terms#refunds"
                  className="text-stone-700 transition-colors hover:text-stone-950 hover:underline"
                >
                  {translate(locale, "Refund Policy")}
                </Link>
              </li>
              <li>
                <a
                  href={SUPPORT_MAILTO}
                  className="text-stone-700 transition-colors hover:text-stone-950 hover:underline"
                >
                  Support: {SUPPORT_EMAIL}
                </a>
              </li>
              <li>
                <a
                  href={STUDIO_URL}
                  rel="noopener"
                  className="inline-flex items-center gap-2 text-stone-700 transition-colors hover:text-stone-950 hover:underline"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/brand/215lab-mark.png"
                    alt="215lab"
                    width={20}
                    height={20}
                    className="h-5 w-5 rounded-md border border-stone-200 object-cover"
                  />
                  <span>{translate(locale, "Built by 215lab")}</span>
                </a>
              </li>
              <li>
                <a
                  href="https://bingo.215lab.com"
                  rel="noopener"
                  className="text-stone-700 transition-colors hover:text-stone-950 hover:underline"
                >
                  Bingo 2027 Card Generator
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-8 flex flex-col items-start justify-between gap-2 border-t border-stone-200 pt-6 text-xs text-stone-500 sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} 215lab. Plan free without signing in. Buy once with your Google account for print-ready exports.</p>
          <p>Signed-out drafts stay in your browser without uploads. Sign in with Google to sync up to 20 charts across devices via Cloudflare D1. Delete anytime.</p>
        </div>
      </div>
    </footer>
  );
}
