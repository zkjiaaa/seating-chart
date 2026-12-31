import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { runInNewContext } from "node:vm";
import { getPlannerCopy, type PlannerCopyKey } from "../src/lib/i18n/planner";

const component = (name: string) => readFileSync(`src/components/${name}.tsx`, "utf8");
const planner = component("SeatingPlanner");
const landing = component("SeatingLandingPage");
const script = landing.split("__html: `")[1].split("` }}")[0].replace(/var preset = .*;/, 'var preset = "party";');
const hint = "seating215lab:has-cloud-session";
const plansHint = "seating215lab:has-cloud-plans";
const active = "seating215lab:v1:active-cloud:owner";
const draft = "seating215lab:v1:party";
const meta = "seating215lab:v1:meta:party";

function hidden(data: Record<string, string> = {}, hash = "", search = "", pending = false) {
  const attrs = new Map([["data-seating-hide-sample", "stale"]]);
  runInNewContext(script, {
    window: { location: { hash, search } },
    localStorage: {
      length: Object.keys(data).length, key: (i: number) => Object.keys(data)[i],
      getItem: (key: string) => data[key] ?? null,
    },
    sessionStorage: { getItem: (key: string) => pending && key === "seating215lab:pending-return" },
    document: { documentElement: { setAttribute: attrs.set.bind(attrs), removeAttribute: attrs.delete.bind(attrs) } },
  });
  return attrs.get("data-seating-hide-sample");
}

test("prepaint distinguishes fresh, shared and returning sessions", () => {
  assert.ok(landing.indexOf("<script") < landing.indexOf("<SeatingPlanner"));
  assert.equal(hidden(), undefined);
  for (const hash of ["#plan=abc", "#f=abc"]) assert.equal(hidden({}, hash), "1");
  assert.equal(hidden({}, "", "?a=1&justUnlocked"), "1");
  assert.equal(hidden({}, "", "", true), "1");
  assert.equal(hidden({ [active]: "old" }), "1");
  assert.equal(hidden({ [active]: "old", [hint]: "0" }), undefined);
  assert.equal(hidden({ [draft]: "{", [hint]: "1" }), "1");
  assert.equal(hidden({ [plansHint]: "0", [hint]: "1", [active]: "old" }), undefined);
  assert.equal(hidden({ [plansHint]: "1", [hint]: "0" }), "1");
  assert.equal(hidden({ [plansHint]: "0" }, "#plan=abc"), "1");
  assert.equal(hidden({ [plansHint]: "0" }, "", "", true), "1");
  const auth = component("AuthProvider");
  assert.ok(auth.includes(hint));
  assert.ok(auth.includes(`removeItem("${plansHint}")`));
  assert.ok(planner.includes(`setItem("${plansHint}", available.length > 0 ? "1" : "0")`));
  assert.match(auth, /setItem\(CLOUD_SESSION_HINT_KEY, authenticated \? "1" : "0"\)/);
  assert.match(auth, /const resetSession[\s\S]*?setItem\(CLOUD_SESSION_HINT_KEY, "0"\)/);
});

test("only matching sample metadata preserves the guide for a stored draft", () => {
  for (const broken of ["{", '{"guests":[]}', '{"guests":[],"tables":{}}', '{"tables":[]}']) {
    assert.equal(hidden({ [draft]: broken }), undefined);
  }
  const plan = JSON.stringify({ guests: [], tables: [], updatedAt: "now" });
  assert.equal(hidden({ [draft]: plan, [plansHint]: "0" }), "1");
  assert.equal(hidden({ [draft]: plan }), "1");
  assert.equal(hidden({ [draft]: plan, [meta]: JSON.stringify({ sampleGuestsActive: true, updatedAt: "then" }) }), "1");
  assert.equal(hidden({ [draft]: plan, [meta]: JSON.stringify({ sampleGuestsActive: true, updatedAt: "now" }) }), undefined);
});

