import test, { afterEach, beforeEach, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// @ts-expect-error The repository pins Node 20 declarations. DatabaseSync runs on Node 22+.
import { DatabaseSync } from "node:sqlite";
import { onRequestGet as list, onRequestPost as create } from "../functions/api/plans/index";
import { onRequestGet as get, onRequestPut as update, onRequestDelete as remove } from "../functions/api/plans/[id]";
import { signedCookie, SESSION_COOKIE } from "../functions/_shared/session";
import type { Context, DB, Env } from "../functions/_shared/types";
import { compareCloudPlanSummaries, MAX_PLAN_REQUEST_BYTES, type CloudPlanSummary } from "../src/lib/cloud-plan-types";
import { cloudFailureGuard, recordPendingCloudFailure, takePendingCloudFailure, clearPendingCloudFailure, cloudSessionGuard, makeCopyTitle, persistTargetSnapshot, runQueuedCloudSave, waitForPendingCloudSaves,
  type CloudSaveTarget } from "../src/lib/plans-client";
import { validateImportedPlan } from "../src/lib/seating-utils";
import { clearExpiredCloudRecovery, consumePendingReturn, peekPendingReturn, savePendingReturn, clearPendingReturn } from "../src/lib/auth-client";

const origin = "https://seating.215lab.com";
const plan = { title: "Dinner", tables: [{ id: "table" }], guests: [{ id: "guest" }] };
const handlers = { list, create, get, update, remove };
const methods = { list: "GET", create: "POST", get: "GET", update: "PUT", remove: "DELETE" };
let db: DatabaseSync;
let env: Env;
let draftBarrier: (() => Promise<void>) | undefined;
let uniqueConflicts = 0;
beforeEach(() => {
  draftBarrier = undefined;
  uniqueConflicts = 0;
  db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const file of ["0001_auth_entitlements", "0002_seating_plans"]) {
    db.exec(readFileSync("migrations/" + file + ".sql", "utf8"));
  }
  db.exec("INSERT INTO users VALUES ('a','a','a@test.com',NULL,NULL,'',''),('b','b','b@test.com',NULL,NULL,'','')");
  env = { SESSION_SECRET: "s".repeat(32), GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test",
    DB: { prepare(query: string) {
      const stmt = db.prepare(query);
      return { bind: (...args: unknown[]) => ({
        first: async () => {
          try {
            const row = stmt.get(...args) ?? null;
            if (draftBarrier && query.includes("AND client_draft_id = ?") && !row) await draftBarrier();
            return row;
          } catch (err) {
            if (String(err).includes("UNIQUE constraint failed")) uniqueConflicts++;
            throw err;
          }
        }, all: async () => ({ results: stmt.all(...args) }),
      }) };
    } } as unknown as DB };
});
afterEach(() => db.close());

async function call(route: keyof typeof handlers, status: number, options: {
  id?: string; user?: string; body?: object | string; from?: string; code?: string; owner?: string;
} = {}) {
  const { id = "abc", user = "a", body = { plan }, from = origin, code, owner } = options;
  const cookie = user && (await signedCookie(new Request(origin), env, SESSION_COOKIE, { userId: user })).split(";")[0];
  const method = methods[route];
  const request = new Request(origin + "/api/plans", { method,
    headers: { cookie, ...(from && { origin: from }), ...(owner && { "X-Plan-Owner": owner }) },
    body: ["GET", "DELETE"].includes(method) ? undefined :
      typeof body === "string" ? body : body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body),
  });
  const context: Context = { env, request, params: { id } };
  const response = await handlers[route](context);
  const data = await response.json();
  assert.equal(response.status, status, route + " " + JSON.stringify(data).slice(0, 180));
  if (code) assert.equal(data.code, code);
  return data;
}

