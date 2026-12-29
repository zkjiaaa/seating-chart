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

      <SeatingPlanner defaultPreset={page.defaultPreset} />
      <SeoContentSection page={page} locale={locale} />
    </div>
  );
}
