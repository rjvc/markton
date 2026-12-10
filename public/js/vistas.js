/* Markton: vistas, as consultas escritas num bloco ```vista de uma nota. O mesmo ficheiro serve o servidor
 * e o cliente (window.MarktonVistas): lê a consulta (parse) e aplica-a às notas (run).
 *
 * Uma instrução por linha:
 *   de: pasta "Clientes" #ativo            de onde vêm as notas: uma pasta (com as subpastas) e etiquetas
 *   de: tudo                               de todas as notas do espaço ativo (os espaços são isolados)
 *   onde: estado = ativo e data >= 2026-01-01   condições sobre as propriedades, juntas com «e» e «ou»
 *   ordenar: data desc, nome               por um ou mais campos (asc por omissão)
 *   colunas: nome, estado, data            os campos a mostrar
 *   tipo: tabela                           tabela (por omissão), lista ou tarefas
 *   tarefas: abertas                       com «tipo: tarefas»: abertas (por omissão), feitas ou todas
 *   limite: 50                             quantas linhas mostrar (por omissão 200)
 * Uma linha começada por «#» é um comentário: não conta.
 *
 * Condições: campo = valor, !=, >, >=, <, <=, «campo contém valor», «campo não contém valor», só «campo» (está
 * preenchido) ou «não campo». O «e» junta mais do que o «ou» (a e b ou c = (a e b) ou c); não há parênteses.
 * Os valores comparam-se sem acentos nem maiúsculas; números e datas (AAAA-MM-DD) comparam-se como tal;
 * «hoje», «amanhã», «ontem» e «hoje + 7» são datas; «sim» e «não» são verdadeiro e falso; texto com espaços
 * ou com as palavras «e»/«ou» vai entre aspas.
 * Campos da nota: nome, pasta, caminho, alterada (o dia da última alteração) e etiquetas. Os outros são as
 * propriedades da nota; «prop.nome» lê a propriedade «nome» quando o nome coincide com um campo da nota.
 * Com «tipo: tarefas» cada linha é uma tarefa (- [ ]) e há ainda: texto, feita, data (a da tarefa) e linha;
 * as etiquetas são as da linha da tarefa, como na vista Tarefas.
 * Os espaços são isolados (js/espacos.js): uma consulta só vê as notas do espaço ativo («de: tudo» é o espaço todo),
 * e uma pasta em «de:» é dentro do espaço ("Projetos"; "Trabalho/Projetos", desde a raiz, também serve).
 * Não há fórmulas, campos calculados nem código: uma consulta só filtra, ordena e escolhe colunas.
 *
 * Duas línguas: as palavras da consulta existem em português e em inglês (PALAVRAS, mais abaixo; a tabela está no
 * README) e podem misturar-se. Os nomes das instruções (from:, where:…) e os valores de de:, tipo:, tarefas: e da
 * ordem servem sempre, porque antes eram erros. As palavras inglesas que já tinham sentido numa consulta portuguesa
 * («and», «or», «contains», «today», «yes», os campos «name», «folder»…) só contam numa vista com pelo menos uma
 * instrução em inglês: uma vista antiga, só em português, lê-se exatamente como antes (nada do que está gravado muda).
 * O comando «Vista» do menu «/» escreve a consulta na língua da app (palavras()). */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = node
    ? factory(require('./propriedades.js'), require('./tarefas.js'), require('./i18n.js'))
    : factory(root.MarktonPropriedades, root.MarktonTarefas, root.MarktonI18n);
  if (node) module.exports = api;
  else root.MarktonVistas = api;
})(typeof self !== 'undefined' ? self : this, (P, T, I18N) => {
  'use strict';

  const { fold } = P;
  const NUM_RE = /^[-+]?(?:0|[1-9]\d*)(?:\.\d+)?$/;
  const collator = I18N.collator();

  // Os erros de uma consulta: a mensagem vem de public/i18n (vistas.*), na língua da app, e cita as palavras da
  // consulta nessa língua (as duas leem-se sempre). {nomes} é sempre a lista das instruções.
  const textOf = (t, chave, params) => t(chave, { nomes: t('vistas.nomes'), ...params });
  class QueryError extends Error {
    constructor(line, chave, params = {}) { super(textOf(I18N.t, chave, params)); Object.assign(this, { line, chave, params }); }
  }
  const short = (t) => (t.length > 40 ? t.slice(0, 40) + '…' : t);

  // As palavras da consulta, nas duas línguas. A chave é a forma portuguesa (a de sempre), que é a que o resto do código usa
  const DIRECTIVES_EN = { from: 'de', where: 'onde', sort: 'ordenar', columns: 'colunas', type: 'tipo', tasks: 'tarefas', limit: 'limite' };
  const TYPES = { tabela: 'tabela', lista: 'lista', tarefas: 'tarefas', table: 'tabela', list: 'lista', tasks: 'tarefas' };
  const STATUS = { abertas: 'open', 'por fazer': 'open', feitas: 'done', todas: 'all', open: 'open', 'to do': 'open', todo: 'open', done: 'done', all: 'all' };
  const NOTE_FIELDS = { nome: 'nome', pasta: 'pasta', caminho: 'caminho', alterada: 'alterada', etiquetas: 'etiquetas', tags: 'etiquetas' };
  const TASK_FIELDS = { ...NOTE_FIELDS, texto: 'texto', tarefa: 'texto', feita: 'feita', data: 'data', linha: 'linha' };
  // Só numa vista com uma instrução em inglês (ver o comentário do topo)
  const NOTE_FIELDS_EN = { name: 'nome', folder: 'pasta', path: 'caminho', modified: 'alterada', updated: 'alterada', tags: 'etiquetas' };
  const TASK_FIELDS_EN = { ...NOTE_FIELDS_EN, text: 'texto', task: 'texto', done: 'feita', due: 'data', date: 'data', line: 'linha' };
  const WORDS = {
    pt: { and: ['e'], or: ['ou'], contains: ['contem'], not: ['nao'], none: ['nao', 'sem'], has: ['tem'], yes: ['sim', 'verdadeiro', 'true'], no: ['nao', 'falso', 'false'], days: { hoje: 0, amanha: 1, ontem: -1 }, scope: { prop: 'prop', nota: 'nota' } },
    en: { and: ['e', 'and'], or: ['ou', 'or'], contains: ['contem', 'contains'], not: ['nao', 'not'], none: ['nao', 'sem', 'not', 'no'], has: ['tem', 'has'], yes: ['sim', 'verdadeiro', 'true', 'yes'], no: ['nao', 'falso', 'false', 'no'], days: { hoje: 0, amanha: 1, ontem: -1, today: 0, tomorrow: 1, yesterday: -1 }, scope: { prop: 'prop', nota: 'nota', note: 'nota' } }
  };
  const ALL = ['tudo', 'all'];
  const FOLDER = ['pasta', 'folder'];
  const ORDER = ['asc', 'desc', 'crescente', 'decrescente', 'ascending', 'descending'];

  /**
   * As palavras com que o comando «Vista» escreve uma consulta numa língua ('pt-PT' ou 'en'): as instruções, os
   * valores e os campos da nota. Ex.: palavras('en').onde -> 'where'.
   */
  const PALAVRAS = {
    'pt-PT': { de: 'de', onde: 'onde', ordenar: 'ordenar', colunas: 'colunas', tipo: 'tipo', tarefas: 'tarefas', limite: 'limite', pasta: 'pasta', tudo: 'tudo', tabela: 'tabela', lista: 'lista', tipoTarefas: 'tarefas', abertas: 'abertas', feitas: 'feitas', todas: 'todas', e: 'e', ou: 'ou', desc: 'desc', nome: 'nome', alterada: 'alterada', data: 'data', hoje: 'hoje' },
    en: { de: 'from', onde: 'where', ordenar: 'sort', colunas: 'columns', tipo: 'type', tarefas: 'tasks', limite: 'limit', pasta: 'folder', tudo: 'all', tabela: 'table', lista: 'list', tipoTarefas: 'tasks', abertas: 'open', feitas: 'done', todas: 'all', e: 'and', ou: 'or', desc: 'desc', nome: 'name', alterada: 'modified', data: 'due', hoje: 'today' }
  };
  const palavras = (lingua) => PALAVRAS[lingua === 'en' ? 'en' : 'pt-PT'];
  const OPS = { '=': '=', '==': '=', '!=': '!=', '<>': '!=', '≠': '!=', '>': '>', '>=': '>=', '≥': '>=', '<': '<', '<=': '<=', '≤': '<=' };
  const MAX_LIMIT = 1000;
  const MAX_COLUMNS = 12;

  /* ---------- Ler a consulta ---------- */

  // Palavras, "texto entre aspas" e operadores de uma linha
  function tokenize(text, line) {
    const out = [];
    let i = 0;
    while (i < text.length) {
      const c = text[i];
      if (c === ' ' || c === '\t') { i++; continue; }
      if (c === '"' || c === "'" || c === '“') {
        const end = text.indexOf(c === '“' ? '”' : c, i + 1);
        if (end < 0) throw new QueryError(line, 'vistas.aspas');
        out.push({ t: 'str', v: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
      const op = /^(?:>=|<=|!=|<>|==|=|>|<|≥|≤|≠)/.exec(text.slice(i));
      if (op) { out.push({ t: 'op', v: OPS[op[0]] }); i += op[0].length; continue; }
      let k = i + 1;
      while (k < text.length && !/[\s"“=<>≥≤≠]/.test(text[k]) && !(text[k] === '!' && text[k + 1] === '=')) k++;
      out.push({ t: 'word', v: text.slice(i, k) });
      i = k;
    }
    return out;
  }
  const isWord = (tok, ...words) => Boolean(tok) && tok.t === 'word' && words.includes(fold(tok.v));
  const join = (toks) => toks.map((x) => x.v).join(' ').trim();

  // Um campo: «estado», «prop.nome» (a propriedade) ou «nota.nome» (o campo da nota)
  function fieldRef(text, line, W = WORDS.pt) {
    let name = String(text).trim();
    let scope = null;
    const m = /^(\p{L}+)\.(.+)$/u.exec(name);
    if (m && Object.hasOwn(W.scope, fold(m[1]))) { scope = W.scope[fold(m[1])]; name = m[2].trim(); }
    if (!name) throw new QueryError(line, 'vistas.semCampo');
    return { name, key: fold(name), scope, line };
  }

  // Um valor: texto entre aspas fica como está; sem aspas pode ser um número, uma data, sim/não ou «hoje»
  function literal(toks, W = WORDS.pt) {
    if (toks.length === 1 && toks[0].t === 'str') return { v: toks[0].v };
    const text = join(toks);
    const f = fold(text);
    const rel = /^(\p{L}+)(?:\s*([+-])\s*(\d{1,4}))?$/u.exec(f);
    if (rel && Object.hasOwn(W.days, rel[1])) return { rel: W.days[rel[1]] + (rel[2] ? (rel[2] === '-' ? -1 : 1) * Number(rel[3]) : 0) };
    if (W.yes.includes(f)) return { v: true };
    if (W.no.includes(f)) return { v: false };
    return { v: P.classify(text).value };
  }

  function condition(toks, line, W = WORDS.pt) {
    if (!toks.length) throw new QueryError(line, 'vistas.semCondicao');
    const at = toks.findIndex((x) => x.t === 'op');
    if (at >= 0) {
      if (at === 0) throw new QueryError(line, 'vistas.semCampoAntes', { op: toks[at].v });
      if (at === toks.length - 1) throw new QueryError(line, 'vistas.semValorDepois', { op: toks[at].v });
      if (toks.slice(at + 1).some((x) => x.t === 'op')) throw new QueryError(line, 'vistas.doisOperadores');
      return { field: fieldRef(join(toks.slice(0, at)), line, W), op: toks[at].v, value: literal(toks.slice(at + 1), W) };
    }
    const has = toks.findIndex((x, i) => i > 0 && isWord(x, ...W.contains));
    if (has > 0) {
      const neg = has > 1 && isWord(toks[has - 1], ...W.not);
      if (has === toks.length - 1) throw new QueryError(line, 'vistas.semValorContem');
      return { field: fieldRef(join(toks.slice(0, neg ? has - 1 : has)), line, W), op: 'contem', neg, value: literal(toks.slice(has + 1), W) };
    }
    // Só o campo: está preenchido («não campo» ou «sem campo»: não está)
    const neg = toks.length > 1 && isWord(toks[0], ...W.none);
    const rest = toks.length > 1 && (neg || isWord(toks[0], ...W.has)) ? toks.slice(1) : toks;
    return { field: fieldRef(join(rest), line, W), op: 'tem', neg };
  }

  // «a e b ou c» -> [[a, b], [c]]: basta um dos grupos ter todas as condições verdadeiras
  function expression(text, line, W = WORDS.pt) {
    const groups = [[]];
    let cur = [];
    const close = () => { groups[groups.length - 1].push(condition(cur, line, W)); cur = []; };
    for (const tok of tokenize(text, line)) {
      if (isWord(tok, ...W.and)) close();
      else if (isWord(tok, ...W.or)) { close(); groups.push([]); } else cur.push(tok);
    }
    close();
    return groups;
  }

  const HANDLERS = {
    tipo(q, value, line) {
      const t = TYPES[fold(value)];
      if (!t) throw new QueryError(line, 'vistas.tipo', { valor: short(value) });
      q.type = t;
    },
    tarefas(q, value, line) {
      const s = STATUS[fold(value)];
      if (!s) throw new QueryError(line, 'vistas.estado', { valor: short(value) });
      q.status = s;
      q.statusLine = line;
    },
    limite(q, value, line) {
      if (!/^\d{1,6}$/.test(value) || Number(value) < 1) throw new QueryError(line, 'vistas.limite');
      q.limit = Math.min(MAX_LIMIT, Number(value));
    },
    de(q, value, line) {
      const toks = tokenize(value, line);
      for (let i = 0; i < toks.length; i++) {
        const tok = toks[i];
        if (isWord(tok, ...ALL)) { q.all = true; continue; }
        if (isWord(tok, ...FOLDER)) {
          const next = toks[++i];
          if (!next || next.t === 'op' || (next.t === 'word' && next.v.startsWith('#'))) throw new QueryError(line, 'vistas.semPasta');
          if (q.folder) throw new QueryError(line, 'vistas.umaPasta');
          q.folderLabel = next.v.trim().replace(/^\/+|\/+$/g, '');
          q.folder = fold(q.folderLabel);
          if (!q.folder) throw new QueryError(line, 'vistas.semPasta');
        } else if (tok.t === 'word' && /^#[^#]/.test(tok.v)) q.tags.push(tok.v.slice(1).replace(/\/+$/, ''));
        else throw new QueryError(line, 'vistas.deNaoPercebo', { valor: short(tok.v) });
      }
    },
    onde(q, value, line) {
      const groups = expression(value, line, q.en ? WORDS.en : WORDS.pt);
      // Várias linhas «onde:» têm de ser todas verdadeiras
      q.where = q.where ? q.where.flatMap((a) => groups.map((b) => [...a, ...b])) : groups;
      if (q.where.length > 64) throw new QueryError(line, 'vistas.demasiadas');
    },
    ordenar(q, value, line) {
      for (const part of value.split(',')) {
        const toks = tokenize(part, line);
        if (!toks.length) throw new QueryError(line, 'vistas.semCampoOrdenar');
        let desc = false;
        if (toks.length > 1 && isWord(toks[toks.length - 1], ...ORDER)) desc = /^d/.test(fold(toks.pop().v));
        if (toks.some((x) => x.t === 'op')) throw new QueryError(line, 'vistas.ordenarNaoPercebo', { valor: short(part.trim()) });
        q.sort.push({ field: fieldRef(join(toks), line, q.en ? WORDS.en : WORDS.pt), desc });
      }
    },
    colunas(q, value, line) {
      q.columns = value.split(',').map((part) => {
        const toks = tokenize(part, line);
        if (!toks.length || toks.some((x) => x.t === 'op')) throw new QueryError(line, 'vistas.colunasVirgulas');
        return fieldRef(join(toks), line, q.en ? WORDS.en : WORDS.pt);
      });
      if (q.columns.length > MAX_COLUMNS) throw new QueryError(line, 'vistas.maxColunas', { n: MAX_COLUMNS });
      q.columnsLine = line;
    }
  };

  // «de», «From», «onde»… -> a instrução em português ('de', 'onde'…), ou null
  const directive = (name) => { const k = fold(name); return Object.hasOwn(HANDLERS, k) ? k : Object.hasOwn(DIRECTIVES_EN, k) ? DIRECTIVES_EN[k] : null; };

  function build(src) {
    const q = { type: 'tabela', folder: '', folderLabel: '', all: false, tags: [], where: null, sort: [], columns: null, limit: 200, status: 'open', en: false };
    const lines = [];
    String(src).split('\n').forEach((raw, i) => {
      const text = raw.trim();
      const line = i + 1;
      if (!text || text.startsWith('#')) return; // linha vazia ou comentário
      const m = /^([\p{L}]+)[ \t]*:(.*)$/u.exec(text);
      if (!m) throw new QueryError(line, 'vistas.naoInstrucao', { texto: short(text) });
      const key = directive(m[1]);
      if (!key) throw new QueryError(line, 'vistas.semInstrucao', { nome: m[1] });
      // Uma instrução em inglês: as palavras inglesas contam em toda a vista
      if (key !== fold(m[1])) q.en = true;
      lines.push({ name: m[1], key, value: m[2].trim(), line });
    });
    const seen = new Set();
    for (const { name, key, value, line } of lines) {
      if (key !== 'onde' && seen.has(key)) throw new QueryError(line, 'vistas.repetida', { nome: name });
      seen.add(key);
      if (!value) throw new QueryError(line, 'vistas.semValor', { nome: name });
      HANDLERS[key](q, value, line);
    }
    if (!seen.size) throw new QueryError(1, 'vistas.vazia');
    const tasks = q.type === 'tarefas';
    if (q.statusLine && !tasks) throw new QueryError(q.statusLine, 'vistas.tarefasSoComTipo');
    if (q.columns && tasks) throw new QueryError(q.columnsLine, 'vistas.colunasComTarefas');
    // Os campos da nota (ou da tarefa) têm nome fixo; tudo o resto é uma propriedade
    const fields = tasks ? (q.en ? { ...TASK_FIELDS_EN, ...TASK_FIELDS } : TASK_FIELDS) : (q.en ? { ...NOTE_FIELDS_EN, ...NOTE_FIELDS } : NOTE_FIELDS);
    const refs = [...(q.where || []).flat().map((c) => c.field), ...q.sort.map((s) => s.field), ...(q.columns || [])];
    for (const r of refs) {
      r.builtin = r.scope !== 'prop' && Object.hasOwn(fields, r.key) ? fields[r.key] : null;
      if (r.scope === 'nota' && !r.builtin) throw new QueryError(r.line, 'vistas.campoNota', { nome: r.name });
    }
    if (!q.columns && !tasks) {
      // Sem «colunas:»: o nome e os campos usados em «onde» e «ordenar» (o nome na língua da vista)
      const id = (r) => (r.builtin ? 'b:' + r.builtin : 'p:' + r.key);
      const nome = q.en ? 'name' : 'nome';
      const cols = new Map([['b:nome', { name: nome, key: nome, scope: null, builtin: 'nome' }]]);
      for (const r of refs) if (!cols.has(id(r))) cols.set(id(r), r);
      q.columns = [...cols.values()].slice(0, MAX_COLUMNS);
    }
    return q;
  }

  // { query } ou { error: { line, message, chave, params } } (a linha é a do bloco, a começar em 1; a mensagem na
  // língua da app, ou na do tradutor `t`)
  function parse(src, t = I18N.t) {
    try {
      return { query: build(src) };
    } catch (e) {
      if (e instanceof QueryError) return { error: { line: e.line, message: textOf(t, e.chave, e.params), chave: e.chave, params: e.params } };
      throw e;
    }
  }

  /* ---------- Comparar ---------- */

  const empty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
  const num = (x) => (typeof x === 'number' ? x : typeof x === 'string' && NUM_RE.test(x.trim()) ? Number(x) : null);

  // Igual (nas listas basta um item; nas etiquetas, «projeto» apanha «projeto/markton»)
  function eq(v, lit, tags = false) {
    if (Array.isArray(v)) return empty(lit) ? !v.length : v.some((x) => eq(x, lit, tags));
    if (empty(lit)) return empty(v);
    if (empty(v)) return false;
    if (typeof lit === 'boolean' || typeof v === 'boolean') return v === lit;
    if (typeof lit === 'number' || typeof v === 'number') { const a = num(v); return a !== null && a === num(lit); }
    const a = fold(v).trim();
    const b = fold(lit).trim();
    return a === b || (tags && a.startsWith(b.replace(/^#/, '') + '/')) || (tags && a === b.replace(/^#/, ''));
  }
  // Contém: o texto dentro do texto; nas listas, um item igual
  function contains(v, lit, tags = false) {
    if (empty(v) || empty(lit)) return false;
    if (Array.isArray(v)) return v.some((x) => eq(x, lit, tags));
    return fold(v).includes(fold(lit).trim());
  }
  // -1, 0 ou 1; null se não se podem comparar (vazio, lista, verdadeiro/falso, número com texto, data com outra coisa)
  function order(v, lit) {
    if (empty(v) || empty(lit) || Array.isArray(v) || typeof v === 'boolean' || typeof lit === 'boolean') return null;
    const a = num(v);
    const b = num(lit);
    if (a !== null && b !== null) return a < b ? -1 : a > b ? 1 : 0;
    if (a !== null || b !== null) return null;
    if (P.validDate(String(lit)) !== P.validDate(String(v))) return null;
    return Math.sign(collator.compare(String(v), String(lit)));
  }

  const resolve = (value, today) => (value.rel !== undefined ? T.addDays(today, value.rel) : value.v);
  function test(cond, get, today) {
    const v = get(cond.field);
    const tags = cond.field.builtin === 'etiquetas';
    if (cond.op === 'tem') return (!empty(v) && v !== false) !== Boolean(cond.neg);
    const lit = resolve(cond.value, today);
    if (cond.op === '=') return eq(v, lit, tags);
    if (cond.op === '!=') return !eq(v, lit, tags);
    if (cond.op === 'contem') return contains(v, lit, tags) !== Boolean(cond.neg);
    const c = order(v, lit);
    if (c === null) return false;
    return cond.op === '<' ? c < 0 : cond.op === '<=' ? c <= 0 : cond.op === '>' ? c > 0 : c >= 0;
  }
  const matches = (where, get, today) => !where || where.some((group) => group.every((c) => test(c, get, today)));

  // Para ordenar: os vazios ficam sempre no fim; números antes de texto
  function compare(a, b) {
    const na = typeof a === 'boolean' ? Number(a) : num(a);
    const nb = typeof b === 'boolean' ? Number(b) : num(b);
    if (na !== null && nb !== null) return na - nb;
    if (na !== null || nb !== null) return na !== null ? -1 : 1;
    return collator.compare(Array.isArray(a) ? a.join(', ') : String(a), Array.isArray(b) ? b.join(', ') : String(b));
  }
  function sorter(sort, getOf, fallback) {
    return (x, y) => {
      for (const s of sort) {
        const a = getOf(x)(s.field);
        const b = getOf(y)(s.field);
        if (empty(a) || empty(b)) { if (empty(a) !== empty(b)) return empty(a) ? 1 : -1; continue; }
        const c = compare(a, b);
        if (c) return s.desc ? -c : c;
      }
      return fallback(x, y);
    };
  }

  /* ---------- Aplicar ---------- */

  const day = (ms) => (typeof ms === 'number' && ms > 0 ? T.isoDate(new Date(ms)) : null);
  function noteGetter(note) {
    return (ref) => {
      switch (ref.builtin) {
        case 'nome': return note.name;
        case 'pasta': return note.folder || '';
        case 'caminho': return note.path;
        case 'alterada': return day(note.updated);
        case 'etiquetas': return note.tags || [];
        default: return P.lookup(note.props, ref.name);
      }
    };
  }
  function taskGetter(task, note) {
    const base = noteGetter(note || { path: task.path, name: task.name, folder: task.folder, props: {} });
    return (ref) => {
      switch (ref.builtin) {
        case 'texto': return task.text;
        case 'feita': return Boolean(task.done);
        case 'data': return task.due || null;
        case 'linha': return task.line;
        case 'etiquetas': return task.tags || [];
        default: return base(ref);
      }
    };
  }
  const label = (ref) => ref.name.charAt(0).toUpperCase() + ref.name.slice(1);

  /**
   * Aplica a consulta. notes: [{ path, name, folder, updated, tags, props }];
   * tasks (só para «tipo: tarefas»): [{ path, name, folder, line, text, done, due, tags }]; today: AAAA-MM-DD.
   * space: a pasta do espaço ativo ('' = o principal). As notas e as tarefas já vêm só desse espaço (os espaços são
   * isolados: «de: tudo» é o espaço todo); uma pasta em «de:» é dentro do espaço.
   * Devolve { type, total, columns: [{ label, link, tags }], rows: [{ note, cells }] }
   * ou, nas tarefas, { type: 'tarefas', total, tasks, today }. `total` conta antes do limite.
   */
  function run(query, { notes = [], tasks = [], today = T.isoDate(new Date()), space = '' } = {}) {
    // (a pasta de «de:» é dentro do espaço; uma escrita desde a raiz dos dados, como antes, também serve)
    const sp = space ? fold(space) + '/' : '';
    const inner = (f) => (sp && (f + '/').startsWith(sp) ? f.slice(sp.length) : f);
    const want = query.folder ? inner(query.folder) : '';
    const inFolder = (folder) => {
      const f = inner(fold(folder || ''));
      return !want || f === want || f.startsWith(want + '/');
    };
    if (query.type === 'tarefas') {
      const byPath = new Map(notes.map((n) => [n.path, n]));
      const getOf = (t) => taskGetter(t, byPath.get(t.path));
      const list = tasks.filter((t) => T.matchTask(t, { status: query.status }) && inFolder(t.folder, t.path)
        && query.tags.every((tag) => T.matchTask(t, { tag })) && matches(query.where, getOf(t), today));
      list.sort(sorter(query.sort, getOf, T.byDue));
      return { type: 'tarefas', total: list.length, tasks: list.slice(0, query.limit), today };
    }
    const hasTag = (n, tag) => (n.tags || []).some((x) => eq(x, tag, true));
    const list = notes.filter((n) => inFolder(n.folder, n.path) && query.tags.every((tag) => hasTag(n, tag)) && matches(query.where, noteGetter(n), today));
    list.sort(sorter(query.sort, noteGetter, (a, b) => collator.compare(a.name, b.name) || collator.compare(a.path, b.path)));
    return {
      type: query.type,
      total: list.length,
      columns: query.columns.map((r) => ({ label: label(r), link: r.builtin === 'nome', tags: r.builtin === 'etiquetas' })),
      rows: list.slice(0, query.limit).map((n) => { const get = noteGetter(n); return { note: n, cells: query.columns.map((r) => get(r) ?? null) }; })
    };
  }

  // Filtro por propriedade da API e do MCP: { chave: valor }, todas iguais (como «=» numa consulta).
  // Um valor em texto lê-se como numa nota ("3" é o número 3, "true" é verdadeiro); null ou "": sem valor.
  function matchProps(props, filter) {
    return Object.keys(filter || {}).every((k) => {
      const want = filter[k];
      return eq(P.lookup(props, k), typeof want === 'string' ? P.classify(want).value : want ?? null);
    });
  }

  return { parse, run, matchProps, palavras, MAX_LIMIT };
});