test("all routes require login and all mutations check origin first", async () => {
  for (const route of Object.keys(handlers) as (keyof typeof handlers)[]) {
    await call(route, 401, { user: "", code: "AUTH_REQUIRED" });
    if (methods[route] !== "GET") {
      for (const from of ["", "https://example.org"]) await call(route, 403, { from, user: "", code: "BAD_ORIGIN" });
    }
  }
  await call("create", 401, { owner: "b", code: "AUTH_REQUIRED" });
});

test("CRUD, sorted summaries, stable details and optimistic concurrency", async () => {
  const created = await call("create", 201);
  assert.equal(created.created, true);
  const { id, revision } = created.plan;
  assert.equal(revision, 1);
  assert.equal(created.plan.guestCount, 1);
  await call("create", 201);
  db.exec("UPDATE seating_plans SET updated_at='2025-01-01T00:00:00.000Z'");
  const latest = (await call("create", 201)).plan;
  const rows: CloudPlanSummary[] = (await call("list", 200)).plans;
  assert.equal(rows.length, 3);
  assert.equal(rows[0].id, latest.id);
  assert.ok(rows[1].id < rows[2].id);
  assert.deepEqual([...rows].reverse().sort(compareCloudPlanSummaries), rows);
  for (const row of rows) assert.ok(!("plan_json" in row || "plan" in row));
  const detail = (await call("get", 200, { id })).plan;
  assert.equal(detail.plan.updatedAt, detail.updatedAt);
  assert.equal(detail.plan.title, detail.title);
  assert.deepEqual((await call("get", 200, { id })).plan, detail);
  for (const expectedRevision of [undefined, null, 0, -1, 1.1, "1", 2 ** 53]) {
    await call("update", 400, { id, body: { plan, expectedRevision }, code: "INVALID_REVISION" });
  }
  const body = { plan: { ...plan, title: "Lunch" }, expectedRevision: 1 };
  const edited = (await call("update", 200, { id, body })).plan;
  assert.equal(edited.revision, 2);
  assert.equal(edited.title, "Lunch");
  const conflict = await call("update", 409, { id, body, code: "REVISION_CONFLICT" });
  assert.equal(conflict.currentRevision, 2);
  assert.equal(conflict.updatedAt, edited.updatedAt);
  assert.equal((await call("update", 200, { id, body: { plan, force: true } })).plan.revision, 3);
  assert.deepEqual(await call("remove", 200, { id }), { ok: true, deletedId: id });
  for (const route of ["get", "remove", "update"] as const) await call(route, 404, { id, body, code: "PLAN_NOT_FOUND" });
});

test("account isolation including force, per-user draft IDs and cascading deletion", async () => {
  const body = { plan, clientDraftId: "same" };
  const { id } = (await call("create", 201, { body })).plan;
  const other = { user: "b", id, code: "PLAN_NOT_FOUND" };
  assert.deepEqual((await call("list", 200, { user: "b" })).plans, []);
  await call("get", 404, other);
  await call("remove", 404, other);
  for (const force of [true, false]) await call("update", 404, { ...other, body: { plan, force, expectedRevision: 1 } });
  await call("create", 201, { user: "b", body });
  db.exec("DELETE FROM users WHERE id='a'");
  assert.deepEqual(db.prepare("SELECT user_id FROM seating_plans").all().map((r: { user_id: string }) => r.user_id), ["b"]);
});

test("atomic cap permits idempotent retries even at 20 and frees slots on delete", async () => {
  const body = { plan, clientDraftId: "draft_1" };
  const first = (await call("create", 201, { body })).plan;
  assert.deepEqual(await call("create", 200, { body }), { plan: first, created: false });
  assert.equal((await call("list", 200)).plans.length, 1);
  await Promise.all(Array.from({ length: 19 }, () => call("create", 201)));
  assert.equal((await call("create", 409, { code: "PLAN_LIMIT_REACHED" })).limit, 20);
  assert.deepEqual(await call("create", 200, { body }), { plan: first, created: false });
  await call("remove", 200, { id: first.id });
  await call("create", 201);
});

