/* Markton: editor (CodeMirror 6) com a API de que a app precisa. */
(() => {
  'use strict';
  const {
    EditorState, EditorSelection, Compartment, Prec, EditorView, keymap, lineNumbers, highlightActiveLine,
    highlightActiveLineGutter, placeholder, dropCursor, highlightSpecialChars, history, defaultKeymap, historyKeymap,
    indentWithTab, undo, redo, syntaxHighlighting, HighlightStyle, indentOnInput, markdown, markdownLanguage,
    markdownKeymap, search, searchKeymap, highlightSelectionMatches, openSearchPanel, autocompletion, completionKeymap, startCompletion, tags,
    StateField, Decoration
  } = window.CM;

  // Os textos do próprio CodeMirror (a barra de procurar e substituir), na língua da app: o CodeMirror escreve-os em
  // inglês e traduz cada um pela frase inglesa (EditorState.phrases). Em public/i18n ficam em editor.cm.*
  const I18N = window.MarktonI18n;
  const CM_PHRASES = {
    'Find': 'procurar', 'Replace': 'substituir', 'next': 'seguinte', 'previous': 'anterior', 'all': 'todos',
    'match case': 'maiusculas', 'by word': 'palavra', 'regexp': 'regexp', 'replace': 'substituirUm',
    'replace all': 'substituirTodos', 'close': 'fechar', 'current match': 'atual', 'replaced $ matches': 'substituicoes',
    'replaced match on line $': 'substituidoNaLinha', 'on line': 'naLinha', 'Go to line': 'irParaLinha', 'go': 'ir',
    'Control character': 'controlo'
  };
  const PHRASES = Object.fromEntries(Object.entries(CM_PHRASES).map(([en, k]) => [en, I18N.t('editor.cm.' + k)]));

  const highlight = HighlightStyle.define([
    { tag: tags.heading1, fontWeight: '700', fontSize: '1.12em', color: 'var(--cm-heading)' },
    { tag: tags.heading2, fontWeight: '700', fontSize: '1.06em', color: 'var(--cm-heading)' },
    { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], fontWeight: '700', color: 'var(--cm-heading)' },
    { tag: tags.strong, fontWeight: '700' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strikethrough, textDecoration: 'line-through' },
    { tag: tags.link, color: 'var(--nib)' },
    { tag: tags.url, color: 'var(--cm-url)' },
    { tag: tags.monospace, color: 'var(--cm-code)' },
    { tag: tags.quote, color: 'var(--graphite)', fontStyle: 'italic' },
    { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator], color: 'var(--cm-mark)' },
    { tag: tags.list, color: 'var(--cm-mark)' },
    { tag: [tags.labelName, tags.string], color: 'var(--cm-code)' }
  ]);

  // No texto formatado: as cores de "marcação" não se aplicam ao texto (listas, citações, títulos ficam a tinta)
  const liveHighlight = HighlightStyle.define([
    { tag: [tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6], fontWeight: '700' },
    { tag: tags.strong, fontWeight: '700' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strikethrough, textDecoration: 'line-through' },
    { tag: tags.monospace, color: 'var(--cm-code)' },
    { tag: tags.quote, fontStyle: 'italic' },
    { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator], color: 'var(--cm-mark)' },
    { tag: tags.url, color: 'var(--cm-url)' }
  ]);

  const theme = EditorView.theme({
    '&': { height: '100%', backgroundColor: 'var(--sheet)', color: 'var(--ink)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--mono)', fontSize: 'calc(14.5px * var(--text-scale, 1))', lineHeight: '1.7', overflowAnchor: 'none' },
    // em baixo, espaço para a última linha subir acima do teclado e da barra de formatação (--kb e --fmt, em app.js)
    '.cm-content': { padding: '18px 0 max(45vh, calc(var(--kb, 0px) + var(--fmt, 0px) + 16px))', caretColor: 'var(--ink)', fontVariantLigatures: 'none' },
    '.cm-line': { padding: '0 22px 0 14px' },
    '.cm-gutters': { backgroundColor: 'var(--code-bg)', color: 'var(--gutter-ink)', border: 'none', borderRight: '1px solid var(--rule)' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 12px', minWidth: '40px', fontSize: '12.5px' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--ink)', fontWeight: '500' },
    '.cm-activeLine': { backgroundColor: 'var(--active-line)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ink)', borderLeftWidth: '2px' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--selection) !important' },
    '.cm-selectionMatch': { backgroundColor: 'var(--nib-soft)' },
    '.cm-placeholder': { color: 'var(--graphite)' },
    '.cm-panels': { backgroundColor: 'var(--desk)', color: 'var(--ink)', fontFamily: 'var(--sans)' },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--rule)' },
    '.cm-search': { padding: '8px 10px', display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', fontSize: '13px' },
    '.cm-search br': { display: 'none' },
    '.cm-textfield': { height: '30px', padding: '0 8px', border: '1px solid var(--rule-strong)', borderRadius: '6px', backgroundColor: 'var(--sheet)', color: 'var(--ink)', font: 'inherit', fontSize: '13px' },
    '.cm-button': { height: '30px', padding: '0 10px', border: '1px solid var(--rule-strong)', borderRadius: '6px', backgroundImage: 'none', backgroundColor: 'var(--sheet)', color: 'var(--ink)', font: 'inherit', fontSize: '13px' },
    '.cm-search label': { display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--graphite)' },
    '.cm-search [name=close]': { fontSize: '20px', color: 'var(--graphite)', padding: '0 6px', cursor: 'pointer' },
    '.cm-searchMatch': { backgroundColor: 'var(--search-match)', outline: '1px solid var(--search-match-border)' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--search-match-border)' },
    '.cm-tooltip': { border: '1px solid var(--rule)', borderRadius: '8px', backgroundColor: 'var(--sheet)', boxShadow: 'var(--shadow-md)', overflow: 'hidden' },
    '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--sans)', fontSize: '13.5px', maxHeight: '240px' },
    '.cm-tooltip-autocomplete > ul > li': { padding: '6px 12px !important' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--nib-soft)', color: 'var(--nib)' }
  });

  /**
   * opts: parent, onChange(), onSelection() (a seleção, o foco ou a posição do texto mudaram, ou passou a poder-se escrever, ou deixou de se poder), onScroll(), onFiles(files) -> true se tratou, docNames() -> [nomes], headingNames(nota) -> Promise<[títulos]>, tagNames() -> [etiquetas], keys: [{key, run}],
   *       propKeys() -> [chaves de propriedades que já existem], propValues(chave) -> [valores que já existem],
   *       slash: o menu «/» (quem o desenha é a app): enabled() -> ligado?, onChange(ctx | null) com ctx = { from, to, query }
   *              (onde está o «/», o cursor e o que se escreveu entre os dois; `botao`, se foi aberto com slashOpen),
   *              onKey(tecla) -> true se a tecla foi para o menu,
   *       live: opções do texto formatado (ver livepreview.js)
   */
  function create(opts) {
    const editable = new Compartment();
    const gutter = new Compartment();
    const liveC = new Compartment();
    const activeLineC = new Compartment();
    const highlightC = new Compartment();
    const attrsC = new Compartment();
    let isEditable = true;
    // Nota cifrada à vista: o texto não pode sair do browser por quem «ajuda» a escrever. A verificação ortográfica
    // pode ser feita na nuvem (o «Microsoft Editor» do Edge, a ortografia melhorada do Chrome), os teclados aprendem
    // o que se escreve e as sugestões de escrita mandam o texto para fora: numa nota cifrada, fica tudo desligado.
    let isPrivate = false;
    // lang: a língua da app (o corretor ortográfico do browser usa-a)
    const ATTRS = { lang: I18N.lingua, 'aria-label': I18N.t('editor.texto') };
    const attrsExt = () => EditorView.contentAttributes.of(isPrivate
      ? {
        ...ATTRS, spellcheck: 'false', autocorrect: 'off', autocomplete: 'off', autocapitalize: 'off', writingsuggestions: 'false',
        // (e as extensões de correção mais comuns, que leem o texto da página, respeitam isto)
        'data-gramm': 'false', 'data-gramm_editor': 'false', 'data-enable-grammarly': 'false', 'data-lt-active': 'false'
      }
      : { ...ATTRS, spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences' });
    let isLive = false;
    let wantLineNumbers = opts.lineNumbers !== false;
    const gutterExt = () => (wantLineNumbers && !isLive ? [lineNumbers(), highlightActiveLineGutter()] : []);
    const liveExt = () => (isLive && window.MarktonLive ? window.MarktonLive.extension({ propKeys: opts.propKeys, propValues: opts.propValues, ...(opts.live || {}) }) : []);
    let silent = false;

    // Autocompletar [[ligações]] com os nomes dos documentos
    const wikiCompletion = (ctx) => {
      const m = ctx.matchBefore(/\[\[[^\]\n|]*$/);
      if (!m) return null;
      const after = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2);
      // [[Nota#…: os títulos dessa nota
      const hash = m.text.indexOf('#');
      if (hash >= 0) {
        if (!opts.headingNames) return null;
        return Promise.resolve(opts.headingNames(m.text.slice(2, hash))).then((hs) => (hs.length ? {
          from: m.from + hash + 1,
          options: hs.map((h) => ({ label: h, apply: after === ']]' ? h : h + ']]' })),
          validFor: /^[^\]\n|#]*$/
        } : null));
      }
      const names = opts.docNames ? opts.docNames() : [];
      return {
        from: m.from + 2,
        options: names.map((n) => ({ label: n, apply: after === ']]' ? n : n + ']]' })),
        validFor: /^[^\]\n|]*$/
      };
    };

    // Autocompletar #etiquetas com as que já existem (só depois da primeira letra: não atrapalha os "# títulos")
    const tagCompletion = (ctx) => {
      const m = ctx.matchBefore(/#[\p{L}\p{N}_\-/]*$/u);
      if (!m || (m.to - m.from < 2 && !ctx.explicit)) return null;
      if (m.from > 0 && !/\s/.test(ctx.state.sliceDoc(m.from - 1, m.from))) return null;
      const tags = opts.tagNames ? opts.tagNames() : [];
      if (!tags.length) return null;
      return { from: m.from + 1, options: tags.map((t) => ({ label: t })), validFor: /^[\p{L}\p{N}_\-/]*$/u };
    };

    /* ---------- Propriedades (o bloco "---" do topo da nota) ---------- */

    // O texto das propriedades, se a nota começar por elas (só se lê até à linha que fecha o bloco)
    function propsSource(state) {
      const P = window.MarktonPropriedades;
      const doc = state.doc;
      if (!P || !/^﻿?---[ \t]*$/.test(doc.line(1).text)) return null;
      for (let n = 2; n <= Math.min(doc.lines, P.MAX_LINES); n++) {
        if (/^---[ \t]*$/.test(doc.line(n).text)) return state.sliceDoc(0, doc.line(n).to);
      }
      return null;
    }
    // As linhas das propriedades levam uma classe: não são Markdown (sem isto, a última propriedade antes do
    // "---" que fecha ficava com ar de título). No texto formatado quem trata delas é o livepreview.js
    function propLines(state) {
      const src = isLive ? null : propsSource(state);
      const fm = src ? window.MarktonPropriedades.parse(src) : null;
      if (!fm || !fm.has) return Decoration.none;
      const out = [];
      for (let n = 1; n <= fm.lines; n++) out.push(Decoration.line({ class: 'cm-fm' }).range(state.doc.line(n).from));
      return Decoration.set(out);
    }
    const fmField = StateField.define({
      create: (state) => propLines(state),
      update: (value, tr) => (tr.docChanged || tr.reconfigured ? propLines(tr.state) : value),
      provide: (f) => EditorView.decorations.from(f)
    });

    // Autocompletar as propriedades com as chaves e os valores que já existem noutras notas.
    // Vale dentro do bloco, fechado ou ainda a ser escrito ("---" na primeira linha e nenhum "---" até ao cursor)
    const PROP_KEY = '[\\p{L}\\p{N}_][\\p{L}\\p{N}_ -]*';
    const propCompletion = (ctx) => {
      const P = window.MarktonPropriedades;
      const doc = ctx.state.doc;
      const line = doc.lineAt(ctx.pos);
      if (!P || line.number < 2 || line.number > P.MAX_LINES || !/^﻿?---[ \t]*$/.test(doc.line(1).text)) return null;
      const have = new Set(); // as chaves que a nota já tem
      for (let n = 2; n <= Math.min(doc.lines, P.MAX_LINES); n++) {
        const t = doc.line(n).text;
        if (/^---[ \t]*$/.test(t)) { if (n < line.number) return null; break; }
        const m = n === line.number ? null : new RegExp(`^(${PROP_KEY}?)[ \\t]*:`, 'u').exec(t);
        if (m) have.add(P.fold(m[1]));
      }
      const before = line.text.slice(0, ctx.pos - line.from);
      const rest = line.text.slice(before.length);
      // A chave (desde o início da linha)
      if (new RegExp(`^${PROP_KEY}$`, 'u').test(before) || (before === '' && ctx.explicit)) {
        const keys = (opts.propKeys ? opts.propKeys() : []).filter((k) => !have.has(P.fold(k)));
        if (!keys.length) return null;
        const colon = /^[ \t]*:/.test(rest);
        return {
          from: line.from,
          options: keys.map((k) => ({
            label: k,
            // a seguir à chave ficam logo as sugestões de valores
            apply: colon ? k : (v, c, from, to) => {
              v.dispatch({ changes: { from, to, insert: k + ': ' }, selection: { anchor: from + k.length + 2 }, userEvent: 'input.complete' });
              setTimeout(() => startCompletion(v), 0); // só depois de esta lista fechar
            }
          })),
          validFor: /^[\p{L}\p{N}_ -]*$/u
        };
      }
      // O valor: a seguir a "chave: " ou num "- item" por baixo de uma chave
      let key = null;
      let from = 0;
      const km = new RegExp(`^(${PROP_KEY}?)[ \\t]*:[ \\t]+`, 'u').exec(before);
      const im = km ? null : /^[ \t]*-[ \t]+/.exec(before);
      if (km) { key = km[1]; from = line.from + km[0].length; }
      else if (im) {
        for (let n = line.number - 1; n >= 2 && !key; n--) {
          const t = doc.line(n).text;
          const pm = new RegExp(`^(${PROP_KEY}?)[ \\t]*:[ \\t]*$`, 'u').exec(t);
          if (pm) key = pm[1];
          else if (!/^[ \t]*-(?:[ \t]|$)/.test(t)) return null;
        }
        from = line.from + im[0].length;
      }
      if (!key || !opts.propValues) return null;
      // Numa lista "[a, b": só o item que se está a escrever
      let typed = ctx.state.sliceDoc(from, ctx.pos);
      const flow = typed.startsWith('[');
      if (flow) {
        const item = typed.slice(Math.max(typed.lastIndexOf('['), typed.lastIndexOf(',')) + 1);
        typed = item.trimStart();
        from = ctx.pos - typed.length;
      }
      if (/["'#\]]/.test(typed)) return null;
      const values = opts.propValues(key).map(String).filter((v) => v !== '');
      if (!values.length) return null;
      return { from, options: values.map((v) => ({ label: v, apply: P.formatScalar(v, { flow }) })), validFor: /^[^\n,\]#"']*$/ };
    };

    /* ---------- Menu «/» ---------- */

    // O «/» que tem o menu aberto: { from, to, query }. Quando abre e quando não abre está em js/inserir.js
    let slash = null;
    function slashSet(next) {
      const same = slash === next || (slash && next && slash.from === next.from && slash.to === next.to && slash.query === next.query && slash.botao === next.botao);
      slash = next;
      if (!same && opts.slash) opts.slash.onChange(next);
    }
    function slashContext(state) {
      const I = window.MarktonInserir;
      const s = state.selection.main;
      if (!I || !s.empty || state.readOnly) return null;
      const line = state.doc.lineAt(s.head);
      const c = I.contextoLinha(line.text, s.head - line.from);
      if (!c || I.dentroDeBloco(state.sliceDoc(0, line.to))) return null;
      return { from: line.from + c.de, to: s.head, query: c.pesquisa };
    }
    function slashTrack(u) {
      if (!opts.slash) return;
      if (slash && slash.botao) {
        // Aberto por um botão (não há «/» no texto): fecha-se quando se escreve, se mexe o cursor ou o editor perde o foco
        if (!u.docChanged && !u.selectionSet && u.view.hasFocus) return;
        slashSet(null); // (o que se escreveu pode ter sido um «/»: segue para baixo)
      } else if (slash) {
        // Aberto: continua enquanto o cursor estiver a seguir ao mesmo «/» e o editor tiver o foco
        if (!u.docChanged && !u.selectionSet && !u.focusChanged) return;
        const c = u.view.hasFocus ? slashContext(u.state) : null;
        slashSet(c && c.from === u.changes.mapPos(slash.from, 1) ? c : null);
        return;
      }
      // Abre quando se escreve o «/» (não ao passar o cursor por um que já lá estava, nem ao colar)
      if (!u.docChanged || !u.transactions.some((tr) => tr.isUserEvent('input.type')) || !opts.slash.enabled()) return;
      const c = slashContext(u.state);
      if (!c) return;
      let typed = false;
      u.changes.iterChangedRanges((fromA, toA, fromB, toB) => { if (fromB <= c.from && c.from < toB) typed = true; });
      if (typed) slashSet(c);
    }
    // Com o menu aberto, estas teclas são dele (se a app as quiser: sem resultados à vista, seguem para o editor)
    const slashKeys = ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].map((key) => ({ key, run: () => Boolean(slash && opts.slash.onKey(key)) }));

    const appKeys = (opts.keys || []).map((k) => ({ key: k.key, mac: k.mac, run: () => { k.run(); return true; }, preventDefault: true }));

    function extensions() {
      return [
        EditorState.phrases.of(PHRASES),
        opts.slash ? Prec.highest(keymap.of(slashKeys)) : [],
        gutter.of(gutterExt()),
        liveC.of(liveExt()),
        highlightSpecialChars(),
        history(),
        dropCursor(),
        indentOnInput(),
        activeLineC.of(isLive ? [] : highlightActiveLine()),
        highlightSelectionMatches(),
        search({ top: true }),
        autocompletion({ override: [propCompletion, wikiCompletion, tagCompletion], icons: false, activateOnTyping: true }),
        fmField,
        markdown({ base: markdownLanguage, addKeymap: true }),
        highlightC.of(syntaxHighlighting(isLive ? liveHighlight : highlight)),
        EditorView.lineWrapping,
        placeholder(opts.placeholder || ''),
        Prec.high(keymap.of(appKeys)),
        keymap.of([...markdownKeymap, ...completionKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
        editable.of([EditorView.editable.of(isEditable), EditorState.readOnly.of(!isEditable)]),
        attrsC.of(attrsExt()),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !silent && opts.onChange) opts.onChange();
          slashTrack(u);
          if (opts.onSelection && (u.selectionSet || u.docChanged || u.focusChanged || u.geometryChanged || u.viewportChanged || u.transactions.some((tr) => tr.reconfigured))) opts.onSelection();
        }),
        // espaço que fica livre por baixo do cursor quando o editor o traz para a vista (ex.: a barra por cima do teclado)
        EditorView.scrollMargins.of(() => (opts.scrollMargins ? opts.scrollMargins() : null)),
        EditorView.domEventHandlers({
          paste(e) {
            const files = [...(e.clipboardData?.files || [])];
            if (files.length && opts.onFiles && opts.onFiles(files)) { e.preventDefault(); return true; }
            return false;
          },
          drop(e, view) {
            const files = [...(e.dataTransfer?.files || [])];
            if (!files.length || !opts.onFiles) return false;
            const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
            if (pos != null) view.dispatch({ selection: { anchor: pos } });
            if (opts.onFiles(files)) { e.preventDefault(); e.stopPropagation(); return true; }
            return false;
          }
        }),
        theme
      ];
    }

    const view = new EditorView({ state: EditorState.create({ doc: '', extensions: extensions() }), parent: opts.parent });
    if (opts.onScroll) view.scrollDOM.addEventListener('scroll', opts.onScroll, { passive: true });

    const sel = () => view.state.selection.main;
    const text = (from, to) => view.state.sliceDoc(from, to);

    // Substitui a seleção por `insert` e seleciona [selFrom, selTo] relativos ao início
    function insert(insertText, selFrom, selTo) {
      const { from, to } = sel();
      const a = selFrom === undefined ? from + insertText.length : from + selFrom;
      const b = selTo === undefined ? a : from + selTo;
      view.dispatch({ changes: { from, to, insert: insertText }, selection: { anchor: a, head: b }, scrollIntoView: true, userEvent: 'input' });
      view.focus();
    }

    // As marcas `before`/`after` estão à volta de [from, to]? Com asteriscos contam-se os que estão seguidos:
    // um (ou três) é itálico, dois (ou três) é negrito
    function marked(from, to, before, after) {
      if (from < before.length || text(from - before.length, from) !== before || text(to, to + after.length) !== after) return false;
      if (before !== '*' && before !== '**') return true;
      let a = 0;
      while (a < from && text(from - a - 1, from - a) === '*') a++;
      let b = 0;
      while (text(to + b, to + b + 1) === '*') b++;
      const n = Math.min(a, b);
      return before === '*' ? n % 2 === 1 : n >= 2;
    }

    // A palavra onde está o cursor, sem seleção: só com o cursor lá dentro. No fim (ou no início) de uma palavra
    // não conta: quem acabou de a escrever e carrega em negrito quer o que vem a seguir a negrito, não essa palavra
    function cursorWord() {
      const s = sel();
      const w = s.empty ? view.state.wordAt(s.head) : null;
      return w && w.from < s.head && s.head < w.to ? w : null;
    }

    // Põe as marcas à volta do texto selecionado (ou tira-as, se já lá estiverem). Sem seleção, é a palavra onde
    // está o cursor; fora de uma palavra, ficam as marcas com o cursor no meio, para se escrever lá dentro
    function wrap(before, after = before) {
      const s = sel();
      const word = cursorWord();
      const from = word ? word.from : s.from;
      const to = word ? word.to : s.to;
      const off = marked(from, to, before, after);
      const changes = off ? [{ from: from - before.length, to: from }, { from: to, to: to + after.length }]
        : from === to ? { from, insert: before + after }
          : [{ from, insert: before }, { from: to, insert: after }];
      // a seleção (ou o cursor, dentro da palavra) fica no mesmo texto
      const d = off ? -before.length : before.length;
      view.dispatch({ changes, selection: EditorSelection.range(s.anchor + d, s.head + d), scrollIntoView: true, userEvent: 'input' });
      view.focus();
    }

    // Põe `prefix` no início das linhas selecionadas (ou da linha do cursor), no lugar da marca que lá estiver (título,
    // item de lista, caixa de tarefa: «- item» com Tarefa dá «- [ ] item»); se todas já o tiverem (`re`), tira-o
    function prefixLines(prefix, re) {
      const { state } = view;
      const s = sel();
      const { from, to } = s;
      const first = state.doc.lineAt(from);
      const last = state.doc.lineAt(to > from && state.doc.lineAt(to).from === to ? to - 1 : to);
      let lines = [];
      for (let n = first.number; n <= last.number; n++) lines.push(state.doc.line(n));
      // com várias linhas selecionadas, as que estão em branco ficam como estão
      if (lines.length > 1 && lines.some((l) => l.text.trim())) lines = lines.filter((l) => l.text.trim());
      const all = lines.every((l) => re.test(l.text));
      let cursor = null; // sem seleção, o cursor fica no mesmo sítio do texto da linha
      const changes = lines.map((l) => {
        if (all) return { from: l.from, to: l.from + l.text.match(re)[0].length };
        const r = window.MarktonInserir.comPrefixo('', l.text, prefix);
        if (s.empty) cursor = l.from + Math.max(r.cursor, r.texto.length - (l.to - s.head));
        return { from: l.from, to: l.to, insert: r.texto };
      });
      const set = state.changes(changes);
      const selection = !s.empty ? EditorSelection.cursor(set.mapPos(last.to, 1)) : EditorSelection.cursor(cursor === null ? set.mapPos(s.head, 1) : cursor);
      view.dispatch({ changes: set, selection, scrollIntoView: true, userEvent: 'input' });
      view.focus();
    }

    // Uma inserção da lista de comandos (js/inserir.js). `remove`: o «/pesquisa» a tirar do texto, de onde veio o
    // comando; sem ele, a inserção é no cursor (ou usa o texto selecionado). É uma só alteração: anula-se de uma vez
    function applyInsert(ins, remove) {
      const base = view.state;
      const s = base.selection.main;
      const first = base.changes(remove ? { from: remove.from, to: remove.to } : []);
      const mid = remove ? base.update({ changes: first }).state : base;
      const from = remove ? remove.from : ins.substitui ? s.from : s.to;
      const c = window.MarktonInserir.aplicar(mid.doc.toString(), from, remove ? remove.from : s.to, ins);
      if (c) {
        view.dispatch({
          changes: first.compose(mid.changes({ from: c.from, to: c.to, insert: c.insert })),
          selection: { anchor: c.anchor, head: c.head }, scrollIntoView: true, userEvent: 'input'
        });
      } else if (remove) view.dispatch({ changes: first, selection: { anchor: remove.from }, userEvent: 'input' });
      view.focus();
      if (c && ins.sugerir) startCompletion(view);
    }

    function insertBlock(block, selFrom, selTo) {
      const { from } = sel();
      const before = text(Math.max(0, from - 2), from);
      const lead = from === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
      insert(lead + block, lead.length + selFrom, lead.length + selTo);
    }

    return {
      view,
      getValue: () => view.state.doc.toString(),
      // Novo documento: estado novo (histórico de anular limpo)
      setDoc(value) {
        silent = true;
        // O cursor começa a seguir às propriedades: no texto formatado vê-se logo a tabela, e não o texto delas
        const P = window.MarktonPropriedades;
        const text = String(value).replace(/\r\n?/g, '\n');
        const fm = P ? P.parse(text) : null;
        view.setState(EditorState.create({ doc: text, selection: { anchor: fm && fm.has ? Math.min(fm.end, text.length) : 0 }, extensions: extensions() }));
        silent = false;
        slashSet(null);
        view.scrollDOM.scrollTop = 0;
      },
      // Separadores: o estado completo (texto, cursor, anular/refazer) e a posição do scroll
      snapshot() {
        return { state: view.state, scroll: view.scrollSnapshot ? view.scrollSnapshot() : null, top: view.scrollDOM.scrollTop };
      },
      restore(snap) {
        silent = true;
        slashSet(null);
        view.setState(snap.state);
        // As opções podem ter mudado depois de o estado ser guardado (texto formatado, números de linha, edição)
        view.dispatch({
          effects: [
            editable.reconfigure([EditorView.editable.of(isEditable), EditorState.readOnly.of(!isEditable)]),
            attrsC.reconfigure(attrsExt()),
            gutter.reconfigure(gutterExt()),
            liveC.reconfigure(liveExt()),
            activeLineC.reconfigure(isLive ? [] : highlightActiveLine()),
            highlightC.reconfigure(syntaxHighlighting(isLive ? liveHighlight : highlight))
          ]
        });
        silent = false;
        if (snap.scroll) view.dispatch({ effects: snap.scroll });
        else view.scrollDOM.scrollTop = snap.top || 0;
      },
      // Atualização vinda do servidor: mantém cursor e scroll, sem marcar como alteração local
      replaceAll(value) {
        const pos = Math.min(sel().head, value.length);
        const top = view.scrollDOM.scrollTop;
        silent = true;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, selection: { anchor: pos } });
        silent = false;
        view.scrollDOM.scrollTop = top;
      },
      // Substituição anulável (ex.: restaurar uma versão): conta como alteração local
      applyText(value) {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, selection: { anchor: 0 }, scrollIntoView: true, userEvent: 'input.replace' });
      },
      startCompletion: () => startCompletion(view),
      blur: () => view.contentDOM.blur(),
      setEditable(on) {
        isEditable = on;
        view.dispatch({ effects: editable.reconfigure([EditorView.editable.of(on), EditorState.readOnly.of(!on)]) });
      },
      // Nota cifrada: sem correção ortográfica, autocorreção, sugestões nem maiúsculas automáticas (ver isPrivate).
      // Chama-se antes de pôr o texto no editor (setDoc, restore), para o texto nunca lá estar com elas ligadas.
      setPrivate(on) {
        if (isPrivate === Boolean(on)) return;
        isPrivate = Boolean(on);
        view.dispatch({ effects: attrsC.reconfigure(attrsExt()) });
      },
      isPrivate: () => isPrivate,
      setLineNumbers(on) { wantLineNumbers = on; view.dispatch({ effects: gutter.reconfigure(gutterExt()) }); },
      // Texto formatado: o Markdown mostra-se já com a formatação, exceto onde está o cursor
      setLive(on) {
        if (on === isLive) return;
        isLive = on;
        view.dispatch({ effects: [liveC.reconfigure(liveExt()), gutter.reconfigure(gutterExt()), activeLineC.reconfigure(on ? [] : highlightActiveLine()), highlightC.reconfigure(syntaxHighlighting(on ? liveHighlight : highlight))] });
      },
      focus() { view.focus(); },
      hasFocus: () => view.hasFocus,
      moveToEnd() { const end = view.state.doc.length; view.dispatch({ selection: { anchor: end }, scrollIntoView: true }); view.focus(); },
      // Cursor (ou seleção) num sítio, com essa linha a `y` px do topo da área visível (duplo toque no Ler)
      placeCursor(anchor, head = anchor, y = 8) {
        const n = view.state.doc.length;
        const a = Math.max(0, Math.min(anchor, n)); const h = Math.max(0, Math.min(head, n));
        view.dispatch({ selection: EditorSelection.range(a, h), effects: EditorView.scrollIntoView(h, { y: 'start', yMargin: y }) });
      },
      setCursor(pos) { view.dispatch({ selection: { anchor: Math.max(0, Math.min(pos, view.state.doc.length)) }, scrollIntoView: true }); view.focus(); },
      insert, wrap, prefixLines, insertBlock, applyInsert,
      // Sem seleção, seleciona a palavra onde está o cursor (se estiver numa)
      selectWord() {
        const w = cursorWord();
        if (w) view.dispatch({ selection: EditorSelection.range(w.from, w.to) });
      },
      // Menu «/»: fechar (o «/» fica no texto), deixar só o «/» (o que se escrever a seguir filtra o segundo passo)
      // e trazer o cursor para a vista (o menu pode ficar por cima dele, em ecrãs de toque)
      slashClose() { slashSet(null); },
      // O mesmo menu aberto por um botão (sem «/» no texto nem pesquisa): `botao` chega à app no onChange
      slashOpen(botao) { const { head } = sel(); slashSet({ from: head, to: head, query: '', botao }); },
      slashClear() { if (slash && slash.to > slash.from + 1) view.dispatch({ changes: { from: slash.from + 1, to: slash.to }, userEvent: 'input' }); },
      revealCursor() { view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) }); },
      selectedText: () => { const { from, to } = sel(); return text(from, to); },
      undo: () => { undo(view); view.focus(); },
      redo: () => { redo(view); view.focus(); },
      openSearch: () => openSearchPanel(view),
      // Linha (0-based, fracionária) no topo da área visível
      topLine() {
        const y = view.scrollDOM.scrollTop - view.documentPadding.top;
        const block = view.lineBlockAtHeight(Math.max(0, y));
        const n = view.state.doc.lineAt(block.from).number - 1;
        return n + Math.min(1, Math.max(0, (y - block.top) / Math.max(1, block.height)));
      },
      lineCount: () => view.state.doc.lines,
      atTop: () => view.scrollDOM.scrollTop <= 0,
      atBottom: () => view.scrollDOM.scrollTop >= view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight - 2,
      scrollRatio: () => view.scrollDOM.scrollTop / Math.max(1, view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight),
      goToLine(line, { focus = false } = {}) {
        const l = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(1, line + 1)));
        view.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: 'start', yMargin: 8 }) });
        if (focus) view.focus();
      },
      refresh() { view.requestMeasure(); },
      // Volta a desenhar o texto formatado (as vistas, quando as outras notas mudam)
      refreshLive() { if (isLive) view.dispatch({ selection: view.state.selection }); }
    };
  }

  window.MarktonEditor = { create };
})();
