'use strict';
// Repor um backup .zip (lib/restauro.js e lib/unzip.js): os .zip maus são recusados antes de se escrever o que quer
// que seja; o que é interno ou escondido nunca entra; os limites contam os bytes reais; a troca é atómica (uma falha
// a meio, ou o processo morto a meio, deixa tudo como estava).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { createStore } = require('../../lib/store');
const { createRestore } = require('../../lib/restauro');
const { safeName } = require('../../lib/unzip');
const { createZip, rawZip } = require('../helpers/zip');

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(16)]);
const nunca = () => new Promise(() => {});

function setup(t, { limits, faults } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markton-restauro-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createStore(dir);
  const restore = createRestore({ dataDir: dir, store, limits, faults });
  const prepare = (buf) => restore.prepare(Readable.from([buf]));
  return { dir, store, restore, prepare };
}
// Tudo o que está na pasta de dados: { caminho: conteúdo } (as pastas acabam em "/")
function tree(dir, prefix = '', out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix + e.name;
    if (e.isDirectory()) { out[rel + '/'] = ''; tree(path.join(dir, e.name), rel + '/', out); } else out[rel] = fs.readFileSync(path.join(dir, e.name), 'utf8');
  }
  return out;
}
const manifest = (extra = {}) => ({ name: '.markton-backup.json', data: Buffer.from(JSON.stringify({ formato: 'markton-backup', versao: 2, app: '9.9.9', criado: '2026-12-01T10:00:00.000Z', ...extra })) });
const md = (name, text = '# ' + name) => ({ name, data: Buffer.from(text) });
// A chave e os parâmetros do erro (a mensagem é a da língua de quem pede)
async function rejects(promise, chave, status = 400) {
  await assert.rejects(promise, (e) => { assert.equal(e.chave, chave, e.message); assert.equal(e.status, status); return true; });
}
const temps = (dir) => fs.readdirSync(dir).filter((n) => n.startsWith('.restauro'));

test('nomes seguros: nada de .., caminhos absolutos, letras de unidade ou barras invertidas', () => {
  for (const bad of ['../x.md', 'a/../../x.md', '..', '/etc/passwd', '/x.md', 'C:\\x.md', 'C:/x.md', 'c:x.md', 'a\\..\\x.md', 'a\\b.md', 'a//b.md', './a.md', 'a/./b.md', 'a\u0000b.md', '']) {
    assert.equal(safeName(bad), null, JSON.stringify(bad));
  }
  assert.deepEqual(safeName('Pasta/Nota.md'), { segs: ['Pasta', 'Nota.md'], dir: false });
  assert.deepEqual(safeName('Pasta/'), { segs: ['Pasta'], dir: true });
});