test("authentication preserves the first frame until the cloud list resolves", async () => {
  const expression = planner.split("const showSampleGuide =")[1].split(";")[0];
  const init = planner.split("// Hydrate from localStorage")[1].split("useEffect(() => {")[1].split("const readShareHash")[0];
  const cases: Record<string, string>[] = [{}, { [plansHint]: "0", [hint]: "1" }, { [plansHint]: "1" }];
  for (const data of cases) {
    let attr = hidden(data);
    const firstFrame = attr !== "1";
    const state = {
      isSampleMode: true, userId: null as string | null, showSampleWhileLoading: false,
      cloudHydrationDone: false, cloudListLoaded: false, cloudPlans: [] as string[],
    };
    const visible = () => attr !== "1" && runInNewContext(expression, state);
    assert.equal(visible(), firstFrame);
    runInNewContext(init, {
      document: { documentElement: { getAttribute: (key: string) => key === "data-seating-hide-sample" ? attr : null } },
      queueMicrotask,
      setShowSampleWhileLoading(value: boolean) { state.showSampleWhileLoading = value; },
    });
    attr = undefined;
    await Promise.resolve();
    state.userId = "owner";
    assert.equal(visible(), firstFrame);
    state.cloudListLoaded = true;
    state.cloudHydrationDone = true;
    if (!firstFrame) state.cloudPlans.push("saved");
    assert.equal(visible(), firstFrame);
    state.cloudPlans = ["saved"];
    assert.equal(visible(), false);
    state.cloudPlans = [];
    assert.equal(visible(), true);
    state.cloudListLoaded = false;
    assert.equal(visible(), false);
  }
});

