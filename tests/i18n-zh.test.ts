import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { normalizeAppPath, stripLocalePrefix, buildLocalePath, switchLocalePath, getLocaleFromPathname,
  saveLocaleSwitchSnapshot, peekLocaleSwitchSnapshot, consumeLocaleSwitchSnapshot } from "@/lib/i18n/types";
import { ALLOWED_APP_PATHS } from "@/lib/pricing";
import { ALLOWED_APP_PATHS as backendPaths } from "../functions/_shared/config";
import { savePendingReturn, peekPendingReturn, peekActivePendingReturn, consumePendingReturn, rememberCheckout, buildGoogleLoginUrl } from "@/lib/auth-client";
import { buildSeatFinderPath } from "@/lib/seat-finder";

test("locale paths normalize and switch without duplicate prefixes", () => {
  assert.equal(normalizeAppPath(""), "/");
  assert.equal(normalizeAppPath("/"), "/");
  assert.equal(normalizeAppPath("/zh/"), "/zh");
  assert.equal(normalizeAppPath("/zh/pricing/"), "/zh/pricing");
  assert.equal(stripLocalePrefix("/zh/"), "/");
  assert.equal(stripLocalePrefix("/zh/pricing/"), "/pricing");
  assert.equal(getLocaleFromPathname("/zhong"), "en");
  assert.equal(getLocaleFromPathname("/zh/"), "zh");
  assert.equal(buildLocalePath("zh", "pricing/"), "/zh/pricing");
  assert.equal(buildLocalePath("zh", "/zh/zh/pricing/"), "/zh/pricing");
  assert.equal(buildLocalePath("en", "/zh"), "/");
  assert.equal(switchLocalePath("/zh/pricing/", "en"), "/pricing");
  assert.equal(switchLocalePath("/checkout-return", "zh"), "/zh");
  assert.deepEqual(ALLOWED_APP_PATHS, backendPaths);
  assert.equal(new Set(ALLOWED_APP_PATHS).size, 12);
  assert.equal(buildGoogleLoginUrl("/zh/pricing/"), "/api/auth/google?next=/zh/pricing");
  assert.equal(buildGoogleLoginUrl("/pricing#plan=private"), "/api/auth/google?next=/");
  assert.equal(buildGoogleLoginUrl("//example.org"), "/api/auth/google?next=/");
});

test("expired Chinese payment intent cannot reactivate through retained cloud recovery", t => {
  const storage = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  } });
  t.after(() => { if (original) Object.defineProperty(globalThis, "sessionStorage", original); else Reflect.deleteProperty(globalThis, "sessionStorage"); });
  const recovery = { userId: "user", planId: "plan", revision: 1, clientDraftId: null, planJson: "{}" };
  const key = "seating215lab:pending-return";
  savePendingReturn({ pathname: "/zh/pricing", reopenExport: false, expiredCloudRecovery: recovery });
  assert.equal(peekActivePendingReturn()?.pathname, "/zh/pricing");
  const expired = JSON.parse(storage.get(key)!);
  expired.savedAt = Date.now() - 30 * 60_000;
  storage.set(key, JSON.stringify(expired));
  assert.equal(peekActivePendingReturn(), null);
  assert.deepEqual(consumePendingReturn()?.expiredCloudRecovery, recovery);
  assert.equal(peekPendingReturn()?.intentActive, false);
  assert.equal(peekActivePendingReturn(), null);
  assert.equal(rememberCheckout("checkout_new"), "/");
  assert.equal(peekActivePendingReturn()?.pathname, "/");
  assert.deepEqual(peekPendingReturn()?.expiredCloudRecovery, recovery);
  const pending = storage.get(key);
  saveLocaleSwitchSnapshot({ targetPathname: "/zh/", sharedHash: "#f=abc", sharedPlanSnapshot: "{}" });
  assert.equal(storage.get(key), pending);
  assert.equal(peekLocaleSwitchSnapshot()?.targetPathname, "/zh");
  savePendingReturn({ pathname: "/", reopenExport: false, intentActive: false });
  assert.equal(peekLocaleSwitchSnapshot()?.sharedHash, "#f=abc");
  assert.equal(consumeLocaleSwitchSnapshot()?.sharedPlanSnapshot, "{}");
  assert.equal(peekLocaleSwitchSnapshot(), null);
  saveLocaleSwitchSnapshot({ targetPathname: "/", sharedPlanSnapshot: "界".repeat(180_000) });
  assert.equal(peekLocaleSwitchSnapshot()?.sharedPlanSnapshot, undefined);
  const snapshotKey = "seating215lab:locale-switch";
  assert.equal(storage.has(snapshotKey), false);
  assert.equal(saveLocaleSwitchSnapshot({ targetPathname: "/", sharedPlanSnapshot: "{}" }), true);
  const snapshot = JSON.parse(storage.get(snapshotKey)!);
  storage.set(snapshotKey, JSON.stringify({ ...snapshot, savedAt: Date.now() - 5 * 60_000 }));
  assert.equal(peekLocaleSwitchSnapshot(), null);
  assert.equal(peekActivePendingReturn(), null);
});

