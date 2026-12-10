/* Markton: escrever no texto formatado (live preview) para o CodeMirror.
 * O documento continua a ser o Markdown tal como está escrito; só muda a forma de o mostrar:
 * fora das linhas com o cursor, as marcas (#, **, `, [](), >) escondem-se e imagens, fórmulas,
 * diagramas e tabelas aparecem desenhados. Na linha (ou bloco) onde está o cursor vê-se o Markdown. */
(() => {
  'use strict';
  const { StateField, EditorView, Decoration, WidgetType, syntaxTree } = window.CM;
  // Os textos vêm de public/i18n (livepreview.*), na língua da app
  const { t } = window.MarktonI18n;

  const { escapeHtml } = window.MarktonMarkdown;
  function tex(src, displayMode) {
    if (!window.katex) return escapeHtml(src);
    try { return katex.renderToString(src, { displayMode, throwOnError: false, output: 'htmlAndMathml', trust: false }); } catch (e) { return `<span class="render-error">${escapeHtml(e.message || e)}</span>`; }
  }

  // Com o que se mexe dentro de um bloco desenhado (ligações, caixas das tarefas de uma vista, campos das propriedades)
  const INTERACTIVE = 'a[href], input, button, select, textarea, label';
  // Clicar num elemento desenhado põe o cursor no início dele (e assim aparece o Markdown)
  function revealOnMouseDown(dom, view) {
    dom.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest(INTERACTIVE)) return;
      e.preventDefault();
      const pos = view.posAtDOM(dom);
      view.dispatch({ selection: { anchor: pos } });
      view.focus();
    });
  }

  class BulletWidget extends WidgetType {
    eq() { return true; }
    toDOM() { const s = document.createElement('span'); s.className = 'cm-lp-bullet'; s.textContent = '•'; return s; }
  }

  class TaskWidget extends WidgetType {
    constructor(checked) { super(); this.checked = checked; }
    eq(o) { return o.checked === this.checked; }
    toDOM(view) {
      const c = document.createElement('input');
      c.type = 'checkbox';
      c.className = 'cm-lp-task';
      c.checked = this.checked;
      c.setAttribute('aria-label', t(this.checked ? 'livepreview.tarefaFeita' : 'livepreview.tarefaPorFazer'));
      c.addEventListener('mousedown', (e) => {
        e.preventDefault();
        if (!view.state.facet(EditorView.editable)) return;
        const pos = view.posAtDOM(c);
        const cur = view.state.sliceDoc(pos + 1, pos + 2);
        view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: cur === ' ' ? 'x' : ' ' }, userEvent: 'input' });
      });
      return c;
    }
    ignoreEvent() { return true; }
  }

  // A data de uma tarefa (📅 AAAA-MM-DD ou @AAAA-MM-DD), como na pré-visualização: uma pequena etiqueta
  class DueWidget extends WidgetType {
    constructor(date, done, today) { super(); this.date = date; this.done = done; this.today = today; }
    eq(o) { return o.date === this.date && o.done === this.done && o.today === this.today; }
    toDOM(view) {
      const chip = window.MarktonMarkdown.dueChip(this.date, this.done, this.today);
      chip.classList.add('cm-lp-due');
      revealOnMouseDown(chip, view);
      return chip;
    }
    ignoreEvent() { return true; }
  }

  class HrWidget extends WidgetType {
    eq() { return true; }
    toDOM() { const s = document.createElement('span'); s.className = 'cm-lp-hr'; return s; }
  }

  // Botão de copiar código (js/markdown.js): copia o texto guardado no widget, sem mexer no cursor nem no documento.
  // Se não der para copiar, seleciona o código no editor (from/to: em relação ao sítio do widget) para o Ctrl+C.
  function copyButton(view, widget, dom, inline) {
    const btn = window.MarktonMarkdown.copyButton(inline);
    btn.classList.add('cm-lp-copy');
    // o mousedown não chega ao editor: nem o cursor salta para o bloco nem o editor perde o foco
    btn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      window.MarktonMarkdown.copyCode(btn, {
        text: widget.text,
        select: () => {
          const pos = view.posAtDOM(dom);
          view.dispatch({ selection: { anchor: pos + widget.from, head: pos + widget.to } });
          view.focus();
        }
      });
    });
    return btn;
  }
  // A primeira linha de um bloco ``` (fora do cursor): a língua e o botão de copiar
  class CodeHeadWidget extends WidgetType {
    constructor(lang, text, from, to) { super(); this.lang = lang; this.text = text; this.from = from; this.to = to; }
    eq(o) { return o.lang === this.lang && o.text === this.text && o.from === this.from && o.to === this.to; }
    toDOM(view) {
      const head = document.createElement('span');
      head.className = 'cm-lp-codehead';
      const s = document.createElement('span');
      s.className = 'cm-lp-lang';
      s.textContent = this.lang || t('livepreview.codigo');
      head.append(s, copyButton(view, this, head, false));
      return head;
    }
    ignoreEvent() { return true; }
  }
  // Código com três ou mais crases no meio do texto (```assim```): um botão pequeno logo a seguir
  class InlineCopyWidget extends WidgetType {
    constructor(text, from, to) { super(); this.text = text; this.from = from; this.to = to; }
    eq(o) { return o.text === this.text && o.from === this.from && o.to === this.to; }
    toDOM(view) {
      const wrap = document.createElement('span');
      wrap.className = 'cm-lp-copywrap';
      wrap.append(copyButton(view, this, wrap, true));
      return wrap;
    }
    ignoreEvent() { return true; }
  }
  // O texto de um bloco ```: as linhas entre as cercas, sem o recuo (ou o "> ") que a cerca de abertura tem antes
  function fencedText(doc, first, last, closed, prefix) {
    const lines = [];
    const end = closed ? last - 1 : last;
    for (let l = first + 1; l <= end; l++) {
      const text = doc.line(l).text;
      if (text.startsWith(prefix)) lines.push(text.slice(prefix.length));
      else { const ws = text.length - text.trimStart().length; lines.push(text.slice(Math.min(ws, prefix.length))); }
    }
    return { text: lines.join('\n'), from: first + 1 <= end ? doc.line(first + 1).from : null, to: first + 1 <= end ? doc.line(end).to : null };
  }
  // O que se copia de `código` no meio do texto: como no CommonMark, as mudanças de linha passam a espaços e tira-se
  // um espaço de cada lado (se os houver dos dois lados e o código não for só espaços)
  function inlineText(s) {
    const v = s.replace(/\r?\n/g, ' ');
    return /^ .*[^ ].* $/.test(v) || /^ [^ ] $/.test(v) ? v.slice(1, -1) : v;
  }

  class ImageWidget extends WidgetType {
    // mode: o que fazer às imagens de outros sites ('sempre', 'pedir' ou 'nunca')
    constructor(src, alt, mode) { super(); this.src = src; this.alt = alt; this.mode = mode; }
    eq(o) { return o.src === this.src && o.alt === this.alt && o.mode === this.mode; }
    toDOM(view) {
      const FM = window.MarktonMarkdown;
      const ph = FM && FM.externalImage(this.src, this.alt, this.mode);
      if (ph) {
        // o botão (ou o aviso) fica dentro de um invólucro: ao mostrar a imagem só muda o que está lá dentro
        const wrap = document.createElement('span');
        wrap.className = 'cm-lp-imgwrap';
        wrap.append(ph);
        if (ph.tagName !== 'BUTTON') revealOnMouseDown(wrap, view);
        return wrap;
      }
      const img = document.createElement('img');
      img.className = 'cm-lp-img';
      img.src = this.src;
      img.alt = this.alt;
      img.loading = 'lazy';
      img.addEventListener('load', () => view.requestMeasure());
      revealOnMouseDown(img, view);
      return img;
    }
    ignoreEvent() { return true; }
  }

  class PdfWidget extends WidgetType {
    constructor(src, name) { super(); this.src = src; this.name = name; }
    eq(o) { return o.src === this.src && o.name === this.name; }
    toDOM(view) {
      const box = window.MarktonMarkdown.pdfBox(this.src, this.name);
      box.classList.add('cm-lp-pdf');
      // Clicar no cabeçalho (fora de "Abrir") mostra o markdown
      revealOnMouseDown(box.querySelector('.pdf-name'), view);
      box.querySelector('iframe').addEventListener('load', () => view.requestMeasure());
      return box;
    }
    ignoreEvent() { return true; }
  }

  class MathWidget extends WidgetType {
    constructor(src, display) { super(); this.src = src; this.display = display; }
    eq(o) { return o.src === this.src && o.display === this.display; }
    toDOM(view) {
      const el = document.createElement(this.display ? 'div' : 'span');
      el.className = this.display ? 'cm-lp-block cm-lp-math' : 'cm-lp-math-inline';
      el.innerHTML = tex(this.src, this.display);
      revealOnMouseDown(el, view);
      return el;
    }
    ignoreEvent() { return true; }
  }

  // Tabelas e diagramas: desenhados pelo mesmo motor da pré-visualização (assíncrono, com cache)
  const blockCache = new Map();
  let blockGen = 0;
  class RenderedWidget extends WidgetType {
    // fresh: volta a desenhar mesmo com cache (notas embutidas e vistas: o conteúdo muda noutras notas)
    // gen: muda quando o que o bloco mostra pode ter mudado sem o texto dele mudar (vistas)
    constructor(src, render, fresh = false, gen = 0) { super(); this.src = src; this.render = render; this.fresh = fresh; this.gen = gen; }
    eq(o) { return o.src === this.src && o.gen === this.gen; }
    get estimatedHeight() { return blockCache.has(this.src) ? -1 : 80; }
    toDOM(view) {
      const el = document.createElement('div');
      el.className = 'cm-lp-block sheet';
      // O bloco já vem sanitizado e em nós do DOM: copiam-se os nós, sem voltar a passar por HTML em texto
      const fill = (root) => el.replaceChildren(...[...root.childNodes].map((n) => n.cloneNode(true)));
      // a cache só serve enquanto as imagens de outros sites à vista forem as mesmas
      const gen = window.MarktonMarkdown ? window.MarktonMarkdown.externalGen() : 0;
      if (gen !== blockGen) { blockCache.clear(); blockGen = gen; }
      const cached = blockCache.get(this.src);
      if (cached != null) fill(cached);
      if (cached == null || this.fresh) {
        if (cached == null) {
          const loading = document.createElement('div');
          loading.className = 'cm-lp-loading';
          loading.textContent = t('livepreview.aDesenhar');
          el.replaceChildren(loading);
        }
        Promise.resolve(this.render(this.src)).then((root) => {
          if (blockCache.size > 200) blockCache.clear();
          blockCache.set(this.src, root);
          fill(root);
          view.requestMeasure();
        }).catch(() => { el.textContent = this.src; });
      }
      revealOnMouseDown(el, view);
      return el;
    }
    ignoreEvent() { return true; }
  }

  // As propriedades da nota (o bloco "---" do topo) numa tabela onde os valores se editam no sítio. Cada alteração
  // mexe só na linha dessa propriedade (MarktonPropriedades.setValue): o resto da nota fica como está escrito
  let propsSeq = 0;
  const TAG_KEYS = ['tags', 'tag', 'etiquetas', 'etiqueta'];
  class PropsWidget extends WidgetType {
    // `canEdit` (o editor aceita escrita) faz parte do que a tabela mostra (campos ativos, botões de tirar e de
    // juntar): uma nota abre-se com o editor ainda só de leitura, e a tabela tem de ser desenhada outra vez quando
    // ele passa a aceitar escrita. (O nome `editable` já é da WidgetType.)
    constructor(src, opts, canEdit) { super(); this.src = src; this.opts = opts; this.canEdit = canEdit; }
    eq(o) { return o.src === this.src && o.canEdit === this.canEdit; }
    get estimatedHeight() { return -1; }
    static kind(e) { return e.type === 'boolean' ? 'bool' : e.type === 'date' ? 'date' : e.type === 'list' ? 'list' : 'text'; }
    static shown(e) {
      if (e.type === 'boolean') return e.value;
      if (e.type === 'list') return e.value.map((v) => (v === null ? '' : String(v))).join(', ');
      if (e.type === 'empty') return '';
      return e.style === 'plain' ? e.raw : String(e.value);
    }
    // muda quando as linhas da tabela deixam de ser as mesmas (aí desenha-se tudo de novo)
    static sig(fm, editable) {
      return JSON.stringify([editable, fm.entries.map((e) => [e.key, PropsWidget.kind(e)]), fm.errors.map((e) => [e.line, e.text, e.message])]);
    }
    toDOM(view) {
      const el = document.createElement('div');
      el.className = 'cm-lp-block cm-lp-props';
      this.fill(el, view);
      // Clicar fora dos campos mostra as propriedades em texto
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target.closest(INTERACTIVE)) return;
        e.preventDefault();
        PropsWidget.reveal(view);
      });
      return el;
    }
    // O mesmo elemento serve enquanto as linhas forem as mesmas: só mudam os valores (o campo onde se está a
    // escrever não perde o foco)
    updateDOM(dom, view) {
      if (!dom.classList || !dom.classList.contains('cm-lp-props')) return false;
      const P = window.MarktonPropriedades;
      const fm = P.parse(this.src);
      if (dom.dataset.sig !== PropsWidget.sig(fm, view.state.facet(EditorView.editable))) { this.fill(dom, view); return true; }
      const fields = dom.querySelectorAll('.prop-value');
      fm.entries.forEach((e, i) => {
        const f = fields[i];
        if (!f) return;
        // (a data por extenso acompanha sempre o texto, mesmo a do campo onde se está: é a que se vê ao sair dele)
        if (f.type === 'date') f.nextElementSibling.textContent = P.fmtDate(e.value);
        if (f === document.activeElement) return;
        const v = PropsWidget.shown(e);
        if (f.type === 'checkbox') f.checked = v;
        else if (f.value !== v) f.value = v;
      });
      return true;
    }
    static reveal(view) {
      const doc = view.state.doc;
      view.dispatch({ selection: { anchor: doc.lines > 1 ? doc.line(2).from : 0 }, scrollIntoView: true });
      view.focus();
    }
    fill(el, view) {
      const P = window.MarktonPropriedades;
      const opts = this.opts;
      const fm = P.parse(this.src);
      const editable = view.state.facet(EditorView.editable);
      el.dataset.sig = PropsWidget.sig(fm, editable);
      const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
      // a alteração é sempre calculada sobre o texto de agora (a tabela pode ser mais antiga do que ele)
      const change = (make) => {
        if (!view.state.facet(EditorView.editable)) return false;
        const text = view.state.doc.toString();
        const c = make(text);
        if (!c || text.slice(c.from, c.to) === c.insert) return false;
        view.dispatch({ changes: c, userEvent: 'input' });
        return true;
      };
      const suggest = (input, values) => {
        input.addEventListener('focus', () => {
          const list = values().filter((v) => v !== '' && v != null).slice(0, 200);
          if (!list.length) return;
          let dl = input.list;
          if (!dl) { dl = mk('datalist'); dl.id = 'cm-lp-props-' + (++propsSeq); input.after(dl); input.setAttribute('list', dl.id); }
          dl.replaceChildren(...list.map((v) => Object.assign(document.createElement('option'), { value: String(v) })));
        });
      };

      const rows = mk('div', 'props-rows');
      const count = new Map();
      for (const e of fm.entries) {
        const nth = count.get(e.key) || 0;
        count.set(e.key, nth + 1);
        const ref = { key: e.key, nth };
        const kind = PropsWidget.kind(e);
        const row = mk('div', 'prop prop-' + kind);
        const id = 'cm-lp-prop-' + (++propsSeq);
        const label = mk('label', 'prop-key', e.key);
        label.htmlFor = id;
        label.title = e.key;
        const input = mk('input', 'prop-value');
        input.id = id;
        input.disabled = !editable;
        const shown = PropsWidget.shown(e);
        if (kind === 'bool') {
          input.type = 'checkbox';
          input.checked = shown;
          input.addEventListener('change', () => change((text) => P.setValue(text, ref, input.checked)));
        } else {
          input.type = kind === 'date' ? 'date' : 'text';
          input.value = shown;
          input.spellcheck = false;
          input.autocomplete = 'off';
          input.setAttribute('autocorrect', 'off');
          input.setAttribute('autocapitalize', 'off');
          input.placeholder = kind === 'list' ? t('livepreview.valoresVirgulas') : '—';
          const commit = () => change((text) => P.setValue(text, ref, kind === 'list' ? input.value.split(',') : input.value));
          input.addEventListener('change', commit);
          input.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
            if (ev.key === 'Escape') { ev.preventDefault(); input.value = PropsWidget.shown(P.parse(view.state.doc.toString()).entries.filter((x) => x.key === ref.key)[ref.nth] || e); view.focus(); }
          });
          if (kind === 'text' && opts.propValues) suggest(input, () => opts.propValues(e.key));
          if (kind === 'list' && TAG_KEYS.includes(P.fold(e.key))) input.placeholder = t('livepreview.etiquetasVirgulas');
        }
        const tags = kind === 'list' && TAG_KEYS.includes(P.fold(e.key)) && Array.isArray(e.value) && e.value.some((v) => v !== null && v !== '');
        const cell = mk('div', kind === 'date' ? 'prop-cell prop-date' : tags ? 'prop-cell prop-tags' : 'prop-cell');
        cell.append(input);
        // a data por extenso, como na leitura («15 dez 2026»): fica por cima do campo enquanto não se está a editá-lo
        if (kind === 'date') cell.append(mk('span', 'prop-date-text', P.fmtDate(e.value)));
        // as etiquetas, em pílula, também por cima do campo (ao editar, o texto separado por vírgulas)
        if (tags) {
          const pills = mk('span', 'prop-tags-text');
          e.value.filter((v) => v !== null && v !== '').forEach((v) => pills.append(mk('span', 'tag', '#' + String(v).replace(/^#/, ''))));
          cell.append(pills);
        }
        row.append(label, cell);
        if (editable) {
          const del = mk('button', 'prop-del', '×');
          del.type = 'button';
          del.title = t('livepreview.tirar');
          del.setAttribute('aria-label', t('livepreview.tirarPropriedade', { nome: e.key }));
          del.addEventListener('click', () => change((text) => P.remove(text, ref)));
          row.append(del);
        }
        rows.append(row);
      }
      for (const err of fm.errors) {
        const row = mk('div', 'prop prop-error');
        const cell = mk('div', 'prop-cell');
        cell.append(mk('code', '', err.text.trim()), ' ' + err.message);
        row.append(mk('span', 'prop-key', t('markdown.linha', { n: err.line })), cell);
        rows.append(row);
      }

      const foot = mk('div', 'props-foot');
      const raw = mk('button', 'prop-raw', t('livepreview.editarTexto'));
      raw.type = 'button';
      raw.title = t('livepreview.editarTextoDica');
      raw.addEventListener('click', () => PropsWidget.reveal(view));
      if (editable) {
        const add = mk('button', 'prop-add', t('livepreview.juntarPropriedade'));
        add.type = 'button';
        const form = mk('div', 'prop-new');
        form.hidden = true;
        const key = mk('input', 'prop-new-key');
        const value = mk('input', 'prop-new-value');
        for (const [f, ph, lbl] of [[key, t('livepreview.nome'), t('livepreview.nomeNova')], [value, t('livepreview.valor'), t('livepreview.valorNova')]]) {
          f.type = 'text';
          f.placeholder = ph;
          f.spellcheck = false;
          f.autocomplete = 'off';
          f.setAttribute('autocorrect', 'off');
          f.setAttribute('autocapitalize', 'off');
          f.setAttribute('aria-label', lbl);
        }
        const ok = mk('button', 'prop-new-ok', t('livepreview.juntar'));
        ok.type = 'button';
        const msg = mk('span', 'prop-new-msg');
        msg.setAttribute('role', 'status');
        if (opts.propKeys) suggest(key, () => { const have = new Set(fm.entries.map((e) => P.fold(e.key))); return opts.propKeys().filter((k) => !have.has(P.fold(k))); });
        if (opts.propValues) suggest(value, () => (key.value.trim() ? opts.propValues(key.value.trim()) : []));
        const close = () => { form.hidden = true; add.hidden = false; key.value = ''; value.value = ''; msg.textContent = ''; };
        const submit = () => {
          const k = key.value.trim();
          const now = P.parse(view.state.doc.toString());
          if (!P.validKey(k)) { msg.textContent = t('livepreview.nomeInvalido'); key.focus(); return; }
          if (now.entries.some((e) => P.fold(e.key) === P.fold(k))) { msg.textContent = t('livepreview.jaTem'); key.focus(); return; }
          change((text) => P.add(text, k, value.value));
        };
        add.addEventListener('click', () => { add.hidden = true; form.hidden = false; key.focus(); });
        ok.addEventListener('click', submit);
        for (const f of [key, value]) {
          f.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') { ev.preventDefault(); if (f === key && !value.value) value.focus(); else submit(); }
            if (ev.key === 'Escape') { ev.preventDefault(); close(); }
          });
        }
        form.append(key, value, ok, msg);
        foot.append(add, form);
      }
      foot.append(raw);
      // a moldura fica num elemento de dentro: as margens de um bloco não contam para a altura que o editor mede
      const box = mk('div', 'props-box');
      box.append(rows, foot);
      el.replaceChildren(box);
    }
    ignoreEvent() { return true; }
  }

  const WIKI_RE = /\[\[([^[\]\n|]+)(?:\|([^[\]\n]*))?\]\]/g;
  const MATH_INLINE_RE = /(^|[^\\$])\$(?=\S)([^$\n]*?\S)\$(?!\d)/g;

  function build(state, opts) {
    const doc = state.doc;
    const tree = syntaxTree(state);
    const ranges = state.selection.ranges;
    const focused = opts.hasFocus();
    const activeLines = new Set();
    if (focused) {
      for (const r of ranges) {
        for (let n = doc.lineAt(r.from).number; n <= doc.lineAt(r.to).number; n++) activeLines.add(n);
      }
    }
    const lineActive = (pos) => activeLines.has(doc.lineAt(pos).number);
    const touches = (from, to) => focused && ranges.some((r) => r.from <= to && r.to >= from);

    const decos = [];
    const blocks = []; // [from, to] substituídos por um desenho: nada lá dentro leva outras decorações
    const code = []; // código (os $ e [[ ]] lá dentro não contam)
    const callouts = []; // callouts mostrados como texto (com o cursor lá dentro): não levam o aspeto de citação
    const inside = (list, from, to) => list.some(([a, b]) => from < b && to > a);
    const lineClass = (pos, cls) => decos.push(Decoration.line({ class: cls }).range(doc.lineAt(pos).from));
    const hide = (from, to) => { if (to > from) decos.push(Decoration.replace({}).range(from, to)); };
    const blockWidget = (from, to, widget) => {
      blocks.push([from, to]);
      decos.push(Decoration.replace({ widget, block: true }).range(from, to));
    };

    // Propriedades (o bloco "---" do topo): fora dele, uma tabela onde se editam os valores; com o cursor lá
    // dentro, o texto tal como está escrito. O Markdown não se aplica a estas linhas
    const P = window.MarktonPropriedades;
    const fm = P ? P.parse(doc.toString()) : null;
    const fmTo = fm && fm.has ? doc.lineAt(fm.closeFrom).to : -1;
    if (fmTo >= 0) {
      if (!touches(0, fmTo)) blockWidget(0, fmTo, new PropsWidget(state.sliceDoc(0, fmTo), opts, state.facet(EditorView.editable)));
      else {
        for (let l = 1; l <= doc.lineAt(fmTo).number; l++) decos.push(Decoration.line({ class: 'cm-fm' }).range(doc.line(l).from));
        blocks.push([0, fmTo]);
      }
      code.push([0, fmTo]);
    }

    // 1.º passo: blocos (código, diagramas, tabelas, fórmulas em bloco)
    tree.iterate({
      enter(n) {
        if (n.to <= fmTo) return false;
        if (n.name === 'FencedCode') {
          code.push([n.from, n.to]);
          const info = (n.node.getChild('CodeInfo') && state.sliceDoc(n.node.getChild('CodeInfo').from, n.node.getChild('CodeInfo').to).trim()) || '';
          const lang = info.split(/\s+/)[0];
          const startsLine = doc.lineAt(n.from).from === n.from;
          if (lang === 'mermaid' && startsLine && !touches(n.from, n.to) && opts.renderBlock) {
            blockWidget(n.from, doc.lineAt(n.to).to, new RenderedWidget(state.sliceDoc(n.from, n.to), opts.renderBlock));
            return false;
          }
          // ```vista: o resultado da consulta (volta a desenhar-se quando as notas mudam: opts.viewGen)
          if (lang === 'vista' && startsLine && !touches(n.from, n.to) && opts.renderBlock && opts.viewGen) {
            blockWidget(n.from, doc.lineAt(n.to).to, new RenderedWidget(state.sliceDoc(n.from, n.to), opts.renderBlock, true, opts.viewGen()));
            return false;
          }
          const first = doc.lineAt(n.from).number;
          const last = doc.lineAt(n.to).number;
          for (let l = first; l <= last; l++) {
            decos.push(Decoration.line({ class: 'cm-lp-codeblock' + (l === first ? ' cm-lp-codeblock-first' : '') + (l === last ? ' cm-lp-codeblock-last' : '') }).range(doc.line(l).from));
          }
          if (!touches(n.from, n.to)) {
            const marks = n.node.getChildren('CodeMark');
            const firstLine = doc.line(first);
            const closed = marks.length > 1 && last !== first;
            if (marks[0]) {
              const body = fencedText(doc, first, last, closed, firstLine.text.slice(0, marks[0].from - firstLine.from));
              const at = marks[0].from;
              const sel = body.from === null ? [firstLine.to - at, firstLine.to - at] : [body.from - at, body.to - at];
              decos.push(Decoration.replace({ widget: new CodeHeadWidget(lang, body.text, sel[0], sel[1]) }).range(marks[0].from, firstLine.to));
            }
            if (closed) hide(marks[marks.length - 1].from, marks[marks.length - 1].to);
          }
          return false;
        }
        if (n.name === 'InlineCode' || n.name === 'CodeBlock' || n.name === 'HTMLBlock' || n.name === 'CommentBlock') {
          code.push([n.from, n.to]);
          if (n.name === 'CodeBlock') {
            for (let l = doc.lineAt(n.from).number; l <= doc.lineAt(n.to).number; l++) decos.push(Decoration.line({ class: 'cm-lp-codeblock' }).range(doc.line(l).from));
          }
          return n.name === 'InlineCode';
        }
        // Callouts (> [!tipo] Título, js/callouts.js): fora do cursor, desenhados como na pré-visualização; com o cursor
        // lá dentro, o texto num bloco com a cor do tipo
        if (n.name === 'Blockquote' && window.MarktonCallouts) {
          const first = doc.lineAt(n.from);
          const c = first.from === n.from ? window.MarktonCallouts.parse(first.text.replace(/^>\s?/, '').trim()) : null;
          if (!c) return true;
          const last = doc.lineAt(n.to).number;
          if (!touches(n.from, n.to) && opts.renderBlock) {
            blockWidget(n.from, doc.line(last).to, new RenderedWidget(state.sliceDoc(n.from, doc.line(last).to), opts.renderBlock));
            return false;
          }
          for (let l = first.number; l <= last; l++) {
            decos.push(Decoration.line({ class: `cm-lp-callout cm-lp-callout-${c.kind}` + (l === first.number ? ' cm-lp-callout-first' : '') + (l === last ? ' cm-lp-callout-last' : '') }).range(doc.line(l).from));
          }
          callouts.push([n.from, n.to]);
          return true;
        }
        if (n.name === 'Table') {
          const startsLine = doc.lineAt(n.from).from === n.from;
          if (startsLine && !touches(n.from, n.to) && opts.renderBlock) {
            blockWidget(n.from, doc.lineAt(n.to).to, new RenderedWidget(state.sliceDoc(n.from, doc.lineAt(n.to).to), opts.renderBlock));
          } else {
            for (let l = doc.lineAt(n.from).number; l <= doc.lineAt(n.to).number; l++) decos.push(Decoration.line({ class: 'cm-lp-tablesrc' }).range(doc.line(l).from));
          }
          return false;
        }
        return true;
      }
    });

    // Fórmulas em bloco ($$ … $$): não fazem parte da gramática, procuram-se linha a linha
    for (let l = 1; l <= doc.lines; l++) {
      const line = doc.line(l);
      const t = line.text.trim();
      if (!t.startsWith('$$') || inside(code, line.from, line.to + 1) || inside(blocks, line.from, line.to + 1)) continue;
      let end = null;
      let src = '';
      if (t.length > 4 && t.endsWith('$$')) { end = line; src = t.slice(2, -2); } else {
        const parts = [t.slice(2)];
        for (let k = l + 1; k <= doc.lines; k++) {
          const lt = doc.line(k).text;
          if (lt.trim().endsWith('$$')) { parts.push(lt.trim().slice(0, -2)); end = doc.line(k); break; }
          parts.push(lt);
        }
        src = parts.join('\n').trim();
      }
      if (!end) break;
      if (!touches(line.from, end.to)) blockWidget(line.from, end.to, new MathWidget(src, true));
      else for (let k = l; k <= end.number; k++) decos.push(Decoration.line({ class: 'cm-lp-mathsrc' }).range(doc.line(k).from));
      code.push([line.from, end.to]);
      l = end.number;
    }

    // 2.º passo: formatação dentro das linhas
    tree.iterate({
      enter(n) {
        if (blocks.some(([a, b]) => n.from >= a && n.to <= b)) return false;
        const name = n.name;
        const m = /^(ATX|Setext)Heading(\d)$/.exec(name);
        if (m) { lineClass(n.from, 'cm-lp-h' + m[2]); return true; }
        if (name === 'HeaderMark') {
          if (lineActive(n.from)) return false;
          const line = doc.lineAt(n.from);
          if (n.node.parent && n.node.parent.name.startsWith('Setext')) { lineClass(n.from, 'cm-lp-setext-mark'); return false; }
          // "# " no início; os # finais opcionais com o espaço antes
          if (n.from === line.from + (line.text.length - line.text.trimStart().length)) hide(n.from, Math.min(line.to, n.to + (state.sliceDoc(n.to, n.to + 1) === ' ' ? 1 : 0)));
          else hide(state.sliceDoc(n.from - 1, n.from) === ' ' ? n.from - 1 : n.from, n.to);
          return false;
        }
        if (name === 'EmphasisMark' || name === 'StrikethroughMark') { if (!lineActive(n.from)) hide(n.from, n.to); return false; }
        if (name === 'InlineCode') {
          decos.push(Decoration.mark({ class: 'cm-lp-code' }).range(n.from, n.to));
          const marks = n.node.getChildren('CodeMark');
          if (!lineActive(n.from)) {
            for (const cm of marks) hide(cm.from, cm.to);
            // com três ou mais crases (```assim```), um botão de copiar; com uma ou duas não
            if (marks.length > 1 && marks[0].to - marks[0].from >= 3) {
              const a = marks[0].to; const b = marks[marks.length - 1].from;
              decos.push(Decoration.widget({ widget: new InlineCopyWidget(inlineText(state.sliceDoc(a, b)), a - n.to, b - n.to), side: 1 }).range(n.to));
            }
          }
          return false;
        }
        if (name === 'Blockquote') {
          if (callouts.some(([a, b]) => a === n.from && b === n.to)) return true;
          for (let l = doc.lineAt(n.from).number; l <= doc.lineAt(n.to).number; l++) decos.push(Decoration.line({ class: 'cm-lp-quote' }).range(doc.line(l).from));
          return true;
        }
        if (name === 'QuoteMark') {
          if (!lineActive(n.from)) hide(n.from, Math.min(doc.lineAt(n.from).to, n.to + (state.sliceDoc(n.to, n.to + 1) === ' ' ? 1 : 0)));
          return false;
        }
        if (name === 'ListMark') {
          const bullet = n.node.parent && n.node.parent.parent && n.node.parent.parent.name === 'BulletList';
          const task = n.node.parent && n.node.parent.getChild('Task');
          if (task && !lineActive(n.from)) hide(n.from, Math.min(task.from, n.to + 1)); // na tarefa, a caixa faz de marca
          else if (bullet && !lineActive(n.from)) decos.push(Decoration.replace({ widget: new BulletWidget() }).range(n.from, n.to));
          else decos.push(Decoration.mark({ class: 'cm-lp-listmark' }).range(n.from, n.to));
          return false;
        }
        if (name === 'TaskMarker') {
          const done = /x/i.test(state.sliceDoc(n.from, n.to));
          if (!lineActive(n.from)) decos.push(Decoration.replace({ widget: new TaskWidget(done) }).range(n.from, n.to));
          // A data da tarefa (a primeira da linha): fora da linha do cursor fica a etiqueta; na linha, o texto realçado
          const T = window.MarktonTarefas;
          const line = doc.lineAt(n.from);
          const token = T && window.MarktonMarkdown ? T.dueTokens(state.sliceDoc(n.to, line.to))[0] : null;
          if (token) {
            const from = n.to + token.from;
            const to = n.to + token.to;
            const today = T.isoDate(new Date());
            if (!lineActive(n.from)) decos.push(Decoration.replace({ widget: new DueWidget(token.date, done, today) }).range(from, to));
            else decos.push(Decoration.mark({ class: 'cm-lp-duesrc' + (!done && token.date < today ? ' overdue' : '') }).range(from, to));
          }
          return false;
        }
        if (name === 'HorizontalRule') {
          if (!lineActive(n.from)) decos.push(Decoration.replace({ widget: new HrWidget() }).range(n.from, n.to));
          return false;
        }
        if (name === 'Image') {
          const url = n.node.getChild('URL');
          const marks = n.node.getChildren('LinkMark');
          if (url && marks.length >= 2 && !lineActive(n.from)) {
            const alt = state.sliceDoc(marks[0].to, marks[1].from);
            const raw = state.sliceDoc(url.from, url.to);
            const FM = window.MarktonMarkdown;
            if (FM && FM.PDF_SRC.test(raw)) {
              decos.push(Decoration.replace({ widget: new PdfWidget(opts.mediaUrl ? opts.mediaUrl(raw) : raw, alt) }).range(n.from, n.to));
              return false;
            }
            decos.push(Decoration.replace({ widget: new ImageWidget(opts.mediaUrl ? opts.mediaUrl(raw) : raw, alt, opts.externalImages ? opts.externalImages() : 'sempre') }).range(n.from, n.to));
          }
          return false;
        }
        if (name === 'Link') {
          if (state.sliceDoc(n.from - 1, n.from) === '[') return false; // [[ligação]]: tratada abaixo
          const url = n.node.getChild('URL');
          const marks = n.node.getChildren('LinkMark');
          if (!url || marks.length < 2) return false;
          const href = state.sliceDoc(url.from, url.to);
          if (marks[1].from > marks[0].to) decos.push(Decoration.mark({ class: 'cm-lp-link', attributes: { 'data-href': href, title: t('livepreview.ctrlAbrir', { alvo: href }) } }).range(marks[0].to, marks[1].from));
          if (!lineActive(n.from)) { hide(marks[0].from, marks[0].to); hide(marks[1].from, n.to); }
          return true;
        }
        if (name === 'URL' && n.node.parent && n.node.parent.name === 'Autolink') return false;
        return true;
      }
    });

    // [[ligações]] e $fórmulas$ (fora de código e de blocos desenhados)
    const vFrom = 0;
    const text = doc.toString();
    for (const mm of text.matchAll(WIKI_RE)) {
      let from = vFrom + mm.index;
      const to = from + mm[0].length;
      if (inside(code, from, to) || inside(blocks, from, to)) continue;
      const target = mm[1].trim();
      const labelFrom = mm[2] !== undefined ? from + 2 + mm[1].length + 1 : from + 2;
      const labelTo = to - 2;
      const embed = from > 0 && text[from - 1] === '!';
      if (embed) {
        from -= 1;
        // ![[Nota]] sozinho numa linha: a nota desenhada, como na pré-visualização
        const line = doc.lineAt(from);
        if (line.text.trim() === text.slice(from, to) && !touches(line.from, line.to) && opts.renderBlock) {
          blockWidget(line.from, line.to, new RenderedWidget(text.slice(from, to), opts.renderBlock, true));
          continue;
        }
      }
      const active = lineActive(from);
      if (labelTo > labelFrom) decos.push(Decoration.mark({ class: 'cm-lp-wiki' + (embed ? ' cm-lp-embed' : ''), attributes: { 'data-wiki': target, title: t('livepreview.ctrlAbrir', { alvo: target }) } }).range(labelFrom, labelTo));
      if (!active) { hide(from, labelFrom); hide(labelTo, to); }
    }
    // #etiquetas (Ctrl+clique filtra a lista)
    const E = window.MarktonEtiquetas;
    if (E) {
      for (const mm of E.stripCode(text).matchAll(E.TAG_RE)) {
        const tag = mm[2].replace(/[-_/]+$/, '');
        if (!/[\p{L}_]/u.test(tag)) continue;
        const from = vFrom + mm.index + mm[1].length;
        const to = from + 1 + tag.length;
        if (inside(code, from, to) || inside(blocks, from, to)) continue;
        decos.push(Decoration.mark({ class: 'cm-lp-tag', attributes: { 'data-tag': tag, title: t('livepreview.ctrlEtiqueta', { etiqueta: tag }) } }).range(from, to));
      }
    }
    for (const mm of text.matchAll(MATH_INLINE_RE)) {
      const from = vFrom + mm.index + mm[1].length;
      const to = vFrom + mm.index + mm[0].length;
      if (inside(code, from, to) || inside(blocks, from, to) || doc.lineAt(from).number !== doc.lineAt(to).number) continue;
      if (!lineActive(from)) decos.push(Decoration.replace({ widget: new MathWidget(mm[2], false) }).range(from, to));
      else decos.push(Decoration.mark({ class: 'cm-lp-mathsrc-inline' }).range(from, to));
    }

    // Substituições sobrepostas confundem o CodeMirror: fica a primeira (a de fora)
    decos.sort((x, y) => x.from - y.from || x.value.startSide - y.value.startSide);
    const out = [];
    let replacedTo = -1;
    for (const d of decos) {
      if (d.value.point) {
        if (d.from < replacedTo) continue;
        if (d.to > d.from) replacedTo = d.to; // as decorações de linha também são "point", mas não substituem nada
      }
      out.push(d);
    }
    return Decoration.set(out, true);
  }

  /**
   * opts: externalImages() -> 'sempre' | 'pedir' | 'nunca' (imagens de outros sites),
   *       renderBlock(src) -> Promise<elemento com o bloco já sanitizado>, mediaUrl(src), onOpenLink(href), onOpenWiki(target), onOpenTag(tag), hasFocus(),
   *       viewGen() -> número que muda quando os blocos ```vista têm de ser desenhados outra vez,
   *       propKeys() -> [chaves que já existem], propValues(chave) -> [valores que já existem] (sugestões nas propriedades)
   */
  function extension(opts = {}) {
    let view = null;
    const o = { ...opts, hasFocus: () => Boolean(view && view.hasFocus) };
    const field = StateField.define({
      create: (state) => build(state, o),
      update(value, tr) {
        if (tr.docChanged || tr.selection || syntaxTree(tr.state) !== syntaxTree(tr.startState) || tr.effects.length) return build(tr.state, o);
        return value;
      },
      provide: (f) => EditorView.decorations.from(f)
    });
    // Ao ganhar ou perder o foco, mostrar ou esconder o Markdown da linha atual
    const focusRefresh = EditorView.updateListener.of((u) => {
      view = u.view;
      if (u.focusChanged) setTimeout(() => u.view.dispatch({ selection: u.view.state.selection }), 0);
    });
    const clicks = EditorView.domEventHandlers({
      mousedown(e, v) {
        view = v;
        if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false;
        const link = e.target.closest('.cm-lp-link, .cm-lp-wiki, .cm-lp-tag');
        if (!link) return false;
        e.preventDefault();
        if (link.dataset.tag && o.onOpenTag) o.onOpenTag(link.dataset.tag);
        else if (link.dataset.wiki && o.onOpenWiki) o.onOpenWiki(link.dataset.wiki);
        else if (link.dataset.href && o.onOpenLink) o.onOpenLink(link.dataset.href);
        return true;
      }
    });
    return [field, focusRefresh, clicks, EditorView.editorAttributes.of({ class: 'cm-lp' })];
  }

  window.MarktonLive = { extension };
})();
