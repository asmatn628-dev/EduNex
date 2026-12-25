import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import worker from '../R2/worker.ts';
import { customizeEsheetPdf, ESHEET_CONSTANTS } from '../server/esheetPdf.ts';
import {
  DEFAULT_ESHEET_SERIES_SUBTITLE,
  buildEsheetDownloadFilename,
  formatEsheetPhones,
  hexToPdfRgb,
  isEsheetPathname,
  isValidHexColor,
  normalizeEsheetWatermarkMode,
  normalizeHexColor,
  sanitizeEsheetPhone,
  sanitizeEsheetSeriesSubtitle,
  sanitizeEsheetText,
  validatePublicEsheetInstituteName,
} from '../src/utils/esheet.ts';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makeSyntheticRgbaPng(size = 32): Buffer {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      const p = row + 1 + x * 4;
      const inCircle = Math.hypot(x - size / 2, y - size / 2) <= size * 0.42;
      raw[p] = 27;
      raw[p + 1] = 67;
      raw[p + 2] = 50;
      raw[p + 3] = inCircle ? 255 : 0;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function inflateAllStreams(pdf: Buffer): string {
  const parts: string[] = [];
  let cursor = 0;
  const kwStream = Buffer.from('stream');
  const kwEnd = Buffer.from('endstream');
  while (cursor < pdf.length) {
    const sIdx = pdf.indexOf(kwStream, cursor);
    if (sIdx === -1) break;
    // Skip "endstream" hits
    if (sIdx >= 3 && pdf.subarray(sIdx - 3, sIdx).toString('latin1') === 'end') {
      cursor = sIdx + 6;
      continue;
    }
    let dataStart = sIdx + kwStream.length;
    if (pdf[dataStart] === 0x0d && pdf[dataStart + 1] === 0x0a) dataStart += 2;
    else if (pdf[dataStart] === 0x0a || pdf[dataStart] === 0x0d) dataStart += 1;
    else {
      cursor = sIdx + 6;
      continue;
    }
    const eIdx = pdf.indexOf(kwEnd, dataStart);
    if (eIdx === -1) break;
    let dataEnd = eIdx;
    if (pdf[dataEnd - 2] === 0x0d && pdf[dataEnd - 1] === 0x0a) dataEnd -= 2;
    else if (pdf[dataEnd - 1] === 0x0a || pdf[dataEnd - 1] === 0x0d) dataEnd -= 1;
    const raw = pdf.subarray(dataStart, dataEnd);
    try {
      parts.push(zlib.inflateSync(raw).toString('latin1'));
    } catch {
      // Uncompressed PDF content stream
      parts.push(raw.toString('latin1'));
    }
    cursor = eIdx + kwEnd.length;
  }
  return parts.join('\n');
}

function createMockBinaryR2Env() {
  const objects = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  const mockBucket = {
    async put(
      key: string,
      value: ArrayBuffer | Uint8Array | string,
      options?: { httpMetadata?: { contentType?: string } }
    ) {
      let bytes: Uint8Array;
      if (typeof value === 'string') bytes = new TextEncoder().encode(value);
      else if (value instanceof Uint8Array) bytes = new Uint8Array(value);
      else bytes = new Uint8Array(value);
      objects.set(key, { bytes, contentType: options?.httpMetadata?.contentType });
    },
    async get(key: string) {
      const entry = objects.get(key);
      if (!entry) return null;
      return {
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(entry.bytes);
            controller.close();
          },
        }),
        size: entry.bytes.byteLength,
        httpMetadata: { contentType: entry.contentType || 'application/octet-stream' },
        async arrayBuffer(): Promise<ArrayBuffer> {
          const copy = new Uint8Array(entry.bytes.byteLength);
          copy.set(entry.bytes);
          return copy.buffer;
        },
        async text() {
          return new TextDecoder().decode(entry.bytes);
        },
      };
    },
    async head(key: string) {
      const entry = objects.get(key);
      return entry ? { size: entry.bytes.byteLength } : null;
    },
    async delete(key: string) {
      objects.delete(key);
    },
  };
  return { env: { R2_BUCKET: mockBucket, R2_SYNC_TOKEN: 'secret-sync' }, objects };
}

