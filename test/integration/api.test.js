'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { startServer, client, enc } = require('../helpers/server');
const { startGitServer } = require('../helpers/git-http');
const { readZip } = require('../helpers/zip');

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(16)]);

test('API de documentos, pastas, partilhas, lixo, imagens e backup', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-api-'));
  // (o repositório do backup: no servidor git de teste em 127.0.0.1, com BACKUP_GIT_ALLOW_PRIVATE)
  const gitSrv = await startGitServer();
  const gitUrl = gitSrv.create('remote');
  const remote = gitSrv.path('remote');
  const srv = await startServer({ env: { BACKUP_GIT_URL: gitUrl, BACKUP_GIT_ALLOW_PRIVATE: 'true' } });
  t.after(async () => { await srv.stop(); await gitSrv.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const c = client(srv.url);
  await c.login();

  await t.test('cria o documento de boas-vindas no primeiro arranque', async () => {
    const l = (await c.get('/api/docs')).data;
    assert.deepEqual(l.docs.map((d) => d.path), ['Bem-vindo']);
  });

  await t.test('CRUD com pastas, conflito e caminhos inválidos', async () => {
    assert.equal((await c.post('/api/pastas', { path: 'Trabalho' })).status, 201);
    const cr = await c.post('/api/docs', { path: 'Trabalho/Plano', content: '# Plano\nVer [[Notas]]' });
    assert.equal(cr.status, 201);
    assert.equal((await c.post('/api/docs', { path: 'Trabalho/Plano', content: '' })).status, 409);
    const got = await c.get('/api/docs/' + enc('Trabalho/Plano'));
    assert.equal(got.data.content, '# Plano\nVer [[Notas]]');
    const up = await c.put('/api/docs/' + enc('Trabalho/Plano'), { content: 'v2', baseUpdated: got.data.updated });
    assert.equal(up.status, 200);
    const conflict = await c.put('/api/docs/' + enc('Trabalho/Plano'), { content: 'v3', baseUpdated: got.data.updated - 5000 });
    assert.equal(conflict.status, 409);
    assert.ok(conflict.data.updated);
    assert.equal((await c.get('/api/docs/' + enc('../segredo'))).status, 400);
    assert.equal((await c.get('/api/docs/%E0%A4%A')).status, 400);
    assert.equal((await c.post('/api/docs', { path: '', content: '' })).status, 400);
  });

  await t.test('gravar sem nenhum caráter diferente não muda a data (nem com CRLF → LF)', async () => {
    await c.post('/api/docs', { path: 'Igual', content: '# Igual\r\n\r\ntexto\r\n' });
    const a = (await c.get('/api/docs/' + enc('Igual'))).data;
    await new Promise((r) => setTimeout(r, 30));
    const same = await c.put('/api/docs/' + enc('Igual'), { content: a.content, baseUpdated: a.updated });
    assert.equal(same.status, 200);
    assert.equal(same.data.updated, a.updated);
    const lf = await c.put('/api/docs/' + enc('Igual'), { content: '# Igual\n\ntexto\n', baseUpdated: a.updated });
    assert.equal(lf.data.updated, a.updated);
    const changed = await c.put('/api/docs/' + enc('Igual'), { content: '# Igual\n\ntexto!\n', baseUpdated: a.updated });
    assert.ok(changed.data.updated > a.updated);
  });

  await t.test('documento grande demais e JSON inválido', async () => {
    const big = await c.post('/api/docs', { path: 'Grande', content: 'x'.repeat(5 * 1024 * 1024 + 10) });
    assert.equal(big.status, 413);
    const bad = await c.request('POST', '/api/docs', { body: '{nope', headers: { 'Content-Type': 'application/json' } });
    assert.equal(bad.status, 400);
  });

  await t.test('pesquisa, referências, favoritos e mudança de nome com ligações', async () => {
    await c.post('/api/docs', { path: 'Notas', content: 'Texto sobre CAFÉ' });
    assert.deepEqual((await c.get('/api/pesquisa?espaco=&q=cafe')).data.map((x) => x.path), ['Notas']);
    assert.deepEqual((await c.get('/api/docs/Notas/referencias')).data, []);
    await c.put('/api/docs/' + enc('Trabalho/Plano'), { content: 'Ver [[Notas]]', force: true });
    assert.deepEqual((await c.get('/api/docs/Notas/referencias')).data.map((x) => x.path), ['Trabalho/Plano']);
    // ligações a títulos e notas embutidas também contam (e acompanham a mudança de nome)
    await c.put('/api/docs/' + enc('Trabalho/Plano'), { content: 'Ver ![[Notas#Café|só o café]] e [[notas#Outro]]', force: true });
    assert.deepEqual((await c.get('/api/docs/Notas/referencias')).data.map((x) => x.path), ['Trabalho/Plano']);
    assert.equal((await c.post('/api/docs/Notas/favorito', { on: true })).data.fav, true);
    const r = await c.post('/api/docs/Notas/rename', { path: 'Pessoal/Diário' });
    assert.equal(r.data.links, 1);
    assert.equal((await c.get('/api/docs/' + enc('Trabalho/Plano'))).data.content, 'Ver ![[Diário#Café|só o café]] e [[Diário#Outro]]');
    assert.equal((await c.get('/api/docs')).data.docs.find((d) => d.path === 'Pessoal/Diário').fav, true);
  });

  await t.test('histórico de versões', async () => {
    const v = (await c.get('/api/docs/' + enc('Trabalho/Plano') + '/historico')).data;
    assert.ok(v.length >= 1);
    const one = (await c.get('/api/docs/' + enc('Trabalho/Plano') + '/historico/' + v[0].id)).data;
    assert.equal(typeof one.content, 'string');
  });

  let image;
  await t.test('PDF: aceita, recusa HTML disfarçado, serve para ver dentro da app', async () => {
    const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
    const r = await c.request('POST', '/api/media', { body: PDF, headers: { 'Content-Type': 'application/pdf' } });
    assert.equal(r.status, 201);
    assert.match(r.data.url, /^\/media\/[a-f0-9]{32}\.pdf$/);
    const fake = await c.request('POST', '/api/media', { body: '<html><script>alert(1)</script></html>', headers: { 'Content-Type': 'application/pdf' } });
    assert.equal(fake.status, 415);
    const g = await c.get(r.data.url, { raw: true });
    assert.equal(g.status, 200);
    assert.equal(g.headers.get('content-type'), 'application/pdf');
    assert.equal(g.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.match(g.headers.get('content-security-policy'), /frame-ancestors 'self'/);
    assert.doesNotMatch(g.headers.get('content-security-policy'), /sandbox/);
  });

  await t.test('imagens: aceita PNG, recusa HTML disfarçado, serve com CSP sandbox só com sessão', async () => {
    const r = await c.request('POST', '/api/media', { body: PNG, headers: { 'Content-Type': 'image/png' } });
    assert.equal(r.status, 201);
    image = r.data;
    assert.match(image.url, /^\/media\/[a-f0-9]{32}\.png$/);
    const fake = await c.request('POST', '/api/media', { body: '<html><script>alert(1)</script></html>', headers: { 'Content-Type': 'image/png' } });
    assert.equal(fake.status, 415);
    const txt = await c.request('POST', '/api/media', { body: 'x', headers: { 'Content-Type': 'text/plain' } });
    assert.equal(txt.status, 415);
    const g = await c.get(image.url, { raw: true });
    assert.equal(g.status, 200);
    assert.equal(g.headers.get('content-type'), 'image/png');
    assert.match(g.headers.get('content-security-policy'), /sandbox/);
    assert.equal((await client(srv.url).get(image.url)).status, 302);
  });

  await t.test('partilha pública: só leitura, sem sessão, só imagens do documento, revogável', async () => {
    await c.put('/api/docs/' + enc('Trabalho/Plano'), { content: `# Plano\n![x](${image.url})`, force: true });
    const s = await c.post('/api/docs/' + enc('Trabalho/Plano') + '/partilhas', { dias: 7 });
    assert.equal(s.status, 201);
    assert.equal((await c.post('/api/docs/' + enc('Trabalho/Plano') + '/partilhas', { dias: 3 })).status, 400);
    const anon = client(srv.url);
    const pub = await anon.get('/api/publico/' + s.data.id);
    assert.equal(pub.status, 200);
    assert.equal(pub.data.name, 'Plano');
    assert.equal(pub.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal((await anon.get('/p/' + s.data.id)).status, 200);
    assert.equal((await anon.get(`/p/${s.data.id}/media/${image.file}`)).status, 200);
    const other = await c.request('POST', '/api/media', { body: PNG, headers: { 'Content-Type': 'image/png' } });
    assert.equal((await anon.get(`/p/${s.data.id}/media/${other.data.file}`)).status, 404, 'imagem não referida');
    assert.equal((await anon.get('/api/docs')).status, 401);
    await c.del('/api/partilhas/' + s.data.id);
    assert.equal((await anon.get('/api/publico/' + s.data.id)).status, 404);
  });

  await t.test('lixo: apagar, listar, restaurar, apagar definitivamente, esvaziar', async () => {
    await c.post('/api/docs', { path: 'Temp/A', content: 'a' });
    await c.post('/api/docs', { path: 'Temp/B', content: 'b' });
    const del = await c.del('/api/docs/' + enc('Temp/A'));
    assert.ok(del.data.trash);
    assert.equal((await c.del('/api/pastas/Temp')).status, 409, 'pasta com conteúdo exige tudo=1');
    const df = await c.del('/api/pastas/Temp?tudo=1');
    assert.equal(df.data.docs, 1);
    let l = (await c.get('/api/lixo')).data;
    assert.equal(l.days, 30);
    assert.deepEqual(l.items.map((x) => [x.path, x.kind]).sort(), [['Temp', 'folder'], ['Temp/A', 'doc']]);
    const r = await c.post('/api/lixo/restaurar', { trash: del.data.trash });
    assert.equal(r.data.path, 'Temp/A');
    assert.equal((await c.get('/api/docs/' + enc('Temp/A'))).data.content, 'a');
    l = (await c.get('/api/lixo')).data;
    assert.equal((await c.del('/api/lixo/' + enc(l.items[0].trash))).status, 200);
    await c.del('/api/docs/' + enc('Temp/A'));
    assert.equal((await c.del('/api/lixo')).status, 400, 'esvaziar exige confirmação');
    assert.equal((await c.del('/api/lixo?tudo=1')).data.removed, 1);
    assert.deepEqual((await c.get('/api/lixo')).data.items, []);
    assert.equal((await c.del('/api/lixo/' + enc('../x'))).status, 400);
  });

  await t.test('limpeza de imagens: recentes ficam sempre', async () => {
    const dry = (await c.get('/api/media/limpar')).data;
    assert.equal(dry.removed, 0);
    assert.equal((await c.post('/api/media/limpar', {})).data.removed, 0);
  });

  await t.test('backup .zip válido com documentos e imagens', async () => {
    const r = await c.get('/api/backup', { raw: true });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /markton-backup-\d{4}-\d{2}-\d{2}\.zip/);
    const files = readZip(Buffer.from(await r.arrayBuffer()));
    assert.ok(files['Trabalho/Plano.md']);
    assert.ok(Object.keys(files).some((n) => n.startsWith('media/')));
  });

  await t.test('todas as partilhas e configuração partilhada (modelos e diário)', async () => {
    await c.post('/api/docs', { path: 'Part/Uma', content: '# Uma' });
    const s1 = (await c.post('/api/docs/' + enc('Part/Uma') + '/partilhas', { dias: 7 })).data;
    const s2 = (await c.post('/api/docs/' + enc('Part/Uma') + '/partilhas', { dias: 0 })).data;
    let all = (await c.get('/api/partilhas')).data;
    assert.deepEqual(all.filter((x) => x.path === 'Part/Uma').map((x) => x.id).sort(), [s1.id, s2.id].sort());
    assert.equal((await c.del('/api/partilhas/' + s1.id)).status, 200);
    all = (await c.get('/api/partilhas')).data;
    assert.deepEqual(all.filter((x) => x.path === 'Part/Uma').map((x) => x.id), [s2.id]);
    await c.del('/api/pastas/Part?tudo=1');

    assert.deepEqual((await c.get('/api/config')).data, { modelos: 'Modelos', diario: 'Diário', modeloDiario: '', imagens: 'pedir', espacos: [], espacosInfo: {}, principal: {} });
    let r = await c.put('/api/config', { modelos: 'Coisas/Modelos', diario: 'Jornal', modeloDiario: 'Coisas/Modelos/Dia' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data, { modelos: 'Coisas/Modelos', diario: 'Jornal', modeloDiario: 'Coisas/Modelos/Dia', imagens: 'pedir', espacos: [], espacosInfo: {}, principal: {} });
    assert.equal((await c.put('/api/config', { diario: '' })).status, 400);
    assert.equal((await c.put('/api/config', { diario: 'coisas/modelos' })).status, 400);
    assert.equal((await c.get('/api/config')).data.diario, 'Jornal');
    r = await c.put('/api/config', { modelos: 'Modelos', diario: 'Diário', modeloDiario: '', outra: 1 });
    assert.deepEqual(r.data, { modelos: 'Modelos', diario: 'Diário', modeloDiario: '', imagens: 'pedir', espacos: [], espacosInfo: {}, principal: {} });
  });

  await t.test('estatísticas: espaço usado e versão', async () => {
    await c.post('/api/docs', { path: 'Estat/Uma', content: 'x'.repeat(1000) });
    const r = await c.get('/api/estatisticas');
    assert.equal(r.status, 200);
    assert.ok(r.data.docs.count >= 1);
    assert.ok(r.data.docs.bytes >= 1000);
    assert.ok(r.data.docs.folders >= 1);
    for (const k of ['images', 'pdfs', 'history']) assert.equal(typeof r.data[k].count, 'number');
    assert.match(r.data.version, /^[a-f0-9]{12}$/);
    assert.match(r.data.node, /^v\d+/);
    await c.del('/api/pastas/Estat?tudo=1');
    await c.del('/api/lixo?tudo=1');
  });

  await t.test('substituir em todas as notas: pré-visualizar, aplicar, conflitos e histórico', async () => {
    const x = await c.post('/api/docs', { path: 'SubX', content: 'Cor azul e AZUL.\nSem nada.' });
    const y = await c.post('/api/docs', { path: 'SubY', content: 'O azulejo é azul.' });
    await c.post('/api/docs', { path: 'SubZ', content: 'Nada a ver.' });
    const prev = (await c.post('/api/substituir', { espaco: '', procurar: 'azul', substituir: 'verde', palavra: true })).data;
    assert.deepEqual(prev.map((d) => [d.path, d.count]).sort(), [['SubX', 2], ['SubY', 1]]);
    assert.deepEqual(prev.find((d) => d.path === 'SubX').previews[0], { line: 1, before: 'Cor ', match: 'azul', to: 'verde', after: ' e AZUL.' });
    assert.equal((await c.post('/api/substituir', { espaco: '', procurar: '(', regex: true })).status, 400);
    // SubY muda entretanto: fica de fora (conflito); SubX é substituída
    await c.put('/api/docs/SubY', { content: 'O azulejo é azul!', baseUpdated: y.data.updated });
    const bases = Object.fromEntries(prev.map((d) => [d.path, d.updated]));
    const r = (await c.post('/api/substituir', { espaco: '', procurar: 'azul', substituir: 'verde', palavra: true, aplicar: true, docs: ['SubX', 'SubY'], bases })).data;
    assert.deepEqual(r.changed.map((d) => [d.path, d.count]), [['SubX', 2]]);
    assert.deepEqual(r.conflicts, ['SubY']);
    assert.equal((await c.get('/api/docs/SubX')).data.content, 'Cor verde e verde.\nSem nada.');
    assert.equal((await c.get('/api/docs/SubY')).data.content, 'O azulejo é azul!');
    // a versão anterior fica no histórico
    const hist = (await c.get('/api/docs/SubX/historico')).data;
    assert.ok(hist.length >= 1);
    assert.equal((await c.get('/api/docs/SubX/historico/' + hist[0].id)).data.content, 'Cor azul e AZUL.\nSem nada.');
    assert.ok(x.data.updated);
    for (const n of ['SubX', 'SubY', 'SubZ']) await c.del('/api/docs/' + n);
    await c.del('/api/lixo?tudo=1');
  });

  await t.test('menções sem ligação: listar e ligar', async () => {
    await c.post('/api/docs', { path: 'Mencionada', content: '# Mencionada' });
    const a = await c.post('/api/docs', { path: 'Menciona', content: 'Falei da Mencionada e da mencionada, `Mencionada` não.' });
    await c.post('/api/docs', { path: 'Liga', content: 'Já tem [[Mencionada]] e Mencionada.' });
    const m = (await c.get('/api/docs/Mencionada/mencoes')).data;
    assert.deepEqual(m.map((x) => [x.path, x.count]), [['Menciona', 2]]);
    assert.match(m[0].snippet, /Falei da Mencionada/);
    // com a data antiga: conflito, não muda nada
    assert.equal((await c.post('/api/docs/Mencionada/mencoes', { em: 'Menciona', baseUpdated: a.data.updated - 5000 })).status, 409);
    const r = await c.post('/api/docs/Mencionada/mencoes', { em: 'Menciona', baseUpdated: m[0].updated });
    assert.equal(r.data.count, 2);
    assert.equal((await c.get('/api/docs/Menciona')).data.content, 'Falei da [[Mencionada]] e da [[Mencionada|mencionada]], `Mencionada` não.');
    assert.deepEqual((await c.get('/api/docs/Mencionada/mencoes')).data, []);
    assert.deepEqual((await c.get('/api/docs/Mencionada/referencias')).data.map((x) => x.path).sort(), ['Liga', 'Menciona']);
    for (const x of ['Mencionada', 'Menciona', 'Liga']) await c.del('/api/docs/' + x);
    await c.del('/api/lixo?tudo=1');
  });

  await t.test('a lista traz as etiquetas de cada documento (e acompanha as alterações)', async () => {
    const cr = await c.post('/api/docs', { path: 'Etiquetado', content: '# E\n#ideia e #projeto/folha\n```\n#nao\n```\n' });
    assert.equal(cr.status, 201);
    const tagsOf = async () => (await c.get('/api/docs')).data.docs.find((x) => x.path === 'Etiquetado').tags;
    assert.deepEqual(await tagsOf(), ['ideia', 'projeto/folha']);
    await new Promise((r) => setTimeout(r, 20)); // a cache é invalidada pela data do ficheiro
    assert.equal((await c.put('/api/docs/Etiquetado', { content: 'só #outra', baseUpdated: cr.data.updated })).status, 200);
    assert.deepEqual(await tagsOf(), ['outra']);
    await c.del('/api/docs/Etiquetado');
  });

  await t.test('backup git: estado, envio manual e sem segredos', async () => {
    const st = (await c.get('/api/backup/git')).data;
    assert.equal(st.enabled, true);
    const r = (await c.post('/api/backup/git', {})).data;
    assert.equal(r.lastError, null);
    assert.match(r.lastCommit, /^[0-9a-f]{7}$/);
    const tree = execFileSync('git', ['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' });
    assert.match(tree, /Trabalho\/Plano\.md/);
    assert.match(tree, /^\.markton-backup\.json$/m);
    assert.match(tree, /^\.historico\//m);
    assert.doesNotMatch(tree, /markton-secret|folha-secret|sessoes|seguranca|password|tokens|dispositivos/);
    const m = JSON.parse(execFileSync('git', ['--git-dir', remote, 'show', 'main:.markton-backup.json'], { encoding: 'utf8' }));
    assert.equal(m.formato, 'markton-backup');
    assert.ok(m.notas > 0 && Array.isArray(m.espacos));
    assert.equal(typeof m.datas['Trabalho/Plano.md'], 'number');
  });
});

test('cabeçalhos de segurança, compressão e ficheiros estáticos', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const r = await c.get('/', { raw: true });
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin');
  const br = await fetch(srv.url + '/vendor/mermaid.min.js', { headers: { 'Accept-Encoding': 'br' } });
  assert.equal(br.headers.get('content-encoding'), 'br');
  const sw = await fetch(srv.url + '/sw.js');
  assert.match(await sw.text(), /const VERSION = '[0-9a-f]{12}'/);
  assert.match(sw.headers.get('cache-control'), /no-cache/);
  assert.equal((await c.get('/../server.js')).status, 404);
  // o URL é normalizado antes de chegar ao servidor: nunca entrega o código do servidor
  const trav = await c.get('/%2e%2e/server.js');
  assert.notEqual(trav.status, 200);
  assert.doesNotMatch(String(trav.data), /createServer/);
});
