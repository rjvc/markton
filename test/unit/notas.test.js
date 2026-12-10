'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../../lib/store');
const { createNotas } = require('../../lib/notas');
const { fillTemplate } = require('../../public/js/espacos.js');
const I18N = require('../../public/js/i18n.js');

// 7 de dezembro de 2026, 09:05 (hora local)
const NOW = new Date(2026, 11, 7, 9, 5);
function fresh(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-notas-'));
  const s = createStore(dir);
  const n = createNotas(s, { now: () => NOW, ...opts });
  // (os pedidos em português: as mensagens e a data por extenso da nota do dia vão na língua do pedido)
  const PT = { t: I18N.criar('pt-PT').t, lingua: 'pt-PT' };
  const w = (name, args) => n.call(name, args, { canWrite: true, ...PT });
  const r = (name, args) => n.call(name, args, { canWrite: false, ...PT });
  return { dir, s, n, w, r, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const status = async (p, code) => assert.rejects(p, (e) => e.status === code);
const WRITE = ['create_note', 'update_note', 'complete_task', 'move_to_trash'];
const ALL = ['search_notes', 'list_notes', 'read_note', 'create_note', 'update_note', 'list_tags', 'list_spaces', 'backlinks', 'daily_note', 'list_tasks', 'complete_task', 'move_to_trash'];

test('ferramentas: as de escrita só aparecem com permissão de escrita', () => {
  const { n, done } = fresh();
  const write = n.tools({ canWrite: true });
  assert.deepEqual(write.map((t) => t.name), ALL);
  const read = n.tools({ canWrite: false });
  assert.deepEqual(read.map((t) => t.name), ALL.filter((x) => !WRITE.includes(x)));
  assert.deepEqual(n.tools().map((t) => t.name), read.map((t) => t.name), 'por omissão, só leitura');
  for (const t of write) {
    assert.equal(t.inputSchema.type, 'object');
    assert.ok(t.description.length > 20, t.name);
    for (const k of t.inputSchema.required) assert.ok(t.inputSchema.properties[k], `${t.name}.${k}`);
  }
  // a nota do dia lê com qualquer token; criar só existe para quem escreve
  const daily = (list) => list.find((t) => t.name === 'daily_note');
  assert.ok(daily(write).inputSchema.properties.create);
  assert.equal(daily(read).inputSchema.properties.create, undefined);
  assert.equal(daily(read).annotations.readOnlyHint, true);
  assert.equal(daily(write).annotations.readOnlyHint, false);
  assert.equal(write.find((t) => t.name === 'move_to_trash').annotations.destructiveHint, true);
  assert.equal(read.find((t) => t.name === 'read_note').annotations.readOnlyHint, true);
  done();
});

test('só leitura: nenhuma operação de escrita passa', async () => {
  const { s, r, n, done } = fresh();
  await s.create('Nota', 'texto');
  await status(r('create_note', { path: 'Nova', content: 'x' }), 403);
  await status(r('update_note', { path: 'Nota', content: 'x', mode: 'append' }), 403);
  await status(r('move_to_trash', { path: 'Nota' }), 403);
  await status(r('complete_task', { path: 'Nota', line: 1, text: 'texto' }), 403);
  await status(r('daily_note', { create: true }), 403);
  await status(n.call('create_note', { path: 'Nova' }), 403);
  assert.deepEqual((await s.list()).docs.map((d) => d.path), ['Nota']);
  assert.equal((await s.read('Nota')).content, 'texto');
  await status(r('nao_existe', {}), 404);
  await status(r('read_note', []), 400);
  await status(r('read_note', null), 400);
  done();
});

test('criar e ler: caminhos como na app, sem .md, com etiquetas', async () => {
  const { dir, s, w, r, done } = fresh();
  const c = await w('create_note', { path: ' Trabalho/Plano.md ', content: '# Plano\n\n#Projeto/Folha e #ideia' });
  assert.deepEqual([c.path, c.name], ['Trabalho/Plano', 'Plano']);
  assert.ok(fs.existsSync(path.join(dir, 'Trabalho', 'Plano.md')), 'um ficheiro .md normal, na pasta');
  const got = await r('read_note', { path: 'Trabalho/Plano' });
  assert.deepEqual([got.path, got.name, got.folder, got.content], ['Trabalho/Plano', 'Plano', 'Trabalho', '# Plano\n\n#Projeto/Folha e #ideia']);
  assert.deepEqual(got.tags, ['Projeto/Folha', 'ideia']);
  assert.equal(got.updated, c.updated);
  assert.equal((await r('read_note', { path: 'Trabalho/Plano.MD' })).path, 'Trabalho/Plano');
  await status(w('create_note', { path: 'Trabalho/Plano', content: 'outra' }), 409);
  assert.equal((await w('create_note', { path: 'Vazia' })).path, 'Vazia', 'o conteúdo é opcional');
  assert.equal((await s.read('Vazia')).content, '');
  await status(r('read_note', { path: 'Nao existe' }), 404);
  for (const bad of ['', '   ', '../../etc/passwd', 'a/b/c/d/e/f', '...', 7, null, undefined, {}]) {
    await status(r('read_note', { path: bad }), 400);
    await status(w('create_note', { path: bad, content: 'x' }), 400);
  }
  await status(w('create_note', { path: 'Outra', content: 42 }), 400);
  // nunca sai da pasta de dados nem escreve em pastas ocultas
  await w('create_note', { path: '.historico/x', content: 'y' });
  assert.equal((await r('read_note', { path: 'historico/x' })).content, 'y');
  done();
});

test('listar: por data, com filtro de pasta (e subpastas) e de etiqueta (e subetiquetas)', async () => {
  const { s, r, done } = fresh();
  await s.create('Raiz', 'sem etiquetas');
  await s.create('Trabalho/Plano', '#projeto/folha');
  await s.create('Trabalho/Reuniões/Segunda', '#Reunião #projeto');
  await s.create('Trabalhos/Outro', '#ideia');
  const all = await r('list_notes', {});
  assert.equal(all.total, 4);
  assert.deepEqual(Object.keys(all.notes[0]).sort(), ['folder', 'name', 'path', 'properties', 'size', 'tags', 'updated']);
  const paths = async (args) => (await r('list_notes', args)).notes.map((x) => x.path).sort();
  assert.deepEqual(await paths({ folder: 'Trabalho' }), ['Trabalho/Plano', 'Trabalho/Reuniões/Segunda']);
  assert.deepEqual(await paths({ folder: '/trabalho/' }), ['Trabalho/Plano', 'Trabalho/Reuniões/Segunda'], 'sem distinguir maiúsculas nem barras a mais');
  assert.deepEqual(await paths({ folder: 'Trabalho/Reunioes' }), ['Trabalho/Reuniões/Segunda'], 'sem distinguir acentos');
  assert.deepEqual(await paths({ folder: 'Nao existe' }), []);
  assert.deepEqual(await paths({ tag: 'projeto' }), ['Trabalho/Plano', 'Trabalho/Reuniões/Segunda']);
  assert.deepEqual(await paths({ tag: '#Projeto/Folha' }), ['Trabalho/Plano']);
  assert.deepEqual(await paths({ tag: 'reuniao' }), ['Trabalho/Reuniões/Segunda']);
  assert.deepEqual(await paths({ tag: 'proj' }), [], 'a etiqueta inteira, não um bocado');
  assert.deepEqual(await paths({ folder: 'Trabalho', tag: 'reunião' }), ['Trabalho/Reuniões/Segunda']);
  const page = await r('list_notes', { limit: 2, offset: 1 });
  assert.equal(page.total, 4);
  assert.deepEqual(page.notes.map((x) => x.path), all.notes.slice(1, 3).map((x) => x.path));
  assert.equal((await r('list_notes', { limit: 99999 })).notes.length, 4, 'o limite é encostado ao máximo');
  await status(r('list_notes', { limit: 'dez' }), 400);
  await status(r('list_notes', { limit: 1.5 }), 400);
  await status(r('list_notes', { folder: 3 }), 400);
  done();
});

test('procurar, etiquetas e referências', async () => {
  const { s, w, r, done } = fresh();
  await s.create('Café', 'Notas sobre CAFÉ e chá #bebidas');
  await s.create('Receitas/Bolo', 'Leva café. Ver [[Café]] #bebidas #Doces');
  await s.create('Outra', 'nada a ver #doces');
  const found = await r('search_notes', { query: 'cafe' });
  assert.deepEqual(found.results.map((x) => x.path).sort(), ['Café', 'Receitas/Bolo']);
  assert.ok(found.results.every((x) => typeof x.snippet === 'string' && x.updated));
  assert.equal((await r('search_notes', { query: 'cafe', limit: 1 })).results.length, 1);
  assert.deepEqual((await r('search_notes', { query: 'xyzzy' })).results, []);
  await status(r('search_notes', {}), 400);
  await status(r('search_notes', { query: '   ' }), 400);
  // sem distinguir maiúsculas (#Doces e #doces são a mesma), das mais usadas para as menos
  assert.deepEqual((await r('list_tags', {})).tags.map((t) => [t.tag.toLowerCase(), t.count]), [['bebidas', 2], ['doces', 2]]);
  assert.deepEqual((await r('backlinks', { path: 'Café' })).backlinks.map((x) => x.path), ['Receitas/Bolo']);
  assert.deepEqual((await r('backlinks', { path: 'Outra' })).backlinks, []);
  // uma nota escrita pela API conta logo para as referências e para as etiquetas
  await w('create_note', { path: 'Nova', content: 'Ver [[Outra]] #nova' });
  assert.deepEqual((await r('backlinks', { path: 'Outra' })).backlinks.map((x) => x.path), ['Nova']);
  assert.ok((await r('list_tags', {})).tags.some((t) => t.tag === 'nova'));
  done();
});

test('acrescentar: junta no fim, numa linha nova, sem mexer no resto', async () => {
  const { s, w, done } = fresh();
  await s.create('Diário', 'linha 1');
  const a = await w('update_note', { path: 'Diário', content: 'linha 2\n', mode: 'append' });
  assert.equal((await s.read('Diário')).content, 'linha 1\nlinha 2\n');
  await w('update_note', { path: 'Diário', content: 'linha 3', mode: 'append', baseUpdated: a.updated });
  assert.equal((await s.read('Diário')).content, 'linha 1\nlinha 2\nlinha 3');
  await s.create('Vazia', '');
  await w('update_note', { path: 'Vazia', content: 'primeira', mode: 'append' });
  assert.equal((await s.read('Vazia')).content, 'primeira');
  await status(w('update_note', { path: 'Nao existe', content: 'x', mode: 'append' }), 404);
  await status(w('update_note', { path: 'Diário', content: 'x' }), 400);
  await status(w('update_note', { path: 'Diário', content: 'x', mode: 'apagar' }), 400);
  await status(w('update_note', { path: 'Diário', mode: 'append' }), 400);
  await status(w('update_note', { path: 'Diário', content: 'x', mode: 'append', baseUpdated: 'ontem' }), 400);
  // com a versão lida, acrescentar a uma nota que mudou entretanto é um conflito
  await new Promise((r) => setTimeout(r, 20));
  await assert.rejects(w('update_note', { path: 'Diário', content: 'x', mode: 'append', baseUpdated: a.updated - 5000 }), (e) => e.status === 409 && e.data.updated > 0);
  assert.equal((await s.read('Diário')).content, 'linha 1\nlinha 2\nlinha 3');
  done();
});

test('acrescentar ao mesmo tempo: nenhum texto se perde', async () => {
  const { s, w, done } = fresh();
  await s.create('Registo', 'início');
  await Promise.all(Array.from({ length: 8 }, (_, i) => w('update_note', { path: 'Registo', content: 'entrada ' + i, mode: 'append' })));
  const lines = (await s.read('Registo')).content.split('\n');
  assert.equal(lines.length, 9);
  assert.deepEqual(lines.slice(1).sort(), Array.from({ length: 8 }, (_, i) => 'entrada ' + i));
  done();
});

test('substituir: só com a versão lida, deteta conflitos e deixa a anterior no histórico', async () => {
  const { s, w, r, done } = fresh();
  await s.create('Plano', 'v1');
  const read = await r('read_note', { path: 'Plano' });
  await status(w('update_note', { path: 'Plano', content: 'v2', mode: 'replace' }), 400);
  const up = await w('update_note', { path: 'Plano', content: 'v2', mode: 'replace', baseUpdated: read.updated });
  assert.equal((await s.read('Plano')).content, 'v2');
  // o histórico guarda sempre o que o agente substituiu (mesmo dentro dos 10 minutos)
  let v = await s.versions('Plano');
  assert.equal(v.length, 1);
  assert.equal((await s.version('Plano', v[0].id)).content, 'v1');
  await new Promise((res) => setTimeout(res, 20));
  await w('update_note', { path: 'Plano', content: 'v3', mode: 'replace', baseUpdated: up.updated });
  v = await s.versions('Plano');
  assert.deepEqual(await Promise.all(v.map(async (x) => (await s.version('Plano', x.id)).content)), ['v2', 'v1']);
  // a versão lida já é antiga: conflito, com a versão atual, e nada muda
  await new Promise((res) => setTimeout(res, 20));
  const cur = await s.read('Plano');
  await assert.rejects(w('update_note', { path: 'Plano', content: 'v4', mode: 'replace', baseUpdated: read.updated }),
    (e) => e.status === 409 && e.data.updated === cur.updated && e.chave === 'erro.notaMudou');
  assert.equal((await s.read('Plano')).content, 'v3');
  // substituir não cria notas
  await status(w('update_note', { path: 'Nao existe', content: 'x', mode: 'replace', baseUpdated: 1 }), 404);
  assert.equal((await s.list()).docs.length, 1);
  done();
});

test('limite de tamanho: o mesmo de um documento na app', async () => {
  const { s, w, done } = fresh({ maxBytes: 20 });
  await status(w('create_note', { path: 'Grande', content: 'x'.repeat(21) }), 413);
  await status(w('create_note', { path: 'Acentos', content: 'ã'.repeat(11) }), 413); // conta em bytes
  const c = await w('create_note', { path: 'Justa', content: 'x'.repeat(20) });
  await status(w('update_note', { path: 'Justa', content: 'y', mode: 'append' }), 413);
  await status(w('update_note', { path: 'Justa', content: 'x'.repeat(21), mode: 'replace', baseUpdated: c.updated }), 413);
  assert.equal((await s.read('Justa')).content, 'x'.repeat(20));
  assert.deepEqual((await s.list()).docs.map((d) => d.path), ['Justa']);
  done();
});

test('nota do dia: lê a que existe, cria com o modelo e não duplica', async () => {
  const { s, w, r, done } = fresh();
  await status(r('daily_note', {}), 404);
  await status(w('daily_note', {}), 404);
  const made = await w('daily_note', { create: true });
  assert.deepEqual([made.path, made.date, made.created, made.folder], ['Diário/2026-12-07', '2026-12-07', true, 'Diário']);
  assert.equal(made.content, '# Segunda-feira, 7 de dezembro de 2026\n\n');
  const again = await w('daily_note', { create: true });
  assert.equal(again.created, false);
  assert.equal(again.updated, made.updated);
  assert.equal((await r('daily_note', {})).content, made.content, 'um token só de leitura lê a nota do dia');
  // outro dia, com o modelo "Nota do dia" da pasta dos modelos
  await s.create('Modelos/Nota do dia', '# {{título}}\n{{dia}} · {{data}} · {{hora}}\n\n{{cursor}}- [ ] \n{{desconhecida}}');
  const other = await w('daily_note', { date: '2026-12-25', create: true });
  assert.equal(other.path, 'Diário/2026-12-25');
  assert.equal(other.content, '# 2026-12-25\nSexta-feira, 25 de dezembro de 2026 · 2026-12-25 · 09:05\n\n- [ ] \n{{desconhecida}}');
  assert.equal((await r('daily_note', { date: '2026-12-25' })).created, false);
  await status(r('daily_note', { date: '2026-12-26' }), 404);
  for (const bad of ['amanhã', '2026-13-01', '2026-02-30', '26-12-07', 20261207]) await status(r('daily_note', { date: bad }), 400);
  // as definições mandam: outra pasta, sem modelo, ou um modelo escolhido
  await s.setConfig({ diario: 'Pessoal/Dias', modeloDiario: 'nenhum' });
  const moved = await w('daily_note', { create: true });
  assert.equal(moved.path, 'Pessoal/Dias/2026-12-07');
  assert.equal(moved.content, '# Segunda-feira, 7 de dezembro de 2026\n\n');
  await s.create('Modelos/Semana', 'Semana de {{data}}');
  await s.setConfig({ modeloDiario: 'Modelos/Semana' });
  assert.equal((await w('daily_note', { date: '2026-12-08', create: true })).content, 'Semana de 2026-12-08');
  // uma nota que já existe com outras maiúsculas é a mesma
  await s.setConfig({ diario: 'Diário' });
  await s.create('diário/2027-01-01', 'já cá estava').catch(() => {});
  const same = await w('daily_note', { date: '2027-01-01', create: true });
  assert.equal(same.content, 'já cá estava');
  done();
});

test('lixo: a nota sai da lista e pode ser restaurada', async () => {
  const { s, w, r, done } = fresh();
  await s.create('Trabalho/Velha', 'conteúdo');
  const t = await w('move_to_trash', { path: 'Trabalho/Velha' });
  assert.equal(t.path, 'Trabalho/Velha');
  await status(r('read_note', { path: 'Trabalho/Velha' }), 404);
  const trash = await s.trashList();
  assert.deepEqual(trash.map((x) => [x.trash, x.path, x.kind]), [[t.trash, 'Trabalho/Velha', 'doc']]);
  await s.restore(t.trash);
  assert.equal((await r('read_note', { path: 'Trabalho/Velha' })).content, 'conteúdo');
  await status(w('move_to_trash', { path: 'Nao existe' }), 404);
  // pastas não são notas: não vão para o lixo por aqui
  await status(w('move_to_trash', { path: 'Trabalho' }), 404);
  done();
});

test('modelos: variáveis preenchidas, o resto fica como está', () => {
  const now = new Date(2026, 0, 5, 7, 3);
  const pt = require('../../public/js/i18n.js').criar('pt-PT');
  const out = fillTemplate('{{ Data }} {{hora}} {{DIA}} {{título}} {{titulo}} {{cursor}} {{x}}', { title: 'T', now, tr: pt });
  assert.equal(out, '2026-01-05 07:03 Segunda-feira, 5 de janeiro de 2026 T T {{cursor}} {{x}}');
  // os nomes em inglês; {{dia}} por extenso na língua (no node, por omissão, o inglês); {{data}} é sempre AAAA-MM-DD
  assert.equal(fillTemplate('{{date}} {{time}} {{Day}} {{title}} | {{data}} {{dia}}', { title: 'T', now }), '2026-01-05 07:03 Monday, January 5, 2026 T | 2026-01-05 Monday, January 5, 2026');
});

test('blocos para o MCP: uma nota vai com os dados em JSON e o Markdown à parte', async () => {
  const { s, n, r, done } = fresh();
  await s.create('Nota', '# Título\n\n"aspas" e \\barras');
  const note = await r('read_note', { path: 'Nota' });
  const [meta, body] = n.blocks('read_note', note);
  assert.equal(body, '# Título\n\n"aspas" e \\barras');
  assert.deepEqual(JSON.parse(meta), { path: 'Nota', name: 'Nota', folder: '', updated: note.updated, tags: [], properties: {} });
  const list = await r('list_notes', {});
  assert.deepEqual(JSON.parse(n.blocks('list_notes', list)[0]), list);
  assert.equal(n.has('read_note'), true);
  assert.equal(n.has('toString'), false);
  done();
});

test('tarefas: junta as de todas as notas, por data, com filtros', async () => {
  // NOW é 7 de dezembro de 2026
  const { s, r, done } = fresh();
  await s.create('Casa/Compras', '# Compras\n\n- [ ] leite @2026-12-07 #casa\n- [x] pão 📅 2026-12-01\n- [ ] sem data\n\n```\n- [ ] em código\n```\n');
  await s.create('Trabalho/Projetos/Folha', '- [ ] rever o PR #projeto/folha 📅 2026-12-05\n  - [ ] sub-tarefa @2026-12-20\n- [x] feita sem data #projeto\n');
  await s.create('Modelos/Reunião', '## Próximos passos\n\n- [ ] do modelo @2026-12-07\n');
  await s.create('Sem tarefas', 'texto\n');
  const all = await r('list_tasks', { status: 'all' });
  assert.equal(all.today, '2026-12-07');
  assert.equal(all.total, 6);
  assert.deepEqual(all.tasks.map((t) => `${t.due || '-'} ${t.path}:${t.line} ${t.done ? 'x' : ' '} ${t.text}`), [
    '2026-12-01 Casa/Compras:4 x pão 📅 2026-12-01',
    '2026-12-05 Trabalho/Projetos/Folha:1   rever o PR #projeto/folha 📅 2026-12-05',
    '2026-12-07 Casa/Compras:3   leite @2026-12-07 #casa',
    '2026-12-20 Trabalho/Projetos/Folha:2   sub-tarefa @2026-12-20',
    '- Casa/Compras:5   sem data',
    '- Trabalho/Projetos/Folha:3 x feita sem data #projeto'
  ], 'por data (as sem data no fim); nem as de blocos de código nem as dos modelos');
  assert.deepEqual(all.tasks[1], { path: 'Trabalho/Projetos/Folha', name: 'Folha', folder: 'Trabalho/Projetos', line: 1, text: 'rever o PR #projeto/folha 📅 2026-12-05', done: false, due: '2026-12-05', tags: ['projeto/folha'], overdue: true });
  // atrasada: por fazer e com data antes de hoje (a feita de dia 1 e a de hoje não estão)
  assert.deepEqual(all.tasks.filter((t) => t.overdue).map((t) => t.text), ['rever o PR #projeto/folha 📅 2026-12-05']);

  const lines = async (args) => (await r('list_tasks', args)).tasks.map((t) => `${t.name}:${t.line}`);
  assert.deepEqual(await lines({}), ['Folha:1', 'Compras:3', 'Folha:2', 'Compras:5'], 'por omissão, só as que estão por fazer');
  assert.deepEqual(await lines({ status: 'open' }), ['Folha:1', 'Compras:3', 'Folha:2', 'Compras:5']);
  assert.deepEqual(await lines({ status: 'done' }), ['Compras:4', 'Folha:3']);
  assert.deepEqual(await lines({ folder: 'Trabalho' }), ['Folha:1', 'Folha:2']);
  assert.deepEqual(await lines({ folder: 'casa' }), ['Compras:3', 'Compras:5']);
  assert.deepEqual(await lines({ tag: '#projeto', status: 'all' }), ['Folha:1', 'Folha:3'], 'a etiqueta da linha, com as subetiquetas');
  assert.deepEqual(await lines({ tag: 'casa' }), ['Compras:3']);
  assert.deepEqual(await lines({ to: '2026-12-07' }), ['Folha:1', 'Compras:3'], 'atrasadas e de hoje');
  assert.deepEqual(await lines({ from: '2026-12-07', to: '2026-12-07' }), ['Compras:3']);
  assert.deepEqual(await lines({ from: '2026-12-08' }), ['Folha:2']);
  assert.deepEqual(await lines({ from: '2026-12-01', to: '2026-12-31', status: 'all', folder: 'Casa' }), ['Compras:4', 'Compras:3']);
  assert.deepEqual(await lines({ from: '', to: '', tag: '', folder: '' }), ['Folha:1', 'Compras:3', 'Folha:2', 'Compras:5'], 'filtros vazios não filtram');
  const page = await r('list_tasks', { status: 'all', limit: 2, offset: 1 });
  assert.equal(page.total, 6);
  assert.deepEqual(page.tasks.map((t) => t.line), [1, 3]);
  for (const bad of [{ status: 'feitas' }, { from: '07-12-2026' }, { to: '2026-02-30' }, { from: '2026-12-08', to: '2026-12-07' }, { tag: 7 }, { folder: {} }, { limit: 'dez' }]) {
    await status(r('list_tasks', bad), 400);
  }
  // a pasta dos modelos é a das Definições
  await s.setConfig({ modelos: 'Casa' });
  assert.deepEqual(await lines({}), ['Folha:1', 'Reunião:3', 'Folha:2']);
  done();
});

test('tarefas: «hoje» e as atrasadas seguem o relógio de quem pergunta', async () => {
  let now = new Date(2026, 11, 7, 23, 59);
  const { s, r, done } = fresh({ now: () => now });
  await s.create('Nota', '- [ ] para dia 7 @2026-12-07\n');
  let res = await r('list_tasks', {});
  assert.deepEqual([res.today, res.tasks[0].overdue], ['2026-12-07', false]);
  now = new Date(2026, 11, 8, 0, 1);
  res = await r('list_tasks', {});
  assert.deepEqual([res.today, res.tasks[0].overdue], ['2026-12-08', true]);
  done();
});

test('tarefas: a lista acompanha as alterações às notas', async () => {
  const { s, r, done } = fresh();
  await s.create('Nota', '- [ ] primeira\n');
  assert.deepEqual((await r('list_tasks', {})).tasks.map((t) => t.text), ['primeira']);
  const doc = await s.read('Nota');
  await new Promise((res) => setTimeout(res, 15));
  await s.write('Nota', '- [ ] primeira\n- [ ] segunda\n', { baseUpdated: doc.updated });
  assert.deepEqual((await r('list_tasks', {})).tasks.map((t) => t.text), ['primeira', 'segunda']);
  await s.remove('Nota');
  assert.deepEqual((await r('list_tasks', {})).tasks, []);
  done();
});

test('marcar uma tarefa como feita: altera a nota, com histórico', async () => {
  const { dir, s, w, r, done } = fresh();
  const md = '# Lista\r\n\r\n- [ ] leite @2026-12-07\r\n- [ ] pão\r\n';
  await s.create('Casa/Compras', md);
  const before = await s.read('Casa/Compras');
  await new Promise((res) => setTimeout(res, 15));
  const res = await w('complete_task', { path: 'Casa/Compras.md', line: 3, text: 'leite @2026-12-07' });
  assert.deepEqual(Object.keys(res).sort(), ['done', 'line', 'path', 'text', 'updated']);
  assert.deepEqual([res.path, res.line, res.text, res.done], ['Casa/Compras', 3, 'leite @2026-12-07', true]);
  assert.ok(res.updated > before.updated);
  const after = await s.read('Casa/Compras');
  assert.equal(after.content, '# Lista\r\n\r\n- [x] leite @2026-12-07\r\n- [ ] pão\r\n', 'só muda a caixa; o resto fica como estava');
  assert.equal(after.updated, res.updated);
  // a versão anterior fica no histórico
  const versions = await s.versions('Casa/Compras');
  assert.equal(versions.length, 1);
  assert.equal((await s.version('Casa/Compras', versions[0].id)).content, md);
  assert.deepEqual((await r('list_tasks', {})).tasks.map((t) => t.text), ['pão']);
  // repetir não muda nada (nem a data da nota)
  const again = await w('complete_task', { path: 'Casa/Compras', line: 3, text: 'leite @2026-12-07' });
  assert.deepEqual([again.unchanged, again.updated, again.done], [true, res.updated, true]);
  // voltar a pôr por fazer
  const undo = await w('complete_task', { path: 'Casa/Compras', line: 3, text: ' leite @2026-12-07 ', done: false });
  assert.equal(undo.done, false);
  assert.equal((await s.read('Casa/Compras')).content, md);
  assert.ok(fs.existsSync(path.join(dir, 'Casa', 'Compras.md')));
  done();
});

test('marcar como feita: conflito se a linha já não for essa tarefa', async () => {
  const { s, w, done } = fresh();
  const md = '- [ ] leite\n- [ ] pão\n\n```\n- [ ] em código\n```\n';
  await s.create('Compras', md);
  // a nota mudou: uma linha nova por cima empurrou a tarefa para baixo
  await s.write('Compras', 'Para sábado:\n' + md);
  const same = async () => assert.equal((await s.read('Compras')).content, 'Para sábado:\n' + md);
  await assert.rejects(w('complete_task', { path: 'Compras', line: 1, text: 'leite' }), (e) => e.status === 409 && e.chave === 'erro.tarefaMudou');
  await status(w('complete_task', { path: 'Compras', line: 2, text: 'pão' }), 409);
  await status(w('complete_task', { path: 'Compras', line: 2, text: 'Leite' }), 409);
  await status(w('complete_task', { path: 'Compras', line: 6, text: 'em código' }), 409);
  await status(w('complete_task', { path: 'Compras', line: 99, text: 'leite' }), 409);
  await same();
  assert.equal((await s.versions('Compras')).length <= 1, true);
  assert.equal((await w('complete_task', { path: 'Compras', line: 2, text: 'leite' })).done, true, 'na linha onde está agora, funciona');
  await status(w('complete_task', { path: 'Nao existe', line: 1, text: 'x' }), 404);
  for (const bad of [{ line: 1, text: 'x' }, { path: 'Compras', text: 'x' }, { path: 'Compras', line: 0, text: 'x' }, { path: 'Compras', line: 1.5, text: 'x' }, { path: 'Compras', line: '2', text: 'leite' },
    { path: 'Compras', line: 2 }, { path: 'Compras', line: 2, text: 7 }, { path: 'Compras', line: 2, text: 'leite', done: 'sim' }, { path: '../x', line: 1, text: 'x' }]) {
    await status(w('complete_task', bad), 400);
  }
  done();
});

test('marcar como feita: duas ao mesmo tempo na mesma nota não se perdem', async () => {
  const { s, w, done } = fresh();
  await s.create('Lista', Array.from({ length: 8 }, (_, i) => `- [ ] tarefa ${i + 1}`).join('\n') + '\n');
  const res = await Promise.all(Array.from({ length: 8 }, (_, i) => w('complete_task', { path: 'Lista', line: i + 1, text: `tarefa ${i + 1}` })));
  assert.equal(res.every((x) => x.done && !x.unchanged), true);
  assert.equal((await s.read('Lista')).content, Array.from({ length: 8 }, (_, i) => `- [x] tarefa ${i + 1}`).join('\n') + '\n');
  done();
});
