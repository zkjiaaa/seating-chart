import { normalizeAppPath, type Locale } from "./i18n/types";
import { ALLOWED_APP_PATHS } from "./pricing";
import type { ExportKind, PaperSize, PosterSortMode, PosterThemeId, SeatingPlan } from "./types";

export interface AuthState {
  authenticated: boolean;
  user: { id: string; email: string; name: string | null; picture: string | null } | null;
  hasPro: boolean;
  authReady: boolean;
  purchaseReady: boolean;
}

export class ApiClientError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

const checkoutMessages = new Map([
  ["ORDER_NOT_PAID", "Payment has not been confirmed. If you paid, wait a minute and retry."],
  ["CHECKOUT_IN_PROGRESS", "Checkout is already in progress. Finish it in the original tab."],
  ["CHECKOUT_AMBIGUOUS", "We couldn't verify checkout. Check for a charge before trying again."],
  ["CHECKOUT_RECONCILIATION_REQUIRED", "Support needs to verify your payment. Contact us before paying again."],
  ["ORDER_REVOKED", "This pass was revoked. Contact support if you think this is a mistake."],
  ["CONFIG_ERROR", "Checkout is temporarily unavailable due to a configuration issue. Contact support."],
]);

export function checkoutFailure(err: unknown, locale: Locale = "en") {
  if (locale === "zh") {
    if (err instanceof ApiClientError) {
      if (err.status === 401) return { signIn: true, message: "登录已过期，请重新登录。" };
      const messages: Record<string, string> = {
        ORDER_NOT_PAID: "尚未确认付款。如已付款，请稍后重试。",
        CHECKOUT_IN_PROGRESS: "付款正在进行，请在原标签页完成。",
        CHECKOUT_AMBIGUOUS: "暂时无法确认付款，请先核对扣款记录。",
        CHECKOUT_RECONCILIATION_REQUIRED: "需要人工核实付款，请联系客服，勿重复付款。",
        ORDER_REVOKED: "此订单的使用权限已撤销，请联系客服。",
        CONFIG_ERROR: "付款暂时不可用，请联系客服。",
      };
      return { signIn: false, message: messages[err.code] ?? (err.status >= 500 ? "付款服务暂时不可用，请稍后重试。" : "付款未完成，请重试或联系客服。") };
    }
    return { signIn: false, message: "无法连接付款服务，请检查网络后重试。" };
  }
  if (err instanceof ApiClientError) {
    if (err.status === 401) return { signIn: true, message: "Your session expired." };
    const fallback = checkoutMessages.get(err.code);
    const message = err.message.trim();
    if (fallback && (!message || message === err.code || message === "Unable to complete this request." ||
        /^(?:please try again|error|unknown error|internal server error|request failed|checkout failed|something went wrong|service unavailable)[.!]?$/i.test(message))) {
      return { signIn: false, message: fallback };
    }
    if (err.status === 502 || err.status === 503) {
      return { signIn: false, message: "Payment service is temporarily unavailable." };
    }
    return { signIn: false, message: err.message };
  }
  return { signIn: false, message: "Could not reach checkout. Check your connection and try again." };
}

async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    cache: "no-store", signal,
    ...(body && {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new ApiClientError(
      typeof data?.error === "string" && data.error ? data.error : "Please try again.",
      response.status, typeof data?.code === "string" ? data.code : "UNKNOWN",
    );
  }
  return response.json();
}

export const fetchAuthMe = (signal?: AbortSignal) =>
  request<AuthState>("/api/auth/me", undefined, signal);
export const logoutSession = () => request<{ ok: true }>("/api/auth/logout", {});
export const startCreemCheckout = (signal?: AbortSignal) =>
  request<{ checkoutUrl: string; reused?: boolean } | { alreadyUnlocked: true }>("/api/checkout", {}, signal);
export const confirmCreemCheckout = (checkoutId: string) =>
  request<{ unlocked: boolean; orderId: string; revoked: boolean }>("/api/checkout/confirm", { checkoutId });

