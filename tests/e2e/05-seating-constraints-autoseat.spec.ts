import { test, expect } from "../fixtures/planner.fixture";

test.describe("05. Seating Constraints, Households, Locks, Auto-Seat & Shuffle", () => {
  test("T41: Seating one couple member with Move households together seats both members together", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.selectGuestFilter(/^Unseated \(6\)$/);

    await page.getByLabel("Seat Elena Rossi at table").selectOption("t-5");

    await expect(plannerPage.toast()).toContainText("Moved 2 guests together.");
    await expect(page.getByText("Seated: 26 / 30")).toBeVisible();
  });

  test("T42: Disabling Move households together seats only the selected household member", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    const menu = await plannerPage.openBatchRulesMenu();
    await menu.getByLabel("Move households together").uncheck();

    await plannerPage.selectGuestFilter(/^Unseated \(6\)$/);
    await page.getByLabel("Seat Elena Rossi at table").selectOption("t-5");

    await expect(page.getByText("Seated: 25 / 30")).toBeVisible();
    await expect(page.getByRole("button", { name: "Mateo Silva", exact: true })).toBeVisible();
  });

  test("T43: Splitting a household across two tables shows split household alert and filter", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    const menu = await plannerPage.openBatchRulesMenu();
    await menu.getByLabel("Move households together").uncheck();

    await plannerPage.selectGuestFilter(/^Unseated \(6\)$/);
    await page.getByLabel("Seat Elena Rossi at table").selectOption("t-5");
    await page.getByLabel("Seat Mateo Silva at table").selectOption("t-6");

    await expect(page.getByRole("button", { name: /1 split household/i })).toBeVisible();
    await expect(plannerPage.guestFilterGroup.getByRole("button", { name: /^Split \(2\)$/ })).toBeVisible();
  });

  test("T44: Seating Keep-Apart guests at the same table raises keep-apart conflict alert", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    const menu = await plannerPage.openBatchRulesMenu();
    await menu.getByLabel("Move households together").uncheck();

    // Marcus Vance sits at Table 3 (t-3) and has Keep-Apart with Devon Price
    await plannerPage.selectGuestFilter(/^Unseated \(6\)$/);
    await page.getByLabel("Seat Devon Price at table").selectOption("t-3");

    await expect(page.getByRole("button", { name: /1 keep-apart conflict/i })).toBeVisible();
    await expect(plannerPage.guestFilterGroup.getByRole("button", { name: /^Conflicts \(2\)$/ })).toBeVisible();
  });

  test("T45: Auto-Fix resolves Keep-Apart conflicts and reunites split households", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    const menu = await plannerPage.openBatchRulesMenu();
    await menu.getByLabel("Move households together").uncheck();

    await plannerPage.selectGuestFilter(/^Unseated \(6\)$/);
    await page.getByLabel("Seat Devon Price at table").selectOption("t-3");
    await expect(page.getByRole("button", { name: /1 keep-apart conflict/i })).toBeVisible();

    await page.getByRole("button", { name: "Auto-Fix" }).filter({ visible: true }).first().click();

    await expect(page.getByText("0 conflicts")).toBeVisible();
    await expect(plannerPage.toast()).toContainText("Conflicts resolved: 1");
  });

  test("T46: Auto-Seat places all 6 unseated starter guests with zero conflicts", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.autoSeatButton.click();

    await expect(page.getByText("Seated: 30 / 30")).toBeVisible();
    await expect(plannerPage.autoSeatButton).toHaveText("Auto-Seat (0)");
    await expect(page.getByText("0 conflicts")).toBeVisible();
  });

  test("T47: Auto-Seat automatically creates additional tables when seats are insufficient", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    // Delete all tables except Sweetheart & Party (8 seats) by loading a 1-table chart with 12 unseated guests
    await plannerPage.openBulkPaste();
    const dialog = plannerPage.bulkPasteDialog();
    const lines = Array.from({ length: 62 }, (_, i) => `Guest Auto ${i + 1}, Friends`).join("\n");
    await dialog.locator("textarea").fill(lines);
    await dialog.getByRole("button", { name: /Guests/ }).click();

    // Starter has 56 total seats across 7 tables; 62 guests require at least 1 additional table
    await plannerPage.autoSeatButton.click();
    await expect(page.getByText("Seated: 62 / 62")).toBeVisible();
    const tableCount = await plannerPage.tableNodes.count();
    expect(tableCount).toBeGreaterThan(7);
  });

  test("T48: Locked guests cannot be unseated and remain pinned during Shuffle Unlocked Seats", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    // Hannah Miller is locked at Sweetheart & Party #1
    await expect(page.getByRole("button", { name: "Unseat Hannah Miller" })).toBeDisabled();

    await plannerPage.openMoreMenu();
    await page.getByRole("button", { name: "Shuffle Unlocked Seats" }).click();
    await plannerPage.confirmAction("Shuffle unlocked seats");

    await expect(plannerPage.toast()).toContainText("locked stayed put");
    await plannerPage.filterGuestsInput.fill("Hannah Miller");
    await expect(page.getByRole("button", { name: /Sweetheart & Party · #1/ })).toBeVisible();
  });

  test("T49: Quick-seating an unseated guest from Table Inspector assigns them to that table", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.selectCanvasTable("Table 5");

    const quickSelect = page.getByLabel("Quick seat an unseated guest at Table 5").filter({ visible: true });
    await quickSelect.selectOption("g-27"); // Liam Gallagher

    await expect(page.getByText("Seated: 25 / 30")).toBeVisible();
    await plannerPage.filterGuestsInput.fill("Liam Gallagher");
    await expect(page.getByRole("button", { name: /Table 5 · #1/ })).toBeVisible();
  });

  test("T50: Moving an already-seated guest via their table badge updates occupancy cleanly", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    const menu = await plannerPage.openBatchRulesMenu();
    await menu.getByLabel("Move households together").uncheck();

    await plannerPage.filterGuestsInput.fill("Priya Nair");
    await page.getByRole("button", { name: /Table 4 · #1/ }).click();
    await page.getByLabel("Move Priya Nair to table").selectOption("t-6");

    await expect(page.getByRole("button", { name: /Table 6 · #1/ })).toBeVisible();
  });
});
