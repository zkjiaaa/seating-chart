import type { Metadata } from "next";
import SeatingLandingPage from "@/components/SeatingLandingPage";
import { buildPageMetadata, LANDING_PAGES } from "@/lib/seo";

const page = LANDING_PAGES["classroom-seating-chart-maker"];

export const metadata: Metadata = buildPageMetadata({
  title: page.metaTitle,
  description: page.metaDescription,
  path: page.path,
  keywords: page.keywords,
});

export default function ClassroomSeatingPage() {
  return <SeatingLandingPage page={page} />;
}
