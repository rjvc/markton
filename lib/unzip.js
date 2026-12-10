'use strict';
// Leitor de ZIP mínimo (sem dependências), para repor um backup: lê o diretório central de um ficheiro no disco e
// descomprime uma entrada de cada vez, em fluxo (zlib do Node). Só aceita os métodos store (0) e deflate (8), e nada
// cifrado. Os tamanhos que o ZIP declara servem só para recusar cedo: os bytes que contam são os que saem de facto do
// descompressor, e a leitura para quando passam do limite (um «zip bomb» declara poucos bytes e descomprime gigas).
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const zlib = require('node:zlib');
const { Readable, Transform, Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { httpError } = require('./erro');

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const S_IFMT = 0o170000;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;
const S_IFLNK = 0o120000;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

// Um nome de entrada seguro: relativo, sem "..", sem barras invertidas, sem letra de unidade, sem caracteres de
// controlo e sem segmentos vazios. Devolve os segmentos (uma pasta acaba em "/": `dir`), ou null.
function safeName(name) {
  if (typeof name !== 'string' || !name || name.length > 4096) return null;
  if (name.includes('\\') || /[\u0000-\u001f\u007f]/.test(name)) return null;
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return null;
  const dir = name.endsWith('/');
  const segs = (dir ? name.slice(0, -1) : name).split('/');
  if (segs.some((s) => !s || s === '.' || s === '..' || Buffer.byteLength(s) > 255)) return null;
  return { segs, dir };
}

// Lê o diretório central. limits: { maxFiles }. Devolve { entries: [{ name, segs, dir, method, crc, csize, usize,
// offset, mtime }], declared } (declared: a soma dos tamanhos declarados, só para recusar cedo)
async function openZip(file, { maxFiles }) {
  const fh = await fs.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const tailLen = Math.min(size, 22 + 0xffff);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === SIG_EOCD && i + 22 + tail.readUInt16LE(i + 20) <= tailLen) { eocd = i; break; }
    }
    if (eocd < 0) throw httpError(400, 'erro.zip.invalido');
    const disk = tail.readUInt16LE(eocd + 4);
    const cdDisk = tail.readUInt16LE(eocd + 6);
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (disk !== 0 || cdDisk !== 0) throw httpError(400, 'erro.zip.invalido');
    // ZIP64 (mais de 65535 entradas ou 4 GB): o backup do Markton nunca o usa
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw httpError(400, 'erro.zip.zip64');
    if (count > maxFiles) throw httpError(400, 'erro.zip.demasiadosFicheiros', { max: maxFiles });
    if (cdOffset + cdSize > size - tailLen + eocd) throw httpError(400, 'erro.zip.invalido');
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOffset);
    const entries = [];
    const seen = new Set();
    let declared = 0;
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== SIG_CENTRAL) throw httpError(400, 'erro.zip.invalido');
      const madeBy = cd.readUInt16LE(p + 4);
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      const time = cd.readUInt16LE(p + 12);
      const date = cd.readUInt16LE(p + 14);
      const crc = cd.readUInt32LE(p + 16);
      const csize = cd.readUInt32LE(p + 20);
      const usize = cd.readUInt32LE(p + 24);
      const nlen = cd.readUInt16LE(p + 28);
      const xlen = cd.readUInt16LE(p + 30);
      const clen = cd.readUInt16LE(p + 32);
      const attrs = cd.readUInt32LE(p + 38);
      const offset = cd.readUInt32LE(p + 42);
      if (p + 46 + nlen + xlen + clen > cd.length) throw httpError(400, 'erro.zip.invalido');
      const raw = cd.subarray(p + 46, p + 46 + nlen);
      let name;
      try { name = UTF8.decode(raw); } catch { name = raw.toString('latin1'); }
      p += 46 + nlen + xlen + clen;
      // (o nome vai nas mensagens: cortado, e sem caracteres de controlo)
      const shown = name.replace(/[\u0000-\u001f\u007f]/g, '?').slice(0, 200);
      if (flags & 0x41 || method === 99) throw httpError(400, 'erro.zip.cifrado');
      if (method !== 0 && method !== 8) throw httpError(400, 'erro.zip.metodo', { metodo: String(method), nome: shown });
      if (csize === 0xffffffff || usize === 0xffffffff || offset === 0xffffffff) throw httpError(400, 'erro.zip.zip64');
      const safe = safeName(name);
      if (!safe) throw httpError(400, 'erro.zip.caminho', { nome: shown });
      // Ligações simbólicas (e qualquer coisa que não seja um ficheiro ou uma pasta): o tipo está nos bits altos dos
      // atributos, quando o ZIP foi feito num sistema Unix (3) ou macOS (19)
      const host = madeBy >> 8;
      const type = (attrs >>> 16) & S_IFMT;
      if ((host === 3 || host === 19) && type === S_IFLNK) throw httpError(400, 'erro.zip.ligacao', { nome: shown });
      if ((host === 3 || host === 19) && type && type !== S_IFREG && type !== S_IFDIR) throw httpError(400, 'erro.zip.tipo', { nome: shown });
      // (o mesmo nome duas vezes: a segunda escrevia por cima da primeira. Só com outras maiúsculas pode ser legítimo,
      // num disco que as distingue; num que não as distingue, a extração recusa-o ao criar o segundo ficheiro)
      const key = safe.segs.join('/').normalize('NFC') + (safe.dir ? '/' : '');
      if (seen.has(key)) throw httpError(400, 'erro.zip.repetido', { nome: shown });
      seen.add(key);
      if (safe.dir && usize) throw httpError(400, 'erro.zip.invalido');
      declared += usize;
      const mtime = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);
      entries.push({ name: safe.segs.join('/'), segs: safe.segs, dir: safe.dir, method, crc, csize, usize, offset, mtime: Number.isNaN(mtime.getTime()) ? null : mtime });
    }
    return { entries, declared, size };
  } finally {
    await fh.close();
  }
}

