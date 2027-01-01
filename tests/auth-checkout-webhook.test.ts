import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
// @ts-expect-error The repository pins Node 20 declarations. DatabaseSync runs on Node 22+.
import { DatabaseSync } from "node:sqlite";
import { onRequestGet as google } from "../functions/api/auth/google";
import { onRequestGet as callback } from "../functions/api/auth/callback";
import { onRequestGet as me } from "../functions/api/auth/me";
import { onRequestPost as logout } from "../functions/api/auth/logout";
import { onRequestPost as checkout } from "../functions/api/checkout";
import { onRequestPost as confirm } from "../functions/api/checkout/confirm";
import { onRequestPost as webhook } from "../functions/api/webhooks/creem";
import { evaluateReadiness, sanitizeReturnPath } from "../functions/_shared/config";
import { signToken } from "../functions/_shared/crypto";
import { signedCookie, SESSION_COOKIE } from "../functions/_shared/session";
import type { Context, DB, Env } from "../functions/_shared/types";

const migration = readFileSync("migrations/0001_auth_entitlements.sql", "utf8");
class LocalDB {
  sql = new DatabaseSync(":memory:");
  queries = 0;
  beforeReservation?: () => Promise<void>;
  constructor() {
    this.sql.exec(migration);
  }
  prepare(query: string) {
    this.queries++;
    const statement = this.sql.prepare(query);
    const execute = (args: unknown[]) => ({ meta: statement.run(...args) });
    const wrap = (...args: unknown[]) => ({
      execute: () => execute(args),
      bind: wrap,
      first: async () => statement.get(...args) ?? null,
      all: async () => ({ results: statement.all(...args) }),
      run: async () => {
        if (query.includes("INSERT INTO checkout_attempts") && this.beforeReservation) {
          const hook = this.beforeReservation;
          this.beforeReservation = undefined;
          await hook();
        }
        return execute(args);
      },
    });
    return wrap();
  }
  async batch(statements: { execute(): unknown }[]) {
    this.sql.exec("BEGIN");
    try {
      const results = statements.map(statement => statement.execute());
      this.sql.exec("COMMIT");
      return results;
    } catch (error) {
      this.sql.exec("ROLLBACK");
      throw error;
    }
  }
  row(table: string) {
    return this.sql.prepare("SELECT * FROM " + table + " ORDER BY rowid DESC LIMIT 1").get();
  }
}
const origin = "https://seating.215lab.com";
const original = globalThis.fetch;
let db: LocalDB;
let env: Env;
let cookie: string;
afterEach(() => {
  globalThis.fetch = original;
  db?.sql.close();
});
function ctx(path = "/", method = "GET", body?: string, headers = {}): Context {
  return { env, request: new Request(origin + path, { method, body,
    headers: { origin, cookie, "content-type": "application/json", ...headers } }) };
}
async function setup() {
  db = new LocalDB();
  db.sql.exec("INSERT INTO users VALUES('u','sub','a@b.com',NULL,NULL,'','')");
  env = {
    DB: db as unknown as DB, CREEM_ENV: "test", CREEM_API_KEY: "creem_test_key", CREEM_PRODUCT_ID: "p",
    CREEM_WEBHOOK_SECRET: "secret", GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "google",
    SESSION_SECRET: "s".repeat(32),
  };
  cookie = "";
  cookie = (await signedCookie(ctx().request, env, SESSION_COOKIE, { userId: "u" })).split(";")[0];
  globalThis.fetch = async () => { throw Error("Unexpected upstream call"); };
}
const buy = () => checkout(ctx("/api/checkout", "POST"));
const verify = () => confirm(ctx("/api/checkout/confirm", "POST", JSON.stringify({ checkoutId: "ch" })));
const profile = async () => (await me(ctx())).json();
const paid = { id: "ch", mode: "sandbox", status: "completed", order: { id: "o", status: "paid" },
  product: { id: "p" }, metadata: { user_id: "u" } };