test("strict IDs, entity bounds and blank title", async () => {
  for (const id of ["", "a/b", " ".repeat(3), "x".repeat(65)]) {
    await call("get", 400, { id, code: "INVALID_PLAN_ID" });
    await call("create", 400, { body: { plan, clientDraftId: id }, code: "INVALID_DRAFT_ID" });
  }
  for (const [key, max] of Object.entries({ guests: 400, tables: 60, landmarks: 12 })) {
    for (const bad of [null, {}, [null], [{}], [{ id: " " }], [{ id: "x".repeat(65) }],
      [{ id: "x" }, { id: " x" }], Array.from({ length: max + 1 }, (_, i) => ({ id: String(i) }))]) {
      await call("create", 400, { body: { plan: { ...plan, [key]: bad } }, code: "INVALID_PLAN" });
    }
  }
  const blank = await call("create", 201, { body: { plan: { ...plan, title: "  " } } });
  assert.equal(blank.plan.title, "Untitled Seating Chart");
});

test("fatal UTF-8, malformed JSON and both byte limits including symmetric avoidIds expansion", async () => {
  for (const body of [new Uint8Array([255]), "{", "[]", "null"]) await call("create", 400, { body, code: "INVALID_JSON" });
  await call("create", 413, { body: "x".repeat(MAX_PLAN_REQUEST_BYTES + 1), code: "PAYLOAD_TOO_LARGE" });
  const ids = Array.from({ length: 400 }, (_, i) => "g" + i);
  const guests = ids.map((id, i) => ({ id, avoidIds: i < 200 ? ids.slice(200) : [] }));
  const body = JSON.stringify({ plan: { ...plan, guests } });
  assert.ok(body.length < MAX_PLAN_REQUEST_BYTES);
  await call("create", 413, { body, code: "PAYLOAD_TOO_LARGE" });
});

test("detached saves re-read POST and PUT revisions, and carry the latest snapshot", async t => {
  const snapshot = validateImportedPlan(plan)!;
  const requests: string[] = [];
  const titles: string[] = [];
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    titles.push(body.plan.title);
    requests.push(init.method + " " + (body.expectedRevision ?? body.clientDraftId));
    await blocked;
    const created = body.clientDraftId === "new";
    return Response.json({ plan: { id: "chart", revision: created ? 1 : (body.expectedRevision ?? 4) + 1 }, created });
  });
  const target: CloudSaveTarget = { id: null, revision: null, clientDraftId: "new" };
  const save = (title: string) => runQueuedCloudSave("a", () => persistTargetSnapshot(target, { ...snapshot, title }));
  const jobs = [save("one"), save("two"), save("latest")];
  let done = false;
  const waiting = waitForPendingCloudSaves("a").then(() => { done = true; });
  await waitForPendingCloudSaves("b");
  assert.equal(done, false);
  assert.deepEqual(requests, ["POST new"]);
  release();
  await waiting;
  await Promise.all(jobs);
  assert.deepEqual(requests, ["POST new", "PUT 1", "PUT 2"]);
  assert.deepEqual(titles, ["one", "two", "latest"]);
  assert.equal(target.revision, 3);
  assert.equal(makeCopyTitle(" Dinner "), "Dinner (Copy)");
  assert.equal(makeCopyTitle("x".repeat(90)).length, 80);
});

function mockSessionStorage(t: TestContext) {
  let stored = "";
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    setItem: (_: string, v: string) => { stored = v; }, getItem: () => stored, removeItem: () => { stored = ""; },
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  return (value: string) => { stored = value; };
}

