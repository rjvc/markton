/* Markton: propriedades das notas, escritas no topo em frontmatter YAML (entre duas linhas "---"). O mesmo ficheiro
 * serve o servidor e o cliente (window.MarktonPropriedades): a app, a API e o MCP leem as notas
 * com as mesmas regras.
 *
 * Só o subconjunto simples do YAML: uma propriedade por linha ("chave: valor"), com texto, números, datas
 * (AAAA-MM-DD), verdadeiro/falso (true, false) e listas ("[a, b]" numa linha, ou um "- item" por linha).
 * Texto entre aspas ("…" ou '…') é sempre texto. "# comentário" é ignorado. O que não couber nisto (valores com
 * várias linhas, mapas dentro de mapas, âncoras) não é lido: fica assinalado em `errors`, e a nota nunca é reescrita.
 * O bloco só conta como propriedades se começar na primeira linha, estiver fechado e tiver pelo menos uma
 * propriedade válida (uma nota que começa por uma linha horizontal "---" continua a ser só isso). */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./i18n.js') : root.MarktonI18n);
  if (node) module.exports = api;
  else root.MarktonPropriedades = api;
})(typeof self !== 'undefined' ? self : this, (I18N) => {
  'use strict';

  const MAX_LINES = 500; // o bloco tem de fechar até aqui (não se percorre uma nota enorme à procura do fim)
  const KEY = '[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_ -]*[\\p{L}\\p{N}_-])?';
  const KEY_RE = new RegExp(`^(${KEY})[ \\t]*:(?:[ \\t]+(.*))?$`, 'u');
  const KEY_ONLY_RE = new RegExp(`^${KEY}$`, 'u');
  const ITEM_RE = /^([ \t]*)-(?:[ \t]+(.*))?$/;
  const NUM_RE = /^[-+]?(?:0|[1-9]\d*)(?:\.\d+)?$/;
  const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const TAG_KEYS = new Set(['tags', 'tag', 'etiquetas', 'etiqueta']);
  const TAG_RE = /^[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*$/u;

  // Sem acentos e em minúsculas: as chaves e os valores comparam-se assim ("Estado" é o mesmo que "estado")
  const fold = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  // AAAA-MM-DD de um dia que existe
  function validDate(s) {
    const m = typeof s === 'string' ? DATE_RE.exec(s) : null;
    if (!m) return false;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
  }
  // Uma data para mostrar, na língua da app (ou na de `tr`): "15 jan 2026", "Jan 15, 2026". Na nota fica sempre
  // AAAA-MM-DD.
  const fmtDate = (iso, tr = I18N) => {
    const [y, m, d] = iso.split('-');
    return tr.t('propriedades.data', { dia: Number(d), mes: tr.meses('short')[Number(m) - 1].replace(/\.$/, ''), ano: String(Number(y)) });
  };

  /* ---------- Valores ---------- */

  // Um valor simples sem aspas: nada, verdadeiro/falso, número, data ou texto
  function classify(text) {
    const b = String(text).trim();
    if (b === '' || /^(?:null|Null|NULL|~)$/.test(b)) return { value: null, type: 'empty' };
    if (/^(?:true|True|TRUE)$/.test(b)) return { value: true, type: 'boolean' };
    if (/^(?:false|False|FALSE)$/.test(b)) return { value: false, type: 'boolean' };
    if (NUM_RE.test(b)) {
      const x = Number(b);
      if (Number.isFinite(x) && (b.includes('.') || Number.isSafeInteger(x))) return { value: x, type: 'number' };
    }
    if (validDate(b)) return { value: b, type: 'date' };
    return { value: b, type: 'text' };
  }

  // Texto entre aspas a começar em s[i]: { value, end } (end: a seguir à aspa que fecha) ou null se não fechar
  function readQuoted(s, i) {
    const q = s[i];
    let out = '';
    for (let k = i + 1; k < s.length; k++) {
      const c = s[k];
      if (q === '"' && c === '\\' && k + 1 < s.length) {
        const n = s[++k];
        out += n === 'n' ? '\n' : n === 't' ? '\t' : n;
        continue;
      }
      if (c === q) {
        if (q === "'" && s[k + 1] === "'") { out += "'"; k++; continue; }
        return { value: out, end: k + 1 };
      }
      out += c;
    }
    return null;
  }
  // O que pode vir depois de um valor fechado (aspas, lista): nada, ou um comentário
  const onlyComment = (rest) => !rest.trim() || /^[ \t]+#/.test(rest);

  // Lista numa linha: "[a, "b, c", 3]"
  function readFlow(s) {
    const items = [];
    let i = 1;
    for (;;) {
      while (s[i] === ' ' || s[i] === '\t') i++;
      if (i >= s.length) return { error: 'propriedades.listaAberta' };
      if (s[i] === ']') break;
      if (s[i] === '"' || s[i] === "'") {
        const q = readQuoted(s, i);
        if (!q) return { error: 'propriedades.aspas' };
        items.push(q.value);
        i = q.end;
      } else {
        let k = i;
        while (k < s.length && s[k] !== ',' && s[k] !== ']') k++;
        const text = s.slice(i, k).trim();
        if (!text || /[[{}]/.test(text)) return { error: 'propriedades.listaSimples' };
        items.push(classify(text).value);
        i = k;
      }
      while (s[i] === ' ' || s[i] === '\t') i++;
      if (s[i] === ',') { i++; continue; }
      if (s[i] !== ']') return { error: i >= s.length ? 'propriedades.listaAberta' : 'propriedades.virgula' };
    }
    if (!onlyComment(s.slice(i + 1))) return { error: 'propriedades.depoisDaLista' };
    return { value: items, type: 'list', style: 'flow', len: i + 1 };
  }

  // O valor escrito a seguir a "chave:" (ou a "- "): { value, type, style, len } ou { error }
  // `len` é o comprimento do valor no texto (sem o comentário nem os espaços do fim)
  function scanValue(raw) {
    const s = String(raw);
    if (!s.trim() || s[0] === '#') return { value: null, type: 'empty', style: 'empty', len: 0 };
    const c = s[0];
    if (c === '"' || c === "'") {
      const q = readQuoted(s, 0);
      if (!q) return { error: 'propriedades.aspas' };
      if (!onlyComment(s.slice(q.end))) return { error: 'propriedades.depoisDasAspas' };
      return { value: q.value, type: 'text', style: c === '"' ? 'double' : 'single', len: q.end };
    }
    if (c === '[') return readFlow(s);
    if ('{|>&*!%@`'.includes(c)) return { error: 'propriedades.soSimples' };
    const cut = s.search(/[ \t]#/);
    const body = (cut < 0 ? s : s.slice(0, cut)).replace(/[ \t]+$/, '');
    return { ...classify(body), style: 'plain', len: body.length };
  }

  /* ---------- Ler ---------- */

  const none = () => ({ has: false, start: 0, end: 0, closeFrom: 0, lines: 0, entries: [], props: {}, errors: [] });

  /**
   * As propriedades de uma nota.
   * { has, start, end, closeFrom, lines, entries, props, errors }
   *   has: há um bloco de propriedades; start/end: onde começa e acaba no texto (end já depois da linha que fecha);
   *   closeFrom: onde começa a linha "---" que fecha; lines: quantas linhas ocupa;
   *   entries: [{ key, value, type, style, raw, line, lineTo, … }] pela ordem em que estão escritas
   *     type: 'text' | 'number' | 'date' | 'boolean' | 'list' | 'empty'; line: a linha na nota (a primeira é a 1);
   *   props: { chave: valor } (se uma chave se repetir, vale a primeira);
   *   errors: [{ line, text, message }] das linhas que não foram lidas.
   */
  // `t`: o tradutor das mensagens dos erros (por omissão, o da língua da app)
  function parse(content, t = I18N.t) {
    const src = typeof content === 'string' ? content : String(content ?? '');
    const start = src.charCodeAt(0) === 0xFEFF ? 1 : 0;
    if (src.slice(start, start + 3) !== '---') return none();
    const entries = [];
    const errors = [];
    let current = null; // a propriedade sem valor na linha, que pode ter "- itens" por baixo
    let closeFrom = -1;
    let end = 0;
    let n = 0;
    for (let pos = start; n < MAX_LINES; n++) {
      const nl = src.indexOf('\n', pos);
      let text = src.slice(pos, nl < 0 ? src.length : nl);
      if (text.endsWith('\r')) text = text.slice(0, -1);
      if (n === 0) {
        if (!/^---[ \t]*$/.test(text)) return none();
      } else if (/^---[ \t]*$/.test(text)) {
        closeFrom = pos;
        end = nl < 0 ? src.length : nl + 1;
        n++;
        break;
      } else if (text.trim() && !/^[ \t]*#/.test(text)) {
        const stop = nl < 0 ? src.length : nl + 1;
        const km = KEY_RE.exec(text);
        const im = km ? null : ITEM_RE.exec(text);
        if (km) {
          const raw = km[2] ?? '';
          const colon = text.indexOf(':', km[1].length);
          const v = scanValue(raw);
          current = null;
          if (v.error) errors.push({ line: n + 1, text, message: t(v.error) });
          else {
            const from = v.style === 'empty' ? pos + colon + 1 : pos + text.length - raw.length;
            const entry = {
              key: km[1], value: v.value, type: v.type, style: v.style, raw: raw.slice(0, v.len),
              line: n + 1, lineTo: n + 1, from, to: from + v.len, lineFrom: pos, keyEnd: pos + text.length, blockTo: pos + text.length, stop
            };
            entries.push(entry);
            if (v.style === 'empty') current = entry;
          }
        } else if (im && current) {
          const v = scanValue(im[2] ?? '');
          if (v.error || v.type === 'list') errors.push({ line: n + 1, text, message: t(v.error || 'propriedades.listaSimples') });
          else {
            if (current.style !== 'block') Object.assign(current, { style: 'block', type: 'list', value: [], items: [], indent: im[1] });
            current.value.push(v.value);
            current.items.push({ line: n + 1, from: pos, to: pos + text.length });
            Object.assign(current, { lineTo: n + 1, blockTo: pos + text.length, stop });
          }
        } else {
          errors.push({ line: n + 1, text, message: t(/^[ \t]/.test(text) ? 'propriedades.soSimples' : 'propriedades.naoChaveValor') });
          current = null;
        }
      }
      if (nl < 0) break;
      pos = nl + 1;
    }
    if (closeFrom < 0 || !entries.length) return none();
    const props = new Map();
    for (const e of entries) {
      if ([...props.keys()].some((k) => fold(k) === fold(e.key))) errors.push({ line: e.line, text: e.key, message: t('propriedades.repetida') });
      else props.set(e.key, e.value);
    }
    errors.sort((a, b) => a.line - b.line);
    // fromEntries cria sempre propriedades próprias (uma chave "__proto__" não mexe no protótipo)
    return { has: true, start, end, closeFrom, lines: n, entries, props: Object.fromEntries(props), errors };
  }

  // A nota com o bloco de propriedades trocado por espaços (as posições e as linhas mantêm-se): é o texto onde
  // se procuram tarefas, etiquetas, menções e títulos, que não contam dentro das propriedades
  function mask(content) {
    const src = String(content ?? '');
    const fm = parse(src);
    return fm.has ? src.slice(0, fm.end).replace(/[^\n]/g, ' ') + src.slice(fm.end) : src;
  }
  // A nota sem o bloco de propriedades (o que vai para a página pública)
  function body(content) {
    const src = String(content ?? '');
    const fm = parse(src);
    return fm.has ? src.slice(fm.end) : src;
  }

  // O valor de uma chave, sem distinguir maiúsculas nem acentos (undefined se a nota não a tiver)
  function lookup(props, key) {
    if (!props) return undefined;
    if (Object.hasOwn(props, key)) return props[key];
    const want = fold(key);
    for (const k of Object.keys(props)) if (fold(k) === want) return props[k];
    return undefined;
  }

  // As etiquetas escritas nas propriedades ("tags:" ou "etiquetas:"): uma lista, ou texto separado por vírgulas ou espaços
  function tagsOf(props) {
    const seen = new Map();
    for (const k of Object.keys(props || {})) {
      if (!TAG_KEYS.has(fold(k))) continue;
      const v = props[k];
      const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,]+/) : [];
      for (const raw of list) {
        const tag = String(raw ?? '').trim().replace(/^#/, '').replace(/[-_/]+$/, '');
        if (!tag || tag.length > 80 || !TAG_RE.test(tag) || !/[\p{L}_]/u.test(tag)) continue;
        if (!seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
      }
    }
    return [...seen.values()];
  }

  /* ---------- Mostrar e procurar ---------- */

  function typeOf(value) {
    if (Array.isArray(value)) return 'list';
    if (value === null || value === undefined || value === '') return 'empty';
    if (typeof value === 'boolean') return 'boolean';
    if (typeof value === 'number') return 'number';
    return validDate(value) ? 'date' : 'text';
  }
  // O valor em texto, para mostrar, na língua da app (ou na de `tr`, um tradutor de I18N.criar)
  function display(value, tr = I18N) {
    if (Array.isArray(value)) return value.map((v) => display(v, tr)).filter(Boolean).join(', ');
    switch (typeOf(value)) {
      case 'empty': return '';
      case 'boolean': return tr.t(value ? 'propriedades.sim' : 'propriedades.nao');
      case 'date': return fmtDate(value, tr);
      default: return String(value);
    }
  }
  // (a pesquisa aceita as palavras das duas línguas)
  const boolWord = (t) => (['true', 'sim', 'verdadeiro', 'yes'].includes(t) ? true : ['false', 'nao', 'falso', 'no'].includes(t) ? false : null);

  // Pesquisa "chave:valor": o texto procura-se dentro do valor (sem acentos nem maiúsculas); as datas pelo
  // início ("data:2026-01" apanha janeiro); números e verdadeiro/falso têm de ser iguais; nas listas basta um item.
  // Sem texto ("chave:") basta a nota ter a propriedade preenchida.
  function matchText(value, text) {
    const want = fold(String(text ?? '').trim());
    if (Array.isArray(value)) return want === '' ? value.length > 0 : value.some((v) => matchText(v, text));
    if (value === null || value === undefined || value === '') return false;
    if (want === '') return true;
    if (typeof value === 'boolean') return boolWord(want) === value;
    if (typeof value === 'number') return NUM_RE.test(want) && Number(want) === value;
    const v = fold(value);
    return validDate(String(value)) ? v.startsWith(want) : v.includes(want);
  }

  /* ---------- Escrever (só a linha da propriedade muda; o resto da nota fica como está) ---------- */

  const quote = (t) => '"' + t.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\t/g, '\\t') + '"';
  // Pode ir sem aspas? (não começa por um carácter com significado no YAML, nem tem ": " ou " #")
  function plainSafe(t, flow) {
    if (!t || t !== t.trim() || /[\n\r]/.test(t)) return false;
    if (/^[[\]{}"'|>&*!%@`#,]/.test(t) || /^[-?:](?:\s|$)/.test(t) || /^(?:---|\.\.\.)$/.test(t)) return false;
    if (/:(?:\s|$)/.test(t) || /\s#/.test(t)) return false;
    return !(flow && /[,[\]{}]/.test(t));
  }
  // O texto de um valor tal como se escreve na nota. Sem aspas sempre que possível (escrever 12, true ou
  // 2026-01-15 dá um número, verdadeiro ou uma data); se o valor já estava entre aspas, continua.
  function formatScalar(text, { style = 'plain', flow = false } = {}) {
    const t = String(text ?? '').replace(/[\r\n]+/g, ' ').trim();
    if (t === '') return '';
    if (style === 'single') return "'" + t.replace(/'/g, "''") + "'";
    if (style === 'double' || !plainSafe(t, flow)) return quote(t);
    return t;
  }
  const cleanItems = (list) => list.map((x) => String(x ?? '').replace(/[\r\n]+/g, ' ').trim()).filter(Boolean);
  const flowList = (list) => '[' + cleanItems(list).map((x) => formatScalar(x, { flow: true })).join(', ') + ']';

  const validKey = (key) => KEY_ONLY_RE.test(String(key ?? '').trim()) && String(key).trim().length <= 60;
  const entryOf = (fm, ref) => fm.entries.filter((e) => e.key === ref.key)[ref.nth || 0] || null;

  /**
   * A alteração a fazer na nota para a propriedade passar a ter este valor: { from, to, insert }, ou null se a
   * propriedade não existir. `ref`: { key, nth } (a n-ésima com essa chave; por omissão a primeira).
   * `value`: texto (como se escreveria na nota), true/false, ou uma lista de textos.
   */
  function setValue(content, ref, value) {
    const src = String(content ?? '');
    const e = entryOf(parse(src), ref);
    if (!e) return null;
    let insert;
    if (Array.isArray(value)) {
      const items = cleanItems(value);
      if (e.style === 'block') {
        // Uma lista com um item por linha continua assim (com o mesmo recuo); sem itens, ficam só a chave
        if (!items.length) return { from: e.keyEnd, to: e.blockTo, insert: '' };
        return { from: e.items[0].from, to: e.blockTo, insert: items.map((x) => `${e.indent}- ${formatScalar(x)}`).join('\n') };
      }
      insert = flowList(items);
    } else if (typeof value === 'boolean') insert = String(value);
    else insert = formatScalar(value, { style: e.style === 'double' || e.style === 'single' ? e.style : 'plain' });
    const from = e.style === 'block' ? e.keyEnd : e.from;
    const to = e.style === 'block' ? e.blockTo : e.to;
    return { from, to, insert: (insert && src[from - 1] === ':' ? ' ' : '') + insert };
  }

  // Junta uma propriedade no fim do bloco (ou cria o bloco no topo da nota). null se a chave não for válida
  function add(content, key, value = '') {
    const src = String(content ?? '');
    const k = String(key ?? '').trim();
    if (!validKey(k)) return null;
    const v = Array.isArray(value) ? flowList(value) : typeof value === 'boolean' ? String(value) : formatScalar(value);
    const line = k + ':' + (v ? ' ' + v : '') + '\n';
    const fm = parse(src);
    if (fm.has) return { from: fm.closeFrom, to: fm.closeFrom, insert: line };
    const at = src.charCodeAt(0) === 0xFEFF ? 1 : 0;
    const rest = src.slice(at);
    return { from: at, to: at, insert: '---\n' + line + '---\n' + (rest && !/^\r?\n/.test(rest) ? '\n' : '') };
  }

  // Tira uma propriedade (as linhas dela). Se era a única, sai o bloco inteiro
  function remove(content, ref) {
    const fm = parse(String(content ?? ''));
    const e = entryOf(fm, ref);
    if (!e) return null;
    if (fm.entries.length === 1) return { from: fm.start, to: fm.end, insert: '' };
    return { from: e.lineFrom, to: e.stop, insert: '' };
  }

  const apply = (content, change) => (change ? String(content).slice(0, change.from) + change.insert + String(content).slice(change.to) : String(content));

  return { parse, mask, body, lookup, tagsOf, typeOf, display, fmtDate, validDate, matchText, classify, formatScalar, validKey, setValue, add, remove, apply, fold, MAX_LINES };
});
