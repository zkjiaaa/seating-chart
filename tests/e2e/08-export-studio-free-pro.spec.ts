import fs from "node:fs";
import { test, expect } from "../fixtures/planner.fixture";

test.describe("08. Export & Print Studio (Free & Pro Flows)", () => {
  test("T71: Export & Print opens modal with live rendered canvas preview and closes via Escape", async ({ page, plannerPage, exportStudioPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.exportPrintButton.click();
    await exportStudioPage.waitForOpen();

    await expect(exportStudioPage.dialog).toContainText("Free & Clean");
    await expect
      .poll(async () =>
        exportStudioPage.previewCanvas.evaluate((c) => (c as HTMLCanvasElement).width),
      )
      .toBeGreaterThan(0);

    await page.keyboard.press("Escape");
    await expect(exportStudioPage.dialog).toBeHidden();
  });

  test("T72: Pre-Print Readiness audit flags unseated guests and shows Print-ready after Auto-Seat", async ({ plannerPage, exportStudioPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.exportPrintButton.click();
    await exportStudioPage.waitForOpen();

    const readiness = exportStudioPage.dialog.locator("details", { hasText: "Pre-Print Readiness" });
    await readiness.locator("summary").click();
    await expect(readiness).toContainText("Unseated");

    await exportStudioPage.close();
    await plannerPage.autoSeatButton.click();

    await plannerPage.exportPrintButton.click();
    await exportStudioPage.waitForOpen();
    await readiness.locator("summary").click();
    await expect(readiness).toContainText("Print-ready · All 30 guests seated, 0 conflicts");
  });

  test("T73: Entrance Seating Poster switches sort/paper options and downloads a valid Free PDF", async ({ plannerPage, exportStudioPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.exportPrintButton.click();
    await exportStudioPage.waitForOpen();

    await exportStudioPage.dialog.getByRole("button", { name: "By Table" }).click();
    await exportStudioPage.selectPaperSize(/A4 \(210×297mm\)/);

    const download = await exportStudioPage.downloadPdf();
    expect(download.suggestedFilename()).toContain("seating-poster-a4-by-table.pdf");
    const filePath = await download.path();
    const header = fs.readFileSync(filePath!).subarray(0, 5).toString("ascii");
    expect(header).toBe("%PDF-");
  });

  test("T74: Venue & Catering Roster downloads Free Catering CSV with guests, meals, and allergies", async ({ plannerPage, exportStudioPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.exportPrintButton.click();
    await exportStudioPage.waitForOpen();

    await exportStudioPage.selectDocumentType(/Venue & Catering Roster/);
    const download = await exportStudioPage.downloadCateringCsv();
    expect(download.suggestedFilename()).toContain("catering-roster.csv");

    const filePath = await download.path();
    const csv = fs.readFileSync(filePath!, "utf-8");
    expect(csv).toContain("Hannah Miller");
    expect(csv).toContain("Nora Alvarez");
    expect(csv).toContain("Nut Allergy");
  });

  test("T75: Printable Tent Place Cards toggles server cue and downloads valid Free PDF and PNG", async ({ plannerPage, exportStudioPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.exportPrintButton.click();
    await exportStudioPage.waitForOpen();

    await exportStudioPage.selectDocumentType(/Printable Tent Place Cards/);
    const cueCheckbox = exportStudioPage.dialog.getByLabel(/Show server meal & allergy code/);
    await expect(cueCheckbox).toBeChecked();
    await cueCheckbox.uncheck();
    await expect(cueCheckbox).not.toBeChecked();

    const pdfDownload = await exportStudioPage.downloadPdf();
    expect(pdfDownload.suggestedFilename()).toContain("place-cards.pdf");

    const pngDownload = await exportStudioPage.downloadPng();
    expect(pngDownload.suggestedFilename()).toContain("place-cards-page-1.png");
    const pngBytes = fs.readFileSync((await pngDownload.path())!).subarray(0, 4);
    expect([...pngBytes]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  test("T76: Place Cards scope filter handles Single table and Pick guests empty-selection guard", async ({ plannerPage, exportStudioPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.exportPrintButton.click();
    await exportStudioPage.waitForOpen();

    await exportStudioPage.selectDocumentType(/Printable Tent Place Cards/);
    await exportStudioPage.dialog.getByRole("button", { name: "Single table", exact: true }).click();
    await expect(exportStudioPage.dialog.getByLabel("Filter place cards by table")).toBeVisible();

    await exportStudioPage.dialog.getByRole("button", { name: "Pick guests", exact: true }).click();
    await expect(exportStudioPage.dialog.getByText("Select at least 1 guest to export.")).toBeVisible();
    await expect(exportStudioPage.dialog.getByRole("button", { name: /^Download Free PDF/ })).toBeDisabled();

    await exportStudioPage.dialog.getByLabel("Search seated guests").fill("Hannah Miller");
    await exportStudioPage.dialog.locator("label", { hasText: "Hannah Miller" }).getByRole("checkbox").check();
    await expect(exportStudioPage.dialog.getByRole("button", { name: /^Download Free PDF/ })).toBeEnabled();
  });

  test("T77: Selecting Pro-only formats as a free user enables Pro Preview gating and disables Page PNG", async ({ plannerPage, exportStudioPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.exportPrintButton.click();
    await exportStudioPage.waitForOpen();

    await exportStudioPage.selectDocumentType(/2D Venue Setup Floor Plan/);
    await expect(exportStudioPage.dialog).toContainText("Pro Preview");
    await expect(exportStudioPage.dialog.getByRole("button", { name: "Page PNG" })).toBeDisabled();
    await expect(exportStudioPage.dialog.getByRole("button", { name: /Continue with Google/ })).toBeVisible();

    await exportStudioPage.selectDocumentType(/5×7" Table Number Signs/);
    await expect(exportStudioPage.dialog).toContainText("Pro Preview");
  });

  test("T78: Selecting Pro stationery themes gates export and recovery link switches back to Free", async ({ plannerPage, exportStudioPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.exportPrintButton.click();
    await exportStudioPage.waitForOpen();

    await exportStudioPage.selectTheme(/Botanical Sage/);
    await expect(exportStudioPage.dialog).toContainText("Pro Preview");

    await exportStudioPage.dialog.getByRole("button", { name: "Or switch to Free US Letter Minimal PDF" }).click();
    await expect(exportStudioPage.dialog).toContainText("Free & Clean");
    await expect(exportStudioPage.dialog.getByRole("button", { name: /^Download Free PDF/ })).toBeEnabled();
  });

  test("T79: Authenticated Pro account unlocks 2D Venue Setup Floor Plan and Print-Ready PDF download", async ({ plannerPage, exportStudioPage, apiMock }) => {
    await apiMock.mockAuth({
      authenticated: true,
      hasPro: true,
      user: { id: "u-pro", email: "pro@example.com", name: "Pro Host", picture: null },
    });
    await apiMock.mockCloudPlans([]);

    await plannerPage.gotoPlanner("/");
    await plannerPage.exportPrintButton.click();
    await exportStudioPage.waitForOpen();

    await expect(exportStudioPage.dialog.getByText("Print-Ready Pass Active")).toBeVisible();
    await exportStudioPage.selectDocumentType(/2D Venue Setup Floor Plan/);
    await expect(exportStudioPage.dialog).toContainText("Print-Ready Pro");

    const download = await exportStudioPage.downloadPdf();
    expect(download.suggestedFilename()).toContain("venue-floor-plan.pdf");
    const header = fs.readFileSync((await download.path())!).subarray(0, 5).toString("ascii");
    expect(header).toBe("%PDF-");
  });

  test("T80: Authenticated Pro account downloads Complete Event Kit (.zip) bundle", async ({ plannerPage, exportStudioPage, apiMock }) => {
    await apiMock.mockAuth({
      authenticated: true,
      hasPro: true,
      user: { id: "u-pro", email: "pro@example.com", name: "Pro Host", picture: null },
    });
    await apiMock.mockCloudPlans([]);

    await plannerPage.gotoPlanner("/");
    await plannerPage.exportPrintButton.click();
    await exportStudioPage.waitForOpen();

    const download = await exportStudioPage.downloadEventKitZip();
    expect(download.suggestedFilename()).toContain("-event-kit.zip");
    const magic = fs.readFileSync((await download.path())!).subarray(0, 4);
    expect([...magic]).toEqual([0x50, 0x4b, 0x03, 0x04]); // PK\x03\x04
  });
});
