import { test, expect } from "../fixtures/planner.fixture";
import { makeValidPngBuffer } from "../utils/test-data";

test.describe("07. Canvas, Room Dimensions, History & Local Persistence", () => {
  test("T61: Room & Grid edits room dimensions, unit (ft/m), and room shape presets", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    const roomMenu = await plannerPage.openRoomGridMenu();

    await roomMenu.getByLabel("Room width").fill("70");
    await roomMenu.getByLabel("Room width").press("Enter");
    await expect(plannerPage.toast()).toContainText("Room updated to 70×32 ft.");

    await roomMenu.getByLabel("Room dimension unit").selectOption("m");
    await expect(roomMenu.getByLabel("Room dimension unit")).toHaveValue("m");

    const wideBtn = roomMenu.getByRole("button", { name: "Wide", exact: true });
    await wideBtn.click();
    await expect(wideBtn).toHaveAttribute("aria-pressed", "true");
    await expect(roomMenu.getByLabel("Room width")).toHaveValue("30");
    await expect(roomMenu.getByLabel("Room depth")).toHaveValue("12");
  });

  test("T62: Layout menu arranges tables in Grid, Staggered, and U-Shape patterns", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    for (const pattern of ["Grid", "Staggered", "U-Shape"] as const) {
      await page.getByRole("button", { name: /^Layout/ }).click();
      await page.getByRole("button", { name: pattern, exact: true }).filter({ visible: true }).click();
      await expect(plannerPage.toast()).toContainText("Aligned tables cleanly across the room.");
    }
  });

  test("T63: Color by (Group/Meal/Needs) updates canvas legend and Names/Snap toggle state", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    const namesBtn = page.getByRole("button", { name: "Names", exact: true }).filter({ visible: true });
    await expect(namesBtn).toHaveAttribute("aria-pressed", "true");
    await namesBtn.click();
    await expect(namesBtn).toHaveAttribute("aria-pressed", "false");

    const roomMenu = await plannerPage.openRoomGridMenu();
    const snapBtn = roomMenu.getByRole("button", { name: /Snap/ });
    await expect(snapBtn).toHaveAttribute("aria-pressed", "true");
    await snapBtn.click();
    await expect(snapBtn).toHaveAttribute("aria-pressed", "false");

    await roomMenu.getByLabel("Color by").selectOption("entree");
    await expect(page.getByText("Beef", { exact: true }).last()).toBeVisible();
    await roomMenu.getByLabel("Color by").selectOption("needs");
    await expect(page.getByText("Gluten-Free", { exact: true }).last()).toBeVisible();
  });

  test("T64: Uploading a valid PNG venue floorplan enables overlay controls and rejects invalid files", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    const roomMenu = await plannerPage.openRoomGridMenu();

    // Invalid file type rejected
    const badChooserPromise = page.waitForEvent("filechooser");
    await roomMenu.getByRole("button", { name: "Upload Floorplan" }).click();
    const badChooser = await badChooserPromise;
    await badChooser.setFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not an image"),
    });
    await expect(plannerPage.toast()).toContainText("Choose a PNG, JPG, or WebP floorplan");

    // Valid PNG loads overlay controls
    const okChooserPromise = page.waitForEvent("filechooser");
    await roomMenu.getByRole("button", { name: "Upload Floorplan" }).click();
    const okChooser = await okChooserPromise;
    await okChooser.setFiles({
      name: "ballroom-plan.png",
      mimeType: "image/png",
      buffer: makeValidPngBuffer(),
    });

    await expect(roomMenu.getByText("ballroom-plan.png")).toBeVisible();
    await expect(roomMenu.getByRole("button", { name: "Hide", exact: true })).toBeVisible();
    await roomMenu.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(roomMenu.getByRole("button", { name: "Upload Floorplan" })).toBeVisible();
  });

  test("T65: Canvas zoom toolbar buttons and keyboard shortcuts update zoom percentage", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    const resetZoomBtn = page.getByTitle("Reset zoom to 100% (0)");
    await resetZoomBtn.click();
    await expect(resetZoomBtn).toHaveText("100%");

    await page.getByRole("button", { name: "Zoom in" }).click();
    const zoomedIn = await resetZoomBtn.textContent();
    expect(Number.parseInt(zoomedIn || "0", 10)).toBeGreaterThan(100);

    await page.getByRole("button", { name: "Zoom out" }).click();
    await expect(resetZoomBtn).toHaveText("100%");

    await page.getByRole("button", { name: "Fit", exact: true }).click();
    await expect(page.getByRole("button", { name: "Fit", exact: true })).toHaveAttribute("aria-pressed", "true");
  });

  test("T66: Full Screen button and Escape toggle Studio Mode and ?studio=1 URL query", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    await plannerPage.fullScreenButton.click();
    await expect(page).toHaveURL(/\?studio=1/);
    await expect(page.getByRole("button", { name: "Exit Full Screen" }).filter({ visible: true })).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/\?studio=1/);
    await expect(page.getByRole("button", { name: "Full Screen", exact: true }).filter({ visible: true })).toBeVisible();
  });

  test("T67: Double-clicking a canvas table supports inline rename with Enter and cancel with Escape", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    const table5 = page.locator('[data-canvas-kind="table"][aria-label="Table 5"]');
    await table5.dblclick();
    const inlineInput = page.getByLabel("Table Name");
    await expect(inlineInput).toBeVisible();
    await inlineInput.fill("Cancelled Name");
    await inlineInput.press("Escape");
    await expect(page.locator('[data-canvas-kind="table"][aria-label="Table 5"]')).toBeVisible();

    await table5.dblclick();
    await expect(inlineInput).toBeVisible();
    await inlineInput.fill("Garden Gazebo");
    await inlineInput.press("Enter");
    await expect(page.locator('[data-canvas-kind="table"][aria-label="Garden Gazebo"]')).toBeVisible();
  });

  test("T68: Arrow key nudges selected canvas table and Undo/Redo step through edits", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");

    const table5 = page.locator('[data-canvas-kind="table"][aria-label="Table 5"]');
    const beforeLeft = await table5.evaluate((el) => parseFloat(getComputedStyle(el).left));

    await table5.click();
    await table5.focus();
    await page.keyboard.press("ArrowRight");

    await expect
      .poll(async () => table5.evaluate((el) => parseFloat(getComputedStyle(el).left)))
      .toBeGreaterThan(beforeLeft);

    await expect(plannerPage.undoButton).toBeEnabled();
    await plannerPage.undoButton.click();
    await expect
      .poll(async () => table5.evaluate((el) => parseFloat(getComputedStyle(el).left)))
      .toBe(beforeLeft);

    await expect(plannerPage.redoButton).toBeEnabled();
    await plannerPage.redoButton.click();
    await expect
      .poll(async () => table5.evaluate((el) => parseFloat(getComputedStyle(el).left)))
      .toBeGreaterThan(beforeLeft);
  });

  test("T69: Edits persist in localStorage and survive a full page reload", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.eventTitleInput.fill("Persistent Reception");
    await plannerPage.eventSubtitleInput.fill("July 4, 2027 · Lakehouse");
    await plannerPage.addGuest("Saved Reload Guest");

    await page.reload();
    await plannerPage.waitForReady();

    await expect(plannerPage.eventTitleInput).toHaveValue("Persistent Reception");
    await expect(plannerPage.eventSubtitleInput).toHaveValue("July 4, 2027 · Lakehouse");
    await expect(page.getByRole("button", { name: "Saved Reload Guest", exact: true })).toBeVisible();
  });

  test("T70: Reset to Starter Sample confirms and restores the default starter plan", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.eventTitleInput.fill("Draft To Discard");

    await plannerPage.openMoreMenu();
    await page.getByRole("button", { name: "Reset to Starter Sample" }).click();
    await plannerPage.confirmAction("Reset chart");

    await expect(plannerPage.eventTitleInput).toHaveValue("Hannah & Daniel's Reception");
    await expect(page.getByText("Seated: 24 / 30")).toBeVisible();
  });
});
