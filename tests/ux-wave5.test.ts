import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getPlannerCopy } from "../src/lib/i18n/planner";
import { getExportCopy } from "../src/lib/i18n/export";

const read = (name: string) => readFileSync(`src/components/${name}.tsx`, "utf8");
const planner = read("SeatingPlanner");
const chair = read("canvas/ChairPopover");
const studio = read("ExportStudioModal");
const touch = "Drag empty space to pan and pinch to zoom. Tap Marquee select to pick multiple tables, or tap any seat dot to assign a guest.";
const withNotes = "Privacy tip: Place Cards include meal & allergy notes (file details ▾)";
const staffOnly = "Privacy tip: Keep catering & floor-plan files for staff only (file details ▾)";

function includesAll(source: string, ...parts: string[]) {
  for (const part of parts) assert.ok(source.includes(part), part);
}

test("反馈入口始终避让小地图，座位弹窗在提前返回前注册捕获监听", () => {
  includesAll(read("HtmlShell"), `setAttribute("data-avoid-selector",'[data-canvas-minimap]')`);
  includesAll(chair, 'ref={popoverRef}', 'role="dialog" aria-modal="true"');
  const earlyReturn = chair.indexOf("if (!table) return null;");
  assert.ok(earlyReturn > 0);
  const hooks = chair.slice(0, earlyReturn);
  includesAll(hooks, "const popoverRef = useRef<HTMLDivElement>(null)", "useEffect(() => {", "if (!table) return;",
    'e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat',
    'lab215-feedback[aria-modal="true"]', '[role="dialog"][aria-modal="true"]', "el !== popoverRef.current",
    'window.addEventListener("keydown", onEscape, true)', 'window.removeEventListener("keydown", onEscape, true)');
  assert.match(hooks, /if \(otherModal\) return;\s*e.preventDefault\(\);\s*e.stopPropagation\(\);\s*onClose\(\)/);
});

test("外部按下捕获关闭顶层菜单，七个入口仅在展开时关闭其他菜单", () => {
  includesAll(planner, 'document.addEventListener("pointerdown", outside, true)',
    'document.removeEventListener("pointerdown", outside, true)',
    'if (!canvasViewportRef.current?.contains(e.target as Node)) setKeyboardTarget(null);',
    'for (const ref of [importMenuRef, roomMenuRef, filterMenuRef, menuRef])',
    'if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;',
    'if (name !== except && ref.current?.open) ref.current.open = false;');
  for (const name of ["import", "room", "filter", "charts"]) {
    const ref = name === "charts" ? "menuRef" : name + "MenuRef";
    includesAll(planner, `["${name}", ${ref}]`);
    assert.match(planner, new RegExp(`<details ref={${ref}} onToggle={e => { if \\(e.currentTarget.open\\) (?:{ )?closeFloatingMenus\\("${name}"\\)`));
  }
  for (const name of ["more", "layout", "addTable"]) {
    const setter = "set" + name[0].toUpperCase() + name.slice(1) + "MenuOpen";
    includesAll(planner, `if (!${name}MenuOpen) closeFloatingMenus("${name}"); ${setter}(!${name}MenuOpen)`,
      `if (except !== "${name}") ${setter}(false)`);
  }
});