test("Chinese finder links and QR sign use localized text without adding baselines", async () => {
  assert.equal(buildSeatFinderPath("abc"), "/find#f=abc");
  assert.equal(buildSeatFinderPath("abc", "zh"), "/zh/find#f=abc");
  const source = await readFile(new URL("../src/lib/seat-finder.ts", import.meta.url), "utf8");
  assert.match(source, /扫码查询您的座位/);
  assert.equal((source.match(/ctx.fillText\(/g) || []).length, 3);
});

test("Chinese QR sign draws three text lines outside the matrix", async t => {
  const { buildSeatFinderQr, renderQrSignPng } = await import("@/lib/seat-finder");
  const qr = buildSeatFinderQr("https://seating.215lab.com/zh/find#f=abc");
  assert.equal(qr.ok, true);
  if (!qr.ok) return;
  const lines: { text: string; y: number }[] = [];
  const rects: number[][] = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({
      fillStyle: "", textAlign: "", font: "",
      fillRect: (...args: number[]) => rects.push(args),
      fillText: (text: string, x: number, y: number) => lines.push({ text, y }),
    }),
    toBlob: (callback: (blob: Blob) => void) => callback(new Blob(["png"], { type: "image/png" })),
  };
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => canvas } });
  t.after(() => { if (original) Object.defineProperty(globalThis, "document", original); else Reflect.deleteProperty(globalThis, "document"); });
  const png = await renderQrSignPng(qr, "婚宴", "欢迎光临", "zh");
  assert.equal(png.type, "image/png");
  assert.equal(lines.length, 3);
  assert.equal(lines[2].text, "扫码查询您的座位");
  const scale = Math.floor(1080 / qr.matrix.length);
  const side = scale * qr.matrix.length;
  const top = 150 + Math.floor((1200 - side) / 2);
  assert.ok(lines.every(line => line.y < top || line.y > top + side));
  assert.ok(rects.length > 1);
});

test("Chinese finder is excluded from telemetry and SEO discovery", async () => {
  const { default: sitemap } = await import("@/app/sitemap");
  assert.equal(sitemap().length, 16);
  assert.ok(sitemap().every(entry => !entry.url.includes("/find") && !entry.url.includes("/checkout-return")));
  const shell = await readFile(new URL("../src/components/HtmlShell.tsx", import.meta.url), "utf8");
  assert.equal(shell.split('p==="/zh/find"').length - 1, 3);
  const page = await readFile(new URL("../src/app/zh/find/page.tsx", import.meta.url), "utf8");
  assert.match(page, /index: false, follow: false/);
});

test("locale snapshot failure blocks persistence and auth_error preserves expired recovery", () => {
 const original = Object.getOwnPropertyDescriptor(globalThis,"sessionStorage");
 const records = new Map<string,string>();
 const store = {getItem:(k:string)=>records.get(k)??null,setItem:(k:string,v:string)=>{records.set(k,v);},removeItem:(k:string)=>{records.delete(k);}};
 Object.defineProperty(globalThis,"sessionStorage",{configurable:true,value:store});
 try {
  assert.equal(saveLocaleSwitchSnapshot({targetPathname:"/",sharedPlanSnapshot:"x".repeat(512*1024)}),false);
  assert.equal(peekLocaleSwitchSnapshot(),null);
  const set = store.setItem;store.setItem=()=>{throw new Error("quota");};
  assert.equal(saveLocaleSwitchSnapshot({targetPathname:"/",sharedPlanSnapshot:"{}"}),false);store.setItem=set;
  const key="seating215lab:pending-return";
  const recovery={userId:"user",planId:"plan",revision:1,clientDraftId:null,planJson:"{}"};
  records.set(key,JSON.stringify({pathname:"/zh/",savedAt:Date.now(),reopenExport:false,expiredCloudRecovery:recovery}));
  assert.equal(peekPendingReturn()?.pathname,"/zh");assert.ok(records.has(key));
  records.set(key,JSON.stringify({...peekPendingReturn(),savedAt:Date.now()-30*60_000}));
  const pending=peekPendingReturn()!;
  savePendingReturn({...pending,autoCheckout:false,syncIntent:false});
  assert.equal(peekActivePendingReturn(),null);assert.deepEqual(peekPendingReturn()?.expiredCloudRecovery,recovery);
  records.set(key,JSON.stringify({...pending,pathname:"/invalid"}));
  assert.equal(peekPendingReturn()?.intentActive,false);assert.deepEqual(peekPendingReturn()?.expiredCloudRecovery,recovery);
 } finally {if(original)Object.defineProperty(globalThis,"sessionStorage",original);else Reflect.deleteProperty(globalThis,"sessionStorage");}
});

