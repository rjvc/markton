'use strict';
// Escritor de ZIP mínimo (sem dependências): deflate por ficheiro, nomes em UTF-8.
const zlib = require('node:zlib');

function dosTime(d) {
  const t = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const day = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { t, day };
}

// Escreve um ZIP entrada a entrada: `entry(e)` devolve os bytes dessa entrada (cabeçalho e conteúdo) e `end()` os do
// diretório central, no fim. Só o diretório central (umas dezenas de bytes por entrada) fica em memória até ao fim:
// o backup .zip vai saindo para a resposta ficheiro a ficheiro, em vez de juntar tudo (notas, imagens e PDF) primeiro.
// e: { name, data: Buffer, mtime: Date, stored?: boolean }
function zipWriter() {
  const central = [];
  let offset = 0;
  let count = 0;
  function entry(e) {
    const name = Buffer.from(e.name, 'utf8');
    const crc = zlib.crc32(e.data) >>> 0;
    let method = 0;
    let body = e.data;
    if (!e.stored) {
      const deflated = zlib.deflateRawSync(e.data, { level: 9 });
      if (deflated.length < e.data.length) { method = 8; body = deflated; }
    }
    const { t, day } = dosTime(e.mtime || new Date());
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(t, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(method, 10);
    c.writeUInt16LE(t, 12);
    c.writeUInt16LE(day, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(e.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += local.length + name.length + body.length;
    if (offset > 0xffffffff) throw new Error('Backup demasiado grande para ZIP (4 GB).');
    count++;
    return Buffer.concat([local, name, body]);
  }
  function end() {
    const cdSize = central.reduce((n, b) => n + b.length, 0);
    const tail = Buffer.alloc(22);
    tail.writeUInt32LE(0x06054b50, 0);
    tail.writeUInt16LE(count, 8);
    tail.writeUInt16LE(count, 10);
    tail.writeUInt32LE(cdSize, 12);
    tail.writeUInt32LE(offset, 16);
    return Buffer.concat([...central, tail]);
  }
  return { entry, end };
}

module.exports = { zipWriter };
