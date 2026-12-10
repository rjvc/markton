'use strict';
// Propriedades das notas (frontmatter) na API REST (/api/v1), no servidor MCP e nos endereços da app:
// vêm na leitura, filtram a listagem, contam como etiquetas e nunca vão para a página pública.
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
    put: (p, json, o = {}) => request('PUT', p, { ...o, json }),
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

const ALFA = '---\nestado: ativo\ncliente: Alfa Lda\ndata: 2026-01-15\nvalor: 1200\nurgente: true\ntags: [cliente, zona/norte]\n# comentário\n---\n\n# Alfa\n\nTexto com #extra.\n\n- [ ] Ligar\n';
const BETA = '---\nEstado: Ativo\nvalor: 300\nurgente: false\nzonas:\n  - sul\n  - centro\n---\n\n# Beta\n';
const GAMA = '---\nestado: fechado\ndata: 2025-11-20\nnotas:\n---\n\n# Gama\n';
const ALFA_PROPS = { estado: 'ativo', cliente: 'Alfa Lda', data: '2026-01-15', valor: 1200, urgente: true, tags: ['cliente', 'zona/norte'] };

async function setup(t) {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  await c.del('/api/docs/' + enc('Bem-vindo'));
  for (const [p, content] of [['Clientes/Alfa', ALFA], ['Clientes/Beta', BETA], ['Clientes/Antigos/Gama', GAMA], ['Sem propriedades', '---\n\nSó uma linha horizontal.\n']]) {
    assert.equal((await c.post('/api/docs', { path: p, content })).status, 201);
  }
  const w = agent(srv.url, await newToken(c, 'write'));
  const r = agent(srv.url, await newToken(c, 'read'));
  return { srv, c, w, r };
}
const paths = (data) => data.notes.map((n) => n.path).sort();

