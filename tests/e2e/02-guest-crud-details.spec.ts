import { test, expect } from "../fixtures/planner.fixture";

test.describe("02. Guest CRUD, Dietary/Allergies & Keep-Apart", () => {
  test("T11: Start Blank clears sample guests, resets title, and shows empty state", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();

    await expect(plannerPage.eventTitleInput).toHaveValue("My Seating Chart");
    await expect(page.getByText("No guests yet")).toBeVisible();
    await expect(page.getByText("Seated: 0 / 0")).toBeVisible();
  });

  test("T12: Quick-adding a guest on a blank chart adds them unseated and updates counters", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Liam Sterling");

    await expect(page.getByRole("button", { name: "Liam Sterling", exact: true })).toBeVisible();
    await expect(page.getByText("Seated: 0 / 1")).toBeVisible();
    await expect(plannerPage.autoSeatButton).toHaveText("Auto-Seat (1)");
  });

  test("T13: Quick-add with + Details sets Group, Household, and Entree metadata", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Maya Lin", {
      group: "VIP Family",
      household: "Lin Household",
      entree: "beef",
    });

    await expect(page.getByRole("button", { name: "Maya Lin", exact: true })).toBeVisible();
    await expect(page.getByText("VIP Family · Lin Household")).toBeVisible();
    await expect(page.getByText("Beef", { exact: true }).first()).toBeVisible();
  });

  test("T14: Adding a guest during sample mode offers Clear sample toast action", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.addGuest("New Real Guest");

    const toast = plannerPage.toast();
    await expect(toast).toContainText("Added New Real Guest");
    await toast.getByRole("button", { name: "Clear sample" }).click();

    await expect(page.getByText("Seated: 0 / 1")).toBeVisible();
    await expect(page.getByRole("button", { name: "New Real Guest", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Hannah Miller", exact: true })).toHaveCount(0);
  });

  test("T15: Guest Editor modal updates Full name, Group, Household, Entree, and Notes", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Original Name");

    const dialog = await plannerPage.openGuestEditor("Original Name");
    await dialog.getByLabel("Full name").fill("Updated Guest");
    await dialog.getByLabel("Group / Circle").fill("Honored Guests");
    await dialog.getByLabel("Household / Couple (+1)").fill("Updated Couple");
    await dialog.getByLabel("Entrée / Meal Choice").selectOption("vegan");
    await dialog.getByLabel(/Notes/).fill("Front row VIP toast");
    await dialog.getByRole("button", { name: "Done" }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Updated Guest", exact: true })).toBeVisible();
    await expect(page.getByText("Honored Guests · Updated Couple")).toBeVisible();
    await expect(page.getByText("Vegan", { exact: true }).first()).toBeVisible();
  });

  test("T16: Toggling Allergies & Venue Accommodations updates guest badges and status strip", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Nadia Hassan");

    const dialog = await plannerPage.openGuestEditor("Nadia Hassan");
    await dialog.getByRole("button", { name: "Gluten-Free" }).click();
    await dialog.getByRole("button", { name: "Nut Allergy" }).click();
    await dialog.getByRole("button", { name: "Wheelchair" }).click();
    await dialog.getByRole("button", { name: "High Chair" }).click();
    await dialog.getByRole("button", { name: "Done" }).click();

    await expect(page.getByText("GF", { exact: true })).toBeVisible();
    await expect(page.getByText("Nut", { exact: true })).toBeVisible();
    await expect(page.getByText("WC", { exact: true })).toBeVisible();
    await expect(page.getByText("HC", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Allergies & Chairs:/ })).toBeVisible();
  });

  test("T17: Setting Keep apart from creates symmetric Avoid 1 badge on both guests", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Alex Alpha");
    await plannerPage.addGuest("Blake Beta");

    const dialog = await plannerPage.openGuestEditor("Alex Alpha");
    await dialog.locator("label", { hasText: "Blake Beta" }).getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "Done" }).click();

    await expect(page.getByText("Avoid 1")).toHaveCount(2);
  });

  test("T18: Search keep-apart guests filters candidates and Escape closes Guest Editor", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Guest One");
    await plannerPage.addGuest("Unique Zebra");
    await plannerPage.addGuest("Another Person");

    const dialog = await plannerPage.openGuestEditor("Guest One");
    await dialog.getByLabel("Search keep-apart guests").fill("Zebra");
    await expect(dialog.locator("label", { hasText: "Unique Zebra" })).toBeVisible();
    await expect(dialog.locator("label", { hasText: "Another Person" })).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("T19: Deleting a guest removes them and cleans up symmetric Keep-Apart links", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Chris Keep");
    await plannerPage.addGuest("Dana Delete");

    const dialog = await plannerPage.openGuestEditor("Dana Delete");
    await dialog.locator("label", { hasText: "Chris Keep" }).getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "Delete guest" }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Dana Delete", exact: true })).toHaveCount(0);
    await expect(page.getByText("Avoid 1")).toHaveCount(0);
    await expect(plannerPage.toast()).toContainText("Removed Dana Delete");
  });

  test("T20: Clicking Undo in guest removal toast restores the deleted guest", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/");
    await plannerPage.startBlank();
    await plannerPage.addGuest("Restorable Guest");

    const dialog = await plannerPage.openGuestEditor("Restorable Guest");
    await dialog.getByRole("button", { name: "Delete guest" }).click();
    await expect(page.getByRole("button", { name: "Restorable Guest", exact: true })).toHaveCount(0);

    await plannerPage.toast().getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("button", { name: "Restorable Guest", exact: true })).toBeVisible();
  });
});
