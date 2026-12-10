'use strict';
// Os comandos de inserção (public/js/inserir.js): a lista, a pesquisa, quando é que o «/» abre o menu e como
// fica o texto depois de inserir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const INS = require('../../public/js/inserir.js');
// Os comandos em português (no node a língua por omissão é o inglês: ver o teste em inglês, no fim)
const I = { ...INS, ...INS.paraLingua('pt-PT') };
const EN = { ...INS, ...INS.paraLingua('en') };
const P = require('../../public/js/propriedades.js');
const T = require('../../public/js/tarefas.js');
const V = require('../../public/js/vistas.js');

const ids = (q, onde) => I.procurar(q, onde).map((c) => c.id);
// O texto com «|» no sítio do cursor: escrever «/…» ali abre o menu?
const abre = (marcado) => { const pos = marcado.indexOf('|'); return I.contexto(marcado.replace('|', ''), pos); };
// Insere um comando no sítio do «|» (ou no lugar do «/pesquisa» que lá estiver) e devolve o texto, com «|» no cursor
function inserir(marcado, id, extra = {}, cmds = I) {
  const pos = marcado.indexOf('|');
  let texto = marcado.replace('|', '');
  let de = pos;
  const c = I.contexto(texto, pos);
  if (c) { texto = texto.slice(0, c.de) + texto.slice(c.ate); de = c.de; }
  const ins = cmds.inserir(cmds.comando(id), { agora: new Date(2026, 11, 8, 9, 5), ...extra });
  const r = I.aplicar(texto, de, de, ins);
  const novo = texto.slice(0, r.from) + r.insert + texto.slice(r.to);
  return r.anchor === r.head ? novo.slice(0, r.head) + '|' + novo.slice(r.head) : novo.slice(0, r.anchor) + '[' + novo.slice(r.anchor, r.head) + ']' + novo.slice(r.head);
}

test('lista: ids únicos, e cada comando com nome, sinónimos, ícone que existe e sítios conhecidos', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../public/index.html'), 'utf8');
  assert.equal(new Set(I.COMANDOS.map((c) => c.id)).size, I.COMANDOS.length, 'ids repetidos');
  assert.equal(new Set(I.COMANDOS.map((c) => c.nome)).size, I.COMANDOS.length, 'nomes repetidos');
  for (const c of I.COMANDOS) {
    assert.match(c.id, /^[a-z0-9-]+$/, `id ${c.id}`);
    assert.ok(c.nome.trim(), `${c.id} sem nome`);
    assert.ok(Array.isArray(c.chaves) && c.chaves.length, `${c.id} sem sinónimos`);
    assert.ok(html.includes(`<symbol id="${c.icon}"`), `${c.id}: o ícone ${c.icon} não existe em index.html`);
    assert.ok(c.onde.length && c.onde.every((o) => I.ONDE.includes(o)), `${c.id}: sítio desconhecido`);
    assert.ok(c.onde.includes('menu'), `${c.id} tem de estar no menu /`);
    const ins = I.inserir(c, { opcao: undefined, selecao: '', agora: new Date(2026, 11, 8, 9, 5) });
    assert.ok(['linha', 'bloco', 'texto', 'propriedades', 'ficheiro'].includes(ins.tipo), `${c.id}: tipo ${ins.tipo}`);
    if (ins.tipo === 'bloco') assert.ok(ins.texto.endsWith('\n'), `${c.id}: um bloco acaba numa linha nova`);
  }
  assert.equal(I.comando('tabela').nome, 'Tabela');
  assert.equal(I.comando('nao-existe'), null);
  // as entradas pedidas para o menu
  assert.deepEqual(I.comandos('menu').map((c) => c.id), ['titulo-1', 'titulo-2', 'titulo-3', 'lista', 'lista-numerada', 'tarefa', 'tarefa-data',
    'citacao', 'callout', 'codigo', 'tabela', 'formula', 'mermaid', 'linha', 'imagem', 'ligacao', 'ligacao-nota', 'nota-embutida', 'data', 'hora', 'propriedades', 'vista', 'vista-tarefas', 'vista-lista']);
  // no submenu Inserir do ⋯ não entram as marcas de linha (títulos, listas, citação): essas são da barra de formatação
  assert.ok(!I.comandos('inserir').some((c) => /^(titulo|lista|citacao|tarefa$)/.test(c.id)));
  assert.ok(I.comandos('inserir').some((c) => c.id === 'tarefa-data'));
  // os níveis do botão «Título» da barra: os mesmos comandos, que trocam a marca da linha
  assert.deepEqual(I.comandos('titulos').map((c) => c.id), ['titulo-1', 'titulo-2', 'titulo-3']);
  assert.deepEqual(I.comandos('titulos').map((c) => I.inserir(c)), [1, 2, 3].map((n) => ({ tipo: 'linha', prefixo: '#'.repeat(n) + ' ' })));
});

