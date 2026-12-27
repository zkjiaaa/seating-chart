import type { Metadata } from "next";
import PrivacyPageContent from "@/components/PrivacyPageContent";
import { buildPageMetadata } from "@/lib/seo";
export const metadata: Metadata = buildPageMetadata({
  title: "隐私与方案存储政策",
  description: "了解本地草稿、云端方案、分享链接与统计服务如何处理您的数据。",
  path: "/privacy",
  locale: "zh",
  keywords: ["seating chart privacy", "local storage seating planner"],
});
export default function Page() { return <PrivacyPageContent locale="zh" />; }
