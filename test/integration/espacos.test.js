'use strict';
// Espaços isolados no servidor real: o que a app pede no espaço ativo (/api/pesquisa, /api/tarefas, /api/substituir,
// /api/lixo), o gestor de espaços (/api/espacos: criar, mudar o nome, eliminar, unir), mudar notas cifradas (formato
// v2) de espaço, e os tokens de API limitados a um espaço (REST e MCP).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, client, PASS, enc } = require('../helpers/server');
const C = require('../../public/js/cifra.js');

const FRASE = 'correta bateria cavalo agrafo';

function agent(base, token) {
  async function request(method, p, { json } = {}) {
    const h = { Authorization: 'Bearer ' + token, 'Accept-Language': 'pt-PT' }; // (as mensagens em português)
    if (json !== undefined) h['Content-Type'] = 'application/json';
    const res = await fetch(base + p, { method, headers: h, body: json === undefined ? undefined : JSON.stringify(json), redirect: 'manual' });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* não é JSON */ }
    return { status: res.status, data };
  }
  let id = 0;
  return {
    get: (p) => request('GET', p),
    post: (p, json) => request('POST', p, { json }),
    async tool(name, args) {
      const r = await request('POST', '/mcp', { json: { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } } });
      assert.equal(r.status, 200);
      return r.data.result;
    }
  };
}
const paths = (list) => list.map((x) => x.path).sort();

const NOTES = {
  'Trabalho/Plano': '---\nestado: ativo\n---\n#projeto orçamento do ano\n- [ ] rever o plano\n\nver [[Notas]] e [[Casa]]\n',
  'Trabalho/Notas': 'apontamentos de trabalho\n',
  'Trabalho/Modelos/Reunião': '# Reunião\n- [ ] ata\n',
  'Casa': '#casa orçamento da casa\n- [ ] pintar a sala\n',
  'Notas': 'apontamentos de casa\n',
  'Clientes/Alfa': '#cliente orçamento enviado\n- [ ] ligar ao cliente\n'
};

async function setup(t, opts = {}) {
  const srv = await startServer(opts);
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  await c.del('/api/docs/' + enc('Bem-vindo')); // a nota de boas-vindas tem tarefas e etiquetas
  for (const [p, content] of Object.entries(NOTES)) assert.equal((await c.post('/api/docs', { path: p, content })).status, 201, p);
  for (const s of ['Trabalho', 'Clientes']) assert.equal((await c.post('/api/pastas/' + enc(s) + '/espaco', { on: true })).status, 200, s);
  const spaces = async () => (await c.get('/api/espacos')).data.espacos;
  const idOf = async (pasta) => (await spaces()).find((x) => x.pasta === pasta).id;
  return { srv, c, spaces, idOf };
}

test('app: isolamento total — pesquisa, tarefas, substituir e lixo só no espaço ativo (vazio é o principal; sem espaço, 400)', async (t) => {
  const { c } = await setup(t);
  const list = (await c.get('/api/docs')).data;
  assert.deepEqual(list.espacos, ['Trabalho', 'Clientes'], 'a lista traz os espaços, pela ordem (a de os ter criado)');
  assert.deepEqual(list.espacosInfo.map((i) => [i.nome, i.pasta, Boolean(i.principal)]), [['Pessoal', '', true], ['Trabalho', 'Trabalho', false], ['Clientes', 'Clientes', false]]);
  const search = async (q, e = '') => paths((await c.get('/api/pesquisa?q=' + enc(q) + '&espaco=' + enc(e))).data);
  assert.deepEqual(await search('orçamento'), ['Casa']);
  assert.deepEqual(await search('orçamento', 'Trabalho'), ['Trabalho/Plano']);
  assert.deepEqual(await search('orçamento', 'Clientes'), ['Clientes/Alfa']);
  assert.equal((await c.get('/api/pesquisa?q=x&espaco=Inexistente')).status, 400);
  const tasks = async (e = '') => (await c.get('/api/tarefas?espaco=' + enc(e))).data.tasks.map((x) => x.text);
  assert.deepEqual(await tasks(), ['pintar a sala']);
  assert.deepEqual(await tasks('Trabalho'), ['rever o plano'], 'sem as dos modelos do espaço');
  const prev = (await c.post('/api/substituir', { procurar: 'orçamento', substituir: 'contas', espaco: 'Trabalho' })).data;
  assert.deepEqual(paths(prev), ['Trabalho/Plano']);
  // sem o espaço: um erro, e não as notas do principal (foi assim que uma vista «tipo: tarefas» num espaço mostrava as
  // tarefas do principal)
  for (const [method, url, body] of [['GET', '/api/pesquisa?q=orçamento'], ['GET', '/api/tarefas'], ['GET', '/api/tarefas?estado=todas'], ['POST', '/api/substituir', { procurar: 'orçamento', substituir: 'contas' }], ['POST', '/api/substituir', { procurar: 'orçamento', substituir: 'contas', aplicar: true, docs: ['Casa'] }]]) {
    const r = await c.request(method, url, { json: body });
    assert.equal(r.status, 400, method + ' ' + url);
    assert.match(r.data.error, /espaço/, method + ' ' + url);
  }
  assert.match((await c.get('/api/docs/Casa')).data.content, /orçamento/, 'nada foi substituído');
  // o lixo: cada espaço vê o seu, e «Esvaziar» só leva o dele
  await c.del('/api/lixo?tudo=1');
  await c.del('/api/docs/' + enc('Notas'));
  await c.del('/api/docs/' + enc('Trabalho/Notas'));
  const lixo = async (e) => (await c.get('/api/lixo?espaco=' + enc(e))).data.items.map((x) => x.path);
  assert.deepEqual(await lixo(''), ['Notas']);
  assert.deepEqual(await lixo('Trabalho'), ['Trabalho/Notas']);
  assert.equal((await c.del('/api/lixo?tudo=1&espaco=Trabalho')).data.removed, 1);
  assert.deepEqual(await lixo(''), ['Notas'], 'o do principal ficou');
  // referências: só do mesmo espaço ([[Casa]] em Trabalho/Plano não é a Casa do principal)
  assert.deepEqual((await c.get('/api/docs/' + enc('Casa') + '/referencias')).data, []);
});

