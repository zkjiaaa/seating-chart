/**
 * Minimal, zero-dependency PDF 1.4 binary writer for embedding baseline JPEG pages.
 * Produces byte-accurate xref offsets compatible with macOS Preview, Adobe Acrobat,
 * Chrome/Safari/Firefox, and iOS Files.
 */

export interface PdfJpegPage {
  jpegBytes: Uint8Array;
  widthPx: number;
  heightPx: number;
  widthPt: number;
  heightPt: number;
}

export interface PdfMetadata {
  title?: string;
  creator?: string;
}

const encoder = new TextEncoder();

function encodeAscii(str: string): Uint8Array {
  return encoder.encode(str);
}

function encodePdfTextValue(input: string): string {
  // Trim by code points so a trailing emoji is never split into a lone surrogate
  const trimmed = Array.from(input.replace(/\s+/g, " ").trim()).slice(0, 120).join("");
  if (/^[\x20-\x7E]*$/.test(trimmed)) {
    const escaped = trimmed
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");
    return `(${escaped})`;
  }
  let hex = "FEFF";
  for (let i = 0; i < trimmed.length; i++) {
    hex += trimmed.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  return `<${hex}>`;
}

function formatPt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

export function buildJpegPdf(
  pages: PdfJpegPage[],
  metadata?: PdfMetadata
): Uint8Array {
  if (pages.length === 0) {
    throw new Error("Cannot build a PDF with zero pages.");
  }

  const chunks: Uint8Array[] = [];
  let offset = 0;

  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.length;
  };
  const pushStr = (str: string) => push(encodeAscii(str));

  pushStr("%PDF-1.4\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const totalObjects = 3 + pages.length * 3;
  const offsets: number[] = new Array(totalObjects + 1).fill(0);
  const pageIds = pages.map((_, i) => 6 + i * 3);

  offsets[1] = offset;
  pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  offsets[2] = offset;
  const kidsList = pageIds.map((id) => `${id} 0 R`).join(" ");
  pushStr(
    `2 0 obj\n<< /Type /Pages /Count ${pages.length} /Kids [ ${kidsList} ] >>\nendobj\n`
  );

  offsets[3] = offset;
  const safeTitle = encodePdfTextValue(metadata?.title || "Seating Chart");
  const safeCreator = encodePdfTextValue(
    metadata?.creator || "Seating Chart Maker (seating.215lab.com)"
  );
  pushStr(
    `3 0 obj\n<< /Title ${safeTitle} /Creator ${safeCreator} /Producer ${safeCreator} >>\nendobj\n`
  );

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const imageObjId = 4 + i * 3;
    const contentObjId = 5 + i * 3;
    const pageObjId = 6 + i * 3;
    const wPt = formatPt(page.widthPt);
    const hPt = formatPt(page.heightPt);

    offsets[imageObjId] = offset;
    pushStr(
      `${imageObjId} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image /Width ${page.widthPx} /Height ${page.heightPx} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpegBytes.length} >>\n` +
        `stream\n`
    );
    push(page.jpegBytes);
    pushStr("\nendstream\nendobj\n");

    const contentStr = `q\n${wPt} 0 0 ${hPt} 0 0 cm\n/Im0 Do\nQ\n`;
    const contentBytes = encodeAscii(contentStr);
    offsets[contentObjId] = offset;
    pushStr(
      `${contentObjId} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`
    );
    push(contentBytes);
    pushStr("endstream\nendobj\n");

    offsets[pageObjId] = offset;
    pushStr(
      `${pageObjId} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${wPt} ${hPt} ] ` +
        `/Resources << /ProcSet [ /PDF /ImageC ] /XObject << /Im0 ${imageObjId} 0 R >> >> ` +
        `/Contents ${contentObjId} 0 R >>\nendobj\n`
    );
  }

  const xrefOffset = offset;
  pushStr(`xref\n0 ${totalObjects + 1}\n`);
  pushStr("0000000000 65535 f \n");
  for (let id = 1; id <= totalObjects; id++) {
    pushStr(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R /Info 3 0 R >>\n` +
      `startxref\n${xrefOffset}\n%%EOF\n`
  );

  const out = new Uint8Array(offset);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}
