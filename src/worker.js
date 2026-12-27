const SERVICE_INFO = { name: "mcp-plugin-qr", version: "1.3.0" };
const UI_RESOURCE_URI = "ui://household-mcp-qr/viewer";

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x; GF_LOG[x] = i;
    x <<= 1; if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) { return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]; }
function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}
function rsComputeEc(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (const b of data) {
    const factor = b ^ rem[0];
    for (let i = 0; i < ecCount - 1; i++) rem[i] = rem[i + 1];
    rem[ecCount - 1] = 0;
    if (factor !== 0) for (let i = 0; i < ecCount; i++) rem[i] ^= gfMul(gen[i + 1], factor);
  }
  return rem;
}

const QR_SPEC = {
  1:  { L: [7, 1, 19, 0, 0],  M: [10, 1, 16, 0, 0], Q: [13, 1, 13, 0, 0], H: [17, 1, 9, 0, 0] },
  2:  { L: [10, 1, 34, 0, 0], M: [16, 1, 28, 0, 0], Q: [22, 1, 22, 0, 0], H: [28, 1, 16, 0, 0] },
  3:  { L: [15, 1, 55, 0, 0], M: [26, 1, 44, 0, 0], Q: [18, 2, 17, 0, 0], H: [22, 2, 13, 0, 0] },
  4:  { L: [20, 1, 80, 0, 0], M: [18, 2, 32, 0, 0], Q: [26, 2, 24, 0, 0], H: [16, 4, 9, 0, 0] },
  5:  { L: [26, 1, 108, 0, 0],M: [24, 2, 43, 0, 0], Q: [18, 2, 15, 2, 16],H: [22, 2, 11, 2, 12] },
  6:  { L: [18, 2, 68, 0, 0], M: [16, 4, 27, 0, 0], Q: [24, 4, 19, 0, 0], H: [28, 4, 15, 0, 0] },
  7:  { L: [20, 2, 78, 0, 0], M: [18, 4, 31, 0, 0], Q: [18, 2, 14, 4, 15],H: [26, 4, 13, 1, 14] },
  8:  { L: [24, 2, 97, 0, 0], M: [22, 2, 38, 2, 39],Q: [22, 4, 18, 2, 19],H: [26, 4, 14, 2, 15] },
  9:  { L: [30, 2, 116, 0, 0],M: [22, 3, 36, 2, 37],Q: [20, 4, 16, 4, 17],H: [24, 4, 12, 4, 13] },
  10: { L: [18, 2, 68, 2, 69],M: [26, 4, 43, 1, 44],Q: [24, 6, 19, 2, 20],H: [28, 6, 15, 2, 16] },
};
const ALIGN_POS = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
const EC_FORMAT_BITS = { L: 0b01, M: 0b00, Q: 0b11, H: 0b10 };

function computeFormatBits(ecLevel, mask) {
  const data = (EC_FORMAT_BITS[ecLevel] << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  return ((data << 10) | rem) ^ 0x5412;
}
function computeVersionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
  return (version << 12) | rem;
}

