'use strict';
// A documentação da API e do servidor MCP é gerada do que o servidor serve: o registo de operações (lib/notas.js),
// a tabela das rotas REST (lib/api-rotas.js) e os exemplos (lib/api-exemplos.js). Estes testes falham se uma
// operação ou uma rota ficar fora da documentação ou do OpenAPI, ou se um exemplo deixar de ser verdade.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../../lib/store');
const { createNotas } = require('../../lib/notas');
const { createRoutes, ROUTES } = require('../../lib/api-rotas');
const { buildOpenapi, describeTools, ERRORS, TOKEN_VAR } = require('../../lib/openapi');
const { exemplos, EXAMPLES, SEED, NOW } = require('../../lib/api-exemplos');
const I18N = require('../../public/js/i18n.js');
const { check, validate, METHODS } = require('../helpers/openapi-check');

const ORIGIN = 'https://notes.example.com';

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-openapi-'));
  const store = createStore(dir);
  const notas = createNotas(store, { now: NOW });
  return { store, notas, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
// (em português, como pede a app nessa língua; o teste «língua» vê o inglês)
const build = (notas, routes = createRoutes(notas), lingua = 'pt-PT') => buildOpenapi({ notas, routes, origin: ORIGIN, version: 'teste', limits: { requestsPerMinute: 120 }, lingua });
const operations = (doc) => Object.entries(doc.paths).flatMap(([p, item]) => METHODS.filter((m) => item[m]).map((m) => ({ path: p, method: m.toUpperCase(), op: item[m] })));

// O que falta na documentação: operações do registo sem ferramenta MCP documentada, sem rota REST ou sem exemplo,
// e rotas da tabela que não estão no OpenAPI (ou que chamam uma operação que não existe)
function gaps(notas, routes, doc, examples = EXAMPLES) {
  const out = [];
  const ops = operations(doc);
  const documented = new Set(doc['x-markton'].mcp.tools.map((t) => t.name));
  for (const name of notas.tools({ canWrite: true }).map((t) => t.name)) {
    if (!documented.has(name)) out.push(`a operação ${name} não está na referência MCP`);
    if (!routes.list.some((r) => r.op === name)) out.push(`a operação ${name} não tem rota REST em lib/api-rotas.js`);
    if (!ops.some((o) => o.op['x-mcp-tool'] === name)) out.push(`a operação ${name} não está no OpenAPI`);
    if (!examples[name]) out.push(`a operação ${name} não tem exemplo em lib/api-exemplos.js`);
    else if (!doc['x-markton'].mcp.tools.find((t) => t.name === name)?.example) out.push(`a operação ${name} está na referência MCP sem exemplo`);
  }
  for (const r of routes.list) {
    if (!r.special && !notas.has(r.op)) out.push(`a rota ${r.method} ${r.path} chama uma operação que não existe: ${r.op}`);
    if (!ops.some((o) => o.method === r.method && o.path === r.path && o.op.operationId === r.id)) out.push(`a rota ${r.method} ${r.path} não está no OpenAPI`);
  }
  return out;
}

// A mesma forma: os mesmos campos, com os mesmos tipos, e listas com o mesmo número de elementos
function sameShape(doc, real, at = 'resultado') {
  const type = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
  assert.equal(type(doc), type(real), `${at}: o exemplo tem ${type(doc)}, a resposta real tem ${type(real)}`);
  if (Array.isArray(doc)) {
    assert.equal(doc.length, real.length, `${at}: o exemplo tem ${doc.length} elementos, a resposta real tem ${real.length}`);
    // as listas de notas vêm pela data do ficheiro, que no teste é a da criação: compara-as nota a nota
    const sorted = (list) => (list.every((x) => x && typeof x.path === 'string') ? [...list].sort((a, b) => a.path.localeCompare(b.path)) : list);
    const other = sorted(real);
    sorted(doc).forEach((v, i) => sameShape(v, other[i], `${at}[${i}]`));
  } else if (type(doc) === 'object') {
    assert.deepEqual(Object.keys(doc).sort(), Object.keys(real).sort(), `${at}: os campos do exemplo não são os da resposta real`);
    for (const k of Object.keys(doc)) sameShape(doc[k], real[k], `${at}.${k}`);
  }
}

test('nada fica por documentar: cada operação do registo e cada rota REST estão na referência e no OpenAPI', () => {
  const { notas, done } = fresh();
  const routes = createRoutes(notas);
  const doc = build(notas, routes);
  assert.deepEqual(gaps(notas, routes, doc), []);
  // as ferramentas documentadas são exatamente as do registo, pela mesma ordem, com o mesmo texto e o mesmo esquema
  const tools = notas.tools({ canWrite: true, t: I18N.criar('pt-PT').t });
  assert.deepEqual(doc['x-markton'].mcp.tools.map((t) => t.name), tools.map((t) => t.name));
  for (const t of tools) {
    const d = doc['x-markton'].mcp.tools.find((x) => x.name === t.name);
    assert.equal(d.title, t.title);
    assert.equal(d.description, t.description);
    assert.deepEqual(d.inputSchema, t.inputSchema);
  }
  // e as rotas do OpenAPI são exatamente as da tabela
  assert.deepEqual(operations(doc).map((o) => `${o.method} ${o.path}`).sort(), ROUTES.map((r) => `${r.method} ${r.path}`).sort());
  assert.equal(new Set(routes.list.map((r) => r.id)).size, routes.list.length, 'cada rota tem um identificador único');
  done();
});

test('o teste apanha o que faltar: uma operação nova sem rota, sem exemplo, ou uma rota para uma operação que não existe', () => {
  const { notas, done } = fresh();
  // um registo com mais uma operação (como quando se acrescenta uma a lib/notas.js)
  const extra = { name: 'list_properties', title: 'Listar propriedades', description: 'Lista as propriedades usadas nas notas.', inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false }, annotations: {} };
  const more = { ...notas, tools: (ctx) => [...notas.tools(ctx), extra], has: (n) => n === extra.name || notas.has(n) };

  // sem rota e sem exemplo: aparece na referência MCP (vem do registo), e o teste diz o que falta
  const routes = createRoutes(more);
  const doc = build(more, routes);
  assert.ok(doc['x-markton'].mcp.tools.some((t) => t.name === 'list_properties'), 'a operação nova aparece sozinha na referência MCP');
  assert.deepEqual(gaps(more, routes, doc), [
    'a operação list_properties não tem rota REST em lib/api-rotas.js',
    'a operação list_properties não está no OpenAPI',
    'a operação list_properties não tem exemplo em lib/api-exemplos.js'
  ]);

  // com a rota na tabela, fica logo no OpenAPI (só falta o exemplo); com o exemplo, não falta nada
  const withRoute = createRoutes(more, [...ROUTES, { method: 'GET', path: '/properties', op: 'list_properties' }]);
  const doc2 = build(more, withRoute);
  assert.equal(doc2.paths['/properties'].get['x-mcp-tool'], 'list_properties');
  assert.equal(doc2.paths['/properties'].get.summary, 'Listar propriedades');
  assert.deepEqual(gaps(more, withRoute, doc2), ['a operação list_properties não tem exemplo em lib/api-exemplos.js']);
  assert.deepEqual(check(doc2), []);

  // uma rota para uma operação que não está no registo
  const ghost = createRoutes(notas, [...ROUTES, { method: 'GET', path: '/fantasma', op: 'nao_existe' }]);
  assert.deepEqual(gaps(notas, ghost, build(notas, ghost)), ['a rota GET /fantasma chama uma operação que não existe: nao_existe']);
  done();
});

