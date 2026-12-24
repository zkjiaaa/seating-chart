/**
 * Cloudflare Pages Function: Creem license verification with server-signed
 * session credentials (HMAC-SHA256) and full activate/validate/deactivate
 * lifecycle. Fail-closed: missing config, wrong product, wrong mode, or an
 * unparsable expiry never unlocks Pro. Upstream error text is never leaked.
 */
interface Env {
  CREEM_API_KEY?: string;
  CREEM_PRODUCT_ID?: string;
  CREEM_ENV?: string;
}

interface CreemInstance {
  id?: string;
  mode?: string;
  status?: string;
}

interface CreemLicenseResponse {
  status?: string;
  mode?: string;
  product_id?: string;
  key?: string;
  activation?: number;
  activation_limit?: number | null;
  expires_at?: string | null;
  message?: string | string[];
  error?: string;
  instance?: CreemInstance | null;
}

interface SessionPayload {
  v: number;
  productId: string;
  mode: string;
  instanceId: string | null;
  keyPreview: string;
  iat: number;
  exp: number;
}

const ALLOWED_ORIGINS = new Set([
  "https://seating.215lab.com",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:4179",
  "http://127.0.0.1:4181",
]);

/** Stable, client-safe error codes mapped from upstream HTTP status. */
const ERROR_MESSAGES: Record<string, string> = {
  BAD_REQUEST: "Enter the full license key from your purchase email.",
  CONFIG_ERROR: "License verification is not configured on this deployment. Please try again later.",
  LICENSE_INVALID: "That license key is invalid, expired, or has reached its device limit.",
  INSTANCE_REQUIRED: "Enter the license key originally activated on this browser to release its device slot.",
  UPSTREAM_AUTH_ERROR: "License verification is temporarily unavailable. Please try again later.",
  RATE_LIMITED: "Too many attempts. Please wait a minute and try again.",
  UPSTREAM_UNAVAILABLE: "License verification service is temporarily busy. Please try again shortly.",
  SESSION_INVALID: "Your unlock session is no longer valid. Please re-enter your license key.",
};

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const SESSION_TOKEN_MAX_LENGTH = 4096;
const LICENSE_KEY_MIN = 8;
const LICENSE_KEY_MAX = 128;
const INSTANCE_ID_MAX = 128;

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function fail(code: keyof typeof ERROR_MESSAGES, status: number): Response {
  return jsonResponse({ valid: false, code, error: ERROR_MESSAGES[code] }, status);
}

