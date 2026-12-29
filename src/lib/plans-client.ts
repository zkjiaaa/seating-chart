import type { Locale } from "./i18n/types";
import { ApiClientError } from "./auth-client";
import type { CloudPlanDetail, CloudPlanSummary } from "./cloud-plan-types";
import type { SeatingPlan } from "./types";

export interface CloudSaveTarget {
  id: string | null;
  revision: number | null;
  clientDraftId: string | null;
  conflictPending?: boolean;
}

type Options = { owner?: string; signal?: AbortSignal; force?: boolean };

async function request<T>(method: string, id: string | null, options: Options, body?: object): Promise<T> {
  const response = await fetch("/api/plans" + (id ? "/" + encodeURIComponent(id) : ""), {
    method, cache: "no-store", signal: options.signal,
    headers: {
      ...(options.owner && { "X-Plan-Owner": options.owner }),
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new ApiClientError(data.error, response.status, data.code);
  return data;
}

export const listCloudPlans = (signal?: AbortSignal, owner?: string) =>
  request<{ plans: CloudPlanSummary[] }>("GET", null, { signal, owner });
export const getCloudPlan = (id: string, options: Options = {}) =>
  request<{ plan: CloudPlanDetail }>("GET", id, options);
export const deleteCloudPlan = (id: string, options: Options = {}) =>
  request<{ ok: true; deletedId: string }>("DELETE", id, options);

// Capture both identity and chart generation before an asynchronous read or write.
export function cloudSessionGuard(session: { owner: string | null; epoch: number }) {
  const { owner, epoch } = session;
  return () => owner === session.owner && epoch === session.epoch;
}

export type CloudFailureStatus = "conflict" | "deleted-remotely" | "limit-reached" |
  "payload-too-large" | "session-expired" | "error";

export function cloudFailureStatus(error: unknown): CloudFailureStatus {
  if (!(error instanceof ApiClientError)) return "error";
  if (error.code === "PLAN_LIMIT_REACHED") return "limit-reached";
  switch (error.status) {
    case 401: return "session-expired";
    case 404: return "deleted-remotely";
    case 409: return "conflict";
    case 413: return "payload-too-large";
    default: return "error";
  }
}

interface PendingCloudFailure {
  target: CloudSaveTarget;
  plan: SeatingPlan;
  status: CloudFailureStatus;
  message: string;
  createdAt: number;
}

const failures = new Map<string, PendingCloudFailure>();
export function recordPendingCloudFailure(userId: string, entry: PendingCloudFailure) {
  failures.set(userId, entry);
}

export function takePendingCloudFailure(userId: string) {
  const failure = failures.get(userId);
  failures.delete(userId);
  return failure;
}

// Invalidate detached jobs too, so late failures cannot repopulate a signed-out account.
const failureTokens = new Map<string, symbol>();
export function cloudFailureGuard(userId: string) {
  const token = failureTokens.get(userId) ?? Symbol();
  failureTokens.set(userId, token);
  return () => failureTokens.get(userId) === token;
}

export function clearPendingCloudFailure(userId: string) {
  failureTokens.delete(userId);
  failures.delete(userId);
}

const queues = new Map<string, Promise<void>>();

export function runQueuedCloudSave<T>(userId: string, job: () => Promise<T>): Promise<T> {
  const result = (queues.get(userId) ?? Promise.resolve()).then(job);
  const tail = result.then(() => {}, () => {});
  queues.set(userId, tail);
  void tail.then(() => {
    if (queues.get(userId) === tail) queues.delete(userId);
  });
  return result;
}

export async function waitForPendingCloudSaves(userId: string) {
  while (queues.has(userId)) await queues.get(userId);
}

// The target is shared with the detached unmount job. Read it only inside the queue.
export async function persistTargetSnapshot(target: CloudSaveTarget, plan: SeatingPlan, options: Options = {}) {
  if (target.id === null) {
    const result = await request<{ plan: CloudPlanSummary; created: boolean }>("POST", null, options,
      { plan, clientDraftId: target.clientDraftId ?? undefined });
    target.id = result.plan.id;
    target.revision = result.plan.revision;
    if (result.created) return result.plan;
    target.conflictPending = true;
  } else if (options.force) {
    target.conflictPending = false;
  }
  if (target.conflictPending) {
    throw new ApiClientError("This chart already exists in your cloud account. Review before overwriting.",
      409, "REVISION_CONFLICT");
  }
  const result = await request<{ plan: CloudPlanSummary }>("PUT", target.id, options,
    { plan, expectedRevision: target.revision, force: options.force });
  target.revision = result.plan.revision;
  return result.plan;
}

export function makeCopyTitle(title: string) {
  return (title.trim() || "Untitled Seating Chart").slice(0, 73).trimEnd() + " (Copy)";
}

export function formatPlanTimestamp(timestamp: string, locale: Locale = "en") {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  if (locale === "zh") return date.toLocaleString("zh-CN", {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
