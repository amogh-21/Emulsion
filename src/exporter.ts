/** JPEG with EXIF recipe metadata, and an uncompressed ZIP for batches (no dependencies). */

const encoder = new TextEncoder();

export const JPEG_QUALITY = 0.95;

export function canvasToJpeg(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode JPEG'))), 'image/jpeg', JPEG_QUALITY));
}

/** A big-endian TIFF EXIF block: IFD0 (Software, ImageDescription, Exif pointer) and an Exif IFD (UserComment). */
function buildExif(software: string, description: string, comment: string): Uint8Array {
  const ascii = (s: string) => encoder.encode(`${s}\0`);
  const sw = ascii(software), desc = ascii(description);
  const userComment = new Uint8Array([...encoder.encode('UNICODE\0').slice(0, 8), ...utf16be(comment)]);
  const ifd0Count = 3, exifCount = 1;
  const ifd0Size = 2 + ifd0Count * 12 + 4, exifSize = 2 + exifCount * 12 + 4;
  const ifd0At = 8, exifAt = ifd0At + ifd0Size, dataAt = exifAt + exifSize;
  const swAt = dataAt, descAt = swAt + sw.length, commentAt = descAt + desc.length;
  const total = commentAt + userComment.length;
  const buf = new Uint8Array(total), v = new DataView(buf.buffer);
  buf.set([0x4d, 0x4d, 0, 42]);
  v.setUint32(4, ifd0At);
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    v.setUint16(at, tag); v.setUint16(at + 2, type); v.setUint32(at + 4, count); v.setUint32(at + 8, value);
  };
  v.setUint16(ifd0At, ifd0Count);
  entry(ifd0At + 2, 0x010e, 2, desc.length, descAt);
  entry(ifd0At + 14, 0x0131, 2, sw.length, swAt);
  entry(ifd0At + 26, 0x8769, 4, 1, exifAt);
  v.setUint32(ifd0At + 38, 0);
  v.setUint16(exifAt, exifCount);
  entry(exifAt + 2, 0x9286, 7, userComment.length, commentAt);
  v.setUint32(exifAt + 14, 0);
  buf.set(sw, swAt); buf.set(desc, descAt); buf.set(userComment, commentAt);
  return buf;
}

function utf16be(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) { out[i * 2] = s.charCodeAt(i) >> 8; out[i * 2 + 1] = s.charCodeAt(i) & 255; }
  return out;
}

/** Insert an APP1 Exif segment after SOI and any APP0 (JFIF). Metadata is optional: on failure, return the JPEG. */
export async function withExif(jpeg: Blob, software: string, description: string, comment: string): Promise<Blob> {
  try {
    const bytes = new Uint8Array(await jpeg.arrayBuffer());
    const tiff = buildExif(software, description, comment);
    const length = 2 + 6 + tiff.length;
    if (length > 0xffff) return jpeg;
    const segment = new Uint8Array(2 + length);
    segment.set([0xff, 0xe1, length >> 8, length & 255]);
    segment.set(encoder.encode('Exif\0\0'), 4);
    segment.set(tiff, 10);
    let at = 2;
    if (bytes[2] === 0xff && bytes[3] === 0xe0) at = 4 + ((bytes[4] << 8) | bytes[5]);
    return new Blob([bytes.slice(0, at), segment, bytes.slice(at)], { type: 'image/jpeg' });
  } catch {
    return jpeg;
  }
}

// -- ZIP (stored) ---------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export async function createZip(files: { name: string; data: Blob | string }[], date = new Date()): Promise<Blob> {
  const parts: BlobPart[] = [], central: Uint8Array[] = [];
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosDate = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  let offset = 0;
  for (const file of files) {
    const data = typeof file.data === 'string' ? encoder.encode(file.data) : new Uint8Array(await file.data.arrayBuffer());
    const name = encoder.encode(file.name), crc = crc32(data);
    const header = new Uint8Array(30 + name.length), h = new DataView(header.buffer);
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
    h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    header.set(name, 30);
    const entry = new Uint8Array(46 + name.length), e = new DataView(entry.buffer);
    e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x0800, true);
    e.setUint16(12, dosTime, true); e.setUint16(14, dosDate, true); e.setUint32(16, crc, true);
    e.setUint32(20, data.length, true); e.setUint32(24, data.length, true); e.setUint16(28, name.length, true);
    e.setUint32(42, offset, true);
    entry.set(name, 46);
    parts.push(header, data);
    central.push(entry);
    offset += header.length + data.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22), d = new DataView(end.buffer);
  d.setUint32(0, 0x06054b50, true); d.setUint16(8, files.length, true); d.setUint16(10, files.length, true);
  d.setUint32(12, size, true); d.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end] as BlobPart[], { type: 'application/zip' });
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// -- names --------------------------------------------------------------------------------

const sanitize = (v: string) => v.replace(/[\\/:*?"<>|%]/g, '_').trim() || 'photo';
const stripExt = (n: string) => n.replace(/\.[^.]+$/, '');

export const photoFileName = (fileName: string, recipeId: string) =>
  `emulsion_${sanitize(recipeId)}_${sanitize(stripExt(fileName))}.jpg`;

export function uniqueName(desired: string, used: Set<string>): string {
  let name = desired;
  const dot = desired.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [desired.slice(0, dot), desired.slice(dot)] : [desired, ''];
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}_${n}${ext}`;
  used.add(name.toLowerCase());
  return name;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const batchArchiveName = (d: Date) =>
  `emulsion_batch_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}.zip`;

export function batchReport(exported: number, errors: [string, string][]): string {
  const lines = ['Emulsion batch export report', '', `Exported: ${exported}`, 'Skipped: 0', `Errors: ${errors.length}`];
  if (errors.length) lines.push('', 'Errors:', ...errors.map(([n, r]) => `- ${n}: ${r}`));
  return `${lines.join('\n')}\n`;
}
