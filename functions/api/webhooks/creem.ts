import { evaluateReadiness, normalizeCreemMode } from "../../_shared/config";
import { hmacSha256Hex, timingSafeEqual } from "../../_shared/crypto";
import {
  eventInsert, getUserById, grantEntitlementAtomically, objectId,
  recordDisputeRevocationAtomically, recordRefundAndMaybeRevokeAtomically,
} from "../../_shared/entitlements";
import { jsonResponse, methodNotAllowed, problem, readBoundedText } from "../../_shared/http";
import { type Context, nonempty } from "../../_shared/types";

function resolveWebhookProduct(object: Record<string, unknown>) {
  function nestedProduct(container: unknown): unknown {
    if (container === null || typeof container !== "object" || Array.isArray(container)) return undefined;
    return (container as Record<string, unknown>).product;
  }

  let resolved: string | null = null;
  for (const candidate of [object.product, nestedProduct(object.order), nestedProduct(object.transaction), nestedProduct(object.checkout)]) {
    if (candidate === undefined || candidate === null) continue;
    const id = objectId(candidate);
    if (id === null || !nonempty(id) || id !== id.trim() || (resolved !== null && resolved !== id))
      return { product: null, invalid: true };
    resolved = id;
  }
  return { product: resolved, invalid: false };
}

export async function onRequestPost({ request, env }: Context) {
  const raw = await readBoundedText(request, 262144).catch(() => undefined);
  if (raw === null) return problem(413, "PAYLOAD_TOO_LARGE");
  if (raw === undefined) return problem(400, "BAD_REQUEST");
  if (!evaluateReadiness(env).webhookReady) return problem(503, "CONFIG_ERROR");
  const signature = request.headers.get("creem-signature");
  if (!signature || !timingSafeEqual(signature, await hmacSha256Hex(env.CREEM_WEBHOOK_SECRET!, raw)))
    return problem(401, "INVALID_SIGNATURE");

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return problem(400, "BAD_REQUEST");
  }
  const { id: eventId, eventType, object } = payload ?? {};
  if (!nonempty(eventId) || !nonempty(eventType) || !object || typeof object !== "object" || Array.isArray(object))
    return problem(400, "BAD_REQUEST");
  const mode = env.CREEM_ENV!;
  const modes = [object.mode, payload.mode, object.transaction?.mode, object.order?.mode, object.checkout?.mode].filter(m => m !== undefined);
  if (!modes.length || modes.some(m => normalizeCreemMode(m) !== mode)) return problem(400, "MODE_MISMATCH");

  const db = env.DB;
  const seen = () => db.prepare("SELECT 1 FROM webhook_events WHERE creem_env=? AND event_id=?")
    .bind(mode, eventId).first();
  const duplicate = () => jsonResponse({ ok: true, duplicate: true });
  if (await seen()) return duplicate();
  const orderId = objectId(object.order) ?? objectId(object.transaction?.order);
  const event = { eventId, mode, eventType, orderId };
  const { product, invalid } = resolveWebhookProduct(object);
  if (invalid) return problem(400, "INVALID_PRODUCT");
  let ignored: string | boolean = true;
  try {
    if (product !== null && product !== env.CREEM_PRODUCT_ID) {
      ignored = "other_product";
    } else if (eventType === "checkout.completed") {
      if (!nonempty(object.id) || !nonempty(orderId) || product !== env.CREEM_PRODUCT_ID ||
          object.order?.status !== "paid" || (object.status !== undefined && object.status !== "completed"))
        return problem(400, "INVALID_CHECKOUT");
      const userId = object.metadata?.user_id;
      if (nonempty(userId) && await getUserById(db, userId)) {
        await grantEntitlementAtomically(db, {
          userId, product, mode, orderId, checkoutId: object.id, customer: objectId(object.customer),
          requestId: nonempty(object.request_id) ? object.request_id : "",
        }, event);
        return jsonResponse({ ok: true });
      }
      console.warn("Ignoring Creem checkout with unknown user");
      ignored = "unknown_user";
    } else if (eventType === "dispute.created" || (eventType === "refund.created" && object.status === "succeeded")) {
      if (!nonempty(orderId) || !nonempty(object.id) || (product !== null && product !== env.CREEM_PRODUCT_ID))
        return problem(400, "INVALID_REVERSAL");
      const reversal = { ...event, orderId, source: object.id };
      if (eventType === "dispute.created") {
        await recordDisputeRevocationAtomically(db, reversal);
      } else {
        const paidCurrency = object.transaction?.currency;
        const rawCurrency = object.refund_currency || paidCurrency || "";
        const refundCurrency = typeof rawCurrency === "string" ? rawCurrency.trim().toUpperCase() : "";
        if (refundCurrency && nonempty(paidCurrency) && refundCurrency !== paidCurrency.trim().toUpperCase())
          return problem(400, "CURRENCY_MISMATCH");
        await recordRefundAndMaybeRevokeAtomically(db, {
          ...reversal, amount: object.refund_amount, paid: object.transaction?.amount_paid,
          currency: refundCurrency,
        });
      }
      return jsonResponse({ ok: true });
    }
    await db.batch([eventInsert(db, event)]);
    return jsonResponse({ ok: true, ignored });
  } catch (error) {
    if (await seen()) return duplicate();
    throw error;
  }
}

export function onRequest() {
  return methodNotAllowed("POST");
}