function encodeQrMatrix(text, ecLevel = "M") {
  const ec = ["L", "M", "Q", "H"].includes(ecLevel) ? ecLevel : "M";
  const bytes = new TextEncoder().encode(text);
  let version = 0, spec = null;
  for (let v = 1; v <= 10; v++) {
    const s = QR_SPEC[v][ec];
    const totalDataBytes = s[1] * s[2] + s[3] * s[4];
    const headerBits = 4 + (v <= 9 ? 8 : 16);
    if (headerBits + bytes.length * 8 <= totalDataBytes * 8) { version = v; spec = s; break; }
  }
  if (!version) throw new Error("Payload too large (" + bytes.length + " bytes) for QR version 1-10 at EC level " + ec + ".");
  const [ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] = spec;
  const totalDataBytes = g1Blocks * g1Data + g2Blocks * g2Data;
  const bits = [];
  const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  pushBits(0, Math.min(4, totalDataBytes * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCodewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    dataCodewords.push(b);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (dataCodewords.length < totalDataBytes) dataCodewords.push(padBytes[padIdx++ % 2]);

  const dataBlocks = [], ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < g1Blocks; i++) { const blk = dataCodewords.slice(offset, offset + g1Data); offset += g1Data; dataBlocks.push(blk); ecBlocks.push(rsComputeEc(blk, ecPerBlock)); }
  for (let i = 0; i < g2Blocks; i++) { const blk = dataCodewords.slice(offset, offset + g2Data); offset += g2Data; dataBlocks.push(blk); ecBlocks.push(rsComputeEc(blk, ecPerBlock)); }

  const finalBytes = [];
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let i = 0; i < maxDataLen; i++) for (const blk of dataBlocks) if (i < blk.length) finalBytes.push(blk[i]);
  for (let i = 0; i < ecPerBlock; i++) for (const blk of ecBlocks) finalBytes.push(blk[i]);

  const size = 17 + 4 * version;
  const mat = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  const setFunc = (r, c, val) => { mat[r][c] = val ? 1 : 0; isFunc[r][c] = 1; };

  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) for (let dc = -1; dc <= 7; dc++) {
      const r = r0 + dr, c = c0 + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      setFunc(r, c, inOuter && (onBorder || inCenter) ? 1 : 0);
    }
  };
  drawFinder(0, 0); drawFinder(0, size - 7); drawFinder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) { setFunc(6, i, i % 2 === 0 ? 1 : 0); setFunc(i, 6, i % 2 === 0 ? 1 : 0); }
  for (const r0 of ALIGN_POS[version]) for (const c0 of ALIGN_POS[version]) {
    if ((r0 <= 8 && c0 <= 8) || (r0 <= 8 && c0 >= size - 9) || (r0 >= size - 9 && c0 <= 8)) continue;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) setFunc(r0 + dr, c0 + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1 ? 1 : 0);
  }
  for (let i = 0; i <= 8; i++) if (i !== 6) { isFunc[8][i] = 1; isFunc[i][8] = 1; }
  for (let i = size - 8; i < size; i++) { isFunc[8][i] = 1; isFunc[i][8] = 1; }
  setFunc(size - 8, 8, 1);
  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >> i) & 1;
      const a = size - 11 + (i % 3), b = Math.floor(i / 3);
      setFunc(a, b, bit); setFunc(b, a, bit);
    }
  }
  const dataBits = [];
  for (const byte of finalBytes) for (let i = 7; i >= 0; i--) dataBits.push((byte >> i) & 1);
  let bitIdx = 0, upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let i = 0; i < size; i++) {
      const row = upward ? size - 1 - i : i;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (!isFunc[row][c]) mat[row][c] = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
      }
    }
    upward = !upward;
  }
  const maskFns = [
    (r, c) => (r + c) % 2 === 0, (r, c) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];
  const applyFormat = (grid, mask) => {
    const f = computeFormatBits(ec, mask);
    const bit = (idx) => (f >> idx) & 1;
    for (let i = 0; i < 6; i++) grid[8][i] = bit(14 - i);
    grid[8][7] = bit(8); grid[8][8] = bit(7); grid[7][8] = bit(6);
    for (let i = 0; i < 6; i++) grid[5 - i][8] = bit(5 - i);
    for (let i = 0; i < 7; i++) grid[size - 1 - i][8] = bit(14 - i);
    for (let i = 0; i < 8; i++) grid[8][size - 8 + i] = bit(7 - i);
  };
  const penaltyScore = (grid) => {
    let score = 0;
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 1; c < size; c++) {
        if (grid[r][c] === grid[r][c - 1]) { run++; if (run === 5) score += 3; else if (run > 5) score += 1; } else run = 1;
      }
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (grid[r][c] === grid[r - 1][c]) { run++; if (run === 5) score += 3; else if (run > 5) score += 1; } else run = 1;
      }
    }
    for (let r = 0; r < size - 1; r++) for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
    }
    let dark = 0;
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dark += grid[r][c];
    score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
    return score;
  };
  let bestGrid = null, bestScore = Infinity, bestMask = 0;
  for (let m = 0; m < 8; m++) {
    const cand = mat.map((row) => Uint8Array.from(row));
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (!isFunc[r][c] && maskFns[m](r, c)) cand[r][c] ^= 1;
    applyFormat(cand, m);
    const s = penaltyScore(cand);
    if (s < bestScore) { bestScore = s; bestGrid = cand; bestMask = m; }
  }
  return { version, size, ecLevel: ec, mask: bestMask, matrix: bestGrid };
}

const PRESETS = {
  classic:  { dot_style: "square",  eye_style: "square",  fg: "#000000", fg2: "",        bg: "#ffffff", eye_color: "" },
  modern:   { dot_style: "rounded", eye_style: "rounded", fg: "#0f172a", fg2: "",        bg: "#ffffff", eye_color: "#0284c7" },
  ocean:    { dot_style: "fluid",   eye_style: "rounded", fg: "#0284c7", fg2: "#1d4ed8", bg: "#ffffff", eye_color: "#0f172a" },
  sunset:   { dot_style: "dots",    eye_style: "circle",  fg: "#ea580c", fg2: "#be123c", bg: "#fffbeb", eye_color: "#9f1239" },
  forest:   { dot_style: "fluid",   eye_style: "leaf",    fg: "#15803d", fg2: "#0f766e", bg: "#f0fdf4", eye_color: "#14532d" },
  midnight: { dot_style: "dots",    eye_style: "rounded", fg: "#1e1b4b", fg2: "#4338ca", bg: "#f8fafc", eye_color: "#0f172a" },
};
const VALID_DOTS = ["square", "dots", "rounded", "diamond", "fluid"];
const VALID_EYES = ["square", "rounded", "circle", "leaf"];

