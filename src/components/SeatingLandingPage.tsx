import SeatingPlanner from "@/components/SeatingPlanner";
import SeoContentSection from "@/components/SeoContentSection";
import type { LandingPageConfig } from "@/lib/seo";

export default function SeatingLandingPage({ page }: { page: LandingPageConfig }) {
  return (
    <div className="pb-6">
      <section className="mx-auto max-w-4xl px-4 pt-4 pb-3 text-center sm:px-6 sm:pt-5 sm:pb-4">
        <p className="inline-flex items-center rounded-full border border-[#3d5a4c]/25 bg-[#f0f5f2] px-3 py-1 text-xs font-semibold text-[#233d32]">
          {page.heroEyebrow}
        </p>
        <h1 className="mt-3 font-serif text-2xl font-bold tracking-tight text-stone-900 sm:text-4xl">
          {page.heroTitle}
        </h1>
        <p className="mx-auto mt-2 max-w-2xl text-sm leading-relaxed text-stone-600 sm:text-base">
          {page.heroSubtitle}
        </p>
      </section>

      <SeatingPlanner defaultPreset={page.defaultPreset} />
      <SeoContentSection page={page} />
    </div>
  );
}