const created = { id: "ch", mode: "test", checkout_url: "https://creem.io/pay" };
const dispute = { id: "d", mode: "test", transaction: { order: "o" } };
function refund(id: string, amount: number) {
  return { id, mode: "test", status: "succeeded", refund_amount: amount, refund_currency: "USD",
    order: { id: "o", amount_paid: 100 }, transaction: { amount_paid: 900, currency: "USD" } };
}
function send(eventType = "checkout.completed", object: object = paid, id: string = crypto.randomUUID()) {
  const raw = JSON.stringify({ eventType, object, id }, null, 2);
  const signature = createHmac("sha256", "secret").update(raw).digest("hex");
  return webhook(ctx("/api/webhooks/creem", "POST", raw, { "creem-signature": signature }));
}
async function start(next = "/pricing") {
  const r = await google(ctx("/api/auth/google?next=" + encodeURIComponent(next)));
  assert.equal(r.status, 302);
  const header = r.headers.get("set-cookie")!;
  assert.match(header, /Path=\/api\/auth; Max-Age=600; HttpOnly; SameSite=Lax; Secure/);
  cookie = header.split(";")[0];
  return new URL(r.headers.get("location")!).searchParams;
}
async function finish(state: string, query = "code=ok") {
  const r = await callback(ctx("/api/auth/callback?state=" + state + "&" + query));
  assert.equal(r.status, 302);
  assert.match(r.headers.get("set-cookie")!, /seating_oauth=; Path=\/api\/auth; Max-Age=0/);
  return { url: r.headers.get("location"), session: r.headers.getSetCookie().find(c => c.startsWith(SESSION_COOKIE)) };
}
test("OAuth validates state before trusting next and clears every failure", async () => {
  await setup();
  const state = (await start()).get("state")!;
  assert.equal((await finish("bad", "error=access_denied")).url, origin + "/?auth_error=state_mismatch");
  assert.equal((await finish(state, "error=access_denied")).url, origin + "/pricing?auth_error=cancelled");
  assert.equal((await finish(state)).url, origin + "/pricing?auth_error=auth_failed");
  cookie += "X";
  assert.equal((await finish(state)).url, origin + "/?auth_error=state_mismatch");
  cookie = "seating_oauth=" + await signToken({ kind: "seating_oauth", exp: 1, state, next: "/pricing", codeVerifier: "x" }, env.SESSION_SECRET!);
  assert.equal((await finish(state)).url, origin + "/?auth_error=state_mismatch");
  for (const next of ["//evil.com", "/pricing?x", "/pricing#plan=private", "https://evil.com", "/\\evil"])
    assert.equal(sanitizeReturnPath(next), "/");
  const safe = await start("/pricing#plan=private");
  assert.equal((await finish(safe.get("state")!, "error=access_denied")).url, origin + "/?auth_error=cancelled");
});
test("PKCE, verified Google identity and sub-only upsert", async () => {
  await setup();
  const params = await start();
  const state = params.get("state")!;
  assert.equal(state.length, 43);
  assert.equal(params.get("code_challenge_method"), "S256");
  assert.equal(params.get("scope"), "openid email profile");
  let verified: unknown = false;
  let sub = "sub";
  let verifier = "";
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/token")) {
      verifier = (init!.body as URLSearchParams).get("code_verifier")!;
      return Response.json({ access_token: "access" });
    }
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer access");
    return Response.json({ sub, email: "new@b.com", email_verified: verified });
  };
  for (verified of [false, "true", 1]) {
    const result = await finish(state);
    assert.equal(result.url, origin + "/pricing?auth_error=unverified_email");
    assert.equal(result.session, undefined);
  }
  assert.equal(verifier.length, 43);
  assert.equal(createHash("sha256").update(verifier).digest("base64url"), params.get("code_challenge"));
  verified = true;
  sub = " ";
  assert.equal((await finish(state)).url, origin + "/pricing?auth_error=auth_failed");
  sub = "sub";
  const result = await finish(state);
  assert.equal(result.url, origin + "/pricing");
  assert.match(result.session!, /Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure/);
  cookie = result.session!.split(";")[0];
  assert.deepEqual((await profile()).user, { id: "u", email: "new@b.com", name: null, picture: null });
  sub = "another";
  await finish((await start()).get("state")!);
  assert.notEqual(db.row("users").id, "u");
});
test("anonymous me skips D1, logout and purchase POSTs enforce Origin, deleted users lose access", async () => {
  await setup();
  const session = cookie;
  for (cookie of ["", session + "x", "seating_session=" + await signToken({ kind: SESSION_COOKIE, userId: "u", exp: 1 }, env.SESSION_SECRET!)]) {
    const r = await me(ctx());
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.deepEqual(await r.json(), { authenticated: false, user: null, hasPro: false, authReady: true, purchaseReady: true });
  }
  assert.equal(db.queries, 0);
  assert.equal((await buy()).status, 401);
  assert.equal((await verify()).status, 401);
  cookie = session;
  for (const handler of [logout, checkout, confirm]) {
    for (const bad of ["", "https://evil.pages.dev", origin + ".evil.com"])
      assert.equal((await handler(ctx("/", "POST", "{}", { origin: bad }))).status, 403);
  }
  assert.match(logout(ctx("/", "POST")).headers.get("set-cookie")!, /seating_session=; Path=\/; Max-Age=0/);
  db.sql.exec("DELETE FROM users");
  assert.equal((await profile()).authenticated, false);
});
test("only test loopback overrides and correctly prefixed keys are ready", async () => {
  await setup();
  for (const url of ["http://127.0.0.1.evil", "https://localhost", "http://localhost@evil.com"]) {
    assert.equal(evaluateReadiness({ ...env, GOOGLE_TOKEN_URL: url }).authReady, false);
    assert.equal(evaluateReadiness({ ...env, CREEM_API_BASE_URL: url }).creemApiReady, false);
  }
  env.GOOGLE_AUTH_BASE_URL = "http://127.0.0.1:1234/auth";
  assert.equal(new URL((await google(ctx())).headers.get("location")!).pathname, "/auth");
  env.CREEM_ENV = "prod";
  assert.equal(evaluateReadiness(env).authReady, false);
  assert.equal(evaluateReadiness(env).creemApiReady, false);
  env.CREEM_API_KEY = "creem_live";
  env.CREEM_API_BASE_URL = "http://localhost:8000";
  assert.equal(evaluateReadiness(env).creemApiReady, false);
});