test("recovery is bounded by UTF-8 bytes and cleared with pending return", t => {
  const setStored = mockSessionStorage(t);
  const base = { pathname: "/", reopenExport: false, syncIntent: true };
  const recovery = { userId: "a", planId: "chart", revision: 1, clientDraftId: null, planJson: JSON.stringify(plan) };
  savePendingReturn({ ...base, expiredCloudRecovery: recovery });
  assert.deepEqual(peekPendingReturn()?.expiredCloudRecovery, recovery);
  assert.equal(peekPendingReturn()?.syncIntent, true);
  assert.equal(consumePendingReturn()?.syncIntent, true);
  assert.equal(peekPendingReturn()?.syncIntent, undefined);
  setStored(JSON.stringify({ ...base, savedAt: Date.now() - 1_800_001, expiredCloudRecovery: recovery }));
  assert.equal(peekPendingReturn()?.syncIntent, undefined);
  assert.deepEqual(consumePendingReturn()?.expiredCloudRecovery, recovery);
  savePendingReturn({ ...base, reopenExport: true });
  assert.deepEqual(peekPendingReturn()?.expiredCloudRecovery, recovery);
  clearExpiredCloudRecovery();
  assert.equal(peekPendingReturn()?.expiredCloudRecovery, undefined);
  assert.equal(peekPendingReturn()?.reopenExport, true);
  savePendingReturn({ ...base, expiredCloudRecovery: { ...recovery, planJson: "云".repeat(200000) } });
  assert.equal(peekPendingReturn()?.expiredCloudRecovery, undefined);
  savePendingReturn({ ...base, expiredCloudRecovery: recovery });
  clearPendingReturn();
  assert.equal(peekPendingReturn(), null);
});

test("a stale chart generation or changed account cannot apply an async result", async () => {
  const session = { owner: "a", epoch: 1 };
  const current = cloudSessionGuard(session);
  const stale = runQueuedCloudSave("a", async () => current());
  session.epoch++;
  assert.equal(await stale, false);
  const fresh = cloudSessionGuard(session);
  assert.equal(fresh(), true);
  session.owner = "b";
  assert.equal(fresh(), false);
});

test("OAuth recovery keeps an existing draft conflict and prevents automatic PUT", async t => {
  mockSessionStorage(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected request"); });
  savePendingReturn({ pathname: "/", reopenExport: false, expiredCloudRecovery: {
    userId: "a", planId: "existing", revision: 7, clientDraftId: "migration",
    conflictPending: true, planJson: JSON.stringify(plan),
  } });
  const recovery = peekPendingReturn()?.expiredCloudRecovery;
  assert.ok(recovery);
  const target: CloudSaveTarget = { id: recovery.planId, revision: recovery.revision,
    clientDraftId: recovery.clientDraftId, conflictPending: recovery.conflictPending };
  await assert.rejects(persistTargetSnapshot(target, validateImportedPlan(JSON.parse(recovery.planJson))!),
    { status: 409, code: "REVISION_CONFLICT" });
  assert.equal(fetch.mock.callCount(), 0);
});

test("an existing draft binds the target and blocks PUT until explicit overwrite", async t => {
  const target: CloudSaveTarget = { id: null, revision: null, clientDraftId: "migration" };
  const snapshot = validateImportedPlan(plan)!;
  const methods: string[] = [];
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    methods.push(init.method!);
    if (methods.length === 1) return Response.json({ created: false, plan: { id: "existing", revision: 7 } });
    assert.equal(JSON.parse(String(init.body)).expectedRevision, 7);
    assert.equal(JSON.parse(String(init.body)).force, true);
    return Response.json({ plan: { id: "existing", revision: 9 } });
  });
  const save = () => runQueuedCloudSave("a", () => persistTargetSnapshot(target, snapshot));
  await assert.rejects(save(), { status: 409, code: "REVISION_CONFLICT" });
  await assert.rejects(save(), { status: 409, code: "REVISION_CONFLICT" });
  assert.deepEqual(methods, ["POST"]);
  assert.equal(target.id, "existing");
  assert.equal(target.revision, 7);
  assert.equal(target.conflictPending, true);
  await persistTargetSnapshot(target, snapshot, { force: true });
  assert.equal(target.revision, 9);
  assert.equal(target.conflictPending, false);
  assert.deepEqual(methods, ["POST", "PUT"]);
});

