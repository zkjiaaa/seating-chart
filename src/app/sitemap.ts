import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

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
  const now = new Date();
  return ROUTES.map((r) => ({
    url: `${SITE_URL}${r.path === "/" ? "" : r.path}`,
    lastModified: now,
    changeFrequency: r.changeFrequency,
    priority: r.priority,
  }));
}