test("concurrent reservations issue one checkout with account metadata and query-free return", async () => {
  await setup();
  const posts: RequestInit[] = [];
  globalThis.fetch = async (_, init) => {
    if (init?.method === "POST") posts.push(init);
    return Response.json({ ...created, status: "open" });
  };
  const responses = await Promise.all([buy(), buy(), buy()]);
  assert.equal(posts.length, 1);
  assert.ok(responses.every(r => r.status === 200 || r.status === 409));
  assert.deepEqual(JSON.parse(String(posts[0].body)), {
    product_id: "p", request_id: db.row("checkout_attempts").request_id, success_url: origin + "/checkout-return",
    customer: { email: "a@b.com" }, metadata: { user_id: "u", email: "a@b.com" },
  });
  assert.equal(db.row("checkout_attempts").status, "open");
});
test("P1-09 grant just before reservation prevents insert and upstream creation", async () => {
  await setup();
  db.beforeReservation = async () => { assert.equal((await send()).status, 200); };
  assert.deepEqual(await (await buy()).json(), { alreadyUnlocked: true });
  assert.equal(db.row("checkout_attempts"), undefined);
});
test("webhook during create cannot be overwritten by late response", async () => {
  await setup();
  globalThis.fetch = async () => {
    assert.equal((await buy()).status, 409);
    await send("checkout.completed", { ...paid, request_id: db.row("checkout_attempts").request_id });
    return Response.json(created);
  };
  assert.deepEqual(await (await buy()).json(), { alreadyUnlocked: true });
  assert.equal(db.row("checkout_attempts").status, "completed");
});
test("P1-01 a 404 expires the open attempt and creates exactly one replacement", async () => {
  await setup();
  let creates = 0;
  globalThis.fetch = async (_, init) => {
    if (init?.method === "POST") return Response.json(++creates === 1 ? created : { ...created, id: "replacement" });
    return new Response(null, { status: 404 });
  };
  assert.equal((await buy()).status, 200);
  assert.equal((await buy()).status, 200);
  assert.equal(creates, 2);
  assert.equal(db.sql.prepare("SELECT status FROM checkout_attempts WHERE creem_checkout_id='ch'").get().status, "expired");
  assert.equal(db.row("checkout_attempts").creem_checkout_id, "replacement");
  assert.equal(db.row("checkout_attempts").status, "open");
});
test("open attempts survive timers and upstream failures, replace after expiry or cancellation", async () => {
  await setup();
  let creates = 0;
  let response = () => Response.json({ ...created, status: "pending" });
  globalThis.fetch = async (url, init) => {
    if (init?.method === "POST") {
      creates++;
      return Response.json(created);
    }
    assert.equal(String(url), "https://test-api.creem.io/v1/checkouts?checkout_id=ch");
    return response();
  };
  assert.deepEqual(await (await buy()).json(), { checkoutUrl: created.checkout_url });
  db.sql.exec("UPDATE checkout_attempts SET expires_at='2000'");
  assert.deepEqual(await (await buy()).json(), { checkoutUrl: created.checkout_url, reused: true });
  for (response of [() => new Response(null, { status: 503 }), () => { throw new DOMException("timeout", "TimeoutError"); }]) {
    const result = await buy();
    assert.equal(result.status, 502);
    assert.equal((await result.json()).code, "UPSTREAM_UNAVAILABLE");
  }
  assert.equal(creates, 1);
  assert.equal(db.row("checkout_attempts").status, "open");
  for (const status of ["expired", "canceled"]) {
    response = () => Response.json({ ...created, status });
    assert.equal((await buy()).status, 200);
  }
  assert.equal(creates, 3);
  response = () => Response.json(paid);
  assert.deepEqual(await (await buy()).json(), { alreadyUnlocked: true });
  assert.equal((await profile()).hasPro, true);
});
for (const outcome of ["stale", "timeout", "5xx", "invalid", "mode", "url"]) {
  test("P1-08 blocks blind replacement after " + outcome, async () => {
    await setup();
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      if (outcome === "timeout") throw new DOMException("timeout", "TimeoutError");
      if (outcome === "5xx") return new Response(null, { status: 500 });
      if (outcome === "mode") return Response.json({ ...created, mode: "prod" });
      if (outcome === "url") return Response.json({ ...created, checkout_url: "http://evil" });
      return new Response("{");
    };
    if (outcome === "stale") {
      db.sql.exec("INSERT INTO checkout_attempts VALUES('a','u','p','test','r',NULL,NULL,'pending','','','2000')");
    } else {
      const r = await buy();
      assert.equal(r.status, 502);
      assert.equal((await r.json()).code, "CHECKOUT_AMBIGUOUS");
    }
    assert.equal((await (await buy()).json()).code, "CHECKOUT_RECONCILIATION_REQUIRED");
    assert.equal(db.row("checkout_attempts").status, "ambiguous");
    await send("checkout.completed", { ...paid, request_id: db.row("checkout_attempts").request_id });
    assert.equal(db.row("checkout_attempts").status, "completed");
    assert.deepEqual(await (await buy()).json(), { alreadyUnlocked: true });
    assert.equal(calls, outcome === "stale" ? 0 : 1);
  });
}
test("definitive rejection permits retry, revoked open order returns conflict", async () => {
  await setup();
  globalThis.fetch = async () => new Response(null, { status: 422 });
  await buy();
  assert.equal(db.row("checkout_attempts").status, "failed");
  globalThis.fetch = async () => Response.json(created);
  await buy();
  await send("dispute.created", dispute);
  globalThis.fetch = async () => Response.json(paid);
  const r = await buy();
  assert.equal(r.status, 409);
  assert.equal((await r.json()).code, "ORDER_REVOKED");
});
test("confirm requires exact checkout, mode, owner, attempt, product and paid order", async () => {
  await setup();
  assert.equal((await confirm(ctx("/", "POST", "{}", { "content-type": "text/plain" }))).status, 415);
  assert.equal((await confirm(ctx("/", "POST", "{}"))).status, 400);
  for (const patch of [{ id: "wrong" }, { mode: "prod" }, { product: "wrong" }, { metadata: { user_id: "wrong" } },
    { order: { id: "", status: "paid" } }, { status: "pending" }, { order: { id: "o", status: "pending" } }]) {
    globalThis.fetch = async () => Response.json({ ...paid, ...patch });
    assert.ok((await verify()).status >= 400);
    assert.equal(db.row("entitlements"), undefined);
  }
  globalThis.fetch = async () => Response.json(paid);
  db.sql.exec("INSERT INTO checkout_attempts VALUES('a','u','wrong','test','r','ch',NULL,'open','','','')");
  assert.equal((await verify()).status, 403);
  db.sql.exec("UPDATE checkout_attempts SET product_id='p'");
  delete env.CREEM_WEBHOOK_SECRET;
  assert.deepEqual(await (await verify()).json(), { unlocked: true, orderId: "o", revoked: false });
  assert.equal((await profile()).purchaseReady, false);
  assert.equal((await profile()).hasPro, true);
});
test("webhook bounds, signature, mode, product and unknown user", async () => {
  await setup();
  assert.equal((await webhook(ctx("/", "POST", "é".repeat(131073)))).status, 413);
  assert.equal((await webhook(ctx("/", "POST", "{}"))).status, 401);
  assert.equal((await webhook(ctx("/", "POST", "{}", { "creem-signature": "a".repeat(64) }))).status, 401);
  assert.equal((await send("checkout.completed", { ...paid, mode: "prod" })).status, 400);
  const other = await send("checkout.completed", { ...paid, product: "other" }, "other");
  assert.equal(other.status, 200);
  assert.deepEqual(await other.json(), { ok: true, ignored: "other_product" });
  assert.equal(db.row("webhook_events").event_id, "other");
  assert.deepEqual(await (await send("checkout.completed", { ...paid, product: "other" }, "other")).json(),
    { ok: true, duplicate: true });
  assert.equal(db.row("entitlements"), undefined);
  assert.equal((await (await send("checkout.completed", { ...paid, metadata: {} })).json()).ignored, "unknown_user");
  assert.equal(db.row("entitlements"), undefined);
  delete env.CREEM_WEBHOOK_SECRET;
  assert.equal((await send()).status, 503);
});
for (const [event, object] of [["dispute.created", dispute], ["refund.created", refund("r", 900)],
  ["refund.created", { ...dispute, status: "succeeded" }]] as const) {
  test("P0-01 early metadata-free " + event + " " + object.id + " dominates webhook and confirm", async () => {
    await setup();
    assert.equal((await send(event, object)).status, 200);
    const tombstone = db.row("order_revocations");
    assert.equal(tombstone.creem_order_id, "o");
    await send();
    await send("dispute.created", { ...dispute, id: "another" });
    assert.deepEqual(db.row("order_revocations"), tombstone);
    globalThis.fetch = async () => Response.json(paid);
    assert.deepEqual(await (await verify()).json(), { unlocked: false, orderId: "o", revoked: true });
    assert.equal(db.row("entitlements"), undefined);
    await send("checkout.completed", { ...paid, id: "new", order: { ...paid.order, id: "new" } });
    assert.equal((await profile()).hasPro, true);
  });
}
test("P2-01 transaction currency counts toward a cumulative full refund", async () => {
  await setup();
  await send();
  await send("refund.created", refund("r1", 500));
  assert.equal((await profile()).hasPro, true);
  await send("refund.created", { ...refund("r2", 400), refund_currency: undefined });
  assert.equal(db.row("refund_ledger").refund_currency, "USD");
  assert.equal(db.sql.prepare("SELECT SUM(refund_amount) AS total FROM refund_ledger WHERE refund_currency='USD'").get().total, 900);
  assert.equal((await profile()).hasPro, false);
});

