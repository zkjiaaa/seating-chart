/**
 * Client-side Print-Ready Pass license store.
 *
 * Trust model: the browser only keeps an UNTRUSTED cache of the last unlock.
 * Two clearly separated layers:
 *   - Trusted session fields (`sessionToken`, `expiresAt`): only meaningful
 *     after /api/verify-license re-validates the HMAC signature server-side.
 *   - Device recovery metadata (`instanceId`, `keyPreview`, `activatedAt`):
 *     NOT an authorization credential — used only to send `instance_id` on
 *     Re-verify and to Release the Creem device slot.
 * A hand-edited localStorage entry can never unlock Pro on its own.
 */

export interface StoredLicenseRecord {
  keyPreview: string;
  instanceId: string | null;
  /** Signed session credential. Null on legacy records (recovery-only). */
  sessionToken: string | null;
  /** ISO timestamp of when the signed session expires. */
  expiresAt: string | null;
  activatedAt: string;
}

/** In-memory state, set only after a server-confirmed activate/validate/session check. */
export interface VerifiedLicense {
  /** Always true on the in-memory state — set only after server verification. */
  verified: true;
  keyPreview: string;
  instanceId: string | null;
  expiresAt: string | null;
}

/** Alias for the in-memory verified license state. */
export type LicenseState = VerifiedLicense;

export type LicenseErrorCode =
  | "BAD_REQUEST"
  | "CONFIG_ERROR"
  | "LICENSE_INVALID"
  | "INSTANCE_REQUIRED"
  | "UPSTREAM_AUTH_ERROR"
  | "RATE_LIMITED"
  | "UPSTREAM_UNAVAILABLE"
  | "SESSION_INVALID"
  | "PREVIEW_UNAVAILABLE"
  | "NETWORK_ERROR"
  | "TIMEOUT";

/**
 * Pure active-license check: true only while the state exists, was set by a
 * server-verified unlock, and its `expiresAt` is a parsable future date.
 */
export function isLicenseActive(license: LicenseState | null, nowMs?: number): boolean {
  if (!license || license.verified !== true) return false;
  if (typeof license.expiresAt !== "string" || !license.expiresAt.trim()) return false;
  const expMs = Date.parse(license.expiresAt);
  return Number.isFinite(expMs) && expMs > (nowMs ?? Date.now());
}

/** True when a failed verification was a definitive server-side session kill. */
export function isSessionInvalidCode(code: LicenseErrorCode | undefined): boolean {
  return code === "SESSION_INVALID" || code === "BAD_REQUEST" || code === "LICENSE_INVALID";
}

/** True when a failed verification was transient — keep everything and retry later. */
export function isTransientLicenseError(code: LicenseErrorCode | undefined): boolean {
  return (
    code === "RATE_LIMITED" ||
    code === "UPSTREAM_UNAVAILABLE" ||
    code === "UPSTREAM_AUTH_ERROR" ||
    code === "CONFIG_ERROR" ||
    code === "NETWORK_ERROR" ||
    code === "TIMEOUT"
  );
}

export interface LicenseVerifyResult {
  valid: boolean;
  error?: string;
  code?: LicenseErrorCode;
  keyPreview?: string;
  instanceId?: string | null;
  sessionToken?: string;
  expiresAt?: string | null;
  deactivated?: boolean;
}

const LICENSE_STORAGE_KEY = "seating215lab:pro-license:v1";
const REQUEST_TIMEOUT_MS = 10_000;

export const PRO_PASS_PRICE = "$9";
export const CREEM_CHECKOUT_URL =
  process.env.NEXT_PUBLIC_CREEM_CHECKOUT_URL?.trim() || "";

interface LicenseActionBody {
  action: "activate" | "validate" | "deactivate" | "verify-session";
  licenseKey?: string;
  instanceId?: string;
  sessionToken?: string;
}

/**
 * Reads the cached record WITHOUT trusting it — callers must verify the
 * session server-side before unlocking anything. Legacy records that carry
 * no signed token (e.g. `{active, instanceId, keyPreview}`) are returned as
 * recovery-only metadata: never trusted to unlock, never discarded (the
 * instanceId is still needed for Re-verify / Release).
 */
