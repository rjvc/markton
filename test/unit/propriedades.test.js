'use strict';
// Propriedades das notas: o subconjunto de YAML que se lê do bloco "---" do topo, e as alterações linha a linha
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../public/js/propriedades.js');
const tags = require('../../public/js/etiquetas.js');
const tarefas = require('../../public/js/tarefas.js');
const mencoes = require('../../lib/mencoes');
const I18N = require('../../public/js/i18n.js');
// As mensagens e o que se mostra, em português (no node a língua da app é o inglês)
const PT = I18N.criar('pt-PT');

const fm = (...lines) => ['---', ...lines, '---', ''].join('\n');
const props = (...lines) => P.parse(fm(...lines)).props;

test('lê chave: valor com texto, números, datas, verdadeiro/falso e vazio', () => {
  const r = P.parse(fm('estado: ativo', 'cliente: Silva e Filhos, Lda', 'valor: 1200', 'taxa: -0.5', 'data: 2026-01-15', 'pago: true', 'fechado: False', 'notas:', 'nada: null', 'til: ~') + '\n# Título\n');
  assert.equal(r.has, true);
  assert.deepEqual(r.props, { estado: 'ativo', cliente: 'Silva e Filhos, Lda', valor: 1200, taxa: -0.5, data: '2026-01-15', pago: true, fechado: false, notas: null, nada: null, til: null });
  assert.deepEqual(r.entries.map((e) => e.type), ['text', 'text', 'number', 'number', 'date', 'boolean', 'boolean', 'empty', 'empty', 'empty']);
  assert.deepEqual(r.errors, []);
  assert.equal(r.lines, 12);
  assert.equal(r.entries[0].line, 2);
  // onde acaba o bloco: logo a seguir à linha que o fecha
  assert.equal(fm('a: 1').slice(P.parse(fm('a: 1')).end), '');
  assert.equal(P.body(fm('a: 1') + '\n# Título\n'), '\n# Título\n');
});

test('o que parece um número ou uma data mas não é fica como texto', () => {
  assert.deepEqual(props('cp: 0123', 'versao: 1.2.3', 'dia: 2026-02-30', 'hora: 12:30', 'sim: yes', 'grande: 12345678901234567890', 'e: 1e5', 'url: https://example.com/a#b'), {
    cp: '0123', versao: '1.2.3', dia: '2026-02-30', hora: '12:30', sim: 'yes', grande: '12345678901234567890', e: '1e5', url: 'https://example.com/a#b'
  });
});

test('aspas: o texto fica como está escrito (e é sempre texto)', () => {
  const r = P.parse(fm('a: "12"', "b: 'true'", 'c: "com: dois pontos # e cardinal"', 'd: "aspas \\"dentro\\" e \\\\"', "e: 'it''s'", 'f: ""'));
  assert.deepEqual(r.props, { a: '12', b: 'true', c: 'com: dois pontos # e cardinal', d: 'aspas "dentro" e \\', e: "it's", f: '' });
  assert.deepEqual(r.entries.map((e) => e.style), ['double', 'single', 'double', 'double', 'single', 'double']);
});

test('comentários: linhas começadas por # e o que vem depois de " #"', () => {
  const r = P.parse(fm('# só um comentário', 'estado: ativo # em curso', 'cor: #fff', 'vazio: # nada', '  # recuado'));
  assert.deepEqual(r.props, { estado: 'ativo', cor: null, vazio: null });
  assert.deepEqual(r.errors, []);
  assert.equal(r.entries[0].raw, 'ativo');
});