const sanitizeHex = (v, fallback) => {
  if (!v) return fallback;
  const s = String(v).trim();
  const h = s.startsWith("#") ? s : "#" + s;
  return /^#[0-9a-fA-F]{6}$/.test(h) ? h : fallback;
};
const escapeXml = (s = "") => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const escapeWifi = (s = "") => String(s).replace(/([\\;,:"])/g, "\\$1");

function resolveStyle(raw = {}) {
  const presetName = PRESETS[raw.preset] ? raw.preset : "classic";
  const base = PRESETS[presetName];
  return {
    preset: presetName,
    dot_style: VALID_DOTS.includes(raw.dot_style) ? raw.dot_style : base.dot_style,
    eye_style: VALID_EYES.includes(raw.eye_style) ? raw.eye_style : base.eye_style,
    fg: sanitizeHex(raw.fg, base.fg),
    fg2: raw.fg2 === "none" ? "" : sanitizeHex(raw.fg2, base.fg2),
    bg: sanitizeHex(raw.bg, base.bg),
    eye_color: raw.eye_color === "none" ? "" : sanitizeHex(raw.eye_color, base.eye_color),
    logo_text: raw.logo_text ? String(raw.logo_text).trim().slice(0, 6) : "",
    frame_text: raw.frame_text ? String(raw.frame_text).trim().slice(0, 32) : "",
  };
}

function isFinderCell(r, c, size) {
  return (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);
}
function renderFinderEye(r0, c0, scale, margin, eyeStyle, strokeFill) {
  const x = (c0 + margin) * scale, y = (r0 + margin) * scale, s = scale;
  if (eyeStyle === "circle") {
    const cx = x + 3.5 * s, cy = y + 3.5 * s;
    return '<circle cx="' + cx + '" cy="' + cy + '" r="' + (3 * s) + '" fill="none" stroke="' + strokeFill + '" stroke-width="' + s + '"/>' +
           '<circle cx="' + cx + '" cy="' + cy + '" r="' + (1.5 * s) + '" fill="' + strokeFill + '"/>';
  }
  if (eyeStyle === "rounded") {
    return '<rect x="' + (x + 0.5 * s) + '" y="' + (y + 0.5 * s) + '" width="' + (6 * s) + '" height="' + (6 * s) + '" rx="' + (1.6 * s) + '" fill="none" stroke="' + strokeFill + '" stroke-width="' + s + '"/>' +
           '<rect x="' + (x + 2 * s) + '" y="' + (y + 2 * s) + '" width="' + (3 * s) + '" height="' + (3 * s) + '" rx="' + (0.85 * s) + '" fill="' + strokeFill + '"/>';
  }
  if (eyeStyle === "leaf") {
    const ox = x + 0.5 * s, oy = y + 0.5 * s, ow = 6 * s, r = 2 * s;
    const outer = "M" + (ox + r) + "," + oy + " H" + (ox + ow - r) + " Q" + (ox + ow) + "," + oy + " " + (ox + ow) + "," + (oy + r) + " V" + (oy + ow) + " H" + (ox + r) + " Q" + ox + "," + (oy + ow) + " " + ox + "," + (oy + ow - r) + " V" + (oy + r) + " Q" + ox + "," + oy + " " + (ox + r) + "," + oy + " Z";
    const ix = x + 2 * s, iy = y + 2 * s, iw = 3 * s, ir = 1.1 * s;
    const inner = "M" + (ix + ir) + "," + iy + " H" + (ix + iw - ir) + " Q" + (ix + iw) + "," + iy + " " + (ix + iw) + "," + (iy + ir) + " V" + (iy + iw) + " H" + (ix + ir) + " Q" + ix + "," + (iy + iw) + " " + ix + "," + (iy + iw - ir) + " V" + (iy + ir) + " Q" + ix + "," + iy + " " + (ix + ir) + "," + iy + " Z";
    return '<path d="' + outer + '" fill="none" stroke="' + strokeFill + '" stroke-width="' + s + '" stroke-linejoin="miter"/><path d="' + inner + '" fill="' + strokeFill + '"/>';
  }
  return '<rect x="' + (x + 0.5 * s) + '" y="' + (y + 0.5 * s) + '" width="' + (6 * s) + '" height="' + (6 * s) + '" fill="none" stroke="' + strokeFill + '" stroke-width="' + s + '"/>' +
         '<rect x="' + (x + 2 * s) + '" y="' + (y + 2 * s) + '" width="' + (3 * s) + '" height="' + (3 * s) + '" fill="' + strokeFill + '"/>';
}

function renderFluidCell(x, y, s, up, down, left, right) {
  const rad = +(s * 0.44).toFixed(2);
  const rTL = !up && !left, rTR = !up && !right, rBR = !down && !right, rBL = !down && !left;
  const x2 = x + s, y2 = y + s;
  let d = "M" + (rTL ? x + rad : x) + "," + y + "H" + (rTR ? x2 - rad : x2);
  if (rTR) d += "Q" + x2 + "," + y + " " + x2 + "," + (y + rad);
  d += "V" + (rBR ? y2 - rad : y2);
  if (rBR) d += "Q" + x2 + "," + y2 + " " + (x2 - rad) + "," + y2;
  d += "H" + (rBL ? x + rad : x);
  if (rBL) d += "Q" + x + "," + y2 + " " + x + "," + (y2 - rad);
  d += "V" + (rTL ? y + rad : y);
  if (rTL) d += "Q" + x + "," + y + " " + (x + rad) + "," + y;
  return d + "Z";
}

function renderDecorativeQrSvg(qr, style, { scale = 12, margin = 4 } = {}) {
  const size = qr.size;
  const qrDim = (size + margin * 2) * scale;
  const frameH = style.frame_text ? Math.round(scale * 4.5) : 0;
  const totalH = qrDim + frameH;
  let cutMin = -1, cutMax = -1;
  if (style.logo_text) {
    let cutSize = Math.floor(size * 0.23);
    if (cutSize % 2 === 0) cutSize -= 1;
    cutSize = Math.max(5, Math.min(9, cutSize));
    const mid = Math.floor(size / 2), half = Math.floor(cutSize / 2);
    cutMin = mid - half; cutMax = mid + half;
  }
  const inCutout = (r, c) => style.logo_text && r >= cutMin && r <= cutMax && c >= cutMin && c <= cutMax;
  const isDataDark = (r, c) => r >= 0 && r < size && c >= 0 && c < size && qr.matrix[r][c] === 1 && !isFinderCell(r, c, size) && !inCutout(r, c);
  const hasGrad = Boolean(style.fg2 && style.fg2 !== style.fg);
  const dataFill = hasGrad ? "url(#qr-grad)" : style.fg;
  const eyeFill = style.eye_color || dataFill;
  const defs = hasGrad ? '<defs><linearGradient id="qr-grad" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="' + style.fg + '"/><stop offset="100%" stop-color="' + style.fg2 + '"/></linearGradient></defs>' : "";

  let dataShapes = "";
  if (style.dot_style === "dots") {
    const r = +(scale * 0.43).toFixed(2);
    const circles = [];
    for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
      if (!isDataDark(row, col)) continue;
      circles.push('<circle cx="' + ((col + margin + 0.5) * scale) + '" cy="' + ((row + margin + 0.5) * scale) + '" r="' + r + '"/>');
    }
    dataShapes = '<g fill="' + dataFill + '">' + circles.join("") + "</g>";
  } else if (style.dot_style === "rounded") {
    const pad = +(scale * 0.06).toFixed(2), w = +(scale - pad * 2).toFixed(2), rx = +(w * 0.34).toFixed(2);
    const rects = [];
    for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
      if (!isDataDark(row, col)) continue;
      rects.push('<rect x="' + ((col + margin) * scale + pad) + '" y="' + ((row + margin) * scale + pad) + '" width="' + w + '" height="' + w + '" rx="' + rx + '"/>');
    }
    dataShapes = '<g fill="' + dataFill + '">' + rects.join("") + "</g>";
  } else if (style.dot_style === "diamond") {
    const half = scale / 2, d = +(half * 0.94).toFixed(2);
    let path = "";
    for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
      if (!isDataDark(row, col)) continue;
      const cx = (col + margin) * scale + half, cy = (row + margin) * scale + half;
      path += "M" + cx + "," + (cy - d) + "L" + (cx + d) + "," + cy + "L" + cx + "," + (cy + d) + "L" + (cx - d) + "," + cy + "Z";
    }
    dataShapes = '<path d="' + path + '" fill="' + dataFill + '"/>';
  } else if (style.dot_style === "fluid") {
    let path = "";
    for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
      if (!isDataDark(row, col)) continue;
      path += renderFluidCell((col + margin) * scale, (row + margin) * scale, scale, isDataDark(row - 1, col), isDataDark(row + 1, col), isDataDark(row, col - 1), isDataDark(row, col + 1));
    }
    dataShapes = '<path d="' + path + '" fill="' + dataFill + '"/>';
  } else {
    let path = "";
    for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
      if (!isDataDark(row, col)) continue;
      path += "M" + ((col + margin) * scale) + "," + ((row + margin) * scale) + "h" + scale + "v" + scale + "h-" + scale + "z";
    }
    dataShapes = '<path d="' + path + '" fill="' + dataFill + '" shape-rendering="crispEdges"/>';
  }

  const eyes = renderFinderEye(0, 0, scale, margin, style.eye_style, eyeFill) +
               renderFinderEye(0, size - 7, scale, margin, style.eye_style, eyeFill) +
               renderFinderEye(size - 7, 0, scale, margin, style.eye_style, eyeFill);

  let badge = "";
  if (style.logo_text) {
    const bx = (cutMin + margin) * scale, by = (cutMin + margin) * scale, bw = (cutMax - cutMin + 1) * scale;
    const isShort = [...style.logo_text].length <= 2;
    const fontSize = Math.round(bw * (isShort ? 0.56 : 0.34));
    badge = '<rect x="' + bx + '" y="' + by + '" width="' + bw + '" height="' + bw + '" rx="' + (bw * 0.24) + '" fill="' + style.bg + '" stroke="' + eyeFill + '" stroke-width="' + Math.max(2, scale * 0.2) + '"/>' +
            '<text x="' + (bx + bw / 2) + '" y="' + (by + bw / 2) + '" text-anchor="middle" dominant-baseline="central" font-family="system-ui, -apple-system, sans-serif" font-weight="700" font-size="' + fontSize + '" fill="' + (style.eye_color || style.fg) + '">' + escapeXml(style.logo_text) + "</text>";
  }
  let frame = "";
  if (style.frame_text) {
    const padX = margin * scale, pillW = qrDim - padX * 2, pillH = Math.round(scale * 3.1);
    const pillY = qrDim + Math.round((frameH - pillH) / 2) - Math.round(scale * 0.4);
    frame = '<rect x="' + padX + '" y="' + pillY + '" width="' + pillW + '" height="' + pillH + '" rx="' + (pillH * 0.35) + '" fill="' + (style.eye_color || style.fg) + '"/>' +
            '<text x="' + (qrDim / 2) + '" y="' + (pillY + pillH / 2) + '" text-anchor="middle" dominant-baseline="central" font-family="system-ui, -apple-system, sans-serif" font-weight="700" letter-spacing="0.06em" font-size="' + Math.round(pillH * 0.52) + '" fill="#ffffff">' + escapeXml(style.frame_text) + "</text>";
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + qrDim + " " + totalH + '" width="' + qrDim + '" height="' + totalH + '">' + defs + '<rect width="100%" height="100%" rx="' + (scale * 1.5) + '" fill="' + style.bg + '"/>' + dataShapes + eyes + badge + frame + "</svg>";
}

