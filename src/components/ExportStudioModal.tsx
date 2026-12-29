"use client";

import { buildLocalePath } from "@/lib/i18n/types";

import { useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "./LocaleProvider";
import { getExportCopy } from "@/lib/i18n/export";
import Link from "next/link";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Image as ImageIcon,
  Lock,
  Printer,
  X,
} from "lucide-react";
import { trackEvent } from "@/lib/analytics";
import { PRO_PASS_PRICE } from "@/lib/pricing";
import type { ExportOptions } from "@/lib/auth-client";
import { useAuth } from "./AuthProvider";
import { PassAction } from "./PricingComparison";
import {
  exportPageAsPng,
  exportPagesAsPdf,
  getExportPageMeta,
  POSTER_THEMES,
  renderExportPage,
} from "@/lib/pdf-export/renderer";
import GuestSeatFinderPanel from "./GuestSeatFinderPanel";
import { buildSeatFinderPath, encodeSeatFinderToken } from "@/lib/seat-finder";
import { buildZipArchive, type ZipFileEntry } from "@/lib/zip-writer";
import { filterPlaceCardEntries, type PlaceCardFilter, computeEntreeSummary, auditPlanReadiness, buildCateringCsv, buildEventKitNotice } from "@/lib/seating-utils";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/seo";
import type { ExportRenderOptions, FloorplanOverlayRender } from "@/lib/pdf-export/renderer";
import type {
  ExportKind,
  PaperSize,
  PosterSortMode,
  PosterThemeId,
  SeatingPlan,
} from "@/lib/types";

interface ExportStudioModalProps {
  workspaceEpoch?: number;
  floorplanOverlay?: FloorplanOverlayRender | null;
  initialExportOptions?: ExportOptions;
  finderTab: boolean;
  onTabChange: (finder: boolean) => void;
  isSampleMode: boolean;
  editingLocked: boolean;
  onAutoSeat: () => void;
  onAutoFix: () => void;
  open: boolean;
  onClose: () => void;
  plan: SeatingPlan;
  sharedPlan: SeatingPlan | null;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function safeFileSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "seating-chart";
}


