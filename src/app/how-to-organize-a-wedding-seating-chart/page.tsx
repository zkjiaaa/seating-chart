import type { Metadata } from "next";
import SeatingLandingPage from "@/components/SeatingLandingPage";
import { buildPageMetadata, LANDING_PAGES } from "@/lib/seo";

const page = LANDING_PAGES["how-to-organize-a-wedding-seating-chart"];

export const metadata: Metadata = buildPageMetadata({
  title: page.metaTitle,
  description: page.metaDescription,
  path: page.path,
  keywords: page.keywords,
});

export default function HowToOrganizePage() {
  return <SeatingLandingPage page={page} />;
}