test("房间、批量加桌和筛选控件有可见标签与明确选中态", () => {
  const room = planner.split("<details ref={roomMenuRef}")[1].split("</details>")[0];
  includesAll(room, "inline-flex items-center justify-center gap-1.5", 'aria-pressed={snapToGrid}',
    '{snapToGrid ? "✓ " : ""}{copy.t("Snap")}', '<span>{copy.t("Color by")}</span>', "rounded-md border border-stone-300 bg-white");
  includesAll(planner, "aria-pressed:bg-[#3d5a4c] aria-pressed:text-white", "rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-medium text-stone-800");
  const batch = planner.split('copy.t("Batch Add")')[1].split("</form>")[0];
  assert.equal(batch.match(/className={batchField}/g)?.length, 3);
  includesAll(batch, "bg-[#3d5a4c]", "hover:bg-[#2f473c]", 'className={studioButton}');
  const filter = planner.split("<details ref={filterMenuRef}")[1].split("</details>")[0];
  includesAll(filter, "rounded-xl p-3", 'copy.t("Select filtered (")', 'copy.t("Clear")');
  assert.equal(filter.match(/<button className="rounded-lg border/g)?.length, 2);
});

test("首屏压缩间距，价格仅在 More 中保留，查座入口仍在", () => {
  const price = 'hasPro ? "✓ Print Pass Active" : "Free A4 & CSV · Print Kit $9"';
  assert.equal(planner.split(price).length, 2);
  includesAll(planner.split("ref={moreMenuTriggerRef}")[1].split("Live Status Strip")[0], price);
  includesAll(planner, "<QrCode", 'copy.t("QR Finder")', "py-1.5 sm:px-4 sm:py-2", "max-sm:hidden mt-1 flex",
    "overflow-x-auto py-0 text-[11px]", "bg-white px-2 sm:px-3 py-1.5");
});

test("平面图窄屏检查器浮动并避让小地图，卡片模式保持并排", () => {
  includesAll(planner, 'data-inspector-open={inspectorTarget && stageMode === "floor" ? "true" : "false"}',
    "data-[inspector-open=true]:[&_[data-canvas-minimap]]:lg:max-xl:right-[304px]",
    "lg:max-xl:absolute lg:max-xl:inset-y-2 lg:max-xl:right-2 lg:max-xl:z-[37] lg:max-xl:w-[288px]",
    "xl:shrink-0 xl:border-l xl:w-[288px]", "lg:shrink-0 lg:border-l lg:w-[288px]", "lg:pb-14");
  const inspector = planner.split("const inspectorPanel =")[1].split("Live Status Strip")[0];
  includesAll(inspector, "bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-200/80",
    "bg-rose-50 text-rose-900 ring-1 ring-inset ring-rose-200/80", "seatDropProps(selectedTable.id, seatIdx)", "py-0.5 text-[11px]");
});

test("浮动检查器只接受内部明确标记的座位，空白区域阻断画布命中", () => {
  assert.match(planner, /useGuestPointerDrag\(\{[^}]*hit:\s*\{\s*current:\s*hitTest\s*\}/);
  const props = planner.split("const seatDropProps =")[1].split("onDragOver:")[0];
  includesAll(props, '"data-table-id": id', '"data-seat-index": seat');
  const hit = planner.split("const hitTest =")[1].split("const sharedGuestDrag")[0];
  const [guard, fallback] = hit.split("guestHitRef.current");
  includesAll(guard, "desktopInspectorRef.current", "inspector?.getBoundingClientRect()",
    "rect.width > 0 && rect.height > 0", "x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom",
    "document.elementsFromPoint(x, y)", '!inspector.contains(element) || !element.matches("[data-table-id][data-seat-index]")',
    'return { kind: "seat", tableId, seatIndex: Number(index) }');
  assert.match(guard, /return null;\s*\}\s*return\s*$/);
  assert.ok(fallback.startsWith("?.(x, y) ?? null"));
});

test("多选缩短入座文案，家庭和分组保留进度及整户拖拽", () => {
  includesAll(planner, 'max-w-20 truncate', 'title={`+ ${defaultAssignTable.name}`}', 'aria-label={`+ ${defaultAssignTable.name}`}',
    '+ {selectMode ? copy.t("Seat") : defaultAssignTable.name}', "onPointerDown={e => beginPointerGuest(e, h.anchorGuestId, h.members.map",
    "className={progressBadge}>{group.seatedCount}/{group.members.length}", "className={progressBadge}>{h.seatedCount}/{h.members.length}");
  assert.equal(planner.split("rounded-xl border border-stone-200 bg-white p-2.5 shadow-2xs").length, 3);
  assert.equal(getPlannerCopy("en").t("Seat"), "Seat");
  assert.equal(getPlannerCopy("zh").t("Seat"), "入座");
});

test("触屏和桌面分别提供手势及快捷键说明", () => {
  assert.match(planner, /<span className="hidden sm:inline">.*Shift-drag.*<\/span>\s*<span className="sm:hidden">/);
  includesAll(planner, `<span className="sm:hidden">{copy.t("${touch}")}</span>`);
  assert.equal(getPlannerCopy("en").t(touch), touch);
  assert.equal(getPlannerCopy("zh").t(touch), "单指拖动空白处平移，双指捏合缩放；点左上角“框选”可多选桌位，点座位圆点安排宾客。");
});

test("导出隐私摘要随餐食备注开关切换，折叠内容保留文件明细", () => {
  const details = studio.split('<details className="mt-1.5 rounded-lg border border-amber-200/80')[1].split("</details>")[0];
  includesAll(details, "bg-amber-50/70", '<summary className="cursor-pointer font-semibold">',
    "</summary>", "{buildEventKitNotice(showServerCue, locale)}");
  includesAll(details.replace(/\s+/g, " "), `{showServerCue ? copy.text("${withNotes}") : copy.text("${staffOnly}")}`);
  assert.equal(studio.match(/checked={showServerCue}/g)?.length, 2);
  for (const key of [withNotes, staffOnly] as const) assert.equal(getExportCopy("en").text(key), key);
  assert.equal(getExportCopy("zh").text(withNotes), "隐私提醒：席位卡含餐食与过敏备注，仅将海报和桌号牌发给打印店（查看文件明细 ▾）");
  assert.equal(getExportCopy("zh").text(staffOnly), "隐私提醒：餐饮核对表与平面图仅限主办方及餐饮团队使用（查看文件明细 ▾）");
});
