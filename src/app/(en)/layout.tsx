import type { Metadata } from "next";
import HtmlShell from "@/components/HtmlShell";
import { OG_IMAGE_PATH, SITE_NAME, SITE_URL } from "@/lib/seo";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Free Seating Chart Maker (No Sign-Up, Printable PDF)",
    template: `%s | ${SITE_NAME}`,
  },
  description:
    "Arrange tables and guests for weddings, banquets, or classrooms right in your browser. Export printable seating posters, catering rosters, and place cards as PDF with zero sign-up.",
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    images: [
      {
        url: OG_IMAGE_PATH,
        width: 1200,
        height: 630,
        alt: "Free Seating Chart Maker",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    images: [OG_IMAGE_PATH],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <HtmlShell locale="en">{children}</HtmlShell>;
}
