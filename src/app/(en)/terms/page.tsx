import type { Metadata } from "next";
import TermsPageContent from "@/components/TermsPageContent";
import { buildPageMetadata } from "@/lib/seo";
import { PRO_PASS_PRICE } from "@/lib/pricing";
export const metadata: Metadata = buildPageMetadata({
  title: "Terms of Service & Refund Policy",
  description: `Terms for using Seating Chart Maker on seating.215lab.com, including the ${PRO_PASS_PRICE} one-time Print-Ready Pass linked to your Google account, Creem Merchant of Record payments, and our 14-day refund policy.`,
  path: "/terms",
  keywords: ["seating chart terms of service", "seating chart refund policy"],
});
export default function Page() { return <TermsPageContent />; }
