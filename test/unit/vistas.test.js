'use strict';
// Vistas: as consultas dos blocos ```vista (ler, erros e aplicar às notas e às tarefas)
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../../public/js/vistas.js');
const P = require('../../public/js/propriedades.js');
const T = require('../../public/js/tarefas.js');
const I18N = require('../../public/js/i18n.js');

const TODAY = '2026-12-07';
const day = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };
const note = (path, props = {}, extra = {}) => {
  const at = path.lastIndexOf('/');
  return { path, name: path.slice(at + 1), folder: at < 0 ? '' : path.slice(0, at), updated: day('2026-12-01'), tags: [], props, ...extra };
};
const NOTES = [
  note('Clientes/Alfa', { estado: 'ativo', data: '2026-01-15', valor: 1200, urgente: true, zonas: ['norte', 'centro'] }, { tags: ['cliente', 'projeto/folha'], updated: day('2026-12-07') }),
  note('Clientes/Beta', { Estado: 'Ativo', data: '2026-03-01', valor: 300, urgente: false }, { tags: ['cliente'] }),
  note('Clientes/Antigos/Gama', { estado: 'fechado', data: '2025-11-20', valor: '90', nome: 'Gama & Irmãos' }, { updated: day('2026-12-06') }),
  note('Clientes/Delta', { estado: 'Em análise', zonas: [] }),
  note('Clientesx/Fora', { estado: 'ativo' }),
  note('Raiz', {})
];
const q = (...lines) => {
  const r = V.parse(lines.join('\n'));
  assert.equal(r.error, undefined, r.error && r.error.message);
  return r.query;
};
// O erro, com a mensagem em português (no node a língua da app é o inglês: ver o teste das mensagens em inglês)
const err = (...lines) => {
  const r = V.parse(lines.join('\n'), I18N.criar('pt-PT').t);
  assert.ok(r.error, 'esperava um erro em: ' + lines.join(' / '));
  return [r.error.line, r.error.message];
};
const names = (...lines) => V.run(q(...lines), { notes: NOTES, today: TODAY }).rows.map((r) => r.note.name);

test('a consulta do exemplo: pasta, etiqueta, condições, ordem e colunas', () => {
  const query = q('de: pasta "Clientes" #cliente', 'onde: estado = ativo e data >= 2026-01-01', 'ordenar: data desc', 'colunas: nome, estado, data', 'tipo: tabela');
  assert.equal(query.type, 'tabela');
  assert.equal(query.folder, 'clientes');
  assert.deepEqual(query.tags, ['cliente']);
  assert.equal(query.limit, 200);
  const r = V.run(query, { notes: NOTES, today: TODAY });
  assert.equal(r.type, 'tabela');
  assert.equal(r.total, 2);
  assert.deepEqual(r.columns, [{ label: 'Nome', link: true, tags: false }, { label: 'Estado', link: false, tags: false }, { label: 'Data', link: false, tags: false }]);
  assert.deepEqual(r.rows.map((x) => x.cells), [['Beta', 'Ativo', '2026-03-01'], ['Alfa', 'ativo', '2026-01-15']]);
  assert.equal(r.rows[0].note.path, 'Clientes/Beta');
});

test('de: a pasta apanha as subpastas (e só essas); as etiquetas apanham as subetiquetas', () => {
  assert.deepEqual(names('de: pasta Clientes'), ['Alfa', 'Beta', 'Delta', 'Gama']);
  assert.deepEqual(names('de: pasta "/clientes/antigos/"'), ['Gama']);
  assert.deepEqual(names('de: pasta "Não existe"'), []);
  assert.deepEqual(names('de: #projeto'), ['Alfa']);
  assert.deepEqual(names('de: #cliente #projeto/folha'), ['Alfa']);
  assert.deepEqual(names('de: #Cliente pasta Clientes'), ['Alfa', 'Beta']);
  // sem «de:», todas as notas
  assert.deepEqual(names('ordenar: nome'), ['Alfa', 'Beta', 'Delta', 'Fora', 'Gama', 'Raiz']);
});