test('esheet utility helpers normalize colors, sanitize text/phones, and build filenames', () => {
  assert.equal(isValidHexColor('#1B4332'), true);
  assert.equal(isValidHexColor('#1b4332'), true);
  assert.equal(isValidHexColor('#123'), false);
  assert.equal(normalizeHexColor('bad', '#1b4332'), '#1B4332');
  assert.equal(hexToPdfRgb('#000000'), '0.0000 0.0000 0.0000');
  assert.equal(hexToPdfRgb('#FFFFFF'), '1.0000 1.0000 1.0000');

  assert.equal(sanitizeEsheetText('  Al-Noor \u2019School\u2019  '), "Al-Noor 'School'");
  assert.equal(sanitizeEsheetText('   ', 'EduNex'), 'EduNex');
  assert.equal(sanitizeEsheetPhone('0300-1234567 abc'), '0300-1234567');
  assert.equal(formatEsheetPhones('0300-1234567', ''), '0300-1234567');
  assert.equal(formatEsheetPhones('0300-1234567', '0321-7654321'), '0300-1234567, 0321-7654321');
  assert.equal(
    buildEsheetDownloadFilename("Al-Noor Grammar School (Main)", 'science'),
    'Al-Noor-Grammar-School-Main-Science-E-Sheet.pdf'
  );
  assert.equal(
    buildEsheetDownloadFilename('Oakridge Campus', 'maths'),
    'Oakridge-Campus-Maths-E-Sheet.pdf'
  );
});

test('master Science and Maths E-Sheet PDFs are clean B&W, no-logo, EduNex-branded, and free of third-party links', () => {
  const files = [
    { name: 'EduNex-Science-E-Sheet.pdf', minLinks: 39 },
    { name: 'EduNex-Maths-E-Sheet.pdf', minLinks: 51 },
  ];
  for (const file of files) {
    const p = path.resolve(process.cwd(), 'public', 'ESheet', file.name);
    assert.ok(fs.existsSync(p), `Missing master file ${file.name}`);
    const buf = fs.readFileSync(p);
    assert.equal(buf.subarray(0, 5).toString('ascii'), '%PDF-');

    const rawLatin = buf.toString('latin1');
    assert.equal(/\/Subtype\s*\/Image/.test(rawLatin), false, `${file.name} must not contain raster logos`);
    assert.equal(/waqasnawaz/i.test(rawLatin), false, `${file.name} must not contain waqasnawaz URLs`);

    const uriMatches = rawLatin.match(/https:\/\/EduNex\.pk/g) || [];
    assert.ok(uriMatches.length >= file.minLinks, `${file.name} expected >= ${file.minLinks} EduNex.pk URIs`);

    const streams = inflateAllStreams(buf);
    assert.equal(/waqas/i.test(streams), false, `${file.name} streams must not mention waqas`);
    assert.equal(/smart syllabus/i.test(streams), false, `${file.name} streams must not mention smart syllabus`);
    assert.equal(streams.includes('(EDUNEX)'), false, `${file.name} must use mixed-case EduNex`);
    assert.ok(streams.includes(ESHEET_CONSTANTS.promo), `${file.name} must contain promo line`);
    assert.ok(streams.includes(ESHEET_CONSTANTS.domain), `${file.name} must contain EduNex.pk domain`);
    assert.ok(streams.includes('(EduNex)'), `${file.name} must contain EduNex brand`);
  }
});