test("P2-01 successful refund with no currency revokes conservatively", async () => {
  await setup();
  await send();
  await send("refund.created", { ...refund("r", 100), refund_currency: undefined, transaction: { amount_paid: 900 } });
  assert.equal(db.row("refund_ledger"), undefined);
  assert.equal((await profile()).hasPro, false);
});

test("P2-02 refunded completion settles an ambiguous request and allows repurchase", async () => {
  await setup();
  globalThis.fetch = async () => { throw new DOMException("timeout", "TimeoutError"); };
  assert.equal((await buy()).status, 502);
  const attempt = db.row("checkout_attempts");
  assert.equal(attempt.status, "ambiguous");
  await send("refund.created", refund("r", 900));
  assert.equal(db.row("order_revocations").creem_order_id, "o");
  const completion = { ...paid, request_id: attempt.request_id };
  assert.equal((await send("checkout.completed", completion)).status, 200);
  assert.equal(db.row("checkout_attempts").status, "completed");
  assert.equal(db.row("entitlements"), undefined);
  assert.equal((await profile()).hasPro, false);

  globalThis.fetch = async () => Response.json({ ...created, id: "second" });
  assert.equal((await buy()).status, 200);
  assert.notEqual(db.row("checkout_attempts").request_id, attempt.request_id);
  await send("checkout.completed", completion);
  assert.equal(db.row("checkout_attempts").status, "open");
  await send("checkout.completed", { ...paid, id: "second", order: { ...paid.order, id: "o2" } });
  assert.equal((await profile()).hasPro, true);
});