test('listas: numa linha ou com um item por linha', () => {
  const r = P.parse(fm('tags: [a, "b, c", 3, 2026-01-01, true]', 'vazia: []', 'pessoas:', '  - Ana', '  - "Rui: o outro"', '  - 7', 'depois: fim'));
  assert.deepEqual(r.props, { tags: ['a', 'b, c', 3, '2026-01-01', true], vazia: [], pessoas: ['Ana', 'Rui: o outro', 7], depois: 'fim' });
  assert.deepEqual(r.entries.map((e) => [e.key, e.type, e.style]), [['tags', 'list', 'flow'], ['vazia', 'list', 'flow'], ['pessoas', 'list', 'block'], ['depois', 'text', 'plain']]);
  const pessoas = r.entries[2];
  assert.deepEqual([pessoas.line, pessoas.lineTo, pessoas.indent], [4, 7, '  ']);
  // sem recuo também vale
  assert.deepEqual(props('itens:', '- um', '- dois'), { itens: ['um', 'dois'] });
});

test('chaves: letras com acentos, números, espaços, - e _; a primeira vale quando se repete', () => {
  const r = P.parse(fm('Data de entrega: 2026-05-01', 'nº_ref: A-1', 'estado-atual: x', 'Estado: um', 'ESTADO: dois', '__proto__: z'), PT.t);
  assert.deepEqual(Object.keys(r.props), ['Data de entrega', 'nº_ref', 'estado-atual', 'Estado', '__proto__']);
  assert.equal(r.props.Estado, 'um');
  assert.equal(Object.getPrototypeOf(r.props), Object.prototype, 'uma chave "__proto__" é uma propriedade como as outras');
  assert.deepEqual(r.errors, [{ line: 6, text: 'ESTADO', message: 'esta chave está repetida (vale a primeira)' }]);
  assert.equal(P.lookup(r.props, 'estado'), 'um', 'sem distinguir maiúsculas');
  assert.equal(P.lookup(r.props, 'data de entrega'), '2026-05-01');
  assert.equal(P.lookup(r.props, 'não há'), undefined);
  assert.equal(P.lookup(r.props, 'toString'), undefined);
  assert.equal(P.lookup(null, 'x'), undefined);
});

test('o que não cabe no subconjunto fica assinalado, sem estragar o resto', () => {
  const r = P.parse(fm('estado: ativo', 'texto: |', '  várias', '  linhas', 'mapa:', '  dentro: 1', 'ref: *ancora', 'obj: {a: 1}', 'lista: [a, [b]]', 'aberta: [a, b', 'aspas: "sem fim', 'depois: "a" b', 'solta', '- item sem chave', 'fim: sim'), PT.t);
  assert.deepEqual(r.props, { estado: 'ativo', mapa: null, fim: 'sim' });
  assert.deepEqual(r.errors.map((e) => [e.line, e.message]), [
    [3, 'só são lidos valores simples e listas'],
    [4, 'só são lidos valores simples e listas'],
    [5, 'só são lidos valores simples e listas'],
    [7, 'só são lidos valores simples e listas'],
    [8, 'só são lidos valores simples e listas'],
    [9, 'só são lidos valores simples e listas'],
    [10, 'as listas só podem ter valores simples'],
    [11, 'falta fechar a lista com "]"'],
    [12, 'faltam as aspas a fechar'],
    [13, 'há texto a seguir às aspas'],
    [14, 'não é «chave: valor»'],
    [15, 'não é «chave: valor»']
  ]);
  assert.equal(r.errors[0].text, 'texto: |');
  // em inglês
  assert.deepEqual(P.parse(fm('aberta: [a, b', 'solta', 'a: 1', 'A: 2')).errors.map((e) => e.message), [`the list isn't closed with "]"`, 'not "key: value"', 'this key appears twice (the first one counts)']);
});

