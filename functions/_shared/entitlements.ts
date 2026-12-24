import type { DB, User } from "./types";

export function getUserById(db: DB, id: string) {
  return db.prepare("SELECT id,email,name,picture FROM users WHERE id=?").bind(id).first<User>();
}

export async function upsertGoogleUser(db: DB, sub: string, user: Omit<User, "id">) {
  const now = new Date().toISOString();
  const result = await db.prepare(`INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(google_sub) DO UPDATE SET
    email=excluded.email,name=excluded.name,picture=excluded.picture,updated_at=excluded.updated_at
    RETURNING id,email,name,picture`)
    .bind(crypto.randomUUID(), sub, user.email, user.name, user.picture, now, now).first<User>();
  if (!result) throw new Error("Missing user");
  return result;
}

export async function hasActiveProEntitlement(db: DB, userId: string, product: string, mode: string) {
  return Boolean(await db.prepare(`SELECT 1 FROM entitlements
    WHERE user_id=? AND product_id=? AND creem_env=? AND status='active'`).bind(userId, product, mode).first());
}

type Order = { mode: string; orderId: string };
type Delivery = { eventId: string; eventType: string; mode: string; orderId: string | null };
type Grant = Order & { userId: string; product: string; checkoutId: string; requestId: string; customer: string | null };
type Reversal = Order & Delivery & { source: string };
type Refund = Reversal & { amount: number; paid: number; currency: string };

// A concurrent duplicate must roll back its entire batch, including attempt updates.
export function eventInsert(db: DB, event: Delivery) {
  return db.prepare(`INSERT INTO webhook_events(creem_env,event_id,event_type,order_id,processed_at)
    VALUES(?,?,?,?,?)`).bind(event.mode, event.eventId, event.eventType, event.orderId, new Date().toISOString());
}

export async function grantEntitlementAtomically(db: DB, grant: Grant, event?: Delivery) {
  const { mode, orderId, userId, product, checkoutId, requestId, customer } = grant;
  const now = new Date().toISOString();
  const statements = [
    db.prepare(`INSERT OR IGNORE INTO entitlements
      (id,user_id,product_id,creem_env,status,creem_order_id,creem_checkout_id,creem_customer_id,granted_at)
      SELECT ?,?,?,?,'active',?,?,?,? WHERE NOT EXISTS
      (SELECT 1 FROM order_revocations WHERE creem_env=? AND creem_order_id=?)`)
      .bind(crypto.randomUUID(), userId, product, mode, orderId, checkoutId, customer, now, mode, orderId),
    // A revoked order still settles its own attempt, even if creation timed out.
    db.prepare(`UPDATE checkout_attempts SET status='completed',updated_at=?
      WHERE creem_env=? AND user_id=? AND product_id=? AND status IN ('pending','open','ambiguous')
      AND (creem_checkout_id=? OR (request_id=? AND ? != ''))`)
      .bind(now, mode, userId, product, checkoutId, requestId, requestId),
  ];
  if (event) statements.push(eventInsert(db, event));
  await db.batch(statements);
}

function revoke(db: DB, event: Reversal, refund?: Refund) {
  const { mode, orderId, source } = event;
  const now = new Date().toISOString();
  const reason = refund ? "refund" : "dispute";
  const statements = [];
  let condition = "";
  const params: (string | number)[] = [];
  // Missing currency or invalid amounts on a successful refund fail closed.
  if (refund && refund.currency && Number.isSafeInteger(refund.amount) && refund.amount > 0 &&
      Number.isSafeInteger(refund.paid) && refund.paid > 0) {
    statements.push(db.prepare(`INSERT OR IGNORE INTO refund_ledger
      (creem_env,refund_id,creem_order_id,refund_amount,transaction_amount_paid,refund_currency,recorded_at)
      VALUES(?,?,?,?,?,?,?)`).bind(mode, source, orderId, refund.amount, refund.paid, refund.currency, now));
    condition = `WHERE (SELECT COALESCE(SUM(refund_amount),0) FROM refund_ledger
      WHERE creem_env=? AND creem_order_id=? AND refund_currency=?) >= ?`;
    params.push(mode, orderId, refund.currency, refund.paid);
  }
  statements.push(
    db.prepare(`INSERT OR IGNORE INTO order_revocations
      (creem_env,creem_order_id,revoke_reason,source_object_id,revoked_at)
      SELECT ?,?,?,?,? ${condition}`).bind(mode, orderId, reason, source, now, ...params),
    db.prepare(`UPDATE entitlements SET status='revoked',revoked_at=COALESCE(revoked_at,?),
      revoke_reason=COALESCE(revoke_reason,?) WHERE creem_env=? AND creem_order_id=?
      AND EXISTS(SELECT 1 FROM order_revocations WHERE creem_env=? AND creem_order_id=?)`)
      .bind(now, reason, mode, orderId, mode, orderId),
    eventInsert(db, event),
  );
  return db.batch(statements);
}
export function recordRefundAndMaybeRevokeAtomically(db: DB, refund: Refund) {
  return revoke(db, refund, refund);
}
export function recordDisputeRevocationAtomically(db: DB, dispute: Reversal) {
  return revoke(db, dispute);
}

export function objectId(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value && typeof value.id === "string") return value.id;
  return null;
}
export function extractProductId(data: { product?: unknown; order?: { product?: unknown } }) {
  return objectId(data.product) ?? objectId(data.order?.product);
}
