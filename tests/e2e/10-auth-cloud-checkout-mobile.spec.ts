import fs from "node:fs";
import { test, expect } from "../fixtures/planner.fixture";
import { makeCloudPlanDetail } from "../utils/test-data";

test.describe("10. Auth, Cloud Sync, Checkout Return & Mobile Responsive Flows", () => {
  test("T91: Anonymous user sees Sign in link and ?auth_error=cancelled displays dismissible banner", async ({ page, plannerPage }) => {
    await plannerPage.gotoPlanner("/?auth_error=cancelled");

    await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/api/auth/google?next=/",
    );
    await expect(page.getByText("Local only · Sign in to sync")).toBeVisible();

    const statusBanner = page.locator('div[role="status"]', { hasText: "Google sign-in was cancelled." });
    await expect(statusBanner).toBeVisible();
    await statusBanner.getByRole("button", { name: "Dismiss" }).click();
    await expect(statusBanner).toBeHidden();
  });

  test("T92: Authenticated user sees account menu, My Charts dropdown, and loads cloud chart automatically", async ({ page, plannerPage, apiMock }) => {
    const cloudChart = makeCloudPlanDetail("plan-1", "Cloud Spring Wedding", 2);
    await apiMock.mockAuth({
      authenticated: true,
      hasPro: false,
      user: { id: "u-1", email: "host@example.com", name: "Alex Host", picture: null },
    });
    await apiMock.mockCloudPlans([cloudChart]);

    await plannerPage.gotoPlanner("/");

    await expect(plannerPage.eventTitleInput).toHaveValue("Cloud Spring Wedding");
    await expect(page.getByText("✓ Saved to cloud")).toBeVisible();
    await expect(page.locator("summary", { hasText: "My Charts (1)" })).toBeVisible();
    await expect(page.locator("header summary", { hasText: "Alex Host" })).toBeVisible();
  });

  test("T93: Authenticated user with pre-existing local draft sees migration prompt and Save to Cloud POSTs", async ({ page, plannerPage, apiMock }) => {
    const existingCloud = makeCloudPlanDetail("plan-existing", "Existing Cloud Chart", 1);
    await apiMock.mockAuth({
      authenticated: true,
      hasPro: false,
      user: { id: "u-1", email: "host@example.com", name: "Alex Host", picture: null },
    });
    const tracker = await apiMock.mockCloudPlans([existingCloud]);

    // Pre-seed a local draft before opening the planner
    await page.addInitScript(() => {
      const localDraft = {
        version: 2,
        title: "Local Unsynced Draft",
        subtitle: "",
        presetId: "wedding-classic",
        room: { width: 48, depth: 32, unit: "ft" },
        tables: [
          {
            id: "t-loc",
            name: "Local Table 1",
            shape: "round",
            orientation: "horizontal",
            sizeLabel: '60" Round',
            capacity: 8,
            x: 300,
            y: 300,
          },
        ],
        guests: [
          {
            id: "g-loc",
            name: "Local Guest",
            group: "Guests",
            household: "",
            entree: "standard",
            needs: [],
            notes: "",
            tableId: null,
            seatIndex: null,
            locked: false,
            avoidIds: [],
          },
        ],
        landmarks: [],
        updatedAt: "2027-01-01T11:00:00.000Z",
      };
      localStorage.setItem("seating215lab:v1:wedding-classic", JSON.stringify(localDraft));
      localStorage.setItem(
        "seating215lab:v1:meta:wedding-classic",
        JSON.stringify({ draftId: "local-draft-1", updatedAt: localDraft.updatedAt, sampleGuestsActive: false }),
      );
    });

    await plannerPage.gotoPlanner("/");
    const alert = page.locator('[role="alert"]', { hasText: "Local Unsynced Draft" });
    await expect(alert).toBeVisible();
    await alert.getByRole("button", { name: "Save to Cloud" }).click();

    await expect(page.getByText("✓ Saved to cloud")).toBeVisible();
    await expect
      .poll(() => tracker.getCalls().some((c) => c.method === "POST" && c.url === "/api/plans"))
      .toBe(true);
  });

  test("T94: My Charts menu switches cloud charts, creates New Blank Chart, and deletes a chart", async ({ page, plannerPage, apiMock }) => {
    const chartA = makeCloudPlanDetail("plan-a", "Chart Alpha", 1);
    const chartB = makeCloudPlanDetail("plan-b", "Chart Beta", 1);
    await apiMock.mockAuth({
      authenticated: true,
      hasPro: false,
      user: { id: "u-1", email: "host@example.com", name: "Alex Host", picture: null },
    });
    const tracker = await apiMock.mockCloudPlans([chartA, chartB]);

    await plannerPage.gotoPlanner("/");
    await expect(plannerPage.eventTitleInput).toHaveValue("Chart Alpha");

    await page.locator("summary", { hasText: "My Charts (2)" }).click();
    await page.getByRole("button", { name: /Chart Beta/ }).click();
    await expect(plannerPage.eventTitleInput).toHaveValue("Chart Beta");

    await page.locator("summary", { hasText: "My Charts (2)" }).click();
    await page.getByRole("button", { name: "Delete Chart Alpha" }).click();
    await plannerPage.confirmAction("Delete");
    await expect
      .poll(() => tracker.getCalls().some((c) => c.method === "DELETE" && c.url === "/api/plans/plan-a"))
      .toBe(true);
    await expect(page.locator("summary", { hasText: "My Charts (1)" })).toBeVisible();
  });

  test("T95: Cloud save 409 REVISION_CONFLICT displays sync conflict banner with recovery actions", async ({ page, plannerPage, apiMock }) => {
    const cloudChart = makeCloudPlanDetail("plan-conflict", "Conflict Chart", 1);
    await apiMock.mockAuth({
      authenticated: true,
      hasPro: false,
      user: { id: "u-1", email: "host@example.com", name: "Alex Host", picture: null },
    });
    await apiMock.mockCloudPlans([cloudChart], {
      putStatus: 409,
      putError: { error: "Updated elsewhere", code: "REVISION_CONFLICT" },
    });

    await plannerPage.gotoPlanner("/");
    await expect(plannerPage.eventTitleInput).toHaveValue("Conflict Chart");

    await plannerPage.addGuest("Triggers Conflict");
    const conflictAlert = page.locator('[role="alert"]', {
      hasText: "This chart was updated in another tab or device.",
    });
    await expect(conflictAlert).toBeVisible();
    await expect(conflictAlert.getByRole("button", { name: "Load Latest" })).toBeVisible();
    await expect(conflictAlert.getByRole("button", { name: "Keep This Version" })).toBeVisible();
  });

  test("T96: Signing out from Navbar account menu calls /api/auth/logout and resets to anonymous state", async ({ page, plannerPage, apiMock }) => {
    await apiMock.mockAuth({
      authenticated: true,
      hasPro: false,
      user: { id: "u-1", email: "host@example.com", name: "Alex Host", picture: null },
    });
    await apiMock.mockCloudPlans([]);

    let loggedOut = false;
    await page.route("**/api/auth/logout", async (route) => {
      loggedOut = true;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });

    await plannerPage.gotoPlanner("/");
    await page.locator("header summary", { hasText: "Alex Host" }).click();
    await page.getByRole("button", { name: "Sign out" }).click();

    await expect.poll(() => loggedOut).toBe(true);
    await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("T97: Authenticated free user clicking Buy Print-Ready Pass handles 503 checkout error with Retry", async ({ page, apiMock }) => {
    await apiMock.mockAuth({
      authenticated: true,
      hasPro: false,
      purchaseReady: true,
      user: { id: "u-1", email: "host@example.com", name: "Alex Host", picture: null },
    });
    await page.route("**/api/checkout", async (route) => {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Service unavailable", code: "SERVICE_UNAVAILABLE" }),
      });
    });

    await page.goto("/pricing");
    await page.getByRole("button", { name: "Buy Print-Ready Pass ($9)" }).click();

    await expect(page.getByRole("alert")).toContainText("Payment service is temporarily unavailable.");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  test("T98: /checkout-return confirms payment and redirects to /?justUnlocked=1, or flags missing checkout_id", async ({ page, apiMock }) => {
    await page.goto("/checkout-return");
    await expect(page.locator('p[role="status"]')).toContainText("This return link is missing the checkout ID.");

    let proActive = false;
    await page.route("**/api/auth/me", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          authenticated: true,
          user: { id: "u-pro", email: "buyer@example.com", name: "Buyer", picture: null },
          hasPro: proActive,
          authReady: true,
          purchaseReady: true,
        }),
      });
    });
    await apiMock.mockCloudPlans([]);
    await page.route("**/api/checkout/confirm", async (route) => {
      proActive = true;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ unlocked: true, orderId: "ord_123", revoked: false }),
      });
    });

    await page.goto("/checkout-return?checkout_id=chk_test_123");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('div[role="status"]', { hasText: "Payment confirmed. Your Print-Ready Pass is active." })).toBeVisible();
  });

  test("T99: Mobile viewport (390x844) renders hamburger menu, 3-tab switcher, and zero horizontal overflow", async ({ page, plannerPage }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await plannerPage.gotoPlanner("/");

    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeVisible();
    await page.getByRole("button", { name: "Close menu" }).click();

    await page.getByRole("button", { name: "Guests (30)" }).click();
    await expect(plannerPage.addGuestInput).toBeVisible();

    await page.getByRole("button", { name: "Tables (7)" }).click();
    await expect(page.locator("[data-table-card-id]")).toHaveCount(7);

    await page.getByRole("button", { name: "Floor Plan", exact: true }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(2);
  });

  test("T100: Mobile viewport completes full end-to-end guest add, seat, inspect, and CSV export flow", async ({ page, plannerPage, exportStudioPage }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await plannerPage.gotoPlanner("/");

    await plannerPage.startBlank();
    await plannerPage.addGuest("Mobile VIP Guest");
    await page.getByLabel("Seat Mobile VIP Guest at table").selectOption("t-1");

    await page.getByRole("button", { name: "Tables (7)" }).click();
    await expect(page.locator('[data-table-card-id="t-1"]')).toContainText("Mobile VIP Guest");

    await plannerPage.exportPrintButton.click();
    await exportStudioPage.waitForOpen();
    const csvDownload = await exportStudioPage.downloadCateringCsv();
    const csv = fs.readFileSync((await csvDownload.path())!, "utf-8");
    expect(csv).toContain("Mobile VIP Guest");
  });
});