function getCreemApiBase(apiKey: string): string {
  return apiKey.startsWith("creem_test_")
    ? "https://test-api.creem.io/v1"
    : "https://api.creem.io/v1";
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(token: string): Uint8Array | null {
  try {
    const padded =
      token.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (token.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function hmacSign(hmacKey: string, message: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(hmacKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return new Uint8Array(signature);
}

/** Constant-time comparison so token forgery never leaks timing information. */
function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length === b.length ? 0 : 1;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

async function issueSessionToken(
  hmacKey: string,
  payload: SessionPayload
): Promise<string> {
  const body = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = bytesToBase64Url(await hmacSign(hmacKey, body));
  return `${body}.${signature}`;
}

async function verifySessionToken(
  hmacKey: string,
  token: string
): Promise<SessionPayload | null> {
  const dot = token.indexOf(".");
  if (dot <= 0 || token.length > SESSION_TOKEN_MAX_LENGTH) return null;
  const body = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const signatureBytes = base64UrlToBytes(signature);
  if (!signatureBytes) return null;
  const expected = await hmacSign(hmacKey, body);
  if (!timingSafeEqual(signatureBytes, expected)) return null;
  const bodyBytes = base64UrlToBytes(body);
  if (!bodyBytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bodyBytes)) as Partial<SessionPayload>;
    if (
      parsed.v !== 1 ||
      typeof parsed.productId !== "string" ||
      typeof parsed.mode !== "string" ||
      typeof parsed.keyPreview !== "string" ||
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number" ||
      (parsed.instanceId !== null && typeof parsed.instanceId !== "string")
    ) {
      return null;
    }
    return parsed as SessionPayload;
  } catch {
    return null;
  }
}

export async function onRequestPost(context: {
  request: Request;
  env: Env;
}): Promise<Response> {
  try {
    const origin = context.request.headers.get("Origin");
    if (origin && !ALLOWED_ORIGINS.has(origin) && !origin.endsWith(".pages.dev")) {
      return jsonResponse({ valid: false, code: "BAD_REQUEST", error: "Request origin not allowed." }, 403);
    }

    const contentType = context.request.headers.get("Content-Type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return fail("BAD_REQUEST", 415);
    }

    const payload = (await context.request.json().catch(() => null)) as
      | { action?: unknown; licenseKey?: unknown; instanceId?: unknown; sessionToken?: unknown }
      | null;
    if (!payload || typeof payload !== "object") {
      return fail("BAD_REQUEST", 400);
    }

    const action =
      typeof payload.action === "string" && payload.action.trim()
        ? payload.action.trim().toLowerCase()
        : "activate";
    if (action !== "activate" && action !== "validate" && action !== "deactivate" && action !== "verify-session") {
      return fail("BAD_REQUEST", 400);
    }

    // Fail closed when the deployment is missing required Creem configuration
    const apiKey = context.env.CREEM_API_KEY?.trim() || "";
    const productId = context.env.CREEM_PRODUCT_ID?.trim() || "";
    if (!apiKey || !productId) {
      return fail("CONFIG_ERROR", 503);
    }
    // CREEM_ENV must be EXACTLY "prod" or "test" — the raw value is compared
    // with no trimming and no case folding, so missing, "PROD", " test ",
    // "production", … all fail closed instead of degrading to prefix checks.
    const declaredEnv = context.env.CREEM_ENV ?? "";
    if (declaredEnv !== "prod" && declaredEnv !== "test") {
      return fail("CONFIG_ERROR", 503);
    }
    // Positive prefix validation per the Creem key contract: production keys
    // start with "creem_" (never "creem_test_"); test keys start with
    // "creem_test_". Any other prefix (e.g. "sk_live_…") fails closed.
    const isProdKey = apiKey.startsWith("creem_") && !apiKey.startsWith("creem_test_");
    const isTestKey = apiKey.startsWith("creem_test_");
    if (declaredEnv === "prod" && !isProdKey) {
      return fail("CONFIG_ERROR", 503);
    }
    if (declaredEnv === "test" && !isTestKey) {
      return fail("CONFIG_ERROR", 503);
    }
    // The declared environment also bounds which upstream response modes are
    // trusted: prod only accepts "prod", test accepts "test"/"sandbox".
    const allowedModes = declaredEnv === "test" ? ["test", "sandbox"] : ["prod"];
    const hmacKey = `${apiKey}:${productId}`;

    if (action === "verify-session") {
      const token = typeof payload.sessionToken === "string" ? payload.sessionToken.trim() : "";
      const session = token ? await verifySessionToken(hmacKey, token) : null;
      if (
        !session ||
        session.productId !== productId ||
        !allowedModes.includes(session.mode) ||
        session.exp <= Date.now()
      ) {
        return fail("SESSION_INVALID", 401);
      }
      return jsonResponse(
        {
          valid: true,
          keyPreview: session.keyPreview,
          instanceId: session.instanceId,
          expiresAt: new Date(session.exp).toISOString(),
        },
        200
      );
    }

    const rawKey = typeof payload.licenseKey === "string" ? payload.licenseKey.trim() : "";
    if (!rawKey || rawKey.length < LICENSE_KEY_MIN || rawKey.length > LICENSE_KEY_MAX) {
      return fail("BAD_REQUEST", 400);
    }
    const instanceId =
      typeof payload.instanceId === "string" ? payload.instanceId.trim().slice(0, INSTANCE_ID_MAX) : "";

    let path: string;
    let upstreamBody: Record<string, unknown>;
    if (action === "activate") {
      path = "/licenses/activate";
      upstreamBody = { key: rawKey, instance_name: "seating-chart-web" };
    } else if (action === "validate") {
      path = "/licenses/validate";
      upstreamBody = instanceId ? { key: rawKey, instance_id: instanceId } : { key: rawKey };
    } else {
      if (!instanceId) {
        return fail("INSTANCE_REQUIRED", 400);
      }
      path = "/licenses/deactivate";
      upstreamBody = { key: rawKey, instance_id: instanceId };
    }

    let upstream: Response;
    try {
      upstream = await fetch(`${getCreemApiBase(apiKey)}${path}`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "x-api-key": apiKey,
        },
        body: JSON.stringify(upstreamBody),
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      return fail("UPSTREAM_UNAVAILABLE", 502);
    }

    // Map upstream statuses to stable codes; never echo upstream error text
    if (upstream.status === 401 || upstream.status === 403) {
      return fail("UPSTREAM_AUTH_ERROR", 503);
    }
    if (upstream.status === 429) {
      return fail("RATE_LIMITED", 429);
    }
    if (upstream.status >= 500) {
      return fail("UPSTREAM_UNAVAILABLE", 502);
    }
    if (upstream.status !== 200) {
      return fail("LICENSE_INVALID", 400);
    }

    const data = (await upstream.json().catch(() => null)) as CreemLicenseResponse | null;
    if (!data) {
      return fail("UPSTREAM_UNAVAILABLE", 502);
    }

    // Deactivate only releases a device slot: defend the product boundary when
    // the upstream response includes one, without demanding full grant fields.
    if (action === "deactivate") {
      if (typeof data.product_id === "string" && data.product_id !== productId) {
        return fail("LICENSE_INVALID", 400);
      }
      if (typeof data.mode === "string" && !allowedModes.includes(data.mode)) {
        return fail("LICENSE_INVALID", 400);
      }
      return jsonResponse({ valid: true, deactivated: true }, 200);
    }

    // Strict grant validation: status, product, mode, and expiry must all close the loop
    if (data.status !== "active") {
      return fail("LICENSE_INVALID", 400);
    }
    if (data.product_id !== productId) {
      return fail("LICENSE_INVALID", 400);
    }
    if (typeof data.mode !== "string" || !allowedModes.includes(data.mode)) {
      return fail("LICENSE_INVALID", 400);
    }

    let licenseExpMs: number | null = null;
    if (data.expires_at !== null && data.expires_at !== undefined) {
      // A non-null expiry that cannot be parsed fails closed
      if (typeof data.expires_at !== "string" || !data.expires_at.trim()) {
        return fail("LICENSE_INVALID", 400);
      }
      const expiresMs = Date.parse(data.expires_at);
      if (!Number.isFinite(expiresMs)) {
        return fail("LICENSE_INVALID", 400);
      }
      if (expiresMs <= Date.now()) {
        return fail("LICENSE_INVALID", 400);
      }
      licenseExpMs = expiresMs;
    }

    if (action === "activate") {
      if (
        !data.instance ||
        typeof data.instance.id !== "string" ||
        !data.instance.id ||
        data.instance.status !== "active"
      ) {
        return fail("LICENSE_INVALID", 400);
      }
    } else if (data.instance) {
      if (data.instance.status !== "active") {
        return fail("LICENSE_INVALID", 400);
      }
      if (instanceId && data.instance.id !== instanceId) {
        return fail("LICENSE_INVALID", 400);
      }
    }

    const instanceIdOut = typeof data.instance?.id === "string" ? data.instance.id : null;
    const now = Date.now();
    const sessionExpMs =
      licenseExpMs !== null ? Math.min(now + SESSION_TTL_MS, licenseExpMs) : now + SESSION_TTL_MS;
    const keyPreview = `${rawKey.slice(0, 4)}…${rawKey.slice(-4)}`;
    const sessionToken = await issueSessionToken(hmacKey, {
      v: 1,
      productId,
      mode: data.mode as string,
      instanceId: instanceIdOut,
      keyPreview,
      iat: now,
      exp: sessionExpMs,
    });

    return jsonResponse(
      {
        valid: true,
        keyPreview,
        instanceId: instanceIdOut,
        sessionToken,
        expiresAt: new Date(sessionExpMs).toISOString(),
      },
      200
    );
  } catch {
    return fail("UPSTREAM_UNAVAILABLE", 502);
  }
}
