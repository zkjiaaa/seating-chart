import { expect, type Download, type Locator, type Page } from "@playwright/test";
import { BasePage } from "./base.page";

export class ExportStudioPage extends BasePage {
  readonly dialog: Locator;
  readonly closeButton: Locator;
  readonly printTab: Locator;
  readonly qrFinderTab: Locator;
  readonly previewCanvas: Locator;

  constructor(page: Page) {
    super(page);
    this.dialog = page.locator('[role="dialog"][aria-labelledby="export-studio-title"]');
    this.closeButton = this.dialog.getByRole("button", { name: /^(Close export studio|关闭导出工作室)$/ });
    this.printTab = this.dialog.getByRole("tab", { name: /Print & PDF Exports|打印与 PDF 导出/ });
    this.qrFinderTab = this.dialog.getByRole("tab", { name: /Guest Seat Finder QR|宾客查座二维码/ });
    this.previewCanvas = this.dialog.locator("canvas");
  }

  async waitForOpen(): Promise<void> {
    await expect(this.dialog).toBeVisible();
  }

  async close(): Promise<void> {
    await this.closeButton.click();
    await expect(this.dialog).toBeHidden();
  }

  async selectDocumentType(name: string | RegExp): Promise<void> {
    await this.dialog.getByRole("button", { name }).click();
  }

  async selectTheme(name: string | RegExp): Promise<void> {
    await this.dialog.getByRole("button", { name }).click();
  }

  async selectPaperSize(name: string | RegExp): Promise<void> {
    await this.dialog.getByRole("button", { name }).click();
  }

  async downloadPdf(): Promise<Download> {
    const downloadPromise = this.page.waitForEvent("download");
    await this.dialog.getByRole("button", { name: /^Download (Free|Print-Ready) PDF/ }).click();
    return downloadPromise;
  }

  async downloadPng(): Promise<Download> {
    const downloadPromise = this.page.waitForEvent("download");
    await this.dialog.getByRole("button", { name: "Page PNG" }).click();
    return downloadPromise;
  }

  async downloadCateringCsv(): Promise<Download> {
    const downloadPromise = this.page.waitForEvent("download");
    await this.dialog.getByRole("button", { name: /Catering CSV \(Free\)|餐饮核对表 CSV/ }).click();
    return downloadPromise;
  }

  async downloadEventKitZip(): Promise<Download> {
    const downloadPromise = this.page.waitForEvent("download");
    await this.dialog.getByRole("button", { name: "Download Event Kit" }).click();
    return downloadPromise;
  }

  guestLinkInput(): Locator {
    return this.dialog.getByLabel(/Guest link|宾客链接/);
  }
}
