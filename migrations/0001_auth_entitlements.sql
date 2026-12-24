CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT,
  picture TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS checkout_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  creem_env TEXT NOT NULL CHECK (creem_env IN ('prod', 'test')),
  request_id TEXT NOT NULL UNIQUE,
  creem_checkout_id TEXT,
  checkout_url TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'open', 'ambiguous', 'completed', 'failed', 'expired')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Guarantees at most one active/in-flight/unresolved checkout attempt per (user, product, env)
CREATE UNIQUE INDEX IF NOT EXISTS idx_checkout_attempts_single_active
  ON checkout_attempts (user_id, product_id, creem_env)
  WHERE status IN ('pending', 'open', 'ambiguous');

CREATE INDEX IF NOT EXISTS idx_checkout_attempts_creem_id
  ON checkout_attempts (creem_env, creem_checkout_id)
  WHERE creem_checkout_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS entitlements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  creem_env TEXT NOT NULL CHECK (creem_env IN ('prod', 'test')),
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  creem_order_id TEXT NOT NULL,
  creem_checkout_id TEXT,
  creem_customer_id TEXT,
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  revoke_reason TEXT,
  UNIQUE (creem_env, creem_order_id)
);

CREATE INDEX IF NOT EXISTS idx_entitlements_lookup
  ON entitlements (user_id, product_id, creem_env, status);

-- Independent revocation tombstone table: requires NO user_id and survives user deletion (P0-01)
CREATE TABLE IF NOT EXISTS order_revocations (
  creem_env TEXT NOT NULL CHECK (creem_env IN ('prod', 'test')),
  creem_order_id TEXT NOT NULL,
  revoke_reason TEXT NOT NULL CHECK (revoke_reason IN ('refund', 'dispute')),
  source_object_id TEXT NOT NULL,
  revoked_at TEXT NOT NULL,
  PRIMARY KEY (creem_env, creem_order_id)
);

-- Deduplicated refund ledger for accurate full vs cumulative partial refund evaluation (P2-03)
CREATE TABLE IF NOT EXISTS refund_ledger (
  creem_env TEXT NOT NULL CHECK (creem_env IN ('prod', 'test')),
  refund_id TEXT NOT NULL,
  creem_order_id TEXT NOT NULL,
  refund_amount INTEGER NOT NULL,
  transaction_amount_paid INTEGER NOT NULL,
  refund_currency TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (creem_env, refund_id)
);

CREATE INDEX IF NOT EXISTS idx_refund_ledger_order
  ON refund_ledger (creem_env, creem_order_id);

-- Webhook delivery deduplication scoped by environment (P1-04, P1-05)
CREATE TABLE IF NOT EXISTS webhook_events (
  creem_env TEXT NOT NULL CHECK (creem_env IN ('prod', 'test')),
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  order_id TEXT,
  processed_at TEXT NOT NULL,
  PRIMARY KEY (creem_env, event_id)
);
