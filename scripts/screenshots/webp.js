'use strict';
// WebP animado a partir de imagens WebP soltas, sem dependências (para a demonstração do README; ver
// scripts/screenshots.js). Quem codifica cada imagem é o Chromium (canvas.toDataURL('image/webp')); aqui só se
// juntam num ficheiro animado: o cabeçalho VP8X, o ANIM (fundo e repetição) e um ANMF por fotograma, com o
// retângulo que mudou e a duração. Cada fotograma substitui os píxeis do seu retângulo (sem mistura) e fica no ecrã
// (sem apagar), como no GIF de gif.js. Formato: https://developers.google.com/speed/webp/docs/riff_container
// Determinístico: as mesmas imagens dão sempre os mesmos bytes.

// Os blocos de um ficheiro RIFF/WEBP: [{ id, data }]
function chunks(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') throw new Error('Not a WebP file');
  const out = [];
  for (let p = 12; p + 8 <= buf.length;) {
    const size = buf.readUInt32LE(p + 4);
    out.push({ id: buf.toString('ascii', p, p + 4), data: buf.subarray(p + 8, p + 8 + size) });
    p += 8 + size + (size & 1);
  }
  return out;
}

function chunk(id, data) {
  const b = Buffer.alloc(8 + data.length + (data.length & 1));
  b.write(id, 0, 'ascii');
  b.writeUInt32LE(data.length, 4);
  data.copy(b, 8);
  return b;
}

const u24 = (b, off, v) => { b[off] = v & 255; b[off + 1] = (v >> 8) & 255; b[off + 2] = (v >> 16) & 255; };

// frames: [{ webp: Buffer (uma imagem WebP sem animação), x, y (pares), duration (ms) }]
function encodeAnimatedWebp(frames, width, height, { loops = 0, background = [255, 255, 255, 255] } = {}) {
  let alpha = false;
  const anmf = frames.map((f) => {
    const parts = chunks(f.webp).filter((c) => c.id === 'ALPH' || c.id === 'VP8 ' || c.id === 'VP8L');
    if (parts.some((c) => c.id === 'ALPH')) alpha = true;
    const head = chunks(f.webp).find((c) => c.id === 'VP8X');
    const size = head ? [1 + (head.data[4] | (head.data[5] << 8) | (head.data[6] << 16)), 1 + (head.data[7] | (head.data[8] << 8) | (head.data[9] << 16))] : dims(parts);
    if (f.x % 2 || f.y % 2) throw new Error('Frame offsets must be even');
    const h = Buffer.alloc(16);
    u24(h, 0, f.x / 2); u24(h, 3, f.y / 2);
    u24(h, 6, size[0] - 1); u24(h, 9, size[1] - 1);
    u24(h, 12, Math.round(f.duration));
    h[15] = 0b10; // sem mistura com o que está por baixo; não apagar no fim
    return chunk('ANMF', Buffer.concat([h, ...parts.map((c) => chunk(c.id, c.data))]));
  });
  const vp8x = Buffer.alloc(10);
  vp8x[0] = 0b10 | (alpha ? 0b10000 : 0); // animação (e transparência, se algum fotograma a tiver)
  u24(vp8x, 4, width - 1); u24(vp8x, 7, height - 1);
  const anim = Buffer.alloc(6);
  anim[0] = background[2]; anim[1] = background[1]; anim[2] = background[0]; anim[3] = background[3]; // BGRA
  anim.writeUInt16LE(loops, 4);
  const body = Buffer.concat([Buffer.from('WEBP'), chunk('VP8X', vp8x), chunk('ANIM', anim), ...anmf]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

// A largura e a altura de uma imagem sem VP8X, lidas do bloco VP8 (com perdas) ou VP8L (sem perdas)
function dims(parts) {
  const v = parts.find((c) => c.id === 'VP8 ' || c.id === 'VP8L');
  if (v.id === 'VP8 ') return [v.data.readUInt16LE(6) & 0x3fff, v.data.readUInt16LE(8) & 0x3fff];
  const b = v.data.readUInt32LE(1);
  return [(b & 0x3fff) + 1, ((b >> 14) & 0x3fff) + 1];
}

module.exports = { encodeAnimatedWebp };
