import type { Metadata } from "next";
import PricingPageContent from "@/components/PricingPageContent";
import { buildPageMetadata } from "@/lib/seo";
import { PRO_PASS_PRICE } from "@/lib/pricing";
export const metadata: Metadata = buildPageMetadata({
  title: `Seating Chart Maker Pricing — Free & ${PRO_PASS_PRICE} Print-Ready Pass`,
  description: `The seating chart maker is free with watermark-free PDF exports. The optional ${PRO_PASS_PRICE} one-time Print-Ready Pass adds print-shop posters, 6 themes, and the 2D venue floor plan — no subscription, 14-day refunds.`,
  path: "/pricing",
  keywords: [
    "seating chart maker pricing",
    "wedding seating chart printable cost",
    "one-time seating chart pdf",
  ],
});
export default function Page() { return <PricingPageContent />; }
