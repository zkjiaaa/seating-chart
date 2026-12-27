import type { Metadata } from "next";
import SeatingLandingPage from "@/components/SeatingLandingPage";
import { buildPageMetadata, LANDING_PAGES_ZH } from "@/lib/seo";

const page = LANDING_PAGES_ZH["classroom-seating-chart-maker"];

export const metadata: Metadata = buildPageMetadata({
  title: page.metaTitle,
  description: page.metaDescription,
  path: page.path,
  keywords: page.keywords,
  locale: "zh",
});

export default function ClassroomSeatingPage() {
  return <SeatingLandingPage page={page} locale="zh" />;
}