test('customizeEsheetPdf applies logo, dual phones, colors, special chars, and long names cleanly', () => {
  const sci = fs.readFileSync(path.resolve(process.cwd(), 'public', 'ESheet', 'EduNex-Science-E-Sheet.pdf'));
  const mat = fs.readFileSync(path.resolve(process.cwd(), 'public', 'ESheet', 'EduNex-Maths-E-Sheet.pdf'));
  const logoPng = makeSyntheticRgbaPng(32);

  // 1. Branded Science PDF with RGBA PNG logo + 2 phones + EduNex Green palette
  const greenOut = customizeEsheetPdf(sci, {
    instituteName: 'Al-Noor Grammar School',
    phone1: '0300-1234567',
    phone2: '0321-7654321',
    showPhone: true,
    showLogo: true,
    primaryColor: '#1B4332',
    secondaryColor: '#A61C1C',
    accentColor: '#D4A017',
    logo: { buffer: logoPng, mimeType: 'image/png' },
  });
  const greenRaw = greenOut.toString('latin1');
  assert.ok(greenOut.length > sci.length);
  assert.ok(greenRaw.includes('/ImLogo'));
  assert.ok(greenRaw.includes('/SMask'));
  assert.ok(greenRaw.includes('/GS_wm'));
  assert.ok(greenRaw.includes('/Prev '));

  const greenStreams = inflateAllStreams(greenOut);
  assert.ok(greenStreams.includes('(Al-Noor Grammar School)'));
  assert.ok(greenStreams.includes('(0300-1234567, 0321-7654321)'));
  assert.ok(greenStreams.includes(hexToPdfRgb('#1B4332')));
  assert.ok(greenStreams.includes(hexToPdfRgb('#A61C1C')));
  assert.ok(greenStreams.includes(hexToPdfRgb('#D4A017')));
  assert.ok(greenStreams.includes(ESHEET_CONSTANTS.domain));

  // 2. Maths PDF with special PDF characters, long name, B&W, no logo, no phone
  const bwOut = customizeEsheetPdf(mat, {
    instituteName: "St. Mary's (High) School & Science College",
    phone1: '0300-1111111',
    showPhone: false,
    showLogo: false,
    primaryColor: '#000000',
    secondaryColor: '#262626',
    accentColor: '#787878',
    logo: { buffer: logoPng, mimeType: 'image/png' },
  });
  const bwRaw = bwOut.toString('latin1');
  assert.equal(bwRaw.includes('/ImLogo'), false);
  assert.equal(bwRaw.includes('/SMask'), false);
  const bwTailStreams = inflateAllStreams(bwOut.subarray(mat.length));
  assert.ok(bwTailStreams.includes("\\(High\\)"));
  assert.equal(bwTailStreams.includes('0300-1111111'), false);
});

test('R2 worker /esheet endpoint enforces auth, role, subject, and PDF magic bytes', async () => {
  const { env, objects } = createMockBinaryR2Env();
  const base = 'https://worker.example.com';

  // Unauthorized
  const noAuth = await worker.fetch(new Request(`${base}/esheet?name=science`), env);
  assert.equal(noAuth.status, 401);

  // Invalid subject
  const badSubj = await worker.fetch(
    new Request(`${base}/esheet?name=history`, {
      headers: {
        Authorization: 'Bearer secret-sync',
        'X-Institute-Id': 'inst_global',
        'X-User-Role': 'admin',
      },
    }),
    env
  );
  assert.equal(badSubj.status, 400);

  // Non-system role cannot PUT
  const nonSys = await worker.fetch(
    new Request(`${base}/esheet?name=science`, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer secret-sync',
        'X-Institute-Id': 'inst_global',
        'X-User-Role': 'admin',
        'Content-Type': 'application/pdf',
      },
      body: Buffer.from('%PDF-1.3 fake'),
    }),
    env
  );
  assert.equal(nonSys.status, 403);

  // Reject non-PDF bytes
  const badBytes = await worker.fetch(
    new Request(`${base}/esheet?name=science`, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer secret-sync',
        'X-Institute-Id': 'inst_global',
        'X-User-Role': 'system',
        'Content-Type': 'application/pdf',
      },
      body: Buffer.from('not a pdf'),
    }),
    env
  );
  assert.equal(badBytes.status, 400);

  // Upload valid PDF & fetch back
  const samplePdf = Buffer.from('%PDF-1.3\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
  const putRes = await worker.fetch(
    new Request(`${base}/esheet?name=science`, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer secret-sync',
        'X-Institute-Id': 'inst_global',
        'X-User-Role': 'system',
        'Content-Type': 'application/pdf',
      },
      body: samplePdf,
    }),
    env
  );
  assert.equal(putRes.status, 200);
  assert.ok(objects.has('ESheet/EduNex-Science-E-Sheet.pdf'));

  const getRes = await worker.fetch(
    new Request(`${base}/esheet?name=science`, {
      headers: {
        Authorization: 'Bearer secret-sync',
        'X-Institute-Id': 'inst_global',
        'X-User-Role': 'admin',
      },
    }),
    env
  );
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get('Content-Type'), 'application/pdf');
  const roundtrip = Buffer.from(await getRes.arrayBuffer());
  assert.deepEqual(roundtrip, samplePdf);
});

