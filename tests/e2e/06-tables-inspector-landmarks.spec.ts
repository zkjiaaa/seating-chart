import { test, expect } from "../fixtures/planner.fixture";

test.describe("06. Tables, Inspector, Batch Rename & Room Landmarks", () => {
  test("T51: + Table menu adds all 4 table shapes (Round, Banquet, Head, Classroom Pod)", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await expect(plannerPage.tableNodes).toHaveCount(7);

    const shapes = ["Round (8)", "Banquet (10)", "Head Table (6)", "Classroom Pod (4)"];
    for (let i = 0; i < shapes.length; i++) {
      await plannerPage.openAddTableMenu();
      await page.getByRole("button", { name: shapes[i], exact: true }).click();
      await expect(plannerPage.tableNodes).toHaveCount(8 + i);
    }
  });

  test("T52: + Table Batch Add form creates 3 custom tables at once", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.openAddTableMenu();

    const form = page.locator("form", { hasText: "Batch Add" });
    await form.locator('input[type="number"]').first().fill("3");
    await form.locator('select[name="shape"]').selectOption("rectangle");
    await form.locator('input[name="capacity"]').fill("12");
    await form.getByRole("button", { name: "Add 3 Tables" }).click();

    await expect(plannerPage.tableNodes).toHaveCount(10);
    await expect(plannerPage.toast()).toContainText("Added 3 tables.");
  });

  test("T53: Table Inspector edits table name, shape, rental size spec, and orientation", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.selectCanvasTable("Table 5");

    await plannerPage.selectedTableNameInput().fill("Rosewood Table");
    await plannerPage.tableShapeSelect().selectOption("rectangle");
    await plannerPage.tableSizeSelect().selectOption("8ft Banquet");

    const rotateBtn = page.getByRole("button", { name: "Rotate table orientation" }).filter({ visible: true });
    await expect(rotateBtn).toContainText("Horizontal");
    await rotateBtn.click();
    await expect(rotateBtn).toContainText("Vertical");

    await expect(page.locator('[data-canvas-kind="table"][aria-label="Rosewood Table"]')).toBeVisible();
  });

  test("T54: Increasing table capacity adds slots and shrinking below seated count prompts confirmation", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.selectCanvasTable("Table 1"); // 6 seated out of 8

    await plannerPage.increaseSeatsButton().click();
    await expect(plannerPage.tableCapacityInput()).toHaveValue("9");
    await expect(page.getByText("#9 Open").filter({ visible: true })).toBeVisible();

    await plannerPage.tableCapacityInput().fill("4");
    await plannerPage.tableCapacityInput().press("Enter");

    const confirm = plannerPage.confirmDialog();
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText("Shrink Table 1 to 4 seats?");
    await confirm.getByRole("button", { name: "Set to 4 seats" }).click();

    await expect(plannerPage.tableCapacityInput()).toHaveValue("4");
    await expect(page.getByText("Seated: 22 / 30")).toBeVisible();
  });

  test("T55: Duplicate button in Table Inspector clones the selected table", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.selectCanvasTable("Table 6");

    await page.getByRole("button", { name: "Duplicate", exact: true }).filter({ visible: true }).first().click();
    await expect(plannerPage.tableNodes).toHaveCount(8);
  });

  test("T56: Lock All / Unlock All and Swap seats with another table work in Table Inspector", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.selectCanvasTable("Table 4"); // 3 unlocked guests

    const lockAllBtn = page.getByRole("button", { name: "Lock All", exact: true }).filter({ visible: true }).first();
    await lockAllBtn.click();
    await expect(page.getByRole("button", { name: "Unlock All", exact: true }).filter({ visible: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Unlock All", exact: true }).filter({ visible: true }).first().click();

    const swapSelect = page.getByLabel("Swap all guests with another table").filter({ visible: true });
    await swapSelect.selectOption("t-6");
    await expect(plannerPage.toast()).toContainText("Swapped all seats between Table 4 and Table 6.");
  });

  test("T57: Empty Table and Delete Table safely return seated guests to Unseated", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.selectCanvasTable("Table 4"); // 3 unlocked guests

    await plannerPage.emptyTableButton().click();
    await expect(page.getByText("Seated: 21 / 30")).toBeVisible();

    await plannerPage.selectCanvasTable("Table 3"); // 4 seated guests
    await plannerPage.deleteTableButton().click();
    await plannerPage.confirmAction("Remove table");

    await expect(plannerPage.tableNodes).toHaveCount(6);
    await expect(page.getByText("Seated: 17 / 30")).toBeVisible();
  });

  test("T58: Rename All Tables modal applies themed names and blocks duplicate custom names", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.openMoreMenu();
    await page.getByRole("button", { name: "Rename All Tables" }).click();

    const dialog = plannerPage.renameTablesDialog();
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: "Custom", exact: true }).click();
    await dialog.getByLabel("Custom table names").fill("Paris\nParis\nKyoto");
    await expect(dialog.getByRole("alert")).toContainText("Duplicate names detected: Paris");
    await expect(dialog.getByRole("button", { name: "Apply Names" })).toBeDisabled();

    await dialog.getByRole("button", { name: "Botanicals", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Apply Names" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Apply Names" }).click();

    await expect(dialog).toBeHidden();
    await expect(page.locator('[data-canvas-kind="table"][aria-label="Sweetheart & Party"]')).toBeVisible();
    await expect(page.locator('[data-canvas-kind="table"][aria-label="Olive"]')).toBeVisible();
  });

  test("T59: Adding a room landmark via + Area opens Area Inspector for rename, resize, rotate, and remove", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await expect(plannerPage.landmarkNodes).toHaveCount(3);

    await page.getByLabel("Add room landmark area").filter({ visible: true }).selectOption("stage");
    await expect(plannerPage.landmarkNodes).toHaveCount(4);

    await plannerPage.roomAreaLabelInput().fill("Live Jazz Stage");
    await page.getByRole("button", { name: "Increase width" }).filter({ visible: true }).click();
    await page.getByRole("button", { name: "Rotate", exact: true }).filter({ visible: true }).first().click();

    await expect(page.locator('[data-canvas-kind="landmark"][aria-label="Live Jazz Stage"]')).toBeVisible();

    await plannerPage.removeAreaButton().click();
    await expect(plannerPage.landmarkNodes).toHaveCount(3);
  });

  test("T60: Table Cards stage view displays all tables with Sparse badges and guest controls", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.switchStageToCards();

    await expect(page.locator("[data-table-card-id]")).toHaveCount(7);
    // Table 4 has 3/8 guests (< 50%) so it shows the Sparse badge
    const table4Card = page.locator('[data-table-card-id="t-4"]');
    await expect(table4Card).toContainText("3/8 · Sparse");
    await expect(table4Card).toContainText("Priya Nair");

    await table4Card.getByRole("button", { name: "Unseat Priya Nair" }).click();
    await expect(table4Card).toContainText("2/8 · Sparse");
  });
});
