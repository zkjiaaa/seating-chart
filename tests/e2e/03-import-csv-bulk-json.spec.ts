import fs from "node:fs";
import { test, expect } from "../fixtures/planner.fixture";
import {
  HEADERLESS_CSV,
  KNOT_SAMPLE_CSV,
  LARGE_ATTENDING_CSV,
  makeSamplePlanJson,
} from "../utils/test-data";

test.describe("03. Bulk Paste, CSV Mapping, JSON Backup & Share Hash", () => {
  test("T21: Bulk Paste parses structured lines and replaces sample guests", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.openBulkPaste();

    const dialog = plannerPage.bulkPasteDialog();
    await dialog.locator("textarea").fill([
      "Olivia Carter, Bride Family, Beef, Carter Couple",
      "Ethan Carter, Bride Family, Fish, Carter Couple",
      "Priya Patel, Friends, Vegan",
    ].join("\n"));

    await expect(dialog).toContainText("Detected 3 guests");
    await dialog.getByRole("button", { name: "Replace with 3 Guests" }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByText("Seated: 0 / 3")).toBeVisible();
    await expect(page.getByRole("button", { name: "Olivia Carter", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Priya Patel", exact: true })).toBeVisible();
  });

  test("T22: Bulk Paste with Replace unchecked appends to existing guests", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Existing Guest");

    await plannerPage.openBulkPaste();
    const dialog = plannerPage.bulkPasteDialog();
    await dialog.locator("textarea").fill("Appended One, Friends\nAppended Two, Family");
    const replaceCheckbox = dialog.getByRole("checkbox");
    if (await replaceCheckbox.isChecked()) {
      await replaceCheckbox.uncheck();
    }
    await dialog.getByRole("button", { name: "Add 2 Guests" }).click();

    await expect(page.getByText("Seated: 0 / 3")).toBeVisible();
    await expect(page.getByRole("button", { name: "Existing Guest", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Appended One", exact: true })).toBeVisible();
  });

  test("T23: Map Columns button in Bulk Paste opens CSV / Sheets Import Preview", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.openBulkPaste();

    const bulk = plannerPage.bulkPasteDialog();
    await bulk.locator("textarea").fill(KNOT_SAMPLE_CSV);
    await bulk.getByRole("button", { name: "Map Columns…" }).click();

    const preview = plannerPage.csvPreviewDialog();
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("5 attending");
    await expect(preview).toContainText("2 declined skipped");
    await preview.getByRole("button", { name: "Import 5 Guests" }).click();

    await expect(preview).toBeHidden();
    await expect(page.getByRole("button", { name: "Alice Walker", exact: true })).toBeVisible();
  });

  test("T24: Uploading a The Knot CSV auto-detects source, combines names, and skips Declined RSVPs", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.uploadCsvContent("the-knot-rsvp.csv", KNOT_SAMPLE_CSV);

    const preview = plannerPage.csvPreviewDialog();
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("5 attending");
    await expect(preview).toContainText("2 declined skipped");

    await preview.getByRole("button", { name: "Import 5 Guests" }).click();
    await expect(preview).toBeHidden();
    await expect(page.getByText("Seated: 0 / 5")).toBeVisible();
    await expect(page.getByRole("button", { name: "Alice Walker", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Charlie Declined", exact: true })).toHaveCount(0);
  });

  test("T25: CSV Import Preview Auto-add tables provisions extra tables when capacity is exceeded", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    // Start with a small 1-table chart (8 seats) then import 18 guests
    const smallPlan = makeSamplePlanJson({
      tables: [
        {
          id: "t-only",
          name: "Only Table",
          shape: "round",
          orientation: "horizontal",
          sizeLabel: '60" Round',
          capacity: 6,
          x: 300,
          y: 300,
        },
      ],
      guests: [],
    });
    await plannerPage.uploadJsonBackup("small.json", JSON.stringify(smallPlan));
    await expect(plannerPage.tableNodes).toHaveCount(1);

    await plannerPage.uploadCsvContent("large-list.csv", LARGE_ATTENDING_CSV);
    const preview = plannerPage.csvPreviewDialog();
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("18 attending");
    await preview.getByLabel("Seats per table").selectOption("6");
    await expect(preview).toContainText("Adding 2 tables (12 seats)");

    await preview.getByRole("button", { name: "Import 18 Guests" }).click();
    await expect(plannerPage.tableNodes).toHaveCount(3);
    await expect(page.getByText("Seated: 0 / 18")).toBeVisible();
  });

  test("T26: CSV Import Preview column role overrides and headerless toggle recalculate summary", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.uploadCsvContent("headerless.csv", HEADERLESS_CSV);

    const preview = plannerPage.csvPreviewDialog();
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("3 attending");

    await preview.getByLabel("Column 1 mapping").selectOption("ignore");
    await expect(preview).toContainText("0 attending");
    await expect(preview.getByRole("button", { name: "Import 0 Guests" })).toBeDisabled();

    await preview.getByLabel("Column 1 mapping").selectOption("fullName");
    await expect(preview).toContainText("3 attending");
    await preview.getByRole("button", { name: "Import 3 Guests" }).click();
    await expect(page.getByRole("button", { name: "Mina Park", exact: true })).toBeVisible();
  });

  test("T27: Save JSON Backup downloads a valid v2 seating plan JSON file", async ({ plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.eventTitleInput.fill("Exportable Wedding Plan");

    const download = await plannerPage.downloadJsonBackup();
    expect(download.suggestedFilename()).toBe("exportable-wedding-plan.json");

    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const parsed = JSON.parse(fs.readFileSync(downloadPath!, "utf-8"));
    expect(parsed.version).toBe(2);
    expect(parsed.title).toBe("Exportable Wedding Plan");
    expect(parsed.tables.length).toBe(7);
    expect(parsed.guests.length).toBe(30);
  });

  test("T28: Load JSON Backup over an edited chart confirms and restores full state", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Temporary Draft Guest");

    const backup = makeSamplePlanJson();
    await plannerPage.uploadJsonBackup("autumn-gala.json", JSON.stringify(backup));

    const confirm = plannerPage.confirmDialog();
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('Import "Autumn Gala Backup"?');
    await confirm.getByRole("button", { name: "Import backup" }).click();

    await expect(plannerPage.eventTitleInput).toHaveValue("Autumn Gala Backup");
    await expect(plannerPage.tableNodes).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Clara Oswald", exact: true })).toBeVisible();
  });

  test("T29: Uploading malformed JSON shows error toast and keeps current chart intact", async ({ plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Safe Guest");

    await plannerPage.uploadJsonBackup("broken.json", "{ not valid json");
    await expect(plannerPage.toast()).toContainText("Could not parse JSON file.");
    await expect(plannerPage.eventTitleInput).toHaveValue("My Seating Chart");
  });

  test("T30: Opening a #plan= share URL shows isolation banner and adopts draft on demand", async ({ page, context, plannerPage }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.eventTitleInput.fill("Shared Sunset Dinner");
    await plannerPage.addGuest("Shared Guest Alpha");

    await plannerPage.openMoreMenu();
    await page.getByRole("button", { name: "Copy Share Link" }).click();
    const shareUrl = await page.evaluate(() => navigator.clipboard.readText());
    expect(shareUrl).toContain("#plan=");

    // Clear local draft and open the share link in a fresh navigation
    await page.evaluate(() => localStorage.clear());
    await page.goto(shareUrl);
    await plannerPage.waitForReady();

    await expect(page.getByText("Viewing a shared seating chart (1 guests)")).toBeVisible();
    await expect(plannerPage.eventTitleInput).toHaveValue("Shared Sunset Dinner");

    await page.getByRole("button", { name: "Use as my draft" }).click();
    await expect(page.getByText("Viewing a shared seating chart")).toHaveCount(0);
    await expect(plannerPage.toast()).toContainText("Saved shared chart into your local browser draft.");
  });
});
