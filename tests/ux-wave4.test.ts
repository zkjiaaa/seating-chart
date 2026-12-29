import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computePlanGuestLabelLayouts } from "../src/lib/canvas-geometry";
import { formatPlanTimestamp } from "../src/lib/plans-client";
import { getPlannerCopy } from "../src/lib/i18n/planner";
import { ENTREE_LABELS, SPECIAL_NEED_LABELS, type Guest, type RoomLandmark, type SeatingTable } from "../src/lib/types";

const table: SeatingTable = { id: "a", name: "A", shape: "round", sizeLabel: "60", capacity: 8, x: 300, y: 300, rotation: 0, orientation: "horizontal" };
const guest: Guest = { id: "g", name: "Lin", group: "", household: "", entree: "standard", needs: [], notes: "", avoidIds: [], locked: false, tableId: table.id, seatIndex: 0 };
function layout(landmarks?: readonly RoomLandmark[]) {
  const result = computePlanGuestLabelLayouts({
    tables: [table], slotsByTable: new Map([[table.id, [guest]]]), lod: 2, selectedIds: [],
    room: { width: 40, depth: 30, unit: "ft" }, formatGuestLabel: g => g.name,
    ...(landmarks ? { landmarks } : {}),
  });
  const item = result.get(table.id)?.get(0);
  assert.ok(item && !item.hidden);
  return item.box;
}

test("地标缺省、空数组和零尺寸均不影响姓名位置", () => {
  const box = layout();
  const stage: RoomLandmark = { ...box, id: "s", label: "Stage", kind: "stage" };
  assert.deepEqual(layout([]), box);
  assert.deepEqual(layout([{ ...stage, width: 0 }]), box);
  assert.deepEqual(layout([{ ...stage, height: 0 }]), box);
});

test("姓名避开有效地标，安全边距只计算一次", () => {
  const box = layout();
  const stage: RoomLandmark = { id: "s", label: "Stage", kind: "stage", x: box.x + box.width, y: box.y + 4, width: 4, height: 4 };
  for (const gap of [-4, 1.9]) {
    const obstacle = { ...stage, x: stage.x + gap };
    const b = layout([obstacle]);
    assert.ok(b.x + b.width <= obstacle.x - 2 || b.x >= obstacle.x + obstacle.width + 2 ||
      b.y + b.height <= obstacle.y - 2 || b.y >= obstacle.y + obstacle.height + 2);
  }
  assert.deepEqual(layout([{ ...stage, x: stage.x + 2.1 }]), box);
});

