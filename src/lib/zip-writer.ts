export interface ZipFileEntry {
  name: string;
  data: Uint8Array;
  modifiedAt?: Date;
}

export const MAX_ZIP_ENTRIES = 1000;
export const MAX_ZIP_BYTES = 256 * 1024 * 1024;

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function flatName(input: string, used: Set<string>) {
  const base = input.replace(/[\\/:\p{Cc}]/gu, "").replace(/\.{2,}/g, "")
    .replace(/^[.\s]+|[.\s]+$/g, "") || "file";
  const dot = base.lastIndexOf(".");
  const stem = dot < 0 ? base : base.slice(0, dot);
  const extension = base.slice(stem.length);
  let name = base;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = stem + "-" + i + extension;
  used.add(name.toLowerCase());
  return new TextEncoder().encode(name);
}

export function buildZipArchive(entries: ZipFileEntry[]): Uint8Array<ArrayBuffer> {
  if (entries.length > MAX_ZIP_ENTRIES) throw new RangeError("Too many files");
  let size = 22;
  const used = new Set<string>();
  const files = entries.map(({ name, data, modifiedAt = new Date() }) => {
    const bytes = flatName(name, used);
    size += 76 + bytes.length * 2 + data.length;
    if (bytes.length > 65535 || size > MAX_ZIP_BYTES) throw new RangeError("Archive too large");
    const year = Math.max(1980, Math.min(2107, modifiedAt.getFullYear()));
    const date = ((year - 1980) << 9) | ((modifiedAt.getMonth() + 1) << 5) | modifiedAt.getDate();
    const time = (modifiedAt.getHours() << 11) | (modifiedAt.getMinutes() << 5) | (modifiedAt.getSeconds() >> 1);
    return { bytes, data, date, time, offset: 0, crc: 0 };
  });

  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let pos = 0;
  function short(n: number) { view.setUint16(pos, n, true); pos += 2; }
  function long(n: number) { view.setUint32(pos, n, true); pos += 4; }
  function write(data: Uint8Array) { out.set(data, pos); pos += data.length; }
  function header(file: typeof files[number], central: boolean) {
    long(central ? 0x02014b50 : 0x04034b50);
    if (central) short(20);
    short(20); short(0x0800); short(0);
    short(file.time); short(file.date); long(file.crc);
    long(file.data.length); long(file.data.length);
    short(file.bytes.length); short(0);
    if (central) {
      short(0); short(0); short(0); long(0);
      long(file.offset);
    }
    write(file.bytes);
  }
  for (const file of files) {
    file.offset = pos;
    file.crc = crc32(file.data);
    header(file, false);
    write(file.data);
  }
  const start = pos;
  for (const file of files) header(file, true);
  const length = pos - start;
  long(0x06054b50); short(0); short(0);
  short(files.length); short(files.length);
  long(length); long(start); short(0);
  return out;
}