test('pesquisa: sem acentos nem maiúsculas, pelo nome e pelos sinónimos', () => {
  assert.equal(ids('tab')[0], 'tabela');
  assert.equal(ids('TAB')[0], 'tabela');
  assert.equal(ids('titulo')[0], 'titulo-1');
  assert.deepEqual(ids('titulo 2'), ['titulo-2']);
  assert.deepEqual(ids('h3'), ['titulo-3']);
  assert.equal(ids('formula')[0], 'formula');
  assert.equal(ids('citacao')[0], 'citacao');
  assert.equal(ids('codigo')[0], 'codigo');
  assert.equal(ids('ligacao')[0], 'ligacao');
  assert.equal(ids('checkbox')[0], 'tarefa');
  assert.equal(ids('hoje')[0], 'data');
  assert.equal(ids('agora')[0], 'hora');
  assert.equal(ids('frontmatter')[0], 'propriedades');
  assert.equal(ids('dataview')[0], 'vista');
  assert.equal(ids('fluxograma')[0], 'mermaid');
  assert.equal(ids('separador')[0], 'linha');
  assert.equal(ids('pdf')[0], 'imagem');
  assert.equal(ids('embutir')[0], 'nota-embutida');
  // o nome vale mais do que um sinónimo: «tarefa» antes de «Tarefa com data» só pela ordem, «lista» antes da numerada
  assert.deepEqual(ids('tarefa').slice(0, 2), ['tarefa', 'tarefa-data']);
  assert.deepEqual(ids('lista').slice(0, 2), ['lista', 'lista-numerada']);
  assert.deepEqual(ids('xyzzy'), []);
  // sem texto: todos, pela ordem da lista; e só os do sítio pedido
  assert.deepEqual(ids(''), I.COMANDOS.map((c) => c.id));
  assert.deepEqual(ids('', 'inserir'), I.comandos('inserir').map((c) => c.id));
  assert.deepEqual(ids('titulo', 'inserir'), []);
});

test('o / abre o menu no início da linha e depois de um espaço', () => {
  assert.deepEqual(abre('/|'), { de: 0, ate: 1, pesquisa: '' });
  assert.deepEqual(abre('texto /|'), { de: 6, ate: 7, pesquisa: '' });
  assert.deepEqual(abre('texto /tab|'), { de: 6, ate: 10, pesquisa: 'tab' });
  assert.deepEqual(abre('uma linha\n/tít|\noutra'), { de: 10, ate: 14, pesquisa: 'tít' });
  assert.deepEqual(abre('- /|'), { de: 2, ate: 3, pesquisa: '' });
  assert.deepEqual(abre('- [ ] /dat|'), { de: 6, ate: 10, pesquisa: 'dat' });
  assert.deepEqual(abre('> /|'), { de: 2, ate: 3, pesquisa: '' });
  assert.deepEqual(abre('  /|'), { de: 2, ate: 3, pesquisa: '' });
  assert.deepEqual(abre('\t/|'), { de: 1, ate: 2, pesquisa: '' });
  // a pesquisa pode ter espaços simples, números e alguns sinais («titulo 2», «c++», uma data)
  assert.equal(abre('/titulo 2|').pesquisa, 'titulo 2');
  assert.equal(abre('/c++|').pesquisa, 'c++');
  assert.equal(abre('/2026-12-25|').pesquisa, '2026-12-25');
  // a seguir a uma fórmula, a código ou a uma ligação já fechados
  assert.ok(abre('custa $5$ /|'));
  assert.ok(abre('`código` /|'));
  assert.ok(abre('[texto](https://example.com) /|'));
  assert.ok(abre('[[Nota]] /|'));
  // com texto a seguir na linha, desde que haja um espaço
  assert.ok(abre('antes /| depois'));
  // na primeira posição de uma nota, com uma linha por baixo
  assert.deepEqual(abre('/|\ndepois'), { de: 0, ate: 1, pesquisa: '' });
});

test('o / não abre a meio de uma palavra', () => {
  assert.equal(abre('e/|'), null);
  assert.equal(abre('e/ou|'), null);
  assert.equal(abre('km/h|'), null);
  assert.equal(abre('1/2|'), null);
  assert.equal(abre('(/|'), null);
  // nem colado ao início de uma palavra que já lá estava
  assert.equal(abre('/|palavra'), null);
  assert.equal(abre('texto /|palavra'), null);
  // um caminho: o segundo «/» já não é o de um comando
  assert.equal(abre('/home/|'), null);
  assert.equal(abre('ver /tmp/ficheiro|'), null);
  // «/ » (barra e espaço), dois espaços seguidos, pontuação ou texto a mais fecham
  assert.equal(abre('isto / |'), null);
  assert.equal(abre('/tab  |'), null);
  assert.equal(abre('/tab,|'), null);
  assert.equal(abre('/' + 'a'.repeat(31) + '|'), null);
  assert.equal(abre('sem barra|'), null);
});

test('o / não abre em URLs nem em ligações', () => {
  assert.equal(abre('https:/|'), null);
  assert.equal(abre('https://|'), null);
  assert.equal(abre('https://example.com/|'), null);
  assert.equal(abre('ver https://example.com/caminho|'), null);
  assert.equal(abre('<https://example.com/|>'), null);
  // no texto e no endereço de uma ligação, fechada ou ainda a ser escrita
  assert.equal(abre('[texto /|](https://example.com)'), null);
  assert.equal(abre('[texto /|'), null);
  assert.equal(abre('[texto]( /|'), null);
  assert.equal(abre('[texto](/|'), null);
  assert.equal(abre('![imagem]( /|)'), null);
  // ligações entre notas e notas embutidas
  assert.equal(abre('[[Pasta /|]]'), null);
  assert.equal(abre('[[Pasta /|'), null);
  assert.equal(abre('![[Pasta /|'), null);
});

test('o / não abre em código', () => {
  // em linha
  assert.equal(abre('`ls /|`'), null);
  assert.equal(abre('`ls /|'), null);
  assert.equal(abre('usa ``a ` /|`` aqui'), null);
  // em blocos (``` e ~~~), abertos ou fechados, com ou sem linguagem
  assert.equal(abre('```\n/|\n```'), null);
  assert.equal(abre('```js\nconst a = 1; /|'), null);
  assert.equal(abre('~~~\n/|\n~~~'), null);
  assert.equal(abre('```\ncódigo\n\n /tab|\n```\n'), null);
  assert.equal(abre('```vista\nde: pasta "Clientes" /|\n```'), null);
  assert.equal(abre('``` /|'), null);
  // depois de o bloco fechar volta a abrir
  assert.ok(abre('```\ncódigo\n```\n/|'));
  assert.ok(abre('```\ncódigo\n```\n\ntexto /|'));
});

