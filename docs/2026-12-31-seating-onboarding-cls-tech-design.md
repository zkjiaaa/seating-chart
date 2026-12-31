# Seating Chart Maker — Wave 2 首屏激活与 CLS 治理技术方案（v3 · 零新增横条 Calm Studio 版）

- **日期**：2026-12-31
- **关联需求**：`docs/2026-12-31-seating-onboarding-cls-requirements.md`
- **基线提交**：`main` @ `edb9a59992b85bece7973b6c5316ac2808d5c0cd`

---

## 1. 架构总览：为什么“零新增横条”就能实现 `CLS = 0`

| 原有 CLS 源 | 实测位移 | 零新增横条解法 |
|---|---|---|
| `Navbar.tsx` 账户区 `38px -> 44px` | 内部几何跳动 | `<Account />` 三态（占位 / Sign in / 已登录 `<summary>`）统一 `h-10`（`40px`） |
| 桌面副标题下行 `L3402` 先折 2 行（`+38px`）再塌缩（`-40px`） | `0.023 + 0.080` | 1. 仅 `!userId && isSampleMode` 渲染 Sample 胶囊（永不与 `My Charts` 同屏）；2. 该行设 `min-h-9`（`36px`），无论是 `Sample + Saved locally`、`Saved locally` 还是 `My Charts + New Blank + Saved to cloud` 均为单行 `36px`；3. 配合首帧预判 `[data-sample-prehide]` 消除水合前闪现 |
| 桌面 `Live Status Strip` `L3566` 出现 `Auto-Fix`（`h-8`）时撑高 | ~`6px` 跳动 | 保留既有测试依赖的连续 class，追加 `min-h-8 items-center`（`32px`）容纳 `h-8` 按钮不增高 |
| 移动端 `L3635` Sample 条在草稿/云端水合后卸载（`-33px`） | `0.056` | 首帧内联脚本在 `<SeatingPlanner>` 绘制前检测 `hash` / `localStorage` 草稿 / 云端会话提示，命中即设 `html[data-seating-hide-sample="1"]`，通过 CSS 在第 0 帧即隐藏 `[data-sample-prehide]`；回访用户从第 0 帧起就不占高度，水合卸载时 `0px` 位移 |

---

## 2. 逐文件详细设计

### 2.1 `src/app/globals.css` — 首帧预隐藏规则（严格不动 `@media print`）

在 `@media print` **之前**新增 3 行规则（保持 `@media print` 及其之后内容与 `HEAD` 逐字节一致，满足 `tests/stage6-calm-studio-ui.test.ts:13`）：
```css
html[data-seating-hide-sample="1"] [data-sample-prehide="1"] {
  display: none;
}
```

### 2.2 `src/components/HtmlShell.tsx` & `src/components/SeatingLandingPage.tsx` — 首帧同步预判脚本（零 React 19 Hydration Warning）

