import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  clampRoomDimension,
  convertRoomDimensionUnits,
  parseMealText,
} from "@/lib/seating-utils";
import { getPlannerCopy } from "@/lib/i18n/planner";
import { buildPageMetadata, LANDING_PAGES } from "@/lib/seo";

test("QA-01: convertRoomDimensionUnits round-trips ft <-> m accurately and clamps per unit", () => {
  const m = convertRoomDimensionUnits({ width: 48, depth: 32, unit: "ft" }, "m");
  assert.deepEqual(m, { width: 14.6, depth: 9.8, unit: "m" });
  const ft = convertRoomDimensionUnits(m, "ft");
  assert.deepEqual(ft, { width: 48, depth: 32, unit: "ft" });

  const m2 = convertRoomDimensionUnits({ width: 40, depth: 26, unit: "ft" }, "m");
  assert.deepEqual(m2, { width: 12.2, depth: 7.9, unit: "m" });
  assert.deepEqual(convertRoomDimensionUnits(m2, "ft"), { width: 40, depth: 26, unit: "ft" });

  assert.equal(clampRoomDimension(1, "m"), 3);
  assert.equal(clampRoomDimension(999, "m"), 122);
  assert.equal(clampRoomDimension(-50, "ft"), 10);
  assert.equal(clampRoomDimension(9999, "ft"), 400);
});

test("QA-02: zh planner formats conflict and split-household badges without English leaks", () => {
  const zh = getPlannerCopy("zh");
  const en = getPlannerCopy("en");
  assert.equal(zh.format("{0} keep-apart conflict", 1), "1 处分开就座冲突");
  assert.equal(zh.format("{0} keep-apart conflicts", 3), "3 处分开就座冲突");
  assert.equal(zh.format("{0} split household", 1), "1 个家庭分桌");
  assert.equal(zh.format("{0} split households", 2), "2 个家庭分桌");
  assert.equal(en.format("{0} keep-apart conflict", 1), "1 keep-apart conflict");
  assert.equal(en.format("{0} split households", 2), "2 split households");
  assert.equal(zh.t("Unseated"), "未入座");
});

test("QA-04: parseMealText preserves slashes in free-text notes while still parsing meal/allergy pairs", () => {
  const freeNotes = parseMealText("Sitting w/ grandma");
  assert.equal(freeNotes.remainder, "Sitting w/ grandma");

  const careOf = parseMealText("c/o Mom");
  assert.equal(careOf.remainder, "c/o Mom");

  const scriptTag = parseMealText("<script>window.__xss=2</script>");
  assert.equal(scriptTag.remainder, "<script>window.__xss=2</script>");

  const ratio = parseMealText("50/50 split check");
  assert.equal(ratio.remainder, "50/50 split check");

  const kosher = parseMealText("Kosher/Halal");
  assert.deepEqual(kosher.needs, ["kosher-halal"]);
  assert.equal(kosher.remainder, "");

  const combo = parseMealText("Beef / Nut Allergy");
  assert.equal(combo.entree, "beef");
  assert.deepEqual(combo.needs, ["nut-allergy"]);
  assert.equal(combo.remainder, "");

  const comboWithNote = parseMealText("Beef / severe sesame allergy");
  assert.equal(comboWithNote.entree, "beef");
  assert.equal(comboWithNote.remainder, "severe sesame allergy");
});

test("QA-05: public/_headers declares production security headers and keeps preview noindex", async () => {
  const headers = await readFile(new URL("../public/_headers", import.meta.url), "utf8");
  assert.match(headers, /Strict-Transport-Security:\s*max-age=31536000/);
  assert.match(headers, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headers, /X-Frame-Options:\s*DENY/);
  assert.match(headers, /Content-Security-Policy:\s*frame-ancestors 'none'/);
  assert.match(headers, /https:\/\/:project\.pages\.dev\/\*[\s\S]*X-Robots-Tag:\s*noindex, nofollow/);
});

test("QA-09: English landing page titles stay <= 60 chars without redundant suffix duplication", () => {
  for (const config of Object.values(LANDING_PAGES)) {
    const meta = buildPageMetadata({
      title: config.metaTitle,
      description: config.metaDescription,
      path: config.path,
      keywords: config.keywords,
      locale: "en",
    });
    const rendered = typeof meta.title === "object" && meta.title && "absolute" in meta.title
      ? String(meta.title.absolute)
      : String(meta.title);
    assert.ok(rendered.length <= 60, `${config.path} title too long (${rendered.length}): ${rendered}`);
  }
});

test("QA-11: POST-only API endpoints return 405 JSON with Cache-Control: no-store and Allow: POST", async () => {
  const checkout = await import("../functions/api/checkout");
  const logout = await import("../functions/api/auth/logout");
  for (const mod of [checkout, logout]) {
    const res = mod.onRequest();
    assert.equal(res.status, 405);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("allow"), "POST");
    const body = await res.json();
    assert.equal(body.code, "METHOD_NOT_ALLOWED");
  }
});
