import { expect, type Locator, type Page } from "@playwright/test";

export abstract class BasePage {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  async navigate(path: string): Promise<void> {
    await this.page.goto(path, { waitUntil: "domcontentloaded" });
  }

  toast(): Locator {
    return this.page.locator('div[role="status"].fixed').last();
  }

  confirmDialog(): Locator {
    return this.page.locator('[role="dialog"][aria-labelledby="confirm-action-title"]');
  }

  async confirmAction(buttonName: string | RegExp): Promise<void> {
    const dialog = this.confirmDialog();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: buttonName }).click();
  }

  async cancelConfirm(): Promise<void> {
    const dialog = this.confirmDialog();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /^(Cancel|取消)$/ }).click();
    await expect(dialog).toBeHidden();
  }
}
