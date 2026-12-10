'use strict';
// Defesas do servidor que se provam sem o arrancar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../../lib/store');
const { createRate } = require('../../lib/limiter');
const { zipWriter } = require('../../lib/zip');
const { readZip } = require('../helpers/zip');

function fresh(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-revisao-'));
  const data = path.join(root, 'data');
  fs.mkdirSync(data);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, data, store: createStore(data) };
}
function trySymlink(t, target, link, type) {
  try { fs.symlinkSync(target, link, type); return true; } catch (e) { t.skip('sem permissão para criar ligações simbólicas aqui: ' + e.code); return false; }
}

test('ligações simbólicas dentro dos dados não são seguidas (ler, gravar, criar)', async (t) => {
  const { root, data, store } = fresh(t);
  const outside = path.join(root, 'fora.txt');
  fs.writeFileSync(outside, 'SEGREDO FORA DE /data');
  // o ataque: Atalho.md -> um ficheiro fora dos dados
  if (!trySymlink(t, outside, path.join(data, 'Atalho.md'), 'file')) return;
  assert.deepEqual((await store.list()).docs.map((d) => d.path), []);
  await assert.rejects(store.read('Atalho'), (e) => e.status === 400);
  await assert.rejects(store.write('Atalho', 'escrito pela app'), (e) => e.status === 400);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'SEGREDO FORA DE /data');
  // uma pasta ligada para fora dos dados: criar ou gravar lá dentro é recusado
  const outDir = path.join(root, 'pasta-fora');
  fs.mkdirSync(outDir);
  if (!trySymlink(t, outDir, path.join(data, 'Pasta'), 'junction')) return;
  await assert.rejects(store.create('Pasta/x', 'escrito fora'), (e) => e.status === 400);
  await assert.rejects(store.write('Pasta/x', 'escrito fora'), (e) => e.status === 400);
  await assert.rejects(store.createFolder('Pasta/Sub'), (e) => e.status === 400);
  await store.create('Normal', 'nota');
  await assert.rejects(store.rename('Normal', 'Pasta/Normal'), (e) => e.status === 400);
  assert.deepEqual(fs.readdirSync(outDir), [], 'nada foi escrito fora dos dados');
  // as notas normais continuam a funcionar, também em pastas normais
  await store.create('Real/Nota', 'ok');
  assert.equal((await store.read('Real/Nota')).content, 'ok');
});

test('a cache das notas não cresce sem fim (texto e texto dobrado da pesquisa)', async (t) => {
  const { store } = fresh(t);
  const big = ('palavra ' + 'x'.repeat(60) + '\n').repeat(Math.floor(4.9 * 1024 * 1024 / 69));
  for (let i = 0; i < 14; i++) await store.create('Grande/n' + i, big + i); // ~69 MB, mais do que a cache
  await store.create('Pequena', 'Uma Ação com acentos');
  const t0 = Date.now();
  await store.list();
  assert.deepEqual(await store.search('zzzz', { space: '' }), []);
  assert.ok(Date.now() - t0 < 15000, `lista e pesquisa: ${Date.now() - t0} ms (eram 36 s com 12 notas)`);
  assert.ok(store.cacheSize() <= 64 * 1024 * 1024, `cache com ${store.cacheSize()} caracteres`);
  // a pesquisa continua a encontrar (também em notas cujo texto saiu da cache) e o excerto vem do sítio certo
  const r = await store.search('acao', { space: '' });
  assert.equal(r[0].path, 'Pequena');
  assert.match(r[0].snippet, /Ação/);
  assert.equal((await store.search('palavra', { space: '' })).length, 14);
  // um carácter que muda de tamanho ao dobrar não desalinha o excerto
  await store.create('Acentos', '́'.repeat(10) + ' início ' + 'y'.repeat(200) + ' alvo final');
  assert.match((await store.search('alvo', { space: '' }))[0].snippet, /alvo final/);
});

test('backup: as entradas são lidas uma de cada vez (um anexo só é lido quando chega a sua vez)', async (t) => {
  const { data, store } = fresh(t);
  await store.create('Nota', '# Olá');
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64)]);
  const a = await store.saveMedia(png);
  const b = await store.saveMedia(png);
  const it = store.backupEntries();
  const names = [];
  for await (const e of it) {
    names.push(e.name);
    // apagar um anexo depois de começar: se tudo tivesse sido lido à partida, ainda viria no backup
    if (e.name.startsWith('media/')) for (const f of [a.file, b.file]) if (!e.name.endsWith(f)) fs.rmSync(path.join(data, '.media', f), { force: true });
  }
  assert.equal(names.filter((n) => n.startsWith('media/')).length, 1);
  assert.ok(names.includes('Nota.md'));
  assert.ok(names.every((n) => n === 'Nota.md' || /^media\/[a-f0-9]{32}\.png$/.test(n) || n === '.markton-backup.json'), names.join(', '));
  assert.equal(names[names.length - 1], '.markton-backup.json'); // (o manifesto no fim)
  // o ZIP em fluxo (uma entrada de cada vez) lê-se de volta
  const entries = [{ name: 'a.md', data: Buffer.from('a'.repeat(1000)), mtime: new Date(2026, 0, 1) }, { name: 'b.png', data: png, stored: true, mtime: new Date(2026, 0, 1) }];
  const z = zipWriter();
  const streamed = Buffer.concat([...entries.map((e) => z.entry(e)), z.end()]);
  assert.deepEqual(Object.keys(readZip(streamed)), ['a.md', 'b.png']);
});

test('o limite por minuto conta lotes e bytes, e um pedido que não cabe não conta nada', () => {
  let now = 0;
  const r = createRate({ max: 10, window: 60000, now: () => now });
  assert.equal(r.take('t', 10), 0);
  assert.ok(r.take('t') > 0);
  now = 60000;
  assert.ok(r.take('t', 11) > 0, 'maior do que o limite: recusado');
  assert.equal(r.take('t', 4), 0, 'e não contou');
  assert.equal(r.take('t', 6), 0);
  assert.ok(r.take('t', 1) > 0);
});
