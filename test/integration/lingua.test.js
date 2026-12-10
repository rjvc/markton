'use strict';
// A língua das respostas do servidor: a do cookie das Definições (markton-lingua) ou a do Accept-Language; sem
// nenhum dos dois (um agente, um script), inglês. Vale para os erros, o OpenAPI e as ferramentas do MCP.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client, PASS } = require('../helpers/server');

test('língua das respostas: inglês por omissão, português com Accept-Language ou com o cookie', async (t) => {
  const srv = await startServer({ env: { API_REQUESTS_PER_MIN: '100000' } });
  t.after(() => srv.stop());
  const en = client(srv.url, { lingua: null });
  const pt = client(srv.url, { lingua: 'pt-PT' });

  await t.test('sem sessão: 401', async () => {
    assert.deepEqual([(await en.get('/api/docs')).status, (await en.get('/api/docs')).data.error], [401, 'Your session expired. Sign in again.']);
    assert.equal((await pt.get('/api/docs')).data.error, 'Sessão expirada. Entra de novo.');
    // o cookie da escolha nas Definições ganha ao Accept-Language
    const r = await en.get('/api/docs', { headers: { Cookie: 'markton-lingua=pt-PT', 'Accept-Language': 'en' } });
    assert.equal(r.data.error, 'Sessão expirada. Entra de novo.');
  });

  await t.test('login com a password errada', async () => {
    const a = await en.post('/api/login', { user: 'ninguem', pass: 'errada' });
    assert.equal(a.status, 401);
    assert.equal(a.data.error, 'Wrong username or password.');
    const b = await pt.post('/api/login', { user: 'ninguem', pass: 'errada' });
    assert.equal(b.data.error, 'Utilizador ou password incorretos.');
  });

  await t.test('ligação pública que não existe', async () => {
    const a = await en.get('/api/publico/naoexiste123');
    assert.deepEqual([a.status, a.data.error], [404, "This link doesn't exist or has expired."]);
    assert.equal((await pt.get('/api/publico/naoexiste123')).data.error, 'Esta ligação não existe ou expirou.');
    assert.equal((await en.get('/p/naoexiste123/media/x.png')).data, 'Not found');
    assert.equal((await pt.get('/p/naoexiste123/media/x.png')).data, 'Não encontrado');
  });

  // Um token de escrita, criado com a sessão da app
  const app = client(srv.url);
  await app.login();
  const token = (await app.post('/api/seguranca/tokens', { pass: PASS, name: 'Língua', scope: 'write' })).data.token;
  const agent = (lingua) => async (method, p, json) => {
    const h = { Authorization: 'Bearer ' + token };
    if (lingua) h['Accept-Language'] = lingua;
    if (json !== undefined) h['Content-Type'] = 'application/json';
    const res = await fetch(srv.url + p, { method, headers: h, body: json === undefined ? undefined : JSON.stringify(json) });
    return { status: res.status, data: await res.json() };
  };
  const agEn = agent(null);
  const agPt = agent('pt-PT,pt;q=0.9,en;q=0.5');

  await t.test('um erro da API', async () => {
    assert.deepEqual(await agEn('GET', '/api/v1/notes/' + encodeURIComponent('Não existe')), { status: 404, data: { error: 'Note not found.' } });
    assert.deepEqual(await agPt('GET', '/api/v1/notes/' + encodeURIComponent('Não existe')), { status: 404, data: { error: 'Documento não encontrado.' } });
    assert.equal((await agEn('PUT', '/api/v1/notes/X', { content: 'x' })).data.error, 'To replace, give "baseUpdated": the "updated" value you got when reading the note.');
    assert.equal((await agPt('PUT', '/api/v1/notes/X', { content: 'x' })).data.error, 'Para substituir, indica "baseUpdated": o valor "updated" que recebeste ao ler a nota.');
    // sem token
    const sem = await fetch(srv.url + '/api/v1/notes');
    assert.deepEqual([sem.status, (await sem.json()).error], [401, 'Missing API token ("Authorization: Bearer <token>" header).']);
  });

  await t.test('o espaço principal acha-se pelo nome por omissão de qualquer língua (os agentes que usavam «Pessoal» continuam a funcionar)', async () => {
    for (const nome of ['Pessoal', 'Personal', 'pessoal']) {
      for (const ag of [agEn, agPt]) assert.equal((await ag('GET', '/api/v1/notes?space=' + encodeURIComponent(nome))).status, 200, nome);
    }
    assert.equal((await agEn('GET', '/api/v1/notes?space=Nada')).status, 400);
  });

  await t.test('OpenAPI', async () => {
    const a = (await agEn('GET', '/api/v1/openapi.json')).data;
    const b = (await agPt('GET', '/api/v1/openapi.json')).data;
    assert.equal(a['x-markton'].lang, 'en');
    assert.equal(b['x-markton'].lang, 'pt-PT');
    assert.equal(a.paths['/notes'].post.summary, 'Create a note');
    assert.equal(b.paths['/notes'].post.summary, 'Criar uma nota');
    assert.equal(a['x-markton'].errors.find((e) => e.status === 409).title, 'Conflict');
    assert.equal(b['x-markton'].errors.find((e) => e.status === 409).title, 'Conflito');
    // a página «API e MCP» lê-o com a sessão: vem na língua do cookie
    app.jar.set('markton-lingua', 'en');
    assert.equal((await app.get('/api/v1/openapi.json')).data['x-markton'].lang, 'en', 'o cookie ganha ao Accept-Language');
    app.jar.delete('markton-lingua');
    assert.equal((await app.get('/api/v1/openapi.json')).data['x-markton'].lang, 'pt-PT');
  });

  await t.test('MCP: ferramentas e erros', async () => {
    const list = async (ag) => (await ag('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).data.result.tools;
    assert.equal((await list(agEn)).find((x) => x.name === 'read_note').title, 'Read a note');
    assert.equal((await list(agPt)).find((x) => x.name === 'read_note').title, 'Ler uma nota');
    const call = async (ag) => (await ag('POST', '/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'read_note', arguments: { path: 'Não existe' } } })).data.result;
    assert.deepEqual(await call(agEn), { content: [{ type: 'text', text: 'Note not found.' }], isError: true });
    assert.deepEqual(await call(agPt), { content: [{ type: 'text', text: 'Documento não encontrado.' }], isError: true });
    const init = async (ag) => (await ag('POST', '/mcp', { jsonrpc: '2.0', id: 3, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).data.result.instructions;
    assert.match(await init(agEn), /^Markton is the owner's notebook/);
    assert.match(await init(agPt), /^Markton é o caderno de notas do dono/);
  });
});

test('sem autenticação, um pedido por outro nome: 421 na língua do pedido', async (t) => {
  const srv = await startServer({ env: { AUTH_USER: '', AUTH_PASS: '', ALLOW_NO_AUTH: 'true' } });
  t.after(() => srv.stop());
  // (o fetch não deixa mudar o Host: vai por http.request)
  const pedir = (lingua) => new Promise((resolve, reject) => {
    const req = http.request(srv.url + '/', { headers: { Host: 'evil.example', ...(lingua ? { 'Accept-Language': lingua } : {}) } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve([res.statusCode, body]));
    });
    req.on('error', reject);
    req.end();
  });
  assert.deepEqual(await pedir(null), [421, 'This server runs without authentication and only answers localhost (or the PUBLIC_URL address).']);
  assert.deepEqual(await pedir('pt-PT'), [421, 'Este servidor corre sem autenticação e só responde a localhost (ou ao endereço de PUBLIC_URL).']);
});
