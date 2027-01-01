import { test, expect } from "../fixtures/planner.fixture";

test.describe("04. Filtering, Sidebar Views & Batch Operations", () => {
  test("T31: Filter guests searches by name, household, meal, and allergy", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    await plannerPage.filterGuestsInput.fill("Nora Alvarez");
    await expect(page.getByRole("button", { name: "Nora Alvarez", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Hannah Miller", exact: true })).toHaveCount(0);

    await plannerPage.filterGuestsInput.fill("O'Connor Family");
    await expect(page.getByRole("button", { name: "Grace O'Connor", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Leo Miller", exact: true })).toBeVisible();

    await plannerPage.filterGuestsInput.fill("Nut Allergy");
    await expect(page.getByRole("button", { name: "Nora Alvarez", exact: true })).toBeVisible();

    await plannerPage.filterGuestsInput.fill("NoSuchGuestXYZ");
    await expect(page.getByText("No guests match this filter.")).toBeVisible();
  });

  test("T32: Pressing / keyboard shortcut focuses the guest search input", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await page.locator("h1").click();
    await page.keyboard.press("/");
    await expect(plannerPage.filterGuestsInput).toBeFocused();
  });

  test("T33: Guest filter pills (All, Unseated, Seated, Dietary) filter directory accurately", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    await plannerPage.selectGuestFilter(/^Unseated \(6\)$/);
    await expect(page.getByRole("button", { name: "Devon Price", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Hannah Miller", exact: true })).toHaveCount(0);

    await plannerPage.selectGuestFilter(/^Seated \(24\)$/);
    await expect(page.getByRole("button", { name: "Hannah Miller", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Devon Price", exact: true })).toHaveCount(0);

    await plannerPage.selectGuestFilter(/^Dietary \(/);
    await expect(page.getByRole("button", { name: "Nora Alvarez", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Hannah Miller", exact: true })).toHaveCount(0);

    await plannerPage.selectGuestFilter(/^All$/);
    await expect(page.getByRole("button", { name: "Hannah Miller", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Devon Price", exact: true })).toBeVisible();
  });

  test("T34: Households sidebar view groups families with seated ratios and lists solo guests", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.switchSidebarView("Households");

    await expect(page.locator("strong", { hasText: "Miller-Carter" })).toBeVisible();
    await expect(page.locator("strong", { hasText: "O'Connor Family" })).toBeVisible();
    await expect(page.locator("strong", { hasText: "Price-Chen" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Individual Guests \(/ })).toBeVisible();
  });

  test("T35: Groups sidebar view organizes guests into collapsible group summaries", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.switchSidebarView("Groups");

    await expect(page.locator("summary", { hasText: "Wedding Party" })).toContainText("6/6");
    await expect(page.locator("summary", { hasText: "Bride Family" })).toContainText("6/6");
    await expect(page.locator("summary", { hasText: "College Friends" })).toContainText("4/6");
  });

  test("T36: Collapsing and expanding the left guest sidebar toggles compact unseated rail", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    await page.getByTitle("Collapse guest list ([)").click();
    await expect(page.getByTitle("Expand guest list ([)")).toBeVisible();
    await expect(plannerPage.filterGuestsInput).toBeHidden();

    await page.getByTitle("Expand guest list ([)").click();
    await expect(plannerPage.filterGuestsInput).toBeVisible();
  });

  test("T37: Batch Select filtered updates meal choice for multiple selected guests", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.selectGuestFilter(/^Unseated \(6\)$/);

    const menu = await plannerPage.openBatchRulesMenu();
    await menu.getByRole("button", { name: "Select", exact: true }).click();
    await menu.getByRole("button", { name: /^Select filtered \(6\)$/ }).click();

    await expect(page.getByText("6 selected")).toBeVisible();
    await page.getByLabel("Batch set meal").selectOption("vegetarian");
    await expect(plannerPage.toast()).toContainText("6 guests updated");
  });

  test("T38: Batch Group input and Apply updates group label across selected guests", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Batch Alpha");
    await plannerPage.addGuest("Batch Beta");

    const menu = await plannerPage.openBatchRulesMenu();
    await menu.getByRole("button", { name: "Select", exact: true }).click();
    await menu.getByRole("button", { name: /^Select filtered \(2\)$/ }).click();

    await page.getByLabel("Batch group").fill("VIP Alumni");
    await page.getByRole("button", { name: "Apply", exact: true }).click();

    await expect(page.getByText("VIP Alumni")).toHaveCount(2);
  });

  test("T39: Batch Seat at assigns selected guests to a table and Batch Unseat removes them", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Seat Batch One");
    await plannerPage.addGuest("Seat Batch Two");

    const menu = await plannerPage.openBatchRulesMenu();
    await menu.getByRole("button", { name: "Select", exact: true }).click();
    await menu.getByRole("button", { name: /^Select filtered \(2\)$/ }).click();

    await page.getByLabel("Batch assign selected guests to table").selectOption("t-5");
    await expect(page.getByText("Seated: 2 / 2")).toBeVisible();

    await page.getByRole("button", { name: "Unseat", exact: true }).click();
    await expect(page.getByText("Seated: 0 / 2")).toBeVisible();
  });

  test("T40: Batch Delete prompts confirmation and deletes all selected guests", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Delete Me 1");
    await plannerPage.addGuest("Delete Me 2");

    const menu = await plannerPage.openBatchRulesMenu();
    await menu.getByRole("button", { name: "Select", exact: true }).click();
    await menu.getByRole("button", { name: /^Select filtered \(2\)$/ }).click();

    await page.getByRole("button", { name: "Delete", exact: true }).click();
    const dialog = plannerPage.confirmDialog();
    await expect(dialog).toContainText("Remove 2 selected guests?");
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();

    await expect(page.getByText("No guests yet")).toBeVisible();
  });
});
