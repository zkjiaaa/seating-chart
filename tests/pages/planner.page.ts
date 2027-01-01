import { expect, type Download, type Locator, type Page } from "@playwright/test";
import { BasePage } from "./base.page";

export interface AddGuestDetails {
  group?: string;
  household?: string;
  entree?: string;
}

export class PlannerPage extends BasePage {
  readonly eventTitleInput: Locator;
  readonly eventSubtitleInput: Locator;
  readonly autoSeatButton: Locator;
  readonly undoButton: Locator;
  readonly redoButton: Locator;
  readonly moreButton: Locator;
  readonly exportPrintButton: Locator;
  readonly qrFinderButton: Locator;
  readonly fullScreenButton: Locator;

  readonly addGuestInput: Locator;
  readonly filterGuestsInput: Locator;
  readonly guestFilterGroup: Locator;

  readonly tableNodes: Locator;
  readonly landmarkNodes: Locator;

  constructor(page: Page) {
    super(page);
    this.eventTitleInput = page.getByLabel("Event title");
    this.eventSubtitleInput = page.getByLabel("Event subtitle");
    this.autoSeatButton = page.getByRole("button", { name: /^Auto-Seat \(/ });
    this.undoButton = page.getByRole("button", { name: "Undo", exact: true });
    this.redoButton = page.getByRole("button", { name: "Redo", exact: true });
    this.moreButton = page.getByRole("button", { name: /^More/ });
    this.exportPrintButton = page.getByRole("button", { name: "Export & Print" });
    this.qrFinderButton = page.getByRole("button", { name: "QR Finder" });
    this.fullScreenButton = page.getByRole("button", { name: /^(Full Screen|Exit Full Screen)$/ }).filter({ visible: true });

    this.addGuestInput = page.getByLabel("Add guest name");
    this.filterGuestsInput = page.getByLabel("Filter guests");
    this.guestFilterGroup = page.getByRole("group", { name: "Guest filter" });

    this.tableNodes = page.locator('[data-canvas-kind="table"]');
    this.landmarkNodes = page.locator('[data-canvas-kind="landmark"]');
  }

  async gotoPlanner(path = "/"): Promise<void> {
    await this.navigate(path);
    await this.waitForReady();
  }

  async waitForReady(): Promise<void> {
    await expect(this.page.locator('[aria-busy="true"]')).toHaveCount(0);
    await expect(this.page.locator("input[aria-label='Event title'], input[aria-label='活动标题']").first()).toBeVisible();
  }

  async startBlank(): Promise<void> {
    const visibleQuickBtn = this.page.getByRole("button", { name: "Start Blank" }).filter({ visible: true });
    if ((await visibleQuickBtn.count()) > 0) {
      await visibleQuickBtn.first().click();
    } else {
      await this.openMoreMenu();
      await this.page.getByRole("button", { name: "Start Blank" }).filter({ visible: true }).first().click();
    }
    await expect(this.eventTitleInput).toHaveValue("My Seating Chart");
  }

  async openMoreMenu(): Promise<void> {
    const expanded = await this.moreButton.getAttribute("aria-expanded");
    if (expanded !== "true") {
      await this.moreButton.click();
    }
  }

  async openBulkPaste(): Promise<void> {
    const pasteListBtn = this.page.getByRole("button", { name: "Paste List" }).filter({ visible: true });
    if ((await pasteListBtn.count()) > 0) {
      await pasteListBtn.first().click();
    } else {
      await this.page.locator("summary", { hasText: "+ Import" }).click();
      await this.page.getByRole("button", { name: "Bulk Paste" }).click();
    }
    await expect(this.bulkPasteDialog()).toBeVisible();
  }

  bulkPasteDialog(): Locator {
    return this.page.locator('[role="dialog"][aria-labelledby="bulk-paste-title"]');
  }

  csvPreviewDialog(): Locator {
    return this.page.locator('[role="dialog"][aria-labelledby="mapping-title"]');
  }

  guestEditorDialog(): Locator {
    return this.page.locator('[role="dialog"][aria-labelledby="edit-guest-title"]');
  }

  renameTablesDialog(): Locator {
    return this.page.locator('[role="dialog"][aria-labelledby="rename-tables-title"]');
  }

  async uploadCsvContent(filename: string, csvText: string): Promise<void> {
    const chooserPromise = this.page.waitForEvent("filechooser");
    const visibleImportBtn = this.page.getByRole("button", { name: "Import CSV" }).filter({ visible: true });
    if ((await visibleImportBtn.count()) > 0) {
      await visibleImportBtn.first().click();
    } else {
      await this.page.locator("summary", { hasText: "+ Import" }).click();
      await this.page.getByRole("button", { name: "Import CSV" }).filter({ visible: true }).first().click();
    }
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: filename,
      mimeType: "text/csv",
      buffer: Buffer.from(csvText, "utf-8"),
    });
  }

  async downloadJsonBackup(): Promise<Download> {
    await this.openMoreMenu();
    const downloadPromise = this.page.waitForEvent("download");
    await this.page.getByRole("button", { name: "Save JSON Backup" }).click();
    return downloadPromise;
  }

  async uploadJsonBackup(filename: string, content: string): Promise<void> {
    await this.openMoreMenu();
    const chooserPromise = this.page.waitForEvent("filechooser");
    await this.page.getByRole("button", { name: "Load JSON Backup" }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: filename,
      mimeType: "application/json",
      buffer: Buffer.from(content, "utf-8"),
    });
  }

  async addGuest(name: string, details?: AddGuestDetails): Promise<void> {
    if (details) {
      const detailsBtn = this.page.getByRole("button", { name: /^[+−] Details$/ });
      const expanded = await detailsBtn.getAttribute("aria-expanded");
      if (expanded !== "true") {
        await detailsBtn.click();
      }
      if (details.group !== undefined) {
        await this.page.getByLabel("New guest group").fill(details.group);
      }
      if (details.household !== undefined) {
        await this.page.getByLabel("New guest household or couple").fill(details.household);
      }
      if (details.entree !== undefined) {
        await this.page.getByLabel("New guest entree").selectOption(details.entree);
      }
    }
    await this.addGuestInput.fill(name);
    await this.page.getByRole("button", { name: "Add", exact: true }).click();
  }

  async openGuestEditor(guestName: string): Promise<Locator> {
    await this.page.getByRole("button", { name: guestName, exact: true }).first().click();
    const dialog = this.guestEditorDialog();
    await expect(dialog).toBeVisible();
    return dialog;
  }

  async selectGuestFilter(pattern: RegExp): Promise<void> {
    await this.guestFilterGroup.getByRole("button", { name: pattern }).click();
  }

  async switchSidebarView(view: "Guests" | "Households" | "Groups"): Promise<void> {
    await this.page.getByRole("button", { name: view, exact: true }).click();
  }

  async openBatchRulesMenu(): Promise<Locator> {
    const details = this.page.locator("details", { has: this.page.locator("summary", { hasText: "Batch · Rules" }) });
    const isOpen = await details.evaluate((el) => (el as HTMLDetailsElement).open);
    if (!isOpen) {
      await details.locator("summary").click();
    }
    return details;
  }

  async openRoomGridMenu(): Promise<Locator> {
    const details = this.page.locator("details", { has: this.page.locator("summary", { hasText: "Room & Grid" }) });
    const isOpen = await details.evaluate((el) => (el as HTMLDetailsElement).open);
    if (!isOpen) {
      await details.locator("summary").click();
    }
    return details;
  }

  async selectCanvasTable(tableName: string): Promise<void> {
    await this.page.locator(`[data-canvas-kind="table"][aria-label="${tableName}"]`).first().click();
    await expect(this.selectedTableNameInput()).toBeVisible();
  }

  async selectCanvasLandmark(label: string): Promise<void> {
    await this.page.locator(`[data-canvas-kind="landmark"][aria-label="${label}"]`).first().click();
    await expect(this.roomAreaLabelInput()).toBeVisible();
  }

  selectedTableNameInput(): Locator {
    return this.page.getByLabel("Selected table name").filter({ visible: true });
  }

  tableShapeSelect(): Locator {
    return this.page.getByLabel("Table shape").filter({ visible: true });
  }

  tableSizeSelect(): Locator {
    return this.page.getByLabel("Rental table size specification").filter({ visible: true });
  }

  tableCapacityInput(): Locator {
    return this.page.getByLabel("Table seat capacity").filter({ visible: true });
  }

  increaseSeatsButton(): Locator {
    return this.page.getByRole("button", { name: "Increase seats" }).filter({ visible: true });
  }

  decreaseSeatsButton(): Locator {
    return this.page.getByRole("button", { name: "Decrease seats" }).filter({ visible: true });
  }

  deleteTableButton(): Locator {
    return this.page.getByRole("button", { name: "Delete Table" }).filter({ visible: true });
  }

  emptyTableButton(): Locator {
    return this.page.getByRole("button", { name: "Empty Table" }).filter({ visible: true });
  }

  roomAreaLabelInput(): Locator {
    return this.page.getByLabel("Room area label").filter({ visible: true });
  }

  removeAreaButton(): Locator {
    return this.page.getByRole("button", { name: "Remove Area" }).filter({ visible: true });
  }

  async openAddTableMenu(): Promise<void> {
    const btn = this.page.getByRole("button", { name: /^\+ Table/ });
    const expanded = await btn.getAttribute("aria-expanded");
    if (expanded !== "true") {
      await btn.click();
    }
  }

  async switchStageToCards(): Promise<void> {
    await this.page.locator('button[title="Table Cards"]').click();
  }

  async switchStageToFloor(): Promise<void> {
    await this.page.locator('button[title="Floor Plan"]').click();
  }
}