test("Chinese pricing shares purchase structure and finder formats seat numbers",async()=>{
 const pricing=await readFile(new URL("../src/components/PricingPageContent.tsx",import.meta.url),"utf8");
 assert.match(pricing,/<PricingComparison\s*\/>/);assert.match(pricing,/FAQPage/);assert.match(pricing,/BreadcrumbList/);assert.doesNotMatch(pricing,/if \(locale === "zh"\) return/);
 const finder=await readFile(new URL("../src/components/SeatFinderClient.tsx",import.meta.url),"utf8");
 assert.ok(finder.includes('第 ${guest.seatNumber} 座'));assert.ok(finder.includes('第 ${g.seatNumber} 座'));
});

test("locale cloud recovery locks immediately and releases local persistence on identity failure", async () => {
  const source = await readFile(new URL("../src/components/SeatingPlanner.tsx", import.meta.url), "utf8");
  assert.match(source, /localeCloudRecoveryRef\.current = localeSnapshot\.cloudPlanRecovery;\s*setLocaleCloudRecovering\(true\)/);
  assert.match(source, /const editingLocked = !hydrated \|\| localeCloudRecovering \|\|/);
  assert.match(source, /\[localeCloudRecovering, planOrigin, plan,/);
  const identity = source.slice(source.indexOf('const reconcileIdentity'), source.indexOf('// A successful /me'));
  const cleanup = identity.slice(identity.indexOf('if ((authStatus'), identity.indexOf('if (!hydrated'));
  for (const status of ['anonymous', 'offline']) assert.ok(cleanup.includes(`authStatus === "${status}"`));
  assert.match(cleanup, /userId !== localeCloudRecoveryRef\.current\?\.userId/);
  assert.match(cleanup, /localeCloudRecoveryRef\.current = null;/);
  assert.match(cleanup, /setLocaleCloudRecovering\(false\)/);
  assert.match(cleanup, /setRecovering\(false\)/);
  assert.ok(identity.indexOf('localeCloudRecoveryRef.current = null') < identity.indexOf('if (!s.owner) return'));
});

test("share previews release recovery locks and stale cloud requests cannot bind charts", async () => {
  const source = await readFile(new URL("../src/components/SeatingPlanner.tsx", import.meta.url), "utf8");
  const preview = source.slice(source.indexOf('const showPreview ='), source.indexOf('const applyLocal ='));
  for (const text of ['localeCloudRecoveryRef.current = null', 'setLocaleCloudRecovering(false)', 'setRecovering(false)']) assert.ok(preview.includes(text));
  const cloud = source.slice(source.indexOf('async function hydrateCloud'), source.indexOf('const reconcileIdentity'));
  assert.match(cloud, /if \(!current\(\)\) return;\s*if \(sharedPreviewRef\.current\) \{\s*setRecovering\(false\);\s*setLocaleCloudRecovering\(false\);\s*localeCloudRecoveryRef\.current = null;/);
  assert.ok(cloud.includes("localeCloudRecoveryRef.current !== localeRecovery"));
  assert.match(cloud, /catch \{\s*if \(!current\(\)\) return;\s*if \(localeCloudRecoveryRef\.current\) \{\s*localeCloudRecoveryRef\.current = null;\s*setLocaleCloudRecovering\(false\)/);
});

test("failed locale snapshots block navigation for cloud and preview recovery", async () => {
  const source = await readFile(new URL("../src/components/SeatingPlanner.tsx", import.meta.url), "utf8");
  const switcher = source.slice(source.indexOf('const switchLocale ='), source.indexOf('const flush ='));
  assert.match(switcher, /cloudPlanRecovery: \{ userId: s.owner, planId: s.target.id \}/);
  assert.match(switcher, /if \(!saved\) \{\s*showToast\([\s\S]*?return false;\s*\}/);
  assert.ok(switcher.indexOf('if (!saved)') < switcher.indexOf('window.location.assign'));
});

test("Chinese navigation marks localized pricing current and translates table sizes", async () => {
  const navbar = await readFile(new URL("../src/components/Navbar.tsx", import.meta.url), "utf8");
  assert.match(navbar, /aria-current=\{normalizeAppPath\(pathname\) === buildLocalePath\(locale, "\/pricing"\) \? "page" : undefined\}/);
  assert.equal(normalizeAppPath('/zh/pricing/'), buildLocalePath('zh', '/pricing'));
  for (const label of ['Main navigation', 'Mobile navigation']) assert.ok(navbar.includes(`aria-label={translate(locale, "${label}")}`));
  const { translate } = await import('@/lib/i18n/ui');
  assert.equal(translate('zh', 'Main navigation'), '主导航');
  assert.equal(translate('zh', 'Mobile navigation'), '移动端导航');
  const source = await readFile(new URL("../src/components/SeatingPlanner.tsx", import.meta.url), "utf8");
  assert.ok(source.includes('<option key={sz} value={sz}>{copy.label(sz)}</option>'));
});


test("i18n TypeScript sources contain no raw HTML entities", async () => {
  const directory = new URL("../src/lib/i18n/", import.meta.url);
  const files = (await readdir(directory)).filter(file => file.endsWith(".ts"));
  assert.ok(files.length > 0);
  for (const file of files) {
    const source = await readFile(new URL(file, directory), "utf8");
    assert.doesNotMatch(source, /&(?:amp|quot|nbsp|lt|gt);/, `${file} contains a raw HTML entity`);
  }
});

// Compile JSX in memory so these assertions exercise the real component render.
test("policy SSR preserves localized anchors, typography and accurate retention", async () => {
  const { registerHooks } = await import("node:module") as unknown as { registerHooks: (hooks: {
    resolve: (specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) => unknown;
    load: (url: string, context: unknown, next: (url: string, context: unknown) => unknown) => unknown;
  }) => { deregister: () => void } };
  const ts = await import("typescript");
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "next/link") return next("next/link.js", context);
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.endsWith(".tsx")) return { format: "module", shortCircuit: true,
        source: ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
          compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText };
      return next(url, context);
    },
  });
  try {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { default: Terms } = await import("@/components/TermsPageContent");
    const { default: Privacy } = await import("@/components/PrivacyPageContent");
    const terms = renderToStaticMarkup(Terms({ locale: "zh" }));
    for (const id of ["acceptance", "free-planner", "print-ready-pass", "payments", "refunds", "acceptable-use", "support"]) {
      assert.equal(terms.split(`id="${id}"`).length - 1, 1);
      assert.ok(terms.includes(`href="#${id}"`));
    }
    assert.match(terms, /hello@215lab.com/);
    assert.match(terms, /font-serif/);
    assert.match(terms, /aria-label="条款目录"/);
    for (const locale of ["en", "zh"] as const) {
      const privacy = renderToStaticMarkup(Privacy({ locale }));
      for (const key of ["seating215lab:pending-return", "seating215lab:locale-switch", "expiredCloudRecovery", "sessionStorage"]) assert.ok(privacy.includes(key));
      assert.match(privacy, locale === "zh" ? /有效期为 30 分钟/ : /for 30 minutes/);
      assert.match(privacy, locale === "zh" ? /有效期为 5 分钟，使用后或下次检测到过期时清除/ : /valid for 5 minutes and cleared when used or when next checked after expiring/);
      assert.match(privacy, locale === "zh" ? /即使超过 30 分钟/ : /even beyond 30 minutes/);
      assert.match(privacy, locale === "zh" ? /直至同一账号恢复同步、主动退出登录或关闭标签页/ : /until the same account resumes syncing, you explicitly sign out, or you close the tab/);
    }
  } finally { hook.deregister(); }
});

test("localized metadata selects OG images and pricing retains compact-only details", async () => {
  const { buildPageMetadata, buildWebApplicationLd, LANDING_PAGES } = await import("@/lib/seo");
  for (const locale of ["zh", "en"] as const) {
    const metadata = buildPageMetadata({ title: "座位表", description: "介绍", path: "/pricing", keywords: [], locale });
    const path = locale === "zh" ? "/og-image-zh.png" : "/og-image.png";
    assert.ok(JSON.stringify(metadata.openGraph).includes(path));
    assert.ok(JSON.stringify(metadata.twitter).includes(path));
    assert.ok(JSON.stringify(buildWebApplicationLd(LANDING_PAGES.home, locale)).includes(path));
  }
  const source = await readFile(new URL("../src/components/PricingComparison.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /if \(locale === "zh"\) return/);
  assert.match(source, /compact && \(\s*<Link href=\{buildLocalePath\(locale, "\/pricing"\)\}/);
  assert.match(source, /compact && \(\s*<p className="text-center/);
  assert.match(source, /!compact && \(/);
});
