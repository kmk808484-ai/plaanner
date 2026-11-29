(function (global) {
  'use strict';

  /* ============================================================================
   * BrainQrSync v0.5 — High-Reliability Offline QR & CSV Sync Engine
   * - ISO/IEC 18004 QR Code Encoder: Alphanumeric Mode (0b0010) + Byte Mode
   * - Error Correction Levels M (15%) & Q (25% default for printed paper)
   * - Native Gzip Compression + RFC 9285 Base45 (100% QR Alphanumeric charset)
   * - Frame Verification: Document ID + IEEE 802.3 CRC32 + Missing-Frame Check
   * - Lossless High-DPI PNG (module >= 10px, 5-module Quiet Zone, zero JPEG)
   * - Interactive A4 Graphic Drag-and-Drop Layout + Default 2-Column PDF Print
   * - 100% Offline, Zero External Network Calls, CDR-Safe Formula Defanging
   * ============================================================================ */

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ---- 1. IEEE 802.3 CRC32 ----
  const CRC32_TABLE = new Uint32Array(256);
  (function initCrc32() {
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      CRC32_TABLE[i] = c >>> 0;
    }
  })();

  function crc32Hex(str) {
    const bytes = typeof str === 'string' ? new TextEncoder().encode(str) : str;
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return ((crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0');
  }

  // ---- 2. RFC 9285 Base45 (100% subset of QR Alphanumeric Charset) ----
  const BASE45_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

  function base45Encode(bytes) {
    const out = [];
    for (let i = 0; i < bytes.length; i += 2) {
      if (i + 1 < bytes.length) {
        const x = (bytes[i] << 8) | bytes[i + 1];
        const e = Math.floor(x / (45 * 45));
        const rem = x % (45 * 45);
        const d = Math.floor(rem / 45);
        const c = rem % 45;
        out.push(BASE45_ALPHABET[c], BASE45_ALPHABET[d], BASE45_ALPHABET[e]);
      } else {
        const x = bytes[i];
        const d = Math.floor(x / 45);
        const c = x % 45;
        out.push(BASE45_ALPHABET[c], BASE45_ALPHABET[d]);
      }
    }
    return out.join('');
  }

  function base45Decode(str) {
    const s = String(str || '');
    const out = [];
    for (let i = 0; i < s.length; i += 3) {
      const c = BASE45_ALPHABET.indexOf(s[i]);
      const d = BASE45_ALPHABET.indexOf(s[i + 1]);
      if (c < 0 || d < 0) throw new Error('Base45 디코딩 오류');
      if (i + 2 < s.length) {
        const e = BASE45_ALPHABET.indexOf(s[i + 2]);
        if (e < 0) throw new Error('Base45 디코딩 오류');
        const x = c + d * 45 + e * 45 * 45;
        if (x > 65535) throw new Error('Base45 범위 초과');
        out.push((x >> 8) & 0xff, x & 0xff);
      } else {
        const x = c + d * 45;
        if (x > 255) throw new Error('Base45 범위 초과');
        out.push(x);
      }
    }
    return new Uint8Array(out);
  }

  // ---- 3. Native Browser Gzip Compression / Decompression (100% Offline) ----
  async function gzipCompress(text) {
    const raw = new TextEncoder().encode(String(text || ''));
    if (typeof CompressionStream === 'function') {
      try {
        const cs = new CompressionStream('gzip');
        const writer = cs.writable.getWriter();
        writer.write(raw);
        writer.close();
        const buf = await new Response(cs.readable).arrayBuffer();
        return { bytes: new Uint8Array(buf), compressed: true };
      } catch (_) {}
    }
    return { bytes: raw, compressed: false };
  }

  async function gzipDecompress(bytes) {
    if (typeof DecompressionStream === 'function') {
      const ds = new DecompressionStream('gzip');
      const writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return new TextDecoder().decode(buf);
    }
    throw new Error('이 브라우저는 Gzip 압축 해제를 지원하지 않습니다.');
  }

  // ---- 4. Pure-JS ISO/IEC 18004 QR Code Generator (ECC M & Q + Alphanumeric Mode) ----
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(ecLen) {
    let poly = [1];
    for (let i = 0; i < ecLen; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeRemainder(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const rem = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1];
      rem[ecLen - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return rem;
  }

  // ISO/IEC 18004 RS block tables for ECC Level M (15%) and Level Q (25%) — Versions 1..20
  const QR_RS_TABLES = {
    M: [
      null,
      [26, 10, [[1, 16]]],
      [44, 16, [[1, 28]]],
      [70, 26, [[1, 44]]],
      [100, 18, [[2, 32]]],
      [134, 24, [[2, 43]]],
      [172, 16, [[4, 27]]],
      [196, 18, [[4, 31]]],
      [242, 22, [[2, 38], [2, 39]]],
      [292, 22, [[3, 36], [2, 37]]],
      [346, 26, [[4, 43], [1, 44]]],
      [404, 30, [[1, 50], [4, 51]]],
      [466, 22, [[6, 36], [2, 37]]],
      [532, 22, [[8, 37], [1, 38]]],
      [581, 24, [[4, 40], [5, 41]]],
      [655, 24, [[5, 41], [5, 42]]],
      [733, 28, [[7, 45], [3, 46]]],
      [815, 28, [[10, 46], [1, 47]]],
      [901, 26, [[9, 43], [4, 44]]],
      [991, 26, [[3, 44], [11, 45]]],
      [1085, 26, [[3, 41], [13, 42]]]
    ],
    Q: [
      null,
      [26, 13, [[1, 13]]],
      [44, 22, [[1, 22]]],
      [70, 18, [[2, 17]]],
      [100, 26, [[2, 24]]],
      [134, 18, [[2, 15], [2, 16]]],
      [172, 24, [[4, 19]]],
      [196, 18, [[2, 14], [4, 15]]],
      [242, 22, [[4, 18], [2, 19]]],
      [292, 20, [[4, 16], [4, 17]]],
      [346, 24, [[6, 19], [2, 20]]],
      [404, 28, [[4, 22], [4, 23]]],
      [466, 26, [[4, 20], [6, 21]]],
      [532, 24, [[8, 20], [4, 21]]],
      [581, 20, [[11, 16], [5, 17]]],
      [655, 30, [[5, 24], [7, 25]]],
      [733, 24, [[15, 19], [2, 20]]],
      [815, 28, [[1, 22], [15, 23]]],
      [901, 28, [[17, 22], [1, 23]]],
      [991, 26, [[17, 21], [4, 22]]],
      [1085, 30, [[15, 24], [5, 25]]]
    ]
  };

  const ALIGN_POS = [
    null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54],
    [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70],
    [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90]
  ];

  function isQrAlphanumeric(str) {
    for (let i = 0; i < str.length; i++) {
      if (BASE45_ALPHABET.indexOf(str[i]) < 0) return false;
    }
    return true;
  }

  function getTotalDataCodewords(ver, ecLevel) {
    const entry = QR_RS_TABLES[ecLevel][ver];
    let total = 0;
    entry[2].forEach(([cnt, dcw]) => { total += cnt * dcw; });
    return total;
  }

  function getRequiredBits(text, isAlnum, ver) {
    if (isAlnum) {
      const countBits = ver <= 9 ? 9 : 11;
      const pairs = Math.floor(text.length / 2);
      const rem = text.length % 2;
      return 4 + countBits + pairs * 11 + rem * 6;
    }
    const byteLen = new TextEncoder().encode(text).length;
    const countBits = ver <= 9 ? 8 : 16;
    return 4 + countBits + byteLen * 8;
  }

  function encodeQrMatrix(text, ecLevel = 'Q') {
    const str = String(text || '');
    const level = ecLevel === 'M' ? 'M' : 'Q';
    const isAlnum = isQrAlphanumeric(str);

    let ver = 1;
    while (ver <= 20) {
      const maxBits = getTotalDataCodewords(ver, level) * 8;
      if (getRequiredBits(str, isAlnum, ver) <= maxBits) break;
      ver++;
    }
    if (ver > 20) throw new Error('QR 단일 프레임 용량 초과');

    const [, ecPerBlock, groups] = QR_RS_TABLES[level][ver];
    const totalDataCw = getTotalDataCodewords(ver, level);
    const maxBits = totalDataCw * 8;

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    if (isAlnum) {
      pushBits(0b0010, 4); // Alphanumeric mode (5.5 bits per char!)
      pushBits(str.length, ver <= 9 ? 9 : 11);
      for (let i = 0; i < str.length; i += 2) {
        const a = BASE45_ALPHABET.indexOf(str[i]);
        if (i + 1 < str.length) {
          const b = BASE45_ALPHABET.indexOf(str[i + 1]);
          pushBits(a * 45 + b, 11);
        } else {
          pushBits(a, 6);
        }
      }
    } else {
      const bytes = new TextEncoder().encode(str);
      pushBits(0b0100, 4); // Byte mode
      pushBits(bytes.length, ver <= 9 ? 8 : 16);
      for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
    }

    for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCw = new Uint8Array(totalDataCw);
    let byteIdx = 0;
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataCw[byteIdx++] = b;
    }
    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (byteIdx < totalDataCw) {
      dataCw[byteIdx++] = padBytes[padIdx % 2];
      padIdx++;
    }

    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    groups.forEach(([cnt, dcw]) => {
      for (let i = 0; i < cnt; i++) {
        const blk = dataCw.slice(offset, offset + dcw);
        offset += dcw;
        dataBlocks.push(blk);
        ecBlocks.push(rsComputeRemainder(blk, ecPerBlock));
      }
    });

    const finalCw = [];
    const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
    for (let i = 0; i < maxDataLen; i++) {
      for (let b = 0; b < dataBlocks.length; b++) {
        if (i < dataBlocks[b].length) finalCw.push(dataBlocks[b][i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (let b = 0; b < ecBlocks.length; b++) finalCw.push(ecBlocks[b][i]);
    }

    const size = ver * 4 + 17;
    const mat = Array.from({ length: size }, () => new Int8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, dark) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      mat[r][c] = dark ? 1 : -1;
      isFunc[r][c] = 1;
    };

    const drawFinder = (tr, tc) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = tr + dr, c = tc + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(r, c, inOuter && (onBorder || inCenter));
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    const pos = ALIGN_POS[ver] || [];
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        const r0 = pos[i], c0 = pos[j];
        if ((r0 === 6 && c0 === 6) || (r0 === 6 && c0 === size - 7) || (r0 === size - 7 && c0 === 6)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            setFunc(r0 + dr, c0 + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
          }
        }
      }
    }

    for (let i = 0; i <= 8; i++) {
      if (!isFunc[8][i]) setFunc(8, i, false);
      if (!isFunc[i][8]) setFunc(i, 8, false);
    }
    for (let i = size - 8; i < size; i++) {
      if (!isFunc[8][i]) setFunc(8, i, false);
      if (!isFunc[i][8]) setFunc(i, 8, false);
    }
    setFunc(size - 8, 8, true);

    if (ver >= 7) {
      let rem = ver;
      for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const vBits = (ver << 12) | rem;
      for (let i = 0; i < 18; i++) {
        const bit = ((vBits >>> i) & 1) === 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunc(a, b, bit);
        setFunc(b, a, bit);
      }
    }

    let cwIdx = 0, bitPos = 7, upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        const r = upward ? size - 1 - vert : vert;
        for (let lr = 0; lr < 2; lr++) {
          const c = right - lr;
          if (isFunc[r][c]) continue;
          let bit = 0;
          if (cwIdx < finalCw.length) {
            bit = (finalCw[cwIdx] >>> bitPos) & 1;
            bitPos--;
            if (bitPos < 0) { bitPos = 7; cwIdx++; }
          }
          mat[r][c] = bit ? 1 : -1;
        }
      }
      upward = !upward;
    }

    // Format Info ECC bits: M = 0b00, Q = 0b11
    const ecFormatBits = level === 'M' ? 0b00 : 0b11;

    const applyMask = (m, maskId) => {
      const out = m.map((row) => new Int8Array(row));
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (isFunc[r][c]) continue;
          let flip = false;
          if (maskId === 0) flip = (r + c) % 2 === 0;
          else if (maskId === 1) flip = r % 2 === 0;
          else if (maskId === 2) flip = c % 3 === 0;
          else if (maskId === 3) flip = (r + c) % 3 === 0;
          else if (maskId === 4) flip = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
          else if (maskId === 5) flip = ((r * c) % 2) + ((r * c) % 3) === 0;
          else if (maskId === 6) flip = (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
          else if (maskId === 7) flip = (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
          if (flip) out[r][c] = -out[r][c];
        }
      }
      const data5 = (ecFormatBits << 3) | maskId;
      let rem = data5;
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      const fBits = ((data5 << 10) | rem) ^ 0x5412;
      for (let i = 0; i <= 5; i++) out[8][i] = ((fBits >>> (14 - i)) & 1) ? 1 : -1;
      out[8][7] = ((fBits >>> 8) & 1) ? 1 : -1;
      out[8][8] = ((fBits >>> 7) & 1) ? 1 : -1;
      out[7][8] = ((fBits >>> 6) & 1) ? 1 : -1;
      for (let i = 0; i <= 5; i++) out[5 - i][8] = ((fBits >>> (5 - i)) & 1) ? 1 : -1;
      for (let i = 0; i < 8; i++) out[8][size - 1 - i] = ((fBits >>> i) & 1) ? 1 : -1;
      for (let i = 0; i < 7; i++) out[size - 1 - i][8] = ((fBits >>> (14 - i)) & 1) ? 1 : -1;
      return out;
    };

    const scorePenalty = (m) => {
      let score = 0;
      for (let r = 0; r < size; r++) {
        let run = 1;
        for (let c = 1; c < size; c++) {
          if (m[r][c] === m[r][c - 1]) run++;
          else { if (run >= 5) score += 3 + (run - 5); run = 1; }
        }
        if (run >= 5) score += 3 + (run - 5);
      }
      for (let c = 0; c < size; c++) {
        let run = 1;
        for (let r = 1; r < size; r++) {
          if (m[r][c] === m[r - 1][c]) run++;
          else { if (run >= 5) score += 3 + (run - 5); run = 1; }
        }
        if (run >= 5) score += 3 + (run - 5);
      }
      return score;
    };

    let bestMat = null, bestScore = Infinity;
    for (let maskId = 0; maskId < 8; maskId++) {
      const cand = applyMask(mat, maskId);
      const sc = scorePenalty(cand);
      if (sc < bestScore) { bestScore = sc; bestMat = cand; }
    }
    return { size, matrix: bestMat, version: ver, ecLevel: level, mode: isAlnum ? 'ALNUM' : 'BYTE' };
  }

  // Render crisp lossless PNG QR with >= 10px per module & 5-module Quiet Zone!
  function renderQrToCanvas(canvas, text, { ecLevel = 'Q', modulePx = 10, quietModules = 5 } = {}) {
    const qr = encodeQrMatrix(text, ecLevel);
    const scale = Math.max(4, Math.round(modulePx));
    const quiet = Math.max(4, Math.round(quietModules));
    const totalMods = qr.size + quiet * 2;
    const dim = totalMods * scale;
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dim, dim);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.matrix[r][c] === 1) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }
    return qr;
  }

  // ---- 5. Compact CDR-Safe RFC-4180 CSV Builder & Parser ----
  const CSV_HEADERS = [
    'recordType', 'id', 'paraType', 'code', 'name', 'parentId', 'role',
    'status', 'startDate', 'endDate', 'startTime', 'endTime', 'tags',
    'core', 'urgent', 'notice', 'completed', 'archived', 'coreSummary', 'summary'
  ];

  // Compact repeated markdown table separator lines (|---|---|) on export, restored on import
  function compactMdForQr(md) {
    return String(md || '').replace(/^\|(?:\s*:?-{2,}:?\s*\|)+$/gm, '|~|');
  }
  function expandMdFromQr(md) {
    const lines = String(md || '').split('\n');
    return lines.map((line, i) => {
      if (line.trim() === '|~|' && i > 0 && lines[i - 1].trim().startsWith('|')) {
        const cols = Math.max(1, lines[i - 1].trim().replace(/^\||\|$/g, '').split('|').length);
        return '|' + Array(cols).fill('---').join('|') + '|';
      }
      return line;
    }).join('\n');
  }

  function csvCell(val) {
    let s = String(val ?? '');
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  function unDefangCell(val) {
    const s = String(val ?? '');
    if (s.startsWith("'") && /^'[=+\-@]/.test(s)) return s.slice(1);
    return s;
  }

  function rowsToCsv(rows) {
    const lines = [CSV_HEADERS.join(',')];
    rows.forEach((r) => {
      lines.push(CSV_HEADERS.map((h) => csvCell(r[h])).join(','));
    });
    return lines.join('\n');
  }

  function parseCsv(csvText) {
    const text = String(csvText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const records = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else cell += ch;
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ',') { row.push(unDefangCell(cell)); cell = ''; }
        else if (ch === '\n') {
          row.push(unDefangCell(cell));
          if (row.some((x) => x !== '')) records.push(row);
          row = []; cell = '';
        } else cell += ch;
      }
    }
    row.push(unDefangCell(cell));
    if (row.some((x) => x !== '')) records.push(row);
    if (records.length < 2) return [];
    const headers = records[0].map((h) => h.trim());
    return records.slice(1).map((cols) => {
      const obj = {};
      headers.forEach((h, idx) => { obj[h] = cols[idx] ?? ''; });
      return obj;
    });
  }

  function buildParaEntityCsv(entityId) {
    const Store = global.BrainStore;
    const ent = Store.findParaEntity(entityId);
    if (!ent) return null;
    const rows = [{
      recordType: 'PARA',
      id: ent.id,
      paraType: ent.paraType || 'project',
      code: Store.getParaCode(ent),
      name: ent.name || '',
      parentId: ent.parentProjectId || '',
      role: '',
      status: ent.status || 'active',
      startDate: ent.startDate || '',
      endDate: ent.dueDate || '',
      startTime: '',
      endTime: '',
      tags: String(ent.tag || ''),
      core: '',
      urgent: '',
      notice: '',
      completed: '',
      archived: ent.archived ? '1' : '0',
      coreSummary: '',
      summary: compactMdForQr(ent.summary || '')
    }];

    const linkedDocs = Store.getProjectLinkedDocs(ent.id, () => true);
    linkedDocs.forEach((doc) => {
      rows.push({
        recordType: 'CARD',
        id: doc.id,
        paraType: ent.paraType || 'project',
        code: Store.getCardHierarchyCode ? Store.getCardHierarchyCode(doc) : '',
        name: doc.name || '',
        parentId: doc.parentCardId || '',
        role: Store.getCardRole(doc),
        status: doc.difficulty || doc.resultSubtype || '',
        startDate: doc.startDate || '',
        endDate: doc.endDate || '',
        startTime: doc.startTime || doc.coreTime || '',
        endTime: doc.endTime || '',
        tags: Store.getCardTags(doc).join(';'),
        core: doc.isTodayCore ? '1' : '0',
        urgent: doc.isUrgent ? '1' : '0',
        notice: doc.isProjectNotice ? '1' : '0',
        completed: doc.completed ? '1' : '0',
        archived: ent.archived ? '1' : '0',
        coreSummary: doc.wikiCoreSummary || '',
        summary: compactMdForQr(doc.summary || '')
      });
    });

    return {
      title: `${Store.getParaCode(ent)} ${ent.name}`,
      fileName: `${Store.getParaCode(ent)}_${String(ent.name || 'export').replace(/[\\/:*?"<>|]/g, '_')}.csv`,
      csv: rowsToCsv(rows),
      cardCount: linkedDocs.length
    };
  }

  function tsToLocalYmd(ts) {
    if (!ts) return '';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function buildPeriodHistoryCsv({ startDate, endDate } = {}) {
    const Store = global.BrainStore;
    const today = Store.getLocalYmd();
    let sDate = String(startDate || today).trim() || today;
    let eDate = String(endDate || sDate).trim() || sDate;
    if (sDate > eDate) { const tmp = sDate; sDate = eDate; eDate = tmp; }

    const inRange = (ymd) => Boolean(ymd && ymd >= sDate && ymd <= eDate);
    const logs = (Store.state.changeLogs || []).filter((l) => inRange(l.date));
    const logProjNames = new Set(logs.map((l) => String(l.projectName || '').trim()).filter(Boolean));

    const rows = [];
    const includedEntityIds = new Set();

    // 1) Include PARA Entities (Projects, Areas, Resources) modified in period OR referenced by logs
    (Store.state.paraEntities || []).forEach((ent) => {
      const modYmd = tsToLocalYmd(ent.updatedAt || ent.createdAt);
      if (inRange(modYmd) || logProjNames.has(String(ent.name || '').trim())) {
        includedEntityIds.add(ent.id);
        rows.push({
          recordType: 'ENTITY',
          id: ent.id,
          paraType: ent.paraType || 'project',
          code: Store.getParaCode(ent),
          name: ent.name || '',
          parentId: '',
          role: '',
          status: ent.status || 'active',
          startDate: '',
          endDate: ent.dueDate || '',
          startTime: '',
          endTime: '',
          tags: '',
          core: '',
          urgent: '',
          notice: '',
          completed: '',
          archived: ent.archived ? '1' : '0',
          coreSummary: '',
          summary: compactMdForQr(ent.summary || '')
        });
      }
    });

    // 2) Include Cards (docs) created/modified in period so existing projects/resources can smart-merge diffs
    const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n.type === 'doc');
    const includedCardIds = new Set();
    allDocs.forEach((doc) => {
      const modYmd = tsToLocalYmd(doc.updatedAt || doc.createdAt);
      if (!inRange(modYmd)) return;
      includedCardIds.add(doc.id);
      const role = Store.getCardRole(doc);
      const rels = Store.getRelationsForNode(doc.id);
      const linkedEnt = (rels.projects?.[0]?.node) || (rels.resources?.[0]?.node) || (rels.areas?.[0]?.node) || null;
      if (linkedEnt && !includedEntityIds.has(linkedEnt.id)) {
        includedEntityIds.add(linkedEnt.id);
        rows.push({
          recordType: 'ENTITY',
          id: linkedEnt.id,
          paraType: linkedEnt.paraType || 'project',
          code: Store.getParaCode(linkedEnt),
          name: linkedEnt.name || '',
          parentId: '',
          role: '',
          status: linkedEnt.status || 'active',
          startDate: '',
          endDate: linkedEnt.dueDate || '',
          startTime: '',
          endTime: '',
          tags: '',
          core: '',
          urgent: '',
          notice: '',
          completed: '',
          archived: linkedEnt.archived ? '1' : '0',
          coreSummary: '',
          summary: compactMdForQr(linkedEnt.summary || '')
        });
      }
      rows.push({
        recordType: 'CARD',
        id: doc.id,
        paraType: linkedEnt ? `${linkedEnt.paraType || 'project'}:${linkedEnt.name || ''}` : '',
        code: Store.getCardHierarchyCode ? Store.getCardHierarchyCode(doc) : '',
        name: doc.name || '',
        parentId: doc.parentCardId || '',
        role,
        status: role === 'T' ? (doc.difficulty || 'medium') : (role === 'R' ? (doc.resultSubtype || 'output') : ''),
        startDate: doc.startDate || '',
        endDate: doc.endDate || '',
        startTime: doc.startTime || doc.coreTime || '',
        endTime: doc.endTime || '',
        tags: Store.getCardTags(doc).join(';'),
        core: doc.isTodayCore ? '1' : '0',
        urgent: doc.isUrgent ? '1' : '0',
        notice: doc.isProjectNotice ? '1' : '0',
        completed: doc.completed ? '1' : '0',
        archived: doc.archived ? '1' : '0',
        coreSummary: doc.wikiCoreSummary || '',
        summary: compactMdForQr(doc.summary || '')
      });
    });

    // 3) Include Change Logs in period
    logs.forEach((l) => {
      rows.push({
        recordType: 'HISTORY',
        id: l.id || Store.genId(),
        paraType: l.category || 'general',
        code: l.date || today,
        name: l.projectName || '',
        parentId: '',
        role: '',
        status: l.category || 'general',
        startDate: l.date || today,
        endDate: '',
        startTime: l.time || '',
        endTime: '',
        tags: '',
        core: '',
        urgent: '',
        notice: '',
        completed: '',
        archived: '0',
        coreSummary: '',
        summary: l.message || ''
      });
    });

    const rangeLabel = sDate === eDate ? sDate : `${sDate}~${eDate}`;
    return {
      title: `${rangeLabel} 변경 이력 · 변동 항목 (항목 ${includedEntityIds.size} · 카드 ${includedCardIds.size} · 이력 ${logs.length})`,
      fileName: `세컨드브레인_변경이력_${sDate}_${eDate}.csv`,
      csv: rowsToCsv(rows),
      cardCount: includedCardIds.size + logs.length
    };
  }

  function buildTodayHistoryCsv() {
    const today = global.BrainStore.getLocalYmd();
    return buildPeriodHistoryCsv({ startDate: today, endDate: today });
  }

  // ---- 6. Build Compressed Base45 Alphanumeric QR Frames (320 chars/frame + DocID + CRC32) ----
  async function buildOptimizedQrFrames(csvText, chunkChars = 320) {
    const rawStr = String(csvText || '');
    const rawBytesLen = new TextEncoder().encode(rawStr).length;
    const { bytes, compressed } = await gzipCompress(rawStr);
    const b45 = base45Encode(bytes);
    const docId = crc32Hex(rawStr).slice(0, 8);
    const verTag = compressed ? 'SB1' : 'SB0';
    const maxChunk = Math.max(180, Math.min(420, Number(chunkChars) || 320));
    const chunks = [];
    for (let i = 0; i < b45.length; i += maxChunk) {
      chunks.push(b45.slice(i, i + maxChunk));
    }
    if (chunks.length === 0) chunks.push('');
    const total = chunks.length;
    const frames = chunks.map((chunk, idx) => {
      const crc = crc32Hex(chunk);
      const numStr = String(idx + 1).padStart(2, '0');
      const totStr = String(total).padStart(2, '0');
      // 100% QR Alphanumeric charset: SB1:DOCID:01/04:CRC32:BASE45
      return `${verTag}:${docId}:${numStr}/${totStr}:${crc}:${chunk}`;
    });
    return {
      frames,
      docId,
      compressed,
      rawBytes: rawBytesLen,
      compressedBytes: bytes.length,
      b45Chars: b45.length
    };
  }

  // Verify & Assemble Scanned Frames (Supports v0.5 SB1/SB0 + legacy SBCSV + raw CSV)
  async function assembleScannedInput(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return { ok: false, error: '입력된 데이터가 없습니다.' };

    // 1) v0.5 Verified Base45 Frames: SB1:DOCID:01/04:CRC32:PAYLOAD
    const v5Re = /SB([01]):([0-9A-F]{8}):(\d{2})\/(\d{2}):([0-9A-F]{8}):([0-9A-Z $%*+\-./:]+?)(?=(?:\r?\n|\s)*SB[01]:[0-9A-F]{8}:\d{2}\/\d{2}:[0-9A-F]{8}:|$)/g;
    const v5Frames = [];
    let m;
    while ((m = v5Re.exec(text)) !== null) {
      const compressed = m[1] === '1';
      const docId = m[2];
      const idx = Number(m[3]);
      const total = Number(m[4]);
      const expectedCrc = m[5];
      const payload = m[6].replace(/[\r\n]+$/, '');
      const actualCrc = crc32Hex(payload);
      if (actualCrc !== expectedCrc) {
        return { ok: false, error: `조각 #${idx} 체크섬(CRC32) 불일치! 스캔이 손상되었습니다. (${idx}번 QR을 다시 스캔해 주세요)` };
      }
      v5Frames.push({ compressed, docId, idx, total, payload });
    }

    if (v5Frames.length > 0) {
      const docIds = new Set(v5Frames.map((f) => f.docId));
      if (docIds.size > 1) {
        return { ok: false, error: `서로 다른 문서의 QR 조각이 섞여 있습니다! (문서 ID: ${Array.from(docIds).join(', ')})` };
      }
      const total = v5Frames[0].total;
      const byIdx = new Map();
      v5Frames.forEach((f) => byIdx.set(f.idx, f));
      const missing = [];
      for (let i = 1; i <= total; i++) {
        if (!byIdx.has(i)) missing.push(i);
      }
      if (missing.length > 0) {
        return { ok: false, error: `누락된 QR 조각이 있습니다: ${missing.map((n) => `${n}번`).join(', ')} (총 ${total}개 중 ${byIdx.size}개 인식됨)` };
      }
      const fullB45 = Array.from({ length: total }, (_, i) => byIdx.get(i + 1).payload).join('');
      const bytes = base45Decode(fullB45);
      const csv = v5Frames[0].compressed
        ? await gzipDecompress(bytes)
        : new TextDecoder().decode(bytes);
      return { ok: true, csv, verified: true, docId: v5Frames[0].docId, frameCount: total };
    }

    // 2) Legacy SBCSV|k/N|... frames
    const frameRe = /SBCSV\|(\d+)\/(\d+)\|([\s\S]*?)(?=SBCSV\|\d+\/\d+\||$)/g;
    const legacyFrames = [];
    while ((m = frameRe.exec(text)) !== null) {
      legacyFrames.push({ idx: Number(m[1]), total: Number(m[2]), body: m[3].replace(/\r?\n$/, '') });
    }
    if (legacyFrames.length > 0) {
      legacyFrames.sort((a, b) => a.idx - b.idx);
      return { ok: true, csv: legacyFrames.map((f) => f.body).join(''), verified: false, frameCount: legacyFrames.length };
    }

    // 3) Plain raw CSV
    return { ok: true, csv: text, verified: false, frameCount: 1 };
  }

  async function restoreFromCsv(rawInput, hooks = {}) {
    const Store = global.BrainStore;
    const assembledRes = await assembleScannedInput(rawInput);
    if (!assembledRes.ok) return assembledRes;
    const rows = parseCsv(assembledRes.csv);
    if (rows.length === 0) {
      return { ok: false, error: '유효한 세컨드 브레인 CSV/QR 데이터가 아닙니다.' };
    }

    Store.saveStateForUndo();
    const paraRows = rows.filter((r) => r.recordType === 'PARA' || r.recordType === 'ENTITY');
    const cardRows = rows.filter((r) => r.recordType === 'CARD');
    const histRows = rows.filter((r) => r.recordType === 'HISTORY');

    let restoredEntities = 0, updatedEntities = 0;
    let restoredCards = 0, updatedCards = 0;
    let restoredLogs = 0, skippedDupLogs = 0;
    let primaryEntity = null;
    const entityByKey = new Map();

    // 1) Smart-merge PARA Entities (match by ID or by paraType + name)
    paraRows.forEach((r) => {
      const pType = ['project', 'area', 'resource', 'archive'].includes(r.paraType) ? r.paraType : 'project';
      const cleanName = String(r.name || '').trim();
      const existing = (Store.state.paraEntities || []).find(
        (e) => (r.id && e.id === r.id) || (e.paraType === pType && String(e.name || '').trim() === cleanName)
      );
      const nextSummary = expandMdFromQr(r.summary || '');
      if (existing) {
        const diffs = [];
        if (nextSummary && nextSummary !== (existing.summary || '')) {
          existing.summary = nextSummary;
          diffs.push('설명');
        }
        if (r.endDate && r.endDate !== (existing.dueDate || '')) {
          existing.dueDate = r.endDate;
          diffs.push(`마감일(${r.endDate})`);
        }
        if (r.status && r.status !== (existing.status || 'active')) {
          existing.status = r.status;
          diffs.push(`상태(${r.status})`);
        }
        const nextArch = r.archived === '1';
        if (nextArch !== Boolean(existing.archived)) {
          existing.archived = nextArch;
          diffs.push(nextArch ? '보관' : '활성');
        }
        if (diffs.length > 0) {
          existing.updatedAt = Date.now();
          updatedEntities++;
          Store.logChange?.({
            category: 'project',
            projectName: existing.name,
            message: `[스마트병합] 기존 ${pType} "${existing.name}" 변경 반영 (${diffs.join(', ')})`
          });
        }
        if (!primaryEntity) primaryEntity = existing;
        entityByKey.set(`${pType}:${cleanName}`, existing);
      } else {
        const ent = Store.declareParaEntity({
          paraType: pType,
          name: cleanName || '복원된 프로젝트',
          summary: nextSummary,
          dueDate: r.endDate || '',
          status: r.status || 'active',
          archived: r.archived === '1'
        });
        if (ent) {
          if (!primaryEntity) primaryEntity = ent;
          entityByKey.set(`${pType}:${cleanName}`, ent);
          restoredEntities++;
        }
      }
    });

    const folder = hooks.getOrCreateDailyMemoFolder
      ? hooks.getOrCreateDailyMemoFolder()
      : (Store.state.fileSystem?.children?.[0] || Store.state.fileSystem);
    if (!Array.isArray(folder.children)) folder.children = [];

    const existingDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n.type === 'doc');
    const normDocName = (n) => String(n || '').replace(/\.md$/i, '').trim().toLowerCase();

    const oldToNewCardId = new Map();
    const createdDocs = [];

    // 2) Smart-merge Cards (update existing matching card in place; otherwise create new)
    cardRows.forEach((r) => {
      const role = ['T', 'S', 'R', 'M'].includes(r.role) ? r.role : 'S';
      const cleanName = String(r.name || '복원 카드').trim();
      const finalName = /\.[a-z0-9]{1,6}$/i.test(cleanName) ? cleanName : `${cleanName}.md`;
      const tags = String(r.tags || '').split(';').map((t) => t.trim()).filter(Boolean);
      const nextSummary = expandMdFromQr(r.summary || '');

      let targetEnt = primaryEntity;
      if (r.paraType && r.paraType.includes(':')) {
        const [pt, ...nmParts] = r.paraType.split(':');
        const nm = nmParts.join(':').trim();
        targetEnt = entityByKey.get(`${pt}:${nm}`)
          || (Store.state.paraEntities || []).find((e) => e.paraType === pt && String(e.name || '').trim() === nm)
          || primaryEntity;
      }

      const existingDoc = existingDocs.find(
        (d) => (r.id && d.id === r.id) || normDocName(d.name) === normDocName(finalName)
      );

      if (existingDoc) {
        const diffs = [];
        if (nextSummary && nextSummary !== (existingDoc.summary || '')) {
          existingDoc.summary = nextSummary;
          diffs.push('본문');
        }
        if (r.coreSummary && r.coreSummary !== (existingDoc.wikiCoreSummary || '')) {
          existingDoc.wikiCoreSummary = r.coreSummary;
          diffs.push('핵심요약');
        }
        const nextComp = r.completed === '1';
        if (nextComp !== Boolean(existingDoc.completed)) {
          existingDoc.completed = nextComp;
          diffs.push(nextComp ? '완료' : '미완료');
        }
        const nextUrg = r.urgent === '1';
        if (nextUrg !== Boolean(existingDoc.isUrgent)) {
          existingDoc.isUrgent = nextUrg;
          diffs.push('긴급여부');
        }
        if (r.startDate && r.startDate !== (existingDoc.startDate || '')) {
          existingDoc.startDate = r.startDate;
          diffs.push('시작일');
        }
        if (r.endDate && r.endDate !== (existingDoc.endDate || '')) {
          existingDoc.endDate = r.endDate;
          diffs.push('마감일');
        }
        if (tags.length > 0) {
          const mergedTags = Array.from(new Set([...(Store.getCardTags(existingDoc) || []), ...tags]));
          if (mergedTags.length !== (existingDoc.customTags || []).length) {
            existingDoc.customTags = mergedTags;
            existingDoc.tag = mergedTags.map((t) => `#${t}`).join(' ');
            diffs.push('태그');
          }
        }
        if (targetEnt) {
          Store.addRelation({
            sourceId: existingDoc.id,
            targetId: targetEnt.id,
            type: targetEnt.paraType || 'project',
            label: '스마트병합'
          });
        }
        if (diffs.length > 0) {
          Store.touchNode(existingDoc);
          updatedCards++;
          Store.logChange?.({
            category: role === 'S' ? 'wiki' : 'task',
            projectName: targetEnt?.name || '',
            message: `[스마트병합] 기존 카드 "${existingDoc.name.replace(/\.md$/i, '')}" 변경 반영 (${diffs.join(', ')})`
          });
        }
        oldToNewCardId.set(r.id, existingDoc);
        return;
      }

      const doc = Store.touchNode({
        id: Store.genId(),
        type: 'doc',
        name: finalName,
        icon: '',
        tag: tags.map((t) => `#${t}`).join(' '),
        customTags: tags,
        cardRole: role,
        cardKind: role === 'M' ? 'milestone' : (role === 'R' ? 'deliverable' : (role === 'T' ? 'task' : 'note')),
        difficulty: role === 'T' ? (['easy', 'medium', 'hard'].includes(r.status) ? r.status : 'medium') : undefined,
        resultSubtype: role === 'R' ? (['output', 'trial_error', 'mistake'].includes(r.status) ? r.status : 'output') : undefined,
        startDate: r.startDate || '',
        endDate: r.endDate || '',
        startTime: r.startTime || '',
        endTime: r.endTime || '',
        coreTime: r.startTime || '',
        isTodayCore: false,
        isUrgent: r.urgent === '1',
        isProjectNotice: r.notice === '1',
        completed: r.completed === '1',
        wikiCoreSummary: r.coreSummary || '',
        summary: nextSummary || `# ${cleanName.replace(/\.md$/i, '')}\n\n`,
        link: ''
      }, { isNew: true });

      if (r.core === '1' && Store.getActiveTodayCoreDocs().length < 3) {
        doc.isTodayCore = true;
        doc.coreOrder = Date.now() + restoredCards;
      }
      folder.children.unshift(doc);
      existingDocs.push(doc);
      oldToNewCardId.set(r.id, doc);
      createdDocs.push({ doc, origParentId: r.parentId || '' });

      if (targetEnt) {
        Store.addRelation({
          sourceId: doc.id,
          targetId: targetEnt.id,
          type: targetEnt.paraType || 'project',
          label: 'QR 복원'
        });
      }
      restoredCards++;
    });

    createdDocs.forEach(({ doc, origParentId }) => {
      if (origParentId && oldToNewCardId.has(origParentId)) {
        Store.linkSubCard(oldToNewCardId.get(origParentId), doc, { inheritPara: true });
      }
    });

    // 3) Deduplicated Change Log merge
    if (histRows.length > 0) {
      if (!Array.isArray(Store.state.changeLogs)) Store.state.changeLogs = [];
      const existingSig = new Set(Store.state.changeLogs.map((l) =>
        `${l.date || ''}|${l.time || ''}|${l.projectName || ''}|${String(l.message || '').replace(/^\[QR복원\]\s*/, '')}`
      ));
      histRows.forEach((r) => {
        const cleanMsg = String(r.summary || '').replace(/^\[QR복원\]\s*/, '');
        const sig = `${r.startDate || ''}|${r.startTime || '00:00'}|${r.name || ''}|${cleanMsg}`;
        if (existingSig.has(sig)) {
          skippedDupLogs++;
          return;
        }
        existingSig.add(sig);
        Store.state.changeLogs.unshift({
          id: Store.genId(),
          ts: Date.now(),
          date: r.startDate || Store.getLocalYmd(),
          time: r.startTime || '00:00',
          category: r.status || 'general',
          projectName: r.name || '',
          message: `[QR복원] ${cleanMsg}`
        });
        restoredLogs++;
      });
      Store.persistChangeLogs();
    }

    Store.persistParaEntities();
    Store.persistRelations();
    Store.persistFS();
    hooks.saveAndRender?.();

    return {
      ok: true,
      verified: assembledRes.verified,
      docId: assembledRes.docId || '',
      restoredEntities,
      updatedEntities,
      restoredCards,
      updatedCards,
      restoredLogs,
      skippedDupLogs,
      entityName: primaryEntity?.name || ''
    };
  }

  // ---- 7. Structured DB CSV Export Modal (QR 제거 → 자료구조 DB CSV 전용) ----
  async function openQrExportModal({ title, fileName, csv, cardCount }, hooks = {}) {
    document.getElementById('sb-qr-modal')?.remove();
    const safeCsv = String(csv || '');
    const lineCount = safeCsv ? safeCsv.split(/\r?\n/).filter(Boolean).length : 0;
    const kbSize = (new Blob([safeCsv]).size / 1024).toFixed(1);

    const modal = document.createElement('div');
    modal.id = 'sb-qr-modal';
    modal.className = 'modal-overlay';
    modal.style.display = 'flex';
    modal.innerHTML = `
      <div class="modal-card sb-qr-modal-card" style="max-width:680px; width:92vw;">
        <div class="modal-header">
          <h3 style="margin:0;">📄 자료구조 DB CSV 내보내기</h3>
          <button type="button" class="icon-btn-sm" id="sb-qr-close">✕</button>
        </div>
        <div class="modal-body sb-qr-body">
          <div class="sb-qr-meta">
            <strong>${esc(title)}</strong>
            <span class="sb-muted-sm">
              총 ${cardCount}건 · ${lineCount}행 · ${kbSize} KB (UTF-8 CSV · Excel 및 세컨드 브레인 CSV 복원 호환)
            </span>
          </div>
          <div class="sb-qr-csv-box" style="margin-top:8px;">
            <label class="sb-muted-sm" style="display:block; margin-bottom:6px;">
              자료구조 DB CSV 미리보기 — 다른 PC의 <b>[📥 CSV 복원]</b>에서 그대로 가져와 스마트 병합할 수 있습니다.
            </label>
            <textarea id="sb-qr-csv-text" class="sb-qr-textarea" rows="12" readonly>${esc(safeCsv)}</textarea>
          </div>
        </div>
        <div class="modal-footer" style="justify-content:space-between; flex-wrap:wrap; gap:8px;">
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-ai btn-sm" id="sb-qr-dl-csv">💾 .csv 파일 다운로드</button>
            <button type="button" class="btn btn-secondary btn-sm" id="sb-qr-copy-csv">📋 CSV 전체 복사</button>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="sb-qr-ok">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const close = () => modal.remove();
    modal.querySelector('#sb-qr-close')?.addEventListener('click', close);
    modal.querySelector('#sb-qr-ok')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

    modal.querySelector('#sb-qr-copy-csv')?.addEventListener('click', () => {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(safeCsv).then(() => hooks.showToast?.('📋 자료구조 DB CSV가 클립보드에 복사되었습니다.'));
      } else {
        const ta = modal.querySelector('#sb-qr-csv-text');
        ta?.select();
        document.execCommand('copy');
        hooks.showToast?.('📋 자료구조 DB CSV가 복사되었습니다.');
      }
    });
    modal.querySelector('#sb-qr-dl-csv')?.addEventListener('click', () => {
      const blob = new Blob(['\uFEFF' + safeCsv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName || 'secondbrain_db.csv';
      a.click();
      URL.revokeObjectURL(a.href);
      hooks.showToast?.(`💾 ${a.download} 파일이 저장되었습니다.`);
    });
  }

  function openQrImportModal(hooks = {}) {
    document.getElementById('sb-qr-import-modal')?.remove();
    const modal = document.createElement('div');
    modal.id = 'sb-qr-import-modal';
    modal.className = 'modal-overlay';
    modal.style.display = 'flex';
    modal.innerHTML = `
      <div class="modal-card sb-qr-modal-card" style="max-width:640px; width:92vw;">
        <div class="modal-header">
          <h3 style="margin:0;">📥 자료구조 DB CSV 복원 (스마트 병합)</h3>
          <button type="button" class="icon-btn-sm" id="sb-qri-close">✕</button>
        </div>
        <div class="modal-body sb-qr-body">
          <p class="sb-muted-sm" style="margin:0 0 8px;">
            내보낸 <code>.csv</code> 파일을 불러오거나 CSV 텍스트를 붙여넣으면 프로젝트·영역·자료·카드·변경이력을 중복 없이 스마트 병합 복원합니다.
          </p>
          <div style="display:flex; gap:8px; margin-bottom:8px;">
            <button type="button" class="btn btn-secondary btn-sm" id="sb-qri-file-btn">📂 .csv 파일 불러오기</button>
            <input type="file" id="sb-qri-file-inp" accept=".csv,.txt" style="display:none;">
          </div>
          <textarea id="sb-qri-textarea" class="sb-qr-textarea" rows="10" placeholder="여기에 자료구조 DB CSV 내용을 붙여넣거나 위 버튼으로 .csv 파일을 선택하세요..."></textarea>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary btn-sm" id="sb-qri-cancel">취소</button>
          <button type="button" class="btn btn-ai btn-sm" id="sb-qri-submit">✅ CSV 복원하기</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const close = () => modal.remove();
    modal.querySelector('#sb-qri-close')?.addEventListener('click', close);
    modal.querySelector('#sb-qri-cancel')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

    const fileInp = modal.querySelector('#sb-qri-file-inp');
    modal.querySelector('#sb-qri-file-btn')?.addEventListener('click', () => fileInp?.click());
    fileInp?.addEventListener('change', () => {
      const f = fileInp.files?.[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const ta = modal.querySelector('#sb-qri-textarea');
        if (ta) ta.value = String(reader.result || '');
      };
      reader.readAsText(f, 'utf-8');
    });

    modal.querySelector('#sb-qri-submit')?.addEventListener('click', async () => {
      const raw = modal.querySelector('#sb-qri-textarea')?.value || '';
      try {
        const res = await restoreFromCsv(raw, hooks);
        if (!res.ok) {
          hooks.showToast?.(res.error || '복원 실패');
          return;
        }
        close();
        hooks.onRestored?.(res);
        hooks.showToast?.(
          `✅ ${res.verified ? 'CRC32 검증 통과 · ' : ''}스마트 병합 완료! (기존 변경반영: 항목 ${res.updatedEntities || 0} · 카드 ${res.updatedCards || 0} / 신규: 항목 ${res.restoredEntities} · 카드 ${res.restoredCards} · 이력 ${res.restoredLogs}건)`
        );
      } catch (err) {
        hooks.showToast?.(`복원 오류: ${err.message}`);
      }
    });
  }

  global.BrainQrSync = {
    crc32Hex,
    base45Encode,
    base45Decode,
    encodeQrMatrix,
    renderQrToCanvas,
    buildParaEntityCsv,
    buildPeriodHistoryCsv,
    buildTodayHistoryCsv,
    buildOptimizedQrFrames,
    assembleScannedInput,
    restoreFromCsv,
    openQrExportModal,
    openQrImportModal
  };
})(window);
