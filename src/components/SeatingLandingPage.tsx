import type { Locale } from "@/lib/i18n/types";
import SeatingPlanner from "@/components/SeatingPlanner";
import SeoContentSection from "@/components/SeoContentSection";
import type { LandingPageConfig } from "@/lib/seo";

export default function SeatingLandingPage({ page, locale = "en" }: { page: LandingPageConfig; locale?: Locale }) {
  return (
    <div className="bg-[var(--canvas)] pb-6">
      <section className="mx-auto max-w-[1920px] px-3 pt-1.5 pb-1 sm:pt-2 sm:pb-1.5 text-center sm:px-5 xl:grid xl:grid-cols-[auto_1fr] xl:items-center xl:gap-x-6 xl:text-left">
        <p className="hidden sm:inline-flex w-fit items-center rounded-full bg-[#eaf2ee] px-3 py-1 text-xs font-semibold text-[#233d32]">
          {page.heroEyebrow}
        </p>
        <h1 className="font-serif text-xl font-bold tracking-tight text-stone-900 sm:text-2xl">
          {page.heroTitle}
        </h1>
        <p className="hidden sm:block text-xs sm:text-sm leading-tight text-stone-600 xl:col-start-2 xl:row-start-1 xl:row-span-2">
          {page.heroSubtitle}
        </p>
      </section>

      <script dangerouslySetInnerHTML={{ __html: `(function () {
        var preset = ${JSON.stringify(page.defaultPreset).replace(/</g, "\\u003c")};
        var hide = /^#(?:plan|f)=/.test(window.location.hash) || /[?&]justUnlocked(?:=|&|$)/.test(window.location.search);
        function read(key) {
          try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
        }
        if (!hide) {
          var plan = read("seating215lab:v1:" + preset);
          if (plan && Array.isArray(plan.guests) && Array.isArray(plan.tables)) {
            var meta = read("seating215lab:v1:meta:" + preset);
            hide = !(meta && meta.sampleGuestsActive === true &&
              typeof plan.updatedAt === "string" && meta.updatedAt === plan.updatedAt);
          }
        }
        if (!hide) {
          try {
            var plansHint = localStorage.getItem("seating215lab:has-cloud-plans");
            hide = plansHint === "1";
            if (plansHint === null) {
              var cloudHint = localStorage.getItem("seating215lab:has-cloud-session");
              hide = cloudHint === "1";
              if (cloudHint === null) {
                for (var i = 0; i < localStorage.length; i++) {
                  if ((localStorage.key(i) || "").startsWith("seating215lab:v1:active-cloud:")) { hide = true; break; }
                }
              }
            }
          } catch {}
          try { if (sessionStorage.getItem("seating215lab:pending-return")) hide = true; } catch {}
        }
        if (hide) document.documentElement.setAttribute("data-seating-hide-sample", "1");
        else document.documentElement.removeAttribute("data-seating-hide-sample");
      })();` }} />
      <SeatingPlanner defaultPreset={page.defaultPreset} />
      <SeoContentSection page={page} locale={locale} />
    </div>
  );
}
