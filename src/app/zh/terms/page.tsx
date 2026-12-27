import type { Metadata } from "next";
import TermsPageContent from "@/components/TermsPageContent";
import { buildPageMetadata } from "@/lib/seo";
export const metadata: Metadata = buildPageMetadata({
  title: "服务条款与退款政策",
  description: "了解座位安排工具的使用条款、一次性打印通行证、Creem 付款及 14 天退款政策。",
  path: "/terms",
  locale: "zh",
  keywords: ["seating chart terms of service", "seating chart refund policy"],
});
export default function Page() { return <TermsPageContent locale="zh" />; }