test("concurrent creates sharing a draft id return one row", async () => {
  let release!: () => void;
  let misses = 0;
  const bothRead = new Promise<void>(resolve => { release = resolve; });
  draftBarrier = async () => {
    if (++misses === 2) release();
    await bothRead;
  };
  const body = { plan, clientDraftId: "concurrent" };
  const cookie = (await signedCookie(new Request(origin), env, SESSION_COOKIE, { userId: "a" })).split(";")[0];
  const send = () => create({ env, request: new Request(origin + "/api/plans", {
    method: "POST", headers: { cookie, origin }, body: JSON.stringify(body),
  }) });
  const responses = await Promise.all([send(), send()]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 201]);
  assert.equal(misses, 2);
  assert.equal(uniqueConflicts, 1);
  const [first, second] = await Promise.all(responses.sort((a, b) => a.status - b.status).map(r => r.json()));
  assert.equal(first.created, false);
  assert.equal(second.created, true);
  assert.equal(first.plan.id, second.plan.id);
  assert.equal((await call("list", 200)).plans.length, 1);
});

test("pending failures are isolated, consumed once and cleared on sign-out", () => {
  const entry = { target: { id: "chart", revision: 3, clientDraftId: null },
    plan: validateImportedPlan(plan)!, status: "conflict" as const, message: "Conflict", createdAt: Date.now() };
  recordPendingCloudFailure("a", entry);
  assert.equal(takePendingCloudFailure("b"), undefined);
  recordPendingCloudFailure("b", { ...entry, status: "error" });
  const stillValid = cloudFailureGuard("b");
  clearPendingCloudFailure("b");
  assert.equal(stillValid(), false);
  assert.equal(takePendingCloudFailure("b"), undefined);
  assert.deepEqual(takePendingCloudFailure("a"), entry);
  assert.equal(takePendingCloudFailure("a"), undefined);
});

test('cloud round trip preserves arbitrary rotations and persistence boundaries',async()=>{
 const input=validateImportedPlan({...plan,tables:[0,45,90,270,359].map((rotation,i)=>({id:'t'+i,name:'T'+i,shape:'rectangle',orientation:'horizontal',sizeLabel:'8ft Banquet',capacity:8,x:i?915:85,y:i?7920:80,rotation})),landmarks:[{id:'l',kind:'stage',label:'S',x:0,y:0,width:420,height:180}],room:{width:10,depth:400,unit:'ft'}})!;
 const saved=await call('create',201,{body:{plan:input,clientDraftId:'rotation-roundtrip'}});
 const fetched=await call('get',200,{id:saved.plan.id});
 assert.deepEqual(fetched.plan.plan.tables,input.tables);
});

import {commitCanvasEdit} from '../src/lib/canvas-commit';
import {beginGesture} from '../src/lib/canvas-interaction';
test('actual canvas commit survives complete D1 create and read without pre-validating the edited result',async()=>{
 const before=validateImportedPlan({...plan,room:{width:40,depth:30,unit:'ft'},landmarks:[{id:'l',kind:'stage',label:'Stage',x:16,y:16,width:180,height:48}]})!;
 const preview={...before,room:{...before.room,width:50.3,depth:35.7},tables:before.tables.map(t=>({...t,x:100.5,y:750.5})),landmarks:before.landmarks.map(l=>({...l,x:0,y:0,width:419.7,height:179.2}))};
 const transaction=beginGesture({mode:'idle',pointerIds:[],sessionId:'7',cancelled:false},'resizing-artboard',[1],'7');
 const input=commitCanvasEdit(before,{transaction,sessionEpoch:7,before,preview,mode:'artboard',selected:[],duplicate:false});
 const saved=await call('create',201,{body:{plan:input,clientDraftId:'canvas-direct-roundtrip'}});
 const fetched=await call('get',200,{id:saved.plan.id});
 assert.deepEqual({...fetched.plan.plan,updatedAt:input.updatedAt},input);
});
