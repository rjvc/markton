'use strict';
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { zipWriter } = require('../../lib/zip');

// O ZIP inteiro de uma vez (entries: lista de entradas, como em zipWriter)
const createZip = (entries) => { const z = zipWriter(); return Buffer.concat([...entries.map((e) => z.entry(e)), z.end()]); };

// Lê o ZIP de volta (diretório central) para validar estrutura, CRC e conteúdo
function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, 'fim do diretório central');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const off = buf.readUInt32LE(p + 42);
    const flags = buf.readUInt16LE(p + 8);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const lnlen = buf.readUInt16LE(off + 26);
    const data = buf.subarray(off + 30 + lnlen, off + 30 + lnlen + csize);
    const plain = method === 8 ? zlib.inflateRawSync(data) : data;
    assert.equal(zlib.crc32(plain) >>> 0, crc, 'CRC de ' + name);
    out[name] = { plain, method, utf8: Boolean(flags & 0x800) };
    p += 46 + nlen;
  }
  return out;
}

module.exports = { readZip, createZip };

// Um ZIP feito à mão, para os testes do leitor (lib/unzip.js): cada entrada pode mentir no tamanho declarado
// (`usize`), usar outro método, vir marcada como cifrada, ser uma ligação simbólica (`mode`) ou ter um nome qualquer.
// e: { name, data, method?: 0 | 8 | n, flags?, usize?, mode? (permissões Unix, ex.: 0o120777), crc? }
function rawZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = e.data || Buffer.alloc(0);
    const method = e.method ?? 8;
    const body = method === 8 ? zlib.deflateRawSync(data) : data;
    const crc = e.crc ?? (zlib.crc32(data) >>> 0);
    const usize = e.usize ?? data.length;
    const flags = (e.flags ?? 0) | 0x800;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(usize, 22);
    local.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(e.mode ? (3 << 8) | 20 : 20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(flags, 8);
    c.writeUInt16LE(method, 10);
    c.writeUInt16LE(0x21, 14); // 1980-01-01
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(usize, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(e.mode ? (e.mode << 16) >>> 0 : 0, 38);
    c.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    central.push(c, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const tail = Buffer.alloc(22);
  tail.writeUInt32LE(0x06054b50, 0);
  tail.writeUInt16LE(entries.length, 8);
  tail.writeUInt16LE(entries.length, 10);
  tail.writeUInt32LE(cd.length, 12);
  tail.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, tail]);
}

module.exports.rawZip = rawZip;