export function loadStoredLicense(): StoredLicenseRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LICENSE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLicenseRecord> & { active?: unknown };
    const keyPreview = typeof parsed.keyPreview === "string" ? parsed.keyPreview : "";
    const instanceId = typeof parsed.instanceId === "string" ? parsed.instanceId : null;
    if (!keyPreview && !instanceId) return null;
    return {
      keyPreview,
      instanceId,
      sessionToken:
        typeof parsed.sessionToken === "string" && parsed.sessionToken ? parsed.sessionToken : null,
      expiresAt: typeof parsed.expiresAt === "string" ? parsed.expiresAt : null,
      activatedAt: typeof parsed.activatedAt === "string" ? parsed.activatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/** Returns false when storage is blocked or full so the UI can warn the user. */
export function saveStoredLicense(record: StoredLicenseRecord): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(LICENSE_STORAGE_KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

/**
 * Clears ONLY the trusted session fields (sessionToken + expiresAt), keeping
 * the device recovery metadata (instanceId / keyPreview) so Re-verify can
 * still send the original instance_id and Release can still free the slot.
 */
export function clearStoredSessionOnly(): void {
  if (typeof window === "undefined") return;
  const record = loadStoredLicense();
  if (!record) return;
  // Nothing session-shaped to clear — keep the recovery metadata as is.
  if (!record.sessionToken && !record.expiresAt) return;
  saveStoredLicense({ ...record, sessionToken: null, expiresAt: null });
}

/** Deletes the entire local record (Forget on this browser / successful Release). */
export function clearStoredLicense(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LICENSE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

async function postLicenseAction(
  body: LicenseActionBody,
  externalSignal?: AbortSignal
): Promise<LicenseVerifyResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    const res = await fetch("/api/verify-license", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (res.status === 404) {
      return {
        valid: false,
        code: "PREVIEW_UNAVAILABLE",
        error: "License activation is temporarily unavailable in this preview environment.",
      };
    }

    const data = (await res.json().catch(() => null)) as
      | {
          valid?: boolean;
          error?: string;
          code?: string;
          keyPreview?: string;
          instanceId?: string | null;
          sessionToken?: string;
          expiresAt?: string | null;
          deactivated?: boolean;
        }
      | null;

    if (data && data.valid === true) {
      return {
        valid: true,
        keyPreview: data.keyPreview,
        instanceId: data.instanceId ?? null,
        sessionToken: data.sessionToken,
        expiresAt: data.expiresAt ?? null,
        deactivated: data.deactivated === true,
      };
    }

    return {
      valid: false,
      code: (data?.code as LicenseErrorCode) || "LICENSE_INVALID",
      error: data?.error || "That license key could not be verified. Double-check for typos.",
    };
  } catch {
    if (externalSignal?.aborted || controller.signal.aborted) {
      if (externalSignal?.aborted) {
        return { valid: false, code: "NETWORK_ERROR", error: "License check was cancelled." };
      }
      return {
        valid: false,
        code: "TIMEOUT",
        error: "License check timed out. Check your connection and try again.",
      };
    }
    return {
      valid: false,
      code: "NETWORK_ERROR",
      error: "Could not reach the license server. Check your connection and try again.",
    };
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
  }
}

/** First activation on a new device (consumes a Creem device slot). */
export function activateLicenseKey(rawKey: string, signal?: AbortSignal): Promise<LicenseVerifyResult> {
  const key = rawKey.trim();
  if (!key || key.length < 8) {
    return Promise.resolve({
      valid: false,
      code: "BAD_REQUEST",
      error: "Enter the full license key from your purchase email.",
    });
  }
  return postLicenseAction({ action: "activate", licenseKey: key }, signal);
}

/** Re-verify an existing key without consuming an extra device slot. */
export function validateLicenseKey(
  rawKey: string,
  instanceId?: string | null,
  signal?: AbortSignal
): Promise<LicenseVerifyResult> {
  const key = rawKey.trim();
  if (!key || key.length < 8) {
    return Promise.resolve({
      valid: false,
      code: "BAD_REQUEST",
      error: "Enter the full license key from your purchase email.",
    });
  }
  return postLicenseAction(
    {
      action: "validate",
      licenseKey: key,
      ...(instanceId ? { instanceId } : {}),
    },
    signal
  );
}

/** Release the Creem device slot bound to this browser's instance. */
export function deactivateLicenseKey(
  rawKey: string,
  instanceId: string,
  signal?: AbortSignal
): Promise<LicenseVerifyResult> {
  const key = rawKey.trim();
  if (!key || key.length < 8) {
    return Promise.resolve({
      valid: false,
      code: "BAD_REQUEST",
      error: "Enter the full license key from your purchase email.",
    });
  }
  return postLicenseAction({ action: "deactivate", licenseKey: key, instanceId }, signal);
}

/** Server-side re-validation of a cached session token (no upstream call). */
export function verifyLicenseSession(
  sessionToken: string,
  signal?: AbortSignal
): Promise<LicenseVerifyResult> {
  return postLicenseAction({ action: "verify-session", sessionToken }, signal);
}
