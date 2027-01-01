import { evaluateReadiness, normalizeCreemMode, validateCreemConfig } from "../../_shared/config";
import { extractProductId, grantEntitlementAtomically, hasActiveProEntitlement, objectId } from "../../_shared/entitlements";
import { fetchUpstream, jsonResponse, methodNotAllowed, problem, readBoundedText, requireSameOriginPost } from "../../_shared/http";
import { getAuthenticatedUser } from "../../_shared/session";
import { type Context, type Env, nonempty } from "../../_shared/types";

export async function checkOrder(env: Env, userId: string, checkoutId: string, reconcile: boolean) {
  const mode = env.CREEM_ENV!;
  const product = env.CREEM_PRODUCT_ID!;
  const { apiBase } = validateCreemConfig(env);
  let data;
  try {
    const response = await fetchUpstream(apiBase + "/checkouts?checkout_id=" + encodeURIComponent(checkoutId),
      { headers: { "x-api-key": env.CREEM_API_KEY! } });
    if (response.status === 404 && reconcile) return "expired";
    if (response.status !== 200) return problem(502, "UPSTREAM_UNAVAILABLE");
    data = await response.json();
  } catch {
    return problem(502, "UPSTREAM_UNAVAILABLE");
  }
  if (data?.id !== checkoutId || normalizeCreemMode(data.mode) !== mode) return problem(403, "CHECKOUT_MISMATCH");
  if (reconcile && ["expired", "canceled"].includes(data.status)) return "expired";
  if (reconcile && ["pending", "processing", "open"].includes(data.status)) return "payable";
  const orderId = data.order?.id;
  if (data.status !== "completed" || data.order?.status !== "paid" || !nonempty(orderId))
    return problem(409, "ORDER_NOT_PAID");
  if (extractProductId(data) !== product || data.metadata?.user_id !== userId ||
      await env.DB.prepare(`SELECT 1 FROM checkout_attempts WHERE creem_env=? AND creem_checkout_id=?
        AND (user_id<>? OR product_id<>?)`).bind(mode, checkoutId, userId, product).first())
    return problem(403, "CHECKOUT_MISMATCH");

  await grantEntitlementAtomically(env.DB, {
    mode, product, userId, checkoutId, orderId, customer: objectId(data.customer),
    requestId: nonempty(data.request_id) ? data.request_id : "",
  });
  const unlocked = await hasActiveProEntitlement(env.DB, userId, product, mode);
  if (reconcile) return unlocked ? jsonResponse({ alreadyUnlocked: true }) : problem(409, "ORDER_REVOKED");
  return jsonResponse({ unlocked, orderId, revoked: !unlocked });
}

export async function onRequestPost({ request, env }: Context) {
  if (!requireSameOriginPost(request)) return problem(403, "BAD_ORIGIN");
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return problem(415, "JSON_REQUIRED");
  const ready = evaluateReadiness(env);
  if (!ready.authReady || !ready.creemApiReady) return problem(503, "CONFIG_ERROR");
  const user = await getAuthenticatedUser(request, env);
  if (!user) return problem(401, "UNAUTHORIZED");
  let id;
  try {
    id = JSON.parse(await readBoundedText(request, 8192) ?? "")?.checkoutId;
  } catch {
    return problem(400, "BAD_REQUEST");
  }
  if (!nonempty(id)) return problem(400, "BAD_REQUEST");
  const result = await checkOrder(env, user.id, id, false);
  return result instanceof Response ? result : problem(409, "ORDER_NOT_PAID");
}

export function onRequest() {
  return methodNotAllowed("POST");
}
