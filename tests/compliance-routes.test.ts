import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SITE_URL, SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/seo";
import sitemap from "@/app/sitemap";

test("support email constants are the brand-domain mailbox", () => {
  assert.equal(SUPPORT_EMAIL, "hello@215lab.com");
  assert.equal(SUPPORT_MAILTO, "mailto:hello@215lab.com");
});

test("sitemap lists exactly the 16 expected unique localized URLs", async () => {
  const entries = sitemap();
  assert.equal(entries.length, 16);
  const urls = entries.map((e) => e.url);
  assert.equal(new Set(urls).size, 16, "sitemap URLs must be unique");
  const expected = [
    `${SITE_URL}`,
    `${SITE_URL}/wedding-seating-chart-ideas`,
    `${SITE_URL}/how-to-organize-a-wedding-seating-chart`,
    `${SITE_URL}/classroom-seating-chart-maker`,
    `${SITE_URL}/banquet-seating-chart-maker`,
    `${SITE_URL}/pricing`,
    `${SITE_URL}/terms`,
    `${SITE_URL}/privacy`,
  ].sort();
  assert.deepEqual([...urls].sort(), [...expected, ...expected.map(url => url === SITE_URL ? SITE_URL + "/zh" : url.replace(SITE_URL, SITE_URL + "/zh"))].sort());
  for (const entry of entries) assert.deepEqual(Object.keys(entry.alternates!.languages!).sort(), ["en", "x-default", "zh-CN"]);
});

