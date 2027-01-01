import { test as base, expect, type Page } from "@playwright/test";
import type { AuthState } from "@/lib/auth-client";
import type { CloudPlanDetail } from "@/lib/cloud-plan-types";
import { PlannerPage } from "../pages/planner.page";
import { ExportStudioPage } from "../pages/export-studio.page";
import { SeatFinderPage } from "../pages/seat-finder.page";
import { toCloudSummary } from "../utils/test-data";

export interface ApiMockHelper {
  mockAuth: (state: Partial<AuthState>) => Promise<void>;
  mockCloudPlans: (initialPlans: CloudPlanDetail[], options?: {
    putStatus?: number;
    putError?: { error: string; code: string };
  }) => Promise<{
    getCalls: () => Array<{ method: string; url: string; body: unknown }>;
  }>;
}

function createApiMock(page: Page): ApiMockHelper {
  return {
    async mockAuth(state: Partial<AuthState>) {
      const full: AuthState = {
        authenticated: false,
        user: null,
        hasPro: false,
        authReady: true,
        purchaseReady: true,
        ...state,
      };
      await page.route("**/api/auth/me", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(full),
        });
      });
    },

    async mockCloudPlans(initialPlans: CloudPlanDetail[], options = {}) {
      const store = new Map<string, CloudPlanDetail>(
        initialPlans.map((p) => [p.id, structuredClone(p)]),
      );
      const calls: Array<{ method: string; url: string; body: unknown }> = [];
      let nextSeq = initialPlans.length + 1;

      await page.route("**/api/plans**", async (route) => {
        const req = route.request();
        const method = req.method();
        const url = new URL(req.url());
        const body = req.postData() ? JSON.parse(req.postData() || "null") : null;
        calls.push({ method, url: url.pathname, body });

        if (url.pathname === "/api/plans" && method === "GET") {
          const plans = Array.from(store.values()).map(toCloudSummary);
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ plans }),
          });
        }

        if (url.pathname === "/api/plans" && method === "POST") {
          const id = `cloud-plan-${nextSeq++}`;
          const payload = body as { plan: CloudPlanDetail["plan"] };
          const now = new Date().toISOString();
          const created: CloudPlanDetail = {
            id,
            title: payload.plan.title,
            presetId: payload.plan.presetId,
            guestCount: payload.plan.guests.length,
            tableCount: payload.plan.tables.length,
            revision: 1,
            updatedAt: now,
            createdAt: now,
            plan: payload.plan,
          };
          store.set(id, created);
          return route.fulfill({
            status: 201,
            contentType: "application/json",
            body: JSON.stringify({ plan: toCloudSummary(created), created: true }),
          });
        }

        const match = url.pathname.match(/^\/api\/plans\/([^/]+)$/);
        if (match) {
          const id = decodeURIComponent(match[1]);
          if (method === "GET") {
            const found = store.get(id);
            if (!found) {
              return route.fulfill({
                status: 404,
                contentType: "application/json",
                body: JSON.stringify({ error: "Not found", code: "NOT_FOUND" }),
              });
            }
            return route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ plan: found }),
            });
          }

          if (method === "PUT") {
            if (options.putStatus && options.putStatus >= 400) {
              return route.fulfill({
                status: options.putStatus,
                contentType: "application/json",
                body: JSON.stringify(
                  options.putError ?? { error: "Conflict", code: "REVISION_CONFLICT" },
                ),
              });
            }
            const existing = store.get(id);
            const payload = body as { plan: CloudPlanDetail["plan"] };
            const updated: CloudPlanDetail = {
              id,
              title: payload.plan.title,
              presetId: payload.plan.presetId,
              guestCount: payload.plan.guests.length,
              tableCount: payload.plan.tables.length,
              revision: (existing?.revision ?? 0) + 1,
              updatedAt: new Date().toISOString(),
              createdAt: existing?.createdAt ?? new Date().toISOString(),
              plan: payload.plan,
            };
            store.set(id, updated);
            return route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ plan: toCloudSummary(updated) }),
            });
          }

          if (method === "DELETE") {
            store.delete(id);
            return route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ ok: true, deletedId: id }),
            });
          }
        }

        return route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({ error: "Unknown route", code: "NOT_FOUND" }),
        });
      });

      return { getCalls: () => calls };
    },
  };
}

type PlannerFixtures = {
  plannerPage: PlannerPage;
  exportStudioPage: ExportStudioPage;
  seatFinderPage: SeatFinderPage;
  apiMock: ApiMockHelper;
};

export const test = base.extend<PlannerFixtures>({
  plannerPage: async ({ page }, provide) => {
    await provide(new PlannerPage(page));
  },
  exportStudioPage: async ({ page }, provide) => {
    await provide(new ExportStudioPage(page));
  },
  seatFinderPage: async ({ page }, provide) => {
    await provide(new SeatFinderPage(page));
  },
  apiMock: async ({ page }, provide) => {
    await provide(createApiMock(page));
  },
});

export { expect };