test('public E-Sheet helpers validate route paths and institute names', () => {
  assert.equal(isEsheetPathname('/esheet'), true);
  assert.equal(isEsheetPathname('/e-sheets/'), true);
  assert.equal(isEsheetPathname('/esheets'), true);
  assert.equal(isEsheetPathname('/E-Sheet'), true);
  assert.equal(isEsheetPathname('/'), false);
  assert.equal(isEsheetPathname('/settings'), false);
  assert.equal(isEsheetPathname('/ESheet/EduNex-Science-E-Sheet.pdf'), false);

  assert.equal(validatePublicEsheetInstituteName('').ok, false);
  assert.equal(validatePublicEsheetInstituteName('A').ok, false);
  const ok = validatePublicEsheetInstituteName('  Al-Noor   Science Academy  ');
  assert.equal(ok.ok, true);
  assert.equal(ok.value, 'Al-Noor Science Academy');
});

test('public E-Sheet HTTP endpoints work without sign-in and enforce validation & logo magic bytes', async () => {
  const prevDisableFs = process.env.DISABLE_FIRESTORE;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevListen = process.env.DISABLE_SERVER_LISTEN;

  process.env.DISABLE_FIRESTORE = 'true';
  process.env.DISABLE_R2 = 'true';
  process.env.DISABLE_SERVER_LISTEN = 'true';

  const { createApiApp } = await import('../server.ts');
  const app = createApiApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    // Catalog endpoint is open to everyone
    const statusRes = await fetch(`${base}/api/esheet/public/status`);
    assert.equal(statusRes.status, 200);
    const statusData = (await statusRes.json()) as { sheets: Array<{ id: string; pages: number }> };
    assert.equal(statusData.sheets.length, 2);
    assert.equal(statusData.sheets[0].id, 'science');
    assert.equal(statusData.sheets[1].id, 'maths');

    // Rejects invalid subject
    const badSubj = await fetch(`${base}/api/esheet/public/history/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instituteName: 'Test School' }),
    });
    assert.equal(badSubj.status, 400);

    // Rejects blank institute name
    const blankName = await fetch(`${base}/api/esheet/public/science/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instituteName: ' ' }),
    });
    assert.equal(blankName.status, 400);

    // Rejects spoofed PNG magic bytes
    const spoofDataUrl = `data:image/png;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;
    const badLogo = await fetch(`${base}/api/esheet/public/science/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Public Test Academy',
        showLogo: true,
        logoDataUrl: spoofDataUrl,
      }),
    });
    assert.equal(badLogo.status, 400);

    // Generates valid customized Science PDF without login
    const okPdf = await fetch(`${base}/api/esheet/public/science/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Bright Future Academy',
        showPhone: true,
        phone1: '0300-5551234',
        showLogo: false,
        primaryColor: '#1E3A8A',
        secondaryColor: '#B91C1C',
        accentColor: '#C59B27',
      }),
    });
    assert.equal(okPdf.status, 200);
    assert.equal(okPdf.headers.get('Content-Type'), 'application/pdf');
    assert.equal(okPdf.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.ok(
      (okPdf.headers.get('Content-Disposition') || '').includes(
        'Bright-Future-Academy-Science-E-Sheet.pdf'
      )
    );
    const pdfBytes = Buffer.from(await okPdf.arrayBuffer());
    assert.equal(pdfBytes.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.ok(pdfBytes.length > 100000);

    // Generates Maths PDF with watermarkMode and custom seriesSubtitle
    const customMathsRes = await fetch(`${base}/api/esheet/public/maths/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Crescent Collegiate',
        showPhone: true,
        phone1: '0301-9988776',
        showLogo: false,
        watermarkMode: 'none',
        seriesSubtitle: 'Pre-Board Examination',
        primaryColor: '#0F766E',
        secondaryColor: '#334155',
        accentColor: '#CA8A04',
      }),
    });
    assert.equal(customMathsRes.status, 200);
    const customMathsBytes = Buffer.from(await customMathsRes.arrayBuffer());
    assert.equal(customMathsBytes.subarray(0, 5).toString('ascii'), '%PDF-');
    const mathsStreams = inflateAllStreams(customMathsBytes);
    assert.ok(mathsStreams.includes('Pre-Board Examination'));
    assert.equal(mathsStreams.includes('(CRESCENT COLLEGIATE) Tj'), false);

    // Live preview endpoint handles short/empty name cleanly and serves inline PDF
    const previewRes = await fetch(`${base}/api/esheet/public/science/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: '',
        primaryColor: '#1B4332',
        secondaryColor: '#A61C1C',
        accentColor: '#D4A017',
      }),
    });
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.headers.get('Content-Type'), 'application/pdf');
    assert.ok((previewRes.headers.get('Content-Disposition') || '').startsWith('inline;'));
    const previewBytes = Buffer.from(await previewRes.arrayBuffer());
    assert.equal(previewBytes.subarray(0, 5).toString('ascii'), '%PDF-');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevDisableFs === undefined) delete process.env.DISABLE_FIRESTORE;
    else process.env.DISABLE_FIRESTORE = prevDisableFs;
    if (prevDisableR2 === undefined) delete process.env.DISABLE_R2;
    else process.env.DISABLE_R2 = prevDisableR2;
    if (prevListen === undefined) delete process.env.DISABLE_SERVER_LISTEN;
    else process.env.DISABLE_SERVER_LISTEN = prevListen;
  }
});

test('customizeEsheetPdf respects watermarkMode and custom seriesSubtitle in B&W and colored modes', () => {
  assert.equal(normalizeEsheetWatermarkMode('LOGO'), 'logo');
  assert.equal(normalizeEsheetWatermarkMode('text'), 'text');
  assert.equal(normalizeEsheetWatermarkMode('none'), 'none');
  assert.equal(normalizeEsheetWatermarkMode('unknown'), 'auto');
  assert.equal(sanitizeEsheetSeriesSubtitle('   '), DEFAULT_ESHEET_SERIES_SUBTITLE);
  assert.equal(sanitizeEsheetSeriesSubtitle('Send-Up Examination'), 'Send-Up Examination');

  const sci = fs.readFileSync(path.resolve(process.cwd(), 'public', 'ESheet', 'EduNex-Science-E-Sheet.pdf'));
  const logoPng = makeSyntheticRgbaPng(32);

  // 1. watermarkMode: 'none' suppresses both center logo watermark and diagonal text watermark even when showLogo=true
  const noneWmOut = customizeEsheetPdf(sci, {
    instituteName: 'Horizon Grammar',
    showLogo: true,
    watermarkMode: 'none',
    seriesSubtitle: 'Monthly Assessment Series',
    primaryColor: '#000000',
    secondaryColor: '#262626',
    accentColor: '#787878',
    logo: { buffer: logoPng, mimeType: 'image/png' },
  });
  const noneTailStreams = inflateAllStreams(noneWmOut.subarray(sci.length));
  assert.ok(noneTailStreams.includes('Monthly Assessment Series'));
  assert.equal(noneTailStreams.includes('.615661 .788011 -0.788011 .615661'), false);

  // 2. watermarkMode: 'text' uses rotated campus text watermark even when showLogo=true renders the header logo
  const textWmOut = customizeEsheetPdf(sci, {
    instituteName: 'Horizon Grammar',
    showLogo: true,
    watermarkMode: 'text',
    seriesSubtitle: 'Send-Up Examination',
    primaryColor: '#1B4332',
    secondaryColor: '#A61C1C',
    accentColor: '#D4A017',
    logo: { buffer: logoPng, mimeType: 'image/png' },
  });
  const textRaw = textWmOut.toString('latin1');
  assert.ok(textRaw.includes('/ImLogo'));
  const textTailStreams = inflateAllStreams(textWmOut.subarray(sci.length));
  assert.ok(textTailStreams.includes('Send-Up Examination'));
  assert.ok(textTailStreams.includes('.615661 .788011 -0.788011 .615661'));
  assert.ok(textTailStreams.includes('(Horizon Grammar)'));
});


