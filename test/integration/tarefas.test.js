'use strict';
// Tarefas (- [ ]) de todas as notas: na API REST (/api/v1/tasks), no servidor MCP (list_tasks, complete_task)
// e nos endereços que a app usa (/api/tarefas), que são as mesmas operações.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, PASS, enc } = require('../helpers/server');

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
    async tool(name, args) {
      const r = await request('POST', '/mcp', { json: { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } } });
      assert.equal(r.status, 200);
      return r.data.result;
    }
  };
}
const newToken = async (c, scope) => {
  const r = await c.post('/api/seguranca/tokens', { pass: PASS, name: 'Agente ' + scope, scope });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.token;
};
const pad2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const dayFrom = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const TODAY = dayFrom(0);
const YESTERDAY = dayFrom(-1);
const NEXT = dayFrom(30);

const COMPRAS = `# Compras\n\n- [ ] leite @${TODAY} #casa\n- [x] pão 📅 ${YESTERDAY}\n- [ ] sem data\n\n\`\`\`\n- [ ] em código\n\`\`\`\n`;
const FOLHA = `- [ ] rever o PR #projeto/folha 📅 ${YESTERDAY}\n- [ ] publicar @${NEXT}\n`;

async function setup(t) {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  // a nota de boas-vindas não tem tarefas por fazer que baralhem as contas
  await c.del('/api/docs/' + enc('Bem-vindo'));
  assert.equal((await c.post('/api/docs', { path: 'Casa/Compras', content: COMPRAS })).status, 201);
  assert.equal((await c.post('/api/docs', { path: 'Trabalho/Folha', content: FOLHA })).status, 201);
  assert.equal((await c.post('/api/docs', { path: 'Modelos/Reunião', content: '- [ ] do modelo\n' })).status, 201);
  const w = agent(srv.url, await newToken(c, 'write'));
  const r = agent(srv.url, await newToken(c, 'read'));
  const content = async (p) => (await c.get('/api/docs/' + enc(p))).data.content;
  return { srv, c, w, r, content };
}
const lines = (data) => data.tasks.map((x) => `${x.name}:${x.line}`);