test('openapi.json: estrutura OpenAPI 3.1 válida', () => {
  const { notas, done } = fresh();
  const doc = build(notas);
  assert.deepEqual(check(doc), []);
  assert.equal(doc.openapi, '3.1.0');
  assert.equal(doc.servers[0].url, ORIGIN + '/api/v1');
  assert.deepEqual(doc.security, [{ token: [] }]);
  assert.deepEqual(doc.components.securitySchemes.token, { type: 'http', scheme: 'bearer', description: doc.components.securitySchemes.token.description });
  assert.equal(doc['x-markton'].mcp.url, ORIGIN + '/mcp');
  // passa por JSON sem perder nada (é assim que é servido)
  assert.deepEqual(JSON.parse(JSON.stringify(doc)), doc);
  done();
});

test('o verificador da estrutura apanha documentos errados', () => {
  const { notas, done } = fresh();
  const broken = (change) => { const d = JSON.parse(JSON.stringify(build(notas))); change(d); return check(d); };
  const has = (problems, text) => assert.ok(problems.some((p) => p.includes(text)), `esperava "${text}" em:\n${problems.join('\n')}`);
  has(broken((d) => { d.openapi = '3.0.3'; }), 'versão 3.1.x');
  has(broken((d) => { delete d.info.title; }), 'falta "title"');
  has(broken((d) => { d.paths['notes'] = d.paths['/notes']; }), 'começa por "/"');
  has(broken((d) => { d.paths['/notes/{path}'].get.parameters = []; }), '{path} do caminho não está declarado');
  has(broken((d) => { d.paths['/notes/{path}'].get.parameters[0].required = false; }), '"required": true');
  has(broken((d) => { d.paths['/tags'].get.operationId = 'read_note'; }), 'operationId repetido');
  has(broken((d) => { d.paths['/tags'].get.responses = {}; }), 'pelo menos uma resposta');
  has(broken((d) => { delete d.paths['/tags'].get.responses['200'].description; }), 'falta "description"');
  has(broken((d) => { d.paths['/tags'].get.responses['401'].$ref = '#/components/responses/NaoHa'; }), 'não aponta para nada');
  has(broken((d) => { d.paths['/tags'].get.resposta = {}; }), 'campo "resposta" não existe');
  has(broken((d) => { d.security = [{ outro: [] }]; }), 'não está em components.securitySchemes');
  has(broken((d) => { d.paths['/search'].get.parameters[0].schema.type = 'texto'; }), 'tipo inválido');
  has(broken((d) => { d.paths['/search'].get.parameters[2].example = 'cinco'; }), 'o esquema pede integer');
  has(broken((d) => { delete d.paths['/notes'].post.requestBody.content['application/json'].example.path; }), 'falta "path"');
  done();
});

