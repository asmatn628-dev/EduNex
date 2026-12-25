import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fetchGlobalEsheet } from './r2Client.ts';
import {
  DEFAULT_ESHEET_COLORS,
  DEFAULT_ESHEET_SERIES_SUBTITLE,
  ESHEET_META,
  formatEsheetPhones,
  hexToPdfRgb,
  normalizeEsheetWatermarkMode,
  normalizeHexColor,
  sanitizeEsheetSeriesSubtitle,
  sanitizeEsheetText,
  type EsheetSubject,
  type EsheetWatermarkMode,
} from '../src/utils/esheet.ts';

export interface CustomizeEsheetOptions {
  instituteName: string;
  phone1?: string;
  phone2?: string;
  showPhone?: boolean;
  showLogo?: boolean;
  watermarkMode?: EsheetWatermarkMode;
  seriesSubtitle?: string;
  primaryColor?: string;
  secondaryColor?: string;
  accentColor?: string;
  logo?: {
    buffer: Buffer;
    mimeType: string;
  } | null;
}

interface EmbeddedImageData {
  width: number;
  height: number;
  colorSpace: '/DeviceRGB' | '/DeviceGray';
  bitsPerComponent: number;
  filter: '/DCTDecode' | '/FlateDecode';
  data: Buffer;
  softMask?: {
    width: number;
    height: number;
    data: Buffer;
  };
}

interface XrefEntry {
  offset: number;
  gen: number;
  inUse: boolean;
}

const ESHEET_FOOTER_PROMO = 'For Institute Management with tests, HW, notifications, visit ';
const ESHEET_FOOTER_DOMAIN = 'EduNex.pk';

function pdfEscape(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function parseLatestXref(pdf: Buffer): {
  entries: Map<number, XrefEntry>;
  size: number;
  rootRef: string;
  infoRef: string | null;
  startXref: number;
} {
  const tail = pdf.subarray(Math.max(0, pdf.length - 1024)).toString('latin1');
  const sxMatches = Array.from(tail.matchAll(/startxref\s+(\d+)/g));
  if (sxMatches.length === 0) {
    throw new Error('Invalid PDF: missing startxref');
  }
  const latestStartXref = parseInt(sxMatches[sxMatches.length - 1][1], 10);

  const entries = new Map<number, XrefEntry>();
  let size = 0;
  let rootRef = '';
  let infoRef: string | null = null;
  let curXref: number | null = latestStartXref;
  const visited = new Set<number>();

  while (curXref !== null && !visited.has(curXref)) {
    visited.add(curXref);
    const slice: string = pdf.subarray(curXref).toString('latin1');
    const lines: string[] = slice.split(/\r?\n/);
    if (lines[0].trim() !== 'xref') {
      break;
    }
    let idx = 1;
    while (idx < lines.length) {
      const line = lines[idx].trim();
      if (line.startsWith('trailer')) break;
      const hdr = line.match(/^(\d+)\s+(\d+)$/);
      if (!hdr) {
        idx++;
        continue;
      }
      const startObj = parseInt(hdr[1], 10);
      const count = parseInt(hdr[2], 10);
      idx++;
      for (let i = 0; i < count && idx < lines.length; i++, idx++) {
        const parts = lines[idx].trim().split(/\s+/);
        if (parts.length >= 3 && !entries.has(startObj + i)) {
          entries.set(startObj + i, {
            offset: parseInt(parts[0], 10),
            gen: parseInt(parts[1], 10),
            inUse: parts[2] === 'n',
          });
        }
      }
    }
    const trMatch: RegExpMatchArray | null = slice.match(/trailer\s*<<([\s\S]*?)>>/);
    if (trMatch) {
      const tr: string = trMatch[1];
      if (!size) {
        const sm = tr.match(/\/Size\s+(\d+)/);
        if (sm) size = parseInt(sm[1], 10);
      }
      if (!rootRef) {
        const rm = tr.match(/\/Root\s+(\d+\s+\d+\s+R)/);
        if (rm) rootRef = rm[1];
      }
      if (!infoRef) {
        const im = tr.match(/\/Info\s+(\d+\s+\d+\s+R)/);
        if (im) infoRef = im[1];
      }
      const pm: RegExpMatchArray | null = tr.match(/\/Prev\s+(\d+)/);
      curXref = pm ? parseInt(pm[1], 10) : null;
    } else {
      curXref = null;
    }
  }

  if (!rootRef || !size) {
    throw new Error('Invalid PDF: missing trailer Root or Size');
  }
  return { entries, size, rootRef, infoRef, startXref: latestStartXref };
}

function readObjectRaw(pdf: Buffer, entries: Map<number, XrefEntry>, objNum: number): Buffer {
  const entry = entries.get(objNum);
  if (!entry || !entry.inUse) {
    throw new Error(`Missing PDF object ${objNum}`);
  }
  const start = entry.offset;
  const endIdx = pdf.indexOf(Buffer.from('endobj'), start);
  if (endIdx === -1) {
    throw new Error(`Unterminated PDF object ${objNum}`);
  }
  return pdf.subarray(start, endIdx);
}

function extractStreamContent(objBuf: Buffer): { header: string; body: Buffer } {
  const streamKw = Buffer.from('stream');
  const sIdx = objBuf.indexOf(streamKw);
  if (sIdx === -1) {
    throw new Error('PDF object has no stream');
  }
  const header = objBuf.subarray(0, sIdx).toString('latin1');
  let dataStart = sIdx + streamKw.length;
  if (objBuf[dataStart] === 0x0d && objBuf[dataStart + 1] === 0x0a) dataStart += 2;
  else if (objBuf[dataStart] === 0x0a || objBuf[dataStart] === 0x0d) dataStart += 1;

  const endStreamIdx = objBuf.lastIndexOf(Buffer.from('endstream'));
  if (endStreamIdx === -1) {
    throw new Error('PDF stream missing endstream');
  }
  let dataEnd = endStreamIdx;
  if (objBuf[dataEnd - 2] === 0x0d && objBuf[dataEnd - 1] === 0x0a) dataEnd -= 2;
  else if (objBuf[dataEnd - 1] === 0x0a || objBuf[dataEnd - 1] === 0x0d) dataEnd -= 1;

  let body = objBuf.subarray(dataStart, dataEnd);
  if (/\/FlateDecode/.test(header)) {
    body = zlib.inflateSync(body);
  }
  return { header, body };
}

function parseFontWidths(pdf: Buffer, entries: Map<number, XrefEntry>, fontDictObjNum: number): {
  f2: number[];
  f3: number[];
  f4: number[];
} {
  const dictText = readObjectRaw(pdf, entries, fontDictObjNum).toString('latin1');
  const getWidths = (key: string): number[] => {
    const m = dictText.match(new RegExp(`/${key.replace('+', '\\+')}\\s+(\\d+)\\s+0\\s+R`));
    if (!m) return new Array(128).fill(500);
    const fontObj = readObjectRaw(pdf, entries, parseInt(m[1], 10)).toString('latin1');
    const wm = fontObj.match(/\/Widths\s*\[([^\]]+)\]/);
    if (!wm) return new Array(128).fill(500);
    return wm[1]
      .trim()
      .split(/\s+/)
      .map((n) => parseFloat(n) || 0);
  };
  return {
    f2: getWidths('F2+0'),
    f3: getWidths('F3+0'),
    f4: getWidths('F4+0'),
  };
}

