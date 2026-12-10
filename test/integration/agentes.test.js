'use strict';
// Tokens de API, API REST (/api/v1) e servidor MCP (/mcp): o que os agentes podem e não podem fazer.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { startServer, client, PASS, enc } = require('../helpers/server');
const { startGitServer } = require('../helpers/git-http');
const { readZip } = require('../helpers/zip');

// Um agente: pedidos só com o token (sem cookies e, por omissão, sem Origin)
// (um agente que pede português: as mensagens dos testes leem-se em português; sem Accept-Language, viriam em inglês)
function agent(base, token, lingua = 'pt-PT') {
  async function request(method, p, { json, body, headers = {} } = {}) {
    const h = { ...headers };
    if (lingua && !('Accept-Language' in h)) h['Accept-Language'] = lingua;
    if (token) h.Authorization = 'Bearer ' + token;
    if (json !== undefined) { h['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    const res = await fetch(base + p, { method, headers: h, body, redirect: 'manual' });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* não é JSON */ }
    return { status: res.status, headers: res.headers, data };
  }
  let id = 0;
  return {
    request,
    get: (p, o) => request('GET', p, o),
    post: (p, json, o = {}) => request('POST', p, { ...o, json }),
    put: (p, json, o = {}) => request('PUT', p, { ...o, json }),
    del: (p, o) => request('DELETE', p, o),
    // Um pedido JSON-RPC ao servidor MCP
    rpc: (method, params) => request('POST', '/mcp', { json: { jsonrpc: '2.0', id: ++id, method, ...(params === undefined ? {} : { params }) } }),
    async tool(name, args) {
      const r = await request('POST', '/mcp', { json: { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } } });
      assert.equal(r.status, 200);
      return r.data.result;
    }
  };
}
const newToken = async (c, scope, name = 'Agente ' + scope) => {
  const r = await c.post('/api/seguranca/tokens', { pass: PASS, name, scope });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const fakeToken = () => 'markton_' + crypto.randomBytes(32).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('tokens de API: criar e revogar pedem a password; o token aparece uma vez e nunca vai para os backups', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-agentes-'));
  // (o repositório do backup: no servidor git de teste em 127.0.0.1, com BACKUP_GIT_ALLOW_PRIVATE)
  const gitSrv = await startGitServer();
  const gitUrl = gitSrv.create('remote');
  const remote = gitSrv.path('remote');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir);
  const env = { BACKUP_GIT_URL: gitUrl, BACKUP_GIT_ALLOW_PRIVATE: 'true' };
  let srv = await startServer({ env, dataDir });
  t.after(async () => { await srv.stop(); await gitSrv.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const c = client(srv.url);
  const tokensFile = path.join(dataDir, '.markton-tokens.json');
  let made;

  await t.test('sem sessão não se veem nem se criam tokens; um token não gere tokens', async () => {
    for (const [method, p] of [['GET', '/api/seguranca/tokens'], ['POST', '/api/seguranca/tokens'], ['POST', '/api/seguranca/tokens/x/revogar']]) {
      assert.equal((await c.request(method, p, method === 'GET' ? {} : { json: {} })).status, 401, `${method} ${p}`);
    }
  });

  await t.test('criar: valida, pede a password e devolve o token uma única vez', async () => {
    await c.login();
    assert.deepEqual((await c.get('/api/seguranca/tokens')).data.tokens, []);
    assert.equal((await c.post('/api/seguranca/tokens', { name: 'Sem password', scope: 'read' })).status, 403);
    assert.equal((await c.post('/api/seguranca/tokens', { pass: 'password-errada-errada', name: 'X', scope: 'read' })).status, 403);
    assert.equal((await c.post('/api/seguranca/tokens', { pass: PASS, name: '  ', scope: 'read' })).status, 400);
    assert.equal((await c.post('/api/seguranca/tokens', { pass: PASS, name: 'X', scope: 'admin' })).status, 400);
    assert.equal((await c.post('/api/seguranca/tokens', { pass: PASS, name: 'X' })).status, 400);
    // de outro site, nem com a password (a regra da origem continua a valer nas definições)
    assert.equal((await c.post('/api/seguranca/tokens', { pass: PASS, name: 'X', scope: 'read' }, { headers: { Origin: 'https://evil.example' } })).status, 403);
    assert.deepEqual((await c.get('/api/seguranca/tokens')).data.tokens, []);
    made = await newToken(c, 'write', 'Claude Code');
    assert.match(made.token, /^markton_[a-f0-9]{64}$/);
    assert.deepEqual([made.name, made.scope, made.lastUsed], ['Claude Code', 'write', null]);
    const list = (await c.get('/api/seguranca/tokens')).data;
    assert.equal(list.max, 20);
    assert.equal(list.rate, 120);
    assert.deepEqual(list.tokens.map((x) => Object.keys(x).sort()), [['created', 'espaco', 'id', 'lastUsed', 'name', 'scope']]);
    assert.ok(!JSON.stringify(list).includes(made.token));
    // no servidor fica o hash, nunca o token
    const raw = fs.readFileSync(tokensFile, 'utf8');
    assert.ok(!raw.includes(made.token) && !raw.includes(made.token.slice(6)));
    assert.ok(raw.includes(crypto.createHash('sha256').update(made.token).digest('hex')));
    // e o estado da segurança (lido pela app) não traz tokens
    assert.ok(!JSON.stringify((await c.get('/api/seguranca')).data).includes('markton_'));
  });

  await t.test('a lista mostra a última utilização', async () => {
    const a = agent(srv.url, made.token);
    const before = Date.now();
    const who = await a.get('/api/v1');
    assert.equal(who.status, 200);
    assert.deepEqual(who.data, { name: 'Markton', api: 1, token: { name: 'Claude Code', scope: 'write' } });
    const [tk] = (await c.get('/api/seguranca/tokens')).data.tokens;
    assert.ok(tk.lastUsed >= before - 5 && tk.lastUsed <= Date.now() + 5);
  });

  await t.test('os tokens nunca vão para o backup git nem para o .zip', async () => {
    const st = (await c.post('/api/backup/git', {})).data;
    assert.equal(st.lastError, null);
    const tree = execFileSync('git', ['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' });
    assert.match(tree, /Bem-vindo\.md/);
    assert.doesNotMatch(tree, /tokens/);
    const zip = await c.get('/api/backup', { raw: true });
    const files = readZip(Buffer.from(await zip.arrayBuffer()));
    assert.ok(files['Bem-vindo.md']);
    // (o .zip leva a configuração, os favoritos, as partilhas e o manifesto; nunca as credenciais)
    assert.deepEqual(Object.keys(files).filter((n) => /tokens|\.markton-(?!config\.json$|meta\.json$|partilhas\.json$|backup\.json$)/.test(n)), []);
    for (const f of Object.values(files)) assert.ok(!f.plain.includes(made.token.slice(6)));
  });

  await t.test('os tokens continuam a valer depois de reiniciar o servidor', async () => {
    await srv.stop({ keepData: true });
    srv = await startServer({ env, dataDir });
    assert.equal((await agent(srv.url, made.token).get('/api/v1')).status, 200);
  });

  await t.test('revogar: pede a password e o token deixa logo de servir', async () => {
    const c2 = client(srv.url);
    await c2.login();
    const a = agent(srv.url, made.token);
    assert.equal((await c2.post(`/api/seguranca/tokens/${made.id}/revogar`, {})).status, 403);
    assert.equal((await c2.post(`/api/seguranca/tokens/${made.id}/revogar`, { pass: 'password-errada-errada' })).status, 403);
    assert.equal((await a.get('/api/v1')).status, 200, 'sem a password certa, continua a valer');
    assert.equal((await c2.post('/api/seguranca/tokens/nao-existe/revogar', { pass: PASS })).status, 404);
    assert.equal((await c2.post(`/api/seguranca/tokens/${made.id}/revogar`, { pass: PASS })).status, 200);
    assert.deepEqual((await c2.get('/api/seguranca/tokens')).data.tokens, []);
    const gone = await a.get('/api/v1/notes');
    assert.equal(gone.status, 401);
    assert.match(gone.headers.get('www-authenticate'), /^Bearer /);
    assert.equal((await a.rpc('tools/list')).status, 401);
    assert.ok(!fs.readFileSync(tokensFile, 'utf8').includes(crypto.createHash('sha256').update(made.token).digest('hex')));
  });

  await t.test('os logs nunca mostram o token', async () => {
    const c3 = client(srv.url);
    await c3.login();
    const live = await newToken(c3, 'read');
    await agent(srv.url, live.token).get('/api/v1/notes');
    await agent(srv.url, live.token).get('/api/v1/rota-que-nao-existe');
    await agent(srv.url, live.token).post('/api/v1/notes', { path: 'X' });
    const wrong = fakeToken();
    await agent(srv.url, wrong).get('/api/v1/notes');
    const out = srv.output();
    assert.match(out, /Token de API inválido de /);
    for (const secret of [made.token, live.token, wrong]) {
      assert.ok(!out.includes(secret) && !out.includes(secret.slice(6)), 'o token não aparece no registo');
    }
  });
});

test('mudar a password revoga os tokens de API', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const tk = await newToken(c, 'write');
  const a = agent(srv.url, tk.token);
  assert.equal((await a.get('/api/v1')).status, 200);
  assert.equal((await c.post('/api/seguranca/password', { atual: PASS, nova: 'uma-password-nova-comprida' })).status, 200);
  assert.equal((await a.get('/api/v1')).status, 401);
  assert.deepEqual((await c.get('/api/seguranca/tokens')).data.tokens, []);
  // com a password nova criam-se outros
  const again = await c.post('/api/seguranca/tokens', { pass: 'uma-password-nova-comprida', name: 'Novo', scope: 'read' });
  assert.equal(again.status, 201);
  assert.equal((await agent(srv.url, again.data.token).get('/api/v1')).status, 200);
});

test('API REST /api/v1: ler, procurar e escrever notas com as regras da app', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const w = agent(srv.url, (await newToken(c, 'write')).token);
  const r = agent(srv.url, (await newToken(c, 'read')).token);
  const note = (p) => '/api/v1/notes/' + enc(p);

  await t.test('só o token dá acesso: nem a sessão do browser, nem nada', async () => {
    const none = await agent(srv.url, null).get('/api/v1/notes');
    assert.equal(none.status, 401);
    assert.equal(none.headers.get('www-authenticate'), 'Bearer realm="Markton"');
    assert.equal((await c.get('/api/v1/notes')).status, 401, 'o cookie da sessão não vale na API dos agentes');
    assert.equal((await c.post('/api/v1/notes', { path: 'Com cookie', content: 'x' })).status, 401);
    assert.equal((await c.request('POST', '/mcp', { json: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).status, 401);
    for (const h of ['Basic dGVzdGU6eA==', 'Bearer', 'Bearer  ', 'Token abc', 'markton_abc']) {
      assert.equal((await agent(srv.url, null).get('/api/v1/notes', { headers: { Authorization: h } })).status, 401, h);
    }
    assert.ok(!(await c.get('/api/docs')).data.docs.some((d) => d.path === 'Com cookie'));
  });

  await t.test('um token não chega a definições, sessões, partilhas, 2FA nem password', async () => {
    const routes = [
      ['GET', '/api/docs'], ['GET', '/api/docs/Bem-vindo'], ['PUT', '/api/docs/Bem-vindo'], ['DELETE', '/api/docs/Bem-vindo'],
      ['GET', '/api/config'], ['PUT', '/api/config'], ['GET', '/api/session'], ['GET', '/api/seguranca'], ['GET', '/api/seguranca/tokens'],
      ['POST', '/api/seguranca/tokens'], ['POST', '/api/seguranca/password'], ['POST', '/api/seguranca/totp/iniciar'],
      ['POST', '/api/seguranca/sessoes/terminar'], ['GET', '/api/partilhas'], ['POST', '/api/docs/Bem-vindo/partilhas'],
      ['GET', '/api/backup'], ['GET', '/api/lixo'], ['DELETE', '/api/lixo?tudo=1'], ['POST', '/api/media'], ['GET', '/api/estatisticas']
    ];
    for (const [method, p] of routes) {
      const res = await w.request(method, p, method === 'GET' || method === 'DELETE' ? {} : { json: {} });
      assert.equal(res.status, 401, `${method} ${p}`);
    }
    assert.equal((await w.get('/')).status, 302, 'a app continua a pedir login');
    assert.equal((await w.get('/media/' + 'a'.repeat(32) + '.png')).status, 302);
    // e na API dos agentes essas coisas não existem
    for (const p of ['/api/v1/config', '/api/v1/seguranca', '/api/v1/sessions', '/api/v1/shares', '/api/v1/tokens', '/api/v1/backup', '/api/v1/media', '/api/v1/notes/a/b/c', '/api/v1/notes/Bem-vindo/historico']) {
      assert.equal((await w.get(p)).status, 404, p);
    }
    assert.equal((await w.del('/api/v1/notes')).status, 405);
    assert.equal((await w.put('/api/v1/tags', {})).status, 405);
  });

  await t.test('criar, listar com filtros, ler, procurar, etiquetas e referências', async () => {
    const made = await w.post('/api/v1/notes', { path: 'Trabalho/Plano', content: '# Plano\n\nVer [[Bem-vindo]] #projeto/folha' });
    assert.equal(made.status, 201);
    assert.deepEqual([made.data.path, made.data.name], ['Trabalho/Plano', 'Plano']);
    assert.equal((await w.post('/api/v1/notes', { path: 'Trabalho/Plano', content: 'outra' })).status, 409);
    assert.equal((await w.post('/api/v1/notes', { path: 'Trabalho/Reuniões/Segunda', content: 'Ata com CAFÉ #reunião' })).status, 201);
    assert.equal((await w.post('/api/v1/notes', { content: 'sem caminho' })).status, 400);
    assert.equal((await w.post('/api/v1/notes', { path: '../../etc/passwd', content: 'x' })).status, 400);
    // a app vê logo a nota (é um ficheiro .md normal)
    assert.equal((await c.get('/api/docs/' + enc('Trabalho/Plano'))).data.content, '# Plano\n\nVer [[Bem-vindo]] #projeto/folha');
    assert.ok(fs.existsSync(path.join(srv.dataDir, 'Trabalho', 'Plano.md')));

    const all = (await r.get('/api/v1/notes')).data;
    assert.equal(all.total, 3);
    assert.deepEqual(all.notes.map((n) => n.path).sort(), ['Bem-vindo', 'Trabalho/Plano', 'Trabalho/Reuniões/Segunda']);
    const paths = async (qs) => (await r.get('/api/v1/notes?' + qs)).data.notes.map((n) => n.path).sort();
    assert.deepEqual(await paths('folder=Trabalho'), ['Trabalho/Plano', 'Trabalho/Reuniões/Segunda']);
    assert.deepEqual(await paths('folder=' + enc('Trabalho/Reuniões')), ['Trabalho/Reuniões/Segunda']);
    assert.deepEqual(await paths('tag=projeto'), ['Trabalho/Plano']);
    assert.deepEqual(await paths('tag=' + enc('#reunião') + '&folder=Trabalho'), ['Trabalho/Reuniões/Segunda']);
    assert.equal((await r.get('/api/v1/notes?limit=1')).data.notes.length, 1);
    assert.equal((await r.get('/api/v1/notes?limit=muitas')).status, 400);

    const got = await r.get(note('Trabalho/Plano'));
    assert.equal(got.status, 200);
    assert.deepEqual([got.data.path, got.data.folder, got.data.tags, got.data.content], ['Trabalho/Plano', 'Trabalho', ['projeto/folha'], '# Plano\n\nVer [[Bem-vindo]] #projeto/folha']);
    assert.equal(got.data.updated, made.data.updated);
    assert.equal(got.headers.get('cache-control'), 'no-store');
    assert.equal((await r.get(note('Nao existe'))).status, 404);
    assert.equal((await r.get('/api/v1/notes/%E0%A4%A')).status, 400);

    assert.deepEqual((await r.get('/api/v1/search?q=cafe')).data.results.map((x) => x.path), ['Trabalho/Reuniões/Segunda']);
    assert.equal((await r.get('/api/v1/search')).status, 400);
    assert.deepEqual((await r.get('/api/v1/tags')).data.tags.map((x) => x.tag).sort(), ['projeto/folha', 'reunião']);
    assert.deepEqual((await r.get(note('Bem-vindo') + '/backlinks')).data.backlinks.map((x) => x.path), ['Trabalho/Plano']);
  });

  await t.test('substituir pede a versão lida, deteta conflitos e deixa a anterior no histórico', async () => {
    const read = (await w.get(note('Trabalho/Plano'))).data;
    assert.equal((await w.put(note('Trabalho/Plano'), { content: 'sem versão' })).status, 400);
    const up = await w.put(note('Trabalho/Plano'), { content: '# Plano v2\n\nVer [[Bem-vindo]]', baseUpdated: read.updated });
    assert.equal(up.status, 200);
    assert.ok(up.data.updated > read.updated);
    const versions = (await c.get('/api/docs/' + enc('Trabalho/Plano') + '/historico')).data;
    assert.equal(versions.length, 1);
    assert.equal((await c.get('/api/docs/' + enc('Trabalho/Plano') + '/historico/' + versions[0].id)).data.content, read.content);
    // entretanto o dono edita na app: a versão que o agente leu já não é a atual
    await sleep(20);
    const mine = await c.put('/api/docs/' + enc('Trabalho/Plano'), { content: 'editado na app', baseUpdated: up.data.updated });
    const conflict = await w.put(note('Trabalho/Plano'), { content: 'por cima', baseUpdated: up.data.updated });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.data.updated, mine.data.updated);
    assert.equal((await c.get('/api/docs/' + enc('Trabalho/Plano'))).data.content, 'editado na app');
    assert.equal((await w.put(note('Nao existe'), { content: 'x', baseUpdated: 1 })).status, 404);
  });

  await t.test('acrescentar junta no fim; as ligações e etiquetas novas contam logo', async () => {
    const a = await w.post(note('Trabalho/Plano') + '/append', { content: '- ver [[Segunda]] #feito' });
    assert.equal(a.status, 200);
    assert.equal((await r.get(note('Trabalho/Plano'))).data.content, 'editado na app\n- ver [[Segunda]] #feito');
    assert.deepEqual((await r.get(note('Trabalho/Reuniões/Segunda') + '/backlinks')).data.backlinks.map((x) => x.path), ['Trabalho/Plano']);
    assert.ok((await r.get('/api/v1/tags')).data.tags.some((x) => x.tag === 'feito'));
    assert.equal((await w.post(note('Trabalho/Plano') + '/append', {})).status, 400);
    assert.equal((await w.post(note('Nao existe') + '/append', { content: 'x' })).status, 404);
    await sleep(20);
    assert.equal((await w.post(note('Trabalho/Plano') + '/append', { content: 'x', baseUpdated: a.data.updated - 5000 })).status, 409);
  });

  await t.test('limites de tamanho e de formato, como na app', async () => {
    assert.equal((await w.post('/api/v1/notes', { path: 'Grande', content: 'x'.repeat(5 * 1024 * 1024 + 10) })).status, 413);
    // acrescentar não pode deixar a nota acima do limite
    await w.post('/api/v1/notes', { path: 'Quase', content: 'x'.repeat(3 * 1024 * 1024) });
    assert.equal((await w.post(note('Quase') + '/append', { content: 'y'.repeat(2 * 1024 * 1024 + 10) })).status, 413);
    assert.equal((await r.get(note('Quase'))).data.content.length, 3 * 1024 * 1024);
    assert.equal((await w.request('POST', '/api/v1/notes', { body: '{nope', headers: { 'Content-Type': 'application/json' } })).status, 400);
    assert.equal((await w.request('POST', '/api/v1/notes', { body: 'path=X', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status, 415);
    assert.equal((await w.request('POST', '/api/v1/notes', { body: '["X"]', headers: { 'Content-Type': 'application/json' } })).status, 400);
    assert.ok(!(await r.get('/api/v1/notes')).data.notes.some((n) => n.path === 'Grande' || n.path === 'X'));
  });

  await t.test('nota do dia: ler ou criar', async () => {
    const date = '2026-03-09';
    assert.equal((await r.get('/api/v1/daily?date=' + date)).status, 404);
    const made = await w.post('/api/v1/daily', { date });
    assert.equal(made.status, 201);
    assert.deepEqual([made.data.path, made.data.created, made.data.content], ['Diário/' + date, true, '# Segunda-feira, 9 de março de 2026\n\n']);
    const again = await w.post('/api/v1/daily', { date });
    assert.equal(again.status, 200);
    assert.equal(again.data.created, false);
    assert.equal((await r.get('/api/v1/daily?date=' + date)).data.content, made.data.content);
    assert.equal((await r.get('/api/v1/daily?date=ontem')).status, 400);
    // a de hoje, na pasta e com o modelo escolhidos nas Definições
    await c.post('/api/docs', { path: 'Modelos/Diário', content: 'Dia {{data}}' });
    await c.put('/api/config', { diario: 'Pessoal/Dias' });
    const today = await w.post('/api/v1/daily', {});
    assert.equal(today.status, 201);
    assert.match(today.data.path, /^Pessoal\/Dias\/\d{4}-\d{2}-\d{2}$/);
    assert.equal(today.data.content, 'Dia ' + today.data.date);
    assert.equal((await r.get('/api/v1/daily')).data.path, today.data.path);
  });

  await t.test('só leitura: lê tudo, não altera nada', async () => {
    const before = JSON.stringify((await c.get('/api/docs')).data.docs.map((d) => [d.path, d.updated]));
    const body = { path: 'Do leitor', content: 'x', baseUpdated: 1 };
    for (const [method, p] of [['POST', '/api/v1/notes'], ['PUT', note('Trabalho/Plano')], ['POST', note('Trabalho/Plano') + '/append'], ['DELETE', note('Trabalho/Plano')], ['POST', '/api/v1/daily']]) {
      const res = await r.request(method, p, method === 'DELETE' ? {} : { json: body });
      assert.equal(res.status, 403, `${method} ${p}`);
      assert.match(res.data.error, /só de leitura/);
    }
    assert.equal(JSON.stringify((await c.get('/api/docs')).data.docs.map((d) => [d.path, d.updated])), before);
  });

  await t.test('apagar só manda para o lixo (e o dono pode restaurar)', async () => {
    const del = await w.del(note('Trabalho/Plano'));
    assert.equal(del.status, 200);
    assert.equal((await r.get(note('Trabalho/Plano'))).status, 404);
    const trash = (await c.get('/api/lixo')).data.items;
    assert.deepEqual(trash.map((x) => [x.trash, x.path]), [[del.data.trash, 'Trabalho/Plano']]);
    assert.equal((await c.post('/api/lixo/restaurar', { trash: del.data.trash })).status, 200);
    assert.equal((await r.get(note('Trabalho/Plano'))).status, 200);
    assert.equal((await w.del(note('Nao existe'))).status, 404);
    // não há como esvaziar o lixo nem apagar pastas pela API
    assert.equal((await w.del('/api/v1/trash')).status, 404);
    assert.equal((await w.del(note('Trabalho'))).status, 404);
  });

  await t.test('pedidos com token ficam fora da regra da origem (não usam cookie)', async () => {
    const other = { headers: { Origin: 'https://outro.example', 'Sec-Fetch-Site': 'cross-site' } };
    assert.equal((await w.post('/api/v1/notes', { path: 'De outra origem', content: 'x' }, other)).status, 201);
    // o mesmo pedido só com o cookie da sessão não passa
    assert.equal((await c.post('/api/v1/notes', { path: 'Com cookie', content: 'x' }, other)).status, 401);
    // e o servidor não autoriza outros sites a usar a API a partir de um browser (sem CORS)
    const pre = await agent(srv.url, null).request('OPTIONS', '/api/v1/notes', { headers: { Origin: 'https://outro.example', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } });
    assert.equal(pre.status, 401);
    assert.equal(pre.headers.get('access-control-allow-origin'), null);
  });
});

test('servidor MCP em /mcp: as mesmas operações como ferramentas', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const w = agent(srv.url, (await newToken(c, 'write')).token);
  const r = agent(srv.url, (await newToken(c, 'read')).token);
  const json = (result) => JSON.parse(result.content[0].text);

  await t.test('ligar: initialize, notificação e lista de ferramentas', async () => {
    const init = await w.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2.0.0' } });
    assert.equal(init.status, 200);
    assert.match(init.headers.get('content-type'), /^application\/json/);
    assert.equal(init.data.result.protocolVersion, '2025-06-18');
    assert.equal(init.data.result.serverInfo.name, 'markton');
    assert.match(init.data.result.serverInfo.version, /^[0-9a-f]{12}$/);
    assert.deepEqual(init.data.result.capabilities, { tools: { listChanged: false } });
    const note = await w.request('POST', '/mcp', { json: { jsonrpc: '2.0', method: 'notifications/initialized' } });
    assert.equal(note.status, 202);
    assert.equal(note.data, '');
    assert.deepEqual((await w.rpc('ping')).data.result, {});
    // (os nomes das ferramentas estão nos testes de lib/mcp.js e do OpenAPI)
    assert.ok((await w.rpc('tools/list')).data.result.tools.some((x) => x.name === 'read_note'));
  });

  await t.test('procurar, ler, criar e atualizar notas', async () => {
    const made = await w.tool('create_note', { path: 'Agentes/Resumo', content: '# Resumo\n\nLigado a [[Bem-vindo]] #agente' });
    assert.equal(made.isError, false);
    assert.deepEqual(json(await w.tool('search_notes', { query: 'resumo' })).results.map((x) => x.path), ['Agentes/Resumo']);
    assert.deepEqual(json(await w.tool('list_notes', { folder: 'Agentes' })).notes.map((x) => x.path), ['Agentes/Resumo']);
    assert.deepEqual(json(await w.tool('list_notes', { tag: 'agente' })).notes.map((x) => x.path), ['Agentes/Resumo']);
    assert.deepEqual(json(await w.tool('list_tags', {})).tags, [{ tag: 'agente', count: 1 }]);
    assert.deepEqual(json(await w.tool('backlinks', { path: 'Bem-vindo' })).backlinks.map((x) => x.path), ['Agentes/Resumo']);
    const read = await w.tool('read_note', { path: 'Agentes/Resumo' });
    assert.equal(read.content[1].text, '# Resumo\n\nLigado a [[Bem-vindo]] #agente');
    const { updated } = json(read);
    assert.equal((await w.tool('update_note', { path: 'Agentes/Resumo', content: '- ponto 1', mode: 'append' })).isError, false);
    // a versão lida já é antiga: conflito, e a nota fica como estava
    await sleep(20);
    const old = await w.tool('update_note', { path: 'Agentes/Resumo', content: 'por cima', mode: 'replace', baseUpdated: updated - 5000 });
    assert.equal(old.isError, true);
    assert.match(old.content[0].text, /mudou/);
    const fresh = json(await w.tool('read_note', { path: 'Agentes/Resumo' }));
    const rep = await w.tool('update_note', { path: 'Agentes/Resumo', content: '# Resumo novo', mode: 'replace', baseUpdated: fresh.updated });
    assert.equal(rep.isError, false);
    // a app vê o que o agente escreveu, com a versão anterior no histórico
    assert.equal((await c.get('/api/docs/' + enc('Agentes/Resumo'))).data.content, '# Resumo novo');
    assert.ok((await c.get('/api/docs/' + enc('Agentes/Resumo') + '/historico')).data.length >= 1);
    const daily = await w.tool('daily_note', { create: true });
    assert.equal(daily.isError, false);
    assert.equal(json(daily).created, true);
    const trash = await w.tool('move_to_trash', { path: 'Agentes/Resumo' });
    assert.equal(trash.isError, false);
    assert.deepEqual((await c.get('/api/lixo')).data.items.map((x) => x.path), ['Agentes/Resumo']);
  });

  await t.test('token só de leitura: sem ferramentas de escrita, e chamá-las não altera nada', async () => {
    const tools = (await r.rpc('tools/list')).data.result.tools;
    assert.deepEqual(tools.map((x) => x.name).sort(), ['backlinks', 'daily_note', 'list_notes', 'list_spaces', 'list_tags', 'list_tasks', 'read_note', 'search_notes']);
    assert.equal(tools.find((x) => x.name === 'daily_note').inputSchema.properties.create, undefined);
    const before = JSON.stringify((await c.get('/api/docs')).data.docs.map((d) => [d.path, d.updated]));
    for (const [name, args] of [['create_note', { path: 'Do leitor', content: 'x' }], ['update_note', { path: 'Bem-vindo', content: 'x', mode: 'append' }], ['move_to_trash', { path: 'Bem-vindo' }], ['daily_note', { date: '2026-01-01', create: true }]]) {
      const res = await r.tool(name, args);
      assert.equal(res.isError, true, name);
      assert.match(res.content[0].text, /só de leitura/);
    }
    assert.equal(JSON.stringify((await c.get('/api/docs')).data.docs.map((d) => [d.path, d.updated])), before);
    assert.equal((await r.tool('read_note', { path: 'Bem-vindo' })).isError, false);
    assert.equal((await r.tool('daily_note', {})).isError, false, 'a nota do dia já existe: lê-a');
  });

  await t.test('transporte: só POST com JSON; erros do protocolo em JSON-RPC', async () => {
    for (const method of ['GET', 'DELETE', 'PUT']) {
      const res = await w.request(method, '/mcp');
      assert.equal(res.status, 405, method);
      assert.equal(res.headers.get('allow'), 'POST');
    }
    const bad = await w.request('POST', '/mcp', { body: '{nope', headers: { 'Content-Type': 'application/json' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.error.code, -32700);
    assert.equal((await w.request('POST', '/mcp', { headers: { 'Content-Type': 'application/json' } })).data.error.code, -32700);
    assert.equal((await w.request('POST', '/mcp', { body: 'jsonrpc=2.0', headers: { 'Content-Type': 'text/plain' } })).status, 415);
    assert.equal((await w.request('POST', '/mcp', { json: { id: 1, method: 'ping' } })).status, 400);
    assert.equal((await w.rpc('resources/list')).data.error.code, -32601);
    assert.equal((await w.rpc('tools/call', { name: 'apagar_tudo', arguments: {} })).data.error.code, -32602);
    const batch = await w.request('POST', '/mcp', { json: [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }] });
    assert.deepEqual(batch.data, [{ jsonrpc: '2.0', id: 1, result: {} }]);
    // um cliente que também aceita SSE recebe JSON na mesma
    const sse = await w.request('POST', '/mcp', { json: { jsonrpc: '2.0', id: 7, method: 'ping' }, headers: { Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' } });
    assert.deepEqual(sse.data, { jsonrpc: '2.0', id: 7, result: {} });
    // sem token: 401, como na API
    const none = await agent(srv.url, null).rpc('tools/list');
    assert.equal(none.status, 401);
    assert.equal(none.headers.get('www-authenticate'), 'Bearer realm="Markton"');
  });
});

test('tokens errados contam para o bloqueio da rede, como no login', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const good = agent(srv.url, (await newToken(c, 'read')).token);
  const revoked = await newToken(c, 'read', 'Revogado');
  await c.post(`/api/seguranca/tokens/${revoked.id}/revogar`, { pass: PASS });
  assert.equal((await good.get('/api/v1')).status, 200);
  // pedidos sem token não são tentativas: não contam
  for (let i = 0; i < 8; i++) assert.equal((await agent(srv.url, null).get('/api/v1')).status, 401);
  assert.equal((await good.get('/api/v1')).status, 200);
  // cinco tokens errados (um deles revogado), na API ou no MCP
  const tries = [fakeToken(), revoked.token, 'nao-e-um-token', fakeToken(), fakeToken()];
  for (const [i, tk] of tries.entries()) {
    const res = i % 2 ? await agent(srv.url, tk).rpc('tools/list') : await agent(srv.url, tk).get('/api/v1/notes');
    assert.equal(res.status, 401, `tentativa ${i + 1}`);
    assert.match(res.data.error, /inválido ou revogado/);
  }
  // a rede fica fechada: nem um token certo passa, nem mais tentativas são avaliadas
  const blocked = await good.get('/api/v1');
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 60);
  assert.match(blocked.data.error, /Demasiadas tentativas/);
  assert.equal((await agent(srv.url, fakeToken()).rpc('tools/list')).status, 429);
  assert.equal((await good.rpc('tools/list')).status, 429);
  // o login é um contador à parte: um agente com um token antigo não fecha a porta ao dono
  const owner = client(srv.url);
  assert.equal((await owner.login()).status, 200);
  assert.equal((await owner.post('/api/seguranca/tokens', { pass: PASS, name: 'Outro', scope: 'read' })).status, 201);
});

test('logins falhados não fecham a API aos agentes', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const good = agent(srv.url, (await newToken(c, 'read')).token);
  const other = client(srv.url);
  for (let i = 0; i < 5; i++) assert.equal((await other.post('/api/login', { user: 'teste', pass: 'errada-errada-errada' })).status, 401);
  assert.equal((await other.post('/api/login', { user: 'teste', pass: PASS })).status, 429);
  assert.equal((await good.get('/api/v1')).status, 200);
});

test('limite de taxa: tantos pedidos por minuto, por token', async (t) => {
  const srv = await startServer({ env: { API_REQUESTS_PER_MIN: '6' } });
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  assert.equal((await c.get('/api/seguranca/tokens')).data.rate, 6);
  const a = agent(srv.url, (await newToken(c, 'write', 'A')).token);
  const b = agent(srv.url, (await newToken(c, 'read', 'B')).token);
  // API e MCP contam para o mesmo limite do token
  for (let i = 0; i < 6; i++) {
    const res = i % 2 ? await a.rpc('ping') : await a.get('/api/v1/notes');
    assert.equal(res.status, 200, `pedido ${i + 1}`);
  }
  const over = await a.get('/api/v1/notes');
  assert.equal(over.status, 429);
  const wait = Number(over.headers.get('retry-after'));
  assert.ok(wait >= 1 && wait <= 60, 'Retry-After em segundos');
  assert.match(over.data.error, /máximo 6 por minuto/);
  assert.equal((await a.rpc('tools/list')).status, 429);
  assert.equal((await a.post('/api/v1/notes', { path: 'A mais', content: 'x' })).status, 429);
  // cada token tem o seu limite, e passar do limite não é uma tentativa falhada
  assert.equal((await b.get('/api/v1/notes')).status, 200);
  assert.ok(!(await b.get('/api/v1/notes')).data.notes.some((n) => n.path === 'A mais'));
  // a app (com sessão) não tem este limite
  for (let i = 0; i < 10; i++) assert.equal((await c.get('/api/docs')).status, 200);
});

test('com ALLOW_NO_AUTH a API e o MCP ficam desligados', async (t) => {
  const srv = await startServer({ env: { AUTH_USER: '', AUTH_PASS: '', ALLOW_NO_AUTH: 'true' } });
  t.after(() => srv.stop());
  const c = client(srv.url);
  assert.equal((await c.get('/api/docs')).status, 200, 'a app funciona sem login');
  for (const a of [agent(srv.url, null), agent(srv.url, fakeToken())]) {
    for (const [method, p] of [['GET', '/api/v1'], ['GET', '/api/v1/notes'], ['POST', '/api/v1/notes'], ['POST', '/mcp'], ['GET', '/mcp']]) {
      const res = await a.request(method, p, method === 'POST' ? { json: { jsonrpc: '2.0', id: 1, method: 'tools/list', path: 'X' } } : {});
      assert.equal(res.status, 404, `${method} ${p}`);
      assert.match(res.data.error, /ALLOW_NO_AUTH/);
    }
  }
  // e não se criam tokens
  assert.equal((await c.post('/api/seguranca/tokens', { pass: PASS, name: 'X', scope: 'read' })).status, 400);
  assert.equal((await c.get('/api/seguranca/tokens')).status, 400);
  assert.ok(!fs.existsSync(path.join(srv.dataDir, '.markton-tokens.json')));
});