test('só conta como propriedades um bloco na primeira linha, fechado e com pelo menos uma propriedade', () => {
  const none = (text) => assert.equal(P.parse(text).has, false, JSON.stringify(text));
  none('');
  none('# Título\n\n---\nestado: ativo\n---\n');
  none('\n---\nestado: ativo\n---\n');
  none('---\nestado: ativo\n');
  none('---\n\n---\n');
  none('---\nUm parágrafo a seguir a uma linha horizontal.\n---\n');
  none('----\nestado: ativo\n---\n');
  none('--- \nestado: ativo\n----\n');
  none('---\n' + 'x\n'.repeat(P.MAX_LINES) + 'estado: ativo\n---\n');
  assert.equal(P.parse(null).has, false);
  assert.equal(P.parse(undefined).has, false);
  // fins de linha do Windows, espaços a seguir aos traços, BOM e sem linha no fim
  assert.deepEqual(P.parse('---\r\nestado: ativo\r\ntags: [a]\r\n---\r\n# T\r\n').props, { estado: 'ativo', tags: ['a'] });
  assert.deepEqual(P.parse('--- \nestado: ativo\n---\t').props, { estado: 'ativo' });
  const bom = P.parse('﻿---\nestado: ativo\n---\ntexto');
  assert.deepEqual([bom.has, bom.start, bom.props.estado], [true, 1, 'ativo']);
});

test('mask e body: as propriedades saem do texto sem mudar as linhas nem as posições', () => {
  const text = fm('estado: ativo', 'tags: [a]') + '\n# Título\n';
  const masked = P.mask(text);
  assert.equal(masked.length, text.length);
  assert.equal(masked.split('\n').length, text.split('\n').length);
  assert.equal(masked.trim(), '# Título');
  assert.equal(P.body(text), '\n# Título\n');
  assert.equal(P.mask('sem propriedades\n---\n'), 'sem propriedades\n---\n');
  assert.equal(P.body('---\nsó uma linha horizontal\n'), '---\nsó uma linha horizontal\n');
});

test('etiquetas: "tags:" (ou "etiquetas:") em lista ou em texto', () => {
  assert.deepEqual(P.tagsOf(props('tags: [projeto/folha, "#ideia", Ideia, 2026, "com espaço", fim/]')), ['projeto/folha', 'ideia', 'fim']);
  assert.deepEqual(P.tagsOf(props('Etiquetas: cliente, norte sul #comentário')), ['cliente', 'norte', 'sul']);
  assert.deepEqual(P.tagsOf(props('tag: unica', 'etiqueta: outra')), ['unica', 'outra']);
  assert.deepEqual(P.tagsOf(props('tags:', '  - a', '  - b')), ['a', 'b']);
  assert.deepEqual(P.tagsOf(props('estado: ativo')), []);
  assert.deepEqual(P.tagsOf(null), []);
});

test('o frontmatter não conta para as etiquetas do texto, as tarefas e as menções', () => {
  const text = fm('estado: ativo #nao-conta', 'tags: [das-props]', 'lista:', '  - [ ] não é tarefa', 'ref: Outra Nota') + '\nTexto com #do-texto.\n\n- [ ] tarefa a sério\n';
  // etiquetas: as de "tags:" e as do texto; um # dentro das propriedades é um comentário
  assert.deepEqual(tags.extractTags(text), ['das-props', 'do-texto']);
  assert.deepEqual(tarefas.parseTasks(text).map((t) => [t.line, t.text]), [[11, 'tarefa a sério']]);
  assert.equal(tarefas.setDone(text, { line: 5, text: 'não é tarefa', done: true }), null);
  assert.equal(tags.stripCode(text).includes('Outra Nota'), false);
  // uma menção só conta no texto: o nome da nota escrito numa propriedade não é ligado
  const mention = fm('ref: Outra Nota') + '\nVer a Outra Nota.\n';
  assert.deepEqual(mencoes.mentionRanges(mention, 'Outra Nota').map(([a, b]) => mention.slice(0, a).split('\n').length), [5]);
  assert.deepEqual(mencoes.linkMentions(mention, 'Outra Nota', 'Outra Nota'), { text: fm('ref: Outra Nota') + '\nVer a [[Outra Nota]].\n', count: 1 });
});

