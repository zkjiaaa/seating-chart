import type { Metadata } from "next";
import Link from "next/link";
import HtmlShell from "@/components/HtmlShell";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";

export const metadata: Metadata = {
  title: "Page Not Found | Seating Chart Maker",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <HtmlShell locale="en">
      <div className="flex min-h-screen flex-col">
        <Navbar />
        <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-6 py-20 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#3d5a4c]">
            404 · Not Found
          </p>
          <h1 className="mt-3 font-serif text-3xl font-bold text-stone-900 sm:text-4xl">
            We couldn&apos;t find that seating chart page
          </h1>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-stone-600">
            The link may have moved or expired. Head back to the free planner to arrange tables,
            import RSVPs, and export print-ready PDFs.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/"
              className="rounded-xl bg-[#233d32] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1a2f26]"
            >
              Open Seating Planner
            </Link>
            <Link
              href="/zh"
              className="rounded-xl border border-stone-300 bg-white px-5 py-2.5 text-sm font-semibold text-stone-800 transition-colors hover:border-stone-400"
            >
              打开中文版排座工具
            </Link>
          </div>
        </main>
        <Footer />
      </div>
    </HtmlShell>
  );
}
