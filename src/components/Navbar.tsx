"use client";
import { translate } from "@/lib/i18n/ui";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { useLocale } from "./LocaleProvider";
import { switchLocalePath, saveLocaleSwitchSnapshot, buildLocalePath, normalizeAppPath } from "@/lib/i18n/types";
import { getSiblingLandingLinks } from "@/lib/seo";

import { useAuth } from "./AuthProvider";
import { buildGoogleLoginUrl, peekPendingReturn, rememberCheckout, savePendingReturn, snapshotSharedPlan } from "@/lib/auth-client";

function Account() {
  const locale = useLocale();
  const pathname = usePathname();
  const { user, authReady, hasPro, logout, sharedPlanRef } = useAuth();
  if (!user) {
    return authReady ? (
      <a href={buildGoogleLoginUrl(pathname)}
        onClick={(event) => {
          const pending = peekPendingReturn();
          if (pathname === "/checkout-return") {
            event.preventDefault();
            const id = new URLSearchParams(window.location.search).get("checkout_id");
            const existingPathname = id ? rememberCheckout(id) : pending?.pathname ?? "/";
            window.location.assign(buildGoogleLoginUrl(existingPathname));
            return;
          }
          if (pending?.pendingCheckoutId) {
            event.preventDefault();
            window.location.assign(buildGoogleLoginUrl(pending.pathname));
            return;
          }
          savePendingReturn({ pathname, reopenExport: false,
            sharedPlanSnapshot: snapshotSharedPlan(sharedPlanRef.current) });
        }}
        className="inline-flex h-10 items-center rounded-lg border border-stone-300 px-3 text-sm font-semibold whitespace-nowrap">
        {translate(locale, "Sign in")}
      </a>
    ) : (
      <span
        aria-hidden="true"
        className="invisible pointer-events-none select-none inline-flex h-10 items-center rounded-lg border border-transparent px-3 text-sm font-semibold whitespace-nowrap"
      >
        {translate(locale, "Sign in")}
      </span>
    );
  }
  const name = user.name || user.email;
  return (
    <details onToggle={e => { if (e.currentTarget.open) document.querySelectorAll<HTMLDetailsElement>("header details").forEach(node => { if (node !== e.currentTarget) node.open = false; }); }} data-clarity-mask="true" className="relative max-w-[220px] text-sm">
      <summary className="flex h-10 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-stone-200">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-stone-900 text-white">{name[0]?.toUpperCase()}</span>
        <span className="max-w-[120px] truncate">{name}</span>
        {hasPro && <span className="rounded bg-emerald-100 px-1 text-xs text-emerald-900">Pro</span>}
        <span aria-hidden="true">▾</span>
      </summary>
      <div className="right-0 w-60 space-y-2 rounded-xl border border-stone-200 bg-white p-4 shadow-md lg:absolute">
        <p className="break-all">{user.email}</p>
        <p className="font-medium">{translate(locale, hasPro ? "Print-Ready Pass Active" : "Free Plan")}</p>
        <button className="font-semibold underline" onClick={logout}>{translate(locale, "Sign out")}</button>
      </div>
    </details>
  );
}

