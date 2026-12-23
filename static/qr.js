// qr.js: QR code reader for screenshots, with no library and no network access.
// Safari (iPhone), Firefox and Chrome on Windows have no BarcodeDetector: this file reads
// the export QR codes of Google Authenticator from a screenshot instead.
// Scope: a straight, sharp image (a screenshot or a clean scan). No perspective correction and
// no error correction: a damaged code is rejected, and core.js checks whatever comes out.
// Tables and layout follow ISO/IEC 18004 (same values as Project Nayuki's QR code generator).
"use strict";

const QR = (() => {
  // Per version 1..40 (index 0 unused), for the levels L, M, Q, H.
  const ECC_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  ];
  const NUM_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
  ];
  const FORMAT_LEVEL = [1, 0, 3, 2]; // format bits of L, M, Q, H
  const ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

  // The 32 valid format words (BCH code, then XOR mask), with their level and mask.
  const FORMATS = [];
  for (let level = 0; level < 4; level++) {
    for (let mask = 0; mask < 8; mask++) {
      const data = (FORMAT_LEVEL[level] << 3) | mask;
      let rem = data;
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      FORMATS.push({ bits: ((data << 10) | rem) ^ 0x5412, level, mask });
    }
  }

  function rawDataModules(ver) {
    let n = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const align = Math.floor(ver / 7) + 2;
      n -= (25 * align - 10) * align - 55;
      if (ver >= 7) n -= 36;
    }
    return n;
  }

  function alignmentPositions(ver) {
    if (ver === 1) return [];
    const size = ver * 4 + 17;
    const count = Math.floor(ver / 7) + 2;
    const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (count * 2 - 2)) * 2;
    const pos = [6];
    for (let p = size - 7; pos.length < count; p -= step) pos.splice(1, 0, p);
    return pos;
  }

  function popcount(x) {
    let n = 0;
    for (; x; x &= x - 1) n++;
    return n;
  }

  // Reads both copies of the format word and keeps the closest valid one.
  function readFormat(m) {
    const size = m.length;
    const bit = (r, c) => (m[r][c] ? 1 : 0);
    let a = 0;
    for (let i = 0; i <= 5; i++) a |= bit(i, 8) << i;
    a |= bit(7, 8) << 6;
    a |= bit(8, 8) << 7;
    a |= bit(8, 7) << 8;
    for (let i = 9; i < 15; i++) a |= bit(8, 14 - i) << i;
    let b = 0;
    for (let i = 0; i < 8; i++) b |= bit(8, size - 1 - i) << i;
    for (let i = 8; i < 15; i++) b |= bit(size - 15 + i, 8) << i;
    let best = null;
    let dist = 4; // up to 3 wrong bits
    for (const f of FORMATS) {
      const d = Math.min(popcount(f.bits ^ a), popcount(f.bits ^ b));
      if (d < dist) { dist = d; best = f; }
    }
    return best;
  }

  function functionModules(ver) {
    const size = ver * 4 + 17;
    const fn = Array.from({ length: size }, () => new Uint8Array(size));
    const fill = (r0, c0, h, w) => {
      for (let r = Math.max(r0, 0); r < Math.min(r0 + h, size); r++) {
        for (let c = Math.max(c0, 0); c < Math.min(c0 + w, size); c++) fn[r][c] = 1;
      }
    };
    fill(0, 0, 9, 9);              // finder patterns, separators, format words
    fill(0, size - 8, 9, 8);
    fill(size - 8, 0, 8, 9);
    fill(6, 0, 1, size);           // timing patterns
    fill(0, 6, size, 1);
    const pos = alignmentPositions(ver);
    const last = pos.length - 1;
    pos.forEach((r, i) => pos.forEach((c, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      fill(r - 2, c - 2, 5, 5);
    }));
    if (ver >= 7) {                // version information
      fill(0, size - 11, 6, 3);
      fill(size - 11, 0, 3, 6);
    }
    return fn;
  }

  function masked(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(c / 3) + Math.floor(r / 2)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
  }

  // m: square matrix of booleans (true = dark module). Returns the text, or null.
  function decodeMatrix(m) {
    const size = m.length;
    const ver = (size - 17) / 4;
    if (!Number.isInteger(ver) || ver < 1 || ver > 40) return null;
    const fmt = readFormat(m);
    if (!fmt) return null;
    const fn = functionModules(ver);

    // Modules in zigzag order, two columns at a time from the bottom right.
    const total = Math.floor(rawDataModules(ver) / 8);
    const codewords = new Uint8Array(total);
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const upward = ((right + 1) & 2) === 0;
          const r = upward ? size - 1 - vert : vert;
          if (fn[r][c] || i >= total * 8) continue;
          if (m[r][c] !== masked(fmt.mask, r, c)) codewords[i >>> 3] |= 1 << (7 - (i & 7));
          i++;
        }
      }
    }

    // De-interleave the data codewords of every block (the error correction part is skipped).
    const blocks = NUM_BLOCKS[fmt.level][ver];
    const ecc = ECC_PER_BLOCK[fmt.level][ver];
    const shortBlocks = blocks - (total % blocks);
    const shortLen = Math.floor(total / blocks);
    const dataLen = shortLen - ecc;
    const rows = Array.from({ length: blocks }, () => []);
    let k = 0;
    for (let col = 0; col <= shortLen; col++) {
      for (let b = 0; b < blocks; b++) {
        if (col === dataLen && b < shortBlocks) continue;
        rows[b][col] = codewords[k++];
      }
    }
    const data = [];
    rows.forEach((row, b) => {
      for (let col = 0; col < dataLen + (b < shortBlocks ? 0 : 1); col++) data.push(row[col]);
    });
    return parseSegments(data, ver);
  }

  function parseSegments(data, ver) {
    const bits = data.length * 8;
    let pos = 0;
    const read = (n) => {
      let v = 0;
      for (let j = 0; j < n; j++, pos++) v = (v << 1) | ((data[pos >>> 3] >>> (7 - (pos & 7))) & 1);
      return v;
    };
    const group = ver <= 9 ? 0 : ver <= 26 ? 1 : 2;
    const out = [];
    while (pos + 4 <= bits) {
      const mode = read(4);
      if (mode === 0) break;
      if (mode === 7) {              // ECI: the designator is skipped, UTF-8 is assumed
        const first = read(8);
        if ((first & 0xc0) === 0x80) read(8);
        else if ((first & 0xe0) === 0xc0) read(16);
        continue;
      }
      if (mode === 1) {              // numeric
        let n = read([10, 12, 14][group]);
        for (; n >= 3; n -= 3) out.push(...String(read(10)).padStart(3, "0").split("").map((ch) => ch.charCodeAt(0)));
        if (n === 2) out.push(...String(read(7)).padStart(2, "0").split("").map((ch) => ch.charCodeAt(0)));
        if (n === 1) out.push(String(read(4)).charCodeAt(0));
      } else if (mode === 2) {       // alphanumeric
        let n = read([9, 11, 13][group]);
        for (; n >= 2; n -= 2) {
          const v = read(11);
          out.push(ALNUM.charCodeAt(Math.floor(v / 45)), ALNUM.charCodeAt(v % 45));
        }
        if (n === 1) out.push(ALNUM.charCodeAt(read(6)));
      } else if (mode === 4) {       // bytes
        const n = read([8, 16, 16][group]);
        if (pos + n * 8 > bits) return null;
        for (let j = 0; j < n; j++) out.push(read(8));
      } else {
        return null;                 // kanji and structured append are not needed here
      }
      if (pos > bits) return null;
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(out));
    } catch {
      return null;
    }
  }

  // ---------- image: finds the three finder patterns, then samples the grid ----------

  function threshold(lum) {           // Otsu's method
    const hist = new Uint32Array(256);
    for (const v of lum) hist[v]++;
    let sum = 0;
    for (let v = 0; v < 256; v++) sum += v * hist[v];
    let sumB = 0, wB = 0, best = 0, thr = 128;
    for (let v = 0; v < 256; v++) {
      wB += hist[v];
      if (!wB) continue;
      const wF = lum.length - wB;
      if (!wF) break;
      sumB += v * hist[v];
      const between = wB * wF * (sumB / wB - (sum - sumB) / wF) ** 2;
      if (between > best) { best = between; thr = v; }
    }
    return thr;
  }

  // Five runs dark, light, dark, light, dark in the ratio 1:1:3:1:1?
  function finderRatio(r) {
    const total = r[0] + r[1] + r[2] + r[3] + r[4];
    if (total < 7) return 0;
    const u = total / 7, tol = u / 2;
    const ok = Math.abs(r[0] - u) < tol && Math.abs(r[1] - u) < tol && Math.abs(r[2] - 3 * u) < 3 * tol &&
      Math.abs(r[3] - u) < tol && Math.abs(r[4] - u) < tol;
    return ok ? total : 0;
  }

  function findFinders(dark, w, h) {
    const hits = [];
    for (let y = 0; y < h; y++) {
      const runs = [];
      let start = 0;
      for (let x = 1; x <= w; x++) {
        if (x === w || dark[y * w + x] !== dark[y * w + x - 1]) {
          runs.push({ dark: dark[y * w + start], start, len: x - start });
          start = x;
        }
      }
      for (let i = 0; i + 4 < runs.length; i++) {
        if (!runs[i].dark) continue;
        const hTotal = finderRatio(runs.slice(i, i + 5).map((r) => r.len));
        if (!hTotal) continue;
        const cx = Math.floor(runs[i + 2].start + runs[i + 2].len / 2);
        const v = verticalCheck(dark, w, h, cx, y);
        if (v && v.total > hTotal / 2 && v.total < hTotal * 2) hits.push({ x: cx, y: v.cy, u: (hTotal + v.total) / 14 });
      }
    }
    // Groups the hits that belong to the same pattern.
    const groups = [];
    for (const p of hits) {
      const g = groups.find((q) => Math.abs(q.x - p.x) < q.u * 2 && Math.abs(q.y - p.y) < q.u * 2);
      if (g) {
        g.n++;
        g.sx += p.x; g.sy += p.y; g.su += p.u;
        g.x = g.sx / g.n; g.y = g.sy / g.n; g.u = g.su / g.n;
      } else {
        groups.push({ n: 1, sx: p.x, sy: p.y, su: p.u, x: p.x, y: p.y, u: p.u });
      }
    }
    return groups.filter((g) => g.n >= 2).sort((a, b) => b.n - a.n).slice(0, 8);
  }

  function verticalCheck(dark, w, h, x, y) {
    const at = (yy) => dark[yy * w + x];
    if (!at(y)) return null;
    const r = [0, 0, 0, 0, 0];
    let top = y;
    while (top > 0 && at(top - 1)) top--;
    let bottom = y;
    while (bottom < h - 1 && at(bottom + 1)) bottom++;
    r[2] = bottom - top + 1;
    let yy = top - 1;
    for (const [idx, want] of [[1, 0], [0, 1]]) {
      while (yy >= 0 && at(yy) === want) { r[idx]++; yy--; }
    }
    yy = bottom + 1;
    for (const [idx, want] of [[3, 0], [4, 1]]) {
      while (yy < h && at(yy) === want) { r[idx]++; yy++; }
    }
    const total = finderRatio(r);
    return total ? { total, cy: top + r[2] / 2 } : null;
  }

  // Picks three patterns forming the corners of a square: top left, top right, bottom left.
  function corners(groups) {
    let best = null;
    for (let a = 0; a < groups.length; a++) {
      for (let b = a + 1; b < groups.length; b++) {
        for (let c = b + 1; c < groups.length; c++) {
          const p = [groups[a], groups[b], groups[c]];
          const us = p.map((g) => g.u);
          if (Math.max(...us) > Math.min(...us) * 1.5) continue;
          const d = (i, j) => Math.hypot(p[i].x - p[j].x, p[i].y - p[j].y);
          const sides = [[d(1, 2), 0], [d(0, 2), 1], [d(0, 1), 2]].sort((s, t) => t[0] - s[0]);
          const tl = p[sides[0][1]];
          const others = p.filter((g) => g !== tl);
          const s1 = Math.hypot(others[0].x - tl.x, others[0].y - tl.y);
          const s2 = Math.hypot(others[1].x - tl.x, others[1].y - tl.y);
          if (Math.max(s1, s2) > Math.min(s1, s2) * 1.2) continue;
          if (Math.abs(sides[0][0] - Math.SQRT2 * (s1 + s2) / 2) > 0.15 * sides[0][0]) continue;
          let [tr, bl] = others;
          if ((tr.x - tl.x) * (bl.y - tl.y) - (tr.y - tl.y) * (bl.x - tl.x) < 0) [tr, bl] = [bl, tr];
          const score = p.reduce((n, g) => n + g.n, 0);
          if (!best || score > best.score) best = { tl, tr, bl, score };
        }
      }
    }
    return best;
  }

  function sample(dark, w, h, cn, size) {
    const span = size - 7;
    const ux = (cn.tr.x - cn.tl.x) / span, uy = (cn.tr.y - cn.tl.y) / span;
    const vx = (cn.bl.x - cn.tl.x) / span, vy = (cn.bl.y - cn.tl.y) / span;
    const m = [];
    for (let r = 0; r < size; r++) {
      const row = [];
      for (let c = 0; c < size; c++) {
        const x = Math.round(cn.tl.x + (c - 3) * ux + (r - 3) * vx);
        const y = Math.round(cn.tl.y + (c - 3) * uy + (r - 3) * vy);
        row.push(x >= 0 && y >= 0 && x < w && y < h && dark[y * w + x] === 1);
      }
      m.push(row);
    }
    return m;
  }

  function timingScore(m) {
    const size = m.length;
    let good = 0;
    for (let i = 8; i < size - 8; i++) {
      if (m[6][i] === (i % 2 === 0)) good++;
      if (m[i][6] === (i % 2 === 0)) good++;
    }
    return good / (2 * (size - 16));
  }

  // img: { width, height, data } as returned by canvas getImageData. Returns the text, or null.
  function decode(img) {
    const { width: w, height: h, data } = img;
    const lum = new Uint8Array(w * h);
    for (let p = 0, q = 0; p < lum.length; p++, q += 4) {
      lum[p] = (data[q] * 299 + data[q + 1] * 587 + data[q + 2] * 114) / 1000;
    }
    const thr = threshold(lum);
    const dark = new Uint8Array(w * h);
    for (let p = 0; p < lum.length; p++) dark[p] = lum[p] <= thr ? 1 : 0;

    const cn = corners(findFinders(dark, w, h));
    if (!cn) return null;
    const u = (cn.tl.u + cn.tr.u + cn.bl.u) / 3;
    const across = (Math.hypot(cn.tr.x - cn.tl.x, cn.tr.y - cn.tl.y) + Math.hypot(cn.bl.x - cn.tl.x, cn.bl.y - cn.tl.y)) / 2;
    const guess = Math.round((across / u + 7 - 17) / 4);
    const tries = [];
    for (let ver = Math.max(1, guess - 2); ver <= Math.min(40, guess + 2); ver++) {
      const m = sample(dark, w, h, cn, ver * 4 + 17);
      tries.push({ m, score: timingScore(m) });
    }
    tries.sort((a, b) => b.score - a.score);
    for (const t of tries) {
      if (t.score < 0.9) break;
      const text = decodeMatrix(t.m);
      if (text) return text;
    }
    return null;
  }

  return { decode, decodeMatrix };
})();

if (typeof module !== "undefined") module.exports = QR; // for the Node tests
