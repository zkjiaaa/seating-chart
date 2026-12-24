import { MAX_CLOUD_PLANS, MAX_PLAN_REQUEST_BYTES, MAX_STORED_PLAN_BYTES,
  type CloudPlanSummary } from "../../src/lib/cloud-plan-types";
import { validateImportedPlan } from "../../src/lib/seating-utils";
import { jsonResponse, problem, readBoundedText, requireSameOriginMutation } from "./http";
import { getAuthenticatedUser } from "./session";
import type { Context, DB } from "./types";

const columns = `id, title, preset_id AS presetId, guest_count AS guestCount,
  table_count AS tableCount, revision, created_at AS createdAt, updated_at AS updatedAt`;
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const missing = () => problem(404, "PLAN_NOT_FOUND");

function validEntities(items: unknown, limit: number) {
  if (!Array.isArray(items) || items.length > limit) return false;
  const ids = new Set<string>();
  for (const item of items) {
    if (!object(item) || typeof item.id !== "string" || item.id.length > 64) return false;
    const id = item.id.trim();
    if (!id || ids.has(id)) return false;
    ids.add(id);
  }
  return true;
}

export function validateCloudPlanInput(raw: unknown) {
  if (!object(raw) || !validEntities(raw.tables, 60) || !validEntities(raw.guests, 400) ||
      (raw.landmarks !== undefined && !validEntities(raw.landmarks, 12))) return null;
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 80) : "";
  const plan = validateImportedPlan(raw);
  if (!plan) return null;
  plan.title = title || "Untitled Seating Chart";
  plan.updatedAt = new Date().toISOString();
  return plan;
}

export async function parsePlanPayload(request: Request) {
  let body: unknown;
  try {
    const raw = await readBoundedText(request, MAX_PLAN_REQUEST_BYTES);
    if (raw === null) return problem(413, "PAYLOAD_TOO_LARGE", "This seating chart exceeds the 512 KiB upload limit.");
    body = JSON.parse(raw);
  } catch {
    return problem(400, "INVALID_JSON");
  }
  if (!object(body)) return problem(400, "INVALID_JSON");
  const plan = validateCloudPlanInput(body.plan);
  if (!plan) return problem(400, "INVALID_PLAN");
  const serialized = JSON.stringify(plan);
  if (new TextEncoder().encode(serialized).length > MAX_STORED_PLAN_BYTES) {
    return problem(413, "PAYLOAD_TOO_LARGE", "This seating chart is too large to sync (480 KiB limit). Download a JSON backup instead.");
  }
  return { body, values: [plan.title, plan.presetId, plan.guests.length, plan.tables.length, serialized, plan.updatedAt] };
}

async function create(db: DB, owner: string, draft: unknown, values: (string | number)[]) {
  if (draft !== undefined && !validId(draft)) return problem(400, "INVALID_DRAFT_ID");
  const lookup = () => db.prepare(`SELECT ${columns} FROM seating_plans WHERE user_id = ? AND client_draft_id = ?`)
    .bind(owner, draft).first<CloudPlanSummary>();
  const existing = draft && await lookup();
  if (existing) return jsonResponse({ plan: existing, created: false });
  let plan;
  try {
    plan = await db.prepare(`INSERT INTO seating_plans
      (id, user_id, client_draft_id, title, preset_id, guest_count, table_count, plan_json, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM seating_plans WHERE user_id = ?) < ?
      RETURNING ${columns}`)
      .bind(crypto.randomUUID(), owner, draft ?? null, ...values, values[5], owner, MAX_CLOUD_PLANS)
      .first<CloudPlanSummary>();
  } catch (err) {
    if (!draft || !String(err).includes("UNIQUE constraint failed")) throw err;
    const concurrent = await lookup();
    if (!concurrent) throw err;
    return jsonResponse({ plan: concurrent, created: false });
  }
  if (plan) return jsonResponse({ plan, created: true }, 201);
  const concurrent = draft && await lookup();
  return concurrent ? jsonResponse({ plan: concurrent, created: false }) :
    jsonResponse({ code: "PLAN_LIMIT_REACHED", error: "Cloud chart limit reached.", limit: MAX_CLOUD_PLANS }, 409);
}

export async function handlePlans({ request, env, params }: Context, detail: boolean) {
  const method = request.method;
  if (method !== "GET" && !requireSameOriginMutation(request)) return problem(403, "BAD_ORIGIN");
  const user = await getAuthenticatedUser(request, env);
  const expected = request.headers.get("X-Plan-Owner");
  if (!user || (expected !== null && expected !== user.id)) return problem(401, "AUTH_REQUIRED");
  const db = env.DB;
  const id = params?.id;
  if (detail && !validId(id)) return problem(400, "INVALID_PLAN_ID");
  if (method === "GET") {
    if (!detail) {
      const { results } = await db.prepare(`SELECT ${columns} FROM seating_plans
        WHERE user_id = ? ORDER BY updated_at DESC, id ASC LIMIT ?`).bind(user.id, MAX_CLOUD_PLANS).all();
      return jsonResponse({ plans: results });
    }
    const row = await db.prepare(`SELECT ${columns}, plan_json FROM seating_plans WHERE id = ? AND user_id = ?`)
      .bind(id, user.id).first<CloudPlanSummary & { plan_json: string }>();
    if (!row) return missing();
    const { plan_json, ...summary } = row;
    try {
      const plan = validateImportedPlan(JSON.parse(plan_json));
      if (plan) return jsonResponse({ plan: { ...summary, plan: { ...plan, title: row.title, updatedAt: row.updatedAt } } });
    } catch { /* Corrupt stored JSON */ }
    return problem(500, "INVALID_PLAN");
  }
  if (method === "DELETE") {
    const deleted = await db.prepare("DELETE FROM seating_plans WHERE id = ? AND user_id = ? RETURNING id")
      .bind(id, user.id).first();
    return deleted ? jsonResponse({ ok: true, deletedId: id }) : missing();
  }
  const payload = await parsePlanPayload(request);
  if (payload instanceof Response) return payload;
  const { body, values } = payload;
  if (method === "POST") return create(db, user.id, body.clientDraftId, values);
  const force = body.force === true;
  const revision = body.expectedRevision;
  if (!force && (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1)) {
    return problem(400, "INVALID_REVISION");
  }
  const plan = await db.prepare(`UPDATE seating_plans SET title = ?, preset_id = ?, guest_count = ?,
    table_count = ?, plan_json = ?, updated_at = ?, revision = revision + 1
    WHERE id = ? AND user_id = ?${force ? "" : " AND revision = ?"} RETURNING ${columns}`)
    .bind(...values, id, user.id, ...(force ? [] : [revision])).first<CloudPlanSummary>();
  if (plan) return jsonResponse({ plan });
  const current = await db.prepare(`SELECT revision AS currentRevision, updated_at AS updatedAt
    FROM seating_plans WHERE id = ? AND user_id = ?`).bind(id, user.id).first();
  return current ? jsonResponse({ code: "REVISION_CONFLICT",
    error: "This chart was updated in another tab or device.", ...current }, 409) : missing();
}