export default function Navbar() {
  const pathname = usePathname();
  const locale = useLocale();
  const SIBLING_LANDING_LINKS = getSiblingLandingLinks(locale);
  const { beforeLocaleSwitchRef, sharedPlanRef } = useAuth();
  const targetLocale = locale === "en" ? "zh" : "en";
  const targetPathname = switchLocalePath(pathname, targetLocale);
  const languageSwitch = <Link href={switchLocalePath(pathname, targetLocale)} onClick={async event => {
    event.preventDefault();
    if (await beforeLocaleSwitchRef.current?.(targetPathname) === false) return;
    const hash = /^#(?:plan|f)=/.test(window.location.hash) ? window.location.hash : "";
    const saved = saveLocaleSwitchSnapshot({ studioMode: new URLSearchParams(window.location.search).get("studio") === "1" || undefined, targetPathname, sharedHash: hash, sharedPlanSnapshot: snapshotSharedPlan(sharedPlanRef.current) });
    if (!saved && sharedPlanRef.current) {
      window.alert(locale === "zh" ? "无法保存分享预览修改，请先导出 JSON 备份再切换语言。" : "Could not save preview edits. Export a JSON backup before switching languages.");
      return;
    }
    window.location.assign(targetPathname + hash);
  }} className="px-3 py-2 text-sm">{locale === "en" ? "中文" : "EN"}</Link>;
  const [open, setOpen] = useState(false);
  const guidesRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && (e.defaultPrevented || e.repeat || e.isComposing)) return;
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.type === "pointerdown" && guidesRef.current?.contains(e.target as Node)) return;
      if (guidesRef.current) guidesRef.current.open = false;
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", close); };
  }, []);
  useEffect(() => { if (guidesRef.current) guidesRef.current.open = false; }, [pathname]);
  const NAV_LINKS = [
    ...SIBLING_LANDING_LINKS,
    { path: buildLocalePath(locale, "/pricing"), label: locale === "zh" ? "价格" : "Pricing" },
  ];

  return (
    <header className="print-hide sticky top-0 z-40 border-b border-stone-200/80 bg-[#faf8f4]/95 backdrop-blur">
      <div className="mx-auto flex h-15 max-w-7xl items-center justify-between px-4 sm:px-6">
        <Link
          href={buildLocalePath(locale, "/")}
          className="flex shrink-0 items-center gap-2.5 whitespace-nowrap text-stone-900 transition-opacity hover:opacity-80"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-stone-900 text-xs font-bold tracking-tight text-[#faf8f4]">
            SC
          </span>
          <span className="font-serif text-lg font-bold tracking-tight">
            {translate(locale, "Seating Chart")}
          </span>
        </Link>

        <nav className="hidden items-center gap-1 lg:flex" aria-label={translate(locale, "Main navigation")}>
          <details ref={guidesRef} className="relative" onToggle={e => {
            if (e.currentTarget.open) document.querySelectorAll<HTMLDetailsElement>('details[data-clarity-mask]').forEach(node => { node.open = false; });
          }}>
            <summary className="cursor-pointer list-none rounded-lg px-3 py-2 text-sm text-stone-600">{locale === "zh" ? "模板与指南" : "Templates & Guides"} ▾</summary>
            <div className="absolute right-0 mt-2 grid w-64 gap-1 rounded-xl border border-stone-200 bg-white p-2 shadow-lg">
              {SIBLING_LANDING_LINKS.map(item => <Link key={item.path} href={item.path}
                aria-current={pathname === item.path ? "page" : undefined}
                onClick={() => { if (guidesRef.current) guidesRef.current.open = false; }}
                className="rounded-lg px-3 py-2 text-sm hover:bg-[#eaf2ee]">{item.label}</Link>)}
            </div>
          </details>
          <Link href={buildLocalePath(locale, "/pricing")} aria-current={normalizeAppPath(pathname) === buildLocalePath(locale, "/pricing") ? "page" : undefined} className="px-3 py-2 text-sm">{translate(locale, "Pricing")}</Link>
          {languageSwitch}<Account />
        </nav>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center justify-center rounded-lg border border-stone-300 bg-white p-2 text-stone-700 lg:hidden"
          aria-label={translate(locale, open ? "Close menu" : "Open menu")}
          aria-expanded={open}
          aria-controls="mobile-navigation"
        >
          {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </button>
      </div>

      {open && (
        <nav
          className="border-t border-stone-200 bg-[#faf8f4] px-4 py-3 lg:hidden"
          id="mobile-navigation"
          aria-label={translate(locale, "Mobile navigation")}
        >
          <div className="flex flex-col gap-1">
            {NAV_LINKS.map((item) => {
              const active = pathname === item.path;
              return (
                <Link
                  key={item.path}
                  href={item.path}
                  aria-current={active ? "page" : undefined}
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
            {languageSwitch}<Account />
          </div>
        </nav>
      )}
    </header>
  );
}
