import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { buildCateringCsv, buildEventKitNotice } from "@/lib/seating-utils";
import { getExportPageMeta, renderExportPage, exportPagesAsPdf } from "@/lib/pdf-export/renderer";
import type { SeatingPlan } from "@/lib/types";
const plan: SeatingPlan = { version:2,title:"婚宴",subtitle:"欢迎",presetId:"wedding-classic",updatedAt:"",room:{width:40,depth:50,unit:"ft"},landmarks:[],tables:[],guests:Array.from({length:50},(_,i)=>({id:String(i),name:i ? `宾客${i}` : '=SUM(1,2)',tableId:null,seatIndex:null,locked:false,household:"",group:"",avoidIds:[],entree:"beef",needs:["nut-allergy","high-chair","wheelchair"],notes:'请使用独立餐具并核对过敏信息。'.repeat(30)})) };
test("中文 CSV 无 BOM、转义与两个出口单 BOM",()=>{
 const csv=buildCateringCsv(plan,"zh"); assert.ok(csv.startsWith("桌位,桌型规格"));assert.ok(csv.includes('"\'=SUM(1,2)"'));assert.ok(csv.includes("牛肉"));assert.ok(csv.includes("坚果过敏")); assert.ok(!csv.includes("\uFEFF"));
 for(const bytes of [Buffer.from(`\uFEFF${csv}`),Buffer.from(new TextEncoder().encode("\uFEFF"+csv))]) {assert.equal(bytes.subarray(0,3).toString("hex"),"efbbbf");assert.equal(bytes.indexOf(Buffer.from([239,187,191]),3),-1);}
});
test("中文打印隐私指南及英文默认兼容",()=>{for(const cue of [true,false]){assert.match(buildEventKitNotice(cue,"zh"),/打印店/);assert.match(buildEventKitNotice(cue,"zh"),/仅限主办方及餐饮团队/);assert.equal(buildEventKitNotice(cue),buildEventKitNotice(cue,"en"));}assert.match(buildEventKitNotice(true),/05-place-cards.pdf includes meal and allergy codes/);});
test("中文测量布局、实际绘制和 PDF 页数一致",async()=>{
 const texts:string[]=[]; let draws=0;
 const original=globalThis.document;
 const context=new Proxy({measureText:(text:string)=>({width:[...text].length*17}),fillText:(text:string)=>texts.push(text)}, {get:(target,key)=>key in target ? target[key as keyof typeof target] : ()=>{},set:(target,key,value)=>{(target as Record<PropertyKey,unknown>)[key]=value;return true;}});
 globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>context,toBlob:(cb:(b:Blob)=>void)=>{draws++;cb(new Blob([new Uint8Array([255,216,255,217])]))}})} as unknown as Document;
 try {const opts={locale:"zh" as const,theme:"slate" as const,sortMode:"alphabetical" as const,paperSize:"letter" as const,showServerCue:true};const meta=getExportPageMeta(plan,"catering",opts);assert.ok(meta.totalPages>1);for(let i=0;i<meta.totalPages;i++)renderExportPage(plan,"catering",opts,i);await exportPagesAsPdf(plan,"catering",opts,"婚宴");assert.equal(draws,meta.totalPages);assert.ok(texts.includes("牛肉"));assert.ok(texts.some(t=>t.includes("坚果过敏")));assert.ok(!texts.some(t=>/Nut Allergy|Beef|Unseated Guests|Venue & Catering/.test(t)));}finally{globalThis.document=original;}
});
test("ZIP 语言、查座路径、单 BOM 与全量席位卡契约",()=>{const src=readFileSync(new URL("../src/components/ExportStudioModal.tsx",import.meta.url),"utf8");const kit=src.slice(src.indexOf("async function downloadKit()"),src.indexOf("const errorMsg"));assert.ok(kit.includes("locale: snapshot.locale"));assert.ok(kit.includes("buildEventKitBundleInputs({ ...snapshot"));assert.ok(!kit.includes("placeCardFilter"));assert.equal(src.match(/checked=\{showServerCue\}/g)?.length,2);});

test("floor plan preserves rental specifications in both languages",()=>{
 const original=globalThis.document;
 const texts:string[]=[];
 const ctx=new Proxy({measureText:(s:string)=>({width:s.length*4}),fillText:(s:string)=>texts.push(s)}, {get:(t,k)=>k in t?t[k as keyof typeof t]:()=>{},set:(t,k,v)=>{(t as Record<PropertyKey,unknown>)[k]=v;return true;}});
 globalThis.document={createElement:()=>({getContext:()=>ctx})} as unknown as Document;
 try {for(const locale of ["en","zh"] as const){texts.length=0;renderExportPage({...plan,tables:[{id:"t",name:"1",shape:"round",capacity:8,x:200,y:200,orientation:"horizontal",sizeLabel:'60" Round'}]},"floor-plan",{locale,theme:"slate",sortMode:"alphabetical",paperSize:"letter",showServerCue:true},0);assert.ok(texts.some(s=>s.includes('60" Round')));if(locale==="en")assert.ok(!texts.some(s=>s.includes("桌")));}}finally{globalThis.document=original;}
});

// Exercise the actual client module with JSX compiled in memory.
import * as nodeModule from "node:module";
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: {
    resolve: (specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) => unknown;
    load: (url: string, context: unknown, next: (url: string, context: unknown) => unknown) => unknown;
  }) => { deregister: () => void } };