test('onde: igual e diferente, sem acentos nem maiúsculas; números e datas comparam-se como tal', () => {
  assert.deepEqual(names('onde: estado = ATIVO'), ['Alfa', 'Beta', 'Fora']);
  assert.deepEqual(names('onde: estado != ativo', 'de: pasta Clientes'), ['Delta', 'Gama']);
  assert.deepEqual(names('onde: estado = "em analise"'), ['Delta']);
  assert.deepEqual(names('onde: valor > 100'), ['Alfa', 'Beta']);
  assert.deepEqual(names('onde: valor <= 300'), ['Beta', 'Gama'], 'um número escrito entre aspas na nota também conta');
  assert.deepEqual(names('onde: valor = 1200.0'), ['Alfa']);
  assert.deepEqual(names('onde: data < 2026-01-01'), ['Gama']);
  assert.deepEqual(names('onde: data >= 2026-01-15 e data <= 2026-03-01'), ['Alfa', 'Beta']);
  assert.deepEqual(names('onde: estado > ativo'), ['Delta', 'Gama'], 'o texto compara-se por ordem alfabética');
  assert.deepEqual(names('onde: data > 100'), [], 'uma data não se compara com um número');
  assert.deepEqual(names('onde: urgente = sim'), ['Alfa']);
  assert.deepEqual(names('onde: urgente = não'), ['Beta']);
  assert.deepEqual(names('onde: urgente != sim', 'de: pasta Clientes'), ['Beta', 'Delta', 'Gama']);
  // outras formas de escrever os operadores
  assert.deepEqual(names('onde: valor ≥ 1200'), ['Alfa']);
  assert.deepEqual(names('onde: estado <> ativo e valor == 90'), ['Gama']);
});

test('onde: preenchido, contém, listas e «e» / «ou»', () => {
  assert.deepEqual(names('onde: valor'), ['Alfa', 'Beta', 'Gama']);
  assert.deepEqual(names('onde: não valor'), ['Delta', 'Fora', 'Raiz']);
  assert.deepEqual(names('onde: sem estado'), ['Raiz']);
  assert.deepEqual(names('onde: urgente'), ['Alfa'], 'falso conta como não preenchido');
  assert.deepEqual(names('onde: zonas'), ['Alfa'], 'uma lista vazia não está preenchida');
  assert.deepEqual(names('onde: estado contém anal'), ['Delta']);
  assert.deepEqual(names('onde: estado não contém ativo', 'de: pasta Clientes'), ['Delta', 'Gama']);
  assert.deepEqual(names('onde: zonas = norte'), ['Alfa'], 'numa lista basta um item');
  assert.deepEqual(names('onde: zonas contém centro'), ['Alfa']);
  assert.deepEqual(names('onde: zonas contém cent'), [], 'numa lista, o item inteiro');
  // o «e» junta mais do que o «ou»; várias linhas «onde:» têm de ser todas verdadeiras
  assert.deepEqual(names('onde: estado = fechado ou estado = ativo e valor > 1000'), ['Alfa', 'Gama']);
  assert.deepEqual(names('onde: estado = fechado ou estado = ativo', 'onde: valor > 1000 ou valor < 100'), ['Alfa', 'Gama']);
  assert.deepEqual(names('onde: estado = "e"'), []);
  assert.deepEqual(q('onde: estado = "a e b" ou estado = "c ou d"').where.map((g) => g.map((c) => c.value.v)), [['a e b'], ['c ou d']]);
});

test('campos da nota e propriedades com o mesmo nome', () => {
  assert.deepEqual(names('onde: pasta = Clientes'), ['Alfa', 'Beta', 'Delta']);
  assert.deepEqual(names('onde: pasta contém antigos'), ['Gama']);
  assert.deepEqual(names('onde: caminho = "Clientes/Beta"'), ['Beta']);
  assert.deepEqual(names('onde: etiquetas = projeto'), ['Alfa']);
  assert.deepEqual(names('onde: tags contém cliente'), ['Alfa', 'Beta']);
  assert.deepEqual(names('onde: alterada = 2026-12-07'), ['Alfa']);
  assert.deepEqual(names('onde: alterada >= hoje - 1'), ['Alfa', 'Gama']);
  // «nome» é o nome da nota; a propriedade com o mesmo nome lê-se com «prop.nome»
  assert.deepEqual(names('onde: nome = gama'), ['Gama']);
  assert.deepEqual(names('onde: prop.nome contém irmãos'), ['Gama']);
  assert.deepEqual(names('onde: nota.nome = alfa'), ['Alfa']);
  const r = V.run(q('de: pasta "Clientes/Antigos"', 'colunas: nome, prop.nome, pasta, alterada, etiquetas, não há'), { notes: NOTES, today: TODAY });
  assert.deepEqual(r.rows[0].cells, ['Gama', 'Gama & Irmãos', 'Clientes/Antigos', '2026-12-06', [], null]);
  assert.deepEqual(r.columns.map((c) => [c.label, c.link, c.tags]), [['Nome', true, false], ['Nome', false, false], ['Pasta', false, false], ['Alterada', false, false], ['Etiquetas', false, true], ['Não há', false, false]]);
});

