/* Markton: os comandos de inserção. A lista é uma só e está aqui: o menu «/» do editor, o submenu «Inserir» do ⋯
 * e a barra de formatação (o botão «Inserir» e os níveis do «Título») leem-na.
 *
 * Cada comando: id (único), nome, chaves (sinónimos por que se procura), icon (um símbolo de index.html),
 * dica (o Markdown que escreve, mostrado ao lado do nome), onde (em que sítios aparece: ver ONDE) e inserir
 * (o que insere: um objeto, ou uma função do contexto que o devolve; o contexto está em inserir()). Tipos de inserção:
 *   linha        - a linha do cursor passa a começar por `prefixo` (título, lista, tarefa, citação); `sufixo` fica no fim
 *   bloco        - `texto` numa linha só dele, com uma linha em branco antes; `sel` é o que fica selecionado
 *   texto        - `texto` no sítio do cursor; `sugerir` abre a seguir as sugestões do editor (ex.: [[ )
 *   propriedades - cria o bloco de propriedades no topo da nota com as linhas de `texto` (o cursor fica em
 *                  `cursor`), ou vai para o bloco se a nota já o tiver
 *   ficheiro     - abre o seletor de ficheiros (quem trata dele é a app)
 * `opcoes` diz que o comando tem um segundo passo (a linguagem do código, a data da tarefa): ver opcoes().
 *
 * Está aqui também quando é que escrever «/» abre o menu (contexto) e como fica o texto depois de inserir (aplicar):
 * são funções sobre texto, sem editor, para se poderem testar. Os nomes e os textos inseridos seguem a língua da app
 * (paraLingua dá os de outra língua); a pesquisa aceita as duas. O mesmo ficheiro serve o browser
 * (window.MarktonInserir) e os testes (require). */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = node
    ? factory(require('./propriedades.js'), require('./tarefas.js'), require('./definicoes.js'), require('./i18n.js'), require('./vistas.js'), require('./callouts.js'))
    : factory(root.MarktonPropriedades, root.MarktonTarefas, root.MarktonDefinicoes, root.MarktonI18n, root.MarktonVistas, root.MarktonCallouts);
  if (node) module.exports = api;
  else root.MarktonInserir = api;
})(typeof self !== 'undefined' ? self : this, (P, T, D, I18N, V, C) => {
  'use strict';

  // menu: o menu «/» do editor; inserir: o submenu «Inserir» do ⋯ e o botão «Inserir» da barra de formatação;
  // titulos: a escolha do nível no botão «Título» da barra
  const ONDE = ['menu', 'inserir', 'titulos'];
  const TUDO = ['menu', 'inserir'];
  const MAX_CHAVES = 8; // quantas propriedades entram num bloco criado a partir das outras notas da pasta
  const MAX_COLUNAS = 4; // e quantas viram colunas numa vista (além do nome)

  const pad2 = (n) => String(n).padStart(2, '0');
  const fence = (lang, corpo) => ({ tipo: 'bloco', texto: '```' + lang + '\n' + corpo + '\n```\n', sel: [4 + lang.length, 4 + lang.length + corpo.length] });
  const { dobrar } = D;
  const lista = (s) => String(s).split(',').map((x) => x.trim()).filter(Boolean);
  const maiuscula = (t) => t[0].toUpperCase() + t.slice(1);

  /**
   * As chaves mais comuns de um conjunto de notas, das mais usadas para as menos (as empatadas, pela ordem em
   * que aparecem). `notas`: as propriedades de cada nota ({ chave: valor }). Só as que metade (ou mais) das notas
   * com propriedades têm; se nenhuma chegar a metade, a mais usada.
   */
  function chavesComuns(notas, max = MAX_CHAVES) {
    const conta = new Map();
    let com = 0;
    for (const props of notas || []) {
      const chaves = Object.keys(props || {}).filter((k) => P.validKey(k));
      if (!chaves.length) continue;
      com++;
      for (const k of chaves) {
        const e = conta.get(P.fold(k)) || { nome: k, n: 0, ordem: conta.size };
        e.n++;
        conta.set(P.fold(k), e);
      }
    }
    const todas = [...conta.values()].sort((a, b) => b.n - a.n || a.ordem - b.ordem);
    const comuns = todas.filter((e) => e.n * 2 >= com);
    return (comuns.length ? comuns : todas.slice(0, 1)).slice(0, max).map((e) => e.nome);
  }

  // A consulta das vistas escreve-se na língua da app, com as palavras de vistas.js (`w`: de:/from:, tabela/table…);
  // os comentários e os nomes das propriedades de exemplo vêm das traduções. As duas línguas leem-se sempre
  const dePasta = (pasta, w) => (pasta ? [`${w.de}: ${w.pasta} ${pasta.includes('"') ? `'${pasta}'` : `"${pasta}"`}`] : []);
  const vista = (linhas) => { const corpo = linhas.join('\n'); return { tipo: 'bloco', texto: '```vista\n' + corpo + '\n```\n', sel: [9 + corpo.length, 9 + corpo.length] }; };

  // Os comandos (com o id, o ícone, os sítios e o que inserem) por ordem; os nomes e os sinónimos estão nas
  // traduções (inserir.<id>.nome e inserir.<id>.chaves, com o id em camelCase)
  const ESTRUTURA = [
    { id: 'titulo-1', dica: '#', icon: 'i-heading', onde: ['menu', 'titulos'], inserir: { tipo: 'linha', prefixo: '# ' } },
    { id: 'titulo-2', dica: '##', icon: 'i-heading', onde: ['menu', 'titulos'], inserir: { tipo: 'linha', prefixo: '## ' } },
    { id: 'titulo-3', dica: '###', icon: 'i-heading', onde: ['menu', 'titulos'], inserir: { tipo: 'linha', prefixo: '### ' } },
    { id: 'lista', dica: '-', icon: 'i-list', onde: ['menu'], inserir: { tipo: 'linha', prefixo: '- ' } },
    { id: 'lista-numerada', dica: '1.', icon: 'i-olist', onde: ['menu'], inserir: { tipo: 'linha', prefixo: '1. ' } },
    { id: 'tarefa', dica: '- [ ]', icon: 'i-check', onde: ['menu'], inserir: { tipo: 'linha', prefixo: '- [ ] ' } },
    { id: 'tarefa-data', dica: '📅', icon: 'i-calendar', onde: TUDO, opcoes: 'datas', pede: true,
      inserir: ({ opcao, agora }) => ({ tipo: 'linha', prefixo: '- [ ] ', sufixo: ' 📅 ' + (T.validDate(opcao) ? opcao : T.isoDate(agora)) }) },
    { id: 'citacao', dica: '>', icon: 'i-quote', onde: ['menu'], inserir: { tipo: 'linha', prefixo: '> ' } },
    // Callout do Obsidian (js/callouts.js): o tipo escolhe-se no segundo passo; o texto selecionado vai para dentro
    { id: 'callout', dica: '> [!]', icon: 'i-callout', onde: TUDO, opcoes: 'callouts',
      inserir: ({ opcao, selecao, t }) => {
        const tipo = C.KINDS.includes(opcao) ? opcao : 'note';
        const corpo = selecao || t('inserir.textoCallout');
        const cabeca = `> [!${tipo}]\n> `;
        const texto = cabeca + corpo.split('\n').join('\n> ') + '\n';
        return { tipo: 'bloco', texto, sel: selecao ? [texto.length - 1, texto.length - 1] : [cabeca.length, cabeca.length + corpo.length], substitui: Boolean(selecao) };
      } },
    { id: 'codigo', dica: '```', icon: 'i-code', onde: TUDO, opcoes: 'linguagens',
      inserir: ({ opcao, selecao }) => ({ ...fence(/^[\w+#.-]{1,20}$/.test(opcao || '') ? opcao : '', selecao || ''), substitui: Boolean(selecao) }) },
    { id: 'tabela', dica: '3×3', icon: 'i-table', onde: TUDO,
      inserir: ({ t }) => {
        const [a, b, c] = [1, 2, 3].map((n) => t('inserir.coluna', { n }));
        return { tipo: 'bloco', texto: `| ${a} | ${b} | ${c} |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n`, sel: [2, 2 + a.length] };
      } },
    { id: 'formula', dica: '$$', icon: 'i-sigma', onde: TUDO,
      inserir: ({ selecao }) => { const corpo = selecao || 'E = mc^2'; return { tipo: 'bloco', texto: `$$\n${corpo}\n$$\n`, sel: [3, 3 + corpo.length], substitui: Boolean(selecao) }; } },
    { id: 'mermaid', dica: 'mermaid', icon: 'i-diagram', onde: TUDO,
      inserir: ({ t }) => fence('mermaid', `flowchart TD\n  A[${t('inserir.mermaidInicio')}] --> B[${t('inserir.mermaidFim')}]`) },
    { id: 'linha', dica: '---', icon: 'i-minus', onde: TUDO, inserir: { tipo: 'bloco', texto: '---\n' } },
    { id: 'imagem', icon: 'i-image', onde: TUDO, inserir: { tipo: 'ficheiro' } },
    { id: 'ligacao', dica: '[ ]( )', icon: 'i-link', onde: TUDO,
      inserir: ({ selecao, t }) => {
        const txt = selecao && !selecao.includes('\n') ? selecao : t('inserir.textoLigacao');
        return { tipo: 'texto', texto: `[${txt}](https://)`, sel: [txt.length + 3, txt.length + 11], substitui: txt === selecao };
      } },
    { id: 'ligacao-nota', dica: '[[ ]]', icon: 'i-file', onde: TUDO,
      inserir: ({ selecao }) => (selecao && !selecao.includes('\n')
        ? { tipo: 'texto', texto: `[[${selecao}]]`, substitui: true }
        : { tipo: 'texto', texto: '[[]]', sel: [2, 2], sugerir: true }) },
    { id: 'nota-embutida', dica: '![[ ]]', icon: 'i-embed', onde: TUDO, inserir: { tipo: 'texto', texto: '![[]]', sel: [3, 3], sugerir: true } },
    { id: 'data', icon: 'i-today', onde: TUDO, inserir: ({ agora }) => ({ tipo: 'texto', texto: T.isoDate(agora) }) },
    { id: 'hora', icon: 'i-clock', onde: TUDO, inserir: ({ agora }) => ({ tipo: 'texto', texto: pad2(agora.getHours()) + ':' + pad2(agora.getMinutes()) }) },
    // O bloco de propriedades de uma nota nova: as chaves que as outras notas da pasta já usam, por preencher, ou
    // um exemplo. O cursor fica no valor da primeira
    { id: 'propriedades', dica: '---', icon: 'i-props', onde: TUDO,
      inserir: ({ chaves, agora, t }) => {
        const linhas = chaves.length ? chaves.slice(0, MAX_CHAVES).map((k) => `${k}: `)
          : [`${t('inserir.exemploEstado')}: `, `${t('inserir.exemploData')}: ${T.isoDate(agora)}`, 'tags: []'];
        return { tipo: 'propriedades', texto: linhas.join('\n') + '\n', cursor: linhas[0].length };
      } },
    /* As vistas de exemplo: funcionam logo, sobre a pasta da nota (com as subpastas; na raiz, sobre todas as
     * notas), e trazem uma linha comentada (#) por instrução, com um exemplo, para se mudar a consulta sem ir ver
     * a ajuda. `colunas`: as propriedades mais usadas nessa pasta. As dicas são palavras da consulta. */
    { id: 'vista', dica: (w) => w.tabela, icon: 'i-view', onde: TUDO,
      inserir: ({ pasta, colunas, t, w }) => {
        const cols = colunas.slice(0, MAX_COLUNAS);
        const data = t('inserir.exemploData');
        return vista([
          '# ' + t('inserir.vista.de'),
          ...dePasta(pasta, w),
          '# ' + t('inserir.vista.onde'),
          '# ' + t('inserir.vista.ordenar'),
          // por data, se as notas a tiverem; senão, pelas alteradas há menos tempo
          `${w.ordenar}: ${!colunas.length || colunas.some((k) => P.fold(k) === P.fold(data)) ? data : w.alterada} ${w.desc}`,
          '# ' + t('inserir.vista.colunas'),
          `${w.colunas}: ${[w.nome, ...(cols.length ? cols : [t('inserir.exemploEstado'), data])].join(', ')}`,
          '# ' + t('inserir.vista.tipo'),
          `${w.tipo}: ${w.tabela}`
        ]);
      } },
    { id: 'vista-tarefas', dica: (w) => w.tipoTarefas, icon: 'i-view', onde: TUDO,
      inserir: ({ pasta, t, w }) => vista([
        '# ' + t('inserir.vistaTarefas.de'),
        ...dePasta(pasta, w),
        `${w.tipo}: ${w.tipoTarefas}`,
        '# ' + t('inserir.vistaTarefas.tarefas'),
        `${w.tarefas}: ${w.abertas}`,
        '# ' + t('inserir.vistaTarefas.onde'),
        '# ' + t('inserir.vistaTarefas.ordenar')
      ]) },
    { id: 'vista-lista', dica: (w) => w.lista, icon: 'i-view', onde: TUDO,
      inserir: ({ pasta, t, w }) => vista([
        '# ' + t('inserir.vistaLista.de'),
        ...dePasta(pasta, w),
        '# ' + t('inserir.vistaLista.onde'),
        `${w.ordenar}: ${w.nome}`,
        `${w.tipo}: ${w.lista}`
      ]) }
  ];
  // 'tarefa-data' -> 'tarefaData'
  const camel = (id) => id.replace(/-(\w)/g, (m, c) => c.toUpperCase());
  const textosDe = (t, id) => ({ nome: t(`inserir.${camel(id)}.nome`), chaves: lista(t(`inserir.${camel(id)}.chaves`)) });

  // As linguagens do bloco de código: [valor, nome, sinónimos]; a primeira tem o nome nas traduções
  const LINGUAGENS = [
    ['', null, []],
    ['javascript', 'JavaScript', ['js', 'node']], ['typescript', 'TypeScript', ['ts']], ['python', 'Python', ['py']],
    ['bash', 'Bash', ['sh', 'shell', 'terminal', 'consola', 'console']], ['json', 'JSON', []], ['html', 'HTML', []], ['css', 'CSS', []],
    ['sql', 'SQL', []], ['yaml', 'YAML', ['yml']], ['markdown', 'Markdown', ['md']], ['xml', 'XML', []], ['php', 'PHP', []],
    ['java', 'Java', []], ['csharp', 'C#', ['cs']], ['cpp', 'C++', ['c']], ['go', 'Go', ['golang']], ['rust', 'Rust', ['rs']],
    ['diff', 'Diff', ['patch']]
  ];

  // Os comandos numa língua: os nomes nessa língua; a pesquisa aceita também os nomes e os sinónimos da outra
  function construir(lingua) {
    const tr = I18N.criar(lingua);
    const outra = I18N.criar(I18N.LINGUAS.find((l) => l !== tr.lingua));
    const { t } = tr;
    const w = V.palavras(tr.lingua); // as palavras das vistas nesta língua
    const COMANDOS = ESTRUTURA.map((e) => ({ ...e, dica: typeof e.dica === 'function' ? e.dica(w) : e.dica, ...textosDe(t, e.id) }));
    const POR_ID = new Map(COMANDOS.map((c) => [c.id, c]));
    const comando = (id) => POR_ID.get(id) || null;
    const comandos = (onde) => (onde ? COMANDOS.filter((c) => c.onde.includes(onde)) : COMANDOS);

    /* ---------- Procurar ---------- */

    // Os mesmos pesos da pesquisa das Definições: o nome vale mais do que um sinónimo (e aceita-se a meio de uma palavra)
    const INDICE = COMANDOS.map((c) => {
      const x = textosDe(outra.t, c.id);
      return { c, campos: [[dobrar(c.nome), 100, true], ...[...c.chaves, x.nome, ...x.chaves].map((k) => [dobrar(k), 60, false])] };
    });
    // Os comandos que correspondem ao que se escreveu depois do «/», do melhor para o pior, sem distinguir acentos
    // nem maiúsculas («tab» encontra Tabela, «titulo 2» Título 2, «h2» também). Sem texto, todos, pela ordem da lista.
    function procurar(texto, onde) {
      const lst = INDICE.filter((x) => !onde || x.c.onde.includes(onde));
      if (!dobrar(texto).trim()) return lst.map((x) => x.c);
      return D.procurar(texto, lst).map((x) => x.c);
    }

    /* ---------- Segundo passo: a linguagem do código, a data da tarefa ---------- */

    const linguagens = LINGUAGENS.map(([valor, nome, chaves]) => (nome ? [valor, nome, chaves]
      : [valor, t('inserir.semLinguagem'), [...lista(t('inserir.semLinguagemChaves')), outra.t('inserir.semLinguagem'), ...lista(outra.t('inserir.semLinguagemChaves'))]]));
    const DIAS = tr.diasDaSemana('long');
    const DIAS_OUTRA = outra.diasDaSemana('long');
    const MESES = tr.meses('short').map((m) => m.replace(/\.$/, ''));
    // O nome nesta língua e, como sinónimos, os da outra
    const nomes = (chave) => [t(chave), [outra.t(chave)]];
    const comChaves = (chave, chaves) => [t(chave), [...lista(t(chaves)), outra.t(chave), ...lista(outra.t(chaves))]];

    /**
     * As opções do segundo passo de um comando, filtradas pelo que se escreveu: [{ valor, nome, dica }].
     * `hoje`: o dia de quem pergunta (AAAA-MM-DD). Nas datas, escrever uma data (AAAA-MM-DD) dá essa data, e
     * «escolher» é a opção que abre o calendário; nas linguagens, o que se escrever serve se não estiver na lista.
     */
    function opcoes(cmd, texto = '', { hoje } = {}) {
      const q = dobrar(texto).trim();
      const serve = (nome, chaves = []) => !q || dobrar(nome).includes(q) || chaves.some((k) => dobrar(k).startsWith(q));
      if (cmd.opcoes === 'linguagens') {
        // primeiro a que se escreveu por inteiro («js» é JavaScript, antes de JSON)
        const certa = ([valor, , chaves]) => (q && [valor, ...chaves].includes(q) ? 0 : 1);
        const out = linguagens.filter(([valor, nome, chaves]) => serve(nome, [valor, ...chaves])).sort((a, b) => certa(a) - certa(b))
          .map(([valor, nome]) => ({ valor, nome, dica: valor }));
        const txt = String(texto).trim();
        const conhecida = linguagens.some(([valor, nome, chaves]) => [valor, dobrar(nome), ...chaves].includes(q));
        if (txt && /^[\w+#.-]{1,20}$/.test(txt) && !conhecida) out.push({ valor: txt, nome: t('inserir.usar', { valor: txt }), dica: txt });
        return out;
      }
      if (cmd.opcoes === 'callouts') {
        // os tipos, com o nome nesta língua; procura-se também pela palavra do Obsidian, pelos sinónimos e pela outra língua
        return C.KINDS.filter((k) => serve(t('markdown.callout.' + k), [k, outra.t('markdown.callout.' + k), ...Object.keys(C.TYPES).filter((x) => C.TYPES[x] === k)]))
          .map((k) => ({ valor: k, nome: t('markdown.callout.' + k), dica: `[!${k}]` }));
      }
      if (cmd.opcoes === 'datas') {
        const n = (iso) => new Date(iso + 'T12:00:00Z').getUTCDay();
        const dias = (iso) => [DIAS[n(iso)], DIAS_OUTRA[n(iso)]];
        const curta = (iso) => { const [, m, d] = iso.split('-'); return t('tarefas.diaMes', { dia: Number(d), mes: MESES[Number(m) - 1] }); };
        const [nHoje, cHoje] = nomes('inserir.hoje');
        const [nAmanha, cAmanha] = nomes('inserir.amanha');
        const lst = [[hoje, nHoje, [...cHoje, ...dias(hoje)]], [T.addDays(hoje, 1), nAmanha, [...cAmanha, ...dias(T.addDays(hoje, 1))]]];
        for (let i = 2; i <= 6; i++) { const iso = T.addDays(hoje, i); lst.push([iso, maiuscula(DIAS[n(iso)]), [DIAS_OUTRA[n(iso)]]]); }
        lst.push([T.addDays(hoje, 7), ...comChaves('inserir.daquiUmaSemana', 'inserir.daquiUmaSemanaChaves')]);
        const out = lst.filter(([, nome, chaves]) => serve(nome, chaves)).map(([valor, nome]) => ({ valor, nome, dica: curta(valor) }));
        const txt = String(texto).trim();
        if (T.validDate(txt)) return [{ valor: txt, nome: maiuscula(T.dueLong(txt, tr)), dica: txt }];
        const [nOutra, cOutra] = comChaves('inserir.outraData', 'inserir.outraDataChaves');
        if (serve(nOutra, cOutra)) out.push({ valor: 'escolher', nome: nOutra, dica: '' });
        return out;
      }
      return [];
    }

    /**
     * O que um comando insere. O contexto (tudo opcional): opcao (a escolhida no segundo passo), selecao (o texto
     * selecionado, fora do menu «/»), agora (a data e a hora), pasta (a da nota), chaves (as propriedades mais
     * comuns nas outras notas dessa pasta) e colunas (as mais comuns nas notas que uma vista sobre a pasta mostra).
     * Os textos inseridos (exemplos, comentários) vêm na língua destes comandos.
     */
    function inserir(cmd, { opcao, selecao = '', agora = new Date(), pasta = '', chaves = [], colunas = [] } = {}) {
      return typeof cmd.inserir === 'function' ? cmd.inserir({ opcao, selecao, agora, pasta, chaves, colunas, t, w }) : cmd.inserir;
    }

    return { lingua: tr.lingua, COMANDOS, comando, comandos, procurar, opcoes, inserir };
  }

  const registos = new Map();
  // Os comandos noutra língua (os da app são os da língua atual)
  function paraLingua(lingua) {
    const l = I18N.criar(lingua).lingua;
    if (!registos.has(l)) registos.set(l, construir(l));
    return registos.get(l);
  }

  /* ---------- Quando é que o «/» abre o menu ---------- */

  const branco = (s) => s.replace(/[^\n]/g, ' ');
  // Onde começa a linha que tem a posição `pos`
  const inicioDaLinha = (src, pos) => (pos <= 0 ? 0 : src.lastIndexOf('\n', pos - 1) + 1);
  // O que se pode escrever depois do «/» para filtrar: palavras, números e espaços simples («titulo 2», «c++», «2026-12-25»)
  const PESQUISA_RE = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}.+#-]| (?! ))*)?$/u;
  const MAX_PESQUISA = 30;

  /**
   * O «/» que abre o menu, numa linha com o cursor na coluna `col`: { de (onde está o «/»), pesquisa (o que se
   * escreveu depois dele) } ou null. Só no início da linha ou depois de um espaço, e com o cursor no fim da
   * palavra; nunca dentro de código em linha, de uma fórmula, de uma ligação ou de um URL.
   */
  function contextoLinha(linha, col) {
    const antes = linha.slice(0, col);
    const de = antes.lastIndexOf('/');
    if (de < 0) return null;
    const pesquisa = antes.slice(de + 1);
    if (pesquisa.length > MAX_PESQUISA || !PESQUISA_RE.test(pesquisa)) return null;
    if (de > 0 && !/\s/.test(antes[de - 1])) return null; // a meio de uma palavra (e/ou, km/h) ou de um URL (https://…)
    if (col < linha.length && !/\s/.test(linha[col])) return null;
    // O que está fechado na linha (código, fórmulas, ligações) fica em branco: se o «/» desaparecer, estava lá dentro
    const visto = linha
      .replace(/(`+)[^`\n]*?\1/g, branco)
      .replace(/\$\$[^\n]*?\$\$|\$[^$\n]+\$/g, branco)
      // (sem "[" nem "(" lá dentro: cada tentativa pára na abertura seguinte, sem tempo quadrático)
      .replace(/!?\[\[[^[\]\n]*\]\]/g, branco)
      .replace(/!?\[[^[\]\n]*\]\([^()\n]*\)/g, branco);
    if (visto[de] !== '/') return null;
    // E o que ainda está aberto antes dele: um `, um [ (o texto de uma ligação ou [[ ), o endereço de uma ligação
    // ou uma fórmula a ser escrita ($x…; um cifrão solto ou um preço, «5$» ou «$5», não é uma fórmula)
    const aberto = visto.slice(0, de);
    if (aberto.includes('`') || /\[[^\]]*$/.test(aberto) || /\]\([^)]*$/.test(aberto) || /\$[^\s\d$]/.test(aberto)) return null;
    return { de, pesquisa };
  }

  // A última linha deste texto está dentro de um bloco onde o menu não abre? (bloco de código, de fórmulas,
  // comentário HTML ou as propriedades do topo da nota, mesmo que ainda não estejam fechadas)
  function dentroDeBloco(textoAteLinha) {
    const lines = String(textoAteLinha).split('\n');
    if (T.hiddenLines(lines)[lines.length - 1]) return true;
    return lines.length > 1 && /^﻿?---[ \t]*$/.test(lines[0])
      && lines.slice(1, P.MAX_LINES).every((l) => !l.trim() || /^[ \t]*(?:#|-(?:[ \t]|$)|[\p{L}\p{N}_][\p{L}\p{N}_ -]*:)/u.test(l));
  }

  // O mesmo para um texto inteiro com o cursor em `pos`: { de, ate, pesquisa } (posições no texto) ou null
  function contexto(texto, pos) {
    const src = String(texto);
    const ini = inicioDaLinha(src, pos);
    let fim = src.indexOf('\n', pos);
    if (fim < 0) fim = src.length;
    const c = contextoLinha(src.slice(ini, fim), pos - ini);
    if (!c || dentroDeBloco(src.slice(0, fim))) return null;
    return { de: ini + c.de, ate: pos, pesquisa: c.pesquisa };
  }

  /* ---------- Como fica o texto ---------- */

  // O início de uma linha: recuo, «>» de citações e a marca do bloco (título, item de lista, caixa de tarefa)
  const MARCA_RE = /^([ \t]*)((?:>[ \t]?)*)((?:#{1,6}[ \t]+|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?)/;
  const SO_MARCA_RE = /^[ \t]*(?:>[ \t]?)*(?:#{1,6}|[-*+]|\d{1,9}[.)])?[ \t]*(?:\[[ xX]\][ \t]*)?$/;

  // A linha (o que está antes e depois do cursor) com a marca trocada por `prefixo`: { texto, cursor }.
  // «- item» com «Tarefa» dá «- [ ] item»; uma citação mantém a marca que a linha já tinha («> - item»).
  function comPrefixo(antes, depois, prefixo, sufixo = '') {
    const linha = antes + depois;
    const m = MARCA_RE.exec(linha);
    let corpo = linha.slice(m[0].length);
    let cursor = Math.max(0, antes.length - m[0].length);
    if (cursor >= corpo.length) { corpo = corpo.replace(/[ \t]+$/, ''); cursor = corpo.length; } // «texto /lista»: sem o espaço do fim
    const inicio = m[1] + m[2] + (prefixo === '> ' ? prefixo + m[3] : prefixo);
    return { texto: inicio + corpo + sufixo, cursor: inicio.length + cursor };
  }

  /**
   * A alteração a fazer num texto para inserir `ins` no sítio [de, ate] (o cursor, ou o que está selecionado):
   * { from, to, insert, anchor, head } (anchor e head: a seleção no texto já alterado), ou null se não houver
   * nada a escrever (ex.: um ficheiro, que é a app que escolhe).
   */
  function aplicar(texto, de, ate, ins) {
    const src = String(texto);
    const ini = inicioDaLinha(src, de);
    let fim = src.indexOf('\n', ate);
    if (fim < 0) fim = src.length;
    const antes = src.slice(ini, de);
    const depois = src.slice(ate, fim);
    if (ins.tipo === 'texto') {
      const [a, b] = ins.sel || [ins.texto.length, ins.texto.length];
      return { from: de, to: ate, insert: ins.texto, anchor: de + a, head: de + b };
    }
    if (ins.tipo === 'linha') {
      const r = comPrefixo(antes, depois, ins.prefixo, ins.sufixo);
      return { from: ini, to: fim, insert: r.texto, anchor: ini + r.cursor, head: ini + r.cursor };
    }
    if (ins.tipo === 'bloco') {
      // Numa linha só com a marca de um bloco («- »), o bloco fica no lugar dela; depois de texto, sem o espaço do fim
      const from = SO_MARCA_RE.test(antes) ? ini : /\S[ \t]$/.test(antes) ? de - 1 : de;
      const prev = src.slice(Math.max(0, from - 2), from);
      const lead = from === 0 || prev.endsWith('\n\n') ? '' : prev.endsWith('\n') ? '\n' : '\n\n';
      const resto = depois.replace(/^[ \t]+/, '');
      const to = fim - resto.length;
      // O que vinha a seguir na linha fica depois do bloco, com uma linha em branco; se a linha seguinte já está
      // em branco, não se junta outra
      let bloco = ins.texto;
      const seguinte = src.slice(fim + 1, src.indexOf('\n', fim + 1) < 0 ? src.length : src.indexOf('\n', fim + 1));
      if (!resto && src[fim] === '\n' && !seguinte.trim()) bloco = bloco.replace(/\n$/, '');
      const [a, b] = ins.sel || [ins.texto.length, ins.texto.length];
      return { from, to, insert: lead + bloco + (resto ? '\n' : ''), anchor: from + lead.length + a, head: from + lead.length + b };
    }
    if (ins.tipo === 'propriedades') {
      const fm = P.parse(src);
      if (fm.has) {
        // já existe: o cursor vai para o fim da última propriedade (Enter junta outra)
        const pos = fm.entries.reduce((max, e) => Math.max(max, e.blockTo), 0);
        return { from: de, to: de, insert: '', anchor: pos, head: pos };
      }
      // no topo da nota (depois do BOM, se houver), com uma linha em branco a separar do texto
      const at = src.charCodeAt(0) === 0xFEFF ? 1 : 0;
      const resto = src.slice(at);
      const pos = at + 4 + ins.cursor;
      return { from: at, to: at, insert: '---\n' + ins.texto + '---\n' + (resto && !/^\r?\n/.test(resto) ? '\n' : ''), anchor: pos, head: pos };
    }
    return null;
  }

  return { ...paraLingua(I18N.lingua), paraLingua, ONDE, chavesComuns, contextoLinha, dentroDeBloco, contexto, comPrefixo, aplicar };
});