test('API REST /api/v1: as propriedades vêm na leitura e filtram a listagem', async (t) => {
  const { w, r, c } = await setup(t);

  await t.test('ler: properties com os valores já lidos (números, datas, listas); o conteúdo vem tal como foi escrito', async () => {
    for (const a of [w, r]) {
      const res = await a.get('/api/v1/notes/' + enc('Clientes/Alfa'));
      assert.equal(res.status, 200);
      assert.deepEqual(res.data.properties, ALFA_PROPS);
      assert.equal(res.data.content, ALFA);
      assert.deepEqual(res.data.tags, ['cliente', 'zona/norte', 'extra'], '"tags:" conta como etiquetas, antes das do texto');
    }
    assert.deepEqual((await r.get('/api/v1/notes/' + enc('Clientes/Beta'))).data.properties, { Estado: 'Ativo', valor: 300, urgente: false, zonas: ['sul', 'centro'] });
    assert.deepEqual((await r.get('/api/v1/notes/' + enc('Clientes/Antigos/Gama'))).data.properties, { estado: 'fechado', data: '2025-11-20', notas: null });
    assert.deepEqual((await r.get('/api/v1/notes/' + enc('Sem propriedades'))).data.properties, {});
  });

  await t.test('listar: cada nota traz as propriedades; property=chave:valor filtra (todas têm de bater)', async () => {
    const all = (await r.get('/api/v1/notes')).data;
    assert.equal(all.total, 4);
    assert.deepEqual(all.notes.find((n) => n.path === 'Clientes/Alfa').properties, ALFA_PROPS);
    assert.deepEqual(all.notes.find((n) => n.path === 'Sem propriedades').properties, {});
    const list = async (query) => { const res = await r.get('/api/v1/notes?' + query); assert.equal(res.status, 200, JSON.stringify(res.data)); return paths(res.data); };
    assert.deepEqual(await list('property=' + enc('estado:ativo')), ['Clientes/Alfa', 'Clientes/Beta'], 'sem distinguir maiúsculas, nem na chave nem no valor');
    assert.deepEqual(await list('property=' + enc('estado:fechado')), ['Clientes/Antigos/Gama']);
    assert.deepEqual(await list('property=' + enc('estado:ativo') + '&property=' + enc('valor:300')), ['Clientes/Beta']);
    assert.deepEqual(await list('property=' + enc('urgente:true')), ['Clientes/Alfa']);
    assert.deepEqual(await list('property=' + enc('urgente:false')), ['Clientes/Beta']);
    assert.deepEqual(await list('property=' + enc('data:2026-01-15')), ['Clientes/Alfa']);
    assert.deepEqual(await list('property=' + enc('data:2026-01')), [], 'o valor inteiro, não um bocado');
    assert.deepEqual(await list('property=' + enc('zonas:sul')), ['Clientes/Beta'], 'numa lista basta um item');
    assert.deepEqual(await list('property=' + enc('cliente:Alfa Lda')), ['Clientes/Alfa']);
    // sem valor: as notas que não têm a propriedade (ou a têm vazia)
    assert.deepEqual(await list('property=' + enc('notas:')), ['Clientes/Alfa', 'Clientes/Antigos/Gama', 'Clientes/Beta', 'Sem propriedades']);
    assert.deepEqual(await list('property=' + enc('valor:')), ['Clientes/Antigos/Gama', 'Sem propriedades']);
    // com os outros filtros
    assert.deepEqual(await list('folder=Clientes&property=' + enc('estado:fechado')), ['Clientes/Antigos/Gama']);
    assert.deepEqual(await list('folder=' + enc('Clientes/Antigos') + '&property=' + enc('estado:ativo')), []);
    assert.deepEqual(await list('tag=zona&property=' + enc('estado:ativo')), ['Clientes/Alfa']);
    const page = (await r.get('/api/v1/notes?limit=1&property=' + enc('estado:ativo'))).data;
    assert.deepEqual([page.total, page.notes.length], [2, 1]);
    // um filtro mal escrito é um erro, não «todas as notas»
    assert.equal((await r.get('/api/v1/notes?property=estado')).status, 400);
    assert.equal((await r.get('/api/v1/notes?property=' + enc(':ativo'))).status, 400);
    assert.equal((await r.get('/api/v1/notes?property=' + enc('__proto__:x'))).status, 200);
  });

  await t.test('escrever: o frontmatter é guardado tal como vem e as propriedades acompanham', async () => {
    const content = '---\nestado:   rascunho   # a rever\ntags:\n  - novo\n---\ncorpo\n';
    const made = await w.post('/api/v1/notes', { path: 'Clientes/Delta', content });
    assert.equal(made.status, 201, JSON.stringify(made.data));
    assert.deepEqual((await r.get('/api/v1/notes/' + enc('Clientes/Delta'))).data.properties, { estado: 'rascunho', tags: ['novo'] });
    assert.equal((await c.get('/api/docs/' + enc('Clientes/Delta'))).data.content, content, 'o .md fica exatamente como foi escrito');
    assert.deepEqual(paths((await r.get('/api/v1/notes?property=' + enc('estado:rascunho'))).data), ['Clientes/Delta']);
    assert.deepEqual(paths((await r.get('/api/v1/notes?tag=novo')).data), ['Clientes/Delta']);
    // acrescentar texto não mexe nas propriedades
    const more = await w.post('/api/v1/notes/' + enc('Clientes/Delta') + '/append', { content: 'mais uma linha' });
    assert.equal(more.status, 200, JSON.stringify(more.data));
    assert.deepEqual((await r.get('/api/v1/notes/' + enc('Clientes/Delta'))).data.properties, { estado: 'rascunho', tags: ['novo'] });
    assert.ok((await c.get('/api/docs/' + enc('Clientes/Delta'))).data.content.startsWith(content));
  });
});

