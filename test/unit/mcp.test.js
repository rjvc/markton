'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../../lib/store');
const { createNotas } = require('../../lib/notas');
const { createMcp, PROTOCOL_VERSIONS } = require('../../lib/mcp');
const I18N = require('../../public/js/i18n.js');

// Um agente que pede português (Accept-Language: pt-PT); sem t, as mensagens vão em inglês
const PT = { t: I18N.criar('pt-PT').t, lingua: 'pt-PT' };

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-mcp-'));
  const s = createStore(dir);
  const logged = [];
  const mcp = createMcp({ notas: createNotas(s), version: () => 'abc123', log: { error: (e) => logged.push(e) } });
  let id = 0;
  // Um pedido JSON-RPC: devolve { status, result | error }
  const rpc = async (method, params, ctx = { canWrite: true, ...PT }) => {
    const out = await mcp.handle({ jsonrpc: '2.0', id: ++id, method, ...(params === undefined ? {} : { params }) }, ctx);
    assert.equal(out.body.jsonrpc, '2.0');
    assert.equal(out.body.id, id);
    return { status: out.status, ...out.body };
  };
  const tool = async (name, args, ctx) => (await rpc('tools/call', { name, arguments: args }, ctx)).result;
  return { dir, s, mcp, rpc, tool, logged, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const READ = { canWrite: false, ...PT };

test('initialize: combina a versão do protocolo e apresenta o servidor', async () => {
  const { rpc, done } = fresh();
  for (const v of PROTOCOL_VERSIONS) {
    const r = await rpc('initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 'teste', version: '1' } });
    assert.equal(r.status, 200);
    assert.equal(r.result.protocolVersion, v, 'uma versão conhecida é aceite');
  }
  const r = await rpc('initialize', { protocolVersion: '2099-01-01', capabilities: {}, clientInfo: { name: 'teste', version: '1' } });
  assert.equal(r.result.protocolVersion, PROTOCOL_VERSIONS[0], 'uma desconhecida recebe a mais recente que o servidor fala');
  assert.deepEqual(r.result.capabilities, { tools: { listChanged: false } });
  assert.deepEqual(r.result.serverInfo, { name: 'markton', title: 'Markton', version: 'abc123' });
  assert.match(r.result.instructions, /read_note/);
  assert.deepEqual((await rpc('ping')).result, {});
  done();
});

test('tools/list: as ferramentas pedidas, e as de escrita só para quem escreve', async () => {
  const { rpc, done } = fresh();
  const all = (await rpc('tools/list')).result.tools;
  assert.deepEqual(all.map((t) => t.name).sort(), ['backlinks', 'complete_task', 'create_note', 'daily_note', 'list_notes', 'list_spaces', 'list_tags', 'list_tasks', 'move_to_trash', 'read_note', 'search_notes', 'update_note']);
  for (const t of all) {
    assert.equal(t.inputSchema.type, 'object', t.name);
    assert.equal(typeof t.description, 'string');
  }
  const read = (await rpc('tools/list', {}, READ)).result.tools.map((t) => t.name).sort();
  assert.deepEqual(read, ['backlinks', 'daily_note', 'list_notes', 'list_spaces', 'list_tags', 'list_tasks', 'read_note', 'search_notes']);
  done();
});

test('tools/call: procurar, ler, criar e alterar', async () => {
  const { s, tool, done } = fresh();
  const made = await tool('create_note', { path: 'Trabalho/Plano', content: '# Plano\n\nVer [[Notas]] #ideia' });
  assert.equal(made.isError, false);
  assert.equal(JSON.parse(made.content[0].text).path, 'Trabalho/Plano');
  const found = JSON.parse((await tool('search_notes', { query: 'plano' })).content[0].text);
  assert.deepEqual(found.results.map((x) => x.path), ['Trabalho/Plano']);
  // ler: os dados em JSON e o Markdown tal e qual, em dois blocos de texto
  const read = await tool('read_note', { path: 'Trabalho/Plano' });
  assert.deepEqual(read.content.map((c) => c.type), ['text', 'text']);
  const meta = JSON.parse(read.content[0].text);
  assert.deepEqual([meta.path, meta.tags], ['Trabalho/Plano', ['ideia']]);
  assert.equal(read.content[1].text, '# Plano\n\nVer [[Notas]] #ideia');
  const app = await tool('update_note', { path: 'Trabalho/Plano', content: '- passo 1', mode: 'append' });
  assert.equal(app.isError, false);
  const rep = await tool('update_note', { path: 'Trabalho/Plano', content: 'novo', mode: 'replace', baseUpdated: JSON.parse(app.content[0].text).updated });
  assert.equal(rep.isError, false);
  assert.equal((await s.read('Trabalho/Plano')).content, 'novo');
  assert.deepEqual(JSON.parse((await tool('list_tags', {})).content[0].text), { tags: [] });
  assert.equal((await tool('daily_note', { create: true })).isError, false);
  assert.equal((await tool('move_to_trash', { path: 'Trabalho/Plano' })).isError, false);
  done();
});

test('erros das ferramentas vão no resultado (isError), para o modelo os ler', async () => {
  const { s, tool, rpc, done } = fresh();
  await s.create('Nota', 'v1');
  const missing = await tool('read_note', { path: 'Nao existe' });
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /não encontrado/);
  // conflito: diz qual é a versão atual
  await new Promise((r) => setTimeout(r, 20));
  const cur = await s.read('Nota');
  const conflict = await tool('update_note', { path: 'Nota', content: 'v2', mode: 'replace', baseUpdated: cur.updated - 5000 });
  assert.equal(conflict.isError, true);
  assert.match(conflict.content[0].text, /mudou/);
  assert.ok(conflict.content[0].text.includes(JSON.stringify({ updated: cur.updated })));
  // só leitura: as ferramentas de escrita são recusadas e nada muda
  for (const [name, args] of [['create_note', { path: 'Nova', content: 'x' }], ['update_note', { path: 'Nota', content: 'x', mode: 'append' }], ['move_to_trash', { path: 'Nota' }], ['daily_note', { create: true }]]) {
    const r = await tool(name, args, READ);
    assert.equal(r.isError, true, name);
    assert.match(r.content[0].text, /só de leitura/);
  }
  assert.deepEqual((await s.list()).docs.map((d) => d.path), ['Nota']);
  assert.equal((await s.read('Nota')).content, 'v1');
  // ferramenta ou argumentos que não existem: erro do protocolo
  assert.equal((await rpc('tools/call', { name: 'apagar_tudo', arguments: {} })).error.code, -32602);
  assert.equal((await rpc('tools/call', { name: 'constructor' })).error.code, -32602);
  assert.equal((await rpc('tools/call', { arguments: {} })).error.code, -32602);
  assert.equal((await rpc('tools/call', { name: 'read_note', arguments: ['Nota'] })).error.code, -32602);
  assert.equal((await rpc('tools/call', [])).error.code, -32602);
  // sem argumentos: a ferramenta diz o que falta
  assert.equal((await tool('read_note', undefined)).isError, true);
  done();
});

test('um erro inesperado não sai para o cliente', async () => {
  const logged = [];
  const boom = { has: () => true, call: async () => { throw new Error('segredo interno em /data/x'); }, tools: () => [], blocks: () => [] };
  const mcp = createMcp({ notas: boom, log: { error: (e) => logged.push(e) } });
  const out = await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x', arguments: {} } }, PT);
  assert.deepEqual(out.body.result, { content: [{ type: 'text', text: 'Erro interno do servidor.' }], isError: true });
  assert.equal(logged.length, 1);
  // sem língua pedida: em inglês
  const en = await mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'x', arguments: {} } }, {});
  assert.deepEqual(en.body.result, { content: [{ type: 'text', text: 'Internal server error.' }], isError: true });
});