function measureText(widths: number[], text: string, size: number, tc = 0): number {
  if (!text) return 0;
  let total = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const w = code >= 0 && code < widths.length ? widths[code] : 500;
    total += (w / 1000) * size + tc;
  }
  return total - tc;
}

function truncateToWidth(widths: number[], text: string, size: number, maxWidth: number): string {
  if (measureText(widths, text, size) <= maxWidth) return text;
  let cur = text;
  while (cur.length > 3 && measureText(widths, `${cur}...`, size) > maxWidth) {
    cur = cur.slice(0, -1).trimEnd();
  }
  return cur.length > 0 ? `${cur}...` : text.slice(0, 3);
}

// --- Minimal zero-dependency JPEG / PNG decoder for embedding institute logos ---

function parseJpegImage(buf: Buffer): EmbeddedImageData | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = buf[offset + 1];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      offset += 2;
      continue;
    }
    const segLen = buf.readUInt16BE(offset + 2);
    if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2
    ) {
      const bits = buf[offset + 4];
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      const comps = buf[offset + 9];
      if (!width || !height || (comps !== 1 && comps !== 3)) return null;
      return {
        width,
        height,
        colorSpace: comps === 1 ? '/DeviceGray' : '/DeviceRGB',
        bitsPerComponent: bits,
        filter: '/DCTDecode',
        data: buf,
      };
    }
    offset += 2 + segLen;
  }
  return null;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function parsePngImage(buf: Buffer): EmbeddedImageData | null {
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(pngSig)) return null;

  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 2;
  let interlace = 0;
  const palette: number[][] = [];
  const trns: number[] = [];
  const idatChunks: Buffer[] = [];

  let offset = 8;
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd > buf.length) break;
    const chunk = buf.subarray(dataStart, dataEnd);

    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
    } else if (type === 'PLTE') {
      for (let i = 0; i + 2 < chunk.length; i += 3) {
        palette.push([chunk[i], chunk[i + 1], chunk[i + 2]]);
      }
    } else if (type === 'tRNS') {
      for (let i = 0; i < chunk.length; i++) trns.push(chunk[i]);
    } else if (type === 'IDAT') {
      idatChunks.push(chunk);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  // Keep decoding simple & rock-solid: non-interlaced 8-bit PNGs (covers 99% of logos)
  if (!width || !height || width > 2500 || height > 2500 || interlace !== 0 || bitDepth !== 8) {
    return null;
  }

  let channels = 0;
  if (colorType === 0) channels = 1; // Gray
  else if (colorType === 2) channels = 3; // RGB
  else if (colorType === 3) channels = 1; // Indexed
  else if (colorType === 4) channels = 2; // Gray + Alpha
  else if (colorType === 6) channels = 4; // RGBA
  else return null;

  let inflated: Buffer;
  try {
    inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  } catch {
    return null;
  }

  const stride = width * channels;
  if (inflated.length < (stride + 1) * height) return null;

  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filterType = inflated[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    const prevOut = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const val = inflated[rowIn + x];
      const left = x >= channels ? raw[rowOut + x - channels] : 0;
      const up = y > 0 ? raw[prevOut + x] : 0;
      const upLeft = y > 0 && x >= channels ? raw[prevOut + x - channels] : 0;
      let outByte = val;
      if (filterType === 1) outByte = (val + left) & 0xff;
      else if (filterType === 2) outByte = (val + up) & 0xff;
      else if (filterType === 3) outByte = (val + ((left + up) >> 1)) & 0xff;
      else if (filterType === 4) outByte = (val + paethPredictor(left, up, upLeft)) & 0xff;
      raw[rowOut + x] = outByte;
    }
  }

  const pixelCount = width * height;
  const rgb = Buffer.alloc(pixelCount * 3);
  const hasAlpha = colorType === 4 || colorType === 6 || (colorType === 3 && trns.length > 0);
  const alpha = hasAlpha ? Buffer.alloc(pixelCount) : undefined;

  for (let i = 0; i < pixelCount; i++) {
    if (colorType === 6) {
      rgb[i * 3] = raw[i * 4];
      rgb[i * 3 + 1] = raw[i * 4 + 1];
      rgb[i * 3 + 2] = raw[i * 4 + 2];
      if (alpha) alpha[i] = raw[i * 4 + 3];
    } else if (colorType === 2) {
      rgb[i * 3] = raw[i * 3];
      rgb[i * 3 + 1] = raw[i * 3 + 1];
      rgb[i * 3 + 2] = raw[i * 3 + 2];
    } else if (colorType === 4) {
      const g = raw[i * 2];
      rgb[i * 3] = g;
      rgb[i * 3 + 1] = g;
      rgb[i * 3 + 2] = g;
      if (alpha) alpha[i] = raw[i * 2 + 1];
    } else if (colorType === 0) {
      const g = raw[i];
      rgb[i * 3] = g;
      rgb[i * 3 + 1] = g;
      rgb[i * 3 + 2] = g;
    } else if (colorType === 3) {
      const pi = raw[i];
      const pal = palette[pi] || [255, 255, 255];
      rgb[i * 3] = pal[0];
      rgb[i * 3 + 1] = pal[1];
      rgb[i * 3 + 2] = pal[2];
      if (alpha) alpha[i] = pi < trns.length ? trns[pi] : 255;
    }
  }

  return {
    width,
    height,
    colorSpace: '/DeviceRGB',
    bitsPerComponent: 8,
    filter: '/FlateDecode',
    data: zlib.deflateSync(rgb, { level: 6 }),
    softMask: alpha
      ? {
          width,
          height,
          data: zlib.deflateSync(alpha, { level: 6 }),
        }
      : undefined,
  };
}

