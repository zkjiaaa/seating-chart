import { expect, type Locator, type Page } from "@playwright/test";
import { BasePage } from "./base.page";

export class SeatFinderPage extends BasePage {
  readonly searchInput: Locator;
  readonly statusMessage: Locator;

  constructor(page: Page) {
    super(page);
    this.searchInput = page.getByLabel(/Find your seat|查找您的座位/);
    this.statusMessage = page.locator('p[role="status"]');
  }

  async openUrl(urlOrPath: string): Promise<void> {
    await this.navigate(urlOrPath);
  }

  async searchGuest(query: string): Promise<void> {
    await expect(this.searchInput).toBeVisible();
    await this.searchInput.fill(query);
  }
}