test('exemplos: cada chamada documentada corre e devolve a forma documentada, nas duas línguas', async () => {
  // os da operação (referência MCP) e os próprios de cada rota (referência REST), com o caderno de cada língua
  const cases = ['pt-PT', 'en'].flatMap((lingua) => {
    const { EXAMPLES: EX, ROTAS, SEED, SPACES } = exemplos(lingua);
    const base = { lingua, SEED, SPACES, ctx: { canWrite: true, t: I18N.criar(lingua).t, lingua } };
    return [
      ...Object.entries(EX).map(([op, ex]) => ({ ...base, label: lingua + ' ' + op, op, ex })),
      ...ROUTES.filter((r) => r.op && ROTAS[r.id]).map((r) => ({ ...base, label: `${lingua} ${r.method} ${r.path}`, op: r.op, ex: ROTAS[r.id] }))
    ];
  });
  for (const { label, op, ex, SEED, SPACES, ctx } of cases) {
    const { store, notas, done } = fresh();
    try {
      for (const [p, content] of Object.entries(SEED)) await store.create(p, content);
      for (const s of SPACES) await store.setSpace(s, true);
      assert.ok(notas.has(op), `${label}: há um exemplo para uma operação que não existe`);
      const tool = notas.tools({ canWrite: true, t: ctx.t }).find((t) => t.name === op);
      assert.deepEqual(validate(tool.inputSchema, ex.args, 'args'), [], `${label}: os argumentos do exemplo não cabem no esquema`);
      // a versão lida é a data do ficheiro: no exemplo é um número qualquer, aqui é a verdadeira
      const args = 'baseUpdated' in ex.args ? { ...ex.args, baseUpdated: (await store.read((ex.args.space ? ex.args.space + '/' : '') + ex.args.path)).updated } : ex.args;
      const real = await notas.call(op, args, ctx);
      sameShape(ex.result, JSON.parse(JSON.stringify(real)), label);
      // o que não depende da data do ficheiro é exatamente igual
      const stable = (v) => JSON.stringify(v, (k, x) => (k === 'updated' || k === 'trash' ? undefined : x));
      if (!['list_notes', 'search_notes'].includes(op)) assert.equal(stable(ex.result), stable(real), `${label}: o resultado do exemplo já não é o que a operação devolve`);
    } finally { done(); }
  }
});