function safePath(path: string) {
  const clean = !/[?#]/.test(path) && !path.startsWith("//") ? normalizeAppPath(path) : path;
  return ALLOWED_APP_PATHS.includes(clean) ? clean : "/";
}

export function buildGoogleLoginUrl(path: string) {
  return "/api/auth/google?next=" + safePath(path);
}

export interface ExportOptions {
  kind: ExportKind;
  theme: PosterThemeId;
  sortMode: PosterSortMode;
  paperSize: PaperSize;
  showServerCue: boolean;
  showLandmarks?: boolean;
}

export interface PendingReturnState {
  studioMode?: boolean;
  intentActive?: boolean;
  pathname: string;
  reopenExport: boolean;
  exportOptions?: ExportOptions;
  autoCheckout?: boolean;
  sharedHash?: string;
  sharedPlanSnapshot?: string;
  pendingCheckoutId?: string;
  syncIntent?: boolean;
  expiredCloudRecovery?: {
    userId: string;
    planId: string | null;
    revision: number | null;
    clientDraftId: string | null;
    conflictPending?: boolean;
    planJson: string;
  };
  savedAt: number;
}

const key = "seating215lab:pending-return";

export function clearPendingReturn() {
  try { sessionStorage.removeItem(key); } catch { /* Storage may be blocked. */ }
}

function validSnapshot(value: unknown): value is string {
  const limit = 512 * 1024;
  return typeof value === "string" && value.length <= limit && new TextEncoder().encode(value).length <= limit;
}

function validRecovery(value: PendingReturnState["expiredCloudRecovery"]) {
  const id = (v: unknown) => typeof v === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(v);
  return value && typeof value.userId === "string" && value.userId.trim() &&
    (value.clientDraftId === null || id(value.clientDraftId)) &&
    (value.planId === null ? value.revision === null && id(value.clientDraftId) :
      id(value.planId) && Number.isSafeInteger(value.revision) && value.revision! > 0) &&
    (value.conflictPending === undefined || typeof value.conflictPending === "boolean") &&
    validSnapshot(value.planJson);
}

export function snapshotSharedPlan(plan: SeatingPlan | null) {
  try { return plan ? JSON.stringify(plan) : undefined; }
  catch { return undefined; }
}

export function savePendingReturn(value: Omit<PendingReturnState, "savedAt"> & { savedAt?: number }) {
  if (value.studioMode === undefined && typeof window !== "undefined" && normalizeAppPath(window.location.pathname) !== "/checkout-return" && new URLSearchParams(window.location.search).get("studio") === "1") value = { ...value, studioMode: true };
  const hash = value.sharedHash ?? (typeof window === "undefined" ? "" : window.location.hash);
  const record = {
    ...value, intentActive: value.intentActive ?? true, pathname: safePath(value.pathname), savedAt: value.intentActive === false ? (value.savedAt ?? peekPendingReturn()?.savedAt ?? 0) : Date.now(),
    sharedHash: hash.startsWith("#plan=") ? hash : undefined,
    syncIntent: typeof value.syncIntent === "boolean" ? value.syncIntent : undefined,
    expiredCloudRecovery: validRecovery(value.expiredCloudRecovery) ? value.expiredCloudRecovery : peekPendingReturn()?.expiredCloudRecovery,
    sharedPlanSnapshot: undefined,
  };
  try {
    if (validSnapshot(value.sharedPlanSnapshot)) {
      sessionStorage.setItem(key, JSON.stringify({ ...record, sharedPlanSnapshot: value.sharedPlanSnapshot }));
      return;
    }
  } catch { /* Retry without the snapshot on quota errors. */ }
  try { sessionStorage.setItem(key, JSON.stringify(record)); }
  catch { /* Preserve any previously stored recovery. */ }
}

export function rememberCheckout(checkoutId: string) {
  const pending = peekActivePendingReturn() ?? { pathname: "/", reopenExport: false };
  savePendingReturn({ ...pending, expiredCloudRecovery: peekPendingReturn()?.expiredCloudRecovery, intentActive: true, pendingCheckoutId: checkoutId, autoCheckout: false });
  return pending.pathname;
}

export function peekPendingReturn(): PendingReturnState | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) || "null");
    if (!data) return null;
    const validPath = typeof data.pathname === "string" && !/[?#]/.test(data.pathname) && !data.pathname.startsWith("//");
    if (validPath) data.pathname = normalizeAppPath(data.pathname);
    const age = Date.now() - data.savedAt;
    // Checkout and export intent expire independently of unsaved edits in this tab.
    if ((age >= 30 * 60_000 || !validPath || !ALLOWED_APP_PATHS.includes(data.pathname)) && validRecovery(data.expiredCloudRecovery)) {
      return { intentActive: false, pathname: validPath ? safePath(data.pathname) : "/", reopenExport: false, savedAt: data.savedAt,
        expiredCloudRecovery: data.expiredCloudRecovery };
    }
    if (ALLOWED_APP_PATHS.includes(data.pathname) && age >= 0 && age < 30 * 60_000) {
      if (typeof data.sharedHash !== "string") delete data.sharedHash;
      if (!validSnapshot(data.sharedPlanSnapshot)) delete data.sharedPlanSnapshot;
      if (typeof data.pendingCheckoutId !== "string") delete data.pendingCheckoutId;
      if (typeof data.syncIntent !== "boolean") delete data.syncIntent;
      if (!validRecovery(data.expiredCloudRecovery)) delete data.expiredCloudRecovery;
      const opts = data.exportOptions;
      if (opts && !(
        ["poster", "floor-plan", "catering", "place-cards", "table-numbers"].includes(opts.kind) &&
        ["slate", "ivory", "botanical", "black-tie", "terracotta", "editorial"].includes(opts.theme) &&
        ["letter", "a4", "18x24", "24x36"].includes(opts.paperSize) &&
        ["alphabetical", "by-table"].includes(opts.sortMode) &&
        typeof opts.showServerCue === "boolean" &&
        (opts.showLandmarks === undefined || typeof opts.showLandmarks === "boolean")
      )) delete data.exportOptions;
      return data;
    }
  } catch { /* Ignore unavailable or malformed storage. */ }
  clearPendingReturn();
  return null;
}

export function peekActivePendingReturn(): PendingReturnState | null {
  const data = peekPendingReturn();
  const age = Date.now() - (data?.savedAt ?? NaN);
  return data && data.intentActive !== false && age >= 0 && age < 30 * 60_000 && ALLOWED_APP_PATHS.includes(data.pathname) ? data : null;
}

export function consumePendingReturn() {
  const pending = peekPendingReturn();
  if (pending?.expiredCloudRecovery) {
    savePendingReturn({ pathname: pending.pathname, intentActive: false, reopenExport: false, sharedHash: "",
      expiredCloudRecovery: pending.expiredCloudRecovery });
  } else clearPendingReturn();
  return pending;
}

export function clearExpiredCloudRecovery() {
  const pending = peekPendingReturn();
  if (!pending?.expiredCloudRecovery) return;
  delete pending.expiredCloudRecovery;
  try { sessionStorage.setItem(key, JSON.stringify(pending)); }
  catch { clearPendingReturn(); }
}
