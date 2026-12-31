import { LocaleProvider } from "./LocaleProvider";
import { LOCALE_HTML_LANG, type Locale } from "@/lib/i18n/types";
import AuthProvider from "@/components/AuthProvider";
import Script from "next/script";
import { Playfair_Display, Plus_Jakarta_Sans } from "next/font/google";
import "@/app/globals.css";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { resolveFeedbackWidgetUrl } from "@/lib/feedback-bridge";
import { PROD_HOST } from "@/lib/analytics";

const playfair = Playfair_Display({
  variable: "--font-playfair",
  subsets: ["latin"],
  weight: ["600", "700"],
  display: "swap",
  adjustFontFallback: true,
});

const plusJakarta = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  adjustFontFallback: true,
});

export default function HtmlShell({
  locale = "en",
  children,
}: {
  locale?: Locale;
  children: React.ReactNode;
}) {
  const feedbackWidgetUrl = resolveFeedbackWidgetUrl(process.env.NEXT_PUBLIC_FEEDBACK_WIDGET_URL);
  const feedbackWidgetInit = `(function(){var p=window.location.pathname;if(/^\\/(?:zh\\/)?find(?:\\/.*|\\.html)?$/.test(p))return;if(window.Lab215Feedback||document.querySelector('script[data-app="seating-chart"]'))return;var s=document.createElement("script");s.defer=true;s.src=${JSON.stringify(feedbackWidgetUrl).replace(/</g, "\\u003c")};s.setAttribute("data-app","seating-chart");s.setAttribute("data-avoid-selector",'[data-canvas-minimap]');document.body.appendChild(s);})();`;
  const gaId = process.env.NEXT_PUBLIC_GA_ID;
  const cfToken = process.env.NEXT_PUBLIC_CF_ANALYTICS_TOKEN;
  const clarityId = process.env.NEXT_PUBLIC_CLARITY_ID;

  return (
    <html
      suppressHydrationWarning
      lang={LOCALE_HTML_LANG[locale]}
      className={`${playfair.variable} ${plusJakarta.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-[#faf8f4] text-stone-900">
        <Script id="feedback-widget-init" strategy="afterInteractive">
          {feedbackWidgetInit}
        </Script>
        {gaId && (
          <Script id="ga4-init" strategy="afterInteractive">
            {`(function(){var p=window.location.pathname;if(p==="/find"||p.startsWith("/find/")||p==="/find.html"||p==="/zh/find"||p.startsWith("/zh/find/")||p==="/zh/find.html")return;if(window.location.hostname!==${JSON.stringify(PROD_HOST)})return;window.dataLayer=window.dataLayer||[];function gtag(){window.dataLayer.push(arguments);}window.gtag=gtag;gtag("js",new Date());gtag("config",${JSON.stringify(gaId)});var s=document.createElement("script");s.async=1;s.src="https://www.googletagmanager.com/gtag/js?id="+encodeURIComponent(${JSON.stringify(gaId)});document.head.appendChild(s);})();`}
          </Script>
        )}
        {cfToken && (
          <Script id="cf-beacon-init" strategy="afterInteractive">
            {`(function(){var p=window.location.pathname;if(p==="/find"||p.startsWith("/find/")||p==="/find.html"||p==="/zh/find"||p.startsWith("/zh/find/")||p==="/zh/find.html")return;if(window.location.hostname!==${JSON.stringify(PROD_HOST)})return;var s=document.createElement("script");s.defer=1;s.src="https://static.cloudflareinsights.com/beacon.min.js";s.setAttribute("data-cf-beacon",${JSON.stringify(JSON.stringify({ token: cfToken }))});document.head.appendChild(s);})();`}
          </Script>
        )}
        {clarityId && (
          <Script id="ms-clarity" strategy="afterInteractive">
            {`(function(){var p=window.location.pathname;if(p==="/find"||p.startsWith("/find/")||p==="/find.html"||p==="/zh/find"||p.startsWith("/zh/find/")||p==="/zh/find.html")return;if(window.location.hostname===${JSON.stringify(PROD_HOST)}){(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script",${JSON.stringify(clarityId)});}})();`}
          </Script>
        )}
        <LocaleProvider locale={locale}><AuthProvider>
          <Navbar />
          <main className="flex-1">{children}</main>
          <Footer locale={locale} />
        </AuthProvider></LocaleProvider>
      </body>
    </html>
  );
}
