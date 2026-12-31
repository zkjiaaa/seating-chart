"use client";
import { syncFeedbackUser } from "@/lib/feedback-bridge";
import { translate } from "@/lib/i18n/ui";

import { normalizeAppPath, getLocaleFromPathname, type Locale } from "@/lib/i18n/types";
import { usePathname } from "next/navigation";
import type { SeatingPlan } from "@/lib/types";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  ApiClientError, buildGoogleLoginUrl, checkoutFailure, rememberCheckout,
  savePendingReturn, startCreemCheckout, clearPendingReturn, confirmCreemCheckout, fetchAuthMe, logoutSession,
  clearExpiredCloudRecovery, peekActivePendingReturn, peekPendingReturn, type AuthState,
} from "@/lib/auth-client";
import { clearPendingCloudFailure } from "@/lib/plans-client";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/seo";

const anonymous: AuthState = {
  authenticated: false, user: null, hasPro: false, authReady: false, purchaseReady: false,
};
const unlockedMessage = "Payment confirmed. Your Print-Ready Pass is active.";
const syncKey = "seating215lab:auth-sync";
const CLOUD_SESSION_HINT_KEY = "seating215lab:has-cloud-session";

type AuthStatus = "loading" | "authenticated" | "anonymous" | "offline";
const AuthContext = createContext<(AuthState & {
  authStatus: AuthStatus;
  logoutEpoch: number;
  authErrorEpoch: number;
  signingOut: boolean;
  beforeLocaleSwitchRef: React.MutableRefObject<((targetPathname: string) => Promise<boolean>) | null>;
  beforeLogoutRef: React.MutableRefObject<(() => Promise<boolean>) | null>;
  sharedPlanRef: React.RefObject<SeatingPlan | null>;
  checkoutBusy: boolean;
  refreshAuth: () => Promise<boolean>;
  logout: () => Promise<void>;
}) | null>(null);

function terminalCheckoutError(err: unknown) {
  return err instanceof ApiClientError &&
    (err.code === "ORDER_REVOKED" || err.status === 400 || err.status === 403);
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("Missing AuthProvider");
  return context;
}