export default function ExportStudioModal({
  workspaceEpoch = 0, finderTab, onTabChange, isSampleMode, editingLocked, onAutoSeat, onAutoFix,
  initialExportOptions,
  open,
  onClose,
  plan,
  sharedPlan,
  floorplanOverlay,
}: ExportStudioModalProps) {
  const locale = useLocale();
  const copy = useMemo(() => getExportCopy(locale), [locale]);
  const [kind, setKind] = useState<ExportKind>(initialExportOptions?.kind ?? "poster");
  const [theme, setTheme] = useState<PosterThemeId>(initialExportOptions?.theme ?? "slate");
  const [sortMode, setSortMode] = useState<PosterSortMode>(initialExportOptions?.sortMode ?? (locale === "zh" ? "by-table" : "alphabetical"));
  const [paperSize, setPaperSize] = useState<PaperSize>(initialExportOptions?.paperSize ?? (locale === "zh" ? "a4" : "letter"));
  const [showServerCue, setShowServerCue] = useState(initialExportOptions?.showServerCue ?? true);
  const [appliedInitialOptions, setAppliedInitialOptions] = useState(initialExportOptions);
  const [landmarkPref, setLandmarkPref] = useState({ epoch: workspaceEpoch, show: initialExportOptions?.showLandmarks ?? true });
  if (appliedInitialOptions !== initialExportOptions) {
    setAppliedInitialOptions(initialExportOptions);
    if (initialExportOptions) {
      setKind(initialExportOptions.kind ?? "poster");
      setTheme(initialExportOptions.theme ?? "slate");
      setSortMode(initialExportOptions.sortMode ?? (locale === "zh" ? "by-table" : "alphabetical"));
      setPaperSize(initialExportOptions.paperSize ?? (locale === "zh" ? "a4" : "letter"));
      setShowServerCue(initialExportOptions.showServerCue ?? true);
      if (typeof initialExportOptions.showLandmarks === "boolean") {
        setLandmarkPref({ epoch: workspaceEpoch, show: initialExportOptions.showLandmarks });
      }
    }
  }
  const [placeCardMode, setPlaceCardMode] = useState<"all" | "table" | "guests">("all");
  const [placeCardTableId, setPlaceCardTableId] = useState<string>("");
  const [placeCardGuestIds, setPlaceCardGuestIds] = useState<string[]>([]);
  const [placeCardSearch, setPlaceCardSearch] = useState("");
  const seatedPlaceCardGuests = useMemo(() => {
    const valid = new Set(plan.tables.map(t => t.id));
    return plan.guests.filter(g => g.tableId && valid.has(g.tableId));
  }, [plan.guests, plan.tables]);
  const seatedTables = useMemo(() => plan.tables.map(t => ({ ...t,
    seatedCount: seatedPlaceCardGuests.filter(g => g.tableId === t.id).length,
  })).filter(t => t.seatedCount > 0), [plan.tables, seatedPlaceCardGuests]);
  const resolvedTableId = seatedTables.some(t => t.id === placeCardTableId) ? placeCardTableId : (seatedTables[0]?.id ?? "");
  const resolvedGuestIds = useMemo(() => {
    const valid = new Set(seatedPlaceCardGuests.map(g => g.id));
    return placeCardGuestIds.filter(id => valid.has(id));
  }, [placeCardGuestIds, seatedPlaceCardGuests]);
  if (resolvedGuestIds.length !== placeCardGuestIds.length) {
    setPlaceCardGuestIds(resolvedGuestIds);
  }
  const activePlaceCardFilter: PlaceCardFilter | null = useMemo(() => kind !== "place-cards" ? null
    : placeCardMode === "all" ? { mode: "all" }
    : placeCardMode === "table" ? { mode: "table", tableId: resolvedTableId }
    : { mode: "guests", guestIds: resolvedGuestIds }, [kind, placeCardMode, resolvedTableId, resolvedGuestIds]);
  const matchingPlaceCardCount = filterPlaceCardEntries(seatedPlaceCardGuests, activePlaceCardFilter).length;
  const placeCardSelectionEmpty = kind === "place-cards" && placeCardMode !== "all" && matchingPlaceCardCount === 0;
  const [includeFloorplan, setIncludeFloorplan] = useState(true);
  const activeFloorplan = includeFloorplan ? floorplanOverlay ?? null : null;
  const [previewPage, setPreviewPage] = useState(0);
  const [previewScope, setPreviewScope] = useState({ placeCardMode, resolvedTableId, resolvedGuestIds });
  if (previewScope.placeCardMode !== placeCardMode || previewScope.resolvedTableId !== resolvedTableId ||
      previewScope.resolvedGuestIds !== resolvedGuestIds) {
    setPreviewScope({ placeCardMode, resolvedTableId, resolvedGuestIds });
    setPreviewPage(0);
  }
  const [busy, setBusy] = useState(false);
  const [exportErrorMsg, setExportErrorMsg] = useState<string | null>(null);

  const { hasPro: isProUnlocked, refreshAuth } = useAuth();
  useEffect(() => {
    if (open) void refreshAuth();
  }, [open, refreshAuth]);

  const appliedNow = appliedInitialOptions !== initialExportOptions && Boolean(initialExportOptions);
  const hasRestoredLandmark = appliedNow && typeof initialExportOptions?.showLandmarks === "boolean";
  if (hasRestoredLandmark) {
    setLandmarkPref({ epoch: workspaceEpoch, show: initialExportOptions.showLandmarks! });
  } else if (landmarkPref.epoch !== workspaceEpoch) {
    setLandmarkPref({ epoch: workspaceEpoch, show: true });
  }
  const showLandmarks = hasRestoredLandmark
    ? initialExportOptions.showLandmarks!
    : landmarkPref.epoch === workspaceEpoch
      ? landmarkPref.show
      : true;
  const setShowLandmarks = (show: boolean) => setLandmarkPref({ epoch: workspaceEpoch, show });
  const effectiveShowLandmarks = showLandmarks && plan.landmarks.length > 0;
  const [showTablemates, setShowTablemates] = useState(false);
  const audit = useMemo(() => open ? auditPlanReadiness(plan) : null, [open, plan]);
  const zipJobSeqRef = useRef(0);
  const zipBusyRef = useRef(false);
  const [zipProgress, setZipProgress] = useState("");
  const [zipError, setZipError] = useState("");
  const exportLocked = busy || Boolean(zipProgress);
  useLayoutEffect(() => {
    const sequence = zipJobSeqRef;
    return () => {
      sequence.current++;
      zipBusyRef.current = false;
      setZipProgress("");
      setZipError("");
    };
  }, [open, plan]);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const openTrackedRef = useRef(false);

  // Transparent Free vs Pro feature boundary (zero bait-and-switch)
  const effectivePaper: "letter" | "a4" = paperSize === "a4" ? "a4" : "letter";
  const usesProFormat =
    kind === "floor-plan" ||
    kind === "table-numbers" ||
    (kind === "poster" && (paperSize === "18x24" || paperSize === "24x36"));
  const usesProTheme =
    (kind === "poster" || kind === "place-cards" || kind === "table-numbers") &&
    POSTER_THEMES[theme].pro;
  const isProSelection = usesProFormat || usesProTheme;
  const requiresProPass = isProSelection && !isProUnlocked;

  // Record the open event exactly once per modal session
  useEffect(() => {
    if (!open) {
      openTrackedRef.current = false;
      return;
    }
    if (openTrackedRef.current) return;
    openTrackedRef.current = true;
    trackEvent("export_studio_open", {
      preset_id: plan.presetId,
      guest_count: plan.guests.length,
    });
  }, [open, plan.presetId, plan.guests.length]);

  // Escape closes the modal (onClose is a stable callback from the planner)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const baseExportOpts: ExportRenderOptions = useMemo(
    () => ({ locale, theme, sortMode, paperSize, showServerCue, floorplanOverlay: activeFloorplan }),
    [locale, theme, sortMode, paperSize, showServerCue, activeFloorplan]
  );

  const exportOpts: ExportRenderOptions = useMemo(() => ({
    ...baseExportOpts, placeCardFilter: activePlaceCardFilter,
  }), [baseExportOpts, activePlaceCardFilter]);

  const pageMeta = useMemo(() => {
    if (!open || finderTab || typeof document === "undefined") return null;
    try {
      return getExportPageMeta(plan, kind, exportOpts);
    } catch {
      return null;
    }
  }, [open, finderTab, plan, kind, exportOpts]);

  const totalPages = Math.max(1, pageMeta?.totalPages ?? 1);
  const safePreviewPage = Math.min(previewPage, totalPages - 1);

  // Render ONLY the active preview page; the previous page's canvas is
  // released the moment it changes or the modal closes.
  useEffect(() => {
    if (!open) return;
    const dst = previewCanvasRef.current;
    if (!dst) return;
    try {
      const src = renderExportPage(plan, kind, exportOpts, safePreviewPage);
      dst.width = src.width;
      dst.height = src.height;
      const ctx = dst.getContext("2d");
      if (ctx) {
        ctx.drawImage(src, 0, 0);
        // Only paint subtle preview label on locked Pro previews (free exports are 100% clean)
        if (requiresProPass) {
          ctx.save();
          ctx.translate(dst.width / 2, dst.height / 2);
          ctx.rotate(-Math.PI / 6);
          ctx.fillStyle =
            theme === "black-tie"
              ? "rgba(223, 192, 127, 0.24)"
              : "rgba(28, 25, 23, 0.14)";
          ctx.font = `700 ${Math.round(dst.width * 0.055)}px system-ui, sans-serif`;
          ctx.textAlign = "center";
          ctx.fillText(locale === "zh" ? `PRO 预览 · ${PRO_PASS_PRICE} 一次性解锁` : `PRO PREVIEW · ${PRO_PASS_PRICE} ONE-TIME`, 0, 0);
          ctx.restore();
        }
      }
      src.width = 0;
      src.height = 0;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : copy.text("Could not render this preview page.");
      window.setTimeout(() => setExportErrorMsg(message), 0);
    }
    return () => {
      dst.width = 0;
      dst.height = 0;
    };
  }, [open, finderTab, plan, kind, exportOpts, safePreviewPage, requiresProPass, theme, activeFloorplan, activePlaceCardFilter, copy, locale]);

  if (!open || !audit) return null;

  async function downloadKit() {
    if (!isProUnlocked || zipBusyRef.current) return;
    zipBusyRef.current = true;
    const jobSeq = ++zipJobSeqRef.current;
    setZipProgress(copy.text("Checking pass\u2026"));
    setZipError("");
    try {
      const snapFloorplan = activeFloorplan ? { ...activeFloorplan, transform: activeFloorplan.transform ? { ...activeFloorplan.transform } : undefined } : null;
      const snapshot = Object.freeze({
        plan: structuredClone(plan), locale, theme, sortMode, paperSize, effectivePaper, showServerCue, showTablemates, showLandmarks: effectiveShowLandmarks,
      });
      const fresh = await refreshAuth();
      if (jobSeq !== zipJobSeqRef.current) return;
      if (!fresh) {
        setZipError(copy.text("Could not verify an active pass. Check your connection and retry."));
        return;
      }
      const files: ZipFileEntry[] = [];
      const documents: [ExportKind, string, string][] = [
        ["poster", `01-seating-poster-${snapshot.paperSize}-${snapshot.sortMode}.pdf`, "Seating Poster"],
        ["floor-plan", "02-venue-floor-plan.pdf", "Venue Floor Plan"],
        ["catering", "03-catering-roster.pdf", "Catering Roster"],
        ["place-cards", "05-place-cards.pdf", "Place Cards"],
        ["table-numbers", "06-table-numbers-5x7.pdf", "Table Numbers"],
      ];
      let step = 0;
      for (const [type, name, label] of documents) {
        step += 1;
        setZipProgress(locale === "zh" ? `正在生成 ${step}/6：${({ poster: "入场座位海报", "floor-plan": "场地平面图", catering: "餐饮核对表", "place-cards": "席位卡", "table-numbers": "桌号牌" }[type])} PDF…` : `Building ${step}/6: ${label} PDF…`);
        const data = await exportPagesAsPdf(snapshot.plan, type, {
          floorplanOverlay: type === "floor-plan" ? snapFloorplan : null,
          locale: snapshot.locale, theme: snapshot.theme, sortMode: snapshot.sortMode, showServerCue: snapshot.showServerCue,
          paperSize: type === "poster" ? snapshot.paperSize : snapshot.effectivePaper,
        }, snapshot.plan.title + " (" + type + ")");
        if (jobSeq !== zipJobSeqRef.current) return;
        files.push({ name, data });
        if (type === "catering") {
          step += 1;
          setZipProgress(locale === "zh" ? `正在生成 ${step}/6：餐饮核对表 CSV…` : `Building ${step}/6: Catering Roster CSV…`);
        }
      }
      setZipProgress(copy.text("Preparing print guide\u2026"));
      const finder = await encodeSeatFinderToken(snapshot.plan, { showTablemates: snapshot.showTablemates, showLandmarks: snapshot.showLandmarks, locale: snapshot.locale });
      if (jobSeq !== zipJobSeqRef.current) return;
      files.push(...buildEventKitBundleInputs({ ...snapshot, origin: window.location.origin, finder }));
      triggerDownload(new Blob([buildZipArchive(files)], { type: "application/zip" }),
        safeFileSlug(snapshot.plan.title) + "-event-kit.zip");
    } catch {
      if (jobSeq === zipJobSeqRef.current) setZipError(copy.text("Unable to build the kit. Try downloading individual files."));
    } finally {
      if (jobSeq === zipJobSeqRef.current) {
        zipBusyRef.current = false;
        setZipProgress("");
      }
    }
  }

  const errorMsg = exportErrorMsg;

  const guardProExport = async () => {
    if (!isProSelection) return true;
    const fresh = await refreshAuth();
    if (!fresh) setExportErrorMsg(copy.text("Could not verify an active pass. Check your connection and retry."));
    return fresh;
  };

  const handleDownloadPdf = async () => {
    if (exportLocked || placeCardSelectionEmpty) return;
    setBusy(true);
    setExportErrorMsg(null);
    try {
      if (!(await guardProExport())) return;
      const exportPaper: PaperSize = kind === "poster" ? paperSize : effectivePaper;
      const pdfBytes = await exportPagesAsPdf(
        plan,
        kind,
        exportOpts,
        `${plan.title} (${kind})`
      );
      const blob = new Blob([pdfBytes as BlobPart], { type: "application/pdf" });
      const suffix =
        kind === "poster"
          ? `seating-poster-${paperSize}-${sortMode}`
          : kind === "floor-plan"
            ? "venue-floor-plan"
            : kind === "table-numbers"
              ? "5x7-table-numbers"
              : kind === "catering"
                ? "catering-roster"
                : "place-cards";
      triggerDownload(blob, `${safeFileSlug(plan.title)}-${suffix}.pdf`);
      trackEvent("export_complete", {
        export_format: `${kind}_pdf`,
        page_count: totalPages,
        paper_size: exportPaper,
        tier: isProUnlocked ? "pro" : "free",
      });
    } catch {
      setExportErrorMsg(
        copy.text("Rendering this export ran out of memory in the browser. Download the Catering CSV instead, or close other tabs and retry the PDF.")
      );
      trackEvent("export_error", { export_format: `${kind}_pdf` });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPng = async () => {
    if (exportLocked || placeCardSelectionEmpty) return;
    setBusy(true);
    setExportErrorMsg(null);
    try {
      if (!(await guardProExport())) return;
      const blob = await exportPageAsPng(plan, kind, exportOpts, safePreviewPage);
      triggerDownload(blob, `${safeFileSlug(plan.title)}-${kind}-page-${safePreviewPage + 1}.png`);
      trackEvent("export_complete", { export_format: `${kind}_png` });
    } catch {
      setExportErrorMsg(copy.text("PNG export failed. Try again, or use the PDF download."));
      trackEvent("export_error", { export_format: `${kind}_png` });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCsv = () => {
    const csv = buildCateringCsv(plan, locale);
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
    triggerDownload(blob, `${safeFileSlug(plan.title)}-catering-roster.csv`);
    trackEvent("export_complete", { export_format: "catering_csv" });
  };

  const switchToFreePreset = () => {
    setTheme("slate");
    setPaperSize(locale === "zh" ? "a4" : "letter");
    if (kind === "floor-plan" || kind === "table-numbers") {
      setKind("poster");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-studio-title"
      data-clarity-mask="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setExportErrorMsg(null);
          onClose();
        }
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-[#faf8f4] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-stone-200 bg-white px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <h2
                id="export-studio-title"
                className="font-serif text-xl font-bold text-stone-900"
              >
                {copy.text("Export & Print Studio")}
              </h2>
              {isProUnlocked ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#f0f5f2] px-2.5 py-0.5 text-[11px] font-bold text-[#233d32]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {copy.text("Print-Ready Pass Active")}
                </span>
              ) : null}
            </div>
            <p className="text-xs text-stone-600">
              {locale === "zh" ? "餐饮 CSV、Letter/A4 核对表与简约海报完全免费。一次性解锁" : "Catering CSV, US Letter/A4 rosters, and Minimalist posters are 100% free. Unlock"}{" "}
              <strong>{locale === "zh" ? "18×24/24×36 英寸展板、平面图 PDF、5×7 英寸桌号牌与 6 套主题" : '18×24"/24×36" foam-board posters, Floor Plan PDF, 5×7" table numbers & 6 themes'}</strong>{" "}
              {locale === "zh" ? `${PRO_PASS_PRICE}，无需订阅。` : `for ${PRO_PASS_PRICE} one-time (no subscription).`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setExportErrorMsg(null);
              onClose();
            }}
            className="rounded-lg p-2 text-stone-500 transition-colors hover:bg-stone-100 hover:text-stone-900"
            aria-label={copy.text("Close export studio")}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div role="tablist" aria-label={copy.text("Export options")} className="flex shrink-0 gap-1 border-b border-stone-200 bg-white p-2 text-sm font-semibold">
          {[copy.text("Print & PDF Exports"), copy.text("Guest Seat Finder QR (Free)")].map((label, index) => (
            <button key={label} role="tab" id={`export-tab-${index}`} aria-controls="export-panel" aria-selected={finderTab === Boolean(index)} tabIndex={finderTab === Boolean(index) ? 0 : -1}
              onKeyDown={e => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) { e.preventDefault(); const next = e.key === "Home" ? false : e.key === "End" ? true : !finderTab; onTabChange(next); document.getElementById(`export-tab-${Number(next)}`)?.focus(); } }}
              onClick={() => onTabChange(Boolean(index))}
              className="flex-1 p-3 aria-selected:bg-[#233d32] aria-selected:text-white">{label}</button>
          ))}
        </div>
        <div id="export-panel" role="tabpanel" aria-labelledby={`export-tab-${Number(finderTab)}`} key={String(finderTab)} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {!finderTab && <details className="shrink-0 border-b border-stone-200 bg-white text-sm">
            <summary className="flex h-11 cursor-pointer items-center px-5 font-semibold">{locale === "zh" ? "印前就绪度 ▾ ·" : "Pre-Print Readiness ▾ ·"} {audit.totalGuests} {locale === "zh" ? "位宾客" : "guests"}</summary>
            <div className="max-h-[22dvh] space-y-1 overflow-y-auto px-5 pb-3">
            {audit.status === "empty" && <p>{copy.text("No guests added yet \u2014 add or import guests before printing")}</p>}
            {audit.status === "ready" && <p className="rounded-lg bg-emerald-50 p-2 font-semibold text-emerald-900">
              {locale === "zh" ? `✓ 已就绪 · ${audit.totalGuests} 位宾客全部入座，无冲突` : `✓ Print-ready · All ${audit.totalGuests} guests seated, 0 conflicts`}
            </p>}
            {audit.issues.map(issue => (
              <p key={issue.id} className={issue.severity === "blocker" ? "text-red-800" :
                issue.severity === "warning" ? "text-amber-900" : "text-stone-700"}>
                <strong>{copy.issue(issue).title} ({issue.count})</strong> · {copy.issue(issue).detail}
              </p>
            ))}
            {(audit.blockerCount + audit.warningCount > 0 || audit.status === "empty") &&
              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                {!sharedPlan && !isSampleMode && <>
                  {audit.issues.some(i => i.action === "auto-seat") && <>
                    <button disabled={editingLocked} className="font-bold underline disabled:opacity-40"
                      onClick={() => { onClose(); onAutoSeat(); }}>{copy.text("Auto-Seat")}</button>
                    <span>{copy.text("May add tables if seats are full.")}</span>
                  </>}
                  {audit.issues.some(i => i.action === "auto-fix") &&
                    <button disabled={editingLocked} className="font-bold underline disabled:opacity-40"
                      onClick={() => { onClose(); onAutoFix(); }}>{copy.text("Auto-Fix")}</button>}
                </>}
                <button className="font-bold underline" onClick={onClose}>
                  {sharedPlan ? copy.text("Return to Preview") : copy.text("Return to Planner")}
                </button>
              </div>}
            </div>
          </details>}
          {finderTab ? <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain"><GuestSeatFinderPanel plan={plan} showTablemates={showTablemates}
            showLandmarks={effectiveShowLandmarks} hasLandmarks={plan.landmarks.length > 0} onLandmarksChange={setShowLandmarks}
            onChange={setShowTablemates} download={triggerDownload} /></div> : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:grid lg:grid-cols-[364px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)_auto] lg:gap-x-4 p-4">
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:contents">
          {/* Controls Column */}
          <div className="shrink-0 lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden">
            <div className="order-1 space-y-4 lg:order-none lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
            {/* 1. Document Type */}
            <div>
              <p className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                {copy.text("1. Document type")}
              </p>
              <div className="mt-2 grid gap-1.5">
                {[
                  {
                    id: "poster" as const,
                    label: copy.text("Entrance Seating Poster"),
                    desc: copy.text("US Letter/A4 Free \u00b7 18\u00d724\" & 24\u00d736\" Pro"),
                    proOnly: false,
                  },
                  {
                    id: "floor-plan" as const,
                    label: copy.text("2D Venue Setup Floor Plan"),
                    desc: copy.text("Room dims, rental table specs & high chairs"),
                    proOnly: true,
                  },
                  {
                    id: "catering" as const,
                    label: copy.text("Venue & Catering Roster"),
                    desc: copy.text("Entr\u00e9e totals, allergies & notes (Free PDF/CSV)"),
                    proOnly: false,
                  },
                  {
                    id: "place-cards" as const,
                    label: copy.text("Printable Tent Place Cards"),
                    desc: copy.text("8 per sheet with cut/fold lines + meal cue"),
                    proOnly: false,
                  },
                  {
                    id: "table-numbers" as const,
                    label: copy.text("5\u00d77\" Table Number Signs"),
                    desc: copy.text("Matching stationery table signs (2 per sheet)"),
                    proOnly: true,
                  },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setKind(opt.id);
                      setPreviewPage(0);
                      setExportErrorMsg(null);
                    }}
                    className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      kind === opt.id
                        ? "border-stone-900 bg-stone-900 text-[#faf8f4]"
                        : "border-stone-200 bg-white text-stone-800 hover:border-stone-400"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold">{opt.label}</p>
                      {opt.proOnly && !isProUnlocked ? (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            kind === opt.id
                              ? "bg-[#dfC07f]/25 text-[#f7dca1]"
                              : "bg-amber-100 text-amber-900"
                          }`}
                        >
                          PRO
                        </span>
                      ) : (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            kind === opt.id
                              ? "bg-white/15 text-stone-200"
                              : "bg-[#f0f5f2] text-[#2e4a3e]"
                          }`}
                        >
                          {opt.proOnly ? copy.text("UNLOCKED") : copy.text("FREE")}
                        </span>
                      )}
                    </div>
                    <p
                      className={`mt-0.5 text-[11px] ${
                        kind === opt.id ? "text-stone-300" : "text-stone-500"
                      }`}
                    >
                      {opt.desc}
                    </p>
                  </button>
                ))}
              </div>
            </div>

          <section className="grid items-center gap-3 rounded-xl border border-stone-200 bg-white p-4 ">
            <div>
              <h3 className="font-semibold">{copy.text("Complete Event Kit (.zip)")} <span className="rounded bg-amber-100 px-2 py-1 text-xs">{isProUnlocked ? copy.text("UNLOCKED") : "PRO"}</span></h3>
              <p className="mt-1 text-xs text-stone-700">{copy.text("Five PDFs, catering CSV and print guide with a guest link when available.")}</p>
              <label className={`mt-2 flex items-center gap-2 text-xs font-medium text-stone-800 ${exportLocked ? "opacity-60 cursor-not-allowed" : "cursor-pointer"}`}>
                <input type="checkbox" checked={showServerCue} disabled={exportLocked} onChange={e => setShowServerCue(e.target.checked)}
                  className="h-4 w-4 accent-[#3d5a4c]" />
                {copy.text("Include server meal and allergy codes on Place Cards")}
              </label>
              <details className="mt-1.5 rounded-lg border border-amber-200/80 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-900">
                <summary className="cursor-pointer font-semibold">
                  {showServerCue
                    ? copy.text("Privacy tip: Place Cards include meal & allergy notes (file details ▾)")
                    : copy.text("Privacy tip: Keep catering & floor-plan files for staff only (file details ▾)")}
                </summary>
                <p className="mt-1.5 leading-relaxed text-amber-900/90">{buildEventKitNotice(showServerCue, locale)}</p>
              </details>
            </div>
            {isProUnlocked ? <button disabled={!!zipProgress} onClick={downloadKit}
              className="rounded-xl bg-stone-900 p-3 text-sm font-semibold text-white disabled:opacity-60">
              {zipProgress || copy.text("Download Event Kit")}
            </button> : <PassAction sharedPlan={sharedPlan}
              exportOptions={{ kind, theme, sortMode, paperSize, showServerCue, showLandmarks }} />}
            {zipError && <p role="alert" className="text-sm text-red-800">{zipError}</p>}
          </section>

            {/* Sort Order (Poster only) */}
            {kind === "poster" && (
              <div>
                <p className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                  {copy.text("Sort order")}
                </p>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  {[
                    { id: "alphabetical" as const, label: copy.text("A\u2013Z Last Name") },
                    { id: "by-table" as const, label: copy.text("By Table") },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSortMode(opt.id);
                        setPreviewPage(0);
                      }}
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                        sortMode === opt.id
                          ? "border-[#3d5a4c] bg-[#3d5a4c] text-white"
                          : "border-stone-300 bg-white text-stone-700"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Stationery Theme (Poster, Place Cards, Table Numbers) */}
            {(kind === "poster" || kind === "place-cards" || kind === "table-numbers") && (
              <div>
                <p className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                  {copy.text("Stationery theme")}
                </p>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  {Object.values(POSTER_THEMES).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setTheme(t.id);
                        setPreviewPage(0);
                      }}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs font-semibold ${
                        theme === t.id
                          ? "border-stone-900 bg-stone-900 text-white"
                          : "border-stone-300 bg-white text-stone-700 hover:border-stone-400"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <span
                          className="h-3 w-3 shrink-0 rounded-full border border-stone-300"
                          style={{ backgroundColor: t.bg }}
                        />
                        {copy.text(t.label as Parameters<typeof copy.text>[0])}
                      </span>
                      {t.pro && !isProUnlocked && (
                        <Lock className="h-3 w-3 shrink-0 opacity-70" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

              {floorplanOverlay && kind === "floor-plan" && <label className="flex items-center gap-2 text-xs font-medium text-stone-800">
                <input type="checkbox" checked={includeFloorplan} disabled={exportLocked} onChange={e => setIncludeFloorplan(e.target.checked)} />
                {copy.text("Include venue floorplan background")}
              </label>}

            {kind === "place-cards" && <section className="space-y-2 rounded-xl border border-stone-200 bg-white p-3 text-xs">
              <div className="flex gap-1" aria-label={copy.text("Place card scope")}>
                {(["all", "table", "guests"] as const).map((mode, i) => <button key={mode} type="button" disabled={exportLocked}
                  aria-pressed={placeCardMode === mode} onClick={() => setPlaceCardMode(mode)}
                  className={`rounded-lg border px-3 py-1.5 ${placeCardMode === mode ? "bg-stone-900 text-white" : "border-stone-300"}`}>
                  {[copy.text("All"), copy.text("Single table"), copy.text("Pick guests")][i]}</button>)}
              </div>
              {placeCardMode === "table" && <select aria-label={copy.text("Filter place cards by table")} value={resolvedTableId}
                disabled={exportLocked} onChange={e => setPlaceCardTableId(e.target.value)} className="w-full rounded border border-stone-300 p-2">
                {seatedTables.map(t => <option key={t.id} value={t.id}>{t.name} ({t.seatedCount})</option>)}
              </select>}
              {placeCardMode === "guests" && <>
                <input aria-label={copy.text("Search seated guests")} placeholder={copy.text("Search seated guests...")} value={placeCardSearch} disabled={exportLocked}
                  onChange={e => setPlaceCardSearch(e.target.value)} className="w-full rounded border border-stone-300 p-2 placeholder:text-stone-600" />
                <div className="flex items-center gap-3">
                  <button type="button" disabled={exportLocked} onClick={() => setPlaceCardGuestIds(seatedPlaceCardGuests.map(g => g.id))}>{copy.text("Select all")}</button>
                  <button type="button" disabled={exportLocked} onClick={() => setPlaceCardGuestIds([])}>{copy.text("Clear")}</button>
                  <span>{resolvedGuestIds.length} {locale === "zh" ? "已选" : "selected"}</span>
                </div>
                <div className="max-h-32 overflow-y-auto">
                  {seatedPlaceCardGuests.filter(g => g.name.toLowerCase().includes(placeCardSearch.toLowerCase())).map(g =>
                    <label key={g.id} className="flex items-center gap-2 py-1">
                      <input type="checkbox" disabled={exportLocked} checked={resolvedGuestIds.includes(g.id)} onChange={e =>
                        setPlaceCardGuestIds(e.target.checked ? [...resolvedGuestIds, g.id] : resolvedGuestIds.filter(id => id !== g.id))} />{g.name}
                    </label>)}
                </div>
              </>}
            </section>}
            {/* Server cue toggle on Place Cards */}
            {kind === "place-cards" && (
              <label className={`flex items-center justify-between rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 text-xs font-medium text-stone-800 ${exportLocked ? "opacity-60 cursor-not-allowed" : "cursor-pointer"}`}>
                <span>{locale === "zh" ? "显示服务员餐食与过敏提示" : "Show server meal & allergy code (B, V, GF, HC)"}</span>
                <input
                  type="checkbox"
                  checked={showServerCue}
                  disabled={exportLocked}
                  onChange={(e) => setShowServerCue(e.target.checked)}
                  className="h-4 w-4 accent-[#3d5a4c]"
                />
              </label>
            )}

            {/* Paper Size */}
            <div>
              <p className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                {copy.text("Print size")}
              </p>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: "letter", label: copy.text("US Letter (8.5\u00d711)"), pro: false },
                    { id: "a4", label: copy.text("A4 (210\u00d7297mm)"), pro: false },
                    ...(kind === "poster"
                      ? [
                          { id: "18x24", label: copy.text("18\u00d724\" Foam Board"), pro: true },
                          { id: "24x36", label: copy.text("24\u00d736\" Large Board"), pro: true },
                        ]
                      : []),
                  ] as Array<{ id: PaperSize; label: string; pro: boolean }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setPaperSize(opt.id);
                      setPreviewPage(0);
                    }}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs font-semibold ${
                      (kind === "poster" ? paperSize : effectivePaper) === opt.id
                        ? "border-stone-900 bg-stone-900 text-white"
                        : "border-stone-300 bg-white text-stone-700"
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {opt.pro && !isProUnlocked && <Lock className="h-3 w-3 shrink-0 opacity-75" />}
                  </button>
                ))}
              </div>
            </div>

            <p className="pt-1 text-center text-xs leading-relaxed text-stone-600">
              {locale === "zh" ? "支持：" : "Support:"}{" "}
              <a
                href={SUPPORT_MAILTO}
                className="underline hover:text-stone-700"
              >
                {SUPPORT_EMAIL}
              </a>{" "}
              ·{" "}
              <Link
                href={`${buildLocalePath(locale, "/terms")}#refunds`}
                className="underline hover:text-stone-700"
              >
                {locale === "zh" ? "条款与 14 天退款" : "Terms & 14-day refunds"}
              </Link>
            </p>

            </div>
          </div>

          {/* Live Canvas Preview */}
          <div className="flex min-h-[300px] shrink-0 flex-col lg:row-span-2 lg:col-start-2 lg:row-start-1 lg:min-h-0 items-center overflow-hidden rounded-2xl  border border-stone-200 bg-stone-200/60 p-4">
            <div className="mb-3 flex w-full items-center justify-between text-xs text-stone-600">
              <span className="font-medium">
                {locale === "zh" ? "实时预览 · 页码" : "Live preview · Page"} {safePreviewPage + 1} / {totalPages}
                {requiresProPass
                  ? (locale === "zh" ? " · Pro 预览" : " · Pro Preview")
                  : isProSelection
                    ? (locale === "zh" ? " · 专业打印" : " · Print-Ready Pro")
                    : (locale === "zh" ? " · 免费无水印" : " · Free & Clean")}
              </span>
              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePreviewPage === 0}
                    onClick={() => setPreviewPage(Math.max(0, safePreviewPage - 1))}
                    className="rounded-md border border-stone-300 bg-white px-2.5 py-1 font-medium text-stone-700 disabled:opacity-40"
                  >
                    {copy.text("Prev")}
                  </button>
                  <button
                    type="button"
                    disabled={safePreviewPage >= totalPages - 1}
                    onClick={() =>
                      setPreviewPage(Math.min(totalPages - 1, safePreviewPage + 1))
                    }
                    className="rounded-md border border-stone-300 bg-white px-2.5 py-1 font-medium text-stone-700 disabled:opacity-40"
                  >
                    {copy.text("Next")}
                  </button>
                </div>
              )}
            </div>

            <div className="flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden">
              <canvas
                ref={previewCanvasRef}
                data-clarity-mask="true"
                className="max-h-full w-auto max-w-full rounded-lg border border-stone-300 bg-white shadow-md"
              />
            </div>

            <p className="mt-3 flex items-center gap-1.5 text-center text-[11px] text-stone-500">
              <Download className="h-3 w-3 shrink-0" />
              {kind === "poster" && (paperSize === "18x24" || paperSize === "24x36")
                ? locale === "zh" ? `精确 ${paperSize === "18x24" ? "18×24" : "24×36"} 英寸，可供打印店制作哑光泡沫展板。` : `Sized to exact ${paperSize === "18x24" ? '18×24"' : '24×36"'} physical inches for Staples, FedEx Office, or Walgreens matte foam board.`
                : copy.text("Rendered locally in your browser with zero server uploads.")}
            </p>
          </div>
          </div>
            {/* Sticky download footer */}
            <div className="sticky bottom-0 z-10 lg:col-start-1 lg:row-start-2 shrink-0 lg:order-none space-y-2 border-t border-stone-200 bg-white pt-3">
            {placeCardSelectionEmpty && <p className="text-xs text-amber-900">{copy.text("Select at least 1 guest to export.")}</p>}
            {errorMsg && (
              <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {errorMsg}
              </p>
            )}


              {requiresProPass ? (
                <>
                  <p className="text-center text-xs text-stone-600">
                    {copy.text("Your pass stays linked to your Google account across devices.")}
                  </p>
                  <PassAction
                    sharedPlan={sharedPlan}
                    exportOptions={{ kind, theme, sortMode, paperSize, showServerCue, showLandmarks }}
                  />
                  <button
                    type="button"
                    onClick={switchToFreePreset}
                    className="w-full rounded-lg py-1.5 text-center text-[11px] font-semibold text-stone-600 underline hover:text-stone-900"
                  >
                    {copy.text("Or switch to Free US Letter Minimal PDF")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={exportLocked || placeCardSelectionEmpty}
                  onClick={handleDownloadPdf}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-stone-900 px-4 py-3 text-sm font-semibold text-[#faf8f4] transition-colors hover:bg-stone-800 disabled:opacity-60"
                >
                  <Printer className="h-4 w-4" />
                  {busy
                    ? copy.text("Preparing PDF...")
                    : locale === "zh" ? `下载${isProSelection ? "专业打印" : "免费"} PDF（${totalPages} 页）` : isProSelection
                      ? `Download Print-Ready PDF (${totalPages} ${totalPages === 1 ? "page" : "pages"})`
                      : `Download Free PDF (${totalPages} ${totalPages === 1 ? "page" : "pages"})`}
                </button>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={exportLocked || placeCardSelectionEmpty || requiresProPass}
                  onClick={handleDownloadPng}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-xs font-semibold text-stone-800 hover:bg-stone-50 disabled:opacity-45"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  {copy.text("Page PNG")}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCsv}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-xs font-semibold text-stone-800 hover:bg-stone-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  {copy.text("Catering CSV (Free)")}
                </button>
              </div>
            </div>

        </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function buildEventKitBundleInputs(snapshot: {
  plan: SeatingPlan; locale: import("@/lib/i18n/types").Locale;
  paperSize: string; effectivePaper: string; showServerCue: boolean; origin: string;
  showLandmarks?: boolean;
  finder: Awaited<ReturnType<typeof encodeSeatFinderToken>>;
}): ZipFileEntry[] {
  const encoder = new TextEncoder();
  const finder = snapshot.finder;
      const summary = auditPlanReadiness(snapshot.plan);
      const meals = computeEntreeSummary(snapshot.plan.guests).map(m => getExportCopy(snapshot.locale).entree(m.entree) + " " + m.count);
      const standard = snapshot.plan.guests.filter(g => g.entree === "standard").length;
      const guide = getExportCopy(snapshot.locale).printGuide({
        notice: buildEventKitNotice(snapshot.showServerCue, snapshot.locale), title: snapshot.plan.title,
        seated: summary.seatedCount, total: summary.totalGuests, attention: summary.specialAttentionCount,
        standard, meals, issues: summary.issues.map(issue => getExportCopy(snapshot.locale).issue(issue).title + ": " + issue.count),
        tables: snapshot.plan.tables.length, paper: snapshot.paperSize, otherPaper: snapshot.effectivePaper,
        finder: finder.ok ? (snapshot.locale === "zh" ? "任何持有链接的人都可查询所有已排座姓名与座位。链接可以转发。\n" : "Anyone with this link can look up all seated names and seats. Links can be forwarded.\n") +
          (snapshot.showLandmarks ? (snapshot.locale === "zh" ? "包含场地参照区标签与位置，分享前请检查自定义区域名称。餐食、过敏、需求、备注与分开就座规则永不包含。\n" : "Includes room area labels and positions; review custom area names before sharing. Meals, allergies, needs, notes and Keep-Apart rules are never included.\n") : "") + snapshot.origin + buildSeatFinderPath(finder.token, snapshot.locale) : (snapshot.locale === "zh" ? "宾客查座链接不可用：" : "Guest Seat Finder unavailable: ") + finder.reason,
      });
      return [
        { name: "04-catering-roster.csv", data: encoder.encode("\uFEFF" + buildCateringCsv(snapshot.plan, snapshot.locale)) },
        { name: "README-PRINT-GUIDE.txt", data: encoder.encode(guide) },
      ];
}