test('API REST /api/v1/tasks: listar com filtros e marcar como feita', async (t) => {
  const { w, r, c, content } = await setup(t);

  await t.test('listar: por data, só as que estão por fazer; os dois tipos de token leem', async () => {
    for (const a of [w, r]) {
      const res = await a.get('/api/v1/tasks');
      assert.equal(res.status, 200);
      assert.equal(res.data.today, TODAY);
      assert.equal(res.data.total, 4);
      assert.deepEqual(lines(res.data), ['Folha:1', 'Compras:3', 'Folha:2', 'Compras:5']);
    }
    const first = (await r.get('/api/v1/tasks')).data.tasks[0];
    assert.deepEqual(first, { path: 'Trabalho/Folha', name: 'Folha', folder: 'Trabalho', line: 1, text: `rever o PR #projeto/folha 📅 ${YESTERDAY}`, done: false, due: YESTERDAY, tags: ['projeto/folha'], overdue: true });
  });

  await t.test('filtros: estado, etiqueta, pasta e intervalo de datas', async () => {
    const q = async (qs) => { const res = await r.get('/api/v1/tasks?' + qs); assert.equal(res.status, 200, qs); return lines(res.data); };
    assert.deepEqual(await q('status=done'), ['Compras:4']);
    assert.deepEqual(await q('status=all'), ['Compras:4', 'Folha:1', 'Compras:3', 'Folha:2', 'Compras:5']);
    assert.deepEqual(await q('tag=' + enc('#projeto')), ['Folha:1']);
    assert.deepEqual(await q('tag=casa'), ['Compras:3']);
    assert.deepEqual(await q('folder=Trabalho'), ['Folha:1', 'Folha:2']);
    assert.deepEqual(await q(`to=${TODAY}`), ['Folha:1', 'Compras:3'], 'atrasadas e de hoje');
    assert.deepEqual(await q(`from=${TODAY}&to=${TODAY}`), ['Compras:3']);
    assert.deepEqual(await q(`from=${NEXT}`), ['Folha:2']);
    assert.deepEqual(await q('status=all&limit=2&offset=1'), ['Folha:1', 'Compras:3']);
    for (const bad of ['status=feitas', 'from=ontem', 'to=2026-02-30', `from=${NEXT}&to=${TODAY}`, 'limit=muitas']) {
      assert.equal((await r.get('/api/v1/tasks?' + bad)).status, 400, bad);
    }
    assert.equal((await w.post('/api/v1/tasks', {})).status, 405);
  });

  await t.test('marcar como feita: altera a nota e deixa a versão anterior no histórico', async () => {
    const res = await w.post('/api/v1/tasks/complete', { path: 'Casa/Compras', line: 3, text: `leite @${TODAY} #casa` });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.deepEqual([res.data.path, res.data.line, res.data.done], ['Casa/Compras', 3, true]);
    assert.equal(await content('Casa/Compras'), COMPRAS.replace('- [ ] leite', '- [x] leite'));
    const hist = (await c.get('/api/docs/' + enc('Casa/Compras') + '/historico')).data;
    assert.equal(hist.length, 1);
    assert.equal((await c.get('/api/docs/' + enc('Casa/Compras') + '/historico/' + hist[0].id)).data.content, COMPRAS);
    assert.deepEqual(lines((await r.get('/api/v1/tasks')).data), ['Folha:1', 'Folha:2', 'Compras:5']);
    // desfazer
    const undo = await w.post('/api/v1/tasks/complete', { path: 'Casa/Compras', line: 3, text: `leite @${TODAY} #casa`, done: false });
    assert.equal(undo.data.done, false);
    assert.equal(await content('Casa/Compras'), COMPRAS);
  });

  await t.test('conflito: se a nota mudou e a linha já é outra coisa, nada é alterado', async () => {
    const doc = (await c.get('/api/docs/' + enc('Trabalho/Folha'))).data;
    const moved = 'Notas da semana\n\n' + FOLHA;
    assert.equal((await c.put('/api/docs/' + enc('Trabalho/Folha'), { content: moved, baseUpdated: doc.updated })).status, 200);
    const res = await w.post('/api/v1/tasks/complete', { path: 'Trabalho/Folha', line: 1, text: `rever o PR #projeto/folha 📅 ${YESTERDAY}` });
    assert.equal(res.status, 409);
    assert.match(res.data.error, /mudou/);
    assert.equal(await content('Trabalho/Folha'), moved);
    // depois de voltar a listar, a linha certa funciona
    const again = (await r.get('/api/v1/tasks?folder=Trabalho')).data.tasks[0];
    assert.equal(again.line, 3);
    assert.equal((await w.post('/api/v1/tasks/complete', { path: again.path, line: again.line, text: again.text })).status, 200);
    assert.equal(await content('Trabalho/Folha'), moved.replace('- [ ] rever', '- [x] rever'));
    assert.equal((await w.post('/api/v1/tasks/complete', { path: 'Nao existe', line: 1, text: 'x' })).status, 404);
    for (const bad of [{ line: 1, text: 'x' }, { path: 'Casa/Compras', line: 'três', text: 'x' }, { path: 'Casa/Compras', line: 3 }]) {
      assert.equal((await w.post('/api/v1/tasks/complete', bad)).status, 400, JSON.stringify(bad));
    }
  });

  await t.test('um token só de leitura lista mas não marca', async () => {
    const before = await content('Casa/Compras');
    const res = await r.post('/api/v1/tasks/complete', { path: 'Casa/Compras', line: 5, text: 'sem data' });
    assert.equal(res.status, 403);
    assert.match(res.data.error, /só de leitura/);
    assert.equal(await content('Casa/Compras'), before);
  });
});

test('servidor MCP: list_tasks e complete_task', async (t) => {
  const { w, r, content } = await setup(t);
  const json = (result) => JSON.parse(result.content[0].text);

  const listed = await r.tool('list_tasks', {});
  assert.equal(listed.isError, false);
  assert.equal(json(listed).today, TODAY);
  assert.deepEqual(lines(json(listed)), ['Folha:1', 'Compras:3', 'Folha:2', 'Compras:5']);
  assert.deepEqual(lines(json(await r.tool('list_tasks', { status: 'done', folder: 'Casa' }))), ['Compras:4']);
  assert.deepEqual(lines(json(await r.tool('list_tasks', { to: TODAY, tag: 'projeto' }))), ['Folha:1']);
  const badFilter = await r.tool('list_tasks', { from: 'amanhã' });
  assert.equal(badFilter.isError, true);
  assert.match(badFilter.content[0].text, /AAAA-MM-DD/);

  const task = json(listed).tasks[1];
  const done = await w.tool('complete_task', { path: task.path, line: task.line, text: task.text });
  assert.equal(done.isError, false);
  assert.equal(json(done).done, true);
  assert.equal(await content('Casa/Compras'), COMPRAS.replace('- [ ] leite', '- [x] leite'));

  // a mesma chamada com a linha errada: o erro vai no resultado, para o modelo o ler
  const stale = await w.tool('complete_task', { path: task.path, line: task.line + 1, text: task.text });
  assert.equal(stale.isError, true);
  assert.match(stale.content[0].text, /mudou/);

  // só leitura: a ferramenta não aparece e chamá-la não altera nada
  const denied = await r.tool('complete_task', { path: 'Casa/Compras', line: 5, text: 'sem data' });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /só de leitura/);
  assert.equal(await content('Casa/Compras'), COMPRAS.replace('- [ ] leite', '- [x] leite'));
});

