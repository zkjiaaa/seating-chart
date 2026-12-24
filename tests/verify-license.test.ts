import { test } from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../functions/api/verify-license";

interface TestEnv {
  CREEM_API_KEY?: string;
  CREEM_PRODUCT_ID?: string;
  CREEM_ENV?: string;
}

const ENV: TestEnv = {
  CREEM_API_KEY: "creem_test_8f3a91c2b7d4e6f8a9b0c1d2e3f4a5b6",
  CREEM_PRODUCT_ID: "prod_215lab_seating",
  CREEM_ENV: "test",
};

const VALID_KEY = "creem_test_license_key_0001";

interface FetchMock {
  status: number;
  body: unknown;
}

function licenseResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "lic_123",
    object: "license",
    mode: "test",
    product_id: ENV.CREEM_PRODUCT_ID,
    status: "active",
    key: VALID_KEY,
    activation: 1,
    activation_limit: 5,
    created_at: "2026-01-01T00:00:00.000Z",
    expires_at: null,
    instance: {
      id: "inst_abc",
      mode: "test",
      object: "license_instance",
      name: "seating-chart-web",
      status: "active",
      created_at: "2026-01-01T00:00:00.000Z",
    },
    ...overrides,
  };
}

function makeRequest(payload: unknown): Request {
  return new Request("https://seating.215lab.com/api/verify-license", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://seating.215lab.com",
    },
    body: JSON.stringify(payload),
  });
}