test('JSON-RPC: notificações, métodos desconhecidos, pedidos inválidos e lotes', async () => {
  const { mcp, rpc, done } = fresh();
  const ctx = { canWrite: false };
  // notificações e respostas do cliente não têm resposta
  assert.deepEqual(await mcp.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx), { status: 202 });
  assert.deepEqual(await mcp.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }, ctx), { status: 202 });
  assert.deepEqual(await mcp.handle({ jsonrpc: '2.0', id: 9, result: {} }, ctx), { status: 202 });
  const unknown = await rpc('resources/list');
  assert.equal(unknown.status, 200);
  assert.equal(unknown.error.code, -32601);
  for (const bad of [{}, { id: 1, method: 'ping' }, { jsonrpc: '1.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 1 }, { jsonrpc: '2.0', id: 1, method: 7 }, { jsonrpc: '2.0', id: { a: 1 }, method: 'ping' }, 'ping', 42, null]) {
    const out = await mcp.handle(bad, ctx);
    assert.equal(out.status, 400, JSON.stringify(bad));
    assert.equal(out.body.error.code, -32600);
  }
  assert.equal((await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'ping', params: 'x' }, ctx)).body.error.code, -32602);
  // lote: uma resposta por pedido, nenhuma para as notificações
  const batch = await mcp.handle([
    { jsonrpc: '2.0', id: 'a', method: 'ping' },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 'b', method: 'nao/existe' }
  ], ctx);
  assert.equal(batch.status, 200);
  assert.deepEqual(batch.body.map((r) => [r.id, Boolean(r.error)]), [['a', false], ['b', true]]);
  assert.deepEqual(await mcp.handle([{ jsonrpc: '2.0', method: 'notifications/initialized' }], ctx), { status: 202 });
  assert.equal((await mcp.handle([], ctx)).status, 400);
  assert.equal((await mcp.handle(new Array(51).fill({ jsonrpc: '2.0', id: 1, method: 'ping' }), ctx)).status, 400);
  const pe = mcp.parseError();
  assert.equal(pe.status, 400);
  assert.equal(pe.body.error.code, -32700);
  done();
});

test('língua: as ferramentas, as instruções e os erros vão na língua do pedido (sem ela, em inglês)', async () => {
  const { rpc, tool, done } = fresh();
  const titulo = async (ctx) => (await rpc('tools/list', {}, ctx)).result.tools.find((t) => t.name === 'read_note').title;
  assert.equal(await titulo({ canWrite: false }), 'Read a note');
  assert.equal(await titulo(READ), 'Ler uma nota');
  const init = async (ctx) => (await rpc('initialize', { protocolVersion: PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: { name: 't', version: '1' } }, ctx)).result.instructions;
  assert.notEqual(await init({}), await init(PT));
  assert.equal((await tool('read_note', { path: 'Nao existe' }, { canWrite: false })).content[0].text, 'Note not found.');
  assert.equal((await tool('read_note', { path: 'Nao existe' }, READ)).content[0].text, 'Documento não encontrado.');
  done();
});
