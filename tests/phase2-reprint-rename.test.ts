import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { batchRenameTables, filterPlaceCardEntries, TABLE_NAME_THEMES } from "@/lib/seating-utils";
import type { SeatingTable } from "@/lib/types";

const table = (name: string, shape: SeatingTable["shape"] = "round"): SeatingTable => ({
  id: name, name, shape, capacity: 8, x: 100, y: 100, orientation: "horizontal", sizeLabel: "60",
});

test("themes are curated, unique and bounded; sequential naming overflows cleanly", () => {
  for (const mode of ["botanicals", "cities"] as const) {
    const names = TABLE_NAME_THEMES[mode];
    assert.equal(names.length, 30);
    assert.equal(new Set(names).size, 30);
    assert.ok(names.every(n => n.length <= 48));
    const input = Array.from({ length: 32 }, (_, i) => table(`Old ${i}`));
    const result = batchRenameTables(input, { mode });
    assert.deepEqual(result.tables.map(t => t.name), [...names, "Table 31", "Table 32"]);
    assert.equal(result.renamedCount, 32);
    assert.equal(input[0].name, "Old 0");
    assert.notEqual(result.tables[0], input[0]);
  }
  assert.equal(TABLE_NAME_THEMES.botanicals[0], "Olive");
  assert.equal(TABLE_NAME_THEMES.cities[0], "Paris");
});

test("numbers preserve head tables by default and can include them", () => {
  const input = [table(" Sweetheart ", "head"), table("A"), table("B")];
  const result = batchRenameTables(input, { mode: "numbers" });
  assert.deepEqual(result.tables.map(t => t.name), ["Sweetheart", "Table 1", "Table 2"]);
  assert.equal(result.renamedCount, 3);
  assert.deepEqual(batchRenameTables(input, { mode: "numbers", skipHeadTables: false }).tables.map(t => t.name), ["Table 1", "Table 2", "Table 3"]);
  assert.equal(batchRenameTables([table("Table 1")], { mode: "numbers" }).renamedCount, 0);
  assert.deepEqual(batchRenameTables([], { mode: "numbers" }).tables, []);
});

test("custom ignores blank lines, truncates, and keeps remaining names", () => {
  const result = batchRenameTables([table("A"), table("B"), table("C"), table("D")], {
    mode: "custom", customNames: ["  Paris  ", "", "  ", "x".repeat(60), " Kyoto "],
  });
  assert.deepEqual(result.tables.map(t => t.name), ["Paris", "x".repeat(48), "Kyoto", "D"]);
  assert.equal(result.renamedCount, 3);
  assert.equal(batchRenameTables([table("A")], { mode: "custom" }).renamedCount, 0);
});

test("collisions include preserved heads and fallbacks, normalized in first appearance order", () => {
  const result = batchRenameTables([table(" PARIS ", "head"), table("A"), table("paris"), table("Kyoto"), table("KYOTO")], {
    mode: "custom", customNames: ["Paris"],
  });
  assert.deepEqual(result.duplicateNames, ["paris", "kyoto"]);
  assert.deepEqual(batchRenameTables([table("Table 1", "head"), table("A")], { mode: "numbers" }).duplicateNames, ["table 1"]);
});

test("place card filters preserve order, copy all, and ignore missing selections", () => {
  const entries = [{ id: "a", tableId: "t1" }, { id: "b", tableId: "t2" }, { id: "c", tableId: "t1" }];
  for (const filter of [undefined, null, { mode: "all" } as const]) {
    assert.deepEqual(filterPlaceCardEntries(entries, filter), entries);
    assert.notEqual(filterPlaceCardEntries(entries, filter), entries);
  }
  assert.deepEqual(filterPlaceCardEntries(entries, { mode: "table", tableId: "t1" }), [entries[0], entries[2]]);
  assert.deepEqual(filterPlaceCardEntries(entries, { mode: "guests", guestIds: ["c", "a", "a"] }), [entries[0], entries[2]]);
  for (const guestIds of [[], ["deleted", "unseated"]]) assert.deepEqual(filterPlaceCardEntries(entries, { mode: "guests", guestIds }), []);
  assert.deepEqual(filterPlaceCardEntries(entries, { mode: "table", tableId: "deleted" }), []);
  assert.deepEqual(filterPlaceCardEntries([], { mode: "all" }), []);
});

