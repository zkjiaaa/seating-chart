import type { Metadata } from "next";
import SeatingLandingPage from "@/components/SeatingLandingPage";
import { buildPageMetadata, LANDING_PAGES } from "@/lib/seo";

const page = LANDING_PAGES["wedding-seating-chart-ideas"];

export const metadata: Metadata = buildPageMetadata({
  title: page.metaTitle,
  description: page.metaDescription,
  path: page.path,
  keywords: page.keywords,
});

export default function WeddingIdeasPage() {
  return <SeatingLandingPage page={page} />;
}