test('zip slip: o .zip é recusado inteiro e nada é escrito', async (t) => {
  const { dir, prepare } = setup(t);
  for (const name of ['../fora.md', 'a/../../fora.md', '/fora.md', 'C:\\fora.md', 'C:/fora.md', 'a\\..\\..\\fora.md']) {
    await rejects(prepare(rawZip([md('ok.md'), md(name)])), 'erro.zip.caminho');
  }
  assert.ok(!fs.existsSync(path.join(path.dirname(dir), 'fora.md')));
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('ligações simbólicas e outros tipos que não são ficheiros: recusados', async (t) => {
  const { dir, prepare } = setup(t);
  await rejects(prepare(rawZip([md('ok.md'), { name: 'atalho.md', data: Buffer.from('/etc/passwd'), mode: 0o120777, method: 0 }])), 'erro.zip.ligacao');
  await rejects(prepare(rawZip([{ name: 'fifo.md', data: Buffer.alloc(0), mode: 0o010644, method: 0 }])), 'erro.zip.tipo');
  // (um ficheiro normal feito em Unix passa)
  const ok = await prepare(rawZip([{ name: 'normal.md', data: Buffer.from('x'), mode: 0o100644 }]));
  assert.equal(ok.notas, 1);
  assert.deepEqual(temps(dir).length, 1);
});

test('métodos de compressão não suportados e .zip cifrados: recusados', async (t) => {
  const { prepare } = setup(t);
  for (const method of [1, 6, 9, 12, 14, 93, 95]) await rejects(prepare(rawZip([{ name: 'a.md', data: Buffer.from('x'), method }])), 'erro.zip.metodo');
  await rejects(prepare(rawZip([{ name: 'a.md', data: Buffer.from('x'), flags: 1 }])), 'erro.zip.cifrado');
  await rejects(prepare(rawZip([{ name: 'a.md', data: Buffer.from('x'), method: 99 }])), 'erro.zip.cifrado');
  await rejects(prepare(Buffer.from('isto não é um zip')), 'erro.zip.invalido');
});

test('limite de ficheiros: recusado antes de descomprimir', async (t) => {
  const { dir, prepare } = setup(t, { limits: { maxFiles: 3 } });
  await rejects(prepare(createZip([md('a.md'), md('b.md'), md('c.md'), md('d.md')].map((e) => ({ ...e, mtime: new Date() })))), 'erro.zip.demasiadosFicheiros');
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal((await prepare(createZip([md('a.md'), md('b.md'), md('c.md')]))).notas, 3);
});

test('limite de bytes: conta os bytes reais, mesmo com tamanhos declarados falsos (zip bomb)', async (t) => {
  const { dir, prepare } = setup(t, { limits: { maxBytes: 1024 * 1024 } });
  const big = Buffer.alloc(8 * 1024 * 1024, 0x61); // 8 MB que comprimem em poucos KB
  // declara 10 bytes: a soma declarada passa no limite, mas a descompressão para quando passa de 1 MB
  const bomb = rawZip([{ name: 'bomba.md', data: big, usize: 10 }]);
  assert.ok(bomb.length < 64 * 1024);
  await rejects(prepare(bomb), 'erro.zip.grandeDemais', 413);
  // várias entradas, cada uma abaixo do limite, e o total por cima (aqui recusado logo pela soma declarada)
  const parts = [0, 1, 2].map((i) => ({ name: `n${i}.md`, data: Buffer.alloc(400 * 1024, 0x62) }));
  const many = rawZip(parts);
  await rejects(prepare(many), 'erro.zip.grandeDemais', 413);
  // o tamanho declarado honesto e grande demais: recusado logo
  await rejects(prepare(rawZip([{ name: 'grande.md', data: big }])), 'erro.zip.grandeDemais', 413);
  // um tamanho declarado falso dentro do limite também não entra (o .zip está adulterado)
  await rejects(prepare(rawZip([{ name: 'mente.md', data: Buffer.alloc(1000, 0x63), usize: 10 }])), 'erro.zip.corrompido');
  await rejects(prepare(rawZip([{ name: 'crc.md', data: Buffer.from('abc'), crc: 1 }])), 'erro.zip.corrompido');
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('ficheiros escondidos e internos: nunca entram', async (t) => {
  const { dir, store, prepare, restore } = setup(t);
  fs.writeFileSync(path.join(dir, '.markton-secret'), 'segredo de B');
  fs.writeFileSync(path.join(dir, '.markton-tokens.json'), '{"tokens":[]}');
  const hidden = ['.markton-secret', '.markton-password.json', '.markton-seguranca.json', '.markton-sessoes.json', '.markton-dispositivos.json', '.markton-tokens.json', '.folha-secret', '.historico/ok/1.md', '.lixo/x.md', '.git/config', 'Pasta/.oculta.md'];
  // .zip antigo (sem manifesto): todos ignorados
  const old = await prepare(createZip([md('ok.md'), ...hidden.map((n) => ({ name: n, data: Buffer.from('INTRUSO') }))]));
  assert.equal(old.antigo, true);
  assert.equal(old.notas, 1);
  assert.equal(old.ignorados, hidden.length);
  await restore.apply(old.id, 'juntar');
  // backup do Markton: as credenciais são ignoradas, e «Substituir tudo» não lhes toca
  const v2 = await prepare(createZip([manifest(), md('ok2.md'), ...hidden.slice(0, 7).map((n) => ({ name: n, data: Buffer.from('INTRUSO') }))]));
  assert.equal(v2.ignorados, 7);
  await restore.apply(v2.id, 'substituir');
  assert.equal(fs.readFileSync(path.join(dir, '.markton-secret'), 'utf8'), 'segredo de B');
  assert.equal(fs.readFileSync(path.join(dir, '.markton-tokens.json'), 'utf8'), '{"tokens":[]}');
  for (const n of ['.markton-password.json', '.markton-seguranca.json', '.markton-sessoes.json', '.markton-dispositivos.json', '.folha-secret', '.git']) assert.ok(!fs.existsSync(path.join(dir, n)), n);
  assert.deepEqual((await store.list()).docs.map((d) => d.path), ['ok2']);
});

test('JSON inválido e formato errado: recusados antes de escrever', async (t) => {
  const { dir, prepare } = setup(t);
  const cases = [
    [[{ name: '.markton-backup.json', data: Buffer.from('{oops') }, md('a.md')], 'erro.restauro.json'],
    [[manifest(), { name: '.markton-config.json', data: Buffer.from('{"espacos": [') }], 'erro.restauro.json'],
    [[manifest(), { name: '.markton-meta.json', data: Buffer.from('nada') }], 'erro.restauro.json'],
    [[manifest({ formato: 'outra-app' })], 'erro.restauro.formato'],
    [[manifest({ versao: 'dois' })], 'erro.restauro.formato'],
    [[manifest({ datas: { 'a.md': 'ontem' } })], 'erro.restauro.formato'],
    [[manifest({ versao: 3, app: '99.0.0' })], 'erro.restauro.versaoNova'],
    [[manifest(), { name: '.markton-config.json', data: Buffer.from('[]') }], 'erro.restauro.formato'],
    [[manifest(), { name: '.markton-config.json', data: Buffer.from('{"espacos":["a/b"]}') }], 'erro.restauro.espaco'],
    [[manifest(), { name: '.markton-config.json', data: Buffer.from('{"espacos":[".oculto"]}') }], 'erro.restauro.espaco'],
    [[manifest(), { name: '.markton-config.json', data: Buffer.from('{"espacos":["Ok"],"espacosInfo":{"../x":{}}}') }], 'erro.restauro.espaco'],
    [[manifest(), { name: '.markton-config.json', data: Buffer.from('{"diario":42}') }], 'erro.restauro.formato'],
    [[manifest(), { name: '.markton-meta.json', data: Buffer.from('{"favoritos":"tudo"}') }], 'erro.restauro.formato'],
    [[manifest(), { name: '.markton-meta.json', data: Buffer.from('{"favoritos":["../fora"]}') }], 'erro.restauro.formato'],
    [[manifest(), { name: '.markton-partilhas.json', data: Buffer.from('{"curto":{"path":"a","created":1}}') }], 'erro.restauro.formato'],
    [[manifest(), { name: '.markton-partilhas.json', data: Buffer.from(JSON.stringify({ ['a'.repeat(32)]: { path: '../a', created: 1 } })) }], 'erro.restauro.formato'],
    [[manifest(), { name: '.lixo/.indice.json', data: Buffer.from('{"x.md":{"path":"x","kind":"outro","deleted":1}}') }], 'erro.restauro.formato'],
    [[manifest(), md('A/B/C/D/E/funda.md')], 'erro.restauro.caminho'],
    [[manifest(), md('Pasta/ nome com espaço .md')], 'erro.restauro.caminho'],
    [[manifest(), { name: '.historico/a/versao.md', data: Buffer.from('x') }], 'erro.restauro.caminho'],
    [[manifest(), { name: '.lixo/.escondido/x.md', data: Buffer.from('x') }], 'erro.restauro.caminho']
  ];
  for (const [entries, chave] of cases) await rejects(prepare(createZip(entries)), chave);
  assert.deepEqual(fs.readdirSync(dir), []);
});

// Um servidor com conteúdo, e um backup de outro estado
async function withContent(t, opts) {
  const s = setup(t, opts);
  await s.store.create('Casa/Plano', '# Plano de antes');
  await s.store.create('Solta', 'antes');
  await s.store.setFavorite('Solta', true);
  await s.store.saveMedia(PNG);
  await s.store.create('Vai/Lixo', 'lixo');
  await s.store.remove('Vai/Lixo');
  return s;
}
const backupV2 = () => createZip([
  { name: 'Novo/', data: Buffer.alloc(0) },
  md('Novo/Uma.md'), md('Novo/Duas.md'), md('Casa/Plano.md', '# Plano do backup'), md('Três.md'),
  { name: 'media/' + 'a'.repeat(32) + '.png', data: PNG, stored: true },
  { name: '.historico/Novo/Uma/1700000000000.md', data: Buffer.from('# Uma antiga') },
  { name: '.markton-config.json', data: Buffer.from('{"espacos":["Novo"],"espacosInfo":{"Novo":{"cor":"ambar"}},"diario":"Jornal"}') },
  { name: '.markton-meta.json', data: Buffer.from('{"favoritos":["Novo/Uma"]}') },
  manifest()
]);

for (const modo of ['substituir', 'juntar']) {
  test(`${modo}: uma falha a meio desfaz tudo (nada muda)`, async (t) => {
    let falhar = -1;
    let passos = 0;
    const s = await withContent(t, { faults: { step: async (i) => { passos = Math.max(passos, i + 1); if (i === falhar) throw Object.assign(new Error('disco cheio (simulado)'), { code: 'ENOSPC' }); } } });
    const before = tree(s.dir);
    // primeiro, conta os passos (num ensaio que falha no fim)
    falhar = 1000000;
    const sum0 = await s.prepare(backupV2());
    const plan = JSON.parse(fs.readFileSync(path.join(s.dir, '.restauro-tmp-' + sum0.id, 'plano.json'), 'utf8'));
    assert.ok(plan.notas.length);
    await s.restore.cancel(sum0.id);
    for (const at of [0, 1, 2, 3, 5, 8]) {
      falhar = at;
      const sum = await s.prepare(backupV2());
      await assert.rejects(s.restore.apply(sum.id, modo), /disco cheio/);
      assert.deepEqual(tree(s.dir), before, `${modo}, falha no passo ${at}`);
    }
    // e sem falhas, repõe
    falhar = -1;
    const sum = await s.prepare(backupV2());
    const r = await s.restore.apply(sum.id, modo);
    assert.ok(passos > 8, String(passos));
    if (modo === 'substituir') {
      assert.deepEqual((await s.store.list()).docs.map((d) => d.path).sort(), ['Casa/Plano', 'Novo/Duas', 'Novo/Uma', 'Três']);
      assert.equal((await s.store.read('Casa/Plano')).content, '# Plano do backup');
      assert.equal((await s.store.getConfig()).diario, 'Jornal');
      assert.deepEqual(await s.store.spaces(), ['Novo']);
      assert.deepEqual((await s.store.trashList()).length, 0);
      assert.equal(fs.readFileSync(path.join(s.dir, r.copia, 'Casa', 'Plano.md'), 'utf8'), '# Plano de antes');
      assert.ok(fs.existsSync(path.join(s.dir, r.copia, '.lixo')));
    } else {
      assert.deepEqual((await s.store.list()).docs.map((d) => d.path).sort(), ['Casa/Plano', 'Casa/Plano (2)', 'Novo/Duas', 'Novo/Uma', 'Solta', 'Três']);
      assert.equal((await s.store.read('Casa/Plano')).content, '# Plano de antes');
      assert.equal((await s.store.getConfig()).diario, 'Diário'); // («juntar» não muda a configuração)
      assert.deepEqual(await s.store.spaces(), ['Novo']);
      assert.equal((await s.store.versions('Novo/Uma')).length, 1);
      assert.equal(r.renomeadas, 1);
      assert.equal((await s.store.trashList()).length, 1);
    }
    assert.deepEqual(temps(s.dir).filter((n) => n.startsWith('.restauro-tmp') || n === '.restauro-diario.json'), []);
  });
}

test('o processo morre a meio: o arranque seguinte desfaz tudo', async (t) => {
  let parado;
  const parou = new Promise((r) => { parado = r; });
  const s = await withContent(t, { faults: { step: async (i) => { if (i === 4) { parado(); await nunca(); } } } });
  const before = tree(s.dir);
  const sum = await s.prepare(backupV2());
  s.restore.apply(sum.id, 'substituir').catch(() => {});
  await parou;
  assert.ok(fs.existsSync(path.join(s.dir, '.restauro-diario.json')));
  assert.notDeepEqual(tree(s.dir), before);
  // «arranque»: outro processo com a mesma pasta
  const store2 = createStore(s.dir);
  const r = await createRestore({ dataDir: s.dir, store: store2 }).recover();
  assert.equal(r.desfeito, true);
  assert.equal(r.apagadas, 1);
  assert.deepEqual(tree(s.dir), before);
});

test('um diário adulterado (caminhos para fora) não é seguido', async (t) => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.dir, '.restauro-diario.json'), JSON.stringify({ ops: [{ mv: ['a', '../../fora'] }] }));
  const r = await s.restore.recover();
  assert.equal(r.ignorado, true);
  assert.ok(fs.existsSync(path.join(s.dir, '.restauro-diario.json')));
});

test('um .zip antigo (só notas): só «Juntar», com os nomes limpos e o nome novo nas colisões', async (t) => {
  const s = setup(t);
  await s.store.create('Pasta/Nota', 'já cá estava');
  const old = createZip([
    md('Pasta/Nota.md', 'outra versão'), md('Pasta/Igual.md', 'igual'), md('Sub/Texto.txt', 'texto'), md('A/B/C/D/E/F/Funda.md', 'funda'),
    { name: 'media/' + 'b'.repeat(32) + '.png', data: PNG, stored: true },
    { name: 'media/' + 'c'.repeat(32) + '.png', data: Buffer.from('não é png nenhum') },
    md('imagem.jpg', 'x')
  ]);
  const sum = await s.prepare(old);
  assert.equal(sum.antigo, true);
  assert.equal(sum.notas, 4);
  assert.equal(sum.imagens, 1);
  assert.equal(sum.ignorados, 2);
  await rejects(s.restore.apply(sum.id, 'substituir'), 'erro.restauro.antigoSoJuntar');
  const sum2 = await s.prepare(old);
  const r = await s.restore.apply(sum2.id, 'juntar');
  assert.equal(r.notas, 4);
  assert.equal(r.renomeadas, 1);
  assert.equal((await s.store.read('Pasta/Nota')).content, 'já cá estava');
  assert.equal((await s.store.read('Pasta/Nota (2)')).content, 'outra versão');
  assert.equal((await s.store.read('Sub/Texto')).content, 'texto');
  assert.equal((await s.store.read('A/B/C/D - E - F/Funda')).content, 'funda');
  assert.ok(s.store.mediaFile('b'.repeat(32) + '.png'));
  assert.ok(fs.existsSync(path.join(s.dir, '.media', 'b'.repeat(32) + '.png')));
  assert.ok(!fs.existsSync(path.join(s.dir, '.media', 'c'.repeat(32) + '.png')));
  // juntar outra vez: nada é substituído, só entram cópias com outro nome
  const r2 = await s.restore.apply((await s.prepare(old)).id, 'juntar');
  assert.equal(r2.iguais, 3);
  assert.equal(r2.renomeadas, 1);
  assert.equal((await s.store.read('Pasta/Nota (3)')).content, 'outra versão');
});

test('um backup preparado expira, e só há um de cada vez', async (t) => {
  const s = setup(t);
  const a = await s.prepare(createZip([md('a.md')]));
  const b = await s.prepare(createZip([md('b.md')]));
  await rejects(s.restore.apply(a.id, 'juntar'), 'erro.restauro.expirou', 410);
  await rejects(s.restore.apply('../../x', 'juntar'), 'erro.restauro.expirou', 404);
  assert.equal((await s.restore.apply(b.id, 'juntar')).notas, 1);
});

test('«Juntar» não escreve através de uma pasta que é uma ligação simbólica para fora dos dados', async (t) => {
  const s = setup(t);
  const fora = fs.mkdtempSync(path.join(os.tmpdir(), 'markton-fora-'));
  t.after(() => fs.rmSync(fora, { recursive: true, force: true }));
  fs.symlinkSync(fora, path.join(s.dir, 'Casa'), process.platform === 'win32' ? 'junction' : 'dir');
  const sum = await s.prepare(createZip([md('Casa/Plano.md', 'intruso'), md('Outra.md')]));
  await rejects(s.restore.apply(sum.id, 'juntar'), 'erro.caminhoSimbolico');
  assert.deepEqual(fs.readdirSync(fora), []);
  assert.ok(!fs.existsSync(path.join(s.dir, 'Outra.md')));
});

// A data de cada nota (o «updated» da app, Math.floor(mtimeMs)) volta ao milissegundo certo, para qualquer
// milissegundo. Escrita em segundos com vírgula, uma data como 1796903760244 ficava às vezes 1796903760243
// (o double fica um pouco abaixo e o sistema de ficheiros guarda frações de milissegundo): assim falhou o
// restauro.spec.js:69 na CI, com duas notas um milissegundo mais antigas depois de «Substituir tudo».
test('as datas das notas voltam ao milissegundo certo (frações de milissegundo do sistema de ficheiros)', async (t) => {
  const s = setup(t);
  const datas = {};
  for (let i = 0; i < 300; i++) datas[`n${i}.md`] = 1796903760000 + i * 37 + (i % 10);
  datas['exata.md'] = 1796903760244; // (a da falha da CI)
  const sum = await s.prepare(createZip([manifest({ datas }), ...Object.keys(datas).map((n) => md(n))]));
  await s.restore.apply(sum.id, 'substituir');
  const errados = Object.entries(datas).filter(([n, ms]) => Math.floor(fs.statSync(path.join(s.dir, n)).mtimeMs) !== ms);
  assert.deepEqual(errados.map(([n, ms]) => `${n}: ${ms} → ${Math.floor(fs.statSync(path.join(s.dir, n)).mtimeMs)}`), []);
});