async function call(
  payload: unknown,
  env: TestEnv = ENV,
  mock?: FetchMock | null
): Promise<{ status: number; data: Record<string, unknown> }> {
  const originalFetch = globalThis.fetch;
  // Default: reject any upstream call so unexpected fetches fail loudly.
  globalThis.fetch = (async () => {
    throw new Error("unexpected upstream fetch");
  }) as unknown as typeof fetch;
  if (mock) {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(mock.body), {
        status: mock.status,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch;
  }
  try {
    const res = await onRequestPost({ request: makeRequest(payload), env });
    const data = (await res.json()) as Record<string, unknown>;
    return { status: res.status, data };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

/** Decodes a base64url part, XORs byte 0 with 0xff (guaranteed byte change),
 *  and re-encodes — tampering that can never collide with the original. */
function flipFirstByte64Url(part: string): string {
  const padded =
    part.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (part.length % 4)) % 4);
  const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  bytes[0] = bytes[0] ^ 0xff;
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

test("missing CREEM_PRODUCT_ID fails closed with 503", async () => {
  const { status, data } = await call(
    { action: "activate", licenseKey: VALID_KEY },
    { CREEM_API_KEY: ENV.CREEM_API_KEY }
  );
  assert.equal(status, 503);
  assert.equal(data.valid, false);
  assert.equal(data.code, "CONFIG_ERROR");
});

test("CREEM_ENV=prod with a creem_test_ key is a config error", async () => {
  const { status, data } = await call(
    { action: "activate", licenseKey: VALID_KEY },
    { ...ENV, CREEM_ENV: "prod" }
  );
  assert.equal(status, 503);
  assert.equal(data.code, "CONFIG_ERROR");
});

test("a missing CREEM_ENV fails closed with 503 CONFIG_ERROR", async () => {
  const { status, data } = await call(
    { action: "activate", licenseKey: VALID_KEY },
    { CREEM_API_KEY: ENV.CREEM_API_KEY, CREEM_PRODUCT_ID: ENV.CREEM_PRODUCT_ID },
    { status: 200, body: licenseResponse() }
  );
  assert.equal(status, 503);
  assert.equal(data.code, "CONFIG_ERROR");
});

test("CREEM_ENV='production' (near-miss) fails closed with 503", async () => {
  const { status, data } = await call(
    { action: "activate", licenseKey: VALID_KEY },
    { ...ENV, CREEM_ENV: "production" },
    { status: 200, body: licenseResponse() }
  );
  assert.equal(status, 503);
  assert.equal(data.code, "CONFIG_ERROR");
});

test("CREEM_ENV='test' with a live key is a config error", async () => {
  const { status, data } = await call(
    { action: "activate", licenseKey: "creem_live_license_key_0001" },
    { ...ENV, CREEM_API_KEY: "creem_live_8f3a91c2b7d4e6f8a9b0c1d2e3f4a5b6" },
    { status: 200, body: licenseResponse({ mode: "prod" }) }
  );
  assert.equal(status, 503);
  assert.equal(data.code, "CONFIG_ERROR");
});

test("CREEM_ENV is matched exactly: 'PROD' and ' test ' fail closed with 503", async () => {
  const prodUpper = await call(
    { action: "activate", licenseKey: "creem_live_license_key_0001" },
    { ...ENV, CREEM_API_KEY: "creem_live_8f3a91c2b7d4e6f8a9b0c1d2e3f4a5b6", CREEM_ENV: "PROD" },
    { status: 200, body: licenseResponse() }
  );
  assert.equal(prodUpper.status, 503);
  assert.equal(prodUpper.data.code, "CONFIG_ERROR");

  const padded = await call(
    { action: "activate", licenseKey: VALID_KEY },
    { ...ENV, CREEM_ENV: " test " },
    { status: 200, body: licenseResponse() }
  );
  assert.equal(padded.status, 503);
  assert.equal(padded.data.code, "CONFIG_ERROR");
});

test("CREEM_ENV='prod' with a key lacking the creem_ prefix is a config error", async () => {
  const { status, data } = await call(
    { action: "activate", licenseKey: "invalid_license_key_0001" },
    { ...ENV, CREEM_API_KEY: "invalid_prefix_dummy_api_key_0001", CREEM_ENV: "prod" },
    { status: 200, body: licenseResponse() }
  );
  assert.equal(status, 503);
  assert.equal(data.code, "CONFIG_ERROR");
});

test("CREEM_ENV='prod' with a live key only accepts an upstream prod license", async () => {
  const good = await call(
    { action: "activate", licenseKey: "creem_live_license_key_0001" },
    { ...ENV, CREEM_API_KEY: "creem_live_8f3a91c2b7d4e6f8a9b0c1d2e3f4a5b6", CREEM_ENV: "prod" },
    {
      status: 200,
      body: licenseResponse({
        mode: "prod",
        key: "creem_live_license_key_0001",
        instance: { id: "inst_live", mode: "prod", status: "active" },
      }),
    }
  );
  assert.equal(good.status, 200);
  assert.equal(good.data.valid, true);

  const testMode = await call(
    { action: "activate", licenseKey: "creem_live_license_key_0001" },
    { ...ENV, CREEM_API_KEY: "creem_live_8f3a91c2b7d4e6f8a9b0c1d2e3f4a5b6", CREEM_ENV: "prod" },
    {
      status: 200,
      body: licenseResponse({
        mode: "test",
        key: "creem_live_license_key_0001",
        instance: { id: "inst_live", mode: "test", status: "active" },
      }),
    }
  );
  assert.equal(testMode.status, 400);
  assert.equal(testMode.data.code, "LICENSE_INVALID");
});

test("a license for a different product_id is rejected", async () => {
  const { status, data } = await call(
    { action: "activate", licenseKey: VALID_KEY },
    ENV,
    { status: 200, body: licenseResponse({ product_id: "prod_someone_else" }) }
  );
  assert.equal(status, 400);
  assert.equal(data.valid, false);
  assert.equal(data.code, "LICENSE_INVALID");
});

test("a mode mismatch between key and license is rejected", async () => {
  const { status, data } = await call(
    { action: "activate", licenseKey: VALID_KEY },
    ENV,
    { status: 200, body: licenseResponse({ mode: "prod" }) }
  );
  assert.equal(status, 400);
  assert.equal(data.code, "LICENSE_INVALID");
});

test("an unparsable non-null expires_at fails closed", async () => {
  const { status, data } = await call(
    { action: "activate", licenseKey: VALID_KEY },
    ENV,
    { status: 200, body: licenseResponse({ expires_at: "not-a-date" }) }
  );
  assert.equal(status, 400);
  assert.equal(data.code, "LICENSE_INVALID");
});

test("an already-expired license is rejected", async () => {
  const { status } = await call(
    { action: "activate", licenseKey: VALID_KEY },
    ENV,
    {
      status: 200,
      body: licenseResponse({
        expires_at: new Date(Date.now() - 86_400_000).toISOString(),
      }),
    }
  );
  assert.equal(status, 400);
});

test("activate without an active instance is rejected", async () => {
  const { status } = await call(
    { action: "activate", licenseKey: VALID_KEY },
    ENV,
    { status: 200, body: licenseResponse({ instance: null }) }
  );
  assert.equal(status, 400);
});

test("validate with a mismatching instance id is rejected", async () => {
  const { status } = await call(
    { action: "validate", licenseKey: VALID_KEY, instanceId: "inst_abc" },
    ENV,
    { status: 200, body: licenseResponse({ instance: { id: "inst_other", status: "active" } }) }
  );
  assert.equal(status, 400);
});

test("valid activate issues an HMAC session token that verify-session accepts", async () => {
  const activate = await call(
    { action: "activate", licenseKey: VALID_KEY },
    ENV,
    { status: 200, body: licenseResponse() }
  );
  assert.equal(activate.status, 200);
  assert.equal(activate.data.valid, true);
  assert.equal(activate.data.instanceId, "inst_abc");
  const token = activate.data.sessionToken;
  assert.ok(typeof token === "string" && token.includes("."), "session token must be payload.signature");

  // verify-session must succeed without any upstream call (fetch rejects by default)
  const session = await call({ action: "verify-session", sessionToken: token });
  assert.equal(session.status, 200);
  assert.equal(session.data.valid, true);
  assert.equal(session.data.keyPreview, activate.data.keyPreview);
  assert.equal(session.data.instanceId, "inst_abc");
  assert.ok(typeof session.data.expiresAt === "string");
});

test("the session expiry is bounded by the license's own expires_at", async () => {
  const soon = new Date(Date.now() + 3_600_000).toISOString();
  const activate = await call(
    { action: "activate", licenseKey: VALID_KEY },
    ENV,
    { status: 200, body: licenseResponse({ expires_at: soon }) }
  );
  assert.equal(activate.status, 200);
  const expiresAt = activate.data.expiresAt as string;
  assert.ok(Date.parse(expiresAt) - Date.now() < 3_600_000 + 60_000);
});

test("a tampered session token is rejected", async () => {
  const activate = await call(
    { action: "activate", licenseKey: VALID_KEY },
    ENV,
    { status: 200, body: licenseResponse() }
  );
  const token = activate.data.sessionToken as string;
  const [head, sig] = token.split(".");
  // Explicitly DECODE the base64url part, flip byte 0 with XOR 0xff (every
  // bit changes — the decoded byte is guaranteed to differ), re-encode.
  const tamperedSig = await call({
    action: "verify-session",
    sessionToken: `${head}.${flipFirstByte64Url(sig)}`,
  });
  assert.equal(tamperedSig.status, 401);
  assert.equal(tamperedSig.data.code, "SESSION_INVALID");
  // Tamper the decoded PAYLOAD too — the signature no longer matches the body
  const tamperedPayload = await call({
    action: "verify-session",
    sessionToken: `${flipFirstByte64Url(head)}.${sig}`,
  });
  assert.equal(tamperedPayload.status, 401);
  assert.equal(tamperedPayload.data.code, "SESSION_INVALID");
});

test("upstream 401 maps to 503 UPSTREAM_AUTH_ERROR without leaking upstream text", async () => {
  const { status, data } = await call(
    { action: "activate", licenseKey: VALID_KEY },
    ENV,
    { status: 401, body: { error: "Internal secret key invalid 7f3a" } }
  );
  assert.equal(status, 503);
  assert.equal(data.code, "UPSTREAM_AUTH_ERROR");
  assert.ok(!JSON.stringify(data).includes("Internal secret"));
});

test("upstream 429 maps to 429 RATE_LIMITED", async () => {
  const { status, data } = await call(
    { action: "activate", licenseKey: VALID_KEY },
    ENV,
    { status: 429, body: { message: "Too many requests to Creem API" } }
  );
  assert.equal(status, 429);
  assert.equal(data.code, "RATE_LIMITED");
  assert.ok(!JSON.stringify(data).includes("Creem API"));
});

test("upstream 500 maps to 502 UPSTREAM_UNAVAILABLE", async () => {
  const { status, data } = await call(
    { action: "activate", licenseKey: VALID_KEY },
    ENV,
    { status: 500, body: { error: "database exploded" } }
  );
  assert.equal(status, 502);
  assert.equal(data.code, "UPSTREAM_UNAVAILABLE");
  assert.ok(!JSON.stringify(data).includes("database"));
});

test("upstream 400 maps to 400 LICENSE_INVALID with a safe message", async () => {
  const { status, data } = await call(
    { action: "validate", licenseKey: VALID_KEY },
    ENV,
    { status: 400, body: { message: "License key c3f9aa11 not found in shop_x" } }
  );
  assert.equal(status, 400);
  assert.equal(data.code, "LICENSE_INVALID");
  assert.ok(!JSON.stringify(data).includes("c3f9aa11"));
});

test("deactivate requires the instance id and releases on success", async () => {
  const missing = await call({ action: "deactivate", licenseKey: VALID_KEY }, ENV, null);
  assert.equal(missing.status, 400);
  assert.equal(missing.data.code, "INSTANCE_REQUIRED");

  const done = await call(
    { action: "deactivate", licenseKey: VALID_KEY, instanceId: "inst_abc" },
    ENV,
    { status: 200, body: licenseResponse() }
  );
  assert.equal(done.status, 200);
  assert.equal(done.data.valid, true);
  assert.equal(done.data.deactivated, true);
});

test("unknown actions are rejected as bad requests", async () => {
  const { status, data } = await call({ action: "refund", licenseKey: VALID_KEY }, ENV, null);
  assert.equal(status, 400);
  assert.equal(data.code, "BAD_REQUEST");
});