export default function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const locale = getLocaleFromPathname(pathname);
  const beforeLocaleSwitchRef = useRef<((targetPathname: string) => Promise<boolean>) | null>(null);
  const sharedPlanRef = useRef<SeatingPlan | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [failure, setFailure] = useState<(ReturnType<typeof checkoutFailure> & {
    beforeSignIn?: () => void;
    retry?: () => void;
  })>();
  const [authStatus, setAuthStatus] = useState<AuthStatus>("loading");
  const [authErrorEpoch, setAuthErrorEpoch] = useState(0);
  const [logoutEpoch, setLogoutEpoch] = useState(0);
  const beforeLogoutRef = useRef<(() => Promise<boolean>) | null>(null);
  const [auth, setAuth] = useState(anonymous);
  const [notice, setNotice] = useState("");
  const unlockPending = useRef(false);
  const sequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const signingOutRef = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const lastOwner = useRef<string | null>(null);

  const invalidate = useCallback(() => {
    sequence.current++;
    controller.current?.abort();
  }, []);

  const refreshAuth = useCallback(async () => {
    if (signingOutRef.current) return false;
    invalidate();
    const id = sequence.current;
    controller.current = new AbortController();
    try {
      const state = await fetchAuthMe(controller.current.signal);
      if (id !== sequence.current) return false;
      const hasPro = state.authenticated === true && !!state.user && state.hasPro === true;
      // Resolve an already-granted pass before the planner checks whether it can reopen.
      if (hasPro) {
        const pending = peekPendingReturn();
        if (pending && normalizeAppPath(pending.pathname) === normalizeAppPath(window.location.pathname) &&
            (pending.pendingCheckoutId || pending.autoCheckout)) {
          savePendingReturn({ ...pending, pendingCheckoutId: undefined, autoCheckout: false });
          if (pending.pendingCheckoutId) unlockPending.current = true;
        }
      }
      const authenticated = !!(state.authenticated && state.user);
      try { localStorage.setItem(CLOUD_SESSION_HINT_KEY, authenticated ? "1" : "0"); } catch { /* Storage unavailable */ }
      if (authenticated && state.user) {
        if (lastOwner.current && lastOwner.current !== state.user.id) clearPendingCloudFailure(lastOwner.current);
        lastOwner.current = state.user.id;
        const recovery = peekPendingReturn()?.expiredCloudRecovery;
        if (recovery && recovery.userId !== state.user.id) clearExpiredCloudRecovery();
      }
      setAuthStatus(authenticated ? "authenticated" : "anonymous");
      setAuth({ ...state, authenticated, user: authenticated ? state.user : null, hasPro });
      if (unlockPending.current) {
        unlockPending.current = false;
        if (hasPro) setNotice(locale === "zh" ? "付款已确认，打印通行证已生效。" : unlockedMessage);
      }
      return hasPro;
    } catch {
      if (id === sequence.current) setAuthStatus("offline");
      return false;
    }
  }, [invalidate, locale]);

  const resetSession = useCallback(() => {
    try {
      localStorage.setItem(CLOUD_SESSION_HINT_KEY, "0");
      localStorage.removeItem("seating215lab:has-cloud-plans");
    } catch { /* Storage unavailable */ }
    invalidate();
    unlockPending.current = false;
    setAuthStatus("anonymous");
    setLogoutEpoch(epoch => epoch + 1);
    setAuth(prev => ({ ...prev, authenticated: false, user: null, hasPro: false }));
    setFailure(undefined);
    if (lastOwner.current) clearPendingCloudFailure(lastOwner.current);
    lastOwner.current = null;
    clearPendingReturn();
    setNotice("");
  }, [invalidate]);

  async function logout() {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);
    invalidate();
    try {
      if (await beforeLogoutRef.current?.() === false) return;
      await logoutSession();
      resetSession();
      try { localStorage.setItem(syncKey, String(Date.now())); } catch { /* Local only */ }
    } catch {
      setNotice(translate(locale, "Sign-out failed. Check your connection and try again."));
    } finally {
      signingOutRef.current = false;
      setSigningOut(false);
    }
  }

  useEffect(() => {
    const url = new URL(window.location.href);
    const error = url.searchParams.get("auth_error");
    const justUnlocked = url.searchParams.has("justUnlocked");
    if (error !== null || justUnlocked) {
      url.searchParams.delete("auth_error");
      url.searchParams.delete("justUnlocked");
      window.history.replaceState(window.history.state, "", url);
      if (error !== null) {
        const pending = peekPendingReturn();
        if (pending) savePendingReturn({ ...pending, autoCheckout: false, syncIntent: false });
        const messages = new Map([
          ["cancelled", "Google sign-in was cancelled."],
          ["state_mismatch", "Your sign-in expired. Please try again."],
          ["unverified_email", "Please use a Google account with a verified email."],
        ]);
        queueMicrotask(() => {
          setAuthErrorEpoch(epoch => epoch + 1);
          setNotice(translate(locale, messages.get(error) ?? "Google sign-in failed. Please try again."));
        });
      } else {
        unlockPending.current = true;
      }
    }
    const visible = () => {
      if (document.visibilityState === "visible") void refreshAuth();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setCheckoutBusy(false);
        void refreshAuth();
      }
    };
    const sync = (event: StorageEvent) => {
      if (event.key !== syncKey) return;
      resetSession();
    };
    queueMicrotask(() => void refreshAuth());
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", restore);
    return () => {
      invalidate();
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", restore);
    };
  }, [invalidate, refreshAuth, resetSession, locale]);

  const { authenticated, hasPro, purchaseReady, user } = auth;
  useEffect(() => {
    syncFeedbackUser(authenticated && user ? { id: user.id, email: user.email } : null);
    // Only identity fields affect the widget; other account updates need no sync.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, user?.id, user?.email]);
  useEffect(() => {
    if (!authenticated || hasPro || pathname === "/checkout-return") return;
    const pending = peekPendingReturn();
    if (!pending || normalizeAppPath(pending.pathname) !== normalizeAppPath(pathname)) return;
    const id = pending.pendingCheckoutId;
    if (!id && pending.autoCheckout !== true) return;
    const finished = { ...pending, autoCheckout: false, pendingCheckoutId: undefined };
    if (!id && !purchaseReady) return;

    const attempt = new AbortController();
    const { signal } = attempt;
    async function resume() {
      if (signal.aborted) return;
      setCheckoutBusy(true);
      setFailure(undefined);
      if (!id) savePendingReturn(finished);
      try {
        if (id) {
          const result = await confirmCreemCheckout(id);
          if (signal.aborted) return;
          savePendingReturn(finished);
          if (result.revoked || !result.unlocked) {
            throw new ApiClientError("This order has no active pass.", 409, "ORDER_REVOKED");
          }
        } else {
          const result = await startCreemCheckout(signal);
          if (signal.aborted) return;
          if ("checkoutUrl" in result) {
            if (new URL(result.checkoutUrl).protocol !== "https:") throw new Error();
            window.location.assign(result.checkoutUrl);
            return;
          }
        }
        unlockPending.current = true;
        if (!(await refreshAuth()) && !signal.aborted) setNotice(translate(locale, "Please refresh to verify your pass."));
      } catch (err) {
        if (signal.aborted) return;
        const problem = checkoutFailure(err, locale);
        const terminal = terminalCheckoutError(err);
        if (terminal) savePendingReturn(finished);
        setFailure({
          ...problem,
          beforeSignIn: problem.signIn && !id
            ? () => savePendingReturn({ ...finished, autoCheckout: true })
            : undefined,
          retry: terminal ? undefined : () => void resume(),
        });
      }
      if (!signal.aborted) setCheckoutBusy(false);
    }
    queueMicrotask(() => void resume());
    return () => {
      attempt.abort();
      setCheckoutBusy(false);
      setFailure(undefined);
    };
  }, [authenticated, hasPro, purchaseReady, user?.id, pathname, refreshAuth, locale]);

  const banner = notice === unlockedMessage && !auth.hasPro ? "" : notice;
  return (
    <AuthContext.Provider value={{ ...auth, authStatus, signingOut, logoutEpoch, authErrorEpoch, beforeLogoutRef, beforeLocaleSwitchRef, logout, refreshAuth, sharedPlanRef, checkoutBusy: checkoutBusy || !!failure }}>
      {failure && (
        <div role="alert" className="fixed inset-x-3 top-18 z-[101] mx-auto max-w-lg space-x-3 rounded-xl bg-stone-900 p-4 text-sm text-white shadow-lg">
          {failure.message}{" "}
          {failure.signIn ? (
            <a className="underline" href={buildGoogleLoginUrl(pathname)} onClick={failure.beforeSignIn}>{translate(locale, "Continue with Google to finish unlocking")}</a>
          ) : failure.retry && <button className="underline" onClick={failure.retry}>{translate(locale, "Retry")}</button>}
          <a className="underline" href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a>
          <button className="underline" onClick={() => setFailure(undefined)}>{translate(locale, "Dismiss")}</button>
        </div>
      )}
      {banner && !failure && (
        <div role="status" className="print-hide fixed inset-x-3 top-18 z-[100] mx-auto flex max-w-lg items-center justify-between gap-3 rounded-xl bg-stone-900 p-4 text-sm text-white shadow-lg">
          {translate(locale, banner)}
          <button className="underline" onClick={() => setNotice("")}>{translate(locale, "Dismiss")}</button>
        </div>
      )}
      {children}
    </AuthContext.Provider>
  );
}

export function CheckoutReturn() {
  const [locale, setLocale] = useState<Locale>("en");
  const [failure, setFailure] = useState<ReturnType<typeof checkoutFailure>>();
  const [loginPath, setLoginPath] = useState("/");
  const [retry, setRetry] = useState(0);
  const { refreshAuth } = useAuth();
  useEffect(() => {
    const returnLocale = getLocaleFromPathname(peekActivePendingReturn()?.pathname ?? "/");
    let cancelled = false;
    const id = new URLSearchParams(window.location.search).get("checkout_id");
    async function confirm() {
      if (!id) return setFailure({ signIn: false, message: returnLocale === "zh" ? "付款回跳链接缺少订单标识。" : "This return link is missing the checkout ID." });
      try {
        const result = await confirmCreemCheckout(id);
        if (cancelled) return;
        const pending = peekActivePendingReturn();
        if (pending?.pendingCheckoutId === id) savePendingReturn({ ...pending, pendingCheckoutId: undefined });
        if (result.revoked || !result.unlocked) {
          setFailure({ signIn: false, message: returnLocale === "zh" ? "此订单没有有效通行证，请联系客服。" : "This order has no active pass. Contact support for help." });
          return;
        }
        await refreshAuth();
        if (!cancelled) window.location.replace((pending?.pathname ?? "/") + "?justUnlocked=1");
      } catch (err) {
        if (cancelled) return;
        const problem = checkoutFailure(err, returnLocale);
        if (problem.signIn) setLoginPath(rememberCheckout(id));
        if (terminalCheckoutError(err)) {
          const pending = peekActivePendingReturn();
          if (pending?.pendingCheckoutId === id) savePendingReturn({ ...pending, pendingCheckoutId: undefined });
        }
        setFailure(problem);
      }
    }
    queueMicrotask(() => { if (!cancelled) { setLocale(returnLocale); void confirm(); } });
    return () => { cancelled = true; };
  }, [refreshAuth, retry]);

  return (
    <>
      <h1 className="font-serif text-3xl font-bold">{locale === "zh" ? "确认付款" : "Confirming your payment"}</h1>
      <p role="status" className="my-5">{failure?.message || (locale === "zh" ? "正在确认付款…" : "Confirming your payment…")}</p>
      {failure?.signIn ? (
        <a className="inline-block rounded-xl bg-stone-900 px-4 py-3 text-white" href={buildGoogleLoginUrl(loginPath)}>
          {translate(locale, "Continue with Google to finish unlocking")}
        </a>
      ) : failure && (
        <button className="underline" onClick={() => { setFailure(undefined); setRetry(n => n + 1); }}>{translate(locale, "Retry")}</button>
      )}
      <p className="mt-4"><a className="underline" href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a></p>
    </>
  );
}