test("P2-02 confirm settles only the matching ambiguous request", async () => {
  await setup();
  db.sql.exec("INSERT INTO checkout_attempts VALUES('a','u','p','test','r',NULL,NULL,'ambiguous','','','')");
  globalThis.fetch = async () => Response.json({ ...paid, request_id: "other" });
  assert.equal((await verify()).status, 200);
  assert.equal(db.row("checkout_attempts").status, "ambiguous");
  globalThis.fetch = async () => Response.json({ ...paid, request_id: "r" });
  assert.equal((await verify()).status, 200);
  assert.equal(db.row("checkout_attempts").status, "completed");
});

test("P2-03/P2-10 cumulative partial refunds use transaction amount, dedup by refund ID during key rotation", async () => {
  await setup();
  delete env.CREEM_API_KEY;
  await send();
  assert.equal((await buy()).status, 503);
  assert.equal((await verify()).status, 503);
  await send("refund.created", refund("r1", 500), "delivery");
  assert.equal((await (await send("refund.created", refund("r1", 500), "delivery")).json()).duplicate, true);
  await send("refund.created", refund("r1", 500));
  await send("refund.created", { ...refund("r2", 400), status: "pending" });
  assert.equal((await profile()).hasPro, true);
  await send("refund.created", refund("r2", 400));
  assert.equal((await profile()).hasPro, false);
  const revoked = db.row("entitlements");
  assert.equal(revoked.revoke_reason, "refund");
  await send("dispute.created", dispute);
  await send();
  assert.deepEqual(db.row("entitlements"), revoked);
});
test("P1-05 identical event, refund, checkout and order IDs are scoped by environment", async () => {
  await setup();
  await send("checkout.completed", paid, "e");
  await send("refund.created", refund("r", 500), "f");
  env.CREEM_ENV = "prod";
  env.CREEM_API_KEY = "creem_live";
  assert.equal((await profile()).hasPro, false);
  await send("checkout.completed", { ...paid, mode: "prod" }, "e");
  await send("refund.created", { ...refund("r", 500), mode: "prod" }, "f");
  assert.equal((await profile()).hasPro, true);
  await send("dispute.created", { ...dispute, mode: "prod" });
  assert.equal((await profile()).hasPro, false);
  env.CREEM_ENV = "test";
  assert.equal((await profile()).hasPro, true);
});
test("failed event logging rolls back grant, ledger, tombstone and entitlement update", async () => {
  await setup();
  const fail = "CREATE TRIGGER fail BEFORE INSERT ON webhook_events BEGIN SELECT RAISE(ABORT,'forced'); END";
  db.sql.exec(fail);
  await assert.rejects(send(), /forced/);
  assert.equal(db.row("entitlements"), undefined);
  db.sql.exec("DROP TRIGGER fail");
  await send();
  db.sql.exec(fail);
  await assert.rejects(send("refund.created", refund("r", 900)), /forced/);
  assert.equal(db.row("refund_ledger"), undefined);
  assert.equal(db.row("order_revocations"), undefined);
  assert.equal((await profile()).hasPro, true);
});

