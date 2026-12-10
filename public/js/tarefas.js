/* Markton: tarefas (- [ ]) e datas escritas nas notas. O mesmo ficheiro serve o servidor
 * e o cliente (window.MarktonTarefas): a vista Tarefas, a API e o MCP leem as notas com as mesmas regras.
 *
 * Uma tarefa é um item de lista com caixa: "- [ ] texto" (também "*", "+" e "1."; "x" ou "X" = feita), em qualquer
 * nível de uma lista e dentro de citações (">"). Não contam as que estão em blocos de código (``` ou ~~~),
 * em blocos de fórmulas ($$), em comentários HTML ou nas propriedades do topo da nota (js/propriedades.js),
 * nem as que não têm texto.
 * A data escreve-se na linha da tarefa: "📅 AAAA-MM-DD" (como no Obsidian Tasks) ou "@AAAA-MM-DD".
 * As datas são dias do calendário, sem hora nem fuso: "hoje" é o dia de quem pergunta (ver isoDate). */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = node
    ? factory(require('./propriedades.js'), require('./etiquetas.js'), require('./i18n.js'))
    : factory(root.MarktonPropriedades, root.MarktonEtiquetas, root.MarktonI18n);
  if (node) module.exports = api;
  else root.MarktonTarefas = api;
})(typeof self !== 'undefined' ? self : this, (P, E, I18N) => {
  'use strict';

  /* ---------- Datas (dias do calendário) ---------- */

  const pad2 = (n) => String(n).padStart(2, '0');
  // O dia no relógio local de quem chama (nunca toISOString: essa dá o dia em UTC, que perto da meia-noite é outro)
  const isoDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  // Contas com dias fazem-se em UTC, onde todos os dias têm 24 horas (sem mudanças de hora a meio)
  const utc = (iso) => { const m = DATE_RE.exec(iso); return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])); };
  const fromUtc = (ms) => { const d = new Date(ms); return `${String(d.getUTCFullYear()).padStart(4, '0')}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; };
  // AAAA-MM-DD de um dia que existe (2026-02-30 não é uma data)
  function validDate(s) {
    if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
    const ms = utc(s);
    return Number.isFinite(ms) && fromUtc(ms) === s;
  }
  const addDays = (iso, n) => fromUtc(utc(iso) + n * 86400000);
  // Dias de `a` até `b` (negativo se `b` for antes)
  const diffDays = (a, b) => Math.round((utc(b) - utc(a)) / 86400000);

  // Os nomes dos meses na língua (Intl), os curtos sem o ponto ("dez", "Dec")
  const monthsOf = (tr) => tr.meses('short').map((m) => m.replace(/\.$/, ''));
  // Etiqueta curta, na língua da app (ou na de `tr`, um tradutor de I18N.criar): "hoje", "amanhã", "ontem", "7 dez"
  // ou, noutro ano, "7 dez 2027" ("today", "Dec 7", "Dec 7, 2027")
  function dueLabel(due, today, tr = I18N) {
    const n = diffDays(today, due);
    if (n === 0) return tr.t('tarefas.hoje');
    if (n === 1) return tr.t('tarefas.amanha');
    if (n === -1) return tr.t('tarefas.ontem');
    const [y, m, d] = due.split('-');
    const p = { dia: Number(d), mes: monthsOf(tr)[Number(m) - 1], ano: String(Number(y)) };
    return tr.t(y === today.slice(0, 4) ? 'tarefas.diaMes' : 'tarefas.diaMesAno', p);
  }
  // "7 de dezembro de 2026", "December 7, 2026"
  const dueLong = (due, tr = I18N) => {
    const [y, m, d] = due.split('-');
    return tr.t('tarefas.dataLonga', { dia: Number(d), mes: tr.meses('long')[Number(m) - 1], ano: String(Number(y)) });
  };

  /* ---------- Linhas ---------- */

  const blank = (s) => s.replace(/[^\n]/g, ' ');
  const blankCode = (line) => line.replace(/(`+)[^`\n]*?\1/g, blank);

  // 📅 AAAA-MM-DD (com ou sem espaço; o emoji pode trazer o seletor de variante) ou @AAAA-MM-DD depois de um espaço
  const DUE_RE = /(?:\u{1F4C5}️?[ \t]*|(?<![^\s(])@)(\d{4}-\d{2}-\d{2})(?![\w-])/gu;
  // [{ from, to, date }] das datas escritas numa linha (fora de código em linha)
  function dueTokens(line) {
    const out = [];
    for (const m of blankCode(String(line)).matchAll(DUE_RE)) {
      if (validDate(m[1])) out.push({ from: m.index, to: m.index + m[0].length, date: m[1] });
    }
    return out;
  }

  // As etiquetas da linha (as regras estão em js/etiquetas.js)
  function lineTags(line) {
    const seen = new Map();
    for (const m of blankCode(String(line)).replace(/\$[^$\n]+\$/g, blank).matchAll(E.TAG_RE)) {
      const tag = E.cleanTag(m[2]);
      if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
    }
    return [...seen.values()];
  }

  // Item de lista com caixa: recuo e ">" de citações, marca da lista, "[ ]" ou "[x]" e o texto
  const TASK_RE = /^([ \t]*(?:>[ \t]*)*)(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\][ \t]+(.*)$/;
  // Uma linha: null se não for uma tarefa; `markAt` é a posição do carácter entre os parênteses retos
  function parseLine(raw) {
    const line = String(raw).replace(/\r$/, '');
    const m = TASK_RE.exec(line);
    if (!m) return null;
    const text = m[3].trim();
    if (!text) return null;
    const due = dueTokens(m[3])[0];
    return { done: m[2] !== ' ', text, due: due ? due.date : null, tags: lineTags(m[3]), markAt: line.indexOf('[', m[1].length) + 1 };
  }

  // Para cada linha: true se está nas propriedades do topo da nota, dentro de um bloco de código, de fórmulas
  // ou de um comentário HTML
  function hiddenLines(lines) {
    const hidden = new Array(lines.length).fill(false);
    let fence = null; // { ch, len } do bloco de código aberto, ou '$$'
    let comment = false;
    let first = 0;
    if (P && lines.length && lines[0].includes('---')) {
      first = P.parse(lines.slice(0, P.MAX_LINES + 1).join('\n')).lines;
      hidden.fill(true, 0, first);
    }
    for (let i = first; i < lines.length; i++) {
      const t = lines[i].trim();
      if (fence) {
        hidden[i] = true;
        if (fence === '$$' ? t.endsWith('$$') : new RegExp(`^\\${fence.ch}{${fence.len},}$`).test(t)) fence = null;
        continue;
      }
      if (comment) {
        hidden[i] = true;
        if (t.includes('-->')) comment = false;
        continue;
      }
      const f = /^(`{3,}|~{3,})/.exec(t);
      // Uma linha de ``` com outro ` mais à frente é código em linha, não o início de um bloco
      if (f && !(f[1][0] === '`' && t.slice(f[1].length).includes('`'))) { fence = { ch: f[1][0], len: f[1].length }; hidden[i] = true; continue; }
      if (t.startsWith('$$')) {
        hidden[i] = true;
        if (!(t.length > 2 && t.endsWith('$$'))) fence = '$$';
        continue;
      }
      const open = blankCode(lines[i]).lastIndexOf('<!--');
      if (open >= 0 && !lines[i].includes('-->', open)) {
        comment = true;
        // A linha onde o comentário abre só conta se a tarefa vier antes dele
        if (!lines[i].slice(0, open).trim()) hidden[i] = true;
      }
    }
    return hidden;
  }

  // [{ line (a começar em 1), done, text, due, tags }] das tarefas de uma nota, pela ordem em que estão
  function parseTasks(content) {
    const lines = String(content ?? '').split('\n');
    const hidden = hiddenLines(lines);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      if (hidden[i]) continue;
      const t = parseLine(lines[i]);
      if (t) out.push({ line: i + 1, done: t.done, text: t.text, due: t.due, tags: t.tags });
    }
    return out;
  }

  /**
   * Marca (ou desmarca) a tarefa que está na linha `line` e tem o texto `text`. Só muda o carácter da caixa:
   * o resto da nota (fins de linha incluídos) fica igual.
   * Devolve { content, changed } ou null se essa linha já não for essa tarefa (a nota mudou).
   */
  function setDone(content, { line, text, done = true }) {
    const src = String(content ?? '');
    const lines = src.split('\n');
    if (!Number.isInteger(line) || line < 1 || line > lines.length) return null;
    if (hiddenLines(lines)[line - 1]) return null;
    const t = parseLine(lines[line - 1]);
    if (!t || t.text !== String(text ?? '').trim()) return null;
    if (t.done === Boolean(done)) return { content: src, changed: false };
    let at = t.markAt;
    for (let i = 0; i < line - 1; i++) at += lines[i].length + 1;
    return { content: src.slice(0, at) + (done ? 'x' : ' ') + src.slice(at + 1), changed: true };
  }

  /* ---------- Grupos e filtros ---------- */

  // Onde cai uma tarefa em relação a `today`: 'overdue' (atrasada), 'today', 'week' (próximos 7 dias),
  // 'later', 'none' (sem data) ou 'past' (feita, com data já passada: uma tarefa feita não está atrasada)
  function bucketOf(task, today) {
    if (!task.due) return 'none';
    const n = diffDays(today, task.due);
    if (n < 0) return task.done ? 'past' : 'overdue';
    if (n === 0) return 'today';
    return n <= 7 ? 'week' : 'later';
  }
  const BUCKETS = ['overdue', 'today', 'week', 'later', 'none', 'past'];

  const fold = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const cleanTag = (t) => fold(String(t).trim().replace(/^#/, '').replace(/\/+$/, ''));
  const cleanFolder = (f) => fold(String(f).trim().replace(/^\/+|\/+$/g, ''));

  /**
   * A tarefa passa o filtro? filter: { status: 'open' | 'done' | 'all', tag, folder, from, to, text }
   * A etiqueta é a da linha da tarefa (apanha as subetiquetas: "projeto" apanha "projeto/markton"); a pasta
   * inclui as subpastas; `from` e `to` (AAAA-MM-DD, inclusive) deixam de fora as tarefas sem data;
   * `text` procura no texto da tarefa e no nome da nota, sem distinguir acentos nem maiúsculas.
   */
  function matchTask(task, filter = {}) {
    const { status = 'all', tag, folder, from, to, text } = filter;
    if (status === 'open' && task.done) return false;
    if (status === 'done' && !task.done) return false;
    if (tag) {
      const want = cleanTag(tag);
      if (want && !(task.tags || []).some((x) => { const k = fold(x); return k === want || k.startsWith(want + '/'); })) return false;
    }
    if (folder) {
      const want = cleanFolder(folder);
      const have = fold(task.folder || '');
      if (want && have !== want && !have.startsWith(want + '/')) return false;
    }
    if (from || to) {
      if (!task.due) return false;
      if (from && task.due < from) return false;
      if (to && task.due > to) return false;
    }
    if (text) {
      const hay = fold(task.text + ' ' + (task.name || ''));
      if (!fold(text).split(/\s+/).filter(Boolean).every((w) => hay.includes(w))) return false;
    }
    return true;
  }

  // Ordem por data (as sem data no fim), depois por nota e por linha
  function byDue(a, b) {
    if (a.due !== b.due) return !a.due ? 1 : !b.due ? -1 : a.due < b.due ? -1 : 1;
    return a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1;
  }

  // O texto de uma tarefa para mostrar numa lista: sem a data (aparece ao lado) e sem as marcas do Markdown
  function displayText(text) {
    let s = String(text);
    const tokens = dueTokens(s);
    for (let i = tokens.length - 1; i >= 0; i--) s = s.slice(0, tokens[i].from) + s.slice(tokens[i].to);
    s = s
      // (sem "[" nem "(" lá dentro: cada tentativa pára na abertura seguinte, sem tempo quadrático)
      .replace(/!?\[\[([^[\]|\n]*)\|([^[\]\n]*)\]\]/g, '$2')
      .replace(/!?\[\[([^[\]\n]*)\]\]/g, '$1')
      .replace(/!?\[([^[\]\n]*)\]\([^()\n]*\)/g, '$1')
      .replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/g, '$2')
      .replace(/(?<![\p{L}\p{N}*_])([*_])(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}])/gu, '$2')
      .replace(/(`+)([^`\n]*?)\1/g, '$2')
      .replace(/[ \t]+/g, ' ')
      .trim();
    return s || String(text).trim();
  }

  return { isoDate, validDate, addDays, diffDays, dueLabel, dueLong, dueTokens, parseLine, hiddenLines, parseTasks, setDone, bucketOf, BUCKETS, matchTask, byDue, displayText };
});