test('gestor: criar, mudar o nome (a pasta muda, o id fica), eliminar só com o nome escrito', async (t) => {
  const { srv, c, spaces, idOf } = await setup(t);
  const novo = await c.post('/api/espacos', { nome: 'Projetos', cor: 'ambar', icone: '🚀', boasVindas: true });
  assert.equal(novo.status, 201, JSON.stringify(novo.data));
  assert.ok(fs.existsSync(path.join(srv.dataDir, 'Projetos', 'Bem-vindo.md')));
  assert.equal((await c.post('/api/espacos', { nome: 'Projetos' })).status, 409);
  let all = await spaces();
  assert.deepEqual(all.map((x) => [x.nome, x.notas]), [['Pessoal', 2], ['Trabalho', 3], ['Clientes', 1], ['Projetos', 1]]);
  const p = all.find((x) => x.pasta === 'Projetos');
  assert.deepEqual([p.cor, p.icone], ['ambar', '🚀']);
  // mudar o nome muda a pasta; as ligações e os separadores seguem o id
  const r = await c.put('/api/espacos/' + p.id, { nome: 'Obras', cor: 'rosa', diario: 'Jornal' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(fs.existsSync(path.join(srv.dataDir, 'Obras', 'Bem-vindo.md')));
  assert.equal(fs.existsSync(path.join(srv.dataDir, 'Projetos')), false);
  all = await spaces();
  assert.deepEqual([all[3].id, all[3].nome, all[3].cor, all[3].diario], [p.id, 'Obras', 'rosa', 'Jornal']);
  // reordenar
  assert.equal((await c.put('/api/espacos/ordem', { ordem: ['Obras', 'Trabalho', 'Clientes'] })).status, 200);
  assert.deepEqual((await spaces()).map((x) => x.nome), ['Pessoal', 'Obras', 'Trabalho', 'Clientes']);
  // eliminar: pede o nome escrito; vai para o lixo do principal
  assert.equal((await c.del('/api/espacos/' + p.id)).status, 400);
  assert.equal((await c.del('/api/espacos/' + p.id + '?confirmar=obras')).status, 400);
  const del = await c.del('/api/espacos/' + p.id + '?confirmar=Obras');
  assert.equal(del.status, 200);
  assert.equal(del.data.docs, 1);
  assert.deepEqual((await spaces()).map((x) => x.nome), ['Pessoal', 'Trabalho', 'Clientes']);
  const item = (await c.get('/api/lixo?espaco=')).data.items.find((x) => x.path === 'Obras');
  assert.equal(item.espaco, true);
  assert.equal((await c.del('/api/espacos/principal?confirmar=Pessoal')).status, 400, 'o principal não se elimina');
  assert.equal((await c.put('/api/espacos/' + (await idOf('Trabalho')), { nome: 'Pessoal' })).status, 409, 'nem se usa o nome dele');
});

test('gestor: unir com colisões e as ligações reescritas (pré-visualização primeiro)', async (t) => {
  const { srv, c, idOf } = await setup(t);
  await c.post('/api/docs', { path: 'Clientes/Notas', content: 'notas dos clientes; ver [[Alfa]] e [[Notas]]' });
  const de = await idOf('Clientes');
  const para = await idOf('Trabalho');
  const prev = await c.post('/api/espacos/' + de + '/unir', { para, modo: 'raiz' });
  assert.equal(prev.status, 200, JSON.stringify(prev.data));
  assert.deepEqual([prev.data.notas, prev.data.colisoes, prev.data.ligacoes], [2, [{ de: 'Clientes/Notas', para: 'Trabalho/Notas (de Clientes)' }], 1]);
  assert.equal((await c.post('/api/espacos/' + de + '/unir', { para, modo: 'raiz', aplicar: true, mapa: [] })).status, 409, 'só com o plano que se viu');
  const r = await c.post('/api/espacos/' + de + '/unir', { para, modo: 'raiz', aplicar: true, mapa: prev.data.movimentos });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const docs = (await c.get('/api/docs')).data;
  assert.deepEqual(docs.espacos, ['Trabalho']);
  assert.deepEqual(paths(docs.docs.filter((d) => d.path.startsWith('Trabalho/'))), ['Trabalho/Alfa', 'Trabalho/Modelos/Reunião', 'Trabalho/Notas', 'Trabalho/Notas (de Clientes)', 'Trabalho/Plano']);
  assert.equal(fs.readFileSync(path.join(srv.dataDir, 'Trabalho', 'Notas (de Clientes).md'), 'utf8'), 'notas dos clientes; ver [[Alfa]] e [[Notas (de Clientes)]]');
  // as etiquetas e as propriedades vão com as notas
  assert.deepEqual(docs.docs.find((d) => d.path === 'Trabalho/Alfa').tags, ['cliente']);
  // o principal não se une a outro
  assert.equal((await c.post('/api/espacos/principal/unir', { para })).status, 400);
});

test('notas cifradas v2: mudar de espaço (nota e pasta), unir e mudar o nome de um espaço pedem os ficheiros cifrados de novo, e é tudo ou nada', async (t) => {
  const { srv, c, idOf } = await setup(t);
  const doc = (p) => '/api/docs/' + enc(p);
  const disco = (p) => fs.readFileSync(path.join(srv.dataDir, ...p.split('/')) + '.md', 'utf8');
  const existe = (p) => fs.existsSync(path.join(srv.dataDir, ...p.split('/')) + '.md');
  const { key } = await C.encrypt('x', FRASE, { path: 'x' });
  async function cifrada(p, texto) {
    assert.equal((await c.post('/api/docs', { path: p, content: 'rascunho' })).status, 201);
    const base = (await c.get(doc(p))).data.updated;
    const r = await c.put(doc(p), { content: await C.encryptWith(key, texto, { path: p, counter: 1 }), baseUpdated: base, cifra: 'cifrar' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  // o que a app faz com o 409: decifra cada uma (só no caminho dela) e cifra-a para o caminho novo, com o contador seguinte
  async function again(r, extra = {}) {
    assert.equal(r.status, 409, JSON.stringify(r.data).slice(0, 300));
    const out = {};
    for (const x of r.data.cifradas) {
      const texto = await C.decryptWith(key, x.content, { path: x.de });
      out[x.para] = { content: await C.encryptWith(key, texto, { path: x.para, counter: C.info(x.content).counter + 1 }), baseUpdated: x.updated };
    }
    return { ...extra, cifradas: out };
  }
  // 1. uma nota do principal para Trabalho
  await cifrada('Segredo', 'texto do segredo');
  let r = await c.post(doc('Segredo') + '/rename', { path: 'Trabalho/Segredo' });
  assert.ok(existe('Segredo') && !existe('Trabalho/Segredo'), '409: nada mudou');
  r = await c.post(doc('Segredo') + '/rename', { path: 'Trabalho/Segredo', ...(await again(r)) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await C.decryptWith(key, disco('Trabalho/Segredo'), { path: 'Trabalho/Segredo' }), 'texto do segredo');
  // 2. uma pasta com uma nota cifrada, do principal para Clientes
  await cifrada('Cofre/Chaves', 'as chaves');
  r = await c.post('/api/pastas/' + enc('Cofre') + '/rename', { path: 'Clientes/Cofre' });
  r = await c.post('/api/pastas/' + enc('Cofre') + '/rename', { path: 'Clientes/Cofre', ...(await again(r)) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await C.decryptWith(key, disco('Clientes/Cofre/Chaves'), { path: 'Clientes/Cofre/Chaves' }), 'as chaves');
  // 3. mudar o nome de um espaço com notas cifradas
  const cl = await idOf('Clientes');
  r = await c.put('/api/espacos/' + cl, { nome: 'Contas' });
  assert.ok(existe('Clientes/Cofre/Chaves'), '409: o espaço não mudou de nome');
  r = await c.put('/api/espacos/' + cl, { nome: 'Contas', ...(await again(r)) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await C.decryptWith(key, disco('Contas/Cofre/Chaves'), { path: 'Contas/Cofre/Chaves' }), 'as chaves');
  // 4. unir Contas a Trabalho, na raiz: os ficheiros cifrados de novo para os caminhos do plano
  const tr = await idOf('Trabalho');
  const prev = (await c.post('/api/espacos/' + cl + '/unir', { para: tr, modo: 'raiz' })).data;
  assert.equal(prev.cifradas, 1);
  const body = { para: tr, modo: 'raiz', aplicar: true, mapa: prev.movimentos };
  r = await c.post('/api/espacos/' + cl + '/unir', body);
  assert.deepEqual(r.data.cifradas.map((x) => [x.de, x.para]), [['Contas/Cofre/Chaves', 'Trabalho/Cofre/Chaves']]);
  assert.ok(existe('Contas/Alfa'), '409: nada mudou');
  // um ficheiro cifrado para outro caminho é recusado (400), e nada muda
  const errado = await again(r);
  errado.cifradas['Trabalho/Cofre/Chaves'].content = await C.encryptWith(key, 'x', { path: 'Trabalho/Outra', counter: 9 });
  assert.equal((await c.post('/api/espacos/' + cl + '/unir', { ...body, ...errado })).status, 400);
  assert.ok(existe('Contas/Alfa') && existe('Contas/Cofre/Chaves'));
  r = await c.post('/api/espacos/' + cl + '/unir', { ...body, ...(await again(r)) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await C.decryptWith(key, disco('Trabalho/Cofre/Chaves'), { path: 'Trabalho/Cofre/Chaves' }), 'as chaves');
  assert.ok(existe('Trabalho/Alfa'));
  assert.equal(fs.existsSync(path.join(srv.dataDir, 'Contas')), false);
});

test('tokens limitados a um espaço: só veem e escrevem nesse espaço (REST e MCP)', async (t) => {
  const { srv, c, idOf } = await setup(t);
  const tr = await idOf('Trabalho');
  const mk = async (espaco) => c.post('/api/seguranca/tokens', { pass: PASS, name: 'Agente ' + (espaco || 'todos'), scope: 'write', ...(espaco !== undefined ? { espaco } : {}) });
  assert.equal((await mk('e0000000000000000')).status, 400, 'um espaço que não existe');
  const lim = await mk(tr);
  assert.equal(lim.status, 201, JSON.stringify(lim.data));
  assert.equal(lim.data.espaco, tr);
  assert.equal((await c.get('/api/seguranca/tokens')).data.tokens.find((x) => x.id === lim.data.id).espaco, tr);
  const all = agent(srv.url, (await mk()).data.token);
  const one = agent(srv.url, lim.data.token);
  // o token de todos os espaços: sem «space», o principal; com ele, qualquer um
  assert.deepEqual(paths((await all.get('/api/v1/notes')).data.notes), ['Casa', 'Notas']);
  assert.deepEqual(paths((await all.get('/api/v1/notes?space=Trabalho')).data.notes), ['Modelos/Reunião', 'Notas', 'Plano']);
  assert.deepEqual((await all.get('/api/v1/spaces')).data.spaces.map((x) => x.name), ['Pessoal', 'Trabalho', 'Clientes']);
  // o token de Trabalho: o espaço dele por omissão, e mais nenhum
  assert.deepEqual((await one.get('/api/v1/')).data.token.space, 'Trabalho');
  assert.deepEqual(paths((await one.get('/api/v1/notes')).data.notes), ['Modelos/Reunião', 'Notas', 'Plano']);
  assert.deepEqual((await one.get('/api/v1/spaces')).data.spaces, [{ name: 'Trabalho', notes: 3 }]);
  assert.deepEqual(paths((await one.get('/api/v1/search?q=' + enc('orçamento'))).data.results), ['Plano']);
  assert.deepEqual((await one.get('/api/v1/tags')).data.tags.map((x) => x.tag), ['projeto']);
  assert.deepEqual((await one.get('/api/v1/tasks')).data.tasks.map((x) => x.path), ['Plano']);
  for (const p of ['/api/v1/notes?space=Pessoal', '/api/v1/notes?space=Clientes', '/api/v1/notes/Casa?space=Pessoal', '/api/v1/tags?space=Clientes', '/api/v1/search?q=x&space=Pessoal']) {
    assert.equal((await one.get(p)).status, 403, p);
  }
  // escrever: dentro do espaço sim; fora, nunca (nem com um caminho do principal)
  assert.equal((await one.post('/api/v1/notes', { path: 'Nova', content: 'x' })).status, 201);
  assert.ok(fs.existsSync(path.join(srv.dataDir, 'Trabalho', 'Nova.md')));
  assert.equal((await one.post('/api/v1/notes?space=Pessoal', { path: 'Intrusa', content: 'x' })).status, 403);
  assert.equal(fs.existsSync(path.join(srv.dataDir, 'Intrusa.md')), false);
  assert.equal((await one.post('/api/v1/notes/' + enc('Casa') + '/append?space=Pessoal', { content: 'x' })).status, 403);
  // pelo MCP, o mesmo
  const listed = await one.tool('list_notes', {});
  assert.deepEqual(paths(JSON.parse(listed.content[0].text).notes), ['Modelos/Reunião', 'Notas', 'Nova', 'Plano']);
  const denied = await one.tool('read_note', { space: 'Pessoal', path: 'Casa' });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /só tem acesso ao espaço «Trabalho»/);
  // o espaço do token mudou de nome: continua a ser o mesmo (o id não muda)
  assert.equal((await c.put('/api/espacos/' + tr, { nome: 'Empresa' })).status, 200);
  assert.deepEqual((await one.get('/api/v1/spaces')).data.spaces.map((x) => x.name), ['Empresa']);
  // eliminado: o token deixa de ver o que quer que seja
  assert.equal((await c.del('/api/espacos/' + tr + '?confirmar=Empresa')).status, 200);
  assert.equal((await one.get('/api/v1/notes')).status, 403);
  // criar, unir e eliminar espaços não existe na API dos agentes
  assert.equal((await all.post('/api/v1/spaces', { nome: 'X' })).status, 405);
});

// Todas as leituras de um token de um só espaço, pelo REST e pelo MCP: nenhuma resposta traz um texto de outro
// espaço, peça-se o espaço que se pedir (pelo nome, pelo id, noutras maiúsculas) ou nenhum. As operações vêm do
// tools/list: uma operação de leitura nova sem uma linha em READS faz o teste falhar.
test('tokens limitados a um espaço: nenhuma leitura (REST, MCP ou OpenAPI) traz notas de outro espaço', async (t) => {
  const { srv, c, idOf } = await setup(t, { env: { API_REQUESTS_PER_MIN: '10000' } }); // (são muitos pedidos)
  assert.equal((await c.post('/api/docs', { path: 'Trabalho/Diário/' + new Date().toISOString().slice(0, 10), content: 'dia de trabalho\n' })).status, 201);
  assert.equal((await c.post('/api/docs', { path: 'Diário/' + new Date().toISOString().slice(0, 10), content: 'dia de casa\n' })).status, 201);
  const ids = { Trabalho: await idOf('Trabalho'), Clientes: await idOf('Clientes'), Pessoal: 'principal' };
  const token = async (espaco) => agent(srv.url, (await c.post('/api/seguranca/tokens', { pass: PASS, name: 'Só ' + espaco, scope: 'read', espaco })).data.token);
  // o que é de cada espaço (e não pode aparecer nas respostas de um token de outro)
  const OF = {
    Pessoal: ['pintar a sala', 'orçamento da casa', 'apontamentos de casa', 'dia de casa', '#casa'],
    Trabalho: ['rever o plano', 'orçamento do ano', 'apontamentos de trabalho', 'dia de trabalho', 'Reunião', 'projeto'],
    Clientes: ['ligar ao cliente', 'orçamento enviado', 'Alfa', 'cliente']
  };
  // os argumentos de cada leitura (um caminho que existe nos dois espaços, para as que leem uma nota)
  const READS = {
    search_notes: { args: { query: 'orçamento' }, rest: (q) => '/search?q=' + enc('orçamento') + q },
    list_notes: { args: {}, rest: (q) => '/notes?x=' + q },
    read_note: { args: { path: 'Notas' }, rest: (q) => '/notes/Notas?x=' + q },
    list_tags: { args: {}, rest: (q) => '/tags?x=' + q },
    list_spaces: { args: {}, rest: () => '/spaces' },
    backlinks: { args: { path: 'Notas' }, rest: (q) => '/notes/Notas/backlinks?x=' + q },
    daily_note: { args: {}, rest: (q) => '/daily?x=' + q },
    list_tasks: { args: { status: 'all' }, rest: (q) => '/tasks?status=all' + q }
  };
  const rpc = async (a, method, params) => (await a.post('/mcp', { jsonrpc: '2.0', id: 1, method, params })).data.result;
  for (const mine of ['Trabalho', 'Pessoal']) {
    const a = await token(ids[mine]);
    const others = Object.keys(OF).filter((s) => s !== mine);
    const leak = (text, where) => { for (const s of others) for (const w of OF[s]) assert.ok(!text.includes(w), `${mine}: ${where} traz «${w}», de ${s}`); };
    const tools = (await rpc(a, 'tools/list', {})).tools.map((x) => x.name);
    assert.deepEqual(tools.filter((x) => !READS[x]), [], 'cada leitura tem uma linha em READS');
    for (const [op, r] of Object.entries(READS)) {
      // sem «space»: o espaço do token, com o que é dele
      const own = await a.tool(op, r.args);
      assert.equal(own.isError, false, `${mine} ${op}: ${own.content[0].text}`);
      leak(own.content.map((x) => x.text).join('\n'), op);
      const rest = await a.get('/api/v1' + r.rest(''));
      assert.equal(rest.status, 200, `${mine} ${op}: ${JSON.stringify(rest.data)}`);
      leak(JSON.stringify(rest.data), 'GET ' + r.rest(''));
      // os outros espaços, de todas as formas de os dizer: recusado (e sem o texto deles na mensagem)
      if (op === 'list_spaces') continue;
      for (const s of others) {
        for (const space of [s, s.toUpperCase(), ids[s], s === 'Pessoal' ? 'Personal' : ' ' + s + ' ']) {
          const m = await a.tool(op, { ...r.args, space });
          assert.equal(m.isError, true, `${mine} ${op} space=${space}`);
          leak(m.content[0].text, `${op} space=${space}`);
          const g = await a.get('/api/v1' + r.rest('&space=' + enc(space)));
          assert.equal(g.status, 403, `${mine} GET ${r.rest('&space=' + space)}: ${JSON.stringify(g.data)}`);
          leak(JSON.stringify(g.data), `GET space=${space}`);
        }
      }
    }
    // um caminho que sai do espaço também não lê nada
    for (const p of ['../Casa', '/Casa', 'Clientes/Alfa', 'clientes/Alfa', '..%2FCasa', 'Trabalho/Notas']) {
      const m = await a.tool('read_note', { path: p });
      leak(m.content.map((x) => x.text).join('\n'), 'read_note ' + p);
      const g = await a.get('/api/v1/notes/' + enc(p));
      leak(JSON.stringify(g.data), 'GET /notes/' + p);
    }
    // a documentação OpenAPI não tem dados do dono, de nenhum espaço (só se procuram as frases e os nomes das notas:
    // «cliente» ou «projeto» podem estar no texto da documentação)
    const doc = await a.get('/api/v1/openapi.json');
    assert.equal(doc.status, 200);
    const docText = JSON.stringify(doc.data);
    for (const w of Object.values(OF).flat().filter((x) => x.includes(' ') || /^[A-Z]/.test(x))) assert.ok(!docText.includes(w), `openapi.json traz «${w}»`);
  }
});

test('fronteiras: fundo demais, outras maiúsculas, diário do principal noutro espaço, nomes repetidos, desmarcar e unir na raiz com pastas encaixadas', async (t) => {
  const { srv, c, spaces, idOf } = await setup(t);
  const mainTok = (await c.post('/api/seguranca/tokens', { pass: PASS, name: 'Principal', scope: 'write', espaco: 'principal' })).data.token;
  const allTok = (await c.post('/api/seguranca/tokens', { pass: PASS, name: 'Todos', scope: 'write' })).data.token;
  const main = agent(srv.url, mainTok);
  const all = agent(srv.url, allTok);

  // 1. um caminho que, com a pasta do espaço à frente, passaria do limite de pastas: recusado (não fica escondido)
  const deep = await all.post('/api/v1/notes?space=Trabalho', { path: 'a/b/c/d/Nota', content: 'x' });
  assert.equal(deep.status, 400);
  assert.match(deep.data.error, /fundo demais/);
  assert.equal(fs.existsSync(path.join(srv.dataDir, 'Trabalho', 'a')), false);
  assert.equal((await all.post('/api/v1/notes?space=Trabalho', { path: 'a/b/c/Nota', content: 'x' })).status, 201);

  // 2. "trabalho/…" no principal (outras maiúsculas): num disco que não as distingue era o espaço Trabalho
  assert.equal((await main.get('/api/v1/notes/' + enc('trabalho/Plano'))).status, 403);
  assert.equal((await main.post('/api/v1/notes', { path: 'trabalho/Intrusa', content: 'x' })).status, 403);
  assert.equal((await all.post('/api/v1/notes', { path: 'trabalho/Intrusa', content: 'x' })).status, 400);
  // a app também não cria uma pasta de topo com o nome de um espaço noutras maiúsculas
  assert.equal((await c.post('/api/docs', { path: 'TRABALHO/Outra', content: 'x' })).status, 409);
  assert.equal((await c.post('/api/docs/' + enc('Casa') + '/rename', { path: 'trabalho/Casa' })).status, 409);
  // nem um espaço com o nome de outro noutras maiúsculas (criar, mudar o nome)
  assert.equal((await c.post('/api/espacos', { nome: 'clientes' })).status, 409);
  assert.equal((await c.put('/api/espacos/' + await idOf('Trabalho'), { nome: 'CLIENTES' })).status, 409);

  // 3. o diário e os modelos do principal não ficam dentro de outro espaço
  assert.equal((await c.post('/api/espacos', { nome: 'Diário' })).status, 409); // a pasta ainda não existe, mas é a do diário
  assert.equal((await c.put('/api/espacos/principal', { diario: 'Trabalho/Diário' })).status, 400);
  assert.equal((await c.put('/api/espacos/principal', { modelos: 'clientes/Modelos' })).status, 400);

  // 4. o principal não fica com o nome de outro espaço
  assert.equal((await c.put('/api/espacos/principal', { nome: 'trabalho' })).status, 409);
  assert.equal((await c.put('/api/espacos/principal', { nome: 'Eu' })).status, 200);

  // 5. deixar de usar como espaço (pela rota das pastas): une-o ao principal, com as notas onde estavam
  assert.equal((await c.post('/api/pastas/Clientes/espaco', { on: false })).status, 200);
  assert.equal((await spaces()).some((x) => x.pasta === 'Clientes'), false);
  assert.ok(fs.existsSync(path.join(srv.dataDir, 'Clientes', 'Alfa.md')));

  // 6. unir na raiz do principal quando uma pasta do espaço tem o nome dele: "T/T/X" → "T/X" espera por "T/X" → "X"
  for (const [p, content] of [['Tt/Tt/X', 'de dentro\n'], ['Tt/X', 'de fora\n']]) assert.equal((await c.post('/api/docs', { path: p, content })).status, 201);
  assert.equal((await c.post('/api/pastas/Tt/espaco', { on: true })).status, 200);
  const tt = await idOf('Tt');
  const prev = await c.post('/api/espacos/' + tt + '/unir', { para: 'principal', modo: 'raiz' });
  assert.equal(prev.status, 200);
  const done = await c.post('/api/espacos/' + tt + '/unir', { para: 'principal', modo: 'raiz', aplicar: true, mapa: prev.data.movimentos });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(fs.readFileSync(path.join(srv.dataDir, 'X.md'), 'utf8'), 'de fora\n');
  assert.equal(fs.readFileSync(path.join(srv.dataDir, 'Tt', 'X.md'), 'utf8'), 'de dentro\n');
});

// Unir espaços com o processo a morrer (SIGKILL) depois de as notas mudarem de sítio e antes do histórico, dos
// favoritos, das partilhas e da configuração: ao arrancar, o servidor acaba a união (o diário .espaco-uniao-*.json).
test('unir: o processo morre depois de mover as notas e antes dos metadados — o arranque acaba a união', async (t) => {
  const { spawnSync } = require('node:child_process');
  const os = require('node:os');
  const STORE = path.join(__dirname, '..', '..', 'lib', 'store.js');
  // (o processo da união: o mesmo armazenamento do servidor, que se mata a si próprio no ponto exato)
  const KILL = `const { createStore } = require(${JSON.stringify(STORE)});
const [dir, de, para, modo] = process.argv.slice(1);
const s = createStore(dir, { faults: { mergeMoved: () => process.kill(process.pid, 'SIGKILL') } });
(async () => {
  const prev = await s.mergeSpaces({ de, para, modo });
  await s.mergeSpaces({ de, para, modo, aplicar: true, mapa: prev.movimentos });
  console.log('a união acabou sem morrer');
})().catch((e) => { console.error(e); process.exit(2); });`;
  const journals = (dir) => fs.readdirSync(dir).filter((n) => /^\.espaco-uniao-/.test(n));

  for (const caso of [{ modo: 'pasta', para: 'Trabalho' }, { modo: 'raiz', para: '' }]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-uniao-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    let srv = await startServer({ dataDir: dir });
    let c = client(srv.url);
    await c.login();
    for (const [p, content] of [['Trabalho/Plano', 'plano\n'], ['Notas', 'de casa\n'], ['Arquivo/Ideia', 'ideia\n'], ['Arquivo/Notas', 'arquivadas\n'], ['Arquivo/Sub/Plano', 'sub\n']]) {
      assert.equal((await c.post('/api/docs', { path: p, content })).status, 201, p);
    }
    for (const s of ['Trabalho', 'Arquivo']) assert.equal((await c.post('/api/pastas/' + enc(s) + '/espaco', { on: true })).status, 200);
    const espacosNow = (await c.get('/api/espacos')).data.espacos;
    const de = espacosNow.find((x) => x.pasta === 'Arquivo').id;
    const para = caso.para ? espacosNow.find((x) => x.pasta === caso.para).id : 'principal';
    // o histórico (uma versão), os favoritos e uma partilha das notas que vão mudar de sítio
    const got = await c.get('/api/docs/' + enc('Arquivo/Ideia'));
    assert.equal((await c.put('/api/docs/' + enc('Arquivo/Ideia'), { content: 'ideia v2\n', baseUpdated: got.data.updated })).status, 200);
    assert.equal((await c.get('/api/docs/' + enc('Arquivo/Ideia') + '/historico')).data.length, 1);
    for (const p of ['Arquivo/Ideia', 'Arquivo/Notas', 'Notas']) assert.equal((await c.post('/api/docs/' + enc(p) + '/favorito', { on: true })).status, 200);
    const share = (await c.post('/api/docs/' + enc('Arquivo/Sub/Plano') + '/partilhas', { dias: 7 })).data;
    const mapa = new Map((await c.post('/api/espacos/' + de + '/unir', { para, modo: caso.modo })).data.movimentos);
    const onde = (p) => mapa.get(p);
    if (caso.modo === 'raiz') assert.equal(onde('Arquivo/Notas'), 'Notas (de Arquivo)', 'com uma colisão');
    await srv.stop();

    // A união, num processo que morre logo depois de mover as notas
    const r = spawnSync(process.execPath, ['-e', KILL, dir, de, para, caso.modo], { encoding: 'utf8', timeout: 30000 });
    assert.doesNotMatch(r.stdout, /acabou/, caso.modo);
    assert.notEqual(r.status, 0, r.stderr);
    assert.notEqual(r.status, 2, r.stderr);
    // ao morrer: as notas já estão no sítio novo, o diário ficou, e os metadados ainda são os de antes
    for (const p of ['Arquivo/Ideia', 'Arquivo/Notas', 'Arquivo/Sub/Plano']) {
      assert.ok(fs.existsSync(path.join(dir, ...onde(p).split('/')) + '.md'), onde(p));
      assert.equal(fs.existsSync(path.join(dir, ...p.split('/')) + '.md'), false, p);
    }
    assert.equal(journals(dir).length, 1);
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, '.markton-config.json'), 'utf8')).espacos.includes('Arquivo'));
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, '.markton-meta.json'), 'utf8')).favoritos.includes('Arquivo/Ideia'));

    // O arranque acaba a união
    srv = await startServer({ dataDir: dir });
    t.after(() => srv.stop());
    assert.match(srv.output(), /1 união\(ões\) que ficaram a meio foram acabadas/);
    c = client(srv.url);
    await c.login();
    assert.deepEqual(journals(dir), []);
    // a configuração: o espaço deixou de existir
    assert.deepEqual((await c.get('/api/espacos')).data.espacos.map((x) => x.pasta), ['', 'Trabalho']);
    // os favoritos: nos caminhos novos (e o que não mudou, onde estava)
    const docs = (await c.get('/api/docs')).data.docs;
    const favs = docs.filter((d) => d.fav).map((d) => d.path).sort();
    assert.deepEqual(favs, [onde('Arquivo/Ideia'), onde('Arquivo/Notas'), 'Notas'].sort());
    // as partilhas: a ligação pública abre a nota no sítio novo
    assert.deepEqual((await c.get('/api/partilhas')).data.map((x) => [x.id, x.path]), [[share.id, onde('Arquivo/Sub/Plano')]]);
    assert.equal((await c.get('/api/docs/' + enc(onde('Arquivo/Sub/Plano')) + '/partilhas')).data.length, 1);
    // o histórico: a versão foi com a nota, e o sítio antigo ficou vazio
    const hist = (await c.get('/api/docs/' + enc(onde('Arquivo/Ideia')) + '/historico')).data;
    assert.equal(hist.length, 1);
    assert.equal((await c.get('/api/docs/' + enc(onde('Arquivo/Ideia')) + '/historico/' + hist[0].id)).data.content, 'ideia\n');
    assert.equal(fs.existsSync(path.join(dir, '.historico', 'Arquivo', 'Ideia')), false);
    // as notas, todas no sítio novo, com o texto de antes
    assert.equal((await c.get('/api/docs/' + enc(onde('Arquivo/Ideia')))).data.content, 'ideia v2\n');
    if (caso.modo === 'raiz') assert.equal(fs.existsSync(path.join(dir, 'Arquivo')), false, 'a pasta do espaço que ficou vazia saiu');
  }
});

