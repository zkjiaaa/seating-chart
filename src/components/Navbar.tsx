"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { SIBLING_LANDING_LINKS } from "@/lib/seo";

export default function Navbar() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const NAV_LINKS = [
    ...SIBLING_LANDING_LINKS,
    { path: "/pricing", label: "Pricing" },
  ];

  return (
    <header className="print-hide sticky top-0 z-40 border-b border-stone-200/80 bg-[#faf8f4]/95 backdrop-blur">
      <div className="mx-auto flex h-15 max-w-7xl items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2.5 text-stone-900 transition-opacity hover:opacity-80"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-stone-900 text-xs font-bold tracking-tight text-[#faf8f4]">
            SC
          </span>
          <span className="font-serif text-lg font-bold tracking-tight">
            Seating Chart
          </span>
        </Link>

        <nav className="hidden items-center gap-1 lg:flex" aria-label="Main navigation">
          {NAV_LINKS.map((item) => {
            const active = pathname === item.path;
            return (
              <Link
                key={item.path}
                href={item.path}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors ${
                  active
                    ? "bg-stone-900 text-[#faf8f4]"
                    : "text-stone-600 hover:bg-stone-200/60 hover:text-stone-900"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center justify-center rounded-lg border border-stone-300 bg-white p-2 text-stone-700 lg:hidden"
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
        >
          {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </button>
      </div>

      {open && (
        <nav
          className="border-t border-stone-200 bg-[#faf8f4] px-4 py-3 lg:hidden"
          aria-label="Mobile navigation"
        >
          <div className="flex flex-col gap-1">
            {NAV_LINKS.map((item) => {
              const active = pathname === item.path;
              return (
                <Link
                  key={item.path}
                  href={item.path}
                  onClick={() => setOpen(false)}
                  className={`rounded-lg px-3 py-2 text-sm font-medium ${
                    active
                      ? "bg-stone-900 text-[#faf8f4]"
                      : "text-stone-700 hover:bg-stone-200/60"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </header>
  );
}