// Descomprime uma entrada para `sink` (um Writable), a contar os bytes reais. `budget`: { left, max } partilhado por
// todas as entradas (o limite do total descomprimido); `cap`: o máximo desta entrada (ex.: um JSON). No fim confirma
// o CRC e o tamanho declarado: um ZIP estragado ou adulterado não entra.
async function extract(file, entry, sink, budget, { cap = Infinity, capKey = 'erro.zip.grandeDemais' } = {}) {
  const fh = await fs.open(file, 'r');
  let start;
  try {
    const local = Buffer.alloc(30);
    const { bytesRead } = await fh.read(local, 0, 30, entry.offset);
    if (bytesRead < 30 || local.readUInt32LE(0) !== SIG_LOCAL) throw httpError(400, 'erro.zip.corrompido', { nome: entry.name.slice(0, 200) });
    start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  } finally {
    await fh.close();
  }
  let n = 0;
  let crc = 0;
  const counter = new Transform({
    transform(chunk, _enc, done) {
      n += chunk.length;
      budget.left -= chunk.length;
      if (budget.left < 0) return done(httpError(413, 'erro.zip.grandeDemais', { max: Math.round(budget.max / 1048576) }));
      if (n > cap) return done(httpError(413, capKey, { nome: entry.name.slice(0, 200), max: Math.round(cap / 1048576) }));
      crc = zlib.crc32(chunk, crc);
      done(null, chunk);
    }
  });
  const source = entry.csize
    ? fsSync.createReadStream(file, { start, end: start + entry.csize - 1 })
    : Readable.from([]);
  const steps = entry.method === 8 ? [source, zlib.createInflateRaw(), counter, sink] : [source, counter, sink];
  try {
    await pipeline(...steps);
  } catch (e) {
    if (e.status) throw e;
    throw httpError(400, 'erro.zip.corrompido', { nome: entry.name.slice(0, 200) });
  }
  if (n !== entry.usize || (crc >>> 0) !== entry.crc) throw httpError(400, 'erro.zip.corrompido', { nome: entry.name.slice(0, 200) });
  return n;
}

// Uma entrada inteira em memória (para os JSON e as notas pequenas), com um máximo próprio
async function readEntry(file, entry, budget, cap) {
  const chunks = [];
  const sink = new Writable({ write(c, _e, done) { chunks.push(c); done(); } });
  await extract(file, entry, sink, budget, { cap, capKey: 'erro.zip.ficheiroGrande' });
  return Buffer.concat(chunks);
}

// Uma entrada para um ficheiro novo (falha se já existir)
async function extractToFile(file, entry, dest, budget) {
  const out = fsSync.createWriteStream(dest, { flags: 'wx', mode: 0o600 });
  try {
    await extract(file, entry, out, budget);
  } catch (e) {
    out.destroy();
    await fs.rm(dest, { force: true }).catch(() => {});
    throw e;
  }
}

module.exports = { safeName, openZip, extract, readEntry, extractToFile };