const studio = readFileSync("src/components/ExportStudioModal.tsx", "utf8");
const planner = readFileSync("src/components/SeatingPlanner.tsx", "utf8");
const renderer = readFileSync("src/lib/pdf-export/renderer.ts", "utf8");
test("reprint reconciliation and render options reach preview and direct exports only", () => {
  assert.match(studio, /plan\.guests\.filter\(g => g\.tableId && valid\.has\(g\.tableId\)\)/);
  assert.match(studio, /resolvedTableId = seatedTables\.some[\s\S]*?seatedTables\[0\]\?\.id/);
  assert.match(studio, /placeCardGuestIds\.filter\(id => valid\.has\(id\)\)/);
  assert.match(studio, /setPreviewScope\(\{ placeCardMode, resolvedTableId, resolvedGuestIds \}\);\s*setPreviewPage\(0\)/);
  assert.match(studio, /placeCardFilter: activePlaceCardFilter/);
  assert.match(studio, /getExportPageMeta\(plan, kind, exportOpts\)/);
  assert.match(studio, /renderExportPage\(plan, kind, exportOpts, safePreviewPage\)/);
  assert.match(studio, /exportPagesAsPdf\([\s\S]*?plan,\s*kind,\s*exportOpts/);
  assert.match(studio, /exportPageAsPng\(plan, kind, exportOpts/);
  const kit = studio.slice(studio.indexOf("async function downloadKit"), studio.indexOf("const errorMsg"));
  assert.doesNotMatch(kit, /placeCardFilter|activePlaceCardFilter|exportOpts/);
  assert.equal((renderer.match(/filterPlaceCardEntries\(getPlaceCardList\(plan\), opts.placeCardFilter\)/g) ?? []).length, 2);
  assert.match(studio, /disabled=\{exportLocked \|\| placeCardSelectionEmpty\}/);
});

test("compliance and Stage 5 export invariants stay intact", () => {
  assert.ok(studio.includes("const exportLocked = busy || Boolean(zipProgress);"));
  assert.equal((studio.match(/checked=\{showServerCue\}/g) ?? []).length, 2);
  assert.ok(studio.includes("buildEventKitNotice(snapshot.showServerCue, snapshot.locale)"));
  assert.ok(studio.includes("buildEventKitNotice(showServerCue, locale)"));
  const kit = studio.slice(studio.indexOf("async function downloadKit"));
  assert.ok(kit.includes('setZipProgress(copy.text("Checking pass\\u2026"))'));
  assert.ok(kit.indexOf('setZipProgress(copy.text("Checking pass\\u2026"))') < kit.indexOf("await refreshAuth()"));
});

test("rename participates in focus, Escape, shortcut guard and More trigger restoration", () => {
  assert.match(planner, /topmostModal = exportOpen \? "export" : renameTablesOpen \? "rename-tables"/);
  assert.match(planner, /const ids = \{ "rename-tables": "rename-tables-title"/);
  assert.match(planner, /id="rename-tables-dialog" role="dialog" aria-modal="true" aria-labelledby="rename-tables-title"/);
  assert.match(planner, /if \(renameTablesOpen\) setRenameTablesOpen\(false\);/);
  assert.match(planner, /renameTablesOpen \|\| csvPreviewState/);
  assert.match(planner, /modalTriggerRef\.current = moreMenuTriggerRef\.current;\s*setMoreMenuOpen\(false\);\s*setRenameTheme\("numbers"\);[\s\S]*?setRenameTablesOpen\(true\)/);
  assert.match(planner, /commitPlan\(prev => \(\{ \.\.\.prev, tables: renamePreview.tables \}\), \{ actionTag: "rename_tables" \}\)/);
});
