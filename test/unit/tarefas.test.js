'use strict';
// Tarefas (- [ ]) e datas nas notas: o que conta como tarefa, como se lê a data e como se marca como feita.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../../public/js/tarefas.js');
const I18N = require('../../public/js/i18n.js');
const PT = I18N.criar('pt-PT');
const EN = I18N.criar('en');

const texts = (md) => T.parseTasks(md).map((t) => t.text);

test('tarefas: itens de lista com caixa, em qualquer nível e em citações', () => {
  const md = [
    '# Compras',            // 1
    '',                     // 2
    '- [ ] leite',          // 3
    '- [x] pão',            // 4
    '* [X] fruta',          // 5
    '+ [ ] café',           // 6
    '1. [ ] numerada',      // 7
    '2) [x] com parêntese', // 8
    '  - [ ] sub-tarefa',   // 9
    '\t- [ ] com tab',      // 10
    '> - [ ] numa citação', // 11
    '> > - [x] citação dentro de citação' // 12
  ].join('\n');
  assert.deepEqual(T.parseTasks(md).map((t) => [t.line, t.done, t.text]), [
    [3, false, 'leite'], [4, true, 'pão'], [5, true, 'fruta'], [6, false, 'café'], [7, false, 'numerada'],
    [8, true, 'com parêntese'], [9, false, 'sub-tarefa'], [10, false, 'com tab'], [11, false, 'numa citação'],
    [12, true, 'citação dentro de citação']
  ]);
});

test('não são tarefas: texto solto, caixas sem lista, caixas mal escritas e tarefas sem texto', () => {
  assert.deepEqual(texts([
    'texto com [ ] no meio',
    '[ ] sem marca de lista',
    '- [] sem espaço dentro',
    '- [  ] dois espaços',
    '- [y] outra letra',
    '-[ ] sem espaço depois da marca',
    '- [ ]sem espaço depois da caixa',
    '- [ ] ',
    '- [ ]',
    '- [x]   ',
    '- item normal',
    '- [ligação](https://example.com)'
  ].join('\n')), []);
  assert.deepEqual(T.parseTasks(''), []);
  assert.deepEqual(T.parseTasks(null), []);
});

test('fora de blocos de código, de fórmulas e de comentários', () => {
  const md = [
    '- [ ] antes',
    '```',
    '- [ ] em código',
    '```',
    '~~~md',
    '- [ ] em código com til',
    '```',
    '- [ ] ainda dentro (o bloco de ~~~ só fecha com ~~~)',
    '~~~',
    '````',
    '```',
    '- [ ] dentro de um bloco de quatro',
    '````',
    '$$',
    '- [ ] numa fórmula',
    '$$',
    '<!--',
    '- [ ] comentada',
    '-->',
    '- [ ] com `- [ ] código em linha` no texto',
    '- [ ] depois <!-- comentário na mesma linha -->',
    '```js',
    '- [ ] bloco por fechar até ao fim'
  ].join('\n');
  assert.deepEqual(texts(md), ['antes', 'com `- [ ] código em linha` no texto', 'depois <!-- comentário na mesma linha -->']);
  // ``` com código em linha na mesma linha não abre um bloco
  assert.deepEqual(texts('```código``` solto\n- [ ] conta'), ['conta']);
  // um comentário que abre depois de uma tarefa esconde as linhas seguintes, não a tarefa
  assert.deepEqual(texts('- [ ] fica <!-- começa\n- [ ] escondida\n--> \n- [ ] volta'), ['fica <!-- começa', 'volta']);
});

test('fins de linha do Windows: as tarefas leem-se e o texto vem limpo', () => {
  assert.deepEqual(T.parseTasks('# T\r\n- [ ] a @2026-12-07\r\n- [x] b\r\n').map((t) => [t.line, t.text, t.due, t.done]), [[2, 'a @2026-12-07', '2026-12-07', false], [3, 'b', null, true]]);
});