test('datas relativas: hoje, amanhã, ontem e hoje ± n', () => {
  const notes = [note('A', { prazo: '2026-12-06' }), note('B', { prazo: '2026-12-07' }), note('C', { prazo: '2026-12-08' }), note('D', { prazo: '2026-12-14' })];
  const run = (line) => V.run(q(line), { notes, today: TODAY }).rows.map((r) => r.note.name);
  assert.deepEqual(run('onde: prazo = hoje'), ['B']);
  assert.deepEqual(run('onde: prazo < hoje'), ['A']);
  assert.deepEqual(run('onde: prazo = ontem ou prazo = amanhã'), ['A', 'C']);
  assert.deepEqual(run('onde: prazo > hoje e prazo <= hoje + 7'), ['C', 'D']);
  assert.deepEqual(run('onde: prazo >= hoje-1 e prazo < Hoje'), ['A']);
  assert.deepEqual(run('onde: prazo = "hoje"'), [], 'entre aspas é texto');
});

test('ordenar: por vários campos; os vazios ficam no fim; sem «ordenar:», por nome', () => {
  assert.deepEqual(names('de: pasta Clientes', 'ordenar: valor'), ['Gama', 'Beta', 'Alfa', 'Delta']);
  assert.deepEqual(names('de: pasta Clientes', 'ordenar: valor desc'), ['Alfa', 'Beta', 'Gama', 'Delta']);
  assert.deepEqual(names('de: pasta Clientes', 'ordenar: estado, valor decrescente'), ['Alfa', 'Beta', 'Delta', 'Gama']);
  assert.deepEqual(names('de: pasta Clientes', 'ordenar: data'), ['Gama', 'Alfa', 'Beta', 'Delta']);
  assert.deepEqual(names('de: pasta Clientes', 'ordenar: alterada desc, nome desc'), ['Alfa', 'Gama', 'Delta', 'Beta']);
  assert.deepEqual(names('de: pasta Clientes'), ['Alfa', 'Beta', 'Delta', 'Gama']);
});

test('colunas por omissão (o nome e os campos usados), tipo lista e limite', () => {
  const cols = (...lines) => V.run(q(...lines), { notes: NOTES, today: TODAY }).columns.map((c) => c.label);
  assert.deepEqual(cols('de: pasta Clientes'), ['Nome']);
  assert.deepEqual(cols('onde: estado = ativo e valor > 1 ou Estado = x', 'ordenar: data, nome'), ['Nome', 'Estado', 'Valor', 'Data']);
  const r = V.run(q('tipo: Lista', 'limite: 2', 'ordenar: nome'), { notes: NOTES, today: TODAY });
  assert.deepEqual([r.type, r.total, r.rows.length], ['lista', 6, 2]);
  assert.equal(q('limite: 999999').limit, V.MAX_LIMIT);
});

