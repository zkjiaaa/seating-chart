import type { PresetId, SeatingPlan } from "./types";

export const MAX_CLOUD_PLANS = 20;
export const MAX_PLAN_REQUEST_BYTES = 512 * 1024;
export const MAX_STORED_PLAN_BYTES = 480 * 1024;

export interface CloudPlanSummary {
  id: string;
  title: string;
  presetId: PresetId;
  guestCount: number;
  tableCount: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface CloudPlanDetail extends CloudPlanSummary {
  plan: SeatingPlan;
}

export function compareCloudPlanSummaries(a: CloudPlanSummary, b: CloudPlanSummary) {
  return b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);
}
