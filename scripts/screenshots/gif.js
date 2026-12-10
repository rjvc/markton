'use strict';
// GIF animado a partir de fotogramas RGBA, sem dependências (para o GIF do README; ver scripts/screenshots.js).
// Uma paleta só, de 255 cores, tirada de todos os fotogramas (as mais usadas tal como são, as outras por corte na
// mediana), mais uma cor transparente. Cada fotograma depois do primeiro leva só o retângulo que mudou, e dentro dele
// os píxeis iguais aos do anterior ficam transparentes: num ecrã de app quase nada muda de um fotograma para o outro,
// e o GIF fica pequeno.
// Determinístico: os mesmos fotogramas dão sempre os mesmos bytes.

const TRANSPARENT = 255;

// frames: [{ data: Buffer RGBA (width × height × 4), delay: centésimos de segundo }]
function encodeGif(frames, width, height) {
  const palette = buildPalette(frames.map((f) => f.data));
  const lookup = new Map();
  const indexed = frames.map((f) => toIndices(f.data, palette, lookup));
  const out = [];
  const u16 = (n) => out.push(n & 0xff, (n >> 8) & 0xff);
  out.push(...Buffer.from('GIF89a'));
  u16(width); u16(height);
  out.push(0xf7, 0, 0); // tabela de cores global com 256 entradas
  for (let i = 0; i < 256; i++) {
    const c = palette[i] || [0, 0, 0];
    out.push(c[0], c[1], c[2]);
  }
  out.push(0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 0x03, 0x01, 0x00, 0x00, 0x00); // repete sempre
  let prev = null;
  for (let n = 0; n < frames.length; n++) {
    const cur = indexed[n];
    let x0 = 0, y0 = 0, x1 = width - 1, y1 = height - 1;
    let pix = cur;
    if (prev) {
      // o retângulo que mudou (pelo menos um píxel, para o fotograma contar)
      x0 = width; y0 = height; x1 = -1; y1 = -1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          if (cur[i] !== prev[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        }
      }
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = 0; y1 = 0; }
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      pix = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y0 + y) * width + x0 + x;
          pix[y * w + x] = cur[i] === prev[i] ? TRANSPARENT : cur[i];
        }
      }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    out.push(0x21, 0xf9, 0x04, (1 << 2) | (prev ? 1 : 0)); // não apagar o anterior; transparência a partir do 2.º
    u16(frames[n].delay); out.push(TRANSPARENT, 0);
    out.push(0x2c); u16(x0); u16(y0); u16(w); u16(h); out.push(0);
    out.push(8);
    const data = lzw(pix, 8);
    for (let i = 0; i < data.length; i += 255) {
      const block = data.subarray(i, i + 255);
      out.push(block.length);
      for (const b of block) out.push(b);
    }
    out.push(0);
    prev = cur;
  }
  out.push(0x3b);
  return Buffer.from(out);
}

// As cores mais usadas entram tal como são (o fundo, o texto, as linhas: ficam exatas); as outras dividem-se por corte
// na mediana sobre o histograma (pesadas pelo número de píxeis). Até 255 cores ao todo
const EXACT = 64;
function buildPalette(buffers) {
  const counts = new Map();
  for (const d of buffers) {
    for (let i = 0; i < d.length; i += 4) {
      const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  const colors = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([k, n]) => [(k >> 16) & 255, (k >> 8) & 255, k & 255, n]);
  if (colors.length <= 255) return colors.map((c) => [c[0], c[1], c[2]]);
  const exact = colors.slice(0, EXACT).map((c) => [c[0], c[1], c[2]]);
  const boxes = [colors.slice(EXACT)];
  const range = (box, ch) => { let lo = 255, hi = 0; for (const c of box) { if (c[ch] < lo) lo = c[ch]; if (c[ch] > hi) hi = c[ch]; } return hi - lo; };
  const weight = (box) => box.reduce((n, c) => n + c[3], 0);
  while (boxes.length < 255 - EXACT) {
    // parte-se a caixa com mais peso × amplitude
    let best = -1, bestScore = 0, bestCh = 0;
    for (let b = 0; b < boxes.length; b++) {
      if (boxes[b].length < 2) continue;
      const rs = [0, 1, 2].map((ch) => range(boxes[b], ch));
      const ch = rs.indexOf(Math.max(...rs));
      const score = rs[ch] * Math.sqrt(weight(boxes[b]));
      if (score > bestScore) { bestScore = score; best = b; bestCh = ch; }
    }
    if (best < 0) break;
    const box = boxes[best].slice().sort((a, b) => a[bestCh] - b[bestCh] || a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const half = weight(box) / 2;
    let acc = 0, cut = 1;
    for (let i = 0; i < box.length - 1; i++) { acc += box[i][3]; if (acc >= half) { cut = i + 1; break; } }
    boxes.splice(best, 1, box.slice(0, cut), box.slice(cut));
  }
  return exact.concat(boxes.map((box) => {
    const w = weight(box);
    return [0, 1, 2].map((ch) => Math.round(box.reduce((n, c) => n + c[ch] * c[3], 0) / w));
  }));
}

function toIndices(d, palette, lookup) {
  const out = new Uint8Array(d.length / 4);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
    let idx = lookup.get(k);
    if (idx === undefined) {
      let best = 0, bestD = Infinity;
      for (let j = 0; j < palette.length; j++) {
        const c = palette[j];
        const dr = c[0] - d[i], dg = c[1] - d[i + 1], db = c[2] - d[i + 2];
        const dist = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
        if (dist < bestD) { bestD = dist; best = j; }
      }
      idx = best;
      lookup.set(k, idx);
    }
    out[p] = idx;
  }
  return out;
}

// LZW do GIF (códigos de tamanho variável, até 12 bits, do bit menos significativo para o mais)
function lzw(indices, minSize) {
  const clear = 1 << minSize, eoi = clear + 1;
  const bytes = [];
  let cur = 0, shift = 0;
  const emit = (code, size) => {
    cur |= code << shift; shift += size;
    while (shift >= 8) { bytes.push(cur & 0xff); cur >>>= 8; shift -= 8; }
  };
  let size = minSize + 1, next = eoi + 1;
  let table = new Map();
  emit(clear, size);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const code = table.get(key);
    if (code !== undefined) { prefix = code; continue; }
    emit(prefix, size);
    if (next === 4096) {
      emit(clear, size);
      next = eoi + 1; size = minSize + 1; table = new Map();
    } else {
      if (next >= (1 << size)) size++;
      table.set(key, next++);
    }
    prefix = k;
  }
  emit(prefix, size);
  emit(eoi, size);
  if (shift > 0) bytes.push(cur & 0xff);
  return Buffer.from(bytes);
}

module.exports = { encodeGif };
