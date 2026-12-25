"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUpDown,
  Check,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  FileUp,
  Grid2x2,
  Home,
  LayoutGrid,
  Lock,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  RotateCw,
  Search,
  Share2,
  Shuffle,
  Sparkles,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { compareCloudPlanSummaries, type CloudPlanDetail, type CloudPlanSummary } from "@/lib/cloud-plan-types";
import { clearPendingCloudFailure, cloudFailureStatus, recordPendingCloudFailure, takePendingCloudFailure,
  cloudFailureGuard, type CloudFailureStatus, cloudSessionGuard, deleteCloudPlan, formatPlanTimestamp, getCloudPlan, listCloudPlans, makeCopyTitle,
  persistTargetSnapshot, runQueuedCloudSave, waitForPendingCloudSaves, type CloudSaveTarget } from "@/lib/plans-client";
import { ApiClientError, clearExpiredCloudRecovery, buildGoogleLoginUrl, savePendingReturn, type PendingReturnState, consumePendingReturn, peekPendingReturn, type ExportOptions } from "@/lib/auth-client";
import { useAuth } from "./AuthProvider";
import ExportStudioModal from "@/components/ExportStudioModal";
import { trackEvent } from "@/lib/analytics";
import { getPresetById, SEATING_PRESETS } from "@/lib/presets";
import {
  autoArrangeTables,
  autoFixSeatingIssues, bulkAddTables, duplicateTable, formatShortGuestName,
  getTableFootprintCss, hasRoomForFloorNamePill, resizeLandmark, snapCanvasPosition, swapTableGuests,
  autoSeatWithAutoTables,
  assignHouseholdToTable,
  moveOrSwapSeat,
  getMinSeatDotSpacing,
  buildSeatSlotMap,
  computeEntreeSummary,
  computeSeatDotPositions,
  computeSpecialNeedsSummary,
  decodePlanFromShareToken,
  encodePlanToShareToken,
  MIN_CANVAS_WIDTH_PX,
  findFreeTableSpot,
  findSplitHouseholds,
  findTableConflicts,
  getPlanCanvasHeight,
  getTableGuests,
  makeId,
  parseGuestLines,
  parseRsvpCsv,
  ROOM_WIDTH,
  shuffleAllSeats,
  validateImportedPlan,
} from "@/lib/seating-utils";
import {
  ENTREE_LABELS,
  getGroupColor,
  LANDMARK_PRESETS,
  SPECIAL_NEED_LABELS,
  TABLE_SIZE_PRESETS,
  type EntreeChoice,
  type Guest,
  type LandmarkKind,
  type PresetId,
  type RoomLandmark,
  type RoomUnit,
  type SeatingPlan,
  type SeatingTable,
  type SpecialNeedTag,
  type TableShape,
} from "@/lib/types";

import { createHistoryState, recordHistory, stepUndo, stepRedo, type HistoryState } from "@/lib/planner-history";

type Origin = "sample" | "local" | "cloud";
type SyncStatus = "idle" | "saving" | "saved" | CloudFailureStatus;
type DraftMeta = { draftId: string; updatedAt: string };

const paused = (status: SyncStatus): status is CloudFailureStatus => !["idle", "saving", "saved"].includes(status);
const activeKey = (owner: string, preset: PresetId) => `seating215lab:v1:active-cloud:${owner}:${preset}`;
const newTarget = (clientDraftId: string | null = null): CloudSaveTarget =>
  ({ id: null, revision: null, clientDraftId });

function removeMatchingDraft(preset: PresetId, expected: DraftMeta) {
  const meta = JSON.parse(localStorage.getItem(getSampleMetaKey(preset)) || "null");
  if (meta?.draftId !== expected.draftId || meta.updatedAt !== expected.updatedAt) return;
  localStorage.removeItem(getStorageKey(preset));
  localStorage.removeItem(getSampleMetaKey(preset));
}

function readDraft(preset: PresetId) {
  try {
    const parsed = JSON.parse(localStorage.getItem(getStorageKey(preset)) || "null");
    const plan = validateImportedPlan(parsed);
    if (!plan) return null;
    let meta;
    try { meta = JSON.parse(localStorage.getItem(getSampleMetaKey(preset)) || "null"); } catch { /* Legacy draft */ }
    const draftId = typeof meta?.draftId === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(meta.draftId)
      ? meta.draftId : crypto.randomUUID();
    return { plan, hasUserEdits: true, sampleGuestsActive: meta?.sampleGuestsActive === true && typeof parsed.updatedAt === "string" && meta.updatedAt === parsed.updatedAt,
      meta: { draftId, updatedAt: meta?.updatedAt ?? plan.updatedAt } };
  } catch { return null; }
}

type PlannerSnapshot = { plan: SeatingPlan; hasUserEdits: boolean; sampleGuestsActive: boolean };
type DragSource = "sidebar" | "chip" | "seat";
type Position = { x: number; y: number };
function getSampleMetaKey(preset: PresetId) {
  return `seating215lab:v1:meta:${preset}`;
}
interface SeatingPlannerProps {
  defaultPreset: PresetId;
}

type GuestFilter = "all" | "unseated" | "seated" | "needs" | "conflicts" | "split";
type MobileTab = "guests" | "floor" | "tables";
type StageMode = "floor" | "cards";

interface ConfirmState {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  /** Optional second action (e.g. preset switch: layout-only vs full sample). */
  secondaryLabel?: string;
  onSecondary?: () => void;
}

interface ToastState {
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
}

/** Pre-read import size gate mirrors the parser's own 2MB text cap. */
const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024;

function getStorageKey(preset: PresetId): string {
  return `seating215lab:v1:${preset}`;
}

const studioButton = "rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 hover:border-[#3d5a4c] aria-pressed:bg-[#3d5a4c] aria-pressed:text-white";
type CanvasTarget = { kind: "table" | "landmark"; id: string };

function isInteractiveTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input,textarea,select,a[href],summary,[role="menuitem"],[contenteditable="true"]') ||
    (target instanceof HTMLElement && target.isContentEditable) ||
    (target.closest('button,[role="button"]') && !target.closest("[data-canvas-item]")));
}

