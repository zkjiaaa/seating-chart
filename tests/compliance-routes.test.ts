import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SITE_URL, SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/seo";
import sitemap from "@/app/sitemap";

test("support email constants are the brand-domain mailbox", () => {
  assert.equal(SUPPORT_EMAIL, "hello@215lab.com");
  assert.equal(SUPPORT_MAILTO, "mailto:hello@215lab.com");
});

test("sitemap lists exactly the 8 expected unique URLs", async () => {
  const entries = sitemap();
  assert.equal(entries.length, 8);
  const urls = entries.map((e) => e.url);
  assert.equal(new Set(urls).size, 8, "sitemap URLs must be unique");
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
  assert.deepEqual([...urls].sort(), expected);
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
  assert.ok(source.includes("/terms#refunds"));
});

test("pricing comparison never links the dead #planner anchor", async () => {
  const source = await readFile(
    new URL("../src/components/PricingComparison.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(!source.includes("#planner"));
});

test("compact pricing mode always keeps the /pricing entry", async () => {
  const source = await readFile(
    new URL("../src/components/PricingComparison.tsx", import.meta.url),
    "utf8",
  );
  const compactStart = source.indexOf("compact ? (");
  const checkoutFallback = source.indexOf(") : CREEM_CHECKOUT_URL");
  assert.ok(compactStart !== -1, "compact branch must exist");
  assert.ok(
    checkoutFallback !== -1,
    "checkout fallback must follow the compact branch",
  );
  assert.ok(
    compactStart < checkoutFallback,
    "compact mode must take precedence over the checkout URL configuration",
  );
  const compactBranch = source.slice(compactStart, checkoutFallback);
  assert.ok(
    compactBranch.includes('href="/pricing"'),
    "compact mode always renders the /pricing entry, even when a checkout URL is configured",
  );
  assert.ok(
    compactBranch.includes("CREEM_CHECKOUT_URL &&"),
    "compact mode adds the direct buy link only when a checkout URL is configured",
  );
});

test("terms never promise license restoration after switching browsers", async () => {
  const source = await readFile(
    new URL("../src/app/terms/page.tsx", import.meta.url),
    "utf8",
  );
  assert.ok(!source.includes("when you change browsers"));
});

test("terms include the third-party trademark non-affiliation disclaimer", async () => {
  const source = await readFile(
    new URL("../src/app/terms/page.tsx", import.meta.url),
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