function renderQrAscii(qr) {
  const pad = 2, rows = qr.size + pad * 2;
  const get = (r, c) => { const rr = r - pad, cc = c - pad; return rr < 0 || rr >= qr.size || cc < 0 || cc >= qr.size ? 0 : qr.matrix[rr][cc]; };
  const lines = [];
  for (let r = 0; r < rows; r += 2) {
    let line = "";
    for (let c = 0; c < rows; c++) {
      const top = get(r, c), bot = r + 1 < rows ? get(r + 1, c) : 0;
      line += top && bot ? "█" : top ? "▀" : bot ? "▄" : " ";
    }
    lines.push(line);
  }
  return lines.join("\n");
}

function renderMcpAppQrShell() {
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />',
    '<title>QR Code MCP App</title><style>',
    'body{margin:0;padding:16px;font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#f8fafc;display:grid;place-items:center;}',
    '.card{background:#1e293b;border-radius:14px;padding:18px;max-width:420px;width:100%;text-align:center;}',
    'h1{font-size:1.05rem;margin:0 0 12px;}',
    '.qr{background:#fff;border-radius:12px;display:inline-block;overflow:hidden;max-width:100%;}',
    '.qr svg{display:block;max-width:100%;height:auto;}',
    '.meta{color:#94a3b8;font-size:.82rem;margin:10px 0;}',
    '.actions{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;}',
    '.btn{background:#38bdf8;color:#0f172a;font-weight:600;padding:8px 14px;border-radius:8px;border:none;cursor:pointer;text-decoration:none;font-size:.85rem;}',
    '.btn.sec{background:#334155;color:#f8fafc;}',
    '</style></head><body><div class="card"><h1 id="title">Waiting for QR result...</h1><div class="qr" id="qr"></div><div class="meta" id="meta"></div><div class="actions" id="actions"></div></div>',
    '<script>',
    'function render(data){',
    '  document.getElementById("title").textContent=data.label||"QR Code";',
    '  document.getElementById("meta").textContent="Version "+data.version+" · "+data.size+"x"+data.size+" · EC "+data.ec+" · "+(data.style?.preset||"classic");',
    '  const wrap=document.getElementById("qr"); wrap.innerHTML="";',
    '  if(data.svg){ wrap.innerHTML=data.svg; }',
    '  else if(data.svg_url){ const img=document.createElement("img"); img.src=data.svg_url; img.style.maxWidth="100%"; wrap.appendChild(img); }',
    '  const act=document.getElementById("actions"); act.innerHTML="";',
    '  if(data.svg){ const b=document.createElement("button"); b.className="btn"; b.textContent="Download PNG"; b.onclick=()=>{ const svgEl=wrap.querySelector("svg"); const vb=svgEl.viewBox.baseVal; const w=1024,h=Math.round(1024*(vb.height/vb.width)); const u=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svgEl)],{type:"image/svg+xml"})); const i=new Image(); i.onload=()=>{ const c=document.createElement("canvas"); c.width=w; c.height=h; c.getContext("2d").drawImage(i,0,0,w,h); URL.revokeObjectURL(u); const a=document.createElement("a"); a.download="qrcode.png"; a.href=c.toDataURL("image/png"); a.click(); }; i.src=u; }; act.appendChild(b); }',
    '  if(data.view_url){ const a=document.createElement("a"); a.className="btn sec"; a.href=data.view_url; a.target="_blank"; a.textContent="Open Full Viewer"; act.appendChild(a); }',
    '}',
    'window.addEventListener("message",(ev)=>{',
    '  const msg=ev.data; if(!msg||typeof msg!=="object") return;',
    '  if(msg.method==="ui/notifications/tool-result"||msg.method==="notifications/tool-result"){',
    '    const txt=msg.params?.content?.find(c=>c.type==="text")?.text;',
    '    if(txt){ try{ render(JSON.parse(txt)); }catch{} }',
    '  }',
    '});',
    'window.parent?.postMessage({jsonrpc:"2.0",method:"ui/notifications/initialized",params:{}}, "*");',
    '</script></body></html>',
  ].join("\n");
}