- 在 `src/components/HtmlShell.tsx` 的 `<html>` 节点增加 `suppressHydrationWarning`（避免同步脚本写入 `data-seating-hide-sample` 在 React 19 开发/生产水合时触发属性不一致警告）。
- 在 Server Component `SeatingLandingPage` 内、`<SeatingPlanner defaultPreset={page.defaultPreset} />` 正上方输出同步 `<script dangerouslySetInnerHTML={{ __html: ... }} />`（在首帧绘制 `<SeatingPlanner>` 前同步执行，覆盖冷启动首访、回访本地草稿、已登录云端会话、以及 OAuth 登录回跳 `pendingReturn`）：
```js
(function(){
  try {
    var preset = <JSON.stringify(page.defaultPreset)>;
    var hash = window.location.hash || "";
    var hide = /^#(?:plan|f)=/.test(hash) || /[?&]justUnlocked(?:=|&|$)/.test(window.location.search || "");
    if (!hide) {
      var raw = localStorage.getItem("seating215lab:v1:" + preset);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.guests)) {
          var meta = null;
          try { meta = JSON.parse(localStorage.getItem("seating215lab:v1:meta:" + preset) || "null"); } catch (e) {}
          var isSample = !!(meta && meta.sampleGuestsActive === true && typeof parsed.updatedAt === "string" && meta.updatedAt === parsed.updatedAt);
          if (!isSample) hide = true;
        }
      }
    }
    if (!hide) {
      var cloudHint = localStorage.getItem("seating215lab:has-cloud-session");
      if (cloudHint === "1") {
        hide = true;
      } else if (cloudHint === null) {
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (k && k.indexOf("seating215lab:v1:active-cloud:") === 0) { hide = true; break; }
        }
      }
    }
    if (!hide) {
      try { if (sessionStorage.getItem("seating215lab:pending-return")) hide = true; } catch (e) {}
    }
    if (hide) document.documentElement.setAttribute("data-seating-hide-sample", "1");
    else document.documentElement.removeAttribute("data-seating-hide-sample");
  } catch (e) {}
})();
```
- **边界说明**：冷启动首帧由同步脚本保障零闪烁；站内 SPA 路由切换属于用户点击触发的导航（`hadRecentInput = true`），且切换后 `SeatingPlanner` 卸载/挂载时自动同步清理 `data-seating-hide-sample`。

### 2.3 `src/components/AuthProvider.tsx` — 云端登录态提示维护

- 定义常量 `const CLOUD_SESSION_HINT_KEY = "seating215lab:has-cloud-session";`（仅存非敏感布尔字符串 `"1"` / `"0"`，不存任何用户信息或 token）。
- 在 `refreshAuth()` 拿到 `authenticated` 结果后：
  `try { localStorage.setItem(CLOUD_SESSION_HINT_KEY, authenticated ? "1" : "0"); } catch { /* Local only */ }`
- 在 `resetSession()`（含 `logout()`）中：
  `try { localStorage.setItem(CLOUD_SESSION_HINT_KEY, "0"); } catch { /* Local only */ }`
  （显式写入 `"0"` 而非 `removeItem`，避免退出登录后旧的 `seating215lab:v1:active-cloud:*` 键误触发预隐藏）。

### 2.4 `src/components/Navbar.tsx` — 账户区三态统一 `h-10`

- 将 `<Account />` 的未就绪占位 `<span>`、未登录 `<a>`、已登录 `<summary>` 三态统一为 `h-10`（`inline-flex h-10 items-center ...` / `flex h-10 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-stone-200`）。
- 保留 `<header` 根节点与 2 处 `<Account />`（满足 `stage6-calm-studio-ui` 与 `compliance-routes` 测试）。

### 2.5 `src/components/SeatingPlanner.tsx` — 原位补齐 `Paste List` + 预隐藏释放 + 竞态与焦点保护

1. **云端水合完成态 + `showSampleGuide` + 释放 `data-seating-hide-sample`（覆盖 0 表新登录用户且绝不误闪）**：
   - 新增 `const [cloudHydrationDone, setCloudHydrationDone] = useState(false);`（注意：`setRecovering(false)` 在 `L925` 早于 `await listCloudPlans`，不可直接用 `!recovering` 替代！）。当 `userId` 切换为新的非空用户时重置为 `false`，在 `hydrateCloud()` 初始云端拉取落定（`bindChart(plan)`、`!candidate`、`planOriginRef.current !== "sample"`/`!untouched()`、或 `catch`）时置为 `true`。
   - 定义 `const showSampleGuide = isSampleMode && (!userId || (cloudHydrationDone && cloudPlans.length === 0));`。
   - 在客户端 `useEffect` 中监听 `[hydrated, authStatus, cloudHydrationDone]`：当 `hydrated && (authStatus === "anonymous" || authStatus === "offline" || (authStatus === "authenticated" && cloudHydrationDone))` 时调用 `document.documentElement.removeAttribute("data-seating-hide-sample")`；组件卸载时亦清理。