test("prehide lasts through the current cloud request and covers both guide surfaces", () => {
  assert.match(component("HtmlShell"), /<html\s+suppressHydrationWarning/);
  assert.ok(readFileSync("src/app/globals.css", "utf8").includes('html[data-seating-hide-sample="1"] [data-sample-prehide="1"] {\n  display: none;'));
  assert.match(planner, /hydrationOwner !== userId[\s\S]*?setCloudListLoaded\(false\)/);
  assert.match(planner, /async function hydrateCloud[\s\S]*?setCloudListLoaded\(false\)[\s\S]*?await listCloudPlans[\s\S]*?if \(!current\(\)\) return;[\s\S]*?setCloudListLoaded\(true\)/);
  assert.equal(planner.split("setCloudListLoaded(true)").length, 2);
  assert.match(planner, /hydrationOwner !== userId[\s\S]*?setCloudHydrationDone\(false\)/);
  assert.match(planner, /finally {\s+if \(current\(\)\) setCloudHydrationDone\(true\)/);
  assert.match(planner, /hydrated && \(authStatus === "anonymous" \|\| authStatus === "offline" \|\|\s+\(authStatus === "authenticated" && cloudHydrationDone\)/);
  assert.equal(planner.split('removeAttribute("data-seating-hide-sample")').length, 3);
  assert.equal(component("Navbar").split("function Account")[1].split("</details>")[0].match(/\bh-10\b/g)?.length, 3);
  assert.ok(planner.includes("print-hide flex min-h-9"));
  assert.ok(planner.includes("max-sm:hidden mt-1 flex min-h-8"));
});

test("both sample guides order actions consistently and blank restores guest input focus", () => {
  const guides = planner.split('data-sample-prehide="1"').slice(1);
  assert.equal(guides.length, 2);
  for (const guide of guides) assert.match(guide.split("</div>")[0], /Sample \(\{0\}\)[\s\S]*Paste List[\s\S]*Import CSV[\s\S]*Start Blank/);
  assert.ok(planner.includes("showSampleGuide && !studioMode"));
  assert.match(planner, /startBlank\(\);\s+setGuestSidebarCollapsed\(false\);\s+requestAnimationFrame\(\(\) => addGuestInputRef.current\?\.focus/);
  assert.ok(planner.includes("ref={addGuestInputRef}"));
  for (const action of ["starter_paste_list", "starter_import_csv"]) {
    assert.ok(planner.includes(`if (isSampleMode && !sharedPreviewRef.current) {
      trackEvent("planner_action", { action_type: "${action}", preset_id: activePlan.presetId }`));
  }
});

test("empty list and filtered list have distinct actions", () => {
  assert.match(planner, /activePlan.guests.length === 0 \? \(\s+<div[^>]+>\s+<p[^>]+>\{copy.t\("No guests yet"\)[\s\S]*?Paste Guest List[\s\S]*?Import CSV[\s\S]*?Or add guests one by one above.[\s\S]*?: filteredGuests.length === 0[\s\S]*?No guests match this filter/);
});

test("sample removal and bulk seating use current guests in the original workspace", () => {
  assert.match(planner, /const wasSample = isSampleMode;\s+const sampleIds = new Set\(activePlan.guests.map\(g => g.id\)\)[\s\S]*?wasSample && sampleIds.size > 0[\s\S]*?activePlanRef.current.guests;\s+const remaining = guests.filter\(g => !sampleIds.has\(g.id\)\)[\s\S]*?Cleared \{0\} sample guests.", removed\), undoToastAction/);
  assert.equal(planner.split("isWorkspaceBusy() || currentWorkspaceKey() !== expectedWorkspace").length, 3);
  assert.ok(planner.includes('isSampleMode ? copy.format("Replace {0} sample guests", activePlan.guests.length)'));
  assert.match(planner, /bulkReplace && activePlan.guests.length > 0\s+\? copy.format\("Replace with \{0\} Guests", bulkIncomingCount\)/);
  assert.match(planner, /toAdd.length > 0 \? {\s+label: copy.t\("Auto-Seat"\)[\s\S]*?setToast\(null\);\s+setMobileTab\("floor"\);\s+handleAutoSeatUnseated\(\)/);
  assert.match(planner, /const handleAutoSeatUnseated = \(\) => {\s+const activePlan = activePlanRef.current/);
});

test("bulk button counts only guests that fit", () => {
  const expression = planner.split("const bulkIncomingCount = ")[1].split(";")[0];
  const count = (replace: boolean, current: number) => runInNewContext(expression, {
    bulkReplace: replace, bulkParsedPreview: { length: 430 }, activePlan: { guests: { length: current } },
  });
  assert.equal(count(true, 400), 400);
  assert.equal(count(false, 390), 10);
  assert.equal(count(false, 400), 0);
  assert.ok(planner.includes("disabled={bulkIncomingCount === 0}"));
  assert.ok(planner.includes('{copy.t("Add")} {bulkIncomingCount}'));
});

async function failureScenario(expired = false) {
  const guard = planner.split("const hasImportInProgress = ")[1].split(";")[0];
  const start = planner.indexOf("async function hydrateCloud");
  const hydrate = planner.slice(start, planner.indexOf("\n  useLayoutEffect", start));
  const retry = planner.split("const retryDeferredFailure = useEffectEvent(")[1].split("\n  });")[0] + "}";
  const bulk = { current: true }, csv = { current: true }, preview = { current: true };
  const deferred = { current: null };
  let taken = 0;
  let workspace = "current";
  const edits = { current: expired }, origin = { current: expired ? "local" : "sample" };
  const s = { owner: "a", dirty: 0, hydration: "idle" };
  const requests: string[] = [];
  let rows: { id: string }[] = [];
  const context = {
    AbortController, listControllerRef: {}, listEpochRef: { current: 0 },
    cloudSessionGuard: () => () => true, waitForPendingCloudSaves() {},
    sharedPreviewRef: {}, localeCloudRecoveryRef: {}, listWriteSeqRef: { current: 0 },
    deletedPlanIdsRef: { current: [] }, syncIntentRef: {}, defaultPreset: "party",
    setCloudListLoaded() {}, setCloudHydrationDone() {}, setLoadFailed() {},
    saveCloudPlansHint() {}, compareCloudPlanSummaries: () => 0,
    listCloudPlans(_: AbortSignal, owner: string) {
      requests.push(owner);
      return { plans: [{ id: "saved", presetId: "party" }] };
    },
    setCloudPlans(update: (previous: typeof rows) => typeof rows) { rows = update(rows); },
    bulkOpenRef: bulk, csvImportInFlightRef: csv, csvPreviewOpenRef: preview,
    deferredFailureRetryRef: deferred, session: { current: s }, userId: "a",
    hasUserEditsRef: edits, planOriginRef: origin, recoveryRef: { current: expired ? { userId: "a", planJson: '{"name":"expired"}' } : undefined },
    planRevisionRef: { current: 3 }, sessionMutatedRef: { current: false },
    validateImportedPlan: (plan: { name: string }) => plan.name,
    resumeCloudSave() {}, clearExpiredCloudRecovery() {}, setPromptMigration() {},
    recovering: false, setSelectedGuestIds() {}, edited() {},
    applyLocal(snapshot: { plan: { name: string } }) { workspace = snapshot.plan.name; },
    closePreview() {}, syncStatus() {}, setRecovering() {},
    takePendingCloudFailure() { taken++; return expired ? undefined : { plan: "pending", status: "error" }; },
    replaceWorkspace(snapshot: { plan: string }) { workspace = snapshot.plan; },
  };
  const edit = planner.slice(planner.indexOf("  const applySnapshot ="), planner.indexOf("  const commitPlan ="));
  const { hydrateCloud, retryNow, applySnapshot } = runInNewContext(`
    const hasImportInProgress = ${guard};
    ${ts.transpile(hydrate, { target: ts.ScriptTarget.ES2022 })}
    ${ts.transpile(edit, { target: ts.ScriptTarget.ES2022 })}
    ({ hydrateCloud, applySnapshot, retryNow: ${retry} })
  `, context);
  await hydrateCloud("a");
  assert.equal(deferred.current, "a");
  return { s, applySnapshot, requests, get rows() { return rows; }, bulk, csv, preview, context, edits, origin, deferred, hydrateCloud, retryNow,
    get taken() { return taken; }, get workspace() { return workspace; } };
}

test("guest toast actions capture the workspace after commit and survive edits until a plan switch", async () => {
  for (const handler of ["handleAddGuest", "handleImportBulkGuests"]) {
    const body = planner.split(`const ${handler} =`)[1].split("\n  };")[0];
    assert.match(body, /if \(!commitGuests\([^\n]+\)\) return;\s+const expectedWorkspace = currentWorkspaceKey\(\);/);
    assert.ok(body.includes("currentWorkspaceKey() !== expectedWorkspace"));
  }

  const { context, applySnapshot } = await failureScenario();
  const key = planner.split("function currentWorkspaceKey() {")[1].split("\n  }")[0];
  const invalidate = planner.split("const invalidateActivePlan = useCallback(")[1].split("\n  },")[0];
  const { currentWorkspaceKey, invalidateActivePlan } = runInNewContext(`({
    currentWorkspaceKey() { ${key} },
    invalidateActivePlan: ${invalidate} }
  })`, {
    ...context, session: { current: { epoch: 1 } }, workspaceRef: { current: { workspaceEpoch: 2 } },
    clearFloorplanOverlay() {}, setWorkspaceEpoch() {}, setCanvasSelection() {}, importSeqRef: { current: 0 },
  });
  const expectedWorkspace = currentWorkspaceKey();
  for (const name of ["first", "second"]) {
    applySnapshot({ plan: { name } });
    assert.equal(context.planRevisionRef.current, 3);
    assert.equal(currentWorkspaceKey(), expectedWorkspace);
    assert.equal(context.sessionMutatedRef.current, true);
  }
  invalidateActivePlan();
  assert.equal(context.planRevisionRef.current, 4);
  assert.notEqual(currentWorkspaceKey(), expectedWorkspace);
  assert.equal(context.sessionMutatedRef.current, false);
});

test("imports defer recovery while My Charts loads without binding a chart", async () => {
  const scenario = await failureScenario();
  assert.deepEqual(scenario.requests, ["a"]);
  assert.equal(scenario.s.hydration, "ready");
  assert.equal(scenario.rows[0]?.id, "saved");
  assert.equal(scenario.taken, 0);
  assert.equal(scenario.workspace, "current");
});

test("cancelling imports restores the pending failure only after all guards clear for the same owner", async () => {
  const scenario = await failureScenario();
  const { bulk, csv, preview, context, retryNow } = scenario;
  bulk.current = false;
  retryNow();
  csv.current = false;
  retryNow();
  preview.current = false;
  context.userId = "b";
  retryNow();
  assert.equal(scenario.taken, 0);
  context.userId = "a";
  retryNow();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(scenario.taken, 1);
  assert.equal(scenario.workspace, "pending");
});

test("expired cloud recovery can replace a hydrated local draft until this session edits or imports", async () => {
  for (const action of ["cancel", "edit", "import"]) {
    const scenario = await failureScenario(true);
    const { context, retryNow } = scenario;
    scenario.bulk.current = scenario.csv.current = scenario.preview.current = false;
    if (action === "edit") scenario.applySnapshot({ plan: { name: "edited" } });
    if (action === "import") context.sessionMutatedRef.current = true;
    retryNow();
    await new Promise(resolve => setImmediate(resolve));
    if (action === "cancel") {
      assert.equal(scenario.workspace, "expired");
      assert.equal(context.recoveryRef.current, undefined);
    } else {
      assert.equal(scenario.deferred.current, null);
      await scenario.hydrateCloud("a");
      assert.equal(scenario.taken, 0);
      assert.equal(scenario.workspace, action === "edit" ? "edited" : "current");
      assert.ok(context.recoveryRef.current);
    }
  }
});

test("committed imports block deferred retries and in-flight cloud failure recovery", async () => {
  for (const [edited, origin] of [[true, "local"], [true, "sample"], [false, "cloud"]] as const) {
    const scenario = await failureScenario();
    scenario.bulk.current = scenario.csv.current = scenario.preview.current = false;
    scenario.context.sessionMutatedRef.current = true;
    scenario.edits.current = edited;
    scenario.origin.current = origin;
    scenario.retryNow();
    assert.equal(scenario.deferred.current, null);
    // A hydration already waiting for pending saves must recheck the workspace too.
    await scenario.hydrateCloud("a");
    assert.equal(scenario.taken, 0);
    assert.equal(scenario.workspace, "current");
  }
});

test("picker cancellation, stale callbacks and failed reads cannot release a newer CSV guard", () => {
  assert.ok(planner.includes('!s.switching &&\n        !hasImportInProgress()'));
  assert.match(planner, /ref={csvInputRef}[\s\S]*?onClick={beginCsvPick}\s+onChange={handleCsvFile}/);
  const handlers = planner.slice(planner.indexOf("  function clearCsvInFlight"), planner.indexOf("  const selectTable ="));
  const flight = { current: null as null | { phase: string } };
  const readers: Reader[] = [];
  class Reader {
    onload!: () => void;
    onabort!: () => void;
    onerror!: () => void;
    readAsText() { readers.push(this); }
  }
  let workspace = "a";
  let previews = 0;
  let finished = 0;
  const revision = { current: 0 };
  const { beginCsvPick, handleCsvFile } = runInNewContext(ts.transpile(handlers, { target: ts.ScriptTarget.ES2022 }) + "\n({beginCsvPick, handleCsvFile})", {
    deferredFailureRetryRef: { current: "owner" }, setCsvFinishedToken() { finished++; },
    csvImportInFlightRef: flight, csvImportSeqRef: { current: 0 }, importSeqRef: { current: 0 },
    planRevisionRef: revision, currentWorkspaceKey: () => workspace, isWorkspaceBusy: () => false,
    FileReader: Reader, MAX_IMPORT_FILE_BYTES: 100, setCsvPreviewState() {}, showToast() {}, copy: getPlannerCopy("en"),
    openPreview() { assert.equal(flight.current?.phase, "reading"); previews++; },
  });
  const pick = () => {
    const currentTarget = { oncancel() {} };
    beginCsvPick({ currentTarget });
    return currentTarget.oncancel;
  };
  const change = (size = 10) => handleCsvFile({ target: { files: [{ size }] } });
  change();
  pick()();
  assert.equal(finished, 1);
  pick(); workspace = "b"; change();
  pick(); revision.current++; change();
  pick(); change(101);
  assert.equal(readers.length, 0);
  assert.equal(flight.current, null);
  const cancel = pick();
  change();
  pick(); cancel(); change();
  readers[0].onload();
  readers[0].onabort();
  readers[0].onerror();
  assert.equal(previews, 0);
  assert.equal(finished, 4);
  readers[1].onload();
  assert.equal(previews, 1);
  assert.equal(flight.current, null);
  pick(); change(); readers[2].onerror();
  assert.equal(flight.current, null);
  pick(); change(); readers[3].onabort();
  assert.equal(flight.current, null);
});

test("all onboarding labels have English and Chinese copy with matching placeholders", () => {
  const keys: PlannerCopyKey[] = ["Paste List", "Sample ({0})", "No guests yet", "Paste Guest List",
    "Or add guests one by one above.", "Added {0} · {1} sample guests still shown", "Clear sample",
    "Cleared {0} sample guests.", "Replace {0} sample guests", "Replace with {0} Guests", "Auto-Seat"];
  for (const key of keys) {
    assert.ok(planner.includes(JSON.stringify(key)));
    assert.equal(getPlannerCopy("en").t(key), key);
    const zh = getPlannerCopy("zh").t(key);
    assert.match(zh, /\p{Script=Han}/u);
    assert.deepEqual(zh.match(/\{\d+\}/g), key.match(/\{\d+\}/g));
  }
});
