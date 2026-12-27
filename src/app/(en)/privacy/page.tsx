import type { Metadata } from "next";
import PrivacyPageContent from "@/components/PrivacyPageContent";
import { buildPageMetadata } from "@/lib/seo";
export const metadata: Metadata = buildPageMetadata({
  title: "Privacy & Chart Storage Policy",
  description:
    "How Seating Chart Maker handles local drafts, cloud charts, optional share links, and aggregate analytics.",
  path: "/privacy",
  keywords: ["seating chart privacy", "local storage seating planner"],
});
export default function Page() { return <PrivacyPageContent />; }