test('datas: 📅 AAAA-MM-DD (Obsidian Tasks) e @AAAA-MM-DD', () => {
  const due = (line) => T.parseLine(line).due;
  assert.equal(due('- [ ] pagar a luz 📅 2026-12-07'), '2026-12-07');
  assert.equal(due('- [ ] pagar a luz 📅2026-12-07'), '2026-12-07');
  assert.equal(due('- [ ] pagar a luz \u{1F4C5}️ 2026-12-07'), '2026-12-07', 'emoji com seletor de variante');
  assert.equal(due('- [ ] pagar a luz @2026-12-07'), '2026-12-07');
  assert.equal(due('- [ ] @2026-12-07 pagar a luz'), '2026-12-07');
  assert.equal(due('- [ ] pagar (@2026-12-07) a luz'), '2026-12-07');
  assert.equal(due('- [ ] pagar a luz @2026-12-07.'), '2026-12-07');
  assert.equal(due('- [x] feita @2024-02-29'), '2024-02-29', 'ano bissexto');
  // a primeira data da linha é a que vale
  assert.equal(due('- [ ] de @2026-12-07 a @2026-12-09'), '2026-12-07');
  // sem data
  for (const line of [
    '- [ ] sem data',
    '- [ ] reunião a 2026-12-07',          // data solta, sem marca
    '- [ ] escrever a ana@2026-12-07',     // o @ tem de vir depois de um espaço
    '- [ ] dia que não existe @2026-02-30',
    '- [ ] mês que não existe 📅 2026-13-01',
    '- [ ] ano não bissexto @2026-02-29',
    '- [ ] incompleta @2026-12',
    '- [ ] com mais dígitos @2026-12-071',
    '- [ ] colada a mais texto @2026-12-07-x',
    '- [ ] em código `@2026-12-07`'
  ]) assert.equal(due(line), null, line);
  assert.deepEqual(T.dueTokens('a 📅 2026-12-07 b @2026-12-09'), [{ from: 2, to: 15, date: '2026-12-07' }, { from: 18, to: 29, date: '2026-12-09' }]);
});

test('etiquetas da linha da tarefa', () => {
  assert.deepEqual(T.parseLine('- [ ] ligar #urgente ao João #projeto/folha #1 `#codigo` #urgente').tags, ['urgente', 'projeto/folha']);
  assert.deepEqual(T.parseLine('- [ ] sem etiquetas a#b').tags, []);
});

