import type { MetadataRoute } from "next";
import { buildCanonicalUrl } from "@/lib/seo";

export const dynamic = "force-static";

const ROUTES = [
  { path: "/", priority: 1.0, changeFrequency: "weekly" as const },
  { path: "/wedding-seating-chart-ideas", priority: 0.9, changeFrequency: "weekly" as const },
  {
    path: "/how-to-organize-a-wedding-seating-chart",
    priority: 0.9,
    changeFrequency: "weekly" as const,
  },
  { path: "/classroom-seating-chart-maker", priority: 0.85, changeFrequency: "weekly" as const },
  { path: "/banquet-seating-chart-maker", priority: 0.85, changeFrequency: "weekly" as const },
  { path: "/pricing", priority: 0.7, changeFrequency: "monthly" as const },
  { path: "/terms", priority: 0.3, changeFrequency: "yearly" as const },
  { path: "/privacy", priority: 0.3, changeFrequency: "yearly" as const },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const LAST_MODIFIED = new Date("2026-12-27T00:00:00.000Z");
  return ROUTES.flatMap((r) => (["en", "zh"] as const).map(locale => ({
    url: buildCanonicalUrl(r.path, locale),
    alternates: { languages: { "x-default": buildCanonicalUrl(r.path), en: buildCanonicalUrl(r.path), "zh-CN": buildCanonicalUrl(r.path, "zh") } },
    lastModified: LAST_MODIFIED,
    changeFrequency: r.changeFrequency,
    priority: r.priority,
  })));
}
