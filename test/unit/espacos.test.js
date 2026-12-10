'use strict';
// Espaços isolados (como os cofres do Obsidian): as regras partilhadas (public/js/espacos.js), as operações do gestor
// de espaços no servidor (lib/store.js) e o espaço das operações da API e do MCP (lib/notas.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const E = require('../../public/js/espacos.js');
const V = require('../../public/js/vistas.js');
const { createStore } = require('../../lib/store');
const { createNotas } = require('../../lib/notas');
const I18N = require('../../public/js/i18n.js');

// Os pedidos em português (o nome do espaço principal, as mensagens e as vistas vão na língua de quem pede)
const PT = { t: I18N.criar('pt-PT').t };

const doc = (p) => ({ path: p, name: p.slice(p.lastIndexOf('/') + 1), folder: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '' });
const NOW = new Date(2026, 11, 7, 9, 5);
function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-espacos-'));
  const s = createStore(dir);
  const n = createNotas(s, { now: () => NOW });
  const r = (name, args, ctx = {}) => n.call(name, args, { canWrite: true, ...PT, lingua: 'pt-PT', ...ctx });
  return { dir, s, n, r, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const status = async (p, code) => assert.rejects(p, (e) => e.status === code);
const paths = (list) => list.map((d) => d.path).sort();
const idOf = async (s, pasta) => (await s.spacesSummary(PT)).find((x) => x.pasta === pasta).id;

test('o que está dentro de um espaço: a pasta dele; o principal é o resto', () => {
  const spaces = ['RIMA', 'Clientes'];
  assert.equal(E.inSpace('RIMA/Plano', 'RIMA', spaces), true);
  assert.equal(E.inSpace('RIMA/Projetos/Plano', 'RIMA', spaces), true);
  assert.equal(E.inSpace('RIMAx/Plano', 'RIMA', spaces), false);
  assert.equal(E.inSpace('Pessoal/RIMA/Plano', 'RIMA', spaces), false);
  // o principal: tudo o que não está noutro espaço (uma nota na raiz com o nome de um espaço também)
  assert.equal(E.inSpace('Solta', '', spaces), true);
  assert.equal(E.inSpace('RIMA', '', spaces), true, 'a nota RIMA.md na raiz é do principal');
  assert.equal(E.inSpace('Casa/Obras', '', spaces), true);
  assert.equal(E.inSpace('RIMA/Plano', '', spaces), false);
  assert.equal(E.inSpace('Clientes/Alfa', '', spaces), false);
  const docs = ['RIMA/A', 'RIMA/Sub/B', 'Clientes/C', 'D', 'Casa/E'].map(doc);
  assert.deepEqual(paths(E.scope(docs, 'RIMA', spaces)), ['RIMA/A', 'RIMA/Sub/B']);
  assert.deepEqual(paths(E.scope(docs, '', spaces)), ['Casa/E', 'D']);
  assert.deepEqual(E.scopeFolders(['RIMA', 'RIMA/Sub', 'Clientes', 'Casa', 'Casa/Obras'], '', spaces), ['Casa', 'Casa/Obras'], 'no principal, sem as pastas dos espaços');
  assert.deepEqual(E.scopeFolders(['RIMA', 'RIMA/Sub', 'Clientes', 'Casa'], 'RIMA', spaces), ['RIMA/Sub'], 'num espaço, sem a pasta dele (é a raiz)');
  assert.equal(E.spaceOf('RIMA/Sub/B', spaces), 'RIMA');
  assert.equal(E.spaceOf('RIMA', spaces), '');
  assert.equal(E.spaceOf('Arquivo/RIMA/A', spaces), '', 'só as pastas de topo são espaços');
  assert.equal(E.rel('RIMA/Sub/B', 'RIMA'), 'Sub/B');
  assert.equal(E.abs('Sub/B', 'RIMA'), 'RIMA/Sub/B');
  assert.equal(E.abs('Sub/B', ''), 'Sub/B');
  assert.equal(E.find(['Clientes', 'Reuniões'], 'reunioes'), 'Reuniões', 'sem distinguir acentos nem maiúsculas');
  assert.equal(E.find(['Clientes'], ' /clientes/ '), 'Clientes');
  assert.equal(E.find(['Clientes'], 'Outro'), null);
});

test('ligações [[…]]: só dentro do espaço; uma que vá dar a outro espaço diz qual', () => {
  const spaces = ['RIMA', 'Clientes'];
  const docs = ['Notas', 'Plano', 'RIMA/Notas', 'RIMA/Projetos/Plano', 'RIMA/Arquivo/Plano', 'RIMA/Projetos/Site', 'Clientes/Alfa', 'Casa/Obras'].map(doc);
  const to = (target, here, space) => { const r = E.resolve(docs, target, { here, space, spaces }); return r.doc ? [r.doc.path, r.sure] : r.other ? ['outro', r.other.path] : null; };
  // o mesmo nome em vários espaços: cada um vê o seu
  assert.deepEqual(to('Notas', 'RIMA/Projetos', 'RIMA'), ['RIMA/Notas', true]);
  assert.deepEqual(to('Notas', 'Casa', ''), ['Notas', true]);
  // no espaço: a da mesma pasta, depois a da raiz do espaço, depois a primeira (sem certeza)
  assert.deepEqual(to('Plano', 'RIMA/Arquivo', 'RIMA'), ['RIMA/Arquivo/Plano', true]);
  assert.deepEqual(to('Plano', 'RIMA', 'RIMA'), ['RIMA/Projetos/Plano', false]);
  assert.deepEqual(to('Plano', 'Casa', ''), ['Plano', true]);
  // caminhos: dentro do espaço; o caminho desde a raiz dos dados (das ligações de antes) também serve
  assert.deepEqual(to('Projetos/Site', 'RIMA', 'RIMA'), ['RIMA/Projetos/Site', true]);
  assert.deepEqual(to('RIMA/Projetos/Site', 'RIMA', 'RIMA'), ['RIMA/Projetos/Site', true]);
  assert.deepEqual(to('projetos/site.md', 'RIMA', 'RIMA'), ['RIMA/Projetos/Site', true]);
  // isolados: o que só existe noutro espaço não liga, mas diz onde está
  assert.deepEqual(to('Alfa', 'RIMA', 'RIMA'), ['outro', 'Clientes/Alfa']);
  assert.deepEqual(to('Obras', 'RIMA', 'RIMA'), ['outro', 'Casa/Obras']);
  assert.deepEqual(to('RIMA/Notas', '', ''), ['outro', 'RIMA/Notas']);
  assert.deepEqual(to('Site', 'Casa', ''), ['outro', 'RIMA/Projetos/Site']);
  assert.equal(to('Não existe', '', ''), null);
  // o texto de uma ligação: o nome se chegar, senão o caminho dentro do espaço
  assert.equal(E.linkText(docs, 'RIMA/Notas', 'RIMA/Projetos/Site', spaces), 'Site');
  assert.equal(E.linkText(docs, 'RIMA/Notas', 'RIMA/Arquivo/Plano', spaces), 'Arquivo/Plano');
  assert.equal(E.linkText(docs, 'RIMA/Arquivo/Outra', 'RIMA/Arquivo/Plano', spaces), 'Plano');
  assert.equal(E.linkText(docs, 'RIMA/Notas', 'RIMA/Projetos/Site', spaces, { byName: false }), 'Projetos/Site');
});

test('unir: o plano (que nota vai para onde, colisões e limites)', () => {
  const spaces = ['A', 'B'];
  const docs = ['A/Notas', 'A/Sub/Plano', 'A/Ata', 'B/Notas', 'B/Sub/Plano', 'Notas', 'B/A/Velha'].map(doc);
  const folders = ['A', 'A/Sub', 'B', 'B/Sub', 'B/A'];
  // na pasta: dentro de B, numa pasta com o nome de A (que já existe: «A (2)»), sem colisões
  const p1 = E.mergePlan({ docs, folders, spaces, from: 'A', to: 'B', mode: 'pasta' });
  assert.deepEqual(p1.folder, { from: 'A', to: 'B/A (2)' });
  assert.deepEqual(p1.moves.map((m) => [m.from, m.to]), [['A/Ata', 'B/A (2)/Ata'], ['A/Notas', 'B/A (2)/Notas'], ['A/Sub/Plano', 'B/A (2)/Sub/Plano']]);
  assert.deepEqual(p1.collisions, []);
  // no principal, na pasta: já lá está (não se move nada)
  const p2 = E.mergePlan({ docs, folders, spaces, from: 'A', to: '', mode: 'pasta' });
  assert.equal(p2.folder, null);
  assert.ok(p2.moves.every((m) => m.from === m.to));
  // na raiz: as colisões ficam com «(de A)», «(de A 2)»…
  const p3 = E.mergePlan({ docs, folders, spaces, from: 'A', to: 'B', mode: 'raiz' });
  assert.deepEqual(p3.moves.map((m) => [m.from, m.to]), [['A/Ata', 'B/Ata'], ['A/Notas', 'B/Notas (de A)'], ['A/Sub/Plano', 'B/Sub/Plano (de A)']]);
  assert.deepEqual(p3.collisions.map((c) => c.to), ['B/Notas (de A)', 'B/Sub/Plano (de A)']);
  const p4 = E.mergePlan({ docs: [...docs, doc('B/Notas (de A)')], folders, spaces, from: 'A', to: 'B', mode: 'raiz' });
  assert.equal(p4.moves.find((m) => m.from === 'A/Notas').to, 'B/Notas (de A 2)');
  // na raiz do principal: uma pasta com o nome de outro espaço não leva as notas para lá
  const p5 = E.mergePlan({ docs: [doc('A/B/X'), doc('A/Notas')], folders: ['A', 'A/B', 'B'], spaces, from: 'A', to: '', mode: 'raiz' });
  assert.equal(p5.moves.find((m) => m.from === 'A/B/X').to, 'B (de A)/X');
  // fundo demais (mais de 4 pastas)
  const deep = E.mergePlan({ docs: [doc('A/1/2/3/Nota')], folders: [], spaces, from: 'A', to: 'B', mode: 'pasta' });
  assert.deepEqual(deep.tooDeep, ['A/1/2/3/Nota']);
});

test('ligações depois de mudar de sítio: só as que se partiriam, e nunca para outro espaço', () => {
  const spaces = ['A', 'B'];
  const before = ['A/Notas', 'A/Sub/Plano', 'B/Notas', 'B/Outra', 'Raiz'].map(doc);
  const map = new Map([['A/Notas', 'B/Notas (de A)'], ['A/Sub/Plano', 'B/Sub/Plano']]);
  const after = before.map((d) => doc(map.get(d.path) || d.path));
  const notes = [
    { path: 'A/Notas', content: 'ver [[Plano]], [[Sub/Plano#Meta|o plano]] e [[Notas]] e [[Raiz]]' },
    { path: 'B/Outra', content: 'ver [[Notas]] e [[Plano]]' }
  ];
  const out = E.relink({ before, after, spacesBefore: spaces, spacesAfter: ['B'], map, notes });
  const by = Object.fromEntries(out.map((r) => [r.path, r.content]));
  // [[Notas]] dentro da nota que se moveu era ela própria: passa a apontar para o nome novo
  assert.equal(by['B/Notas (de A)'], 'ver [[Plano]], [[Sub/Plano#Meta|o plano]] e [[Notas (de A)]] e [[Raiz]]');
  // em B, [[Notas]] continua a ser a de B e [[Plano]] não existia (fica como estava)
  assert.equal(by['B/Outra'], undefined);
});

test('pastas do diário e dos modelos: as de cada espaço, dentro dele', () => {
  const infos = [{ pasta: '', diario: 'Diário', modelos: 'Modelos' }, { pasta: 'RIMA', diario: 'Jornal', modelos: 'Moldes' }];
  assert.deepEqual(E.folders(infos[0]), { diario: 'Diário', modelos: 'Modelos' });
  assert.deepEqual(E.folders(infos[1]), { diario: 'RIMA/Jornal', modelos: 'RIMA/Moldes' });
  assert.deepEqual(E.folders(E.infoOf(infos, 'Outro'), 'Outro'), { diario: 'Outro/Diário', modelos: 'Outro/Modelos' });
  const spaces = ['RIMA', 'Outro'];
  assert.equal(E.isTemplate('Modelos/Ata', infos, spaces), true);
  assert.equal(E.isTemplate('RIMA/Moldes/Ata', infos, spaces), true);
  assert.equal(E.isTemplate('RIMA/Modelos/Ata', infos, spaces), false, 'em RIMA, os modelos são os de RIMA/Moldes');
  assert.equal(E.isTemplate('Outro/Modelos/Ata', infos, spaces), true);
});

test('a lista de espaços: só pastas de topo, pela ordem do dono; mudar o nome mantém o lugar', () => {
  assert.deepEqual(E.clean(['RIMA', 'Clientes', 'rima', 'Arquivo/Velho', '', 3, null, 'Casa']), ['RIMA', 'Clientes', 'Casa']);
  assert.deepEqual(E.renamed(['RIMA', 'Clientes', 'Casa'], 'Clientes', 'Contas'), ['RIMA', 'Contas', 'Casa']);
  assert.deepEqual(E.renamed(['RIMA'], 'RIMA', 'Arquivo/RIMA'), [], 'deixa de ser de topo: deixa de ser um espaço');
  assert.deepEqual(E.removed(['RIMA', 'Clientes'], 'RIMA'), { left: ['Clientes'], gone: ['RIMA'] });
});

test('endereço: #/e/<espaço>/<o endereço de sempre>; o principal não leva prefixo', () => {
  assert.equal(E.formatHash('', '#Nota'), '#Nota');
  assert.equal(E.formatHash('RIMA', '#RIMA%2FPlano'), '#/e/RIMA/RIMA%2FPlano');
  assert.equal(E.formatHash('RIMA', '#/tarefas'), '#/e/RIMA//tarefas');
  assert.equal(E.formatHash('RIMA', ''), '#/e/RIMA/');
  assert.deepEqual(E.parseHash('#/e/RIMA//tarefas'), { space: 'RIMA', rest: '#/tarefas' });
  assert.deepEqual(E.parseHash('#/e/RIMA/'), { space: 'RIMA', rest: '' });
  assert.deepEqual(E.parseHash('#Nota'), { space: null, rest: '#Nota' });
  assert.deepEqual(E.parseHash('#/e/%E0%A4%A/x'), { space: null, rest: '' }, 'um endereço mal codificado não parte nada');
  for (const [space, rest] of [['RIMA', '#' + encodeURIComponent('RIMA/Plano de ação')], ['Clientes novos', '#/tarefas']]) {
    assert.deepEqual(E.parseHash(E.formatHash(space, rest)), { space, rest });
  }
});

test('gestor: criar, editar (nome, cor, ícone, pastas), reordenar e eliminar; o principal chama-se «Pessoal»', async () => {
  const { s, done } = fresh();
  try {
    await s.create('Solta', 'x');
    let sum = await s.spacesSummary(PT);
    assert.deepEqual(sum.map((x) => [x.id, x.pasta, x.nome, x.principal || false, x.notas]), [['principal', '', 'Pessoal', true, 1]]);
    // criar: uma pasta de topo, com cor, ícone e (se se quiser) uma nota de boas-vindas
    const a = await s.createSpace({ nome: 'Trabalho', cor: 'azul', icone: '💼', boasVindas: true, ...PT });
    assert.match(a.id, /^e[0-9a-f]{16}$/);
    await s.createSpace({ nome: 'Casa' });
    sum = await s.spacesSummary(PT);
    assert.deepEqual(sum.map((x) => x.nome), ['Pessoal', 'Trabalho', 'Casa']);
    const t = sum[1];
    assert.deepEqual([t.cor, t.icone, t.notas, t.diario, t.modelos], ['azul', '💼', 1, 'Diário', 'Modelos']);
    assert.ok(t.bytes > 0);
    assert.match((await s.read('Trabalho/Bem-vindo')).content, /Trabalho/);
    await status(s.createSpace({ nome: 'Trabalho' }), 409);
    await status(s.createSpace({ nome: 'pessoal', ...PT }), 409, 'o nome do principal');
    await status(s.createSpace({ nome: '' }), 400);
    await status(s.createSpace({ nome: 'X', cor: 'fúcsia' }), 400);
    await s.create('Pasta', 'nota com o nome de uma pasta'); // (uma nota, não uma pasta: não choca)
    await s.createFolder('Velha');
    await status(s.createSpace({ nome: 'Velha' }), 409);
    // editar: mudar o nome muda o nome da pasta (o id fica), com as pastas do diário e dos modelos
    await s.updateSpace(a.id, { nome: 'Empresa', cor: 'violeta', diario: 'Jornal', modelos: 'Moldes' });
    sum = await s.spacesSummary(PT);
    assert.deepEqual(sum.map((x) => x.nome), ['Pessoal', 'Empresa', 'Casa'], 'no mesmo lugar');
    assert.equal(sum[1].id, a.id);
    assert.deepEqual([sum[1].cor, sum[1].icone, sum[1].diario, sum[1].modelos], ['violeta', '💼', 'Jornal', 'Moldes']);
    assert.equal((await s.read('Empresa/Bem-vindo')).name, 'Bem-vindo');
    await status(s.updateSpace(a.id, { diario: 'X', modelos: 'x' }), 400);
    await status(s.updateSpace(a.id, { nome: 'Casa' }), 409);
    // o principal: muda o nome e a cor (é o que está na raiz: não muda nenhuma pasta)
    await s.updateSpace('principal', { nome: 'Casa de cá', cor: 'verde' });
    assert.deepEqual((await s.spacesSummary(PT))[0].nome, 'Casa de cá');
    // reordenar (o principal fica em primeiro)
    await s.reorderSpaces(['Casa', 'Empresa']);
    assert.deepEqual((await s.spacesSummary(PT)).map((x) => x.pasta), ['', 'Casa', 'Empresa']);
    // eliminar: vai para o lixo como uma pasta, e volta a ser um espaço (com a cor e o id) ao restaurar
    await status(s.deleteSpace('principal'), 400);
    const del = await s.deleteSpace(a.id);
    assert.equal(del.docs, 1);
    assert.deepEqual((await s.spacesSummary(PT)).map((x) => x.pasta), ['', 'Casa']);
    const item = (await s.trashList()).find((x) => x.trash === del.trash);
    assert.equal(item.espaco, true);
    await s.restore(del.trash);
    const back = (await s.spacesSummary(PT)).find((x) => x.pasta === 'Empresa');
    assert.deepEqual([back.id, back.cor], [a.id, 'violeta']);
  } finally { done(); }
});

test('gestor: os espaços marcados antes continuam a ser espaços; o resto fica no principal (nenhum ficheiro muda)', async () => {
  const { dir, s, done } = fresh();
  try {
    for (const p of ['RIMA/Plano', 'Pessoal/Casa', 'Arquivo/RIMA/Velha', 'Solta']) await s.create(p, 'x');
    // a configuração de antes: uma lista de pastas (uma delas já não de topo)
    fs.writeFileSync(path.join(dir, '.markton-config.json'), JSON.stringify({ espacos: ['Arquivo/RIMA', 'Pessoal', 'RIMA'] }));
    const sum = await s.spacesSummary(PT);
    // «Pessoal» era um espaço: o principal passa a chamar-se «Principal», para não haver dois com o mesmo nome
    assert.deepEqual(sum.map((x) => [x.nome, x.notas]), [['Principal', 2], ['Pessoal', 1], ['RIMA', 1]]);
    assert.equal(sum[1].id, await idOf(s, 'Pessoal'), 'o id de um espaço de antes não muda entre leituras');
    assert.ok(fs.existsSync(path.join(dir, 'Arquivo', 'RIMA', 'Velha.md')));
  } finally { done(); }
});

test('isolamento no servidor: pesquisa, referências, menções e «Substituir em todas as notas» só no espaço', async () => {
  const { s, done } = fresh();
  try {
    await s.create('Trabalho/Plano', 'orçamento; ver [[Notas]]');
    await s.create('Trabalho/Notas', 'Notas de trabalho');
    await s.create('Notas', 'Notas de casa, fala do Plano');
    await s.create('Casa', 'orçamento da casa; ver [[Notas]]');
    await s.setSpace('Trabalho', true);
    assert.deepEqual(paths(await s.search('orçamento', { space: '' })), ['Casa'], "'': o principal");
    assert.deepEqual(paths(await s.search('orçamento', { space: 'Trabalho' })), ['Trabalho/Plano']);
    assert.deepEqual(paths(await s.backlinks('Notas')), ['Casa']);
    assert.deepEqual(paths(await s.backlinks('Trabalho/Notas')), ['Trabalho/Plano']);
    assert.deepEqual(paths(await s.mentions('Trabalho/Plano')), [], 'a nota «Notas» do principal fala de Plano, mas é de outro espaço');
    const prev = await s.replaceAll({ find: 'orçamento', replace: 'contas' }, { space: 'Trabalho' });
    assert.deepEqual(paths(prev), ['Trabalho/Plano']);
  } finally { done(); }
});

test('isolamento no servidor: as funções que leem as notas exigem o espaço (esquecê-lo é um erro, não o principal)', async () => {
  const { s, n, done } = fresh();
  try {
    await s.create('Trabalho/Plano', 'orçamento\n- [ ] rever o plano');
    await s.create('Casa', 'orçamento da casa\n- [ ] pintar a sala');
    await s.setSpace('Trabalho', true);
    const missing = (e) => e instanceof TypeError && /missing space/.test(e.message);
    await assert.rejects(s.search('orçamento'), missing);
    await assert.rejects(s.search('orçamento', { space: undefined }), missing);
    await assert.rejects(s.search('', {}), missing, 'mesmo sem nada para procurar');
    await assert.rejects(s.replaceAll({ find: 'orçamento', replace: 'x' }), missing);
    await assert.rejects(s.replaceAll({ find: 'orçamento', replace: 'x' }, { apply: true, only: ['Casa'] }), missing);
    assert.equal((await s.read('Casa')).content, 'orçamento da casa\n- [ ] pintar a sala', 'nada foi substituído');
    await assert.rejects(n.listTasks({ status: 'all' }), missing);
    await assert.rejects(n.listTasks({ status: 'all' }, {}), missing);
    // com o espaço, cada um só lê o seu
    assert.deepEqual((await n.listTasks({ status: 'all' }, { space: 'Trabalho' })).tasks.map((x) => x.text), ['rever o plano']);
    assert.deepEqual((await n.listTasks({ status: 'all' }, { space: '' })).tasks.map((x) => x.text), ['pintar a sala']);
    assert.deepEqual(paths(await s.search('orçamento', { space: 'Trabalho' })), ['Trabalho/Plano']);
  } finally { done(); }
});

test('unir na raiz: colisões com nomes novos, ligações reescritas, histórico, favoritos; a pré-visualização bate certo', async () => {
  const { dir, s, done } = fresh();
  try {
    await s.create('A/Notas', 'de A; ver [[Plano]] e [[Notas]]');
    await s.create('A/Plano', '#projeto plano de A');
    await s.create('B/Notas', 'de B');
    await s.create('B/Índice', 'ver [[Notas]]');
    await s.setSpace('A', true);
    await s.setSpace('B', true);
    await s.setFavorite('A/Plano', true);
    const A = await idOf(s, 'A');
    const B = await idOf(s, 'B');
    const prev = await s.mergeSpaces({ de: A, para: B, modo: 'raiz' });
    assert.equal(prev.notas, 2);
    assert.deepEqual(prev.colisoes, [{ de: 'A/Notas', para: 'B/Notas (de A)' }]);
    assert.equal(prev.ligacoes, 1, '[[Notas]] em A/Notas era ela própria');
    assert.deepEqual(prev.notasLigacoes, ['B/Notas (de A)']);
    assert.deepEqual((await s.list(PT)).docs.map((d) => d.path).sort(), ['A/Notas', 'A/Plano', 'B/Notas', 'B/Índice'], 'a pré-visualização não muda nada');
    // aplicar pede o plano que se viu
    await status(s.mergeSpaces({ de: A, para: B, modo: 'raiz', aplicar: true, mapa: [] }), 409);
    const r = await s.mergeSpaces({ de: A, para: B, modo: 'raiz', aplicar: true, mapa: prev.movimentos });
    assert.deepEqual([r.notas, r.colisoes, r.ligacoes], [2, 1, 1]);
    const l = await s.list(PT);
    assert.deepEqual(l.docs.map((d) => d.path).sort(), ['B/Notas', 'B/Notas (de A)', 'B/Plano', 'B/Índice']);
    assert.deepEqual(l.espacos, ['B'], 'A deixou de ser um espaço');
    assert.equal(fs.existsSync(path.join(dir, 'A')), false, 'a pasta vazia sai');
    assert.equal((await s.read('B/Notas (de A)')).content, 'de A; ver [[Plano]] e [[Notas (de A)]]');
    assert.equal((await s.read('B/Índice')).content, 'ver [[Notas]]', 'as notas de B continuam a apontar para as delas');
    assert.ok(l.docs.find((d) => d.path === 'B/Plano').fav, 'o favorito vai com a nota');
    assert.deepEqual(l.docs.find((d) => d.path === 'B/Plano').tags, ['projeto'], 'as etiquetas vão com a nota');
    await status(s.mergeSpaces({ de: 'principal', para: B }), 400);
  } finally { done(); }
});

test('unir na pasta: as notas vão para «B/A»; ao principal não se move nada e as ligações de caminho são corrigidas', async () => {
  const { s, done } = fresh();
  try {
    await s.create('A/Sub/X', 'x');
    await s.create('A/Índice', 'ver [[Sub/X]] e [[X]]');
    await s.create('B/Y', 'y');
    await s.setSpace('A', true);
    await s.setSpace('B', true);
    const A = await idOf(s, 'A');
    const B = await idOf(s, 'B');
    const prev = await s.mergeSpaces({ de: A, para: B });
    assert.equal(prev.pasta, 'B/A');
    const r = await s.mergeSpaces({ de: A, para: B, aplicar: true, mapa: prev.movimentos });
    assert.equal(r.pasta, 'B/A');
    assert.deepEqual((await s.list(PT)).docs.map((d) => d.path).sort(), ['B/A/Sub/X', 'B/A/Índice', 'B/Y']);
    assert.equal((await s.read('B/A/Índice')).content, 'ver [[A/Sub/X]] e [[X]]');
    // ao principal, na pasta: os ficheiros ficam onde estão
    await s.create('C/Sub/Z', 'z');
    await s.create('C/Índice', 'ver [[Sub/Z]]');
    await s.create('Sub/Z', 'uma Z do principal');
    await s.setSpace('C', true);
    const C = await idOf(s, 'C');
    const p2 = await s.mergeSpaces({ de: C, para: 'principal' });
    await s.mergeSpaces({ de: C, para: 'principal', aplicar: true, mapa: p2.movimentos });
    assert.ok((await s.list(PT)).docs.some((d) => d.path === 'C/Sub/Z'));
    assert.equal((await s.read('C/Índice')).content, 'ver [[C/Sub/Z]]', 'senão ia dar à Sub/Z do principal');
  } finally { done(); }
});

test('mover para outro espaço: uma nota e uma pasta (as ligações de dentro do espaço de onde saem partem-se)', async () => {
  const { s, done } = fresh();
  try {
    await s.create('Ideia', 'uma ideia');
    await s.create('Índice', 'ver [[Ideia]]');
    await s.create('Projeto/Plano', 'ver [[Ata]]');
    await s.create('Projeto/Ata', 'ata');
    await s.createSpace({ nome: 'Trabalho' });
    await s.rename('Ideia', 'Trabalho/Ideia');
    await s.renameFolder('Projeto', 'Trabalho/Projeto');
    const l = await s.list(PT);
    assert.deepEqual(l.docs.map((d) => d.path).sort(), ['Trabalho/Ideia', 'Trabalho/Projeto/Ata', 'Trabalho/Projeto/Plano', 'Índice']);
    assert.equal((await s.read('Índice')).content, 'ver [[Ideia]]', 'fica partida (os espaços são isolados)');
    assert.equal((await s.read('Trabalho/Projeto/Plano')).content, 'ver [[Ata]]');
    // um espaço não se move para dentro de uma pasta
    await status(s.renameFolder('Trabalho', 'Arquivo/Trabalho'), 400);
  } finally { done(); }
});

test('API e MCP: cada operação corre num espaço (sem «space», o principal), com os caminhos dentro dele; um token de um espaço não sai dele', async () => {
  const { s, r, done } = fresh();
  try {
    await s.create('Trabalho/Plano', '#rima orçamento\n- [ ] rever\nver [[Notas]]');
    await s.create('Trabalho/Notas', 'notas de trabalho');
    await s.create('Trabalho/Modelos/Ata', '- [ ] modelo');
    await s.create('Casa', '#casa orçamento da casa\n- [ ] pintar');
    await s.setSpace('Trabalho', true);
    // sem «space»: o principal
    assert.deepEqual(paths((await r('list_notes', {})).notes), ['Casa']);
    assert.equal((await r('list_notes', {})).space, 'Pessoal');
    assert.deepEqual(paths((await r('search_notes', { query: 'orçamento' })).results), ['Casa']);
    assert.deepEqual((await r('list_tags', {})).tags.map((t) => t.tag), ['casa']);
    assert.deepEqual((await r('list_tasks', {})).tasks.map((t) => t.text), ['pintar']);
    // com «space»: os caminhos são dentro do espaço
    const ln = await r('list_notes', { space: 'trabalho' });
    assert.deepEqual(paths(ln.notes), ['Modelos/Ata', 'Notas', 'Plano']);
    assert.equal(ln.notes.find((n) => n.path === 'Plano').folder, '');
    assert.deepEqual(paths((await r('list_notes', { space: 'Trabalho', folder: 'Modelos' })).notes), ['Modelos/Ata']);
    assert.equal((await r('read_note', { space: 'Trabalho', path: 'Plano' })).path, 'Plano');
    assert.deepEqual((await r('list_tasks', { space: 'Trabalho' })).tasks.map((t) => [t.path, t.text]), [['Plano', 'rever']], 'sem as dos modelos');
    assert.deepEqual((await r('backlinks', { space: 'Trabalho', path: 'Notas' })).backlinks.map((b) => b.path), ['Plano']);
    assert.equal((await r('create_note', { space: 'Trabalho', path: 'Nova', content: 'x' })).path, 'Nova');
    assert.ok((await s.read('Trabalho/Nova')).content === 'x');
    const day = await r('daily_note', { space: 'Trabalho', create: true });
    assert.equal(day.path, 'Diário/2026-12-07');
    assert.ok(await s.read('Trabalho/Diário/2026-12-07'));
    // um caminho do principal que é de outro espaço: erro, nunca lá chega
    await status(r('read_note', { path: 'Trabalho/Plano' }), 400);
    await status(r('list_notes', { space: 'Não existe' }), 400);
    assert.deepEqual((await r('list_spaces', {})).spaces, [{ name: 'Pessoal', notes: 1, main: true }, { name: 'Trabalho', notes: 5 }]);
    // um token limitado a Trabalho (ctx.space é a pasta): só Trabalho, e é o espaço por omissão
    const tk = { space: 'Trabalho' };
    assert.deepEqual(paths((await r('list_notes', {}, tk)).notes).length, 5);
    assert.deepEqual((await r('list_spaces', {}, tk)).spaces.map((x) => x.name), ['Trabalho']);
    await status(r('list_notes', { space: 'Pessoal' }, tk), 403);
    await status(r('read_note', { space: 'Pessoal', path: 'Casa' }, tk), 403);
    await status(r('create_note', { space: 'Pessoal', path: 'Intrusa', content: 'x' }, tk), 403);
    // um token limitado ao principal não chega aos espaços, nem por um caminho
    const tm = { space: '' };
    assert.deepEqual(paths((await r('list_notes', {}, tm)).notes), ['Casa']);
    await status(r('read_note', { path: 'Trabalho/Plano' }, tm), 403);
    await status(r('search_notes', { space: 'Trabalho', query: 'x' }, tm), 403);
    // o espaço do token já não existe
    await status(r('list_notes', {}, { space: null }), 403);
  } finally { done(); }
});

test('vistas: só o espaço ativo; uma pasta em «de:» é dentro do espaço (ou desde a raiz, como antes)', () => {
  const note = (p, props = {}, tags = []) => ({ ...doc(p), updated: 1, tags, props });
  // (a app passa só as notas do espaço ativo)
  const notes = [note('RIMA/Plano', { estado: 'ativo' }, ['projeto']), note('RIMA/Sub/Ata', { estado: 'fechado' })];
  const q = (...lines) => { const r = V.parse(lines.join('\n')); assert.equal(r.error, undefined, r.error && r.error.message); return r.query; };
  const names = (...lines) => V.run(q(...lines), { notes, today: '2026-12-07', space: 'RIMA' }).rows.map((r) => r.note.path).sort();
  assert.deepEqual(names('onde: estado = ativo'), ['RIMA/Plano']);
  assert.deepEqual(names('tipo: lista'), ['RIMA/Plano', 'RIMA/Sub/Ata']);
  assert.deepEqual(names('de: tudo'), ['RIMA/Plano', 'RIMA/Sub/Ata'], '«tudo» é o espaço todo');
  assert.deepEqual(names('de: pasta "Sub"'), ['RIMA/Sub/Ata'], 'a pasta é dentro do espaço');
  assert.deepEqual(names('de: pasta "RIMA/Sub"'), ['RIMA/Sub/Ata'], 'ou desde a raiz, como antes');
  assert.match(V.parse('de: nada', PT.t).error.message, /Usa pasta "Nome", #etiquetas ou tudo\./);
});

test('mergePlan: a ordem dos movimentos é por código (o servidor e o browser chegam à mesma, qualquer que seja a língua)', () => {
  const docs = ['A/é', 'A/e', 'A/Z', 'A/a', 'A/É'].map(doc);
  const plan = E.mergePlan({ docs, folders: ['A'], spaces: ['A'], from: 'A', to: '', mode: 'raiz' });
  assert.deepEqual(plan.moves.map((m) => m.from), ['A/Z', 'A/a', 'A/e', 'A/É', 'A/é']);
});

test('modelos: só as variáveis conhecidas se preenchem ({{constructor}} e afins ficam como estão)', () => {
  const now = new Date(2026, 11, 9, 8, 5);
  assert.equal(E.fillTemplate('{{constructor}} {{toString}} {{data}} {{hora}} {{nada}}', { title: 'X', now }), '{{constructor}} {{toString}} 2026-12-09 08:05 {{nada}}');
});
