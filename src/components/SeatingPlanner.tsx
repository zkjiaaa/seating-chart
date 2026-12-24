"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { consumePendingReturn, peekPendingReturn, type ExportOptions } from "@/lib/auth-client";
import { useAuth } from "./AuthProvider";
import ExportStudioModal from "@/components/ExportStudioModal";
import { trackEvent } from "@/lib/analytics";
import { getPresetById, SEATING_PRESETS } from "@/lib/presets";
import {
  autoArrangeTables,
  autoSeatUnseated,
  buildSeatSlotMap,
  computeEntreeSummary,
  computeSeatDotPositions,
  computeSpecialNeedsSummary,
  decodePlanFromShareToken,
  encodePlanToShareToken,
  findFirstOpenSeatIndex,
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

export default function SeatingPlanner({ defaultPreset }: SeatingPlannerProps) {
  const [plan, setPlan] = useState<SeatingPlan>(() => getPresetById(defaultPreset).build());
  const { sharedPlanRef, checkoutBusy, hasPro } = useAuth();
  const [hydrated, setHydrated] = useState(false);
  const [hasUserEdits, setHasUserEdits] = useState(false);
  const [sharedPreview, setSharedPreview] = useState<SeatingPlan | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);

  const activePlan = sharedPreview ?? plan;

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
  const [initialExportOptions, setInitialExportOptions] = useState<ExportOptions>();
  const [exportOpen, setExportOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [draggedGuestId, setDraggedGuestId] = useState<string | null>(null);
  const [dropTargetTableId, setDropTargetTableId] = useState<string | null>(null);
  const [capacityDraft, setCapacityDraft] = useState<string | null>(null);
  const [roomWidthDraft, setRoomWidthDraft] = useState<string | null>(null);
  const [roomDepthDraft, setRoomDepthDraft] = useState<string | null>(null);
  const [isDraggingItem, setIsDraggingItem] = useState(false);

  const roomRef = useRef<HTMLDivElement | null>(null);
  const dragTableRef = useRef<{
    tableId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const dragLandmarkRef = useRef<{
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
    planRef.current = plan;
  }, [plan]);
  useEffect(() => {
    sharedPreviewRef.current = sharedPreview;
    sharedPlanRef.current = sharedPreview;
    return () => { sharedPlanRef.current = null; };
  }, [sharedPreview, sharedPlanRef]);
  useEffect(() => {
    hasUserEditsRef.current = hasUserEdits;
  }, [hasUserEdits]);
  useEffect(() => {
    activePlanRef.current = activePlan;
  }, [activePlan]);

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

  // Hydrate from localStorage + inspect #plan= share hash WITHOUT overwriting local draft
  useEffect(() => {
    let cancelled = false;
    const readShareHash = () => {
      try {
        const hash = window.location.hash;
        if (!hash.startsWith("#plan=")) {
          // Leaving (or never having) a share link must actually exit the preview
          if (sharedPreviewRef.current) {
            invalidateActivePlan();
            setSharedPreview(null);
            setSelectedTableId(planRef.current.tables[0]?.id ?? null);
            showToast("Share link closed — back to your local draft.");
          }
          return;
        }
        const token = hash.slice("#plan=".length);
        const decoded = token ? decodePlanFromShareToken(token) : null;
        if (decoded) {
          // Entering OR switching a share preview changes the active plan:
          // invalidate every in-flight import bound to the previous identity.
          invalidateActivePlan();
          setSharedPreview(decoded);
          setSelectedTableId(decoded.tables[0]?.id ?? null);
          return;
        }
        if (sharedPreviewRef.current) {
          invalidateActivePlan();
          setSharedPreview(null);
          setSelectedTableId(planRef.current.tables[0]?.id ?? null);
        }
        showToast("That shared link is incomplete or invalid. Showing your local draft.");
      } catch {
        showToast("Could not read shared link. Showing your local draft.");
      }
    };

    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      try {
        const saved = window.localStorage.getItem(getStorageKey(defaultPreset));
        if (saved) {
          const parsed = validateImportedPlan(JSON.parse(saved));
          if (parsed) {
            setPlan(parsed);
            setSelectedTableId(parsed.tables[0]?.id ?? null);
            setHasUserEdits(true);
          }
        }
      } catch {
        // Ignore corrupt localStorage entries
      }

      const pending = peekPendingReturn();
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
        invalidateActivePlan();
        setSharedPreview(restored);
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
  }, [defaultPreset]);

  useEffect(() => {
    if (!hydrated || checkoutBusy) return;
    const pending = peekPendingReturn();
    if (!pending || pending.pathname !== window.location.pathname ||
        pending.autoCheckout || pending.pendingCheckoutId) return;
    consumePendingReturn();
    if (pending.reopenExport) {
      const timer = window.setTimeout(() => {
        setInitialExportOptions(pending.exportOptions);
        setExportOpen(true);
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [hydrated, checkoutBusy, hasPro]);

  // Escape-key close for local modals
  useEffect(() => {
    if (!bulkOpen && !editingGuestId && !confirmState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (confirmState) {
        setConfirmState(null);
      } else if (editingGuestId) {
        setEditingGuestId(null);
      } else if (bulkOpen) {
        setBulkOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bulkOpen, editingGuestId, confirmState]);

  // Persist local draft ONLY after real user edits, outside shared preview, and
  // not mid-drag. Storage failures surface as a persistent warning instead of
  // silently pretending the draft was saved.
  useEffect(() => {
    if (!hydrated || sharedPreview || !hasUserEdits || isDraggingItem) return;
    try {
      window.localStorage.setItem(getStorageKey(defaultPreset), JSON.stringify(plan));
      if (storageWarning) {
        window.setTimeout(() => setStorageWarning(false), 0);
      }
    } catch {
      if (!storageWarning) {
        window.setTimeout(() => setStorageWarning(true), 0);
      }
    }
  }, [plan, hydrated, sharedPreview, hasUserEdits, isDraggingItem, defaultPreset, storageWarning]);

  // Extended virtual canvas height (60-table layouts grow past the default room)
  const canvasH = useMemo(
    () => getPlanCanvasHeight(activePlan.tables, activePlan.landmarks),
    [activePlan.tables, activePlan.landmarks]
  );

  const updatePlan = (updater: (prev: SeatingPlan) => SeatingPlan, actionTag?: string) => {
    if (sharedPreview) {
      setSharedPreview((prev) =>
        prev ? { ...updater(prev), updatedAt: new Date().toISOString() } : prev
      );
      return;
    }
    setPlan((prev) => ({ ...updater(prev), updatedAt: new Date().toISOString() }));
    setHasUserEdits(true);
    if (actionTag) {
      trackEvent("planner_action", { action_type: actionTag, preset_id: activePlan.presetId });
    }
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

  const selectedTable = useMemo(
    () => activePlan.tables.find((t) => t.id === selectedTableId) ?? activePlan.tables[0] ?? null,
    [activePlan.tables, selectedTableId]
  );

  const selectedLandmark = useMemo(
    () => activePlan.landmarks.find((l) => l.id === selectedLandmarkId) ?? null,
    [activePlan.landmarks, selectedLandmarkId]
  );

  const editingGuest = useMemo(
    () => activePlan.guests.find((g) => g.id === editingGuestId) ?? null,
    [activePlan.guests, editingGuestId]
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
    updatePlan((prev) => ({ ...prev, guests: [guest, ...prev.guests] }), "add_guest");
    setNewGuestName("");
    setNewGuestEntree("standard");
    showToast(`Added ${guest.name}`);
  };

  const handleImportBulkGuests = () => {
    if (bulkParsedPreview.length === 0) return;
    const roomLeft = Math.max(0, 400 - activePlan.guests.length);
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
    updatePlan((prev) => ({ ...prev, guests: [...toAdd, ...prev.guests] }), "bulk_paste");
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
    if (!file) return;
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
      const roomLeft = Math.max(0, 400 - currentPlan.guests.length);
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
      updatePlan((prev) => ({ ...prev, guests: [...toAdd, ...prev.guests] }), "import_rsvp_csv");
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

  const assignGuestToTable = (guestId: string, tableId: string | null) => {
    if (!tableId) {
      updatePlan(
        (prev) => ({
          ...prev,
          guests: prev.guests.map((g) =>
            g.id === guestId ? { ...g, tableId: null, seatIndex: null, locked: false } : g
          ),
        }),
        "unseat_guest"
      );
      return;
    }
    const targetTable = tableMap.get(tableId);
    if (!targetTable) return;

    const currentGuest = activePlan.guests.find((g) => g.id === guestId);
    if (currentGuest?.tableId === tableId) return;

    const seatedCountAtTarget = activePlan.guests.filter((g) => g.tableId === tableId).length;
    const openSeat =
      seatedCountAtTarget >= targetTable.capacity
        ? null
        : findFirstOpenSeatIndex(activePlan.guests, targetTable);
    if (openSeat === null) {
      showToast(`${targetTable.name} is full (${seatedCountAtTarget}/${targetTable.capacity}).`);
      return;
    }

    updatePlan(
      (prev) => ({
        ...prev,
        guests: prev.guests.map((g) =>
          g.id === guestId ? { ...g, tableId, seatIndex: openSeat } : g
        ),
      }),
      "assign_guest"
    );
  };

  const toggleGuestLock = (guestId: string) => {
    updatePlan(
      (prev) => ({
        ...prev,
        guests: prev.guests.map((g) =>
          g.id === guestId && g.tableId ? { ...g, locked: !g.locked } : g
        ),
      }),
      "toggle_lock"
    );
  };

  const toggleGuestNeed = (guestId: string, need: SpecialNeedTag) => {
    updatePlan((prev) => ({
      ...prev,
      guests: prev.guests.map((g) => {
        if (g.id !== guestId) return g;
        const exists = g.needs.includes(need);
        return {
          ...g,
          needs: exists ? g.needs.filter((n) => n !== need) : [...g.needs, need],
        };
      }),
    }));
  };

  const handleDeleteGuest = (guestId: string) => {
    const removed = activePlan.guests.find((g) => g.id === guestId);
    if (!removed) return;
    // Snapshot ONLY the deleted guest and the peers that referenced them, so
    // Undo restores onto the CURRENT plan and never rolls back later edits.
    const peerIdsAtDelete = activePlan.guests
      .filter((g) => g.avoidIds.includes(guestId))
      .map((g) => g.id);

    updatePlan(
      (prev) => ({
        ...prev,
        guests: prev.guests
          .filter((g) => g.id !== guestId)
          .map((g) => ({
            ...g,
            avoidIds: g.avoidIds.filter((id) => id !== guestId),
          })),
      }),
      "delete_guest"
    );
    if (editingGuestId === guestId) setEditingGuestId(null);
    showToast(`Removed ${removed.name}`, {
      label: "Undo",
      action: () => {
        let restoreNote = "";
        updatePlan(
          (prev) => {
            if (prev.guests.some((g) => g.id === guestId)) {
              return prev; // already restored (double click guard)
            }
            let restored: Guest = { ...removed };
            const tableStillExists =
              removed.tableId && prev.tables.some((t) => t.id === removed.tableId);
            if (tableStillExists) {
              const table = prev.tables.find((t) => t.id === removed.tableId)!;
              const seatStillFree =
                removed.seatIndex !== null &&
                removed.seatIndex >= 0 &&
                removed.seatIndex < table.capacity &&
                !prev.guests.some(
                  (g) => g.tableId === removed.tableId && g.seatIndex === removed.seatIndex
                ) &&
                prev.guests.filter((g) => g.tableId === removed.tableId).length < table.capacity;
              if (!seatStillFree) {
                restored = { ...restored, tableId: null, seatIndex: null, locked: false };
                restoreNote = " The original seat was taken — restored as unseated.";
              }
            } else if (removed.tableId) {
              restored = { ...restored, tableId: null, seatIndex: null, locked: false };
              restoreNote = " The original table no longer exists — restored as unseated.";
            }
            // Restore keep-apart links only for peers that still exist
            const stillPeers = new Set(
              peerIdsAtDelete.filter((id) => prev.guests.some((g) => g.id === id))
            );
            return {
              ...prev,
              guests: [
                ...prev.guests.map((g) =>
                  stillPeers.has(g.id)
                    ? { ...g, avoidIds: Array.from(new Set([...g.avoidIds, guestId])) }
                    : g
                ),
                restored,
              ],
            };
          },
          "undo_delete_guest"
        );
        setToast(null);
        if (restoreNote) {
          showToast(`Restored ${removed.name}.${restoreNote}`);
        }
      },
    });
  };

  const handleToggleAvoid = (guestId: string, otherId: string) => {
    updatePlan((prev) => {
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
    }, "update_conflict_rule");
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
    updatePlan((prev) => ({ ...prev, tables: [...prev.tables, newTable] }), "add_table");
    setSelectedTableId(newTable.id);
    setSelectedLandmarkId(null);
    setCapacityDraft(null);
    showToast(`Added ${newTable.name}`);
  };

  const handleUpdateTable = (tableId: string, patch: Partial<SeatingTable>) => {
    updatePlan((prev) => {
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
    }, "edit_table");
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
      updatePlan(
        (prev) => ({
          ...prev,
          tables: prev.tables.filter((t) => t.id !== tableId),
          guests: prev.guests.map((g) =>
            g.tableId === tableId ? { ...g, tableId: null, seatIndex: null, locked: false } : g
          ),
        }),
        "delete_table"
      );
      const remaining = activePlan.tables.filter((t) => t.id !== tableId);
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
    updatePlan((prev) => ({ ...prev, landmarks: [...prev.landmarks, lm] }), "add_landmark");
    setSelectedLandmarkId(lm.id);
    showToast(`Added ${lm.label}. Drag it anywhere on the floor plan.`);
  };

  const handleUpdateLandmark = (landmarkId: string, patch: Partial<RoomLandmark>) => {
    updatePlan((prev) => ({
      ...prev,
      landmarks: prev.landmarks.map((l) => (l.id === landmarkId ? { ...l, ...patch } : l)),
    }));
  };

  const handleDeleteLandmark = (landmarkId: string) => {
    updatePlan(
      (prev) => ({
        ...prev,
        landmarks: prev.landmarks.filter((l) => l.id !== landmarkId),
      }),
      "delete_landmark"
    );
    if (selectedLandmarkId === landmarkId) setSelectedLandmarkId(null);
  };

  // Smart household-aware non-destructive Auto-Seat
  const handleAutoSeatUnseated = () => {
    const {
      guests: nextGuests,
      placedCount,
      unplacedCount,
      splitCount,
    } = autoSeatUnseated(activePlan.guests, activePlan.tables);
    if (placedCount === 0) {
      showToast(
        unplacedCount === 0
          ? "Every guest is already seated."
          : "No conflict-free open seats left that fit remaining households. Add a table or raise capacity."
      );
      return;
    }
    updatePlan((prev) => ({ ...prev, guests: nextGuests }), "auto_seat");
    const extras: string[] = [];
    if (unplacedCount > 0) extras.push(`${unplacedCount} still unseated`);
    if (splitCount > 0) extras.push(`${splitCount} split household(s) — review banner`);
    showToast(
      `Seated ${placedCount} ${placedCount === 1 ? "guest" : "guests"}.${
        extras.length ? ` ${extras.join(" · ")}.` : ""
      }`
    );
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
        const result = shuffleAllSeats(activePlan.guests, activePlan.tables);
        updatePlan((prev) => ({ ...prev, guests: result.guests }), "shuffle_seats");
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
      if (sharedPreviewRef.current) {
        // SHARED PREVIEW stays fully isolated: only its tables + landmarks are
        // swapped, the previewed guest list is kept (seated guests whose old
        // table vanished return to the Unseated list), and the local draft /
        // localStorage are never touched. The preview stays open until the
        // user explicitly clicks "Use as my draft".
        setSharedPreview((prev) =>
          prev
            ? {
                ...prev,
                presetId,
                tables: built.tables,
                landmarks: built.landmarks,
                guests: prev.guests.map((g) => {
                  const target = g.tableId
                    ? built.tables.find((t) => t.id === g.tableId)
                    : undefined;
                  if (
                    target &&
                    g.seatIndex !== null &&
                    g.seatIndex >= 0 &&
                    g.seatIndex < target.capacity
                  ) {
                    return g;
                  }
                  if (target) {
                    return { ...g, seatIndex: null, locked: false };
                  }
                  return { ...g, tableId: null, seatIndex: null, locked: false };
                }),
                updatedAt: new Date().toISOString(),
              }
            : prev
        );
        setSelectedTableId(built.tables[0]?.id ?? null);
        clearTransientUi();
        showToast(
          `Applied "${preset.name}" table layout to the shared preview — its guest list was kept. Use "Use as my draft" to save it locally.`
        );
        return;
      }
      // Local draft: keep every guest, group, household, and Keep-Apart rule;
      // only the tables + landmarks change. Guests whose old table no longer
      // exists return to the Unseated list (never deleted).
      setPlan((prev) => ({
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
      setHasUserEdits(true);
      showToast(
        `Applied "${preset.name}" table layout — your guests, groups, and Keep-Apart rules were kept. Run Auto-Seat to place everyone.`
      );
    };

    const applyFullSample = () => {
      const built = preset.build();
      invalidateActivePlan();
      setSharedPreview(null);
      setPlan(built);
      setSelectedTableId(built.tables[0]?.id ?? null);
      clearTransientUi();
      setHasUserEdits(false);
      try {
        window.localStorage.removeItem(getStorageKey(defaultPreset));
      } catch {
        // ignore
      }
      if (window.location.hash.startsWith("#plan=")) {
        window.history.replaceState(null, "", window.location.pathname);
      }
      showToast(`Loaded "${preset.name}" layout.`);
    };

    if (hasUserEdits || sharedPreview) {
      setConfirmState({
        title: `Switch to "${preset.name}"?`,
        body: sharedPreview
          ? "Applying the layout keeps the previewed guest list inside the shared preview; your own local draft stays untouched. Loading the full sample replaces everything."
          : "Choose how to apply this preset. Your current tables and guest list are replaced either way — download a JSON backup first if you want to keep them.",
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
      body: "This restores the starter template for this page and clears your current local draft.",
      confirmLabel: "Reset chart",
      onConfirm: () => {
        const built = getPresetById(defaultPreset).build();
        invalidateActivePlan();
        setSharedPreview(null);
        setPlan(built);
        setSelectedTableId(built.tables[0]?.id ?? null);
        setSelectedLandmarkId(null);
        setCapacityDraft(null);
        setRoomWidthDraft(null);
        setRoomDepthDraft(null);
        setHasUserEdits(false);
        try {
          window.localStorage.removeItem(getStorageKey(defaultPreset));
        } catch {
          // ignore
        }
        if (window.location.hash.startsWith("#plan=")) {
          window.history.replaceState(null, "", window.location.pathname);
        }
        setConfirmState(null);
        showToast("Restored starter template.");
      },
    });
  };

  // JSON Backup / Restore
  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(activePlan, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activePlan.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "seating-chart"}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast("Saved JSON backup to your device.");
  };

  const handleUploadJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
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
      if (planRevisionRef.current !== revision || importSeqRef.current !== seq) return;
      try {
        const parsed = validateImportedPlan(JSON.parse(String(reader.result || "")));
        if (!parsed) {
          showToast("That file does not look like a valid Seating Chart JSON backup.");
          return;
        }
        const apply = () => {
          invalidateActivePlan();
          setSharedPreview(null);
          setPlan(parsed);
          setSelectedTableId(parsed.tables[0]?.id ?? null);
          setSelectedLandmarkId(null);
          setCapacityDraft(null);
          setRoomWidthDraft(null);
          setRoomDepthDraft(null);
          setHasUserEdits(true);
          if (window.location.hash.startsWith("#plan=")) {
            window.history.replaceState(null, "", window.location.pathname);
          }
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

  // Floorplan pointer drag handlers for tables
  const handleTablePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    table: SeatingTable
  ) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragTableRef.current = {
      tableId: table.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: table.x,
      origY: table.y,
      moved: false,
    };
    setIsDraggingItem(true);
    setSelectedTableId(table.id);
    setSelectedLandmarkId(null);
    setCapacityDraft(null);
  };

  const handleTablePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragTableRef.current;
    const room = roomRef.current;
    if (!drag || !room) return;
    const rect = room.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dx = ((e.clientX - drag.startClientX) / rect.width) * ROOM_WIDTH;
    const dy = ((e.clientY - drag.startClientY) / rect.height) * canvasH;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;

    const nextX = Math.max(85, Math.min(ROOM_WIDTH - 85, Math.round(drag.origX + dx)));
    const nextY = Math.max(80, Math.min(canvasH - 80, Math.round(drag.origY + dy)));

    if (sharedPreview) {
      setSharedPreview((prev) =>
        prev
          ? {
              ...prev,
              tables: prev.tables.map((t) =>
                t.id === drag.tableId ? { ...t, x: nextX, y: nextY } : t
              ),
            }
          : prev
      );
    } else {
      setPlan((prev) => ({
        ...prev,
        tables: prev.tables.map((t) =>
          t.id === drag.tableId ? { ...t, x: nextX, y: nextY } : t
        ),
      }));
    }
  };

  const handleTablePointerUp = () => {
    if (dragTableRef.current?.moved && !sharedPreview) {
      setHasUserEdits(true);
    }
    dragTableRef.current = null;
    setIsDraggingItem(false);
  };

  // Floorplan pointer drag handlers for landmarks
  const handleLandmarkPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    lm: RoomLandmark
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragLandmarkRef.current = {
      landmarkId: lm.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: lm.x,
      origY: lm.y,
      moved: false,
    };
    setIsDraggingItem(true);
    setSelectedLandmarkId(lm.id);
  };

  const handleLandmarkPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragLandmarkRef.current;
    const room = roomRef.current;
    if (!drag || !room) return;
    const rect = room.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dx = ((e.clientX - drag.startClientX) / rect.width) * ROOM_WIDTH;
    const dy = ((e.clientY - drag.startClientY) / rect.height) * canvasH;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;

    const currentLm = activePlan.landmarks.find((l) => l.id === drag.landmarkId);
    const maxX = ROOM_WIDTH - (currentLm?.width ?? 140) - 16;
    const maxY = canvasH - (currentLm?.height ?? 44) - 16;
    const nextX = Math.max(16, Math.min(maxX, Math.round(drag.origX + dx)));
    const nextY = Math.max(16, Math.min(maxY, Math.round(drag.origY + dy)));

    if (sharedPreview) {
      setSharedPreview((prev) =>
        prev
          ? {
              ...prev,
              landmarks: prev.landmarks.map((l) =>
                l.id === drag.landmarkId ? { ...l, x: nextX, y: nextY } : l
              ),
            }
          : prev
      );
    } else {
      setPlan((prev) => ({
        ...prev,
        landmarks: prev.landmarks.map((l) =>
          l.id === drag.landmarkId ? { ...l, x: nextX, y: nextY } : l
        ),
      }));
    }
  };

  const handleLandmarkPointerUp = () => {
    if (dragLandmarkRef.current?.moved && !sharedPreview) {
      setHasUserEdits(true);
    }
    dragLandmarkRef.current = null;
    setIsDraggingItem(false);
  };

  return (
    <div className="mx-auto max-w-7xl px-3 sm:px-6">
      {/* Shared Link Isolation Banner */}
      {sharedPreview && (
        <div className="mb-4 flex flex-col items-start justify-between gap-3 rounded-2xl border border-[#3d5a4c]/30 bg-[#f0f5f2] px-4 py-3 text-sm text-stone-900 sm:flex-row sm:items-center">
          <div>
            <p className="font-semibold text-[#233d32]">
              Viewing a shared seating chart ({sharedPreview.guests.length} guests)
            </p>
            <p className="text-xs text-stone-600">
              Your own saved browser draft is untouched. Save this plan to replace your draft, or return to yours anytime.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                // Persist FIRST — only clear the share hash after the draft is
                // actually saved, so a storage failure never destroys the link.
                try {
                  window.localStorage.setItem(
                    getStorageKey(defaultPreset),
                    JSON.stringify(sharedPreview)
                  );
                } catch {
                  showToast(
                    "Browser storage is full or disabled — the shared link stays open. Download a JSON backup so you don't lose changes."
                  );
                  return;
                }
                invalidateActivePlan();
                setPlan(sharedPreview);
                setSharedPreview(null);
                setHasUserEdits(true);
                window.history.replaceState(null, "", window.location.pathname);
                showToast("Saved shared chart into your local browser draft.");
              }}
              className="rounded-lg bg-[#3d5a4c] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2f473c]"
            >
              Use as my draft
            </button>
            <button
              type="button"
              onClick={() => {
                invalidateActivePlan();
                setSharedPreview(null);
                setSelectedTableId(planRef.current.tables[0]?.id ?? null);
                window.history.replaceState(null, "", window.location.pathname);
                showToast("Returned to your local draft.");
              }}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:bg-stone-50"
            >
              Return to my draft
            </button>
          </div>
        </div>
      )}

      {/* Draft persistence warning (storage full or blocked) */}
      {storageWarning && (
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

      {/* Main Planner Shell (entire workspace is Clarity-masked for guest privacy) */}
      <div
        className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm"
        data-clarity-mask="true"
      >
        {/* Top Event Header & Primary Controls */}
        <div className="border-b border-stone-200 bg-[#faf8f4] px-4 py-3.5 sm:px-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            {/* Editable Event Title & Subtitle */}
            <div className="min-w-0 flex-1 space-y-1">
              <input
                type="text"
                value={activePlan.title}
                onChange={(e) =>
                  updatePlan((prev) => ({ ...prev, title: e.target.value.slice(0, 80) }))
                }
                aria-label="Event title"
                data-clarity-mask="true"
                className="w-full max-w-md rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 font-serif text-lg font-bold text-stone-900 hover:border-stone-300 focus:border-stone-400 focus:bg-white focus:outline-none sm:text-xl"
              />
              <input
                type="text"
                value={activePlan.subtitle}
                onChange={(e) =>
                  updatePlan((prev) => ({ ...prev, subtitle: e.target.value.slice(0, 100) }))
                }
                placeholder="Add date or venue subtitle for your printed poster..."
                aria-label="Event subtitle"
                data-clarity-mask="true"
                className="w-full max-w-md rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-xs text-stone-600 hover:border-stone-300 focus:border-stone-400 focus:bg-white focus:outline-none"
              />
            </div>

            {/* Primary Action Bar */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Switch seating preset"
                value={activePlan.presetId}
                onChange={(e) => requestSwitchPreset(e.target.value as PresetId)}
                className="rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-800 focus:border-stone-500 focus:outline-none"
              >
                {SEATING_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    Preset: {p.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={handleAutoSeatUnseated}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#3d5a4c]/30 bg-[#f0f5f2] px-3 py-2 text-xs font-semibold text-[#233d32] transition-colors hover:bg-[#e2eee7]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Auto-Seat
              </button>

              <button
                type="button"
                onClick={requestShuffleSeats}
                aria-label="Shuffle unlocked seats"
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                title="Rotate unlocked seats while keeping households together"
              >
                <Shuffle className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Shuffle</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadJson}
                aria-label="Save JSON backup"
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                title="Download JSON backup"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Save JSON</span>
              </button>

              <button
                type="button"
                onClick={() => jsonInputRef.current?.click()}
                aria-label="Load JSON backup"
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                title="Import JSON backup"
              >
                <FileUp className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Load</span>
              </button>
              <input
                ref={jsonInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleUploadJson}
                className="hidden"
              />

              <button
                type="button"
                onClick={handleCopyShareLink}
                aria-label="Copy share link"
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50"
                title="Copy read-only share link"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Share</span>
              </button>

              <button
                type="button"
                onClick={requestResetDraft}
                className="inline-flex items-center justify-center rounded-lg border border-stone-300 bg-white p-2 text-stone-600 hover:bg-stone-50 hover:text-stone-900"
                title="Reset chart to starter template"
                aria-label="Reset chart"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>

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
        <div className="grid lg:grid-cols-[360px_1fr]">
          {/* LEFT PANE: Guest Directory */}
          <aside
            className={`flex flex-col border-b border-stone-200 bg-white lg:max-h-[820px] lg:border-r lg:border-b-0 ${
              mobileTab === "guests" ? "block" : "hidden lg:flex"
            }`}
          >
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
                    onClick={() => setBulkOpen(true)}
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
              </div>
            </form>

            {/* Search + Filters */}
            <div className="space-y-2 border-b border-stone-200 px-3.5 py-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-stone-400" />
                <input
                  type="text"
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
              className="flex-1 divide-y divide-stone-100 overflow-y-auto p-2"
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
                  return (
                    <div
                      key={guest.id}
                      draggable
                      onDragStart={() => setDraggedGuestId(guest.id)}
                      onDragEnd={() => {
                        setDraggedGuestId(null);
                        setDropTargetTableId(null);
                      }}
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
                            onClick={() => setEditingGuestId(guest.id)}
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

                      {/* Quick Table Assign Select */}
                      <div className="mt-2">
                        <select
                          aria-label={`Assign table for ${guest.name}`}
                          value={guest.tableId ?? ""}
                          onChange={(e) =>
                            assignGuestToTable(guest.id, e.target.value || null)
                          }
                          className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 focus:border-stone-400 focus:outline-none"
                        >
                          <option value="">Unseated — pick a table</option>
                          {activePlan.tables.map((t) => {
                            const used = activePlan.guests.filter((g) => g.tableId === t.id).length;
                            const isHere = guest.tableId === t.id;
                            const isFull = used >= t.capacity && !isHere;
                            return (
                              <option key={t.id} value={t.id} disabled={isFull}>
                                {t.name} ({used}/{t.capacity}){isFull ? " · Full" : ""}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* RIGHT PANE: Floor Plan & Table/Landmark Inspector */}
          <div
            className={`flex flex-col bg-[#faf8f4]/40 ${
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
                    updatePlan(
                      (prev) => ({ ...prev, tables: autoArrangeTables(prev.tables) }),
                      "auto_arrange"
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
                          updatePlan((prev) => ({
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
                          updatePlan((prev) => ({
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
                      updatePlan((prev) => ({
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
                <div className="max-h-[78vh] overflow-auto rounded-2xl border border-stone-200 bg-white">
                  <div
                    ref={roomRef}
                    data-clarity-mask="true"
                    className="relative min-w-[660px] w-full select-none bg-white"
                    style={{
                      aspectRatio: `${ROOM_WIDTH} / ${canvasH}`,
                      backgroundImage:
                        "radial-gradient(circle, #e7e5e4 1px, transparent 1px)",
                      backgroundSize: "24px 24px",
                    }}
                  >
                    {/* Room dimension watermark pill */}
                    <div className="pointer-events-none absolute right-3 bottom-2.5 rounded-md bg-stone-100/90 px-2 py-0.5 text-[10px] font-semibold text-stone-500">
                      {activePlan.room.width} × {activePlan.room.depth} {activePlan.room.unit}
                    </div>

                    {/* Draggable & Selectable Room Landmarks */}
                    {activePlan.landmarks.map((lm) => {
                      const isLmSelected = selectedLandmarkId === lm.id;
                      return (
                        <div
                          key={lm.id}
                          role="button"
                          tabIndex={0}
                          onPointerDown={(e) => handleLandmarkPointerDown(e, lm)}
                          onPointerMove={handleLandmarkPointerMove}
                          onPointerUp={handleLandmarkPointerUp}
                          onPointerCancel={handleLandmarkPointerUp}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setSelectedLandmarkId(lm.id);
                            }
                          }}
                          style={{
                            left: `${(lm.x / ROOM_WIDTH) * 100}%`,
                            top: `${(lm.y / canvasH) * 100}%`,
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

                      return (
                        <div
                          key={table.id}
                          role="button"
                          tabIndex={0}
                          onPointerDown={(e) => handleTablePointerDown(e, table)}
                          onPointerMove={handleTablePointerMove}
                          onPointerUp={handleTablePointerUp}
                          onPointerCancel={handleTablePointerUp}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setSelectedTableId(table.id);
                              setSelectedLandmarkId(null);
                              setCapacityDraft(null);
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
                          onDrop={(e) => {
                            e.preventDefault();
                            if (draggedGuestId) {
                              assignGuestToTable(draggedGuestId, table.id);
                              setSelectedTableId(table.id);
                              setSelectedLandmarkId(null);
                              setCapacityDraft(null);
                            }
                            setDraggedGuestId(null);
                            setDropTargetTableId(null);
                          }}
                          style={{
                            left: `${(table.x / ROOM_WIDTH) * 100}%`,
                            top: `${(table.y / canvasH) * 100}%`,
                          }}
                          className="absolute -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none active:cursor-grabbing"
                        >
                          {/* Seat Dots Overlay (centered over table body via absolute inset-0) */}
                          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                            {seatDots.map((dot, idx) => {
                              const occupant = seatedSlots[idx];
                              return (
                                <span
                                  key={idx}
                                  style={{
                                    transform: `translate(${dot.x}px, ${dot.y}px)`,
                                    backgroundColor: occupant
                                      ? getGroupColor(occupant.group)
                                      : "#faf8f4",
                                  }}
                                  className={`absolute h-3 w-3 rounded-full border ${
                                    occupant
                                      ? "border-white shadow-xs"
                                      : "border-stone-300"
                                  }`}
                                />
                              );
                            })}
                          </div>

                          {/* Table Surface */}
                          <div
                            className={`relative flex flex-col items-center justify-center border-2 px-1.5 text-center shadow-xs transition-all ${bodyShapeClass} ${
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
                        </div>
                      );
                    })}
                  </div>
                </div>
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
                        setSelectedTableId(table.id);
                        setSelectedLandmarkId(null);
                        setCapacityDraft(null);
                      }}
                      onKeyDown={(e) => {
                        // Only handle keys pressed on the card itself so inner
                        // buttons (Unseat) keep working from the keyboard
                        if (
                          (e.key === "Enter" || e.key === " ") &&
                          e.target === e.currentTarget
                        ) {
                          e.preventDefault();
                          setSelectedTableId(table.id);
                          setSelectedLandmarkId(null);
                          setCapacityDraft(null);
                        }
                      }}
                      className={`cursor-pointer rounded-xl border bg-white p-3.5 transition-colors ${
                        selectedTable?.id === table.id
                          ? "border-stone-900 ring-2 ring-stone-900/10"
                          : hasConflict
                            ? "border-amber-400 bg-amber-50/40"
                            : "border-stone-200 hover:border-stone-400"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-stone-900">{table.name}</h3>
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
                                className="flex items-center justify-between gap-2 rounded-lg bg-[#faf8f4] px-2 py-1 text-xs"
                              >
                                <span className="flex items-center gap-1 truncate font-medium text-stone-800">
                                  <span className="shrink-0 text-[10px] font-bold text-stone-400">
                                    #{seatIdx + 1}
                                  </span>
                                  {g.locked && <Lock className="h-3 w-3 shrink-0 text-stone-500" />}
                                  {g.name}
                                </span>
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
                    <button
                      type="button"
                      onClick={() => setSelectedLandmarkId(null)}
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
                        </div>
                      ))}

                    <div className="flex flex-wrap gap-1.5">
                      {buildSeatSlotMap(selectedTable, activePlan.guests).map((g, seatIdx) =>
                        g ? (
                        <span
                          key={g.id}
                          className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-[#faf8f4] py-1 pr-1.5 pl-2 text-xs text-stone-800"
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
                        ) : null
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

      {/* Toast Notification (Clarity-masked) */}
      {toast && (
        <div
          role="status"
          data-clarity-mask="true"
          className="fixed right-4 bottom-4 z-50 flex items-center gap-3 rounded-xl bg-stone-900 px-4 py-2.5 text-xs font-semibold text-[#faf8f4] shadow-lg"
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
            if (e.target === e.currentTarget) setEditingGuestId(null);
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
                onClick={() => setEditingGuestId(null)}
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
                    updatePlan((prev) => ({
                      ...prev,
                      guests: prev.guests.map((g) =>
                        g.id === editingGuest.id
                          ? { ...g, name: e.target.value.slice(0, 80) }
                          : g
                      ),
                    }))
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
                      updatePlan((prev) => ({
                        ...prev,
                        guests: prev.guests.map((g) =>
                          g.id === editingGuest.id
                            ? { ...g, group: e.target.value.slice(0, 40) }
                            : g
                        ),
                      }))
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
                      updatePlan((prev) => ({
                        ...prev,
                        guests: prev.guests.map((g) =>
                          g.id === editingGuest.id
                            ? { ...g, household: e.target.value.slice(0, 48) }
                            : g
                        ),
                      }))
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
                      updatePlan((prev) => ({
                        ...prev,
                        guests: prev.guests.map((g) =>
                          g.id === editingGuest.id
                            ? { ...g, entree: e.target.value as EntreeChoice }
                            : g
                        ),
                      }))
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
                    updatePlan((prev) => ({
                      ...prev,
                      guests: prev.guests.map((g) =>
                        g.id === editingGuest.id
                          ? { ...g, notes: e.target.value.slice(0, 240) }
                          : g
                      ),
                    }))
                  }
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs text-stone-900"
                />
              </label>

              <div>
                <p className="text-xs font-semibold text-stone-700">
                  Keep apart from (flags conflict if at the same table)
                </p>
                <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto rounded-xl border border-stone-200 bg-[#faf8f4] p-2">
                  {activePlan.guests
                    .filter((other) => other.id !== editingGuest.id)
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
                onClick={() => setEditingGuestId(null)}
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
