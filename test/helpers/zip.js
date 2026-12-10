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
