'use strict';
// Repor a partir do repositório git de backup (lib/restauro-git.js), de servidor para servidor, por um servidor git de
// teste em http://127.0.0.1 que pede o token: o backup git do servidor A leva o mesmo que o .zip, e reposto no servidor
// B («Substituir tudo», com o URL e o token escritos na app) fica tudo igual. O token escrito não aparece em nenhuma
// resposta, erro ou registo; os URL perigosos são recusados; a pasta temporária apaga-se também quando o clone falha.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { startServer, client, enc } = require('../helpers/server');
const { startGitServer } = require('../helpers/git-http');
const C = require('../../public/js/cifra.js');

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(16)]);
const FRASE = 'correta bateria cavalo agrafo';
const TOKEN = 'ghp_tokenDoRepositorioDeBackup9876543210';
const doc = (p) => '/api/docs/' + enc(p);
const temps = (dir) => fs.readdirSync(dir).filter((n) => n.startsWith('.restauro-tmp-'));

async function snapshot(c) {
  const list = (await c.get('/api/docs')).data;
  const docs = {};
  for (const d of list.docs) docs[d.path] = { content: (await c.get(doc(d.path))).data.content, fav: d.fav, cifrada: Boolean(d.cifrada), updated: Math.floor(d.updated) };
  const versions = {};
  for (const p of Object.keys(docs)) versions[p] = (await c.get(doc(p) + '/historico')).data.map((v) => v.id);
  return {
    docs, folders: list.folders, versions,
    trash: (await c.get('/api/lixo')).data.items.map((i) => ({ trash: i.trash, path: i.path, kind: i.kind })),
    shares: (await c.get('/api/partilhas')).data.map((s) => ({ id: s.id, path: s.path })),
    spaces: (await c.get('/api/espacos')).data.espacos.map((s) => ({ id: s.id, pasta: s.pasta, nome: s.nome, cor: s.cor })),
    config: (await c.get('/api/config')).data
  };
}