function decodeLogoImage(logo?: { buffer: Buffer; mimeType: string } | null): EmbeddedImageData | null {
  if (!logo || !logo.buffer || logo.buffer.length === 0) return null;
  if (logo.mimeType === 'image/jpeg' || (logo.buffer[0] === 0xff && logo.buffer[1] === 0xd8)) {
    return parseJpegImage(logo.buffer);
  }
  if (logo.mimeType === 'image/png' || logo.buffer[0] === 0x89) {
    return parsePngImage(logo.buffer);
  }
  return null;
}

function diamondPath(cx: number, cy: number, half: number): string {
  return `${cx.toFixed(2)} ${(cy + half).toFixed(2)} m ${(cx + half).toFixed(2)} ${cy.toFixed(2)} l ${cx.toFixed(2)} ${(cy - half).toFixed(2)} l ${(cx - half).toFixed(2)} ${cy.toFixed(2)} l h f`;
}

function circlePath(cx: number, cy: number, r: number): string {
  const k = 0.55228475 * r;
  return [
    `${(cx + r).toFixed(2)} ${cy.toFixed(2)} m`,
    `${(cx + r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx + k).toFixed(2)} ${(cy + r).toFixed(2)} ${cx.toFixed(2)} ${(cy + r).toFixed(2)} c`,
    `${(cx - k).toFixed(2)} ${(cy + r).toFixed(2)} ${(cx - r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx - r).toFixed(2)} ${cy.toFixed(2)} c`,
    `${(cx - r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx - k).toFixed(2)} ${(cy - r).toFixed(2)} ${cx.toFixed(2)} ${(cy - r).toFixed(2)} c`,
    `${(cx + k).toFixed(2)} ${(cy - r).toFixed(2)} ${(cx + r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx + r).toFixed(2)} ${cy.toFixed(2)} c`,
    'h f',
  ].join(' ');
}