test('na app: /api/tarefas pede sessão e marcar como feita segue as regras das escritas', async (t) => {
  const { srv, c, w, content } = await setup(t);

  await t.test('listar: por estado', async () => {
    const open = await c.get('/api/tarefas?espaco=');
    assert.equal(open.status, 200);
    assert.equal(open.headers.get('cache-control'), 'no-store');
    assert.deepEqual(lines(open.data), ['Folha:1', 'Compras:3', 'Folha:2', 'Compras:5']);
    assert.deepEqual(lines((await c.get('/api/tarefas?estado=abertas&espaco=')).data), ['Folha:1', 'Compras:3', 'Folha:2', 'Compras:5']);
    assert.deepEqual(lines((await c.get('/api/tarefas?estado=feitas&espaco=')).data), ['Compras:4']);
    assert.equal((await c.get('/api/tarefas?estado=todas&espaco=')).data.total, 5);
    assert.equal((await c.get('/api/tarefas?estado=outro&espaco=')).status, 400);
    assert.equal((await c.post('/api/tarefas', {})).status, 405);
  });

  await t.test('marcar e desmarcar', async () => {
    const res = await c.post('/api/tarefas/concluir', { path: 'Casa/Compras', line: 5, text: 'sem data', done: true });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.done, true);
    assert.equal(await content('Casa/Compras'), COMPRAS.replace('- [ ] sem data', '- [x] sem data'));
    assert.equal((await c.get('/api/docs/' + enc('Casa/Compras') + '/historico')).data.length, 1);
    assert.equal((await c.post('/api/tarefas/concluir', { path: 'Casa/Compras', line: 5, text: 'sem data', done: false })).data.done, false);
    assert.equal(await content('Casa/Compras'), COMPRAS);
    // a linha já não é essa tarefa: conflito
    const stale = await c.post('/api/tarefas/concluir', { path: 'Casa/Compras', line: 4, text: 'sem data', done: true });
    assert.equal(stale.status, 409);
    assert.match(stale.data.error, /mudou/);
    assert.equal(await content('Casa/Compras'), COMPRAS);
    assert.equal((await c.request('GET', '/api/tarefas/concluir')).status, 405);
  });

  await t.test('sem sessão, de outro site ou com um token de API: não', async () => {
    const anon = client(srv.url);
    assert.equal((await anon.get('/api/tarefas')).status, 401);
    assert.equal((await anon.post('/api/tarefas/concluir', { path: 'Casa/Compras', line: 5, text: 'sem data' })).status, 401);
    const cross = await c.post('/api/tarefas/concluir', { path: 'Casa/Compras', line: 5, text: 'sem data' }, { headers: { Origin: 'https://evil.example' } });
    assert.equal(cross.status, 403);
    // o token de API serve em /api/v1 e /mcp, não nos endereços da app
    assert.equal((await w.get('/api/tarefas')).status, 401);
    assert.equal((await w.post('/api/tarefas/concluir', { path: 'Casa/Compras', line: 5, text: 'sem data' })).status, 401);
    assert.equal(await content('Casa/Compras'), COMPRAS);
  });

  await t.test('as regras das tarefas (js/tarefas.js) servem-se sem sessão: a página pública de uma nota usa-as para as datas', async () => {
    const res = await client(srv.url).request('GET', '/js/tarefas.js');
    assert.equal(res.status, 200);
    assert.match(res.data, /parseTasks/);
    const page = await client(srv.url).request('GET', '/share.html');
    assert.match(page.data, /\/js\/tarefas\.js/);
  });
});