test('mostrar: datas por extenso, sim/não e listas, na língua (na nota as datas ficam AAAA-MM-DD)', () => {
  assert.equal(P.display('2026-01-05', PT), '5 jan 2026');
  assert.equal(P.display('2026-09-05', PT), '5 set 2026');
  assert.equal(P.display(true, PT), 'Sim');
  assert.equal(P.display(false, PT), 'Não');
  assert.equal(P.display(null, PT), '');
  assert.equal(P.display(12.5, PT), '12.5');
  assert.equal(P.display(['a', null, '2026-12-31', 3], PT), 'a, 31 dez 2026, 3');
  assert.equal(P.display('2026-01-05'), 'Jan 5, 2026');
  assert.equal(P.display(true), 'Yes');
  assert.equal(P.display(['a', '2026-12-31', false]), 'a, Dec 31, 2026, No');
  assert.deepEqual(['x', 3, true, '2026-01-05', '2026-13-01', null, '', []].map(P.typeOf), ['text', 'number', 'boolean', 'date', 'text', 'empty', 'empty', 'list']);
});

test('pesquisa chave:valor: texto dentro do valor, datas pelo início, números e sim/não iguais', () => {
  assert.equal(P.matchText('Em Curso', 'curso'), true);
  assert.equal(P.matchText('Ação', 'acao'), true);
  assert.equal(P.matchText('ativo', 'fechado'), false);
  assert.equal(P.matchText('2026-01-15', '2026-01'), true);
  assert.equal(P.matchText('2026-01-15', '01-15'), false);
  assert.equal(P.matchText(1200, '1200'), true);
  assert.equal(P.matchText(1200, '12'), false);
  assert.equal(P.matchText(1200, '1200.0'), true);
  assert.equal(P.matchText(true, 'sim'), true);
  assert.equal(P.matchText(true, 'true'), true);
  assert.equal(P.matchText(false, 'não'), true);
  assert.equal(P.matchText(false, 'sim'), false);
  assert.equal(P.matchText(['norte', 'Sul'], 'sul'), true);
  assert.equal(P.matchText(['norte'], 'sul'), false);
  // sem texto: basta estar preenchida
  assert.equal(P.matchText('x', ''), true);
  assert.equal(P.matchText(false, ''), true);
  assert.equal(P.matchText(null, ''), false);
  assert.equal(P.matchText(undefined, 'x'), false);
  assert.equal(P.matchText([], ''), false);
});

test('mudar um valor altera só essa linha (o resto da nota fica byte a byte)', () => {
  const text = '---\n# comentário\nestado:   ativo   # em curso\ncliente: "Silva"\nfeito: false\ntags: [a, b]\npessoas:\n    - Ana\n    - Rui\nvazio:\n---\n\n# Título\r\ncorpo\n';
  const set = (ref, value) => P.apply(text, P.setValue(text, typeof ref === 'string' ? { key: ref } : ref, value));
  assert.equal(set('estado', 'fechado'), text.replace('estado:   ativo   # em curso', 'estado:   fechado   # em curso'));
  // o que estava entre aspas continua entre aspas; o que precisa de aspas ganha-as
  assert.equal(set('cliente', 'Costa "e" Filhos'), text.replace('"Silva"', '"Costa \\"e\\" Filhos"'));
  assert.equal(set('estado', 'a: b'), text.replace('estado:   ativo', 'estado:   "a: b"'));
  assert.equal(set('estado', '[x]'), text.replace('estado:   ativo', 'estado:   "[x]"'));
  assert.equal(set('estado', '  2026-01-15  '), text.replace('estado:   ativo', 'estado:   2026-01-15'));
  assert.equal(set('estado', ''), text.replace('estado:   ativo', 'estado:   '));
  assert.equal(set('feito', true), text.replace('feito: false', 'feito: true'));
  assert.equal(set('vazio', 'agora não'), text.replace('vazio:', 'vazio: agora não'));
  // listas: numa linha ficam numa linha; com um item por linha ficam assim, com o mesmo recuo
  assert.equal(set('tags', ['a', 'c, d', ' ', 'e']), text.replace('[a, b]', '[a, "c, d", e]'));
  assert.equal(set('pessoas', ['Eva']), text.replace('    - Ana\n    - Rui', '    - Eva'));
  assert.equal(set('pessoas', ['Ana', 'Rui', 'Eva: a nova']), text.replace('    - Rui', '    - Rui\n    - "Eva: a nova"'));
  assert.equal(set('pessoas', []), text.replace('pessoas:\n    - Ana\n    - Rui', 'pessoas:'));
  assert.equal(set('vazio', ['x', 'y']), text.replace('vazio:', 'vazio: [x, y]'));
  // o que se escreve volta a ler-se igual
  assert.equal(P.parse(set('estado', 'a: b # c')).props.estado, 'a: b # c');
  assert.deepEqual(P.parse(set('tags', ['x, y', 'true', '[z]'])).props.tags, ['x, y', true, '[z]']);
  // uma chave que não existe: nada a fazer
  assert.equal(P.setValue(text, { key: 'não há' }, 'x'), null);
  assert.equal(P.setValue('sem propriedades', { key: 'estado' }, 'x'), null);
  // chaves repetidas: a n-ésima
  const twice = '---\na: 1\na: 2\n---\n';
  assert.equal(P.apply(twice, P.setValue(twice, { key: 'a', nth: 1 }, '3')), '---\na: 1\na: 3\n---\n');
});

