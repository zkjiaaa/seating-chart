# Seating Chart Maker — Wave 2 首屏激活与 CLS 治理需求文档（v3 · 零新增横条 Calm Studio 版）

- **日期**：2026-12-31
- **项目**：`/Users/zkkkk/出海项目/seating-chart`（`https://seating.215lab.com`）
- **基线提交**：`main` @ `edb9a59992b85bece7973b6c5316ac2808d5c0cd`
- **视觉与产品原则（用户已拍板）**：
  - **零新增横条**：绝不为了防 CLS 而新增永久占高的全宽工具条；回访老用户与已登录用户必须保持与现网 `Calm Studio` 完全一致的清爽界面和 100% 画布高度。
  - **保持 `Export & Print` 纯净**：不改动现网右上角纯黑 `Export & Print` 按钮，不塞入内部小胶囊（页面左上角绿标已有 `Free Core Exports`）。
  - **GA4 关键事件清理已完成**：`export_studio_open` 已取消标记，仅保留 `export_complete`。
- **用户视角体验闭环（v3.1 新增 4 项，零新增页面横条）**：
  1. 左栏 0 宾客空状态：当 `activePlan.guests.length === 0`（如刚点 `Start Blank` 或 `+ New Blank`）时，用原位空状态（`No guests yet` + `[Paste Guest List]` + `[Import CSV]`）替代错误的 `"No guests match this filter."`；
  2. 示例态手敲第 1 个真宾客时：Toast 提供一键 **`Clear sample`** 按钮（只清原 30 个示例假人、保留用户新加真宾客，并支持 Undo）；
  3. 批量粘贴弹窗消歧 + 导完一键排座：示例态复选框明确写 `Replace {0} sample guests`，勾选替换时提交按钮写 `Replace with {0} Guests`；导完 Toast 带一键 **`Auto-Seat`** 按钮（基于最新 `activePlanRef.current` 排座并切回移动端 `Floor Plan`）；
  4. 刚登录但云端 0 张表的新用户：保留示例引导（`showSampleGuide = isSampleMode && (!userId || (cloudHydrationDone && cloudPlans.length === 0))`）。

---

## 1. 目标（Goals）

1. **原位升级新访客示例引导（Desktop + Mobile，零多余横条）**：
   - **桌面端（`sm+`）**：就在现有副标题下方的 1 行操作区（`SeatingPlanner.tsx#L3402`，原本就常驻 `Saved locally` / `My Charts`）内，当且仅当 `!userId && isSampleMode` 时显示现有 `#eaf2ee` 胶囊，在 `Import CSV` 与 `Start Blank` 旁原位增加 **`Paste List`**（深绿微高亮按钮）。回访或已登录用户不显示该胶囊，零视觉增量。
   - **移动端（`< sm`）**：当且仅当 `!userId && isSampleMode && !studioMode` 时保留现网单行轻量文字链风格（左侧 `Sample (30)`，右侧紧凑 `[Paste List]` 小胶囊 + `Import CSV` + `Start Blank` 轻量文字链），390px EN/ZH 单行零裁切；回访或已登录用户首帧即隐藏、不占一像素画布高度。
   - **云端异步水合防竞态 + 焦点 + 埋点**：
     - 共享 `<input ref={csvInputRef} />` 按单调 `token` + 原生 `onCancel` 实现 `picking → reading → preview` 零空窗防劫持；`hydrateCloud()` 的 `untouched()` 在用户打开 Bulk Paste 或正在选/读/预览 CSV 时不得静默覆盖工作区；
     - `Start Blank` 完成后自动将焦点移至可见的宾客名称输入框（桌面端若侧栏折叠先自动展开）；
     - 仅在 `!userId && isSampleMode && !sharedPreview` 触发示例引导点击时，沿用现有 `trackEvent("planner_action", { action_type, preset_id })` 上报 `starter_paste_list`、`starter_import_csv`（`Start Blank` 复用既有 `start_blank` 提交埋点不重复上报）。
2. **从源头根治水合期 CLS（实测 `< 0.05`，目标 `0.00`）**：
   - **首帧同步预判脚本（消除回访/登录用户首帧闪现与回弹）**：在 `SeatingLandingPage.tsx` 的 `<SeatingPlanner>` 之前插入极简同步内联脚本，在首帧绘制前读取 `window.location.hash`（`#plan=`/`#f=`）、本 preset 的 `localStorage` 草稿以及云端登录态提示（`seating215lab:has-cloud-session` / `seating215lab:v1:active-cloud:*`）；若判定非新访客示例态，同步在 `<html>` 上设置 `data-seating-hide-sample="1"`，由 CSS 在首帧即隐藏 `[data-sample-prehide]`，水合稳定后再由 React 移除该属性交回控制权。
   - **桌面端副标题下行单行定高 + 互斥渲染**：该行加 `min-h-9`（`36px`），且 `Sample` 胶囊仅在 `!userId && isSampleMode` 渲染，彻底杜绝 `My Charts` 与 `Sample` 同行折成 2 行（`+38px`）再回弹（`-40px`）。
   - **`Navbar` 账户三态统一 `h-10`**：消除 `Sign in` 占位（`38px`）与已登录 `<summary>`（`44px`）之间的内部高度跳动。
   - **桌面 `Live Status Strip` 定高 `min-h-8`**：匹配 `Auto-Fix` 按钮的 `h-8`（`32px`），冲突出现/消失时不撑高状态条。
3. **双语完整支持（`en` / `zh`）与既有 404 条测试全绿**。

---

## 2. 非目标（Non-Goals）

- 不修改 `Export & Print` 主按钮文案或样式；
- 不新增任何常驻横条或改动 `ExportStudioModal` 定价与 PDF/CSV 算法；
- 不改动 `globals.css` 中的 `@media print` 契约与现有语义配色 token；
- 显式模式切换（`studioMode`、`sharedPreview` 横幅）与异常横幅（`loadFailed`、`paused`、`storageWarning`）不属于常规加载 CLS 范围。

---

## 3. 验收标准（Acceptance Criteria）

1. **视觉克制与原位体验**：
   - 新访客（Desktop 1280px & Mobile 390px，EN & ZH）：首屏在原位可见 `Paste List`、`Import CSV`、`Start Blank`，点击 `Paste List` 打开 Bulk Paste 弹窗且默认勾选替换示例；390px EN/ZH 单行无裁切、无水平溢出；
   - 回访本地草稿 / 已登录用户：页面视觉与现网 `Calm Studio` 100% 一致，零新增横条、`Export & Print` 按钮保持纯净。
2. **CLS 实测门禁**：
   - 分别实测「首次匿名访问」「本地草稿回访」「已登录云端方案（延迟认证/加载）」的 Desktop 1280×900 与 Mobile 390×844，`PerformanceObserver({ type: "layout-shift", buffered: true })`（排除 `hadRecentInput`）累计 `CLS < 0.05`（目标 `<= 0.01`）。
3. **竞态与工程门禁**：
   - 延迟云端加载期间打开 Bulk Paste 或正在选择/读取 CSV，弹窗不被静默关闭、旧选择不串入新工作区；
   - `pnpm test`（404 既有 + Wave 2 新增用例）、`npx tsc --noEmit`、`pnpm run lint`、`pnpm run build` 全绿。
