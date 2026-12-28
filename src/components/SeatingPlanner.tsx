"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Eye, Maximize2, Minimize2, PanelLeftOpen, PanelLeftClose,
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
  QrCode,
} from "lucide-react";
import { compareCloudPlanSummaries, type CloudPlanDetail, type CloudPlanSummary } from "@/lib/cloud-plan-types";
import { clearPendingCloudFailure, cloudFailureStatus, recordPendingCloudFailure, takePendingCloudFailure,
  cloudFailureGuard, type CloudFailureStatus, cloudSessionGuard, deleteCloudPlan, formatPlanTimestamp, getCloudPlan, listCloudPlans, makeCopyTitle,
  persistTargetSnapshot, runQueuedCloudSave, waitForPendingCloudSaves, type CloudSaveTarget } from "@/lib/plans-client";
import { ApiClientError, clearExpiredCloudRecovery, buildGoogleLoginUrl, savePendingReturn, type PendingReturnState, consumePendingReturn, peekPendingReturn, peekActivePendingReturn, type ExportOptions } from "@/lib/auth-client";
import { useLocale } from "./LocaleProvider";
import { getPlannerCopy } from "@/lib/i18n/planner";
import { normalizeAppPath, stripLocalePrefix, consumeLocaleSwitchSnapshot, peekLocaleSwitchSnapshot, saveLocaleSwitchSnapshot } from "@/lib/i18n/types";
import { useAuth } from "./AuthProvider";
import ExportStudioModal from "@/components/ExportStudioModal";
import { trackEvent } from "@/lib/analytics";
import { getPresetById, SEATING_PRESETS } from "@/lib/presets";
import {
  ALLOWED_FLOORPLAN_MIME_TYPES, MAX_FLOORPLAN_FILE_BYTES, parseImageHeaderDimensions,
  validateFloorplanImageMeta, computeRoomDepthForAspect,
  batchRenameTables, type TableNameTheme,
  autoArrangeTables, arrangeTablesByPattern, computeDragTableHints, findTightTablePairs,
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
  fitPlanToRoomDimensions,
  getTableGuests,
  makeId,
  parseGuestLines,
  inspectTabularImport, applyTabularImportMapping, planAdditionalTablesForImport,
  clampCanvasZoom, stepCanvasZoom, computeAnchoredScroll,
  computeFitZoom, setTableGuestsLock, groupGuestsForSidebar, applyBatchGuestAction,
  type CsvColumnRole, type TabularImportInspection, type BatchGuestAction,
  ROOM_WIDTH,
  shuffleAllSeats,
  validateImportedPlan,
  truncateGraphemes,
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
  type RoomDimensions,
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
const MAX_PREVIEW_COLUMNS = 60;
const columnLabels: Record<CsvColumnRole, string> = {
  ignore: "Ignore", fullName: "Full name", firstName: "First name", lastName: "Last name",
  group: "Group", household: "Household", entree: "Meal", allergy: "Allergy",
  dietary: "Dietary", accessibility: "Accessibility", notes: "Notes", rsvp: "RSVP",
};

interface CsvPreview extends Pick<TabularImportInspection, "columnRoles" | "autoExtraRoles" | "hasHeader"> {
  revision: number;
  seq: number;
  source: "csv" | "paste";
  inspection: TabularImportInspection;
  userEditedRoles: boolean;
  defaultGroup: string;
  replaceExisting: boolean;
  autoAddTables: boolean;
  seatsPerTable: number;
}

function summarizeImport(preview: CsvPreview, plan: SeatingPlan) {
  const { inspection, replaceExisting, seatsPerTable } = preview;
  const summary = applyTabularImportMapping(inspection.rows, {
    ...preview, rawText: inspection.rawText,
    useLineFallbackWhenHeaderless: !preview.userEditedRoles && !inspection.hasHeader,
  });
  return { ...summary, ...planAdditionalTablesForImport(plan.tables, summary.guests.length,
    plan.guests.length, replaceExisting, seatsPerTable) };
}

function isSpacePanBlockedTarget(target: EventTarget | null) {
  return target instanceof Element && !!target.closest(
    'button,[role="button"],a,input,textarea,select,[contenteditable="true"],[role="dialog"],[role="toolbar"],summary'
  );
}

type DragSource = "household" | "sidebar" | "chip" | "seat";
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

const studioButton = "h-8 whitespace-nowrap shrink-0 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 hover:border-[#3d5a4c] aria-pressed:bg-[#3d5a4c] aria-pressed:text-white";
type CanvasTarget = { kind: "table" | "landmark"; id: string };

function isInteractiveTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input,textarea,select,a[href],[role="toolbar"],summary,[role="menuitem"],[contenteditable="true"]') ||
    (target instanceof HTMLElement && target.isContentEditable) ||
    (target.closest('button,[role="button"]') && !target.closest("[data-canvas-item]")));
}