const STYLE_SCHEMA_PROPS = {
  preset: { type: "string", enum: Object.keys(PRESETS), default: "classic", description: "Built-in decorative theme: classic, modern, ocean, sunset, forest, or midnight." },
  dot_style: { type: "string", enum: VALID_DOTS, description: "Override data module shape: square, dots, rounded, diamond, or fluid." },
  eye_style: { type: "string", enum: VALID_EYES, description: "Override corner finder eye shape: square, rounded, circle, or leaf." },
  fg: { type: "string", description: "Foreground hex color (e.g. #0284c7)." },
  fg2: { type: "string", description: "Optional second foreground hex color for diagonal gradient." },
  bg: { type: "string", description: "Background hex color (e.g. #ffffff)." },
  eye_color: { type: "string", description: "Optional accent hex color for corner finder eyes." },
  logo_text: { type: "string", description: "Optional short monogram or emoji (up to 6 chars) in center badge. Raises EC to H." },
  frame_text: { type: "string", description: "Optional bottom call-to-action banner (max 32 chars)." },
};

function buildQrResult(payload, args, defaultLabel, originUrl) {
  const style = resolveStyle(args);
  const ec = style.logo_text ? "H" : (args.ec || "M");
  const qr = encodeQrMatrix(payload, ec);
  const label = args.label || defaultLabel;

  const params = new URLSearchParams({ data: payload, ec: qr.ecLevel, label, preset: style.preset });
  if (args.dot_style) params.set("dot_style", style.dot_style);
  if (args.eye_style) params.set("eye_style", style.eye_style);
  if (args.fg) params.set("fg", style.fg);
  if (args.fg2) params.set("fg2", style.fg2);
  if (args.bg) params.set("bg", style.bg);
  if (args.eye_color) params.set("eye_color", style.eye_color);
  if (style.logo_text) params.set("logo_text", style.logo_text);
  if (style.frame_text) params.set("frame_text", style.frame_text);

  const viewUrl = originUrl + "/qr/view?" + params.toString();
  const svgUrl = originUrl + "/qr/svg?" + params.toString();
  const svgMarkup = renderDecorativeQrSvg(qr, style);

  const structured = {
    label,
    version: qr.version,
    size: qr.size,
    ec: qr.ecLevel,
    style,
    view_url: viewUrl,
    svg_url: svgUrl,
    ascii_preview: renderQrAscii(qr),
    ...(args.include_svg ? { svg: svgMarkup } : {}),
  };

  return {
    content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
    _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
  };
}

