'use strict';
// Backup e reposição completos (lib/restauro.js), de servidor para servidor: o backup .zip de um servidor reposto
// noutro com «Substituir tudo» fica igual (notas, pastas, espaços, anexos, histórico, lixo, favoritos, partilhas,
// nota cifrada, configuração), a sessão continua aberta, e o que havia vai para .restauro-<data>. «Juntar» não
// substitui nada; um .zip antigo (só notas) só se junta.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, client, enc } = require('../helpers/server');
const { readZip, createZip } = require('../helpers/zip');
const C = require('../../public/js/cifra.js');

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(16)]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const FRASE = 'correta bateria cavalo agrafo';

const doc = (p) => '/api/docs/' + enc(p);
const sendZip = (c, zip) => c.request('POST', '/api/restauro', { body: zip, headers: { 'Content-Type': 'application/zip' } });

// O estado que tem de ficar igual depois de repor
async function snapshot(c) {
  const list = (await c.get('/api/docs')).data;
  const docs = {};
  for (const d of list.docs) {
    const r = (await c.get(doc(d.path))).data;
    docs[d.path] = { content: r.content, fav: d.fav, cifrada: Boolean(d.cifrada), updated: Math.floor(d.updated) };
  }
  const versions = {};
  for (const p of Object.keys(docs)) versions[p] = (await c.get(doc(p) + '/historico')).data.map((v) => v.id);
  const trash = (await c.get('/api/lixo')).data.items.map((i) => ({ trash: i.trash, path: i.path, kind: i.kind }));
  const shares = (await c.get('/api/partilhas')).data.map((s) => ({ id: s.id, path: s.path }));
  const spaces = (await c.get('/api/espacos')).data.espacos.map((s) => ({ id: s.id, pasta: s.pasta, nome: s.nome, cor: s.cor }));
  const config = (await c.get('/api/config')).data;
  return { docs, folders: list.folders, versions, trash, shares, spaces, config };
}

