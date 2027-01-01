import { evaluateReadiness, normalizeCreemMode, validateCreemConfig } from "../_shared/config";
import { hasActiveProEntitlement } from "../_shared/entitlements";
import { fetchUpstream, jsonResponse, methodNotAllowed, problem, requireSameOriginPost } from "../_shared/http";
import { getAuthenticatedUser } from "../_shared/session";
import { type Context, nonempty } from "../_shared/types";
import { checkOrder } from "./checkout/confirm";

type Attempt = {
  id: string; status: "open" | "pending" | "ambiguous"; expires_at: string;
  creem_checkout_id: string | null; checkout_url: string | null;
};

const unresolved = () => problem(409, "CHECKOUT_RECONCILIATION_REQUIRED",
  "A previous checkout attempt did not finish confirming. Please refresh in a moment or email hello@215lab.com for immediate help.");
const busy = () => problem(409, "CHECKOUT_IN_PROGRESS");
const unlocked = () => jsonResponse({ alreadyUnlocked: true });
const now = () => new Date().toISOString();

export async function onRequestPost({ request, env }: Context) {
  if (!requireSameOriginPost(request)) return problem(403, "BAD_ORIGIN");
  const ready = evaluateReadiness(env);
  if (!ready.authReady) return problem(503, "CONFIG_ERROR");
  const user = await getAuthenticatedUser(request, env);
  if (!user) return problem(401, "UNAUTHORIZED");
  if (!ready.purchaseReady) return problem(503, "CONFIG_ERROR");

  const db = env.DB;
  const product = env.CREEM_PRODUCT_ID!;
  const mode = env.CREEM_ENV!;
  const scope = [user.id, product, mode];
  const active = () => hasActiveProEntitlement(db, user.id, product, mode);
  const blocking = () => db.prepare(`SELECT * FROM checkout_attempts WHERE user_id=? AND product_id=?
    AND creem_env=? AND status IN ('pending','open','ambiguous')`).bind(...scope).first<Attempt>();
  const transition = (id: string, from: string, to: string) => db.prepare(
    "UPDATE checkout_attempts SET status=?, updated_at=? WHERE id=? AND status=?"
  ).bind(to, now(), id, from).run();

  const attempt = await blocking();
  if (attempt?.status === "pending") {
    if (attempt.expires_at > now()) return busy();
    await transition(attempt.id, "pending", "ambiguous");
  }
  if (attempt && attempt.status !== "open") {
    if (!await active()) return unresolved();
    await transition(attempt.id, "ambiguous", "completed");
    return unlocked();
  }
  if (await active()) return unlocked();
  if (attempt) {
    if (!attempt.creem_checkout_id) return unresolved();
    const result = await checkOrder(env, user.id, attempt.creem_checkout_id, true);
    if (result instanceof Response) return result;
    if (result === "payable") {
      if (await active()) return unlocked();
      return attempt.checkout_url ? jsonResponse({ checkoutUrl: attempt.checkout_url, reused: true }) : unresolved();
    }
    await transition(attempt.id, "open", "expired");
  }

  const id = crypto.randomUUID();
  const requestId = crypto.randomUUID();
  const created = now();
  try {
    const reservation = await db.prepare(`INSERT INTO checkout_attempts
      (id,user_id,product_id,creem_env,request_id,status,created_at,updated_at,expires_at)
      SELECT ?,?,?,?,?,'pending',?,?,? WHERE NOT EXISTS
      (SELECT 1 FROM entitlements WHERE user_id=? AND product_id=? AND creem_env=? AND status='active')`)
      .bind(id, ...scope, requestId, created, created, new Date(Date.now() + 60000).toISOString(), ...scope).run();
    if (!reservation.meta.changes) return await active() ? unlocked() : busy();
  } catch (error) {
    if (!String(error).includes("UNIQUE constraint failed")) throw error;
    const winner = await blocking();
    if (await active()) return unlocked();
    if (winner?.status === "open" && winner.checkout_url)
      return jsonResponse({ checkoutUrl: winner.checkout_url, reused: true });
    return winner?.status === "ambiguous" ? unresolved() : busy();
  }

  // Only the pending owner may publish an upstream result. A webhook may have won meanwhile.
  let checkout;
  let rejected = false;
  try {
    const { apiBase } = validateCreemConfig(env);
    const response = await fetchUpstream(apiBase + "/checkouts", {
      method: "POST", headers: { "Content-Type": "application/json", "x-api-key": env.CREEM_API_KEY! },
      body: JSON.stringify({
        product_id: product, request_id: requestId, success_url: new URL(request.url).origin + "/checkout-return",
        customer: { email: user.email }, metadata: { user_id: user.id, email: user.email },
      }),
    });
    rejected = [400, 401, 403, 404, 422].includes(response.status);
    if (response.status === 200) {
      const data = await response.json();
      if (nonempty(data?.id) && normalizeCreemMode(data.mode) === mode && nonempty(data.checkout_url)) {
        const url = new URL(data.checkout_url);
        const https = data.checkout_url.startsWith("https://") && url.protocol === "https:";
        const localTest = mode === "test" && url.protocol === "http:"
          && (url.hostname === "127.0.0.1" || url.hostname === "localhost")
          && url.origin === new URL(apiBase).origin;
        if (https || localTest) checkout = data;
      }
    }
  } catch {
    // Timeout, network failure or malformed JSON leaves creation uncertain.
  }
  if (!checkout) {
    await transition(id, "pending", rejected ? "failed" : "ambiguous");
    if (await active()) return unlocked();
    return problem(502, rejected ? "CHECKOUT_REJECTED" : "CHECKOUT_AMBIGUOUS");
  }
  const result = await db.prepare(`UPDATE checkout_attempts SET status='open',creem_checkout_id=?,
    checkout_url=?,updated_at=?,expires_at=? WHERE id=? AND status='pending'`)
    .bind(checkout.id, checkout.checkout_url, now(), new Date(Date.now() + 1800000).toISOString(), id).run();
  if (await active()) return unlocked();
  return result.meta.changes ? jsonResponse({ checkoutUrl: checkout.checkout_url }) : unresolved();
}

export function onRequest() {
  return methodNotAllowed("POST");
}
