import type { Metadata } from "next";
import SeatingLandingPage from "@/components/SeatingLandingPage";
import { buildPageMetadata, LANDING_PAGES_ZH } from "@/lib/seo";

const page = LANDING_PAGES_ZH["how-to-organize-a-wedding-seating-chart"];

export const metadata: Metadata = buildPageMetadata({
  title: page.metaTitle,
  description: page.metaDescription,
  path: page.path,
  keywords: page.keywords,
  locale: "zh",
});

export default function HowToOrganizePage() {
  return <SeatingLandingPage page={page} locale="zh" />;
}