function buildPhoneLineCommands(params: {
  phoneText: string;
  centerX: number;
  y: number;
  fontWidths: number[];
  secondaryRgb: string;
  leftLimit: number;
  rightLimit: number;
}): string {
  const { phoneText, centerX, y, fontWidths, secondaryRgb, leftLimit, rightLimit } = params;
  const fontSize = 9.0;
  const textW = measureText(fontWidths, phoneText, fontSize);
  const badgeR = 4.6;
  const badgeGap = 4.5;
  const contentW = badgeR * 2 + badgeGap + textW;
  const startX = centerX - contentW / 2;
  const badgeCx = startX + badgeR;
  const badgeCy = y + 3.0;
  const textX = startX + badgeR * 2 + badgeGap;
  const endX = textX + textW;

  const diamondGap = 7.5;
  const diamondHalf = 2.0;
  const dLeftCx = startX - diamondGap;
  const dRightCx = endX + diamondGap;
  const lineGap = 6.0;
  const lineLen = Math.max(18, Math.min(48, dLeftCx - lineGap - leftLimit, rightLimit - (dRightCx + lineGap)));

  const cmds: string[] = [];
  cmds.push(`${secondaryRgb} rg ${secondaryRgb} RG`);
  cmds.push(`0.8 w`);
  // Side lines + diamonds
  cmds.push(`n ${(dLeftCx - lineGap - lineLen).toFixed(2)} ${badgeCy.toFixed(2)} m ${(dLeftCx - lineGap).toFixed(2)} ${badgeCy.toFixed(2)} l S`);
  cmds.push(`n ${(dRightCx + lineGap).toFixed(2)} ${badgeCy.toFixed(2)} m ${(dRightCx + lineGap + lineLen).toFixed(2)} ${badgeCy.toFixed(2)} l S`);
  cmds.push(`n ${diamondPath(dLeftCx, badgeCy, diamondHalf)}`);
  cmds.push(`n ${diamondPath(dRightCx, badgeCy, diamondHalf)}`);
  // Filled phone icon badge + crisp white handset glyph
  cmds.push(`n ${circlePath(badgeCx, badgeCy, badgeR)}`);
  cmds.push(`1 1 1 RG 1.15 w 1 J 1 j`);
  cmds.push(
    `n ${(badgeCx - 1.9).toFixed(2)} ${(badgeCy + 1.5).toFixed(2)} m ` +
      `${(badgeCx - 2.3).toFixed(2)} ${(badgeCy - 0.5).toFixed(2)} ` +
      `${(badgeCx + 0.2).toFixed(2)} ${(badgeCy - 2.3).toFixed(2)} ` +
      `${(badgeCx + 1.9).toFixed(2)} ${(badgeCy - 1.6).toFixed(2)} c S`
  );
  cmds.push(`1 1 1 rg`);
  cmds.push(`n ${circlePath(badgeCx - 1.45, badgeCy + 1.4, 0.72)}`);
  cmds.push(`n ${circlePath(badgeCx + 1.55, badgeCy - 1.25, 0.72)}`);
  // Phone text in crisp dark ink
  cmds.push(`0.14 0.14 0.16 rg`);
  cmds.push(`BT 1 0 0 1 ${textX.toFixed(2)} ${y.toFixed(2)} Tm /F3+0 ${fontSize} Tf ${(fontSize * 1.2).toFixed(2)} TL (${pdfEscape(phoneText)}) Tj T* ET`);
  return cmds.join('\n');
}

function fitBox(imgW: number, imgH: number, maxW: number, maxH: number): { w: number; h: number } {
  const ratio = Math.min(maxW / imgW, maxH / imgH);
  return { w: imgW * ratio, h: imgH * ratio };
}

function applyOverlayColors(
  rawStream: string,
  primaryRgb: string,
  secondaryRgb: string,
  accentRgb: string,
  isDefaultBw: boolean,
  seriesSubtitle = DEFAULT_ESHEET_SERIES_SUBTITLE,
  f4Widths?: number[]
): string {
  let out = rawStream;

  if (seriesSubtitle !== DEFAULT_ESHEET_SERIES_SUBTITLE) {
    const labelText = `(${seriesSubtitle}  \x01  Matric  \x01  All Punjab Boards)`;
    const labelW = f4Widths ? measureText(f4Widths, labelText, 11) : 310;
    const xPos = Math.max(48, 297.638 - labelW / 2);
    const escapedSubtitle = pdfEscape(seriesSubtitle);
    out = out.replace(
      /BT\s+1\s+0\s+0\s+1\s+[0-9.]+\s+708\.89\s+Tm\s*\/F4\+0\s+11\s+Tf\s*13\.2\s+TL\s*\(\\050Mock\s+Test\s+Series\s+Pattern[\s\S]*?\\051\)\s*Tj\s*T\*\s*ET/,
      `BT 1 0 0 1 ${xPos.toFixed(2)} 708.89 Tm /F4+0 11 Tf 13.2 TL (\\050${escapedSubtitle}  \\001  Matric  \\001  All Punjab Boards\\051) Tj T* ET`
    );
  }

  if (isDefaultBw) return out;

  // 1. Page 1 cover titles (only present on page 1)
  out = out.replace(
    /0\s+0\s+0\s+rg(\s*BT[\s\S]*?PRACTICE\s+E\\055SHEET[\s\S]*?ET)/,
    `${primaryRgb} rg$1`
  );
  out = out.replace(
    /(?:0\.27451\s+0\.27451\s+0\.313725|0\.301961\s+0\.301961\s+0\.301961)\s+rg(\s*BT[\s\S]*?(?:Mock\s+Test\s+Series\s+Pattern|All\s+Punjab\s+Boards)[\s\S]*?ET)/,
    `${secondaryRgb} rg$1`
  );
  out = out.replace(
    /0\s+0\s+0\s+rg(\s*BT[\s\S]*?(?:PHYSICS\s+\\057\s+CHEMISTRY|MATHEMATICS)[\s\S]*?ET)/,
    `${primaryRgb} rg$1`
  );

  // 2. Footer top double rule (thick lower rule in primary color, upper thin rule in secondary color)
  out = out.replace(
    /0\.439216\s+0\.439216\s+0\.439216\s+RG(\s*0\.8\s+w\s*\n\s*40\s+47\.39\s+m\s*\n\s*555\.276\s+47\.39\s+l\s*S)/,
    `${secondaryRgb} RG$1`
  );
  out = out.replace(
    /0\s+0\s+0\s+RG(\s*1\.6\s+w\s*\n\s*40\s+44\.89\s+m\s*\n\s*555\.276\s+44\.89\s+l\s*S)/,
    `${primaryRgb} RG$1`
  );

  // 3. Footer center "Sample Practice E-Sheet" in secondary color
  out = out.replace(
    /0\.301961\s+0\.301961\s+0\.301961\s+rg(\s*BT[\s\S]*?Sample\s+Practice\s+E\\055Sheet[\s\S]*?ET)/,
    `${secondaryRgb} rg$1`
  );

  // 4. Bottom pill border + dots in accent color, and EduNex.pk in secondary color
  out = out.replace(
    /0\.470588\s+0\.470588\s+0\.470588\s+RG(\s*0\.6\s+w\s*[\s\S]*?B\*)/,
    `${accentRgb} RG$1`
  );
  out = out.replace(
    /(B\*\s*)0\.470588\s+0\.470588\s+0\.470588\s+rg/,
    `$1${accentRgb} rg`
  );
  out = out.replace(
    /0\s+0\s+0\s+rg(\s*BT[\s\S]*?\(EduNex\.pk\)\s*Tj[\s\S]*?ET)/g,
    `${secondaryRgb} rg$1`
  );

  // 5. Right vertical margin divider lines in accent color
  out = out.replace(
    /0\.470588\s+0\.470588\s+0\.470588\s+RG(\s*1\.2\s+w\s*\n\s*n\s*\n\s*571\.076)/,
    `${accentRgb} RG$1`
  );

  return out;
}