import ts from "typescript";
import { fileURLToPath } from "node:url";
registerHooks({
 resolve(specifier, context, next) {
  return next(["next/link", "next/navigation", "next/image"].includes(specifier) ? specifier + ".js" : specifier, context);
 },
 load(url, context, next) {
  if (url.endsWith(".tsx")) return {format:"module",shortCircuit:true,source:ts.transpileModule(readFileSync(fileURLToPath(url),"utf8"),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText};
  return next(url,context);
 }
});

test("real ZIP extracts localized CSV with single BOM and Chinese finder guide",async()=>{
 const {buildZipArchive}=await import("@/lib/zip-writer");
 const {spawnSync}=await import("node:child_process");
 const {buildEventKitBundleInputs}=await import("@/components/ExportStudioModal");
 for (const locale of ["zh", "en"] as const) {
  const zip=buildZipArchive(buildEventKitBundleInputs({plan,locale,showServerCue:true,paperSize:"A4",effectivePaper:"Letter",origin:"https://seating.215lab.com",finder:{ok:true,token:"abc",compressed:false,payloadBytes:3}}));
  const result=spawnSync("python3",["-c",`import sys,io,zipfile
z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
c=z.read('04-catering-roster.csv')
assert c.startswith(bytes.fromhex('efbbbf'))
assert bytes.fromhex('efbbbf') not in c[3:]
csv=c.decode('utf-8-sig')
if sys.argv[1] == 'zh':
 assert csv.startswith('桌位,桌型规格')
 assert '牛肉' in csv and '坚果过敏' in csv
 assert 'Table,Size' not in csv
 g=z.read('README-PRINT-GUIDE.txt').decode('utf-8')
 assert '/zh/find#f=abc' in g
 assert '请按实际尺寸' in g and '打印店' in g
 assert not any(t in g for t in ['Print at actual size', 'Cut and fold', 'Anyone with this link', 'Standard meal'])
else:
 assert csv.startswith('Table,Size')
 assert 'Beef' in csv and 'Nut Allergy' in csv`,locale],{input:zip});
  assert.equal(result.status,0,result.stderr.toString());
 }
});

test("catering cache isolates locales and new plan references", () => {
 const original = globalThis.document;
 const texts: string[] = [];
 const ctx = new Proxy({ measureText: (s: string) => ({width:s.length*8}), fillText: (s: string) => texts.push(s) }, {
  get: (t,k) => k in t ? t[k as keyof typeof t] : () => {},
  set: (t,k,v) => { (t as Record<PropertyKey,unknown>)[k]=v;return true; },
 });
 globalThis.document={createElement:()=>({getContext:()=>ctx})} as unknown as Document;
 try {
  const snapshot = {...plan, guests: [ {...plan.guests[0], name:"原始宾客", notes:""} ]};
  const opts = {theme:"slate" as const,sortMode:"alphabetical" as const,paperSize:"letter" as const,showServerCue:true};
  for (const locale of ["zh", "en", "zh"] as const) {
   texts.length=0;
   renderExportPage(snapshot,"catering",{...opts,locale},0);
   assert.ok(texts.includes(locale === "zh" ? "牛肉" : "Beef"));
   assert.ok(texts.some(s=>s.includes(locale === "zh" ? "坚果过敏" : "Nut Allergy")));
   assert.ok(!texts.includes(locale === "zh" ? "Beef" : "牛肉"));
  }
  texts.length=0;
  renderExportPage({...snapshot,guests:[{...snapshot.guests[0],name:"新引用宾客",entree:"fish"}]},"catering",{...opts,locale:"zh"},0);
  assert.ok(texts.includes("新引用宾客"));assert.ok(texts.includes("鱼肉"));assert.ok(!texts.includes("原始宾客"));
 } finally { globalThis.document=original; }
});

test('floor plan draws rotated geometry, upright labels and calibrated clipped overlay',()=>{
 const original=globalThis.document,rotations:number[]=[],images:number[][]=[],texts:string[]=[];let clips=0;
 const ctx=new Proxy({measureText:(s:string)=>({width:s.length*4}),fillText:(s:string)=>texts.push(s),rotate:(a:number)=>rotations.push(a),clip:()=>clips++,drawImage:(_image:unknown,...args:number[])=>images.push(args)}, {get:(t,k)=>k in t?t[k as keyof typeof t]:()=>{},set:(t,k,v)=>{(t as Record<PropertyKey,unknown>)[k]=v;return true;}});
 globalThis.document={createElement:()=>({getContext:()=>ctx})} as unknown as Document;
 try{const p={...plan,tables:[{id:'t',name:'Rotated',shape:'rectangle' as const,capacity:8,x:300,y:300,orientation:'horizontal' as const,sizeLabel:'8ft Banquet',rotation:45}]};const opts={theme:'slate' as const,sortMode:'alphabetical' as const,paperSize:'letter' as const,showServerCue:true};const overlay={image:{} as CanvasImageSource,width:100,height:100,opacity:.5};renderExportPage(p,'floor-plan',{...opts,floorplanOverlay:overlay},0);renderExportPage(p,'floor-plan',{...opts,floorplanOverlay:{...overlay,transform:{offsetX:20,offsetY:30,scale:2}}},0);assert.ok(rotations.includes(Math.PI/4));assert.ok(texts.includes('Rotated'));assert.equal(clips,2);assert.equal(images[1][2],images[0][2]*2);assert.ok(images[1][0]>images[0][0]);}finally{globalThis.document=original;}
});
