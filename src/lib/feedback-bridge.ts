export const DEFAULT_FEEDBACK_WIDGET_URL = "https://feedback.215lab.com/widget.js";

export function resolveFeedbackWidgetUrl(raw?: string): string {
  try {
    const url = new URL(raw?.trim() ?? "");
    if (url.protocol === "http:" || url.protocol === "https:") return url.href;
  } catch { /* Use the default for empty or malformed URLs. */ }
  return DEFAULT_FEEDBACK_WIDGET_URL;
}

export function isGuestFinderPath(pathname: string): boolean {
  return /^\/(?:zh\/)?find(?:\/.*|\.html)?$/.test(pathname);
}

type FeedbackUser = { userId: string | null; email: string | null } | null;

declare global {
  interface Window {
    Lab215Feedback?: { setUser(user: FeedbackUser): void };
    __lab215FeedbackQueue?: Array<["setUser", FeedbackUser]>;
  }
}

export function syncFeedbackUser(user: { id?: string | null; email?: string | null } | null): void {
  if (typeof window === "undefined") return;
  const payload = user ? { userId: user.id ?? null, email: user.email ?? null } : null;
  if (window.Lab215Feedback?.setUser) window.Lab215Feedback.setUser(payload);
  else (window.__lab215FeedbackQueue ??= []).push(["setUser", payload]);
}