test('tipo: tarefas usa as regras da vista Tarefas (estado, etiquetas da linha, datas)', () => {
  const src = (p, text) => T.parseTasks(text).map((t) => ({ path: p, name: p.split('/').pop(), folder: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '', ...t }));
  const tasks = [
    ...src('Clientes/Alfa', '- [ ] Ligar #urgente @2026-12-10\n- [x] Enviar proposta 📅 2026-12-01\n- [ ] Sem data'),
    ...src('Clientes/Beta', '- [ ] Visitar @2026-12-05 #urgente/hoje'),
    ...src('Raiz', '- [ ] Arrumar @2026-12-07')
  ];
  const run = (...lines) => {
    const r = V.run(q('tipo: tarefas', ...lines), { notes: NOTES, tasks, today: TODAY });
    assert.equal(r.type, 'tarefas');
    assert.equal(r.today, TODAY);
    return r.tasks.map((t) => T.displayText(t.text).replace(/\s+#\S+/g, ''));
  };
  // por omissão: só as que estão por fazer, por data (as sem data no fim)
  assert.deepEqual(run(), ['Visitar', 'Arrumar', 'Ligar', 'Sem data']);
  assert.deepEqual(run('tarefas: feitas'), ['Enviar proposta']);
  assert.deepEqual(run('tarefas: todas', 'de: pasta Clientes'), ['Enviar proposta', 'Visitar', 'Ligar', 'Sem data']);
  assert.deepEqual(run('de: #urgente'), ['Visitar', 'Ligar'], 'as etiquetas são as da linha da tarefa');
  assert.deepEqual(run('onde: data < hoje'), ['Visitar']);
  assert.deepEqual(run('onde: data = hoje ou não data'), ['Arrumar', 'Sem data']);
  assert.deepEqual(run('onde: texto contém ligar'), ['Ligar']);
  assert.deepEqual(run('tarefas: todas', 'onde: feita = sim'), ['Enviar proposta']);
  // as propriedades da nota da tarefa também contam
  assert.deepEqual(run('onde: estado = ativo e valor > 1000'), ['Ligar', 'Sem data']);
  assert.deepEqual(run('onde: nome = beta'), ['Visitar']);
  assert.deepEqual(run('ordenar: nome desc, linha desc'), ['Arrumar', 'Visitar', 'Sem data', 'Ligar']);
  assert.deepEqual(run('limite: 1'), ['Visitar']);
  assert.equal(V.run(q('tipo: tarefas', 'limite: 1'), { notes: NOTES, tasks, today: TODAY }).total, 4);
});

test('erros: dizem a linha e o que está mal', () => {
  assert.deepEqual(err(''), [1, 'a consulta está vazia. Escreve pelo menos uma instrução (de, onde, ordenar, colunas, tipo, tarefas ou limite).']);
  assert.deepEqual(err('', 'isto não é nada'), [2, '«isto não é nada» não é uma instrução. Cada linha é «instrução: valor» (de, onde, ordenar, colunas, tipo, tarefas ou limite).']);
  assert.deepEqual(err('de: pasta Clientes', 'filtro: estado = ativo'), [2, 'não existe a instrução «filtro». Usa de, onde, ordenar, colunas, tipo, tarefas ou limite.']);
  assert.deepEqual(err('tipo: tabela', 'tipo: lista'), [2, '«tipo:» está repetida.']);
  assert.deepEqual(err('onde:'), [1, 'falta o valor de «onde:».']);
  assert.deepEqual(err('tipo: grelha'), [1, 'não existe o tipo «grelha». Usa tabela, lista ou tarefas.']);
  assert.deepEqual(err('tipo: tabela | lista | tarefas')[0], 1);
  assert.deepEqual(err('de: pasta'), [1, 'falta o nome da pasta (ex.: pasta "Clientes").']);
  assert.deepEqual(err('de: pasta A pasta B'), [1, 'só pode haver uma pasta em «de:».']);
  assert.deepEqual(err('de: Clientes'), [1, 'não percebo «Clientes» em «de:». Usa pasta "Nome", #etiquetas ou tudo.']);
  assert.deepEqual(err('de: pasta "Clientes'), [1, 'faltam as aspas a fechar.']);
  assert.deepEqual(err('de: #a', 'onde: estado ='), [2, 'falta o valor depois de «=».']);
  assert.deepEqual(err('onde: = ativo'), [1, 'falta o campo antes de «=».']);
  assert.deepEqual(err('onde: a = 1 = 2'), [1, 'há dois operadores na mesma condição (junta as condições com «e» ou «ou»).']);
  assert.deepEqual(err('onde: estado = ativo e'), [1, 'falta uma condição (antes ou depois de «e» / «ou»).']);
  assert.deepEqual(err('onde: ou estado = ativo'), [1, 'falta uma condição (antes ou depois de «e» / «ou»).']);
  assert.deepEqual(err('onde: estado contém'), [1, 'falta o valor depois de «contém».']);
  assert.deepEqual(err('onde: nota.estado = ativo'), [1, 'não existe o campo «nota.estado». Os campos da nota são: nome, pasta, caminho, alterada e etiquetas.']);
  assert.deepEqual(err('ordenar: data desc,'), [1, 'falta um campo em «ordenar:».']);
  assert.deepEqual(err('ordenar: data > 1'), [1, 'não percebo «data > 1» em «ordenar:». Usa «campo» ou «campo desc».']);
  assert.deepEqual(err('colunas: nome,, data'), [1, 'em «colunas:», separa os campos por vírgulas (ex.: nome, estado, data).']);
  assert.deepEqual(err('colunas: ' + Array.from({ length: 13 }, (_, i) => 'c' + i).join(', ')), [1, 'no máximo 12 colunas.']);
  assert.deepEqual(err('limite: 0'), [1, 'o limite tem de ser um número inteiro maior do que zero.']);
  assert.deepEqual(err('limite: muitas'), [1, 'o limite tem de ser um número inteiro maior do que zero.']);
  assert.deepEqual(err('tipo: lista', 'tarefas: todas'), [2, '«tarefas:» só se usa com «tipo: tarefas».']);
  assert.deepEqual(err('tipo: tarefas', 'tarefas: algumas'), [2, '«algumas» não serve em «tarefas:». Usa abertas, feitas ou todas.']);
  assert.deepEqual(err('colunas: nome', 'tipo: tarefas'), [1, '«colunas:» não se usa com «tipo: tarefas» (cada linha é uma tarefa).']);
  assert.equal(err('onde: ' + Array.from({ length: 70 }, (_, i) => 'a = ' + i).join(' ou '))[1], 'a consulta tem demasiadas condições.');
  // não há fórmulas nem código: o que não for uma condição simples não passa por texto a correr
  assert.deepEqual(names('onde: valor * 2 > 100'), []);
  assert.ok(V.parse('onde: constructor = x').query);
  assert.deepEqual(V.run(V.parse('onde: constructor').query, { notes: NOTES, today: TODAY }).total, 0);
  assert.deepEqual(V.run(V.parse('onde: __proto__ ou toString').query, { notes: NOTES, today: TODAY }).total, 0);
});

test('filtro por propriedade da API e do MCP: todas iguais, com os valores lidos como numa nota', () => {
  const props = P.parse('---\nestado: Ativo\nvalor: 1200\nurgente: true\ndata: 2026-01-15\nzonas: [norte, sul]\nvazio:\n---\n').props;
  const ok = (filter) => V.matchProps(props, filter);
  assert.equal(ok({}), true);
  assert.equal(ok(undefined), true);
  assert.equal(ok({ estado: 'ativo' }), true);
  assert.equal(ok({ ESTADO: 'ativo', valor: 1200 }), true);
  assert.equal(ok({ estado: 'ativo', valor: 1 }), false);
  assert.equal(ok({ valor: '1200' }), true);
  assert.equal(ok({ urgente: true }), true);
  assert.equal(ok({ urgente: 'true' }), true);
  assert.equal(ok({ urgente: false }), false);
  assert.equal(ok({ data: '2026-01-15' }), true);
  assert.equal(ok({ data: '2026-01' }), false, 'igual, não «começa por»');
  assert.equal(ok({ zonas: 'sul' }), true);
  assert.equal(ok({ zonas: 'este' }), false);
  // null ou "": a nota não tem a propriedade (ou tem-na vazia)
  assert.equal(ok({ vazio: null }), true);
  assert.equal(ok({ 'não há': '' }), true);
  assert.equal(ok({ estado: null }), false);
  assert.equal(V.matchProps({}, { estado: 'ativo' }), false);
  assert.equal(V.matchProps(undefined, { toString: 'x' }), false);
});

/* ---------- As duas línguas ---------- */

// As consultas portuguesas de antes (do README, do comando «Vista» e das notas de exemplo) leem-se como sempre
const VISTAS_ANTIGAS = [
  // o exemplo do README
  'de: pasta "Clientes" #ativo\nonde: estado = ativo e data >= 2026-01-01\nordenar: data desc\ncolunas: nome, estado, data\ntipo: tabela',
  // o que o comando «Vista» escrevia em português (antes e depois do PR #78)
  '# de: de onde vêm as notas (uma pasta, com as subpastas, e etiquetas). Ex.: de: pasta "Clientes" #ativo\nde: pasta "Clientes"\n'
    + '# onde: só as notas com estas propriedades. Ex.: onde: estado = ativo e data >= hoje\n# ordenar: por um ou mais campos (desc inverte). Ex.: ordenar: estado, data desc\n'
    + 'ordenar: data desc\n# colunas: os campos a mostrar. Ex.: colunas: nome, estado, data\ncolunas: nome, estado, data, valor\n# tipo: tabela, lista ou tarefas. Ex.: tipo: lista\ntipo: tabela',
  // o que o comando «Vista» escrevia em inglês com o PR #78 (a consulta em português, os comentários em inglês)
  '# de: where the notes come from (a folder, with its subfolders, and tags). E.g.: de: pasta "Clients" #active\nde: pasta "Clientes"\n'
    + '# onde: only the notes with these properties. E.g.: onde: status = active e date >= hoje\nordenar: date desc\ncolunas: nome, status, date\ntipo: tabela',
  'de: pasta "Clientes"\ntipo: tarefas\ntarefas: abertas',
  'de: pasta "Clientes"\nordenar: nome\ntipo: lista',
  // a das notas de teste dos espaços
  'tipo: lista\nonde: estado = ativo'
];

test('vistas antigas, em português: leem-se exatamente como antes', () => {
  for (const src of VISTAS_ANTIGAS) {
    const r = V.parse(src);
    assert.equal(r.error, undefined, src);
    assert.equal(r.query.en, false, 'só palavras portuguesas: ' + src);
  }
  const [readme] = VISTAS_ANTIGAS;
  assert.deepEqual(V.run(V.parse(readme).query, { notes: NOTES, today: TODAY }).rows.map((r) => r.note.name), []);
  assert.deepEqual(V.run(V.parse(readme.replace('#ativo', '#cliente')).query, { notes: NOTES, today: TODAY }).rows.map((r) => r.cells),
    [['Beta', 'Ativo', '2026-03-01'], ['Alfa', 'ativo', '2026-01-15']]);
  // as palavras inglesas que já tinham sentido numa consulta portuguesa continuam a ter esse sentido
  const notes = [
    note('A', { cliente: 'Silva and Sons', name: 'Primeira', prazo: 'today', ok: 'yes', folder: 'x' }),
    note('B', { cliente: 'Silva', prazo: TODAY, ok: true })
  ];
  const run = (...lines) => V.run(q(...lines), { notes, today: TODAY }).rows.map((r) => r.note.name);
  assert.deepEqual(run('onde: cliente = Silva and Sons'), ['A'], '«and» não junta condições');
  assert.deepEqual(run('onde: cliente = Silva or Sons'), [], '«or» também não');
  assert.deepEqual(run('onde: name = primeira'), ['A'], '«name» é a propriedade, não o nome da nota');
  assert.deepEqual(run('onde: folder'), ['A'], '«folder» é a propriedade');
  assert.deepEqual(run('onde: prazo = today'), ['A'], '«today» é texto');
  assert.deepEqual(run('onde: ok = yes'), ['A'], '«yes» é texto');
  assert.deepEqual(q('onde: cliente contains silva').where[0][0].field.key, 'cliente contains silva', '«contains» não é «contém»');
  assert.deepEqual(q('colunas: nome, name').columns.map((c) => c.builtin), ['nome', null]);
  assert.deepEqual(V.run(q('de: pasta Clientes'), { notes: NOTES, today: TODAY }).columns.map((c) => c.label), ['Nome']);
});

test('vistas em inglês: as mesmas consultas, as mesmas notas', () => {
  const pares = [
    ['de: pasta "Clientes" #cliente\nonde: estado = ativo e data >= 2026-01-01\nordenar: data desc\ncolunas: nome, estado, data\ntipo: tabela',
      'from: folder "Clientes" #cliente\nwhere: estado = ativo and data >= 2026-01-01\nsort: data desc\ncolumns: name, estado, data\ntype: table'],
    ['de: tudo\nonde: estado = fechado ou estado = ativo e valor > 1000', 'from: all\nwhere: estado = fechado or estado = ativo and valor > 1000'],
    ['onde: estado contém anal', 'where: estado contains anal'],
    ['onde: estado não contém ativo\nde: pasta Clientes', 'where: estado not contains ativo\nfrom: folder Clientes'],
    ['onde: não valor', 'where: not valor'],
    ['onde: sem estado', 'where: no estado'],
    ['onde: tem valor', 'where: has valor'],
    ['onde: urgente = sim', 'where: urgente = yes'],
    ['onde: urgente = não\nde: pasta Clientes', 'where: urgente = no\nfrom: folder Clientes'],
    ['onde: alterada >= hoje - 1', 'where: modified >= today - 1'],
    ['onde: alterada = ontem ou alterada = amanhã', 'where: modified = yesterday or modified = tomorrow'],
    ['onde: pasta = Clientes', 'where: folder = Clientes'],
    ['onde: caminho = "Clientes/Beta"', 'where: path = "Clientes/Beta"'],
    ['onde: etiquetas = projeto', 'where: tags = projeto'],
    ['onde: nome = gama', 'where: name = gama'],
    ['onde: nota.nome = alfa', 'where: note.name = alfa'],
    ['onde: prop.nome contém irmãos', 'where: prop.nome contains irmãos'],
    ['de: pasta Clientes\nordenar: estado, valor decrescente', 'from: folder Clientes\nsort: estado, valor descending'],
    ['de: pasta Clientes\nordenar: alterada desc, nome desc', 'from: folder Clientes\nsort: modified desc, name desc'],
    ['tipo: lista\nlimite: 2\nordenar: nome', 'type: list\nlimit: 2\nsort: name']
  ];
  const res = (src) => { const r = V.run(q(src), { notes: NOTES, today: TODAY }); return [r.type, r.total, r.rows.map((x) => x.cells)]; };
  for (const [pt, en] of pares) {
    assert.equal(q(en).en, true, en);
    assert.deepEqual(res(en), res(pt), en);
  }
  // sem «columns:», a coluna do nome chama-se como na vista
  assert.deepEqual(V.run(q('from: folder Clientes'), { notes: NOTES, today: TODAY }).columns.map((c) => c.label), ['Name']);
  assert.deepEqual(V.run(q('from: folder Clientes', 'where: estado'), { notes: NOTES, today: TODAY }).columns.map((c) => c.label), ['Name', 'Estado']);
  // as instruções não distinguem maiúsculas, como em português
  assert.equal(q('From: folder Clientes', 'TYPE: Table').type, 'tabela');
});

test('vistas de tarefas em inglês', () => {
  const src = (p, text) => T.parseTasks(text).map((t) => ({ path: p, name: p.split('/').pop(), folder: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '', ...t }));
  const tasks = [
    ...src('Clientes/Alfa', '- [ ] Ligar #urgente @2026-12-10\n- [x] Enviar proposta 📅 2026-12-01\n- [ ] Sem data'),
    ...src('Clientes/Beta', '- [ ] Visitar @2026-12-05 #urgente/hoje'),
    ...src('Raiz', '- [ ] Arrumar @2026-12-07')
  ];
  const run = (...lines) => V.run(q(...lines), { notes: NOTES, tasks, today: TODAY }).tasks.map((t) => T.displayText(t.text).replace(/\s+#\S+/g, ''));
  const pares = [
    ['tipo: tarefas', 'type: tasks'],
    ['tipo: tarefas\ntarefas: feitas', 'type: tasks\ntasks: done'],
    ['tipo: tarefas\ntarefas: todas\nde: pasta Clientes', 'type: tasks\ntasks: all\nfrom: folder Clientes'],
    ['tipo: tarefas\ntarefas: por fazer', 'type: tasks\ntasks: to do'],
    ['tipo: tarefas\nonde: data < hoje', 'type: tasks\nwhere: due < today'],
    ['tipo: tarefas\nonde: data = hoje ou não data', 'type: tasks\nwhere: date = today or not date'],
    ['tipo: tarefas\nonde: texto contém ligar', 'type: tasks\nwhere: text contains ligar'],
    ['tipo: tarefas\ntarefas: todas\nonde: feita = sim', 'type: tasks\ntasks: all\nwhere: done = yes'],
    ['tipo: tarefas\nordenar: nome desc, linha desc', 'type: tasks\nsort: name desc, line desc']
  ];
  for (const [pt, en] of pares) {
    assert.ok(run(en).length, en);
    assert.deepEqual(run(en), run(pt), en);
  }
});

test('vistas com as duas línguas misturadas', () => {
  // instruções numa língua, valores e palavras na outra: tudo serve, e as palavras portuguesas valem sempre
  assert.deepEqual(names('from: pasta Clientes', 'onde: estado = ativo and valor > 100 ou urgente = yes', 'ordenar: valor desc'), ['Alfa', 'Beta']);
  assert.deepEqual(names('de: folder Clientes', 'where: estado = ativo e valor > 1000', 'tipo: table'), ['Alfa']);
  assert.deepEqual(names('de: folder Clientes', 'where: nome = beta or name = alfa'), ['Alfa', 'Beta']);
  assert.deepEqual(names('onde: estado não contains ativo', 'from: folder Clientes'), ['Delta', 'Gama']);
  assert.deepEqual(names('onde: estado not contém ativo', 'type: lista', 'de: pasta Clientes'), ['Delta', 'Gama']);
  // uma instrução em inglês, mesmo depois do «onde:», faz contar as palavras inglesas do «onde:»
  assert.deepEqual(names('onde: estado = ativo and valor > 1000', 'from: all'), ['Alfa']);
  // os valores de tipo:, tarefas:, de: e da ordem servem nas duas línguas mesmo só com instruções portuguesas (antes eram erros)
  assert.equal(q('tipo: table').type, 'tabela');
  assert.equal(q('tipo: tasks', 'tarefas: done').status, 'done');
  assert.equal(q('de: all').all, true);
  assert.equal(q('de: folder "Clientes"').folder, 'clientes');
  assert.equal(q('ordenar: data descending').sort[0].desc, true);
  assert.equal(q('tipo: table').en, false, 'as palavras de dentro das condições continuam portuguesas');
  // a mesma instrução nas duas línguas está repetida
  assert.deepEqual(err('de: pasta A', 'from: folder B'), [2, '«from:» está repetida.']);
  assert.deepEqual(err('type: list', 'tipo: tabela'), [2, '«tipo:» está repetida.']);
  assert.equal(V.parse('onde: a = 1\nwhere: b = 2').error, undefined, 'como «onde:», «where:» pode repetir-se');
  assert.deepEqual(err('tasks: open', 'type: table'), [1, '«tarefas:» só se usa com «tipo: tarefas».']);
});

test('erros em inglês: com as palavras inglesas', () => {
  const errEn = (...lines) => { const r = V.parse(lines.join('\n'), I18N.criar('en').t); assert.ok(r.error); return [r.error.line, r.error.message]; };
  assert.deepEqual(errEn(''), [1, 'the query is empty. Write at least one instruction (from, where, sort, columns, type, tasks or limit).']);
  assert.deepEqual(errEn('filter: x'), [1, 'there\'s no "filter" instruction. Use from, where, sort, columns, type, tasks or limit.']);
  assert.deepEqual(errEn('type: grid'), [1, 'there\'s no type "grid". Use table, list or tasks.']);
  assert.deepEqual(errEn('type: tasks', 'tasks: some'), [2, '"some" doesn\'t work in "tasks:". Use open, done or all.']);
  assert.deepEqual(errEn('from: Clients'), [1, 'can\'t read "Clients" in "from:". Use folder "Name", #tags or all.']);
  assert.deepEqual(errEn('where: status = active and'), [1, 'missing a condition (before or after "and" / "or").']);
  assert.deepEqual(errEn('where: status contains'), [1, 'missing the value after "contains".']);
  assert.deepEqual(errEn('where: note.status = x'), [1, 'there\'s no "note.status" field. The note fields are: name, folder, path, modified and tags.']);
  // e as palavras de cada língua, nas mensagens da outra: o mesmo erro
  assert.deepEqual(err('where: status contains'), [1, 'falta o valor depois de «contém».']);
});

test('palavras(): as do comando «Vista» em cada língua leem-se como tal', () => {
  for (const lingua of ['pt-PT', 'en']) {
    const w = V.palavras(lingua);
    const src = [`${w.de}: ${w.pasta} Clientes`, `${w.onde}: estado = ativo ${w.e} valor > 100 ${w.ou} ${w.alterada} >= ${w.hoje}`,
      `${w.ordenar}: ${w.nome} ${w.desc}`, `${w.colunas}: ${w.nome}, estado`, `${w.tipo}: ${w.tabela}`, `${w.limite}: 5`].join('\n');
    const r = V.run(q(src), { notes: NOTES, today: TODAY });
    assert.deepEqual(r.rows.map((x) => x.note.name), ['Beta', 'Alfa'], lingua);
    assert.deepEqual(q(`${w.tipo}: ${w.tipoTarefas}`, `${w.tarefas}: ${w.feitas}`).status, 'done');
    assert.deepEqual([w.lista, w.abertas, w.todas, w.tudo].map(Boolean), [true, true, true, true]);
  }
  assert.equal(V.palavras('fr'), V.palavras('pt-PT'), 'outra língua: as de sempre');
});