const TOOLS = {
  qr_generate: {
    definition: {
      name: "qr_generate",
      description: "Generate a standard or decorative scannable QR code on Cloudflare Edge. Returns structured JSON with hosted /qr/view and /qr/svg URLs, ASCII preview, and optional raw SVG.",
      inputSchema: {
        type: "object",
        properties: {
          data: { type: "string", description: "Text or URL to encode." },
          ec: { type: "string", enum: ["L", "M", "Q", "H"], default: "M" },
          label: { type: "string", description: "Optional viewer page title." },
          include_svg: { type: "boolean", default: false },
          ...STYLE_SCHEMA_PROPS,
        },
        required: ["data"],
      },
      _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
    },
    handler: (args, originUrl) => {
      if (!args?.data) throw new Error("Missing required parameter: data");
      return buildQrResult(String(args.data), args, "QR Code", originUrl);
    },
  },
  qr_wifi: {
    definition: {
      name: "qr_wifi",
      description: "Generate a standard or decorative Wi-Fi onboarding QR code so guests can scan to join.",
      inputSchema: {
        type: "object",
        properties: {
          ssid: { type: "string", description: "Wi-Fi network name (SSID)." },
          password: { type: "string", description: "Wi-Fi password (omit for open networks)." },
          encryption: { type: "string", enum: ["WPA", "WEP", "nopass"], default: "WPA" },
          hidden: { type: "boolean", default: false },
          ec: { type: "string", enum: ["L", "M", "Q", "H"], default: "M" },
          ...STYLE_SCHEMA_PROPS,
        },
        required: ["ssid"],
      },
      _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
    },
    handler: (args, originUrl) => {
      if (!args?.ssid) throw new Error("Missing required parameter: ssid");
      const enc = args.encryption || (args.password ? "WPA" : "nopass");
      const payload = "WIFI:T:" + enc + ";S:" + escapeWifi(args.ssid) + ";P:" + escapeWifi(args.password || "") + ";H:" + (args.hidden ? "true" : "false") + ";;";
      return buildQrResult(payload, args, "Wi-Fi: " + args.ssid, originUrl);
    },
  },
  qr_vcard: {
    definition: {
      name: "qr_vcard",
      description: "Generate a standard or decorative vCard 3.0 contact QR code.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Full name." },
          phone: { type: "string", description: "Phone number." },
          email: { type: "string", description: "Email address." },
          org: { type: "string", description: "Organization or company." },
          url: { type: "string", description: "Website URL." },
          ec: { type: "string", enum: ["L", "M", "Q", "H"], default: "M" },
          ...STYLE_SCHEMA_PROPS,
        },
        required: ["name"],
      },
      _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
    },
    handler: (args, originUrl) => {
      if (!args?.name) throw new Error("Missing required parameter: name");
      const parts = ["BEGIN:VCARD", "VERSION:3.0", "FN:" + args.name];
      if (args.org) parts.push("ORG:" + args.org);
      if (args.phone) parts.push("TEL;TYPE=CELL:" + args.phone);
      if (args.email) parts.push("EMAIL:" + args.email);
      if (args.url) parts.push("URL:" + args.url);
      parts.push("END:VCARD");
      return buildQrResult(parts.join("\n"), args, "Contact: " + args.name, originUrl);
    },
  },
};

