CREATE TABLE IF NOT EXISTS seating_plans (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_draft_id TEXT,
  title TEXT NOT NULL,
  preset_id TEXT NOT NULL,
  guest_count INTEGER NOT NULL DEFAULT 0,
  table_count INTEGER NOT NULL DEFAULT 0,
  plan_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_seating_plans_user_updated
  ON seating_plans(user_id, updated_at DESC, id ASC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_seating_plans_user_draft
  ON seating_plans(user_id, client_draft_id)
  WHERE client_draft_id IS NOT NULL;