test('backup git de um servidor reposto noutro a partir do repositório', async (t) => {
  const git = await startGitServer({ token: TOKEN });
  const url = git.create('backup');
  // A e B com BACKUP_GIT_ALLOW_PRIVATE (o servidor git de teste está em 127.0.0.1); C sem a opção, com o mesmo
  // repositório no ambiente (e BACKUP_GIT_HTTP, para ser a rede interna a recusar); vazio: sem a opção e sem repositório
  const a = await startServer({ env: { BACKUP_GIT_URL: url, BACKUP_GIT_TOKEN: TOKEN, BACKUP_GIT_ALLOW_PRIVATE: 'true' } });
  const b = await startServer({ env: { BACKUP_GIT_ALLOW_PRIVATE: 'true' } });
  const c3 = await startServer({ env: { BACKUP_GIT_URL: url, BACKUP_GIT_TOKEN: TOKEN, BACKUP_GIT_HTTP: 'true' } });
  const vazio = await startServer();
  t.after(async () => { await a.stop(); await b.stop(); await c3.stop(); await vazio.stop(); await git.stop(); });
  const ca = client(a.url);
  const cb = client(b.url);
  const cc = client(c3.url);
  const cd = client(vazio.url);
  for (const c of [ca, cb, cc, cd]) await c.login();
  const responses = [];
  const keep = (r) => { responses.push(JSON.stringify(r.data)); return r; };

  // Servidor A: espaço, subpastas, histórico, favorito, partilha, lixo, imagem, pasta vazia, nota cifrada, configuração
  assert.equal((await ca.post('/api/espacos', { nome: 'Trabalho', cor: 'ambar' })).status, 201);
  const img = (await ca.request('POST', '/api/media', { body: PNG, headers: { 'Content-Type': 'image/png' } })).data;
  assert.equal((await ca.post('/api/docs', { path: 'Casa/Obras/Plano', content: `# Plano\n\n![foto](${img.url})\n` })).status, 201);
  assert.equal((await ca.post('/api/docs', { path: 'Trabalho/Relatório', content: '# v1' })).status, 201);
  const d = (await ca.get(doc('Trabalho/Relatório'))).data;
  assert.equal((await ca.put(doc('Trabalho/Relatório'), { content: '# v2', baseUpdated: d.updated, guardarVersao: true })).status, 200);
  assert.equal((await ca.post(doc('Trabalho/Relatório') + '/favorito', { on: true })).status, 200);
  const share = (await ca.post(doc('Casa/Obras/Plano') + '/partilhas', { dias: 0 })).data;
  assert.equal((await ca.post('/api/docs', { path: 'Trabalho/Apagada', content: 'lixo' })).status, 201);
  assert.equal((await ca.del(doc('Trabalho/Apagada'))).status, 200);
  assert.equal((await ca.post('/api/pastas', { path: 'Trabalho/Vazia' })).status, 201);
  assert.equal((await ca.post('/api/docs', { path: 'Cofre', content: 'rascunho' })).status, 201);
  const cifrado = (await C.encrypt('segredo', FRASE, { path: 'Cofre', counter: 1 })).file;
  assert.equal((await ca.put(doc('Cofre'), { content: cifrado, baseUpdated: (await ca.get(doc('Cofre'))).data.updated, cifra: 'cifrar' })).status, 200);
  assert.equal((await ca.put('/api/config', { diario: 'Jornal', imagens: 'nunca' })).status, 200);
  const before = await snapshot(ca);

  const st = keep(await ca.post('/api/backup/git', {})).data;
  assert.equal(st.lastError, null);
  const tree = git.git('backup', '-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', 'main').split('\n');
  for (const n of ['.markton-backup.json', '.markton-partilhas.json', '.markton-meta.json', '.markton-config.json', '.lixo/.indice.json', 'Casa/Obras/Plano.md']) assert.ok(tree.includes(n), n);
  assert.ok(tree.some((n) => n.startsWith('.historico/Trabalho/Relatório/')));
  assert.ok(!tree.some((n) => /markton-(secret|password|seguranca|sessoes|dispositivos|tokens)/.test(n)), tree.join(', '));

  await t.test('sem BACKUP_GIT_ALLOW_PRIVATE: o servidor git local é recusado no envio, em «Testar ligação» e ao repor', async () => {
    const seen = git.seen.length;
    // o envio do repositório do ambiente
    const st = keep(await cc.post('/api/backup/git', {})).data;
    assert.match(st.lastError, /rede local/);
    // «Testar ligação» e repor: o configurado, e o mesmo escrito na app
    for (const body of [{}, { url, token: TOKEN }, { url: url.replace('http:', 'https:'), token: TOKEN }]) {
      const tr = keep(await cc.post('/api/backup/config/testar', body));
      assert.equal(tr.status, 400, JSON.stringify(body));
      assert.match(tr.data.error, /rede local|https:\/\//);
      const rr = keep(await cc.post('/api/restauro/git', body));
      assert.equal(rr.status, 400, JSON.stringify(body));
      assert.match(rr.data.error, /rede local|https:\/\//);
    }
    assert.equal(git.seen.length, seen, 'o servidor git não foi contactado');
    assert.deepEqual(temps(c3.dataDir), []);
    // a opção não se liga pela API: guardar com ela no pedido continua recusado, e a vista diz que está desligada
    for (const extra of [{ privados: true }, { allowPrivate: true }, { BACKUP_GIT_ALLOW_PRIVATE: 'true' }]) {
      assert.equal(keep(await cd.post('/api/backup/config', { url, token: TOKEN, ...extra })).status, 400);
      const r = keep(await cd.post('/api/backup/config', { url: url.replace('http:', 'https:'), token: TOKEN, ...extra }));
      assert.equal(r.status, 400);
      assert.match(r.data.error, /BACKUP_GIT_ALLOW_PRIVATE/);
    }
    const v = keep(await cd.get('/api/backup/config')).data;
    assert.equal(v.privados, false);
    assert.equal(v.fonte, null);
    // com a opção (servidor A): aceite
    const ok = keep(await ca.post('/api/backup/config/testar', {}));
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(keep(await ca.get('/api/backup/config')).data.privados, true);
  });

  await t.test('URL perigosos são recusados (sem BACKUP_GIT_ALLOW_PRIVATE)', async () => {
    const tries = [
      ['file:///etc/passwd', 'Só'], ['ssh://git@github.com/a/b.git', 'https://'], ['git://github.com/a/b.git', 'https://'], [url, 'https://'],
      ['https://127.0.0.1/a.git', 'rede local'], ['https://localhost/a.git', 'rede local'], ['https://[::1]/a.git', 'rede local'],
      ['https://169.254.169.254/latest/meta-data', 'rede local'], ['https://192.168.1.10/a.git', 'rede local'], ['https://dono:x@github.com/a.git', 'endereço']
    ];
    for (const [u, text] of tries) {
      const r = keep(await cd.post('/api/restauro/git', { url: u, token: TOKEN }));
      assert.equal(r.status, 400, u);
      assert.match(r.data.error, /https:\/\/|rede local|endereço/, u + ' ' + text);
    }
    assert.deepEqual(temps(vazio.dataDir), []);
    // com a opção, file://, ssh:// e git:// continuam recusados
    for (const u of ['file:///etc/passwd', 'ssh://git@127.0.0.1/a.git', 'git://127.0.0.1/a.git']) {
      const r = keep(await cb.post('/api/restauro/git', { url: u, token: TOKEN }));
      assert.equal(r.status, 400, u);
    }
  });

  await t.test('o repositório configurado no servidor (por omissão): resumo do último commit, e desistir', async () => {
    const sum = keep(await ca.post('/api/restauro/git', {}));
    assert.equal(sum.status, 200, JSON.stringify(sum.data));
    assert.match(sum.data.commit.sha, /^[0-9a-f]{12}$/);
    assert.ok(!Number.isNaN(Date.parse(sum.data.commit.data)));
    assert.equal(sum.data.notas, Object.keys(before.docs).length);
    assert.deepEqual(sum.data.espacos, ['Trabalho']);
    assert.equal((await ca.del('/api/restauro/' + sum.data.id)).status, 200);
    assert.deepEqual(temps(a.dataDir), []);
  });

  await t.test('sem repositório configurado e sem URL: erro claro', async () => {
    const r = keep(await cd.post('/api/restauro/git', {}));
    assert.equal(r.status, 400);
    assert.match(r.data.error, /repositório/);
  });

  await t.test('token errado: falha sem mostrar o token, e a pasta temporária vai-se', async () => {
    const errado = 'ghp_tokenErradoQueNaoPodeAparecer000';
    const r = keep(await cb.post('/api/restauro/git', { url, token: errado }));
    assert.equal(r.status, 502);
    assert.ok(!JSON.stringify(r.data).includes(errado));
    assert.ok(!JSON.stringify(r.data).includes(Buffer.from('x-access-token:' + errado).toString('base64')));
    assert.ok(!b.output().includes(errado), 'nem nos registos');
    assert.deepEqual(temps(b.dataDir), []);
  });

  await t.test('substituir tudo a partir do repositório (URL e token escritos): fica igual', async () => {
    assert.equal((await cb.post('/api/docs', { path: 'Local/Antiga', content: 'de antes' })).status, 201);
    const sum = keep(await cb.post('/api/restauro/git', { url, token: TOKEN }));
    assert.equal(sum.status, 200, JSON.stringify(sum.data));
    assert.equal(sum.data.antigo, false);
    assert.equal(sum.data.cifradas, 1);
    assert.equal(sum.data.imagens, 1);
    assert.equal(sum.data.partilhas, 1);
    const res = keep(await cb.post('/api/restauro/' + sum.data.id, { modo: 'substituir', confirmado: true }));
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.match(res.data.copia, /^\.restauro-/);
    assert.deepEqual(await snapshot(cb), before);
    assert.equal((await cb.get(doc('Local/Antiga'))).status, 404);
    assert.deepEqual(Buffer.from(await (await cb.get(img.url, { raw: true })).arrayBuffer()), PNG);
    assert.equal((await fetch(b.url + '/api/publico/' + share.id)).status, 200);
    assert.deepEqual(temps(b.dataDir), []);
  });

  await t.test('juntar a partir do repositório: não substitui nada', async () => {
    const d2 = (await cb.get(doc('Casa/Obras/Plano'))).data;
    assert.equal((await cb.put(doc('Casa/Obras/Plano'), { content: 'mudado em B', baseUpdated: d2.updated })).status, 200);
    const sum = keep(await cb.post('/api/restauro/git', { url, token: TOKEN }));
    const res = keep(await cb.post('/api/restauro/' + sum.data.id, { modo: 'juntar' }));
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.renomeadas, 1);
    assert.equal((await cb.get(doc('Casa/Obras/Plano'))).data.content, 'mudado em B');
    assert.equal((await cb.get(doc('Casa/Obras/Plano (2)'))).data.content, before.docs['Casa/Obras/Plano'].content);
  });

  await t.test('o token nunca aparece: nem nas respostas, nem nos registos, nem no que ficou no disco', () => {
    const basic = Buffer.from('x-access-token:' + TOKEN).toString('base64');
    for (const r of responses) assert.ok(!r.includes(TOKEN) && !r.includes(basic), r);
    assert.ok(!a.output().includes(TOKEN) && !b.output().includes(TOKEN) && !c3.output().includes(TOKEN));
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(dir + '/' + e.name) : [dir + '/' + e.name]));
    for (const f of walk(b.dataDir)) assert.ok(!fs.readFileSync(f).includes(TOKEN), f);
    // (o servidor B nunca teve o token guardado; o servidor git viu-o no cabeçalho)
    assert.ok(git.seen.some((s) => s.authorization === 'Basic ' + basic));
  });
});