test('backup completo e reposição noutro servidor', async (t) => {
  const a = await startServer();
  const b = await startServer();
  t.after(async () => { await a.stop(); await b.stop(); });
  const ca = client(a.url);
  const cb = client(b.url);
  await ca.login();
  await cb.login();

  // Servidor A: dois espaços, subpastas, histórico, favorito, partilha, lixo, imagem, PDF, nota cifrada, configuração
  assert.equal((await ca.post('/api/espacos', { nome: 'Trabalho', cor: 'ambar' })).status, 201);
  const img = (await ca.request('POST', '/api/media', { body: PNG, headers: { 'Content-Type': 'image/png' } })).data;
  const pdf = (await ca.request('POST', '/api/media', { body: PDF, headers: { 'Content-Type': 'application/pdf' } })).data;
  assert.equal((await ca.post('/api/docs', { path: 'Casa/Obras/Plano', content: `# Plano\n\n![foto](${img.url})\n\n![PDF](${pdf.url})\n` })).status, 201);
  assert.equal((await ca.post('/api/docs', { path: 'Trabalho/Projetos/Relatório', content: '# Relatório v1' })).status, 201);
  let d = (await ca.get(doc('Trabalho/Projetos/Relatório'))).data;
  assert.equal((await ca.put(doc('Trabalho/Projetos/Relatório'), { content: '# Relatório v2', baseUpdated: d.updated, guardarVersao: true })).status, 200);
  d = (await ca.get(doc('Trabalho/Projetos/Relatório'))).data;
  assert.equal((await ca.put(doc('Trabalho/Projetos/Relatório'), { content: '# Relatório v3', baseUpdated: d.updated, guardarVersao: true })).status, 200);
  assert.equal((await ca.post(doc('Trabalho/Projetos/Relatório') + '/favorito', { on: true })).status, 200);
  const share = (await ca.post(doc('Casa/Obras/Plano') + '/partilhas', { dias: 0 })).data;
  assert.equal((await ca.post('/api/docs', { path: 'Trabalho/Apagada', content: 'vai para o lixo' })).status, 201);
  assert.equal((await ca.del(doc('Trabalho/Apagada'))).status, 200);
  assert.equal((await ca.post('/api/pastas', { path: 'Trabalho/Vazia' })).status, 201);
  assert.equal((await ca.post('/api/docs', { path: 'Cofre', content: 'rascunho' })).status, 201);
  const cifrado = (await C.encrypt('segredo', FRASE, { path: 'Cofre', counter: 1 })).file;
  assert.equal((await ca.put(doc('Cofre'), { content: cifrado, baseUpdated: (await ca.get(doc('Cofre'))).data.updated, cifra: 'cifrar' })).status, 200);
  assert.equal((await ca.put('/api/config', { diario: 'Jornal', imagens: 'nunca' })).status, 200);
  const before = await snapshot(ca);
  assert.ok(before.versions['Trabalho/Projetos/Relatório'].length >= 2);

  const r = await ca.get('/api/backup', { raw: true });
  const zip = Buffer.from(await r.arrayBuffer());
  const files = readZip(zip);

  await t.test('o backup leva o conteúdo e as preferências, e nenhuma credencial', () => {
    const names = Object.keys(files);
    for (const n of ['Casa/Obras/Plano.md', 'Cofre.md', 'Trabalho/Vazia/', '.markton-config.json', '.markton-meta.json', '.markton-partilhas.json', '.lixo/.indice.json', '.markton-backup.json']) {
      assert.ok(names.includes(n), n);
    }
    assert.ok(names.some((n) => n.startsWith('.historico/Trabalho/Projetos/Relatório/')));
    assert.ok(names.some((n) => /^media\/[0-9a-f]{32}\.pdf$/.test(n)));
    assert.ok(!names.some((n) => /^\.markton-(secret|password|seguranca|sessoes|dispositivos|tokens)/.test(n)), names.join(', '));
    const m = JSON.parse(files['.markton-backup.json'].plain);
    assert.equal(m.formato, 'markton-backup');
    assert.equal(m.versao, 2);
    assert.ok(m.app && !Number.isNaN(Date.parse(m.criado)));
    assert.deepEqual(m.espacos, ['Trabalho']);
    assert.equal(C.isEncrypted(files['Cofre.md'].plain.toString()), true);
  });

  await t.test('substituir tudo: fica igual, a sessão continua, e o que havia vai para .restauro-*', async () => {
    assert.equal((await cb.post('/api/docs', { path: 'Local/Antiga', content: 'de antes' })).status, 201);
    const sum = await sendZip(cb, zip);
    assert.equal(sum.status, 200, JSON.stringify(sum.data));
    assert.equal(sum.data.versao, 2);
    assert.equal(sum.data.antigo, false);
    assert.deepEqual(sum.data.espacos, ['Trabalho']);
    assert.equal(sum.data.notas, Object.keys(before.docs).length);
    assert.equal(sum.data.cifradas, 1);
    assert.equal(sum.data.pdfs, 1);
    assert.equal(sum.data.imagens, 1);
    // ainda nada mudou
    assert.equal((await cb.get(doc('Local/Antiga'))).status, 200);
    // sem a confirmação escrita, não substitui
    assert.equal((await cb.post('/api/restauro/' + sum.data.id, { modo: 'substituir' })).status, 400);
    const res = await cb.post('/api/restauro/' + sum.data.id, { modo: 'substituir', confirmado: true });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.match(res.data.copia, /^\.restauro-\d{4}-\d{2}-\d{2}T/);
    // a sessão de antes continua a valer
    const after = await snapshot(cb);
    assert.deepEqual(after, before);
    assert.equal((await cb.get(doc('Local/Antiga'))).status, 404);
    // o que havia está na cópia, tal como estava
    assert.equal(fs.readFileSync(path.join(b.dataDir, res.data.copia, 'Local', 'Antiga.md'), 'utf8'), 'de antes');
    // as credenciais ficaram no servidor B
    assert.ok(fs.existsSync(path.join(b.dataDir, '.markton-secret')));
    // anexos, partilha pública e nota cifrada
    assert.deepEqual(Buffer.from(await (await cb.get(img.url, { raw: true })).arrayBuffer()), PNG);
    assert.deepEqual(Buffer.from(await (await cb.get(pdf.url, { raw: true })).arrayBuffer()), PDF);
    const pub = await fetch(b.url + '/api/publico/' + share.id);
    assert.equal(pub.status, 200);
    assert.match((await pub.json()).content, /# Plano/);
    const enc2 = (await cb.get(doc('Cofre'))).data.content;
    assert.equal((await C.decrypt(enc2, FRASE, { path: 'Cofre' })).text, 'segredo');
    // nenhuma pasta temporária nem diário ficaram
    assert.deepEqual(fs.readdirSync(b.dataDir).filter((n) => n.startsWith('.restauro-tmp') || n === '.restauro-diario.json'), []);
  });

  await t.test('juntar: o que já existe fica; uma nota diferente entra com outro nome', async () => {
    let d2 = (await cb.get(doc('Casa/Obras/Plano'))).data;
    assert.equal((await cb.put(doc('Casa/Obras/Plano'), { content: 'mudado em B', baseUpdated: d2.updated })).status, 200);
    const sum = await sendZip(cb, zip);
    const res = await cb.post('/api/restauro/' + sum.data.id, { modo: 'juntar' });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.notas, 1);
    assert.equal(res.data.renomeadas, 1);
    assert.equal(res.data.iguais, Object.keys(before.docs).length - 1);
    assert.equal((await cb.get(doc('Casa/Obras/Plano'))).data.content, 'mudado em B');
    assert.equal((await cb.get(doc('Casa/Obras/Plano (2)'))).data.content, before.docs['Casa/Obras/Plano'].content);
    // outra vez: nada de novo (a cópia com outro nome também já existe)
    const again = await cb.post('/api/restauro/' + (await sendZip(cb, zip)).data.id, { modo: 'juntar' });
    assert.equal(again.data.renomeadas, 1);
    assert.equal((await cb.get(doc('Casa/Obras/Plano (3)'))).status, 200);
    d2 = (await cb.get('/api/docs')).data;
    assert.equal(d2.docs.filter((x) => x.path.startsWith('Casa/Obras/Plano')).length, 3);
  });

  await t.test('um .zip antigo, só com notas, só se junta', async () => {
    const old = createZip([{ name: 'Antigas/Uma.md', data: Buffer.from('# Uma') }, { name: '.markton-secret', data: Buffer.from('x') }, { name: 'media/' + img.file, data: PNG, stored: true }]);
    const sum = await sendZip(cb, old);
    assert.equal(sum.status, 200, JSON.stringify(sum.data));
    assert.equal(sum.data.antigo, true);
    assert.equal(sum.data.ignorados, 1);
    assert.equal((await cb.post('/api/restauro/' + sum.data.id, { modo: 'substituir', confirmado: true })).status, 400);
    const sum2 = await sendZip(cb, old);
    const res = await cb.post('/api/restauro/' + sum2.data.id, { modo: 'juntar' });
    assert.equal(res.status, 200);
    assert.equal((await cb.get(doc('Antigas/Uma'))).data.content, '# Uma');
  });

  await t.test('recusa um .zip com caminhos inseguros sem mexer em nada', async () => {
    const bad = createZip([{ name: 'ok.md', data: Buffer.from('x') }, { name: '../fora.md', data: Buffer.from('x') }]);
    const r2 = await sendZip(cb, bad);
    assert.equal(r2.status, 400);
    assert.match(r2.data.error, /fora\.md/);
    assert.ok(!fs.existsSync(path.join(path.dirname(b.dataDir), 'fora.md')));
    assert.equal((await cb.request('POST', '/api/restauro', { body: Buffer.from('x'), headers: { 'Content-Type': 'text/plain' } })).status, 415);
  });
});
