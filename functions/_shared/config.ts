import type { Env } from "./types";

export const ALLOWED_APP_PATHS = [
  "/", "/pricing", "/wedding-seating-chart-ideas", "/how-to-organize-a-wedding-seating-chart",
  "/classroom-seating-chart-maker", "/banquet-seating-chart-maker",
  "/zh", "/zh/pricing", "/zh/wedding-seating-chart-ideas", "/zh/how-to-organize-a-wedding-seating-chart", "/zh/classroom-seating-chart-maker", "/zh/banquet-seating-chart-maker",
];
export function sanitizeReturnPath(path: string | null) {
  return path && ALLOWED_APP_PATHS.includes(path) ? path : "/";
}

export function normalizeCreemMode(mode: unknown) {
  if (mode === "sandbox" || mode === "test") return "test";
  return mode === "prod" ? "prod" : null;
}

export function endpoint(env: Env, override: string | undefined, fallback: string) {
  if (override === undefined) return fallback;
  const url = new URL(override);
  if (env.CREEM_ENV !== "test" || url.protocol !== "http:" ||
      !["localhost", "127.0.0.1"].includes(url.hostname) || url.username || url.password ||
      url.search || url.hash) throw new Error("Invalid upstream override");
  return url.href.replace(/\/$/, "");
}

export function validateCreemConfig(env: Env) {
  const key = env.CREEM_API_KEY ?? "";
  const test = env.CREEM_ENV === "test";
  const ok = Boolean(env.CREEM_PRODUCT_ID?.trim() && (test ? /^creem_test_\S+$/.test(key)
    : env.CREEM_ENV === "prod" && /^creem_(?!test_)\S+$/.test(key)));
  try {
    const apiBase = endpoint(env, env.CREEM_API_BASE_URL,
      test ? "https://test-api.creem.io/v1" : "https://api.creem.io/v1");
    return { ok, apiBase };
  } catch {
    return { ok: false, apiBase: "" };
  }
}

export function evaluateReadiness(env: Env) {
  const envConfigReady = Boolean(env.DB && ["prod", "test"].includes(env.CREEM_ENV ?? "")
    && env.CREEM_PRODUCT_ID?.trim());
  let authReady = Boolean(env.DB && env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim()
    && (env.SESSION_SECRET?.trim().length ?? 0) >= 32);
  try {
    for (const url of [env.GOOGLE_AUTH_BASE_URL, env.GOOGLE_TOKEN_URL, env.GOOGLE_USERINFO_URL])
      endpoint(env, url, "");
  } catch {
    authReady = false;
  }
  const creemApiReady = validateCreemConfig(env).ok;
  const webhookReady = envConfigReady && Boolean(env.CREEM_WEBHOOK_SECRET?.trim());
  return { envConfigReady, authReady, creemApiReady, webhookReady,
    purchaseReady: authReady && creemApiReady && webhookReady };
}