test("same delivery racing twice commits once and preserves the original event", async () => {
  await setup();
  const results = await Promise.all([send("checkout.completed", paid, "same"), send("checkout.completed", paid, "same")]);
  const bodies = await Promise.all(results.map(r => r.json()));
  assert.equal(bodies.filter(b => b.duplicate).length, 1);
  assert.equal(db.sql.prepare("SELECT count(*) AS n FROM webhook_events").get().n, 1);
  assert.equal(db.sql.prepare("SELECT count(*) AS n FROM entitlements").get().n, 1);
});

test("replayed old payment does not release an unrelated new open checkout", async () => {
  await setup();
  await send();
  await send("dispute.created", dispute);
  globalThis.fetch = async () => Response.json({ ...created, id: "second" });
  assert.equal((await buy()).status, 200);
  await send();
  assert.equal(db.row("checkout_attempts").status, "open");
  assert.equal((await profile()).hasPro, false);
});

test("local test URLs handle all server exchanges, HTTP cookies omit Secure", async () => {
  await setup();
  const base = "http://localhost:8888";
  env.GOOGLE_TOKEN_URL = base + "/token";
  env.GOOGLE_USERINFO_URL = base + "/userinfo";
  env.CREEM_API_BASE_URL = base + "/v1";
  const urls: string[] = [];
  globalThis.fetch = async url => {
    urls.push(String(url));
    if (String(url).endsWith("/token")) return Response.json({ access_token: "token" });
    if (String(url).endsWith("/userinfo")) return Response.json({ sub: "sub", email: "a@b.com", email_verified: true });
    return Response.json(paid);
  };
  const startResponse = await google({ env, request: new Request(base + "/api/auth/google") });
  assert.doesNotMatch(startResponse.headers.get("set-cookie")!, /Secure/);
  const { session } = await finish((await start()).get("state")!);
  cookie = session!.split(";")[0];
  assert.equal((await verify()).status, 200);
  assert.deepEqual(urls, [base + "/token", base + "/userinfo", base + "/v1/checkouts?checkout_id=ch"]);
});

