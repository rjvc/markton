'use strict';
// /api/v1/openapi.json no servidor real: quem o pode ler, se a estrutura é OpenAPI 3.1 e se o que lá está é
// mesmo o que o servidor serve (cada rota documentada responde, e o exemplo de cada uma funciona tal como está).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, PASS, enc } = require('../helpers/server');
const { check, METHODS } = require('../helpers/openapi-check');
const { SEED, SPACES } = require('../../lib/api-exemplos');

const shape = (v) => (v === null ? 'null' : Array.isArray(v) ? v.map(shape) : typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])])) : typeof v);

test('openapi.json: com token ou com sessão, e descreve o que o servidor serve', async (t) => {
  const srv = await startServer({ env: { API_REQUESTS_PER_MIN: '100000', TRUST_PROXY: 'true' } });
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const token = async (scope) => (await c.post('/api/seguranca/tokens', { pass: PASS, name: 'Teste ' + scope, scope })).data.token;
  const write = await token('write');
  const read = await token('read');
  // (em português, como a sessão da app nos testes: lingua null não manda Accept-Language, e a resposta vem em inglês)
  const call = async (method, p, { tok = write, json, headers = {}, lingua = 'pt-PT' } = {}) => {
    const h = { ...headers };
    if (lingua) h['Accept-Language'] = lingua;
    if (tok) h.Authorization = 'Bearer ' + tok;
    if (json !== undefined) h['Content-Type'] = 'application/json';
    const res = await fetch(srv.url + p, { method, headers: h, body: json === undefined ? undefined : JSON.stringify(json), redirect: 'manual' });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* não é JSON */ }
    return { status: res.status, headers: res.headers, data };
  };
  const doc = (await call('GET', '/api/v1/openapi.json')).data;

  await t.test('lê-se com qualquer token e com a sessão da app; sem nenhum dos dois, não', async () => {
    const withRead = await call('GET', '/api/v1/openapi.json', { tok: read });
    assert.equal(withRead.status, 200);
    assert.match(withRead.headers.get('content-type'), /^application\/json/);
    assert.deepEqual(withRead.data, doc, 'o documento não depende da permissão do token');
    // a página «API e MCP» da app lê-o com a sessão, sem token
    const withSession = await c.get('/api/v1/openapi.json');
    assert.equal(withSession.status, 200);
    assert.deepEqual(withSession.data, doc);
    // sem token nem sessão; com um token errado, mesmo com sessão (o cabeçalho Authorization manda)
    assert.equal((await call('GET', '/api/v1/openapi.json', { tok: null })).status, 401);
    assert.equal((await c.get('/api/v1/openapi.json', { headers: { Authorization: 'Bearer folha_' + '0'.repeat(64) } })).status, 401);
    // a sessão só abre isto, e só a ler: o resto da API dos agentes continua a pedir token
    for (const p of ['/api/v1', '/api/v1/notes', '/api/v1/search?q=a', '/api/v1/openapi.json/x', '/mcp']) assert.equal((await c.get(p)).status, 401, p);
    assert.equal((await c.post('/api/v1/openapi.json', {})).status, 401);
    assert.equal((await call('POST', '/api/v1/openapi.json', { json: {} })).status, 405);
    // não tem dados do dono: nem notas, nem tokens
    const text = JSON.stringify(doc);
    assert.ok(!text.includes('Bem-vindo') && !text.includes(write) && !text.includes('Teste write'));
  });

  await t.test('estrutura OpenAPI 3.1, com o endereço deste servidor', async () => {
    assert.deepEqual(check(doc), []);
    assert.equal(doc.servers[0].url, srv.url + '/api/v1');
    assert.equal(doc['x-markton'].mcp.url, srv.url + '/mcp');
    assert.equal(doc['x-markton'].limits.requestsPerMinute, 100000);
    assert.equal(doc['x-markton'].limits.badTokens, 5);
    assert.equal(doc['x-markton'].limits.lockMinutes, 15);
    assert.equal(doc['x-markton'].limits.maxNoteBytes, 5 * 1024 * 1024);
    assert.ok(doc['x-markton'].limits.timeZone);
    // atrás de um proxy, o endereço é o que o proxy recebeu
    const proxied = (await call('GET', '/api/v1/openapi.json', { headers: { 'X-Forwarded-Host': 'notes.example.com', 'X-Forwarded-Proto': 'https' } })).data;
    assert.equal(proxied.servers[0].url, 'https://notes.example.com/api/v1');
    assert.match(proxied.paths['/tags'].get['x-codeSamples'][0].source, /^curl "https:\/\/notes\.example\.com\/api\/v1\/tags\?space=Trabalho"/);
  });

  await t.test('as ferramentas documentadas são as que o servidor MCP lista', async () => {
    const list = async (tok) => (await call('POST', '/mcp', { tok, json: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).data.result.tools;
    const documented = doc['x-markton'].mcp.tools;
    const served = await list(write);
    assert.deepEqual(documented.map((x) => x.name), served.map((x) => x.name));
    for (const s of served) assert.deepEqual(documented.find((d) => d.name === s.name).inputSchema, s.inputSchema, s.name);
    // e as de leitura são as que um token só de leitura vê
    assert.deepEqual(documented.filter((d) => d.permission === 'read').map((d) => d.name), (await list(read)).map((x) => x.name));
  });

  // Repõe o caderno dos exemplos (as notas de SEED, e nada do que os exemplos criam)
  const reset = async () => {
    // (com a sessão da app, os caminhos são desde a raiz dos dados; na API dos agentes, dentro de cada espaço)
    for (const p of ['Trabalho/Ideias', 'Diário/2026-12-08', ...Object.keys(SEED)]) await c.del('/api/docs/' + enc(p));
    for (const [p, content] of Object.entries(SEED)) assert.equal((await c.post('/api/docs', { path: p, content })).status, 201, p);
    // as pastas que são espaços (faz-se na app, com a sessão: a API dos agentes só os lê)
    for (const s of SPACES) assert.equal((await c.post('/api/pastas/' + enc(s) + '/espaco', { on: true })).status, 200, s);
  };

  await t.test('cada rota documentada é servida, e o exemplo de cada uma funciona tal como está', async () => {
    await call('DELETE', '/api/v1/notes/' + enc('Bem-vindo')); // a nota de boas-vindas tem tarefas e etiquetas
    const base = new URL(doc.servers[0].url).pathname;
    let n = 0;
    for (const [p, item] of Object.entries(doc.paths)) {
      for (const method of METHODS.filter((m) => item[m])) {
        const op = item[method];
        const label = `${method.toUpperCase()} ${p}`;
        await reset();
        const params = op.parameters || [];
        let url = base + (p === '/' ? '' : p.replace(/\{(\w+)\}/g, (m, k) => enc(params.find((x) => x.in === 'path' && x.name === k).example)));
        const qs = params.filter((x) => x.in === 'query' && x.example !== undefined).map((x) => `${enc(x.name)}=${enc(x.example)}`);
        if (qs.length) url += '?' + qs.join('&');
        let json = op.requestBody ? { ...op.requestBody.content['application/json'].example } : undefined;
        // "baseUpdated" é a versão lida: no exemplo é um número qualquer, aqui lê-se a verdadeira
        if (json && 'baseUpdated' in json) json.baseUpdated = (await call('GET', url)).data.updated;
        const r = await call(method.toUpperCase(), url, { json });
        const success = Object.keys(op.responses).filter((code) => code < 300);
        assert.ok(success.includes(String(r.status)), `${label}: respondeu ${r.status} (${JSON.stringify(r.data).slice(0, 200)}), a documentação diz ${success.join(' ou ')}`);
        const example = op.responses[r.status].content['application/json'].example;
        if (p !== '/openapi.json') {
          assert.ok(example, `${label}: sem exemplo de resposta`);
          const sorted = (v) => JSON.parse(JSON.stringify(v, (k, x) => (Array.isArray(x) && x.every((e) => e && typeof e.path === 'string') ? [...x].sort((a, b) => a.path.localeCompare(b.path)) : x)));
          // a nota do dia criada agora leva o modelo que houver no servidor: o texto pode ter outras etiquetas
          if (op.operationId !== 'check_token') assert.deepEqual(shape(sorted(r.data)), shape(sorted(example)), `${label}: a resposta não tem a forma do exemplo`);
          else assert.deepEqual(r.data, { name: 'Markton', api: 1, token: { name: 'Teste write', scope: 'write' } });
        }
        // o mesmo pedido com um token só de leitura: passa se a rota for de leitura, 403 se for de escrita
        await reset();
        if (json && 'baseUpdated' in json) json.baseUpdated = (await call('GET', url)).data.updated;
        const asReader = await call(method.toUpperCase(), url, { tok: read, json });
        if (op['x-permission'] === 'write') assert.equal(asReader.status, 403, `${label}: um token só de leitura não devia passar`);
        else assert.ok(asReader.status < 300, `${label}: um token só de leitura devia passar (${asReader.status})`);
        // sem token: 401, com o corpo de erro documentado
        const anon = await call(method.toUpperCase(), url, { tok: null, json });
        assert.equal(anon.status, 401, label);
        assert.equal(typeof anon.data.error, 'string');
        n++;
      }
    }
    assert.equal(n, 16, 'todas as rotas foram exercitadas');
  });

  await t.test('os erros documentados são os que o servidor dá', async () => {
    await reset();
    const errors = new Map(doc['x-markton'].errors.map((e) => [e.status, e]));
    const got = {
      400: await call('POST', '/api/v1/notes/' + enc('Plano') + '/append?space=Trabalho', { json: {} }),
      401: await call('GET', '/api/v1/tags', { tok: null }),
      403: await call('DELETE', '/api/v1/notes/' + enc('Trabalho/Plano'), { tok: read }),
      404: await call('GET', '/api/v1/notes/' + enc('Não existe')),
      405: await call('PATCH', '/api/v1/notes/' + enc('Trabalho/Plano'), { json: {} }),
      409: await call('PUT', '/api/v1/notes/' + enc('Plano') + '?space=Trabalho', { json: { content: 'x', baseUpdated: 1 } }),
      413: await call('POST', '/api/v1/tasks/complete', { json: { path: 'Trabalho/Plano', line: 3, text: 'x'.repeat(70 * 1024) } }),
      415: await (async () => {
        const res = await fetch(srv.url + '/api/v1/notes', { method: 'POST', headers: { Authorization: 'Bearer ' + write, 'Content-Type': 'text/plain' }, body: '{"path":"X"}' });
        return { status: res.status, headers: res.headers, data: await res.json() };
      })()
    };
    for (const [status, r] of Object.entries(got)) {
      assert.equal(r.status, Number(status), `${status}: ${JSON.stringify(r.data)}`);
      assert.equal(typeof r.data.error, 'string', status);
      assert.ok(errors.has(Number(status)), `${status} não está na tabela dos erros`);
    }
    assert.equal(got[400].data.error, errors.get(400).example.error);
    assert.equal(got[403].data.error, errors.get(403).example.error);
    assert.equal(got[404].data.error, errors.get(404).example.error);
    assert.equal(got[409].data.error, errors.get(409).example.error);
    assert.equal(typeof got[409].data.updated, 'number', 'o conflito traz a versão atual');
    assert.deepEqual(got[405].headers.get('allow').split(', ').sort(), ['DELETE', 'GET', 'PUT']);
    // 429 fica para o fim: tokens errados a mais fecham a API a esta rede
    for (let i = 0; i < 5; i++) await call('GET', '/api/v1', { tok: 'markton_' + 'f'.repeat(64) });
    const locked = await call('GET', '/api/v1');
    assert.equal(locked.status, 429);
    assert.ok(Number(locked.headers.get('retry-after')) > 0);
    assert.ok(errors.has(429));
  });
});

test('openapi.json: com ALLOW_NO_AUTH a API está desligada, e a descrição também', async (t) => {
  const srv = await startServer({ env: { AUTH_USER: '', AUTH_PASS: '', ALLOW_NO_AUTH: 'true' } });
  t.after(() => srv.stop());
  // (sem Accept-Language, em inglês; com ele, na língua pedida)
  const r = await fetch(srv.url + '/api/v1/openapi.json');
  assert.equal(r.status, 404);
  assert.match((await r.json()).error, /are off/);
  const pt = await fetch(srv.url + '/api/v1/openapi.json', { headers: { 'Accept-Language': 'pt-PT' } });
  assert.equal(pt.status, 404);
  assert.match((await pt.json()).error, /desligados/);
});