test('servidor MCP: read_note devolve properties e list_notes filtra por properties', async (t) => {
  const { r } = await setup(t);
  const data = (res) => { assert.notEqual(res.isError, true, JSON.stringify(res)); return JSON.parse(res.content[0].text); };

  const note = await r.tool('read_note', { path: 'Clientes/Alfa' });
  assert.deepEqual(data(note).properties, ALFA_PROPS);
  assert.equal(note.content[1].text, ALFA, 'o Markdown vai à parte, tal como está escrito');

  const list = async (args) => paths(data(await r.tool('list_notes', args)));
  assert.deepEqual(await list({ properties: { estado: 'ativo' } }), ['Clientes/Alfa', 'Clientes/Beta']);
  assert.deepEqual(await list({ properties: { estado: 'ativo', urgente: true } }), ['Clientes/Alfa']);
  assert.deepEqual(await list({ properties: { valor: 300 } }), ['Clientes/Beta']);
  assert.deepEqual(await list({ properties: { valor: '300' } }), ['Clientes/Beta']);
  assert.deepEqual(await list({ properties: { valor: null } }), ['Clientes/Antigos/Gama', 'Sem propriedades']);
  assert.deepEqual(await list({ folder: 'Clientes/Antigos', properties: { estado: 'fechado' } }), ['Clientes/Antigos/Gama']);
  assert.deepEqual(await list({ properties: {} }), ['Clientes/Alfa', 'Clientes/Antigos/Gama', 'Clientes/Beta', 'Sem propriedades']);
  assert.deepEqual(data(await r.tool('list_notes', { properties: { estado: 'fechado' } })).notes[0].properties, { estado: 'fechado', data: '2025-11-20', notas: null });
  // filtros que não são um objeto de valores simples
  for (const bad of ['estado:ativo', ['estado'], { estado: { igual: 'ativo' } }, { estado: ['ativo'] }]) {
    const res = await r.tool('list_notes', { properties: bad });
    assert.equal(res.isError, true, JSON.stringify(bad));
  }
  // a descrição das ferramentas fala das propriedades
  const tools = (await r.post('/mcp', { jsonrpc: '2.0', id: 99, method: 'tools/list' })).data.result.tools;
  assert.equal(tools.find((x) => x.name === 'list_notes').inputSchema.properties.properties.type, 'object');
  assert.match(tools.find((x) => x.name === 'read_note').description, /propriedades/i);
});

test('na app: a lista traz as propriedades, e a página pública nunca as mostra', async (t) => {
  const { srv, c } = await setup(t);
  const docs = (await c.get('/api/docs')).data.docs;
  assert.deepEqual(docs.find((d) => d.path === 'Clientes/Alfa').props, ALFA_PROPS);
  assert.deepEqual(docs.find((d) => d.path === 'Clientes/Alfa').tags, ['cliente', 'zona/norte', 'extra']);
  assert.equal(docs.find((d) => d.path === 'Sem propriedades').props, undefined, 'sem propriedades, a lista não leva o campo');
  // as tarefas não contam as linhas das propriedades (e continuam com a linha certa da nota)
  const tasks = (await c.get('/api/tarefas?estado=todas&espaco=')).data.tasks;
  assert.deepEqual(tasks.map((x) => [x.path, x.line, x.text]), [['Clientes/Alfa', 15, 'Ligar']]);
  // depois de gravar, a lista acompanha
  const cur = (await c.get('/api/docs/' + enc('Clientes/Beta'))).data;
  assert.equal((await c.put('/api/docs/' + enc('Clientes/Beta'), { content: BETA.replace('Estado: Ativo', 'Estado: Em pausa'), baseUpdated: cur.updated })).status, 200);
  assert.equal((await c.get('/api/docs')).data.docs.find((d) => d.path === 'Clientes/Beta').props.Estado, 'Em pausa');

  // página pública: o texto sem o bloco de propriedades; da vista só fica o bloco, sem a consulta (que diz nomes de pastas)
  const secret = '---\nestado: confidencial\ncliente: Segredo SA\n---\n\n# Proposta\n\n```vista\nde: pasta "Clientes"\n```\n';
  assert.equal((await c.post('/api/docs', { path: 'Proposta', content: secret })).status, 201);
  const s = await c.post('/api/docs/' + enc('Proposta') + '/partilhas', { dias: 7 });
  assert.equal(s.status, 201);
  const anon = client(srv.url);
  const pub = await anon.get('/api/publico/' + s.data.id);
  assert.equal(pub.status, 200);
  assert.equal(pub.data.content, '\n# Proposta\n\n```vista\n(vista: o resultado não aparece na página pública)\n```\n');
  assert.equal(JSON.stringify(pub.data).includes('Clientes'), false);
  assert.equal(JSON.stringify(pub.data).includes('confidencial'), false);
  assert.equal(JSON.stringify(pub.data).includes('Segredo'), false);
  assert.equal(JSON.stringify(pub.data).includes('Alfa'), false, 'a vista não é calculada para quem vê a página pública');
  const page = await anon.get('/p/' + s.data.id);
  assert.equal(page.status, 200);
  assert.equal(String(page.data).includes('confidencial'), false);
  // o ficheiro das propriedades é público (a página pública usa-o para as tarefas); o das vistas não é preciso lá
  assert.equal((await anon.get('/js/propriedades.js')).status, 200);
});
