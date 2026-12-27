import { getLocaleFromPathname } from "./i18n/types";
declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    clarity?: (command: string, ...args: unknown[]) => void;
  }
}

export const PROD_HOST = "seating.215lab.com";

type FunnelEventName =
  | "planner_action"
  | "export_studio_open"
  | "export_complete"
  | "export_error";

/**
 * Emits funnel telemetry to GA4 and Microsoft Clarity.
 * Never passes GA4 reserved attribution keys (source, medium, campaign, content, term).
 */
export function trackEvent(
  eventName: FunnelEventName,
  params?: Record<string, string | number | boolean>
): void {
  if (typeof window === "undefined") return;
  if (/^\/(?:zh\/)?find(?:\/|\.html$|$)/.test(window.location.pathname)) return;
  if (window.location.hostname !== PROD_HOST) return;
  try {
    window.gtag?.("event", eventName, {
      ...(params || {}),
      app_locale: getLocaleFromPathname(window.location.pathname),
    });
    window.clarity?.("event", eventName);
  } catch {
    // Ignore telemetry failures so user workflows never break
  }
}