test('o / não abre em fórmulas, comentários nem propriedades', () => {
  assert.equal(abre('$a /|$'), null);
  assert.equal(abre('$$a /|$$'), null);
  assert.equal(abre('$$\na /|\n$$'), null);
  assert.equal(abre('$$\n\\frac{a}{b} /|'), null);
  assert.ok(abre('$$\na\n$$\n/|'));
  // uma fórmula em linha ainda a ser escrita
  assert.equal(abre('$a /|'), null);
  assert.equal(abre('soma $\\alpha + /|'), null);
  // um cifrão solto ou um preço não são uma fórmula
  assert.ok(abre('custa 5$ /|'));
  assert.ok(abre('custa $5 /|'));
  assert.ok(abre('custa $ /|'));
  assert.equal(abre('<!--\n/|\n-->'), null);
  // as propriedades do topo da nota, fechadas ou ainda a ser escritas
  assert.equal(abre('---\nestado: ativo\ncaminho: /|\n---\n'), null);
  assert.equal(abre('---\nestado: ativo\ncaminho: /|'), null);
  assert.ok(abre('---\nestado: ativo\n---\n\n/|'));
  // uma nota que começa por uma linha horizontal continua a ser só isso
  assert.ok(abre('---\n\nTexto normal\n/|'));
});

test('contextoLinha e dentroDeBloco: o editor usa as duas partes em separado', () => {
  assert.deepEqual(I.contextoLinha('texto /tab', 10), { de: 6, pesquisa: 'tab' });
  assert.equal(I.contextoLinha('e/ou', 2), null);
  assert.equal(I.dentroDeBloco('```\nlinha'), true);
  assert.equal(I.dentroDeBloco('```\nlinha\n```\ndepois'), false);
  assert.equal(I.dentroDeBloco(''), false);
});

test('marcas de linha: título, lista, tarefa e citação trocam a marca da linha do cursor', () => {
  assert.equal(inserir('/|', 'titulo-1'), '# |');
  assert.equal(inserir('/tit|', 'titulo-2'), '## |');
  assert.equal(inserir('antes\n/|\ndepois', 'titulo-3'), 'antes\n### |\ndepois');
  assert.equal(inserir('/|', 'lista'), '- |');
  assert.equal(inserir('/|', 'lista-numerada'), '1. |');
  assert.equal(inserir('/|', 'tarefa'), '- [ ] |');
  assert.equal(inserir('/|', 'citacao'), '> |');
  // depois de texto: a linha passa a ser desse tipo, sem o espaço que ficava no fim
  assert.equal(inserir('Compras /tit|', 'titulo-1'), '# Compras|');
  assert.equal(inserir('leite /lis|', 'lista'), '- leite|');
  // a marca que a linha já tinha é trocada (não ficam duas)
  assert.equal(inserir('- /|', 'tarefa'), '- [ ] |');
  assert.equal(inserir('- pão /|', 'tarefa'), '- [ ] pão|');
  assert.equal(inserir('- [ ] pão /|', 'lista'), '- pão|');
  assert.equal(inserir('## Título /|', 'titulo-1'), '# Título|');
  assert.equal(inserir('1. passo /|', 'lista'), '- passo|');
  // o recuo e as citações ficam; uma citação mantém a marca que lá estava
  assert.equal(inserir('  - sub /|', 'tarefa'), '  - [ ] sub|');
  assert.equal(inserir('> texto /|', 'lista'), '> - texto|');
  assert.equal(inserir('- item /|', 'citacao'), '> - item|');
  // com texto a seguir ao cursor, o cursor fica onde estava
  assert.equal(inserir('um /| dois', 'titulo-2'), '## um | dois');
  assert.equal(I.comPrefixo('', '', '# ').texto, '# ');
});

test('tarefa com data: a data fica no fim da linha e conta como data da tarefa', () => {
  assert.equal(inserir('/|', 'tarefa-data', { opcao: '2026-12-25' }), '- [ ] | 📅 2026-12-25');
  assert.equal(inserir('Pagar a renda /|', 'tarefa-data', { opcao: '2026-12-25' }), '- [ ] Pagar a renda| 📅 2026-12-25');
  // sem data escolhida (ou com uma que não existe), a de hoje
  assert.equal(inserir('/|', 'tarefa-data'), '- [ ] | 📅 2026-12-08');
  assert.equal(inserir('/|', 'tarefa-data', { opcao: '2026-02-30' }), '- [ ] | 📅 2026-12-08');
  assert.deepEqual(T.parseTasks('- [ ] Pagar a renda 📅 2026-12-25'), [{ line: 1, done: false, text: 'Pagar a renda 📅 2026-12-25', due: '2026-12-25', tags: [] }]);
});