function businessSnapshot() {
  return Object.fromEntries(["entitlements", "checkout_attempts", "refund_ledger", "order_revocations"]
    .map(table => [table, db.sql.prepare("SELECT * FROM " + table + " ORDER BY rowid").all()]));
}
async function seedActivePurchase() {
  await setup();
  assert.equal((await send()).status, 200);
  db.sql.exec("INSERT INTO checkout_attempts VALUES('a','u','p','test','r','ch',NULL,'open','','','')");
  assert.equal(db.row("entitlements").status, "active");
}

for (const location of ["order", "transaction", "checkout"] as const) {
  for (const product of ["other", { id: "other" }]) {
    for (const [eventType, base] of [
      ["checkout.completed", paid],
      ["checkout.completed", { ...paid, order: undefined }],
      ["refund.created", dispute],
      ["refund.created", refund("r", 900)],
      ["dispute.created", dispute],
    ] as const) {
      test(`shared store ignores ${eventType} via ${location} ${JSON.stringify(product)} ${JSON.stringify(base)}`, async () => {
        await seedActivePurchase();
        const before = businessSnapshot();
        const object = { ...base, product: undefined,
          [location]: { ...((base as Record<string, unknown>)[location] as object), product } };
        const response = await send(eventType, object, "other");
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { ok: true, ignored: "other_product" });
        assert.equal(db.sql.prepare("SELECT count(*) AS n FROM webhook_events WHERE event_id='other'").get().n, 1);
        assert.deepEqual(await (await send(eventType, object, "other")).json(), { ok: true, duplicate: true });
        assert.deepEqual(businessSnapshot(), before);
        assert.equal(db.row("refund_ledger"), undefined);
        assert.equal(db.row("order_revocations"), undefined);
      });
    }
  }
}

test("checkout without a product remains invalid and does not consume the event", async () => {
  await seedActivePurchase();
  const before = businessSnapshot();
  const response = await send("checkout.completed", { ...paid, product: undefined }, "missing");
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, "INVALID_CHECKOUT");
  assert.equal(db.sql.prepare("SELECT 1 FROM webhook_events WHERE event_id='missing'").get(), undefined);
  assert.deepEqual(businessSnapshot(), before);
});