test('limite de pastas, o mesmo em todo o lado: criar, mover, restaurar e unir recusam antes de mexer em qualquer ficheiro', async (t) => {
  const { srv, c, spaces, idOf } = await setup(t);
  const ESP = require('../../public/js/espacos.js');
  const fundo = (r) => { assert.equal(r.status, 400, JSON.stringify(r.data)); assert.match(r.data.error, /fundo demais/); return r; };
  const onDisk = (p) => fs.existsSync(path.join(srv.dataDir, ...p.split('/')) + '.md');
  assert.equal(ESP.MAX_DEPTH, 5);
  assert.equal(ESP.fits('a/b/c/d/Nota'), true);
  assert.equal(ESP.fits('a/b/c/d/e/Nota'), false);
  assert.equal(ESP.fits('a/b/c/d', 'pasta'), true);
  assert.equal(ESP.fits('a/b/c/d/e', 'pasta'), false);

  // criar: uma nota (app e API) e uma pasta
  fundo(await c.post('/api/docs', { path: 'a/b/c/d/e/Nota', content: 'x' }));
  fundo(await c.post('/api/pastas', { path: 'a/b/c/d/e' }));
  const tok = (await c.post('/api/seguranca/tokens', { pass: PASS, name: 'Todos', scope: 'write' })).data.token;
  fundo(await agent(srv.url, tok).post('/api/v1/notes', { path: 'a/b/c/d/e/Nota', content: 'x' }));
  assert.equal(fs.existsSync(path.join(srv.dataDir, 'a')), false);
  assert.equal((await c.post('/api/docs', { path: 'a/b/c/d/Nota', content: 'x' })).status, 201);

  // mover: uma nota; uma pasta com uma subpasta (a nota dela ficaria a 6); nada muda de sítio
  fundo(await c.post('/api/docs/' + enc('Casa') + '/rename', { path: 'a/b/c/d/e/Casa' }));
  assert.equal((await c.post('/api/docs', { path: 'Rasa/x/y/Nota', content: 'x' })).status, 201);
  const r = fundo(await c.post('/api/pastas/' + enc('Rasa/x') + '/rename', { path: 'Rasa/a/b/x' }));
  assert.match(r.data.error, /[«"]Rasa\/a\/b\/x\/y\/Nota[»"]/);
  assert.ok(onDisk('Rasa/x/y/Nota'));
  assert.equal(fs.existsSync(path.join(srv.dataDir, 'Rasa', 'a')), false);
  assert.equal((await c.post('/api/pastas/' + enc('Rasa/x') + '/rename', { path: 'Rasa/a/x' })).status, 200, 'a 5 cabe');

  // restaurar: uma pasta apagada volta ao sítio dela (cabe)
  assert.equal((await c.del('/api/pastas/' + enc('Rasa/a') + '?tudo=1')).status, 200);
  const lixo = (await c.get('/api/lixo')).data.items.find((x) => x.path === 'Rasa/a');
  assert.equal((await c.post('/api/lixo/restaurar', { trash: lixo.trash })).status, 200);
  assert.ok(onDisk('Rasa/a/x/y/Nota'));

  // unir: na pasta «Clientes» dentro do Trabalho, a nota a 5 ficaria a 6; na raiz cabe
  assert.equal((await c.post('/api/docs', { path: 'Clientes/a/b/c/Fundo', content: 'f\n' })).status, 201);
  const cl = await idOf('Clientes');
  const tr = await idOf('Trabalho');
  let prev = (await c.post('/api/espacos/' + cl + '/unir', { para: tr, modo: 'pasta' })).data;
  assert.deepEqual(prev.fundas, [{ de: 'Clientes/a/b/c/Fundo', para: 'Trabalho/Clientes/a/b/c/Fundo' }]);
  assert.match(prev.bloqueio, /^Não é possível unir assim: 1 nota ficaria funda demais .*«Trabalho\/Clientes\/a\/b\/c\/Fundo».* Une «Na raiz do destino»/);
  const go = await c.post('/api/espacos/' + cl + '/unir', { para: tr, modo: 'pasta', aplicar: true, mapa: prev.movimentos });
  assert.equal(go.status, 400);
  assert.equal(go.data.error, prev.bloqueio);
  assert.ok(onDisk('Clientes/a/b/c/Fundo'));
  assert.ok((await spaces()).some((x) => x.pasta === 'Clientes'), 'nada mudou');
  assert.deepEqual(fs.readdirSync(srv.dataDir).filter((n) => /^\.espaco-uniao-/.test(n)), []);
  prev = (await c.post('/api/espacos/' + cl + '/unir', { para: tr, modo: 'raiz' })).data;
  assert.deepEqual([prev.fundas, prev.bloqueio], [[], null]);

  // uma nota que já está funda demais (posta no disco à mão: a app não a mostra) também impede unir
  fs.mkdirSync(path.join(srv.dataDir, 'Clientes', 'a', 'b', 'c', 'd'), { recursive: true });
  fs.writeFileSync(path.join(srv.dataDir, 'Clientes', 'a', 'b', 'c', 'd', 'Escondida.md'), 'e\n');
  prev = (await c.post('/api/espacos/' + cl + '/unir', { para: tr, modo: 'raiz' })).data;
  assert.deepEqual(prev.fundas, [{ de: 'Clientes/a/b/c/d/Escondida', para: null }]);
  assert.match(prev.bloqueio, /1 nota já está funda demais e não aparece na app: «Clientes\/a\/b\/c\/d\/Escondida»/);
  assert.equal((await c.post('/api/espacos/' + cl + '/unir', { para: tr, modo: 'raiz', aplicar: true, mapa: prev.movimentos })).status, 400);
  assert.ok(onDisk('Clientes/a/b/c/Fundo'));
});