test('blocos: numa linha só deles, com uma linha em branco antes', () => {
  const tabela = '| [Coluna 1] | Coluna 2 | Coluna 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n';
  assert.equal(inserir('/|', 'tabela'), tabela);
  assert.equal(inserir('texto\n\n/tab|', 'tabela'), 'texto\n\n' + tabela);
  // logo por baixo de um parágrafo: entra a linha em branco que faltava
  assert.equal(inserir('texto\n/|', 'tabela'), 'texto\n\n' + tabela);
  // depois de texto na mesma linha: o bloco vai para baixo (sem o espaço do fim)
  assert.equal(inserir('texto /|', 'tabela'), 'texto\n\n' + tabela);
  // o que vinha a seguir fica por baixo, separado
  assert.equal(inserir('antes /| depois', 'linha'), 'antes\n\n---\n|\ndepois');
  assert.equal(inserir('/|\ndepois', 'linha'), '---\n|\ndepois');
  // se a linha seguinte já está em branco, não se junta outra
  assert.equal(inserir('/|\n\ndepois', 'linha'), '---\n|\ndepois');
  assert.equal(inserir('texto\n\n/|\n', 'linha'), 'texto\n\n---\n|');
  // numa linha só com a marca de uma lista, o bloco fica no lugar dela
  assert.equal(inserir('- /|', 'linha'), '---\n|');
  // tabela 3×3: três colunas e três linhas (o cabeçalho e duas)
  const linhas = inserir('/|', 'tabela').replace(/[[\]]/g, '').trim().split('\n');
  assert.equal(linhas.length, 4);
  assert.ok(linhas.filter((l, i) => i !== 1).every((l) => l.split('|').length - 2 === 3));
});

test('bloco de código (com a linguagem escolhida), fórmula e diagrama', () => {
  assert.equal(inserir('/|', 'codigo'), '```\n|\n```\n');
  assert.equal(inserir('/|', 'codigo', { opcao: 'javascript' }), '```javascript\n|\n```\n');
  assert.equal(inserir('/|', 'codigo', { opcao: 'c++' }), '```c++\n|\n```\n');
  // o que não serve de linguagem não entra
  assert.equal(inserir('/|', 'codigo', { opcao: 'a b`' }), '```\n|\n```\n');
  assert.equal(inserir('/|', 'formula'), '$$\n[E = mc^2]\n$$\n');
  assert.equal(inserir('/|', 'mermaid'), '```mermaid\n[flowchart TD\n  A[Início] --> B[Fim]]\n```\n');
});

test('texto no sítio do cursor: ligações, nota embutida, data e hora', () => {
  assert.equal(inserir('ver /|', 'ligacao-nota'), 'ver [[|]]');
  assert.equal(I.inserir(I.comando('ligacao-nota')).sugerir, true);
  assert.equal(inserir('/|', 'nota-embutida'), '![[|]]');
  assert.equal(I.inserir(I.comando('nota-embutida')).sugerir, true);
  assert.equal(inserir('ver /|', 'ligacao'), 'ver [texto]([https://])');
  assert.equal(inserir('em /|', 'data'), 'em 2026-12-08|');
  assert.equal(inserir('às /|', 'hora'), 'às 09:05|');
  assert.equal(inserir('às /| em ponto', 'hora'), 'às 09:05| em ponto');
});

test('com texto selecionado (fora do menu /): os comandos que o usam ficam com ele', () => {
  const com = (id, selecao) => I.inserir(I.comando(id), { selecao });
  assert.deepEqual(com('codigo', 'a = 1'), { tipo: 'bloco', texto: '```\na = 1\n```\n', sel: [4, 9], substitui: true });
  assert.equal(com('formula', 'x^2').texto, '$$\nx^2\n$$\n');
  assert.equal(com('ligacao', 'Folha').texto, '[Folha](https://)');
  assert.equal(com('ligacao', 'Folha').substitui, true);
  assert.equal(com('ligacao', 'duas\nlinhas').substitui, false);
  assert.deepEqual(com('ligacao-nota', 'Outra nota'), { tipo: 'texto', texto: '[[Outra nota]]', substitui: true });
  // os que não o usam não o substituem
  assert.ok(!com('tabela', 'texto').substitui);
  const r = I.aplicar('um dois', 3, 7, com('ligacao', 'dois'));
  assert.equal('um dois'.slice(0, r.from) + r.insert + 'um dois'.slice(r.to), 'um [dois](https://)');
});

test('propriedades: um bloco pronto no topo, ou vai para o que a nota já tiver', () => {
  // sem outras notas com propriedades na pasta: um exemplo, com o cursor no valor da primeira
  const novo = inserir('# Nota\n\ntexto /|', 'propriedades');
  assert.equal(novo, '---\nestado: |\ndata: 2026-12-08\ntags: []\n---\n\n# Nota\n\ntexto ');
  const fm = P.parse(novo.replace('|', ''));
  assert.equal(fm.has, true);
  assert.deepEqual(fm.props, { estado: null, data: '2026-12-08', tags: [] });
  assert.deepEqual(fm.errors, []);
  assert.equal(inserir('/|', 'propriedades'), '---\nestado: |\ndata: 2026-12-08\ntags: []\n---\n');
  // já há uma linha em branco a seguir: não se junta outra
  assert.equal(inserir('/|\n\n# Nota', 'propriedades'), '---\nestado: |\ndata: 2026-12-08\ntags: []\n---\n\n\n# Nota');
  // com as chaves das outras notas da pasta: essas, por preencher, e o cursor na primeira
  const comChaves = inserir('texto /prop|', 'propriedades', { chaves: ['cliente', 'estado', 'data de fim'] });
  assert.equal(comChaves, '---\ncliente: |\nestado: \ndata de fim: \n---\n\ntexto ');
  assert.deepEqual(Object.keys(P.parse(comChaves.replace('|', '')).props), ['cliente', 'estado', 'data de fim']);
  // a nota já tem bloco: nada muda no texto, e o cursor vai para o fim da última propriedade
  const nota = '---\nestado: ativo\ntags:\n  - a\n  - b\n---\n\n# Nota\n\n';
  assert.equal(inserir(nota + '/|', 'propriedades', { chaves: ['cliente'] }), '---\nestado: ativo\ntags:\n  - a\n  - b|\n---\n\n# Nota\n\n');
  assert.equal(inserir('---\nestado: ativo\n---\ntexto /prop|', 'propriedades'), '---\nestado: ativo|\n---\ntexto ');
});