test('juntar e tirar propriedades', () => {
  const text = '---\nestado: ativo\n# fim\n---\n\ncorpo\n';
  assert.equal(P.apply(text, P.add(text, 'cliente', 'Silva: o novo')), '---\nestado: ativo\n# fim\ncliente: "Silva: o novo"\n---\n\ncorpo\n');
  assert.equal(P.apply(text, P.add(text, ' data de entrega ', '2026-05-01')), '---\nestado: ativo\n# fim\ndata de entrega: 2026-05-01\n---\n\ncorpo\n');
  assert.equal(P.apply(text, P.add(text, 'tags', ['a', 'b'])), '---\nestado: ativo\n# fim\ntags: [a, b]\n---\n\ncorpo\n');
  assert.equal(P.apply(text, P.add(text, 'feito', true)), '---\nestado: ativo\n# fim\nfeito: true\n---\n\ncorpo\n');
  assert.equal(P.apply(text, P.add(text, 'vazia')), '---\nestado: ativo\n# fim\nvazia:\n---\n\ncorpo\n');
  // numa nota sem propriedades, cria o bloco no topo (com uma linha em branco antes do texto)
  assert.equal(P.apply('# Título\n', P.add('# Título\n', 'estado', 'ativo')), '---\nestado: ativo\n---\n\n# Título\n');
  assert.equal(P.apply('', P.add('', 'estado', 'ativo')), '---\nestado: ativo\n---\n');
  assert.equal(P.apply('\ncorpo', P.add('\ncorpo', 'a', '1')), '---\na: 1\n---\n\ncorpo');
  // nomes que não servem
  for (const bad of ['', '  ', 'a:b', 'a.b', '- a', '#a', 'a'.repeat(61), '[a]']) assert.equal(P.add(text, bad, 'x'), null, bad);
  assert.equal(P.validKey('Data de entrega'), true);
  assert.equal(P.validKey('nº_1-a'), true);

  const three = '---\na: 1\nlista:\n  - x\n  - y\nb: 2\n---\ncorpo\n';
  assert.equal(P.apply(three, P.remove(three, { key: 'lista' })), '---\na: 1\nb: 2\n---\ncorpo\n');
  assert.equal(P.apply(three, P.remove(three, { key: 'b' })), '---\na: 1\nlista:\n  - x\n  - y\n---\ncorpo\n');
  assert.equal(P.remove(three, { key: 'c' }), null);
  // a última: sai o bloco inteiro
  assert.equal(P.apply('---\na: 1\n---\ncorpo\n', P.remove('---\na: 1\n---\ncorpo\n', { key: 'a' })), 'corpo\n');
});