test('referência REST: parâmetros, corpo, permissão e exemplo curl saem da tabela e do esquema da operação', () => {
  const { notas, done } = fresh();
  const doc = build(notas);
  const op = (method, p) => doc.paths[p][method];

  // os argumentos do endereço levam o nome da rota (q) e o esquema do argumento da operação (query)
  const search = op('get', '/search');
  assert.deepEqual(search.parameters.map((p) => [p.name, p.in, p.required, p.schema.type]), [['q', 'query', true, 'string'], ['space', 'query', false, 'string'], ['limit', 'query', false, 'integer']]);
  assert.equal(search.parameters[2].schema.maximum, 40);
  assert.equal(search['x-permission'], 'read');
  assert.equal(search['x-codeSamples'][0].source, `curl "${ORIGIN}/api/v1/search?q=or%C3%A7amento&space=Trabalho&limit=5" \\\n  -H "Authorization: Bearer ${TOKEN_VAR}"`);

  // o filtro por propriedade: no MCP é um objeto; no endereço, pares "chave:valor" num parâmetro que se repete
  const list = op('get', '/notes');
  assert.deepEqual(list.parameters.map((p) => p.name), ['space', 'folder', 'tag', 'property', 'limit', 'offset']);
  const property = list.parameters[3];
  assert.deepEqual([property.schema, property.explode, property.example], [{ type: 'array', items: { type: 'string' } }, true, ['estado:ativo']]);
  assert.match(property.description, /\?property=estado:ativo&property=urgente:true/);
  assert.equal(list['x-codeSamples'][0].source, `curl "${ORIGIN}/api/v1/notes?space=Clientes&property=estado%3Aativo" \\\n  -H "Authorization: Bearer ${TOKEN_VAR}"`);
  assert.deepEqual(list.responses['200'].content['application/json'].example.notes[0].properties, { estado: 'ativo', contacto: 'Marta Silva', desde: '2026-01-15' });

  // o caminho da nota vai codificado num só segmento
  const read = op('get', '/notes/{path}');
  assert.deepEqual(read.parameters.map((p) => [p.name, p.in, p.required]), [['path', 'path', true], ['space', 'query', false]]);
  assert.match(read['x-codeSamples'][0].source, /\/api\/v1\/notes\/Plano\?space=Trabalho"/);
  assert.deepEqual(read.responses['200'].content['application/json'].example, EXAMPLES.read_note.result);

  // substituir e acrescentar são a mesma operação com um argumento fixo; substituir pede baseUpdated
  const replace = op('put', '/notes/{path}');
  const append = op('post', '/notes/{path}/append');
  assert.equal(replace['x-mcp-tool'], 'update_note');
  assert.deepEqual(replace['x-mcp-arguments'], { mode: 'replace' });
  assert.deepEqual(append['x-mcp-arguments'], { mode: 'append' });
  assert.deepEqual(replace.requestBody.content['application/json'].schema.required, ['content', 'baseUpdated']);
  assert.deepEqual(append.requestBody.content['application/json'].schema.required, ['content']);
  assert.deepEqual(Object.keys(append.requestBody.content['application/json'].schema.properties), ['content', 'baseUpdated'], 'o modo não vai no corpo: é da rota');
  assert.deepEqual(append.requestBody.content['application/json'].example, { content: EXAMPLES.update_note.args.content });
  assert.match(append['x-codeSamples'][0].source, /^curl -X POST ".*\/notes\/Plano\/append\?space=Trabalho" \\\n {2}-H "Authorization: Bearer \$MARKTON_TOKEN" \\\n {2}-H "Content-Type: application\/json" \\\n {2}-d '\{"content":/);

  // permissões: escrever pede um token de escrita; criar a nota do dia também (o argumento "create")
  assert.equal(replace['x-permission'], 'write');
  assert.equal(op('delete', '/notes/{path}')['x-permission'], 'write');
  assert.equal(op('get', '/daily')['x-permission'], 'read');
  assert.equal(op('post', '/daily')['x-permission'], 'write');
  assert.deepEqual(Object.keys(op('post', '/daily').responses).filter((c) => c < 300), ['200', '201']);
  assert.deepEqual(Object.keys(op('post', '/notes').responses).filter((c) => c < 300), ['201']);

  // erros: os comuns a todas, os de quem escreve, os de quem tem corpo, e os próprios da rota com o seu texto
  for (const o of operations(doc)) {
    for (const code of ['401', '429']) assert.ok(o.op.responses[code], `${o.method} ${o.path} sem ${code}`);
    assert.equal(Boolean(o.op.responses['403']), o.op['x-permission'] === 'write', `${o.method} ${o.path}: 403`);
    assert.equal(Boolean(o.op.responses['413']), Boolean(o.op.requestBody), `${o.method} ${o.path}: 413`);
    assert.equal(o.op['x-codeSamples'].length, 1);
    assert.ok(o.op.summary && o.op.description, `${o.method} ${o.path} sem resumo ou descrição`);
  }
  assert.match(op('post', '/notes').responses['409'].description, /Já existe uma nota/);
  assert.equal(op('post', '/notes').responses['409'].$ref, '#/components/responses/Conflito');
  assert.equal(op('get', '/spaces').responses['400'], undefined, 'sem argumentos não há pedido inválido');
  assert.ok(op('get', '/tags').responses['400'], 'com o espaço como argumento, pode haver pedido inválido');
  assert.match(op('get', '/daily').responses['404'].description, /ainda não existe/);

  // a tabela dos erros que a página mostra: os códigos pedidos, cada um com o que significa e o que fazer
  const errors = doc['x-markton'].errors;
  assert.deepEqual(errors.map((e) => e.status), [400, 401, 403, 404, 405, 409, 413, 415, 429]);
  for (const e of errors) assert.ok(e.title && e.meaning && e.fix && e.example.error, String(e.status));
  assert.equal(ERRORS.length, errors.length);
  done();
});

test('referência MCP: permissão de cada ferramenta e exemplo de chamada e de resposta', () => {
  const { notas, done } = fresh();
  const tools = describeTools(notas);
  const by = (name) => tools.find((t) => t.name === name);
  assert.deepEqual(tools.filter((t) => t.write).map((t) => t.name), ['create_note', 'update_note', 'complete_task', 'move_to_trash']);
  assert.deepEqual(by('daily_note').writeArgs, ['create'], 'ler a nota do dia é de leitura; criar pede escrita');
  assert.equal(by('daily_note').write, false);
  assert.equal(by('move_to_trash').destructive, true);
  assert.equal(by('read_note').destructive, false);

  const doc = build(notas);
  const read = doc['x-markton'].mcp.tools.find((t) => t.name === 'read_note');
  assert.equal(read.permission, 'read');
  assert.deepEqual(read.example.request, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_note', arguments: { space: 'Trabalho', path: 'Plano' } } });
  // a resposta é a que o servidor MCP dá: os dados em JSON e, à parte, o Markdown da nota
  const blocks = read.example.response.result.content;
  assert.equal(blocks.length, 2);
  assert.equal(JSON.parse(blocks[0].text).path, 'Plano');
  assert.equal(blocks[1].text, SEED['Trabalho/Plano']);
  assert.equal(read.example.response.result.isError, false);
  assert.equal(doc['x-markton'].mcp.tools.find((t) => t.name === 'daily_note').writeArguments[0], 'create');
  done();
});

test('rotas: o caminho e o método escolhem a rota; os argumentos vêm do corpo, do endereço e do caminho', () => {
  const { notas, done } = fresh();
  const routes = createRoutes(notas);
  const m = (method, p) => routes.match(method, p.split('/').filter(Boolean));
  assert.equal(m('GET', '/').route.special, 'info');
  assert.equal(m('GET', '/notes').route.op, 'list_notes');
  assert.equal(m('POST', '/notes').route.op, 'create_note');
  assert.deepEqual(m('GET', '/notes/Trabalho%2FPlano').params, { path: 'Trabalho%2FPlano' });
  assert.equal(m('PUT', '/notes/x').route.id, 'replace_note');
  assert.equal(m('POST', '/notes/x/append').route.id, 'append_note');
  assert.equal(m('GET', '/notes/x/backlinks').route.op, 'backlinks');
  // o caminho existe mas não com esse método: diz quais aceita
  assert.deepEqual(m('PATCH', '/notes/x').allow.sort(), ['DELETE', 'GET', 'PUT']);
  assert.deepEqual(m('GET', '/tasks/complete').allow, ['POST']);
  assert.equal(m('HEAD', '/notes').route, undefined);
  // não existe
  assert.equal(m('GET', '/notes/a/b/c'), null);
  assert.equal(m('GET', '/config'), null);
  assert.equal(m('GET', '/notes/x/historico'), null);

  // um segmento fixo ganha a um parâmetro na mesma posição
  const two = createRoutes(notas, [{ method: 'GET', path: '/notes/{path}', op: 'read_note' }, { method: 'GET', path: '/notes/recent', op: 'list_notes' }]);
  assert.equal(two.match('GET', ['notes', 'recent']).route.op, 'list_notes');
  assert.equal(two.match('GET', ['notes', 'outra']).route.op, 'read_note');

  const route = (id) => routes.list.find((r) => r.id === id);
  const q = (s) => new URLSearchParams(s);
  // do endereço: os números são convertidos pelo esquema; o que não vem fica por indicar
  assert.deepEqual(routes.args(route('list_notes'), { query: q('folder=Trabalho&limit=5') }), { folder: 'Trabalho', limit: 5 });
  // um argumento que é um objeto (o filtro por propriedade) vem em pares chave:valor, um por cada "property"
  assert.deepEqual(routes.args(route('list_notes'), { query: q('property=estado:ativo&property=' + encodeURIComponent('data de entrega: 2026-01-15') + '&property=vazia:') }),
    { properties: { estado: 'ativo', 'data de entrega': '2026-01-15', vazia: '' } });
  assert.deepEqual(Object.keys(routes.args(route('list_notes'), { query: q('property=__proto__:x') }).properties), ['__proto__']);
  for (const bad of ['property=estado', 'property=:ativo', 'property=']) assert.throws(() => routes.args(route('list_notes'), { query: q(bad) }), (e) => e.status === 400, bad);
  assert.deepEqual(routes.args(route('search_notes'), { query: q('q=plano') }), { query: 'plano' });
  assert.deepEqual(routes.args(route('search_notes'), { query: q('') }), { query: '' });
  assert.ok(Number.isNaN(routes.args(route('list_notes'), { query: q('limit=muitas') }).limit), 'um número mal escrito chega à operação, que o recusa');
  // do corpo só entra o que a rota declara; o caminho e os argumentos fixos da rota ganham ao corpo
  assert.deepEqual(routes.args(route('replace_note'), { params: { path: 'A/B' }, body: { content: 'x', baseUpdated: 5, mode: 'append', path: 'Outra', extra: 1 } }), { content: 'x', baseUpdated: 5, path: 'A/B', mode: 'replace' });
  assert.deepEqual(routes.args(route('create_daily_note'), { body: {} }), { create: true });
  assert.deepEqual(routes.args(route('read_daily_note'), { query: q('date=2026-12-07&create=true') }), { date: '2026-12-07' }, 'ler nunca cria');
  // o código da resposta
  assert.equal(routes.status(route('create_note'), {}), 201);
  assert.equal(routes.status(route('read_note'), {}), 200);
  assert.equal(routes.status(route('create_daily_note'), { created: true }), 201);
  assert.equal(routes.status(route('create_daily_note'), { created: false }), 200);
  done();
});

test('língua: o OpenAPI e a referência MCP saem na língua pedida (por omissão, inglês)', () => {
  const { notas, done } = fresh();
  const routes = createRoutes(notas);
  const en = buildOpenapi({ notas, routes, origin: ORIGIN, version: 'teste', limits: { requestsPerMinute: 120 } });
  const pt = build(notas, routes);
  assert.equal(en['x-markton'].lang, 'en');
  assert.equal(pt['x-markton'].lang, 'pt-PT');
  assert.equal(en.info.summary, 'The Markton notes API, for agents and automations.');
  assert.equal(pt.info.summary, 'A API das notas do Markton, para agentes e automações.');
  assert.equal(en['x-markton'].errors.find((e) => e.status === 409).title, 'Conflict');
  assert.match(en.paths['/notes'].post.responses['409'].description, /already exists/);
  assert.equal(en['x-markton'].mcp.tools.find((t) => t.name === 'read_note').title, 'Read a note');
  assert.equal(pt['x-markton'].mcp.tools.find((t) => t.name === 'read_note').title, 'Ler uma nota');
  // os exemplos também: o caderno em inglês
  assert.match(en.paths['/search'].get['x-codeSamples'][0].source, /\/api\/v1\/search\?q=budget&space=Work&limit=5"/);
  // o mesmo documento, com a mesma estrutura, nas duas línguas
  assert.deepEqual(operations(en).map((o) => o.op.operationId), operations(pt).map((o) => o.op.operationId));
  assert.deepEqual(check(en), []);
  done();
});
