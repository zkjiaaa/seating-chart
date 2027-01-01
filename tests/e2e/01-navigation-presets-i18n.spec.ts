import { test, expect } from "../fixtures/planner.fixture";

test.describe("01. Navigation, Presets & Localization (EN/ZH)", () => {
  test("T01: Home / loads Classic Wedding Rounds starter with 0 uncaught page errors", async ({ page, plannerPage }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await plannerPage.gotoPlanner("/");

    await expect(plannerPage.eventTitleInput).toHaveValue("Hannah & Daniel's Reception");
    await expect(plannerPage.tableNodes).toHaveCount(7);
    await expect(plannerPage.autoSeatButton).toHaveText("Auto-Seat (6)");
    await expect(page.getByText("Seated: 24 / 30")).toBeVisible();
    await expect(page.getByText("0 conflicts")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T02: /classroom-seating-chart-maker loads Classroom Group Pods preset", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/classroom-seating-chart-maker");

    await expect(plannerPage.eventTitleInput).toHaveValue("Room 204 · 5th Grade Pods");
    await expect(plannerPage.tableNodes).toHaveCount(6);
    await expect(page.getByText("Seated: 16 / 20")).toBeVisible();
    await expect(plannerPage.autoSeatButton).toHaveText("Auto-Seat (4)");
  });

  test("T03: /banquet-seating-chart-maker loads Gala & Banquet Ballroom preset", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/banquet-seating-chart-maker");

    await expect(plannerPage.eventTitleInput).toHaveValue("Annual Community Awards Gala");
    await expect(plannerPage.tableNodes).toHaveCount(6);
    await expect(page.getByText("Seated: 6 / 8")).toBeVisible();
    await expect(page.getByText("Open seats: 54 (6 tables)")).toBeVisible();
  });

  test("T04: Navbar Templates & Guides dropdown navigates to editorial guide pages", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await nav.locator("summary", { hasText: "Templates & Guides" }).click();
    await nav.getByRole("link", { name: /Wedding Seating Chart Ideas/i }).click();
    await expect(page).toHaveURL(/\/wedding-seating-chart-ideas\/?$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await nav.locator("summary", { hasText: "Templates & Guides" }).click();
    await nav.getByRole("link", { name: /How to Organize/i }).click();
    await expect(page).toHaveURL(/\/how-to-organize-a-wedding-seating-chart\/?$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("T05: Navbar Pricing link renders Free vs $9 Print-Ready Pass comparison and FAQs", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Pricing" }).click();
    await expect(page).toHaveURL(/\/pricing\/?$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Print-Ready Pass");
    await expect(page.getByRole("heading", { name: "Free Forever" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Print-Ready Pass", exact: true })).toBeVisible();
    await expect(page.getByText("$0", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Pricing questions, answered honestly" })).toBeVisible();

    await page.getByRole("link", { name: "Back to Seating Chart Maker" }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test("T06: Terms (with 14-day refunds) and Privacy compliance routes render cleanly", async ({ page }) => {
    await page.goto("/terms");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("#refunds")).toBeVisible();

    await page.goto("/privacy");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("T07: Language switch toggles between EN / and ZH /zh with localized starter", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "中文" }).click();
    await expect(page).toHaveURL(/\/zh\/?$/);
    await plannerPage.waitForReady();
    await expect(page.getByLabel("活动标题")).toHaveValue("林晚 & 周远 婚宴");
    await expect(page.getByRole("button", { name: "导出与打印" })).toBeVisible();

    await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "EN" }).click();
    await expect(page).toHaveURL(/\/$/);
    await plannerPage.waitForReady();
    await expect(plannerPage.eventTitleInput).toHaveValue("Hannah & Daniel's Reception");
  });

  test("T08: Localized Chinese secondary routes render Chinese headings", async ({ page }) => {
    const routes = [
      "/zh/pricing",
      "/zh/classroom-seating-chart-maker",
      "/zh/banquet-seating-chart-maker",
      "/zh/terms",
      "/zh/privacy",
    ];
    for (const route of routes) {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("lang", /^zh/i);
    }
  });

  test("T09: Switching preset on unedited starter immediately loads Long Banquet Tables", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.openMoreMenu();
    await page.getByLabel("Switch seating preset").selectOption("wedding-banquet");

    await expect(plannerPage.eventTitleInput).toHaveValue("Vineyard Long-Table Dinner");
    await expect(plannerPage.tableNodes).toHaveCount(4);
    await expect(page.getByText("Seated: 9 / 12")).toBeVisible();
  });

  test("T10: Switching preset after edits confirms and keeps custom guests in layout-only mode", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Zoe Custom Guest");
    await expect(page.getByRole("button", { name: "Zoe Custom Guest", exact: true })).toBeVisible();

    await plannerPage.openMoreMenu();
    await page.getByLabel("Switch seating preset").selectOption("wedding-u-shape");

    const dialog = plannerPage.confirmDialog();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Switch to "Courtyard U-Shape"?');
    await dialog.getByRole("button", { name: "Apply table layout only (keep my guests)" }).click();

    await expect(plannerPage.tableNodes).toHaveCount(3);
    await expect(page.getByRole("button", { name: "Zoe Custom Guest", exact: true })).toBeVisible();
  });
});