test('datas válidas e contas com dias', () => {
  for (const ok of ['2026-12-07', '2024-02-29', '2026-01-01', '2026-12-31']) assert.equal(T.validDate(ok), true, ok);
  for (const no of ['2026-02-29', '2026-00-10', '2026-13-01', '2026-12-32', '2026-1-1', '26-12-07', '2026-12-07T10:00', '', null, 20261207]) assert.equal(T.validDate(no), false, String(no));
  assert.equal(T.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(T.addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(T.addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(T.addDays('2026-12-07', 7), '2026-12-14');
  assert.equal(T.diffDays('2026-12-07', '2026-12-07'), 0);
  assert.equal(T.diffDays('2026-12-07', '2026-12-14'), 7);
  assert.equal(T.diffDays('2026-12-07', '2026-11-30'), -7);
  assert.equal(T.diffDays('2026-12-31', '2027-01-01'), 1);
});

test('grupos por data: atrasadas, hoje, próximos 7 dias, mais tarde e sem data', () => {
  const today = '2026-12-07';
  const b = (due, done = false) => T.bucketOf({ due, done }, today);
  assert.equal(b(null), 'none');
  assert.equal(b('2026-12-06'), 'overdue');
  assert.equal(b('2020-01-01'), 'overdue');
  assert.equal(b('2026-12-07'), 'today');
  assert.equal(b('2026-12-08'), 'week');
  assert.equal(b('2026-12-14'), 'week', 'o sétimo dia ainda é desta semana');
  assert.equal(b('2026-12-15'), 'later');
  assert.equal(b('2027-06-01'), 'later');
  // uma tarefa feita com a data passada não está atrasada
  assert.equal(b('2026-12-06', true), 'past');
  assert.equal(b('2026-12-07', true), 'today');
  assert.deepEqual(T.BUCKETS, ['overdue', 'today', 'week', 'later', 'none', 'past']);
});

test('etiqueta da data: hoje, amanhã, ontem ou o dia', () => {
  const today = '2026-12-07';
  assert.equal(T.dueLabel('2026-12-07', today, PT), 'hoje');
  assert.equal(T.dueLabel('2026-12-08', today, PT), 'amanhã');
  assert.equal(T.dueLabel('2026-12-06', today, PT), 'ontem');
  assert.equal(T.dueLabel('2026-12-24', today, PT), '24 dez');
  assert.equal(T.dueLabel('2026-03-01', today, PT), '1 mar');
  assert.equal(T.dueLabel('2026-09-01', today, PT), '1 set');
  assert.equal(T.dueLabel('2027-01-05', today, PT), '5 jan 2027');
  assert.equal(T.dueLabel('2027-01-01', '2026-12-31', PT), 'amanhã', 'a passagem de ano não baralha');
  assert.equal(T.dueLong('2026-12-07', PT), '7 de dezembro de 2026');
});

test('etiqueta da data em inglês (a língua por omissão no servidor)', () => {
  const today = '2026-12-07';
  assert.equal(T.dueLabel('2026-12-07', today), 'today');
  assert.equal(T.dueLabel('2026-12-08', today, EN), 'tomorrow');
  assert.equal(T.dueLabel('2026-12-06', today, EN), 'yesterday');
  assert.equal(T.dueLabel('2026-12-24', today, EN), 'Dec 24');
  assert.equal(T.dueLabel('2026-09-01', today, EN), 'Sep 1');
  assert.equal(T.dueLabel('2027-01-05', today, EN), 'Jan 5, 2027');
  assert.equal(T.dueLong('2026-12-07', EN), 'December 7, 2026');
  assert.equal(T.dueLong('2026-12-07'), 'December 7, 2026');
});

test('fuso horário: «hoje» é o dia no relógio local, não o dia em UTC', (t) => {
  const tz = process.env.TZ;
  t.after(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; });
  // 8 de dezembro às 03:00 UTC ainda é dia 7 em Los Angeles (19:00) e já é dia 8 em Lisboa
  const late = new Date(Date.UTC(2026, 11, 8, 3, 0));
  // 7 de dezembro às 12:00 UTC já é dia 8 em Kiritimati (UTC+14)
  const noon = new Date(Date.UTC(2026, 11, 7, 12, 0));
  process.env.TZ = 'America/Los_Angeles';
  assert.equal(T.isoDate(late), '2026-12-07');
  assert.equal(late.toISOString().slice(0, 10), '2026-12-08', 'toISOString daria o dia errado');
  // a tarefa de dia 7 ainda é «para hoje» às 19:00 de dia 7, e só fica atrasada depois da meia-noite local
  assert.equal(T.bucketOf({ due: '2026-12-07', done: false }, T.isoDate(late)), 'today');
  assert.equal(T.bucketOf({ due: '2026-12-07', done: false }, T.isoDate(new Date(Date.UTC(2026, 11, 8, 8, 1)))), 'overdue');
  process.env.TZ = 'Europe/Lisbon';
  assert.equal(T.isoDate(late), '2026-12-08');
  assert.equal(T.bucketOf({ due: '2026-12-07', done: false }, T.isoDate(late)), 'overdue');
  process.env.TZ = 'Pacific/Kiritimati';
  assert.equal(T.isoDate(noon), '2026-12-08');
  process.env.TZ = 'UTC';
  assert.equal(T.isoDate(noon), '2026-12-07');
});

test('fuso horário: as contas com dias não escorregam nas mudanças de hora', (t) => {
  const tz = process.env.TZ;
  t.after(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; });
  for (const zone of ['Europe/Lisbon', 'America/Sao_Paulo', 'Pacific/Auckland', 'UTC']) {
    process.env.TZ = zone;
    // 29 de março e 25 de outubro de 2026: dias de 23 e de 25 horas em Lisboa
    assert.equal(T.addDays('2026-03-28', 1), '2026-03-29', zone);
    assert.equal(T.addDays('2026-03-28', 2), '2026-03-30', zone);
    assert.equal(T.addDays('2026-10-24', 2), '2026-10-26', zone);
    assert.equal(T.diffDays('2026-03-28', '2026-03-30'), 2, zone);
    assert.equal(T.diffDays('2026-10-24', '2026-10-26'), 2, zone);
    assert.equal(T.bucketOf({ due: '2026-04-04', done: false }, '2026-03-28'), 'week', zone);
    assert.equal(T.bucketOf({ due: '2026-04-05', done: false }, '2026-03-28'), 'later', zone);
    assert.equal(T.validDate('2026-03-29'), true, zone);
    assert.equal(T.dueLabel('2026-03-29', '2026-03-28', PT), 'amanhã', zone);
  }
});

test('marcar como feita: só muda a caixa dessa linha', () => {
  const md = '# Lista\n\n- [ ] leite @2026-12-07\n  - [ ] magro\n- [x] pão\n';
  const r = T.setDone(md, { line: 3, text: 'leite @2026-12-07' });
  assert.deepEqual(r, { content: '# Lista\n\n- [x] leite @2026-12-07\n  - [ ] magro\n- [x] pão\n', changed: true });
  assert.equal(T.setDone(md, { line: 4, text: 'magro', done: true }).content, '# Lista\n\n- [ ] leite @2026-12-07\n  - [x] magro\n- [x] pão\n');
  // desmarcar
  assert.equal(T.setDone(md, { line: 5, text: 'pão', done: false }).content, '# Lista\n\n- [ ] leite @2026-12-07\n  - [ ] magro\n- [ ] pão\n');
  // já está como se pede: nada muda
  assert.deepEqual(T.setDone(md, { line: 5, text: 'pão', done: true }), { content: md, changed: false });
  assert.deepEqual(T.setDone(md, { line: 3, text: 'leite @2026-12-07', done: false }), { content: md, changed: false });
  // o texto pode vir com espaços à volta
  assert.equal(T.setDone(md, { line: 5, text: '  pão ', done: false }).changed, true);
  // outras marcas de lista, citações e X maiúsculo
  assert.equal(T.setDone('> 1. [ ] a', { line: 1, text: 'a' }).content, '> 1. [x] a');
  assert.equal(T.setDone('* [X] a [x] b', { line: 1, text: 'a [x] b', done: false }).content, '* [ ] a [x] b');
  // fins de linha do Windows ficam como estavam
  assert.equal(T.setDone('a\r\n- [ ] b\r\nc\r\n', { line: 2, text: 'b' }).content, 'a\r\n- [x] b\r\nc\r\n');
});

test('marcar como feita: se a linha já não for essa tarefa, não mexe em nada', () => {
  const md = '- [ ] leite\n- [ ] pão\ntexto\n```\n- [ ] em código\n```\n';
  assert.equal(T.setDone(md, { line: 1, text: 'pão' }), null, 'a linha tem outra tarefa');
  assert.equal(T.setDone(md, { line: 3, text: 'texto' }), null, 'a linha não é uma tarefa');
  assert.equal(T.setDone(md, { line: 5, text: 'em código' }), null, 'dentro de um bloco de código');
  assert.equal(T.setDone(md, { line: 99, text: 'leite' }), null);
  assert.equal(T.setDone(md, { line: 0, text: 'leite' }), null);
  assert.equal(T.setDone(md, { line: 1.5, text: 'leite' }), null);
  assert.equal(T.setDone(md, { line: '1', text: 'leite' }), null);
  assert.equal(T.setDone(md, { line: 1, text: 'Leite' }), null, 'o texto tem de ser igual');
  assert.equal(T.setDone('', { line: 1, text: 'x' }), null);
});

test('filtros: estado, etiqueta, pasta, intervalo de datas e texto', () => {
  const t = { path: 'Trabalho/Projetos/Folha', name: 'Folha', folder: 'Trabalho/Projetos', line: 3, text: 'Rever a migração #projeto/folha @2026-12-07', done: false, due: '2026-12-07', tags: ['projeto/folha'] };
  const m = (f) => T.matchTask(t, f);
  assert.equal(m(), true);
  assert.equal(m({ status: 'open' }), true);
  assert.equal(m({ status: 'done' }), false);
  assert.equal(T.matchTask({ ...t, done: true }, { status: 'open' }), false);
  assert.equal(T.matchTask({ ...t, done: true }, { status: 'all' }), true);
  // etiqueta: com ou sem #, sem distinguir maiúsculas, apanha as subetiquetas
  for (const tag of ['projeto', '#projeto', 'Projeto/Folha', 'projeto/']) assert.equal(m({ tag }), true, tag);
  for (const tag of ['proj', 'folha', 'projeto/fol', 'outra']) assert.equal(m({ tag }), false, tag);
  // pasta: inclui as subpastas
  for (const folder of ['Trabalho', 'trabalho/projetos', '/Trabalho/']) assert.equal(m({ folder }), true, folder);
  for (const folder of ['Trab', 'Projetos', 'Trabalho/Projetos/Folha', 'Pessoal']) assert.equal(m({ folder }), false, folder);
  assert.equal(T.matchTask({ ...t, folder: '' }, { folder: 'Trabalho' }), false);
  // datas, inclusive
  assert.equal(m({ from: '2026-12-07', to: '2026-12-07' }), true);
  assert.equal(m({ from: '2026-12-08' }), false);
  assert.equal(m({ to: '2026-12-06' }), false);
  assert.equal(m({ to: '2026-12-31' }), true);
  assert.equal(T.matchTask({ ...t, due: null }, { to: '2026-12-31' }), false, 'com intervalo, as sem data ficam de fora');
  // texto: todas as palavras, sem acentos nem maiúsculas, no texto ou no nome da nota
  assert.equal(m({ text: 'migracao REVER' }), true);
  assert.equal(m({ text: 'folha' }), true);
  assert.equal(m({ text: 'migração inexistente' }), false);
});

test('ordem: por data (as sem data no fim), depois por nota e por linha', () => {
  const list = [
    { path: 'B', line: 1, due: null }, { path: 'A', line: 9, due: '2026-12-09' }, { path: 'A', line: 2, due: null },
    { path: 'B', line: 5, due: '2026-12-01' }, { path: 'A', line: 1, due: null }, { path: 'A', line: 3, due: '2026-12-01' }
  ];
  assert.deepEqual(list.sort(T.byDue).map((t) => `${t.due || '-'} ${t.path}:${t.line}`), [
    '2026-12-01 A:3', '2026-12-01 B:5', '2026-12-09 A:9', '- A:1', '- A:2', '- B:1'
  ]);
});

test('texto para mostrar na lista: sem a data e sem as marcas do Markdown', () => {
  assert.equal(T.displayText('pagar a luz 📅 2026-12-07'), 'pagar a luz');
  assert.equal(T.displayText('@2026-12-07 pagar a luz'), 'pagar a luz');
  assert.equal(T.displayText('**pagar** a _luz_ e a ~~água~~ com `código`'), 'pagar a luz e a água com código');
  assert.equal(T.displayText('ver [[Projetos/Folha|a Folha]] e [[Ata]] e [o site](https://example.com)'), 'ver a Folha e Ata e o site');
  assert.equal(T.displayText('nome_com_sublinhados e 2*3*4 #etiqueta'), 'nome_com_sublinhados e 2*3*4 #etiqueta');
  assert.equal(T.displayText('@2026-12-07'), '@2026-12-07', 'só a data: fica a data');
});