test("云端时间默认英文，中文使用本地 24 小时制，忽略无效时间", () => {
  const stamp = "2026-08-15T17:06:00";
  const date = new Date(stamp);
  assert.equal(formatPlanTimestamp(stamp), formatPlanTimestamp(stamp, "en"));
  assert.equal(formatPlanTimestamp(stamp), date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
  assert.equal(formatPlanTimestamp(stamp, "zh"), date.toLocaleString("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }));
  for (const locale of ["en", "zh"] as const) assert.equal(formatPlanTimestamp("invalid", locale), "");
});

test("主菜、特殊需求和新增操作均提供中英文纯文本", () => {
  const meals = Object.values(ENTREE_LABELS), needs = Object.values(SPECIAL_NEED_LABELS);
  assert.equal(meals.length, 7);
  assert.equal(needs.length, 6);
  const keys = ["Swap seats", "Same household at table", "Same group at table", "No matching unseated guests",
    "Pan", "Box", "Dismiss", "+ New Blank", "All guests seated!", "Delete guest", ...[...meals, ...needs].map(v => v.label)];
  for (const key of keys) {
    const en = getPlannerCopy("en").label(key), zh = getPlannerCopy("zh").label(key);
    assert.equal(en, key);
    assert.ok(en.trim() && zh.trim(), key);
    assert.notEqual(zh, en);
    for (const value of [en, zh]) assert.doesNotMatch(value, /&(?:#\d+|#x[\da-f]+|\w+);/i);
  }
});

const read = (name: string) => readFileSync(`src/components/${name}.tsx`, "utf8");
const planner = read("SeatingPlanner");
function includesAll(source: string, ...tokens: string[]) {
  for (const token of tokens) assert.ok(source.includes(token), token);
}

test("画布只通过 paint 上报缩放与 Fit 变化，平移保留模式", () => {
  const floor = read("canvas/FloorPlanCanvas");
  const paint = floor.slice(floor.indexOf("const paint="), floor.indexOf("},[]);", floor.indexOf("const paint=")));
  includesAll(paint, "fitTransition", "fitModeRef.current = true", "fitModeRef.current = false",
    "c.zoom !== lastReportedZoomRef.current?.zoom || fitModeRef.current !== lastReportedZoomRef.current?.isFit",
    "live.current.onZoom(c.zoom, fitModeRef.current)");
  assert.equal(floor.match(/\bonZoom\s*\(/g)?.length, 1);
  assert.doesNotMatch(floor, /onZoom\(camera.zoom\)/);
  includesAll(floor, "initialFitRef.current ? 'fit' : 'preserve'", "value === 'fit' ? 'fit' : 'manual'",
    "zooming ? 'manual' : 'preserve'", "onCamera={c => paint(c, true, 'preserve')}", "height), true, 'fit')");
  includesAll(planner, 'zoomMode === "fit" ? liveCanvasZoom : zoomMode', 'setZoomMode(isFit ? "fit" : zoom)', "setLiveCanvasZoom(zoom)");
});

test("座位卡片可独立滚动，边界和地标随画布更新", () => {
  const floor = read("canvas/FloorPlanCanvas");
  assert.match(floor, /const wheel=[^;]+closest\('\[data-canvas-popover\]'\)\) return;\s*event.preventDefault\(\)/);
  includesAll(floor, "landmarks: shown.landmarks", "size.width - 332", "size.height - 340");
  includesAll(read("canvas/ChairPopover"), "md:w-80", "md:max-h-[min(328px,calc(100%-16px))]", "overscroll-contain",
    "max-md:fixed max-md:bottom-0", "t(ENTREE_LABELS[v].label)", "Same household at table", "Same group at table", "No matching unseated guests");
});

test("小地图仅保留平移、框选和适应画布", () => {
  const mini = read("canvas/CanvasMinimap");
  assert.equal(mini.match(/<button /g)?.length, 3);
  assert.doesNotMatch(mini, /stepCanvasZoom|>−<|>%<|}%<|>\+</);
  includesAll(mini, "{t('Pan')} (H)", "{t('Box')} (V)", "{t('Fit')}", "setPointerCapture");
});

test("方案 A 合并收起按钮，待排座置顶，删除仅在编辑弹窗", () => {
  assert.match(planner, /<details ref=\{importMenuRef\}[\s\S]*?<\/details>\s*<button type="button"[^\n]*<PanelLeftClose/);
  assert.match(planner, /guestFilter === "all"[\s\S]*sticky top-0 z-\[5\][\s\S]*unseatedFiltered.map\(guestRow\)[\s\S]*seatedFiltered.map\(guestRow\)/);
  const row = planner.slice(planner.indexOf("const guestRow ="), planner.indexOf("const importMenuRef"));
  assert.doesNotMatch(row, /Trash2|handleDeleteGuest/);
  includesAll(row, "border-dashed", "relative inline-flex w-5", "absolute inset-0 h-full w-full cursor-pointer opacity-0",
    "disabled={editingLocked || guest.locked}", "assigned && moving", 'copy.t("Locate")', 'closest("button,input,select,a,summary")');
  includesAll(planner, 'copy.t("All guests seated!")', "handleDeleteGuest(editingGuest.id)", 'copy.t("Delete guest")');
});

test("紧凑标题、迁移提示和新建入口", () => {
  includesAll(planner, "border-stone-200/90 bg-white/80", "<Pencil className=\"pointer-events-none", "border-amber-200 bg-amber-50 px-3.5 py-2",
    'aria-label={copy.t("Dismiss")} onClick={() => setPromptMigration(false)}', 'copy.t("+ New Blank")',
    "setMoreMenuOpen(false); createBlankChart()", "formatPlanTimestamp(row.updatedAt, locale)");
  assert.match(planner, /userId && \(\s*<>\s*<details ref=\{menuRef\}[\s\S]*?<\/details>\s*<button type="button" onClick=\{createBlankChart\}/);
  includesAll(read("SeatingLandingPage"), "pt-1.5 pb-1 sm:pt-2 sm:pb-1.5");
});

test("锁座阻止分配、换桌和单人拖拽，保留整户拖拽和定位", () => {
  const assign = planner.slice(planner.indexOf("const assignGuestToTable ="), planner.indexOf("const result = assignHouseholdToTable", planner.indexOf("const assignGuestToTable =")));
  assert.match(assign, /if \(guest.tableId && guest.locked\) \{\s*showToast\(copy.t\("Unlock first"\)\);\s*return false;/);
  const drag = planner.slice(planner.indexOf("const beginPointerGuest ="), planner.indexOf("function seatHouseholdAtTable"));
  assert.match(drag, /if \(!guestIds && guest\?\.tableId && guest\.locked\) \{\s*e\.stopPropagation\(\);\s*return;\s*\}[\s\S]*canvas-guest-start/);
  const moving = planner.slice(planner.indexOf("assigned && moving")).split("</button>")[0];
  assert.match(moving, /Move \{0\} to table[^>]*disabled=\{editingLocked \|\| guest.locked\}/);
  assert.match(moving, /<button(?![^>]*disabled)[\s\S]*copy.t\("Locate"\)/);
});

test("平移按相邻指针差值更新最新相机，保留中途缩放", () => {
  const floor = read("canvas/FloorPlanCanvas");
  const pan = floor.split("if(g.mode==='pan') {")[1].split("return;\n    }")[0];
  assert.doesNotMatch(pan, /g\.camera/);
  includesAll(pan, "dx = e.clientX - g.x", "dy = e.clientY - g.y", "g.x = e.clientX", "g.y = e.clientY",
    "paint({ ...cameraRef.current, panX: cameraRef.current.panX + dx, panY: cameraRef.current.panY + dy }, false, 'preserve')");
});

const chair = read("canvas/ChairPopover");

test("互换座位只列出其他有桌号和座位的未锁定宾客", () => {
  includesAll(chair, "plan.guests.filter(g => g.id !== occupant.id && !g.locked && g.tableId !== null && g.seatIndex !== null)");
});

test("输入法组字时忽略回车和 Escape，关闭座位卡片时消费 Escape", () => {
  includesAll(chair, "if (e.key==='Enter' && !e.nativeEvent.isComposing && choices[0]) assign(choices[0].guest.id)");
  assert.match(chair, /if \(e.key==='Escape' && !e.nativeEvent.isComposing\) \{\s*e.preventDefault\(\);\s*e.stopPropagation\(\);\s*onClose\(\);/);
});

test("同户匹配忽略首尾空白和大小写，排除空户名", () => {
  includesAll(chair, "const norm = (s?: string) => (s ?? '').trim().toLowerCase()", "const household = norm(g.household)",
    "household && seated.some(s => norm(s.household) === household)");
});
