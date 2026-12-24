"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Printer,
  Sparkles,
  X,
} from "lucide-react";
import { trackEvent } from "@/lib/analytics";
import {
  activateLicenseKey,
  clearStoredLicense,
  clearStoredSessionOnly,
  CREEM_CHECKOUT_URL,
  deactivateLicenseKey,
  isLicenseActive,
  isSessionInvalidCode,
  isTransientLicenseError,
  loadStoredLicense,
  PRO_PASS_PRICE,
  saveStoredLicense,
  validateLicenseKey,
  verifyLicenseSession,
  type LicenseVerifyResult,
  type StoredLicenseRecord,
  type VerifiedLicense,
} from "@/lib/license";
import {
  exportPageAsPng,
  exportPagesAsPdf,
  getExportPageMeta,
  POSTER_THEMES,
  renderExportPage,
} from "@/lib/pdf-export/renderer";
import { buildCateringCsv } from "@/lib/seating-utils";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/seo";
import type { ExportRenderOptions } from "@/lib/pdf-export/renderer";
import type {
  ExportKind,
  PaperSize,
  PosterSortMode,
  PosterThemeId,
  SeatingPlan,
} from "@/lib/types";

interface ExportStudioModalProps {
  open: boolean;
  onClose: () => void;
  plan: SeatingPlan;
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
  open,
  onClose,
  plan,
}: ExportStudioModalProps) {
  const [kind, setKind] = useState<ExportKind>("poster");
  const [theme, setTheme] = useState<PosterThemeId>("slate");
  const [sortMode, setSortMode] = useState<PosterSortMode>("alphabetical");
  const [paperSize, setPaperSize] = useState<PaperSize>("letter");
  const [showServerCue, setShowServerCue] = useState(true);
  const [previewPage, setPreviewPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [exportErrorMsg, setExportErrorMsg] = useState<string | null>(null);

  // One-time Print-Ready Pass license state (server-verified, memory only)
  const [license, setLicense] = useState<VerifiedLicense | null>(null);
  // Render-time clock for the in-memory expiry check; the expiry timer below
  // and every license lifecycle transition bump it so `isProUnlocked` always
  // reflects the CURRENT wall-clock time, not the mount-time snapshot.
  const [nowTick, setNowTick] = useState(() => Date.now());
  // Unverified device recovery metadata (never unlocks Pro on its own) kept
  // for Re-verify (sends instance_id) and Release device slot.
  const [storedRecovery, setStoredRecovery] = useState<{
    keyPreview: string;
    instanceId: string | null;
  } | null>(null);
  const [licenseNotice, setLicenseNotice] = useState<string | null>(null);
  const [showLicenseDrawer, setShowLicenseDrawer] = useState(false);
  const [licenseInput, setLicenseInput] = useState("");
  const [showKeyPlain, setShowKeyPlain] = useState(false);
  const [verifyingLicense, setVerifyingLicense] = useState(false);
  const [licenseError, setLicenseError] = useState<string | null>(null);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releaseInput, setReleaseInput] = useState("");
  const [releasingLicense, setReleasingLicense] = useState(false);
  const [releaseError, setReleaseError] = useState<string | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const openTrackedRef = useRef(false);
  // Unified license-request lifecycle: a new request aborts the previous one
  // and every async callback must match the current sequence before touching
  // state, so a closed modal or a newer request can never be overwritten by a
  // stale response.
  const licenseReqSeqRef = useRef(0);
  const activeAbortRef = useRef<AbortController | null>(null);

  const isProUnlocked = isLicenseActive(license, nowTick);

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

  // Unified license-request lifecycle helpers (see licenseReqSeqRef above).
  const beginLicenseRequest = useCallback((): { seq: number; signal: AbortSignal } => {
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    const seq = licenseReqSeqRef.current + 1;
    licenseReqSeqRef.current = seq;
    return { seq, signal: controller.signal };
  }, []);

  const refreshStoredRecovery = useCallback(() => {
    const record = loadStoredLicense();
    setStoredRecovery(
      record && (record.instanceId || record.keyPreview)
        ? { keyPreview: record.keyPreview, instanceId: record.instanceId }
        : null
    );
  }, []);

  /** Clear the in-memory entitlement + trusted session fields, keep recovery metadata. */
  const dropExpiredSession = useCallback(() => {
    setLicense(null);
    clearStoredSessionOnly();
    refreshStoredRecovery();
    setNowTick(Date.now());
    setLicenseNotice(
      "Your Pro session expired — re-verify your license key to continue exporting."
    );
  }, [refreshStoredRecovery]);

  // Restore a saved unlock ONLY after the server re-validates the signed session
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      refreshStoredRecovery();
      const record = loadStoredLicense();
      if (!record) return;
      if (!record.sessionToken) {
        // Legacy / recovery-only record: no trusted session to verify — Pro stays
        // locked, but the instanceId + keyPreview are preserved for Re-verify / Release.
        setLicenseNotice(
          "A previously activated device was found on this browser — re-verify your license key to restore your unlock."
        );
        return;
      }
      const { seq, signal } = beginLicenseRequest();
      void verifyLicenseSession(record.sessionToken, signal).then((result) => {
        // Drop the response entirely when superseded by a newer request or a modal close.
        if (licenseReqSeqRef.current !== seq) return;
        if (result.valid) {
          setLicense({
            verified: true,
            keyPreview: result.keyPreview || record.keyPreview,
            instanceId: result.instanceId ?? record.instanceId,
            expiresAt: result.expiresAt ?? record.expiresAt,
          });
          setNowTick(Date.now());
          return;
        }
        if (result.code === "PREVIEW_UNAVAILABLE" || isTransientLicenseError(result.code)) {
          // Transient outage (timeout / 429 / 5xx): keep the ENTIRE record —
          // session token AND recovery metadata — and let the user retry.
          setLicenseNotice(
            "Could not reach the license server to restore your unlock. Check your connection and try again."
          );
          return;
        }
        if (isSessionInvalidCode(result.code)) {
          // Definitive server-side session kill (SESSION_INVALID / 400 / 401):
          // clear in-memory Pro + the trusted session fields, but KEEP instanceId /
          // keyPreview so Re-verify and Release still work on this browser.
          setLicense(null);
          clearStoredSessionOnly();
          refreshStoredRecovery();
          setNowTick(Date.now());
          setLicenseNotice(
            "Your saved unlock could not be re-verified (it may have expired). Please re-enter your license key."
          );
        }
      });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [open, refreshStoredRecovery, beginLicenseRequest]);

  // Auto-expire the in-memory Pro entitlement the instant the server-signed
  // session expires (setTimeout delays are capped at 2^31-1 ms).
  useEffect(() => {
    const expiresAt = license?.expiresAt;
    if (!expiresAt) return;
    const expMs = Date.parse(expiresAt);
    if (!Number.isFinite(expMs)) return;
    const delay = Math.max(0, Math.min(expMs - Date.now(), 2_147_483_647));
    const timer = window.setTimeout(() => {
      dropExpiredSession();
      setShowLicenseDrawer(true);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [license?.expiresAt, dropExpiredSession]);

  // Closing the modal cancels any in-flight license request (session restore,
  // Activate, Re-verify, Release) and invalidates its callback for good.
  useEffect(() => {
    if (open) return;
    activeAbortRef.current?.abort();
    activeAbortRef.current = null;
    licenseReqSeqRef.current += 1;
    // Reset stale in-flight flags off the synchronous effect path (deferred,
    // matching the codebase's existing storageWarning pattern).
    const resetId = window.setTimeout(() => {
      setVerifyingLicense(false);
      setReleasingLicense(false);
    }, 0);
    return () => window.clearTimeout(resetId);
  }, [open]);

  // Escape closes the modal (onClose is a stable callback from the planner)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const exportOpts: ExportRenderOptions = useMemo(
    () => ({ theme, sortMode, paperSize, showServerCue }),
    [theme, sortMode, paperSize, showServerCue]
  );

  const pageMeta = useMemo(() => {
    if (!open || typeof document === "undefined") return null;
    try {
      return getExportPageMeta(plan, kind, exportOpts);
    } catch {
      return null;
    }
  }, [open, plan, kind, exportOpts]);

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
          ctx.fillText(`PRO PREVIEW · ${PRO_PASS_PRICE} ONE-TIME`, 0, 0);
          ctx.restore();
        }
      }
      src.width = 0;
      src.height = 0;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not render this preview page.";
      window.setTimeout(() => setExportErrorMsg(message), 0);
    }
    return () => {
      dst.width = 0;
      dst.height = 0;
    };
  }, [open, plan, kind, exportOpts, safePreviewPage, requiresProPass, theme]);

  if (!open) return null;

  const errorMsg = exportErrorMsg;

  /**
   * Export-time gate: the in-memory entitlement is re-checked with a FRESH
   * clock at every download attempt. An already-expired session is cleared
   * (session fields only — recovery metadata survives) and the export aborts.
   */
  const guardProExport = (): boolean => {
    if (!isProSelection || isLicenseActive(license)) return true;
    dropExpiredSession();
    setShowLicenseDrawer(true);
    return false;
  };

  const handleDownloadPdf = async () => {
    if (requiresProPass) {
      setShowLicenseDrawer(true);
      return;
    }
    if (!guardProExport()) return;
    setBusy(true);
    setExportErrorMsg(null);
    try {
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
        "Rendering this export ran out of memory in the browser. Download the Catering CSV instead, or close other tabs and retry the PDF."
      );
      trackEvent("export_error", { export_format: `${kind}_pdf` });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPng = async () => {
    if (requiresProPass) {
      setShowLicenseDrawer(true);
      return;
    }
    if (!guardProExport()) return;
    setBusy(true);
    setExportErrorMsg(null);
    try {
      const blob = await exportPageAsPng(plan, kind, exportOpts, safePreviewPage);
      triggerDownload(blob, `${safeFileSlug(plan.title)}-${kind}-page-${safePreviewPage + 1}.png`);
      trackEvent("export_complete", { export_format: `${kind}_png` });
    } catch {
      setExportErrorMsg("PNG export failed. Try again, or use the PDF download.");
      trackEvent("export_error", { export_format: `${kind}_png` });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCsv = () => {
    const csv = buildCateringCsv(plan);
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
    triggerDownload(blob, `${safeFileSlug(plan.title)}-catering-roster.csv`);
    trackEvent("export_complete", { export_format: "catering_csv" });
  };

  const applyVerifiedUnlock = (result: LicenseVerifyResult) => {
    const keyPreview = result.keyPreview || "PRO";
    const instanceId = result.instanceId ?? null;
    const expiresAt = result.expiresAt ?? null;
    const record: StoredLicenseRecord = {
      keyPreview,
      instanceId,
      sessionToken: result.sessionToken || "",
      expiresAt,
      activatedAt: new Date().toISOString(),
    };
    const saved = record.sessionToken ? saveStoredLicense(record) : false;
    if (!saved) {
      setLicenseNotice(
        "Unlocked for this session only — browser storage is blocked, so re-enter your key if you reload."
      );
    } else {
      setLicenseNotice(null);
    }
    setLicense({ verified: true, keyPreview, instanceId, expiresAt });
    setNowTick(Date.now());
    refreshStoredRecovery();
    setLicenseInput("");
    setLicenseError(null);
    setShowLicenseDrawer(false);
    trackEvent("export_complete", { export_format: "pro_license_activated" });
  };

  const handleActivateLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!licenseInput.trim()) return;
    setVerifyingLicense(true);
    setLicenseError(null);
    const { seq, signal } = beginLicenseRequest();
    const result = await activateLicenseKey(licenseInput, signal);
    // A newer request or a modal close superseded this one — drop the result.
    if (licenseReqSeqRef.current !== seq) return;
    setVerifyingLicense(false);
    if (!result.valid) {
      setLicenseError(result.error || "License key could not be verified.");
      return;
    }
    applyVerifiedUnlock(result);
  };

  const handleReverifyLicense = async () => {
    if (!licenseInput.trim()) return;
    setVerifyingLicense(true);
    setLicenseError(null);
    // Auto-attach the cached device instance so Re-verify never claims an
    // extra Creem slot (kept even when the session itself expired).
    const storedInstanceId = license?.instanceId ?? storedRecovery?.instanceId ?? null;
    const { seq, signal } = beginLicenseRequest();
    const result = await validateLicenseKey(licenseInput, storedInstanceId, signal);
    if (licenseReqSeqRef.current !== seq) return;
    setVerifyingLicense(false);
    if (!result.valid) {
      setLicenseError(result.error || "License key could not be verified.");
      return;
    }
    // Creem's Validate may legitimately return instance: null on success. When
    // this Re-verify carried an EXISTING instance for the same saved device,
    // keep it — only Forget or a successful Release may clear the instanceId.
    // (First-time Activate with a fresh key never passes storedInstanceId, so
    // the newly activated instance stays authoritative there.)
    const nextInstanceId = result.instanceId ?? storedInstanceId ?? null;
    applyVerifiedUnlock({ ...result, instanceId: nextInstanceId });
  };

  const handleForgetLicense = () => {
    // Explicit user intent: delete the ENTIRE local record (metadata included).
    // First kill any in-flight license request (session restore, Activate,
    // Re-verify, Release) and invalidate its callback sequence: a late success
    // response must never call setLicense() and resurrect the entitlement the
    // user just chose to forget.
    activeAbortRef.current?.abort();
    activeAbortRef.current = null;
    licenseReqSeqRef.current += 1;
    clearStoredLicense();
    setLicense(null);
    setStoredRecovery(null);
    setLicenseNotice(null);
    setShowLicenseDrawer(false);
    setNowTick(Date.now());
  };

  const handleReleaseSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    const instanceId = license?.instanceId ?? storedRecovery?.instanceId ?? null;
    if (!instanceId) {
      setReleaseError(
        "No registered device instance was found on this browser. Activate the key here first, then release."
      );
      return;
    }
    setReleasingLicense(true);
    setReleaseError(null);
    const { seq, signal } = beginLicenseRequest();
    const result = await deactivateLicenseKey(releaseInput, instanceId, signal);
    if (licenseReqSeqRef.current !== seq) return;
    setReleasingLicense(false);
    if (!result.valid) {
      setReleaseError(result.error || "Could not release the device slot. Try again.");
      return;
    }
    // Successful release truly freed the Creem slot — wipe the whole record.
    clearStoredLicense();
    setLicense(null);
    setStoredRecovery(null);
    setReleaseInput("");
    setReleaseOpen(false);
    setNowTick(Date.now());
    setLicenseNotice(
      "Device slot released on Creem — you can now activate this key on another browser."
    );
  };

  const switchToFreePreset = () => {
    setTheme("slate");
    if (paperSize === "18x24" || paperSize === "24x36") {
      setPaperSize("letter");
    }
    if (kind === "floor-plan" || kind === "table-numbers") {
      setKind("poster");
    }
    setShowLicenseDrawer(false);
  };

  // Shared Release-device-slot section (used by the unlocked summary card AND
  // the locked recovery-metadata card, so the slot can be freed either way).
  const releaseSection = (
    <>
      {!releaseOpen ? (
        <button
          type="button"
          onClick={() => setReleaseOpen(true)}
          className="w-full rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-semibold text-red-700 hover:bg-red-100"
        >
          Release device slot
        </button>
      ) : (
        <form onSubmit={handleReleaseSlot} className="space-y-2 border-t border-stone-200 pt-2">
          <label className="block text-[11px] font-semibold text-stone-700">
            Enter your original license key to free this device
            <span className="relative mt-1 block">
              <input
                type={showKeyPlain ? "text" : "password"}
                value={releaseInput}
                onChange={(e) => setReleaseInput(e.target.value)}
                placeholder="Paste your Creem license key..."
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 pr-8 text-xs text-stone-900"
              />
              <button
                type="button"
                onClick={() => setShowKeyPlain((v) => !v)}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-stone-400 hover:text-stone-700"
                aria-label={showKeyPlain ? "Hide license key" : "Show license key"}
              >
                {showKeyPlain ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </span>
          </label>
          {releaseError && <p className="text-[11px] text-red-600">{releaseError}</p>}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setReleaseOpen(false);
                setReleaseError(null);
                setReleaseInput("");
              }}
              className="rounded-lg border border-stone-300 px-3 py-2 text-[11px] font-semibold text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={releasingLicense || !releaseInput.trim()}
              className="rounded-lg bg-red-700 px-3 py-2 text-[11px] font-semibold text-white hover:bg-red-800 disabled:opacity-40"
            >
              {releasingLicense ? "Releasing..." : "Release on Creem"}
            </button>
          </div>
        </form>
      )}
    </>
  );

  const licenseInputAttrs = {
    type: showKeyPlain ? "text" : "password",
    value: licenseInput,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setLicenseInput(e.target.value),
    placeholder: "Paste your Creem license key...",
    autoComplete: "off",
    spellCheck: false,
    className:
      "mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs text-stone-900",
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
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-[#faf8f4] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-stone-200 bg-white px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <h2
                id="export-studio-title"
                className="font-serif text-xl font-bold text-stone-900"
              >
                Export &amp; Print Studio
              </h2>
              {isProUnlocked ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#f0f5f2] px-2.5 py-0.5 text-[11px] font-bold text-[#233d32]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Print-Ready Pass Active
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowLicenseDrawer((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-full border border-stone-300 bg-[#faf8f4] px-2.5 py-0.5 text-[11px] font-semibold text-stone-700 hover:border-stone-500"
                >
                  <KeyRound className="h-3 w-3" />
                  Have a license key?
                </button>
              )}
            </div>
            <p className="text-xs text-stone-600">
              Catering CSV, US Letter/A4 rosters, and Minimalist posters are 100% free. Unlock{" "}
              <strong>18×24&quot;/24×36&quot; foam-board posters, Floor Plan PDF, 5×7&quot; table numbers &amp; 6 themes</strong>{" "}
              for {PRO_PASS_PRICE} one-time (no subscription).
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setExportErrorMsg(null);
              onClose();
            }}
            className="rounded-lg p-2 text-stone-500 transition-colors hover:bg-stone-100 hover:text-stone-900"
            aria-label="Close export studio"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="grid flex-1 gap-6 overflow-y-auto p-5 lg:grid-cols-[345px_1fr]">
          {/* Controls Column */}
          <div className="space-y-4">
            {/* 1. Document Type */}
            <div>
              <p className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                1. Document type
              </p>
              <div className="mt-2 grid gap-1.5">
                {[
                  {
                    id: "poster" as const,
                    label: "Entrance Seating Poster",
                    desc: 'US Letter/A4 Free · 18×24" & 24×36" Pro',
                    proOnly: false,
                  },
                  {
                    id: "floor-plan" as const,
                    label: "2D Venue Setup Floor Plan",
                    desc: "Room dims, rental table specs & high chairs",
                    proOnly: true,
                  },
                  {
                    id: "catering" as const,
                    label: "Venue & Catering Roster",
                    desc: "Entrée totals, allergies & notes (Free PDF/CSV)",
                    proOnly: false,
                  },
                  {
                    id: "place-cards" as const,
                    label: "Printable Tent Place Cards",
                    desc: "8 per sheet with cut/fold lines + meal cue",
                    proOnly: false,
                  },
                  {
                    id: "table-numbers" as const,
                    label: '5×7" Table Number Signs',
                    desc: "Matching stationery table signs (2 per sheet)",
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
                          {opt.proOnly ? "UNLOCKED" : "FREE"}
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

            {/* Sort Order (Poster only) */}
            {kind === "poster" && (
              <div>
                <p className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                  Sort order
                </p>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  {[
                    { id: "alphabetical" as const, label: "A–Z Last Name" },
                    { id: "by-table" as const, label: "By Table" },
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
                  Stationery theme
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
                        {t.label}
                      </span>
                      {t.pro && !isProUnlocked && (
                        <Lock className="h-3 w-3 shrink-0 opacity-70" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Server cue toggle on Place Cards */}
            {kind === "place-cards" && (
              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 text-xs font-medium text-stone-800">
                <span>Show server meal &amp; allergy code (B, V, GF, HC)</span>
                <input
                  type="checkbox"
                  checked={showServerCue}
                  onChange={(e) => setShowServerCue(e.target.checked)}
                  className="h-4 w-4 accent-[#3d5a4c]"
                />
              </label>
            )}

            {/* Paper Size */}
            <div>
              <p className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                Print size
              </p>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: "letter", label: "US Letter (8.5×11)", pro: false },
                    { id: "a4", label: "A4 (210×297mm)", pro: false },
                    ...(kind === "poster"
                      ? [
                          { id: "18x24", label: '18×24" Foam Board', pro: true },
                          { id: "24x36", label: '24×36" Large Board', pro: true },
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

            {errorMsg && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {errorMsg}
              </p>
            )}

            {licenseNotice && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                {licenseNotice}
              </p>
            )}

            {/* License Activation Drawer */}
            {showLicenseDrawer && !isProUnlocked && (
              <div
                className="space-y-3 rounded-xl border border-[#3d5a4c]/30 bg-white p-3.5 shadow-sm"
                data-clarity-mask="true"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-stone-900">
                      Print-Ready Pass — {PRO_PASS_PRICE} One-Time
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-stone-600">
                      No subscription. Unlimited last-minute edits &amp; re-downloads for 18×24&quot;/24×36&quot; boards, Floor Plan PDF, 5×7&quot; table numbers, and all 6 themes.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowLicenseDrawer(false)}
                    className="text-stone-400 hover:text-stone-700"
                    aria-label="Close upgrade panel"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {CREEM_CHECKOUT_URL ? (
                  <a
                    href={CREEM_CHECKOUT_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#3d5a4c] px-3 py-2.5 text-xs font-semibold text-white hover:bg-[#2f473c]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Buy Print-Ready Pass ({PRO_PASS_PRICE})
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ) : (
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                    Preview all Pro formats and themes using your own seating chart. Already
                    purchased? Enter your license key below to activate your pass. For purchase
                    enquiries, licensing, or refunds, email{" "}
                    <a
                      href={SUPPORT_MAILTO}
                      className="font-semibold underline hover:text-amber-950"
                    >
                      {SUPPORT_EMAIL}
                    </a>
                    .
                  </p>
                )}

                <form onSubmit={handleActivateLicense} className="space-y-2 pt-1">
                  <label className="block text-[11px] font-semibold text-stone-700">
                    Already purchased? Enter your license key
                    <span className="relative mt-1 block">
                      <input {...licenseInputAttrs} />
                      <button
                        type="button"
                        onClick={() => setShowKeyPlain((v) => !v)}
                        className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-stone-400 hover:text-stone-700"
                        aria-label={showKeyPlain ? "Hide license key" : "Show license key"}
                      >
                        {showKeyPlain ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </span>
                  </label>
                  {licenseError && (
                    <p className="text-[11px] text-red-600">{licenseError}</p>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="submit"
                      disabled={verifyingLicense || !licenseInput.trim()}
                      className="rounded-lg bg-stone-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
                      title="Activate on this device (uses one Creem device slot)"
                    >
                      {verifyingLicense ? "Verifying..." : "Activate Key"}
                    </button>
                    <button
                      type="button"
                      onClick={handleReverifyLicense}
                      disabled={verifyingLicense || !licenseInput.trim()}
                      className="rounded-lg border border-stone-300 px-3 py-2 text-xs font-semibold text-stone-700 hover:border-stone-500 disabled:opacity-40"
                      title="Re-verify without consuming an extra device slot"
                    >
                      Re-verify Existing Key
                    </button>
                  </div>
                  <p className="text-[10px] leading-relaxed text-stone-400">
                    &quot;Activate Key&quot; registers this browser as a new device. &quot;Re-verify
                    Existing Key&quot; validates your key without claiming another device slot.
                  </p>
                </form>
              </div>
            )}

            {/* Active License Summary & Device Lifecycle */}
            {isProUnlocked && license && (
              <div
                className="space-y-2 rounded-xl border border-[#3d5a4c]/30 bg-white p-3.5 shadow-sm"
                data-clarity-mask="true"
              >
                <p className="text-xs font-bold text-stone-900">
                  Print-Ready Pass active — key {license.keyPreview}
                </p>
                <p className="text-[11px] leading-relaxed text-stone-600">
                  {license.instanceId
                    ? "This browser holds a registered Creem device instance."
                    : "Verified against your Creem license."}
                  {license.expiresAt
                    ? ` Unlock session valid until ${new Date(license.expiresAt).toLocaleDateString()}.`
                    : ""}
                </p>
                <button
                  type="button"
                  onClick={handleForgetLicense}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-[11px] font-semibold text-stone-700 hover:border-stone-500"
                >
                  Forget on this browser
                </button>
                <p className="text-[10px] leading-relaxed text-stone-400">
                  Forgetting clears this browser&apos;s saved unlock only — your Creem device
                  slot stays in use until you release it below.
                </p>
                {releaseSection}
              </div>
            )}

            {/* Device recovery metadata (locked): the Creem slot for this browser
                survives an expired session so Re-verify / Release still work. */}
            {!isProUnlocked && storedRecovery?.instanceId && (
              <div
                className="space-y-2 rounded-xl border border-stone-300 bg-white p-3.5 shadow-sm"
                data-clarity-mask="true"
              >
                <p className="text-xs font-bold text-stone-900">
                  Previously activated device
                  {storedRecovery.keyPreview ? ` — key ${storedRecovery.keyPreview}` : ""}
                </p>
                <p className="text-[11px] leading-relaxed text-stone-600">
                  Your unlock is not active right now. Re-verify your license key to restore it
                  without claiming another device slot, or release this slot to activate the key
                  on a different browser.
                </p>
                <button
                  type="button"
                  onClick={() => setShowLicenseDrawer(true)}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-[11px] font-semibold text-stone-700 hover:border-stone-500"
                >
                  Re-verify my license key
                </button>
                {releaseSection}
              </div>
            )}

            {/* Persistent support & terms line (visible whether locked,
                recovering, or unlocked) */}
            <p className="pt-1 text-center text-[10px] leading-relaxed text-stone-400">
              Support:{" "}
              <a
                href={SUPPORT_MAILTO}
                className="underline hover:text-stone-700"
              >
                {SUPPORT_EMAIL}
              </a>{" "}
              ·{" "}
              <Link
                href="/terms#refunds"
                className="underline hover:text-stone-700"
              >
                Terms &amp; 14-day refunds
              </Link>
            </p>

            {/* Primary Download Actions */}
            <div className="space-y-2 pt-1">
              {requiresProPass ? (
                <>
                  <button
                    type="button"
                    onClick={() => setShowLicenseDrawer(true)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#3d5a4c] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#2f473c]"
                  >
                    <Sparkles className="h-4 w-4" />
                    {CREEM_CHECKOUT_URL
                      ? `Unlock Print-Ready Pass — ${PRO_PASS_PRICE} One-Time`
                      : "Preview Pro & Activate a License"}
                  </button>
                  <button
                    type="button"
                    onClick={switchToFreePreset}
                    className="w-full rounded-lg py-1.5 text-center text-[11px] font-semibold text-stone-600 underline hover:text-stone-900"
                  >
                    Or switch to Free US Letter Minimal PDF
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleDownloadPdf}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-stone-900 px-4 py-3 text-sm font-semibold text-[#faf8f4] transition-colors hover:bg-stone-800 disabled:opacity-60"
                >
                  <Printer className="h-4 w-4" />
                  {busy
                    ? "Preparing PDF..."
                    : isProSelection
                      ? `Download Print-Ready PDF (${totalPages} ${totalPages === 1 ? "page" : "pages"})`
                      : `Download Free PDF (${totalPages} ${totalPages === 1 ? "page" : "pages"})`}
                </button>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy || requiresProPass}
                  onClick={handleDownloadPng}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-xs font-semibold text-stone-800 hover:bg-stone-50 disabled:opacity-45"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  Page PNG
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCsv}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-xs font-semibold text-stone-800 hover:bg-stone-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Catering CSV (Free)
                </button>
              </div>
            </div>
          </div>

          {/* Live Canvas Preview */}
          <div className="flex flex-col items-center rounded-2xl border border-stone-200 bg-stone-200/60 p-4">
            <div className="mb-3 flex w-full items-center justify-between text-xs text-stone-600">
              <span className="font-medium">
                Live preview · Page {safePreviewPage + 1} of {totalPages}
                {requiresProPass
                  ? " · Pro Preview"
                  : isProSelection
                    ? " · Print-Ready Pro"
                    : " · Free & Clean"}
              </span>
              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePreviewPage === 0}
                    onClick={() => setPreviewPage(Math.max(0, safePreviewPage - 1))}
                    className="rounded-md border border-stone-300 bg-white px-2.5 py-1 font-medium text-stone-700 disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={safePreviewPage >= totalPages - 1}
                    onClick={() =>
                      setPreviewPage(Math.min(totalPages - 1, safePreviewPage + 1))
                    }
                    className="rounded-md border border-stone-300 bg-white px-2.5 py-1 font-medium text-stone-700 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>

            <div className="flex max-h-[68vh] w-full flex-1 items-center justify-center overflow-hidden">
              <canvas
                ref={previewCanvasRef}
                data-clarity-mask="true"
                className="max-h-[68vh] w-auto max-w-full rounded-lg border border-stone-300 bg-white shadow-md"
              />
            </div>

            <p className="mt-3 flex items-center gap-1.5 text-center text-[11px] text-stone-500">
              <Download className="h-3 w-3 shrink-0" />
              {kind === "poster" && (paperSize === "18x24" || paperSize === "24x36")
                ? `Sized to exact ${paperSize === "18x24" ? '18×24"' : '24×36"'} physical inches for Staples, FedEx Office, or Walgreens matte foam board.`
                : "Rendered locally in your browser with zero server uploads."}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
