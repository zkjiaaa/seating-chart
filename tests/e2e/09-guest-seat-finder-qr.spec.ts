import fs from "node:fs";
import { test, expect } from "../fixtures/planner.fixture";

test.describe("09. Guest Seat Finder QR & /find Lookup Flow", () => {
  test("T81: QR Finder button opens Export Studio on Guest Seat Finder tab with QR SVG and link", async ({ plannerPage, exportStudioPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.qrFinderButton.click();
    await exportStudioPage.waitForOpen();

    await expect(exportStudioPage.qrFinderTab).toHaveAttribute("aria-selected", "true");
    await expect(exportStudioPage.dialog.getByRole("img", { name: "Guest Seat Finder QR code" })).toBeVisible();
    await expect(exportStudioPage.guestLinkInput()).toHaveValue(/\/find#f=/);
  });

  test("T82: Toggling Show tablemates and Show room areas regenerates the Seat Finder link token", async ({ plannerPage, exportStudioPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.qrFinderButton.click();
    await exportStudioPage.waitForOpen();

    const linkInput = exportStudioPage.guestLinkInput();
    await expect(linkInput).toHaveValue(/\/find#f=/);
    const initialUrl = await linkInput.inputValue();

    await exportStudioPage.dialog.getByLabel("Show tablemates").check();
    await expect(linkInput).not.toHaveValue(initialUrl);
    const withTablematesUrl = await linkInput.inputValue();

    await exportStudioPage.dialog.getByLabel("Show room areas on map").uncheck();
    await expect(linkInput).not.toHaveValue(withTablematesUrl);
  });

  test("T83: Download QR (SVG) and Download QR sign (PNG) download valid QR assets", async ({ page, plannerPage, exportStudioPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.qrFinderButton.click();
    await exportStudioPage.waitForOpen();
    await expect(exportStudioPage.guestLinkInput()).toHaveValue(/\/find#f=/);

    const svgPromise = page.waitForEvent("download");
    await exportStudioPage.dialog.getByRole("button", { name: "Download QR (SVG)" }).click();
    const svgDownload = await svgPromise;
    expect(svgDownload.suggestedFilename()).toBe("seat-finder.svg");
    const svgText = fs.readFileSync((await svgDownload.path())!, "utf-8");
    expect(svgText).toContain("<svg");

    const pngPromise = page.waitForEvent("download");
    await exportStudioPage.dialog.getByRole("button", { name: "Download QR sign (PNG)" }).click();
    const pngDownload = await pngPromise;
    expect(pngDownload.suggestedFilename()).toBe("find-your-seat.png");
    const pngHeader = fs.readFileSync((await pngDownload.path())!).subarray(0, 4);
    expect([...pngHeader]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  test("T84: Blank chart with 0 seated guests disables QR Finder link and shows guidance", async ({ plannerPage, exportStudioPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.qrFinderButton.click();
    await exportStudioPage.waitForOpen();

    await expect(exportStudioPage.dialog).toContainText("Seat at least one guest to create a link.");
    await expect(exportStudioPage.dialog.getByRole("button", { name: "Copy Guest Link" })).toBeDisabled();
  });

  test("T85: Opening generated /find#f= URL hides site chrome and renders search input", async ({ page, plannerPage, exportStudioPage, seatFinderPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.qrFinderButton.click();
    await exportStudioPage.waitForOpen();
    await expect(exportStudioPage.guestLinkInput()).toHaveValue(/\/find#f=/);
    const finderUrl = await exportStudioPage.guestLinkInput().inputValue();

    await seatFinderPage.openUrl(finderUrl);
    await expect(page.getByRole("heading", { level: 1, name: "Hannah & Daniel's Reception" })).toBeVisible();
    await expect(seatFinderPage.searchInput).toBeVisible();
    await expect(page.locator("body > header")).toBeHidden();
    await expect(page.locator("body > footer")).toBeHidden();
  });

  test("T86: Searching a unique guest on /find immediately displays table, seat number, and highlighted map", async ({ page, plannerPage, exportStudioPage, seatFinderPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.qrFinderButton.click();
    await exportStudioPage.waitForOpen();
    await expect(exportStudioPage.guestLinkInput()).toHaveValue(/\/find#f=/);
    const finderUrl = await exportStudioPage.guestLinkInput().inputValue();

    await seatFinderPage.openUrl(finderUrl);
    await seatFinderPage.searchGuest("Hannah Miller");

    await expect(page.getByRole("heading", { level: 2, name: "Sweetheart & Party" })).toBeVisible();
    await expect(page.getByText("Seat 1", { exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: /Your table is highlighted in green/ })).toBeVisible();
  });

  test("T87: Searching a shared surname shows multiple choices and Back to results returns to list", async ({ page, plannerPage, exportStudioPage, seatFinderPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.qrFinderButton.click();
    await exportStudioPage.waitForOpen();
    await expect(exportStudioPage.guestLinkInput()).toHaveValue(/\/find#f=/);
    const finderUrl = await exportStudioPage.guestLinkInput().inputValue();

    await seatFinderPage.openUrl(finderUrl);
    await seatFinderPage.searchGuest("Miller");

    await expect(page.getByRole("button", { name: /Hannah Miller/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Robert Miller/ })).toBeVisible();

    await page.getByRole("button", { name: /Robert Miller/ }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Table 1" })).toBeVisible();

    await page.getByRole("button", { name: "Back to results" }).click();
    await expect(page.getByRole("button", { name: /Hannah Miller/ })).toBeVisible();
  });

  test("T88: Show tablemates displays fellow table guests while omitting private allergies and notes", async ({ page, plannerPage, exportStudioPage, seatFinderPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.qrFinderButton.click();
    await exportStudioPage.waitForOpen();
    await expect(exportStudioPage.guestLinkInput()).toHaveValue(/\/find#f=/);

    await exportStudioPage.dialog.getByLabel("Show tablemates").check();
    await expect(exportStudioPage.guestLinkInput()).toHaveValue(/\/find#f=/);
    const finderUrl = await exportStudioPage.guestLinkInput().inputValue();

    await seatFinderPage.openUrl(finderUrl);
    await seatFinderPage.searchGuest("Nora Alvarez");

    await expect(page.getByRole("heading", { level: 2, name: "Table 2" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: "Seated with…" })).toBeVisible();
    await expect(page.getByText("David Carter")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Severe tree nut allergy");
  });

  test("T89: Unknown guest query and empty/invalid /find hash display friendly status messages", async ({ page, plannerPage, exportStudioPage, seatFinderPage }) => {
    await seatFinderPage.openUrl("/find");
    await expect(seatFinderPage.statusMessage).toContainText("Scan the event QR code");

    await seatFinderPage.openUrl("/find#f=invalid-corrupted-token");
    await expect(seatFinderPage.statusMessage).toContainText("This link is incomplete or invalid.");

    await plannerPage.gotoPlanner("/");
    await plannerPage.qrFinderButton.click();
    await exportStudioPage.waitForOpen();
    await expect(exportStudioPage.guestLinkInput()).toHaveValue(/\/find#f=/);
    const finderUrl = await exportStudioPage.guestLinkInput().inputValue();

    await seatFinderPage.openUrl(finderUrl);
    await seatFinderPage.searchGuest("Nonexistent Person");
    await expect(page.getByText("No matches. Try part of your name.")).toBeVisible();
  });

  test("T90: Chinese /zh planner generates /zh/find#f= link with localized Chinese guest lookup", async ({ page, plannerPage, exportStudioPage, seatFinderPage }) => {
    await plannerPage.gotoPlanner("/zh");
    await page.getByRole("button", { name: "查座二维码" }).click();
    await exportStudioPage.waitForOpen();

    const linkInput = exportStudioPage.guestLinkInput();
    await expect(linkInput).toHaveValue(/\/zh\/find#f=/);
    const zhFinderUrl = await linkInput.inputValue();

    await seatFinderPage.openUrl(zhFinderUrl);
    await expect(page.getByText("宾客座位查询")).toBeVisible();
    await seatFinderPage.searchGuest("林晚");
    await expect(page.getByRole("heading", { level: 2, name: "主桌" })).toBeVisible();
    await expect(page.getByText("第 1 座", { exact: true })).toBeVisible();
  });
});