2. **左栏 0 宾客空状态（`L3837`，零新增横条）**：
   - 当 `activePlan.guests.length === 0` 时，渲染原位空状态容器（`No guests yet` + `[Paste Guest List]` + `[Import CSV]` + `Or add guests one by one above.`）；仅当 `activePlan.guests.length > 0 && filteredGuests.length === 0` 时保留原有的 `"All issues resolved."` / `"No guests match this filter."`。
3. **示例态手敲第 1 个真宾客一键清示例（`L1620`）**：
   - 在 `handleAddGuest` 提交前检查 `wasSample = isSampleMode` 并快照 `sampleIds = new Set(activePlan.guests.map(g => g.id))` 与 `expectedWorkspace = currentWorkspaceKey()`；提交后若 `wasSample && sampleIds.size > 0`，通过 `showToast(copy.format("Added {0} · {1} sample guests still shown", guest.name, sampleIds.size), { label: copy.t("Clear sample"), action: ... })` 提供一键清除原示例 ID（保留用户新增宾客，带 `undoToastAction()`）。
4. **粘贴弹窗文案消歧 + 导完一键 `Auto-Seat`（`L2148, L1629, L4465`）**：
   - 修复 `handleAutoSeatUnseated` 改为读取 `activePlanRef.current`（消除 Toast 闭包读到旧 `activePlan` 的 stale closure 隐患）；
   - Bulk Paste 弹窗复选框在 `isSampleMode` 下显示 `copy.format("Replace {0} sample guests", activePlan.guests.length)`；勾选替换且 `activePlan.guests.length > 0` 时主按钮显示 `copy.format("Replace with {0} Guests", bulkParsedPreview.length)`；
   - `handleImportBulkGuests` 完成后 Toast 提供一键 `{ label: copy.t("Auto-Seat"), action: () => { if (isWorkspaceBusy() || currentWorkspaceKey() !== expectedWorkspace) return; setToast(null); setMobileTab("floor"); handleAutoSeatUnseated(); } }`。
5. **桌面端原位 Sample 胶囊（`L3402-L3444`，使用 `showSampleGuide`）**：
   - 云端子行外层追加 `min-h-9`（`className="print-hide flex min-h-9 flex-wrap items-center gap-1 max-sm:hidden lg:max-w-full text-xs"`）；
   - **严格保留** `{userId && (<><details ref={menuRef} ...>...</details><button type="button" onClick={createBlankChart} ...>{copy.t("+ New Blank")}</button></>)}` 连续 JSX 结构（满足 `tests/ux-wave4.test.ts:114`）；
   - 原 `{isSampleMode && (...)}` 改为 `{!userId && isSampleMode && (<div data-sample-prehide="1" ...>)}`：胶囊内使用 `inline-flex items-center gap-1 whitespace-nowrap`，文字标签在 `< xl` 使用精简 `Sample ({count})`（`xl+` 使用 `Sample layout · {count} guests`），使整个 `[Sample (30) | Paste List | Import CSV | Start Blank] [Saved locally]` 总宽 `< 410px`，在 `1280px`（左列可用 ~680px）下稳居单行零折行：
     ```tsx
     {!userId && isSampleMode && (
       <div data-sample-prehide="1" className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[#3d5a4c]/25 bg-[#eaf2ee] px-2 py-1 text-xs text-[#233d32]">
         <span className="xl:hidden">{copy.format("Sample ({0})", activePlan.guests.length)}</span>
         <span className="hidden xl:inline">{copy.t("Sample layout ·")} {activePlan.guests.length} {copy.t("guests")}</span>
         <button type="button" disabled={editingLocked} onClick={(e) => openQuickBulkPaste(e.currentTarget)} className="rounded-md bg-[#233d32] px-2 py-1 font-semibold text-white hover:bg-[#1a2e26] disabled:opacity-40">{copy.t("Paste List")}</button>
         <button type="button" disabled={editingLocked} onClick={(e) => openQuickImportCsv(e.currentTarget)} className="rounded-md border border-[#3d5a4c]/25 bg-white px-2 py-1 font-semibold hover:bg-[#faf8f4] disabled:opacity-40">{copy.t("Import CSV")}</button>
         <button type="button" disabled={editingLocked} onClick={handleQuickStartBlank} className="rounded-md border border-[#3d5a4c]/25 bg-white px-2 py-1 font-semibold hover:bg-[#faf8f4] disabled:opacity-40">{copy.t("Start Blank")}</button>
       </div>
     )}
     ```
