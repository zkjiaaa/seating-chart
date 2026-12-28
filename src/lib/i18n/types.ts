export type Locale = "en" | "zh";
export const LOCALE_HTML_LANG: Record<Locale, string> = { en: "en", zh: "zh-CN" };
export function normalizeAppPath(pathname: string): string {
  return (pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname) || "/";
}
export function stripLocalePrefix(pathname: string): string {
  const p = normalizeAppPath(pathname);
  return p === "/zh" ? "/" : p.startsWith("/zh/") ? p.slice(3) : p;
}
export function getLocaleFromPathname(pathname: string): Locale {
  const p = normalizeAppPath(pathname);
  return p === "/zh" || p.startsWith("/zh/") ? "zh" : "en";
}
export function buildLocalePath(locale: Locale, basePath: string): string {
  let base = normalizeAppPath(basePath.startsWith("/") ? basePath : "/" + basePath);
  while (base === "/zh" || base.startsWith("/zh/")) base = stripLocalePrefix(base);
  return locale === "en" ? base : base === "/" ? "/zh" : "/zh" + base;
}
export function switchLocalePath(pathname: string, targetLocale: Locale): string {
  const base = stripLocalePrefix(pathname);
  return buildLocalePath(targetLocale, base === "/checkout-return" ? "/" : base);
}
export interface LocaleSwitchSnapshot {
  studioMode?: boolean;
  targetPathname: string;
  sharedHash?: string;
  sharedPlanSnapshot?: string;
  cloudPlanRecovery?: { userId: string; planId: string };
  savedAt: number;
}
const key = "seating215lab:locale-switch";
export function clearLocaleSwitchSnapshot() {
  try { sessionStorage.removeItem(key); } catch { /* Storage unavailable. */ }
}
export function saveLocaleSwitchSnapshot(value: Omit<LocaleSwitchSnapshot, "savedAt">): boolean {
  if (value.studioMode === undefined && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("studio") === "1") value = { ...value, studioMode: true };
  const record = { ...value, targetPathname: normalizeAppPath(value.targetPathname), savedAt: Date.now() };
  try {
    const json = JSON.stringify(record);
    if (value.sharedPlanSnapshot !== undefined && new TextEncoder().encode(json).length > 512 * 1024) {
      clearLocaleSwitchSnapshot();
      return false;
    }
    sessionStorage.setItem(key, json);
    return true;
  } catch {
    clearLocaleSwitchSnapshot();
    return false;
  }
}
export function peekLocaleSwitchSnapshot(): LocaleSwitchSnapshot | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) || "null");
    const age = Date.now() - data?.savedAt;
    if (data && typeof data.targetPathname === "string" && age >= 0 && age < 5 * 60_000) {
      data.targetPathname = normalizeAppPath(data.targetPathname);
      if (typeof data.sharedPlanSnapshot !== "string" || new TextEncoder().encode(data.sharedPlanSnapshot).length > 512 * 1024) delete data.sharedPlanSnapshot;
      return data;
    }
  } catch { /* Invalid storage. */ }
  clearLocaleSwitchSnapshot();
  return null;
}
export function consumeLocaleSwitchSnapshot() {
  const data = peekLocaleSwitchSnapshot();
  clearLocaleSwitchSnapshot();
  return data;
}
