import { test } from "node:test";
import assert from "node:assert/strict";
import { buildJpegPdf, type PdfJpegPage } from "@/lib/pdf-export/pdf-writer";

function toLatin1(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += String.fromCharCode(b);
  return out;
}

function fakePage(size: number, widthPx: number, heightPx: number): PdfJpegPage {
  // The writer embeds bytes verbatim — a tiny synthetic JPEG payload is enough
  const payload = new Uint8Array(size);
  payload.set([0xff, 0xd8, 0xff, 0xd9]);
  return {
    jpegBytes: payload,
    widthPx,
    heightPx,
    widthPt: 612,
    heightPt: 792,
  };
}

test("multi-page PDF xref offsets, object counts, and startxref are byte-exact", () => {
  const pages = [
    fakePage(16, 1700, 2200),
    fakePage(24, 1700, 2200),
    fakePage(32, 1700, 2200),
  ];
  const pdf = buildJpegPdf(pages, { title: "Multi Page", creator: "Seating Chart Maker" });
  const text = toLatin1(pdf);

  // startxref must point exactly at the xref table
  const startxref = text.match(/startxref\n(\d+)\n%%EOF\n?$/);
  assert.ok(startxref, "startxref footer missing");
  const xrefOffset = Number(startxref[1]);
  assert.ok(xrefOffset > 0 && xrefOffset < pdf.length);
  assert.ok(text.slice(xrefOffset).startsWith("xref\n"), "startxref must point at the xref table");

  // Object count: catalog + pages + info, then 3 objects per page
  const countMatch = text.slice(xrefOffset).match(/^xref\n0 (\d+)\n/);
  assert.ok(countMatch, "xref count line missing");
  const totalObjects = Number(countMatch[1]) - 1;
  assert.equal(totalObjects, 3 + pages.length * 3);

  // Every xref entry must point exactly at its "N 0 obj" header
  const lines = text.slice(xrefOffset).split("\n");
  for (let id = 1; id <= totalObjects; id++) {
    const entry = lines[2 + id];
    assert.ok(/^\d{10} 00000 n $/.test(entry), `xref entry for object ${id} malformed: ${entry}`);
    const offset = Number(entry.slice(0, 10));
    assert.ok(Number.isInteger(offset) && offset > 0);
    assert.ok(
      text.slice(offset).startsWith(`${id} 0 obj`),
      `object ${id} offset ${offset} does not point at its header`
    );
  }

  // All three JPEG streams are embedded with their exact lengths
  for (const page of pages) {
    assert.ok(text.includes(`/Length ${page.jpegBytes.length} >>`));
  }
  // Page tree declares the right page count
  assert.ok(text.includes(`/Type /Pages /Count ${pages.length} `));
});

test("ASCII metadata escapes parentheses and backslashes", () => {
  const pdf = buildJpegPdf([fakePage(8, 100, 100)], {
    title: "Wedding (Final) \\ Draft",
  });
  const text = toLatin1(pdf);
  assert.ok(text.includes("/Title (Wedding \\(Final\\) \\\\ Draft)"));
});

test("non-ASCII metadata is encoded as UTF-16BE with a BOM", () => {
  const title = "汉娜与丹尼的婚宴 🎉";
  const pdf = buildJpegPdf([fakePage(8, 100, 100)], { title });
  const text = toLatin1(pdf);
  let expectedHex = "FEFF";
  for (let i = 0; i < title.length; i++) {
    expectedHex += title.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  assert.ok(text.includes(`<${expectedHex}>`), "UTF-16BE hex string missing");

  const hexMatch = text.match(/<FEFF[0-9A-F]*>/);
  assert.ok(hexMatch, "no UTF-16BE hex literal found");
  assert.ok(hexMatch[0].endsWith("DF89>"), "emoji must be encoded whole, never surrogate-split");
});

test("metadata longer than 120 code points truncates on a grapheme boundary", () => {
  const title = "x".repeat(119) + "🎉" + "y".repeat(20);
  const pdf = buildJpegPdf([fakePage(8, 100, 100)], { title });
  const hexMatch = toLatin1(pdf).match(/<FEFF[0-9A-F]*>/);
  assert.ok(hexMatch);
  // 119 x + the full 2-code-unit emoji = 121 UTF-16 units, no lone surrogate
  assert.ok(hexMatch[0].endsWith("DF89>"), "truncation split the emoji's surrogate pair");
  assert.ok(!hexMatch[0].includes("0079"), "the trailing y run must be trimmed");
});

test("zero pages throw instead of producing a broken PDF", () => {
  assert.throws(() => buildJpegPdf([]), /zero pages/i);
});
