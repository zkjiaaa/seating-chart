import type { Metadata } from "next";
import HtmlShell from "@/components/HtmlShell";
import { OG_IMAGE_ZH_PATH, SITE_NAME, SITE_URL } from "@/lib/seo";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "免费座位安排工具",
    template: `%s | ${SITE_NAME}`,
  },
  description:
    "免注册在线制作婚礼、宴会与教室座位表，支持 CSV 名单导入、家庭同桌绑定、冲突检测，免费导出无水印 PDF 海报、餐饮名单与席位卡。",
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    images: [
      {
        url: OG_IMAGE_ZH_PATH,
        width: 1200,
        height: 630,
        alt: "免费在线座位表生成器",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    images: [OG_IMAGE_ZH_PATH],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <HtmlShell locale="zh">{children}</HtmlShell>;
}