export default function SeatingPlanner({ defaultPreset }: SeatingPlannerProps) {
  const locale = useLocale();
  const copy = useMemo(() => getPlannerCopy(locale), [locale]);
  const [workspaceEpoch, setWorkspaceEpoch] = useState(0);
  const [plan, setPlan] = useState<SeatingPlan>(() => getPresetById(defaultPreset).build(locale));
  const { sharedPlanRef, checkoutBusy, hasPro, authenticated, user, authStatus, authReady,
    logoutEpoch, authErrorEpoch, signingOut, beforeLogoutRef, beforeLocaleSwitchRef, refreshAuth } = useAuth();
  const [localeCloudRecovering, setLocaleCloudRecovering] = useState(false);
  const localeCloudRecoveryRef = useRef<{ userId: string; planId: string } | null>(null);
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
  const userSetZoomRef = useRef(false);
  const [inspectorTarget, setInspectorTarget] = useState<{ kind: "table" | "landmark"; id: string } | null>(null);
  const [zoomMode, setZoomMode] = useState<number | "fit">(1);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [spacePanReady, setSpacePanReady] = useState(false);
  const canvasScrollRef = useRef<HTMLDivElement>(null);
  const [isBlankPanning, setIsBlankPanning] = useState(false);
  const [floorplanOverlay, setFloorplanOverlay] = useState<{ url: string; image: HTMLImageElement; name: string; opacity: number; visible: boolean; naturalWidth: number; naturalHeight: number } | null>(null);
  const floorplanInputRef = useRef<HTMLInputElement>(null);
  const overlayLoadSeqRef = useRef(0);
  const activeOverlayUrlRef = useRef<string | null>(null);
  const pendingOverlayUrlRef = useRef<string | null>(null);
  const pan = useRef<{ id: number; x: number; y: number; startX: number; startY: number; moved: boolean; mode: "space" | "blank" } | null>(null);
  const clearFloorplanOverlay = useCallback(() => {
    overlayLoadSeqRef.current += 1;
    if (pendingOverlayUrlRef.current) { URL.revokeObjectURL(pendingOverlayUrlRef.current); pendingOverlayUrlRef.current = null; }
    if (activeOverlayUrlRef.current) { URL.revokeObjectURL(activeOverlayUrlRef.current); activeOverlayUrlRef.current = null; }
    setFloorplanOverlay(null);
  }, []);
  useEffect(() => () => {
    overlayLoadSeqRef.current += 1;
    if (pendingOverlayUrlRef.current) URL.revokeObjectURL(pendingOverlayUrlRef.current);
    if (activeOverlayUrlRef.current) URL.revokeObjectURL(activeOverlayUrlRef.current);
  }, []);
  const clearPan = useCallback(() => {
    const node = canvasScrollRef.current;
    if (pan.current && node?.hasPointerCapture(pan.current.id)) node.releasePointerCapture(pan.current.id);
    pan.current = null;
    setIsBlankPanning(false);
    setSpacePanReady(false);
  }, []);
  const desktopTableNameRef = useRef<HTMLInputElement>(null);
  const mobileTableNameRef = useRef<HTMLInputElement>(null);
  const quickToolbarRef = useRef<HTMLDivElement>(null);
  const desktopInspectorRef = useRef<HTMLDivElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const [csvPreviewState, setCsvPreviewState] = useState<CsvPreview | null>(null);
  const [sidebarView, setSidebarView] = useState<"guests" | "households" | "groups">("guests");
  const [selectMode, setSelectMode] = useState(false);
  const [selectedGuestIds, setSelectedGuestIds] = useState(new Set<string>());
  const [batchGroup, setBatchGroup] = useState("");
  const exitSelect = useCallback(() => {
    setSelectMode(false);
    setSelectedGuestIds(new Set());
    setBatchGroup("");
  }, []);
  const [showFloorNames, setShowFloorNames] = useState(true);
  const [colorMode, setColorMode] = useState<"group" | "entree" | "needs">("group");
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [guides, setGuides] = useState<{ guideX: number | null; guideY: number | null } | null>(null);
  const [studioMode, setStudioMode] = useState(false);
  const studioModeRef = useRef(false);
  const [guestSidebarCollapsed, setGuestSidebarCollapsed] = useState(false);
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const layoutMenuRef = useRef<HTMLDivElement>(null);
  const stageViewportRef = useRef<HTMLDivElement>(null);
  const syncStudioQueryParam = (enabled: boolean) => {
    const url = new URL(window.location.href);
    if (enabled) url.searchParams.set("studio", "1"); else url.searchParams.delete("studio");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  };
  const toggleStudioMode = (next: boolean) => {
    studioModeRef.current = next;
    setStudioMode(next);
    syncStudioQueryParam(next);
  };
  useEffect(() => {
    const pop = () => { const next = new URLSearchParams(window.location.search).get("studio") === "1"; studioModeRef.current = next; setStudioMode(next); };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  const [keyboardTarget, setKeyboardTarget] = useState<CanvasTarget | null>(null);
  const [addTableMenuOpen, setAddTableMenuOpen] = useState(false);
  const [batchCount, setBatchCount] = useState("4");
  const [keepApartQuery, setKeepApartQuery] = useState("");
  const guestSearchRef = useRef<HTMLInputElement>(null);
  const [bulkReplace, setBulkReplace] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [moveHouseholdsTogether, setMoveHouseholdsTogether] = useState(true);
  const [movingGuestId, setMovingGuestId] = useState<string | null>(null);
  const [renameTablesOpen, setRenameTablesOpen] = useState(false);
  const [renameTheme, setRenameTheme] = useState<TableNameTheme>("numbers");
  const [renameSkipHead, setRenameSkipHead] = useState(true);
  const [renameCustomText, setRenameCustomText] = useState("");
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const activePlan = sharedPreview ?? plan;
  const previewSummary = useMemo(() => csvPreviewState && summarizeImport(csvPreviewState, activePlan),
    [csvPreviewState, activePlan]);
  const isSampleMode = !sharedPreview && sampleGuestsActive && activePlan.guests.length > 0;

  // Fallback to the first table when nothing is explicitly selected
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [selectedLandmarkId, setSelectedLandmarkId] = useState<string | null>(null);
  function clearInspector() {
    setInspectorTarget(null); setSelectedTableId(null); setSelectedLandmarkId(null); setKeyboardTarget(null); setHighlightSeat(null);
  }
  const [guestFilter, setGuestFilter] = useState<GuestFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileTab, setMobileTab] = useState<MobileTab>("floor");
  const [stageMode, setStageMode] = useState<StageMode>("floor");

  // Quick-add guest state
  const [newGuestName, setNewGuestName] = useState("");
  const [newGuestGroup, setNewGuestGroup] = useState(copy.t("Guests"));
  const [newGuestHousehold, setNewGuestHousehold] = useState("");
  const [newGuestEntree, setNewGuestEntree] = useState<EntreeChoice>("standard");

  // Modals & UI feedback
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [bulkDefaultGroup, setBulkDefaultGroup] = useState(copy.t("Guests"));
  const [editingGuestId, setEditingGuestId] = useState<string | null>(null);
  const editGuest = useCallback((id: string | null) => {
    setKeepApartQuery("");
    setEditingGuestId(id);
  }, []);
  const [initialExportOptions, setInitialExportOptions] = useState<ExportOptions>();
  const [finderTab, setFinderTab] = useState(false);
  const openPrintPreview = () => { setFinderTab(false); setExportOpen(true); };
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

  const showPreview = (next: SeatingPlan | null, options?: { replaceWorkspace?: boolean }) => {
    if (options?.replaceWorkspace !== false && next !== sharedPreviewRef.current) setWorkspaceEpoch(epoch => epoch + 1);
    if (next) {
      localeCloudRecoveryRef.current = null;
      setLocaleCloudRecovering(false);
      setRecovering(false);
    }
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
  const invalidateActivePlan = useCallback(() => {
    clearFloorplanOverlay();
    planRevisionRef.current += 1;
    importSeqRef.current += 1;
  }, [clearFloorplanOverlay]);

  const resetTransientAndHistory = useCallback(() => {
    invalidateActivePlan();
    clearPan();
    exitSelect();
    setSidebarView("guests");
    setCsvPreviewState(null);
    applyHistory(createHistoryState());
    clearPointerDrag();
    clearGuestDragState();
    setKeyboardTarget(null);
    setInspectorTarget(null);
    setAddTableMenuOpen(false);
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
  }, [editGuest, clearPan, exitSelect, invalidateActivePlan]);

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

  const handleFloorplanUpload = async (file: File) => {
    const seq = ++overlayLoadSeqRef.current;
    if (pendingOverlayUrlRef.current) { URL.revokeObjectURL(pendingOverlayUrlRef.current); pendingOverlayUrlRef.current = null; }
    if (!ALLOWED_FLOORPLAN_MIME_TYPES.has(file.type) || !(file.size > 0 && file.size <= MAX_FLOORPLAN_FILE_BYTES)) {
      showToast(copy.t("Choose a PNG, JPG, or WebP floorplan up to 15 MB."));
      return;
    }
    try {
      const headerBytes = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
      if (seq !== overlayLoadSeqRef.current) return;
      let dims = parseImageHeaderDimensions(headerBytes);
      if (!dims && file.size > 65536) {
        const largerHeaderBytes = new Uint8Array(await file.slice(0, Math.min(file.size, 1024 * 1024)).arrayBuffer());
        if (seq !== overlayLoadSeqRef.current) return;
        dims = parseImageHeaderDimensions(largerHeaderBytes);
      }
      if (!dims || !validateFloorplanImageMeta(file.type, file.size, dims.width, dims.height).ok) {
        showToast(copy.t("Could not verify image dimensions. Try a standard PNG, JPG, or WebP floorplan."));
        return;
      }
      const url = URL.createObjectURL(file);
      pendingOverlayUrlRef.current = url;
      const img = new Image();
      img.onload = () => {
        if (seq !== overlayLoadSeqRef.current) {
          URL.revokeObjectURL(url);
          if (pendingOverlayUrlRef.current === url) pendingOverlayUrlRef.current = null;
          return;
        }
        const result = validateFloorplanImageMeta(file.type, file.size, img.naturalWidth, img.naturalHeight);
        if (!result.ok) {
          URL.revokeObjectURL(url); pendingOverlayUrlRef.current = null;
          showToast(copy.label(result.reason)); return;
        }
        if (activeOverlayUrlRef.current) URL.revokeObjectURL(activeOverlayUrlRef.current);
        activeOverlayUrlRef.current = url; pendingOverlayUrlRef.current = null;
        setFloorplanOverlay({ url, image: img, name: file.name, opacity: 0.35, visible: true, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight });
        showToast(copy.t("Venue floorplan loaded locally (not uploaded)."));
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        if (pendingOverlayUrlRef.current === url) pendingOverlayUrlRef.current = null;
        if (seq !== overlayLoadSeqRef.current) return;
        showToast(copy.t("Could not read that image. Try a PNG, JPG, or WebP floorplan."));
      };
      img.src = url;
    } catch {
      if (seq === overlayLoadSeqRef.current) showToast(copy.t("Could not read that image. Try a PNG, JPG, or WebP floorplan."));
    }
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
  const chartDropdownRef = useRef<HTMLDivElement>(null);
  const positionChartMenu = useCallback(() => {
    const menu = menuRef.current;
    const dropdown = chartDropdownRef.current;
    if (!menu?.open || !dropdown) return;
    if (!studioMode) {
      dropdown.style.left = dropdown.style.top = "";
      return;
    }
    const rect = menu.getBoundingClientRect();
    dropdown.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - dropdown.offsetWidth - 8))}px`;
    dropdown.style.top = `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 280))}px`;
  }, [studioMode]);
  useLayoutEffect(() => {
    positionChartMenu();
    window.addEventListener("resize", positionChartMenu);
    window.addEventListener("scroll", positionChartMenu, true);
    return () => {
      window.removeEventListener("resize", positionChartMenu);
      window.removeEventListener("scroll", positionChartMenu, true);
    };
  }, [positionChartMenu]);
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
      setCsvPreviewState(null);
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
    clearInspector();
    if (source === "cloud") remember(target.id);
  }

  function closePreview() {
    if (!sharedPreviewRef.current) return;
    showPreview(null);
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }

  function bindChart({ plan, ...summary }: CloudPlanDetail) {
    setWorkspaceEpoch(epoch => epoch + 1);
    closePreview();
    replaceWorkspace({ plan, hasUserEdits: true, sampleGuestsActive: false }, "cloud",
      { id: summary.id, revision: summary.revision, clientDraftId: null, conflictPending: false });
    upsert(summary);
  }

  function upsert(summary: CloudPlanSummary) {
    listWriteSeqRef.current++;
    setCloudPlans(rows => [summary, ...rows.filter(row => row.id !== summary.id)].sort(compareCloudPlanSummaries));
  }

  function starter(built = getPresetById(defaultPreset).build(locale)) {
    setWorkspaceEpoch(epoch => epoch + 1);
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
    setWorkspaceEpoch(epoch => epoch + 1);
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
    setBulkDefaultGroup(copy.t("Guests"));
    setNewGuestName("");
    setNewGuestGroup(copy.t("Guests"));
    setNewGuestHousehold("");
    setSearchQuery("");
    const draft = readDraft(defaultPreset);
    if (draft) lastLocalWrite.current = draft.plan;
    draftRef.current = draft?.meta ?? null;
    replaceWorkspace(draft ?? { plan: getPresetById(defaultPreset).build(locale),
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
      if (sharedPreviewRef.current) {
        setRecovering(false);
        setLocaleCloudRecovering(false);
        localeCloudRecoveryRef.current = null;
        return;
      }
      const localeRecovery = localeCloudRecoveryRef.current;
      if (localeRecovery) {
        if (localeRecovery.userId !== owner) {
          localeCloudRecoveryRef.current = null;
          setLocaleCloudRecovering(false);
          showToast(locale === "zh" ? "账号不匹配，无法恢复云端方案。当前本地草稿可继续编辑和保存。" : "Account mismatch: cloud recovery stopped. You can edit and save the visible local draft.");
        }
        else {
          const { plan: detail } = await getCloudPlan(localeRecovery.planId, { owner, signal: controller.signal });
          if (!current()) return;
          if (sharedPreviewRef.current) {
            setRecovering(false);
            setLocaleCloudRecovering(false);
            localeCloudRecoveryRef.current = null;
            return;
          }
          if (!workspace() || s.switching || localeCloudRecoveryRef.current !== localeRecovery) {
            setRecovering(false);
            setLocaleCloudRecovering(false);
            localeCloudRecoveryRef.current = null;
            return;
          }
          bindChart(detail);
          localeCloudRecoveryRef.current = null;
          setLocaleCloudRecovering(false);
        }
      }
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
        ?? (stripLocalePrefix(window.location.pathname) === "/" ? available[0] : undefined);
      if (!candidate) return;
      const { plan } = await getCloudPlan(candidate.id, { owner, signal: controller.signal });
      if (untouched()) bindChart(plan);
    } catch {
      if (!current()) return;
      if (localeCloudRecoveryRef.current) {
        localeCloudRecoveryRef.current = null;
        setLocaleCloudRecovering(false);
        showToast(locale === "zh" ? "云端恢复失败。当前本地草稿可继续编辑并保存，新编辑不会被自动覆盖。" : "Cloud recovery failed. You can edit and save the visible local draft; new edits will not be overwritten automatically.");
      }
      s.hydration = "error";
      setLoadFailed(true);
      setRecovering(false);
    }
  }

  useLayoutEffect(() => {
    if (!hydrated || checkoutBusy) return;
    const pending = peekActivePendingReturn();
    if (!pending || normalizeAppPath(pending.pathname) !== normalizeAppPath(window.location.pathname) ||
        pending.autoCheckout || pending.pendingCheckoutId) return;
    if (pending.syncIntent === true) syncIntentRef.current = true;
    if (!pending.reopenExport) consumePendingReturn();
    if (pending.reopenExport) {
      const timer = window.setTimeout(() => {
        const current = peekActivePendingReturn();
        if (!current || current.savedAt !== pending.savedAt || current.pathname !== pending.pathname ||
            JSON.stringify(current.exportOptions) !== JSON.stringify(pending.exportOptions)) return;
        consumePendingReturn();
        setInitialExportOptions(current.exportOptions);
        setFinderTab(false);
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
    if ((authStatus === "anonymous" || authStatus === "offline" || (userId !== null && userId !== localeCloudRecoveryRef.current?.userId)) && localeCloudRecoveryRef.current) {
      invalidateList();
      setRecovering(false);
      localeCloudRecoveryRef.current = null;
      setLocaleCloudRecovering(false);
      showToast(locale === "zh" ? "云端恢复失败。当前本地草稿可继续编辑并保存，新编辑不会被自动覆盖。" : "Cloud recovery failed. You can edit and save the visible local draft; new edits will not be overwritten automatically.");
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

  const switchLocale = useEffectEvent(async (targetPathname: string): Promise<boolean> => {
    const s = session.current;
    if (s.switching || s.signingOut || checkoutBusy) return false;
    if (planOriginRef.current === "cloud" && s.dirty > s.saved && !await flushCloudSave()) {
      if (!window.confirm(copy.t("Your latest edits could not be saved. Download a JSON backup first to keep them."))) return false;
    }
    if (planOriginRef.current === "local" && storageWarning && !window.confirm(copy.t("Your latest edits could not be saved. Download a JSON backup first to keep them."))) return false;
    const hash = /^#(?:plan|f)=/.test(window.location.hash) ? window.location.hash : "";
    const saved = saveLocaleSwitchSnapshot({ studioMode: studioModeRef.current || new URLSearchParams(window.location.search).get("studio") === "1" || undefined, targetPathname, sharedHash: hash,
      ...(sharedPreviewRef.current ? { sharedPlanSnapshot: JSON.stringify(sharedPreviewRef.current) } :
        planOriginRef.current === "cloud" && s.owner && s.target.id ?
          { cloudPlanRecovery: { userId: s.owner, planId: s.target.id } } : {}),
    });
    if (!saved) {
      showToast(locale === "zh" ? "无法保存语言切换恢复快照，请先导出 JSON 备份再切换语言。" : "Could not save the language-switch recovery snapshot. Export a JSON backup before switching languages.");
      return false;
    }
    // Navbar also writes a snapshot; navigate here to preserve the cloud recovery record.
    window.location.assign(targetPathname + hash);
    return false;
  });
  useEffect(() => {
    beforeLocaleSwitchRef.current = target => switchLocale(target);
    return () => { beforeLocaleSwitchRef.current = null; };
  }, [beforeLocaleSwitchRef]);

  const flush = useEffectEvent(() => flushCloudSave());
  useEffect(() => {
    const s = session.current;
    const dirty = () => planOriginRef.current === "cloud" && s.dirty > s.saved;
    beforeLogoutRef.current = async () => {
      if (s.switching) return false;
      setCsvPreviewState(null);
      importSeqRef.current++;
      clearPointerDrag();
      clearGuestDragState();
      return !dirty() || await flush() || window.confirm(copy.t("Discard unsaved changes and sign out?"));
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
            record(cloudFailureStatus(err), err instanceof Error ? err.message : copy.t("Save failed"));
            return;
          }
          try { if (migration) removeMatchingDraft(defaultPreset, migration); } catch { /* Storage blocked */ }
        });
      } else if (!s.deleting) {
        s.controller.abort();
        s.controller = new AbortController();
      }
    };
  }, [beforeLogoutRef, defaultPreset, copy]);

  async function switchChart(action: () => Promise<void> | void, discard = false) {
    const s = session.current;
    if (s.switching || s.signingOut) return;
    const epoch = s.epoch;
    lock(true);
    try {
      if (!discard && !await flushCloudSave()) {
        if (epoch !== s.epoch) return;
        setConfirmState({
          title: copy.t("Discard unsaved changes?"), body: copy.t("Your latest edits could not be saved. Download a JSON backup first to keep them."),
          confirmLabel: copy.t("Discard changes"), onConfirm: () => {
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
        ? copy.t("20/20 cloud chart limit reached. Delete a chart in My Charts.")
        : copy.t("Could not open this chart. Check your connection and try again."));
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
      showToast(copy.t("Could not delete this chart. Please try again."));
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
      showToast(copy.t("Cannot store recovery data in this tab. Download a JSON backup first."));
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
            clearInspector();
            showToast(copy.t("Share link closed — back to your chart."));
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
          clearInspector();
          return;
        }
        if (sharedPreviewRef.current) {
          resetTransientAndHistory();
          showPreview(null);
          clearInspector();
        }
        showToast(copy.t("That shared link is incomplete or invalid. Showing your chart."));
      } catch {
        showToast(copy.t("Could not read shared link. Showing your chart."));
      }
    };

    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      const draft = readDraft(defaultPreset);
      if (draft) {
        lastLocalWrite.current = draft.plan;
        draftRef.current = draft.meta;
        origin("local");
        applyLocal(draft);
        clearInspector();
      }

      const snapshot = peekLocaleSwitchSnapshot();
      const returnState = peekPendingReturn();
      const pathname = normalizeAppPath(window.location.pathname);
      const restoredStudio = new URLSearchParams(window.location.search).get("studio") === "1" ||
        ((snapshot && normalizeAppPath(snapshot.targetPathname) === pathname ? snapshot.studioMode : undefined) ??
         (returnState && normalizeAppPath(returnState.pathname) === pathname ? returnState.studioMode : undefined) ?? false);
      if (restoredStudio) { studioModeRef.current = true; setStudioMode(true); syncStudioQueryParam(true); }
      const localeSnapshot = consumeLocaleSwitchSnapshot();
      const matchingLocale = localeSnapshot && normalizeAppPath(localeSnapshot.targetPathname) === normalizeAppPath(window.location.pathname);
      if (matchingLocale && localeSnapshot.cloudPlanRecovery) {
        localeCloudRecoveryRef.current = localeSnapshot.cloudPlanRecovery;
        setLocaleCloudRecovering(true);
      }
      const recoveryPending = peekPendingReturn();
      const pending = peekActivePendingReturn();
      if (recoveryPending?.expiredCloudRecovery && normalizeAppPath(recoveryPending.pathname) === normalizeAppPath(window.location.pathname)) {
        recoveryRef.current = recoveryPending.expiredCloudRecovery;
        setRecovering(true);
      }
      const returning = pending && normalizeAppPath(pending.pathname) === normalizeAppPath(window.location.pathname);
      if (returning && pending.sharedHash?.startsWith("#plan=") && !window.location.hash) {
        window.history.replaceState(window.history.state, "", pending.sharedHash);
      }
      let restored: SeatingPlan | null = null;
      if (returning && pending.sharedPlanSnapshot &&
          (!window.location.hash || window.location.hash === pending.sharedHash)) {
        try { restored = validateImportedPlan(JSON.parse(pending.sharedPlanSnapshot)); }
        catch { /* Fall back to the original share link. */ }
      }
      if (matchingLocale && localeSnapshot.sharedHash?.startsWith("#plan=") &&
          localeSnapshot.sharedHash === window.location.hash && localeSnapshot.sharedPlanSnapshot) {
        try { restored = validateImportedPlan(JSON.parse(localeSnapshot.sharedPlanSnapshot)); }
        catch { /* Fall back to the original share hash. */ }
      }
      if (restored) {
        resetTransientAndHistory();
        showPreview(restored);
        clearInspector();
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
  }, [defaultPreset, resetTransientAndHistory, copy]);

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
    if (localeCloudRecovering || localeCloudRecoveryRef.current || planOrigin !== "local" || planOriginRef.current !== "local" || !hydrated || sharedPreview || !hasUserEdits || isDraggingItem) return;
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
  }, [localeCloudRecovering, planOrigin, plan, sampleGuestsActive, hydrated, sharedPreview, hasUserEdits, isDraggingItem, defaultPreset, storageWarning]);

  // Extended virtual canvas height (60-table layouts grow past the default room)
  const canvasH = useMemo(
    () => getPlanCanvasHeight(activePlan.tables, activePlan.landmarks, activePlan.room),
    [activePlan.tables, activePlan.landmarks, activePlan.room]
  );

  const snapshot = (): PlannerSnapshot => ({
    plan: activePlanRef.current,
    hasUserEdits: hasUserEditsRef.current,
    sampleGuestsActive: sampleGuestsActiveRef.current,
  });

  const applySnapshot = (next: PlannerSnapshot) => {
    if (session.current.switching || session.current.signingOut || recovering) return;
    setSelectedGuestIds(ids => {
      if (!ids.size) return ids;
      const valid = new Set(next.plan.guests.map(g => g.id));
      const remaining = [...ids].filter(id => valid.has(id));
      return remaining.length === ids.size ? ids : new Set(remaining);
    });
    const plan = { ...next.plan, updatedAt: new Date().toISOString() };
    if (sharedPreviewRef.current) return showPreview(plan, { replaceWorkspace: false });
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

  const applyRoomDimensions = (patch: Partial<RoomDimensions>) => {
    const nextRoom = { ...activePlan.room, ...patch };
    nextRoom.width = Math.max(10, Math.min(400, nextRoom.width));
    nextRoom.depth = Math.max(10, Math.min(400, nextRoom.depth));
    setRoomWidthDraft(null);
    setRoomDepthDraft(null);
    if (nextRoom.width === activePlan.room.width && nextRoom.depth === activePlan.room.depth &&
        nextRoom.unit === activePlan.room.unit) return;
    let adjustedCount = 0;
    const committed = commitPlan(prev => {
      const fitted = fitPlanToRoomDimensions(prev.tables, prev.landmarks, nextRoom, prev.room);
      adjustedCount = fitted.adjustedCount;
      return { ...prev, room: nextRoom, tables: fitted.tables, landmarks: fitted.landmarks };
    });
    if (committed && adjustedCount > 0) {
      showToast(copy.format("Room updated to {0}×{1} {2}.", nextRoom.width, nextRoom.depth, nextRoom.unit));
    }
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
    commitPlan((prev) => ({ ...prev, guests: [], title: copy.t("My Seating Chart"), subtitle: "" }),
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

  const { seatNumbers, tableOccupancy } = useMemo(() => {
    const numbers = new Map<string, number>();
    const tableOccupancy = new Map<string, number>();
    for (const table of activePlan.tables) {
      const slots = buildSeatSlotMap(table, activePlan.guests);
      tableOccupancy.set(table.id, slots.filter(Boolean).length);
      slots.forEach((g, index) => {
        if (g) numbers.set(g.id, index + 1);
      });
    }
    return { seatNumbers: numbers, tableOccupancy };
  }, [activePlan.tables, activePlan.guests]);

  const selectedTable = useMemo(
    () => inspectorTarget?.kind === "table" ? activePlan.tables.find((t) => t.id === inspectorTarget.id) ?? null : null,
    [activePlan.tables, inspectorTarget]
  );

  const showGuestIssues = (filter: "conflicts" | "split") => {
    setGuestSidebarCollapsed(false);
    setSearchQuery("");
    setSidebarView("guests");
    setGuestFilter(filter);
    setMobileTab("guests");
  };

  const defaultAssignTableId = selectedTableId ?? activePlan.tables[0]?.id ?? null;
  const defaultAssignTable = activePlan.tables.find(t => t.id === defaultAssignTableId);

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
        const needsText = g.needs.map((n) => copy.label(SPECIAL_NEED_LABELS[n].label)).join(" ");
        const hay = `${g.name} ${g.group} ${g.household} ${copy.label(ENTREE_LABELS[g.entree].label)} ${needsText} ${g.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activePlan.guests, guestFilter, searchQuery, conflictGuestIds, splitGuestIds, copy]);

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
      showToast(copy.t("Maximum of 400 guests per chart reached."));
      return;
    }
    const guest: Guest = {
      id: makeId("g"),
      name: trimmed.slice(0, 80),
      group: newGuestGroup.trim().slice(0, 40) || copy.t("Guests"),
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
    showToast(copy.format("Added {0}", guest.name));
  };

  const handleImportBulkGuests = () => {
    if (bulkParsedPreview.length === 0) return;
    const roomLeft = bulkReplace ? 400 : Math.max(0, 400 - activePlan.guests.length);
    if (roomLeft === 0) {
      showToast(copy.t("Guest limit (400) reached. Remove guests before importing more."));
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
      copy.format("Added {0} {1}.{2}", toAdd.length, locale === "zh" ? "位宾客" : toAdd.length === 1 ? "guest" : copy.t("guests"), skipped > 0 ? copy.format(" {0} skipped (400-guest limit).", skipped) : "")
    );
  };

  function openPreview(text: string, source: CsvPreview["source"], revision: number, seq: number) {
    setCsvPreviewState(null);
    const inspection = inspectTabularImport(text);
    if (inspection.error) return showToast(copy.label(inspection.error));
    const { hasHeader, columnRoles, autoExtraRoles } = inspection;
    setCsvPreviewState({ revision, seq, source, inspection, hasHeader, columnRoles, autoExtraRoles,
      userEditedRoles: false, defaultGroup: bulkDefaultGroup.trim().slice(0, 40).trim() || copy.t("Guests"),
      replaceExisting: source === "paste" ? bulkReplace : !sharedPreviewRef.current && sampleGuestsActiveRef.current,
      autoAddTables: true, seatsPerTable: 8 });
  }

  function confirmImport(preview: CsvPreview) {
    if (isSwitchingChart || signingOut || session.current.switching || session.current.signingOut || recovering ||
        preview.revision !== planRevisionRef.current || preview.seq !== importSeqRef.current) {
      setCsvPreviewState(null);
      return showToast(copy.t("Chart changed. Please reopen the import."));
    }
    const current = activePlanRef.current;
    const summary = summarizeImport(preview, current);
    if (!summary.effectiveIncomingCount) return;
    const added: Guest[] = summary.guests.slice(0, summary.effectiveIncomingCount).map(item => ({
      ...item, id: makeId("g"), tableId: null, seatIndex: null, locked: false, avoidIds: [],
    }));
    if (!commitPlan(prev => ({ ...prev, guests: preview.replaceExisting ? added : [...added, ...prev.guests],
      tables: preview.autoAddTables ? summary.plannedTables : prev.tables }),
      { actionTag: "import_rsvp_csv", nextSampleGuestsActive: false })) return;
    importSeqRef.current++;
    if (preview.replaceExisting) clearGuestSelection();
    setCsvPreviewState(null);
    setBulkOpen(false);
    if (preview.source === "paste") setBulkText("");
    showToast(copy.format("Imported {0} guests.", added.length), undoToastAction());
  }

  const handleUploadRsvpCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || session.current.switching || session.current.signingOut || recovering) return;
    setCsvPreviewState(null);
    const seq = ++importSeqRef.current;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      showToast(copy.t("That CSV file is over 2MB — too large to import. Split the list and try again."));
      return;
    }
    // Bind this read to the current plan revision and import sequence so a
    // preset switch or re-import mid-read silently discards the stale result.
    const revision = planRevisionRef.current;
    const reader = new FileReader();
    reader.onload = () => {
      if (session.current.switching || session.current.signingOut) return;
      if (planRevisionRef.current !== revision || importSeqRef.current !== seq) return;
      openPreview(String(reader.result || ""), "csv", revision, seq);
    };
    reader.onerror = () => {
      if (seq === importSeqRef.current) showToast(copy.t("Could not read CSV file."));
    };
    reader.readAsText(file);
  };

  const selectTable = (id: string, seat?: number) => {
    if (!dragTableRef.current) setInspectorTarget({ kind: "table", id });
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
        showToast(copy.format("Need {0} seats together, only {1} open.", result.neededSeats, result.openSeats));
        return false;
      }
      if (!result.movedCount || !commitGuests(result.guests, tableId ? "assign_guest" : "unseat_guest")) return false;
      if (tableId) {
        if (result.hadInternalConflict) showToast(copy.t("Keep-apart rule — only the selected guest can move."));
        else if (result.skippedLockedCount) showToast(copy.format("Moved {0}. Kept {1} locked in place.", result.movedCount, result.skippedLockedCount));
        else if (result.movedCount > 1) showToast(copy.format("Moved {0} guests together.", result.movedCount));
      }
    } else {
      const result = moveOrSwapSeat(guests, tables, guestId, tableId, seat);
      if (!result.changed) {
        if (result.reason === "table-full") showToast(copy.t("This table is full. Choose another table."));
        return false;
      }
      if (!commitGuests(result.guests, "assign_guest")) return false;
      if (result.swappedWithName) showToast(`${result.swappedWithName} ${guest.tableId ? copy.t("swapped seats") : copy.t("is now unseated")}.`);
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

  function seatHouseholdAtTable(id: string, tableId: string) {
    const result = assignHouseholdToTable(activePlan.guests, activePlan.tables, id, tableId, { strictHousehold: true });
    if (result.reason === "internal-conflict") return showToast(copy.t("Keep-apart rule within household. Seat members individually."));
    if (result.reason === "insufficient-seats") return showToast(copy.format("Need {0} seats, only {1} open.", result.neededSeats, result.openSeats));
    if (result.changed && commitGuests(result.guests, "seat_household")) selectTable(tableId);
    showToast(copy.format("{0} moved · {1} locked · {2} already seated.", result.movedCount, result.skippedLockedCount, result.alreadyThereCount));
  }

  const dropGuest = (e: React.DragEvent, tableId: string, seat?: number) => {
    e.preventDefault();
    e.stopPropagation();
    clearGuestDragState();
    if (!draggedGuestId || !dragSource) return;
    if (dragSource === "household") return seatHouseholdAtTable(draggedGuestId, tableId);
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
    showToast(copy.format("Removed {0}", removed.name), undoToastAction());
  };

  function undoToastAction() {
    const expectedHistoryVersion = historyRef.current.version;
    return {
      label: copy.t("Undo"),
      action: () => {
        if (historyRef.current.version !== expectedHistoryVersion) {
          showToast(copy.t("Other edits happened since — use ⌘Z to step back."));
          return;
        }
        handleUndo();
        setToast(null);
      },
    };
  }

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
      showToast(copy.t("Maximum of 60 tables per chart reached."));
      return;
    }
    const num = activePlan.tables.length + 1;
    const defaults: Record<TableShape, { name: string; cap: number }> = {
      round: { name: copy.format("Table {0}", num), cap: 8 },
      rectangle: { name: copy.format("Banquet {0}", num), cap: 10 },
      head: { name: copy.t("Head Table"), cap: 6 },
      pod: { name: copy.format("Pod {0}", num), cap: 4 },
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
      showToast(copy.t("No free space is left on the canvas for another table."));
      return;
    }
    const newTable: SeatingTable = { ...candidate, x: spot.x, y: spot.y };
    commitPlan((prev) => ({ ...prev, tables: [...prev.tables, newTable] }), { actionTag: "add_table" });
    activateCanvasTable(newTable.id);
    showToast(copy.format("Added {0}", newTable.name));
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
          copy.format("{0} seated {1} will move back to the Unseated list", displaced, displaced === 1 ? "guest" : copy.t("guests"))
        );
      } else {
        parts.push(
          copy.format("{0} {1} a seat number beyond the new capacity and will be reseated", displaced, displaced === 1 ? copy.t("guest has") : copy.t("guests have"))
        );
        if (unseatedCount > 0) {
          parts.push(copy.format("{0} will move back to the Unseated list", unseatedCount));
        }
      }
      if (lockedDisplaced > 0) {
        parts.push(
          copy.format("including {0} locked {1}, which will be moved or unlocked", lockedDisplaced, lockedDisplaced === 1 ? "seat" : "seats")
        );
      }
      setConfirmState({
        title: copy.format("Shrink {0} to {1} seats?", table.name, clamped),
        body: copy.format("{0}. Everyone else keeps their exact seat number. Nobody will be deleted.", parts.join("; ")),
        confirmLabel: copy.format("Set to {0} seats", clamped),
        onConfirm: () => {
          handleUpdateTable(table.id, { capacity: clamped });
          setConfirmState(null);
          showToast(copy.format("Updated {0} to {1} seats.", table.name, clamped));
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
      if (selectedTableId === tableId) clearInspector();
      setCapacityDraft(null);
      showToast(copy.format("Removed {0}", tbl.name));
    };

    if (seatedHere.length > 0) {
      setConfirmState({
        title: copy.format("Remove {0}?", tbl.name),
        body: copy.format("{0} seated {1} at this table will move back to the Unseated list{2}. Nobody will be deleted.", seatedHere.length, seatedHere.length === 1 ? "guest" : copy.t("guests"), lockedCount > 0
            ? copy.format(" (including {0} locked {1}, which will be unlocked)", lockedCount, lockedCount === 1 ? "seat" : "seats")
            : ""),
        confirmLabel: copy.t("Remove table"),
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
      showToast(copy.t("Maximum of 12 room areas reached."));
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
    showToast(copy.format("Added {0}. Drag it anywhere on the floor plan.", copy.label(lm.label)));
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
    if (selectedLandmarkId === landmarkId) clearInspector();
  };

  // Smart household-aware non-destructive Auto-Seat
  const handleAutoSeatUnseated = () => {
    const validTables = new Set(activePlan.tables.map(t => t.id));
    const guests = activePlan.guests.map(g => g.tableId && !validTables.has(g.tableId)
      ? { ...g, tableId: null, seatIndex: null }
      : g);
    const result = autoSeatWithAutoTables(guests, activePlan.tables);
    if (result.placedCount) {
      commitPlan((prev) => ({ ...prev, guests: result.guests, tables: result.tables }),
        { actionTag: "auto_seat", nextSampleGuestsActive: false });
      // Preserve the mutually exclusive inspector selection after Auto-Seat.
    }
    showToast([
      copy.format("Seated {0} guests.", result.placedCount),
      result.addedTablesCount && copy.format("Added {0} tables.", result.addedTablesCount),
      result.unplacedCount && copy.format("{0} unseated.", result.unplacedCount),
      result.splitCount && copy.format("{0} split households.", result.splitCount),
      result.placedCount && copy.t("⌘Z to undo."),
    ].filter(Boolean).join(" "));
  };

  // Lock-aware Shuffle
  const requestShuffleSeats = () => {
    const lockedCount = activePlan.guests.filter((g) => g.locked && g.tableId).length;
    setConfirmState({
      title: copy.t("Shuffle unlocked seat assignments?"),
      body:
        lockedCount > 0
          ? copy.format("{0} locked {1} will stay put. All unlocked guests will be evenly rotated across tables while keeping households together and respecting Keep-Apart rules.", lockedCount, lockedCount === 1 ? "guest" : copy.t("guests"))
          : copy.t("This rotates all guests across tables while keeping households together and respecting Keep-Apart rules. Tip: lock VIPs or front-row students first to keep them pinned."),
      confirmLabel: copy.t("Shuffle unlocked seats"),
      onConfirm: () => {
        const latest = activePlanRef.current;
        const lockedCount = latest.guests.filter((g) => g.locked && g.tableId).length;
        const result = shuffleAllSeats(latest.guests, latest.tables);
        commitPlan((prev) => ({ ...prev, guests: result.guests }),
          { actionTag: "shuffle_seats", nextSampleGuestsActive: false });
        setConfirmState(null);
        const notes: string[] = [];
        if (lockedCount > 0) notes.push(copy.format("{0} locked stayed put", lockedCount));
        if (result.unplacedCount > 0) {
          notes.push(
            copy.format("{0} guest(s) left unassigned to avoid Keep-Apart conflicts", result.unplacedCount)
          );
        }
        if (result.conflictCount > 0) {
          notes.push(copy.format("{0} existing conflict(s) among locked seats", result.conflictCount));
        }
        showToast(
          notes.length > 0
            ? copy.format("Shuffled seats ({0}).", notes.join(" · "))
            : copy.t("Shuffled seats across all tables.")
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
      const built = preset.build(locale);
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
      clearInspector();
      clearTransientUi();

      showToast(
        copy.format("Applied \"{0}\" table layout — your guests, groups, and Keep-Apart rules were kept. Run Auto-Seat to place everyone.", copy.label(preset.name))
      );
    };

    const applyFullSample = () => {
      void switchChart(() => starter(preset.build(locale)));
    };

    if (hasUserEdits || sharedPreview) {
      setConfirmState({
        title: copy.format("Switch to \"{0}\"?", copy.label(preset.name)),
        body: sharedPreview
          ? copy.t("Applying the layout keeps the previewed guest list inside the shared preview; your own local draft stays untouched. Loading the full sample replaces everything.")
          : copy.t("Choose how to apply this preset. Loading the full sample replaces your guests — download a JSON backup first if you want to keep them."),
        confirmLabel: sharedPreview
          ? copy.t("Apply table layout only (keep current guests)")
          : copy.t("Apply table layout only (keep my guests)"),
        onConfirm: () => {
          applyLayoutOnly();
          setConfirmState(null);
        },
        secondaryLabel: copy.t("Load full sample plan"),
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
      title: copy.t("Reset this seating chart?"),
      body: planOrigin === "cloud"
        ? copy.t("This opens the starter template. Your saved chart stays in My Charts.")
        : copy.t("This restores the starter template for this page and clears your current local draft."),
      confirmLabel: copy.t("Reset chart"),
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
    showToast(copy.t("Saved JSON backup to your device."));
  };

  const handleUploadJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || session.current.switching || session.current.signingOut) return;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      showToast(copy.t("That JSON file is over 2MB — too large to import."));
      return;
    }
    // Bind this read to the current plan revision and import sequence so a
    // preset switch or re-import mid-read silently discards the stale result.
    const revision = planRevisionRef.current;
    setCsvPreviewState(null);
    const seq = ++importSeqRef.current;
    const reader = new FileReader();
    reader.onload = () => {
      if (session.current.switching || session.current.signingOut) return;
      if (planRevisionRef.current !== revision || importSeqRef.current !== seq) return;
      try {
        const parsed = validateImportedPlan(JSON.parse(String(reader.result || "")));
        if (!parsed) {
          showToast(copy.t("That file does not look like a valid Seating Chart JSON backup."));
          return;
        }
        const apply = () => {
          resetTransientAndHistory();
          setWorkspaceEpoch(epoch => epoch + 1);
          applySnapshot({ plan: parsed, hasUserEdits: true, sampleGuestsActive: false });
          clearInspector();
          showToast(copy.format("Loaded \"{0}\" ({1} guests).", parsed.title, parsed.guests.length));
        };
        // Replacement confirmation checks the LATEST state, not the read-start snapshot
        if (hasUserEditsRef.current || sharedPreviewRef.current) {
          setConfirmState({
            title: copy.format("Import \"{0}\"?", parsed.title),
            body: copy.format("Importing this JSON file ({0} guests, {1} tables) will replace your current draft.", parsed.guests.length, parsed.tables.length),
            confirmLabel: copy.t("Import backup"),
            onConfirm: () => {
              apply();
              setConfirmState(null);
            },
          });
        } else {
          apply();
        }
      } catch {
        showToast(copy.t("Could not parse JSON file."));
      }
    };
    reader.readAsText(file);
  };

  // Share link
  const handleCopyShareLink = async () => {
    const token = encodePlanToShareToken(activePlan);
    if (!token) {
      showToast(copy.t("Chart is too large for a URL link. Use Save JSON instead."));
      return;
    }
    const shareUrl = `${window.location.origin}${window.location.pathname}#plan=${token}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast(
        copy.t("Share link copied. It contains your full guest list — names, groups, households, dietary/allergy notes, and Keep-Apart rules. Anyone with the link can view it.")
      );
    } catch {
      showToast(copy.t("Copy failed in this browser. Use Save JSON to share your file."));
    }
  };

  // Stable close callback so Export Studio effects never re-fire on re-renders
  const handleCloseExportStudio = useCallback(() => setExportOpen(false), []);

  function selectLandmark(id: string) {
    setSelectedTableId(null);
    setHighlightSeat(null);
    if (!dragLandmarkRef.current) setInspectorTarget({ kind: "landmark", id });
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
    setInspectorTarget({ kind: "table", id: drag.tableId });
    e.currentTarget.focus({ preventScroll: true });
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
    setInspectorTarget({ kind: "landmark", id: drag.landmarkId });
    e.currentTarget.focus({ preventScroll: true });
  };

  function syncLabel() {
    if (isSwitchingChart || recovering) return copy.t("Loading…");
    if (status === "session-expired") return copy.t("Session expired");
    if (sharedPreview) return copy.t("Shared preview");
    if (!userId) return authReady
      ? <button onClick={() => signIn(false)}>{copy.t("Local only · Sign in to sync")}</button> : copy.t("Local only");
    if (planOrigin === "local") return <button onClick={migrate}>{copy.t("Local only · Save to Cloud")}</button>;
    switch (status) {
      case "saved": return copy.t("✓ Saved to cloud");
      case "saving": return copy.t("Saving…");
      case "conflict": return copy.t("Sync conflict");
      case "error": return <button onClick={() => retrySave()}>{copy.t("Save failed · Retry")}</button>;
      case "limit-reached": return copy.t("20/20 limit");
      case "deleted-remotely": return copy.t("Deleted remotely");
      case "payload-too-large": return copy.t("Chart too large");
      case "idle": return planOrigin === "cloud"
        ? <button onClick={() => retrySave()}>{copy.t("Save to Cloud")}</button> : copy.t("Cloud ready");
    }
  }

  function guestColor(g: Guest) {
    if (colorMode === "entree") return g.entree === "standard"
      ? { label: copy.t("Standard"), color: "#a8a29e" } : ENTREE_LABELS[g.entree];
    if (colorMode === "needs") {
      if (g.needs.length) return SPECIAL_NEED_LABELS[g.needs[0]];
      return conflictGuestIds.has(g.id) ? { label: "Conflict", color: "#d97706" }
        : { label: copy.t("None"), color: "#d6d3d1" };
    }
    return { label: g.group, color: getGroupColor(g.group) };
  }
  const baseMinW = showFloorNames ? 720 : MIN_CANVAS_WIDTH_PX;
  const effectiveZoom = zoomMode === "fit"
    ? computeFitZoom(viewport.width, viewport.height, canvasH, showFloorNames) : zoomMode;
  const unscaledW = Math.max(viewport.width, baseMinW);
  const dragHints = useMemo(() => {
    const separator = dropTargetSeat?.lastIndexOf(":") ?? -1;
    const tableId = dropTargetSeat && separator >= 0 ? dropTargetSeat.slice(0, separator) : dropTargetTableId;
    const seatIndex = dropTargetSeat && separator >= 0 ? Number(dropTargetSeat.slice(separator + 1)) : undefined;

    return computeDragTableHints(activePlan.guests, activePlan.tables, draggedGuestId, { dragSource, moveHouseholdsTogether, hoverTarget: tableId ? { tableId, seatIndex } : null });
  }, [activePlan.guests, activePlan.tables, draggedGuestId, dragSource, moveHouseholdsTogether, dropTargetSeat, dropTargetTableId]);
  const tightPairs = useMemo(() => findTightTablePairs(activePlan.tables, unscaledW), [activePlan.tables, unscaledW]);
  const unscaledH = Math.round(unscaledW * canvasH / ROOM_WIDTH);
  const zoomValueRef = useRef(effectiveZoom);
  const zoomAnchorRef = useRef<{ x: number; y: number; clientX: number; clientY: number } | null>(null);
  useLayoutEffect(() => {
    zoomValueRef.current = effectiveZoom;
    const node = canvasScrollRef.current;
    const room = roomRef.current;
    const anchor = zoomAnchorRef.current;
    if (!node || !room || !anchor) return;
    const rect = room.getBoundingClientRect();
    node.scrollLeft = computeAnchoredScroll(anchor.x, rect.width, rect.left,
      anchor.clientX, node.scrollLeft, node.scrollWidth - node.clientWidth);
    node.scrollTop = computeAnchoredScroll(anchor.y, rect.height, rect.top,
      anchor.clientY, node.scrollTop, node.scrollHeight - node.clientHeight);
    zoomAnchorRef.current = null;
  }, [effectiveZoom, unscaledW, unscaledH]);

  function changeCanvasZoom(value: number | "fit", clientX?: number, clientY?: number) {
    const next = value;
    const nextNumeric = next === "fit"
      ? computeFitZoom(viewport.width, viewport.height, canvasH, showFloorNames) : clampCanvasZoom(next);
    if (next === "fit" ? zoomMode === "fit"
      : (zoomMode !== "fit" && Math.abs(nextNumeric - zoomValueRef.current) < 0.0005)) return;
    const node = canvasScrollRef.current;
    const room = roomRef.current;
    if (!node || !room) return;
    const viewportRect = node.getBoundingClientRect();
    const rect = room.getBoundingClientRect();
    const x = clientX ?? viewportRect.left + node.clientLeft + node.clientWidth / 2;
    const y = clientY ?? viewportRect.top + node.clientTop + node.clientHeight / 2;
    zoomAnchorRef.current = { x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height, clientX: x, clientY: y };
    userSetZoomRef.current = true;
    if (next !== "fit") zoomValueRef.current = nextNumeric;
    setZoomMode(next === "fit" ? "fit" : nextNumeric);
  }
  useLayoutEffect(() => {
    if (!userSetZoomRef.current && window.innerWidth < 640) {
      setZoomMode("fit");
      const node = canvasScrollRef.current;
      if (node) setViewport({ width: node.clientWidth, height: node.clientHeight });
    }
  }, []);
  useLayoutEffect(() => {
    const node = canvasScrollRef.current;
    if (node) setViewport({ width: node.clientWidth, height: node.clientHeight });
    if (!node) return;
    const observer = new ResizeObserver(() => {
      const width = node.clientWidth;
      const height = node.clientHeight;
      setViewport(prev => prev.width === width && prev.height === height ? prev : { width, height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [mobileTab, stageMode, recovering, hydrated]);

  useEffect(() => {
    const release = (e: KeyboardEvent) => {
      if (e.key === " ") {
        setSpacePanReady(false);
        if (pan.current?.mode === "space") clearPan();
      }
    };
    window.addEventListener("keyup", release);
    window.addEventListener("blur", clearPan);
    window.addEventListener("pointercancel", clearPan);
    document.addEventListener("visibilitychange", clearPan);
    return () => {
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", clearPan);
      window.removeEventListener("pointercancel", clearPan);
      document.removeEventListener("visibilitychange", clearPan);
    };
  }, [clearPan]);

  const legend = new Map<string, string>();
  if (colorMode !== "group") for (const g of activePlan.guests) {
    const { label, color } = guestColor(g);
    legend.set(label, color);
  }

  function autoFix() {
    const result = autoFixSeatingIssues(activePlan.guests, activePlan.tables);
    if (result.changed) commitGuests(result.guests, "auto_fix");
    const pending = result.remainingConflicts || result.remainingSplits
      ? copy.format(" Remaining: {0} conflicts, {1} split households. Check locks, space and keep-apart rules.", result.remainingConflicts, result.remainingSplits) : "";
    const warning = result.newSplitsFromConflicts ? copy.format(" Newly split households: {0}.", result.newSplitsFromConflicts) : "";
    showToast(copy.format("Conflicts resolved: {0}. Households reunited: {1}.{2}{3}", result.resolvedConflicts, result.reunitedHouseholds, warning, pending));
  }
  const fixButton = <button onClick={autoFix} className={studioButton}>{copy.t("Auto-Fix")}</button>;

  function swapTables(source: SeatingTable, targetId: string) {
    const result = swapTableGuests(activePlan.guests, activePlan.tables, source.id, targetId);
    if (!result.changed) {
      if (result.reason !== "insufficient-capacity") return showToast(copy.t("No seats to swap."));
      const other = tableMap.get(targetId);
      if (!other) return;
      const needed = getTableGuests(activePlan.guests, source.id).length;
      const destination = needed > other.capacity ? other : source;
      const count = destination === other ? needed : getTableGuests(activePlan.guests, other.id).length;
      return showToast(copy.format("Not enough seats at {0}. Need {1}, capacity {2}.", destination.name, count, destination.capacity));
    }
    commitGuests(result.guests, "swap_tables");
    const locks = result.lockedMovedCount ? copy.format(" Locked seats moved with their table: {0}.", result.lockedMovedCount) : "";
    showToast(copy.format("Swapped all seats between {0} and {1}.{2} ⌘Z to undo.", source.name, tableMap.get(targetId)?.name, locks));
  }

  function addTables(tables: SeatingTable[], added: SeatingTable[]) {
    if (!added.length) return showToast(activePlan.tables.length >= 60
      ? copy.t("Maximum of 60 tables per chart reached.") : copy.t("No free space left on the canvas."));
    commitPlan(prev => ({ ...prev, tables }), { actionTag: "add_tables" });
    activateCanvasTable(added[0].id);
    showToast(added.length === 1 ? copy.format("Added {0}.", added[0].name) : copy.format("Added {0} tables. ⌘Z to undo.", added.length));
  }

  function resizeArea(area: RoomLandmark, w: number, h: number) {
    const next = resizeLandmark(area, w, h, canvasH);
    if (next.width === area.width && next.height === area.height) return;
    commitPlan(prev => ({ ...prev, landmarks: prev.landmarks.map(l => l.id === area.id ? next : l) }),
      { coalesceKey: `resize:${area.id}` });
  }

  // Household locks and conflicts must include members hidden by the current filter.
  const sidebar = useMemo(() => groupGuestsForSidebar(sidebarView === "groups" ? filteredGuests : activePlan.guests,
    conflictGuestIds, splitGuestIds), [activePlan.guests, filteredGuests, sidebarView, conflictGuestIds, splitGuestIds]);
  const visibleGuests = new Set(filteredGuests);
  const solos = sidebar.soloGuests.filter(g => visibleGuests.has(g));
  const tableMembers = selectedTable ? getTableGuests(activePlan.guests, selectedTable.id) : [];
  const allTableLocked = tableMembers.every(g => g.locked);

  function toggleMembers(members: Guest[], checked: boolean) {
    const ids = new Set(selectedGuestIds);
    for (const g of members) {
      if (checked) ids.add(g.id);
      else ids.delete(g.id);
    }
    setSelectedGuestIds(ids);
  }

  function runBatch(action: BatchGuestAction, ids = selectedGuestIds) {
    const locked = activePlan.guests.filter(g => ids.has(g.id) && g.tableId && g.locked).length;
    const apply = () => {
      setConfirmState(null);
      const current = activePlanRef.current;
      const result = applyBatchGuestAction(current.guests, current.tables, ids, action);
      if (result.changed && !commitGuests(result.guests, action.type)) return;
      const skipped = action.type === "seat-at-table" ?
        copy.format(" · {0} locked · {1} without seats", result.skippedLockedCount, result.skippedFullCount) : "";
      showToast(copy.format("{0} guests updated{1}.", result.affectedCount, skipped),
        result.changed ? undoToastAction() : undefined);
    };
    if (action.type === "delete" || (action.type === "unseat" && locked)) {
      const deleting = action.type === "delete";
      setConfirmState({
        title: deleting ? copy.format("Remove {0} selected guests?", ids.size) : copy.format("Unseat {0} guests (including {1} locked)?", ids.size, locked),
        body: deleting ? copy.t("Their keep-apart rules will also be removed.") : copy.t("These guests will lose their seat locks."),
        confirmLabel: deleting ? copy.t("Delete") : copy.t("Unseat"), onConfirm: apply,
      });
    } else apply();
  }

  const guestRow = (guest: Guest) => {
    const hasConflict = conflictGuestIds.has(guest.id);
    const isSplit = splitGuestIds.has(guest.id);
    const entree = ENTREE_LABELS[guest.entree];
    const assigned = guest.tableId ? tableMap.get(guest.tableId) : null;
    const moving = movingGuestId === guest.id;
    return (
      <div
        key={guest.id}
        draggable
        onDragStart={e => { e.stopPropagation(); beginGuestDrag(e, guest.id, "sidebar"); }}
        onDragEnd={clearGuestDragState}
        className={`group rounded-xl p-2.5 transition-colors hover:bg-[#faf8f4] ${
          hasConflict ? "bg-amber-50/70" : isSplit ? "bg-sky-50/60" : ""
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          {selectMode && <input type="checkbox" aria-label={copy.format("Select {0}", guest.name)}
            checked={selectedGuestIds.has(guest.id)} onChange={e => toggleMembers([guest], e.target.checked)} />}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: getGroupColor(guest.group) }}
                title={guest.group}
              />
              <button type="button" onClick={() => editGuest(guest.id)} className="min-w-0 truncate rounded text-left text-xs font-semibold text-stone-900 hover:text-[#233d32] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c]">{guest.name}</button>
              {guest.locked && guest.tableId && (
                <Lock
                  className="h-3 w-3 shrink-0 text-stone-500"
                  aria-label={copy.t("Seat locked")}
                />
              )}
              {hasConflict && (
                <AlertTriangle
                  className="h-3.5 w-3.5 shrink-0 text-amber-600"
                  aria-label={copy.t("Keep-apart conflict")}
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
                  {copy.label(entree.label)}
                </span>
              )}
              {guest.needs.map((need) => (
                <span
                  key={need}
                  className="rounded px-1.5 py-0.5 font-bold text-white"
                  style={{ backgroundColor: SPECIAL_NEED_LABELS[need].color }}
                >
                  {copy.label(SPECIAL_NEED_LABELS[need].short)}
                </span>
              ))}
              {guest.avoidIds.length > 0 && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
                  {copy.t("Avoid")} {guest.avoidIds.length}
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-hover:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:group-focus-within:opacity-100">
            <button
              type="button"
              onClick={() => editGuest(guest.id)}
              className="rounded-md p-1 text-stone-600 hover:bg-stone-200/70 hover:text-stone-800"
              aria-label={copy.format("Edit {0}", guest.name)}
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleDeleteGuest(guest.id)}
              className="rounded-md p-1 text-stone-600 hover:bg-red-50 hover:text-red-600"
              aria-label={copy.format("Remove {0}", guest.name)}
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
              <button aria-label={copy.format("Unseat {0}", guest.name)} className="px-2 text-base"
                onClick={() => assignGuestToTable(guest.id, null)}>×</button>
            </>
          ) : defaultAssignTable && (
            <>
            <button type="button" className="min-w-0 flex-1 truncate rounded-full border border-[#3d5a4c]/25 px-2 py-1 hover:bg-[#e2eee7]"
              onClick={() => assignGuestToTable(guest.id, defaultAssignTable.id, true)}>+ {defaultAssignTable.name}</button>
            {activePlan.tables.length > 1 && <select value="" aria-label={copy.format("Seat {0} at table", guest.name)}
              onChange={(e) => { if (e.target.value) assignGuestToTable(guest.id, e.target.value, true); }}
              className="min-w-0 w-24 max-w-[45%] shrink-0 rounded-full border border-stone-200 bg-white px-2 py-1 text-[11px] font-medium text-stone-700">
              <option disabled value="">{copy.t("Pick table…")}</option>
              {activePlan.tables.map((t) => <option key={t.id} value={t.id}>{t.name} ({tableOccupancy.get(t.id) ?? 0}/{t.capacity})</option>)}
            </select>}
            </>
          )}
        </div>
        {assigned && moving && (
          <div className="mt-1 flex gap-2">
            <select aria-label={copy.format("Move {0} to table", guest.name)} value=""
              onChange={(e) => assignGuestToTable(guest.id, e.target.value, true)}
              className="min-w-0 flex-1 rounded-lg border border-stone-200 p-1 text-xs">
              <option disabled value="">{copy.t("Move to table…")}</option>
              {activePlan.tables.filter((t) => t !== assigned).map((t) => (
                <option key={t.id} value={t.id}>{t.name} ({tableOccupancy.get(t.id) ?? 0}/{t.capacity})</option>
              ))}
            </select>
            <button className="text-xs font-semibold" onClick={() => {
              selectTable(assigned.id, (seatNumbers.get(guest.id) ?? 1) - 1);
              setMobileTab("floor");
              setStageMode("floor");
              requestAnimationFrame(() => document.getElementById(`floor-${assigned.id}`)?.scrollIntoView({ block: "center", inline: "center" }));
            }}>{copy.t("Locate")}</button>
          </div>
        )}
      </div>
    );
  };



  const importMenuRef = useRef<HTMLDetailsElement>(null);
  const roomMenuRef = useRef<HTMLDetailsElement>(null);
  const roomDropdownRef = useRef<HTMLDivElement>(null);
  const layoutDropdownRef = useRef<HTMLDivElement>(null);
  const positionStudioMenus = useCallback(() => {
    for (const [trigger, dropdown] of [[roomMenuRef.current, roomDropdownRef.current], [layoutMenuRef.current, layoutDropdownRef.current]] as const) {
      if (!trigger || !dropdown) continue;
      if (!studioMode) { dropdown.style.left = dropdown.style.top = ""; continue; }
      const rect = trigger.getBoundingClientRect();
      dropdown.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - dropdown.offsetWidth - 8))}px`;
      dropdown.style.top = `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - dropdown.offsetHeight - 8))}px`;
    }
  }, [studioMode]);
  useLayoutEffect(() => {
    positionStudioMenus();
    window.addEventListener("resize", positionStudioMenus);
    window.addEventListener("scroll", positionStudioMenus, true);
    return () => { window.removeEventListener("resize", positionStudioMenus); window.removeEventListener("scroll", positionStudioMenus, true); };
  }, [positionStudioMenus, layoutMenuOpen]);
  const filterMenuRef = useRef<HTMLDetailsElement>(null);
  const moreMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const modalTriggerRef = useRef<HTMLElement | null>(null);
  const modalLayerRef = useRef<string | null>(null);
  useEffect(() => {
    const remember = (e: Event) => {
      if (modalLayerRef.current || !(e.target instanceof HTMLElement)) return;
      const target = e.target;
      if (target === csvInputRef.current || target.matches('input[type="file"]')) return;
      const trigger = target.closest<HTMLElement>('button,summary,input,a');
      if (!trigger || trigger.tabIndex < 0 || trigger.closest('[hidden],.hidden,.sr-only,[inert]') || trigger.matches(':disabled')) return;
      // Actions in a details popover return to its persistent visible summary.
      const sourceMenu = trigger.closest('details');
      modalTriggerRef.current = sourceMenu?.querySelector('summary') ?? trigger;
    };
    document.addEventListener("click", remember, true);
    document.addEventListener("focusin", remember, true);
    return () => { document.removeEventListener("click", remember, true); document.removeEventListener("focusin", remember, true); };
  }, []);
  // Reconcile removed targets before rendering the workspace.
  if (inspectorTarget && (inspectorTarget.kind === "table"
      ? !activePlan.tables.some(t => t.id === inspectorTarget.id)
      : !activePlan.landmarks.some(l => l.id === inspectorTarget.id))) clearInspector();

  const renamePreview = useMemo(() => batchRenameTables(activePlan.tables, {
    mode: renameTheme, skipHeadTables: renameSkipHead, customNames: renameCustomText.split("\n"),
  }), [activePlan.tables, renameTheme, renameSkipHead, renameCustomText]);
  const topmostModal = exportOpen ? "export" : renameTablesOpen ? "rename-tables" : confirmState ? "confirm" : csvPreviewState ? "csv-preview" : editingGuestId ? "guest-editor" : bulkOpen ? "bulk-paste" : null;
  useEffect(() => {
    modalLayerRef.current = topmostModal;
    if (!topmostModal) {
      const previous = modalTriggerRef.current;
      const returnTarget = previous && previous.isConnected && previous.tabIndex >= 0 && previous.getClientRects().length > 0 && !previous.matches(':disabled') && !previous.closest('[inert]')
        ? previous : moreMenuTriggerRef.current;
      if (previous) returnTarget?.focus({ preventScroll: true });
      return;
    }
    const ids = { "rename-tables": "rename-tables-title", export: "export-studio-title", confirm: "confirm-action-title", "csv-preview": "mapping-title", "guest-editor": "edit-guest-title", "bulk-paste": "bulk-paste-title" };
    const dialog = document.querySelector<HTMLElement>(`[aria-labelledby="${ids[topmostModal]}"]`);
    if (!dialog) return;
    const available = () => Array.from(dialog.querySelectorAll<HTMLElement>('button,a[href],input,textarea,select,summary,[tabindex]')).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length > 0);
    (topmostModal === "bulk-paste" ? dialog.querySelector('textarea') : available()[0])?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const nodes = available();
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (!first) { e.preventDefault(); return; }
      if (!dialog.contains(document.activeElement) || (e.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        e.preventDefault(); (e.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => {
      document.removeEventListener("keydown", trap);
    };
  }, [topmostModal]);

  const editingLocked = !hydrated || localeCloudRecovering || isSwitchingChart || recovering || signingOut;
  const floorZoomAvailable = () => !editingLocked && !session.current.switching && !session.current.signingOut &&
    !(dragTableRef.current || dragLandmarkRef.current || draggedGuestRef.current) &&
    !topmostModal && !moreMenuOpen && !addTableMenuOpen &&
    !document.querySelector('[role="dialog"][aria-modal="true"]') &&
    (window.innerWidth >= 1024 ? stageMode === "floor" : mobileTab === "floor");
  const handleZoomWheel = useEffectEvent((e: WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey) || !floorZoomAvailable()) return;
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    changeCanvasZoom(zoomValueRef.current * Math.exp(-Math.max(-100, Math.min(100, delta)) * 0.004), e.clientX, e.clientY);
  });
  const pinchRef = useRef<{ distance: number; zoom: number } | null>(null);
  const handleZoomTouch = useEffectEvent((e: TouchEvent) => {
    if (e.touches.length === 2 && (dragTableRef.current || dragLandmarkRef.current)) {
      dragTableRef.current = null;
      dragLandmarkRef.current = null;
      clearPointerDrag();
    }
    if (e.touches.length !== 2 || !floorZoomAvailable()) { pinchRef.current = null; return; }
    e.preventDefault();
    const [a, b] = Array.from(e.touches);
    const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (!pinchRef.current) {
      pinchRef.current = { distance: Math.max(1, distance), zoom: zoomValueRef.current };
      return;
    }
    if (Math.abs(distance - pinchRef.current.distance) < 2) return;
    changeCanvasZoom(pinchRef.current.zoom * distance / pinchRef.current.distance,
      (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
  });
  useEffect(() => {
    const node = canvasScrollRef.current;
    if (!node) return;
    const wheel = (e: WheelEvent) => handleZoomWheel(e);
    const touch = (e: TouchEvent) => handleZoomTouch(e);
    node.addEventListener("wheel", wheel, { passive: false });
    node.addEventListener("touchstart", touch, { passive: false });
    node.addEventListener("touchmove", touch, { passive: false });
    node.addEventListener("touchend", touch);
    node.addEventListener("touchcancel", touch);
    return () => {
      pinchRef.current = null;
      node.removeEventListener("wheel", wheel);
      for (const name of ["touchstart", "touchmove", "touchend", "touchcancel"]) node.removeEventListener(name, touch as EventListener);
    };
  }, [mobileTab, stageMode, recovering, hydrated, topmostModal]);

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!canvasScrollRef.current?.contains(e.target as Node)) setKeyboardTarget(null);
      if (!addMenuRef.current?.contains(e.target as Node)) setAddTableMenuOpen(false);
      if (!moreRef.current?.contains(e.target as Node)) setMoreMenuOpen(false);
      if (!layoutMenuRef.current?.contains(e.target as Node)) setLayoutMenuOpen(false);
    };
    const keyboard = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape") {
        if (exportOpen || e.repeat) return;
        e.preventDefault();
        if (renameTablesOpen) setRenameTablesOpen(false);
        else if (confirmState) setConfirmState(null);
        else if (csvPreviewState) setCsvPreviewState(null);
        else if (editingGuestId) editGuest(null);
        else if (bulkOpen) setBulkOpen(false);
        else if ([importMenuRef, roomMenuRef, filterMenuRef].some(ref => ref.current?.open)) {
          const menu = [importMenuRef, roomMenuRef, filterMenuRef].find(ref => ref.current?.open)!.current!;
          e.stopPropagation(); menu.open = false; menu.querySelector('summary')?.focus();
        }
        else if (addTableMenuOpen) setAddTableMenuOpen(false);
        else if (moreMenuOpen) setMoreMenuOpen(false);
        else if (menuRef.current?.open) menuRef.current.open = false;
        else if (layoutMenuOpen) setLayoutMenuOpen(false);
        else if (selectMode) exitSelect();
        else if (inspectorTarget) clearInspector();
        else if (studioMode) toggleStudioMode(false);
        return;
      }
      if (editingLocked || session.current.switching || session.current.signingOut ||
          dragTableRef.current || dragLandmarkRef.current || draggedGuestRef.current ||
          renameTablesOpen || csvPreviewState || bulkOpen || editingGuestId || exportOpen || confirmState || moreMenuOpen || addTableMenuOpen || layoutMenuOpen ||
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
      if (!command && e.key === " " && !isSpacePanBlockedTarget(e.target) && canvasScrollRef.current?.clientWidth) {
        e.preventDefault();
        if (!e.repeat) setSpacePanReady(true);
        return;
      }
      if (floorZoomAvailable() && !(e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.closest("input,textarea,select")))) {
        if (key === "=" || key === "+" || key === "-" || key === "_" || key === "0") {
          e.preventDefault();
          changeCanvasZoom(key === "0" ? 1 : stepCanvasZoom(zoomValueRef.current, key === "-" || key === "_" ? -1 : 1));
          return;
        }
        if (!command && e.shiftKey && (e.code === "Digit1" || e.key === "!")) {
          e.preventDefault(); changeCanvasZoom("fit"); return;
        }
      }
      if (isInteractiveTarget(e.target)) return;
      if (!e.shiftKey && (command ? key === "k" : key === "/")) {
        e.preventDefault();
        setGuestSidebarCollapsed(false);
        setMobileTab("guests");
        requestAnimationFrame(() => guestSearchRef.current?.focus());
        return;
      }
      if (!command && !e.shiftKey && !e.repeat && ![importMenuRef, roomMenuRef, filterMenuRef, menuRef].some(ref => ref.current?.open)) {
        if (key === "f") { e.preventDefault(); toggleStudioMode(!studioMode); return; }
        if (key === "[" && window.matchMedia("(min-width: 1024px)").matches) { e.preventDefault(); setGuestSidebarCollapsed(v => !v); return; }
      }
      if (command || !keyboardTarget) return;
      const { id, kind } = keyboardTarget;
      const focused = document.activeElement;
      if (!(focused instanceof HTMLElement) || focused.dataset.canvasKind !== kind || focused.dataset.canvasId !== id) return;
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
    window.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", keyboard);
      window.removeEventListener("pointerdown", outside);
    };
  });

  const [quickBarPosition, setQuickBarPosition] = useState<{ left: number; top: number; maxWidth: number } | null>(null);
  const quickBarVisible = quickBarPosition !== null;
  useLayoutEffect(() => {
    const stage = stageViewportRef.current, scroll = canvasScrollRef.current;
    if (!stage || !scroll || !inspectorTarget) return;
    const update = () => {
      const element = Array.from(scroll.querySelectorAll<HTMLElement>("[data-canvas-id]")).find(el => el.dataset.canvasId === inspectorTarget.id && el.dataset.canvasKind === inspectorTarget.kind);
      if (!element || scroll.clientWidth <= 0 || scroll.clientHeight <= 0 || !(window.innerWidth >= 1024 ? stageMode === "floor" : mobileTab === "floor")) { setQuickBarPosition(null); return; }
      const rect = element.getBoundingClientRect(), view = scroll.getBoundingClientRect(), origin = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || rect.right < view.left || rect.left > view.right || rect.bottom < view.top || rect.top > view.bottom) { setQuickBarPosition(null); return; }
      const inspector = desktopInspectorRef.current?.getBoundingClientRect();
      const reserved = window.innerWidth >= 1024 && inspector ? inspector.width + Math.max(0, origin.right - inspector.right) : 0;
      const toolbar = quickToolbarRef.current?.getBoundingClientRect();
      const width = toolbar?.width ?? 0, height = toolbar?.height ?? 0;
      const left = Math.max(4, Math.min(rect.left - origin.left, origin.width - reserved - width - 4));
      const top = rect.top - view.top < height + 6 ? rect.bottom - origin.top + 6 : rect.top - origin.top - height - 6;
      setQuickBarPosition({ left, top: Math.max(0, Math.min(top, origin.height - height)), maxWidth: Math.max(0, origin.width - reserved - 16) });
    };
    update();
    scroll.addEventListener("scroll", update);
    const observer = new ResizeObserver(update); observer.observe(stage); observer.observe(scroll);
    if (quickToolbarRef.current) observer.observe(quickToolbarRef.current);
    if (desktopInspectorRef.current) observer.observe(desktopInspectorRef.current);
    return () => { scroll.removeEventListener("scroll", update); observer.disconnect(); };
  }, [inspectorTarget, activePlan.tables, activePlan.landmarks, effectiveZoom, guestSidebarCollapsed, studioMode, mobileTab, stageMode, quickBarVisible]);
  const inspectorPanel = (mobile: boolean) => (inspectorTarget && <aside className="min-w-0 shrink-0 overflow-y-auto overscroll-contain rounded-xl border border-stone-200 bg-white/98 shadow-xl">
            <details open><summary className="cursor-pointer p-3 text-sm font-semibold lg:hidden">{copy.t("Selected item properties ▾")}</summary>
            <button aria-label={copy.t("Close inspector")} onClick={clearInspector} className="float-right m-2 rounded-lg p-2">✕</button><p className="p-4 text-xs font-semibold">{selectedTable ? copy.t("SELECTED TABLE") : copy.t("SELECTED AREA")}</p>
            {/* Selected Landmark Inspector Bar */}
            {selectedLandmark ? (
              <div
                data-clarity-mask="true"
                className="mt-auto border-t border-stone-200 bg-white p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-stone-500 uppercase">
                      {copy.t("Room Area:")}
                    </span>
                    <input
                      type="text"
                      value={selectedLandmark.label}
                      onChange={(e) =>
                        handleUpdateLandmark(selectedLandmark.id, {
                          label: truncateGraphemes(e.target.value, 32),
                        })
                      }
                      aria-label={copy.t("Room area label")}
                      className="placeholder:text-stone-600 w-48 rounded-lg border border-stone-300 bg-[#faf8f4] px-2.5 py-1.5 text-sm font-bold text-stone-900"
                    />
                    {(["width", "height"] as const).map(axis => {
                      const width = axis === "width";
                      const value = selectedLandmark[axis];
                      const adjust = (delta: number) => resizeArea(selectedLandmark,
                        selectedLandmark.width + (width ? delta : 0), selectedLandmark.height + (width ? 0 : delta));
                      return <div key={axis} className="flex items-center gap-1 text-xs">
                        {width ? "W" : "H"}
                        <button className={studioButton} aria-label={copy.format("Decrease {0}", axis)} disabled={value <= (width ? 80 : 36)} onClick={() => adjust(-20)}>−</button>
                        {value}
                        <button className={studioButton} aria-label={copy.format("Increase {0}", axis)} disabled={value >= (width ? 420 : 180)} onClick={() => adjust(20)}>+</button>
                      </div>;
                    })}
                    <button className={studioButton} title={copy.t("Swap width & height (clamped to allowed dimensions)")}
                      onClick={() => resizeArea(selectedLandmark, selectedLandmark.height, selectedLandmark.width)}>{copy.t("Rotate")}</button>
                    <button
                      type="button"
                      onClick={clearInspector}
                      className="rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-50"
                    >
                      {copy.t("Close Inspector")}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteLandmark(selectedLandmark.id)}
                    className="inline-flex whitespace-nowrap items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {copy.t("Remove Area")}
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
                  <div className="flex min-w-0 flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        ref={mobile ? mobileTableNameRef : desktopTableNameRef}
                        value={selectedTable.name}
                        onChange={(e) =>
                          handleUpdateTable(selectedTable.id, {
                            name: e.target.value.slice(0, 48),
                          })
                        }
                        aria-label={copy.t("Selected table name")}
                        className="placeholder:text-stone-600 w-full min-w-0 rounded-lg border border-stone-300 bg-[#faf8f4] px-2.5 py-1.5 text-sm font-bold text-stone-900 focus:border-stone-500 focus:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c] focus-visible:ring-inset"
                      />

                      <select
                        aria-label={copy.t("Table shape")}
                        value={selectedTable.shape}
                        onChange={(e) =>
                          handleUpdateTable(selectedTable.id, {
                            shape: e.target.value as TableShape,
                          })
                        }
                        className="min-w-0 max-w-full rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs font-medium text-stone-700"
                      >
                        <option value="round">{copy.t("Round")}</option>
                        <option value="rectangle">{copy.t("Banquet Rect")}</option>
                        <option value="head">{copy.t("Head Table")}</option>
                        <option value="pod">{copy.t("Classroom Pod")}</option>
                      </select>

                      <select
                        aria-label={copy.t("Rental table size specification")}
                        value={selectedTable.sizeLabel}
                        onChange={(e) =>
                          handleUpdateTable(selectedTable.id, { sizeLabel: e.target.value })
                        }
                        className="min-w-0 max-w-full rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs font-medium text-stone-700"
                      >
                        {Array.from(
                          new Set([
                            selectedTable.sizeLabel,
                            ...TABLE_SIZE_PRESETS[selectedTable.shape],
                          ])
                        ).map((sz) => (
                          <option key={sz} value={sz}>{copy.label(sz)}</option>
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
                          aria-label={copy.t("Rotate table orientation")}
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                          {selectedTable.orientation === "vertical" ? copy.t("Vertical") : copy.t("Horizontal")}
                        </button>
                      )}

                      <div className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-medium text-stone-700">
                        <span>{copy.t("Seats:")}</span>
                        <button
                          type="button"
                          onClick={() =>
                            requestChangeTableCapacity(selectedTable, selectedTable.capacity - 1)
                          }
                          disabled={selectedTable.capacity <= 2}
                          aria-label={copy.t("Decrease seats")}
                          className="rounded px-1.5 py-0.5 font-bold text-stone-700 hover:bg-stone-100 disabled:opacity-35"
                        >
                          −
                        </button>
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label={copy.t("Table seat capacity")}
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
                          className="placeholder:text-stone-600 w-8 text-center font-bold text-stone-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c] focus-visible:ring-inset"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            requestChangeTableCapacity(selectedTable, selectedTable.capacity + 1)
                          }
                          disabled={selectedTable.capacity >= 24}
                          aria-label={copy.t("Increase seats")}
                          className="rounded px-1.5 py-0.5 font-bold text-stone-700 hover:bg-stone-100 disabled:opacity-35"
                        >
                          +
                        </button>
                      </div>
                    </div>


                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2">                      {tableMembers.length > 0 && <>
                        <button className={studioButton} onClick={() => commitGuests(
                          setTableGuestsLock(activePlan.guests, selectedTable.id, !allTableLocked), "table_lock"
                        )}>{allTableLocked ? copy.t("Unlock All") : copy.t("Lock All")}</button>

                      </>}
                    <button className={studioButton} onClick={() => {
                      const result = duplicateTable(activePlan.tables, selectedTable.id);
                      addTables(result.tables, result.addedTable ? [result.addedTable] : []);
                    }}>{copy.t("Duplicate")}</button>
                    {activePlan.tables.length >= 2 && (
                      <select className={`${studioButton} max-w-full`} aria-label={copy.t("Swap all guests with another table")}
                        value="" onChange={e => swapTables(selectedTable, e.target.value)}>
                        <option value="" disabled>{copy.t("Swap seats with…")}</option>
                        {activePlan.tables.filter(t => t.id !== selectedTable.id).map(t =>
                          <option key={t.id} value={t.id}>{t.name} ({tableOccupancy.get(t.id) ?? 0}/{t.capacity})</option>)}
                      </select>
                    )}
                    {splitHouseholds.some(s => s.tableIds.includes(selectedTable.id)) && (
                      <span className="text-xs text-sky-900">{copy.t("Split household")} {fixButton}</span>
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
                            {copy.t("Keep-apart conflict:")} <strong>{c.guestA.name}</strong> {copy.t("and")}{" "}
                            <strong>{c.guestB.name}</strong> {copy.t("are seated together here.")}
                          </span>
                          {idx === 0 && fixButton}
                        </div>
                      ))}

                    <div className="grid gap-2">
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
                                ? copy.t("Unlock seat (allow Shuffle to move)")
                                : copy.t("Lock seat (pin during Shuffle)")
                            }
                            aria-label={g.locked ? copy.format("Unlock {0}", g.name) : copy.format("Lock {0}", g.name)}
                            className={`rounded-full p-0.5 transition-colors ${
                              g.locked
                                ? "bg-stone-800 text-white"
                                : "text-stone-600 hover:bg-stone-200 hover:text-stone-700"
                            }`}
                          >
                            {g.locked ? (
                              <Lock className="h-2.5 w-2.5" />
                            ) : (
                              <Unlock className="h-2.5 w-2.5" />
                            )}
                          </button>
                          <span className="text-[10px] font-bold text-stone-600">
                            #{seatIdx + 1}
                          </span>
                          <span className="font-medium">{g.name}</span>
                          {g.entree !== "standard" && (
                            <span
                              className="rounded px-1 text-[9px] font-bold text-white"
                              style={{ backgroundColor: ENTREE_LABELS[g.entree].color }}
                            >
                              {locale === "zh" ? copy.label(ENTREE_LABELS[g.entree].label) : ENTREE_LABELS[g.entree].short}
                            </span>
                          )}
                          {g.needs.map((need) => (
                            <span
                              key={need}
                              className="rounded px-1 text-[9px] font-bold text-white"
                              style={{ backgroundColor: SPECIAL_NEED_LABELS[need].color }}
                            >
                              {copy.label(SPECIAL_NEED_LABELS[need].short)}
                            </span>
                          ))}
                          <button
                            type="button"
                            onClick={() => assignGuestToTable(g.id, null)}
                            className="rounded-full p-0.5 text-stone-600 hover:bg-stone-200 hover:text-stone-900"
                            aria-label={copy.format("Unseat {0}", g.name)}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                        ) : (
                          <span key={`empty-${seatIdx}`} {...seatDropProps(selectedTable.id, seatIdx)}
                            className={`rounded-full border border-dashed px-2 py-1 text-xs text-stone-500 ${[highlightSeat, dropTargetSeat].includes(`${selectedTable.id}:${seatIdx}`) ? "ring-2 ring-[#3d5a4c]" : ""}`}>
                            #{seatIdx + 1} {copy.t("Open")}
                          </span>
                        )
                      )}

                      {buildSeatSlotMap(selectedTable, activePlan.guests).filter(Boolean).length <
                        selectedTable.capacity &&
                        activePlan.guests.some((g) => !g.tableId) && (
                          <select
                            aria-label={copy.format("Quick seat an unseated guest at {0}", selectedTable.name)}
                            value=""
                            onChange={(e) => {
                              if (e.target.value) {
                                assignGuestToTable(e.target.value, selectedTable.id);
                              }
                            }}
                            className="max-w-full rounded-full border border-dashed border-[#3d5a4c] bg-[#f0f5f2] px-3 py-1 text-xs font-semibold text-[#233d32]"
                          >
                            <option value="">{copy.t("+ Seat guest here...")}</option>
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
<footer className="mt-4 flex flex-wrap gap-2 border-t border-stone-200 pt-3">                        <button className={studioButton} onClick={() =>
                          runBatch({ type: "unseat" }, new Set(tableMembers.map(g => g.id)))}>{copy.t("Empty Table")}</button>                    <button
                      type="button"
                      onClick={() => handleDeleteTable(selectedTable.id)}
                      className="inline-flex whitespace-nowrap items-center gap-1 self-start rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 sm:self-auto"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {copy.t("Delete Table")}
                    </button></footer>                </div>
              )
            )}
            </details>
          </aside>);
  if (recovering && !userId && (authStatus === "anonymous" || authStatus === "offline")) {
  return (
      <div data-clarity-mask="true" role="alert" className="mx-auto max-w-7xl rounded-xl bg-amber-50 p-4 text-sm text-amber-950">
        {copy.t("Your unsaved chart is still in this tab. Sign in with the same account to resume syncing.")}{" "}
        <button className="font-semibold underline" onClick={() => {
          const recovery = recoveryRef.current;
          if (!recovery) return;
          savePendingReturn({ pathname: window.location.pathname, reopenExport: false, expiredCloudRecovery: recovery });
          if (!peekPendingReturn()?.expiredCloudRecovery) {
            window.alert(copy.t("Could not store your chart. Download a JSON backup before signing in."));
            return;
          }
          window.location.assign(buildGoogleLoginUrl(window.location.pathname));
        }}>{copy.t("Sign in with Google")}</button>{" "}
        <button className="font-semibold underline" onClick={() => {
          const recovery = recoveryRef.current;
          if (recovery) downloadJson(recovery.planJson, "unsaved-chart");
        }}>{copy.t("Download JSON backup")}</button>{" "}
        <button className="font-semibold underline" onClick={() => {
          recoveryRef.current = undefined;
          clearExpiredCloudRecovery();
          setRecovering(false);
        }}>{copy.t("Discard")}</button>
      </div>
    );
  }

  return (
    <div inert={editingLocked} aria-busy={editingLocked} className="mx-auto w-full max-w-[1920px] px-2 sm:px-4 lg:px-5">
                  <input
                    ref={csvInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleUploadRsvpCsv}
                    className="placeholder:text-stone-600 hidden"
                  />
      <div inert={!!csvPreviewState} className={studioMode ? "fixed inset-0 z-[45] flex h-[100dvh] w-screen flex-col overflow-hidden bg-[#faf8f4] p-0" : "contents"}>
      <div className={studioMode ? "max-h-[28dvh] shrink-0 overflow-y-auto" : "contents"}>
      {loadFailed && userId && (
        <div role="alert" className="mb-3 text-sm text-amber-950">
          {copy.t("Could not load your charts.")} <button className="underline" onClick={() => void hydrateCloud(userId)}>{copy.t("Retry")}</button>
        </div>
      )}
      {!sharedPreview && (promptMigration || paused(status)) && (
        <div data-clarity-mask="true" role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950 [&_button]:font-semibold [&_button]:underline">
          {status === "error" ? <>{copy.t("Save failed.")} <button onClick={() => retrySave()}>{copy.t("Retry save")}</button></> : promptMigration ? <>
            <span>{copy.t("You have a local chart (“")}{plan.title}{copy.t("”). Save it to your Google cloud account?")}</span>
            <button onClick={migrate}>{copy.t("Save to Cloud")}</button>
            <button onClick={() => setPromptMigration(false)}>{copy.t("Keep Local Only")}</button>
          </> : status === "conflict" ? <>
            {copy.t("This chart was updated in another tab or device.")}
            <button onClick={() => void switchChart(() => openChart(session.current.target.id!), true)}>{copy.t("Load Latest")}</button>
            <button onClick={() => retrySave(true)}>{copy.t("Keep This Version")}</button>
          </> : status === "deleted-remotely" ? <>
            {copy.t("This chart was deleted in another tab or device.")}
            <button onClick={() => {
              session.current.target = newTarget(crypto.randomUUID());
              setActiveCloudPlanId(null);
              retrySave();
            }}>{copy.t("Save as New Chart")}</button>
            <button onClick={() => setConfirmState({
              title: copy.t("Discard this chart?"),
              body: copy.t("This permanently discards the unsaved chart on screen. Download a JSON backup first to keep it."),
              confirmLabel: copy.t("Discard & Start Fresh"),
              onConfirm: () => starter(),
            })}>{copy.t("Discard & Start Fresh")}</button>
          </> : status === "limit-reached" ? copy.t("20/20 cloud chart limit reached. Delete an older chart in My Charts.") :
            status === "payload-too-large" ? <>{copy.t("Chart exceeds 480 KiB cloud sync limit.")}
              <button onClick={handleDownloadJson}>{copy.t("Download JSON backup")}</button></> : <>
              {copy.t("Your session expired — sign in again to sync, or download a JSON backup.")}
              <button onClick={() => signIn(true)}>{copy.t("Sign in with Google")}</button>
              <button onClick={handleDownloadJson}>{copy.t("Download JSON backup")}</button>
              <button onClick={() => starter()}>{copy.t("Discard & Reset")}</button>
            </>}
        </div>
      )}

      {/* Shared Link Isolation Banner */}
      {sharedPreview && (
        <div data-clarity-mask="true" className="mb-4 flex flex-col items-start justify-between gap-3 rounded-2xl border border-[#3d5a4c]/30 bg-[#f0f5f2] px-4 py-3 text-sm text-stone-900 sm:flex-row sm:items-center">
          <div>
            <p className="font-semibold text-[#233d32]">
              {copy.t("Viewing a shared seating chart (")}{sharedPreview.guests.length} {copy.t("guests)")}
            </p>
            <p className="text-xs text-stone-600">
              {copy.t("Preview edits stay separate until you save a copy.")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                if (userId) return createChart(sharedPreview);
                if (planOriginRef.current === "cloud") return showToast(copy.t("Return to your chart to recover unsaved edits first."));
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
                    copy.t("Browser storage is full or disabled — the shared link stays open. Download a JSON backup so you don't lose changes.")
                  );
                  return;
                }
                resetTransientAndHistory();
                showPreview(null);
                applyLocal({ plan: sharedPreview, hasUserEdits: true, sampleGuestsActive: false });
                clearInspector();
                window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
                showToast(copy.t("Saved shared chart into your local browser draft."));
              }}
              className="rounded-lg bg-[#3d5a4c] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f473c]"
            >
              {userId ? copy.t("Save to my charts") : copy.t("Use as my draft")}
            </button>
            <button
              type="button"
              onClick={() => {
                resetTransientAndHistory();
                showPreview(null);
                clearInspector();
                window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
                showToast(copy.t("Returned to your chart."));
              }}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:bg-stone-50"
            >
              {copy.t("Return to my draft")}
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
            {copy.t("Browser storage is full or disabled — your draft is NOT being saved automatically. Download a JSON backup so you don't lose changes.")}
          </p>
          <button
            type="button"
            onClick={handleDownloadJson}
            className="shrink-0 rounded-lg bg-amber-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-900"
          >
            {copy.t("Download JSON backup")}
          </button>
        </div>
      )}

      </div>
      {/* Main Planner Shell (entire workspace is Clarity-masked for guest privacy) */}
      <div
        className={studioMode ? "flex min-h-0 flex-1 flex-col rounded-none border-0 bg-white" : "rounded-2xl border border-stone-200 bg-white shadow-sm"}
        data-clarity-mask="true"
      >
        {/* Top Event Header & Primary Controls */}
        <div className={`border-b border-stone-200 bg-[#faf8f4] px-3.5 py-2 sm:px-4 sm:py-2.5 ${studioMode ? "shrink-0" : "rounded-t-2xl"}`}>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1 sm:flex sm:flex-col lg:flex-row lg:items-center lg:justify-between">
            {/* Editable Event Title & Subtitle */}
            <div className="min-w-0 flex-1">
              <input
                type="text"
                value={activePlan.title}
                onChange={(e) =>
                  commitPlan((prev) => ({ ...prev, title: e.target.value.slice(0, 80) }), { coalesceKey: "plan:title" })
                }
                aria-label={copy.t("Event title")}
                data-clarity-mask="true"
                className="placeholder:text-stone-600 min-w-0 w-full rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 font-serif text-lg font-bold text-stone-900 hover:border-stone-300 focus:border-stone-400 focus:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c] focus-visible:ring-inset sm:text-xl"
              />
              <input
                type="text"
                value={activePlan.subtitle}
                onChange={(e) =>
                  commitPlan((prev) => ({ ...prev, subtitle: e.target.value.slice(0, 100) }), { coalesceKey: "plan:subtitle" })
                }
                placeholder={copy.t("Add date or venue subtitle for your printed poster...")}
                aria-label={copy.t("Event subtitle")}
                data-clarity-mask="true"
                className="placeholder:text-stone-600 max-sm:hidden min-w-0 w-full rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-xs text-stone-600 hover:border-stone-300 focus:border-stone-400 focus:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c] focus-visible:ring-inset"
              />
            <div data-clarity-mask="true" className="print-hide flex flex-wrap items-center gap-1 max-sm:hidden lg:max-w-full text-xs">
              {userId && (
                <details ref={menuRef} onToggle={positionChartMenu} className="relative" onBlur={e => {
                  if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
                }}>
                  <summary className="cursor-pointer list-none rounded-lg border border-stone-300 bg-white px-3 py-2 font-semibold text-stone-800">
                    {copy.t("My Charts (")}{cloudPlans.length}) ▾
                  </summary>
                  <div ref={chartDropdownRef} className={`${studioMode ? "fixed max-h-[min(270px,95dvh)] overflow-auto" : "absolute left-0 mt-1"} z-[42] w-80 max-w-[min(86vw,calc(100vw-16px))] rounded-xl border border-stone-200 bg-white p-2 shadow-xl`}>
                    <div className="max-h-[45vh] overflow-y-auto">
                      {cloudPlans.map(row => (
                        <div key={row.id} className={`flex items-center rounded-lg hover:bg-stone-50 ${row.id === activeCloudPlanId ? "bg-emerald-50" : ""}`}>
                          <button className="min-w-0 flex-1 p-2 text-left" onClick={() => void switchChart(() => openChart(row.id))}>
                            <span className="block truncate font-semibold">{row.id === activeCloudPlanId && "✓ "}{row.title}</span>
                            <span className="text-stone-500">{row.guestCount} {copy.t("guests ·")} {formatPlanTimestamp(row.updatedAt)}</span>
                          </button>
                          <button className="p-3 text-stone-500 hover:text-red-700" aria-label={copy.format("Delete {0}", row.title)} onClick={() => {
                            if (menuRef.current) menuRef.current.open = false;
                            setConfirmState({ title: copy.format("Delete “{0}”?", row.title), body: copy.t("This removes the chart from your account on every device, including unsaved changes."),
                              confirmLabel: copy.t("Delete"), onConfirm: () => void removeChart(row.id) });
                          }}><Trash2 size={15} /></button>
                        </div>
                      ))}
                    </div>
                    <div className="flex justify-between border-t border-stone-200 pt-2 font-semibold text-[#3d5a4c]">
                      <button className="p-2" onClick={() => createChart({ ...getPresetById(defaultPreset).build(locale), guests: [], title: copy.t("My Seating Chart"), subtitle: "" })}>{copy.t("+ New Blank Chart")}</button>
                      <button className="p-2" onClick={() => createChart({ ...activePlan, title: makeCopyTitle(activePlan.title) })}>{copy.t("Duplicate to Cloud")}</button>
                    </div>
                  </div>
                </details>
              )}
      {isSampleMode && (
        <div className="flex flex-wrap items-center gap-1 py-0 [&_button]:shrink-0 [&_button]:py-1 text-xs text-[#233d32]">
          <span className="">{copy.t("Sample layout ·")} {activePlan.guests.length} {copy.t("guests")}</span>
          <button onClick={startBlank} className="rounded-lg px-2 py-1 font-semibold underline">{copy.t("Start Blank")}</button>
          <button onClick={() => csvInputRef.current?.click()} className="rounded-lg px-2 py-1 font-semibold underline">{copy.t("Import CSV")}</button>
        </div>
      )}
              <div role="status" className={`px-1 py-1 font-medium ${paused(status) || loadFailed ? "bg-amber-50 text-amber-900" : "bg-[#f0f5f2] text-[#315142]"}`}>
                {syncLabel()}
              </div>
            </div>
            </div>

            {/* Primary Action Bar */}
            <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-2">
              <button className={studioButton + " max-sm:hidden"} aria-pressed={studioMode} onClick={() => toggleStudioMode(!studioMode)}>
                {studioMode ? <Minimize2 size={14} className="inline mr-1" /> : <Maximize2 size={14} className="inline mr-1" />}{studioMode ? copy.t("Exit Full Screen") : copy.t("Full Screen")}
              </button>
              <div className="hidden sm:flex rounded-lg border border-stone-300 bg-white text-xs font-semibold text-stone-700">
                <button disabled={isDraggingItem || Boolean(draggedGuestId) || !history.past.length} onClick={handleUndo}
                  className="px-2 py-2 disabled:opacity-40">{copy.t("Undo")}</button>
                <button disabled={isDraggingItem || Boolean(draggedGuestId) || !history.future.length} onClick={handleRedo}
                  className="border-l border-stone-200 px-2 py-2 disabled:opacity-40">{copy.t("Redo")}</button>
              </div>
              <div className="flex items-center gap-1.5 min-w-0 max-sm:row-start-2 max-sm:col-start-1 sm:contents">
                <div className="shrink-0 text-[10px] tabular-nums sm:hidden">
                  {studioMode ? <button className="shrink-0 whitespace-nowrap rounded-full border border-stone-300 px-1 py-2 font-semibold" onClick={() => toggleStudioMode(false)}>{copy.t("Exit Full Screen")}</button>
                    : <span aria-label={copy.t("Seated guests")}>{seatedCount}/{activePlan.guests.length}</span>}
                </div>
                <button
                  type="button"
                  onClick={handleAutoSeatUnseated}
                  className={`shrink-0 whitespace-nowrap max-sm:px-2 max-sm:text-[10px] max-sm:gap-1 inline-flex items-center gap-1.5 rounded-lg border border-[#3d5a4c]/30 px-3 py-2 text-xs font-semibold transition-colors ${activePlan.guests.length > seatedCount ? "bg-[#3d5a4c] text-white" : "bg-[#eaf2ee] text-[#233d32]"}`}
                >
                  <Sparkles className="h-3.5 w-3.5 max-[400px]:hidden" />
                  {copy.t("Auto-Seat (")}{activePlan.guests.length - seatedCount})
                </button>
              </div>
              <div ref={moreRef} className="relative max-sm:col-start-2 max-sm:row-start-2">
                <button ref={moreMenuTriggerRef} aria-expanded={moreMenuOpen} onClick={() => setMoreMenuOpen(!moreMenuOpen)}
                  className="shrink-0 whitespace-nowrap rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-semibold">{copy.t("More ▾")}</button>
                {moreMenuOpen && (
                  <div className={`${studioMode ? "fixed top-[25dvh] right-4 max-h-[70dvh] overflow-y-auto" : "absolute top-full right-0"} z-40 max-h-[min(75dvh,calc(100dvh-16px))] overflow-y-auto mt-1 grid w-56 gap-1 rounded-xl border border-stone-200 bg-white p-2 text-xs font-medium text-stone-800 shadow-xl`}>
                    <button className="text-left text-[11px] p-2" onClick={openPrintPreview}>{copy.t(hasPro ? "✓ Print Pass Active" : "Free A4 & CSV · Print Kit $9")}</button>
                    <div className="grid gap-1 sm:hidden">
                      {userId && <details className="relative" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}>
                        <summary className="cursor-pointer rounded-lg px-2 py-2">{copy.t("My Charts (")}{cloudPlans.length}) ▾</summary>
                        <div className="grid max-h-[40dvh] overflow-y-auto rounded-lg border border-stone-200 p-1">
                          {cloudPlans.map(row => <button key={row.id} className="truncate p-2 text-left" onClick={() => { setMoreMenuOpen(false); void switchChart(() => openChart(row.id)); }}>{row.id === activeCloudPlanId && "✓ "}{row.title}</button>)}
                          <button className="p-2 text-left" onClick={() => { setMoreMenuOpen(false); createChart({ ...getPresetById(defaultPreset).build(locale), guests: [], title: copy.t("My Seating Chart"), subtitle: "" }); }}>{copy.t("+ New Blank Chart")}</button>
                          <button className="p-2 text-left" onClick={() => { setMoreMenuOpen(false); createChart({ ...activePlan, title: makeCopyTitle(activePlan.title) }); }}>{copy.t("Duplicate to Cloud")}</button>
                        </div>
                      </details>}
                      <button className="rounded-lg px-2 py-2 text-left" onClick={() => { setMoreMenuOpen(false); toggleStudioMode(!studioMode); }}>{studioMode ? copy.t("Exit Full Screen") : copy.t("Full Screen")}</button>
                      {isSampleMode && <span className="px-2 text-stone-600">{copy.t("Sample layout · Start Blank or Import CSV")}</span>}
                      <button className="rounded-lg px-2 py-2 text-left" onClick={() => { modalTriggerRef.current = moreMenuTriggerRef.current; setMoreMenuOpen(false); csvInputRef.current?.click(); }}>{copy.t("Import CSV")}</button>
                    </div>
                    <button type="button" disabled={editingLocked || activePlan.tables.length === 0}
                      className="rounded-lg px-2 py-2 text-left hover:bg-stone-100 disabled:opacity-40"
                      onClick={() => {
                        modalTriggerRef.current = moreMenuTriggerRef.current;
                        setMoreMenuOpen(false);
                        setRenameTheme("numbers"); setRenameSkipHead(true); setRenameCustomText("");
                        setRenameTablesOpen(true);
                      }}>{copy.t("Rename All Tables")}</button>
                    <select
                      aria-label={copy.t("Switch seating preset")}
                      value={activePlan.presetId}
                      onChange={(e) => { setMoreMenuOpen(false); requestSwitchPreset(e.target.value as PresetId); }}
                      className="rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-800 focus:border-stone-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c] focus-visible:ring-inset"
                    >
                      {SEATING_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {copy.t("Preset:")} {copy.label(p.name)}
                        </option>
                      ))}
                    </select>
                    <button onClick={() => { setMoreMenuOpen(false); requestShuffleSeats(); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <Shuffle className="h-3.5 w-3.5" />{copy.t("Shuffle Unlocked Seats")}
                    </button>
                    <button onClick={() => { setMoreMenuOpen(false); handleCopyShareLink(); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <Share2 className="h-3.5 w-3.5" />{copy.t("Copy Share Link")}
                    </button>
                    <button onClick={() => { setMoreMenuOpen(false); setFinderTab(true); setExportOpen(true); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <Share2 className="h-3.5 w-3.5" />{copy.t("Guest Seat Finder QR")}
                    </button>
                    <button onClick={() => { setMoreMenuOpen(false); handleDownloadJson(); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <Download className="h-3.5 w-3.5" />{copy.t("Save JSON Backup")}
                    </button>
                    <button onClick={() => { setMoreMenuOpen(false); jsonInputRef.current?.click(); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <FileUp className="h-3.5 w-3.5" />{copy.t("Load JSON Backup")}
                    </button>
                    <button onClick={() => { setMoreMenuOpen(false); startBlank(); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <Plus className="h-3.5 w-3.5" />{copy.t("Start Blank")}
                    </button>
                    <button onClick={() => { setMoreMenuOpen(false); requestResetDraft(); }}
                      className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-stone-100">
                      <RotateCcw className="h-3.5 w-3.5" />{copy.t("Reset to Starter Sample")}
                    </button>
                  </div>
                )}
              </div>
              <button type="button" onClick={() => { setFinderTab(true); setExportOpen(true); }}
                className="hidden sm:inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-800 transition-colors hover:bg-stone-50">
                <QrCode className="h-3.5 w-3.5" aria-hidden="true" />{copy.t("QR Finder")}
              </button>
              <input
                ref={jsonInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleUploadJson}
                className="placeholder:text-stone-600 hidden"
              />
            <button className="hidden lg:inline-flex rounded-full border border-stone-300 px-3 py-1 text-xs" onClick={openPrintPreview}>{copy.t(hasPro ? "✓ Print Pass Active" : "Free A4 & CSV · Print Kit $9")}</button>
              <button
                type="button"
                onClick={openPrintPreview}
                className="max-sm:col-start-2 max-sm:row-start-1 inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-semibold text-[#faf8f4] transition-colors hover:bg-stone-800"
              >
                <Printer className="h-3.5 w-3.5" />
                {copy.t("Export & Print")}
              </button>
            </div>
          </div>

          {/* Live Status Strip (meals & allergy counts are guest data — masked) */}
          <div className="max-sm:hidden mt-1.5 flex items-center gap-1.5 overflow-x-auto py-px text-xs whitespace-nowrap [&>*]:shrink-0" data-clarity-mask="true">
            <span className="inline-flex items-center gap-1.5 px-1 py-1 font-medium tabular-nums text-stone-700">
              <Users className="h-3.5 w-3.5 text-[#3d5a4c]" />
              {copy.t("Seated:")} <strong>{seatedCount}</strong> / {activePlan.guests.length}
            </span>
            <span className="inline-flex items-center gap-1.5 px-1 py-1 font-medium tabular-nums text-stone-700">
              {copy.t("Open seats:")} <strong>{Math.max(0, totalSeats - seatedCount)}</strong> ({activePlan.tables.length} {copy.t("tables)")}
            </span>
            {entreeSummary.length > 0 && (
              <span className="inline-flex items-center gap-1.5 px-1 py-1 font-medium tabular-nums text-stone-700">
                {copy.t("Meals:")}{" "}
                <strong>
                  {entreeSummary
                    .slice(0, 4)
                    .map((e) => `${copy.label(e.label)} ${e.count}`)
                    .join(" · ")}
                </strong>
              </span>
            )}
            {needsSummary.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setGuestSidebarCollapsed(false);
                  setGuestFilter("needs");
                  setMobileTab("guests");
                }}
                className="inline-flex items-center gap-1.5 px-1 py-1 font-medium tabular-nums text-stone-700 hover:underline hover:bg-stone-50"
              >
                {copy.t("Allergies & Chairs:")}{" "}
                <strong>
                  {needsSummary
                    .slice(0, 3)
                    .map((n) => `${copy.label(SPECIAL_NEED_LABELS[n.tag].short)} ${n.count}`)
                    .join(" · ")}
                </strong>
              </button>
            )}
            {splitHouseholds.length > 0 && (
              <button
                type="button"
                onClick={() => showGuestIssues("split")}
                className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-2.5 py-1 font-semibold text-sky-900 ring-1 ring-sky-300"
              >
                <Home className="h-3.5 w-3.5 text-sky-700" />
                {splitHouseholds.length} {copy.t("split")}{" "}
                {splitHouseholds.length === 1 ? "household" : "households"}
              </button>
            )}
            {conflicts.length > 0 ? (
              <button
                type="button"
                onClick={() => showGuestIssues("conflicts")}
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-900 ring-1 ring-amber-300"
              >
                <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                {conflicts.length} {copy.t("keep-apart")} {conflicts.length === 1 ? "conflict" : "conflicts"}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 tabular-nums px-1 py-1 font-medium text-[#2e4a3e]">
                <Check className="h-3.5 w-3.5" />
                {copy.t("0 conflicts")}
              </span>
            )}
            {(conflicts.length > 0 || splitHouseholds.length > 0) && fixButton}
          </div>
        </div>

        {isSampleMode && !studioMode && <div className="sm:hidden flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 bg-[#f0f5f2] px-3 py-2 text-xs text-[#233d32]" data-clarity-mask="true">
          <span>{copy.format("Sample guests: {0}", activePlan.guests.length)}</span>
          <span className="flex shrink-0 items-center gap-2.5">
            <button type="button" onClick={startBlank} className="font-semibold underline">{copy.t("Start Blank")}</button>
            <button type="button" onClick={() => csvInputRef.current?.click()} className="font-semibold underline">{copy.t("Import CSV")}</button>
          </span>
        </div>}
        {(conflicts.length > 0 || splitHouseholds.length > 0) && <div className="sm:hidden flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50/90 px-3 py-2 text-xs" data-clarity-mask="true">
          {conflicts.length > 0 && <button type="button" onClick={() => showGuestIssues("conflicts")} className="rounded-full bg-amber-100 px-2 py-1 font-semibold text-amber-900 ring-1 ring-amber-300">{copy.format("Conflicts ({0})", conflictGuestIds.size)}</button>}
          {splitHouseholds.length > 0 && <button type="button" onClick={() => showGuestIssues("split")} className="rounded-full bg-sky-100 px-2 py-1 font-semibold text-sky-900 ring-1 ring-sky-300">{copy.format("Split ({0})", splitGuestIds.size)}</button>}
          {fixButton}
        </div>}

        {/* Mobile View Tabs (< lg) */}
        <div className="grid grid-cols-3 border-b border-stone-200 bg-stone-50 p-1.5 lg:hidden">
          {[
            { id: "guests" as const, label: copy.format("Guests ({0})", activePlan.guests.length) },
            { id: "floor" as const, label: copy.t("Floor Plan") },
            { id: "tables" as const, label: copy.format("Tables ({0})", activePlan.tables.length) },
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
        <div className={`grid rounded-b-2xl grid-cols-[minmax(0,1fr)] ${guestSidebarCollapsed ? "lg:grid-cols-[44px_minmax(0,1fr)]" : "lg:grid-cols-[296px_minmax(0,1fr)] 2xl:grid-cols-[312px_minmax(0,1fr)]"} ${studioMode ? "min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] lg:grid-rows-[minmax(0,1fr)]" : ""}`}>
          {/* LEFT PANE: Guest Directory */}
          <aside
            className={`min-w-0 flex-col rounded-bl-2xl border-b border-stone-200 bg-white lg:border-r lg:border-b-0 ${
              studioMode ? "min-h-0 overflow-hidden" : "lg:max-h-[820px]"
            } ${
              mobileTab === "guests" ? "flex" : "hidden lg:flex"
            }`}
          >
            {guestSidebarCollapsed && <button className="hidden lg:flex flex-col items-center gap-2 py-3" title={copy.t("Expand guest list ([)")} onClick={() => setGuestSidebarCollapsed(false)}><PanelLeftOpen size={18} /><span>{activePlan.guests.filter(g => !g.tableId).length}</span><span className="sr-only">{copy.t("Unseated")}</span></button>}
            <div className={`${guestSidebarCollapsed ? "lg:hidden" : ""} ${studioMode ? "flex min-h-0 flex-1 flex-col overflow-y-auto" : "contents"}`}>
            <button className="hidden lg:inline-flex self-end p-2" title={copy.t("Collapse guest list ([)")} onClick={() => setGuestSidebarCollapsed(true)}><PanelLeftClose size={18} /></button>
            {/* Quick Add Guest Form + CSV Upload */}
            <form
              onSubmit={handleAddGuest}
              className="border-b border-stone-200 bg-[#faf8f4]/70 px-2 py-1"
              data-clarity-mask="true"
            >
              <div className="flex items-center justify-between gap-0.5">
              <div className="inline-flex min-w-0 items-center gap-0.5 rounded-lg bg-stone-200/75 p-0.5">
              {(["guests", "households", "groups"] as const).map(view => (
                <button type="button" key={view} aria-pressed={sidebarView === view} className="whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-semibold text-stone-600 transition-colors aria-pressed:bg-white aria-pressed:text-stone-900 aria-pressed:shadow-xs"
                  onClick={() => setSidebarView(view)}>{copy.label(view[0].toUpperCase() + view.slice(1))}</button>
              ))}
              </div>
                <details ref={importMenuRef} className="relative shrink-0 text-xs"><summary className="cursor-pointer whitespace-nowrap rounded-lg border border-stone-200 p-2">{copy.t("+ Import ▾")}</summary><div className="absolute right-0 z-40 grid w-48 gap-2 rounded-xl border border-stone-200 bg-white p-3 shadow-lg">
                  <button
                    type="button"
                    onClick={() => { if (importMenuRef.current) importMenuRef.current.open = false; csvInputRef.current?.click(); }}
                    className="inline-flex items-center gap-1 rounded-md border border-[#3d5a4c]/35 bg-[#f0f5f2] px-2 py-1 text-[11px] font-semibold text-[#233d32] hover:bg-[#e2eee7]"
                    title={copy.t("Upload RSVP CSV from The Knot, Zola, WithJoy, or Google Sheets")}
                  >
                    <FileSpreadsheet className="h-3 w-3" />
                    {copy.t("Import CSV")}
                  </button>

                  <button
                    type="button"
                    onClick={() => { if (importMenuRef.current) importMenuRef.current.open = false; setBulkReplace(isSampleMode); setBulkOpen(true); }}
                    className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-50"
                  >
                    <ClipboardPaste className="h-3 w-3" />
                    {copy.t("Bulk Paste")}
                  </button>
                </div></details>
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newGuestName}
                  onChange={(e) => setNewGuestName(e.target.value)}
                  placeholder={copy.t("Add guest name...")}
                  aria-label={copy.t("Add guest name")}
                  data-clarity-mask="true"
                  className="placeholder:text-stone-600 min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900 focus:border-stone-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c] focus-visible:ring-inset"
                />
              <button type="button" aria-expanded={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}
                className="shrink-0 whitespace-nowrap text-xs font-semibold text-[#3d5a4c]">{detailsOpen ? copy.t("− Details") : copy.t("+ Details")}</button>
                <button
                  type="submit"
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {copy.t("Add")}
                </button>
              </div>
              {detailsOpen && (
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={newGuestGroup}
                  onChange={(e) => setNewGuestGroup(e.target.value)}
                  placeholder={copy.t("Group")}
                  aria-label={copy.t("New guest group")}
                  data-clarity-mask="true"
                  className="min-w-0 w-full placeholder:text-stone-600 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-700 focus:border-stone-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c] focus-visible:ring-inset"
                />
                <input
                  type="text"
                  value={newGuestHousehold}
                  onChange={(e) => setNewGuestHousehold(e.target.value)}
                  placeholder={copy.t("Household / +1")}
                  aria-label={copy.t("New guest household or couple")}
                  data-clarity-mask="true"
                  className="min-w-0 w-full placeholder:text-stone-600 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] text-stone-700 focus:border-stone-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c] focus-visible:ring-inset"
                />
                <select
                  aria-label={copy.t("New guest entree")}
                  value={newGuestEntree}
                  onChange={(e) => setNewGuestEntree(e.target.value as EntreeChoice)}
                  className="col-span-2 min-w-0 w-full rounded-lg border border-stone-200 bg-white px-1.5 py-1 text-[11px] text-stone-700 focus:border-stone-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c] focus-visible:ring-inset"
                >
                  {(Object.keys(ENTREE_LABELS) as EntreeChoice[]).map((eKey) => (
                    <option key={eKey} value={eKey}>
                      {copy.label(ENTREE_LABELS[eKey].label)}
                    </option>
                  ))}
                </select>
              </div>)}


            </form>

            {/* Search + Filters */}
            <div className="flex items-center gap-1 border-b border-stone-200 px-2 py-1">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-stone-600" />
                <input
                  type="text"
                  ref={guestSearchRef}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={copy.t("Filter name, household, meal, allergy...")}
                  aria-label={copy.t("Filter guests")}
                  data-clarity-mask="true"
                  className="placeholder:text-stone-600 w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pr-3 pl-8 text-xs text-stone-800 focus:border-stone-400 focus:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c] focus-visible:ring-inset"
                />
              </div>

            <details ref={filterMenuRef} className="relative shrink-0 text-[10px]"><summary className="cursor-pointer rounded-lg p-1 font-semibold">{copy.t("Batch · Rules ▾")}</summary><div className="absolute right-0 z-40 w-56 flex flex-wrap items-center gap-2 border border-stone-200 bg-white p-2 shadow-lg">
                            <label className="flex items-center gap-2 text-xs font-medium text-stone-700">
                <input type="checkbox" checked={moveHouseholdsTogether} className="placeholder:text-stone-600 accent-[#3d5a4c]"
                  onChange={(e) => setMoveHouseholdsTogether(e.target.checked)} />
                {copy.t("Move households together")}
              </label>
<button className={studioButton} aria-pressed={selectMode}
                onClick={() => selectMode ? exitSelect() : setSelectMode(true)}>{copy.t("Select")}</button>
              {selectMode && <>
                <button className="p-1" onClick={() => toggleMembers(filteredGuests, true)}>{copy.t("Select filtered (")}{filteredGuests.length})</button>
                <button className="p-1" onClick={() => setSelectedGuestIds(new Set())}>{copy.t("Clear")}</button>
              </>}
            </div></details>
            </div>
              <div role="group" aria-label={copy.t("Guest filter")} className="flex flex-wrap items-center gap-1 border-b border-stone-200 px-2 py-1.5">
                {(
                  [
                    { id: "all", label: copy.t("All") },
                    { id: "unseated", label: copy.format("Unseated ({0})", activePlan.guests.length - seatedCount) },
                    { id: "seated", label: copy.format("Seated ({0})", seatedCount) },
                    { id: "needs", label: copy.format("Dietary ({0})", specialNeedsGuestCount) },
                    ...((splitHouseholds.length > 0 || guestFilter === "split")
                      ? [{ id: "split" as const, label: copy.format("Split ({0})", splitGuestIds.size) }]
                      : []),
                    ...((conflicts.length > 0 || guestFilter === "conflicts")
                      ? [{ id: "conflicts" as const, label: copy.format("Conflicts ({0})", conflictGuestIds.size) }]
                      : []),
                  ] as Array<{ id: GuestFilter; label: string }>
                ).map((f) => (
                  <button
                    key={f.id}
                    aria-pressed={guestFilter === f.id}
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
            {/* Guest Rows */}
            <div
              className={`flex-1 divide-y divide-stone-100 overflow-y-auto p-2 ${studioMode ? "min-h-40" : ""}`}
              data-clarity-mask="true"
            >
              {filteredGuests.length === 0 ? (
                <p className="px-3 py-8 text-center text-xs text-stone-500">
                  {(guestFilter === "conflicts" && conflicts.length === 0) || (guestFilter === "split" && splitHouseholds.length === 0) ? <>
                    {copy.t("All issues resolved.")} {" "}
                    <button type="button" onClick={() => { setSearchQuery(""); setGuestFilter("all"); }} className="underline">{copy.t("Show all guests")}</button>
                  </> : copy.t("No guests match this filter.")}
                </p>
              ) : (
                sidebarView === "guests" ? filteredGuests.map(guestRow) : sidebarView === "groups" ?
                  sidebar.groups.map(group => (
                    <details key={group.key} className="p-2 text-xs">
                      <summary className="cursor-pointer break-words font-semibold">
                        {selectMode && <input type="checkbox" aria-label={copy.format("Select group {0}", group.label)}
                          checked={group.members.every(g => selectedGuestIds.has(g.id))}
                          onChange={e => toggleMembers(group.members, e.target.checked)} />}
                        {" "}{group.label} · {group.seatedCount}/{group.members.length} {copy.t("seated")}
                      </summary>
                      {group.members.map(guestRow)}
                    </details>
                  )) : (
                    <>
                      {sidebar.households.filter(h => h.members.some(g => visibleGuests.has(g))).map(h => (
                        <div key={h.key} className="rounded-xl border border-stone-200 p-2 text-xs"
                          draggable={!h.allLocked} onDragStart={e => beginGuestDrag(e, h.anchorGuestId, "household")}
                          onDragEnd={clearGuestDragState}>
                          <div className="flex items-center justify-between gap-1">
                            <strong className="min-w-0 break-words">{h.label}</strong>
                            {selectedTable && <button disabled={h.allLocked} className={studioButton + " max-w-36 truncate disabled:opacity-40"}
                              onClick={() => seatHouseholdAtTable(h.anchorGuestId, selectedTable.id)}>+ {selectedTable.name}</button>}
                          </div>
                          <details>
                            <summary className="cursor-pointer py-1">
                              {h.seatedCount}/{h.members.length} {copy.t("seated ·")} {h.allLocked ? copy.t("All locked") : copy.format("{0} locked", h.lockedCount)}
                              {h.hasConflict && copy.t(" · Conflict")}{h.isSplit && copy.t(" · Split")}
                            </summary>
                            {h.members.filter(g => visibleGuests.has(g)).map(guestRow)}
                          </details>
                        </div>
                      ))}
                      <h3 className="p-2 text-xs font-semibold">{copy.t("Individual Guests (")}{solos.length})</h3>
                      {solos.map(guestRow)}
                    </>
                  )
              )}
            </div>
            </div>
            {selectMode && selectedGuestIds.size > 0 && (
              <div className="sticky bottom-0 z-10 flex shrink-0 flex-wrap items-center gap-2 border-t border-stone-200 bg-[#f0f5f2] p-3 text-xs [&_select]:max-w-28 [&_select]:rounded [&_select]:bg-white [&_select]:p-1">
                <strong>{selectedGuestIds.size} {copy.t("selected")}</strong>
                <select aria-label={copy.t("Batch assign selected guests to table")} value=""
                  onChange={e => runBatch({ type: "seat-at-table", tableId: e.target.value })}>
                  <option disabled value="">{copy.t("Seat at…")}</option>
                  {activePlan.tables.map(t => <option key={t.id} value={t.id}>{t.name} ({tableOccupancy.get(t.id) ?? 0}/{t.capacity})</option>)}
                </select>
                <select aria-label={copy.t("Batch set meal")} value=""
                  onChange={e => runBatch({ type: "set-entree", entree: e.target.value as EntreeChoice })}>
                  <option disabled value="">{copy.t("Meal…")}</option>
                  {Object.entries(ENTREE_LABELS).map(([key, meal]) => <option key={key} value={key}>{copy.label(meal.label)}</option>)}
                </select>
                <input className="placeholder:text-stone-600 w-24 rounded bg-white p-1" aria-label={copy.t("Batch group")} placeholder={copy.t("Group")}
                  value={batchGroup} maxLength={40} onChange={e => setBatchGroup(e.target.value)} />
                <button className={studioButton} onClick={() => runBatch({ type: "set-group", group: batchGroup })}>{copy.t("Apply")}</button>
                <button className={studioButton} onClick={() => runBatch({ type: "unseat" })}>{copy.t("Unseat")}</button>
                <button className="font-semibold text-red-800" onClick={() => runBatch({ type: "delete" })}>{copy.t("Delete")}</button>
              </div>
            )}
          </aside>

          {/* RIGHT PANE: Floor Plan & Table/Landmark Inspector */}
          <div
            className={`flex min-w-0 flex-1 flex-col bg-[#faf8f4]/40 ${
              studioMode ? "min-h-0 flex-1 overflow-hidden" : ""
            } ${
              mobileTab === "guests" ? "hidden lg:flex" : "flex"
            }`}
          >
            {/* Floorplan Sub-Toolbar */}
            <div className="shrink-0 relative z-[38] flex flex-wrap max-sm:flex-nowrap items-center justify-between gap-2 max-sm:gap-1 border-b border-stone-200 bg-white px-2 sm:px-3 py-2">
              <div className="flex flex-wrap max-sm:flex-nowrap items-center gap-2 max-sm:gap-1">
                <div className="relative" ref={addMenuRef}>
                  <button className={studioButton} aria-expanded={addTableMenuOpen}
                    onClick={() => setAddTableMenuOpen(!addTableMenuOpen)}>{copy.t("+ Table ▾")}</button>
                  {addTableMenuOpen && (
                    <form className={`z-[41] mt-1 grid max-h-[90dvh] w-60 gap-2 overflow-auto rounded-xl border border-stone-200 bg-white p-3 text-xs shadow-xl [&_input]:w-16 [&_label]:flex [&_label]:justify-between
                      ${studioMode ? "fixed top-1/2 left-1/2 -translate-1/2" : "absolute left-0 max-sm:fixed max-sm:top-1/2 max-sm:left-1/2 max-sm:-translate-1/2"}`}
                      onSubmit={e => {
                        e.preventDefault();
                        const data = new FormData(e.currentTarget);
                        const result = bulkAddTables(activePlan.tables, { count: Number(batchCount),
                          shape: data.get("shape") as TableShape, capacity: Number(data.get("capacity")) });
                        addTables(result.tables, result.addedTables);
                        setAddTableMenuOpen(false);
                      }}>
                      <div className="grid grid-cols-2 gap-1">
                        {([["round", copy.t("Round (8)")], ["rectangle", copy.t("Banquet (10)")],
                          ["head", copy.t("Head Table (6)")], ["pod", copy.t("Classroom Pod (4)")]] as const).map(([shape, label]) => (
                          <button key={shape} type="button" className={studioButton} onClick={() => {
                            setAddTableMenuOpen(false);
                            handleAddTable(shape);
                          }}>{copy.label(label)}</button>
                        ))}
                      </div>
                      <strong className="border-t border-stone-200 pt-2">{copy.t("Batch Add")}</strong>
                      <label>{copy.t("Count")}<input required type="number" min={1} max={20} value={batchCount}
                        onChange={e => setBatchCount(e.target.value)} /></label>
                      <label>{copy.t("Shape")}<select name="shape">
                        <option value="round">{copy.t("Round")}</option><option value="rectangle">{copy.t("Banquet")}</option>
                        <option value="head">{copy.t("Head")}</option><option value="pod">{copy.t("Pod")}</option>
                      </select></label>
                      <label>{copy.t("Seats")}<input required name="capacity" type="number" min={2} max={24} defaultValue={8} /></label>
                      <button className={studioButton}>{copy.t("Add")} {batchCount} {copy.t("Tables")}</button>
                      <button type="button" onClick={() => setAddTableMenuOpen(false)}>{copy.t("Cancel")}</button>
                    </form>
                  )}
                </div>
                <select
                  aria-label={copy.t("Add room landmark area")}
                  value=""
                  onChange={(e) => {
                    if (e.target.value) {
                      handleAddLandmark(e.target.value as LandmarkKind);
                    }
                  }}
                  className="hidden sm:inline-flex h-8 w-20 shrink-0 rounded-lg border border-stone-200 bg-white px-1 py-1 text-xs font-medium text-stone-700 hover:border-stone-400"
                >
                  <option value="">{copy.t("+ Area…")}</option>
                  {LANDMARK_PRESETS.map((lm) => (
                    <option key={lm.kind} value={lm.kind}>
                      {copy.label(lm.label)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Room Dimensions + Stage View Switch */}
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-sm:gap-1">
                <button className={studioButton + " hidden sm:inline-flex"} aria-pressed={showFloorNames} onClick={() => setShowFloorNames(!showFloorNames)}>{copy.t("Names")}</button>
                <div ref={layoutMenuRef} className="relative">
                  <button className={studioButton + " hidden sm:inline-flex"} aria-expanded={layoutMenuOpen} onClick={() => setLayoutMenuOpen(v => !v)}>{copy.t("Layout ▾")}</button>
                  {layoutMenuOpen && <div ref={layoutDropdownRef} className={`${studioMode ? "fixed" : "absolute max-sm:fixed"} z-40 max-h-[min(75dvh,calc(100dvh-16px))] overflow-y-auto grid rounded-xl border border-stone-200 bg-white p-2 shadow-xl`}>{(["grid", "staggered", "u-shape"] as const).map((pattern, i) => <button key={pattern} className="p-2 text-left text-xs" onClick={() => { commitPlan(prev => ({ ...prev, tables: arrangeTablesByPattern(prev.tables, pattern) }), { actionTag: "layout" }); setLayoutMenuOpen(false); showToast(copy.format("Arranged tables ({0}). ⌘Z to undo.", copy.t((["Grid", "Staggered", "U-Shape"] as const)[i]))); }}>{copy.t((["Grid", "Staggered", "U-Shape"] as const)[i])}</button>)}</div>}
                </div>
                <details ref={roomMenuRef} onToggle={positionStudioMenus} className="relative"><summary className={studioButton + " flex cursor-pointer list-none items-center"}>{copy.t("Room & Grid ▾")}</summary><div ref={roomDropdownRef} className={`${studioMode ? "fixed" : "absolute max-sm:fixed left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0"} z-40 max-h-[min(75dvh,calc(100dvh-16px))] overflow-y-auto mt-1 grid w-[min(16rem,calc(100vw-1.5rem))] gap-3 rounded-xl border border-stone-200 bg-white p-3 shadow-lg`}>                <select
                  aria-label={copy.t("Add room landmark area")}
                  value=""
                  onChange={(e) => {
                    if (e.target.value) {
                      handleAddLandmark(e.target.value as LandmarkKind);
                    }
                  }}
                  className="sm:hidden h-8 w-20 shrink-0 rounded-lg border border-stone-200 bg-white px-1 py-1 text-xs font-medium text-stone-700 hover:border-stone-400"
                >
                  <option value="">{copy.t("+ Area…")}</option>
                  {LANDMARK_PRESETS.map((lm) => (
                    <option key={lm.kind} value={lm.kind}>
                      {copy.label(lm.label)}
                    </option>
                  ))}
                </select><button className={studioButton + " sm:hidden"} aria-pressed={showFloorNames} onClick={() => setShowFloorNames(!showFloorNames)}>{copy.t("Names")}</button>
                <div className="grid grid-cols-3 gap-1 sm:hidden">
                  {(["grid", "staggered", "u-shape"] as const).map((pattern, i) => <button key={pattern} type="button" className={studioButton} onClick={() => { commitPlan(prev => ({ ...prev, tables: arrangeTablesByPattern(prev.tables, pattern) }), { actionTag: "layout" }); if (roomMenuRef.current) roomMenuRef.current.open = false; showToast(copy.format("Arranged tables ({0}). ⌘Z to undo.", copy.t((["Grid", "Staggered", "U-Shape"] as const)[i]))); }}>{copy.t((["Grid", "Staggered", "U-Shape"] as const)[i])}</button>)}
                </div>
                <button type="button" className={studioButton + " sm:hidden"} onClick={openPrintPreview}><Eye size={14} className="inline" />{copy.t("Print Preview")}</button>
                <button
                  type="button"
                  onClick={() => {
                    commitPlan(
                      (prev) => ({ ...prev, tables: autoArrangeTables(prev.tables) }),
                      { actionTag: "auto_arrange" }
                    );
                    showToast(copy.t("Aligned tables cleanly across the room."));
                  }}
                  className={studioButton}
                >
                  <ArrowUpDown className="h-3 w-3" />
                  {copy.t("Align")}
                </button>                <div className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-[#faf8f4] px-2 py-1 text-[11px] font-medium text-stone-700">
                  <span className="sr-only">{copy.t("Room")}</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={copy.t("Room width")}
                    value={roomWidthDraft ?? String(activePlan.room.width)}
                    onChange={(e) => {
                      setRoomWidthDraft(e.target.value.replace(/[^0-9]/g, "").slice(0, 3));
                    }}
                    onBlur={() => {
                      if (roomWidthDraft !== null) {
                        const parsed = Number.parseInt(roomWidthDraft, 10);
                        if (Number.isFinite(parsed)) {
                          applyRoomDimensions({ width: parsed });
                        }
                        setRoomWidthDraft(null);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                    className="placeholder:text-stone-600 w-11 rounded bg-white px-1 py-0.5 text-center font-semibold text-stone-900"
                  />
                  <span>×</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={copy.t("Room depth")}
                    value={roomDepthDraft ?? String(activePlan.room.depth)}
                    onChange={(e) => {
                      setRoomDepthDraft(e.target.value.replace(/[^0-9]/g, "").slice(0, 3));
                    }}
                    onBlur={() => {
                      if (roomDepthDraft !== null) {
                        const parsed = Number.parseInt(roomDepthDraft, 10);
                        if (Number.isFinite(parsed)) {
                          applyRoomDimensions({ depth: parsed });
                        }
                        setRoomDepthDraft(null);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                    className="placeholder:text-stone-600 w-11 rounded bg-white px-1 py-0.5 text-center font-semibold text-stone-900"
                  />
                  <select
                    aria-label={copy.t("Room dimension unit")}
                    value={activePlan.room.unit}
                    onChange={(e) =>
                      applyRoomDimensions({ unit: e.target.value as RoomUnit })
                    }
                    className="bg-transparent font-semibold text-stone-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c] focus-visible:ring-inset"
                  >
                    <option value="ft">{copy.t("ft")}</option>
                    <option value="m">{copy.t("m")}</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-1" aria-label={copy.t("Room shape presets")}>
                  {[
                    { label: copy.t("Standard"), ft: [60, 40], m: [18, 12] },
                    { label: "Wide", ft: [100, 40], m: [30, 12] },
                    { label: "Square", ft: [60, 60], m: [18, 18] },
                    { label: "Long", ft: [40, 90], m: [12, 27] },
                  ].map(preset => {
                    const [width, depth] = preset[activePlan.room.unit];
                    return <button key={preset.label} type="button" className={studioButton}
                      title={`${width}×${depth} ${activePlan.room.unit}`}
                      aria-pressed={activePlan.room.width === width && activePlan.room.depth === depth}
                      onClick={() => applyRoomDimensions({ width, depth })}>{copy.label(preset.label)}</button>;
                  })}
                </div>

                <section className="w-full space-y-2 border-t border-stone-200 pt-2">
                  <div className="text-xs font-semibold">{copy.t("Venue Floorplan")}</div>
                  <input ref={floorplanInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={e => {
                    const file = e.target.files?.[0]; e.target.value = "";
                    if (file) void handleFloorplanUpload(file);
                  }} />
                  {!floorplanOverlay ? <button type="button" className={studioButton} onClick={() => floorplanInputRef.current?.click()}>{copy.t("Upload Floorplan")}</button> : <>
                    <div className="truncate text-xs" title={floorplanOverlay.name}>{floorplanOverlay.name}</div>
                    <p className="text-xs text-stone-500">{copy.t("Local only")}</p>
                    <label className="flex items-center gap-2 text-xs">{copy.t("Opacity")}
                      <input type="range" min="0.1" max="0.85" step="0.05" value={floorplanOverlay.opacity} onChange={e => {
                        const opacity = Number(e.target.value); setFloorplanOverlay(prev => prev ? { ...prev, opacity } : null);
                      }} />{Math.round(floorplanOverlay.opacity * 100)}%
                    </label>
                    <div className="flex flex-wrap gap-1">
                      <button type="button" className={studioButton} aria-pressed={floorplanOverlay.visible} onClick={() => setFloorplanOverlay(prev => prev ? { ...prev, visible: !prev.visible } : null)}>{floorplanOverlay.visible ? "Hide" : "Show"}</button>
                      <button type="button" className={studioButton} onClick={() => applyRoomDimensions({ depth: computeRoomDepthForAspect(activePlan.room.width, floorplanOverlay.naturalWidth, floorplanOverlay.naturalHeight) })}>{copy.t("Match ratio")}</button>
                      <button type="button" className={studioButton} onClick={() => floorplanInputRef.current?.click()}>{copy.t("Replace")}</button>
                      <button type="button" className={studioButton} onClick={clearFloorplanOverlay}>{copy.t("Remove")}</button>
                    </div>
                  </>}
                </section>
                <button className={studioButton} title={copy.t("Hold Alt to drag freely")} aria-pressed={snapToGrid} onClick={() => setSnapToGrid(!snapToGrid)}>{copy.t("Snap")}</button>
                <label className={studioButton}><span className="sr-only">{copy.t("Color by")}</span>
                  <select value={colorMode} onChange={e => setColorMode(e.target.value as typeof colorMode)}>
                    <option value="group">{copy.t("Group")}</option><option value="entree">{copy.t("Meal")}</option><option value="needs">{copy.t("Needs")}</option>
                  </select>
                </label>
</div></details></div>
                <button className={studioButton + " hidden sm:inline-flex"} onClick={openPrintPreview}><Eye size={14} className="inline" /><span className="max-sm:sr-only">{copy.t("Print Preview")}</span></button>
                <div className="flex items-center gap-1"><div className="relative flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-stone-200 bg-white p-0.5">
                  {showFloorNames && effectiveZoom < 0.65 && <span className="absolute top-full right-0 sm:left-0 sm:right-auto z-10 rounded bg-amber-50 px-1 text-xs whitespace-nowrap text-amber-900">{copy.t("Zoom ≥75% for names")}</span>}
                  <button type="button" aria-pressed={zoomMode === "fit"} title={copy.t("Fit floor plan (Shift+1)")} onClick={() => changeCanvasZoom("fit")} className="h-full rounded-md px-1.5 sm:px-2 text-xs aria-pressed:bg-[#3d5a4c] aria-pressed:text-white">{copy.t("Fit")}</button>
                  <button type="button" aria-label={copy.t("Zoom out")} title={copy.t("Zoom out (-)")} disabled={effectiveZoom <= 0.401} onClick={() => changeCanvasZoom(stepCanvasZoom(zoomValueRef.current, -1))} className="h-full rounded-md px-1.5 sm:px-2 text-xs disabled:opacity-40">−</button>
                  <button type="button" aria-pressed={zoomMode === 1} title={copy.t("Reset zoom to 100% (0)")} onClick={() => changeCanvasZoom(1)} className="h-full rounded-md px-1.5 sm:px-2 text-xs tabular-nums aria-pressed:bg-[#3d5a4c] aria-pressed:text-white">{Math.round(effectiveZoom * 100)}%</button>
                  <button type="button" aria-label={copy.t("Zoom in")} title={copy.t("Zoom in (+)")} disabled={effectiveZoom >= 1.999} onClick={() => changeCanvasZoom(stepCanvasZoom(zoomValueRef.current, 1))} className="h-full rounded-md px-1.5 sm:px-2 text-xs disabled:opacity-40">+</button>
                </div>

                <div className="hidden h-8 items-center gap-0.5 rounded-lg border border-stone-200 bg-stone-100 p-0.5 lg:flex">
                  <button
                    type="button"
                    title={copy.t("Floor Plan")} aria-pressed={stageMode === "floor"}
                    onClick={() => setStageMode("floor")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                      stageMode === "floor"
                        ? "bg-white text-stone-900 shadow-xs"
                        : "text-stone-600"
                    }`}
                  >
                    <Grid2x2 className="h-3.5 w-3.5" />
                    <span className="sr-only">{copy.t("Floor Plan")}</span>
                  </button>
                  <button
                    type="button"
                    title={copy.t("Table Cards")} aria-pressed={stageMode === "cards"}
                    onClick={() => setStageMode("cards")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                      stageMode === "cards"
                        ? "bg-white text-stone-900 shadow-xs"
                        : "text-stone-600"
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    <span className="sr-only">{copy.t("Table Cards")}</span>
                  </button>
                </div></div>
            </div>

            <div ref={stageViewportRef} className={`relative flex min-w-0 flex-1 flex-col ${studioMode ? "min-h-0 overflow-hidden" : ""}`}>
            {(mobileTab === "floor" || stageMode === "floor") && inspectorTarget !== null && !editingLocked && !isDraggingItem && !draggedGuestId && quickBarPosition && <div ref={quickToolbarRef} role="toolbar" aria-label={copy.t("Selected item properties ▾")} className="print-hide absolute z-[36] flex flex-wrap max-w-[calc(100%-16px)] gap-1 rounded-lg border border-stone-200 bg-white p-1 shadow-lg" style={quickBarPosition}>
              {selectedTable ? <>
                {(selectedTable.shape === "rectangle" || selectedTable.shape === "head") && <button className={studioButton} onClick={() => handleUpdateTable(selectedTable.id, { orientation: selectedTable.orientation === "vertical" ? "horizontal" : "vertical" })}>{copy.t("Rotate")}</button>}
                <button className={studioButton} onClick={() => { const result = duplicateTable(activePlan.tables, selectedTable.id); addTables(result.tables, result.addedTable ? [result.addedTable] : []); }}>{copy.t("Duplicate")}</button>
                {tableMembers.length > 0 && <button className={studioButton} onClick={() => commitGuests(setTableGuestsLock(activePlan.guests, selectedTable.id, !allTableLocked), "table_lock")}>{allTableLocked ? copy.t("Unlock All") : copy.t("Lock All")}</button>}
                <button className={studioButton} onClick={() => handleDeleteTable(selectedTable.id)}>{copy.t("Delete")}</button>
              </> : selectedLandmark && <><button className={studioButton} onClick={() => resizeArea(selectedLandmark, selectedLandmark.height, selectedLandmark.width)}>{copy.t("Rotate")}</button><button className={studioButton} onClick={() => handleDeleteLandmark(selectedLandmark.id)}>{copy.t("Delete")}</button></>}
            </div>}
            {/* Interactive Room Floor Plan */}
            {(mobileTab === "floor" || stageMode === "floor") && (
              <div
                className={`${studioMode ? "flex min-h-0 flex-1 flex-col p-0" : "p-1.5 sm:px-3"} ${
                  mobileTab === "tables" ? "hidden lg:block" : ""
                } ${stageMode === "cards" ? "lg:hidden" : ""}`}
              >
                {/* Canvas height grows with the layout (e.g. 60 tables) — scroll vertically */}
                <div ref={canvasScrollRef}
                  className={`${studioMode ? "min-h-0 flex-1 h-full overflow-auto bg-white" : "lg:max-h-[82dvh] max-lg:max-h-[72dvh] overflow-auto rounded-2xl border border-stone-200 bg-white" + (zoomMode === "fit" ? " lg:h-[76dvh] lg:min-h-[520px] max-lg:h-[68dvh]" : "")}
                    ${effectiveZoom >= 1 && showFloorNames ? "pb-20" : ""} ${spacePanReady ? "cursor-grab active:cursor-grabbing [&_*]:!cursor-grab" : ""}`}
                  onPointerDownCapture={e => {
                    if (e.pointerType === "touch" || e.button !== 0 || pan.current || dragTableRef.current || dragLandmarkRef.current || draggedGuestRef.current) return;
                    if (spacePanReady) {
                      e.preventDefault(); e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      pan.current = { id: e.pointerId, x: e.currentTarget.scrollLeft + e.clientX, y: e.currentTarget.scrollTop + e.clientY, startX: e.clientX, startY: e.clientY, moved: false, mode: "space" };
                    } else if (e.target === roomRef.current || e.target === canvasScrollRef.current) {
                      e.preventDefault();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      pan.current = { id: e.pointerId, x: e.currentTarget.scrollLeft + e.clientX, y: e.currentTarget.scrollTop + e.clientY, startX: e.clientX, startY: e.clientY, moved: false, mode: "blank" };
                    }
                  }}
                  onPointerMove={e => {
                    if (pan.current?.id !== e.pointerId) return;
                    if (!pan.current.moved && Math.hypot(e.clientX - pan.current.startX, e.clientY - pan.current.startY) > 3) {
                      pan.current.moved = true;
                      if (pan.current.mode === "blank") setIsBlankPanning(true);
                    }
                    if (pan.current.mode === "space" || pan.current.moved) {
                      e.currentTarget.scrollLeft = pan.current.x - e.clientX;
                      e.currentTarget.scrollTop = pan.current.y - e.clientY;
                    }
                  }}
                  onPointerUp={e => {
                    if (pan.current?.id !== e.pointerId) return;
                    if (pan.current.mode === "blank" && !pan.current.moved) clearInspector();
                    pan.current = null; setIsBlankPanning(false);
                  }}
                  onPointerCancel={e => { if (pan.current?.id === e.pointerId) { pan.current = null; setIsBlankPanning(false); } }}
                  onLostPointerCapture={e => { if (pan.current?.id === e.pointerId) { pan.current = null; setIsBlankPanning(false); } }}>
                  <div style={{
                    width: Math.round(unscaledW * effectiveZoom), height: Math.round(unscaledH * effectiveZoom),
                    margin: "0 auto", overflow: effectiveZoom < 1 ? "clip" : "visible",
                  }}>
                    <div
                      ref={roomRef}
                      data-clarity-mask="true"
                      className={`relative isolate select-none bg-white ${isBlankPanning ? "cursor-grabbing" : "cursor-grab"}`}
                      style={{
                        minWidth: `${unscaledW}px`,
                        width: unscaledW,
                        height: unscaledH,
                        transform: effectiveZoom === 1 ? undefined : `scale(${effectiveZoom})`,
                        transformOrigin: "top left",
                        aspectRatio: `${ROOM_WIDTH} / ${canvasH}`,
                        backgroundImage:
                          "radial-gradient(circle, #e7e5e4 1px, transparent 1px)",
                        backgroundSize: "24px 24px",
                      }}
                    >
                      <svg className="print-hide pointer-events-none absolute inset-0 z-10 h-full w-full" viewBox={`0 0 ${ROOM_WIDTH} ${canvasH}`} preserveAspectRatio="none">{tightPairs.map(pair => <g key={`${pair.tableAId}:${pair.tableBId}`}><line x1={pair.x1} y1={pair.y1} x2={pair.x2} y2={pair.y2} stroke="#d97706" strokeDasharray="5 5" /><circle className="pointer-events-auto" cx={pair.midX} cy={pair.midY} r={7} fill="#fbbf24"><title>{copy.t("Tight aisle — leave room for chairs & service")}</title></circle></g>)}</svg>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {floorplanOverlay && floorplanOverlay.visible && <img src={floorplanOverlay.url} alt="" aria-hidden="true" draggable={false} className="pointer-events-none absolute inset-0 z-0 h-full w-full object-contain select-none" style={{ opacity: floorplanOverlay.opacity }} />}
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
                            data-canvas-kind="landmark" data-canvas-id={lm.id}
                            onFocus={e => { if (e.target === e.currentTarget) setKeyboardTarget({ kind: "landmark", id: lm.id }); }}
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
                            <span className="truncate">{copy.label(lm.label)}</span>
                          </div>
                        );
                      })}

                      {/* Interactive Draggable Tables */}
                      {activePlan.tables.map((table) => {
                        // Real seatIndex slots: removing seat #2 keeps #3 in place
                        const seatedSlots = buildSeatSlotMap(table, activePlan.guests);
                        const seated = seatedSlots.filter(Boolean).length;
                        const isSelected = inspectorTarget?.kind === "table" && selectedTable?.id === table.id;
                        const hasConflict = conflictTableIds.has(table.id);
                  const dragHint = dragHints.conflictTableIds.has(table.id) ? "Keep-apart" : dragHints.householdTableIds.has(table.id) ? "Family here" : null;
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

                        const interactive = effectiveZoom >= 0.75 && getMinSeatDotSpacing(table) >= 16;
                        const pos = previewPosition?.kind === "table" && previewPosition.id === table.id ? previewPosition : table;
                        const roster = seatedSlots.filter((g): g is Guest => g !== null);
                        const expanded = isSelected;
                        return (
                          <div
                            key={table.id}
                      title={dragHint ? copy.t(dragHint) : undefined}
                            id={`floor-${table.id}`}
                            data-canvas-item
                            className={`group/table absolute -translate-x-1/2 -translate-y-1/2 hover:z-30 ${isSelected ? "z-30" : ""} ${dragHint === "Keep-apart" ? "ring-4 ring-amber-400 rounded-xl" : dragHint === "Family here" ? "ring-4 ring-emerald-400 rounded-xl" : ""}`}
                            style={{ left: `${(pos.x / ROOM_WIDTH) * 100}%`, top: `${(pos.y / canvasH) * 100}%` }}
                          >
                            <div
                              role="button"
                              tabIndex={0}
                              onDoubleClick={() => {
                                activateCanvasTable(table.id);
                                requestAnimationFrame(() => {
                                  (window.innerWidth >= 1024 ? desktopTableNameRef.current : mobileTableNameRef.current)?.focus({ preventScroll: true });
                                  (window.innerWidth >= 1024 ? desktopTableNameRef.current : mobileTableNameRef.current)?.select();
                                  (window.innerWidth >= 1024 ? desktopTableNameRef.current : mobileTableNameRef.current)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                                });
                              }}
                              data-canvas-kind="table" data-canvas-id={table.id}
                              onFocus={e => { if (e.target === e.currentTarget) setKeyboardTarget({ kind: "table", id: table.id }); }}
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
                              {dragHint && <span className="absolute bottom-full mb-1 rounded bg-white px-1 text-[10px] text-stone-800">{copy.t(dragHint)}</span>}
                              <span className="max-w-full truncate text-[10px] font-bold text-stone-900 sm:text-xs">
                                {table.name}
                              </span>
                              <span
                                title={
                                  isSparse
                                    ? copy.t("Table is under half full — consider condensing tables")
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
                                  title={copy.t("Keep-apart conflict at this table")}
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
                                if (!interactive) return <span key={idx} draggable={false} className="pointer-events-none absolute" style={style}>{visual}</span>;
                                const label = occupant
                                  ? [`#${idx + 1}`, occupant.name, copy.label(ENTREE_LABELS[occupant.entree].label),
                                      ...occupant.needs.map((need) => copy.label(SPECIAL_NEED_LABELS[need].label))].join(" · ")
                                  : copy.format("Seat #{0} · Open", idx + 1);
                                return (
                                  <button key={idx} type="button" style={style} aria-label={copy.label(label)}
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
                            {showFloorNames && effectiveZoom >= 0.65 && seated > 0 && pos === table && (
                              <div className={`pointer-events-none absolute text-[9px] leading-tight text-stone-800 ${
                                table.x < 180 ? "left-1/2" : table.x > ROOM_WIDTH - 180 ? "right-1/2" : "left-1/2 -translate-x-1/2"
                              }`} style={{ top: `calc(50% + ${getTableFootprintCss(table).height / 2 - 4}px)` }}>
                                {!expanded && hasRoomForFloorNamePill(table, activePlan.tables, unscaledW) && (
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
                </div>
                {legend.size > 0 && <div className="shrink-0 px-3 py-1 flex gap-3 overflow-x-auto text-[11px] whitespace-nowrap">
                  {[...legend].map(([label, color]) => <span key={label}>
                    <i className="mr-1 inline-block size-2 rounded-full" style={{ backgroundColor: color }} />{copy.label(label)}
                  </span>)}
                </div>}
                <p className="shrink-0 px-3 py-1 text-center text-[11px] text-stone-500">
                  {copy.t("Drag tables or room areas to build your layout, or drag any guest directly onto a table. Hold Space and drag to pan. Double-click a table to rename it.")}
                </p>
              </div>
            )}

            {/* Table Cards View */}
            {(mobileTab === "tables" || stageMode === "cards") && (
              <div
                data-clarity-mask="true"
                className={`grid gap-3 p-4 sm:grid-cols-2 ${studioMode ? "min-h-0 flex-1 overflow-y-auto" : ""} ${
                  mobileTab === "floor" ? "hidden lg:grid" : ""
                } ${stageMode === "floor" ? "lg:hidden" : ""}`}
              >
                {activePlan.tables.map((table) => {
                  const seatedSlots = buildSeatSlotMap(table, activePlan.guests);
                  const seated = seatedSlots.filter(Boolean).length;
                  const hasConflict = conflictTableIds.has(table.id);
                  const dragHint = dragHints.conflictTableIds.has(table.id) ? "Keep-apart" : dragHints.householdTableIds.has(table.id) ? "Family here" : null;
                  const isSparse = seated > 0 && seated < table.capacity * 0.5;
                  return (
                    <div
                      key={table.id}
                      title={dragHint ? copy.t(dragHint) : undefined}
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
                      className={`${dragHint === "Keep-apart" ? "ring-4 ring-amber-400" : dragHint === "Family here" ? "ring-4 ring-emerald-400" : ""} min-w-0 cursor-pointer rounded-xl border p-3.5 transition-colors ${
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
                          {dragHint && <span className="text-xs font-semibold">{copy.t(dragHint)}</span>}
                          <p className="text-[11px] text-stone-500">{copy.label(table.sizeLabel)}</p>
                        </div>
                        <span
                          title={
                            isSparse
                              ? copy.t("Table is under half full — consider condensing tables")
                              : undefined
                          }
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            isSparse
                              ? "bg-sky-100 text-sky-800"
                              : "bg-stone-100 text-stone-700"
                          }`}
                        >
                          {seated}/{table.capacity}
                          {isSparse ? copy.t(" · Sparse") : ""}
                        </span>
                      </div>
                      <ul className="mt-2.5 space-y-1.5">
                        {seated === 0 ? (
                          <li className="text-xs text-stone-600">{copy.t("No guests assigned yet")}</li>
                        ) : (
                          seatedSlots.map((g, seatIdx) =>
                            g ? (
                              <li
                                key={g.id}
                                draggable
                                onDragStart={e => beginGuestDrag(e, g.id, "chip")}
                                onDragEnd={clearGuestDragState}
                                {...(dragSource === "household" || dragSource === "chip" || dragSource === "seat" ? seatDropProps(table.id, seatIdx) : {})}
                                className={`flex cursor-grab items-center justify-between gap-2 rounded-lg bg-[#faf8f4] px-2 py-1 text-xs ${
                                  dropTargetSeat === `${table.id}:${seatIdx}` ? "ring-2 ring-[#3d5a4c]" : ""
                                }`}
                              >
                                <button className="flex min-w-0 flex-1 items-center gap-1 font-medium text-stone-800 hover:underline"
                                  onClick={e => { e.stopPropagation(); editGuest(g.id); }}>
                                  <span className="shrink-0 text-[10px] font-bold text-stone-600">
                                    #{seatIdx + 1}
                                  </span>
                                  <span className="truncate">{g.name}</span>
                                </button>
                                <button aria-label={`${g.locked ? copy.t("Unlock") : copy.t("Lock")} ${g.name}`}
                                  onClick={e => { e.stopPropagation(); toggleGuestLock(g.id); }}>
                                  {g.locked ? <Lock size={13} /> : <Unlock size={13} className="text-stone-600" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    assignGuestToTable(g.id, null);
                                  }}
                                  className="text-[11px] text-stone-600 hover:text-red-600"
                                  aria-label={copy.format("Unseat {0}", g.name)}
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

          <div ref={desktopInspectorRef} className={`${inspectorTarget ? "hidden lg:block" : "hidden"} print-hide lg:absolute lg:top-2 lg:right-2 lg:bottom-2 lg:z-[35] lg:w-[288px] 2xl:w-[304px] lg:overflow-y-auto overscroll-contain`}>{inspectorPanel(false)}</div>
          </div>
          </div>

          {mobileTab !== "guests" && <aside className="max-h-[36dvh] shrink-0 overflow-y-auto border-t border-stone-200 bg-white lg:hidden print-hide">{inspectorPanel(true)}</aside>}
        </div>
      </div>
      </div>

      {/* Toast Notification (Clarity-masked) */}
      {toast && !csvPreviewState && (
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
              {toast.undoLabel || copy.t("Undo")}
            </button>
          )}
        </div>
      )}

      {/* Bulk Paste & RSVP CSV Modal */}
      {renameTablesOpen && <div className="fixed inset-0 z-[80] flex items-center justify-center bg-stone-900/40 p-4">
        <div id="rename-tables-dialog" role="dialog" aria-modal="true" aria-labelledby="rename-tables-title" data-clarity-mask="true"
          className="max-h-[90dvh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-stone-200 bg-[#faf8f4] p-5 text-stone-900 shadow-xl">
          <div className="flex items-center justify-between">
            <h2 id="rename-tables-title" className="text-lg font-semibold">{copy.t("Rename All Tables")}</h2>
            <button type="button" aria-label={copy.t("Close rename tables")} onClick={() => setRenameTablesOpen(false)} className="rounded-lg px-3 py-2">×</button>
          </div>
          <div className="flex flex-wrap gap-2">
            {(["numbers", "botanicals", "cities", "custom"] as const).map(mode => <button key={mode} type="button"
              aria-pressed={renameTheme === mode} onClick={() => setRenameTheme(mode)}
              className={`rounded-full border px-3 py-2 text-xs font-semibold ${renameTheme === mode ? "bg-stone-900 text-white" : "border-stone-300 bg-white"}`}>
              {copy.label(mode[0].toUpperCase() + mode.slice(1))}</button>)}
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={renameSkipHead}
            onChange={e => setRenameSkipHead(e.target.checked)} />{copy.t("Keep Head / Sweetheart table names")}</label>
          {renameTheme === "custom" && <textarea rows={4} aria-label={copy.t("Custom table names")} value={renameCustomText}
            onChange={e => setRenameCustomText(e.target.value)} placeholder={copy.t("One table name per line (e.g. Paris, Kyoto, Florence)")}
            className="w-full rounded-xl border border-stone-300 bg-white p-3 text-sm placeholder:text-stone-600" />}
          <div className="max-h-40 overflow-y-auto rounded-xl border border-stone-200 bg-white p-3 text-sm" aria-label={copy.t("Before and after table names")}>
            {renamePreview.tables.map((t, i) => <div key={t.id} className="grid grid-cols-[1fr_auto_1fr] gap-3 py-1">
              <span className="break-words">{activePlan.tables[i].name}</span><span>→</span><span className="break-words">{t.name}</span>
            </div>)}
          </div>
          {renamePreview.duplicateNames.length > 0 && <p role="alert" className="text-sm text-amber-900">{copy.t("Duplicate names detected:")} {renamePreview.duplicateNames.join(", ")}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRenameTablesOpen(false)} className="rounded-xl border border-stone-300 px-4 py-2 text-sm">{copy.t("Cancel")}</button>
            <button type="button" disabled={editingLocked || renamePreview.renamedCount === 0 || renamePreview.duplicateNames.length > 0}
              className="rounded-xl bg-stone-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
              onClick={() => {
                if (commitPlan(prev => ({ ...prev, tables: renamePreview.tables }), { actionTag: "rename_tables" })) {
                  setRenameTablesOpen(false);
                  showToast(copy.format("Renamed {0} tables.", renamePreview.renamedCount));
                }
              }}>{copy.t("Apply Names")}</button>
          </div>
        </div>
      </div>}
      {bulkOpen && !csvPreviewState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-paste-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBulkOpen(false);
          }}
        >
          <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 id="bulk-paste-title" className="font-serif text-lg font-bold text-stone-900">
                {copy.t("Import Guests (CSV or Bulk Paste)")}
              </h2>
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
                aria-label={copy.t("Close bulk paste dialog")}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Direct The Knot / Zola CSV Drop Bar */}
            <div className="mt-3 flex flex-col items-start justify-between gap-2 rounded-xl border border-[#3d5a4c]/25 bg-[#f0f5f2] p-3 sm:flex-row sm:items-center">
              <div>
                <p className="text-xs font-semibold text-[#233d32]">
                  {copy.t("Have a guest list from The Knot, Zola, or WithJoy?")}
                </p>
                <p className="text-[11px] text-stone-600">
                  {copy.t("Upload the exported CSV to auto-combine names, keep households together, and skip declined RSVPs.")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                className="shrink-0 rounded-lg bg-[#3d5a4c] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f473c]"
              >
                {copy.t("Upload .CSV")}
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-stone-600">
              {copy.t("Or paste lines directly using")}{" "}
              <code className="rounded bg-stone-100 px-1 py-0.5 text-[11px]">
                {copy.t("Name, Group, Entree/Allergy, Household")}
              </code>
              {copy.t(". Choose whether to replace existing guests below.")}
            </p>

            <div className="mt-2.5">
              <label className="text-xs font-medium text-stone-700">
                {copy.t("Default group when not specified")}
                <input
                  type="text"
                  value={bulkDefaultGroup}
                  onChange={(e) => setBulkDefaultGroup(e.target.value)}
                  data-clarity-mask="true"
                  className="placeholder:text-stone-600 mt-1 w-full rounded-lg border border-stone-300 px-3 py-1.5 text-xs text-stone-900"
                />
              </label>
            </div>

            <textarea
              rows={7}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              data-clarity-mask="true"
              placeholder={
                copy.t("\"Smith, John\", Bride Family, Beef, Smith Couple\nJane Smith, Bride Family, Vegan, Smith Couple\nAlex Rivera, College Friends, Gluten-Free\nSamira Haddad")
              }
              className="mt-3 w-full rounded-xl border border-stone-300 bg-[#faf8f4] p-3 text-xs text-stone-900 focus:border-stone-500 focus:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3d5a4c] focus-visible:ring-inset"
            />
            {/[,;\t]/.test(bulkText) && (
              <button className={studioButton} onClick={() =>
                openPreview(bulkText, "paste", planRevisionRef.current, ++importSeqRef.current)}>{copy.t("Map Columns…")}</button>
            )}
            <label className="mt-2 flex items-center gap-2 text-xs font-medium">
              <input type="checkbox" checked={bulkReplace} onChange={(e) => setBulkReplace(e.target.checked)} />
              {copy.t("Replace existing guests")}
            </label>
            <div className="mt-3 flex items-center justify-between">
              <span className="text-xs text-stone-600">
                {copy.t("Detected")} <strong>{bulkParsedPreview.length}</strong>{" "}
                {locale === "zh" ? "位宾客" : bulkParsedPreview.length === 1 ? "guest" : copy.t("guests")}
              </span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setBulkOpen(false)}
                  className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-semibold text-stone-700"
                >
                  {copy.t("Cancel")}
                </button>
                <button
                  type="button"
                  disabled={bulkParsedPreview.length === 0}
                  onClick={handleImportBulkGuests}
                  className="rounded-lg bg-stone-900 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                >
                  {copy.t("Add")} {bulkParsedPreview.length} {copy.t("Guests")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {csvPreviewState && previewSummary && (
        <ImportPreview preview={csvPreviewState} summary={previewSummary} update={setCsvPreviewState}
          close={() => setCsvPreviewState(null)} submit={() => confirmImport(csvPreviewState)} />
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
                {copy.t("Edit Guest Details")}
              </h2>
              <button
                type="button"
                onClick={() => editGuest(null)}
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
                aria-label={copy.t("Close guest editor")}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <label className="block text-xs font-semibold text-stone-700">
                {copy.t("Full name")}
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
                  className="placeholder:text-stone-600 mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs text-stone-900"
                />
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="block text-xs font-semibold text-stone-700">
                  {copy.t("Group / Circle")}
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
                    className="placeholder:text-stone-600 mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs text-stone-900"
                  />
                </label>

                <label className="block text-xs font-semibold text-stone-700">
                  {copy.t("Household / Couple (+1)")}
                  <input
                    type="text"
                    value={editingGuest.household}
                    placeholder={copy.t("e.g. O'Connor Family")}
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
                    className="placeholder:text-stone-600 mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs text-stone-900"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="block text-xs font-semibold text-stone-700">
                  {copy.t("Entrée / Meal Choice")}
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
                        {copy.label(ENTREE_LABELS[eKey].label)}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex items-end">
                  <label className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-stone-300 bg-[#faf8f4] px-3 py-2 text-xs font-semibold text-stone-800">
                    <span className="flex items-center gap-1.5">
                      <Lock className="h-3.5 w-3.5 text-stone-600" />
                      {copy.t("Pin / Lock Seat")}
                    </span>
                    <input
                      type="checkbox"
                      disabled={!editingGuest.tableId}
                      checked={editingGuest.locked}
                      onChange={() => toggleGuestLock(editingGuest.id)}
                      className="placeholder:text-stone-600 h-4 w-4 accent-stone-900"
                    />
                  </label>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-stone-700">
                  {copy.t("Allergies & Venue Accommodations")}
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
                        {copy.label(meta.label)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="block text-xs font-semibold text-stone-700">
                {copy.t("Notes (e.g. severe shellfish allergy, front row 504, VIP toast)")}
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
                  className="placeholder:text-stone-600 mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs text-stone-900"
                />
              </label>

              <div>
                <p className="text-xs font-semibold text-stone-700">
                  {copy.t("Keep apart from (flags conflict if at the same table)")}
                </p>
                <input type="search" aria-label={copy.t("Search keep-apart guests")} placeholder={copy.t("Search guests…")}
                  className="placeholder:text-stone-600 mt-2 w-full rounded-lg border border-stone-200 px-2 py-1.5 text-xs"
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
                            <span className="text-stone-600">({other.group})</span>
                          </span>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleAvoid(editingGuest.id, other.id)}
                            className="placeholder:text-stone-600 h-3.5 w-3.5 accent-amber-600"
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
                {copy.t("Done")}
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
                {copy.t("Cancel")}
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
        workspaceEpoch={workspaceEpoch}
        floorplanOverlay={floorplanOverlay?.visible ? { image: floorplanOverlay.image, width: floorplanOverlay.naturalWidth, height: floorplanOverlay.naturalHeight, opacity: floorplanOverlay.opacity } : null}
        sharedPlan={sharedPreview}
        initialExportOptions={initialExportOptions}
        open={exportOpen}
        finderTab={finderTab}
        onTabChange={setFinderTab}
        editingLocked={editingLocked}
        isSampleMode={isSampleMode}
        onAutoSeat={handleAutoSeatUnseated}
        onAutoFix={autoFix}
        onClose={handleCloseExportStudio}
        plan={activePlan}
      />
    </div>
  );
}

function ImportPreview({ preview, summary, update, close, submit }: {
  preview: CsvPreview;
  summary: ReturnType<typeof summarizeImport>;
  update: (next: CsvPreview) => void;
  close: () => void;
  submit: () => void;
}) {
  const copy = getPlannerCopy(useLocale());
  const { headers, rows, detectedSource } = preview.inspection;
  const start = preview.hasHeader ? 1 : 0;
  const changeRole = (index: number, role: CsvColumnRole) => {
    const columnRoles = [...preview.columnRoles];
    const autoExtraRoles = { ...preview.autoExtraRoles };
    columnRoles[index] = role;
    delete autoExtraRoles[index];
    update({ ...preview, columnRoles, autoExtraRoles, userEditedRoles: true });
  };
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="mapping-title" data-clarity-mask="true"
      className="fixed inset-0 z-50 grid place-items-center bg-stone-950/55 p-3"
      onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="max-h-[92dvh] w-full max-w-4xl min-w-0 space-y-4 overflow-auto rounded-2xl bg-white p-5 text-sm shadow-xl">
        <div className="flex justify-between">
          <h2 id="mapping-title" className="font-serif text-xl font-bold">{copy.t("CSV / Sheets Import Preview")}</h2>
          <button aria-label={copy.t("Close preview")} onClick={close}><X size={18} /></button>
        </div>
        <label><input type="checkbox" checked={preview.hasHeader}
          onChange={e => update({ ...preview, hasHeader: e.target.checked })} /> {copy.t("First row contains headers")}</label>
        {detectedSource !== "generic" && <span> · {detectedSource === "zola" ? "Zola" : "The Knot"}</span>}
        {!preview.hasHeader && !preview.userEditedRoles && <p>{copy.t("Using the original line parser until you change a mapping.")}</p>}
        {headers.length > MAX_PREVIEW_COLUMNS && <p className="rounded bg-amber-50 p-2 text-amber-900">
          {copy.t("Showing first 60 of")} {headers.length} {copy.t("columns. Hidden columns keep their auto-detected safety/allergy mappings.")}
        </p>}
        <div className="flex overflow-x-auto rounded-lg border border-stone-200 text-xs">
          {headers.slice(0, MAX_PREVIEW_COLUMNS).map((header, i) => (
            <div key={i} className="w-44 shrink-0 space-y-2 border-r border-stone-200 p-2">
              <strong className="block truncate" title={header}>{preview.hasHeader ? rows[0]?.[i] || header : copy.format("Column {0}", i + 1)}</strong>
              <select aria-label={copy.format("Column {0} mapping", i + 1)} className="w-full rounded border p-1"
                value={preview.columnRoles[i]} onChange={e => changeRole(i, e.target.value as CsvColumnRole)}>
                {Object.entries(columnLabels).map(([key, label]) => <option key={key} value={key}>{copy.label(label)}</option>)}
              </select>
              {preview.autoExtraRoles[i]?.map(role => <span key={role}> + {copy.label(columnLabels[role])}</span>)}
              {rows.slice(start, start + 4).map((row, n) => <p key={n} title={row[i]} className="truncate">{row[i] || "—"}</p>)}
            </div>
          ))}
        </div>
        <p role="status" className="rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-stone-700">
          {summary.guests.length} {copy.t("attending ·")} {summary.effectiveIncomingCount} {copy.t("will import (400 cap) ·")} {summary.skippedDeclined} {copy.t("declined skipped ·")} {summary.householdCount} {copy.t("households ·")} {summary.skippedNoName} {copy.t("missing names")}
        </p>
        {summary.truncatedNotesCount > 0 && <p className="text-amber-800">{copy.t("Notes or allergies exceed 240 characters for")} {summary.truncatedNotesCount} {copy.t("guests. Review truncated entries.")}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <label><input type="checkbox" checked={preview.replaceExisting}
            onChange={e => update({ ...preview, replaceExisting: e.target.checked })} /> {copy.t("Replace existing guests")}</label>
          <label><input type="checkbox" checked={preview.autoAddTables}
            onChange={e => update({ ...preview, autoAddTables: e.target.checked })} /> {copy.t("Auto-add tables")}</label>
          <label className="flex items-center gap-2">{copy.t("Seats per table")} <select value={preview.seatsPerTable}
            className="rounded-lg border border-stone-300 px-3 py-2 text-stone-700"
            onChange={e => update({ ...preview, seatsPerTable: Number(e.target.value) })}>
            {Array.from({ length: 23 }, (_, i) => <option key={i}>{i + 2}</option>)}
          </select></label>
          <label className="flex items-center gap-2">{copy.t("Default group")}
            <input className="placeholder:text-stone-600 w-32 rounded-lg border border-stone-300 px-3 py-2 text-stone-700"
              value={preview.defaultGroup} maxLength={40}
              onChange={e => update({ ...preview, defaultGroup: e.target.value })} />
          </label>
        </div>
        <p>{preview.autoAddTables ? copy.t("Adding") : copy.t("Available to add")} {summary.addedTableCount} {copy.t("tables (")}{summary.addedSeatCount} {copy.t("seats)")}
          {" · "}{summary.remainingSeatShortfall + (preview.autoAddTables ? 0 : summary.addedSeatCount)} {copy.t("seats short")}</p>
        <div className="flex justify-end gap-3">
          <button className="rounded-lg border border-stone-300 px-3 py-2 font-medium text-stone-700 hover:bg-stone-50"
            onClick={close}>{copy.t("Cancel")}</button>
          <button className="rounded-lg bg-[#315142] px-4 py-2 font-semibold text-white disabled:opacity-40"
            disabled={!summary.effectiveIncomingCount} onClick={submit}>{copy.t("Import")} {summary.effectiveIncomingCount} {copy.t("Guests")}</button>
        </div>
      </div>
    </div>
  );
}