test('chaves mais comuns das notas de uma pasta', () => {
  const notas = [{ cliente: 'A', estado: 'ativo' }, { Estado: 'fechado', cliente: 'B', valor: 3 }, { estado: 'ativo', cliente: 'C' }, {}, null, { rascunho: true }];
  // das mais usadas para as menos; as empatadas pela ordem em que aparecem; só as que metade das notas com propriedades têm
  assert.deepEqual(I.chavesComuns(notas), ['cliente', 'estado']);
  assert.deepEqual(I.chavesComuns([{ b: 1, a: 2 }, { a: 1, b: 2 }]), ['b', 'a']);
  assert.deepEqual(I.chavesComuns([{ a: 1 }, { a: 1 }, { a: 1, b: 2 }, { b: 3 }]), ['a', 'b']);
  // nenhuma chega a metade: fica a mais usada
  assert.deepEqual(I.chavesComuns([{ a: 1 }, { b: 1 }, { c: 1 }]), ['a']);
  assert.deepEqual(I.chavesComuns([{ a: 1, b: 1, c: 1 }], 2), ['a', 'b']);
  assert.deepEqual(I.chavesComuns([]), []);
  assert.deepEqual(I.chavesComuns([{}, null, undefined]), []);
  assert.deepEqual(I.chavesComuns(undefined), []);
  // uma chave que não se pode escrever numa nota não entra
  assert.deepEqual(I.chavesComuns([{ 'a:b': 1, ok: 2 }]), ['ok']);
});

// As notas de teste das vistas: duas pastas e uma nota na raiz
const dia = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };
const nota = (caminho, props, updated = '2026-12-01') => {
  const at = caminho.lastIndexOf('/');
  return { path: caminho, name: caminho.slice(at + 1), folder: at < 0 ? '' : caminho.slice(0, at), updated: dia(updated), tags: [], props };
};
const NOTAS = [
  nota('Clientes/Alfa', { estado: 'ativo', data: '2026-01-15', valor: 1200 }),
  nota('Clientes/Beta', { estado: 'fechado', data: '2026-03-01' }, '2026-12-05'),
  nota('Clientes/Antigos/Gama', { estado: 'fechado', data: '2025-11-20' }),
  nota('Diário/2026-12-08', {}),
  nota('Raiz', { autor: 'eu' })
];
const TAREFAS = [
  { path: 'Clientes/Alfa', name: 'Alfa', folder: 'Clientes', line: 3, text: 'Ligar ao cliente', done: false, due: '2026-12-10', tags: [] },
  { path: 'Clientes/Beta', name: 'Beta', folder: 'Clientes', line: 5, text: 'Enviar a fatura', done: true, due: null, tags: [] },
  { path: 'Raiz', name: 'Raiz', folder: '', line: 1, text: 'Arrumar', done: false, due: null, tags: [] }
];
// O texto de um bloco vista inserido por um comando, e o resultado de o correr sobre as notas de teste
function vista(id, contexto, cmds = I) {
  const texto = inserir('/|', id, contexto, cmds);
  const m = /^```vista\n([\s\S]*)\|\n```\n$/.exec(texto);
  assert.ok(m, `${id}: um bloco vista, com o cursor no fim da consulta`);
  const r = V.parse(m[1]);
  assert.equal(r.error, undefined, r.error && r.error.message);
  return { linhas: m[1].split('\n'), query: r.query, res: V.run(r.query, { notes: NOTAS, tasks: TAREFAS, today: '2026-12-08' }) };
}
// Cada linha comentada traz um exemplo que serve tal como está (tirando o «#»)
function exemplosServem(linhas) {
  for (const l of linhas.filter((x) => x.startsWith('#'))) {
    const ex = /Ex\.: (.+)$/.exec(l);
    if (ex) assert.equal(V.parse(ex[1]).error, undefined, `o exemplo «${ex[1]}» não é uma consulta válida`);
  }
}

test('vista: funciona logo, sobre a pasta da nota, com as chaves usadas nela e uma linha comentada por instrução', () => {
  const v = vista('vista', { pasta: 'Clientes', colunas: ['estado', 'data', 'valor'] });
  assert.deepEqual(v.linhas.filter((l) => !l.startsWith('#')), ['de: pasta "Clientes"', 'ordenar: data desc', 'colunas: nome, estado, data, valor', 'tipo: tabela']);
  // uma linha comentada para cada instrução, com um exemplo
  for (const instrucao of ['de', 'onde', 'ordenar', 'colunas', 'tipo']) {
    assert.ok(v.linhas.some((l) => l.startsWith(`# ${instrucao}: `) && l.includes('Ex.: ' + instrucao + ':')), `falta o comentário de «${instrucao}:»`);
  }
  exemplosServem(v.linhas);
  // o resultado: as notas da pasta (com as subpastas), da data mais recente para a mais antiga
  assert.equal(v.res.type, 'tabela');
  assert.deepEqual(v.res.columns.map((c) => c.label), ['Nome', 'Estado', 'Data', 'Valor']);
  assert.deepEqual(v.res.rows.map((r) => r.note.name), ['Beta', 'Alfa', 'Gama']);
  assert.deepEqual(v.res.rows[1].cells, ['Alfa', 'ativo', '2026-01-15', 1200]);
  // no máximo quatro propriedades nas colunas; sem «data», ordena pelas alteradas há menos tempo
  const muitas = vista('vista', { pasta: 'Clientes', colunas: ['a', 'b', 'c', 'd', 'e'] });
  assert.ok(muitas.linhas.includes('colunas: nome, a, b, c, d'));
  assert.ok(muitas.linhas.includes('ordenar: alterada desc'));
  assert.deepEqual(muitas.res.rows.map((r) => r.note.name), ['Beta', 'Alfa', 'Gama']);
  // a «data» conta mesmo que não caiba nas colunas
  assert.ok(vista('vista', { pasta: 'Clientes', colunas: ['a', 'b', 'c', 'd', 'Data'] }).linhas.includes('ordenar: data desc'));
});