export default function SeatingPlanner({ defaultPreset }: SeatingPlannerProps) {
  const [plan, setPlan] = useState<SeatingPlan>(() => getPresetById(defaultPreset).build());
  const { sharedPlanRef, checkoutBusy, hasPro, authenticated, user, authStatus, authReady,
    logoutEpoch, authErrorEpoch, signingOut, beforeLogoutRef, refreshAuth } = useAuth();
  const [hydrated, setHydrated] = useState(false);
  const [hasUserEdits, setHasUserEdits] = useState(false);
  const [sharedPreview, setSharedPreview] = useState<SeatingPlan | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);

  const [sampleGuestsActive, setSampleGuestsActive] = useState(true);
  const sampleGuestsActiveRef = useRef(true);
  const [history, setHistory] = useState(createHistoryState<PlannerSnapshot>);
  const historyRef = useRef(history);
  const preDragSnapshotRef = useRef<PlannerSnapshot | null>(null);
  const [previewPosition, setPreviewPosition] = useState<(Position & { id: string; kind: "table" | "landmark" }) | null>(null);
  const positionRef = useRef<Position | null>(null);
  const [dragSource, setDragSource] = useState<DragSource | null>(null);
  const [dropTargetSeat, setDropTargetSeat] = useState<string | null>(null);
  const [highlightSeat, setHighlightSeat] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [showFloorNames, setShowFloorNames] = useState(true);
  const [colorMode, setColorMode] = useState<"group" | "entree" | "needs">("group");
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [guides, setGuides] = useState<{ guideX: number | null; guideY: number | null } | null>(null);
  const [studioMode, setStudioMode] = useState(false);
  const [keyboardTarget, setKeyboardTarget] = useState<CanvasTarget | null>(null);
  const [batchAddOpen, setBatchAddOpen] = useState(false);
  const [batchCount, setBatchCount] = useState("4");
  const [keepApartQuery, setKeepApartQuery] = useState("");
  const guestSearchRef = useRef<HTMLInputElement>(null);
  const [bulkReplace, setBulkReplace] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [moveHouseholdsTogether, setMoveHouseholdsTogether] = useState(true);
  const [movingGuestId, setMovingGuestId] = useState<string | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const activePlan = sharedPreview ?? plan;
  const isSampleMode = !sharedPreview && sampleGuestsActive && activePlan.guests.length > 0;

  // Fallback to the first table when nothing is explicitly selected
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [selectedLandmarkId, setSelectedLandmarkId] = useState<string | null>(null);
  const [guestFilter, setGuestFilter] = useState<GuestFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileTab, setMobileTab] = useState<MobileTab>("floor");
  const [stageMode, setStageMode] = useState<StageMode>("floor");

  // Quick-add guest state
  const [newGuestName, setNewGuestName] = useState("");
  const [newGuestGroup, setNewGuestGroup] = useState("Guests");
  const [newGuestHousehold, setNewGuestHousehold] = useState("");
  const [newGuestEntree, setNewGuestEntree] = useState<EntreeChoice>("standard");

  // Modals & UI feedback
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [bulkDefaultGroup, setBulkDefaultGroup] = useState("Guests");
  const [editingGuestId, setEditingGuestId] = useState<string | null>(null);
  const editGuest = useCallback((id: string | null) => {
    setKeepApartQuery("");
    setEditingGuestId(id);
  }, []);
  const [initialExportOptions, setInitialExportOptions] = useState<ExportOptions>();
  const [exportOpen, setExportOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const draggedGuestRef = useRef<string | null>(null);
  const [draggedGuestId, setDraggedGuestId] = useState<string | null>(null);
  const [dropTargetTableId, setDropTargetTableId] = useState<string | null>(null);
  const [capacityDraft, setCapacityDraft] = useState<string | null>(null);
  const [roomWidthDraft, setRoomWidthDraft] = useState<string | null>(null);
  const [roomDepthDraft, setRoomDepthDraft] = useState<string | null>(null);
  const [isDraggingItem, setIsDraggingItem] = useState(false);

  const roomRef = useRef<HTMLDivElement | null>(null);
  const dragTableRef = useRef<{
    pointerId: number;
    tableId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const dragLandmarkRef = useRef<{
    pointerId: number;
    landmarkId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Async-import safety: mirrors of the latest state plus a plan revision
  // counter that bumps on every full plan replacement (preset switch, JSON
  // import, reset, shared-draft adoption) so stale FileReader results are
  // dropped instead of written into a different plan.
  const planRef = useRef(plan);
  const sharedPreviewRef = useRef(sharedPreview);
  const hasUserEditsRef = useRef(hasUserEdits);
  const planRevisionRef = useRef(0);
  const importSeqRef = useRef(0);
  // Mirror of the CURRENTLY VISIBLE plan (shared preview when open, else the
  // local draft) — async callbacks read this, never stale closure state.
  const activePlanRef = useRef(activePlan);

  useEffect(() => {
    sharedPlanRef.current = sharedPreview;
    return () => { sharedPlanRef.current = null; };
  }, [sharedPreview, sharedPlanRef]);

  const showPreview = (next: SeatingPlan | null) => {
    sharedPreviewRef.current = next;
    activePlanRef.current = next ?? planRef.current;
    setSharedPreview(next);
  };

  const applyLocal = (snapshot: PlannerSnapshot) => {
    planRef.current = snapshot.plan;
    activePlanRef.current = sharedPreviewRef.current ?? snapshot.plan;
    hasUserEditsRef.current = snapshot.hasUserEdits;
    sampleGuestsActiveRef.current = snapshot.sampleGuestsActive;
    setPlan(snapshot.plan);
    setHasUserEdits(snapshot.hasUserEdits);
    setSampleGuestsActive(snapshot.sampleGuestsActive);
  };

  const clearGuestDragState = () => {
    draggedGuestRef.current = null;
    setDraggedGuestId(null);
    setDragSource(null);
    setDropTargetTableId(null);
    setDropTargetSeat(null);
  };

  const applyHistory = (next: HistoryState<PlannerSnapshot>) => {
    historyRef.current = next;
    setHistory(next);
  };

  const clearPointerDrag = () => {
    setGuides(null);
    dragTableRef.current = null;
    dragLandmarkRef.current = null;
    preDragSnapshotRef.current = null;
    positionRef.current = null;
    setPreviewPosition(null);
    setIsDraggingItem(false);
  };

  /**
   * Bump BOTH guards whenever the active plan identity changes (share hash
   * enter/switch/exit/invalid, preset switch, JSON import, reset, draft
   * adoption): every in-flight FileReader is invalidated immediately, so a
   * read that started against plan A can never write into plan B.
   */
  const invalidateActivePlan = () => {
    planRevisionRef.current += 1;
    importSeqRef.current += 1;
  };

  const resetTransientAndHistory = useCallback(() => {
    invalidateActivePlan();
    applyHistory(createHistoryState());
    clearPointerDrag();
    clearGuestDragState();
    setKeyboardTarget(null);
    setBatchAddOpen(false);
    setMoreMenuOpen(false);
    setMovingGuestId(null);
    setHighlightSeat(null);
    setSelectedLandmarkId(null);
    setCapacityDraft(null);
    setRoomWidthDraft(null);
    setRoomDepthDraft(null);
    editGuest(null);
    setConfirmState(null);
    setBulkOpen(false);
    setToast(null);
  }, [editGuest]);

  const clearDraft = (expected: DraftMeta | null) => {
    if (!expected) return;
    try {
      removeMatchingDraft(defaultPreset, expected);
      setStorageWarning(false);
    } catch {
      setStorageWarning(true);
    }
  };
  // Never leak a pending toast timer on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = (msg: string, undo?: { label: string; action: () => void }) => {
    setToast({ message: msg, undoLabel: undo?.label, onUndo: undo?.action });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), undo ? 5500 : 3400);
  };

  const userId = authenticated && user?.id ? user.id : null;
  const [planOrigin, setPlanOrigin] = useState<Origin>("sample");
  const planOriginRef = useRef<Origin>("sample");
  const [status, setStatus] = useState<SyncStatus>("idle");
  const [cloudPlans, setCloudPlans] = useState<CloudPlanSummary[]>([]);
  const [activeCloudPlanId, setActiveCloudPlanId] = useState<string | null>(null);
  const [isSwitchingChart, setSwitching] = useState(false);
  const [promptMigration, setPromptMigration] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const syncIntentRef = useRef(false);
  const recoveryRef = useRef<PendingReturnState["expiredCloudRecovery"]>(undefined);
  const draftRef = useRef<DraftMeta | null>(null);
  const lastLocalWrite = useRef<SeatingPlan | null>(null);
  const listEpochRef = useRef(0);
  const listWriteSeqRef = useRef(0);
  const deletedPlanIdsRef = useRef(new Set<string>());
  const listControllerRef = useRef<AbortController | null>(null);
  // session.epoch guards the workspace independently of the account list.
  const session = useRef({
    retriedAuth: false, signingOut: false,
    owner: null as string | null, expired: null as string | null, logoutEpoch,
    epoch: 0, hydration: "idle" as "idle" | "loading" | "ready" | "error",
    target: newTarget(), dirty: 0, saved: 0, status: "idle" as SyncStatus,
    timer: 0, controller: new AbortController(), flight: null as Promise<boolean> | null,
    switching: false, migration: null as DraftMeta | null, deleting: false,
  });

  useLayoutEffect(() => {
    session.current.signingOut = signingOut;
  }, [signingOut]);

  function origin(next: Origin) {
    planOriginRef.current = next;
    setPlanOrigin(next);
  }

  function syncStatus(next: SyncStatus) {
    if (next === "conflict") session.current.target.conflictPending = true;
    session.current.status = next;
    setStatus(next);
  }

  function lock(value: boolean) {
    session.current.switching = value;
    setSwitching(value);
    if (value) {
      clearPointerDrag();
      clearGuestDragState();
      importSeqRef.current++;
      if (menuRef.current) menuRef.current.open = false;
    }
  }

  function invalidateCloud() {
    const s = session.current;
    s.epoch++;
    clearTimeout(s.timer);
    s.controller.abort();
    s.controller = new AbortController();
    s.flight = null;
    s.deleting = false;
  }

  function remember(id: string | null, owner = session.current.owner) {
    if (!owner) return;
    const key = activeKey(owner, defaultPreset);
    try {
      if (id) localStorage.setItem(key, id);
      else localStorage.removeItem(key);
    } catch { /* Remembering the last chart is optional. */ }
  }

  function replaceWorkspace(next: PlannerSnapshot, source: Origin, target = newTarget()) {
    invalidateCloud();
    const s = session.current;
    s.retriedAuth = false;
    s.target = target;
    s.dirty = s.saved = 0;
    s.migration = null;
    lock(false);
    resetTransientAndHistory();
    origin(source);
    setPromptMigration(false);
    setActiveCloudPlanId(target.id);
    syncStatus(target.id ? "saved" : "idle");
    applyLocal(next);
    setSelectedTableId((sharedPreviewRef.current ?? next.plan).tables[0]?.id ?? null);
    if (source === "cloud") remember(target.id);
  }

  function closePreview() {
    if (!sharedPreviewRef.current) return;
    showPreview(null);
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }

  function bindChart({ plan, ...summary }: CloudPlanDetail) {
    closePreview();
    replaceWorkspace({ plan, hasUserEdits: true, sampleGuestsActive: false }, "cloud",
      { id: summary.id, revision: summary.revision, clientDraftId: null, conflictPending: false });
    upsert(summary);
  }

  function upsert(summary: CloudPlanSummary) {
    listWriteSeqRef.current++;
    setCloudPlans(rows => [summary, ...rows.filter(row => row.id !== summary.id)].sort(compareCloudPlanSummaries));
  }

  function starter(built = getPresetById(defaultPreset).build()) {
    if (planOriginRef.current === "local") clearDraft(draftRef.current);
    closePreview();
    remember(null, session.current.owner ?? session.current.expired);
    session.current.expired = null;
    draftRef.current = null;
    replaceWorkspace({ plan: built, hasUserEdits: false, sampleGuestsActive: true }, "sample");
  }

  function removeSummary(id: string) {
    listWriteSeqRef.current++;
    deletedPlanIdsRef.current.add(id);
    setCloudPlans(rows => rows.filter(row => row.id !== id));
  }

  function invalidateList() {
    listEpochRef.current++;
    listControllerRef.current?.abort();
    deletedPlanIdsRef.current = new Set();
    session.current.hydration = "idle";
  }

  function teardown(endIdentity: boolean) {
    const s = session.current;
    remember(null, s.owner ?? s.expired);
    const previous = s.owner ?? s.expired;
    if (endIdentity && previous) clearPendingCloudFailure(previous);
    s.owner = s.expired = null;
    invalidateList();
    syncIntentRef.current = false;
    recoveryRef.current = undefined;
    setRecovering(false);
    setCloudPlans([]);
    setLoadFailed(false);
    setExportOpen(false);
    setInitialExportOptions(undefined);
    setBulkText("");
    setBulkDefaultGroup("Guests");
    setNewGuestName("");
    setNewGuestGroup("Guests");
    setNewGuestHousehold("");
    setSearchQuery("");
    const draft = readDraft(defaultPreset);
    draftRef.current = draft?.meta ?? null;
    replaceWorkspace(draft ?? { plan: getPresetById(defaultPreset).build(),
      hasUserEdits: false, sampleGuestsActive: true }, draft ? "local" : "sample");
  }

  function flushCloudSave(force = false): Promise<boolean> {
    const s = session.current;
    if (s.flight) return s.flight;
    if (s.dirty === s.saved) return Promise.resolve(true);
    const { owner, target, controller } = s;
    if (!owner || s.deleting || (!force && paused(s.status))) return Promise.resolve(false);
    clearTimeout(s.timer);
    const current = cloudSessionGuard(s);
    async function drain(user: string) {
      while (current() && s.dirty > s.saved) {
        const version = s.dirty;
        const snapshot = planRef.current;
        syncStatus("saving");
        try {
          const summary = await runQueuedCloudSave(user, () =>
            persistTargetSnapshot(target, snapshot, { owner: user, signal: controller.signal, force }));
          if (!current()) return false;
          force = false;
          s.retriedAuth = false;
          s.saved = version;
          setActiveCloudPlanId(summary.id);
          remember(summary.id);
          upsert(summary);
          if (s.saved === s.dirty) {
            if (summary.title !== planRef.current.title) {
              planRef.current = { ...planRef.current, title: summary.title };
              if (!sharedPreviewRef.current) activePlanRef.current = planRef.current;
              setPlan(planRef.current);
            }
            if (s.migration) clearDraft(s.migration);
            s.migration = null;
            syncStatus("saved");
          }
        } catch (err) {
          if (!current()) return false;
          setActiveCloudPlanId(target.id);
          const failure = cloudFailureStatus(err);
          if (version !== s.dirty && (failure === "error" || failure === "payload-too-large")) continue;
          syncStatus(failure);
          if (failure === "session-expired") {
            s.expired = user;
            invalidateList();
            if (!s.retriedAuth) {
              s.retriedAuth = true;
              void refreshAuth();
            }
          } else if (failure === "deleted-remotely" && target.id) removeSummary(target.id);
          return false;
        }
      }
      return current();
    }
    s.flight = drain(owner).finally(() => { if (current()) s.flight = null; });
    return s.flight;
  }

  function edited() {
    const s = session.current;
    if (planOriginRef.current === "sample") {
      origin(s.owner ? "cloud" : "local");
      if (s.owner) s.target = newTarget(crypto.randomUUID());
    }
    if (planOriginRef.current !== "cloud") return;
    s.dirty++;
    if (paused(s.status) && s.status !== "error" && s.status !== "payload-too-large") return;
    syncStatus("saving");
    clearTimeout(s.timer);
    s.timer = window.setTimeout(() => void flushCloudSave(), 1200);
  }

  function migrate() {
    const s = session.current;
    if (sharedPreviewRef.current || !s.owner || s.switching || planOriginRef.current !== "local") return;
    setPromptMigration(false);
    s.migration = draftRef.current;
    s.target = newTarget(s.migration?.draftId ?? crypto.randomUUID());
    origin("cloud");
    s.dirty++;
    void flushCloudSave();
  }

  function resumeCloudSave() {
    if (session.current.target.conflictPending) {
      syncStatus("conflict");
      return;
    }
    syncStatus("idle");
    void flushCloudSave();
  }

  async function hydrateCloud(owner: string) {
    const s = session.current;
    const retryList = s.hydration === "error";
    s.owner = owner;
    s.hydration = "loading";
    setRecovering(true);
    setLoadFailed(false);
    listControllerRef.current?.abort();
    const controller = new AbortController();
    listControllerRef.current = controller;
    const listEpoch = ++listEpochRef.current;
    const current = () => listEpoch === listEpochRef.current && s.owner === owner;
    const workspace = cloudSessionGuard(s);
    try {
      await waitForPendingCloudSaves(owner);
      if (!current()) return;
      const failure = takePendingCloudFailure(owner);
      const recovery = recoveryRef.current;
      if (failure) {
        closePreview();
        replaceWorkspace({ plan: failure.plan, hasUserEdits: true, sampleGuestsActive: false }, "cloud", failure.target);
        s.dirty++;
        syncStatus(failure.status);
        if (failure.status === "session-expired") {
          s.expired = owner;
          s.retriedAuth = true;
          invalidateList();
          setRecovering(false);
          void refreshAuth();
          return;
        }
      } else if (recovery?.userId === owner) {
        let recovered;
        try { recovered = validateImportedPlan(JSON.parse(recovery.planJson)); } catch { /* Invalid snapshot */ }
        if (recovered) {
          closePreview();
          replaceWorkspace({ plan: recovered, hasUserEdits: true, sampleGuestsActive: false }, "cloud",
            { id: recovery.planId, revision: recovery.revision, clientDraftId: recovery.clientDraftId,
              conflictPending: recovery.conflictPending });
          s.dirty++;
          resumeCloudSave();
          recoveryRef.current = undefined;
          clearExpiredCloudRecovery();
        }
      } else if (s.expired === owner && s.status === "session-expired") {
        s.expired = null;
        resumeCloudSave();
      }
      setRecovering(false);
      const writeSeq = listWriteSeqRef.current;
      const { plans } = await listCloudPlans(controller.signal, owner);
      if (!current()) return;
      s.hydration = "ready";
      const deleted = new Set(deletedPlanIdsRef.current);
      const changed = writeSeq !== listWriteSeqRef.current;
      const available = plans.filter(row => !deleted.has(row.id)).sort(compareCloudPlanSummaries);
      setCloudPlans(rows => {
        if (!changed) return available;
        const merged = new Map(available.map(row => [row.id, row]));
        for (const row of rows) {
          if (!deleted.has(row.id) && row.revision > (merged.get(row.id)?.revision ?? 0)) merged.set(row.id, row);
        }
        return [...merged.values()].sort(compareCloudPlanSummaries);
      });
      if (!workspace()) return;
      if (retryList && planOriginRef.current === "cloud" && s.status === "error" && s.dirty > s.saved) {
        syncStatus("idle");
        void flushCloudSave();
        return;
      }
      const intent = syncIntentRef.current;
      syncIntentRef.current = false;
      if (sharedPreviewRef.current || s.switching) return;
      if (planOriginRef.current === "local") {
        if (intent) migrate();
        else setPromptMigration(true);
        return;
      }
      const untouched = () => current() && workspace() && !sharedPreviewRef.current && !hasUserEditsRef.current &&
        planOriginRef.current === "sample" && !s.switching;
      if (!untouched()) return;
      let remembered: string | null = null;
      try { remembered = localStorage.getItem(activeKey(owner, defaultPreset)); } catch { /* Optional */ }
      const candidate = available.find(p => p.id === remembered) ?? available.find(p => p.presetId === defaultPreset)
        ?? (window.location.pathname === "/" ? available[0] : undefined);
      if (!candidate) return;
      const { plan } = await getCloudPlan(candidate.id, { owner, signal: controller.signal });
      if (untouched()) bindChart(plan);
    } catch {
      if (!current()) return;
      s.hydration = "error";
      setLoadFailed(true);
      setRecovering(false);
    }
  }

  useLayoutEffect(() => {
    if (!hydrated || checkoutBusy) return;
    const pending = peekPendingReturn();
    if (!pending || pending.pathname !== window.location.pathname ||
        pending.autoCheckout || pending.pendingCheckoutId) return;
    if (pending.syncIntent === true) syncIntentRef.current = true;
    consumePendingReturn();
    if (pending.reopenExport) {
      const timer = window.setTimeout(() => {
        setInitialExportOptions(pending.exportOptions);
        setExportOpen(true);
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [hydrated, checkoutBusy, hasPro]);

  useLayoutEffect(() => {
    if (authErrorEpoch > 0 || new URLSearchParams(window.location.search).has("auth_error")) {
      syncIntentRef.current = false;
    }
  }, [authErrorEpoch]);

  const reconcileIdentity = useEffectEvent(() => {
    const s = session.current;
    if (s.logoutEpoch !== logoutEpoch) {
      s.logoutEpoch = logoutEpoch;
      teardown(true);
    }
    if (!hydrated || authStatus === "offline") return;
    if (!userId) {
      if (authStatus !== "anonymous") return;
      syncIntentRef.current = false;
      if (!s.owner) return;
      if (recoveryRef.current) {
        invalidateList();
        s.owner = null;
        setRecovering(true);
        return;
      }
      if (planOriginRef.current === "cloud" && (s.dirty > s.saved || s.expired)) {
        invalidateCloud();
        s.expired = s.owner;
        s.owner = null;
        invalidateList();
        setRecovering(false);
        lock(false);
        setCloudPlans([]);
        setLoadFailed(false);
        setConfirmState(null);
        syncStatus("session-expired");
      } else teardown(false);
      return;
    }
    if ((s.owner && s.owner !== userId) || (s.expired && s.expired !== userId)) teardown(true);
    if (recoveryRef.current && recoveryRef.current.userId !== userId) {
      recoveryRef.current = undefined;
      clearExpiredCloudRecovery();
      setRecovering(false);
    }
    if (s.owner !== userId || s.hydration === "idle") {
      void hydrateCloud(userId);
    }
  });
  // A successful /me refresh supplies a fresh user object even for the same account.
  useLayoutEffect(() => { reconcileIdentity(); }, [userId, user, logoutEpoch, authStatus, hydrated, checkoutBusy, hasPro]);

  const flush = useEffectEvent(() => flushCloudSave());
  useEffect(() => {
    const s = session.current;
    const dirty = () => planOriginRef.current === "cloud" && s.dirty > s.saved;
    beforeLogoutRef.current = async () => {
      if (s.switching) return false;
      importSeqRef.current++;
      clearPointerDrag();
      clearGuestDragState();
      return !dirty() || await flush() || window.confirm("Discard unsaved changes and sign out?");
    };
    const hide = () => { if (document.hidden && dirty()) void flush(); };
    const warn = (event: BeforeUnloadEvent) => { if (dirty()) event.preventDefault(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("beforeunload", warn);
    return () => {
      beforeLogoutRef.current = null;
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("beforeunload", warn);
      clearTimeout(s.timer);
      s.epoch++;
      invalidateList();
      const owner = s.owner ?? s.expired;
      if (owner && dirty() && !s.deleting) {
        const snapshot = planRef.current;
        const { migration, target, status } = s;
        const stillValid = cloudFailureGuard(owner);
        const record = (status: CloudFailureStatus, message: string) => {
          if (stillValid()) recordPendingCloudFailure(owner, { target, plan: snapshot, status, message, createdAt: Date.now() });
        };
        if (paused(status)) record(status, status);
        else void runQueuedCloudSave(owner, async () => {
          if (!stillValid()) return;
          try {
            await persistTargetSnapshot(target, snapshot, { owner });
          } catch (err) {
            record(cloudFailureStatus(err), err instanceof Error ? err.message : "Save failed");
            return;
          }
          try { if (migration) removeMatchingDraft(defaultPreset, migration); } catch { /* Storage blocked */ }
        });
      } else if (!s.deleting) {
        s.controller.abort();
        s.controller = new AbortController();
      }
    };
  }, [beforeLogoutRef, defaultPreset]);

  async function switchChart(action: () => Promise<void> | void, discard = false) {
    const s = session.current;
    if (s.switching || s.signingOut) return;
    const epoch = s.epoch;
    lock(true);
    try {
      if (!discard && !await flushCloudSave()) {
        if (epoch !== s.epoch) return;
        setConfirmState({
          title: "Discard unsaved changes?", body: "Your latest edits could not be saved. Download a JSON backup first to keep them.",
          confirmLabel: "Discard changes", onConfirm: () => {
            setConfirmState(null);
            if (epoch === s.epoch) void switchChart(action, true);
          },
        });
        return;
      }
      if (epoch === s.epoch) await action();
    } catch (err) {
      if (epoch !== s.epoch) return;
      showToast(err instanceof ApiClientError && err.code === "PLAN_LIMIT_REACHED"
        ? "20/20 cloud chart limit reached. Delete a chart in My Charts."
        : "Could not open this chart. Check your connection and try again.");
    } finally {
      if (epoch === s.epoch) lock(false);
    }
  }

  async function openChart(id: string) {
    const current = cloudSessionGuard(session.current);
    const { owner, controller } = session.current;
    if (!owner) return;
    const { plan } = await getCloudPlan(id, { owner, signal: controller.signal });
    if (current()) bindChart(plan);
  }

  function createChart(snapshot: SeatingPlan) {
    void switchChart(async () => {
      const current = cloudSessionGuard(session.current);
      const { owner, controller } = session.current;
      if (!owner) return;
      const target = newTarget(crypto.randomUUID());
      const summary = await runQueuedCloudSave(owner, () =>
        persistTargetSnapshot(target, snapshot, { owner, signal: controller.signal }));
      if (current()) {
        bindChart({ ...summary, plan: { ...snapshot, title: summary.title, updatedAt: summary.updatedAt } });
      }
    });
  }

  async function removeChart(id: string) {
    setConfirmState(null);
    const s = session.current;
    const owner = s.owner;
    if (!owner || s.switching) return;
    const active = id === s.target.id;
    if (active) {
      invalidateCloud();
      s.deleting = true;
    }
    lock(true);
    const { epoch, controller } = s;
    try {
      await runQueuedCloudSave(owner, () => deleteCloudPlan(id, { owner, signal: controller.signal }));
      if (epoch !== s.epoch) return;
      removeSummary(id);
      if (!active) {
        if (s.status === "limit-reached") syncStatus("idle");
        return;
      }
      const remaining = cloudPlans.filter(row => row.id !== id);
      const next = remaining.find(row => row.presetId === defaultPreset) ?? remaining[0];
      starter();
      if (next) void switchChart(() => openChart(next.id));
    } catch {
      if (epoch !== s.epoch) return;
      if (active && s.dirty > s.saved && s.status === "saving") syncStatus("error");
      showToast("Could not delete this chart. Please try again.");
    } finally {
      if (epoch === s.epoch) {
        s.deleting = false;
        lock(false);
      }
    }
  }

  function retrySave(force = false) {
    if (session.current.switching || session.current.signingOut) return;
    syncStatus("idle");
    void flushCloudSave(force);
  }

  function signIn(recover: boolean) {
    const { owner, expired, target, status } = session.current;
    const pathname = window.location.pathname;
    const previous = expired ?? owner;
    if (recover && !previous) return;
    savePendingReturn({ pathname, reopenExport: false,
      ...(recover && previous ? { expiredCloudRecovery: {
        userId: previous, planId: target.id, revision: target.revision,
        conflictPending: Boolean(target.conflictPending || status === "conflict"),
        clientDraftId: target.clientDraftId, planJson: JSON.stringify(planRef.current),
      } } : { syncIntent: true }),
    });
    if (recover && peekPendingReturn()?.expiredCloudRecovery?.planJson !== JSON.stringify(planRef.current)) {
      showToast("Cannot store recovery data in this tab. Download a JSON backup first.");
      return;
    }
    window.location.assign(buildGoogleLoginUrl(pathname));
  }

  // Hydrate from localStorage + inspect #plan= share hash WITHOUT overwriting local draft
  useEffect(() => {
    let cancelled = false;
    const readShareHash = () => {
      try {
        const hash = window.location.hash;
        if (!hash.startsWith("#plan=")) {
          // Leaving (or never having) a share link must actually exit the preview
          if (sharedPreviewRef.current) {
            resetTransientAndHistory();
            showPreview(null);
            setSelectedTableId(planRef.current.tables[0]?.id ?? null);
            showToast("Share link closed — back to your chart.");
          }
          return;
        }
        const token = hash.slice("#plan=".length);
        const decoded = token ? decodePlanFromShareToken(token) : null;
        if (decoded) {
          // Entering OR switching a share preview changes the active plan:
          // invalidate every in-flight import bound to the previous identity.
          resetTransientAndHistory();
          showPreview(decoded);
          setSelectedTableId(decoded.tables[0]?.id ?? null);
          return;
        }
        if (sharedPreviewRef.current) {
          resetTransientAndHistory();
          showPreview(null);
          setSelectedTableId(planRef.current.tables[0]?.id ?? null);
        }
        showToast("That shared link is incomplete or invalid. Showing your chart.");
      } catch {
        showToast("Could not read shared link. Showing your chart.");
      }
    };

    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      const draft = readDraft(defaultPreset);
      if (draft) {
        draftRef.current = draft.meta;
        origin("local");
        applyLocal(draft);
        setSelectedTableId(draft.plan.tables[0]?.id ?? null);
      }

      const pending = peekPendingReturn();
      if (pending?.expiredCloudRecovery) {
        recoveryRef.current = pending.expiredCloudRecovery;
        setRecovering(true);
      }
      const returning = pending?.pathname === window.location.pathname;
      if (returning && pending.sharedHash?.startsWith("#plan=") && !window.location.hash) {
        window.history.replaceState(window.history.state, "", pending.sharedHash);
      }
      let restored: SeatingPlan | null = null;
      if (returning && pending.sharedPlanSnapshot &&
          (!window.location.hash || window.location.hash === pending.sharedHash)) {
        try { restored = validateImportedPlan(JSON.parse(pending.sharedPlanSnapshot)); }
        catch { /* Fall back to the original share link. */ }
      }
      if (restored) {
        resetTransientAndHistory();
        showPreview(restored);
        setSelectedTableId(restored.tables[0]?.id ?? null);
      } else {
        readShareHash();
      }
      setHydrated(true);
    });

    window.addEventListener("hashchange", readShareHash);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("hashchange", readShareHash);
    };
  }, [defaultPreset, resetTransientAndHistory]);

  useEffect(() => {
    if (!studioMode || recovering) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [studioMode, recovering]);
  // Persist local draft ONLY after real user edits, outside shared preview, and
  // not mid-drag. Storage failures surface as a persistent warning instead of
  // silently pretending the draft was saved.
  useEffect(() => {
    if (planOrigin !== "local" || planOriginRef.current !== "local" || !hydrated || sharedPreview || !hasUserEdits || isDraggingItem) return;
    try {
      if (lastLocalWrite.current === plan) return;
      const meta = { draftId: draftRef.current?.draftId ?? crypto.randomUUID(), updatedAt: plan.updatedAt };
      draftRef.current = meta;
      const metaKey = getSampleMetaKey(defaultPreset);
      if (!sampleGuestsActive) window.localStorage.removeItem(metaKey);
      window.localStorage.setItem(getStorageKey(defaultPreset), JSON.stringify(plan));
      window.localStorage.setItem(metaKey, JSON.stringify({ ...meta, sampleGuestsActive }));
      lastLocalWrite.current = plan;
      if (storageWarning) {
        window.setTimeout(() => setStorageWarning(false), 0);
      }
    } catch {
      if (!storageWarning) {
        window.setTimeout(() => setStorageWarning(true), 0);
      }
    }
  }, [planOrigin, plan, sampleGuestsActive, hydrated, sharedPreview, hasUserEdits, isDraggingItem, defaultPreset, storageWarning]);

  // Extended virtual canvas height (60-table layouts grow past the default room)
  const canvasH = useMemo(
    () => getPlanCanvasHeight(activePlan.tables, activePlan.landmarks),
    [activePlan.tables, activePlan.landmarks]
  );

  const snapshot = (): PlannerSnapshot => ({
    plan: activePlanRef.current,
    hasUserEdits: hasUserEditsRef.current,
    sampleGuestsActive: sampleGuestsActiveRef.current,
  });

  const applySnapshot = (next: PlannerSnapshot) => {
    if (session.current.switching || session.current.signingOut || recovering) return;
    const plan = { ...next.plan, updatedAt: new Date().toISOString() };
    if (sharedPreviewRef.current) return showPreview(plan);
    applyLocal({ ...next, hasUserEdits: true, plan });
    edited();
  };

  const commitPlan = (
    updater: (prev: SeatingPlan) => SeatingPlan,
    opts: { actionTag?: string; coalesceKey?: string; nextSampleGuestsActive?: boolean; nextHasUserEdits?: boolean } = {}
  ) => {
    if (session.current.switching || session.current.signingOut || recovering) return false;
    const current = snapshot();
    // A CSV may finish while the pointer is down. Preserve it as a separate step.
    const prev = preDragSnapshotRef.current?.plan === current.plan ? preDragSnapshotRef.current : current;
    const next = updater(prev.plan);
    if (next === prev.plan) return false;
    applyHistory(recordHistory(historyRef.current, prev, opts));
    applySnapshot({
      plan: next,
      hasUserEdits: opts.nextHasUserEdits ?? true,
      sampleGuestsActive: opts.nextSampleGuestsActive ?? prev.sampleGuestsActive,
    });
    if (opts.actionTag && !sharedPreviewRef.current) {
      trackEvent("planner_action", { action_type: opts.actionTag, preset_id: prev.plan.presetId });
    }
    return true;
  };

  const commitGuests = (guests: Guest[], actionTag: string) =>
    commitPlan((prev) => ({ ...prev, guests }), { actionTag, nextSampleGuestsActive: false });

  const travel = (step: typeof stepUndo<PlannerSnapshot>) => {
    if (session.current.switching || session.current.signingOut || recovering || isDraggingItem || dragTableRef.current || dragLandmarkRef.current || Boolean(draggedGuestRef.current)) return;
    const result = step(historyRef.current, snapshot());
    if (!result) return;
    importSeqRef.current += 1;
    applyHistory(result.history);
    applySnapshot(result.next);
    setMovingGuestId(null);
    setKeyboardTarget(null);
    setHighlightSeat(null);
    setCapacityDraft(null);
  };

  const handleUndo = () => {
    travel(stepUndo);
  };
  const handleRedo = () => {
    travel(stepRedo);
  };

  const editingGuest = useMemo(
    () => activePlan.guests.find((g) => g.id === editingGuestId) ?? null,
    [activePlan.guests, editingGuestId]
  );

  const clearGuestSelection = () => {
    editGuest(null);
    setMovingGuestId(null);
  };

  const startBlank = () => {
    if (session.current.switching || session.current.signingOut) return;
    clearGuestSelection();
    importSeqRef.current += 1;
    commitPlan((prev) => ({ ...prev, guests: [], title: "My Seating Chart", subtitle: "" }),
      { nextSampleGuestsActive: false, nextHasUserEdits: true });
    setGuestFilter("all");
    setSearchQuery("");
    setMobileTab("guests");
  };

  // Derived metrics
  const conflicts = useMemo(() => findTableConflicts(activePlan.guests), [activePlan.guests]);
  const conflictTableIds = useMemo(() => new Set(conflicts.map((c) => c.tableId)), [conflicts]);
  const conflictGuestIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of conflicts) {
      ids.add(c.guestA.id);
      ids.add(c.guestB.id);
    }
    return ids;
  }, [conflicts]);

  const splitHouseholds = useMemo(
    () => findSplitHouseholds(activePlan.guests),
    [activePlan.guests]
  );
  const splitGuestIds = useMemo(() => {
    const ids = new Set<string>();
    for (const w of splitHouseholds) {
      w.guestIds.forEach((id) => ids.add(id));
    }
    return ids;
  }, [splitHouseholds]);

  const totalSeats = useMemo(
    () => activePlan.tables.reduce((sum, t) => sum + t.capacity, 0),
    [activePlan.tables]
  );
  const seatedCount = useMemo(
    () => activePlan.guests.filter((g) => Boolean(g.tableId)).length,
    [activePlan.guests]
  );
  const entreeSummary = useMemo(
    () => computeEntreeSummary(activePlan.guests),
    [activePlan.guests]
  );
  const needsSummary = useMemo(
    () => computeSpecialNeedsSummary(activePlan.guests),
    [activePlan.guests]
  );
  const specialNeedsGuestCount = useMemo(
    () => activePlan.guests.filter((g) => g.needs.length > 0).length,
    [activePlan.guests]
  );

  const tableMap = useMemo(
    () => new Map(activePlan.tables.map((t) => [t.id, t])),
    [activePlan.tables]
  );

  const seatNumbers = useMemo(() => {
    const numbers = new Map<string, number>();
    for (const table of activePlan.tables) {
      buildSeatSlotMap(table, activePlan.guests).forEach((g, index) => {
        if (g) numbers.set(g.id, index + 1);
      });
    }
    return numbers;
  }, [activePlan.tables, activePlan.guests]);

  const selectedTable = useMemo(
    () => activePlan.tables.find((t) => t.id === selectedTableId) ?? activePlan.tables[0] ?? null,
    [activePlan.tables, selectedTableId]
  );

  const selectedLandmark = useMemo(
    () => activePlan.landmarks.find((l) => l.id === selectedLandmarkId) ?? null,
    [activePlan.landmarks, selectedLandmarkId]
  );

  const filteredGuests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activePlan.guests.filter((g) => {
      if (guestFilter === "unseated" && g.tableId) return false;
      if (guestFilter === "seated" && !g.tableId) return false;
      if (guestFilter === "needs" && g.needs.length === 0) return false;
      if (guestFilter === "conflicts" && !conflictGuestIds.has(g.id)) return false;
      if (guestFilter === "split" && !splitGuestIds.has(g.id)) return false;
      if (q) {
        const needsText = g.needs.map((n) => SPECIAL_NEED_LABELS[n].label).join(" ");
        const hay = `${g.name} ${g.group} ${g.household} ${ENTREE_LABELS[g.entree].label} ${needsText} ${g.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activePlan.guests, guestFilter, searchQuery, conflictGuestIds, splitGuestIds]);

  const bulkParsedPreview = useMemo(
    () => parseGuestLines(bulkText, bulkDefaultGroup),
    [bulkText, bulkDefaultGroup]
  );

  // Guest mutations
  const handleAddGuest = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newGuestName.trim();
    if (!trimmed) return;
    if (activePlan.guests.length >= 400) {
      showToast("Maximum of 400 guests per chart reached.");
      return;
    }
    const guest: Guest = {
      id: makeId("g"),
      name: trimmed.slice(0, 80),
      group: newGuestGroup.trim().slice(0, 40) || "Guests",
      household: newGuestHousehold.trim().slice(0, 48),
      entree: newGuestEntree,
      needs: [],
      notes: "",
      tableId: null,
      seatIndex: null,
      locked: false,
      avoidIds: [],
    };
    commitGuests([guest, ...activePlan.guests], "add_guest");
    setNewGuestName("");
    setNewGuestEntree("standard");
    showToast(`Added ${guest.name}`);
  };

  const handleImportBulkGuests = () => {
    if (bulkParsedPreview.length === 0) return;
    const roomLeft = bulkReplace ? 400 : Math.max(0, 400 - activePlan.guests.length);
    if (roomLeft === 0) {
      showToast("Guest limit (400) reached. Remove guests before importing more.");
      return;
    }
    const toAdd: Guest[] = bulkParsedPreview.slice(0, roomLeft).map((item) => ({
      id: makeId("g"),
      name: item.name,
      group: item.group,
      household: item.household,
      entree: item.entree,
      needs: item.needs,
      notes: item.notes,
      tableId: null,
      seatIndex: null,
      locked: false,
      avoidIds: [],
    }));
    importSeqRef.current += 1;
    if (bulkReplace) clearGuestSelection();
    commitGuests(bulkReplace ? toAdd : [...toAdd, ...activePlan.guests], "bulk_paste");
    setBulkText("");
    setBulkOpen(false);
    const skipped = bulkParsedPreview.length - toAdd.length;
    showToast(
      `Added ${toAdd.length} ${toAdd.length === 1 ? "guest" : "guests"}.${
        skipped > 0 ? ` ${skipped} skipped (400-guest limit).` : ""
      }`
    );
  };

  const handleUploadRsvpCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || session.current.switching || session.current.signingOut) return;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      showToast("That CSV file is over 2MB — too large to import. Split the list and try again.");
      return;
    }
    // Bind this read to the current plan revision and import sequence so a
    // preset switch or re-import mid-read silently discards the stale result.
    const revision = planRevisionRef.current;
    const seq = ++importSeqRef.current;
    const defaultGroup = bulkDefaultGroup || "Guests";
    const reader = new FileReader();
    reader.onload = () => {
      if (session.current.switching || session.current.signingOut) return;
      if (planRevisionRef.current !== revision || importSeqRef.current !== seq) return;
      const text = String(reader.result || "");
      const summary = parseRsvpCsv(text, defaultGroup);
      if (summary.error) {
        showToast(summary.error);
        return;
      }
      if (summary.guests.length === 0) {
        const noNameNote =
          summary.skippedNoName > 0 ? ` ${summary.skippedNoName} unnamed row(s) were skipped.` : "";
        showToast(`No attending guests found in that CSV file.${noNameNote}`);
        return;
      }
      // Deterministic pre-computation against the LATEST visible plan — the
      // capacity, the applied count, and the guest array are all decided HERE,
      // never mutated inside a React state updater.
      const currentPlan = activePlanRef.current;
      const shouldReplace = !sharedPreviewRef.current && sampleGuestsActiveRef.current;
      const roomLeft = shouldReplace ? 400 : Math.max(0, 400 - currentPlan.guests.length);
      if (roomLeft === 0) {
        showToast("Guest limit (400) reached. Remove guests before importing CSV.");
        return;
      }
      const applied = Math.min(summary.guests.length, roomLeft);
      const toAdd: Guest[] = summary.guests.slice(0, applied).map((item) => ({
        id: makeId("g"),
        name: item.name,
        group: item.group,
        household: item.household,
        entree: item.entree,
        needs: item.needs,
        notes: item.notes,
        tableId: null,
        seatIndex: null,
        locked: false,
        avoidIds: [],
      }));
      if (shouldReplace) clearGuestSelection();
      commitGuests(shouldReplace ? toAdd : [...toAdd, ...currentPlan.guests], "import_rsvp_csv");
      setBulkOpen(false);
      const sourceLabel =
        summary.detectedSource === "the-knot"
          ? "The Knot CSV"
          : summary.detectedSource === "zola"
            ? "Zola CSV"
            : "CSV";
      const declinedNote =
        summary.skippedDeclined > 0
          ? ` (${summary.skippedDeclined} declined skipped)`
          : "";
      const capSkipped = summary.guests.length - applied;
      const capNote = capSkipped > 0 ? ` ${capSkipped} skipped (400-guest limit).` : "";
      const noNameNote =
        summary.skippedNoName > 0 ? ` ${summary.skippedNoName} unnamed row(s) skipped.` : "";
      showToast(
        `Imported ${applied} guests from ${sourceLabel}${declinedNote}.${capNote}${noNameNote}`
      );
    };
    reader.readAsText(file);
  };

  const selectTable = (id: string, seat?: number) => {
    setSelectedTableId(id);
    setSelectedLandmarkId(null);
    setCapacityDraft(null);
    setHighlightSeat(seat === undefined ? null : `${id}:${seat}`);
  };

  const activateCanvasTable = (id: string, seat?: number) => {
    selectTable(id, seat);
    setKeyboardTarget({ kind: "table", id });
  };

  const assignGuestToTable = (guestId: string, tableId: string | null, sidebar = false, seat?: number) => {
    const { guests, tables } = activePlan;
    const guest = guests.find((g) => g.id === guestId);
    if (!guest) return false;
    if (tableId === null || (sidebar && moveHouseholdsTogether && guest.household.trim())) {
      const result = assignHouseholdToTable(guests, tables, guestId, tableId);
      if (result.reason === "insufficient-seats") {
        showToast(`Need ${result.neededSeats} seats together, only ${result.openSeats} open.`);
        return false;
      }
      if (!result.movedCount || !commitGuests(result.guests, tableId ? "assign_guest" : "unseat_guest")) return false;
      if (tableId) {
        if (result.hadInternalConflict) showToast("Keep-apart rule — only the selected guest can move.");
        else if (result.skippedLockedCount) showToast(`Moved ${result.movedCount}. Kept ${result.skippedLockedCount} locked in place.`);
        else if (result.movedCount > 1) showToast(`Moved ${result.movedCount} guests together.`);
      }
    } else {
      const result = moveOrSwapSeat(guests, tables, guestId, tableId, seat);
      if (!result.changed) {
        if (result.reason === "table-full") showToast("This table is full. Choose another table.");
        return false;
      }
      if (!commitGuests(result.guests, "assign_guest")) return false;
      if (result.swappedWithName) showToast(`${result.swappedWithName} ${guest.tableId ? "swapped seats" : "is now unseated"}.`);
    }
    setMovingGuestId(null);
    return true;
  };

  const beginGuestDrag = (e: React.DragEvent, id: string, source: DragSource) => {
    e.dataTransfer.setData("text/plain", id);
    e.dataTransfer.effectAllowed = "move";
    draggedGuestRef.current = id;
    setDraggedGuestId(id);
    setDragSource(source);
  };

  const dropGuest = (e: React.DragEvent, tableId: string, seat?: number) => {
    e.preventDefault();
    e.stopPropagation();
    clearGuestDragState();
    if (!draggedGuestId || !dragSource) return;
    if (!assignGuestToTable(draggedGuestId, tableId, dragSource === "sidebar" && seat === undefined, seat)) return;
    selectTable(tableId, seat);
  };

  const seatDropProps = (id: string, seat: number) => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (draggedGuestId) setDropTargetSeat(`${id}:${seat}`);
    },
    onDragLeave: () => setDropTargetSeat(null),
    onDrop: (e: React.DragEvent) => dropGuest(e, id, seat),
  });

  const toggleGuestLock = (guestId: string) => {
    commitPlan(
      (prev) => ({
        ...prev,
        guests: prev.guests.map((g) =>
          g.id === guestId && g.tableId ? { ...g, locked: !g.locked } : g
        ),
      }),
      { actionTag: "toggle_lock", nextSampleGuestsActive: false }
    );
  };

  const toggleGuestNeed = (guestId: string, need: SpecialNeedTag) => {
    commitPlan((prev) => ({
      ...prev,
      guests: prev.guests.map((g) => {
        if (g.id !== guestId) return g;
        const exists = g.needs.includes(need);
        return {
          ...g,
          needs: exists ? g.needs.filter((n) => n !== need) : [...g.needs, need],
        };
      }),
    }), { nextSampleGuestsActive: false });
  };

  const handleDeleteGuest = (guestId: string) => {
    const removed = activePlan.guests.find((g) => g.id === guestId);
    if (!removed) return;

    commitPlan(
      (prev) => ({
        ...prev,
        guests: prev.guests
          .filter((g) => g.id !== guestId)
          .map((g) => ({
            ...g,
            avoidIds: g.avoidIds.filter((id) => id !== guestId),
          })),
      }),
      { actionTag: "delete_guest", nextSampleGuestsActive: false }
    );
    if (editingGuestId === guestId) editGuest(null);
    const expectedHistoryVersion = historyRef.current.version;
    showToast(`Removed ${removed.name}`, {
      label: "Undo",
      action: () => {
        if (historyRef.current.version !== expectedHistoryVersion) {
          showToast("Other edits happened since — use ⌘Z to step back.");
          return;
        }
        handleUndo();
      },
    });
  };

  const handleToggleAvoid = (guestId: string, otherId: string) => {
    commitPlan((prev) => {
      const target = prev.guests.find((g) => g.id === guestId);
      const already = target?.avoidIds.includes(otherId) ?? false;
      return {
        ...prev,
        guests: prev.guests.map((g) => {
          if (g.id === guestId) {
            return {
              ...g,
              avoidIds: already
                ? g.avoidIds.filter((id) => id !== otherId)
                : [...g.avoidIds, otherId],
            };
          }
          if (g.id === otherId) {
            return {
              ...g,
              avoidIds: already
                ? g.avoidIds.filter((id) => id !== guestId)
                : g.avoidIds.includes(guestId)
                  ? g.avoidIds
                  : [...g.avoidIds, guestId],
            };
          }
          return g;
        }),
      };
    }, { actionTag: "update_conflict_rule", nextSampleGuestsActive: false });
  };

  // Table mutations
  const handleAddTable = (shape: TableShape) => {
    if (activePlan.tables.length >= 60) {
      showToast("Maximum of 60 tables per chart reached.");
      return;
    }
    const num = activePlan.tables.length + 1;
    const defaults: Record<TableShape, { name: string; cap: number }> = {
      round: { name: `Table ${num}`, cap: 8 },
      rectangle: { name: `Banquet ${num}`, cap: 10 },
      head: { name: "Head Table", cap: 6 },
      pod: { name: `Pod ${num}`, cap: 4 },
    };
    // Build the candidate first (shape + capacity drive the footprint), then
    // place it at a collision-checked spot — never an unchecked coordinate.
    const candidate: SeatingTable = {
      id: makeId("tbl"),
      name: defaults[shape].name,
      shape,
      orientation: "horizontal",
      sizeLabel: TABLE_SIZE_PRESETS[shape][0],
      capacity: defaults[shape].cap,
      x: 0,
      y: 0,
    };
    const spot = findFreeTableSpot(activePlan.tables, candidate);
    // Every returned spot is collision-checked and inside MAX_ROOM_HEIGHT;
    // null means even a fresh row below the deepest table cannot fit.
    if (!spot) {
      showToast("No free space is left on the canvas for another table.");
      return;
    }
    const newTable: SeatingTable = { ...candidate, x: spot.x, y: spot.y };
    commitPlan((prev) => ({ ...prev, tables: [...prev.tables, newTable] }), { actionTag: "add_table" });
    activateCanvasTable(newTable.id);
    showToast(`Added ${newTable.name}`);
  };

  const handleUpdateTable = (tableId: string, patch: Partial<SeatingTable>) => {
    commitPlan((prev) => {
      const nextTables = prev.tables.map((t) => {
        if (t.id !== tableId) return t;
        const nextShape = patch.shape ?? t.shape;
        const nextSize =
          patch.sizeLabel ??
          (patch.shape && patch.shape !== t.shape ? TABLE_SIZE_PRESETS[nextShape][0] : t.sizeLabel);
        return { ...t, ...patch, sizeLabel: nextSize };
      });
      let nextGuests = prev.guests;
      if (typeof patch.capacity === "number") {
        const cap = patch.capacity;
        const seated = prev.guests.filter((g) => g.tableId === tableId);
        // Seats still valid under the new capacity keep their EXACT seatIndex
        // (locked or not); only out-of-range seats migrate or move out.
        const inRangeIds = new Set(
          seated
            .filter((g) => g.seatIndex !== null && g.seatIndex >= 0 && g.seatIndex < cap)
            .map((g) => g.id)
        );
        const toMove = seated
          .filter((g) => !inRangeIds.has(g.id))
          .sort((a, b) => (b.locked ? 1 : 0) - (a.locked ? 1 : 0));
        const occupied = new Set(
          seated
            .filter((g) => inRangeIds.has(g.id))
            .map((g) => g.seatIndex as number)
        );
        const openSeats: number[] = [];
        for (let s = 0; s < cap; s++) {
          if (!occupied.has(s)) openSeats.push(s);
        }
        const seatFor = new Map<string, number | null>();
        for (const g of toMove) {
          const seat = openSeats.shift();
          seatFor.set(g.id, seat ?? null);
        }
        nextGuests = prev.guests.map((g) => {
          if (g.tableId !== tableId || inRangeIds.has(g.id)) return g;
          const seat = seatFor.get(g.id);
          if (seat === undefined) return g;
          if (seat === null) return { ...g, tableId: null, seatIndex: null, locked: false };
          return { ...g, seatIndex: seat };
        });
      }
      return { ...prev, tables: nextTables, guests: nextGuests };
    }, { actionTag: "edit_table", coalesceKey: patch.name !== undefined ? `${tableId}:name` : undefined });
  };

  const requestChangeTableCapacity = (table: SeatingTable, nextCapacity: number) => {
    const clamped = Math.max(2, Math.min(24, Math.round(nextCapacity)));
    setCapacityDraft(null);
    if (clamped === table.capacity) return;

    const seatedHere = getTableGuests(activePlan.guests, table.id);
    const inRange = seatedHere.filter(
      (g) => g.seatIndex !== null && g.seatIndex >= 0 && g.seatIndex < clamped
    );
    const displaced = seatedHere.length - inRange.length;
    const openSlots = Math.max(0, clamped - inRange.length);
    const unseatedCount = Math.max(0, displaced - openSlots);
    // Locked guests outside the new range must move or leave — say so explicitly
    const lockedDisplaced = seatedHere.filter(
      (g) => g.locked && !(g.seatIndex !== null && g.seatIndex >= 0 && g.seatIndex < clamped)
    ).length;

    if (displaced > 0) {
      const parts: string[] = [];
      if (displaced === unseatedCount) {
        parts.push(
          `${displaced} seated ${displaced === 1 ? "guest" : "guests"} will move back to the Unseated list`
        );
      } else {
        parts.push(
          `${displaced} ${displaced === 1 ? "guest has" : "guests have"} a seat number beyond the new capacity and will be reseated`
        );
        if (unseatedCount > 0) {
          parts.push(`${unseatedCount} will move back to the Unseated list`);
        }
      }
      if (lockedDisplaced > 0) {
        parts.push(
          `including ${lockedDisplaced} locked ${lockedDisplaced === 1 ? "seat" : "seats"}, which will be moved or unlocked`
        );
      }
      setConfirmState({
        title: `Shrink ${table.name} to ${clamped} seats?`,
        body: `${parts.join("; ")}. Everyone else keeps their exact seat number. Nobody will be deleted.`,
        confirmLabel: `Set to ${clamped} seats`,
        onConfirm: () => {
          handleUpdateTable(table.id, { capacity: clamped });
          setConfirmState(null);
          showToast(`Updated ${table.name} to ${clamped} seats.`);
        },
      });
    } else {
      handleUpdateTable(table.id, { capacity: clamped });
    }
  };

  const handleDeleteTable = (tableId: string) => {
    const tbl = tableMap.get(tableId);
    if (!tbl) return;
    const seatedHere = activePlan.guests.filter((g) => g.tableId === tableId);
    const lockedCount = seatedHere.filter((g) => g.locked).length;
    const doDelete = () => {
      commitPlan(
        (prev) => ({
          ...prev,
          tables: prev.tables.filter((t) => t.id !== tableId),
          guests: prev.guests.map((g) =>
            g.tableId === tableId ? { ...g, tableId: null, seatIndex: null, locked: false } : g
          ),
        }),
        { actionTag: "delete_table" }
      );
      const remaining = activePlan.tables.filter((t) => t.id !== tableId);
      setKeyboardTarget(null);
      setSelectedTableId(remaining[0]?.id ?? null);
      setCapacityDraft(null);
      showToast(`Removed ${tbl.name}`);
    };

    if (seatedHere.length > 0) {
      setConfirmState({
        title: `Remove ${tbl.name}?`,
        body: `${seatedHere.length} seated ${
          seatedHere.length === 1 ? "guest" : "guests"
        } at this table will move back to the Unseated list${
          lockedCount > 0
            ? ` (including ${lockedCount} locked ${lockedCount === 1 ? "seat" : "seats"}, which will be unlocked)`
            : ""
        }. Nobody will be deleted.`,
        confirmLabel: "Remove table",
        onConfirm: () => {
          doDelete();
          setConfirmState(null);
        },
      });
    } else {
      doDelete();
    }
  };

  // Landmark mutations
  const handleAddLandmark = (kind: LandmarkKind) => {
    if (activePlan.landmarks.length >= 12) {
      showToast("Maximum of 12 room areas reached.");
      return;
    }
    const preset = LANDMARK_PRESETS.find((l) => l.kind === kind) || LANDMARK_PRESETS[0];
    const lm: RoomLandmark = {
      id: makeId("lm"),
      label: preset.label,
      kind: preset.kind,
      x: 380,
      y: 26,
      width: preset.width,
      height: preset.height,
    };
    commitPlan((prev) => ({ ...prev, landmarks: [...prev.landmarks, lm] }), { actionTag: "add_landmark" });
    selectLandmark(lm.id);
    showToast(`Added ${lm.label}. Drag it anywhere on the floor plan.`);
  };

  const handleUpdateLandmark = (landmarkId: string, patch: Partial<RoomLandmark>) => {
    commitPlan((prev) => ({
      ...prev,
      landmarks: prev.landmarks.map((l) => (l.id === landmarkId ? { ...l, ...patch } : l)),
    }), { coalesceKey: `${landmarkId}:label` });
  };

  const handleDeleteLandmark = (landmarkId: string) => {
    commitPlan(
      (prev) => ({
        ...prev,
        landmarks: prev.landmarks.filter((l) => l.id !== landmarkId),
      }),
      { actionTag: "delete_landmark" }
    );
    setKeyboardTarget(null);
    if (selectedLandmarkId === landmarkId) setSelectedLandmarkId(null);
  };

  // Smart household-aware non-destructive Auto-Seat
  const handleAutoSeatUnseated = () => {
    const result = autoSeatWithAutoTables(activePlan.guests, activePlan.tables);
    if (result.placedCount) {
      commitPlan((prev) => ({ ...prev, guests: result.guests, tables: result.tables }),
        { actionTag: "auto_seat", nextSampleGuestsActive: false });
      if (!selectedTable) setSelectedTableId(result.tables[0]?.id ?? null);
    }
    showToast([
      `Seated ${result.placedCount} guests.`,
      result.addedTablesCount && `Added ${result.addedTablesCount} tables.`,
      result.unplacedCount && `${result.unplacedCount} unseated.`,
      result.splitCount && `${result.splitCount} split households.`,
      result.placedCount && "⌘Z to undo.",
    ].filter(Boolean).join(" "));
  };

  // Lock-aware Shuffle
  const requestShuffleSeats = () => {
    const lockedCount = activePlan.guests.filter((g) => g.locked && g.tableId).length;
    setConfirmState({
      title: "Shuffle unlocked seat assignments?",
      body:
        lockedCount > 0
          ? `${lockedCount} locked ${lockedCount === 1 ? "guest" : "guests"} will stay put. All unlocked guests will be evenly rotated across tables while keeping households together and respecting Keep-Apart rules.`
          : "This rotates all guests across tables while keeping households together and respecting Keep-Apart rules. Tip: lock VIPs or front-row students first to keep them pinned.",
      confirmLabel: "Shuffle unlocked seats",
      onConfirm: () => {
        const latest = activePlanRef.current;
        const lockedCount = latest.guests.filter((g) => g.locked && g.tableId).length;
        const result = shuffleAllSeats(latest.guests, latest.tables);
        commitPlan((prev) => ({ ...prev, guests: result.guests }),
          { actionTag: "shuffle_seats", nextSampleGuestsActive: false });
        setConfirmState(null);
        const notes: string[] = [];
        if (lockedCount > 0) notes.push(`${lockedCount} locked stayed put`);
        if (result.unplacedCount > 0) {
          notes.push(
            `${result.unplacedCount} guest(s) left unassigned to avoid Keep-Apart conflicts`
          );
        }
        if (result.conflictCount > 0) {
          notes.push(`${result.conflictCount} existing conflict(s) among locked seats`);
        }
        showToast(
          notes.length > 0
            ? `Shuffled seats (${notes.join(" · ")}).`
            : "Shuffled seats across all tables."
        );
      },
    });
  };

  // Preset Switch — two explicit options so the Classroom "switch layouts
  // without re-entering your roster" promise is actually true.
  const requestSwitchPreset = (presetId: PresetId) => {
    const preset = getPresetById(presetId);
    const clearTransientUi = () => {
      setKeyboardTarget(null);
      setSelectedLandmarkId(null);
      setCapacityDraft(null);
      setRoomWidthDraft(null);
      setRoomDepthDraft(null);
    };

    const applyLayoutOnly = () => {
      const built = preset.build();
      // The table set is being replaced: invalidate any import still in flight
      // against the OLD layout, whichever plan object receives it.
      invalidateActivePlan();
      commitPlan((prev) => ({
        ...prev,
        presetId,
        tables: built.tables,
        landmarks: built.landmarks,
        guests: prev.guests.map((g) => {
          const target = g.tableId
            ? built.tables.find((t) => t.id === g.tableId)
            : undefined;
          if (target && g.seatIndex !== null && g.seatIndex >= 0 && g.seatIndex < target.capacity) {
            return g;
          }
          if (target) {
            return { ...g, seatIndex: null, locked: false };
          }
          return { ...g, tableId: null, seatIndex: null, locked: false };
        }),
      }));
      setSelectedTableId(built.tables[0]?.id ?? null);
      clearTransientUi();

      showToast(
        `Applied "${preset.name}" table layout — your guests, groups, and Keep-Apart rules were kept. Run Auto-Seat to place everyone.`
      );
    };

    const applyFullSample = () => {
      void switchChart(() => starter(preset.build()));
    };

    if (hasUserEdits || sharedPreview) {
      setConfirmState({
        title: `Switch to "${preset.name}"?`,
        body: sharedPreview
          ? "Applying the layout keeps the previewed guest list inside the shared preview; your own local draft stays untouched. Loading the full sample replaces everything."
          : "Choose how to apply this preset. Loading the full sample replaces your guests — download a JSON backup first if you want to keep them.",
        confirmLabel: sharedPreview
          ? "Apply table layout only (keep current guests)"
          : "Apply table layout only (keep my guests)",
        onConfirm: () => {
          applyLayoutOnly();
          setConfirmState(null);
        },
        secondaryLabel: "Load full sample plan",
        onSecondary: () => {
          applyFullSample();
          setConfirmState(null);
        },
      });
    } else {
      applyFullSample();
    }
  };

  // Reset
  const requestResetDraft = () => {
    setConfirmState({
      title: "Reset this seating chart?",
      body: planOrigin === "cloud"
        ? "This opens the starter template. Your saved chart stays in My Charts."
        : "This restores the starter template for this page and clears your current local draft.",
      confirmLabel: "Reset chart",
      onConfirm: () => {
        setConfirmState(null);
        void switchChart(() => starter());
      },
    });
  };

  // JSON Backup / Restore
  const handleDownloadJson = () => downloadJson(JSON.stringify(activePlan, null, 2), activePlan.title);
  function downloadJson(json: string, title: string) {
    const blob = new Blob([json], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "seating-chart"}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast("Saved JSON backup to your device.");
  };

  const handleUploadJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || session.current.switching || session.current.signingOut) return;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      showToast("That JSON file is over 2MB — too large to import.");
      return;
    }
    // Bind this read to the current plan revision and import sequence so a
    // preset switch or re-import mid-read silently discards the stale result.
    const revision = planRevisionRef.current;
    const seq = ++importSeqRef.current;
    const reader = new FileReader();
    reader.onload = () => {
      if (session.current.switching || session.current.signingOut) return;
      if (planRevisionRef.current !== revision || importSeqRef.current !== seq) return;
      try {
        const parsed = validateImportedPlan(JSON.parse(String(reader.result || "")));
        if (!parsed) {
          showToast("That file does not look like a valid Seating Chart JSON backup.");
          return;
        }
        const apply = () => {
          resetTransientAndHistory();
          applySnapshot({ plan: parsed, hasUserEdits: true, sampleGuestsActive: false });
          setSelectedTableId(parsed.tables[0]?.id ?? null);
          showToast(`Loaded "${parsed.title}" (${parsed.guests.length} guests).`);
        };
        // Replacement confirmation checks the LATEST state, not the read-start snapshot
        if (hasUserEditsRef.current || sharedPreviewRef.current) {
          setConfirmState({
            title: `Import "${parsed.title}"?`,
            body: `Importing this JSON file (${parsed.guests.length} guests, ${parsed.tables.length} tables) will replace your current draft.`,
            confirmLabel: "Import backup",
            onConfirm: () => {
              apply();
              setConfirmState(null);
            },
          });
        } else {
          apply();
        }
      } catch {
        showToast("Could not parse JSON file.");
      }
    };
    reader.readAsText(file);
  };

  // Share link
  const handleCopyShareLink = async () => {
    const token = encodePlanToShareToken(activePlan);
    if (!token) {
      showToast("Chart is too large for a URL link. Use Save JSON instead.");
      return;
    }
    const shareUrl = `${window.location.origin}${window.location.pathname}#plan=${token}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast(
        "Share link copied. It contains your full guest list — names, groups, households, dietary/allergy notes, and Keep-Apart rules. Anyone with the link can view it."
      );
    } catch {
      showToast("Copy failed in this browser. Use Save JSON to share your file.");
    }
  };

  // Stable close callback so Export Studio effects never re-fire on re-renders
  const handleCloseExportStudio = useCallback(() => setExportOpen(false), []);

  function selectLandmark(id: string) {
    setSelectedLandmarkId(id);
    setKeyboardTarget({ kind: "landmark", id });
  }

  function canvasPosition(item: SeatingTable | RoomLandmark, x: number, y: number, snapEnabled: boolean) {
    const landmark = "width" in item;
    const peers = (landmark ? activePlan.landmarks : activePlan.tables).filter(p => p.id !== item.id);
    return snapCanvasPosition(x, y, peers, landmark
      ? { snapEnabled, minX: 16, minY: 16, maxX: ROOM_WIDTH - item.width - 16, maxY: canvasH - item.height - 16 }
      : { snapEnabled, minX: 85, minY: 80, maxX: ROOM_WIDTH - 85, maxY: canvasH - 80 });
  }

  // Floorplan pointer drag handlers for tables
  const handleTablePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    table: SeatingTable
  ) => {
    if (session.current.switching || session.current.signingOut || e.button !== 0 || dragTableRef.current || dragLandmarkRef.current) return;
    preDragSnapshotRef.current = snapshot();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragTableRef.current = {
      pointerId: e.pointerId,
      tableId: table.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: table.x,
      origY: table.y,
      moved: false,
    };
    setIsDraggingItem(true);
    activateCanvasTable(table.id);
  };

  const handleTablePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragTableRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const room = roomRef.current;
    if (!room) return;
    const rect = room.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dx = ((e.clientX - drag.startClientX) / rect.width) * ROOM_WIDTH;
    const dy = ((e.clientY - drag.startClientY) / rect.height) * canvasH;
    if (Math.abs(e.clientX - drag.startClientX) > 3 || Math.abs(e.clientY - drag.startClientY) > 3) drag.moved = true;
    if (!drag.moved) return;

    const item = activePlan.tables.find(t => t.id === drag.tableId);
    if (!item) return;
    const { x, y, guideX, guideY } = canvasPosition(item, drag.origX + dx, drag.origY + dy, snapToGrid && !e.altKey);
    setGuides({ guideX, guideY });
    positionRef.current = { x, y };
    setPreviewPosition({ kind: "table", id: item.id, x, y });
  };

  const handleTablePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragTableRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragTableRef.current = null;
    const pos = positionRef.current;
    if (drag.moved && pos && (pos.x !== drag.origX || pos.y !== drag.origY)) {
      commitPlan((prev) => ({
        ...prev,
        tables: prev.tables.map((item) => item.id === drag.tableId ? { ...item, ...pos } : item),
      }));
    }
    clearPointerDrag();
  };


  // Floorplan pointer drag handlers for landmarks
  const handleLandmarkPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    lm: RoomLandmark
  ) => {
    if (session.current.switching || session.current.signingOut || e.button !== 0 || dragTableRef.current || dragLandmarkRef.current) return;
    preDragSnapshotRef.current = snapshot();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragLandmarkRef.current = {
      pointerId: e.pointerId,
      landmarkId: lm.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: lm.x,
      origY: lm.y,
      moved: false,
    };
    setIsDraggingItem(true);
    selectLandmark(lm.id);
  };

  const handleLandmarkPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragLandmarkRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const room = roomRef.current;
    if (!room) return;
    const rect = room.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dx = ((e.clientX - drag.startClientX) / rect.width) * ROOM_WIDTH;
    const dy = ((e.clientY - drag.startClientY) / rect.height) * canvasH;
    if (Math.abs(e.clientX - drag.startClientX) > 3 || Math.abs(e.clientY - drag.startClientY) > 3) drag.moved = true;
    if (!drag.moved) return;

    const item = activePlan.landmarks.find(t => t.id === drag.landmarkId);
    if (!item) return;
    const { x, y, guideX, guideY } = canvasPosition(item, drag.origX + dx, drag.origY + dy, snapToGrid && !e.altKey);
    setGuides({ guideX, guideY });
    positionRef.current = { x, y };
    setPreviewPosition({ kind: "landmark", id: item.id, x, y });
  };

  const handleLandmarkPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragLandmarkRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragLandmarkRef.current = null;
    const pos = positionRef.current;
    if (drag.moved && pos && (pos.x !== drag.origX || pos.y !== drag.origY)) {
      commitPlan((prev) => ({
        ...prev,
        landmarks: prev.landmarks.map((item) => item.id === drag.landmarkId ? { ...item, ...pos } : item),
      }));
    }
    clearPointerDrag();
  };

  function syncLabel() {
    if (isSwitchingChart || recovering) return "Loading…";
    if (status === "session-expired") return "Session expired";
    if (sharedPreview) return "Shared preview";
    if (!userId) return authReady
      ? <button onClick={() => signIn(false)}>Local only · Sign in to sync</button> : "Local only";
    if (planOrigin === "local") return <button onClick={migrate}>Local only · Save to Cloud</button>;
    switch (status) {
      case "saved": return "✓ Saved to cloud";
      case "saving": return "Saving…";
      case "conflict": return "Sync conflict";
      case "error": return <button onClick={() => retrySave()}>Save failed · Retry</button>;
      case "limit-reached": return "20/20 limit";
      case "deleted-remotely": return "Deleted remotely";
      case "payload-too-large": return "Chart too large";
      case "idle": return planOrigin === "cloud"
        ? <button onClick={() => retrySave()}>Save to Cloud</button> : "Cloud ready";
    }
  }

  function guestColor(g: Guest) {
    if (colorMode === "entree") return g.entree === "standard"
      ? { label: "Standard", color: "#a8a29e" } : ENTREE_LABELS[g.entree];
    if (colorMode === "needs") {
      if (g.needs.length) return SPECIAL_NEED_LABELS[g.needs[0]];
      return conflictGuestIds.has(g.id) ? { label: "Conflict", color: "#d97706" }
        : { label: "None", color: "#d6d3d1" };
    }
    return { label: g.group, color: getGroupColor(g.group) };
  }
  const canvasMinWidth = Math.round((showFloorNames ? Math.max(720, MIN_CANVAS_WIDTH_PX) : MIN_CANVAS_WIDTH_PX) * zoom);
  const legend = new Map<string, string>();
  if (colorMode !== "group") for (const g of activePlan.guests) {
    const { label, color } = guestColor(g);
    legend.set(label, color);
  }

  function autoFix() {
    const result = autoFixSeatingIssues(activePlan.guests, activePlan.tables);
    if (result.changed) commitGuests(result.guests, "auto_fix");
    const pending = result.remainingConflicts || result.remainingSplits
      ? ` Remaining: ${result.remainingConflicts} conflicts, ${result.remainingSplits} split households. Check locks, space and keep-apart rules.` : "";
    const warning = result.newSplitsFromConflicts ? ` Newly split households: ${result.newSplitsFromConflicts}.` : "";
    showToast(`Conflicts resolved: ${result.resolvedConflicts}. Households reunited: ${result.reunitedHouseholds}.${warning}${pending}`);
  }
  const fixButton = <button onClick={autoFix} className={studioButton}>Auto-Fix</button>;

  function swapTables(source: SeatingTable, targetId: string) {
    const result = swapTableGuests(activePlan.guests, activePlan.tables, source.id, targetId);
    if (!result.changed) {
      if (result.reason !== "insufficient-capacity") return showToast("No seats to swap.");
      const other = tableMap.get(targetId);
      if (!other) return;
      const needed = getTableGuests(activePlan.guests, source.id).length;
      const destination = needed > other.capacity ? other : source;
      const count = destination === other ? needed : getTableGuests(activePlan.guests, other.id).length;
      return showToast(`Not enough seats at ${destination.name}. Need ${count}, capacity ${destination.capacity}.`);
    }
    commitGuests(result.guests, "swap_tables");
    const locks = result.lockedMovedCount ? ` Locked seats moved with their table: ${result.lockedMovedCount}.` : "";
    showToast(`Swapped all seats between ${source.name} and ${tableMap.get(targetId)?.name}.${locks} ⌘Z to undo.`);
  }

  function addTables(tables: SeatingTable[], added: SeatingTable[]) {
    if (!added.length) return showToast(activePlan.tables.length >= 60
      ? "Maximum of 60 tables per chart reached." : "No free space left on the canvas.");
    commitPlan(prev => ({ ...prev, tables }), { actionTag: "add_tables" });
    activateCanvasTable(added[0].id);
    showToast(added.length === 1 ? `Added ${added[0].name}.` : `Added ${added.length} tables. ⌘Z to undo.`);
  }

  function resizeArea(area: RoomLandmark, w: number, h: number) {
    const next = resizeLandmark(area, w, h, canvasH);
    if (next.width === area.width && next.height === area.height) return;
    commitPlan(prev => ({ ...prev, landmarks: prev.landmarks.map(l => l.id === area.id ? next : l) }),
      { coalesceKey: `resize:${area.id}` });
  }

  const editingLocked = !hydrated || isSwitchingChart || recovering || signingOut;
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMoreMenuOpen(false);
    };
    const keyboard = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape") {
        if (exportOpen || e.repeat) return;
        if (confirmState) setConfirmState(null);
        else if (editingGuestId) editGuest(null);
        else if (bulkOpen) setBulkOpen(false);
        else if (batchAddOpen) setBatchAddOpen(false);
        else if (moreMenuOpen) setMoreMenuOpen(false);
        else if (menuRef.current?.open) menuRef.current.open = false;
        else if (studioMode) setStudioMode(false);
        return;
      }
      if (editingLocked || session.current.switching || session.current.signingOut ||
          dragTableRef.current || dragLandmarkRef.current || draggedGuestRef.current ||
          bulkOpen || editingGuestId || exportOpen || confirmState || moreMenuOpen || batchAddOpen ||
          document.querySelector('[role="dialog"][aria-modal="true"]') || e.altKey) return;
      const key = e.key.toLowerCase();
      const command = e.ctrlKey || e.metaKey;
      if (command && (key === "z" || (e.ctrlKey && key === "y"))) {
        if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest("input,textarea,select"))) return;
        e.preventDefault();
        if (key === "y" || e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (isInteractiveTarget(e.target)) return;
      if (!e.shiftKey && (command ? key === "k" : key === "/")) {
        e.preventDefault();
        setMobileTab("guests");
        requestAnimationFrame(() => guestSearchRef.current?.focus());
        return;
      }
      if (command || !keyboardTarget) return;
      const { id, kind } = keyboardTarget;
      const item = (kind === "table" ? activePlan.tables : activePlan.landmarks).find(t => t.id === id);
      if (!item) return;
      if (key === "delete" || key === "backspace") {
        e.preventDefault();
        if (!e.repeat) {
          if (kind === "table") handleDeleteTable(id);
          else handleDeleteLandmark(id);
        }
        return;
      }
      const step = e.shiftKey ? 20 : 10;
      const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
      const dy = key === "arrowup" ? -step : key === "arrowdown" ? step : 0;
      if (!dx && !dy) return;
      e.preventDefault();
      const { x, y } = canvasPosition(item, item.x + dx, item.y + dy, false);
      if (x === item.x && y === item.y) return;
      commitPlan(prev => kind === "table"
        ? { ...prev, tables: prev.tables.map(t => t.id === id ? { ...t, x, y } : t) }
        : { ...prev, landmarks: prev.landmarks.map(l => l.id === id ? { ...l, x, y } : l) },
        { coalesceKey: `nudge:${id}` });
    };
    window.addEventListener("keydown", keyboard);
    if (moreMenuOpen) window.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", keyboard);
      window.removeEventListener("pointerdown", outside);
    };
  });

  if (recovering && !userId && (authStatus === "anonymous" || authStatus === "offline")) {
    return (
      <div data-clarity-mask="true" role="alert" className="mx-auto max-w-7xl rounded-xl bg-amber-50 p-4 text-sm text-amber-950">
        Your unsaved chart is still in this tab. Sign in with the same account to resume syncing.{" "}
        <button className="font-semibold underline" onClick={() => {
          const recovery = recoveryRef.current;
          if (!recovery) return;
          savePendingReturn({ pathname: window.location.pathname, reopenExport: false, expiredCloudRecovery: recovery });
          if (!peekPendingReturn()?.expiredCloudRecovery) {
            window.alert("Could not store your chart. Download a JSON backup before signing in.");
            return;
          }
          window.location.assign(buildGoogleLoginUrl(window.location.pathname));
        }}>Sign in with Google</button>{" "}
        <button className="font-semibold underline" onClick={() => {
          const recovery = recoveryRef.current;
          if (recovery) downloadJson(recovery.planJson, "unsaved-chart");
        }}>Download JSON backup</button>{" "}
        <button className="font-semibold underline" onClick={() => {
          recoveryRef.current = undefined;
          clearExpiredCloudRecovery();
          setRecovering(false);
        }}>Discard</button>
      </div>
    );
  }

  return (
    <div inert={editingLocked} aria-busy={editingLocked} className="mx-auto max-w-7xl px-3 sm:px-6">
      <div className={studioMode ? "fixed inset-0 z-[45] flex h-[100dvh] flex-col overflow-hidden bg-[#faf8f4] p-2 sm:p-3" : "contents"}>
      <div className={studioMode ? "max-h-[28dvh] shrink-0 overflow-y-auto" : "contents"}>
      <div data-clarity-mask="true" className="print-hide mb-2 flex flex-wrap items-center gap-2 text-xs">
        {userId && (
          <details ref={menuRef} className="relative" onBlur={e => {
            if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
          }}>
            <summary className="cursor-pointer list-none rounded-lg border border-stone-300 bg-white px-3 py-2 font-semibold text-stone-800">
              My Charts ({cloudPlans.length}) ▾
            </summary>
            <div className={`${studioMode ? "fixed" : "absolute"} left-0 z-40 mt-1 w-80 max-w-[90vw] rounded-xl border border-stone-200 bg-white p-2 shadow-xl`}>
              <div className="max-h-[45vh] overflow-y-auto">
                {cloudPlans.map(row => (
                  <div key={row.id} className={`flex items-center rounded-lg hover:bg-stone-50 ${row.id === activeCloudPlanId ? "bg-emerald-50" : ""}`}>
                    <button className="min-w-0 flex-1 p-2 text-left" onClick={() => void switchChart(() => openChart(row.id))}>
                      <span className="block truncate font-semibold">{row.id === activeCloudPlanId && "✓ "}{row.title}</span>
                      <span className="text-stone-500">{row.guestCount} guests · {formatPlanTimestamp(row.updatedAt)}</span>
                    </button>
                    <button className="p-3 text-stone-500 hover:text-red-700" aria-label={`Delete ${row.title}`} onClick={() => {
                      if (menuRef.current) menuRef.current.open = false;
                      setConfirmState({ title: `Delete “${row.title}”?`, body: "This removes the chart from your account on every device, including unsaved changes.",
                        confirmLabel: "Delete", onConfirm: () => void removeChart(row.id) });
                    }}><Trash2 size={15} /></button>
                  </div>
                ))}
              </div>
              <div className="flex justify-between border-t border-stone-200 pt-2 font-semibold text-[#3d5a4c]">
                <button className="p-2" onClick={() => createChart({ ...getPresetById(defaultPreset).build(), guests: [], title: "My Seating Chart", subtitle: "" })}>+ New Blank Chart</button>
                <button className="p-2" onClick={() => createChart({ ...activePlan, title: makeCopyTitle(activePlan.title) })}>Duplicate to Cloud</button>
              </div>
            </div>
          </details>
        )}
        <div role="status" className={`rounded-full px-3 py-1.5 font-medium ${paused(status) || loadFailed ? "bg-amber-50 text-amber-900" : "bg-[#f0f5f2] text-[#315142]"}`}>
          {syncLabel()}
        </div>
      </div>
      {loadFailed && userId && (
        <div role="alert" className="mb-3 text-sm text-amber-950">
          Could not load your charts. <button className="underline" onClick={() => void hydrateCloud(userId)}>Retry</button>
        </div>
      )}
      {!sharedPreview && (promptMigration || paused(status)) && (
        <div data-clarity-mask="true" role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950 [&_button]:font-semibold [&_button]:underline">
          {status === "error" ? <>Save failed. <button onClick={() => retrySave()}>Retry save</button></> : promptMigration ? <>
            <span>You have a local chart (“{plan.title}”). Save it to your Google cloud account?</span>
            <button onClick={migrate}>Save to Cloud</button>
            <button onClick={() => setPromptMigration(false)}>Keep Local Only</button>
          </> : status === "conflict" ? <>
            This chart was updated in another tab or device.
            <button onClick={() => void switchChart(() => openChart(session.current.target.id!), true)}>Load Latest</button>
            <button onClick={() => retrySave(true)}>Keep This Version</button>
          </> : status === "deleted-remotely" ? <>
            This chart was deleted in another tab or device.
            <button onClick={() => {
              session.current.target = newTarget(crypto.randomUUID());
              setActiveCloudPlanId(null);
              retrySave();
            }}>Save as New Chart</button>
            <button onClick={() => setConfirmState({
              title: "Discard this chart?",
              body: "This permanently discards the unsaved chart on screen. Download a JSON backup first to keep it.",
              confirmLabel: "Discard & Start Fresh",
              onConfirm: () => starter(),
            })}>Discard &amp; Start Fresh</button>
          </> : status === "limit-reached" ? "20/20 cloud chart limit reached. Delete an older chart in My Charts." :
            status === "payload-too-large" ? <>Chart exceeds 480 KiB cloud sync limit.
              <button onClick={handleDownloadJson}>Download JSON backup</button></> : <>
              Your session expired — sign in again to sync, or download a JSON backup.
              <button onClick={() => signIn(true)}>Sign in with Google</button>
              <button onClick={handleDownloadJson}>Download JSON backup</button>
              <button onClick={() => starter()}>Discard &amp; Reset</button>
            </>}
        </div>
      )}

      {isSampleMode && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-[#f0f5f2] px-4 py-2 text-xs text-[#233d32]">
          <span className="mr-auto">Viewing sample layout ({activePlan.guests.length} sample guests) — ready to plan yours?</span>
          <button onClick={startBlank} className="rounded-lg bg-[#3d5a4c] px-3 py-2 font-semibold text-white">Start Blank</button>
          <button onClick={() => csvInputRef.current?.click()} className="rounded-lg border border-[#3d5a4c]/30 bg-white px-3 py-2 font-semibold">Import CSV</button>
        </div>
      )}
      {/* Shared Link Isolation Banner */}
      {sharedPreview && (
        <div data-clarity-mask="true" className="mb-4 flex flex-col items-start justify-between gap-3 rounded-2xl border border-[#3d5a4c]/30 bg-[#f0f5f2] px-4 py-3 text-sm text-stone-900 sm:flex-row sm:items-center">
          <div>
            <p className="font-semibold text-[#233d32]">
              Viewing a shared seating chart ({sharedPreview.guests.length} guests)
            </p>
            <p className="text-xs text-stone-600">
              Preview edits stay separate until you save a copy.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                if (userId) return createChart(sharedPreview);
                if (planOriginRef.current === "cloud") return showToast("Return to your chart to recover unsaved edits first.");
                // Persist FIRST — only clear the share hash after the draft is
                // actually saved, so a storage failure never destroys the link.
                try {
                  const metaKey = getSampleMetaKey(defaultPreset);
                  window.localStorage.removeItem(metaKey);
                  window.localStorage.setItem(
                    getStorageKey(defaultPreset),
                    JSON.stringify(sharedPreview)
                  );
                  draftRef.current = { draftId: crypto.randomUUID(), updatedAt: sharedPreview.updatedAt };
                  window.localStorage.setItem(metaKey, JSON.stringify({ ...draftRef.current, sampleGuestsActive: false }));
                  origin("local");
                } catch {
                  showToast(
                    "Browser storage is full or disabled — the shared link stays open. Download a JSON backup so you don't lose changes."
                  );
                  return;
                }
                resetTransientAndHistory();
                showPreview(null);
                applyLocal({ plan: sharedPreview, hasUserEdits: true, sampleGuestsActive: false });
                setSelectedTableId(sharedPreview.tables[0]?.id ?? null);
                window.history.replaceState(null, "", window.location.pathname);
                showToast("Saved shared chart into your local browser draft.");
              }}
              className="rounded-lg bg-[#3d5a4c] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f473c]"
            >
              {userId ? "Save to my charts" : "Use as my draft"}
            </button>
            <button
              type="button"
              onClick={() => {
                resetTransientAndHistory();
                showPreview(null);
                setSelectedTableId(planRef.current.tables[0]?.id ?? null);
                window.history.replaceState(null, "", window.location.pathname);
                showToast("Returned to your chart.");
              }}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:bg-stone-50"
            >
              Return to my draft
            </button>
          </div>
        </div>
      )}

      {/* Draft persistence warning (storage full or blocked) */}
      {storageWarning && planOrigin === "local" && (
        <div
          className="mb-4 flex flex-col items-start justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 sm:flex-row sm:items-center"
          data-clarity-mask="true"
        >
          <p className="text-xs leading-relaxed">
            Browser storage is full or disabled — your draft is NOT being saved
            automatically. Download a JSON backup so you don&apos;t lose changes.
          </p>
          <button
            type="button"
            onClick={handleDownloadJson}
            className="shrink-0 rounded-lg bg-amber-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-900"
          >
            Download JSON backup
          </button>
        </div>
      )}

      </div>
      {/* Main Planner Shell (entire workspace is Clarity-masked for guest privacy) */}
      <div
        className={`overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm ${studioMode ? "flex min-h-0 flex-1 flex-col" : ""}`}
        data-clarity-mask="true"
      >
        {/* Top Event Header & Primary Controls */}
        <div className={`border-b border-stone-200 bg-[#faf8f4] px-4 py-3.5 sm:px-5 ${studioMode ? "max-h-[30dvh] shrink-0 overflow-y-auto" : ""}`}>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            {/* Editable Event Title & Subtitle */}
            <div className="min-w-0 flex-1 space-y-1">
              <input
                type="text"
                value={activePlan.title}
                onChange={(e) =>
                  commitPlan((prev) => ({ ...prev, title: e.target.value.slice(0, 80) }), { coalesceKey: "plan:title" })
                }
                aria-label="Event title"
                data-clarity-mask="true"
                className="w-full max-w-md rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 font-serif text-lg font-bold text-stone-900 hover:border-stone-300 focus:border-stone-400 focus:bg-white focus:outline-none sm:text-xl"
              />
              <input
                type="text"
                value={activePlan.subtitle}
                onChange={(e) =>
                  commitPlan((prev) => ({ ...prev, subtitle: e.target.value.slice(0, 100) }), { coalesceKey: "plan:subtitle" })
                }
                placeholder="Add date or venue subtitle for your printed poster..."
                aria-label="Event subtitle"
                data-clarity-mask="true"
                className="w-full max-w-md rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-xs text-stone-600 hover:border-stone-300 focus:border-stone-400 focus:bg-white focus:outline-none"
              />
            </div>

            {/* Primary Action Bar */}
            <div className="flex flex-wrap items-center gap-2">
              <button className={studioButton} aria-pressed={studioMode} onClick={() => setStudioMode(!studioMode)}>
                {studioMode ? "Exit Focus" : "Focus"}
              </button>
              <div className="flex rounded-lg border border-stone-300 bg-white text-xs font-semibold text-stone-700">
                <button disabled={isDraggingItem || Boolean(draggedGuestId) || !history.past.length} onClick={handleUndo}
                  className="px-2 py-2 disabled:opacity-40">Undo</button>
                <button disabled={isDraggingItem || Boolean(draggedGuestId) || !history.future.length} onClick={handleRedo}
                  className="border-l border-stone-200 px-2 py-2 disabled:opacity-40">Redo</button>
              </div>
              <button
                type="button"
                onClick={handleAutoSeatUnseated}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#3d5a4c]/30 bg-[#f0f5f2] px-3 py-2 text-xs font-semibold text-[#233d32] transition-colors hover:bg-[#e2eee7]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Auto-Seat
              </button>
              <div ref={moreRef} className="relative">
                <button aria-expanded={moreMenuOpen} onClick={() => setMoreMenuOpen(!moreMenuOpen)}
                  className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-semibold">More ⋯</button>
                {moreMenuOpen && (
                  <div className={`${studioMode ? "fixed top-[25dvh] right-4 max-h-[70dvh] overflow-y-auto" : "absolute top-full right-0"} z-40 mt-1 grid w-56 gap-1 rounded-xl border border-stone-200 bg-white p-2 text-xs font-medium text-stone-800 shadow-xl`}>
                    <select
                      aria-label="Switch seating preset"
                      value={activePlan.presetId}
                      onChange={(e) => { setMoreMenuOpen(false); requestSwitchPreset(e.target.value as PresetId); }}
                      className="rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-800 focus:border-stone-500 focus:outline-none"
                    >
                      {SEATING_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          Preset: {p.name}
                        </option>
                      ))}
                    </select>
                    <button onClick={() => { setMoreMenuOpen(false); requestShuffleSeats(); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <Shuffle className="h-3.5 w-3.5" />Shuffle Unlocked Seats
                    </button>
                    <button onClick={() => { setMoreMenuOpen(false); handleCopyShareLink(); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <Share2 className="h-3.5 w-3.5" />Copy Share Link
                    </button>
                    <button onClick={() => { setMoreMenuOpen(false); handleDownloadJson(); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <Download className="h-3.5 w-3.5" />Save JSON Backup
                    </button>
                    <button onClick={() => { setMoreMenuOpen(false); jsonInputRef.current?.click(); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <FileUp className="h-3.5 w-3.5" />Load JSON Backup
                    </button>
                    <button onClick={() => { setMoreMenuOpen(false); startBlank(); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <Plus className="h-3.5 w-3.5" />Start Blank
                    </button>
                    <button onClick={() => { setMoreMenuOpen(false); requestResetDraft(); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <RotateCcw className="h-3.5 w-3.5" />Reset to Starter Sample
                    </button>
                  </div>
                )}
              </div>
              <input
                ref={jsonInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleUploadJson}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => setExportOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-semibold text-[#faf8f4] transition-colors hover:bg-stone-800"
              >
                <Printer className="h-3.5 w-3.5" />
                Export & Print
              </button>
            </div>
          </div>

          {/* Live Status Strip (meals & allergy counts are guest data — masked) */}
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs" data-clarity-mask="true">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 font-medium text-stone-700 ring-1 ring-stone-200">
              <Users className="h-3.5 w-3.5 text-[#3d5a4c]" />
              Seated: <strong>{seatedCount}</strong> / {activePlan.guests.length}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 font-medium text-stone-700 ring-1 ring-stone-200">
              Open seats: <strong>{Math.max(0, totalSeats - seatedCount)}</strong> ({activePlan.tables.length} tables)
            </span>
            {entreeSummary.length > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 font-medium text-stone-700 ring-1 ring-stone-200">
                Meals:{" "}
                <strong>
                  {entreeSummary
                    .slice(0, 4)
                    .map((e) => `${e.label} ${e.count}`)
                    .join(" · ")}
                </strong>
              </span>
            )}
            {needsSummary.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setGuestFilter("needs");
                  setMobileTab("guests");
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 font-medium text-stone-700 ring-1 ring-stone-200 hover:bg-stone-50"
              >
                Allergies & Chairs:{" "}
                <strong>
                  {needsSummary
                    .slice(0, 3)
                    .map((n) => `${SPECIAL_NEED_LABELS[n.tag].short} ${n.count}`)
                    .join(" · ")}
                </strong>
              </button>
            )}
            {splitHouseholds.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setGuestFilter("split");
                  setMobileTab("guests");
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-2.5 py-1 font-semibold text-sky-900 ring-1 ring-sky-300"
              >
                <Home className="h-3.5 w-3.5 text-sky-700" />
                {splitHouseholds.length} split{" "}
                {splitHouseholds.length === 1 ? "household" : "households"}
              </button>
            )}
            {conflicts.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setGuestFilter("conflicts");
                  setMobileTab("guests");
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-900 ring-1 ring-amber-300"
              >
                <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                {conflicts.length} keep-apart {conflicts.length === 1 ? "conflict" : "conflicts"}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#f0f5f2] px-2.5 py-1 font-medium text-[#2e4a3e]">
                <Check className="h-3.5 w-3.5" />
                0 conflicts
              </span>
            )}
            {(conflicts.length > 0 || splitHouseholds.length > 0) && fixButton}
          </div>
        </div>

        {/* Mobile View Tabs (< lg) */}
        <div className="grid grid-cols-3 border-b border-stone-200 bg-stone-50 p-1.5 lg:hidden">
          {[
            { id: "guests" as const, label: `Guests (${activePlan.guests.length})` },
            { id: "floor" as const, label: "Floor Plan" },
            { id: "tables" as const, label: `Tables (${activePlan.tables.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileTab(tab.id)}
              className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                mobileTab === tab.id ? "bg-stone-900 text-[#faf8f4]" : "text-stone-600"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Main 2-Pane Workspace */}
        <div className={`grid grid-cols-1 lg:grid-cols-[360px_1fr] ${studioMode ? "min-h-0 flex-1 grid-rows-[minmax(0,1fr)]" : ""}`}>
          {/* LEFT PANE: Guest Directory */}
          <aside
            className={`flex-col border-b border-stone-200 bg-white lg:border-r lg:border-b-0 ${
              studioMode ? "min-h-0 overflow-hidden" : "lg:max-h-[820px]"
            } ${
              mobileTab === "guests" ? "flex" : "hidden lg:flex"
            }`}
          >
            <div className={studioMode ? "flex min-h-0 flex-1 flex-col overflow-y-auto" : "contents"}>
            {/* Quick Add Guest Form + CSV Upload */}
            <form
              onSubmit={handleAddGuest}
              className="space-y-2 border-b border-stone-200 bg-[#faf8f4]/70 p-3.5"
              data-clarity-mask="true"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                  Guest list
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => csvInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-md border border-[#3d5a4c]/35 bg-[#f0f5f2] px-2 py-1 text-[11px] font-semibold text-[#233d32] hover:bg-[#e2eee7]"
                    title="Upload RSVP CSV from The Knot, Zola, WithJoy, or Google Sheets"
                  >
                    <FileSpreadsheet className="h-3 w-3" />
                    Import CSV
                  </button>
                  <input
                    ref={csvInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleUploadRsvpCsv}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => { setBulkReplace(isSampleMode); setBulkOpen(true); }}
                    className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-50"
                  >
                    <ClipboardPaste className="h-3 w-3" />
                    Bulk Paste
                  </button>
                </div>
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newGuestName}
                  onChange={(e) => setNewGuestName(e.target.value)}
                  placeholder="Add guest name..."
                  aria-label="Add guest name"
                  data-clarity-mask="true"
                  className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900 placeholder:text-stone-400 focus:border-stone-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>
              <button type="button" aria-expanded={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}
                className="text-xs font-semibold text-[#3d5a4c]">{detailsOpen ? "− Details" : "+ Details"}</button>
              {detailsOpen && (
              <div className="grid grid-cols-3 gap-1.5">
                <input
                  type="text"
                  value={newGuestGroup}
                  onChange={(e) => setNewGuestGroup(e.target.value)}
                  placeholder="Group"
                  aria-label="New guest group"
                  data-clarity-mask="true"
                  className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-700 focus:border-stone-400 focus:outline-none"
                />
                <input
                  type="text"
                  value={newGuestHousehold}
                  onChange={(e) => setNewGuestHousehold(e.target.value)}
                  placeholder="Household / +1"
                  aria-label="New guest household or couple"
                  data-clarity-mask="true"
                  className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-700 focus:border-stone-400 focus:outline-none"
                />
                <select
                  aria-label="New guest entree"
                  value={newGuestEntree}
                  onChange={(e) => setNewGuestEntree(e.target.value as EntreeChoice)}
                  className="rounded-lg border border-stone-200 bg-white px-1.5 py-1 text-[11px] text-stone-700 focus:border-stone-400 focus:outline-none"
                >
                  {(Object.keys(ENTREE_LABELS) as EntreeChoice[]).map((eKey) => (
                    <option key={eKey} value={eKey}>
                      {ENTREE_LABELS[eKey].label}
                    </option>
                  ))}
                </select>
              </div>)}
            </form>

            {/* Search + Filters */}
            <div className="space-y-2 border-b border-stone-200 px-3.5 py-2.5">
              <label className="flex items-center gap-2 text-xs font-medium text-stone-700">
                <input type="checkbox" checked={moveHouseholdsTogether} className="accent-[#3d5a4c]"
                  onChange={(e) => setMoveHouseholdsTogether(e.target.checked)} />
                Move households together
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-stone-400" />
                <input
                  type="text"
                  ref={guestSearchRef}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter name, household, meal, allergy..."
                  aria-label="Filter guests"
                  data-clarity-mask="true"
                  className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pr-3 pl-8 text-xs text-stone-800 focus:border-stone-400 focus:bg-white focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap gap-1">
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "unseated", label: `Unseated (${activePlan.guests.length - seatedCount})` },
                    { id: "seated", label: `Seated (${seatedCount})` },
                    { id: "needs", label: `Allergies/Chairs (${specialNeedsGuestCount})` },
                    ...(splitHouseholds.length > 0
                      ? [{ id: "split" as const, label: `Split (${splitGuestIds.size})` }]
                      : []),
                    ...(conflicts.length > 0
                      ? [{ id: "conflicts" as const, label: `Conflicts (${conflictGuestIds.size})` }]
                      : []),
                  ] as Array<{ id: GuestFilter; label: string }>
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setGuestFilter(f.id)}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                      guestFilter === f.id
                        ? "bg-stone-900 text-white"
                        : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Guest Rows */}
            <div
              className={`flex-1 divide-y divide-stone-100 overflow-y-auto p-2 ${studioMode ? "min-h-40" : ""}`}
              data-clarity-mask="true"
            >
              {filteredGuests.length === 0 ? (
                <p className="px-3 py-8 text-center text-xs text-stone-500">
                  No guests match this filter.
                </p>
              ) : (
                filteredGuests.map((guest) => {
                  const hasConflict = conflictGuestIds.has(guest.id);
                  const isSplit = splitGuestIds.has(guest.id);
                  const entree = ENTREE_LABELS[guest.entree];
                  const assigned = guest.tableId ? tableMap.get(guest.tableId) : null;
                  const moving = movingGuestId === guest.id;
                  return (
                    <div
                      key={guest.id}
                      draggable
                      onDragStart={(e) => beginGuestDrag(e, guest.id, "sidebar")}
                      onDragEnd={clearGuestDragState}
                      className={`group rounded-xl p-2.5 transition-colors hover:bg-[#faf8f4] ${
                        hasConflict ? "bg-amber-50/70" : isSplit ? "bg-sky-50/60" : ""
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: getGroupColor(guest.group) }}
                              title={guest.group}
                            />
                            <p className="truncate text-xs font-semibold text-stone-900">
                              {guest.name}
                            </p>
                            {guest.locked && guest.tableId && (
                              <Lock
                                className="h-3 w-3 shrink-0 text-stone-500"
                                aria-label="Seat locked"
                              />
                            )}
                            {hasConflict && (
                              <AlertTriangle
                                className="h-3.5 w-3.5 shrink-0 text-amber-600"
                                aria-label="Keep-apart conflict"
                              />
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-stone-500">
                            <span>{guest.group}</span>
                            {guest.household && (
                              <span className="rounded bg-stone-100 px-1.5 py-0.5 font-medium text-stone-700">
                                {guest.household}
                              </span>
                            )}
                            {guest.entree !== "standard" && (
                              <span
                                className="rounded px-1.5 py-0.5 font-bold text-white"
                                style={{ backgroundColor: entree.color }}
                              >
                                {entree.label}
                              </span>
                            )}
                            {guest.needs.map((need) => (
                              <span
                                key={need}
                                className="rounded px-1.5 py-0.5 font-bold text-white"
                                style={{ backgroundColor: SPECIAL_NEED_LABELS[need].color }}
                              >
                                {SPECIAL_NEED_LABELS[need].short}
                              </span>
                            ))}
                            {guest.avoidIds.length > 0 && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
                                Avoid {guest.avoidIds.length}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => editGuest(guest.id)}
                            className="rounded-md p-1 text-stone-400 hover:bg-stone-200/70 hover:text-stone-800"
                            aria-label={`Edit ${guest.name}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteGuest(guest.id)}
                            className="rounded-md p-1 text-stone-400 hover:bg-red-50 hover:text-red-600"
                            aria-label={`Remove ${guest.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-[#233d32]">
                        {assigned ? (
                          <>
                            <button aria-expanded={moving} onClick={() => setMovingGuestId(moving ? null : guest.id)}
                              className="truncate rounded-full bg-[#e2eee7] px-2 py-1">
                              {assigned.name} · #{seatNumbers.get(guest.id)}
                            </button>
                            <button aria-label={`Unseat ${guest.name}`} className="px-2 text-base"
                              onClick={() => assignGuestToTable(guest.id, null)}>×</button>
                          </>
                        ) : selectedTable && (
                          <button className="truncate rounded-full border border-[#3d5a4c]/25 px-2 py-1 hover:bg-[#e2eee7]"
                            onClick={() => assignGuestToTable(guest.id, selectedTable.id, true)}>+ {selectedTable.name}</button>
                        )}
                      </div>
                      {assigned && moving && (
                        <div className="mt-1 flex gap-2">
                          <select aria-label={`Move ${guest.name} to table`} value=""
                            onChange={(e) => assignGuestToTable(guest.id, e.target.value, true)}
                            className="min-w-0 flex-1 rounded-lg border border-stone-200 p-1 text-xs">
                            <option disabled value="">Move to table…</option>
                            {activePlan.tables.filter((t) => t !== assigned).map((t) => (
                              <option key={t.id} value={t.id}>{t.name}</option>
                            ))}
                          </select>
                          <button className="text-xs font-semibold" onClick={() => {
                            selectTable(assigned.id, (seatNumbers.get(guest.id) ?? 1) - 1);
                            setMobileTab("floor");
                            setStageMode("floor");
                            requestAnimationFrame(() => document.getElementById(`floor-${assigned.id}`)?.scrollIntoView({ block: "center", inline: "center" }));
                          }}>Locate</button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
            </div>
          </aside>

          {/* RIGHT PANE: Floor Plan & Table/Landmark Inspector */}
          <div
            className={`min-w-0 flex-col bg-[#faf8f4]/40 ${
              studioMode ? "min-h-0 flex-1 overflow-y-auto [&>*]:shrink-0" : ""
            } ${
              mobileTab === "guests" ? "hidden lg:flex" : "flex"
            }`}
          >
            {/* Floorplan Sub-Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 bg-white px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-0.5 text-xs font-semibold text-stone-500">Add:</span>
                {(
                  [
                    { shape: "round", label: "Round" },
                    { shape: "rectangle", label: "Banquet" },
                    { shape: "head", label: "Head" },
                    { shape: "pod", label: "Pod" },
                  ] as Array<{ shape: TableShape; label: string }>
                ).map((item) => (
                  <button
                    key={item.shape}
                    type="button"
                    onClick={() => handleAddTable(item.shape)}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-[#faf8f4] px-2 py-1 text-xs font-medium text-stone-800 hover:border-stone-400"
                  >
                    <Plus className="h-3 w-3" />
                    {item.label}
                  </button>
                ))}

                <div className="relative">
                  <button className={studioButton} aria-expanded={batchAddOpen}
                    onClick={() => setBatchAddOpen(!batchAddOpen)}>+ Batch…</button>
                  {batchAddOpen && (
                    <form className="absolute left-0 z-40 mt-1 grid w-52 gap-2 rounded-xl border border-stone-200 bg-white p-3 text-xs shadow-xl max-sm:fixed max-sm:top-1/2 max-sm:left-1/2 max-sm:-translate-1/2 [&_input]:w-16 [&_label]:flex [&_label]:justify-between"
                      onSubmit={e => {
                        e.preventDefault();
                        const data = new FormData(e.currentTarget);
                        const result = bulkAddTables(activePlan.tables, { count: Number(batchCount),
                          shape: data.get("shape") as TableShape, capacity: Number(data.get("capacity")) });
                        addTables(result.tables, result.addedTables);
                        setBatchAddOpen(false);
                      }}>
                      <label>Count<input required type="number" min={1} max={20} value={batchCount}
                        onChange={e => setBatchCount(e.target.value)} /></label>
                      <label>Shape<select name="shape">
                        <option value="round">Round</option><option value="rectangle">Banquet</option>
                        <option value="head">Head</option><option value="pod">Pod</option>
                      </select></label>
                      <label>Seats<input required name="capacity" type="number" min={2} max={24} defaultValue={8} /></label>
                      <button className={studioButton}>Add {batchCount} Tables</button>
                      <button type="button" onClick={() => setBatchAddOpen(false)}>Cancel</button>
                    </form>
                  )}
                </div>

                <select
                  aria-label="Add room landmark area"
                  value=""
                  onChange={(e) => {
                    if (e.target.value) {
                      handleAddLandmark(e.target.value as LandmarkKind);
                    }
                  }}
                  className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs font-medium text-stone-700 hover:border-stone-400"
                >
                  <option value="">+ Area…</option>
                  {LANDMARK_PRESETS.map((lm) => (
                    <option key={lm.kind} value={lm.kind}>
                      {lm.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => {
                    commitPlan(
                      (prev) => ({ ...prev, tables: autoArrangeTables(prev.tables) }),
                      { actionTag: "auto_arrange" }
                    );
                    showToast("Aligned tables cleanly across the room.");
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-xs font-medium text-stone-600 hover:border-stone-400 hover:text-stone-900"
                >
                  <ArrowUpDown className="h-3 w-3" />
                  Align
                </button>
              </div>

              {/* Room Dimensions + Stage View Switch */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-[#faf8f4] px-2 py-1 text-[11px] font-medium text-stone-700">
                  <span className="text-stone-500">Room:</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Room width"
                    value={roomWidthDraft ?? String(activePlan.room.width)}
                    onChange={(e) => {
                      setRoomWidthDraft(e.target.value.replace(/[^0-9]/g, "").slice(0, 3));
                    }}
                    onBlur={() => {
                      if (roomWidthDraft !== null) {
                        const parsed = Number.parseInt(roomWidthDraft, 10);
                        if (Number.isFinite(parsed)) {
                          const clamped = Math.max(10, Math.min(400, parsed));
                          commitPlan((prev) => ({
                            ...prev,
                            room: { ...prev.room, width: clamped },
                          }));
                        }
                        setRoomWidthDraft(null);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                    className="w-11 rounded bg-white px-1 py-0.5 text-center font-semibold text-stone-900"
                  />
                  <span>×</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Room depth"
                    value={roomDepthDraft ?? String(activePlan.room.depth)}
                    onChange={(e) => {
                      setRoomDepthDraft(e.target.value.replace(/[^0-9]/g, "").slice(0, 3));
                    }}
                    onBlur={() => {
                      if (roomDepthDraft !== null) {
                        const parsed = Number.parseInt(roomDepthDraft, 10);
                        if (Number.isFinite(parsed)) {
                          const clamped = Math.max(10, Math.min(400, parsed));
                          commitPlan((prev) => ({
                            ...prev,
                            room: { ...prev.room, depth: clamped },
                          }));
                        }
                        setRoomDepthDraft(null);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                    className="w-11 rounded bg-white px-1 py-0.5 text-center font-semibold text-stone-900"
                  />
                  <select
                    aria-label="Room dimension unit"
                    value={activePlan.room.unit}
                    onChange={(e) =>
                      commitPlan((prev) => ({
                        ...prev,
                        room: { ...prev.room, unit: e.target.value as RoomUnit },
                      }))
                    }
                    className="bg-transparent font-semibold text-stone-800 focus:outline-none"
                  >
                    <option value="ft">ft</option>
                    <option value="m">m</option>
                  </select>
                </div>
                <button className={studioButton} aria-pressed={showFloorNames} onClick={() => setShowFloorNames(!showFloorNames)}>Names</button>
                <button className={studioButton} title="Hold Alt to drag freely" aria-pressed={snapToGrid} onClick={() => setSnapToGrid(!snapToGrid)}>Snap</button>
                <label className={studioButton}>Color by{" "}
                  <select value={colorMode} onChange={e => setColorMode(e.target.value as typeof colorMode)}>
                    <option value="group">Group</option><option value="entree">Meal</option><option value="needs">Needs</option>
                  </select>
                </label>
                <div className="flex gap-1 rounded-lg border border-stone-200 bg-white p-0.5">
                  {[1, 1.25, 1.5].map((level) => (
                    <button key={level} aria-pressed={zoom === level} onClick={() => setZoom(level)}
                      className="rounded-md px-2 py-1 text-xs font-medium aria-pressed:bg-[#3d5a4c] aria-pressed:text-white">
                      {level * 100}%
                    </button>
                  ))}
                </div>

                <div className="hidden items-center rounded-lg border border-stone-200 bg-stone-100 p-0.5 lg:flex">
                  <button
                    type="button"
                    onClick={() => setStageMode("floor")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                      stageMode === "floor"
                        ? "bg-white text-stone-900 shadow-xs"
                        : "text-stone-600"
                    }`}
                  >
                    <Grid2x2 className="h-3.5 w-3.5" />
                    Floor Plan
                  </button>
                  <button
                    type="button"
                    onClick={() => setStageMode("cards")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                      stageMode === "cards"
                        ? "bg-white text-stone-900 shadow-xs"
                        : "text-stone-600"
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    Table Cards
                  </button>
                </div>
              </div>
            </div>

            {/* Interactive Room Floor Plan */}
            {(mobileTab === "floor" || stageMode === "floor") && (
              <div
                className={`p-3 sm:p-4 ${
                  mobileTab === "tables" ? "hidden lg:block" : ""
                } ${stageMode === "cards" ? "lg:hidden" : ""}`}
              >
                {/* Canvas height grows with the layout (e.g. 60 tables) — scroll vertically */}
                <div className={`max-h-[78vh] overflow-auto rounded-2xl border border-stone-200 bg-white ${showFloorNames ? "pb-20" : ""}`}>
                  <div
                    ref={roomRef}
                    onPointerDown={e => { if (e.target === e.currentTarget) setKeyboardTarget(null); }}
                    data-clarity-mask="true"
                    className="relative isolate select-none bg-white"
                    style={{
                      minWidth: `${canvasMinWidth}px`,
                      width: `${zoom * 100}%`,
                      aspectRatio: `${ROOM_WIDTH} / ${canvasH}`,
                      backgroundImage:
                        "radial-gradient(circle, #e7e5e4 1px, transparent 1px)",
                      backgroundSize: "24px 24px",
                    }}
                  >
                    {guides?.guideX != null && <div className="pointer-events-none absolute inset-y-0 z-40 border-l border-dashed border-[#618c76]"
                      style={{ left: `${guides.guideX / ROOM_WIDTH * 100}%` }} />}
                    {guides?.guideY != null && <div className="pointer-events-none absolute inset-x-0 z-40 border-t border-dashed border-[#618c76]"
                      style={{ top: `${guides.guideY / canvasH * 100}%` }} />}
                    {/* Room dimension watermark pill */}
                    <div className="pointer-events-none absolute right-3 bottom-2.5 rounded-md bg-stone-100/90 px-2 py-0.5 text-[10px] font-semibold text-stone-500">
                      {activePlan.room.width} × {activePlan.room.depth} {activePlan.room.unit}
                    </div>

                    {/* Draggable & Selectable Room Landmarks */}
                    {activePlan.landmarks.map((lm) => {
                      const pos = previewPosition?.kind === "landmark" && previewPosition.id === lm.id ? previewPosition : lm;
                      const isLmSelected = selectedLandmarkId === lm.id;
                      return (
                        <div
                          key={lm.id}
                          role="button"
                          data-canvas-item
                          tabIndex={0}
                          onPointerDown={(e) => handleLandmarkPointerDown(e, lm)}
                          onPointerMove={handleLandmarkPointerMove}
                          onPointerUp={handleLandmarkPointerUp}
                          onPointerCancel={handleLandmarkPointerUp}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              selectLandmark(lm.id);
                            }
                          }}
                          style={{
                            left: `${(pos.x / ROOM_WIDTH) * 100}%`,
                            top: `${(pos.y / canvasH) * 100}%`,
                            width: `${(lm.width / ROOM_WIDTH) * 100}%`,
                            height: `${(lm.height / canvasH) * 100}%`,
                          }}
                          className={`absolute flex cursor-grab touch-none items-center justify-center rounded-xl border border-dashed px-2 text-center text-[10px] font-semibold tracking-wider uppercase active:cursor-grabbing sm:text-xs ${
                            isLmSelected
                              ? "border-stone-900 bg-stone-100 text-stone-900 ring-2 ring-stone-900/15"
                              : "border-stone-300 bg-stone-50/90 text-stone-500 hover:border-stone-500"
                          }`}
                        >
                          <span className="truncate">{lm.label}</span>
                        </div>
                      );
                    })}

                    {/* Interactive Draggable Tables */}
                    {activePlan.tables.map((table) => {
                      // Real seatIndex slots: removing seat #2 keeps #3 in place
                      const seatedSlots = buildSeatSlotMap(table, activePlan.guests);
                      const seated = seatedSlots.filter(Boolean).length;
                      const isSelected = !selectedLandmarkId && selectedTable?.id === table.id;
                      const hasConflict = conflictTableIds.has(table.id);
                      const isDropTarget = dropTargetTableId === table.id;
                      const isSparse = seated > 0 && seated < table.capacity * 0.5;
                      const seatDots = computeSeatDotPositions(table);
                      const isVertical = table.orientation === "vertical";

                      const bodyShapeClass =
                        table.shape === "round"
                          ? "h-18 w-18 rounded-full sm:h-20 sm:w-20"
                          : table.shape === "pod"
                            ? "h-14 w-18 rounded-xl sm:h-15 sm:w-20"
                            : table.shape === "head"
                              ? isVertical
                                ? "h-32 w-13 rounded-xl sm:h-36 sm:w-14"
                                : "h-12 w-32 rounded-xl sm:h-13 sm:w-36"
                              : isVertical
                                ? "h-28 w-13 rounded-xl sm:h-32 sm:w-15"
                                : "h-13 w-28 rounded-xl sm:h-14 sm:w-32";

                      const interactive = getMinSeatDotSpacing(table) >= 16;
                      const pos = previewPosition?.kind === "table" && previewPosition.id === table.id ? previewPosition : table;
                      const roster = seatedSlots.filter((g): g is Guest => g !== null);
                      const expanded = isSelected;
                      return (
                        <div
                          key={table.id}
                          id={`floor-${table.id}`}
                          data-canvas-item
                          className={`group/table absolute -translate-x-1/2 -translate-y-1/2 hover:z-30 ${isSelected ? "z-30" : ""}`}
                          style={{ left: `${(pos.x / ROOM_WIDTH) * 100}%`, top: `${(pos.y / canvasH) * 100}%` }}
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            onPointerDown={(e) => handleTablePointerDown(e, table)}
                            onPointerMove={handleTablePointerMove}
                            onPointerUp={handleTablePointerUp}
                            onPointerCancel={handleTablePointerUp}
                            onKeyDown={(e) => {
                              if (e.target !== e.currentTarget) return;
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                activateCanvasTable(table.id);
                              }
                            }}
                            onDragOver={(e) => {
                              if (draggedGuestId) {
                                e.preventDefault();
                                setDropTargetTableId(table.id);
                              }
                            }}
                            onDragLeave={() => {
                              if (dropTargetTableId === table.id) setDropTargetTableId(null);
                            }}
                            onDrop={(e) => dropGuest(e, table.id)}
                            className={`relative flex cursor-grab touch-none active:cursor-grabbing flex-col items-center justify-center border-2 px-1.5 text-center shadow-xs transition-all ${bodyShapeClass} ${
                              isDropTarget
                                ? "scale-105 border-[#3d5a4c] bg-[#e9f3ed] ring-4 ring-[#3d5a4c]/20"
                                : hasConflict
                                  ? "border-amber-500 bg-amber-50"
                                  : isSelected
                                    ? "border-stone-900 bg-[#faf8f4] ring-4 ring-stone-900/10"
                                    : "border-stone-300 bg-[#faf8f4] hover:border-stone-500"
                            }`}
                          >
                            <span className="max-w-full truncate text-[10px] font-bold text-stone-900 sm:text-xs">
                              {table.name}
                            </span>
                            <span
                              title={
                                isSparse
                                  ? "Table is under half full — consider condensing tables"
                                  : undefined
                              }
                              className={`text-[9px] font-medium sm:text-[10px] ${
                                isSparse ? "text-sky-700" : "text-stone-500"
                              }`}
                            >
                              {seated}/{table.capacity}
                            </span>
                            {hasConflict && (
                              <span
                                title="Keep-apart conflict at this table"
                                className="absolute -top-2 -right-2 flex h-5 w-5 items-center justify-center rounded-full bg-amber-500 text-white shadow-xs"
                              >
                                <AlertTriangle className="h-3 w-3" />
                              </span>
                            )}
                          </div>
                          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                            {seatDots.map((dot, idx) => {
                              const occupant = seatedSlots[idx];
                              const key = `${table.id}:${idx}`;
                              const style = { transform: `translate(${dot.x}px, ${dot.y}px)` };
                              const visual = (
                                <span style={{ backgroundColor: occupant ? guestColor(occupant).color : "#faf8f4" }}
                                  className={`block h-3 w-3 rounded-full border ${occupant ? "border-white shadow-xs" : "border-stone-300"}`} />
                              );
                              if (!interactive) return <span key={idx} className="absolute" style={style}>{visual}</span>;
                              const label = occupant
                                ? [`#${idx + 1}`, occupant.name, ENTREE_LABELS[occupant.entree].label,
                                    ...occupant.needs.map((need) => SPECIAL_NEED_LABELS[need].label)].join(" · ")
                                : `Seat #${idx + 1} · Open`;
                              return (
                                <button key={idx} type="button" style={style} aria-label={label}
                                  className={`group pointer-events-auto absolute grid h-4 w-4 place-items-center rounded-full hover:z-10 focus:z-10 ${occupant ? "cursor-grab" : ""} ${dropTargetSeat === key || highlightSeat === key ? "ring-2 ring-[#3d5a4c]" : ""}`}
                                  draggable={Boolean(occupant)}
                                  onDragStart={(e) => occupant && beginGuestDrag(e, occupant.id, "seat")}
                                  onDragEnd={clearGuestDragState}
                                  {...seatDropProps(table.id, idx)}
                                  onClick={() => activateCanvasTable(table.id, idx)}
                                >
                                  {visual}
                                  <span className="pointer-events-none absolute bottom-full mb-1 hidden w-max max-w-48 rounded-md bg-stone-900 px-2 py-1 text-[11px] text-white group-hover:block group-focus:block">
                                    {label}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                          {showFloorNames && seated > 0 && pos === table && (
                            <div className={`pointer-events-none absolute text-[9px] leading-tight text-stone-800 ${
                              table.x < 180 ? "left-1/2" : table.x > ROOM_WIDTH - 180 ? "right-1/2" : "left-1/2 -translate-x-1/2"
                            }`} style={{ top: `calc(50% + ${getTableFootprintCss(table).height / 2 - 4}px)` }}>
                              {!expanded && hasRoomForFloorNamePill(table, activePlan.tables, canvasMinWidth) && (
                                <div className="flex h-4 w-max max-w-[144px] items-center gap-1 rounded-full bg-white/95 px-1.5 ring-1 ring-stone-200 group-hover/table:hidden">
                                  {roster.slice(0, 2).map(g => (
                                    <span key={g.id} className="truncate">
                                      <i className="mr-0.5 inline-block size-1.5 rounded-full" style={{ backgroundColor: guestColor(g).color }} />
                                      {formatShortGuestName(g.name)}
                                    </span>
                                  ))}
                                  {seated > 2 && <span>+{seated - 2}</span>}
                                </div>
                              )}
                              <div className={`w-[164px] grid-cols-2 gap-1 rounded-lg bg-white p-1.5 shadow-sm ring-1 ring-stone-200 ${expanded ? "grid" : "hidden group-hover/table:grid"}`}>
                                {roster.map(g => (
                                  <span key={g.id} className="truncate">
                                    <i className="mr-1 inline-block size-1.5 rounded-full" style={{ backgroundColor: guestColor(g).color }} />
                                    {formatShortGuestName(g.name)}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
                {legend.size > 0 && <div className="mt-2 flex gap-3 overflow-x-auto text-[11px] whitespace-nowrap">
                  {[...legend].map(([label, color]) => <span key={label}>
                    <i className="mr-1 inline-block size-2 rounded-full" style={{ backgroundColor: color }} />{label}
                  </span>)}
                </div>}
                <p className="mt-2 text-center text-[11px] text-stone-500">
                  Drag tables or room areas to build your layout, or drag any guest directly onto a table. Larger layouts scroll both ways.
                </p>
              </div>
            )}

            {/* Table Cards View */}
            {(mobileTab === "tables" || stageMode === "cards") && (
              <div
                data-clarity-mask="true"
                className={`grid gap-3 p-4 sm:grid-cols-2 ${
                  mobileTab === "floor" ? "hidden lg:grid" : ""
                } ${stageMode === "floor" ? "lg:hidden" : ""}`}
              >
                {activePlan.tables.map((table) => {
                  const seatedSlots = buildSeatSlotMap(table, activePlan.guests);
                  const seated = seatedSlots.filter(Boolean).length;
                  const hasConflict = conflictTableIds.has(table.id);
                  const isSparse = seated > 0 && seated < table.capacity * 0.5;
                  return (
                    <div
                      key={table.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        selectTable(table.id);
                      }}
                      onKeyDown={(e) => {
                        // Only handle keys pressed on the card itself so inner
                        // buttons (Unseat) keep working from the keyboard
                        if (
                          (e.key === "Enter" || e.key === " ") &&
                          e.target === e.currentTarget
                        ) {
                          e.preventDefault();
                          selectTable(table.id);
                        }
                      }}
                      onDragOver={e => {
                        if (!draggedGuestId) return;
                        e.preventDefault();
                        setDropTargetTableId(table.id);
                      }}
                      onDragLeave={e => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTargetTableId(null);
                      }}
                      onDrop={e => dropGuest(e, table.id)}
                      className={`min-w-0 cursor-pointer rounded-xl border p-3.5 transition-colors ${
                        dropTargetTableId === table.id || dropTargetSeat?.startsWith(`${table.id}:`)
                          ? "border-[#3d5a4c] bg-[#e9f3ed] ring-2 ring-[#3d5a4c]/25"
                          : selectedTable?.id === table.id
                          ? "border-stone-900 ring-2 ring-stone-900/10"
                          : hasConflict
                            ? "border-amber-400 bg-amber-50/40"
                            : "border-stone-200 hover:border-stone-400"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold wrap-anywhere text-stone-900">{table.name}</h3>
                          <p className="text-[11px] text-stone-500">{table.sizeLabel}</p>
                        </div>
                        <span
                          title={
                            isSparse
                              ? "Table is under half full — consider condensing tables"
                              : undefined
                          }
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            isSparse
                              ? "bg-sky-100 text-sky-800"
                              : "bg-stone-100 text-stone-700"
                          }`}
                        >
                          {seated}/{table.capacity}
                          {isSparse ? " · Sparse" : ""}
                        </span>
                      </div>
                      <ul className="mt-2.5 space-y-1.5">
                        {seated === 0 ? (
                          <li className="text-xs text-stone-400">No guests assigned yet</li>
                        ) : (
                          seatedSlots.map((g, seatIdx) =>
                            g ? (
                              <li
                                key={g.id}
                                draggable
                                onDragStart={e => beginGuestDrag(e, g.id, "chip")}
                                onDragEnd={clearGuestDragState}
                                {...(dragSource === "chip" || dragSource === "seat" ? seatDropProps(table.id, seatIdx) : {})}
                                className={`flex cursor-grab items-center justify-between gap-2 rounded-lg bg-[#faf8f4] px-2 py-1 text-xs ${
                                  dropTargetSeat === `${table.id}:${seatIdx}` ? "ring-2 ring-[#3d5a4c]" : ""
                                }`}
                              >
                                <button className="flex min-w-0 flex-1 items-center gap-1 font-medium text-stone-800 hover:underline"
                                  onClick={e => { e.stopPropagation(); editGuest(g.id); }}>
                                  <span className="shrink-0 text-[10px] font-bold text-stone-400">
                                    #{seatIdx + 1}
                                  </span>
                                  <span className="truncate">{g.name}</span>
                                </button>
                                <button aria-label={`${g.locked ? "Unlock" : "Lock"} ${g.name}`}
                                  onClick={e => { e.stopPropagation(); toggleGuestLock(g.id); }}>
                                  {g.locked ? <Lock size={13} /> : <Unlock size={13} className="text-stone-400" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    assignGuestToTable(g.id, null);
                                  }}
                                  className="text-[11px] text-stone-400 hover:text-red-600"
                                  aria-label={`Unseat ${g.name}`}
                                >
                                  ×
                                </button>
                              </li>
                            ) : null
                          )
                        )}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Selected Landmark Inspector Bar */}
            {selectedLandmark ? (
              <div
                data-clarity-mask="true"
                className="mt-auto border-t border-stone-200 bg-white p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-stone-500 uppercase">
                      Room Area:
                    </span>
                    <input
                      type="text"
                      value={selectedLandmark.label}
                      onChange={(e) =>
                        handleUpdateLandmark(selectedLandmark.id, {
                          label: e.target.value.slice(0, 32),
                        })
                      }
                      aria-label="Room area label"
                      className="w-48 rounded-lg border border-stone-300 bg-[#faf8f4] px-2.5 py-1.5 text-sm font-bold text-stone-900"
                    />
                    {(["width", "height"] as const).map(axis => {
                      const width = axis === "width";
                      const value = selectedLandmark[axis];
                      const adjust = (delta: number) => resizeArea(selectedLandmark,
                        selectedLandmark.width + (width ? delta : 0), selectedLandmark.height + (width ? 0 : delta));
                      return <div key={axis} className="flex items-center gap-1 text-xs">
                        {width ? "W" : "H"}
                        <button className={studioButton} aria-label={`Decrease ${axis}`} disabled={value <= (width ? 80 : 36)} onClick={() => adjust(-20)}>−</button>
                        {value}
                        <button className={studioButton} aria-label={`Increase ${axis}`} disabled={value >= (width ? 420 : 180)} onClick={() => adjust(20)}>+</button>
                      </div>;
                    })}
                    <button className={studioButton} title="Swap width & height (clamped to allowed dimensions)"
                      onClick={() => resizeArea(selectedLandmark, selectedLandmark.height, selectedLandmark.width)}>Rotate</button>
                    <button
                      type="button"
                      onClick={() => { setSelectedLandmarkId(null); setKeyboardTarget(null); }}
                      className="rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-50"
                    >
                      Back to Table
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteLandmark(selectedLandmark.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove Area
                  </button>
                </div>
              </div>
            ) : (
              /* Selected Table Inspector Bar */
              selectedTable && (
                <div
                  data-clarity-mask="true"
                  className="mt-auto border-t border-stone-200 bg-white p-4"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={selectedTable.name}
                        onChange={(e) =>
                          handleUpdateTable(selectedTable.id, {
                            name: e.target.value.slice(0, 48),
                          })
                        }
                        aria-label="Selected table name"
                        className="w-36 rounded-lg border border-stone-300 bg-[#faf8f4] px-2.5 py-1.5 text-sm font-bold text-stone-900 focus:border-stone-500 focus:bg-white focus:outline-none"
                      />
                      <select
                        aria-label="Table shape"
                        value={selectedTable.shape}
                        onChange={(e) =>
                          handleUpdateTable(selectedTable.id, {
                            shape: e.target.value as TableShape,
                          })
                        }
                        className="rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs font-medium text-stone-700"
                      >
                        <option value="round">Round</option>
                        <option value="rectangle">Banquet Rect</option>
                        <option value="head">Head Table</option>
                        <option value="pod">Classroom Pod</option>
                      </select>

                      <select
                        aria-label="Rental table size specification"
                        value={selectedTable.sizeLabel}
                        onChange={(e) =>
                          handleUpdateTable(selectedTable.id, { sizeLabel: e.target.value })
                        }
                        className="rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs font-medium text-stone-700"
                      >
                        {Array.from(
                          new Set([
                            selectedTable.sizeLabel,
                            ...TABLE_SIZE_PRESETS[selectedTable.shape],
                          ])
                        ).map((sz) => (
                          <option key={sz} value={sz}>
                            {sz}
                          </option>
                        ))}
                      </select>

                      {(selectedTable.shape === "rectangle" || selectedTable.shape === "head") && (
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateTable(selectedTable.id, {
                              orientation:
                                selectedTable.orientation === "vertical"
                                  ? "horizontal"
                                  : "vertical",
                            })
                          }
                          aria-label="Rotate table orientation"
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                          {selectedTable.orientation === "vertical" ? "Vertical" : "Horizontal"}
                        </button>
                      )}

                      <div className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-medium text-stone-700">
                        <span>Seats:</span>
                        <button
                          type="button"
                          onClick={() =>
                            requestChangeTableCapacity(selectedTable, selectedTable.capacity - 1)
                          }
                          disabled={selectedTable.capacity <= 2}
                          aria-label="Decrease seats"
                          className="rounded px-1.5 py-0.5 font-bold text-stone-700 hover:bg-stone-100 disabled:opacity-35"
                        >
                          −
                        </button>
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label="Table seat capacity"
                          value={capacityDraft ?? String(selectedTable.capacity)}
                          onChange={(e) => {
                            const digits = e.target.value.replace(/[^0-9]/g, "").slice(0, 2);
                            setCapacityDraft(digits);
                          }}
                          onBlur={() => {
                            if (capacityDraft !== null) {
                              const parsed = Number.parseInt(capacityDraft, 10);
                              if (Number.isFinite(parsed)) {
                                requestChangeTableCapacity(selectedTable, parsed);
                              } else {
                                setCapacityDraft(null);
                              }
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.currentTarget.blur();
                            }
                          }}
                          className="w-8 text-center font-bold text-stone-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            requestChangeTableCapacity(selectedTable, selectedTable.capacity + 1)
                          }
                          disabled={selectedTable.capacity >= 24}
                          aria-label="Increase seats"
                          className="rounded px-1.5 py-0.5 font-bold text-stone-700 hover:bg-stone-100 disabled:opacity-35"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDeleteTable(selectedTable.id)}
                      className="inline-flex items-center gap-1 self-start rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 sm:self-auto"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Table
                    </button>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button className={studioButton} onClick={() => {
                      const result = duplicateTable(activePlan.tables, selectedTable.id);
                      addTables(result.tables, result.addedTable ? [result.addedTable] : []);
                    }}>Duplicate</button>
                    {activePlan.tables.length >= 2 && (
                      <select className={`${studioButton} max-w-full`} aria-label="Swap all guests with another table"
                        value="" onChange={e => swapTables(selectedTable, e.target.value)}>
                        <option value="" disabled>Swap seats with…</option>
                        {activePlan.tables.filter(t => t.id !== selectedTable.id).map(t =>
                          <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    )}
                    {splitHouseholds.some(s => s.tableIds.includes(selectedTable.id)) && (
                      <span className="text-xs text-sky-900">Split household {fixButton}</span>
                    )}
                  </div>
                  {/* Seated Guests Chips for Selected Table */}
                  <div className="mt-3">
                    {conflicts
                      .filter((c) => c.tableId === selectedTable.id)
                      .map((c, idx) => (
                        <div
                          key={idx}
                          className="mb-2 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                        >
                          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                          <span>
                            Keep-apart conflict: <strong>{c.guestA.name}</strong> and{" "}
                            <strong>{c.guestB.name}</strong> are seated together here.
                          </span>
                          {idx === 0 && fixButton}
                        </div>
                      ))}

                    <div className="flex flex-wrap gap-1.5">
                      {buildSeatSlotMap(selectedTable, activePlan.guests).map((g, seatIdx) =>
                        g ? (
                        <span
                          key={`guest-${g.id}`}
                          draggable
                          onDragStart={(e) => beginGuestDrag(e, g.id, "chip")}
                          onDragEnd={clearGuestDragState}
                          {...seatDropProps(selectedTable.id, seatIdx)}
                          className={`inline-flex cursor-grab items-center gap-1.5 rounded-full border border-stone-200 bg-[#faf8f4] py-1 pr-1.5 pl-2 text-xs text-stone-800 ${[highlightSeat, dropTargetSeat].includes(`${selectedTable.id}:${seatIdx}`) ? "ring-2 ring-[#3d5a4c]" : ""}`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleGuestLock(g.id)}
                            title={
                              g.locked
                                ? "Unlock seat (allow Shuffle to move)"
                                : "Lock seat (pin during Shuffle)"
                            }
                            aria-label={g.locked ? `Unlock ${g.name}` : `Lock ${g.name}`}
                            className={`rounded-full p-0.5 transition-colors ${
                              g.locked
                                ? "bg-stone-800 text-white"
                                : "text-stone-400 hover:bg-stone-200 hover:text-stone-700"
                            }`}
                          >
                            {g.locked ? (
                              <Lock className="h-2.5 w-2.5" />
                            ) : (
                              <Unlock className="h-2.5 w-2.5" />
                            )}
                          </button>
                          <span className="text-[10px] font-bold text-stone-400">
                            #{seatIdx + 1}
                          </span>
                          <span className="font-medium">{g.name}</span>
                          {g.entree !== "standard" && (
                            <span
                              className="rounded px-1 text-[9px] font-bold text-white"
                              style={{ backgroundColor: ENTREE_LABELS[g.entree].color }}
                            >
                              {ENTREE_LABELS[g.entree].short}
                            </span>
                          )}
                          {g.needs.map((need) => (
                            <span
                              key={need}
                              className="rounded px-1 text-[9px] font-bold text-white"
                              style={{ backgroundColor: SPECIAL_NEED_LABELS[need].color }}
                            >
                              {SPECIAL_NEED_LABELS[need].short}
                            </span>
                          ))}
                          <button
                            type="button"
                            onClick={() => assignGuestToTable(g.id, null)}
                            className="rounded-full p-0.5 text-stone-400 hover:bg-stone-200 hover:text-stone-900"
                            aria-label={`Unseat ${g.name}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                        ) : (
                          <span key={`empty-${seatIdx}`} {...seatDropProps(selectedTable.id, seatIdx)}
                            className={`rounded-full border border-dashed px-2 py-1 text-xs text-stone-500 ${[highlightSeat, dropTargetSeat].includes(`${selectedTable.id}:${seatIdx}`) ? "ring-2 ring-[#3d5a4c]" : ""}`}>
                            #{seatIdx + 1} Open
                          </span>
                        )
                      )}

                      {buildSeatSlotMap(selectedTable, activePlan.guests).filter(Boolean).length <
                        selectedTable.capacity &&
                        activePlan.guests.some((g) => !g.tableId) && (
                          <select
                            aria-label={`Quick seat an unseated guest at ${selectedTable.name}`}
                            value=""
                            onChange={(e) => {
                              if (e.target.value) {
                                assignGuestToTable(e.target.value, selectedTable.id);
                              }
                            }}
                            className="max-w-full rounded-full border border-dashed border-[#3d5a4c] bg-[#f0f5f2] px-3 py-1 text-xs font-semibold text-[#233d32]"
                          >
                            <option value="">+ Seat guest here...</option>
                            {activePlan.guests
                              .filter((g) => !g.tableId)
                              .map((g) => (
                                <option key={g.id} value={g.id}>
                                  {g.name}
                                  {g.household ? ` · ${g.household}` : ` (${g.group})`}
                                </option>
                              ))}
                          </select>
                        )}
                    </div>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      </div>
      </div>

      {/* Toast Notification (Clarity-masked) */}
      {toast && (
        <div
          role="status"
          data-clarity-mask="true"
          className="fixed right-4 bottom-4 z-[60] max-w-[calc(100vw-2rem)] flex items-center gap-3 rounded-xl bg-stone-900 px-4 py-2.5 text-xs font-semibold text-[#faf8f4] shadow-lg"
        >
          <span>{toast.message}</span>
          {toast.onUndo && (
            <button
              type="button"
              onClick={toast.onUndo}
              className="rounded-md bg-[#faf8f4]/15 px-2 py-1 text-[11px] font-bold text-white underline hover:bg-[#faf8f4]/25"
            >
              {toast.undoLabel || "Undo"}
            </button>
          )}
        </div>
      )}

      {/* Bulk Paste & RSVP CSV Modal */}
      {bulkOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-paste-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBulkOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 id="bulk-paste-title" className="font-serif text-lg font-bold text-stone-900">
                Import Guests (CSV or Bulk Paste)
              </h2>
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
                aria-label="Close bulk paste dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Direct The Knot / Zola CSV Drop Bar */}
            <div className="mt-3 flex flex-col items-start justify-between gap-2 rounded-xl border border-[#3d5a4c]/25 bg-[#f0f5f2] p-3 sm:flex-row sm:items-center">
              <div>
                <p className="text-xs font-semibold text-[#233d32]">
                  Have a guest list from The Knot, Zola, or WithJoy?
                </p>
                <p className="text-[11px] text-stone-600">
                  Upload the exported CSV to auto-combine names, keep households together, and skip declined RSVPs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                className="shrink-0 rounded-lg bg-[#3d5a4c] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f473c]"
              >
                Upload .CSV
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-stone-600">
              Or paste lines directly using{" "}
              <code className="rounded bg-stone-100 px-1 py-0.5 text-[11px]">
                Name, Group, Entree/Allergy, Household
              </code>
              . Existing guests are preserved.
            </p>

            <div className="mt-2.5">
              <label className="text-xs font-medium text-stone-700">
                Default group when not specified
                <input
                  type="text"
                  value={bulkDefaultGroup}
                  onChange={(e) => setBulkDefaultGroup(e.target.value)}
                  data-clarity-mask="true"
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-1.5 text-xs text-stone-900"
                />
              </label>
            </div>

            <textarea
              rows={7}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              data-clarity-mask="true"
              placeholder={
                "\"Smith, John\", Bride Family, Beef, Smith Couple\nJane Smith, Bride Family, Vegan, Smith Couple\nAlex Rivera, College Friends, Gluten-Free\nSamira Haddad"
              }
              className="mt-3 w-full rounded-xl border border-stone-300 bg-[#faf8f4] p-3 text-xs text-stone-900 placeholder:text-stone-400 focus:border-stone-500 focus:bg-white focus:outline-none"
            />
            <label className="mt-2 flex items-center gap-2 text-xs font-medium">
              <input type="checkbox" checked={bulkReplace} onChange={(e) => setBulkReplace(e.target.checked)} />
              Replace existing guests
            </label>
            <div className="mt-3 flex items-center justify-between">
              <span className="text-xs text-stone-600">
                Detected <strong>{bulkParsedPreview.length}</strong>{" "}
                {bulkParsedPreview.length === 1 ? "guest" : "guests"}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setBulkOpen(false)}
                  className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-semibold text-stone-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={bulkParsedPreview.length === 0}
                  onClick={handleImportBulkGuests}
                  className="rounded-lg bg-stone-900 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                >
                  Add {bulkParsedPreview.length} Guests
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Guest Editor Modal (Household, Entrée, Allergies & Venue Needs, Lock, Keep-Apart) */}
      {editingGuest && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-guest-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) editGuest(null);
          }}
        >
          <div
            data-clarity-mask="true"
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 id="edit-guest-title" className="font-serif text-lg font-bold text-stone-900">
                Edit Guest Details
              </h2>
              <button
                type="button"
                onClick={() => editGuest(null)}
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
                aria-label="Close guest editor"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <label className="block text-xs font-semibold text-stone-700">
                Full name
                <input
                  type="text"
                  value={editingGuest.name}
                  onChange={(e) =>
                    commitPlan((prev) => ({
                      ...prev,
                      guests: prev.guests.map((g) =>
                        g.id === editingGuest.id
                          ? { ...g, name: e.target.value.slice(0, 80) }
                          : g
                      ),
                    }), { nextSampleGuestsActive: false, coalesceKey: `${editingGuest.id}:name` })
                  }
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs text-stone-900"
                />
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="block text-xs font-semibold text-stone-700">
                  Group / Circle
                  <input
                    type="text"
                    value={editingGuest.group}
                    onChange={(e) =>
                      commitPlan((prev) => ({
                        ...prev,
                        guests: prev.guests.map((g) =>
                          g.id === editingGuest.id
                            ? { ...g, group: e.target.value.slice(0, 40) }
                            : g
                        ),
                      }), { nextSampleGuestsActive: false, coalesceKey: `${editingGuest.id}:group` })
                    }
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs text-stone-900"
                  />
                </label>

                <label className="block text-xs font-semibold text-stone-700">
                  Household / Couple (+1)
                  <input
                    type="text"
                    value={editingGuest.household}
                    placeholder="e.g. O'Connor Family"
                    onChange={(e) =>
                      commitPlan((prev) => ({
                        ...prev,
                        guests: prev.guests.map((g) =>
                          g.id === editingGuest.id
                            ? { ...g, household: e.target.value.slice(0, 48) }
                            : g
                        ),
                      }), { nextSampleGuestsActive: false, coalesceKey: `${editingGuest.id}:household` })
                    }
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs text-stone-900"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="block text-xs font-semibold text-stone-700">
                  Entrée / Meal Choice
                  <select
                    value={editingGuest.entree}
                    onChange={(e) =>
                      commitPlan((prev) => ({
                        ...prev,
                        guests: prev.guests.map((g) =>
                          g.id === editingGuest.id
                            ? { ...g, entree: e.target.value as EntreeChoice }
                            : g
                        ),
                      }), { nextSampleGuestsActive: false })
                    }
                    className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs text-stone-900"
                  >
                    {(Object.keys(ENTREE_LABELS) as EntreeChoice[]).map((eKey) => (
                      <option key={eKey} value={eKey}>
                        {ENTREE_LABELS[eKey].label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex items-end">
                  <label className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-stone-300 bg-[#faf8f4] px-3 py-2 text-xs font-semibold text-stone-800">
                    <span className="flex items-center gap-1.5">
                      <Lock className="h-3.5 w-3.5 text-stone-600" />
                      Pin / Lock Seat
                    </span>
                    <input
                      type="checkbox"
                      disabled={!editingGuest.tableId}
                      checked={editingGuest.locked}
                      onChange={() => toggleGuestLock(editingGuest.id)}
                      className="h-4 w-4 accent-stone-900"
                    />
                  </label>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-stone-700">
                  Allergies & Venue Accommodations
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {(Object.keys(SPECIAL_NEED_LABELS) as SpecialNeedTag[]).map((tag) => {
                    const active = editingGuest.needs.includes(tag);
                    const meta = SPECIAL_NEED_LABELS[tag];
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => toggleGuestNeed(editingGuest.id, tag)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                          active
                            ? "border-transparent text-white"
                            : "border-stone-200 bg-[#faf8f4] text-stone-700 hover:border-stone-400"
                        }`}
                        style={active ? { backgroundColor: meta.color } : undefined}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="block text-xs font-semibold text-stone-700">
                Notes (e.g. severe shellfish allergy, front row 504, VIP toast)
                <input
                  type="text"
                  value={editingGuest.notes}
                  onChange={(e) =>
                    commitPlan((prev) => ({
                      ...prev,
                      guests: prev.guests.map((g) =>
                        g.id === editingGuest.id
                          ? { ...g, notes: e.target.value.slice(0, 240) }
                          : g
                      ),
                    }), { nextSampleGuestsActive: false, coalesceKey: `${editingGuest.id}:notes` })
                  }
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs text-stone-900"
                />
              </label>

              <div>
                <p className="text-xs font-semibold text-stone-700">
                  Keep apart from (flags conflict if at the same table)
                </p>
                <input type="search" aria-label="Search keep-apart guests" placeholder="Search guests…"
                  className="mt-2 w-full rounded-lg border border-stone-200 px-2 py-1.5 text-xs"
                  value={keepApartQuery} onChange={e => setKeepApartQuery(e.target.value)} />
                <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto rounded-xl border border-stone-200 bg-[#faf8f4] p-2">
                  {activePlan.guests
                    .filter(other => other.id !== editingGuest.id &&
                      other.name.toLowerCase().includes(keepApartQuery.trim().toLowerCase()))
                    .sort((a, b) => Number(editingGuest.avoidIds.includes(b.id)) - Number(editingGuest.avoidIds.includes(a.id)))
                    .map((other) => {
                      const checked = editingGuest.avoidIds.includes(other.id);
                      return (
                        <label
                          key={other.id}
                          className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1 text-xs hover:bg-white"
                        >
                          <span className="truncate text-stone-800">
                            {other.name}{" "}
                            <span className="text-stone-400">({other.group})</span>
                          </span>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleAvoid(editingGuest.id, other.id)}
                            className="h-3.5 w-3.5 accent-amber-600"
                          />
                        </label>
                      );
                    })}
                </div>
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => editGuest(null)}
                className="rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-white"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Confirmation Modal */}
      {confirmState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-action-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmState(null);
          }}
        >
          <div
            data-clarity-mask="true"
            className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl"
          >
            <h2 id="confirm-action-title" className="font-serif text-lg font-bold text-stone-900">
              {confirmState.title}
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-stone-600">{confirmState.body}</p>
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setConfirmState(null)}
                className="rounded-lg border border-stone-300 px-3.5 py-2 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
              {confirmState.onSecondary && (
                <button
                  type="button"
                  onClick={confirmState.onSecondary}
                  className="rounded-lg border border-stone-400 px-3.5 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50"
                >
                  {confirmState.secondaryLabel}
                </button>
              )}
              <button
                type="button"
                onClick={confirmState.onConfirm}
                className="rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-stone-800"
              >
                {confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export Studio Modal */}
      <ExportStudioModal
        key={initialExportOptions ? "returned" : "default"}
        sharedPlan={sharedPreview}
        initialExportOptions={initialExportOptions}
        open={exportOpen}
        onClose={handleCloseExportStudio}
        plan={activePlan}
      />
    </div>
  );
}