for (const location of ["product", "order", "transaction", "checkout"] as const) {
  for (const product of ["", "   ", " p ", 123, {}, { id: "" }, { id: 123 }]) {
    for (const eventType of ["checkout.completed", "refund.created", "dispute.created"]) {
      test(`rejects malformed product at ${location}: ${JSON.stringify(product)} for ${eventType}`, async () => {
        await seedActivePurchase();
        const before = businessSnapshot();
        const object = location === "product" ? { ...paid, product } :
          { ...paid, [location]: { ...(location === "order" ? paid.order : {}), product } };
        const response = await send(eventType, object, "retry");
        assert.equal(response.status, 400);
        assert.equal((await response.json()).code, "INVALID_PRODUCT");
        assert.equal(db.sql.prepare("SELECT 1 FROM webhook_events WHERE event_id='retry'").get(), undefined);
        assert.deepEqual(businessSnapshot(), before);
        const corrected = eventType === "checkout.completed" ? paid :
          eventType === "refund.created" ? refund("r", 900) : dispute;
        assert.equal((await send(eventType, corrected, "retry")).status, 200);
        assert.equal(db.row("webhook_events").event_id, "retry");
        assert.equal(db.row("entitlements").status, eventType === "checkout.completed" ? "active" : "revoked");
      });
    }
  }
}

for (const [product, nested] of [["other", "p"], ["p", "other"]]) {
  for (const eventType of ["checkout.completed", "refund.created", "dispute.created"]) {
    test(`rejects conflicting ${product}/${nested} products for ${eventType} without consuming event`, async () => {
      await seedActivePurchase();
      const before = businessSnapshot();
      const response = await send(eventType, { ...paid, product, transaction: { product: nested } }, "retry");
      assert.equal(response.status, 400);
      assert.equal((await response.json()).code, "INVALID_PRODUCT");
      assert.equal(db.sql.prepare("SELECT 1 FROM webhook_events WHERE event_id='retry'").get(), undefined);
      assert.deepEqual(businessSnapshot(), before);
      const corrected = eventType === "checkout.completed" ? paid :
        eventType === "refund.created" ? refund("r", 900) : dispute;
      assert.equal((await send(eventType, corrected, "retry")).status, 200);
      assert.equal(db.row("webhook_events").event_id, "retry");
      assert.equal(db.row("entitlements").status, eventType === "checkout.completed" ? "active" : "revoked");
    });
  }
}

test("checkout mode mismatch is rejected before sibling product handling", async () => {
  await seedActivePurchase();
  const before = businessSnapshot();
  const response = await send("checkout.completed", { ...paid, product: "other", checkout: { mode: "prod" } }, "mode");
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, "MODE_MISMATCH");
  assert.equal(db.sql.prepare("SELECT 1 FROM webhook_events WHERE event_id='mode'").get(), undefined);
  assert.deepEqual(businessSnapshot(), before);
});

test("concurrent sibling deliveries log exactly one event without business changes", async () => {
  await seedActivePurchase();
  const before = businessSnapshot();
  const object = { ...paid, product: "other" };
  const responses = await Promise.all([send("checkout.completed", object, "same"), send("checkout.completed", object, "same")]);
  assert.ok(responses.every(response => response.status === 200));
  const bodies = await Promise.all(responses.map(response => response.json()));
  assert.equal(bodies.filter(body => body.ignored === "other_product").length, 1);
  assert.equal(bodies.filter(body => body.duplicate === true).length, 1);
  assert.equal(db.sql.prepare("SELECT count(*) AS n FROM webhook_events WHERE event_id='same'").get().n, 1);
  assert.deepEqual(businessSnapshot(), before);
});

test("sibling event logging propagates non-duplicate database failures", async () => {
  await seedActivePurchase();
  const before = businessSnapshot();
  db.sql.exec("CREATE TRIGGER fail BEFORE INSERT ON webhook_events BEGIN SELECT RAISE(ABORT,'forced'); END");
  await assert.rejects(send("checkout.completed", { ...paid, product: "other" }, "failure"), /forced/);
  assert.equal(db.sql.prepare("SELECT 1 FROM webhook_events WHERE event_id='failure'").get(), undefined);
  assert.deepEqual(businessSnapshot(), before);
});
