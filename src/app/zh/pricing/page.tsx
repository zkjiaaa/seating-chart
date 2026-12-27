import type { Metadata } from "next";
import PricingPageContent from "@/components/PricingPageContent";
import { buildPageMetadata } from "@/lib/seo";
export const metadata: Metadata = buildPageMetadata({
  title: "价格与打印通行证",
  description: "免费规划与无水印基础 PDF；可选一次性 9 美元打印通行证，无订阅，支持 14 天退款。",
  path: "/pricing",
  locale: "zh",
  keywords: [
    "seating chart maker pricing",
    "wedding seating chart printable cost",
    "one-time seating chart pdf",
  ],
});
export default function Page() { return <PricingPageContent locale="zh" />; }