const RESOURCES = [
  {
    uri: UI_RESOURCE_URI,
    name: "QR Code Interactive Viewer",
    description: "MCP App HTML viewer for decorative QR codes with PNG export.",
    mimeType: "text/html;profile=mcp-app",
  },
];

const jsonRpc = (id, body) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id, ...body }), {
    headers: { "Content-Type": "application/json", "X-MCP-Route": "mcp-plugin-qr" },
  });

function styleFromSearchParams(sp) {
  return resolveStyle({
    preset: sp.get("preset") || "classic",
    dot_style: sp.get("dot_style") || undefined,
    eye_style: sp.get("eye_style") || undefined,
    fg: sp.get("fg") || undefined,
    fg2: sp.get("fg2") || undefined,
    bg: sp.get("bg") || undefined,
    eye_color: sp.get("eye_color") || undefined,
    logo_text: sp.get("logo_text") || "",
    frame_text: sp.get("frame_text") || "",
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const { pathname, searchParams } = url;
    const publicOrigin = request.headers.get("X-Forwarded-Origin") || url.origin;

    if (pathname === "/health" || pathname === "/qr/health") {
      return new Response(JSON.stringify({
        status: "ok", service: SERVICE_INFO, tools: Object.keys(TOOLS),
        resources: RESOURCES.map((r) => r.uri), presets: Object.keys(PRESETS),
      }), { headers: { "Content-Type": "application/json" } });
    }

    if (pathname === "/qr/svg" && request.method === "GET") {
      const data = searchParams.get("data");
      if (!data) return new Response("Missing ?data= parameter", { status: 400 });
      try {
        const style = styleFromSearchParams(searchParams);
        const ec = style.logo_text ? "H" : (searchParams.get("ec") || "M");
        const scale = Math.min(24, Math.max(4, Number(searchParams.get("scale")) || 12));
        return new Response(renderDecorativeQrSvg(encodeQrMatrix(data, ec), style, { scale }), {
          headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "private, max-age=3600" },
        });
      } catch (e) { return new Response(e.message, { status: 400 }); }
    }

    if ((pathname === "/qr/view" || pathname === "/") && request.method === "GET") {
      const data = searchParams.get("data") || "https://github.com/mdesenfants/mcp-plugin-qr";
      try {
        const style = styleFromSearchParams(searchParams);
        const ec = style.logo_text ? "H" : (searchParams.get("ec") || "M");
        const label = searchParams.get("label") || "QR Code";
        const qr = encodeQrMatrix(data, ec);
        const svg = renderDecorativeQrSvg(qr, style, { scale: 12 });
        const sp = new URLSearchParams(searchParams);
        if (!sp.get("data")) sp.set("data", data);
        const svgUrl = "/qr/svg?" + sp.toString();
        const presetLinks = Object.keys(PRESETS).map((p) => {
          const next = new URLSearchParams(sp);
          next.set("preset", p);
          ["dot_style","eye_style","fg","fg2","bg","eye_color"].forEach((k) => next.delete(k));
          return '<a class="pill' + (style.preset === p ? " active" : "") + '" href="/qr/view?' + escapeXml(next.toString()) + '">' + p + "</a>";
        }).join("");
        const html = [
          '<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />',
          '<title>' + escapeXml(label) + '</title><style>',
          'body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#f8fafc;display:grid;place-items:center;min-height:100vh;margin:0;padding:1.5rem;}',
          '.card{background:#1e293b;border-radius:18px;padding:1.75rem;max-width:440px;width:100%;text-align:center;box-shadow:0 20px 45px rgba(0,0,0,.45);}',
          'h1{font-size:1.25rem;margin:0 0 1rem;}',
          '.qr{display:inline-block;max-width:100%;border-radius:14px;overflow:hidden;box-shadow:0 8px 24px rgba(0,0,0,.25);}',
          '.qr svg{max-width:100%;height:auto;display:block;}',
          '.meta{color:#94a3b8;font-size:.82rem;margin:.9rem 0;}',
          '.pills{display:flex;flex-wrap:wrap;gap:.4rem;justify-content:center;margin:.85rem 0 1.15rem;}',
          '.pill{font-size:.78rem;padding:.3rem .65rem;border-radius:999px;background:#334155;color:#e2e8f0;text-decoration:none;text-transform:capitalize;}',
          '.pill.active{background:#38bdf8;color:#0f172a;font-weight:600;}',
          '.actions{display:flex;gap:.6rem;justify-content:center;flex-wrap:wrap;}',
          '.btn{display:inline-block;background:#38bdf8;color:#0f172a;font-weight:600;padding:.65rem 1.15rem;border-radius:9px;text-decoration:none;border:none;cursor:pointer;font-size:.92rem;}',
          '.btn.secondary{background:#334155;color:#f8fafc;}',
          '</style></head><body><div class="card"><h1>' + escapeXml(label) + '</h1>',
          '<div class="qr" id="qr-wrap">' + svg + '</div>',
          '<p class="meta">Version ' + qr.version + ' · ' + qr.size + '×' + qr.size + ' · EC ' + qr.ecLevel + ' · ' + style.dot_style + ' / ' + style.eye_style + '</p>',
          '<div class="pills">' + presetLinks + '</div>',
          '<div class="actions"><a class="btn" href="' + escapeXml(svgUrl) + '" download="qrcode.svg">Download SVG</a>',
          '<button class="btn secondary" id="dl-png" type="button">Download PNG (1024px)</button></div></div>',
          '<script>document.getElementById("dl-png").addEventListener("click",()=>{const s=document.querySelector("#qr-wrap svg"),vb=s.viewBox.baseVal,w=1024,h=Math.round(1024*(vb.height/vb.width)),u=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(s)],{type:"image/svg+xml;charset=utf-8"})),i=new Image();i.onload=()=>{const c=document.createElement("canvas");c.width=w;c.height=h;c.getContext("2d").drawImage(i,0,0,w,h);URL.revokeObjectURL(u);const a=document.createElement("a");a.download="qrcode.png";a.href=c.toDataURL("image/png");a.click();};i.src=u;});</script>',
          '</body></html>',
        ].join("\n");
        return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
      } catch (e) { return new Response(e.message, { status: 400 }); }
    }

    if (pathname === "/mcp" && request.method === "POST") {
      let rpc;
      try { rpc = await request.json(); } catch { return jsonRpc(null, { error: { code: -32700, message: "Invalid JSON" } }); }
      const { id, method, params } = rpc;
      if (method === "ping") return jsonRpc(id, { result: {} });
      if (method === "initialize") {
        return jsonRpc(id, {
          result: { protocolVersion: params?.protocolVersion || "2025-03-26", capabilities: { tools: {}, resources: {} }, serverInfo: SERVICE_INFO },
        });
      }
      if (method === "tools/list") return jsonRpc(id, { result: { tools: Object.values(TOOLS).map((t) => t.definition) } });
      if (method === "resources/list") return jsonRpc(id, { result: { resources: RESOURCES } });
      if (method === "resources/read") {
        if (params?.uri === UI_RESOURCE_URI) {
          return jsonRpc(id, { result: { contents: [{ uri: UI_RESOURCE_URI, mimeType: "text/html;profile=mcp-app", text: renderMcpAppQrShell() }] } });
        }
        return jsonRpc(id, { error: { code: -32602, message: "Unknown QR resource: " + params?.uri } });
      }
      if (method === "tools/call") {
        const tool = TOOLS[params?.name];
        if (!tool) return jsonRpc(id, { error: { code: -32601, message: "Unknown QR tool: " + params?.name } });
        try { return jsonRpc(id, { result: tool.handler(params?.arguments || {}, publicOrigin) }); }
        catch (err) { return jsonRpc(id, { result: { isError: true, content: [{ type: "text", text: err.message }] } }); }
      }
      return jsonRpc(id, { error: { code: -32601, message: "Unsupported method: " + method } });
    }
    return new Response("Not Found", { status: 404 });
  },
};