3. **移动端原位轻量 Sample 引导条（`L3635`）**：
   - 改为 `{!userId && isSampleMode && !studioMode && (<div data-sample-prehide="1" ...>)}`，保持现网单行清爽质感，左侧使用精简 `Sample ({0})`（`示例 ({0})`），右侧为紧凑 `[Paste List]` 小胶囊 + `Import CSV` + `Start Blank` 轻量文字链（390px EN/ZH 单行零折行、零裁切）。
   - 不改动下方的移动端冲突条（`L3642`），保持 `ux-wave1.test.ts:68-71` 零风险。
4. **桌面 `Live Status Strip`（`L3566`）**：
   - 保留既有测试依赖的连续 class，追加 `min-h-8`（`className="max-sm:hidden mt-1 flex min-h-8 items-center gap-1.5 overflow-x-auto py-0 text-[11px] whitespace-nowrap [&>*]:shrink-0"`）。
5. **`Export & Print` 按钮（`L3555`）**：
   - **完全保持原样不动**。
6. **导入竞态全链路保护 + 焦点 + 埋点**：
   - 新增 `bulkOpenRef`、`csvPreviewOpenRef`、`csvImportSeqRef`、`csvImportInFlightRef`（`{ token, phase: "picking" | "reading", rev, workspaceKey }`）与按 token 归属清理函数 `clearCsvInFlight(token)`；
   - 统一挂载在共享 `<input ref={csvInputRef} onClick={...} onCancel={...} onChange={...} />`（不改受正则测试保护的 `<details ref={importMenuRef}>` 内部 JSX），实现 `picking → reading → preview` 零空窗；
   - 在 `hydrateCloud()` 的 `untouched()` 条件追加 `!bulkOpenRef.current && !csvImportInFlightRef.current && !csvPreviewOpenRef.current`；
   - 快捷入口统一前置守卫 `editingLocked || session.current.switching || session.current.signingOut`；
   - `handleQuickStartBlank()` 调用 `startBlank()`（复用既有 `start_blank` 埋点），展开折叠侧栏并将焦点移至 `addGuestInputRef.current?.focus()`；
   - `openQuickBulkPaste` / `openQuickImportCsv` 在 `!userId && isSampleMode && !sharedPreviewRef.current` 时上报 `trackEvent("planner_action", { action_type: "starter_paste_list" | "starter_import_csv", preset_id: activePlan.presetId })`。

### 2.6 `src/lib/i18n/planner.ts` — 极简双语补全

仅新增 2 条精确键值（严格满足 `PlannerCopyKey = keyof typeof zh`）：
- `"Paste List": "粘贴名单"`
- `"Sample ({0})": "示例 ({0})"`

---

## 3. 逐文件改动白名单（共 8 个文件）

1. `src/app/globals.css`
2. `src/components/HtmlShell.tsx`
3. `src/components/SeatingLandingPage.tsx`
4. `src/components/AuthProvider.tsx`
5. `src/components/Navbar.tsx`
6. `src/components/SeatingPlanner.tsx`
7. `src/lib/i18n/planner.ts`
8. `tests/wave2-onboarding-cls.test.ts`（新建）
