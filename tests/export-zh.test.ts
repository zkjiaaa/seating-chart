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
test("ZIP 语言、查座路径、单 BOM 与全量席位卡契约",()=>{const src=readFileSync(new URL("../src/components/ExportStudioModal.tsx",import.meta.url),"utf8");const kit=src.slice(src.indexOf("async function downloadKit()"),src.indexOf("const errorMsg"));assert.ok(kit.includes("locale: snapshot.locale"));assert.ok(kit.includes('encoder.encode("\\uFEFF" + buildCateringCsv(snapshot.plan, snapshot.locale))'));assert.ok(kit.includes("buildSeatFinderPath(finder.token, snapshot.locale)"));assert.ok(kit.includes("README-PRINT-GUIDE.txt"));assert.ok(kit.includes(".printGuide({"));assert.ok(!kit.includes("placeCardFilter"));assert.equal(src.match(/checked=\{showServerCue\}/g)?.length,2);});

test("floor plan preserves rental specifications in both languages",()=>{
 const original=globalThis.document;
 const texts:string[]=[];
 const ctx=new Proxy({measureText:(s:string)=>({width:s.length*4}),fillText:(s:string)=>texts.push(s)}, {get:(t,k)=>k in t?t[k as keyof typeof t]:()=>{},set:(t,k,v)=>{(t as Record<PropertyKey,unknown>)[k]=v;return true;}});
 globalThis.document={createElement:()=>({getContext:()=>ctx})} as unknown as Document;
 try {for(const locale of ["en","zh"] as const){texts.length=0;renderExportPage({...plan,tables:[{id:"t",name:"1",shape:"round",capacity:8,x:200,y:200,orientation:"horizontal",sizeLabel:'60" Round'}]},"floor-plan",{locale,theme:"slate",sortMode:"alphabetical",paperSize:"letter",showServerCue:true},0);assert.ok(texts.some(s=>s.includes('60" Round')));if(locale==="en")assert.ok(!texts.some(s=>s.includes("桌")));}}finally{globalThis.document=original;}
});

test("real ZIP extracts single BOM CSV and Chinese finder guide",async()=>{
 const {buildZipArchive}=await import("@/lib/zip-writer");
 const {spawnSync}=await import("node:child_process");
 const {buildSeatFinderPath}=await import("@/lib/seat-finder");
 const {getExportCopy}=await import("@/lib/i18n/export");
 const guide=getExportCopy("zh").printGuide({notice:buildEventKitNotice(true,"zh"),title:plan.title,seated:0,total:50,attention:0,standard:0,meals:[],issues:[],tables:0,paper:"A4",otherPaper:"Letter",finder:buildSeatFinderPath("abc","zh")});
 const zip=buildZipArchive([{name:"04-catering-roster.csv",data:new TextEncoder().encode("\uFEFF"+buildCateringCsv(plan,"zh"))},{name:"README-PRINT-GUIDE.txt",data:new TextEncoder().encode(guide)}]);
 const result=spawnSync("python3",["-c",`import sys,io,zipfile
z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
c=z.read('04-catering-roster.csv')
assert c.startswith(bytes.fromhex('efbbbf'))
assert bytes.fromhex('efbbbf') not in c[3:]
assert '/zh/find#f=abc' in z.read('README-PRINT-GUIDE.txt').decode('utf-8')`],{input:zip});
 assert.equal(result.status,0,result.stderr.toString());
});