test('vista: na raiz mostra todas as notas; sem chaves na pasta, as do exemplo; pastas com aspas', () => {
  const raiz = vista('vista', { pasta: '', colunas: [] });
  assert.deepEqual(raiz.linhas.filter((l) => !l.startsWith('#')), ['ordenar: data desc', 'colunas: nome, estado, data', 'tipo: tabela']);
  assert.equal(raiz.res.rows.length, NOTAS.length);
  assert.equal(raiz.res.rows[0].note.name, 'Beta');
  const sub = vista('vista', { pasta: 'Clientes/Antigos', colunas: ['estado'] });
  assert.ok(sub.linhas.includes('de: pasta "Clientes/Antigos"'));
  assert.deepEqual(sub.res.rows.map((r) => r.note.name), ['Gama']);
  const aspas = vista('vista', { pasta: 'Os "melhores"' });
  assert.ok(aspas.linhas.includes(`de: pasta 'Os "melhores"'`));
  assert.equal(aspas.query.folderLabel, 'Os "melhores"');
});

test('vista de tarefas: só as por fazer, da pasta da nota', () => {
  const v = vista('vista-tarefas', { pasta: 'Clientes' });
  assert.deepEqual(v.linhas.filter((l) => !l.startsWith('#')), ['de: pasta "Clientes"', 'tipo: tarefas', 'tarefas: abertas']);
  exemplosServem(v.linhas.filter((l) => !/Ex\.: (onde|ordenar)/.test(l)));
  assert.equal(V.parse('tipo: tarefas\nonde: data <= hoje + 7\nordenar: data').error, undefined);
  assert.equal(v.res.type, 'tarefas');
  assert.deepEqual(v.res.tasks.map((t) => t.text), ['Ligar ao cliente']);
  // na raiz: as de todas as notas
  assert.deepEqual(vista('vista-tarefas', { pasta: '' }).res.tasks.map((t) => t.text), ['Ligar ao cliente', 'Arrumar']);
});

test('lista de notas: as da pasta da nota, por nome', () => {
  const v = vista('vista-lista', { pasta: 'Clientes' });
  assert.deepEqual(v.linhas.filter((l) => !l.startsWith('#')), ['de: pasta "Clientes"', 'ordenar: nome', 'tipo: lista']);
  exemplosServem(v.linhas);
  assert.equal(v.res.type, 'lista');
  assert.deepEqual(v.res.rows.map((r) => r.note.name), ['Alfa', 'Beta', 'Gama']);
  assert.equal(vista('vista-lista', { pasta: '' }).res.rows.length, NOTAS.length);
});

test('imagem ou ficheiro: não escreve nada (a app abre o seletor)', () => {
  const ins = I.inserir(I.comando('imagem'));
  assert.equal(ins.tipo, 'ficheiro');
  assert.equal(I.aplicar('texto', 5, 5, ins), null);
});

test('segundo passo: as linguagens do bloco de código', () => {
  const cmd = I.comando('codigo');
  const nomes = (q) => I.opcoes(cmd, q).map((o) => o.valor);
  assert.equal(nomes('')[0], '');
  assert.equal(I.opcoes(cmd, '')[0].nome, 'Sem linguagem');
  assert.ok(nomes('').includes('python'));
  assert.deepEqual(nomes('py'), ['python']);
  assert.deepEqual(nomes('JS'), ['javascript', 'json']);
  assert.equal(nomes('c')[0], 'cpp');
  assert.deepEqual(nomes('javascript'), ['javascript']);
  assert.deepEqual(nomes('c#'), ['csharp']);
  // o que não está na lista serve como foi escrito
  assert.deepEqual(I.opcoes(cmd, 'kotlin'), [{ valor: 'kotlin', nome: 'Usar «kotlin»', dica: 'kotlin' }]);
  assert.equal(nomes('sem')[0], '');
  assert.equal(nomes('r').at(-1), 'r');
});