test("Export Studio never shows placeholder checkout copy", async () => {
  const source = await readFile(
    new URL("../src/components/ExportStudioModal.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(!source.includes("being connected"));
  assert.ok(!source.includes("coming soon"));
  assert.ok(source.includes("SUPPORT_EMAIL"));
  assert.ok(source.includes("SUPPORT_MAILTO"));
  assert.ok(source.includes("/terms#refunds") || source.includes('buildLocalePath(locale, "/terms")}#refunds'));
});

test("pricing comparison never links the dead #planner anchor", async () => {
  const source = await readFile(
    new URL("../src/components/PricingComparison.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(!source.includes("#planner"));
});

test("pricing, exports and policy pages explain account access without obsolete copy", async () => {
  for (const file of ["components/PricingComparison", "components/ExportStudioModal",
    "components/TermsPageContent", "components/PrivacyPageContent", "components/PricingPageContent"]) {
    const source = await readFile(new URL(`../src/${file}.tsx`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /licen[cs](?:e|ing)|device slot|being connected|coming soon/i);
    assert.match(source, /Google account|Google sign-in/i);
    assert.match(source, /SUPPORT_EMAIL/);
    if (file.includes("PricingComparison")) {
      assert.match(source, /compact && \([\s]*<Link href=\{buildLocalePath\(locale, "\/pricing"\)\}/);
      assert.match(source, /Open Planner to Preview Pro/);
    }
    if (file.includes("ricing")) assert.ok(source.includes("/terms#refunds") || source.includes('buildLocalePath(locale, "/terms")}#refunds'));
    if (file.includes("Terms")) {
      assert.ok(source.includes('id="refunds"'));
      assert.match(source, /cumulative refunds/);
      assert.match(source, /dispute/);
      assert.match(source, /permanent access/);
    }
  }
});

test("checkout return stays out of search results", async () => {
  assert.ok(!sitemap().some(({ url }) => url.includes("/checkout-return")));
  const page = await readFile(new URL("../src/app/(en)/checkout-return/page.tsx", import.meta.url), "utf8");
  assert.match(page, /robots: \{ index: false, follow: false \}/);
});

test("terms include the third-party trademark non-affiliation disclaimer", async () => {
  const source = await readFile(
    new URL("../src/components/TermsPageContent.tsx", import.meta.url),
    "utf8",
  );
  const normalized = source.replace(/\s+/g, " ");
  assert.ok(
    normalized.includes(
      "belong to their respective owners and do not imply endorsement or affiliation with 215lab",
    ),
    "terms must state third-party trademarks belong to their respective owners and disclaim endorsement or affiliation",
  );
});

test("return state is tab-local, short-lived and never leaks a plan into OAuth", async (t) => {
  const { buildGoogleLoginUrl, savePendingReturn, peekPendingReturn, consumePendingReturn, rememberCheckout } =
    await import("@/lib/auth-client");
  const key = "seating215lab:pending-return";
  const storage = new Map<string, string>();
  let quota = Infinity;
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: (k: string) => storage.get(k),
    setItem: (k: string, value: string) => {
      if (value.length > quota) throw Error("quota");
      storage.set(k, value);
    },
    removeItem: (k: string) => storage.delete(k),
  } });
  const state = { pathname: "/pricing", reopenExport: false, sharedHash: "#plan=private", autoCheckout: true };
  assert.equal(buildGoogleLoginUrl(state.pathname), "/api/auth/google?next=/pricing");
  assert.equal(buildGoogleLoginUrl("/pricing#plan=private"), "/api/auth/google?next=/");
  assert.equal(buildGoogleLoginUrl("//example.org"), "/api/auth/google?next=/");
  savePendingReturn(state);
  assert.equal(peekPendingReturn()?.autoCheckout, true);
  assert.equal(consumePendingReturn()?.sharedHash, state.sharedHash);
  assert.equal(peekPendingReturn(), null);
  const edited = {
    ...state, pathname: "/", reopenExport: true, autoCheckout: false,
    sharedPlanSnapshot: JSON.stringify({ guests: [{ name: "Edited guest" }] }),
    exportOptions: { kind: "poster", theme: "ivory", sortMode: "by-table", paperSize: "18x24", showServerCue: true },
  } as const;
  savePendingReturn(edited);
  assert.equal(buildGoogleLoginUrl(rememberCheckout("checkout_123")), "/api/auth/google?next=/");
  const recovered = peekPendingReturn();
  assert.deepEqual(recovered, { ...edited, intentActive: true, savedAt: recovered?.savedAt, pendingCheckoutId: "checkout_123" });
  savePendingReturn({ ...edited, sharedPlanSnapshot: "界".repeat(180_000) });
  assert.equal(peekPendingReturn()?.sharedPlanSnapshot, undefined);
  assert.equal(peekPendingReturn()?.sharedHash, edited.sharedHash);

  quota = 4096;
  savePendingReturn({ ...edited, sharedPlanSnapshot: "x".repeat(5000) });
  assert.equal(peekPendingReturn()?.sharedPlanSnapshot, undefined);
  assert.deepEqual(peekPendingReturn()?.exportOptions, edited.exportOptions);
  assert.equal(peekPendingReturn()?.sharedHash, edited.sharedHash);
  storage.set(key, JSON.stringify({ ...state, savedAt: Date.now() - 1_800_000 }));
  assert.equal(peekPendingReturn(), null);
  assert.equal(storage.size, 0);
  Object.defineProperty(globalThis, "sessionStorage", { get() { throw Error("blocked"); } });
  savePendingReturn(state);
  assert.equal(consumePendingReturn(), null);
});


test("checkout start and confirmation preserve backend errors and only prompt login on 401", async (t) => {
  const { ApiClientError, checkoutFailure, startCreemCheckout, confirmCreemCheckout } =
    await import("@/lib/auth-client");
  const fetchMock = t.mock.method(globalThis, "fetch");
  for (const [status, code] of [[401, "UNAUTHORIZED"], [409, "ORDER_NOT_PAID"],
    [502, "UPSTREAM_UNAVAILABLE"], [503, "CONFIG_ERROR"]] as const) {
    const error = "Backend message for " + code;
    fetchMock.mock.mockImplementation(async () => Response.json({ code, error }, { status }));
    for (const request of [() => startCreemCheckout(), () => confirmCreemCheckout("checkout_123")]) {
      await assert.rejects(request(), (err: unknown) => {
        assert.ok(err instanceof ApiClientError);
        assert.equal(err.status, status);
        assert.equal(err.code, code);
        assert.equal(err.message, error);
        const failure = checkoutFailure(err);
        assert.equal(failure.signIn, status === 401);
        if (status === 409) assert.equal(failure.message, error);
        if (status >= 500) assert.match(failure.message, /temporarily unavailable/);
        return true;
      });
    }
  }
});

test("desktop and mobile Navbar accounts identify both pass states", async () => {
  const source = await readFile(new URL("../src/components/Navbar.tsx", import.meta.url), "utf8");
  assert.equal(source.match(/<Account \/>/g)?.length, 2);
  assert.match(source, /user.email[\s\S]*hasPro \? "Print-Ready Pass Active" : "Free Plan"[\s\S]*Sign out/);
});