export function customizeEsheetPdf(masterPdf: Buffer, options: CustomizeEsheetOptions): Buffer {
  const { entries, size, rootRef, infoRef, startXref } = parseLatestXref(masterPdf);

  // Locate FormXob.fname, FormXob.hdr, FormXob.wmname, and /Resources/Font object from Root -> Pages -> first Kid
  const rootObj = readObjectRaw(masterPdf, entries, parseInt(rootRef, 10)).toString('latin1');
  const pagesRefM = rootObj.match(/\/Pages\s+(\d+)\s+0\s+R/);
  if (!pagesRefM) throw new Error('Invalid E-Sheet PDF: missing Pages ref');
  const pagesObj = readObjectRaw(masterPdf, entries, parseInt(pagesRefM[1], 10)).toString('latin1');
  const kidsM = pagesObj.match(/\/Kids\s*\[([^\]]+)\]/);
  if (!kidsM) throw new Error('Invalid E-Sheet PDF: missing Kids');
  const kidNums = Array.from(kidsM[1].matchAll(/(\d+)\s+0\s+R/g)).map((m) => parseInt(m[1], 10));
  if (kidNums.length === 0) throw new Error('Invalid E-Sheet PDF: empty Kids');

  const p1Obj = readObjectRaw(masterPdf, entries, kidNums[0]).toString('latin1');
  const fnameM = p1Obj.match(/\/FormXob\.fname\s+(\d+)\s+0\s+R/);
  const hdrM = p1Obj.match(/\/FormXob\.hdr\s+(\d+)\s+0\s+R/);
  const wmM = p1Obj.match(/\/FormXob\.wmname\s+(\d+)\s+0\s+R/);
  if (!fnameM || !hdrM || !wmM) {
    throw new Error('Invalid E-Sheet PDF: missing branding Form XObjects');
  }
  const fnameNum = parseInt(fnameM[1], 10);
  const hdrNum = parseInt(hdrM[1], 10);
  const wmNum = parseInt(wmM[1], 10);

  const hdrOrigText = readObjectRaw(masterPdf, entries, hdrNum).toString('latin1');
  const fontRefM = hdrOrigText.match(/\/Font\s+(\d+)\s+0\s+R/);
  if (!fontRefM) throw new Error('Invalid E-Sheet PDF: missing shared Font ref');
  const fontDictNum = parseInt(fontRefM[1], 10);
  const widths = parseFontWidths(masterPdf, entries, fontDictNum);

  const instituteName = sanitizeEsheetText(options.instituteName, 'EduNex', 64);
  const primaryHex = normalizeHexColor(options.primaryColor, DEFAULT_ESHEET_COLORS.primary);
  const secondaryHex = normalizeHexColor(options.secondaryColor, DEFAULT_ESHEET_COLORS.secondary);
  const accentHex = normalizeHexColor(options.accentColor, DEFAULT_ESHEET_COLORS.accent);
  const isDefaultBw =
    primaryHex === '#000000' &&
    (secondaryHex === '#000000' || secondaryHex === '#262626') &&
    (accentHex === '#787878' || accentHex === '#000000');

  const primaryRgb = hexToPdfRgb(primaryHex);
  const secondaryRgb = hexToPdfRgb(secondaryHex);
  const accentRgb = hexToPdfRgb(accentHex);

  const phoneText = options.showPhone === false ? '' : formatEsheetPhones(options.phone1, options.phone2);
  const watermarkMode = normalizeEsheetWatermarkMode(options.watermarkMode);
  const seriesSubtitle = sanitizeEsheetSeriesSubtitle(options.seriesSubtitle);
  const decodedLogo = decodeLogoImage(options.logo);
  const showHeaderLogo = options.showLogo !== false && Boolean(decodedLogo);
  const useLogoWatermark =
    (watermarkMode === 'logo' || (watermarkMode === 'auto' && showHeaderLogo)) &&
    Boolean(decodedLogo);
  const logoImg = showHeaderLogo || useLogoWatermark ? decodedLogo : null;

  // Allocate new object numbers for optional logo XObject / SMask / ExtGState
  let nextObjNum = size;
  const alloc = () => nextObjNum++;
  const updates = new Map<number, Buffer>();

  let logoObjNum: number | null = null;
  let wmGsObjNum: number | null = null;

  if (logoImg) {
    let smaskObjNum: number | null = null;
    if (logoImg.softMask) {
      smaskObjNum = alloc();
      const smData = logoImg.softMask.data;
      const smHdr =
        `<< /Type /XObject /Subtype /Image /Width ${logoImg.softMask.width} /Height ${logoImg.softMask.height} ` +
        `/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${smData.length} >>\nstream\n`;
      updates.set(
        smaskObjNum,
        Buffer.concat([Buffer.from(smHdr, 'latin1'), smData, Buffer.from('\nendstream', 'latin1')])
      );
    }

    logoObjNum = alloc();
    const imgHdr =
      `<< /Type /XObject /Subtype /Image /Width ${logoImg.width} /Height ${logoImg.height} ` +
      `/ColorSpace ${logoImg.colorSpace} /BitsPerComponent ${logoImg.bitsPerComponent} ` +
      `/Filter ${logoImg.filter}` +
      (smaskObjNum !== null ? ` /SMask ${smaskObjNum} 0 R` : '') +
      ` /Length ${logoImg.data.length} >>\nstream\n`;
    updates.set(
      logoObjNum,
      Buffer.concat([Buffer.from(imgHdr, 'latin1'), logoImg.data, Buffer.from('\nendstream', 'latin1')])
    );

    wmGsObjNum = alloc();
    updates.set(wmGsObjNum, Buffer.from('<< /Type /ExtGState /ca 0.13 /CA 0.13 >>', 'latin1'));
  }

  // 1. Rebuild FormXob.hdr (top header: optional logo + Institute Name + optional phone line + double rules)
  const ruleLeft = showHeaderLogo ? 114 : 40;
  const ruleRight = 555.276;
  const textCenterX = showHeaderLogo ? (ruleLeft + ruleRight) / 2 : 297.638;
  const maxHdrNameWidth = showHeaderLogo ? ruleRight - ruleLeft - 24 : 500;
  const baseHdrSize = phoneText ? 31 : 34;
  let hdrSize = baseHdrSize;
  let hdrTc = 1.0;
  while (hdrSize > 14 && measureText(widths.f2, instituteName, hdrSize, hdrTc) > maxHdrNameWidth) {
    hdrSize -= 1;
    hdrTc = hdrSize >= 24 ? 0.6 : 0.2;
  }
  const hdrText =
    measureText(widths.f2, instituteName, hdrSize, hdrTc) > maxHdrNameWidth
      ? truncateToWidth(widths.f2, instituteName, hdrSize, maxHdrNameWidth)
      : instituteName;
  const hdrTextW = measureText(widths.f2, hdrText, hdrSize, hdrTc);
  const hdrTextX = textCenterX - hdrTextW / 2;
  const hdrTextY = phoneText ? 794.5 : 787.83;

  const hdrCmds: string[] = [
    '1 0 0 1 0 0 cm BT /F1 12 Tf 14.4 TL ET',
    '1 1 1 rg',
    'n 0 756.39 595.276 85.5 re f*',
  ];

  if (showHeaderLogo && logoImg && logoObjNum !== null) {
    const fitted = fitBox(logoImg.width, logoImg.height, 64, 62);
    const lx = 38 + (64 - fitted.w) / 2;
    const ly = 768 + (62 - fitted.h) / 2;
    hdrCmds.push(
      `q ${fitted.w.toFixed(2)} 0 0 ${fitted.h.toFixed(2)} ${lx.toFixed(2)} ${ly.toFixed(2)} cm /ImLogo Do Q`
    );
  }

  hdrCmds.push(`${primaryRgb} rg`);
  hdrCmds.push(
    `BT 1 0 0 1 0 0 Tm ${hdrTc.toFixed(2)} Tc 1 0 0 1 ${hdrTextX.toFixed(3)} ${hdrTextY.toFixed(2)} Tm /F2+0 ${hdrSize} Tf ${(hdrSize * 1.2).toFixed(2)} TL (${pdfEscape(hdrText)}) Tj 0 Tc ET`
  );

  if (phoneText) {
    hdrCmds.push(
      buildPhoneLineCommands({
        phoneText,
        centerX: textCenterX,
        y: 774.2,
        fontWidths: widths.f3,
        secondaryRgb,
        leftLimit: ruleLeft + 24,
        rightLimit: ruleRight - 24,
      })
    );
  }

  hdrCmds.push(
    `${secondaryRgb} RG 2.4 w n ${ruleLeft} 762.89 m ${ruleRight} 762.89 l S`,
    `${primaryRgb} RG 0.9 w n ${ruleLeft} 758.89 m ${ruleRight} 758.89 l S`
  );

  const hdrComp = zlib.deflateSync(Buffer.from(hdrCmds.join('\n') + '\n', 'latin1'));
  const hdrResources =
    showHeaderLogo && logoObjNum !== null
      ? `<< /Font ${fontDictNum} 0 R /XObject << /ImLogo ${logoObjNum} 0 R >> /ProcSet [ /PDF /Text /ImageB /ImageC /ImageI ] >>`
      : `<< /Font ${fontDictNum} 0 R /ProcSet [ /PDF /Text /ImageB /ImageC /ImageI ] >>`;
  updates.set(
    hdrNum,
    Buffer.concat([
      Buffer.from(
        `<< /BBox [ 0 0 595.276 841.89 ] /Filter /FlateDecode /FormType 1 /Matrix [ 1 0 0 1 0 0 ] /Resources ${hdrResources} /Subtype /Form /Type /XObject /Length ${hdrComp.length} >>\nstream\n`,
        'latin1'
      ),
      hdrComp,
      Buffer.from('\nendstream', 'latin1'),
    ])
  );

  // 2. Rebuild FormXob.wmname (center watermark: off, translucent logo, or rotated institute name)
  let wmStreamStr: string;
  let wmResources: string;
  if (watermarkMode === 'none' || (watermarkMode === 'logo' && !useLogoWatermark)) {
    wmStreamStr = '1 0 0 1 0 0 cm BT /F1 12 Tf 14.4 TL ET\n';
    wmResources = `<< /Font ${fontDictNum} 0 R /ProcSet [ /PDF /Text /ImageB /ImageC /ImageI ] >>`;
  } else if (useLogoWatermark && logoImg && logoObjNum !== null && wmGsObjNum !== null) {
    const wmFit = fitBox(logoImg.width, logoImg.height, 320, 320);
    const wx = 297.638 - wmFit.w / 2;
    const wy = 420.945 - wmFit.h / 2;
    wmStreamStr =
      `1 0 0 1 0 0 cm BT /F1 12 Tf 14.4 TL ET\n` +
      `q /GS_wm gs ${wmFit.w.toFixed(2)} 0 0 ${wmFit.h.toFixed(2)} ${wx.toFixed(2)} ${wy.toFixed(2)} cm /ImLogo Do Q\n`;
    wmResources = `<< /Font ${fontDictNum} 0 R /ExtGState << /GS_wm ${wmGsObjNum} 0 R >> /XObject << /ImLogo ${logoObjNum} 0 R >> /ProcSet [ /PDF /Text /ImageB /ImageC /ImageI ] >>`;
  } else {
    let wmSize = 60;
    const maxWmWidth = 520;
    while (wmSize > 22 && measureText(widths.f2, instituteName, wmSize) > maxWmWidth) {
      wmSize -= 2;
    }
    let wmLines: string[];
    if (measureText(widths.f2, instituteName, wmSize) <= maxWmWidth) {
      wmLines = [instituteName];
    } else {
      // Split long names cleanly near the middle on a word boundary
      const words = instituteName.split(/\s+/);
      let bestSplit = 1;
      let bestDiff = Infinity;
      for (let s = 1; s < words.length; s++) {
        const l1 = words.slice(0, s).join(' ');
        const l2 = words.slice(s).join(' ');
        const diff = Math.abs(l1.length - l2.length);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestSplit = s;
        }
      }
      const line1 = words.length > 1 ? words.slice(0, bestSplit).join(' ') : instituteName;
      const line2 = words.length > 1 ? words.slice(bestSplit).join(' ') : '';
      wmSize = 36;
      while (
        wmSize > 14 &&
        (measureText(widths.f2, line1, wmSize) > maxWmWidth ||
          measureText(widths.f2, line2, wmSize) > maxWmWidth)
      ) {
        wmSize -= 2;
      }
      wmLines = line2
        ? [
            truncateToWidth(widths.f2, line1, wmSize, maxWmWidth),
            truncateToWidth(widths.f2, line2, wmSize, maxWmWidth),
          ]
        : [truncateToWidth(widths.f2, line1, wmSize, maxWmWidth)];
    }
    const lineHeight = wmSize * 1.18;
    const totalH = (wmLines.length - 1) * lineHeight;
    const textCmds = wmLines.map((line, idx) => {
      const lw = measureText(widths.f2, line, wmSize);
      const ly = totalH / 2 - idx * lineHeight - wmSize / 3;
      return `BT 1 0 0 1 ${(-lw / 2).toFixed(3)} ${ly.toFixed(2)} Tm /F2+0 ${wmSize} Tf ${lineHeight.toFixed(2)} TL (${pdfEscape(line)}) Tj T* ET`;
    });
    wmStreamStr =
      `1 0 0 1 0 0 cm BT /F1 12 Tf 14.4 TL ET\n` +
      `q 0 0 0 rg .615661 .788011 -0.788011 .615661 297.638 420.945 cm\n` +
      `${textCmds.join('\n')}\nQ\n`;
    wmResources = `<< /Font ${fontDictNum} 0 R /ProcSet [ /PDF /Text /ImageB /ImageC /ImageI ] >>`;
  }
  const wmComp = zlib.deflateSync(Buffer.from(wmStreamStr, 'latin1'));
  updates.set(
    wmNum,
    Buffer.concat([
      Buffer.from(
        `<< /BBox [ 0 0 595.276 841.89 ] /Filter /FlateDecode /FormType 1 /Matrix [ 1 0 0 1 0 0 ] /Resources ${wmResources} /Subtype /Form /Type /XObject /Length ${wmComp.length} >>\nstream\n`,
        'latin1'
      ),
      wmComp,
      Buffer.from('\nendstream', 'latin1'),
    ])
  );

  // 3. Rebuild FormXob.fname (bottom-left institute name in primary color)
  const fnameSize = instituteName.length > 26 ? 6.4 : 7.5;
  const fnameText = truncateToWidth(widths.f3, instituteName, fnameSize, 138);
  const fnameStream = Buffer.from(
    `1 0 0 1 0 0 cm BT /F1 12 Tf 14.4 TL ET\n` +
      `${primaryRgb} rg\n` +
      `BT 1 0 0 1 40 32.89 Tm /F3+0 ${fnameSize} Tf ${(fnameSize * 1.2).toFixed(2)} TL (${pdfEscape(fnameText)}) Tj T* ET\n`,
    'latin1'
  );
  const fnameComp = zlib.deflateSync(fnameStream);
  updates.set(
    fnameNum,
    Buffer.concat([
      Buffer.from(
        `<< /BBox [ 0 0 595.276 841.89 ] /Filter /FlateDecode /FormType 1 /Matrix [ 1 0 0 1 0 0 ] /Resources << /Font ${fontDictNum} 0 R /ProcSet [ /PDF /Text /ImageB /ImageC /ImageI ] >> /Subtype /Form /Type /XObject /Length ${fnameComp.length} >>\nstream\n`,
        'latin1'
      ),
      fnameComp,
      Buffer.from('\nendstream', 'latin1'),
    ])
  );

  // 4. Recolor page overlay streams and update optional cover series subtitle
  const hasCustomSubtitle = seriesSubtitle !== DEFAULT_ESHEET_SERIES_SUBTITLE;
  if (!isDefaultBw || hasCustomSubtitle) {
    for (const pNum of kidNums) {
      const pText = readObjectRaw(masterPdf, entries, pNum).toString('latin1');
      const arrM = pText.match(/\/Contents\s+(\d+)\s+0\s+R/);
      if (!arrM) continue;
      const cArrText = readObjectRaw(masterPdf, entries, parseInt(arrM[1], 10)).toString('latin1');
      const cRefs = Array.from(cArrText.matchAll(/(\d+)\s+0\s+R/g)).map((m) => parseInt(m[1], 10));
      const overlayNum = cRefs[cRefs.length - 1];
      if (!overlayNum) continue;
      const overlayObj = readObjectRaw(masterPdf, entries, overlayNum);
      if (!overlayObj.includes(Buffer.from('stream'))) continue;
      const { body } = extractStreamContent(overlayObj);
      const rawStr = body.toString('latin1');
      const recolored = applyOverlayColors(
        rawStr,
        primaryRgb,
        secondaryRgb,
        accentRgb,
        isDefaultBw,
        seriesSubtitle,
        widths.f4
      );
      if (recolored !== rawStr) {
        const comp = zlib.deflateSync(Buffer.from(recolored, 'latin1'));
        updates.set(
          overlayNum,
          Buffer.concat([
            Buffer.from(`<< /Filter /FlateDecode /Length ${comp.length} >>\nstream\n`, 'latin1'),
            comp,
            Buffer.from('\nendstream', 'latin1'),
          ])
        );
      }
    }
  }

  // 5. Append updated objects as a standard ISO-32000 incremental update
  const chunks: Buffer[] = [masterPdf];
  let cursor = masterPdf.length;
  const newOffsets = new Map<number, number>();
  const sortedNums = Array.from(updates.keys()).sort((a, b) => a - b);

  const prefixNewline = Buffer.from('\n', 'latin1');
  chunks.push(prefixNewline);
  cursor += prefixNewline.length;

  for (const num of sortedNums) {
    newOffsets.set(num, cursor);
    const body = updates.get(num)!;
    const block = Buffer.concat([
      Buffer.from(`${num} 0 obj\n`, 'latin1'),
      body,
      Buffer.from('\nendobj\n', 'latin1'),
    ]);
    chunks.push(block);
    cursor += block.length;
  }

  // Build compact xref subsections for contiguous updated object numbers
  const xrefLines: string[] = ['xref'];
  let i = 0;
  while (i < sortedNums.length) {
    const subStart = sortedNums[i];
    let subLen = 1;
    while (i + subLen < sortedNums.length && sortedNums[i + subLen] === subStart + subLen) {
      subLen++;
    }
    xrefLines.push(`${subStart} ${subLen}`);
    for (let j = 0; j < subLen; j++) {
      const objN = subStart + j;
      const off = newOffsets.get(objN)!;
      xrefLines.push(`${String(off).padStart(10, '0')} 00000 n `);
    }
    i += subLen;
  }

  const trailerParts = [
    `/Size ${nextObjNum}`,
    `/Root ${rootRef}`,
    ...(infoRef ? [`/Info ${infoRef}`] : []),
    `/Prev ${startXref}`,
  ];
  xrefLines.push(`trailer\n<< ${trailerParts.join(' ')} >>`);
  xrefLines.push(`startxref\n${cursor}\n%%EOF\n`);

  chunks.push(Buffer.from(xrefLines.join('\n'), 'latin1'));
  return Buffer.concat(chunks);
}

export function resolveLocalEsheetPath(subject: EsheetSubject): string | null {
  const filename = ESHEET_META[subject].filename;
  const candidates = [
    path.resolve(process.cwd(), 'public', 'ESheet', filename),
    path.resolve(process.cwd(), 'dist', 'ESheet', filename),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export async function loadMasterEsheetPdf(subject: EsheetSubject): Promise<{
  buffer: Buffer;
  source: 'r2' | 'local';
}> {
  // Always try Cloudflare R2 /ESheet/ master first when configured
  const fromR2 = await fetchGlobalEsheet(subject).catch(() => null);
  if (fromR2 && fromR2.length > 0) {
    return { buffer: fromR2, source: 'r2' };
  }

  const localPath = resolveLocalEsheetPath(subject);
  if (!localPath) {
    throw new Error(`Master ${ESHEET_META[subject].title} PDF is not available yet.`);
  }
  return { buffer: fs.readFileSync(localPath), source: 'local' };
}

export const ESHEET_CONSTANTS = {
  promo: ESHEET_FOOTER_PROMO,
  domain: ESHEET_FOOTER_DOMAIN,
};