test('segundo passo: as datas da tarefa', () => {
  const cmd = I.comando('tarefa-data');
  const hoje = '2026-12-08'; // uma terça-feira
  const todas = I.opcoes(cmd, '', { hoje });
  assert.deepEqual(todas.map((o) => o.valor), ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', 'escolher']);
  assert.deepEqual(todas.slice(0, 4).map((o) => o.nome), ['Hoje', 'Amanhã', 'Quinta-feira', 'Sexta-feira']);
  assert.equal(todas[0].dica, '8 dez');
  assert.equal(todas.at(-2).nome, 'Daqui a uma semana');
  assert.equal(todas.at(-1).nome, 'Outra data…');
  assert.deepEqual(I.opcoes(cmd, 'ama', { hoje }).map((o) => o.valor), ['2026-12-09']);
  assert.deepEqual(I.opcoes(cmd, 'sabado', { hoje }).map((o) => o.valor), ['2026-12-12']);
  assert.deepEqual(I.opcoes(cmd, 'terça', { hoje }).map((o) => o.valor), ['2026-12-08']);
  assert.deepEqual(I.opcoes(cmd, 'semana', { hoje }).map((o) => o.valor), ['2026-12-15']);
  // uma data escrita por extenso (AAAA-MM-DD) serve tal como está; uma que não existe não
  assert.deepEqual(I.opcoes(cmd, '2027-01-31', { hoje }), [{ valor: '2027-01-31', nome: '31 de janeiro de 2027', dica: '2027-01-31' }]);
  assert.deepEqual(I.opcoes(cmd, '2027-02-31', { hoje }), []);
  // na passagem de ano
  assert.equal(I.opcoes(cmd, 'amanhã', { hoje: '2026-12-31' })[0].valor, '2027-01-01');
  assert.deepEqual(I.opcoes(I.comando('tabela'), ''), []);
});

test('vistas: uma linha começada por # é um comentário', () => {
  assert.equal(V.parse('# só as mais recentes\nordenar: alterada desc\n  # outro\nlimite: 3').error, undefined);
  assert.equal(V.parse('# só comentários').error !== undefined, true);
  // o número da linha de um erro conta com os comentários
  assert.equal(V.parse('# comentário\nnada disto').error.line, 2);
});

test('em inglês: nomes, opções e textos inseridos na língua; a pesquisa aceita as duas', () => {
  const idsEn = (q, onde) => EN.procurar(q, onde).map((c) => c.id);
  assert.equal(EN.comando('tabela').nome, 'Table');
  assert.equal(new Set(EN.COMANDOS.map((c) => c.nome)).size, EN.COMANDOS.length, 'nomes repetidos');
  assert.equal(idsEn('tab')[0], 'tabela');
  assert.deepEqual(idsEn('heading 2'), ['titulo-2']);
  assert.equal(idsEn('quote')[0], 'citacao');
  // os nomes e os sinónimos da outra língua também servem, nas duas
  assert.equal(idsEn('tabela')[0], 'tabela');
  assert.equal(idsEn('citacao')[0], 'citacao');
  assert.equal(ids('heading 2')[0], 'titulo-2');
  assert.equal(ids('quotation')[0], 'citacao');
  // o que se insere
  const agora = new Date(2026, 11, 8, 9, 5);
  assert.equal(EN.inserir(EN.comando('tabela')).texto.split('\n')[0], '| Column 1 | Column 2 | Column 3 |');
  assert.equal(EN.inserir(EN.comando('mermaid')).texto, '```mermaid\nflowchart TD\n  A[Start] --> B[End]\n```\n');
  assert.equal(EN.inserir(EN.comando('ligacao')).texto, '[text](https://)');
  assert.equal(EN.inserir(EN.comando('propriedades'), { agora }).texto, 'status: \ndate: 2026-12-08\ntags: []\n');
  // a vista: a consulta, os comentários e os exemplos em inglês, e tudo serve
  const corpo = /^```vista\n([\s\S]*)\n```\n$/.exec(EN.inserir(EN.comando('vista'), { pasta: 'Clients' }).texto)[1];
  const linhas = corpo.split('\n');
  assert.deepEqual(linhas.filter((l) => !l.startsWith('#')), ['from: folder "Clients"', 'sort: date desc', 'columns: name, status, date', 'type: table']);
  assert.equal(V.parse(corpo).error, undefined);
  for (const instrucao of ['from', 'where', 'sort', 'columns', 'type']) {
    assert.ok(linhas.some((l) => l.startsWith(`# ${instrucao}: `) && l.includes('E.g.: ' + instrucao + ':')), `falta o comentário de «${instrucao}:»`);
  }
  for (const l of linhas.filter((x) => x.startsWith('#'))) {
    const ex = /E\.g\.: (.+)$/.exec(l);
    if (ex) assert.equal(V.parse(ex[1]).error, undefined, `o exemplo «${ex[1]}» não é uma consulta válida`);
  }
  // corre como a mesma vista escrita em português: as mesmas notas, pela mesma ordem, e as colunas em inglês
  // (em inglês a data de exemplo chama-se «date»: estas notas têm «data», por isso ordena pelas alteradas)
  const contexto = { pasta: 'Clientes', colunas: ['estado', 'data', 'valor'] };
  const en = vista('vista', contexto, EN);
  const pt = vista('vista', contexto);
  assert.deepEqual(en.linhas.filter((l) => !l.startsWith('#')), ['from: folder "Clientes"', 'sort: modified desc', 'columns: name, estado, data, valor', 'type: table']);
  assert.deepEqual(en.res.rows.map((r) => r.cells), pt.res.rows.map((r) => r.cells));
  assert.deepEqual(en.res.columns.map((c) => c.label), ['Name', 'Estado', 'Data', 'Valor']);
  assert.ok(vista('vista', { pasta: 'Clientes', colunas: ['a'] }, EN).linhas.includes('sort: modified desc'));
  const tarefas = vista('vista-tarefas', { pasta: 'Clientes' }, EN);
  assert.deepEqual(tarefas.linhas.filter((l) => !l.startsWith('#')), ['from: folder "Clientes"', 'type: tasks', 'tasks: open']);
  assert.deepEqual(tarefas.res.tasks.map((x) => x.text), ['Ligar ao cliente']);
  assert.equal(V.parse('type: tasks\nwhere: due <= today + 7\nsort: due').error, undefined);
  const lst = vista('vista-lista', { pasta: 'Clientes' }, EN);
  assert.deepEqual(lst.linhas.filter((l) => !l.startsWith('#')), ['from: folder "Clientes"', 'sort: name', 'type: list']);
  assert.deepEqual(lst.res.rows.map((r) => r.note.name), ['Alfa', 'Beta', 'Gama']);
  // as dicas do menu são as palavras da consulta na língua
  assert.deepEqual(['vista', 'vista-tarefas', 'vista-lista'].map((id) => EN.comando(id).dica), ['table', 'tasks', 'list']);
  assert.deepEqual(['vista', 'vista-tarefas', 'vista-lista'].map((id) => I.comando(id).dica), ['tabela', 'tarefas', 'lista']);
  // o segundo passo
  const cod = EN.comando('codigo');
  assert.equal(EN.opcoes(cod, '')[0].nome, 'No language');
  assert.equal(EN.opcoes(cod, 'none')[0].valor, '');
  assert.equal(EN.opcoes(cod, 'nenhuma')[0].valor, '');
  assert.deepEqual(EN.opcoes(cod, 'kotlin'), [{ valor: 'kotlin', nome: 'Use "kotlin"', dica: 'kotlin' }]);
  const datas = EN.comando('tarefa-data');
  const hoje = '2026-12-08'; // a Tuesday
  const todas = EN.opcoes(datas, '', { hoje });
  assert.deepEqual(todas.slice(0, 4).map((o) => o.nome), ['Today', 'Tomorrow', 'Thursday', 'Friday']);
  assert.equal(todas[0].dica, 'Dec 8');
  assert.equal(todas.at(-2).nome, 'In a week');
  assert.equal(todas.at(-1).nome, 'Pick a date…');
  assert.deepEqual(EN.opcoes(datas, 'saturday', { hoje }).map((o) => o.valor), ['2026-12-12']);
  // os nomes portugueses também servem em inglês, e os ingleses em português
  assert.deepEqual(EN.opcoes(datas, 'sabado', { hoje }).map((o) => o.valor), ['2026-12-12']);
  assert.deepEqual(EN.opcoes(datas, 'amanha', { hoje }).map((o) => o.valor), ['2026-12-09']);
  assert.deepEqual(I.opcoes(datas, 'tomorrow', { hoje }).map((o) => o.valor), ['2026-12-09']);
  assert.deepEqual(I.opcoes(datas, 'next week', { hoje }).map((o) => o.valor), ['2026-12-15']);
  assert.deepEqual(EN.opcoes(datas, '2027-01-31', { hoje }), [{ valor: '2027-01-31', nome: 'January 31, 2027', dica: '2027-01-31' }]);
});

test('callout: o tipo no segundo passo, pela palavra do Obsidian, pelos sinónimos e nas duas línguas', () => {
  const cmd = I.comando('callout');
  assert.equal(cmd.nome, 'Destaque (callout)');
  assert.equal(I.procurar('callout')[0].id, 'callout');
  assert.equal(I.procurar('destaque')[0].id, 'callout');
  assert.equal(EN.procurar('callout')[0].id, 'callout');
  const tipos = (q, X = I) => X.opcoes(X.comando('callout'), q).map((o) => o.valor);
  assert.deepEqual(tipos(''), ['note', 'tip', 'warning', 'danger', 'success', 'quote']);
  assert.deepEqual(I.opcoes(cmd, '').map((o) => o.nome), ['Nota', 'Dica', 'Aviso', 'Perigo', 'Sucesso', 'Citação']);
  assert.deepEqual(I.opcoes(cmd, 'aviso')[0], { valor: 'warning', nome: 'Aviso', dica: '[!warning]' });
  // pela palavra do Obsidian, por um sinónimo e pelo nome na outra língua
  assert.deepEqual(tipos('warning'), ['warning']);
  assert.deepEqual(tipos('caution'), ['warning']);
  assert.deepEqual(tipos('error'), ['danger']);
  assert.deepEqual(tipos('check'), ['success']);
  assert.deepEqual(tipos('hint'), ['tip']);
  assert.deepEqual(tipos('danger', EN), ['danger']);
  assert.deepEqual(tipos('perigo', EN), ['danger']);
  assert.deepEqual(EN.opcoes(EN.comando('callout'), '').map((o) => o.nome), ['Note', 'Tip', 'Warning', 'Danger', 'Success', 'Quote']);
});

test('callout: insere a citação com [!tipo], com o texto de exemplo selecionado ou o texto que estava selecionado', () => {
  const cmd = I.comando('callout');
  const ins = I.inserir(cmd, { opcao: 'warning' });
  assert.deepEqual(ins, { tipo: 'bloco', texto: '> [!warning]\n> Texto\n', sel: [15, 20], substitui: false });
  assert.equal(ins.texto.slice(...ins.sel), 'Texto');
  // sem tipo (ou um que não existe), uma nota
  assert.equal(I.inserir(cmd, {}).texto, '> [!note]\n> Texto\n');
  assert.equal(I.inserir(cmd, { opcao: '<script>' }).texto, '> [!note]\n> Texto\n');
  // com texto selecionado, cada linha fica dentro do callout e o cursor no fim
  const sel = I.inserir(cmd, { opcao: 'tip', selecao: 'Uma\nDuas' });
  assert.deepEqual(sel, { tipo: 'bloco', texto: '> [!tip]\n> Uma\n> Duas\n', sel: [21, 21], substitui: true });
  assert.equal(EN.inserir(EN.comando('callout'), { opcao: 'success' }).texto, '> [!success]\n> Text\n');
  // o que fica escrito é um callout (js/callouts.js)
  assert.deepEqual(require('../../public/js/callouts.js').parse(ins.texto.split('\n')[0].slice(2)), { type: 'warning', kind: 'warning', title: '', fold: '' });
});
