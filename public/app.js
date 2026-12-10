/* Markton: lógica da app */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  // Painéis: o segundo (o da direita, com dois lado a lado) é uma cópia do primeiro, feita já, antes de a app ligar
  // os eventos e criar os editores. Os ids levam um «2» no fim; voltar/avançar e a barra de formatação são da app toda
  // (ver «Painéis»). Só está na página com dois painéis: com um, a página é a de sempre
  const group2 = (() => {
    const g1 = $('#group').cloneNode(true);
    g1.querySelectorAll('.doctab-nav, .fmtbar').forEach((n) => n.remove());
    for (const n of [g1, ...g1.querySelectorAll('[id]')]) n.id += '2';
    for (const a of ['aria-controls', 'aria-labelledby']) g1.querySelectorAll(`[${a}]`).forEach((n) => n.setAttribute(a, n.getAttribute(a) + '2'));
    g1.classList.remove('active');
    g1.hidden = true;
    return g1;
  })();
  const els = {
    body: document.body,
    preview: $('#preview'),
    previewPane: $('#previewPane'),
    docList: $('#docList'),
    docCount: $('#docCount'),
    listLabel: $('#listLabel'),
    sortBtn: $('#sortBtn'),
    search: $('#search'),
    title: $('#docTitle'),
    crumb: $('#crumb'),
    favBtn: $('#favBtn'),
    status: $('#status'),
    conflict: $('#conflict'),
    moreBtn: $('#moreBtn'),
    moreMenu: $('#moreMenu'),
    toast: $('#toast'),
    dropzone: $('#dropzone'),
    importInput: $('#importInput'),
    imageInput: $('#imageInput'),
    dialog: $('#dialog'),
    dialogTitle: $('#dialogTitle'),
    dialogText: $('#dialogText'),
    dialogInput: $('#dialogInput'),
    dialogList: $('#dialogList'),
    dialogOk: $('#dialogOk'),
    panel: $('#panel'),
    panelTitle: $('#panelTitle'),
    panelBody: $('#panelBody'),
    stats: $('#stats'),
    outline: $('#outline'),
    backlinks: $('#backlinks'),
    backlinkList: $('#backlinkList'),
    mentions: $('#mentions'),
    mentionList: $('#mentionList'),
    syncBtn: $('#syncBtn'),
    toolbar: $('#toolbar'),
    fmtBar: $('#fmtBar'),
    slashMenu: $('#slashMenu'),
    tabsBar: $('#docTabsBar'),
    tabs: $('#docTabs'),
    tabNew: $('#tabNewDoc')
  };

  const state = {
    docs: [],
    folders: [],
    listSig: '',
    path: null,
    updated: 0,
    lastSaved: '',
    dirty: false,
    saving: false,
    savePending: false,
    conflict: false,
    keepVersion: false,
    // Nota cifrada: `cifrada` se a nota aberta o é; `locked` enquanto não se der a frase-passe (ver "Notas cifradas")
    cifrada: false,
    locked: false,
    // O aviso por cima de uma nota cifrada aberta: null, { kind: 'antiga', counter, seen } (versão mais antiga do que
    // a que este dispositivo já abriu) ou { kind: 'v1' } (ainda no formato antigo)
    cipherNotice: null,
    saveTimer: null,
    renderTimer: null,
    retryTimer: null,
    sync: true,
    session: null,
    sort: 'name',
    expanded: new Set(),
    searchSeq: 0,
    searchResults: null,
    selected: new Map(), // "kind:caminho" -> { kind, path }
    selectMode: false,
    anchor: null,
    // Separadores (documentos abertos). Os campos de cima (path, updated, dirty, …) são sempre os do ativo;
    // os outros guardam o seu estado no registo do separador (ver "Separadores")
    tabs: [],
    // Espaços (isolados, como os cofres do Obsidian): as pastas de topo que são espaços e a informação de cada um
    // (nome, cor, ícone, pastas do diário e dos modelos; o principal primeiro), que vêm com a lista, e o espaço ativo
    // ('' = o principal). state.docs e state.folders têm só as do espaço ativo; allDocs e allFolders, todas.
    spaces: [],
    spaceInfos: [],
    // a cor das pastas ({ caminho desde a raiz: cor }, das cores dos espaços), que vem com a lista
    folderColors: {},
    space: '',
    allDocs: [],
    allFolders: []
  };

  const wide = window.matchMedia('(min-width: 960px)');
  const isDark = () => document.documentElement.dataset.theme === 'dark';
  const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1);
  const folderOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const docUrl = (p) => '/api/docs/' + encodeURIComponent(p);
  const folderUrl = (p) => '/api/pastas/' + encodeURIComponent(p);
  // A tradução (js/i18n.js): os textos vêm de public/i18n, as datas e os números seguem a língua
  const I18N = window.MarktonI18n;
  const { t } = I18N;
  const collator = I18N.collator({ sensitivity: 'base', numeric: true });
  // Os textos da página na língua da app, antes de o resto do código os mexer (o servidor já os pôs; isto cobre uma
  // página guardada pelo service worker noutra língua)
  I18N.aplicar();
  I18N.aplicar(group2);

  // Espaços (as regras estão em js/espacos.js): há sempre um espaço ativo, e a app mostra só o que é dele. As notas de
  // fora do espaço ativo não aparecem em lado nenhum: state.docs e state.folders têm só as do espaço (applyScope);
  // state.allDocs e state.allFolders, todas (para saber onde está uma nota de outro espaço e para o gestor de espaços).
  const ESP = window.MarktonEspacos;
  const SPACE_KEY = 'markton:espaco';
  const TABS_KEY = 'markton:separadores'; // os separadores do principal; os de um espaço ficam em markton:separadores:<espaço>
  const tabsKey = (space = state.space) => (space ? TABS_KEY + ':' + space : TABS_KEY);
  const inSpace = (p) => ESP.inSpace(p, state.space, state.spaces);
  const spaceDocs = () => state.docs;
  const spaceInfo = (s = state.space) => state.spaceInfos.find((i) => i.pasta === s) || { pasta: s, nome: s || ESP.MAIN_NAME, cor: '', icone: '', ...ESP.DEFAULT_DIRS };
  const spaceLabel = (s) => spaceInfo(s).nome;
  // O espaço de uma nota (ou de uma pasta) qualquer
  const spaceOfPath = (p) => ESP.spaceOf(p, state.spaces);
  // state.docs e state.folders passam a ser as do espaço ativo
  function applyScope() {
    state.docs = ESP.scope(state.allDocs, state.space, state.spaces);
    state.folders = ESP.scopeFolders(state.allFolders, state.space, state.spaces);
  }

  /* ---------- Utilitários ---------- */

  const DRAFT_PREFIX = 'markton:rascunho:';
  const CIF = window.MarktonCifra; // notas cifradas com frase-passe (ver "Notas cifradas")
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) {
      // Numa nota cifrada, o rascunho só leva o ficheiro já cifrado: o texto nunca chega ao armazenamento do browser
      if (k.startsWith(DRAFT_PREFIX) && !draftAllowed(k.slice(DRAFT_PREFIX.length), v)) return;
      try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* armazenamento indisponível */ }
    },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignorar */ } }
  };
  // As chaves das notas cifradas abertas neste separador do browser: caminho -> { key, salt, iterations }.
  // Só existem em memória (a chave nem sequer é extraível) e somem-se quando a nota bloqueia (ver "Notas cifradas")
  const vault = new Map();
  const lockEls = { pane: $('#lockPane'), form: $('#lockForm'), user: $('#lockUser'), input: $('#lockInput'), error: $('#lockError'), btn: $('#lockBtn'), force: $('#lockForce') };
  const noticeEls = { box: $('#cipherNotice'), text: $('#cipherNoticeText'), btn: $('#cipherNoticeBtn') };
  // Os dois painéis (ver «Painéis»). `G` é o que tem o foco: é dele que são state.path, state.tabs, …, o `editor` e os
  // elementos em els, lockEls e noticeEls; o outro guarda o que é seu em `saved`
  function makeGroup(n) {
    const root = n ? group2 : $('#group');
    const q = (id) => root.querySelector('#' + id + (n ? '2' : ''));
    return {
      root, tabsBar: q('docTabsBar'), tabs: q('docTabs'), tabNew: q('tabNewDoc'),
      title: q('paneTitle'), status: q('paneStatus'), seg: root.querySelector('.pane-seg'), close: q('paneClose'),
      conflict: q('conflict'), conflictLoad: q('conflictLoad'), conflictKeep: q('conflictKeep'),
      notice: { box: q('cipherNotice'), text: q('cipherNoticeText'), btn: q('cipherNoticeBtn') },
      lock: { pane: q('lockPane'), form: q('lockForm'), user: q('lockUser'), input: q('lockInput'), error: q('lockError'), btn: q('lockBtn'), force: q('lockForce') },
      workspace: q('workspace'), editorHost: q('editorHost'), splitter: q('splitter'), previewPane: q('previewPane'), preview: q('preview'),
      // saved: { path, tabs, live } quando não tem o foco; changed: escreveu-se nele antes de ganhar o foco;
      // stale: a nota dele mudou entretanto (é lida de novo quando ganhar o foco)
      editor: null, saved: null, renderSeq: 0, renderTimer: 0, changed: false, stale: false
    };
  }
  const groups = [makeGroup(0), makeGroup(1)];
  let G = groups[0];
  let quietSwap = 0; // > 0 enquanto se passa de raspão pelo outro painel (ver withGroup)
  const cifraEls = { dialog: $('#cifraDialog'), form: $('#cifraForm'), title: $('#cifraTitle'), body: $('#cifraBody'), error: $('#cifraError'), ok: $('#cifraOk'), cancel: $('#cifraCancel') };

  // Configuração que vale em todos os dispositivos (no servidor; aqui fica uma cópia para sem ligação)
  // (os nomes das pastas por omissão são dados gravados: não mudam com a língua)
  const CONFIG_DEFAULTS = { modelos: 'Modelos', diario: 'Diário', modeloDiario: '', imagens: 'pedir' }; // i18n: fixo
  let config = { ...CONFIG_DEFAULTS, ...(store.get('markton:config') || {}) };
  async function loadConfig() {
    try { config = { ...CONFIG_DEFAULTS, ...(await api('GET', '/api/config')) }; store.set('markton:config', config); } catch { /* fica a cópia */ }
    return config;
  }

  let toastTimer;
  // Aviso breve; `action` ({ label, run }) mostra um botão (ex.: Anular)
  function toast(msg, kind = '', action = null) {
    els.toast.replaceChildren(el('span', { text: msg }));
    if (action) {
      els.toast.append(el('button', { class: 'toast-btn', onclick: () => { els.toast.hidden = true; action.run(); } }, action.label));
    }
    els.toast.className = 'toast' + (kind ? ' ' + kind : '') + (action ? ' with-action' : '');
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, action ? 8000 : 3400);
  }

  function setStatus(text, kind = '') {
    if (!kind && text && els.body.classList.contains('offline')) { text = t('app.estado.semLigacao'); kind = 'error'; }
    groupStatus(G, text, kind);
    if (quietSwap) return; // (só de passagem por outro painel: a barra de baixo é a do que tem o foco)
    els.status.textContent = text;
    els.status.className = 'status' + (kind ? ' ' + kind : '');
  }
  // O estado da gravação no cabeçalho de um painel
  function groupStatus(g, text, kind = '') {
    g.status.textContent = text;
    g.status.className = 'pane-status' + (kind ? ' ' + kind : '');
  }

  const DATA_CURTA = { day: 'numeric', month: 'short', year: 'numeric' };
  function ago(ms) {
    const s = Math.round((ms - Date.now()) / 1000);
    const abs = Math.abs(s);
    if (abs < 45) return t('app.tempo.agoraMesmo');
    if (abs < 3600) return I18N.relativo(Math.round(s / 60), 'minute');
    if (abs < 86400) return I18N.relativo(Math.round(s / 3600), 'hour');
    if (abs < 86400 * 30) return I18N.relativo(Math.round(s / 86400), 'day');
    return I18N.data(ms, DATA_CURTA);
  }
  // Versão curta para a lista: "agora", "há 5 min", "há 3 h", "há 2 dias", "12 nov 2025"
  function agoShort(ms) {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 45) return t('app.tempo.agora');
    if (s < 3600) return t('app.tempo.haMin', { n: Math.max(1, Math.round(s / 60)) });
    if (s < 86400) return t('app.tempo.haHoras', { n: Math.round(s / 3600) });
    const d = Math.round(s / 86400);
    if (d < 30) return d === 1 ? t('app.tempo.ontem') : t('app.tempo.haDias', { n: d });
    return I18N.data(ms, DATA_CURTA);
  }
  const dateTimeFmt = { format: (d) => I18N.data(d, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) };
  const timeFmt = { format: (d) => I18N.data(d, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) };
  const savedLabel = () => t('app.estado.guardadoAs', { hora: timeFmt.format(new Date()) });
  const nf = { format: (n) => I18N.numero(n) };
  const kb = (n) => (n < 1024 ? `${nf.format(n)} B` : `${nf.format(Math.round(n / 102.4) / 10)} KB`);
  const bytes = (n) => (n < 1024 * 1024 ? kb(n) : n < 1024 ** 3 ? `${nf.format(Math.round(n / 1024 / 102.4) / 10)} MB` : `${nf.format(Math.round(n / 1024 ** 2 / 102.4) / 10)} GB`);
  // Preferências simples deste dispositivo (texto, lidas também pelo theme.js)
  const pref = {
    get(k, d = '') { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* sem armazenamento */ } }
  };
  const escapeHtml = MarktonMarkdown.escapeHtml;

  function download(filename, content, type) {
    const blob = content instanceof Blob ? content : new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      return ok;
    }
  }

  function el(tag, attrs = {}, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) if (c != null) n.append(c);
    return n;
  }
  // A marca: uma folha de árvore com linhas de texto. As cores vêm do tema (--brand), não da cor de destaque.
  const brandMark = (size) => {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg');
    for (const [k, v] of [['class', 'mark'], ['viewBox', '0 0 72 72'], ['width', size], ['height', size], ['aria-hidden', 'true']]) s.setAttribute(k, v);
    for (const [cls, d] of [['mark-leaf', 'M12 6h30c14 0 24 10 24 24v30a6 6 0 0 1-6 6H30C16 66 6 56 6 42V12a6 6 0 0 1 6-6z'], ['mark-lines', 'M20 26h28M20 36h32M20 46h18']]) {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('class', cls); p.setAttribute('d', d);
      s.appendChild(p);
    }
    return s;
  };
  const icon = (id) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    u.setAttribute('href', '#' + id);
    s.appendChild(u);
    return s;
  };
  // Texto com os termos destacados, sem HTML injetável
  function highlightText(text, terms) {
    const frag = document.createDocumentFragment();
    if (!terms.length) { frag.append(text); return frag; }
    const fold = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const f = fold(text);
    if (f.length !== text.length) { frag.append(text); return frag; }
    let i = 0;
    while (i < text.length) {
      let best = -1; let len = 0;
      for (const t of terms) { const j = f.indexOf(t, i); if (j >= 0 && (best < 0 || j < best)) { best = j; len = t.length; } }
      if (best < 0) { frag.append(text.slice(i)); break; }
      frag.append(text.slice(i, best), el('mark', { text: text.slice(best, best + len) }));
      i = best + len;
    }
    return frag;
  }

  /* ---------- API ---------- */

  async function api(method, url, body) {
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
        credentials: 'same-origin',
        cache: 'no-store'
      });
    } catch {
      // Sem rede (ou servidor inacessível): o pedido não chegou a sair
      if (!els.body.classList.contains('offline')) setOnline(false);
      throw Object.assign(new Error(t('app.util.semLigacaoServidor')), { status: 0, offline: true });
    }
    // (X-Folha-Offline: o do service worker de quando a app se chamava Folha, que pode ainda estar a servir)
    if (res.headers.get('X-Markton-Offline') === '1' || res.headers.get('X-Folha-Offline') === '1') { if (!els.body.classList.contains('offline')) setOnline(false); }
    else if (els.body.classList.contains('offline')) setOnline(true);
    let data = null;
    try { data = await res.json(); } catch { /* sem corpo */ }
    if (res.status === 401 && !url.startsWith('/api/logout')) {
      goLogin();
      throw Object.assign(new Error(t('app.util.sessaoExpirada')), { status: 401 });
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || t('app.util.erroEstado', { estado: String(res.status) }));
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  let leaving = false;
  // Cópias offline (cache do service worker): apagadas quando a sessão termina
  function clearOfflineData() {
    try { navigator.serviceWorker?.controller?.postMessage({ type: 'limpar-dados' }); } catch { /* ignorar */ }
    try { for (const c of ['markton-api', 'markton-media', 'folha-api', 'folha-media']) window.caches?.delete(c); } catch { /* ignorar */ }
  }
  function goLogin() {
    if (leaving) return;
    leaving = true;
    clearOfflineData();
    try { wipeKeys(); } catch { /* sair na mesma */ }
    // As alterações por guardar ficam como rascunho local e são recuperadas depois do login
    location.replace('/login' + location.hash);
  }

  /* ---------- Markdown ---------- */

  // Para onde vai [[alvo]]: só dentro do espaço (o caminho dentro do espaço, ou só o nome; com o mesmo nome em vários
  // sítios, primeiro a nota da mesma pasta, depois a da raiz do espaço). `other`: a nota de outro espaço onde a
  // ligação iria dar (a ligação aparece partida, com «Existe no espaço X»)
  let linkIndex = { docs: null, ix: null };
  function findLink(target) {
    if (linkIndex.docs !== state.allDocs) linkIndex = { docs: state.allDocs, ix: ESP.index(state.allDocs) };
    return ESP.resolve(linkIndex.ix, target, { here: state.path ? folderOf(state.path) : '', space: state.space, spaces: state.spaces });
  }
  const findDoc = (target) => findLink(target).doc;

  // [[Nota]], [[Nota#Título]] ou [[#Título]] (nesta nota) -> { doc, anchor }; doc null se não existir
  function resolveTarget(target) {
    const whole = findDoc(target);
    if (whole) return { doc: whole.path, anchor: '', base: target };
    const [base, anchor] = MarktonMarkdown.splitAnchor(target);
    if (!anchor) return { doc: null, anchor: '', base };
    if (!base) return { doc: state.path, anchor, base };
    const d = findDoc(base);
    return { doc: d ? d.path : null, anchor, base };
  }

  // Conteúdo das notas embutidas (em cache até a nota mudar; a de um separador por gravar vem do editor)
  const embedCache = new Map();
  // Uma nota cifrada não se embute noutra: o texto dela não sai do separador onde foi aberta
  const CIPHER_EMBED = { content: '*' + t('app.cifradas.embutida') + '*', updated: 0 };
  async function loadEmbed(p) {
    if (isCifrada(p)) return CIPHER_EMBED;
    const t = tabOf(p);
    if (t && t.dirty && t.snap) return { content: t.snap.state.doc.toString() };
    const d = state.docs.find((x) => x.path === p);
    const c = embedCache.get(p);
    if (c && (!d || c.updated >= d.updated)) return c;
    const doc = await api('GET', docUrl(p));
    if (CIF.isEncrypted(doc.content)) return CIPHER_EMBED;
    const v = { content: doc.content, updated: doc.updated };
    embedCache.set(p, v);
    return v;
  }

  // As etiquetas e as propriedades de uma nota, lidas do texto (o servidor faz o mesmo quando a grava)
  const noteMeta = (content) => ({ tags: MarktonEtiquetas.extractTags(content), props: MarktonPropriedades.parse(content).props });
  // Vistas (blocos ```vista): `gen` muda quando têm de ser desenhadas outra vez; `tasks` guarda as tarefas já lidas
  const views = { gen: 0, tasks: null, tasksSpace: '', timer: 0, typing: 0 };

  const renderer = MarktonMarkdown.create({
    isDark,
    externalImages: () => config.imagens,
    tagLinks: true,
    loadEmbed,
    renderView: (src) => renderView(src),
    resolveWiki(target) {
      const r = resolveTarget(target);
      if (r.doc) return { href: '#' + encodeURIComponent(r.doc), path: r.doc + (r.anchor ? '#' + r.anchor : ''), doc: r.doc, anchor: r.anchor };
      // (uma nota de outro espaço: a ligação fica partida, e diz onde está)
      const other = r.base ? findLink(r.base).other : null;
      if (other) return { href: '#' + encodeURIComponent(r.base), path: r.base, missing: true, title: t('app.espacos.existeNoEspaco', { espaco: spaceLabel(spaceOfPath(other.path)) }) };
      return { href: '#' + encodeURIComponent(r.base), path: r.base, missing: true };
    }
  });

  /* ---------- Editor ---------- */

  const mobile = window.matchMedia('(max-width: 959px)');
  const coarse = window.matchMedia('(pointer: coarse)'); // ecrã de toque
  // Separadores de pré-visualização: só com rato e com a lista ao lado. Num ecrã de toque, ou com a lista em gaveta
  // (ecrãs estreitos), fixar pedia um segundo toque: aí um toque abre logo num separador fixo
  const previewTabs = () => wide.matches && !coarse.matches;
  // estado da barra de formatação (declarado antes do editor, que avisa das mudanças de seleção)
  let formatRaf = 0;
  let dragging = false; // a seleção ainda está a ser arrastada com o rato
  // Onde fica a barra de formatação: num ecrã de toque, ou com a lista em gaveta (telemóvel e tablet), por cima do
  // teclado enquanto se escreve; no computador (rato e lista ao lado), fixa por cima do editor, se não a desligarem
  const barDocked = () => coarse.matches || !wide.matches;
  const fixedBarOn = () => pref.get('markton:barra-formatacao', 'fixa') !== 'selecao';
  let kbClosed = false; // o teclado do ecrã fechou-se com o cursor ainda no texto (ex.: o «voltar» do Android)
  let kbBelow = 0; // o que fica escondido por baixo do que está à vista (o teclado), em px: a barra sobe isto (--kb)
  // Menu «/» (declarado antes dos editores, que avisam quando se escreve o «/»): os comandos de inserção estão
  // numa lista só (js/inserir.js), que o menu «/», o submenu «Inserir» do ⋯ e a barra de formatação leem
  const INS = window.MarktonInserir;
  const slashOn = () => pref.get('markton:menu-inserir', '1') !== '0';
  // ed: o editor onde está aberto; ctx: { from, to, query } (e botao, se foi um botão da barra que o abriu);
  // cmd: o comando no segundo passo (linguagem, data)
  const slash = { ed: null, ctx: null, cmd: null, items: [], index: 0 };
  const slashShown = () => !els.slashMenu.hidden;
  // O teclado e o que fica por cima dele (a barra de formatação e, por cima dela, o menu «/»): o cursor não vai para
  // trás disso. O editor vai até ao fundo do ecrã, por baixo do teclado: sem contar com o teclado, o cursor ficava
  // atrás dele, e o Chrome do Android deslocava a página toda para o mostrar
  const editorMargins = () => {
    const bar = els.fmtBar.hidden || !els.fmtBar.classList.contains('docked') ? 0 : els.fmtBar.offsetHeight;
    const menu = slashShown() && els.slashMenu.classList.contains('docked') ? els.slashMenu.offsetHeight : 0;
    return bar || menu || kbBelow ? { bottom: kbBelow + bar + menu + 8 } : null;
  };
  let mediaTarget = null; // o editor que pediu um ficheiro pelo menu
  const narrowLines = window.matchMedia('(max-width: 639px)');
  // O editor de um painel (cada painel tem o seu; o `editor` é o do painel com o foco). As funções que ele chama
  // trabalham no painel com o foco: o que se escreve num painel dá-lhe o foco antes (ver activateGroup)
  function createEditor(g) {
    let ed = null;
    ed = MarktonEditor.create({
      parent: g.editorHost,
      placeholder: t('app.docs.placeholderEditor'),
      lineNumbers: !narrowLines.matches,
      onChange() {
        if (ed !== editor) { g.changed = true; return; } // (fica por tratar até ele ganhar o foco)
        markDirty(); scheduleRender(); updateStats(); viewsTyped();
      },
      onSelection() { if (ed === editor) scheduleFormatBar(); },
      scrollMargins: editorMargins,
      slash: { enabled: slashOn, onChange: (ctx) => slashUpdate(ed, ctx), onKey: (key) => slashKey(key) },
      onScroll() { if (ed !== editor) return; scheduleFormatBar(); slashPlace(); if (Date.now() - syncLock > 60) requestAnimationFrame(syncPreview); },
      onFiles(files) { activateGroup(g); return handleFiles(files, { fromEditor: true }); },
      live: {
        externalImages: () => config.imagens,
        renderBlock: (src) => renderer.renderFragment(src, { path: pathOf(g) }),
        viewGen: () => views.gen,
        onOpenWiki: (target) => followWiki(target),
        onOpenTag: (tag) => showTag(tag),
        onOpenLink: (href) => {
          if (/^https?:\/\//i.test(href)) window.open(href, '_blank', 'noopener');
          else if (href.startsWith('#')) location.hash = href;
        }
      },
      tagNames: () => allTags().map((t) => t.name),
      propKeys: () => propKeys(),
      propValues: (key) => propValues(key),
      // Títulos de uma nota, para [[Nota#…]] ('' = esta nota)
      async headingNames(base) {
        let text = '';
        if (!base.trim()) text = ed.getValue();
        else {
          const d = findDoc(base);
          if (!d) return [];
          try { text = d.path === pathOf(g) ? ed.getValue() : (await loadEmbed(d.path)).content; } catch { return []; }
        }
        return [...new Set(MarktonMarkdown.headingsOf(text).map((h) => h.text).filter(Boolean))];
      },
      docNames() {
        // Nome curto quando é único, caminho completo quando há repetidos
        const count = new Map();
        for (const d of state.docs) count.set(d.name.toLowerCase(), (count.get(d.name.toLowerCase()) || 0) + 1);
        // (o caminho é dentro do espaço: as ligações não saem dele)
        return state.docs.filter((d) => d.path !== state.path).map((d) => (count.get(d.name.toLowerCase()) > 1 ? ESP.rel(d.path, state.space) : d.name));
      },
      keys: [
        { key: 'Mod-s', run: () => saveNow() },
        // Voltar / avançar entre documentos (no Mac, Alt+← move por palavras: aí Ctrl+- e Ctrl+Shift+-, como no VS Code)
        { key: 'Alt-ArrowLeft', mac: 'Ctrl--', run: () => navBack() },
        { key: 'Alt-ArrowRight', mac: 'Ctrl-Shift--', run: () => navForward() },
        { key: 'Mod-Shift-l', run: () => toggleLive() },
        { key: 'Mod-b', run: () => FORMATS.bold() },
        { key: 'Mod-i', run: () => FORMATS.italic() },
        { key: 'Mod-k', run: () => FORMATS.link() },
        { key: 'Mod-Shift-x', run: () => FORMATS.strike() }
      ]
    });
    return ed;
  }
  let editor = (groups[0].editor = createEditor(groups[0]));
  narrowLines.addEventListener('change', (e) => groups.forEach((g) => g.editor && g.editor.setLineNumbers(!e.matches)));

  /* ---------- Renderização ---------- */

  // A pré-visualização de um painel (por omissão, a do que tem o foco; o índice do «Sobre a nota» é só desse)
  async function render(g = G) {
    const seq = ++g.renderSeq;
    const text = g.editor.getValue();
    const path = pathOf(g);
    const done = () => { if (g === G && !quietSwap) { renderOutline(); tapHint.update(); } };
    if (!path) {
      g.preview.replaceChildren(el('div', { class: 'empty-state' }, el('h2', { text: t('app.docs.semDocumento') }), el('p', { text: t('app.docs.semDocumentoDica') })));
      done();
      return;
    }
    if (!text.trim()) {
      g.preview.replaceChildren(el('p', { class: 'empty', text: t('app.docs.vazio') }));
      done();
      return;
    }
    const frag = await renderer.renderFragment(text, { path });
    if (seq !== g.renderSeq) return;
    patchKeepingFrames(g.preview, [...frag.childNodes]);
    done();
  }

  // Substitui o conteúdo, mas os blocos com PDF (iframe) iguais aos de antes ficam no lugar, sem recarregar
  function patchKeepingFrames(root, nodes) {
    const sig = (n) => n.outerHTML.replace(/ data-line="\d+"/g, '');
    const old = new Map();
    for (const n of root.children) if (n.querySelector('iframe')) { const k = sig(n); if (!old.has(k)) old.set(k, n); }
    if (!old.size) { root.replaceChildren(...nodes); return; }
    const want = nodes.map((n) => {
      if (n.nodeType !== 1 || !n.querySelector('iframe')) return n;
      const k = sig(n);
      const o = old.get(k);
      if (!o) return n;
      old.delete(k);
      // os números de linha (para sincronizar o scroll) podem ter mudado
      const a = [n, ...n.querySelectorAll('[data-line]')];
      const b = [o, ...o.querySelectorAll('[data-line]')];
      a.forEach((x, i) => { if (b[i] && x.dataset.line) b[i].dataset.line = x.dataset.line; });
      return o;
    });
    const keep = new Set(want);
    for (const n of [...root.childNodes]) if (!keep.has(n)) n.remove();
    let cur = root.firstChild;
    for (const n of want) {
      if (n === cur) cur = cur.nextSibling;
      else root.insertBefore(n, cur);
    }
  }
  function scheduleRender(delay = 140) {
    const g = G;
    clearTimeout(g.renderTimer);
    g.renderTimer = setTimeout(() => render(g), delay);
  }

  /* ---------- Índice e referências ---------- */

  let headings = [];
  function renderOutline() {
    headings = [...els.preview.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter((h) => !h.closest('.embed'));
    els.outline.replaceChildren();
    if (!headings.length) {
      els.outline.appendChild(el('li', { class: 'doc-empty', text: state.path ? t('app.docs.semTitulos') : t('app.docs.abreParaIndice') }));
      return;
    }
    headings.forEach((h, i) => {
      h.id = 'titulo-' + (i + 1);
      const label = h.textContent.trim() || t('app.docs.semTexto');
      els.outline.appendChild(el('li', { class: 'l' + h.tagName[1] },
        el('button', { title: label, text: label, onclick: () => { goToHeading(i); closeDrawer(); } })));
    });
    updateActiveHeading();
  }

  let syncLock = 0;
  function goToHeading(i) {
    const h = headings[i];
    if (!h) return;
    const view = els.body.dataset.view;
    if (view !== 'write' && !liveOn()) els.previewPane.scrollTo({ top: h.offsetTop - 12, behavior: 'smooth' });
    const line = Number(h.dataset.line);
    if ((view !== 'read' || liveOn()) && Number.isFinite(line)) {
      syncLock = Date.now() + 600;
      editor.goToLine(line, { focus: view === 'write' || liveOn() });
    }
  }

  // Salta para o título com este texto, na nota aberta
  async function goToAnchor(anchor) {
    const line = MarktonMarkdown.findHeading(editor.getValue(), anchor);
    if (line < 0) { toast(t('app.navegacao.semTitulo', { titulo: anchor }), 'error'); return; }
    clearTimeout(G.renderTimer);
    await render();
    const i = headings.findIndex((h) => Number(h.dataset.line) === line);
    if (i >= 0) goToHeading(i);
    else editor.goToLine(line, { focus: els.body.dataset.view === 'write' || liveOn() });
  }

  function updateActiveHeading() {
    if (!headings.length) return;
    const top = els.previewPane.scrollTop + 40;
    let active = 0;
    for (let i = 0; i < headings.length; i++) { if (headings[i].offsetTop <= top) active = i; else break; }
    els.outline.querySelectorAll('button').forEach((b, i) => b.classList.toggle('active', i === active));
  }

  async function loadBacklinks() {
    const p = state.path;
    if (!p || isPending(p)) { els.backlinks.hidden = true; els.mentions.hidden = true; return; }
    let refs = [];
    let ments = [];
    try {
      [refs, ments] = await Promise.all([api('GET', docUrl(p) + '/referencias'), api('GET', docUrl(p) + '/mencoes')]);
    } catch { refs = []; ments = []; }
    if (p !== state.path) return;
    els.backlinkList.replaceChildren(...refs.map((r) => el('li', {},
      el('button', { onclick: () => { openDoc(r.path, { preview: true }); closeDrawer(); } },
        el('span', { class: 'doc-name', text: r.name }),
        el('span', { class: 'doc-meta', text: r.snippet })))));
    els.backlinks.hidden = !refs.length;
    renderMentions(p, ments);
  }

  // Menções sem ligação: notas que escrevem o nome desta sem [[ ]]. "Ligar" troca-as por [[Nome]]
  let mentionItems = [];
  function renderMentions(p, items) {
    mentionItems = items;
    els.mentionList.replaceChildren(...items.map((m) => el('li', {},
      el('button', { title: t('app.docs.abrirNota', { nome: m.name }), onclick: () => { openDoc(m.path, { preview: true }); closeDrawer(); } },
        el('span', { class: 'doc-name', text: m.name + (m.count > 1 ? ` (${m.count})` : '') }),
        el('span', { class: 'doc-meta', text: m.snippet })),
      el('button', { class: 'mention-link', text: t('app.docs.ligar'), title: t('app.docs.ligarMencoesDica', { nome: m.name, ligacao: `[[${nameOf(p)}]]` }), onclick: () => linkMentionsIn([m]) }))));
    $('#mentionLinkAll').hidden = items.length < 2;
    els.mentions.hidden = !items.length;
  }

  async function linkMentionsIn(list) {
    const p = state.path;
    if (!p) return;
    let total = 0;
    let docs = 0;
    for (const m of list) {
      const tb = tabOf(m.path);
      // Com alterações por gravar nesse documento, ligar por cima perdia-as
      if (tb && tb.dirty) { toast(t('app.docs.porGravarTentaDepois', { nome: m.name }), 'error'); continue; }
      try {
        const res = await api('POST', docUrl(p) + '/mencoes', { em: m.path, baseUpdated: m.updated });
        if (!res.count) continue;
        total += res.count;
        docs++;
        touchListEntry(m.path, res.updated);
        embedCache.delete(m.path);
        if (tb) { tb.snap = null; tb.updated = res.updated; } // volta a ser lido ao mudar para ele
        refreshOther(m.path);
      } catch (e) {
        toast(e.status === 409 ? t('app.docs.mudouEntretanto', { nome: m.name }) : e.message, 'error');
      }
    }
    if (total) toast(docs > 1 ? t('app.docs.mencoesLigadasEm', { n: total, notas: docs }) : t('app.docs.mencoesLigadas', { n: total }));
    if (state.path === p) loadBacklinks();
  }
  $('#mentionLinkAll').addEventListener('click', () => linkMentionsIn(mentionItems));

  /* ---------- Estatísticas ---------- */

  function updateStats() {
    // as propriedades (o bloco "---" do topo) não contam como texto da nota
    const text = state.path ? MarktonPropriedades.body(editor.getValue()) : '';
    const words = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
    const mins = Math.max(1, Math.round(words / 200));
    els.stats.innerHTML = state.path
      ? `<span class="reading">${escapeHtml(t('app.docs.minLeitura', { n: mins }))}<b>·</b></span>${escapeHtml(t('app.docs.palavras', { n: words }))}<span class="chars"><b>·</b>${escapeHtml(t('app.docs.caracteres', { n: text.length }))}</span>`
      : '';
    renderNoteInfo(words, mins);
  }

  // Painel "Sobre esta nota": propriedades, etiquetas e detalhes da nota aberta (o índice e as referências têm funções próprias)
  let infoStats = { words: 0, mins: 1 };
  function renderNoteInfo(words, mins) {
    if (words !== undefined) infoStats = { words, mins };
    noteCalendar();
    const d = state.path && state.docs.find((x) => x.path === state.path);
    const tags = (d && d.tags) || [];
    $('#noteTagsCard').hidden = !tags.length;
    $('#noteTags').replaceChildren(...tags.map((tag) => el('button', {
      class: 'tag-chip', title: t('app.etiquetas.verNotasCom', { etiqueta: '#' + tag }), onclick: () => { closeDrawer(); showTag(tag); }
    }, '#' + tag)));
    // As propriedades, tal como estão agora no editor (mesmo antes de gravar)
    const props = state.path ? MarktonPropriedades.parse(editor.getValue()).props : {};
    const keys = Object.keys(props);
    $('#notePropsCard').hidden = !keys.length;
    $('#noteProps').replaceChildren(...keys.flatMap((k) => [
      el('dt', { text: k, title: k }),
      el('dd', { title: MarktonPropriedades.display(props[k]) }, renderer.valueNode(props[k], { tags: ['tags', 'tag', 'etiquetas', 'etiqueta'].includes(MarktonPropriedades.fold(k)) }))
    ]));
    const rows = [];
    if (state.path) {
      const folder = folderOf(state.path);
      rows.push([t('app.docs.infoPasta'), folder ? folder.replace(/\//g, ' / ') : t('app.docs.semPasta')]);
      const upd = state.updated || (d && d.updated);
      if (upd) rows.push([t('app.docs.infoAlterada'), dateTimeFmt.format(new Date(upd))]);
      rows.push([t('app.docs.infoPalavras'), nf.format(infoStats.words)]);
      rows.push([t('app.docs.infoLeitura'), t('app.docs.minutos', { n: infoStats.mins })]);
    }
    $('#noteDetailsCard').hidden = !rows.length;
    $('#noteDetails').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v, title: v })]));
  }

  /* ---------- Lista de documentos ---------- */

  function sortDocs(list) {
    return state.sort === 'recent'
      ? [...list].sort((a, b) => b.updated - a.updated)
      : [...list].sort((a, b) => collator.compare(a.name, b.name));
  }

  const isEditing = (kind, p) => state.editing && state.editing.kind === kind && state.editing.path === p;

  function editRow(kind, p, depth) {
    const input = el('input', {
      class: 'inline-edit', value: nameOf(p), maxlength: '120', spellcheck: 'false', autocomplete: 'off',
      'aria-label': kind === 'folder' ? t('app.lista.nomePasta') : t('app.lista.nomeDocumento')
    });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); commitInline(input); }
      if (e.key === 'Escape') { e.preventDefault(); finishInline(); }
    });
    input.addEventListener('blur', () => { if (state.editing && !state.editing.busy) commitInline(input); });
    return el('div', { class: 'row-wrap ' + kind },
      el('div', { class: 'row editing', style: `--depth:${depth}` }, kind === 'folder' ? el('span', { class: 'chev' }) : null, icon(kind === 'folder' ? 'i-folder' : 'i-file'), input));
  }

  /* ---------- Confirmar com um segundo clique ---------- */

  // Apagar pede dois cliques intencionais: o primeiro transforma o botão num pedido de confirmação
  // (volta ao normal ao fim de 4 s, com Esc ou ao clicar noutro sítio); só o segundo apaga.
  // O segundo clique de um duplo clique não conta.
  let armed = null; // { btn, timer, restore }
  function disarm() {
    if (!armed) return;
    const a = armed;
    armed = null;
    clearTimeout(a.timer);
    a.restore();
  }
  function confirmClick(btn, e, { label, title, run }) {
    if (armed && armed.btn === btn) {
      if (e && e.detail > 1) return;
      disarm();
      run();
      return;
    }
    disarm();
    const saved = { kids: [...btn.childNodes], cls: btn.className, aria: btn.getAttribute('aria-label'), title: btn.getAttribute('title') };
    btn.classList.add('confirming');
    btn.replaceChildren(icon('i-trash'), el('span', { class: 'confirm-label', text: label }));
    btn.setAttribute('aria-label', title || label);
    btn.setAttribute('title', title || label);
    armed = {
      btn,
      timer: setTimeout(disarm, 4000),
      restore: () => {
        btn.className = saved.cls;
        btn.replaceChildren(...saved.kids);
        for (const [k, v] of [['aria-label', saved.aria], ['title', saved.title]]) v == null ? btn.removeAttribute(k) : btn.setAttribute(k, v);
      }
    };
  }
  document.addEventListener('pointerdown', (e) => { if (armed && !armed.btn.contains(e.target)) disarm(); }, true);
  document.addEventListener('keydown', (e) => { if (armed && e.key === 'Escape') disarm(); }, true);

  // O que se apaga com uma pasta (para o texto da confirmação)
  function folderContents(f) {
    const nDocs = state.docs.filter((d) => d.path.startsWith(f + '/')).length;
    const nSubs = state.folders.filter((x) => x.startsWith(f + '/')).length;
    const parts = [];
    if (nDocs) parts.push(t('app.lista.nDocumentos', { n: nDocs }));
    if (nSubs) parts.push(t('app.lista.nSubpastas', { n: nSubs }));
    return I18N.lista(parts);
  }
  function confirmDelete(btn, e, kind, p, { long = false } = {}) {
    const name = nameOf(p);
    if (kind === 'folder') {
      const inside = folderContents(p);
      confirmClick(btn, e, {
        label: long ? (inside ? t('app.lista.confirmarApagarPastaConteudo') : t('app.lista.confirmarApagarPasta')) : (inside ? t('app.lista.apagarTudo') : t('app.lista.apagarPergunta')),
        title: inside ? t('app.lista.cliqueApagarPastaCom', { nome: name, conteudo: inside }) : t('app.lista.cliqueApagarPasta', { nome: name }),
        run: () => deleteFolderQuick(p, false, true)
      });
    } else {
      confirmClick(btn, e, {
        label: long ? t('app.lista.confirmarApagarDocumento') : t('app.lista.apagarPergunta'),
        title: t('app.lista.cliqueApagarDocumento', { nome: name }),
        run: () => deleteDocQuick(p)
      });
    }
  }

  function rowActions(kind, p, extra = []) {
    const label = nameOf(p);
    return el('div', { class: 'row-actions' },
      ...extra,
      el('button', {
        class: 'row-act danger', title: kind === 'folder' ? t('app.lista.apagarPasta') : t('app.lista.apagarDocumento'),
        'aria-label': kind === 'folder' ? t('app.lista.apagarAPasta', { nome: label }) : t('app.lista.apagarODocumento', { nome: label }),
        onclick: (e) => { e.stopPropagation(); confirmDelete(e.currentTarget, e, kind, p); }
      }, icon('i-trash')));
  }

  function docRow(d, depth = 0, { showFolder = false, snippet = null, terms = [], inFav = false } = {}) {
    if (!inFav && isEditing('doc', d.path)) return editRow('doc', d.path, depth);
    const sel = isSelected('doc', d.path);
    const b = el('button', {
      class: 'row doc-row' + (sel ? ' selected' : ''), role: 'treeitem', style: `--depth:${depth}`, 'data-path': d.path, 'data-kind': 'doc',
      'aria-current': d.path === state.path ? 'true' : null, 'aria-selected': String(sel),
      'data-fav': inFav ? 'true' : null, draggable: 'true',
      // Como no VS Code: um clique abre em pré-visualização (o separador é reaproveitado), dois cliques fixam-no.
      // Num ecrã de toque ou com a lista em gaveta, um toque abre logo fixo (ver previewTabs)
      onclick: (e) => rowClick(e, 'doc', d.path, () => { openDoc(d.path, { preview: true }); closeDrawer(); }),
      ondblclick: (e) => { e.preventDefault(); if (!state.selected.size && !state.selectMode) openDoc(d.path, { pin: true }); }
    });
    b.append(el('span', { class: 'sel-check', 'aria-hidden': 'true' }), icon('i-file'));
    const text = el('span', { class: 'row-text' });
    const name = el('span', { class: 'doc-name' });
    name.append(highlightText(d.name, terms));
    text.append(name);
    const meta = el('span', { class: 'doc-meta' });
    if (snippet) meta.append(highlightText(snippet, terms));
    else if (d.pending) { meta.textContent = (showFolder && d.folder ? d.folder + ' · ' : '') + t('app.lista.porEnviar'); meta.title = t('app.lista.porEnviarDica'); meta.classList.add('one-line', 'pending'); }
    else { meta.textContent = (showFolder && d.folder ? d.folder + ' · ' : '') + agoShort(d.updated); meta.title = t('app.lista.editado', { data: dateTimeFmt.format(new Date(d.updated)) }); meta.classList.add('one-line'); }
    text.append(meta);
    b.append(text);
    if (d.cifrada) b.append(el('span', { class: 'lock-mark', title: t('app.cifradas.notaCifrada') }, icon('i-lock')));
    if (d.fav) b.append(el('span', { class: 'fav-dot', title: t('app.lista.favorito') }, icon('i-star')));
    const more = el('button', { class: 'row-act', 'aria-label': t('app.lista.maisAcoesDocumento', { nome: d.name }), title: t('app.lista.maisAcoes'), 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: (e) => { e.stopPropagation(); docMenu(d.path, more); } }, icon('i-dots'));
    return el('div', { class: 'row-wrap doc' }, b, rowActions('doc', d.path, [more]));
  }

  function folderRow(f, depth, count) {
    if (isEditing('folder', f)) return editRow('folder', f, depth);
    const open = state.expanded.has(f);
    const sel = isSelected('folder', f);
    const isSpace = state.spaces.includes(f);
    const b = el('button', {
      class: 'row folder-row' + (sel ? ' selected' : '') + (isSpace ? ' is-space' : ''), role: 'treeitem', style: `--depth:${depth}`, 'aria-expanded': String(open),
      'aria-selected': String(sel), 'data-path': f, 'data-kind': 'folder', draggable: 'true',
      onclick: (e) => rowClick(e, 'folder', f, () => toggleFolder(f)),
      ondblclick: (e) => { e.preventDefault(); if (!state.selected.size) startInline('folder', f); }
    });
    // Uma pasta com cor mostra o ícone dessa cor (sem cor, fica só o nome, como as outras)
    const cor = state.folderColors[f];
    const folderIcon = icon('i-folder');
    if (ESP.COLORS.includes(cor)) { folderIcon.classList.add('folder-color'); folderIcon.dataset.cor = cor; b.dataset.cor = cor; }
    b.append(el('span', { class: 'sel-check', 'aria-hidden': 'true' }), el('span', { class: 'chev' }, icon('i-chevron')), folderIcon,
      el('span', { class: 'row-text' }, el('span', { class: 'doc-name', text: nameOf(f) })));
    if (isSpace) b.append(el('span', { class: 'space-mark', title: t('app.lista.pastaEspaco') }, icon('i-space')));
    b.append(el('span', { class: 'count', text: nf.format(count) }));
    const more = el('button', { class: 'row-act', 'aria-label': t('app.lista.maisAcoesPasta', { nome: nameOf(f) }), title: t('app.lista.maisAcoes'), 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: (e) => { e.stopPropagation(); folderMenu(f, more); } }, icon('i-dots'));
    return el('div', { class: 'row-wrap folder' }, b, rowActions('folder', f, [more]));
  }

  /* ---------- Seleção múltipla ---------- */

  const selKey = (kind, p) => kind + ':' + p;
  const isSelected = (kind, p) => state.selected.has(selKey(kind, p));

  // Ctrl/Cmd+clique alterna, Shift+clique seleciona o intervalo, no modo "Selecionar" um toque alterna
  function rowClick(e, kind, p, action) {
    const k = selKey(kind, p);
    const fav = Boolean(e.currentTarget && e.currentTarget.dataset.fav);
    if (e.shiftKey) {
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      selectRange(state.anchor || { key: k, fav }, { key: k, fav }, { add: true });
      if (!state.anchor) state.anchor = { key: k, fav };
      return;
    }
    // Ctrl/Cmd+clique, modo seleção ou já com itens selecionados: o clique acrescenta/retira
    // (sai-se com Esc, com o ✕ da barra ou ao desmarcar o último)
    if (e.ctrlKey || e.metaKey || state.selectMode || state.selected.size) {
      e.preventDefault(); toggleSelected(kind, p); state.anchor = { key: k, fav }; return;
    }
    if (state.selected.size) clearSelection();
    state.anchor = { key: k, fav };
    action();
  }
  function toggleSelected(kind, p) {
    const k = selKey(kind, p);
    if (state.selected.has(k)) state.selected.delete(k); else state.selected.set(k, { kind, path: p });
    updateSelectionUI();
  }
  // Navegação por teclado (padrão "tree"): só uma linha recebe Tab; as setas percorrem as outras
  function rowByKey(k, preferFav = false) {
    const rows = visibleRows().filter((r) => selKey(r.dataset.kind, r.dataset.path) === k);
    return rows.find((r) => Boolean(r.dataset.fav) === preferFav) || rows[0] || null;
  }
  function updateRoving(focusKey) {
    const rows = visibleRows();
    els.docList.querySelectorAll('.row-act').forEach((b) => { b.tabIndex = -1; });
    rows.forEach((r) => { r.tabIndex = -1; });
    const target = (focusKey && rowByKey(focusKey)) || rows.find((r) => r.getAttribute('aria-current') === 'true' && !r.dataset.fav) || rows[0];
    if (!target) return;
    target.tabIndex = 0;
    if (focusKey) target.focus({ preventScroll: true });
  }
  function focusRow(r) {
    if (!r) return;
    visibleRows().forEach((x) => { x.tabIndex = -1; });
    r.tabIndex = 0;
    r.focus();
    r.scrollIntoView({ block: 'nearest' });
  }
  function focusList() {
    if (els.body.classList.contains('sidebar-collapsed')) setSidebar(false);
    if (!wide.matches) openDrawer();
    setTab('docs');
    const rows = visibleRows();
    focusRow(rows.find((r) => r.tabIndex === 0) || rows[0]);
  }

  const visibleRows = () => [...els.docList.querySelectorAll('.row[data-kind]:not(.editing)')].filter((r) => r.dataset.kind !== 'root');
  // Intervalo entre duas linhas visíveis (a âncora e a clicada); respeita a secção (Favoritos ou árvore)
  function selectRange(from, to, { add = false } = {}) {
    const rows = visibleRows();
    const keys = rows.map((r) => selKey(r.dataset.kind, r.dataset.path));
    const idx = (ref) => {
      const i = rows.findIndex((r, n) => keys[n] === ref.key && Boolean(r.dataset.fav) === Boolean(ref.fav));
      return i >= 0 ? i : keys.indexOf(ref.key);
    };
    const b = idx(to);
    if (b < 0) return;
    let a = idx(from);
    if (a < 0) a = b;
    // Clique (add): como no Gmail, junta-se ao que já estava marcado. Teclado: substitui, para poder encolher
    if (!add) state.selected.clear();
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) state.selected.set(keys[i], { kind: rows[i].dataset.kind, path: rows[i].dataset.path });
    updateSelectionUI();
  }
  function selectAllVisible() {
    for (const r of visibleRows()) state.selected.set(selKey(r.dataset.kind, r.dataset.path), { kind: r.dataset.kind, path: r.dataset.path });
    updateSelectionUI();
  }
  function clearSelection({ keepMode = false } = {}) {
    state.selected.clear();
    if (!keepMode) state.selectMode = false;
    updateSelectionUI();
  }
  function setSelectMode(on) {
    state.selectMode = on;
    if (!on) state.selected.clear();
    updateSelectionUI();
  }
  function updateSelectionUI() {
    const n = state.selected.size;
    const active = state.selectMode || n > 0;
    els.docList.classList.toggle('selecting', active);
    $('#selBar').hidden = !active;
    $('#selCount').textContent = n ? t('app.selecao.nItens', { n }) : t('app.selecao.tocaParaSelecionar');
    $('#selMove').disabled = !n;
    $('#selDelete').disabled = !n;
    $('#selectBtn').textContent = active ? t('app.selecao.concluir') : t('app.selecao.selecionar');
    for (const r of els.docList.querySelectorAll('.row[data-kind]')) {
      const on = isSelected(r.dataset.kind, r.dataset.path);
      r.classList.toggle('selected', on);
      r.setAttribute('aria-selected', String(on));
    }
  }
  // Itens a tratar: só os que ainda existem, sem os que estão dentro de uma pasta também selecionada
  function selectionItems() {
    const items = [...state.selected.values()].filter((it) => (it.kind === 'folder' ? state.folders.includes(it.path) : state.docs.some((d) => d.path === it.path)));
    const folders = items.filter((it) => it.kind === 'folder').map((it) => it.path);
    const seen = new Set();
    return items.filter((it) => {
      if (folders.some((f) => f !== it.path && it.path.startsWith(f + '/'))) return false;
      const k = selKey(it.kind, it.path);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  const insideAny = (p, items) => items.some((it) => (it.kind === 'folder' ? p.startsWith(it.path + '/') : p === it.path));

  async function moveItems(items, dest) {
    let ok = 0;
    const errors = [];
    for (const it of items) {
      if (folderOf(it.path) === dest) continue;
      if (it.kind === 'folder' && (dest === it.path || dest.startsWith(it.path + '/'))) { errors.push(t('app.selecao.dentroDeSi', { nome: nameOf(it.path) })); continue; }
      try {
        if (it.kind === 'doc') await moveDocTo(it.path, childPath(dest, nameOf(it.path)), { quiet: true });
        else await moveFolderTo(it.path, childPath(dest, nameOf(it.path)));
        ok++;
      } catch (e) {
        errors.push(`"${nameOf(it.path)}": ${e.message}`);
      }
    }
    clearSelection();
    await loadList().catch(() => {});
    const where = dest ? dest.replace(/\//g, ' / ') : t('app.selecao.aRaiz');
    if (errors.length) toast(t('app.selecao.movidosFalharam', { n: ok, destino: where, falhas: errors.length, erros: errors.join('; ') }), 'error');
    else if (ok) toast(t('app.selecao.movidos', { n: ok, destino: where }));
  }

  async function moveSelectionAsk() {
    const items = selectionItems();
    if (!items.length) return;
    const dest = await ask({ title: t('app.selecao.moverItens', { n: items.length }), text: t('app.selecao.moverDestino'), value: '', ok: t('app.selecao.mover'), required: false, suggestions: state.folders });
    if (dest === null) return;
    await moveItems(items, dest.replace(/^\/+|\/+$/g, ''));
  }

  // Apagar vários: confirmação sempre (com contagens), depois Anular repõe tudo
  async function deleteItems(items) {
    if (!items.length) return;
    const docs = items.filter((i) => i.kind === 'doc').length;
    const folders = items.filter((i) => i.kind === 'folder');
    const inner = state.docs.filter((d) => folders.some((f) => d.path.startsWith(f.path + '/'))).length;
    const parts = [];
    if (docs) parts.push(t('app.lista.nDocumentos', { n: docs }));
    if (folders.length) parts.push(inner ? t('app.selecao.nPastasCom', { n: folders.length, dentro: t('app.lista.nDocumentos', { n: inner }) }) : t('app.selecao.nPastas', { n: folders.length }));
    const ok = await ask({ title: t('app.selecao.apagarItens', { n: items.length }), text: t('app.selecao.apagarItensTexto', { itens: I18N.lista(parts) }), ok: t('comum.apagar'), danger: true });
    if (!ok) return;
    const openHit = state.path && insideAny(state.path, items);
    if (openHit) { clearTimeout(state.saveTimer); if (state.dirty && !state.conflict) await saveNow(); }
    const done = [];
    const errors = [];
    for (const it of items) {
      try {
        const r = await api('DELETE', it.kind === 'folder' ? folderUrl(it.path) + '?tudo=1' : docUrl(it.path));
        store.del(DRAFT_PREFIX + it.path);
        done.push({ trash: r.trash, path: it.path, kind: it.kind });
        if (it.kind === 'folder') for (const k of [...state.expanded]) if (k === it.path || k.startsWith(it.path + '/')) state.expanded.delete(k);
      } catch (e) {
        errors.push(`"${nameOf(it.path)}": ${e.message}`);
      }
    }
    store.set('markton:pastas-abertas', [...state.expanded]);
    clearSelection();
    const i = dropTabs((x) => insideAny(x, done));
    dropTasksOf((x) => insideAny(x, done));
    await loadList().catch(() => {});
    if (i >= 0) await openNeighbor(i, state.docs[0]?.path);
    if (errors.length) { toast(t('app.selecao.naoApagou', { n: errors.length, erros: errors.join('; ') }), 'error'); return; }
    toast(t('app.selecao.foramParaLixo', { n: done.length }), '', {
      label: t('app.util.anular'),
      run: async () => {
        let back = 0;
        for (const d of done.reverse()) {
          try { await restoreTrash({ trash: d.trash, path: d.path, kind: d.kind }, d); back++; } catch { /* nome ocupado entretanto */ }
        }
        await loadList().catch(() => {});
        refreshTasksIfShown();
        toast(back === done.length ? t('app.selecao.tudoReposto') : t('app.selecao.repostosDe', { n: back, total: done.length }));
      }
    });
  }

  function toggleFolder(f, open) {
    const on = open ?? !state.expanded.has(f);
    if (on) state.expanded.add(f); else state.expanded.delete(f);
    store.set('markton:pastas-abertas', [...state.expanded]);
    renderList();
  }

  function renderTree() {
    const frag = document.createDocumentFragment();
    const docs = spaceDocs();
    const favs = sortDocs(docs.filter((d) => d.fav));
    if (favs.length) {
      frag.append(el('div', { class: 'list-section', text: t('app.lista.favoritos') }));
      favs.forEach((d) => frag.append(docRow(d, 0, { showFolder: true, inFav: true })));
      frag.append(el('div', { class: 'list-section', text: t('app.lista.todos') }));
    }
    // Com um espaço ativo, a lista começa na pasta dele (a «raiz» é essa pasta)
    frag.append(el('div', { class: 'root-drop', 'data-kind': 'root', 'data-path': state.space }, icon('i-move'),
      state.space ? t('app.arrastar.largarRaizDe', { espaco: spaceLabel(state.space) }) : t('app.arrastar.largarRaiz')));
    if (state.sort === 'recent') {
      sortDocs(docs).forEach((d) => frag.append(docRow(d, 0, { showFolder: true })));
      return frag;
    }
    const countIn = (f) => state.docs.filter((d) => d.path.startsWith(f + '/')).length;
    const visit = (folder, depth) => {
      const subs = state.folders.filter((f) => folderOf(f) === folder).sort(collator.compare);
      for (const f of subs) {
        frag.append(folderRow(f, depth, countIn(f)));
        if (state.expanded.has(f)) visit(f, depth + 1);
      }
      sortDocs(state.docs.filter((d) => d.folder === folder)).forEach((d) => frag.append(docRow(d, depth)));
    };
    visit(state.space, 0);
    return frag;
  }

  const foldStr = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // As chaves das propriedades de todas as notas, das mais usadas para as menos (para a pesquisa e as sugestões)
  function propKeys() {
    const m = new Map();
    for (const d of spaceDocs()) {
      for (const k of Object.keys(d.props || {})) {
        const e = m.get(foldStr(k)) || { name: k, count: 0 };
        e.count++;
        m.set(foldStr(k), e);
      }
    }
    return [...m.values()].sort((a, b) => b.count - a.count || collator.compare(a.name, b.name)).map((e) => e.name);
  }
  // Os valores que uma propriedade já tem noutras notas (os itens, quando é uma lista)
  function propValues(key) {
    const m = new Map();
    for (const d of spaceDocs()) {
      const v = MarktonPropriedades.lookup(d.props, key);
      for (const x of Array.isArray(v) ? v : [v]) {
        if (x === null || x === undefined || x === '') continue;
        const e = m.get(String(x)) || { name: String(x), count: 0 };
        e.count++;
        m.set(String(x), e);
      }
    }
    return [...m.values()].sort((a, b) => b.count - a.count || collator.compare(a.name, b.name)).map((e) => e.name);
  }

  // Pesquisa: as palavras começadas por # são etiquetas (#projeto também apanha #projeto/markton); chave:valor filtra
  // por uma propriedade (estado:ativo, cliente:"Silva e Filhos", data:2026-01; "estado:" sozinho: as notas que a
  // têm preenchida). Só conta se alguma nota tiver essa chave: "12:30" ou "http://…" continuam a ser texto.
  function parseQuery(q) {
    const tags = [];
    const words = [];
    const props = [];
    let known = null;
    const isKey = (k) => { if (!known) known = new Set(propKeys().map(foldStr)); return known.has(foldStr(k)); };
    for (const m of q.matchAll(/([\p{L}\p{N}_-]+):"([^"]*)"|\S+/gu)) {
      const w = m[0];
      const kv = m[1] ? [w, m[1], m[2]] : /^([\p{L}\p{N}_-]+):(.*)$/u.exec(w);
      if (/^#[^#\s]/.test(w)) tags.push(foldStr(w.slice(1)).replace(/\/+$/, ''));
      else if (kv && isKey(kv[1])) props.push({ key: kv[1], value: kv[2] });
      else words.push(w);
    }
    return { tags, props, text: words.join(' ') };
  }
  const hasTags = (d, tags) => tags.every((t) => (d.tags || []).some((x) => { const f = foldStr(x); return f === t || f.startsWith(t + '/'); }));
  const hasProps = (d, props) => props.every((p) => MarktonPropriedades.matchText(MarktonPropriedades.lookup(d.props, p.key), p.value));

  function renderSearch(q) {
    const { tags, props, text } = parseQuery(q);
    const terms = foldStr(text).split(/\s+/).filter(Boolean);
    const filtered = tags.length > 0 || props.length > 0;
    const docs = spaceDocs();
    const pool = filtered ? docs.filter((d) => hasTags(d, tags) && hasProps(d, props)) : docs;
    const frag = document.createDocumentFragment();
    if (!terms.length) {
      // Só etiquetas e propriedades: os documentos que as têm
      const what = [
        tags.length ? t('app.lista.comEtiquetas', { n: tags.length, etiquetas: tags.map((x) => '#' + x).join(' ') }) : '',
        ...props.map((p) => p.key + ': ' + (p.value || t('app.lista.comValor')))
      ].filter(Boolean).join(', ');
      frag.append(el('div', { class: 'list-section', text: t('app.lista.com', { filtro: what }) }));
      if (pool.length) sortDocs(pool).forEach((d) => frag.append(docRow(d, 0, { showFolder: true })));
      else frag.append(el('p', { class: 'doc-empty', text: props.length ? t('app.lista.nenhumCorresponde') : t('app.lista.nenhumComEtiqueta') }));
      return frag;
    }
    const byName = pool.filter((d) => terms.every((x) => foldStr(d.path).includes(x)));
    frag.append(el('div', { class: 'list-section', text: t('app.lista.titulos') }));
    if (byName.length) sortDocs(byName).forEach((d) => frag.append(docRow(d, 0, { showFolder: true, terms })));
    else frag.append(el('p', { class: 'doc-empty', text: t('app.lista.nenhumTitulo') }));
    frag.append(el('div', { class: 'list-section', text: t('app.lista.noConteudo') }));
    const r = state.searchResults;
    if (!r || r.q !== q) frag.append(el('p', { class: 'doc-empty', text: t('app.lista.aProcurar') }));
    else if (r.error) frag.append(el('p', { class: 'doc-empty', text: r.error }));
    else {
      const names = new Set(byName.map((d) => d.path));
      const inPool = new Set(pool.map((d) => d.path));
      // Os resultados vieram do servidor quando se escreveu a pesquisa: só contam os documentos que ainda estão
      // na lista (um que entretanto foi apagado ou mudou de nome não fica aqui até se voltar a procurar)
      const byPath = new Map(docs.map((d) => [d.path, d]));
      const hits = r.items.filter((x) => byPath.has(x.path) && (!names.has(x.path) || x.snippet) && (!filtered || inPool.has(x.path)));
      if (!hits.length) frag.append(el('p', { class: 'doc-empty', text: t('app.lista.nadaNoTexto') }));
      hits.forEach((x) => frag.append(docRow({ ...byPath.get(x.path), name: x.name }, 0, { snippet: x.snippet || (x.folder || ''), terms })));
    }
    return frag;
  }

  /* ---------- Etiquetas ---------- */

  // Todas as etiquetas (sem distinguir maiúsculas), com o número de documentos de cada uma
  function allTags() {
    const m = new Map();
    for (const d of spaceDocs()) {
      for (const t of d.tags || []) {
        const k = t.toLowerCase();
        const e = m.get(k) || { name: t, count: 0 };
        e.count++;
        m.set(k, e);
      }
    }
    return [...m.values()].sort((a, b) => collator.compare(a.name, b.name));
  }

  let tagsSig = '';
  function renderTags() {
    const tags = allTags();
    const sig = JSON.stringify(tags);
    if (sig === tagsSig) return;
    tagsSig = sig;
    const list = $('#tagList');
    if (!tags.length) {
      list.replaceChildren(el('li', { class: 'doc-empty', text: t('app.etiquetas.semEtiquetas') }));
      return;
    }
    list.replaceChildren(...tags.map((tg) => {
      const depth = tg.name.split('/').length - 1;
      return el('li', {},
        el('button', { class: 'tag-row', style: `--depth:${depth}`, title: t('app.etiquetas.verNotasCom', { etiqueta: '#' + tg.name }), onclick: () => showTag(tg.name) },
          el('span', { class: 'tag-name', text: '#' + tg.name }), el('span', { class: 'count', text: nf.format(tg.count) })));
    }));
  }

  // Mostra na lista os documentos com a etiqueta
  function showTag(tag) {
    if (els.body.classList.contains('sidebar-collapsed')) setSidebar(false);
    if (!wide.matches) openDrawer();
    setTab('docs');
    els.search.value = '#' + tag;
    onSearchInput();
  }

  function renderList() {
    const q = els.search.value.trim();
    // Se estiver a editar um nome, mantém o texto, o cursor e o foco depois de redesenhar
    const prev = els.docList.querySelector('.inline-edit');
    const keep = prev && { value: prev.value, a: prev.selectionStart, b: prev.selectionEnd, focused: document.activeElement === prev };
    if (keep && state.editing) state.editing.busy = true; // o blur da remoção não conta como confirmação
    const act = document.activeElement;
    const focusKey = act && els.docList.contains(act) && act.dataset && act.dataset.kind ? selKey(act.dataset.kind, act.dataset.path) : null;
    els.docList.replaceChildren(q ? renderSearch(q) : renderTree());
    renderSpace();
    renderTags();
    renderNoteInfo();
    renderStart();
    updateCalendars();
    updateRoving(focusKey);
    const next = els.docList.querySelector('.inline-edit');
    if (state.editing) state.editing.busy = false;
    if (keep && next) {
      next.value = keep.value;
      if (keep.focused) { next.focus({ preventScroll: true }); next.setSelectionRange(keep.a, keep.b); }
    }
    const docs = spaceDocs();
    const folders = state.folders;
    if (!docs.length && !q) els.docList.append(el('p', { class: 'doc-empty', text: state.space ? t('app.lista.espacoSemDocumentos') : t('app.lista.semDocumentos') }));
    updateSelectionUI();
    // Sem pesquisa, o botão de ordenar mostra a ordem atual (clicar alterna)
    els.listLabel.textContent = q ? t('app.lista.resultados') : '';
    els.listLabel.hidden = !q;
    els.sortBtn.hidden = Boolean(q);
    els.sortBtn.textContent = '⇅ ' + (state.sort === 'recent' ? t('app.lista.ordemData') : t('app.lista.ordemNome'));
    els.sortBtn.title = state.sort === 'recent' ? t('app.lista.ordenadoData') : t('app.lista.ordenadoNome');
    const total = docs.length;
    els.docCount.textContent = folders.length ? t('app.lista.contagemEmPastas', { n: total, pastas: t('app.selecao.nPastas', { n: folders.length }) }) : t('app.lista.nDocumentos', { n: total });
  }

  let searchTimer;
  function onSearchInput() {
    const q = els.search.value.trim();
    renderList();
    clearTimeout(searchTimer);
    if (!q) { state.searchResults = null; return; }
    const { text } = parseQuery(q);
    if (!text) { state.searchResults = null; return; } // só etiquetas: não precisa do servidor
    searchTimer = setTimeout(async () => {
      const seq = ++state.searchSeq;
      try {
        const items = await api('GET', '/api/pesquisa?q=' + encodeURIComponent(text) + '&espaco=' + encodeURIComponent(state.space));
        if (seq === state.searchSeq) state.searchResults = { q, items };
      } catch (e) {
        if (seq === state.searchSeq) state.searchResults = { q, error: t('app.lista.pesquisaOffline') };
      }
      if (els.search.value.trim() === q) renderList();
    }, 220);
  }

  let listAsked = 0;
  let listShown = 0;
  async function loadList() {
    const asked = ++listAsked;
    let data;
    try {
      data = await api('GET', '/api/docs');
    } catch (e) {
      // Sem ligação (e sem cópia da lista): fica a lista que já havia, com as notas criadas entretanto
      if (!e.offline || !state.listSig) throw e;
      mergePending();
      renderList();
      return;
    }
    // Uma leitura pedida antes de outra que já chegou é mais antiga do que o que está à vista: fica de fora
    // (ex.: a sincronização pedida antes de apagar uma nota, a responder depois, voltava a pô-la na lista)
    if (asked < listShown) return;
    listShown = asked;
    const sig = JSON.stringify(data) + Object.keys(pendings()).join('|');
    state.allDocs = data.docs;
    state.allFolders = data.folders;
    state.spaces = Array.isArray(data.espacos) ? data.espacos : [];
    const spacesBefore = JSON.stringify([state.space, state.spaceInfos]);
    state.spaceInfos = Array.isArray(data.espacosInfo) ? data.espacosInfo : [];
    state.folderColors = data.coresPastas && typeof data.coresPastas === 'object' ? data.coresPastas : {};
    // (durante a mudança de nome do espaço ativo, o nome antigo já não está na lista: não é um espaço perdido)
    if (state.space && !state.spaces.includes(state.space) && !spaceRenaming) {
      // (um endereço escrito à mão pode trazer o nome sem acentos ou com outras maiúsculas)
      const same = ESP.find(state.spaces, state.space);
      if (same) state.space = same;
      else { await flushSave().catch(() => {}); spaceLost(); }
    }
    mergePending();
    // Separadores (não ativos) de documentos que já não existem
    const exists = new Set(state.docs.map((d) => d.path));
    if (state.tabs.some((t) => t.path !== state.path && !exists.has(t.path))) {
      state.tabs = state.tabs.filter((t) => t.path === state.path || exists.has(t.path));
      renderTabs();
    }
    dropOtherTabs((x) => !exists.has(x));
    syncCipherFlags();
    syncOther();
    if (sig !== state.listSig) {
      state.listSig = sig;
      renderList();
      updateFavButton();
      viewsChanged();
    }
    // O menu de espaços aberto foi desenhado com os espaços de antes: aberto logo a seguir a carregar a página (ainda
    // sem a lista) ficava só com «Gerir espaços…», e depois de restaurar um espaço não o mostrava
    if (JSON.stringify([state.space, state.spaceInfos]) !== spacesBefore) refreshSpaceMenu();
  }

  function touchListEntry(p, updated) {
    const d = state.docs.find((x) => x.path === p);
    if (d) d.updated = updated;
    else {
      const entry = { path: p, name: nameOf(p), folder: folderOf(p), updated, size: 0, fav: false };
      state.allDocs.push(entry);
      if (inSpace(p)) state.docs.push(entry);
      // A lista à vista deixou de ser a última resposta do servidor: a próxima leitura redesenha sempre, mesmo que
      // venha igual à anterior (ex.: a nota criada agora é apagada antes de a lista voltar a ser lida)
      if (state.listSig) state.listSig = 'local';
    }
    if (folderOf(p) && !state.folders.includes(folderOf(p))) loadList().catch(() => {});
    renderList();
    viewsChanged();
  }

  function expandTo(p) {
    let f = folderOf(p);
    let changed = false;
    while (f) { if (!state.expanded.has(f)) { state.expanded.add(f); changed = true; } f = folderOf(f); }
    if (changed) store.set('markton:pastas-abertas', [...state.expanded]);
  }

  /* ---------- Título automático a partir do primeiro "# Título" ---------- */

  // O nome por omissão de uma nota nova, nas duas línguas (uma nota criada em português continua ligada ao título
  // depois de mudar a app para inglês) e o "Sem título" de versões antigas
  const DEFAULT_NAMES = [...new Set([...I18N.LINGUAS.map((l) => I18N.criar(l).t('app.docs.nomeNovo')), 'Sem título'])]; // i18n: fixo
  const DEFAULT_NAME_RE = new RegExp('^(' + DEFAULT_NAMES.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')( \\(\\d+\\))?$');
  function firstH1(text) {
    let fence = false;
    // (um "# comentário" dentro das propriedades não é um título)
    for (const line of MarktonPropriedades.mask(text).split('\n', 500)) {
      if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
      if (fence) continue;
      const m = /^#[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
      if (m) return m[1];
    }
    return '';
  }
  // Texto do título limpo de Markdown e de caracteres que não podem ir num nome de ficheiro
  function titleToName(h) {
    return String(h || '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[\[([^[\]|]*)\|?([^[\]]*)\]\]/g, (m, a, b) => b || a)
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/[*_~`]/g, '')
      .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s.]+/, '')
      .slice(0, 120)
      .replace(/[\s.]+$/, '')
      .trim();
  }
  const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sameName = (name, title) => Boolean(title) && (name === title || new RegExp('^' + escRe(title) + ' \\(\\d+\\)$').test(name));
  // O nome acompanha o título enquanto for o nome por omissão ou igual ao título
  const linkedTitle = (p, content) => DEFAULT_NAME_RE.test(nameOf(p)) || sameName(nameOf(p), titleToName(firstH1(content)));

  let autoTitleTimer;
  function scheduleAutoTitle() {
    clearTimeout(autoTitleTimer);
    autoTitleTimer = setTimeout(autoTitle, 1200);
  }
  async function autoTitle() {
    if (!state.path || state.cifrada || !state.titleLinked || state.dirty || state.saving || state.conflict || state.renaming || state.editing) return;
    if (document.activeElement === els.title) return;
    const title = titleToName(firstH1(editor.getValue()));
    const from = state.path;
    if (!title || sameName(nameOf(from), title)) return;
    const folder = folderOf(from);
    const taken = state.docs.filter((d) => d.folder === folder && d.path !== from).map((d) => d.name);
    const to = childPath(folder, uniqueName(title, taken));
    state.renaming = true;
    try {
      const res = isPending(from) ? renamePending(from, to) : await api('POST', docUrl(from) + '/rename', { path: to });
      const active = state.path === from;
      renameTabs((x) => (x === from ? res.path : x));
      if (active) {
        // Muda o nome sem recarregar o editor (o cursor e o que estás a escrever ficam como estão)
        const draft = store.get(DRAFT_PREFIX + from);
        store.del(DRAFT_PREFIX + from);
        if (draft) store.set(DRAFT_PREFIX + res.path, draft);
        state.path = res.path;
        setTitle(res.path);
        store.set('markton:ultimo', res.path);
      }
      await loadList().catch(() => {});
    } catch { /* nome ocupado ou sem ligação: tenta na próxima gravação */ } finally {
      state.renaming = false;
      if (state.savePending || state.dirty) { state.savePending = false; saveNow(); }
    }
  }

  /* ---------- Abrir e guardar ---------- */

  function showConflict(show) {
    state.conflict = show;
    els.conflict.hidden = !show;
    if (show) setStatus(t('app.estado.conflito'), 'error');
    markTabs();
  }

  // '' (uma nota), 'start' (página de início), 'settings' (definições) ou 'tasks' (tarefas)
  function setPage(page) {
    els.body.classList.toggle('at-start', page === 'start');
    els.body.classList.toggle('at-settings', page === 'settings');
    els.body.classList.toggle('at-tasks', page === 'tasks');
    els.body.classList.toggle('at-help', page === 'help');
    els.body.classList.toggle('at-page', Boolean(page));
    tapHint.update();
    $('#settingsPage').hidden = page !== 'settings';
    $('#tasksPage').hidden = page !== 'tasks';
    $('#helpPage').hidden = page !== 'help';
    if (page !== 'help') MarktonAjuda.close(); // o token testado na página «API e MCP» é esquecido ao sair dela
    els.title.placeholder = page === 'settings' ? t('app.navegacao.paginaDefinicoes') : page === 'tasks' ? t('app.navegacao.paginaTarefas') : page === 'help' ? t('app.navegacao.paginaApi') : t('app.navegacao.paginaInicio');
    if (page) sizeTitle();
  }
  function setTitle(p) {
    if (p) setPage('');
    els.title.value = p ? nameOf(p) : '';
    els.title.readOnly = !p;
    els.title.title = p ? t('app.titulo.clicaParaMudar') : '';
    sizeTitle();
    els.crumb.textContent = p && folderOf(p) ? folderOf(p).replace(/\//g, ' / ') + ' /' : '';
    document.title = p ? nameOf(p) + ' | Markton' : 'Markton';
    updateFavButton();
    syncCipherUi();
  }

  function updateFavButton() {
    const d = state.path && state.docs.find((x) => x.path === state.path);
    els.favBtn.hidden = !d;
    const on = Boolean(d && d.fav);
    els.favBtn.setAttribute('aria-pressed', String(on));
    const label = on ? t('app.lista.removerFavoritos') : t('app.lista.adicionarFavoritos');
    els.favBtn.setAttribute('aria-label', label);
    els.favBtn.title = label;
    const mi = els.moreMenu.querySelector('[data-action="fav"] span');
    if (mi) mi.textContent = label;
  }

  /* ---------- Histórico de navegação (voltar atrás / avançar) ---------- */

  // Cada documento que se abre é uma entrada no histórico do browser: o Voltar do Android, os botões do rato,
  // o gesto do iPhone e Alt+←/→ andam pelos documentos vistos. `idx` numera as entradas desta sessão
  // (para desativar os botões no início e no fim); `maps` guarda as mudanças de nome, para seguir entradas antigas.
  const nav = { idx: 0, max: 0, maps: [] };
  // O endereço de uma nota (#Pasta%2FNota) e o de uma página (#/tarefas); com um espaço ativo, levam-no à frente (#/e/Trabalho/…)
  const docHash = (p) => location.pathname + location.search + ESP.formatHash(state.space, p ? '#' + encodeURIComponent(p) : '');
  const pageHash = (h) => ESP.formatHash(state.space, h);
  // O que o endereço diz: { space, p }. space é null quando o endereço não traz espaço (fica o que estava)
  function readHash() {
    const { space, rest } = ESP.parseHash(location.hash);
    try { return { space, p: rest ? decodeURIComponent(rest.slice(1)) : '' }; } catch { return null; }
  }
  // As entradas do histórico que a app cria levam markton: true. Uma aba aberta antes da atualização pode ainda ter
  // entradas com a flag de quando a app se chamava Folha (folha: true): também são da app.
  function entradaNossa(st) { return Boolean(st && (st.markton || st.folha)); }
  // Põe o endereço à vista de acordo com o espaço ativo (a nota ou a página ficam as mesmas)
  function syncAddress() {
    const { rest } = ESP.parseHash(location.hash);
    const st = entradaNossa(history.state) ? { ...history.state, space: state.space } : history.state;
    history.replaceState(st, '', location.pathname + location.search + ESP.formatHash(state.space, rest));
  }
  {
    const st = history.state;
    nav.idx = entradaNossa(st) ? st.idx || 0 : 0;
    let saved = 0;
    try { saved = Number(sessionStorage.getItem('markton:nav-max')) || 0; } catch { /* ignorar */ }
    nav.max = Math.max(nav.idx, saved);
  }
  function navRecord(p, { replace = false } = {}) {
    const cur = entradaNossa(history.state) ? history.state : null;
    if (cur && (replace || cur.path === p || !cur.path)) {
      // A mesma entrada (mudança de nome, recarregar, ou a entrada "sem documento")
      history.replaceState({ markton: true, path: p, idx: cur.idx, space: state.space }, '', docHash(p));
      nav.idx = cur.idx;
    } else if (!cur) {
      // Entrada sem estado: a primeira da sessão, ou uma criada pelo browser (ligação "#…")
      const idx = state.navStarted ? nav.idx + 1 : nav.idx;
      history.replaceState({ markton: true, path: p, idx, space: state.space }, '', docHash(p));
      nav.idx = idx;
      if (state.navStarted) nav.max = idx;
    } else {
      nav.idx = cur.idx + 1;
      nav.max = nav.idx;
      history.pushState({ markton: true, path: p, idx: nav.idx, space: state.space }, '', docHash(p));
    }
    state.navStarted = true;
    try { sessionStorage.setItem('markton:nav-max', String(nav.max)); } catch { /* ignorar */ }
    updateNavButtons();
  }
  function updateNavButtons() {
    $('#navBack').disabled = nav.idx <= 0;
    $('#navForward').disabled = nav.idx >= nav.max;
  }
  // Nunca sai da app: no início do histórico, Voltar não faz nada
  function navBack() { if (nav.idx > 0) history.back(); }
  function navForward() { if (nav.idx < nav.max) history.forward(); }

  window.addEventListener('popstate', async (e) => {
    const st = e.state;
    if (!entradaNossa(st)) return; // entrada criada pelo browser (ex.: "#…" escrito à mão): trata o hashchange
    nav.idx = st.idx || 0;
    updateNavButtons();
    if (!st.path) return;
    // A entrada era de outro espaço: volta-se a ele (com os separadores dele) antes de abrir a nota
    if (typeof st.space === 'string' && st.space !== state.space && (!st.space || state.spaces.includes(st.space))) {
      await flushSave();
      swapSpace(st.space);
    }
    let p = st.path;
    if (!state.docs.some((d) => d.path === p)) p = nav.maps.reduce((x, m) => m(x), p);
    if (p === state.path) return;
    if (!state.docs.some((d) => d.path === p)) await loadList().catch(() => {});
    if (!state.docs.some((d) => d.path === p)) { toast(t('app.navegacao.jaNaoExiste', { nome: nameOf(st.path) })); return; }
    // (aberta no outro painel: o foco passa para lá)
    if (otherTabs().some((x) => x.path === p)) activateGroup(otherGroup());
    await openDoc(p, { preview: true, replace: true });
  });
  $('#navBack').addEventListener('click', navBack);
  $('#navForward').addEventListener('click', navForward);

  /* ---------- Separadores ---------- */

  // Cada documento aberto tem um separador. O registo guarda o estado do editor (texto, cursor, anular/refazer)
  // e o do documento, para voltar a ele sem o ir buscar ao servidor. Os campos state.path, state.updated, …
  // são sempre os do separador ativo; os dos outros ficam no registo (ver stashActive).
  // `snap` é null enquanto o separador ainda não foi carregado (separadores repostos ao arrancar).
  const newTab = (p) => ({ path: p, preview: false, snap: null, previewTop: 0, updated: 0, lastSaved: '', dirty: false, conflict: false, titleLinked: false, keepVersion: false, cifrada: false, locked: false, cipherNotice: null });
  // O registo de um documento aberto, no painel com o foco ou no outro (cada documento está num só)
  const tabOf = (p) => (p ? state.tabs.find((t) => t.path === p) || otherTabs().find((t) => t.path === p) || null : null);
  let openSeq = 0;

  function stashActive() {
    const t = tabOf(state.path);
    if (!t) return;
    // (uma nota cifrada bloqueada não deixa nada no registo: volta a ser lida, e pede a frase-passe, ao voltar a ela)
    t.snap = state.locked ? null : editor.snapshot();
    t.previewTop = els.previewPane.scrollTop;
    Object.assign(t, { updated: state.updated, lastSaved: state.lastSaved, dirty: state.dirty, conflict: state.conflict, titleLinked: state.titleLinked, keepVersion: state.keepVersion, cifrada: state.cifrada, locked: state.locked, cipherNotice: state.cipherNotice });
  }

  // Antes de sair de um documento: espera pela gravação em curso e grava o que faltar
  async function flushSave() {
    for (let i = 0; i < 150 && (state.saving || state.renaming); i++) await new Promise((r) => setTimeout(r, 20));
    if (state.dirty && state.path && !state.conflict) await saveNow();
  }

  // Comum a abrir e a mudar de separador
  function afterOpen(p, { replace = false } = {}) {
    setTitle(p);
    navRecord(p, { replace });
    store.set('markton:ultimo', p);
    pushRecent(p);
    expandTo(p);
    renderList();
    renderTabs();
    updateStats();
    loadBacklinks();
  }

  // Mostra um separador já carregado, tal como estava (sem pedir nada ao servidor)
  function showTab(tb, { replace = false } = {}) {
    clearTimeout(state.saveTimer);
    clearTimeout(state.retryTimer);
    Object.assign(state, { path: tb.path, updated: tb.updated, lastSaved: tb.lastSaved, dirty: tb.dirty, titleLinked: tb.titleLinked, keepVersion: tb.keepVersion, cifrada: Boolean(tb.cifrada), locked: false, cipherNotice: tb.cipherNotice || null });
    editor.setEditable(true);
    editor.setPrivate(state.cifrada); // (antes de o texto voltar ao editor)
    editor.restore(tb.snap);
    showConflict(tb.conflict);
    afterOpen(tb.path, { replace });
    if (!tb.conflict) {
      if (tb.dirty) { setStatus(t('app.estado.porGuardar'), 'dirty'); scheduleSave(300); } else setStatus(t('app.estado.guardadoHa', { quando: ago(tb.updated) }));
    }
    render().then(() => { if (state.path === tb.path) els.previewPane.scrollTop = tb.previewTop; });
  }

  // Separador de pré-visualização (como no VS Code): há no máximo um, com o nome em itálico, e o próximo documento
  // aberto em pré-visualização ocupa o lugar dele. Fica fixo ao editar, com duplo clique (na lista ou no
  // separador) ou com "Manter aberto".
  function pinTab(p) {
    const t = tabOf(p);
    if (!t || !t.preview) return;
    t.preview = false;
    renderTabs();
  }
  // Ao passar para um ecrã de toque ou para a lista em gaveta (ex.: janela mais estreita), o que estava em
  // pré-visualização fica fixo: aí não há como o fixar com duplo clique
  function pinIfNoPreview() {
    if (previewTabs()) return;
    const t = state.tabs.find((x) => x.preview);
    if (t) pinTab(t.path);
  }
  wide.addEventListener('change', pinIfNoPreview);
  coarse.addEventListener('change', pinIfNoPreview);

  // Abre um documento: se já tiver separador, muda para ele; senão abre-o num separador novo, a seguir ao ativo.
  // `preview`: o separador novo é de pré-visualização (substitui o que houver). `pin`: fica fixo.
  // Num ecrã de toque ou com a lista em gaveta não há pré-visualização: `preview` passa a `pin` (ver previewTabs).
  // `reload` volta a ler o documento do servidor (ex.: depois de mudar o nome ou de escolher a versão do servidor).
  // Devolve true se abriu, false se falhou, null se entretanto se pediu para abrir outro.
  // `replace`: não cria entrada no histórico de navegação (ao voltar atrás / avançar).
  async function openDoc(p, { quiet = false, reload = false, preview = false, pin = false, replace = false } = {}) {
    // Uma nota de outro espaço: muda-se primeiro para esse espaço (cada espaço tem os seus separadores)
    if (!inSpace(p)) {
      const sp = spaceOfPath(p);
      if (sp === state.space) { if (!quiet) toast(t('app.espacos.notaSemEspaco'), 'error'); return false; }
      await flushSave();
      swapSpace(sp, { address: false });
    }
    // Cada documento está num painel só: aberto no outro, passa para este
    if (otherTabs().some((x) => x.path === p)) await takeFromOther(p);
    const seq = ++openSeq;
    if (preview && !previewTabs()) { preview = false; pin = true; }
    const cached = tabOf(p);
    if (cached && pin) pinTab(p);
    if (cached && cached.snap && !reload) {
      if (p === state.path) return true;
      await flushSave();
      if (seq !== openSeq || !state.tabs.includes(cached)) return null;
      stashActive();
      showTab(cached, { replace });
      checkRemoteChange();
      return true;
    }
    await flushSave();
    if (seq !== openSeq) return null;
    let doc;
    try {
      const pend = pendings()[p];
      doc = pend ? { path: p, content: pend.content, updated: 0 } : await api('GET', docUrl(p));
    } catch (e) {
      if (seq !== openSeq) return null;
      if (e.offline && !quiet) { toast(t('app.docs.naoDisponivelOffline', { nome: nameOf(p) }), 'error'); return false; }
      // Separador de um documento que entretanto deixou de existir
      if (e.status === 404 && cached && p !== state.path) { state.tabs = state.tabs.filter((x) => x !== cached); renderTabs(); }
      if (!quiet) toast(e.message, 'error');
      return false;
    }
    if (seq !== openSeq) return null;
    // Nota cifrada: abre-se com a chave que este separador tiver em memória; sem ela (ou se já não servir) fica
    // bloqueada, à espera da frase-passe. O rascunho de uma nota cifrada é o ficheiro cifrado e abre-se com a mesma chave
    const enc = CIF.isEncrypted(doc.content);
    let text = doc.content;
    let locked = false;
    let lockNote = '';
    let draft = store.get(DRAFT_PREFIX + doc.path);
    let keepDraft = false;
    let notice = null;
    if (v1Held && v1Held.path !== doc.path) v1Held = null; // (a chave de um ficheiro recusado não fica para outra nota)
    if (enc) {
      const k = vault.get(doc.path);
      if (!k) locked = true;
      else {
        // (o ficheiro só abre no caminho desta nota: um ficheiro de outra nota, trocado no servidor, não abre)
        try {
          text = await CIF.decryptWith(k, doc.content, { path: doc.path });
          if (v1Refused(doc.path, doc.content)) {
            // (abriu, mas é da versão 1 e este dispositivo já a viu na 2: não se mostra sem a pessoa o pedir)
            text = '';
            locked = true;
            v1Held = { path: doc.path, key: k };
            vault.delete(doc.path);
            lockNote = V1_REFUSED;
          } else notice = cipherNoticeFor(doc.path, doc.content);
        } catch (e) {
          locked = true;
          vault.delete(doc.path);
          lockNote = e.code === 'chave' ? t('app.cifradas.fraseMudadaNoutroSitio') : e.message;
        }
      }
      if (locked) {
        text = '';
        // um rascunho em texto simples (de antes de a nota ser cifrada) não fica neste dispositivo
        if (draft && !draft.cifrada) store.del(DRAFT_PREFIX + doc.path);
        keepDraft = Boolean(draft && draft.cifrada);
        draft = null;
      } else if (draft) {
        let recovered = null;
        if (draft.cifrada && typeof draft.content === 'string') { try { recovered = await CIF.decryptWith(k, draft.content, { path: doc.path }); } catch { recovered = null; } }
        draft = recovered === null ? null : { content: recovered, base: draft.base };
      }
      if (seq !== openSeq) return null;
    } else {
      if (draft && draft.cifrada) draft = null; // a nota já não está cifrada: o rascunho cifrado não se aproveita
      // Este dispositivo viu esta nota cifrada, e ela chega em texto simples: foi decifrada noutro sítio, ou o
      // servidor pôs texto no lugar dela. Fica um aviso forte (e o contador visto fica, até a pessoa confirmar)
      if (seenCounter(doc.path) > 0) notice = { kind: 'texto' };
    }
    let tab = tabOf(doc.path) || tabOf(p);
    if (!tab) {
      tab = newTab(doc.path);
      tab.preview = preview && !pin;
      const old = tab.preview ? state.tabs.find((x) => x.preview) : null;
      if (old) {
        // Ocupa o lugar do separador de pré-visualização anterior
        state.tabs.splice(state.tabs.indexOf(old), 1, tab);
        if (old.path === state.path) state.path = null;
      } else {
        const i = state.tabs.indexOf(tabOf(state.path));
        state.tabs.splice(i < 0 ? state.tabs.length : i + 1, 0, tab);
      }
    } else if (pin) tab.preview = false;
    // A nota à vista, recarregada quando o servidor tem o que ela gravou por último (depois de lhe mudar o nome, por
    // exemplo): o editor fica como está, sem perder o cursor, o anular nem o que se escreveu entretanto
    const keep = reload && doc.path === state.path && !enc && !state.cifrada && !state.locked
      && text.replace(/\r\n?/g, '\n') === state.lastSaved;
    if (tab.path !== state.path) stashActive();
    tab.path = doc.path;
    clearTimeout(state.saveTimer);
    clearTimeout(state.retryTimer);
    showConflict(false);
    state.path = doc.path;
    state.updated = doc.updated;
    state.keepVersion = false;
    state.cifrada = enc;
    state.locked = locked;
    state.cipherNotice = notice;
    // (o primeiro "# Título" não muda o nome de uma nota cifrada)
    state.titleLinked = !enc && linkedTitle(doc.path, doc.content);
    if (!keep) {
      editor.setPrivate(enc); // (antes de o texto entrar no editor: numa nota cifrada, sem correção ortográfica)
      editor.setDoc(text);
      // O editor normaliza fins de linha (CRLF → LF): compara sempre com o texto tal como o editor o tem
      state.lastSaved = editor.getValue();
      editor.setEditable(!locked);
      els.previewPane.scrollTop = 0;
    }

    if (keep) {
      if (state.dirty) { setStatus(t('app.estado.porGuardar'), 'dirty'); scheduleSave(300); } else setStatus(t('app.estado.guardadoHa', { quando: ago(doc.updated) }));
    } else if (draft && draft.content !== text && draft.content !== state.lastSaved) {
      editor.replaceAll(draft.content);
      state.dirty = true;
      tab.preview = false; // com alterações recuperadas, não pode ser substituído sem aviso
      if (draft.base === doc.updated) {
        toast(t('app.docs.alteracoesRecuperadas'));
        scheduleSave(300);
      } else {
        showConflict(true);
      }
    } else {
      if (!keepDraft) store.del(DRAFT_PREFIX + doc.path);
      state.dirty = false;
      setStatus(locked ? t('app.cifradas.estadoBloqueada') : t('app.estado.guardadoHa', { quando: ago(doc.updated) }));
    }
    tab.snap = locked ? null : editor.snapshot();
    Object.assign(tab, { cifrada: enc, locked, cipherNotice: notice });
    afterOpen(doc.path, { replace: replace || reload });
    render();
    if (locked) showLock(lockNote);
    return true;
  }

  // Tira os separadores dos documentos que deixaram de existir (apagados). Se o ativo for um deles,
  // devolve a posição onde estava (para abrir o vizinho); senão -1.
  function dropTabs(gone) {
    const activeIdx = state.tabs.findIndex((t) => t.path === state.path);
    const hit = Boolean(state.path) && gone(state.path);
    const before = activeIdx < 0 ? 0 : state.tabs.slice(0, activeIdx).filter((t) => !gone(t.path)).length;
    state.tabs = state.tabs.filter((t) => !gone(t.path));
    dropOtherTabs(gone);
    if (hit) {
      clearTimeout(state.saveTimer);
      clearTimeout(state.retryTimer);
      state.dirty = false;
      if (state.cifrada) editor.setDoc('');
      state.path = null;
      showConflict(false);
      editor.setEditable(false);
      syncCipherUi();
    }
    renderTabs();
    return hit ? before : -1;
  }

  // Depois de fechar o separador ativo: abre o vizinho; sem separadores, `fallback` (ou nada)
  async function openNeighbor(i, fallback = null) {
    while (state.tabs.length) {
      const next = state.tabs[Math.min(i, state.tabs.length - 1)];
      const r = await openDoc(next.path, { quiet: true });
      if (r !== false) return;
      state.tabs = state.tabs.filter((t) => t !== next);
    }
    void fallback; // sem separadores: página de início
    // (com dois painéis, o que ficou sem separadores fecha-se e fica o outro)
    if (isSplit()) { await closeGroup(G); return; }
    showEmpty();
  }

  // Mudar o nome ou mover: os separadores acompanham
  function renameTabs(map) {
    nav.maps.push(map);
    if (entradaNossa(history.state) && history.state.path && map(history.state.path) !== history.state.path) {
      const np = map(history.state.path);
      history.replaceState({ ...history.state, path: np }, '', docHash(np));
    }
    for (const t of state.tabs) t.path = map(t.path);
    mapStoredTabs(map);
    store.set('markton:recentes', (store.get('markton:recentes') || []).map(map));
    renameOtherTabs(map);
    if (state.path) state.path = map(state.path);
    // a chave de uma nota cifrada aberta acompanha o nome novo
    for (const [k, v] of [...vault]) { const nk = map(k); if (nk !== k) { vault.delete(k); vault.set(nk, v); } }
    renderTabs();
  }

  async function closeTab(p) {
    const t = tabOf(p);
    if (!t) return;
    if (p !== state.path) {
      // Só fica por gravar se a gravação falhou: o rascunho local mantém-se e é recuperado ao reabrir
      state.tabs = state.tabs.filter((x) => x !== t);
      renderTabs();
      return;
    }
    await flushSave();
    if (!state.tabs.includes(t)) return;
    const i = dropTabs((x) => x === t.path);
    if (i >= 0) await openNeighbor(i);
  }

  async function closeTabs(keep) {
    const others = state.tabs.filter((t) => !keep(t));
    if (others.some((t) => t.path === state.path)) await flushSave();
    const gone = new Set(others.map((t) => t.path));
    const i = dropTabs((x) => gone.has(x));
    if (i >= 0) await openNeighbor(i);
  }

  function cycleTab(step) {
    if (state.tabs.length < 2) return;
    const i = state.tabs.indexOf(tabOf(state.path));
    openDoc(state.tabs[(i + step + state.tabs.length) % state.tabs.length].path);
  }

  function goToTab(n) {
    const t = n === 9 ? state.tabs[state.tabs.length - 1] : state.tabs[n - 1];
    if (t) openDoc(t.path);
  }

  // Marca de "por gravar" (gravação falhada ou conflito), sem redesenhar a barra
  function markTabs() {
    for (const node of els.tabs.querySelectorAll('.doctab')) {
      const t = tabOf(node.dataset.path);
      const active = node.dataset.path === state.path;
      node.classList.toggle('unsaved', Boolean(t) && (active ? state.conflict : t.dirty || t.conflict));
    }
  }

  function renderTabs() {
    pruneVault(); // fechar o separador de uma nota cifrada esquece a chave dela
    els.tabsBar.hidden = !state.tabs.length;
    els.body.classList.toggle('many-tabs', state.tabs.length > 1);
    const hadFocus = els.tabs.contains(document.activeElement);
    // Nomes repetidos (em pastas diferentes): mostrar também a pasta
    const count = new Map();
    for (const t of state.tabs) count.set(nameOf(t.path).toLowerCase(), (count.get(nameOf(t.path).toLowerCase()) || 0) + 1);
    els.tabs.replaceChildren(...state.tabs.map((tb) => {
      const active = tb.path === state.path;
      const name = nameOf(tb.path);
      const folder = count.get(name.toLowerCase()) > 1 ? folderOf(tb.path) : '';
      const where = tb.path.replace(/\//g, ' / ');
      return el('div', { class: 'doctab' + (active ? ' active' : '') + (tb.preview ? ' preview' : ''), 'data-path': tb.path, draggable: 'true' },
        el('button', {
          class: 'doctab-btn', role: 'tab', 'aria-selected': String(active), tabindex: active ? '0' : '-1',
          'aria-controls': G.workspace.id, title: tb.preview ? t('app.separadores.preVisualizacao', { caminho: where }) : where
        }, isCifrada(tb.path) ? el('span', { class: 'lock-mark' + (vault.has(tb.path) ? ' open' : ''), title: vault.has(tb.path) ? t('app.cifradas.abertaNesteSeparador') : t('app.cifradas.notaCifrada') }, icon(vault.has(tb.path) ? 'i-unlock' : 'i-lock')) : null,
        el('span', { class: 'doctab-name', text: name }), folder ? el('span', { class: 'doctab-folder', text: nameOf(folder) }) : null),
        el('button', { class: 'doctab-close', tabindex: '-1', 'aria-label': t('app.separadores.fecharNome', { nome: name }), title: t('app.separadores.fecharAtalho') }, icon('i-x')));
    }), els.tabNew); // o "+" fica logo a seguir ao último separador
    markTabs();
    const a = els.tabs.querySelector('.doctab.active');
    if (a) {
      const l = els.tabs;
      if (a.offsetLeft < l.scrollLeft) l.scrollLeft = a.offsetLeft;
      else if (a.offsetLeft + a.offsetWidth > l.scrollLeft + l.clientWidth) l.scrollLeft = a.offsetLeft + a.offsetWidth - l.clientWidth;
      if (hadFocus) a.querySelector('.doctab-btn').focus();
    }
    // Os do painel da direita guardam-se com a disposição dos painéis (ver saveLayout)
    if (G !== groups[0]) { saveLayout(); return; }
    // Cada espaço tem os seus separadores. `active` é o último que esteve à vista (numa página, fica o que era)
    const was = store.get(tabsKey());
    const active = state.path || (was && typeof was.active === 'string' && tabOf(was.active) ? was.active : null);
    store.set(tabsKey(), { paths: state.tabs.map((t) => t.path), active, preview: state.tabs.find((t) => t.preview)?.path || null });
  }

  // Os separadores guardados de um espaço: os registos (por carregar) e o que estava ativo
  function readTabs(space) {
    const saved = store.get(tabsKey(space));
    const exists = new Set(ESP.scope(state.allDocs, space, state.spaces).map((d) => d.path));
    const paths = saved && Array.isArray(saved.paths) ? [...new Set(saved.paths.filter((p) => typeof p === 'string' && exists.has(p)))] : [];
    return {
      tabs: paths.map((p) => Object.assign(newTab(p), { preview: previewTabs() && p === saved.preview })),
      active: saved && typeof saved.active === 'string' && paths.includes(saved.active) ? saved.active : null
    };
  }
  // Os separadores guardados dos outros espaços também acompanham as mudanças de nome
  function storedTabKeys() {
    try { return Object.keys(localStorage).filter((k) => k === TABS_KEY || k.startsWith(TABS_KEY + ':')); } catch { return []; }
  }
  function mapStoredTabs(map) {
    for (const k of storedTabKeys()) {
      if (k === tabsKey()) continue;
      const s = store.get(k);
      if (!s || !Array.isArray(s.paths)) continue;
      const one = (p) => (typeof p === 'string' ? map(p) : null);
      store.set(k, { paths: s.paths.filter((p) => typeof p === 'string').map(map), active: one(s.active), preview: one(s.preview) });
    }
  }

  /* ---------- Espaços ---------- */

  // Cada espaço é uma pasta de topo e funciona como um cofre à parte (as regras estão em js/espacos.js): a lista, a
  // pesquisa, o abrir rápido, as etiquetas, os favoritos, os recentes, a página de início, as tarefas, as vistas, o
  // calendário, os modelos, a nota do dia, o lixo e as ligações [[…]] ficam no espaço ativo. Há sempre um ativo; o
  // principal («Pessoal», com outro nome se se quiser) é a raiz sem as pastas dos outros. O espaço ativo fica neste
  // dispositivo (markton:espaco) e no endereço (#/e/Trabalho/…; o principal não leva prefixo).

  // Depois de state.space mudar: o que depende do espaço volta a ser lido e desenhado
  function spaceChanged({ address = true } = {}) {
    store.set(SPACE_KEY, state.space);
    applyScope();
    state.searchResults = null;
    if (state.selected.size || state.selectMode) clearSelection();
    tasks.seq++; // uma leitura que vinha a caminho era do outro espaço
    Object.assign(tasks, { items: null, sig: '', error: '', tag: '', folder: '', scroll: 0 });
    renderTabs();
    if (els.search.value.trim()) onSearchInput(); else renderList();
    if (atTasks()) renderTasks();
    viewsChanged();
    refreshTasksIfShown();
    if (address) syncAddress();
  }

  // Troca o espaço e os separadores (os do espaço de onde se sai já estão guardados: ver renderTabs). Não abre nada:
  // quem chama abre a seguir uma nota ou uma página. Devolve os separadores do espaço novo ({ tabs, active }).
  function swapSpace(space, { next = readTabs(space), address = true } = {}) {
    // (os dois painéis são do espaço de onde se sai: os separadores da direita juntam-se aos da esquerda, que ficam
    // guardados nesse espaço)
    if (isSplit()) {
      if (G !== groups[0]) activateGroup(groups[0]);
      discardGroup(groups[1], { merge: true });
    }
    openSeq++;
    clearTimeout(state.saveTimer);
    clearTimeout(state.retryTimer);
    if (state.path) {
      if (state.cifrada) editor.setDoc('');
      state.path = null;
      state.dirty = false;
      showConflict(false);
      editor.setEditable(false);
      syncCipherUi();
    }
    state.space = space;
    state.tabs = next.tabs;
    spaceChanged({ address });
    return next;
  }

  // Muda de espaço ('' = o principal). Numa página (início, Tarefas, Definições, ajuda) fica-se nela, já com o
  // espaço novo; numa nota, abre-se a que estava à vista nesse espaço da última vez (ou a página de início).
  async function setSpace(space) {
    space = space || '';
    if (space && !state.spaces.includes(space)) { toast(t('app.espacos.naoExiste', { espaco: space }), 'error'); return false; }
    if (space === state.space) return true;
    await flushSave();
    const next = readTabs(space);
    const open = state.path ? next.active : null;
    swapSpace(space, { next, address: !open });
    if (atTasks()) await goTasks();
    else if (atSettings()) await goSettings(settings.id);
    else if (atHelp()) { /* a página é a mesma: só o endereço mudou */ }
    else if (!open || (await openDoc(open, { quiet: true })) === false) showEmpty();
    return true;
  }

  // O espaço ativo deixou de existir (apagado ou unido a outro, cá ou noutro dispositivo): passa ao principal
  // A nota que estava aberta continua aberta se agora for do principal (ex.: o espaço foi unido a ele numa pasta)
  function spaceLost() {
    const old = state.space;
    const was = state.path;
    toast(t('app.espacos.perdido', { espaco: old, principal: spaceLabel('') }));
    store.del(tabsKey(old));
    swapSpace('', { address: true });
    if (!was) return;
    if (inSpace(was)) openDoc(was, { quiet: true });
    else showEmpty();
  }

  // Transforma uma pasta de topo do principal num espaço (as notas ficam onde estão)
  async function markSpace(f) {
    try {
      await api('POST', folderUrl(f) + '/espaco', { on: true });
      await loadList();
      toast(t('app.espacos.agoraEspaco', { nome: f }), '', { label: t('app.espacos.entrar'), run: () => setSpace(f) });
      refreshSpaceManager();
    } catch (e) { toast(e.message, 'error'); }
  }

  // A marca de um espaço: o ícone (um emoji ou uma letra) ou um ponto com a cor dele
  function spaceMark(info, cls = '') {
    // (o ícone vem do CSS, de data-icone: não faz parte do nome do botão ou do item do menu)
    if (info && info.icone) return el('span', { class: 'space-icon ' + cls, 'aria-hidden': 'true', 'data-icone': info.icone });
    return el('span', { class: 'space-dot ' + cls, 'data-cor': (info && info.cor) || '', 'aria-hidden': 'true' });
  }

  // O seletor no topo da barra lateral (no telemóvel, na gaveta): sempre à vista, com o nome e a cor do espaço ativo
  let spaceSig = null;
  function renderSpace() {
    const info = spaceInfo();
    const sig = JSON.stringify([state.space, info.nome, info.cor, info.icone]);
    if (sig === spaceSig) return;
    spaceSig = sig;
    $('#spaceName').textContent = info.nome;
    const mark = spaceMark(info);
    mark.id = 'spaceMark';
    $('#spaceMark').replaceWith(mark);
    $('#spaceBtn').title = t('app.espacos.botaoTitulo', { espaco: info.nome });
    els.body.classList.toggle('in-space', Boolean(state.space));
  }
  function spaceMenu() {
    showPopover($('#spaceBtn'), [
      ...state.spaceInfos.map((i) => ({ mark: i, label: i.nome, checked: i.pasta === state.space, run: () => setSpace(i.pasta) })),
      '-',
      { icon: 'i-gear', label: t('app.espacos.gerir'), run: () => openSpaceManager() }
    ], { fit: true });
  }
  $('#spaceBtn').addEventListener('click', () => spaceMenu());
  function refreshSpaceMenu() {
    if (!popover || popoverAnchor !== $('#spaceBtn')) return;
    closePopover();
    spaceMenu();
  }
  // Alt+S e o comando «Mudar de espaço…»: escolhe-se pelo nome, como no abrir rápido
  function pickSpace() { openQuick('', 'space'); }

  // Os separadores e as pastas abertas de um espaço que mudou de nome acompanham-no
  function spaceRenamed(from, to) {
    if (from === to) return;
    const map = (x) => (x.startsWith(from + '/') ? to + x.slice(from.length) : x);
    const saved = store.get(tabsKey(from));
    if (saved) { store.set(tabsKey(to), saved); store.del(tabsKey(from)); }
    if (state.space === from) state.space = to;
    renameTabs(map);
    for (const k of [...state.expanded]) if (k === from || k.startsWith(from + '/')) { state.expanded.delete(k); state.expanded.add(map(k)); }
    store.set('markton:pastas-abertas', [...state.expanded]);
    store.set(SPACE_KEY, state.space);
    syncAddress();
  }

  /* ---------- Gestor de espaços ---------- */

  // Um painel com os espaços (notas e tamanho de cada um), para criar, editar, apagar, unir e reordenar. Apagar,
  // unir e mudar o nome mexem em muitas notas: as cifradas são cifradas de novo pela app (withCipherMoves), com o
  // plano calculado aqui e conferido com o que o servidor pede.
  const manager = { view: 'list', id: null, list: null };
  let spaceRenaming = 0; // a mudar o nome de um espaço (ver loadList)
  const COLOR_NAMES = Object.fromEntries(['verde', 'azul', 'vermelho', 'ambar', 'violeta', 'grafite', 'rosa', 'ciano'].map((c) => [c, t('app.gestorEspacos.cor.' + c)]));
  const chev = (d) => { const s = icon('i-chevron'); s.setAttribute('class', 'chev-' + d); return s; };
  const managerOpen = () => els.panel.open && els.panel.classList.contains('spaces-panel');
  function refreshSpaceManager() { if (managerOpen()) renderSpaceManager(); }
  async function openSpaceManager(view = 'list', id = null) {
    closePopover();
    closeDrawer();
    Object.assign(manager, { view, id });
    openPanel(t('app.gestorEspacos.titulo'), el('div', { class: 'spaces-mgr' }, el('p', { class: 'doc-meta', text: t('comum.aCarregar') })), 'narrow spaces-panel');
    await renderSpaceManager();
  }
  async function renderSpaceManager() {
    let list;
    try { list = (await api('GET', '/api/espacos')).espacos; } catch (e) { els.panelBody.replaceChildren(el('p', { class: 'doc-empty', text: e.message })); return; }
    manager.list = list;
    if (!managerOpen()) return;
    const info = list.find((i) => i.id === manager.id);
    const view = manager.view === 'edit' && info ? spaceForm(info)
      : manager.view === 'new' ? spaceForm(null)
        : manager.view === 'merge' && info ? mergeView(info, list)
          : spacesList(list);
    els.panelTitle.textContent = manager.view === 'new' ? t('app.gestorEspacos.novo') : manager.view === 'edit' && info ? t('app.gestorEspacos.editarNome', { nome: info.nome }) : manager.view === 'merge' && info ? t('app.gestorEspacos.unirNome', { nome: info.nome }) : t('app.gestorEspacos.titulo');
    els.panelBody.replaceChildren(view);
    view.querySelector('[autofocus]')?.focus();
  }
  const goManager = (view, id = null) => { Object.assign(manager, { view, id }); renderSpaceManager(); };

  function spacesList(list) {
    const others = list.filter((i) => !i.principal);
    const move = async (i, step) => {
      const order = others.map((x) => x.pasta);
      const k = order.indexOf(i.pasta);
      const j = k + step;
      if (j < 0 || j >= order.length) return;
      [order[k], order[j]] = [order[j], order[k]];
      try { await api('PUT', '/api/espacos/ordem', { ordem: order }); await loadList(); renderSpaceManager(); } catch (e) { toast(e.message, 'error'); }
    };
    const row = (i) => {
      const k = others.indexOf(i);
      const active = i.pasta === state.space;
      const meta = [t('app.gestorEspacos.nNotas', { n: i.notas }), bytes(i.bytes)];
      if (i.cifradas) meta.push(t('app.gestorEspacos.nCifradas', { n: i.cifradas }));
      if (i.principal) meta.push(t('app.gestorEspacos.principal'));
      if (active) meta.push(t('app.gestorEspacos.ativo'));
      return el('li', { class: 'space-item' + (active ? ' active' : ''), 'data-id': i.id },
        el('button', { class: 'space-item-main', title: active ? t('app.gestorEspacos.oEspacoAtivo') : t('app.gestorEspacos.entrarEm', { nome: i.nome }), onclick: async () => { closePanel(); await setSpace(i.pasta); } },
          spaceMark(i, 'big'),
          el('span', { class: 'row-text' }, el('strong', { text: i.nome }),
            el('span', { class: 'doc-meta', text: meta.join(' · ') }))),
        i.principal ? null : el('div', { class: 'space-order' },
          el('button', { class: 'icon-btn', 'aria-label': t('app.gestorEspacos.subirNome', { nome: i.nome }), title: t('app.gestorEspacos.subir'), disabled: k === 0 ? '' : null, onclick: () => move(i, -1) }, chev('up')),
          el('button', { class: 'icon-btn', 'aria-label': t('app.gestorEspacos.descerNome', { nome: i.nome }), title: t('app.gestorEspacos.descer'), disabled: k === others.length - 1 ? '' : null, onclick: () => move(i, 1) }, chev('down'))),
        el('button', { class: 'icon-btn', 'data-popover-anchor': '', 'aria-label': t('app.gestorEspacos.acoesDe', { nome: i.nome }), 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: (e) => spaceItemMenu(i, e.currentTarget) }, icon('i-dots')));
    };
    return el('div', { class: 'spaces-mgr' },
      el('p', { class: 'sp-note', text: t('app.gestorEspacos.explicacao') }),
      el('ul', { class: 'space-list' }, ...list.map(row)),
      el('div', { class: 'spaces-actions' },
        el('button', { class: 'btn primary', autofocus: '', onclick: () => goManager('new') }, icon('i-plus'), t('app.gestorEspacos.novo'))));
  }

  function spaceItemMenu(i, anchor) {
    showPopover(anchor, [
      i.pasta !== state.space ? { icon: 'i-space', label: t('app.espacos.entrar'), run: async () => { closePanel(); await setSpace(i.pasta); } } : null,
      { icon: 'i-edit', label: t('app.gestorEspacos.editar'), run: () => goManager('edit', i.id) },
      i.principal ? null : { icon: 'i-move', label: t('app.gestorEspacos.unirOutro'), run: () => goManager('merge', i.id) },
      i.principal ? null : '-',
      i.principal ? null : { icon: 'i-trash', label: t('app.gestorEspacos.apagar'), danger: true, run: () => deleteSpace(i) }
    ].filter(Boolean));
  }

  // Criar (info null) ou editar um espaço
  function spaceForm(info) {
    const isNew = !info;
    const id = (k) => 'sp-' + k;
    const field = (k, label, input, hint) => el('label', { class: 'sp-field', for: id(k) }, el('span', { class: 'sp-label', text: label }), input, hint ? el('span', { class: 'sp-note', text: hint }) : null);
    const nome = el('input', { id: id('nome'), class: 'sp-input', value: isNew ? '' : info.nome, maxlength: '60', required: '', autocomplete: 'off', autofocus: '', placeholder: t('app.gestorEspacos.exemploNome') });
    let cor = isNew ? ESP.COLORS[(manager.list || []).length % ESP.COLORS.length] : info.cor || '';
    const swatches = el('div', { class: 'sp-colors', role: 'radiogroup', 'aria-label': t('app.gestorEspacos.cor') },
      ...['', ...ESP.COLORS].map((c) => el('button', {
        type: 'button', class: 'sp-color', role: 'radio', 'aria-checked': String(c === cor), 'data-cor': c, title: COLOR_NAMES[c] || t('app.gestorEspacos.semCor'), 'aria-label': COLOR_NAMES[c] || t('app.gestorEspacos.semCor'),
        onclick: (e) => { cor = c; for (const b of swatches.children) b.setAttribute('aria-checked', String(b === e.currentTarget)); }
      })));
    const icone = el('input', { id: id('icone'), class: 'sp-input sp-short', value: isNew ? '' : info.icone || '', maxlength: '4', autocomplete: 'off', placeholder: '🌿' });
    const diario = el('input', { id: id('diario'), class: 'sp-input', value: isNew ? '' : info.diario, autocomplete: 'off', placeholder: ESP.DEFAULT_DIRS.diario });
    const modelos = el('input', { id: id('modelos'), class: 'sp-input', value: isNew ? '' : info.modelos, autocomplete: 'off', placeholder: ESP.DEFAULT_DIRS.modelos });
    const welcome = el('input', { type: 'checkbox', id: id('boas'), checked: '' });
    const err = el('p', { class: 'sp-error', role: 'alert', hidden: '' });
    const save = el('button', { class: 'btn primary', type: 'submit' }, isNew ? t('app.gestorEspacos.criar') : t('comum.guardar'));
    const form = el('form', { class: 'spaces-mgr sp-form', novalidate: '' },
      field('nome', t('app.gestorEspacos.nome'), nome, isNew ? t('app.gestorEspacos.nomeDicaNovo') : info.principal ? t('app.gestorEspacos.nomeDicaPrincipal') : t('app.gestorEspacos.nomeDicaMudar')),
      el('div', { class: 'sp-field' }, el('span', { class: 'sp-label', text: t('app.gestorEspacos.cor') }), swatches),
      field('icone', t('app.gestorEspacos.icone'), icone, t('app.gestorEspacos.iconeDica')),
      isNew ? el('label', { class: 'sp-check', for: id('boas') }, welcome, el('span', { text: t('app.gestorEspacos.boasVindas') }))
        : el('div', { class: 'sp-dirs' },
          field('diario', t('app.gestorEspacos.pastaDiario'), diario, t('app.gestorEspacos.pastaDiarioDica')),
          field('modelos', t('app.gestorEspacos.pastaModelos'), modelos, t('app.gestorEspacos.pastaModelosDica'))),
      err,
      el('div', { class: 'spaces-actions' },
        el('button', { class: 'btn', type: 'button', onclick: () => goManager('list') }, t('comum.voltar')), save));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.hidden = true;
      const name = nome.value.trim();
      if (!name) { err.textContent = t('app.gestorEspacos.semNome'); err.hidden = false; nome.focus(); return; }
      save.disabled = true;
      try {
        if (isNew) {
          const res = await api('POST', '/api/espacos', { nome: name, cor, icone: icone.value.trim(), boasVindas: welcome.checked });
          await loadList();
          closePanel();
          await setSpace(res.pasta);
          // (a nota de boas-vindas é a única do espaço novo; o nome dela depende da língua do servidor)
          const welcomeDoc = welcome.checked && state.allDocs.find((d) => d.folder === res.pasta);
          if (welcomeDoc) await openDoc(welcomeDoc.path, { quiet: true });
          toast(t('app.gestorEspacos.criado', { nome: name }));
          return;
        }
        const patch = { cor, icone: icone.value.trim() };
        if (name !== info.nome) patch.nome = name;
        const d = diario.value.trim() || ESP.DEFAULT_DIRS.diario;
        const m = modelos.value.trim() || ESP.DEFAULT_DIRS.modelos;
        if (d !== info.diario) patch.diario = d;
        if (m !== info.modelos) patch.modelos = m;
        const url = '/api/espacos/' + encodeURIComponent(info.id);
        const renaming = !info.principal && patch.nome;
        if (renaming) await flushSave();
        let res;
        spaceRenaming++;
        try {
          res = renaming
            ? await withCipherMoves(t('app.gestorEspacos.mudarNomeDe', { nome: info.nome }), (cifradas) => api('PUT', url, { ...patch, cifradas }), { kind: 'folder', from: info.pasta, to: patch.nome })
            : await api('PUT', url, patch);
          if (renaming) spaceRenamed(info.pasta, res.pasta);
        } finally { spaceRenaming--; }
        if (info.principal && (patch.diario || patch.modelos)) await loadConfig();
        await loadList();
        if (state.path && renaming) await openDoc(state.path, { reload: true, quiet: true });
        toast(res.links ? t('app.gestorEspacos.guardadoLigacoes', { n: res.links }) : t('app.gestorEspacos.guardado'));
        goManager('list');
      } catch (ex) {
        if (!ex.cancelled) { err.textContent = ex.message; err.hidden = false; } else toast(ex.message);
      } finally { save.disabled = false; }
    });
    return form;
  }

  // Apagar um espaço: vai para o lixo (como uma pasta, e volta a ser um espaço se for restaurado). Escreve-se o nome
  async function deleteSpace(i) {
    const typed = await ask({
      title: t('app.gestorEspacos.apagarTitulo', { nome: i.nome }),
      text: i.notas ? t('app.gestorEspacos.apagarTextoNotas', { n: i.notas, nome: i.nome }) : t('app.gestorEspacos.apagarTextoVazio', { nome: i.nome }),
      value: '', ok: t('comum.apagar'), danger: true, placeholder: i.nome
    });
    if (typed === null) return;
    if (typed !== i.nome) { toast(t('app.gestorEspacos.nomeDiferente'), 'error'); return; }
    try {
      if (state.space === i.pasta) { await flushSave(); await setSpace(''); }
      await api('DELETE', '/api/espacos/' + encodeURIComponent(i.id) + '?confirmar=' + encodeURIComponent(typed));
      store.del(tabsKey(i.pasta));
      await loadList();
      toast(i.notas ? t('app.gestorEspacos.foiParaLixoCom', { n: i.notas, nome: i.nome }) : t('app.gestorEspacos.foiParaLixo', { nome: i.nome }));
      refreshSpaceManager();
    } catch (e) { toast(e.message, 'error'); }
  }

  // Unir o espaço `i` a outro: escolhe-se o destino e o modo, vê-se a pré-visualização (notas, colisões, ligações
  // reescritas) e só depois se une. O plano (o que vai para onde) é calculado aqui, com as regras de js/espacos.js, e
  // é ele que vai no pedido: o servidor só aplica se calcular o mesmo, e as notas cifradas só são cifradas de novo
  // para os caminhos deste plano.
  function mergeView(i, list) {
    const targets = list.filter((x) => x.id !== i.id);
    const dest = el('select', { class: 'sp-input', id: 'sp-para', autofocus: '' }, ...targets.map((x) => el('option', { value: x.id }, x.nome)));
    const mode = (v, label, desc) => el('label', { class: 'sp-radio' },
      el('input', { type: 'radio', name: 'sp-modo', value: v, checked: v === 'pasta' ? '' : null }),
      el('span', { class: 'row-text' }, el('strong', { text: label }), el('span', { class: 'sp-note', text: desc })));
    const modes = el('div', { class: 'sp-modes', role: 'radiogroup', 'aria-label': t('app.gestorEspacos.comoUnir') },
      mode('pasta', t('app.gestorEspacos.modoPasta', { nome: i.nome }), t('app.gestorEspacos.modoPastaDica')),
      mode('raiz', t('app.gestorEspacos.modoRaiz'), t('app.gestorEspacos.modoRaizDica')));
    const preview = el('div', { class: 'sp-preview', 'aria-live': 'polite' });
    const go = el('button', { class: 'btn primary danger', type: 'button', disabled: '' }, t('app.gestorEspacos.unir'));
    let current = null;
    let seq = 0;
    const pick = () => ({ para: targets.find((x) => x.id === dest.value), modo: modes.querySelector('input:checked').value });
    const plan = ({ para, modo }) => ESP.mergePlan({ docs: state.allDocs.filter((d) => !d.pending), folders: state.allFolders, spaces: state.spaces, from: i.pasta, to: para.pasta, mode: modo });
    async function refresh() {
      const s = ++seq;
      go.disabled = true;
      current = null;
      preview.replaceChildren(el('p', { class: 'sp-note', text: t('app.gestorEspacos.aCalcular') }));
      const choice = pick();
      let res;
      try {
        await loadList();
        res = await api('POST', '/api/espacos/' + encodeURIComponent(i.id) + '/unir', { para: choice.para.id, modo: choice.modo });
      } catch (e) { if (s === seq) preview.replaceChildren(el('p', { class: 'sp-error', text: e.message })); return; }
      if (s !== seq) return;
      // (o limite de pastas: notas que ficariam fundas demais, ou que já estão; o servidor recusa antes de mexer em nada)
      if (res.bloqueio) {
        preview.replaceChildren(el('p', { class: 'sp-error', role: 'alert', text: res.bloqueio }),
          el('details', { class: 'sp-collisions' }, el('summary', { text: t('app.gestorEspacos.verNotas') }),
            el('ul', {}, ...res.fundas.map((f) => el('li', { text: f.para ? `${f.de} → ${f.para}` : t('app.gestorEspacos.jaFunda', { nota: f.de }) })))));
        return;
      }
      const mine = plan(choice);
      const mapa = mine.moves.map((m) => [m.from, m.to]);
      if (JSON.stringify(mapa) !== JSON.stringify(res.movimentos)) {
        preview.replaceChildren(el('p', { class: 'sp-error', text: t('app.gestorEspacos.notasMudaram') }));
        return;
      }
      current = { ...choice, mapa };
      const n = res.notas;
      const lines = [
        res.pasta ? t('app.gestorEspacos.vaoParaPasta', { n, pasta: res.pasta.replace(/\//g, ' / ') })
          : choice.modo === 'raiz' ? t('app.gestorEspacos.vaoParaRaiz', { n, espaco: choice.para.nome })
            : t('app.gestorEspacos.vaoPara', { n, espaco: choice.para.nome }),
        res.colisoes.length ? t('app.gestorEspacos.colisoes', { n: res.colisoes.length }) : t('app.gestorEspacos.semColisoes'),
        res.ligacoes ? t('app.gestorEspacos.ligacoesReescritas', { n: res.ligacoes }) : t('app.gestorEspacos.semLigacoes'),
        res.cifradas ? t('app.gestorEspacos.cifradasDeNovo', { n: res.cifradas }) : null,
        t('app.gestorEspacos.etiquetasVao')
      ].filter(Boolean);
      preview.replaceChildren(...[
        el('ul', { class: 'sp-summary' }, ...lines.map((x) => el('li', { text: x }))),
        res.colisoes.length ? el('details', { class: 'sp-collisions' }, el('summary', { text: t('app.gestorEspacos.verColisoes') }),
          el('ul', {}, ...res.colisoes.slice(0, 200).map((c) => el('li', { text: `${ESP.rel(c.de, i.pasta)} → ${ESP.rel(c.para, choice.para.pasta)}` })))) : null
      ].filter(Boolean));
      go.disabled = false;
    }
    dest.addEventListener('change', refresh);
    modes.addEventListener('change', refresh);
    go.addEventListener('click', async () => {
      if (!current) return;
      const { para, modo, mapa } = current;
      go.disabled = true;
      try {
        await flushSave();
        if (state.space === i.pasta) await setSpace(para.pasta);
        const res = await withCipherMoves(t('app.gestorEspacos.unirAcao', { nome: i.nome, destino: para.nome }),
          (cifradas) => api('POST', '/api/espacos/' + encodeURIComponent(i.id) + '/unir', { para: para.id, modo, aplicar: true, mapa, cifradas }),
          { kind: 'map', moves: mapa });
        const map = new Map(mapa);
        renameTabs((x) => map.get(x) || x);
        store.del(tabsKey(i.pasta));
        await loadList();
        const notas = t('app.gestorEspacos.nNotas', { n: res.notas });
        toast(res.ligacoes ? t('app.gestorEspacos.unidoLigacoes', { nome: i.nome, destino: para.nome, notas, n: res.ligacoes }) : t('app.gestorEspacos.unido', { nome: i.nome, destino: para.nome, notas }),
          '', para.pasta === state.space ? null : { label: t('app.gestorEspacos.irParaLa'), run: () => setSpace(para.pasta) });
        goManager('list');
      } catch (e) {
        toast(e.message, e.cancelled ? '' : 'error');
        go.disabled = false;
      }
    });
    queueMicrotask(refresh);
    return el('div', { class: 'spaces-mgr sp-form' },
      el('p', { class: 'sp-note', text: t('app.gestorEspacos.unirExplicacao', { nome: i.nome }) }),
      el('label', { class: 'sp-field', for: 'sp-para' }, el('span', { class: 'sp-label', text: t('app.gestorEspacos.unirA') }), dest),
      el('div', { class: 'sp-field' }, el('span', { class: 'sp-label', text: t('app.gestorEspacos.como') }), modes),
      preview,
      el('div', { class: 'spaces-actions' }, el('button', { class: 'btn', type: 'button', onclick: () => goManager('list') }, t('comum.voltar')), go));
  }

  // «Mover para o espaço…» (no ⋯ de uma nota ou de uma pasta): vai para o mesmo sítio dentro do outro espaço (com
  // outro nome, se estiver ocupado). As ligações acompanham, e as notas cifradas são cifradas de novo.
  function moveToSpace(kind, p, anchor) {
    const others = state.spaceInfos.filter((i) => i.pasta !== state.space);
    if (!others.length) { toast(t('app.espacos.semOutros')); return; }
    // (o menu de onde se veio já fechou: este abre no mesmo botão, depois de o clique acabar, senão fechava-o logo)
    setTimeout(() => showPopover(anchor && anchor.isConnected && anchor.getClientRects().length ? anchor : $('#spaceBtn'), [
      ...others.map((i) => ({ mark: i, label: i.nome, run: () => moveToSpaceGo(kind, p, i) })),
      '-',
      { icon: 'i-plus', label: t('app.espacos.novoReticencias'), run: () => openSpaceManager('new') }
    ]));
  }
  async function moveToSpaceGo(kind, p, info) {
    const r = ESP.rel(p, state.space);
    const folder = folderOf(r);
    const inTarget = (x) => ESP.inSpace(x, info.pasta, state.spaces);
    const there = folder ? ESP.abs(folder, info.pasta) : info.pasta;
    const taken = kind === 'doc'
      ? state.allDocs.filter((d) => inTarget(d.path) && folderOf(d.path) === there).map((d) => nameOf(d.path))
      : state.allFolders.filter((f) => inTarget(f) && folderOf(f) === there).map(nameOf);
    // (no principal, uma pasta de topo não pode ter o nome de outro espaço)
    if (!info.pasta && !folder) taken.push(...state.spaces);
    let to = childPath(there, uniqueName(nameOf(r), taken));
    // (no principal, uma pasta de topo com o nome de um espaço levava a nota para dentro desse espaço: fica «(de …)»)
    const top = to.includes('/') ? to.slice(0, to.indexOf('/')) : '';
    if (!info.pasta && top && state.spaces.some((x) => x.toLowerCase() === top.toLowerCase())) to = `${top} (de ${spaceLabel(state.space)})` + to.slice(top.length);
    try {
      await flushSave();
      const res = kind === 'doc'
        ? await withCipherMoves(t('app.espacos.moverNota', { nome: nameOf(p), espaco: info.nome }), (cifradas) => api('POST', docUrl(p) + '/rename', { path: to, cifradas }), { kind: 'doc', from: p, to })
        : await withCipherMoves(t('app.espacos.moverPasta', { nome: nameOf(p), espaco: info.nome }), (cifradas) => api('POST', folderUrl(p) + '/rename', { path: to, cifradas }), { kind: 'folder', from: p, to });
      const np = res.path;
      const map = kind === 'doc' ? (x) => (x === p ? np : x) : (x) => (x.startsWith(p + '/') ? np + x.slice(p.length) : x);
      const draft = kind === 'doc' && store.get(DRAFT_PREFIX + p);
      if (draft) { store.del(DRAFT_PREFIX + p); store.set(DRAFT_PREFIX + np, draft); }
      // Os separadores do que mudou de espaço fecham-se aqui (abrem-se no outro espaço)
      const gone = state.tabs.filter((t) => map(t.path) !== t.path).map((t) => t.path);
      const wasOpen = state.path && gone.includes(state.path);
      if (gone.length) { const i = dropTabs((x) => gone.includes(x)); if (wasOpen && i >= 0) await openNeighbor(i); }
      nav.maps.push(map);
      store.set('markton:recentes', (store.get('markton:recentes') || []).filter((x) => map(x) === x));
      await loadList();
      const open = kind === 'doc' ? np : null;
      const pars = { nome: nameOf(np), espaco: info.nome, n: res.links || 0 };
      toast(kind === 'doc'
        ? (res.links ? t('app.espacos.notaFoiParaLigacoes', pars) : t('app.espacos.notaFoiPara', pars))
        : (res.links ? t('app.espacos.pastaFoiParaLigacoes', pars) : t('app.espacos.pastaFoiPara', pars)),
      '', { label: t('app.gestorEspacos.irParaLa'), run: async () => { if (open) await openDoc(open); else await setSpace(info.pasta); } });
    } catch (e) { toast(e.message, e.cancelled ? '' : 'error'); }
  }

  function tabMenu(p, anchor) {
    const i = state.tabs.findIndex((t) => t.path === p);
    showPopover(anchor, [
      tabOf(p)?.preview ? { icon: 'i-file', label: t('app.separadores.manterAberto'), run: () => pinTab(p) } : null,
      { icon: 'i-x', label: t('comum.fechar'), run: () => closeTab(p) },
      wide.matches ? { icon: 'i-side', label: t('app.separadores.abrirAoLado'), run: () => openSide(p) } : null,
      { icon: 'i-x', label: t('app.separadores.fecharOutros'), run: () => closeTabs((x) => x.path === p) },
      { icon: 'i-x', label: t('app.separadores.fecharDireita'), run: () => closeTabs((x) => state.tabs.indexOf(x) <= i) },
      { icon: 'i-x', label: t('app.separadores.fecharTodos'), run: () => closeTabs(() => false) },
      '-',
      { icon: 'i-folder', label: t('app.separadores.mostrarNaLista'), run: () => revealDoc(p) }
    ].filter(Boolean));
  }

  function revealDoc(p) {
    revealList();
    expandTo(p);
    renderList();
    const row = els.docList.querySelector(`.doc-row[data-path="${CSS.escape(p)}"]:not([data-fav])`);
    if (row) focusRow(row);
  }

  function markDirty() {
    if (!state.path) return;
    if (tabOf(state.path)?.preview) pinTab(state.path);
    state.dirty = editor.getValue() !== state.lastSaved;
    if (state.dirty) {
      // (o rascunho de uma nota cifrada é cifrado antes de ser guardado: ver cipherDraft)
      if (state.cifrada) scheduleCipherDraft(); else store.set(DRAFT_PREFIX + state.path, { content: editor.getValue(), base: state.updated });
      if (!state.conflict) setStatus(t('app.estado.porGuardar'), 'dirty');
      scheduleSave();
    } else {
      store.del(DRAFT_PREFIX + state.path);
      if (!state.conflict) setStatus(t('app.estado.guardado'));
    }
  }

  function scheduleSave(delay = 900) {
    clearTimeout(state.saveTimer);
    if (state.conflict) return;
    state.saveTimer = setTimeout(saveNow, delay);
  }

  async function saveNow({ force = false } = {}) {
    clearTimeout(state.saveTimer);
    clearTimeout(state.retryTimer);
    if (!state.path || (!state.dirty && !force)) return;
    if (state.conflict && !force) return;
    // Durante uma mudança de nome automática, gravar no nome antigo criaria um duplicado: espera
    if (state.saving || state.renaming) { state.savePending = true; return; }
    if (isPending(state.path)) {
      // Criado sem ligação: guarda-se neste dispositivo até ser enviado
      const pc = editor.getValue();
      setPending(state.path, pc);
      state.lastSaved = pc;
      state.dirty = false;
      store.del(DRAFT_PREFIX + state.path);
      const pe = state.docs.find((x) => x.path === state.path);
      if (pe) { pe.updated = Date.now(); Object.assign(pe, noteMeta(pc)); viewsChanged(); }
      setStatus(t('app.estado.guardadoDispositivo'), 'dirty');
      markTabs();
      if (state.titleLinked) scheduleAutoTitle();
      if (!els.body.classList.contains('offline')) flushPending();
      return;
    }
    state.saving = true;
    const p = state.path;
    const content = editor.getValue();
    const enc = state.cifrada;
    const base = state.updated;
    const keep = state.keepVersion;
    // A nota cifrada bloqueou (ou ficou sem chave) enquanto o pedido ia a caminho? Então o texto já saiu deste
    // separador e não volta: o que a resposta trouxer não repõe texto simples em memória, nem marca nada por gravar
    const sealed = () => enc && (!vault.has(p) || (state.path === p ? state.locked : Boolean(tabOf(p) && tabOf(p).locked)));
    if (!enc && CIF.isEncrypted(content)) {
      // (o texto de uma nota normal é, tal e qual, o ficheiro de uma nota cifrada: o servidor não o grava como texto)
      state.saving = false;
      setStatus(t('app.cifradas.textoEFicheiroCifrado'), 'error');
      return;
    }
    setStatus(t('app.estado.aGuardar'), 'dirty');
    let counter = 0;
    try {
      let body = content;
      if (enc) {
        // Nota cifrada: daqui só sai o ficheiro cifrado, com um IV novo em cada gravação. Fica também como rascunho
        // (cifrado) até o servidor confirmar: sem ligação, é o que se recupera depois
        const k = vault.get(p);
        if (!k || state.locked) throw new CIF.CifraError('bloqueada', t('app.cifradas.estaBloqueada'));
        // (sempre na versão 2: para o caminho desta nota e com o contador a seguir ao maior que este dispositivo viu)
        counter = nextCounter(p);
        body = await CIF.encryptWith(k, content, { path: p, counter });
        store.set(DRAFT_PREFIX + p, { content: body, base, cifrada: true });
      }
      const res = await api('PUT', docUrl(p), { content: body, baseUpdated: base, force, guardarVersao: keep || undefined });
      if (state.path === p) state.keepVersion = false;
      else if (tabOf(p)) tabOf(p).keepVersion = false;
      if (enc) {
        noteCounter(p, counter);
        counterTries.delete(p);
        // gravada na versão 2, e é a mais recente: o aviso de versão antiga e o do formato antigo já não contam. Se
        // era da versão 1, fica o lembrete de mudar a frase-passe (para os ficheiros antigos deixarem de abrir)
        const t = tabOf(p);
        const cur = state.path === p ? state.cipherNotice : t && t.cipherNotice;
        if (cur && (cur.kind === 'v1' || cur.kind === 'antiga')) {
          const next = cur.kind === 'v1' ? { kind: 'migrada' } : null;
          if (state.path === p) { state.cipherNotice = next; syncCipherUi(); }
          if (t) t.cipherNotice = next;
        }
      }
      if (sealed()) {
        // Gravou-se (cifrado) o que havia antes de bloquear: fica só a versão nova, e o rascunho já não é preciso
        if (state.path === p) state.updated = res.updated;
        const t = tabOf(p);
        if (t) t.updated = res.updated;
        store.del(DRAFT_PREFIX + p);
      } else if (state.path === p) {
        state.updated = res.updated;
        state.lastSaved = content;
        state.dirty = editor.getValue() !== content;
        if (!state.dirty) {
          store.del(DRAFT_PREFIX + p);
          setStatus(savedLabel());
          if (state.titleLinked) scheduleAutoTitle();
        } else {
          if (enc) scheduleCipherDraft(); else store.set(DRAFT_PREFIX + p, { content: editor.getValue(), base: state.updated });
          scheduleSave(400);
        }
        showConflict(false);
      } else {
        // Entretanto mudou-se de separador (ou de painel): atualizar o registo desse documento
        const t = tabOf(p);
        if (t) {
          t.updated = res.updated;
          t.lastSaved = content;
          t.dirty = t.snap ? t.snap.state.doc.toString() !== content : false;
          if (!t.dirty) store.del(DRAFT_PREFIX + p);
          markTabs();
          if (shownInOther(p)) { groupStatus(otherGroup(), t.dirty ? t('app.estado.porGuardar') : savedLabel(), t.dirty ? 'dirty' : ''); if (t.dirty) otherGroup().flush = true; }
        }
      }
      // (as etiquetas e as propriedades de uma nota cifrada não entram na lista)
      const entry = state.docs.find((x) => x.path === p);
      if (entry && !enc) Object.assign(entry, noteMeta(content));
      touchListEntry(p, res.updated);
    } catch (e) {
      const here = state.path === p;
      if (e instanceof CIF.CifraError) {
        if (here) setStatus(t('app.cifradas.naoCifrou', { erro: e.message }), 'error');
      } else if (enc && e.status === 409 && e.data && Object.hasOwn(e.data, 'contador')) {
        // O servidor diz que já tem uma versão com um contador igual ou maior (de um separador que gravou por cima
        // com «Manter a minha», ou de outro dispositivo). O número que manda não conta (não está autenticado): é um
        // conflito. Lê-se a versão que lá está e decifra-se (o que autentica o contador dela); só se repete a
        // gravação, no máximo 3 vezes, se esse contador for mesmo igual ou maior do que o que se tentou
        const tries = (counterTries.get(p) || 0) + 1;
        counterTries.set(p, tries);
        const again = tries <= 3 && (await recheckCounter(p, counter));
        if (again && state.path === p && !sealed()) { state.dirty = true; state.retryTimer = setTimeout(() => saveNow({ force }), 50); }
        else if (!sealed()) {
          counterTries.delete(p);
          if (state.path === p) showConflict(true);
          else if (tabOf(p)) { tabOf(p).conflict = true; markTabs(); otherConflict(p); }
        }
      } else if (e.status === 409 && e.data && typeof e.data.cifrada === 'boolean') {
        // A nota foi cifrada, decifrada ou mudou de frase-passe noutro sítio: o que este separador tinha já não serve
        cipherChanged(p, e.data.cifrada ? (enc ? t('app.cifradas.fraseMudadaFora') : t('app.cifradas.cifradaFora')) : t('app.cifradas.decifradaFora'));
      } else if (sealed()) {
        // A nota bloqueou entretanto e a gravação falhou: fica o rascunho cifrado, que se recupera ao voltar a abri-la
      } else if (e.status === 409) {
        if (here) showConflict(true);
        else if (tabOf(p)) { tabOf(p).conflict = true; markTabs(); otherConflict(p); }
      } else if (!here) {
        // Outro separador: fica o rascunho local; volta a tentar quando se voltar a ele
        if (tabOf(p)) { tabOf(p).dirty = true; markTabs(); }
        if (shownInOther(p)) groupStatus(otherGroup(), t('app.estado.semLigacaoGuardado'), 'error');
      } else if (e.status === 413) {
        // Não adianta tentar de novo: fica guardado neste dispositivo até o documento diminuir
        setStatus(t('app.estado.demasiadoGrande'), 'error');
        toast(t('app.docs.demasiadoGrande'), 'error');
      } else if (e.status === 401) {
        setStatus(t('app.estado.sessaoExpirada'), 'error');
      } else {
        setStatus(t('app.estado.semLigacaoGuardado'), 'error');
        state.retryTimer = setTimeout(() => saveNow(), 5000);
      }
    } finally {
      state.saving = false;
      if (state.savePending) { state.savePending = false; if (state.dirty && !state.conflict) saveNow(); }
      // (o painel sem o foco ficou com alterações por gravar enquanto esta gravação ia a caminho)
      if (!state.saving) flushOther();
    }
  }

  // Conflito na nota do painel sem o foco: vê-se já lá (e resolve-se quando ele ganhar o foco)
  function otherConflict(p) {
    if (!shownInOther(p)) return;
    otherGroup().conflict.hidden = false;
    groupStatus(otherGroup(), t('app.estado.conflito'), 'error');
  }

  // Sincronização com outros dispositivos: ao ganhar foco e a cada 20 s com a app visível
  async function checkRemoteChange() {
    if (!state.path || state.saving || state.conflict || isPending(state.path)) return;
    const p = state.path;
    let doc;
    try {
      doc = await api('GET', docUrl(p));
    } catch (e) {
      if (e.status === 404 && state.path === p && !state.dirty) {
        toast(t('app.docs.apagadoNoutro'));
        const i = dropTabs((x) => x === p);
        await loadList().catch(() => {});
        await openNeighbor(i, state.docs[0]?.path);
      }
      return;
    }
    if (state.path !== p) return;
    const enc = CIF.isEncrypted(doc.content);
    if (enc !== state.cifrada) { cipherChanged(p, enc ? t('app.cifradas.cifradaFora') : t('app.cifradas.decifradaFora')); return; }
    if (doc.updated === state.updated) return;
    let remote = doc.content.replace(/\r\n?/g, '\n');
    if (enc) {
      // bloqueada: não há nada à vista para atualizar; aberta: lê-se com a chave deste separador (se ainda servir)
      if (state.locked) { state.updated = doc.updated; return; }
      try { remote = await CIF.decryptWith(vault.get(p), doc.content, { path: p }); } catch (e) { cipherChanged(p, e.code === 'caminho' ? e.message : t('app.cifradas.fraseMudadaFora')); return; }
      if (state.path !== p || state.locked) return;
      if (v1Refused(p, doc.content)) { cipherChanged(p, V1_REFUSED); return; }
      const notice = cipherNoticeFor(p, doc.content);
      if (notice) { state.cipherNotice = notice; syncCipherUi(); }
    }
    if (remote === editor.getValue()) { state.updated = doc.updated; state.lastSaved = remote; return; }
    if (state.dirty) { showConflict(true); return; }
    state.updated = doc.updated;
    editor.replaceAll(remote);
    state.lastSaved = editor.getValue();
    render();
    updateStats();
    setStatus(t('app.estado.atualizadoHa', { quando: ago(doc.updated) }));
    toast(t('app.docs.atualizadoNoutro'));
  }

  let syncing = false;
  async function syncNow() {
    if (syncing || leaving || document.visibilityState !== 'visible') return;
    syncing = true;
    try {
      if (!els.body.classList.contains('offline')) await syncOutbox();
      await loadList().catch(() => {});
      await checkRemoteChange();
      refreshTasksIfShown();
      prefetchOffline();
    } finally {
      syncing = false;
    }
  }

  /* ---------- Notas cifradas ---------- */

  // Uma nota cifrada (o formato está em js/cifra.js) só existe em texto simples na memória deste separador do
  // browser. O servidor, o histórico, o lixo, os backups, a cópia offline e os rascunhos só veem o ficheiro cifrado.
  // A frase-passe não é guardada nem enviada: dela fica só a chave derivada, em `vault`, até a nota bloquear —
  // ao fechar o separador dela (ou o do browser), ao mudar de espaço, ao terminar a sessão, com «Bloquear agora»
  // ou ao fim de uns minutos sem atividade. Bloquear tira o texto do editor, da pré-visualização e do anular/refazer.
  const LOCK_KEY = 'markton:cifra-bloqueio';
  const LOCK_MINUTES = [1, 5, 15, 30, 60];
  const lockMinutes = () => { const n = Number(pref.get(LOCK_KEY, '5')); return LOCK_MINUTES.includes(n) ? n : 5; };

  // Contra a reposição de uma versão antiga: cada gravação de uma nota cifrada leva um contador que sobe (no
  // ficheiro, autenticado com a chave). Este dispositivo guarda, por nota, o maior que já viu (ao abrir e ao gravar),
  // e avisa quando abre uma versão com um contador menor. Fica no localStorage (só os caminhos e os números, nada
  // do texto) e não sai ao terminar a sessão: é o que dá pela reposição. Num dispositivo novo, ou com o
  // armazenamento do browser limpo, não há com que comparar (ver SECURITY.md).
  const SEEN_KEY = 'markton:cifra-contadores';
  const seenMap = () => { const m = store.get(SEEN_KEY); return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; };
  const seenKey = (p) => { try { return CIF.notePath(p); } catch { return null; } };
  function seenCounter(p) {
    const k = seenKey(p);
    const n = k ? Number(seenMap()[k]) : 0;
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  }
  function noteCounter(p, n) {
    const k = seenKey(p);
    if (!k || !Number.isSafeInteger(n) || n < 1) return;
    const m = seenMap();
    if (Number(m[k]) >= n) return;
    m[k] = n;
    store.set(SEEN_KEY, m);
  }
  // O primeiro contador de uma nota acabada de cifrar (ou de duplicar): os segundos do relógio, se forem mais do que o
  // que se viu nesse caminho. Assim fica acima de uma nota que lá tenha existido antes (apagada ou decifrada), também
  // nos outros dispositivos, que não a tomam por uma versão antiga. As gravações seguintes somam 1.
  const firstCounter = (p) => Math.max(seenCounter(p) + 1, Math.floor(Date.now() / 1000));
  // O contador da próxima gravação: o seguinte ao maior que se viu. Numa nota que este dispositivo nunca viu na
  // versão 2 (uma da versão 1 a passar à 2), começa como uma nota acabada de cifrar
  const nextCounter = (p) => (seenCounter(p) ? seenCounter(p) + 1 : firstCounter(p));
  // Esquecer o contador de uma nota: só quando a pessoa a decifra aqui, ou confirma que foi ela que a decifrou
  function forgetCounter(p) {
    const k = seenKey(p);
    const m = seenMap();
    if (!k || !Object.hasOwn(m, k)) return;
    delete m[k];
    store.set(SEEN_KEY, m);
  }
  // Depois de um 409 com «contador»: lê a versão que o servidor tem, decifra-a com a chave deste separador (se não
  // abrir, não se regista nada) e regista o contador dela, agora autenticado. true se valer a pena gravar de novo
  // (o contador autenticado é mesmo igual ou maior do que o que se tentou)
  const counterTries = new Map();
  async function recheckCounter(p, tried) {
    const k = vault.get(p);
    if (!k) return false;
    try {
      const doc = await api('GET', docUrl(p));
      if (!CIF.isEncrypted(doc.content)) return false;
      await CIF.decryptWith(k, doc.content, { path: p });
      const h = CIF.info(doc.content);
      if (h.version < 2) return false;
      noteCounter(p, h.counter);
      return h.counter >= tried;
    } catch { return false; }
  }
  // Um ficheiro da versão 1 não diz de que nota é nem que versão é. Numa nota que este dispositivo já viu na versão 2
  // é recusado: só se mostra com «Abrir mesmo assim» (que fica a valer neste separador, para essa nota). Enquanto
  // isso, a chave fica à parte (v1Held), e não no vault: a nota está bloqueada
  const V1_REFUSED = t('app.cifradas.v1Recusada');
  const v1Allowed = new Set();
  let v1Held = null;
  const v1Refused = (p, file) => { try { return CIF.info(file).version < 2 && seenCounter(p) > 0 && !v1Allowed.has(p); } catch { return false; } };
  // (Notas que mudam de sítio: o contador visto no caminho novo é o do ficheiro que a própria app cifrou para lá, em
  // withCipherMoves; o do caminho antigo fica. Nada se regista só porque o servidor diz que uma nota mudou de sítio.)
  // O aviso a mostrar por cima de uma nota cifrada que se acabou de decifrar (e fica registado o contador dela)
  function cipherNoticeFor(p, file) {
    let h;
    try { h = CIF.info(file); } catch { return null; }
    const seen = seenCounter(p);
    // (a versão 1 não diz de que nota é nem que versão é: o aviso é sempre forte. Se este dispositivo já viu a nota
    // na versão 2, só chega aqui com «Abrir mesmo assim»)
    if (h.version < 2) return { kind: 'v1', seen };
    noteCounter(p, h.counter);
    return h.counter < seen ? { kind: 'antiga', counter: h.counter, seen } : null;
  }
  function renderCipherNotice() {
    const cur = state.path ? state.cipherNotice : null;
    const n = cur && (cur.kind === 'texto' ? !state.cifrada : state.cifrada && !state.locked) ? cur : null;
    noticeEls.box.hidden = !n;
    if (!n) return;
    noticeEls.box.classList.toggle('lembrete', n.kind === 'migrada');
    const [text, btn] = {
      v1: [(n.seen ? t('app.cifradas.avisoV1Visto', { visto: String(n.seen) }) : t('app.cifradas.avisoV1')) + ' ' + t('app.cifradas.avisoV1Texto'), t('app.cifradas.atualizarAgora')],
      antiga: [t('app.cifradas.avisoAntiga', { versao: String(n.counter), visto: String(n.seen) }), t('app.cifradas.entendido')],
      migrada: [t('app.cifradas.avisoMigrada'), t('app.cifradas.entendido')],
      texto: [t('app.cifradas.avisoTexto'), t('app.cifradas.fuiEu')]
    }[n.kind] || ['', t('app.cifradas.entendido')];
    noticeEls.text.textContent = text;
    noticeEls.btn.textContent = btn;
    noticeEls.btn.hidden = false;
  }
  // (os botões dos dois painéis: o clique deu antes o foco ao painel do botão)
  for (const g of groups) g.notice.btn.addEventListener('click', async () => {
    const n = state.cipherNotice;
    if (!n || !state.path) return;
    if (n.kind === 'texto') {
      if (state.cifrada) return;
      forgetCounter(state.path);
    } else {
      if (!state.cifrada || state.locked) return;
      if (n.kind === 'v1') {
        // grava já, na versão 2 (o texto fica igual); ao gravar, fica o lembrete de mudar a frase-passe
        state.dirty = true;
        await saveNow();
        return;
      }
    }
    state.cipherNotice = null;
    const t = tabOf(state.path);
    if (t) t.cipherNotice = null;
    renderCipherNotice();
  });

  function isCifrada(p) {
    if (!p) return false;
    if (p === state.path && state.cifrada) return true;
    const t = tabOf(p);
    if (t && t.cifrada) return true;
    const d = state.docs.find((x) => x.path === p);
    return Boolean(d && d.cifrada);
  }
  // O que pode ir para um rascunho local (ver store.set): de uma nota cifrada, só o ficheiro cifrado
  function draftAllowed(p, v) {
    if (v && v.cifrada) return typeof v.content === 'string' && CIF.isEncrypted(v.content);
    return !isCifrada(p);
  }
  function pruneVault() {
    for (const p of [...vault.keys()]) if (p !== movingPath && !tabOf(p)) vault.delete(p);
  }
  // A lista diz que notas estão cifradas. Um separador de fundo que ficou para trás (a nota foi cifrada ou decifrada
  // noutro sítio) larga o que tinha e volta a ser lido quando se mudar para ele; o da nota à vista confirma no servidor
  function syncCipherFlags() {
    let changed = false;
    const og = isSplit() ? otherGroup() : null;
    for (const t of [...state.tabs, ...otherTabs()]) {
      const d = state.docs.find((x) => x.path === t.path);
      if (!d || d.pending) continue;
      const enc = Boolean(d.cifrada);
      if (t.path === state.path) { if (enc !== state.cifrada && !state.saving) checkRemoteChange(); continue; }
      if (enc === Boolean(t.cifrada)) continue;
      vault.delete(t.path);
      Object.assign(t, { cifrada: enc, locked: enc, snap: null });
      // a nota à vista no outro painel: o texto sai já de lá, e ela é lida de novo quando ele ganhar o foco
      if (og && og.saved.path === t.path) blankGroup(og);
      changed = true;
    }
    if (changed) { renderTabs(); if (og) withGroup(og, renderTabs); }
  }

  // O que se vê de uma nota cifrada: o ⋯ (cifrar / bloquear, mudar a frase-passe e decifrar) e o pedido da frase-passe
  function syncCipherUi() {
    if (!state.path) { state.cifrada = false; state.locked = false; }
    // a correção ortográfica e a autocorreção do editor só existem nas notas normais (ao cifrar, ao abrir e ao fechar)
    editor.setPrivate(state.cifrada);
    els.body.classList.toggle('note-cifrada', state.cifrada);
    els.body.classList.toggle('note-locked', state.locked);
    G.root.classList.toggle('note-locked', state.locked);
    lockEls.pane.hidden = !state.locked;
    tapHint.update();
    if (!state.locked) { lockEls.input.value = ''; lockEls.error.hidden = true; }
    if (!state.cifrada && state.cipherNotice && state.cipherNotice.kind !== 'texto') state.cipherNotice = null;
    if (state.cifrada && state.cipherNotice && state.cipherNotice.kind === 'texto') state.cipherNotice = null;
    if (!state.locked || !v1Held || v1Held.path !== state.path) lockEls.force.hidden = true;
    renderCipherNotice();
  }
  // O «utilizador» que um gestor de passwords vê ao lado da frase-passe de uma nota: o nome dela. Sem isto, o
  // browser oferecia-se para guardar a frase-passe como a password da conta da app (e trocava uma pela outra).
  // (não muda com a língua: o gestor de passwords guardou a frase-passe com este nome)
  const cipherAccount = (p) => 'Nota: ' + p; // i18n: fixo
  function showLock(message = '') {
    syncCipherUi();
    lockEls.user.value = state.path ? cipherAccount(state.path) : '';
    lockEls.input.value = '';
    lockEls.error.textContent = message;
    lockEls.error.hidden = !message;
    lockEls.force.hidden = !(v1Held && v1Held.path === state.path && message === V1_REFUSED);
    // (num ecrã de toque, o foco abria logo o teclado por cima do pedido)
    if (!coarse.matches && !quietSwap && !document.querySelector('dialog[open]')) lockEls.input.focus({ preventScroll: true });
  }

  // Rascunho de uma nota cifrada: o ficheiro cifrado (nunca o texto), escrito pouco depois de cada alteração e
  // antes de cada gravação. É o que se recupera se a gravação falhar ou se o separador for fechado por gravar
  let cipherDraftTimer = 0;
  function scheduleCipherDraft() {
    clearTimeout(cipherDraftTimer);
    cipherDraftTimer = setTimeout(cipherDraft, 400);
  }
  async function cipherDraft() {
    clearTimeout(cipherDraftTimer);
    const p = state.path;
    const k = p && vault.get(p);
    if (!k || !state.cifrada || state.locked || !state.dirty) return;
    const content = editor.getValue();
    const base = state.updated;
    try {
      const file = await CIF.encryptWith(k, content, { path: p, counter: nextCounter(p) });
      // só fica se a nota ainda for esta e ainda estiver por gravar com este texto
      if (state.path === p && state.cifrada && !state.locked && state.dirty && editor.getValue() === content) store.set(DRAFT_PREFIX + p, { content: file, base, cifrada: true });
    } catch { /* fica o rascunho anterior */ }
  }

  // Bloqueia a nota à vista: o texto sai do editor (e com ele o anular/refazer), da pré-visualização e do índice
  function lockActive(message = '') {
    clearTimeout(state.saveTimer);
    clearTimeout(state.retryTimer);
    clearTimeout(cipherDraftTimer);
    Object.assign(state, { locked: true, dirty: false, lastSaved: '', keepVersion: false, cipherNotice: null });
    v1Held = null;
    showConflict(false);
    editor.setDoc('');
    editor.setEditable(false);
    const tb = tabOf(state.path);
    if (tb) Object.assign(tb, { snap: null, locked: true, lastSaved: '', dirty: false, conflict: false, previewTop: 0, cipherNotice: null });
    closePanel(); // o histórico de versões mostra texto da nota
    closePopover();
    slashHide();
    toggleMenu(false);
    setStatus(t('app.cifradas.estadoBloqueada'));
    showLock(message);
    render();
    updateStats();
  }
  // Esquece todas as chaves, já: o que estiver aberto fica bloqueado
  function wipeKeys(message = '') {
    v1Held = null;
    if (!vault.size && !(state.cifrada && !state.locked)) return;
    vault.clear();
    for (const t of [...state.tabs, ...otherTabs()]) if (t.cifrada && t.path !== state.path) Object.assign(t, { snap: null, locked: true, lastSaved: '', dirty: false });
    // (a do outro painel também sai já da vista)
    if (isSplit() && isCifrada(otherGroup().saved.path)) blankGroup(otherGroup());
    // (uma frase-passe a meio de ser escrita num diálogo também não fica)
    if (!cifraEls.ok.disabled) cifraEls.body.querySelectorAll('input').forEach((i) => { i.value = ''; });
    if (state.path && state.cifrada && !state.locked) lockActive(message);
    renderTabs();
  }
  // Bloqueia todas as notas cifradas abertas. O que estiver por gravar grava-se primeiro (cifrado); se não der
  // (sem ligação, conflito), fica o rascunho cifrado, que se recupera ao voltar a abrir a nota
  let lockingAll = null;
  function lockAll(message = '') {
    if (!vault.size) return Promise.resolve();
    if (lockingAll) return lockingAll;
    lockingAll = (async () => {
      try {
        if (state.path && state.cifrada && !state.locked && state.dirty) {
          await cipherDraft();
          if (!state.conflict) await Promise.race([flushSave(), new Promise((r) => setTimeout(r, 2500))]);
        }
      } catch { /* bloqueia na mesma */ }
      wipeKeys(message);
    })().finally(() => { lockingAll = null; });
    return lockingAll;
  }

  // Inatividade: sem teclas, toques, cliques nem scroll durante o tempo escolhido nas Definições, tudo bloqueia
  let lastActivity = Date.now();
  const touchActivity = () => { lastActivity = Date.now(); };
  for (const ev of ['keydown', 'pointerdown', 'wheel', 'touchstart', 'input']) window.addEventListener(ev, touchActivity, { capture: true, passive: true });
  function checkIdle() {
    if (Date.now() - lastActivity < lockMinutes() * 60000) return;
    // A chave de um ficheiro da versão 1 recusado (à espera de «Abrir mesmo assim») conta como uma chave aberta:
    // também se esquece ao fim do tempo, e «Abrir mesmo assim» volta a pedir a frase-passe
    if (v1Held) {
      v1Held = null;
      lockEls.force.hidden = true;
      if (state.path && state.cifrada && state.locked) showLock(t('app.cifradas.bloqueadaInatividade'));
    }
    if (vault.size) lockAll(t('app.cifradas.bloqueadaInatividade'));
  }
  setInterval(checkIdle, 5000);
  document.addEventListener('visibilitychange', checkIdle);
  window.addEventListener('focus', checkIdle);
  // Ao sair da página (fechar, recarregar, ir para outro sítio): se o browser a guardar para o «voltar atrás»,
  // volta bloqueada
  window.addEventListener('pagehide', () => wipeKeys());

  // A nota mudou de estado noutro sítio (foi cifrada, decifrada ou mudou de frase-passe): o que este separador
  // tinha dela já não serve. Larga-se (chave, rascunho, texto) e volta-se a ler do servidor
  async function cipherChanged(p, message = '') {
    vault.delete(p);
    store.del(DRAFT_PREFIX + p);
    embedCache.delete(p);
    const t = tabOf(p);
    if (p !== state.path) {
      if (t) Object.assign(t, { snap: null, dirty: false, conflict: false });
      loadList().catch(() => {});
      return;
    }
    clearTimeout(state.saveTimer);
    clearTimeout(state.retryTimer);
    clearTimeout(cipherDraftTimer);
    state.dirty = false;
    showConflict(false);
    if (message) toast(message);
    await openDoc(p, { reload: true, replace: true, quiet: true });
    loadList().catch(() => {});
  }

  // A cópia offline (cache do service worker) passa a ter o que o servidor tem agora
  async function refreshOfflineCopy(p) {
    try { const c = await offlineCache(); if (c) await c.delete(docUrl(p)); } catch { /* sem cache */ }
    try { await api('GET', docUrl(p)); } catch { /* fica sem cópia até à próxima leitura */ }
  }
  // Depois de cifrar ou decifrar: a lista, os separadores, as vistas, as Tarefas e a cópia offline acompanham
  async function afterCipherChange(p, updated) {
    syncCipherUi();
    embedCache.delete(p);
    touchListEntry(p, updated);
    renderTabs();
    dropTasksOf((x) => x === p);
    // (os resultados de uma pesquisa feita antes podiam ainda ter um excerto desta nota)
    state.searchResults = null;
    if (els.search.value.trim()) onSearchInput();
    await refreshOfflineCopy(p);
    loadList().catch(() => {});
    if (state.path === p) { loadBacklinks(); updateStats(); }
  }

  // «Abrir mesmo assim»: o ficheiro da versão 1 que foi recusado abre (só neste separador, e com o aviso forte)
  for (const g of groups) g.lock.force.addEventListener('click', async () => {
    const held = v1Held;
    const p = state.path;
    if (!held || held.path !== p || !state.locked) return;
    v1Held = null;
    v1Allowed.add(p);
    vault.set(p, held.key);
    touchActivity();
    await openDoc(p, { reload: true, replace: true });
  });
  // Desbloquear: a frase-passe dá a chave, que fica só na memória deste separador
  let unlocking = false;
  for (const g of groups) g.lock.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const p = state.path;
    const pass = lockEls.input.value;
    if (!p || !state.locked || !pass || unlocking) return;
    unlocking = true;
    lockEls.btn.disabled = true;
    lockEls.error.hidden = true;
    try {
      const doc = await api('GET', docUrl(p));
      if (CIF.isEncrypted(doc.content)) {
        const { key } = await CIF.decrypt(doc.content, pass, { path: p });
        if (state.path !== p) return;
        vault.set(p, key);
      }
      lockEls.input.value = '';
      touchActivity();
      await openDoc(p, { reload: true, replace: true });
      if (state.path === p && !state.locked && !coarse.matches) editor.focus();
    } catch (err) {
      if (state.path !== p) return;
      lockEls.error.textContent = err.message;
      lockEls.error.hidden = false;
      lockEls.input.select();
    } finally {
      unlocking = false;
      lockEls.btn.disabled = false;
    }
  });

  // O diálogo de cifrar, decifrar, duplicar e mudar a frase-passe. `run(valores)` faz o trabalho: se falhar, o erro
  // fica à vista e o diálogo aberto. Devolve true se correu até ao fim, false se foi cancelado.
  // `note`: a nota (para os gestores de passwords: ver cipherAccount). Cada campo: { id, label, nova, forca }:
  // `nova` é uma frase-passe a criar (autocomplete="new-password"; senão é a atual, "current-password") e `forca`
  // mostra por baixo o aviso de força enquanto se escreve.
  function cipherDialog({ title, intro = [], fields, ok, run, note = '' }) {
    return new Promise((resolve) => {
      const inputs = fields.map((f) => el('input', {
        type: 'password', id: 'cifra-' + f.id, name: f.nova ? 'new-password' : 'password', required: true,
        autocomplete: f.nova ? 'new-password' : 'current-password', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false'
      }));
      const account = el('input', { type: 'text', id: 'cifra-conta', name: 'username', autocomplete: 'username', value: cipherAccount(note), readonly: true, hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
      const rows = fields.map((f, i) => {
        const row = el('div', { class: 'field' }, el('label', { for: 'cifra-' + f.id, text: f.label }), inputs[i]);
        if (!f.forca) return row;
        const hint = el('p', { class: 'cifra-strength', id: 'cifra-' + f.id + '-forca', 'aria-live': 'polite' });
        const show = () => { const s = CIF.strength(inputs[i].value); hint.dataset.level = s.level; hint.textContent = s.text; };
        inputs[i].setAttribute('aria-describedby', hint.id);
        inputs[i].addEventListener('input', show);
        show();
        row.append(hint);
        return row;
      });
      cifraEls.title.textContent = title;
      cifraEls.body.replaceChildren(account, ...intro, ...rows);
      cifraEls.ok.textContent = ok;
      cifraEls.error.hidden = true;
      let busy = false;
      const done = (v) => {
        cifraEls.form.removeEventListener('submit', onSubmit);
        cifraEls.cancel.removeEventListener('click', onCancel);
        cifraEls.dialog.removeEventListener('cancel', onEsc);
        cifraEls.dialog.removeEventListener('close', onClose);
        for (const i of inputs) i.value = '';
        cifraEls.body.replaceChildren();
        if (cifraEls.dialog.open) cifraEls.dialog.close();
        resolve(v);
      };
      async function onSubmit(e) {
        e.preventDefault();
        if (busy) return;
        busy = true;
        cifraEls.ok.disabled = true;
        cifraEls.cancel.disabled = true;
        cifraEls.error.hidden = true;
        cifraEls.ok.textContent = t('app.cifradas.umMomento');
        let finished = false;
        try {
          await run(Object.fromEntries(fields.map((f, i) => [f.id, inputs[i].value])));
          finished = true;
        } catch (err) {
          cifraEls.error.textContent = err.message;
          cifraEls.error.hidden = false;
        } finally {
          busy = false;
          cifraEls.ok.disabled = false;
          cifraEls.cancel.disabled = false;
          cifraEls.ok.textContent = ok;
        }
        if (finished) done(true); else inputs[0].select();
      }
      function onCancel() { if (!busy) done(false); }
      function onEsc(e) { if (busy) e.preventDefault(); }
      // (o evento close chega depois de fechar: o de um diálogo anterior pode chegar com este já aberto, e não o fecha)
      function onClose() { if (!cifraEls.dialog.open) done(false); }
      cifraEls.form.addEventListener('submit', onSubmit);
      cifraEls.cancel.addEventListener('click', onCancel);
      cifraEls.dialog.addEventListener('cancel', onEsc);
      cifraEls.dialog.addEventListener('close', onClose);
      cifraEls.dialog.showModal();
      inputs[0].focus();
    });
  }

  const hasMedia = (text) => /\/media\/[A-Za-z0-9._-]+/.test(text);
  const MEDIA_REFUSED = t('app.cifradas.semAnexos');
  // Só com ligação: o servidor tem de confirmar a troca, para a nota nunca ficar a meio (texto simples num sítio
  // e cifrada noutro)
  function cipherReady(p) {
    if (!CIF.available()) { toast(t('app.cifradas.precisaHttps'), 'error'); return false; }
    if (els.body.classList.contains('offline') || isPending(p)) { toast(t('app.cifradas.soComLigacao'), 'error'); return false; }
    return true;
  }

  // Notas cifradas que mudam de sítio: mudar o nome ou mover a nota, mudar o nome ou mover a pasta onde está, ou
  // restaurá-la do lixo noutro sítio. O ficheiro cifrado está ligado ao caminho da nota (só abre lá), e o servidor
  // não o pode cifrar de novo: responde 409 com as notas que têm de ser cifradas para o caminho novo (`cifradas`:
  // [{ de, para, content, updated }]). A app decifra-as aqui, com a chave que tiver em memória (notas abertas) ou
  // com a frase-passe (pedida uma vez e experimentada em todas; as que não abrirem pedem a sua), cifra-as para o
  // caminho novo, com o contador seguinte, e repete o pedido com elas. Cancelar não muda nada: o servidor só muda
  // de sítio com todas (tudo ou nada). `send(cifradas, dados do 409)` faz o pedido.
  // A lista vem do servidor, e um servidor malicioso podia pedir para cifrar o texto de uma nota B para o caminho de
  // outra nota A (a troca que o formato 2 impede). Por isso a app não a aceita como vem: `plan` é o que se pediu, e
  // checkCipherMoves calcula daí o par (de → para) esperado de cada nota e recusa tudo o que não bater certo.
  async function withCipherMoves(title, send, plan) {
    let cifradas;
    let data = null;
    const counters = {};
    for (let round = 0; round < 3; round++) {
      let res;
      try { res = await send(cifradas, data); } catch (e) {
        const list = e.status === 409 && e.data && Array.isArray(e.data.cifradas) ? e.data.cifradas : null;
        if (!list || !list.length) throw e;
        data = e.data;
        const items = checkCipherMoves(list, plan, data);
        const files = await reencryptFor(items, title);
        if (!files) throw Object.assign(new Error(t('app.cifradas.canceladoNadaMudou')), { cancelled: true });
        for (const [to, x] of Object.entries(files)) counters[to] = x.counter;
        cifradas = { ...cifradas, ...Object.fromEntries(Object.entries(files).map(([to, x]) => [to, { content: x.content, baseUpdated: x.baseUpdated }])) };
        continue;
      }
      // (os contadores destes ficheiros são os que a própria app escolheu ao cifrá-los: o servidor não os dita)
      for (const [to, n] of Object.entries(counters)) noteCounter(to, n);
      return res;
    }
    throw new Error(t('app.cifradas.mudaramEntretanto'));
  }
  // As notas que o servidor diz que têm de ser cifradas de novo, conferidas com o que se pediu. `plan`:
  //   { kind: 'doc', from, to } (mudar o nome ou mover uma nota)
  //   { kind: 'folder', from, to } (mudar o nome ou mover uma pasta)
  //   { kind: 'restore', item: 'doc' | 'folder', origin, target } (restaurar do lixo: `origin` é o caminho que o item
  //   tinha, e `target` o caminho pedido; com o nome ocupado, o servidor indica `destino` = "target (restaurado[ n])")
  //   { kind: 'map', moves: [[de, para], …] } (unir dois espaços: o plano que a própria app calculou e mostrou)
  // Cada nota tem de ser a esperada (de, e para = o caminho novo dela), sem repetidos, e o ficheiro tem de dizer que é
  // dessa nota (ao decifrar, o caminho autentica-o). Não se aceita uma versão mais antiga do que a que este
  // dispositivo já viu, nem uma nota no formato antigo (versão 1, que não diz de que nota é).
  function checkCipherMoves(list, plan, data) {
    const refuse = (why) => { throw Object.assign(new Error(t('app.cifradas.recusado', { motivo: why })), { refused: true }); };
    const norm = (p) => { try { return CIF.notePath(p); } catch { return null; } };
    const under = (p, dir) => p.startsWith(dir + '/') && p.length > dir.length + 1;
    if (!plan || list.length > 5000) refuse(t('app.cifradas.motivoInesperado'));
    if (plan.kind === 'doc' && !isCifrada(plan.from)) refuse(t('app.cifradas.motivoNaoCifrada', { nota: plan.from }));
    let destino = null;
    if (plan.kind === 'restore') {
      destino = typeof data.destino === 'string' ? norm(data.destino) : null;
      const target = norm(plan.target);
      const ok = destino && target && (destino === target || (destino.startsWith(target + ' (restaurado') && /^ \(restaurado( [1-9][0-9]?)?\)$/.test(destino.slice(target.length))));
      if (!ok) refuse(t('app.cifradas.motivoDestino'));
      // (o destino tem de estar livre: o servidor não pode levar a app a cifrar o texto desta nota por cima de outra
      // que já lá está, como uma «X (restaurado)» de um restauro anterior)
      if (plan.item === 'folder' ? state.allFolders.some((f) => norm(f) === destino) : state.allDocs.some((d) => norm(d.path) === destino)) refuse(t('app.cifradas.motivoJaExiste', { nota: destino }));
    }
    const taken = plan.kind === 'restore' ? new Set(state.allDocs.map((d) => norm(d.path))) : null;
    // (unir espaços: cada nota tem de ir para onde o plano da app diz, e nenhum destino pode ser uma nota que já existe)
    const mapped = plan.kind === 'map' ? new Map(plan.moves.map(([a, b]) => [norm(a), norm(b)])) : null;
    if (mapped) {
      const moving = new Set(mapped.keys());
      const exist = new Set(state.allDocs.map((d) => norm(d.path)).filter((p) => !moving.has(p)));
      const seenDe = new Set();
      const seenPara = new Set();
      return list.map((x) => {
        if (!x || typeof x.de !== 'string' || typeof x.para !== 'string' || typeof x.content !== 'string') refuse(t('app.cifradas.motivoPedido'));
        const de = norm(x.de);
        const para = norm(x.para);
        if (!de || !para) refuse(t('app.cifradas.motivoCaminho'));
        const expected = mapped.get(de);
        if (!expected) refuse(t('app.cifradas.motivoForaDaMudanca', { nota: de }));
        if (para !== expected) refuse(t('app.cifradas.motivoOutroDestino', { nota: de, para, esperado: expected }));
        if (exist.has(para)) refuse(t('app.cifradas.motivoJaExiste', { nota: para }));
        if (seenDe.has(de) || seenPara.has(para)) refuse(t('app.cifradas.motivoRepetidas'));
        seenDe.add(de);
        seenPara.add(para);
        return checkCipherFile(x, de, para, refuse);
      });
    }
    const single = plan.kind === 'doc' || (plan.kind === 'restore' && plan.item === 'doc');
    if (single && list.length !== 1) refuse(t('app.cifradas.motivoMaisDeUma'));
    const from = norm(plan.kind === 'restore' ? plan.origin : plan.from);
    const to = plan.kind === 'restore' ? destino : norm(plan.to);
    if (!from || !to) refuse(t('app.cifradas.motivoCaminho'));
    const paras = new Set();
    const des = new Set();
    return list.map((x) => {
      if (!x || typeof x.de !== 'string' || typeof x.para !== 'string' || typeof x.content !== 'string') refuse(t('app.cifradas.motivoPedido'));
      const de = norm(x.de);
      const para = norm(x.para);
      if (!de || !para) refuse(t('app.cifradas.motivoCaminho'));
      const expected = single ? (de === from ? to : null) : (under(de, from) ? to + de.slice(from.length) : null);
      if (!expected) refuse(t('app.cifradas.motivoForaDaMudanca', { nota: de }));
      if (para !== expected) refuse(t('app.cifradas.motivoOutroDestino', { nota: de, para, esperado: expected }));
      if (taken && taken.has(para)) refuse(t('app.cifradas.motivoJaExiste', { nota: para }));
      if (paras.has(para) || des.has(de)) refuse(t('app.cifradas.motivoRepetidas'));
      paras.add(para);
      des.add(de);
      return checkCipherFile(x, de, para, refuse);
    });
  }
  // O ficheiro cifrado tem de ser da versão 2, dizer que é da nota `de`, e não ser mais antigo do que o que já se viu
  function checkCipherFile(x, de, para, refuse) {
    let h;
    try { h = CIF.info(x.content); } catch { refuse(t('app.cifradas.motivoFicheiroNaoCifrado', { nota: de })); }
    if (h.version < 2) throw new Error(t('app.cifradas.aindaV1', { nota: de }));
    if (!CIF.samePath(h.path, de)) refuse(t('app.cifradas.motivoFicheiroDeOutra', { nota: de, outra: h.path }));
    const seen = seenCounter(de);
    if (h.counter < seen) throw new Error(t('app.cifradas.versaoMaisAntiga', { nota: de, versao: String(h.counter), visto: String(seen) }));
    return { de, para, content: x.content, updated: x.updated };
  }
  // Restaurar do lixo: se o nome estiver ocupado, volta com outro nome, e as notas cifradas são cifradas de novo
  // para lá (o destino é o que o servidor indicou no 409, conferido com o que se pediu). `item`: o que está no lixo,
  // { kind, path } (o caminho que tinha).
  const restoreTrash = (body, item) => withCipherMoves(t('app.cifradas.restaurarDoLixo'),
    (cifradas, data) => api('POST', '/api/lixo/restaurar', cifradas ? { ...body, path: data.destino, cifradas } : body),
    { kind: 'restore', item: item.kind, origin: item.path, target: body.path || item.path });

  // Decifra as notas da lista e cifra-as para o caminho novo. { "caminho novo": { content, baseUpdated } }, ou null
  // se a pessoa cancelar
  async function reencryptFor(list, title) {
    if (!CIF.available()) throw new Error(t('app.cifradas.precisaHttps'));
    const items = list.map((x) => ({ ...x, key: null, text: null }));
    try {
      // 1. as que estão abertas neste separador: a chave já está em memória
      for (const it of items) {
        const k = vault.get(it.de);
        if (!k) continue;
        try { it.text = await CIF.decryptWith(k, it.content, { path: it.de }); it.key = k; } catch (e) { if (e.code === 'caminho') throw e; }
      }
      // 2. as outras: uma frase-passe, experimentada em todas
      const left = items.filter((it) => !it.key);
      const many = left.length > 1;
      // (com mais de uma nota, a lista do que vai para onde, para se ver antes de dar a frase-passe)
      const moves = items.length > 1 ? [el('ul', { class: 'cifra-list cifra-moves' }, ...items.map((it) => el('li', { text: `${it.de.replace(/\//g, ' / ')} → ${it.para.replace(/\//g, ' / ')}` })))] : [];
      const why = el('p', { text: (many ? t('app.cifradas.variasAMudar', { n: left.length }) : t('app.cifradas.estaCifrada')) + ' ' + t('app.cifradas.porqueCifrarDeNovo') });
      const tryAll = async (frase, group) => {
        let opened = 0;
        for (const it of group) {
          if (it.key) continue;
          try { Object.assign(it, await CIF.decrypt(it.content, frase, { path: it.de })); opened++; } catch (e) { if (e.code !== 'frase') throw e; }
        }
        return opened;
      };
      if (left.length) {
        const ok = await cipherDialog({
          title, ok: t('app.cifradas.continuar'), note: many ? '' : left[0].de,
          intro: [why, ...moves, ...(many ? [el('p', { text: t('app.cifradas.experimentaEmTodas') })] : [])],
          fields: [{ id: 'frase', label: many ? t('app.cifradas.frasePasse') : t('app.cifradas.frasePasseDaNota') }],
          run: async ({ frase }) => {
            if (!(await tryAll(frase, left))) throw new Error(many ? t('app.cifradas.naoAbreNenhuma') : t('app.cifradas.fraseErrada'));
          }
        });
        if (!ok) return null;
      }
      // 3. as que não abriram com essa: cada uma pede a sua
      for (const it of items.filter((x) => !x.key)) {
        const ok = await cipherDialog({
          title: t('app.cifradas.frasePasseDe', { nome: nameOf(it.de) }), ok: t('app.cifradas.continuar'), note: it.de,
          intro: [el('p', { text: t('app.cifradas.outraFrase', { nota: it.de.replace(/\//g, ' / ') }) })],
          fields: [{ id: 'frase', label: t('app.cifradas.frasePasseDaNota') }],
          run: async ({ frase }) => { if (!(await tryAll(frase, [it]))) throw new Error(t('app.cifradas.fraseErrada')); }
        });
        if (!ok) return null;
      }
      // 4. cifrar de novo, com a mesma chave, para o caminho novo e com o contador seguinte (acima do que se viu na
      //    nota e no caminho novo: uma nota que lá tenha estado não faz esta parecer uma versão antiga)
      const out = {};
      for (const it of items) {
        const counter = Math.max(seenCounter(it.de), seenCounter(it.para), CIF.info(it.content).counter) + 1;
        out[it.para] = { content: await CIF.encryptWith(it.key, it.text, { path: it.para, counter }), baseUpdated: it.updated, counter };
      }
      touchActivity();
      return out;
    } finally {
      for (const it of items) { it.text = null; it.key = null; }
    }
  }

  // Cifrar nota: pede a frase-passe duas vezes, cifra aqui no browser e troca o ficheiro no servidor
  async function encryptNote() {
    const p = state.path;
    if (!p || state.cifrada || !cipherReady(p)) return;
    await flushSave();
    if (state.path !== p) return;
    if (state.dirty || state.conflict) { toast(t('app.cifradas.porGravarAntesCifrar'), 'error'); return; }
    if (isTemplate(p) || p === dailyChoice()) { toast(t('app.cifradas.modeloNaoCifra'), 'error'); return; }
    if (hasMedia(editor.getValue())) { toast(t('app.cifradas.temAnexos'), 'error'); return; }
    const done = await cipherDialog({
      title: t('app.cifradas.cifrarNome', { nome: nameOf(p) }),
      ok: t('app.cifradas.cifrarNota'),
      intro: [
        el('p', { class: 'cifra-warn' }, el('strong', { text: t('app.cifradas.semRecuperacao') + ' ' }), t('app.cifradas.semRecuperacaoCifrar')),
        el('ul', { class: 'cifra-list' },
          el('li', { text: t('app.cifradas.cifrarPonto1') }),
          el('li', { text: t('app.cifradas.cifrarPonto2') }),
          el('li', { text: t('app.cifradas.cifrarPonto3') }),
          el('li', { text: t('app.cifradas.cifrarPonto4') }))
      ],
      note: p,
      fields: [{ id: 'frase', label: t('app.cifradas.frasePasseMinimo', { n: CIF.MIN_PASSPHRASE }), nova: true, forca: true }, { id: 'repetir', label: t('app.cifradas.repetirFrase'), nova: true }],
      run: async ({ frase, repetir }) => {
        CIF.checkPassphrase(frase);
        if (frase !== repetir) throw new Error(t('app.cifradas.frasesDiferentes'));
        if (state.path !== p || state.cifrada) throw new Error(t('app.cifradas.mudouFecha'));
        const content = editor.getValue();
        const base = state.updated;
        // (para o caminho desta nota; o contador começa acima de tudo o que possa ter havido neste caminho)
        const counter = firstCounter(p);
        const { file, key } = await CIF.encrypt(content, frase, { path: p, counter });
        if (state.path !== p || state.dirty || editor.getValue() !== content) throw new Error(t('app.cifradas.mudouTenta'));
        const res = await api('PUT', docUrl(p), { content: file, baseUpdated: base, cifra: 'cifrar' });
        noteCounter(p, counter);
        vault.set(p, key);
        store.del(DRAFT_PREFIX + p);
        Object.assign(state, { updated: res.updated, cifrada: true, locked: false, titleLinked: false, lastSaved: content, dirty: false });
        const tb = tabOf(p);
        if (tb) Object.assign(tb, { cifrada: true, locked: false, preview: false, titleLinked: false, updated: res.updated });
        const entry = state.docs.find((x) => x.path === p);
        if (entry) Object.assign(entry, { cifrada: true, tags: [], props: {} });
        touchActivity();
        await afterCipherChange(p, res.updated);
      }
    });
    if (done) toast(t('app.cifradas.cifradaAberta'));
  }

  // Decifrar nota e mudar a frase-passe: as duas pedem a frase-passe atual (mesmo com a nota aberta) e partem do
  // que o servidor tem agora
  async function cipherCurrent(p, pass) {
    const doc = await api('GET', docUrl(p));
    if (!CIF.isEncrypted(doc.content)) throw new Error(t('app.cifradas.jaNaoCifrada'));
    const { text } = await CIF.decrypt(doc.content, pass, { path: p });
    return { text, updated: doc.updated, counter: CIF.info(doc.content).counter };
  }
  async function cipherSettled(p) {
    if (!p || !state.cifrada || !cipherReady(p)) return false;
    if (!state.locked) await flushSave();
    if (state.path !== p) return false;
    if (state.dirty || state.conflict) { toast(t('app.cifradas.porGravarPrimeiro'), 'error'); return false; }
    return true;
  }
  async function decryptNote() {
    const p = state.path;
    if (!(await cipherSettled(p))) return;
    const done = await cipherDialog({
      title: t('app.cifradas.decifrarNome', { nome: nameOf(p) }),
      ok: t('app.cifradas.decifrarNota'),
      intro: [el('p', { text: t('app.cifradas.decifrarTexto') })],
      note: p,
      fields: [{ id: 'frase', label: t('app.cifradas.fraseAtual') }],
      run: async ({ frase }) => {
        const cur = await cipherCurrent(p, frase);
        await api('PUT', docUrl(p), { content: cur.text, baseUpdated: cur.updated, cifra: 'decifrar' });
        vault.delete(p);
        forgetCounter(p); // (decifrada aqui: não é motivo para avisar que chegou em texto simples)
        store.del(DRAFT_PREFIX + p);
        const entry = state.docs.find((x) => x.path === p);
        if (entry) entry.cifrada = false;
        const tb = tabOf(p);
        if (tb) Object.assign(tb, { cifrada: false, locked: false, snap: null });
        if (state.path === p) { state.dirty = false; await openDoc(p, { reload: true, replace: true }); }
        await afterCipherChange(p, state.path === p ? state.updated : Date.now());
      }
    });
    if (done) toast(t('app.cifradas.decifrada'));
  }
  async function changePassphrase() {
    const p = state.path;
    if (!(await cipherSettled(p))) return;
    const done = await cipherDialog({
      title: t('app.cifradas.mudarFraseDe', { nome: nameOf(p) }),
      ok: t('app.cifradas.mudarFrase'),
      intro: [
        el('p', { class: 'cifra-warn' }, el('strong', { text: t('app.cifradas.semRecuperacao') + ' ' }), t('app.cifradas.semRecuperacaoMudar')),
        el('p', { text: t('app.cifradas.historicoApagado') })
      ],
      note: p,
      fields: [
        { id: 'atual', label: t('app.cifradas.fraseAtual') },
        { id: 'frase', label: t('app.cifradas.fraseNovaMinimo', { n: CIF.MIN_PASSPHRASE }), nova: true, forca: true },
        { id: 'repetir', label: t('app.cifradas.repetirFraseNova'), nova: true }
      ],
      run: async ({ atual, frase, repetir }) => {
        CIF.checkPassphrase(frase);
        if (frase !== repetir) throw new Error(t('app.cifradas.frasesNovasDiferentes'));
        const cur = await cipherCurrent(p, atual);
        const counter = Math.max(seenCounter(p), cur.counter) + 1;
        const { file, key } = await CIF.encrypt(cur.text, frase, { path: p, counter });
        await api('PUT', docUrl(p), { content: file, baseUpdated: cur.updated, cifra: 'frase' });
        noteCounter(p, counter);
        store.del(DRAFT_PREFIX + p);
        // quem acabou de dar a frase-passe atual fica com a nota aberta, já com a chave nova
        if (tabOf(p)) vault.set(p, key); else vault.delete(p);
        touchActivity();
        if (state.path === p) { state.dirty = false; await openDoc(p, { reload: true, replace: true }); }
        await refreshOfflineCopy(p);
      }
    });
    if (done) toast(t('app.cifradas.mudada'));
  }

  /* ---------- Diálogos ---------- */

  function ask({ title, text = '', value = null, ok = t('comum.confirmar'), danger = false, required = true, suggestions = [], selectName = false, password = false, placeholder = '', type = 'text' }) {
    return new Promise((resolve) => {
      els.dialogTitle.textContent = title;
      els.dialogText.textContent = text;
      const withInput = value !== null;
      els.dialogInput.hidden = !withInput;
      els.dialogInput.required = withInput && required;
      els.dialogInput.value = withInput ? value : '';
      els.dialogInput.type = password ? 'password' : type;
      els.dialogInput.autocomplete = password ? 'current-password' : 'off';
      els.dialogInput.placeholder = placeholder;
      els.dialogList.replaceChildren(...suggestions.map((s) => el('option', { value: s })));
      els.dialogOk.textContent = ok;
      els.dialogOk.classList.toggle('danger', danger);
      const onClose = () => {
        els.dialog.removeEventListener('close', onClose);
        if (els.dialog.returnValue !== 'ok') return resolve(null);
        resolve(withInput ? els.dialogInput.value.trim() : true);
      };
      els.dialog.addEventListener('close', onClose);
      els.dialog.returnValue = '';
      els.dialog.showModal();
      // Foco: no campo (Enter confirma); em ações perigosas sem campo, em Cancelar (um Enter distraído não apaga nada)
      if (!withInput) (danger ? $('#dialogCancel') : els.dialogOk).focus();
      if (withInput) {
        els.dialogInput.focus();
        const v = els.dialogInput.value;
        if (password) { /* nada a selecionar */ } else if (selectName && v.includes('/')) els.dialogInput.setSelectionRange(v.lastIndexOf('/') + 1, v.length);
        else els.dialogInput.select();
      }
    });
  }

  function openPanel(title, content, cls = '') {
    els.panelTitle.textContent = title;
    els.panelBody.replaceChildren(content);
    els.panel.className = 'panel-dialog ' + cls;
    if (!els.panel.open) els.panel.showModal();
  }
  function closePanel() { if (els.panel.open) els.panel.close(); }

  // Menu flutuante simples (ações de pasta)
  let popover = null;
  let popoverAnchor = null;
  function closePopover() {
    if (armed && popover && popover.contains(armed.btn)) disarm();
    if (popover) { popover.remove(); popover = null; }
    if (popoverAnchor) { popoverAnchor.setAttribute('aria-expanded', 'false'); popoverAnchor = null; }
  }
  // O mesmo botão abre e fecha (clicar de novo no ⋯ fecha o menu)
  // Um item com `checked` (true/false) é uma escolha entre várias (fica com ✓). `fit`: pelo menos tão largo como o botão
  function showPopover(anchor, items, { fit = false } = {}) {
    const same = popover && popoverAnchor === anchor;
    closePopover();
    if (same) return;
    popoverAnchor = anchor;
    anchor.setAttribute('aria-expanded', 'true');
    popover = el('div', { class: 'menu popover', role: 'menu' }, items.map((it) => (it === '-' ? el('hr') :
      el('button', { role: it.checked === undefined ? 'menuitem' : 'menuitemradio', 'aria-checked': it.checked === undefined ? null : String(it.checked), class: it.danger ? 'danger' : null, onclick: (e) => { if (it.confirm) { it.confirm(e.currentTarget, e); return; } closePopover(); it.run(); } }, it.mark ? spaceMark(it.mark, 'in-menu') : icon(it.icon), it.label))));
    (anchor.closest('dialog[open]') || document.body).appendChild(popover); // (num diálogo, por cima dele)
    const r = anchor.getBoundingClientRect();
    if (fit) popover.style.minWidth = Math.min(r.width, window.innerWidth - 16) + 'px';
    const w = popover.offsetWidth;
    popover.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
    // Por baixo do botão; se não couber, por cima (nunca tapa o próprio botão)
    const h = popover.offsetHeight;
    const below = r.bottom + 4;
    const top = below + h <= window.innerHeight - 8 ? below : Math.max(8, r.top - h - 4);
    popover.style.top = top + 'px';
    popover.style.maxHeight = (window.innerHeight - 16) + 'px';
    popover.querySelector('button')?.focus();
  }

  /* ---------- Documentos e pastas ---------- */

  // A pasta onde entram as notas novas: a da nota aberta. Com um espaço ativo nunca é fora dele (aí, a raiz do espaço)
  const currentFolder = () => (state.path && inSpace(state.path) ? folderOf(state.path) : state.space);

  async function createDoc(p, content = '') {
    let res;
    try {
      res = await api('POST', '/api/docs', { path: p, content });
    } catch (e) {
      if (!e.offline) throw e;
      // Sem ligação: fica neste dispositivo e é enviado quando houver ligação
      if (state.docs.some((d) => d.path.toLowerCase() === p.toLowerCase())) throw Object.assign(new Error(t('app.docs.jaExisteNome')), { status: 409 });
      setPending(p, content);
      mergePending();
      renderList();
      return p;
    }
    touchListEntry(res.path, res.updated);
    return res.path;
  }

  // "Nome", "Nome (2)", "Nome (3)", … sem colidir com o que já existe na pasta
  function uniqueName(base, taken) {
    const lower = new Set([...taken].map((t) => t.toLowerCase()));
    if (!lower.has(base.toLowerCase())) return base;
    for (let i = 2; i < 1000; i++) { const n = `${base} (${i})`; if (!lower.has(n.toLowerCase())) return n; }
    return `${base} ${Date.now()}`;
  }
  const childPath = (folder, name) => (folder ? folder + '/' + name : name);

  // Garante que a lista está visível para editar um nome no local
  function revealList() {
    if (els.search.value) { els.search.value = ''; state.searchResults = null; }
    setTab('docs');
    if (wide.matches) { if (els.body.classList.contains('sidebar-collapsed')) setSidebar(false); }
    else openDrawer();
  }

  function startInline(kind, p, { after = null } = {}) {
    revealList();
    if (kind === 'folder' && state.sort === 'recent') { state.sort = 'name'; store.set('markton:ordem', 'name'); }
    if (folderOf(p)) expandTo(p);
    state.editing = { kind, path: p, after, busy: false };
    renderList();
    const input = els.docList.querySelector('.inline-edit');
    if (!input) { state.editing = null; return; }
    input.scrollIntoView({ block: 'nearest' });
    input.focus();
    input.select();
  }

  function finishInline() {
    const ed = state.editing;
    if (!ed) return;
    state.editing = null;
    renderList();
    if (ed.after) ed.after();
  }

  async function commitInline(input) {
    const ed = state.editing;
    if (!ed || ed.busy) return;
    const name = input.value.trim();
    if (!name || name === nameOf(ed.path)) { finishInline(); return; }
    if (name.includes('/')) { toast(t('app.docs.nomeSemBarra'), 'error'); input.focus(); return; }
    ed.busy = true;
    try {
      const to = childPath(folderOf(ed.path), name);
      if (ed.kind === 'doc') await moveDocTo(ed.path, to);
      else await moveFolderTo(ed.path, to);
      if (state.editing === ed) finishInline();
    } catch (e) {
      ed.busy = false;
      toast(e.message, e.cancelled ? '' : 'error');
      // (cancelado no pedido da frase-passe: o nome fica como estava)
      if (state.editing === ed) { if (e.cancelled) finishInline(); else { input.focus(); input.select(); } }
    }
  }

  async function newDoc(folder = currentFolder()) {
    const taken = state.docs.filter((d) => d.folder === folder).map((d) => d.name);
    let name = uniqueName(t('app.docs.nomeNovo'), taken);
    let created = null;
    for (let i = 0; i < 20 && !created; i++) {
      try { created = await createDoc(childPath(folder, name), `# ${name}\n\n`); } catch (e) {
        if (e.status !== 409) { toast(e.message, 'error'); return; }
        taken.push(name); name = uniqueName(t('app.docs.nomeNovo'), taken);
      }
    }
    if (!created) return;
    await openDoc(created);
    if (els.body.dataset.view === 'read' && !liveOn()) setView(wide.matches ? 'split' : 'write');
    startInline('doc', created, {
      after: () => {
        if (!wide.matches) closeDrawer();
        editor.moveToEnd();
      }
    });
  }

  async function newFolder(parent = currentFolder()) {
    const taken = state.folders.filter((f) => folderOf(f) === parent).map(nameOf);
    let name = uniqueName(t('app.docs.nomeNovaPasta'), taken);
    let res = null;
    for (let i = 0; i < 20 && !res; i++) {
      try { res = await api('POST', '/api/pastas', { path: childPath(parent, name) }); } catch (e) {
        if (e.status !== 409) { toast(e.message, 'error'); return; }
        taken.push(name); name = uniqueName(t('app.docs.nomeNovaPasta'), taken);
      }
    }
    if (!res) return;
    if (parent) expandTo(res.path);
    await loadList();
    startInline('folder', res.path);
  }

  // Muda o nome ou a pasta de um documento (aberto ou não). Lança erro em caso de falha.
  async function moveDocTo(from, to, { quiet = false } = {}) {
    if (from === to) return from;
    const isOpen = from === state.path;
    if (isOpen) {
      // Documento acabado de criar: o título automático acompanha o nome
      if (editor.getValue() === `# ${nameOf(from)}\n\n` && nameOf(from) !== nameOf(to)) editor.applyText(`# ${nameOf(to)}\n\n`);
      if (state.dirty) await saveNow();
    }
    const title = folderOf(from) === folderOf(to) ? t('app.docs.mudarNomeDe', { nome: nameOf(from) }) : t('app.docs.moverNome', { nome: nameOf(from) });
    const res = isPending(from) ? renamePending(from, to)
      : await withCipherMoves(title, (cifradas) => api('POST', docUrl(from) + '/rename', { path: to, cifradas }), { kind: 'doc', from, to });
    renameTabs((x) => (x === from ? res.path : x));
    const draft = store.get(DRAFT_PREFIX + from);
    store.del(DRAFT_PREFIX + from);
    if (draft) store.set(DRAFT_PREFIX + res.path, draft);
    if (store.get('markton:ultimo') === from) store.set('markton:ultimo', res.path);
    if (folderOf(res.path)) expandTo(res.path);
    await loadList();
    if (state.path === res.path) await openDoc(res.path, { reload: true });
    else renderList();
    if (res.links && !quiet) toast(t('app.docs.ligacoesAtualizadas', { n: res.links }));
    return res.path;
  }

  async function moveFolderTo(from, to) {
    if (from === to) return from;
    if (state.dirty && state.path && state.path.startsWith(from + '/')) await saveNow();
    const title = folderOf(from) === folderOf(to) ? t('app.docs.mudarNomePasta', { nome: nameOf(from) }) : t('app.docs.moverPastaNome', { nome: nameOf(from) });
    const res = await withCipherMoves(title, (cifradas) => api('POST', folderUrl(from) + '/rename', { path: to, cifradas }), { kind: 'folder', from, to });
    const wasOpen = state.path;
    // Uma pasta que é espaço (ou que tem um lá dentro) continua a sê-lo: no servidor a marcação acompanha; cá,
    // acompanham o espaço ativo e os separadores guardados de cada espaço
    const moved = (s) => (s === from ? res.path : s.startsWith(from + '/') ? res.path + s.slice(from.length) : s);
    for (const s of state.spaces) {
      const saved = moved(s) === s ? null : store.get(tabsKey(s));
      if (saved) { store.set(tabsKey(moved(s)), saved); store.del(tabsKey(s)); }
    }
    state.spaces = state.spaces.map(moved);
    if (state.space && moved(state.space) !== state.space) { state.space = moved(state.space); store.set(SPACE_KEY, state.space); syncAddress(); }
    renameTabs((x) => (x.startsWith(from + '/') ? res.path + x.slice(from.length) : x));
    for (const k of [...state.expanded]) if (k === from || k.startsWith(from + '/')) { state.expanded.delete(k); state.expanded.add(res.path + k.slice(from.length)); }
    if (folderOf(res.path)) expandTo(res.path + '/x');
    store.set('markton:pastas-abertas', [...state.expanded]);
    await loadList();
    if (wasOpen && wasOpen.startsWith(from + '/') && state.path === res.path + wasOpen.slice(from.length)) await openDoc(state.path, { reload: true });
    else renderList();
    if (res.links) toast(t('app.docs.ligacoesAtualizadas', { n: res.links }));
    return res.path;
  }

  // Nome do documento editado diretamente no título
  function sizeTitle() {
    const ti = els.title;
    const cs = getComputedStyle(ti);
    const ctx = (sizeTitle.c ||= document.createElement('canvas').getContext('2d'));
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    ti.style.width = Math.ceil(ctx.measureText(ti.value || ti.placeholder || '').width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 4) + 'px';
  }

  async function commitTitle() {
    if (!state.path || els.title.readOnly) return;
    const old = nameOf(state.path);
    const name = els.title.value.trim();
    if (!name || name === old) { els.title.value = old; sizeTitle(); return; }
    if (name.includes('/')) { toast(t('app.docs.nomeSemBarraTitulo'), 'error'); els.title.value = old; sizeTitle(); return; }
    try {
      await moveDocTo(state.path, childPath(folderOf(state.path), name));
    } catch (e) {
      toast(e.message, 'error');
      els.title.value = nameOf(state.path);
      sizeTitle();
    }
  }

  function renameDoc() {
    if (!state.path) return;
    els.title.focus();
    els.title.select();
  }

  async function moveDoc(p = state.path) {
    if (!p) return;
    const f = await ask({ title: t('app.docs.moverParaPasta'), text: t('app.docs.moverParaPastaTexto'), value: folderOf(p), ok: t('app.selecao.mover'), required: false, suggestions: state.folders });
    if (f === null) return;
    const folder = f.replace(/^\/+|\/+$/g, '');
    if (folder === folderOf(p)) return;
    try {
      await moveDocTo(p, childPath(folder, nameOf(p)));
      toast(folder ? t('app.docs.movidoPara', { pasta: folder }) : t('app.docs.movidoRaiz'));
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function toggleFav(p = state.path) {
    const d = p && state.docs.find((x) => x.path === p);
    if (!d) return;
    try {
      const res = await api('POST', docUrl(d.path) + '/favorito', { on: !d.fav });
      d.fav = res.fav;
      state.listSig = '';
      renderList();
      updateFavButton();
      toast(res.fav ? t('app.docs.adicionadoFavoritos') : t('app.docs.removidoFavoritos'));
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  // Apagar sem confirmação: vai para o lixo e o aviso permite anular
  async function deleteDocQuick(p) {
    const isOpen = p === state.path;
    if (isPending(p)) {
      // Nunca chegou ao servidor: apaga-se só neste dispositivo
      if (isOpen) clearTimeout(state.saveTimer);
      dropPending(p);
      store.del(DRAFT_PREFIX + p);
      state.docs = state.docs.filter((d) => d.path !== p);
      state.allDocs = state.allDocs.filter((d) => d.path !== p);
      const i = dropTabs((x) => x === p);
      dropTasksOf((x) => x === p);
      renderList();
      if (i >= 0) await openNeighbor(i, (state.docs.find((d) => d.folder === folderOf(p)) || state.docs[0])?.path);
      toast(t('app.docs.foiApagado', { nome: nameOf(p) }));
      return;
    }
    try {
      if (isOpen) { clearTimeout(state.saveTimer); if (state.dirty && !state.conflict) await saveNow(); }
      const res = await api('DELETE', docUrl(p));
      store.del(DRAFT_PREFIX + p);
      const i = dropTabs((x) => x === p);
      dropTasksOf((x) => x === p);
      await loadList();
      if (i >= 0) await openNeighbor(i, (state.docs.find((d) => d.folder === folderOf(p)) || state.docs[0])?.path);
      toast(t('app.docs.foiParaLixo', { nome: nameOf(p) }), '', {
        label: t('app.util.anular'),
        run: async () => {
          try { await restoreTrash({ trash: res.trash, path: p, kind: 'doc' }, { kind: 'doc', path: p }); await loadList(); await openDoc(p); toast(t('app.docs.documentoReposto')); } catch (e) { toast(e.message, 'error'); }
        }
      });
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  // Pasta vazia: apaga logo (com anular). Com conteúdo: pede confirmação primeiro.
  async function deleteFolderQuick(f, retried = false, confirmed = false) {
    const inside = state.path && state.path.startsWith(f + '/');
    const nDocs = state.docs.filter((d) => d.path.startsWith(f + '/')).length;
    const nSubs = state.folders.filter((x) => x.startsWith(f + '/')).length;
    if ((nDocs || nSubs) && !confirmed) {
      const parts = [];
      if (nDocs) parts.push(t('app.lista.nDocumentos', { n: nDocs }));
      if (nSubs) parts.push(t('app.lista.nSubpastas', { n: nSubs }));
      const ok = await ask({
        title: t('app.docs.apagarPastaPergunta', { nome: nameOf(f) }),
        text: t('app.docs.apagarPastaTexto', { conteudo: I18N.lista(parts) }),
        ok: t('app.docs.apagarPastaEConteudo'),
        danger: true
      });
      if (!ok) return;
    }
    try {
      if (inside) { clearTimeout(state.saveTimer); if (state.dirty && !state.conflict) await saveNow(); }
      const res = await api('DELETE', folderUrl(f) + (nDocs || nSubs ? '?tudo=1' : ''));
      for (const k of [...state.expanded]) if (k === f || k.startsWith(f + '/')) state.expanded.delete(k);
      store.set('markton:pastas-abertas', [...state.expanded]);
      const i = dropTabs((x) => x.startsWith(f + '/'));
      dropTasksOf((x) => x.startsWith(f + '/'));
      await loadList();
      if (i >= 0) await openNeighbor(i, state.docs[0]?.path);
      const n = res.docs || 0;
      toast(n ? t('app.docs.pastaEDocsLixo', { nome: nameOf(f), n }) : t('app.docs.pastaLixo', { nome: nameOf(f) }), '', {
        label: t('app.util.anular'),
        run: async () => {
          try { await restoreTrash({ trash: res.trash, path: f, kind: 'folder' }, { kind: 'folder', path: f }); expandTo(f + '/x'); await loadList(); refreshTasksIfShown(); toast(t('app.docs.pastaReposta')); } catch (e) { toast(e.message, 'error'); }
        }
      });
    } catch (e) {
      // A lista local estava desatualizada (ex.: documento criado noutro dispositivo): atualizar e pedir confirmação
      if (e.status === 409 && !retried) { await loadList().catch(() => {}); return deleteFolderQuick(f, true); }
      toast(e.message, 'error');
    }
  }

  function deleteDoc() { if (state.path) deleteDocQuick(state.path); }
  // Sem botão para clicar duas vezes (comandos): pergunta
  async function deleteDocAsk(p = state.path) {
    if (!p) return;
    const ok = await ask({ title: t('app.docs.apagarNomePergunta', { nome: nameOf(p) }), text: t('app.docs.apagarTextoLixo'), ok: t('comum.apagar'), danger: true });
    if (ok) deleteDocQuick(p);
  }

  function docMenu(p, anchor) {
    const d = state.docs.find((x) => x.path === p);
    showPopover(anchor, [
      { icon: 'i-file', label: t('app.docs.abrir'), run: () => { openDoc(p); closeDrawer(); } },
      wide.matches ? { icon: 'i-side', label: t('app.separadores.abrirAoLado'), run: () => openSide(p) } : null,
      { icon: 'i-edit', label: t('comum.mudarNome'), run: () => startInline('doc', p) },
      { icon: 'i-move', label: t('app.docs.moverPara'), run: () => moveDoc(p) },
      { icon: 'i-space', label: t('app.docs.moverParaEspaco'), run: () => moveToSpace('doc', p, anchor) },
      { icon: 'i-star', label: d && d.fav ? t('app.lista.removerFavoritos') : t('app.lista.adicionarFavoritos'), run: () => toggleFav(p) },
      { icon: 'i-copy', label: t('app.docs.duplicar'), run: () => duplicateDoc(p) },
      { icon: 'i-download', label: t('app.docs.descarregarMd'), run: () => downloadDoc(p) },
      '-',
      { icon: 'i-trash', label: t('app.lista.apagarDocumento'), danger: true, confirm: (b, e) => confirmDelete(b, e, 'doc', p, { long: true }) }
    ].filter(Boolean));
  }

  // (de uma nota cifrada, o que se descarrega é o ficheiro cifrado, tal como está no servidor)
  async function docContent(p) {
    if (p === state.path && !state.cifrada) return editor.getValue();
    return (await api('GET', docUrl(p))).content;
  }
  const copyPath = (p) => {
    const folder = folderOf(p);
    const taken = state.docs.filter((x) => folderOf(x.path) === folder).map((x) => nameOf(x.path));
    return childPath(folder, uniqueName(t('app.docs.nomeCopia', { nome: nameOf(p) }), taken));
  };
  async function duplicateDoc(p) {
    try {
      if (p === state.path && state.dirty && !state.conflict) await saveNow();
      const content = await docContent(p);
      if (isCifrada(p) || CIF.isEncrypted(content)) { await duplicateCipher(p); return; }
      const np = await createDoc(copyPath(p), content);
      await loadList();
      await openDoc(np);
      toast(t('app.docs.criada', { nome: nameOf(np) }));
    } catch (e) { toast(e.message, 'error'); }
  }
  // Duplicar uma nota cifrada: a cópia não é o mesmo ficheiro com outro nome. Se fosse, as duas notas ficavam com
  // o mesmo sal e a mesma chave: com as duas abertas, o ficheiro de uma servia na outra (o servidor aceitava-o e o
  // separador decifrava-o) sem ninguém dar por isso. Por isso pede-se a frase-passe (mesmo com a nota aberta: em
  // memória só há a chave, não a frase-passe), decifra-se aqui e cifra-se a cópia de novo, com sal novo: a chave é
  // só dela. (Não impede tudo: ao escrever a frase-passe, abre-se qualquer ficheiro cifrado com ela. Ver o README.)
  async function duplicateCipher(p) {
    if (!cipherReady(p)) return;
    let np = null;
    const done = await cipherDialog({
      title: t('app.cifradas.duplicarNome', { nome: nameOf(p) }),
      ok: t('app.cifradas.duplicarNota'),
      note: p,
      intro: [el('p', { text: t('app.cifradas.duplicarTexto') })],
      fields: [{ id: 'frase', label: t('app.cifradas.frasePasseDaNota') }],
      run: async ({ frase }) => {
        const cur = await cipherCurrent(p, frase);
        // (a frase-passe é a que a nota já tem: o mínimo de caracteres de agora só vale para frases-passe novas)
        // a cópia é cifrada para o caminho dela (o ficheiro só abre lá), com o contador do princípio
        const to = copyPath(p);
        const counter = firstCounter(to);
        const { file, key } = await CIF.encrypt(cur.text, frase, { check: false, path: to, counter });
        np = await createDoc(to, file);
        noteCounter(np, counter);
        vault.set(np, key);
        touchActivity();
      }
    });
    if (!done || !np) return;
    await loadList();
    await openDoc(np);
    toast(t('app.cifradas.criadaCifrada', { nome: nameOf(np) }));
  }
  async function downloadDoc(p) {
    try { download(nameOf(p) + '.md', await docContent(p), 'text/markdown;charset=utf-8'); } catch (e) { toast(e.message, 'error'); }
  }

  function folderMenu(f, anchor) {
    // Uma pasta de topo do espaço principal pode passar a ser um espaço (as notas ficam onde estão)
    const top = !state.space && !f.includes('/');
    showPopover(anchor, [
      { icon: 'i-plus', label: t('app.docs.novoDocAqui'), run: () => { state.expanded.add(f); newDoc(f); } },
      { icon: 'i-folder-plus', label: t('app.docs.novaSubpasta'), run: () => { state.expanded.add(f); newFolder(f); } },
      '-',
      { icon: 'i-edit', label: t('comum.mudarNome'), run: () => startInline('folder', f) },
      { icon: 'i-move', label: t('app.docs.moverPara'), run: () => moveFolderAsk(f) },
      { icon: 'i-space', label: t('app.docs.moverParaEspaco'), run: () => moveToSpace('folder', f, anchor) },
      top ? { icon: 'i-space', label: t('app.docs.transformarEspaco'), run: () => markSpace(f) } : null,
      '-',
      { icon: 'i-palette', label: t('app.docs.cor'), run: () => folderColorMenu(f, anchor) },
      { icon: 'i-trash', label: t('app.lista.apagarPasta'), danger: true, confirm: (b, e) => confirmDelete(b, e, 'folder', f, { long: true }) }
    ].filter(Boolean));
  }

  // A cor da pasta na lista: as cores dos espaços (cada uma com um tom para o tema claro e outro para o escuro), ou
  // nenhuma. Fica na configuração do espaço (vale em todos os dispositivos)
  function folderColorMenu(f, anchor) {
    const cur = state.folderColors[f] || '';
    const pick = (cor) => setFolderColor(f, cor);
    // (o menu de onde se veio já fechou: este abre no mesmo botão, depois de o clique acabar, senão fechava-o logo)
    setTimeout(() => {
      const at = anchor && anchor.isConnected && anchor.getClientRects().length ? anchor : els.docList.querySelector(`.folder-row[data-path="${CSS.escape(f)}"]`);
      if (!at) return;
      showPopover(at, [
        { mark: { cor: '' }, label: t('app.gestorEspacos.semCor'), checked: !cur, run: () => pick('') },
        ...ESP.COLORS.map((cor) => ({ mark: { cor }, label: t('app.gestorEspacos.cor.' + cor), checked: cur === cor, run: () => pick(cor) }))
      ]);
      popover?.setAttribute('aria-label', t('app.docs.corPasta', { nome: nameOf(f) }));
    });
  }
  async function setFolderColor(f, cor) {
    try {
      await api('POST', folderUrl(f) + '/cor', { cor });
      if (cor) state.folderColors = { ...state.folderColors, [f]: cor };
      else { const { [f]: _, ...rest } = state.folderColors; state.folderColors = rest; }
      renderList();
      loadList().catch(() => {});
    } catch (e) { toast(e.message, 'error'); }
  }

  async function moveFolderAsk(f) {
    const dest = await ask({ title: t('app.docs.moverPasta'), text: t('app.docs.moverPastaTexto'), value: folderOf(f), ok: t('app.selecao.mover'), required: false, suggestions: state.folders.filter((x) => x !== f && !x.startsWith(f + '/')) });
    if (dest === null) return;
    const parent = dest.replace(/^\/+|\/+$/g, '');
    if (parent === folderOf(f)) return;
    try { await moveFolderTo(f, childPath(parent, nameOf(f))); toast(parent ? t('app.docs.movidaPara', { pasta: parent }) : t('app.docs.movidaRaiz')); } catch (e) { toast(e.message, 'error'); }
  }

  /* ---------- Arrastar documentos e pastas na lista ---------- */

  let dragItems = null; // itens a arrastar (um, ou toda a seleção)
  let hoverTimer = null;
  const dropTargetOf = (node) => node && node.closest('.doc-list [data-kind]:not(.editing)');
  function destFolder(t) {
    if (!t) return null;
    if (t.dataset.kind === 'root') return t.dataset.path || ''; // (a raiz do espaço ativo)
    if (t.dataset.kind === 'folder') return t.dataset.path;
    return folderOf(t.dataset.path); // largar em cima de um documento = a pasta dele
  }
  function canDropAll(items, dest) {
    if (!items || !items.length || dest === null) return false;
    if (items.every((it) => folderOf(it.path) === dest)) return false;
    return items.every((it) => !(it.kind === 'folder' && (dest === it.path || dest.startsWith(it.path + '/'))));
  }
  function clearDropMarks() { els.docList.querySelectorAll('.drop-target').forEach((n) => n.classList.remove('drop-target')); }

  els.docList.addEventListener('dragstart', (e) => {
    const row = e.target.closest && e.target.closest('.row[draggable="true"]');
    if (!row) return;
    const one = { kind: row.dataset.kind, path: row.dataset.path };
    const many = isSelected(one.kind, one.path) && state.selected.size > 1;
    dragItems = many ? selectionItems() : [one];
    if (!many && state.selected.size) clearSelection({ keepMode: state.selectMode });
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-markton-item', JSON.stringify(dragItems));
    if (many) {
      // Imagem do arrasto com o número de itens
      const badge = el('div', { class: 'drag-badge', text: `${dragItems.length} itens` });
      document.body.appendChild(badge);
      e.dataTransfer.setDragImage(badge, 12, 12);
      setTimeout(() => badge.remove(), 0);
    }
    const fromSub = dragItems.some((it) => folderOf(it.path) !== '');
    // Mudar classes só no frame seguinte (mudar o layout no próprio dragstart cancela o arrasto no Chrome)
    requestAnimationFrame(() => {
      if (!dragItems) return;
      els.body.classList.add('dragging-item');
      if (fromSub) els.body.classList.add('dragging-root');
      for (const r of els.docList.querySelectorAll('.row[data-kind]')) if (insideAny(r.dataset.path, dragItems) || dragItems.some((it) => it.path === r.dataset.path)) r.classList.add('drag-src');
    });
  });
  els.docList.addEventListener('dragover', (e) => {
    if (!dragItems) return;
    const t = dropTargetOf(e.target);
    const dest = destFolder(t);
    clearDropMarks();
    if (!canDropAll(dragItems, dest)) { e.dataTransfer.dropEffect = 'none'; return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const mark = t.dataset.kind === 'doc' ? (dest ? els.docList.querySelector(`.folder-row[data-path="${CSS.escape(dest)}"]`) : els.docList.querySelector('.root-drop')) : t;
    (mark || t).classList.add('drop-target');
    // Pairar sobre uma pasta fechada abre-a
    if (t.dataset.kind === 'folder' && !state.expanded.has(dest)) {
      if (!hoverTimer || hoverTimer.dest !== dest) {
        clearTimeout(hoverTimer && hoverTimer.id);
        hoverTimer = { dest, id: setTimeout(() => { if (dragItems) toggleFolder(dest, true); }, 700) };
      }
    }
  });
  els.docList.addEventListener('dragleave', (e) => { if (!els.docList.contains(e.relatedTarget)) clearDropMarks(); });
  els.docList.addEventListener('drop', async (e) => {
    if (!dragItems) return;
    e.preventDefault();
    e.stopPropagation();
    const items = dragItems;
    const dest = destFolder(dropTargetOf(e.target));
    endDrag();
    if (!canDropAll(items, dest)) return;
    if (items.length > 1) { await moveItems(items, dest); return; }
    const item = items[0];
    try {
      if (item.kind === 'doc') await moveDocTo(item.path, childPath(dest, nameOf(item.path)), { quiet: true });
      else await moveFolderTo(item.path, childPath(dest, nameOf(item.path)));
      toast(t(item.kind === 'folder' ? 'app.arrastar.movidaPara' : 'app.arrastar.movidoPara', { nome: nameOf(item.path), destino: dest ? dest.replace(/\//g, ' / ') : t('app.arrastar.aRaiz') }));
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  function endDrag() {
    dragItems = null;
    clearTimeout(hoverTimer && hoverTimer.id);
    hoverTimer = null;
    clearDropMarks();
    els.docList.querySelectorAll('.drag-src').forEach((n) => n.classList.remove('drag-src'));
    els.body.classList.remove('dragging-item', 'dragging-root');
  }
  els.docList.addEventListener('dragend', endDrag);

  const typeahead = { buf: '', at: 0 };

  // Teclado na lista: F2 muda o nome, Delete duas vezes apaga (com anular)
  els.docList.addEventListener('keydown', (e) => {
    const row = e.target.closest && e.target.closest('.row[data-kind]');
    if (!row || e.target.classList.contains('inline-edit')) return;
    if (e.key === 'F2' && !state.selected.size) { e.preventDefault(); startInline(row.dataset.kind, row.dataset.path); }
    if (e.key === 'Delete') {
      e.preventDefault();
      if (state.selected.size) deleteItems(selectionItems());
      else if (!e.repeat) {
        const btn = row.closest('.row-wrap')?.querySelector(':scope > .row-actions .row-act.danger');
        if (btn) confirmDelete(btn, null, row.dataset.kind, row.dataset.path);
      }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAllVisible(); }
    if (e.key === ' ' && state.selectMode) { e.preventDefault(); toggleSelected(row.dataset.kind, row.dataset.path); }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const rows = visibleRows();
    const i = rows.indexOf(row);
    const key = selKey(row.dataset.kind, row.dataset.path);
    const move = (to) => {
      const r = rows[to];
      if (!r) return;
      const here = { key, fav: Boolean(row.dataset.fav) };
      if (e.shiftKey) { selectRange(state.anchor || here, { key: selKey(r.dataset.kind, r.dataset.path), fav: Boolean(r.dataset.fav) }); if (!state.anchor) state.anchor = here; }
      focusRow(r);
    };
    const isFolder = row.dataset.kind === 'folder';
    const p = row.dataset.path;
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); move(i + 1); return;
      case 'ArrowUp': e.preventDefault(); move(i - 1); return;
      case 'Home': e.preventDefault(); move(0); return;
      case 'End': e.preventDefault(); move(rows.length - 1); return;
      case 'ArrowRight':
        e.preventDefault();
        if (!isFolder) return;
        if (!state.expanded.has(p)) toggleFolder(p, true); // o foco fica na pasta (renderList repõe-o)
        else if (rows[i + 1] && rows[i + 1].dataset.path.startsWith(p + '/')) focusRow(rows[i + 1]);
        return;
      case 'ArrowLeft':
        e.preventDefault();
        if (isFolder && state.expanded.has(p)) { toggleFolder(p, false); return; }
        if (folderOf(p)) focusRow(rowByKey(selKey('folder', folderOf(p))));
        return;
      case 'Enter':
        // Enter numa nota já aberta salta para o editor (e deixa de ser pré-visualização)
        if (!isFolder && p === state.path && !state.selectMode) { e.preventDefault(); pinTab(p); if (els.body.dataset.view === 'read' && !liveOn()) setView(wide.matches ? 'split' : 'write'); closeDrawer(); editor.focus(); }
        return;
      default:
        // Escrever letras salta para o nome seguinte que começa por elas
        if (e.key.length === 1 && /\S/.test(e.key)) {
          typeahead.buf = Date.now() - typeahead.at < 800 ? typeahead.buf + e.key : e.key;
          typeahead.at = Date.now();
          const fold = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
          const q = fold(typeahead.buf);
          const order = rows.slice(i + (typeahead.buf.length > 1 ? 0 : 1)).concat(rows.slice(0, i + 1));
          const hit = order.find((r) => fold(r.querySelector('.doc-name')?.textContent || '').startsWith(q));
          if (hit) { e.preventDefault(); focusRow(hit); }
        }
    }
  });

  function showEmpty(page = 'start') {
    // O separador da nota que estava aberta guarda o texto e a data tal como ficaram (para voltar a ele sem o
    // ir buscar ao servidor, e para as tarefas marcadas sem ligação partirem do que lá está)
    stashActive();
    state.path = null;
    state.dirty = false;
    showConflict(false);
    renderTabs();
    editor.setDoc('');
    editor.setEditable(false);
    setTitle(null);
    setStatus('');
    history.replaceState({ markton: true, path: null, idx: nav.idx }, '', docHash(null));
    render();
    updateStats();
    loadBacklinks();
    setPage(page);
    renderStart();
    if (page === 'start') { refreshTasks(); refreshHelpShortcut(); }
  }

  /* ---------- Página de início ---------- */

  // Aparece ao abrir a app e quando se fecham todos os separadores (e com o botão da casa ou Alt+I)
  async function goHome() {
    await flushSave();
    closeDrawer();
    showEmpty();
  }

  function renderStart() {
    const page = $('#startPage');
    const on = els.body.classList.contains('at-start');
    page.hidden = !on;
    if (!on) return;
    const now = new Date();
    const hr = now.getHours();
    const greet = hr >= 6 && hr < 13 ? t('app.inicio.bomDia') : hr >= 13 && hr < 20 ? t('app.inicio.boaTarde') : t('app.inicio.boaNoite');
    const date = I18N.data(now, { weekday: 'long', day: 'numeric', month: 'long' });
    const docs = spaceDocs().filter((d) => !isTemplate(d.path));
    const byPath = new Map(docs.map((d) => [d.path, d]));
    const recent = (store.get(RECENT_KEY) || []).filter((p) => byPath.has(p)).slice(0, 7).map((p) => byPath.get(p));
    const edited = [...docs].sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, 7);
    const favs = docs.filter((d) => d.fav).sort((a, b) => collator.compare(nameOf(a.path), nameOf(b.path))).slice(0, 7);
    const tags = allTags().sort((a, b) => b.count - a.count || collator.compare(a.name, b.name)).slice(0, 16);

    const action = (ic, label, keys, run) => el('button', { class: 'start-action', onclick: run },
      icon(ic), el('span', { class: 'start-action-label', text: label }), keys ? el('kbd', { text: keys }) : null);
    const item = (d) => el('button', {
      class: 'start-item', title: d.path.replace(/\//g, ' / ') + (wide.matches ? '\n' + t('app.inicio.ctrlCliqueLado') : ''),
      'data-path': d.path,
      onclick: (e) => { if ((e.ctrlKey || e.metaKey) && wide.matches) openSide(d.path); else openDoc(d.path); }
    }, icon(d.cifrada ? 'i-lock' : 'i-file'), el('span', { class: 'start-item-name', text: nameOf(d.path) }),
    el('span', { class: 'start-item-meta', text: [d.folder ? nameOf(d.folder) : '', d.updated ? agoShort(d.updated) : ''].filter(Boolean).join(' · ') }));
    const block = (title, list, empty) => el('section', { class: 'start-block' },
      el('h2', { text: title }),
      list.length ? el('div', { class: 'start-list' }, list.map(item)) : el('p', { class: 'start-empty', text: empty }));

    page.replaceChildren(el('div', { class: 'start-inner' },
      el('header', { class: 'start-head' },
        el('p', { class: 'start-date' }, date.charAt(0).toUpperCase() + date.slice(1),
          state.space ? el('span', { class: 'start-space', title: t('app.inicio.espacoAtivo') }, icon('i-space'), spaceLabel(state.space)) : null),
        el('h1', { text: greet })),
      el('div', { class: 'start-actions' },
        action('i-plus', t('app.comandos.novoDocumento'), 'Alt+N', () => newDoc()),
        action('i-calendar', t('app.inicio.notaDoDia'), 'Alt+H', () => dailyNote()),
        action('i-search', t('app.inicio.abrirRapido'), `${MOD}+P`, () => openQuick('')),
        templates().length ? action('i-template', t('app.inicio.aPartirModelo'), null, () => openQuick('', 'template')) : null,
        help.tokens ? action('i-plug', t('app.inicio.apiMcp'), null, () => goHelp()) : null),
      el('div', { class: 'start-day' }, todayBlock(), calendarBlock()),
      docs.length
        ? el('div', { class: 'start-grid' },
          block(t('app.inicio.abertosRecentemente'), recent, t('app.inicio.nenhumaAberta')),
          block(t('app.inicio.alteradosRecentemente'), edited, ''),
          favs.length ? block(t('app.lista.favoritos'), favs, '') : null,
          tags.length ? el('section', { class: 'start-block' }, el('h2', { text: t('app.inicio.etiquetas') }),
            el('div', { class: 'start-tags' }, tags.map((tg) => el('button', { class: 'tag-chip', onclick: () => showTag(tg.name) },
              el('span', { text: '#' + tg.name }), el('span', { class: 'count', text: nf.format(tg.count) }))))) : null)
        : el('p', { class: 'start-empty big', text: state.space ? t('app.inicio.espacoSemNotas') : t('app.inicio.semNotas') })));
  }

  /* ---------- Tarefas (as - [ ] de todas as notas) ---------- */

  // As regras (o que é uma tarefa, as datas, os grupos e os filtros) estão em js/tarefas.js, o mesmo ficheiro que o
  // servidor usa. Com ligação, a lista vem do servidor num só pedido; sem ligação, faz-se aqui com as notas guardadas
  // neste dispositivo. Aparecem numa página própria (#/tarefas) e no bloco «Para hoje» da página de início.
  const TASKS_HASH = '#/tarefas';
  const TASKS_PREF = 'markton:tarefas';
  const TASK_GROUPS = { overdue: t('app.tarefas.atrasadas'), today: t('comum.hoje'), week: t('app.tarefas.proximos7'), later: t('app.tarefas.maisTarde'), none: t('app.tarefas.semData'), past: t('app.tarefas.dataPassada') };
  const tasks = {
    items: null, // null enquanto ainda não chegaram
    scope: 'open', // o que está em `items`: só as que estão por fazer ('open') ou todas ('all')
    local: false, // a lista foi feita com as notas guardadas neste dispositivo (sem ligação)
    missing: 0, // sem ligação: notas que não estão guardadas cá
    more: false,
    error: '',
    seq: 0,
    sig: '',
    status: 'open', group: 'date', tag: '', folder: '', text: '',
    scroll: 0
  };
  {
    const saved = store.get(TASKS_PREF) || {};
    if (['open', 'done', 'all'].includes(saved.status)) tasks.status = saved.status;
    if (['date', 'note'].includes(saved.group)) tasks.group = saved.group;
  }
  const atTasks = () => els.body.classList.contains('at-tasks');
  const atStart = () => els.body.classList.contains('at-start');
  // Uma tarefa marcada agora fica à vista, no sítio onde estava, até a lista ser lida de novo
  const asLoaded = (t) => (t.toggled ? { ...t, done: !t.done } : t);

  // O texto de uma nota tal como está neste dispositivo: criada sem ligação, com alterações por enviar,
  // aberta num separador, ou a cópia guardada para ler sem ligação. null se não estiver cá.
  async function localContent(p, cache) {
    if (isCifrada(p)) return null; // o texto de uma nota cifrada não se lê fora do separador dela
    const pend = pendings()[p];
    if (pend) return { content: pend.content, base: 0 };
    const draft = store.get(DRAFT_PREFIX + p);
    const tab = tabOf(p);
    let doc = null;
    if (cache && !(draft && draft.base) && !(tab && tab.snap)) {
      try { const hit = await cache.match(docUrl(p)); if (hit) doc = await hit.json(); } catch { /* cópia estragada */ }
    }
    if (draft && typeof draft.content === 'string') return { content: draft.content, base: draft.base || (tab && tab.updated) || (doc && doc.updated) || 0 };
    if (tab && tab.snap) return { content: tab.snap.state.doc.toString(), base: tab.updated };
    return doc && typeof doc.content === 'string' ? { content: doc.content, base: doc.updated } : null;
  }
  const offlineCache = async () => { try { return window.caches ? await caches.open('markton-api') : null; } catch { return null; } };

  async function localTasks(docs = spaceDocs()) {
    const cache = await offlineCache();
    const items = [];
    let missing = 0;
    for (const d of docs) {
      if (isTemplate(d.path) || d.cifrada) continue;
      const c = await localContent(d.path, cache);
      if (!c) { missing++; continue; }
      for (const t of MarktonTarefas.parseTasks(c.content)) items.push({ path: d.path, name: d.name, folder: d.folder, ...t });
    }
    return { items: items.sort(MarktonTarefas.byDue), missing };
  }

  // Lê as tarefas (só as que estão por fazer, salvo se a vista estiver a mostrar as feitas) e redesenha o que as mostra
  async function refreshTasks() {
    const seq = ++tasks.seq;
    const all = atTasks() && tasks.status !== 'open';
    let next;
    try {
      const data = await api('GET', '/api/tarefas?estado=' + (all ? 'todas' : 'abertas') + '&espaco=' + encodeURIComponent(state.space));
      next = { items: data.tasks, scope: all ? 'all' : 'open', local: false, missing: 0, more: data.total > data.tasks.length, error: '' };
    } catch (e) {
      if (seq !== tasks.seq) return;
      if (!e.offline) { tasks.error = e.message; renderTaskViews(); return; }
      next = { ...(await localTasks()), scope: 'all', local: true, more: false, error: '' };
    }
    if (seq !== tasks.seq) return;
    const sig = JSON.stringify([next.items.map((t) => [t.path, t.line, t.text, t.done]), next.scope, next.local, next.missing]);
    const same = sig === tasks.sig && tasks.items && !tasks.error;
    Object.assign(tasks, next, { sig });
    if (!same) renderTaskViews();
    else updateCalendars(); // as tarefas são as mesmas, mas o dia de hoje pode já ser outro (meia-noite)
  }
  function renderTaskViews() {
    if (atTasks()) renderTasks();
    else if (atStart()) renderStart();
    updateCalendars();
  }
  function refreshTasksIfShown() { if (atTasks() || atStart() || calendarShown()) refreshTasks(); }
  // Notas que deixaram de existir (apagadas): as tarefas delas saem logo da página Tarefas e do «Para hoje»
  function dropTasksOf(gone) {
    if (!tasks.items || !tasks.items.some((t) => gone(t.path))) return;
    tasks.seq++; // uma leitura que vinha a caminho ainda as trazia
    tasks.items = tasks.items.filter((t) => !gone(t.path));
    tasks.sig = '';
    renderTaskViews();
    refreshTasksIfShown();
  }

  async function goTasks() {
    if (!atTasks()) {
      await flushSave();
      closeDrawer();
      showEmpty('tasks');
    } else closeDrawer();
    history.replaceState({ markton: true, path: null, idx: nav.idx }, '', pageHash(TASKS_HASH));
    document.title = t('app.tarefas.tituloDocumento');
    renderTasks();
    $('#tasksPage').scrollTop = tasks.scroll;
    refreshTasks();
  }

  /* ---------- Ajuda: a página «API e MCP» (#/ajuda/api), desenhada por js/ajuda-api.js ---------- */

  // Um texto traduzido com elementos no lugar dos parâmetros: nosDe('chave', { exemplo: el('code', …) }) dá
  // ['Numa nota, escreve ', <code>, ' para…'], pela ordem da frase nessa língua
  function nosDe(chave, nos) {
    return I18N.t(chave).split(/(\{\w+\})/).filter(Boolean).map((p) => {
      const m = /^\{(\w+)\}$/.exec(p);
      return m && Object.hasOwn(nos, m[1]) ? nos[m[1]] : p;
    });
  }

  const HELP_HASH = '#/ajuda/api';
  const help = { tokens: 0 }; // quantos tokens de API há (com tokens, a página de início mostra o atalho)
  const helpUrl = (section) => (section ? `${HELP_HASH}/${section}` : HELP_HASH);
  const atHelp = () => els.body.classList.contains('at-help');
  async function goHelp(section) {
    if (!atHelp()) {
      await flushSave();
      closeDrawer();
      showEmpty('help');
    } else closeDrawer();
    history.replaceState({ markton: true, path: null, idx: nav.idx }, '', pageHash(helpUrl(section)));
    document.title = t('app.ajuda.titulo');
    await MarktonAjuda.open($('#helpPage'), {
      el, icon, section, goSettings,
      copy: async (text, done) => toast((await copyText(text)) ? done : t('app.ajuda.naoCopiou'), ''),
      // a secção à vista fica no endereço (para a ligação levar lá)
      onSection: (id) => { if (atHelp()) history.replaceState({ markton: true, path: null, idx: nav.idx }, '', pageHash(helpUrl(id))); }
    });
  }
  async function refreshHelpShortcut() {
    let n = 0;
    try { n = (await api('GET', '/api/seguranca/tokens')).tokens.length; } catch { return; }
    if (n === help.tokens) return;
    help.tokens = n;
    if (atStart()) renderStart();
  }

  // Abre a nota na linha da tarefa (e realça-a por um momento na pré-visualização)
  async function openTask(t) {
    if (atTasks()) tasks.scroll = $('#tasksPage').scrollTop;
    if (!(await openDoc(t.path, { pin: true }))) return;
    const view = els.body.dataset.view;
    const line = t.line - 1;
    if (view !== 'read' || liveOn()) {
      syncLock = Date.now() + 600;
      editor.goToLine(line, { focus: wide.matches && (view === 'write' || liveOn()) });
    }
    if (view !== 'write' && !liveOn()) {
      clearTimeout(G.renderTimer);
      await render();
      if (state.path !== t.path) return;
      // A n-ésima tarefa da nota é a n-ésima caixa da pré-visualização; se não bater certo, o bloco dessa linha
      const i = MarktonTarefas.parseTasks(editor.getValue()).findIndex((x) => x.line === t.line);
      const boxes = [...els.preview.querySelectorAll('li.task-list-item')].filter((n) => !n.closest('.embed'));
      const blocks = [...els.preview.querySelectorAll('[data-line]')].filter((n) => Number(n.dataset.line) <= line && !n.closest('.embed'));
      const target = (i >= 0 && boxes[i]) || blocks[blocks.length - 1];
      if (!target) return;
      syncLock = Date.now() + 600;
      const top = target.getBoundingClientRect().top - els.previewPane.getBoundingClientRect().top + els.previewPane.scrollTop;
      els.previewPane.scrollTop = Math.max(0, top - els.previewPane.clientHeight / 3);
      target.classList.add('task-flash');
      setTimeout(() => target.classList.remove('task-flash'), 1800);
    }
  }

  // Sem ligação, ou numa nota com alterações por enviar: a mudança junta-se ao que está neste dispositivo
  // (nota criada sem ligação, ou rascunho que segue para o servidor quando houver ligação, com deteção de conflitos)
  async function completeLocal(t, done) {
    const p = t.path;
    if (isCifrada(p)) throw new Error(I18N.t('app.vistas.tarefaCifrada', { nome: t.name }));
    if (shownInOther(p)) throw new Error(I18N.t('app.vistas.tarefaAberta', { nome: t.name }));
    const cur = await localContent(p, await offlineCache());
    if (!cur) throw new Error(I18N.t('app.vistas.tarefaNaoGuardada', { nome: t.name }));
    const r = MarktonTarefas.setDone(cur.content, { line: t.line, text: t.text, done });
    if (!r) throw Object.assign(new Error(I18N.t('app.vistas.tarefaNotaMudou')), { status: 409 });
    if (!r.changed) return;
    const tab = tabOf(p);
    if (isPending(p)) setPending(p, r.content);
    else {
      store.set(DRAFT_PREFIX + p, { content: r.content, base: cur.base });
      if (tab) tab.dirty = true;
    }
    if (tab) tab.snap = null; // volta a ser lida (com esta alteração) ao mudar para ela
    embedCache.delete(p);
    markTabs();
    if (!els.body.classList.contains('offline')) syncOutbox();
  }

  // Marca (ou desmarca) uma tarefa: altera a nota no servidor, que confirma que a linha ainda é essa tarefa
  async function toggleTask(t, done, box) {
    const p = t.path;
    const tab = tabOf(p);
    const fail = (msg) => { if (box) { box.checked = t.done; box.disabled = false; } toast(msg, 'error'); };
    let ok = false;
    const applied = () => {
      if (ok) return;
      ok = true;
      tasks.seq++; // uma leitura que vinha a caminho já não conta
      t.done = done;
      t.toggled = !t.toggled;
      tasks.sig = '';
    };
    // A nota mudou no servidor: a lista, os separadores e o painel ao lado acompanham
    const noteChanged = (path, updated) => {
      embedCache.delete(path);
      if (tab) { tab.snap = null; tab.updated = updated; }
      touchListEntry(path, updated);
      refreshOther(path);
    };
    if (box) box.disabled = true;
    try {
      // Com alterações por enviar nessa nota, marcar no servidor deixava-as em conflito: junta-se a elas
      if (isPending(p) || store.get(DRAFT_PREFIX + p) || (tab && (tab.dirty || tab.conflict))) await completeLocal(t, done);
      else {
        if (shownInOther(p) && state.saving) { fail(I18N.t('app.vistas.tarefaPorGravar', { nome: t.name })); return; }
        let res = null;
        try {
          res = await api('POST', '/api/tarefas/concluir', { path: p, line: t.line, text: t.text, done });
        } catch (e) {
          if (!e.offline) throw e;
          await completeLocal(t, done);
        }
        if (res) { applied(); noteChanged(p, res.updated); }
      }
    } catch (e) {
      if (e.status === 409) { fail(I18N.t('app.vistas.tarefaMudouEntretanto')); refreshTasks(); } else fail(e.message);
      return;
    }
    applied();
    if (box && box.isConnected) {
      box.disabled = false;
      box.checked = done;
      box.closest('.task-row')?.classList.toggle('done', done);
      box.setAttribute('aria-label', I18N.t(done ? 'app.vistas.tarefaFeita' : 'app.vistas.tarefaMarcar', { tarefa: MarktonTarefas.displayText(t.text) }));
    } else renderTaskViews(); // a página foi redesenhada entretanto
    updateCalendars();
  }

  function taskRow(t, today, { note = true } = {}) {
    const label = MarktonTarefas.displayText(t.text);
    const box = el('input', { type: 'checkbox', class: 'task-box', 'aria-label': I18N.t(t.done ? 'app.vistas.tarefaFeita' : 'app.vistas.tarefaMarcar', { tarefa: label }) });
    box.checked = t.done;
    box.addEventListener('change', () => toggleTask(t, box.checked, box));
    return el('div', { class: 'task-row' + (t.done ? ' done' : ''), 'data-path': t.path, 'data-line': String(t.line) },
      el('label', { class: 'task-check' }, box),
      el('button', { class: 'task-main', title: I18N.t('app.vistas.tarefaAbrirNaLinha', { nome: t.name }), onclick: () => openTask(t) },
        el('span', { class: 'task-text', text: label }),
        t.due ? MarktonMarkdown.dueChip(t.due, asLoaded(t).done, today) : null,
        note ? el('span', { class: 'task-note', text: t.name }) : null));
  }

  /* ---------- Vistas (blocos ```vista: tabelas e listas de notas que se atualizam sozinhas) ---------- */

  // As regras das consultas estão em js/vistas.js (o mesmo ficheiro que o servidor usa). As notas vêm da lista, que
  // já traz as etiquetas e as propriedades de cada uma; as tarefas vêm do servidor (ou das notas guardadas neste
  // dispositivo, sem ligação). Da nota aberta conta o que está no editor, mesmo antes de gravar.
  const hasView = (text) => /^[ \t]*(?:`{3,}|~{3,})[ \t]*vista(?:\s|$)/m.test(text);

  // As notas mudaram (lista lida de novo, nota gravada, tarefa marcada): as vistas à mostra desenham-se outra vez
  function viewsChanged() {
    views.tasks = null;
    clearTimeout(views.timer);
    views.timer = setTimeout(() => {
      views.gen++;
      if (state.path && hasView(editor.getValue())) { editor.refreshLive(); scheduleRender(0); }
      const og = isSplit() ? otherGroup() : null;
      if (og && og.saved.path && hasView(og.editor.getValue())) { og.editor.refreshLive(); render(og); }
    }, 60);
  }
  // No texto formatado, a vista de uma nota também mostra o que se escreve nessa nota (ex.: mudar uma propriedade)
  function viewsTyped() {
    if (!liveOn()) return;
    clearTimeout(views.typing);
    views.typing = setTimeout(() => { if (state.path && hasView(editor.getValue())) { views.gen++; editor.refreshLive(); } }, 400);
  }

  function viewNotes() {
    // (as notas cifradas ficam fora das vistas: nem a que estiver aberta entra)
    const open = new Map();
    if (state.path && !state.cifrada) open.set(state.path, editor.getValue());
    const op = otherPath();
    if (op && !isCifrada(op)) open.set(op, otherGroup().editor.getValue());
    return state.docs.filter((d) => !isTemplate(d.path) && !d.cifrada).map((d) => {
      const meta = open.has(d.path) ? noteMeta(open.get(d.path)) : d;
      return { path: d.path, name: d.name, folder: d.folder, updated: d.updated, tags: meta.tags || [], props: meta.props || {} };
    });
  }
  // As tarefas do espaço ativo (as que já se leram são de um espaço: as de outro nunca servem)
  async function viewTasks() {
    const space = state.space;
    if (!views.tasks || views.tasksSpace !== space) {
      const reading = (async () => {
        try { return (await api('GET', '/api/tarefas?estado=todas&espaco=' + encodeURIComponent(space))).tasks; } catch (e) { // i18n: fixo (endereço da API)
          if (!e.offline) throw e;
          return (await localTasks(state.docs)).items;
        }
      })();
      views.tasks = reading;
      views.tasksSpace = space;
      reading.catch(() => { if (views.tasks === reading) views.tasks = null; });
    }
    const items = (await views.tasks).filter((t) => ESP.inSpace(t.path, space, state.spaces));
    if (!state.path || isTemplate(state.path) || state.cifrada) return items;
    const here = { path: state.path, name: nameOf(state.path), folder: folderOf(state.path) };
    return items.filter((t) => t.path !== state.path).concat(MarktonTarefas.parseTasks(editor.getValue()).map((t) => ({ ...here, ...t })));
  }

  // O erro fica no lugar do bloco, com a consulta por baixo
  function viewError(message, line, src) {
    return el('div', { class: 'vista vista-error' },
      el('p', { class: 'vista-error-msg' }, el('strong', { text: t('app.vistas.invalida') }), (line ? t('app.vistas.naLinha', { linha: line }) : '') + ': ' + message),
      el('pre', {}, el('code', { text: src })));
  }
  const viewCount = (total, shown, chave) => el('p', {
    class: 'vista-count',
    text: t(chave, { n: total }) + (shown < total ? t('app.vistas.aMostrar', { n: shown }) : '')
  });
  // Uma tarefa numa vista. Sem funções agarradas: no texto formatado o que se vê é uma cópia destes elementos,
  // por isso os cliques são tratados no documento (mais abaixo)
  function viewTaskRow(t, today) {
    const label = MarktonTarefas.displayText(t.text);
    return el('div', { class: 'task-row vista-task' + (t.done ? ' done' : ''), 'data-path': t.path, 'data-line': String(t.line), 'data-text': t.text },
      el('label', { class: 'task-check' },
        el('input', { type: 'checkbox', class: 'task-box', checked: Boolean(t.done), 'aria-label': I18N.t(t.done ? 'app.vistas.tarefaFeita' : 'app.vistas.tarefaMarcar', { tarefa: label }) })),
      el('button', { type: 'button', class: 'task-main', title: I18N.t('app.vistas.tarefaAbrirNaLinha', { nome: t.name }) },
        el('span', { class: 'task-text', text: label }),
        t.due ? MarktonMarkdown.dueChip(t.due, t.done, today) : null,
        el('span', { class: 'task-note', text: t.name })));
  }

  // O resultado de um bloco ```vista, já em elementos (ou o erro da consulta)
  async function renderView(src) {
    const parsed = MarktonVistas.parse(src);
    if (parsed.error) return viewError(parsed.error.message, parsed.error.line, src);
    const q = parsed.query;
    const today = MarktonTarefas.isoDate(new Date());
    const notes = viewNotes();
    const box = el('div', { class: 'vista vista-' + q.type });
    if (q.type === 'tarefas') {
      let items;
      try { items = await viewTasks(); } catch (e) { return viewError(t('app.vistas.semTarefasLidas', { erro: e.message }), 0, src); }
      const res = MarktonVistas.run(q, { notes, tasks: items, today, space: state.space });
      if (res.tasks.length) box.append(el('div', { class: 'task-rows' }, res.tasks.map((x) => viewTaskRow(x, today))));
      else box.append(el('p', { class: 'vista-empty', text: t('app.vistas.nenhumaTarefa') }));
      box.append(viewCount(res.total, res.tasks.length, 'app.vistas.contaTarefas'));
      return box;
    }
    // Sem pasta em «de:», a vista é do espaço ativo («de: tudo» sai dele)
    const res = MarktonVistas.run(q, { notes, today, space: state.space });
    const link = (n) => el('a', { class: 'wikilink', href: '#' + encodeURIComponent(n.path), 'data-wiki': n.path, text: n.name });
    const cell = (c, v, n) => (c.link ? link(n) : renderer.valueNode(v, { tags: c.tags }));
    const blank = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
    if (!res.rows.length) box.append(el('p', { class: 'vista-empty', text: t('app.vistas.nenhumaNota') }));
    else if (q.type === 'lista') {
      box.append(el('ul', { class: 'vista-list' }, res.rows.map((r) => el('li', {}, link(r.note),
        res.columns.map((c, i) => (c.link || blank(r.cells[i]) ? null : el('span', { class: 'vista-meta', title: c.label }, ' · ', cell(c, r.cells[i], r.note))))))));
    } else {
      box.append(el('div', { class: 'table-wrap' }, el('table', {},
        el('thead', {}, el('tr', {}, res.columns.map((c) => el('th', { text: c.label })))),
        el('tbody', {}, res.rows.map((r) => el('tr', {}, res.columns.map((c, i) => el('td', {}, cell(c, r.cells[i], r.note)))))))));
    }
    box.append(viewCount(res.total, res.rows.length, 'app.vistas.contaNotas'));
    return box;
  }

  // Marcar uma tarefa numa vista. Na nota aberta muda-se o texto no editor (grava-se como qualquer alteração);
  // nas outras, como na vista Tarefas
  async function toggleViewTask(t, done, box) {
    if (t.path !== state.path) { await toggleTask(t, done, box); return; }
    const r = MarktonTarefas.setDone(editor.getValue(), { line: t.line, text: t.text, done });
    if (!r) { box.checked = !done; toast(I18N.t('app.vistas.mudouEntretanto'), 'error'); viewsChanged(); return; }
    if (r.changed) {
      const line = editor.view.state.doc.line(t.line);
      editor.view.dispatch({ changes: { from: line.from, to: line.to, insert: r.content.split('\n')[t.line - 1] }, userEvent: 'input' });
    }
    box.closest('.task-row')?.classList.toggle('done', done);
  }
  const viewTaskOf = (row) => ({ path: row.dataset.path, name: nameOf(row.dataset.path), line: Number(row.dataset.line), text: row.dataset.text, done: row.classList.contains('done') });
  document.addEventListener('change', (e) => {
    const box = e.target instanceof Element ? e.target.closest('.vista-task .task-box') : null;
    if (box) toggleViewTask(viewTaskOf(box.closest('.vista-task')), box.checked, box);
  });
  document.addEventListener('click', (e) => {
    const main = e.target instanceof Element ? e.target.closest('.vista-task .task-main') : null;
    if (!main) return;
    e.preventDefault();
    openTask(viewTaskOf(main.closest('.vista-task')));
  });

  function setTaskFilter(patch) {
    Object.assign(tasks, patch);
    store.set(TASKS_PREF, { status: tasks.status, group: tasks.group });
    // As feitas só se pedem quando são precisas
    if (tasks.status !== 'open' && tasks.scope !== 'all') { tasks.items = null; tasks.sig = ''; renderTasks(); refreshTasks(); } else renderTasks();
  }

  let tasksUi = null;
  function buildTasksUi() {
    const radios = (label, key, options) => el('div', { class: 'choice', role: 'radiogroup', 'aria-label': label },
      options.map(([v, text]) => el('button', { role: 'radio', 'data-value': v, onclick: () => setTaskFilter({ [key]: v }) }, text)));
    const ui = {
      status: radios(t('app.vistas.tarefasEstado'), 'status', [['open', t('app.vistas.tarefasAbertas')], ['done', t('app.vistas.tarefasFeitas')], ['all', t('app.vistas.tarefasTodas')]]),
      group: radios(t('app.vistas.tarefasAgrupar'), 'group', [['date', t('app.vistas.tarefasPorData')], ['note', t('app.vistas.tarefasPorNota')]]),
      text: el('input', { type: 'search', placeholder: t('app.vistas.tarefasFiltrar'), 'aria-label': t('app.vistas.tarefasFiltrarTexto'), autocomplete: 'off', spellcheck: 'false' }),
      tag: el('select', { class: 'set-input', 'aria-label': t('app.vistas.tarefasEtiqueta') }),
      folder: el('select', { class: 'set-input', 'aria-label': t('app.vistas.tarefasPasta') }),
      note: el('p', { class: 'tasks-note', hidden: true }),
      count: el('span', { class: 'tasks-count', 'aria-live': 'polite' }),
      space: el('span', { class: 'tasks-space', hidden: true }),
      list: el('div', { class: 'tasks-list' })
    };
    ui.text.addEventListener('input', () => { tasks.text = ui.text.value; renderTasks(); });
    ui.text.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.text.value) { e.stopPropagation(); ui.text.value = ''; tasks.text = ''; renderTasks(); } });
    ui.tag.addEventListener('change', () => setTaskFilter({ tag: ui.tag.value }));
    ui.folder.addEventListener('change', () => setTaskFilter({ folder: ui.folder.value }));
    $('#tasksPage').replaceChildren(el('div', { class: 'tasks-inner' },
      el('header', { class: 'tasks-head' }, el('h1', {}, t('app.vistas.tarefasTitulo'), ui.count, ui.space), ui.status),
      el('div', { class: 'tasks-filters' },
        el('label', { class: 'search tasks-search' }, icon('i-search'), ui.text),
        ui.tag, ui.folder, ui.group),
      ui.note, ui.list));
    return ui;
  }
  // As opções de uma lista de escolha: só mexe se mudaram (para não fechar a lista aberta ao atualizar)
  function fillSelect(select, allLabel, options, value) {
    const sig = JSON.stringify([options, value]);
    if (select.dataset.sig !== sig) {
      select.dataset.sig = sig;
      select.replaceChildren(el('option', { value: '', text: allLabel }), ...options.map(([v, text]) => el('option', { value: v, text })));
    }
    select.value = value;
    select.classList.toggle('on', Boolean(value));
  }

  function renderTasks() {
    if (!atTasks()) return;
    if (!tasksUi) tasksUi = buildTasksUi();
    const ui = tasksUi;
    const T = MarktonTarefas;
    for (const [group, value] of [[ui.status, tasks.status], [ui.group, tasks.group]]) {
      for (const b of group.children) { const on = b.dataset.value === value; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }
    }
    if (ui.text.value !== tasks.text) ui.text.value = tasks.text;
    ui.space.replaceChildren(icon('i-space'), spaceLabel(state.space));
    ui.space.hidden = !state.space;
    const today = T.isoDate(new Date());
    const pool = (tasks.items || []).filter((t) => T.matchTask(asLoaded(t), { status: tasks.status }));
    // As etiquetas e as pastas que há nestas tarefas (a escolhida fica sempre na lista)
    const tags = new Map(tasks.tag ? [[tasks.tag.toLowerCase(), tasks.tag]] : []);
    const folders = new Set(tasks.folder ? [tasks.folder] : []);
    for (const t of pool) {
      for (const tag of t.tags || []) if (!tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
      for (let f = t.folder; f; f = folderOf(f)) folders.add(f);
    }
    fillSelect(ui.tag, I18N.t('app.vistas.tarefasTodasEtiquetas'), [...tags.values()].sort(collator.compare).map((x) => [x, '#' + x]), tasks.tag);
    fillSelect(ui.folder, I18N.t('app.vistas.tarefasTodasPastas'), [...folders].sort(collator.compare).map((x) => [x, x.replace(/\//g, ' / ')]), tasks.folder);
    const filtered = Boolean(tasks.tag || tasks.folder || tasks.text.trim());
    const shown = pool.filter((t) => T.matchTask(t, { tag: tasks.tag, folder: tasks.folder, text: tasks.text }));
    ui.count.textContent = tasks.items ? (filtered ? I18N.t('app.vistas.tarefasDeTotal', { n: shown.length, total: pool.length }) : I18N.numero(pool.length)) : '';
    const notes = [];
    if (tasks.local) notes.push(I18N.t('app.vistas.tarefasLocais') + (tasks.missing ? ' ' + I18N.t('app.vistas.tarefasFaltam', { n: tasks.missing }) : ''));
    if (tasks.more) notes.push(I18N.t('app.vistas.tarefasMuitas', { n: tasks.items.length }));
    ui.note.textContent = notes.join(' ');
    ui.note.hidden = !notes.length;

    const empty = (text, ...more) => el('div', { class: 'tasks-empty' }, el('p', { text }), ...more);
    if (tasks.error && !tasks.items) { ui.list.replaceChildren(empty(tasks.error, el('button', { class: 'btn', onclick: () => refreshTasks() }, I18N.t('app.vistas.tentarDeNovo')))); return; }
    if (!tasks.items) { ui.list.replaceChildren(empty(I18N.t('comum.aCarregar'))); return; }
    if (!shown.length) {
      if (filtered) {
        ui.list.replaceChildren(empty(I18N.t('app.vistas.tarefasNenhumaFiltro'),
          el('button', { class: 'btn', onclick: () => { tasks.text = ''; setTaskFilter({ tag: '', folder: '' }); } }, I18N.t('app.vistas.limparFiltros'))));
      } else if (tasks.status === 'done') ui.list.replaceChildren(empty(I18N.t('app.vistas.tarefasNenhumaFeita')));
      else {
        ui.list.replaceChildren(empty(I18N.t(tasks.status === 'open' ? 'app.vistas.tarefasNenhumaPorFazer' : 'app.vistas.tarefasNenhuma'),
          el('p', { class: 'doc-meta' }, ...nosDe('app.vistas.tarefasDica', {
            exemplo: el('code', { text: I18N.t('app.vistas.tarefasDicaExemplo') }),
            data: el('code', { text: '@' + T.addDays(today, 1) }),
            emoji: el('code', { text: '📅 ' + T.addDays(today, 1) })
          }))));
      }
      return;
    }
    const groups = [];
    if (tasks.group === 'note') {
      const by = new Map();
      for (const t of shown) { if (!by.has(t.path)) by.set(t.path, []); by.get(t.path).push(t); }
      for (const [p, list] of [...by].sort((a, b) => collator.compare(a[0], b[0]))) groups.push({ key: p, path: p, title: nameOf(p), list: list.sort((a, b) => a.line - b.line) });
    } else {
      for (const key of T.BUCKETS) {
        const list = shown.filter((t) => T.bucketOf(asLoaded(t), today) === key);
        if (list.length) groups.push({ key, title: TASK_GROUPS[key], list });
      }
    }
    ui.list.replaceChildren(...groups.map((g) => el('section', { class: 'task-group' + (g.key === 'overdue' ? ' overdue' : ''), 'data-group': g.path ? 'note' : g.key },
      el('h2', {},
        g.path
          ? el('button', { class: 'task-group-note', title: I18N.t('app.vistas.abrirNota', { nome: g.title }), onclick: () => { tasks.scroll = $('#tasksPage').scrollTop; openDoc(g.path, { pin: true }); } },
            el('span', { text: g.title }), folderOf(g.path) ? el('span', { class: 'task-group-folder', text: folderOf(g.path).replace(/\//g, ' / ') }) : null)
          : el('span', { text: g.title }),
        el('span', { class: 'count', text: String(g.list.length) })),
      el('div', { class: 'task-rows' }, g.list.map((t) => taskRow(t, today, { note: !g.path }))))));
  }

  // Página de início: as tarefas atrasadas e as de hoje (só aparece quando há tarefas por fazer nas notas)
  const TODAY_MAX = 8;
  function todayBlock() {
    const T = MarktonTarefas;
    const today = T.isoDate(new Date());
    const open = (tasks.items || []).filter((t) => !asLoaded(t).done);
    if (!open.length) return null;
    const due = open.filter((t) => t.due && t.due <= today);
    return el('section', { class: 'start-block start-today' },
      el('h2', {}, I18N.t('app.vistas.paraHoje'), due.length ? el('span', { class: 'count', text: String(due.length) }) : null),
      due.length
        ? el('div', { class: 'task-rows' }, due.slice(0, TODAY_MAX).map((t) => taskRow(t, today)))
        : el('p', { class: 'start-empty', text: I18N.t('app.vistas.nadaParaHoje') }),
      el('button', { class: 'link-btn start-more', onclick: () => goTasks() },
        due.length > TODAY_MAX ? I18N.t('app.vistas.verTodas', { n: due.length }) : I18N.t('app.vistas.todasTarefas', { n: open.length })));
  }
  $('#tasksBtn').addEventListener('click', () => goTasks());

  /* ---------- Importar ficheiros e imagens ---------- */

  const IMAGE_RE = /^(image\/(png|jpeg|gif|webp|avif)|application\/pdf)$/;
  const isPdf = (f) => f.type === 'application/pdf';
  const isMd = (f) => /\.(md|markdown|txt)$/i.test(f.name) || f.type === 'text/markdown' || f.type === 'text/plain';

  function handleFiles(files, { fromEditor = false } = {}) {
    // Um .zip é um backup (ou um .zip de notas): vai para «Repor backup»
    const zip = fromEditor ? null : files.find(isZip);
    if (zip) { restoreZip(zip); return true; }
    const imgs = files.filter((f) => IMAGE_RE.test(f.type));
    const mds = files.filter((f) => !IMAGE_RE.test(f.type) && isMd(f));
    if (!imgs.length && !mds.length) return false;
    if (imgs.length) uploadMedia(imgs);
    if (mds.length && !fromEditor) importFiles(mds);
    else if (mds.length) importFiles(mds);
    return true;
  }

  async function uploadMedia(files, ed = editor) {
    if (ed === editor && !state.path) { toast(t('app.importar.abreNota')); return; }
    // Os anexos ficam no servidor tal como são: numa nota cifrada seriam a única parte por cifrar
    if (ed === editor && state.cifrada) { toast(MEDIA_REFUSED, 'error'); return; }
    let n = 0;
    let pdfs = 0;
    for (const f of files) {
      const pdf = isPdf(f);
      const max = pdf ? 30 : 15;
      if (f.size > max * 1024 * 1024) { toast(t('app.importar.grandeDemais', { nome: f.name, max }), 'error'); continue; }
      setStatus(t(pdf ? 'app.importar.aCarregarPdf' : 'app.importar.aCarregarImagem'), 'dirty');
      try {
        const res = await fetch('/api/media', { method: 'POST', headers: { 'Content-Type': f.type }, body: f, credentials: 'same-origin' });
        const data = await res.json().catch(() => null);
        if (res.status === 401) { goLogin(); return; }
        if (!res.ok) throw new Error((data && data.error) || t('app.importar.erroHttp', { status: String(res.status) }));
        const base = f.name.replace(/\.[^.]+$/, '').replace(/[[\]\n]/g, ' ').trim();
        const alt = !base || /^image$/i.test(base) ? (pdf ? 'PDF' : t('app.importar.altImagem')) : base;
        // um PDF fica num parágrafo só dele
        ed.insert(pdf ? `\n![${alt}](${data.url})\n` : `![${alt}](${data.url})`);
        n++;
        if (pdf) pdfs++;
      } catch (e) {
        toast(navigator.onLine ? e.message : t('app.importar.semLigacao'), 'error');
      }
    }
    if (n) {
      const imgs = n - pdfs;
      toast([imgs ? t('app.importar.imagensInseridas', { n: imgs }) : '', pdfs ? t('app.importar.pdfsInseridos', { n: pdfs }) : ''].filter(Boolean).join(' '));
    }
    if (ed === editor) markDirty();
  }

  async function importFiles(files) {
    let last = null;
    let count = 0;
    const folder = currentFolder();
    for (const file of files) {
      if (!isMd(file)) continue;
      const text = await file.text();
      const base = (folder ? folder + '/' : '') + (file.name.replace(/\.(md|markdown|txt)$/i, '').replace(/\//g, ' ') || t('app.importar.nomeImportado'));
      for (let i = 1; i <= 50; i++) {
        const p = i === 1 ? base : `${base} (${i})`;
        try { last = await createDoc(p, text); count++; break; } catch (e) { if (e.status !== 409) { toast(e.message, 'error'); break; } }
      }
    }
    if (!count) { toast(t('app.importar.nenhumMd')); return; }
    toast(t('app.importar.importados', { n: count }));
    if (last) await openDoc(last);
    closeDrawer();
  }

  /* ---------- Importar uma pasta inteira (com subpastas e imagens) ---------- */

  const IMPORT_MD = /\.(md|markdown|txt)$/i;
  const IMPORT_IMG = /\.(png|jpe?g|gif|webp|avif)$/i;
  const IMG_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };

  // Percorre entradas largadas (FileSystemEntry), ignorando ficheiros e pastas ocultos (.git, .obsidian, …)
  async function collectEntries(entries) {
    const out = [];
    async function visit(entry, prefix) {
      if (entry.name.startsWith('.')) return;
      const rel = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.isFile) {
        try { out.push({ rel, file: await new Promise((res, rej) => entry.file(res, rej)) }); } catch { /* ilegível */ }
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        for (;;) {
          const batch = await new Promise((res, rej) => reader.readEntries(res, rej)).catch(() => []);
          if (!batch.length) break;
          for (const child of batch) await visit(child, rel);
        }
      }
    }
    for (const en of entries) await visit(en, '');
    return out;
  }

  // Caminho relativo normalizado ("a/./b/../c.png" -> "a/c.png")
  function joinRel(dir, href) {
    const parts = (dir ? dir.split('/') : []).concat(href.split('/'));
    const out = [];
    for (const p of parts) {
      if (!p || p === '.') continue;
      if (p === '..') out.pop(); else out.push(p);
    }
    return out.join('/');
  }

  async function importTree(list, base = '') {
    const mds = list.filter((f) => IMPORT_MD.test(f.rel)).sort((a, b) => a.rel.localeCompare(b.rel));
    const images = new Map(list.filter((f) => IMPORT_IMG.test(f.rel)).map((f) => [f.rel.toLowerCase(), f]));
    const byName = new Map();
    for (const f of images.values()) { const n = nameOf(f.rel).toLowerCase(); if (!byName.has(n)) byName.set(n, f); }
    const skipped = list.length - mds.length - images.size;
    if (!mds.length) { toast(t('app.importar.pastaSemNotas'), 'error'); return; }

    const uploaded = new Map();
    let imgCount = 0;
    async function upload(f) {
      if (uploaded.has(f.rel)) return uploaded.get(f.rel);
      let url = null;
      if (f.file.size <= 15 * 1024 * 1024) {
        const ext = f.rel.split('.').pop().toLowerCase();
        try {
          const res = await fetch('/api/media', { method: 'POST', headers: { 'Content-Type': f.file.type || IMG_TYPES[ext] }, body: f.file, credentials: 'same-origin' });
          if (res.status === 401) { goLogin(); throw new Error('401'); }
          if (res.ok) { url = (await res.json()).url; imgCount++; }
        } catch { /* fica a ligação original */ }
      }
      uploaded.set(f.rel, url);
      return url;
    }
    const lookup = (dir, href) => {
      let h = href.trim().replace(/^<|>$/g, '');
      if (/^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('/') || h.startsWith('#')) return null;
      try { h = decodeURI(h); } catch { /* deixa */ }
      h = h.split(/[?#]/)[0];
      return images.get(joinRel(dir, h).toLowerCase()) || null;
    };

    const created = [];
    const folders = new Set();
    let tooBig = 0;
    let n = 0;
    for (const f of mds) {
      n++;
      setStatus(t('app.importar.aImportar', { n, total: mds.length }), 'dirty');
      if (f.file.size > 5 * 1024 * 1024) { tooBig++; continue; }
      let text = await f.file.text();
      const dir = folderOf(f.rel);
      // Imagens: ![alt](rel), <img src="rel"> e ![[nome.png]] (Obsidian) passam a apontar para as imagens importadas
      const jobs = [];
      for (const m of text.matchAll(/!\[([^\]]*)\]\((<[^>]+>|[^)\s]+)(\s+"[^"]*")?\)/g)) { const img = lookup(dir, m[2]); if (img) jobs.push([m[0], img, (url) => `![${m[1]}](${url})`]); }
      for (const m of text.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) { const img = lookup(dir, m[1]); if (img) jobs.push([m[0], img, (url) => m[0].replace(m[1], url)]); }
      for (const m of text.matchAll(/!\[\[([^[\]|#]+)(?:\|[^[\]]*)?\]\]/g)) {
        const img = lookup(dir, m[1]) || byName.get(nameOf(m[1].trim()).toLowerCase());
        if (img) jobs.push([m[0], img, (url) => `![${nameOf(m[1]).replace(/\.[^.]+$/, '')}](${url})`]);
      }
      for (const [match, img, build] of jobs) {
        const url = await upload(img);
        if (url) text = text.split(match).join(build(url));
      }
      // Pastas: base + caminho relativo (máximo 4 níveis; o resto junta-se no último)
      let segs = (base ? base.split('/') : []).concat(dir ? dir.split('/') : []);
      if (segs.length > 4) segs = segs.slice(0, 3).concat(segs.slice(3).join(' - '));
      const folder = segs.join('/');
      const name = nameOf(f.rel).replace(IMPORT_MD, '') || t('app.importar.nomeImportado');
      for (let i = 1; i <= 50; i++) {
        try {
          created.push(await createDoc(childPath(folder, i === 1 ? name : `${name} (${i})`), text));
          if (folder) folders.add(folder);
          break;
        } catch (e) {
          if (e.status !== 409) { tooBig++; break; }
        }
      }
    }
    for (const fo of folders) expandTo(fo + '/x');
    await loadList().catch(() => {});
    const allFolders = new Set();
    for (const fo of folders) { let x = fo; while (x) { allFolders.add(x); x = folderOf(x); } }
    const parts = [t('app.importar.resumoNotas', { n: created.length })];
    if (imgCount) parts.push(t('app.importar.resumoImagens', { n: imgCount }));
    const ignored = skipped + tooBig;
    toast(parts.join(', ') + (allFolders.size ? t('app.importar.resumoPastas', { n: allFolders.size }) : '') + '.' + (ignored ? t('app.importar.ignorados', { n: ignored }) : ''));
    if (created[0]) await openDoc(created[0]); else setStatus('');
    closeDrawer();
  }

  async function importDroppedEntries(entries, base) {
    setStatus(t('app.importar.aLerPasta'), 'dirty');
    const list = await collectEntries(entries);
    await importTree(list, base);
  }

  /* ---------- Histórico de versões ---------- */

  // Diferenças por linha (Myers), com prefixo/sufixo comuns removidos
  function diffLines(a, b) {
    let pre = 0;
    while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
    let suf = 0;
    while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
    const A = a.slice(pre, a.length - suf);
    const B = b.slice(pre, b.length - suf);
    const n = A.length; const m = B.length; const max = n + m;
    if (max > 8000) return null;
    const off = max + 1;
    const v = new Int32Array(2 * max + 3);
    const trace = [];
    let found = -1;
    outer: for (let d = 0; d <= max; d++) {
      trace.push(v.slice());
      for (let k = -d; k <= d; k += 2) {
        let x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && A[x] === B[y]) { x++; y++; }
        v[off + k] = x;
        if (x >= n && y >= m) { found = d; break outer; }
      }
      if (d > 2500) return null;
    }
    const ops = [];
    let x = n; let y = m;
    for (let d = found; d >= 0; d--) {
      const vv = trace[d];
      const k = x - y;
      const pk = (k === -d || (k !== d && vv[off + k - 1] < vv[off + k + 1])) ? k + 1 : k - 1;
      const px = vv[off + pk]; const py = px - pk;
      while (x > px && y > py) { ops.push({ t: ' ', s: A[x - 1] }); x--; y--; }
      if (d > 0) { if (x === px) ops.push({ t: '+', s: B[y - 1] }); else ops.push({ t: '-', s: A[x - 1] }); }
      x = px; y = py;
    }
    ops.reverse();
    return [...a.slice(0, pre).map((s) => ({ t: ' ', s })), ...ops, ...a.slice(a.length - suf).map((s) => ({ t: ' ', s }))];
  }

  function renderDiff(oldText, newText) {
    const ops = diffLines(oldText.split('\n'), newText.split('\n'));
    if (!ops) return el('p', { class: 'doc-empty', text: t('app.historico.grandeDemais') });
    if (!ops.some((o) => o.t !== ' ')) return el('p', { class: 'doc-empty', text: t('app.historico.igual') });
    const box = el('div', { class: 'diff' });
    const CONTEXT = 3;
    let i = 0;
    while (i < ops.length) {
      if (ops[i].t === ' ') {
        let j = i;
        while (j < ops.length && ops[j].t === ' ') j++;
        const run = j - i;
        const head = i === 0 ? 0 : CONTEXT;
        const tail = j === ops.length ? 0 : CONTEXT;
        if (run > head + tail + 1) {
          for (let k = i; k < i + head; k++) box.append(el('div', { class: 'd-eq', text: ops[k].s || ' ' }));
          box.append(el('div', { class: 'd-skip', text: t('app.historico.linhasIguais', { n: run - head - tail }) }));
          for (let k = j - tail; k < j; k++) box.append(el('div', { class: 'd-eq', text: ops[k].s || ' ' }));
        } else {
          for (let k = i; k < j; k++) box.append(el('div', { class: 'd-eq', text: ops[k].s || ' ' }));
        }
        i = j;
      } else {
        box.append(el('div', { class: ops[i].t === '+' ? 'd-add' : 'd-del', text: ops[i].s || ' ' }));
        i++;
      }
    }
    return box;
  }

  async function showHistory() {
    if (!state.path) return;
    if (state.locked) { toast(t('app.historico.desbloqueia')); return; }
    if (state.dirty) await saveNow();
    const p = state.path;
    let versions;
    try { versions = await api('GET', docUrl(p) + '/historico'); } catch (e) { toast(e.message, 'error'); return; }
    const list = el('div', { class: 'h-list', role: 'listbox', 'aria-label': t('app.historico.versoes') });
    const view = el('div', { class: 'h-view' });
    const root = el('div', { class: 'history' }, list, view);
    if (!versions.length) {
      openPanel(t('app.historico.titulo'), el('p', { class: 'doc-empty', text: t('app.historico.vazio') }), 'narrow');
      return;
    }
    let mode = 'diff';
    let current = null;
    const cache = new Map();
    async function show(v, btn) {
      list.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
      current = v;
      view.replaceChildren(el('p', { class: 'doc-empty', text: t('comum.aCarregar') }));
      let data = cache.get(v.id);
      if (!data) {
        try { data = await api('GET', docUrl(p) + '/historico/' + v.id); cache.set(v.id, data); } catch (e) { view.replaceChildren(el('p', { class: 'doc-empty', text: e.message })); return; }
      }
      if (current !== v) return;
      // As versões de uma nota cifrada são ficheiros cifrados: leem-se com a chave que este separador tem em memória
      // (uma versão de antes de a nota mudar de nome ou de pasta foi cifrada para o caminho de então: abre-se com
      // esse caminho, e diz-se qual era; restaurá-la grava-a de novo, cifrada para o caminho atual e com o contador
      // seguinte, como qualquer outra gravação)
      if (data.text === undefined) {
        let text = data.content;
        data.from = null;
        if (CIF.isEncrypted(text)) {
          try {
            const was = CIF.info(text).path || p;
            text = await CIF.decryptWith(vault.get(p), text, { path: was });
            if (!CIF.samePath(was, p)) data.from = was;
          } catch { text = null; }
        }
        data.text = text;
        if (current !== v) return;
      }
      if (data.text === null) {
        view.replaceChildren(el('p', { class: 'doc-empty', text: t(state.cifrada ? 'app.historico.outraFrase' : 'app.historico.eraCifrada') }));
        return;
      }
      const tabs = el('div', { class: 'seg small' },
        el('button', { 'aria-pressed': String(mode === 'diff'), onclick: () => { mode = 'diff'; show(v, btn); } }, t('app.historico.diferencas')),
        el('button', { 'aria-pressed': String(mode === 'text'), onclick: () => { mode = 'text'; show(v, btn); } }, t('app.historico.verTexto')));
      const restore = el('button', { class: 'btn primary', onclick: () => restoreVersion({ updated: data.updated, content: data.text }) }, icon('i-history'), t('app.historico.restaurarEsta'));
      const legend = el('span', { class: 'h-legend' }, el('i', { class: 'add' }), t('app.historico.atual'), el('i', { class: 'del' }), t('app.historico.estaVersao'));
      const body = mode === 'diff' ? renderDiff(data.text, editor.getValue()) : el('pre', { class: 'h-text', text: data.text });
      const from = data.from ? el('p', { class: 'share-intro', text: t('app.historico.gravadaEm', { caminho: data.from.replace(/\//g, ' / ') }) }) : '';
      view.replaceChildren(el('div', { class: 'h-tools' }, tabs, mode === 'diff' ? legend : '', restore), from, body);
    }
    versions.forEach((v, i) => {
      const b = el('button', { role: 'option', onclick: () => show(v, b) },
        el('span', { class: 'doc-name', text: dateTimeFmt.format(new Date(v.updated)) }),
        el('span', { class: 'doc-meta', text: `${ago(v.updated)} · ${kb(v.size)}` }));
      list.append(b);
      if (i === 0) setTimeout(() => show(v, b));
    });
    openPanel(t('app.historico.titulo'), root, 'wide');
  }

  async function restoreVersion(data) {
    const ok = await ask({ title: t('app.historico.restaurarTitulo'), text: t('app.historico.restaurarTexto', { data: dateTimeFmt.format(new Date(data.updated)) }), ok: t('app.historico.restaurar') });
    if (!ok || state.locked) return;
    closePanel();
    state.keepVersion = true;
    editor.applyText(data.content);
    toast(t('app.historico.restaurada'));
  }

  /* ---------- Partilha pública ---------- */

  async function showShare() {
    if (!state.path) return;
    if (state.cifrada) { toast(t('app.partilha.cifrada'), 'error'); return; }
    const p = state.path;
    const listBox = el('div', { class: 'share-list' });
    const linkOf = (id) => location.origin + '/p/' + id;
    async function refresh() {
      let links = [];
      try { links = await api('GET', docUrl(p) + '/partilhas'); } catch (e) { listBox.replaceChildren(el('p', { class: 'doc-empty', text: e.message })); return; }
      if (!links.length) { listBox.replaceChildren(el('p', { class: 'doc-empty', text: t('app.partilha.nenhuma') })); return; }
      listBox.replaceChildren(...links.sort((a, b) => b.created - a.created).map((l) => {
        const input = el('input', { class: 'share-url', readonly: true, value: linkOf(l.id), 'aria-label': t('app.partilha.ligacaoPublica'), onfocus: (e) => e.target.select() });
        return el('div', { class: 'share-item' },
          input,
          el('div', { class: 'share-meta' },
            el('span', { text: l.exp ? t('app.partilha.expira', { quando: ago(l.exp), data: dateTimeFmt.format(new Date(l.exp)) }) : t('app.partilha.semValidade') }),
            el('span', { class: 'share-btns' },
              el('button', { class: 'btn', onclick: async () => toast((await copyText(linkOf(l.id))) ? t('app.partilha.copiada') : t('app.partilha.naoCopiou')) }, icon('i-copy'), t('comum.copiar')),
              el('button', { class: 'btn danger-outline', onclick: async () => { try { await api('DELETE', '/api/partilhas/' + l.id); toast(t('app.partilha.revogada')); refresh(); } catch (e) { toast(e.message, 'error'); } } }, icon('i-trash'), t('app.partilha.revogar')))));
      }));
    }
    const select = el('select', { id: 'shareDays', 'aria-label': t('app.partilha.validade') },
      el('option', { value: '1' }, t('app.partilha.dias', { n: 1 })), el('option', { value: '7', selected: true }, t('app.partilha.dias', { n: 7 })), el('option', { value: '30' }, t('app.partilha.dias', { n: 30 })),
      el('option', { value: '90' }, t('app.partilha.dias', { n: 90 })), el('option', { value: '365' }, t('app.partilha.umAno')), el('option', { value: '0' }, t('app.partilha.semValidade')));
    const create = el('button', {
      class: 'btn primary', onclick: async () => {
        try {
          if (state.dirty) await saveNow();
          const s = await api('POST', docUrl(p) + '/partilhas', { dias: Number(select.value) });
          await refresh();
          toast((await copyText(linkOf(s.id))) ? t('app.partilha.criadaCopiada') : t('app.partilha.criada'));
        } catch (e) { toast(e.message, 'error'); }
      }
    }, icon('i-share'), t('app.partilha.criar'));
    const root = el('div', { class: 'share' },
      el('p', { class: 'share-intro', text: t('app.partilha.intro') }),
      el('div', { class: 'share-create' }, el('label', { for: 'shareDays', text: t('app.partilha.validade') }), select, create),
      listBox);
    openPanel(t('app.partilha.titulo', { nome: nameOf(p) }), root, 'narrow');
    refresh();
  }

  /* ---------- Lixo ---------- */

  function showTrash() { goSettings('lixo'); }

  function trashContent() {
    const listBox = el('div', { class: 'trash-list' });
    async function refresh() {
      let data;
      try { data = await api('GET', '/api/lixo?espaco=' + encodeURIComponent(state.space)); } catch (e) { listBox.replaceChildren(el('p', { class: 'doc-empty', text: e.message })); return; }
      intro.textContent = t('app.lixo.intro', { espaco: spaceLabel(state.space) }) + ' ' + (data.days ? t('app.lixo.dias', { n: data.days }) : t('app.lixo.semPrazo'));
      emptyBtn.disabled = !data.items.length;
      if (!data.items.length) { listBox.replaceChildren(el('p', { class: 'doc-empty', text: t('app.lixo.vazio') })); return; }
      listBox.replaceChildren(...data.items.map((it) => el('div', { class: 'trash-item' },
        icon(it.kind === 'folder' ? 'i-folder' : 'i-file'),
        el('div', { class: 'row-text' },
          el('span', { class: 'doc-name', text: it.espaco ? t('app.lixo.espaco', { nome: it.path }) : ESP.rel(it.path, state.space).replace(/\//g, ' / ') }),
          el('span', { class: 'doc-meta', text: t('app.lixo.apagado', { quando: ago(it.deleted) }) + (it.kind === 'folder' && it.docs ? t('app.lixo.documentos', { n: it.docs }) : '') + (it.size != null ? ` · ${kb(it.size)}` : '') })),
        el('div', { class: 'trash-btns' },
          el('button', { class: 'btn', onclick: async () => {
            try {
              const r = await restoreTrash({ trash: it.trash }, it);
              await loadList();
              toast(r.path !== it.path ? t('app.lixo.repostoComo', { nome: nameOf(r.path) }) : t('app.lixo.reposto'));
              refresh();
            } catch (e) { toast(e.message, 'error'); }
          } }, icon('i-restore'), t('app.lixo.restaurar')),
          el('button', { class: 'btn danger-outline', title: t('app.lixo.apagarDefinitivamente'), onclick: async () => {
            const ok = await ask({ title: t('app.lixo.apagarDefinitivamentePergunta'), text: t('app.lixo.semRecuperar', { caminho: it.path }), ok: t('app.lixo.apagarDefinitivamente'), danger: true });
            if (!ok) return;
            try { await api('DELETE', '/api/lixo/' + encodeURIComponent(it.trash)); refresh(); } catch (e) { toast(e.message, 'error'); }
          } }, icon('i-trash'))))));
    }
    const intro = el('p', { class: 'share-intro' });
    const emptyBtn = el('button', { class: 'btn danger-outline', onclick: async () => {
      const ok = await ask({ title: t('app.lixo.esvaziarPergunta'), text: t('app.lixo.esvaziarTexto', { espaco: spaceLabel(state.space) }), ok: t('app.lixo.esvaziar'), danger: true });
      if (!ok) return;
      try { const r = await api('DELETE', '/api/lixo?tudo=1&espaco=' + encodeURIComponent(state.space)); toast(t('app.lixo.itensApagados', { n: r.removed })); refresh(); } catch (e) { toast(e.message, 'error'); }
    } }, icon('i-trash'), t('app.lixo.esvaziarLixo'));
    refresh();
    return el('div', { class: 'share' }, el('div', { class: 'panel-tools' }, intro, emptyBtn), listBox);
  }

  // Imagens e PDF que já nada usa (nem documentos, nem versões, nem o lixo)
  function mediaContent() {
    const title = settingOpt('media').label;
    const box = mark('media', el('div', { class: 'sec-row' }, el('div', { class: 'row-text' }, el('strong', { text: title }), el('span', { class: 'doc-meta', text: t('app.lixo.aVerificar') }))));
    (async function refresh() {
      try {
        const m = await api('GET', '/api/media/limpar');
        box.replaceChildren(
          el('div', { class: 'row-text' },
            el('strong', { text: title }),
            el('span', { class: 'doc-meta', text: m.removed ? t('app.lixo.mediaSemUso', { n: m.removed, tamanho: kb(m.bytes) }) : t('app.lixo.mediaEmUso') })),
          m.removed ? el('button', { class: 'btn', onclick: async () => { try { const r = await api('POST', '/api/media/limpar'); toast(t('app.lixo.mediaApagados', { n: r.removed })); refresh(); } catch (e) { toast(e.message, 'error'); } } }, t('app.lixo.limparAgora')) : '');
      } catch { box.remove(); }
    })();
    return box;
  }

  /* ---------- Segurança e backup ---------- */

  const toBuf = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0)).buffer;
  const toB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const askPassword = (title, text = t('app.seguranca.confirmaPassword')) => ask({ title, text, value: '', ok: t('comum.confirmar'), password: true, placeholder: t('app.seguranca.password') });

  function describeUA(ua) {
    if (!ua) return t('app.seguranca.dispositivoDesconhecido');
    const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iOS' : /Windows/i.test(ua) ? 'Windows' : /Mac OS X/i.test(ua) ? 'macOS' : /Linux/i.test(ua) ? 'Linux' : '';
    const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    return os ? t('app.seguranca.browserEm', { browser: br, sistema: os }) : br;
  }

  function showCodes(codes, title = t('app.seguranca.codigosTitulo')) {
    const text = codes.join('\n');
    openPanel(title, el('div', { class: 'share' },
      el('p', { class: 'share-intro', text: t('app.seguranca.codigosIntro') }),
      el('pre', { class: 'codes', text }),
      el('div', { class: 'share-btns' },
        el('button', { class: 'btn', onclick: async () => toast((await copyText(text)) ? t('app.seguranca.codigosCopiados') : t('app.seguranca.naoCopiou')) }, icon('i-copy'), t('comum.copiar')),
        el('button', { class: 'btn', onclick: () => download(t('app.seguranca.ficheiroCodigos'), t('app.seguranca.ficheiroCodigosTitulo') + '\n\n' + text + '\n', 'text/plain;charset=utf-8') }, icon('i-download'), t('app.seguranca.descarregar')),
        el('button', { class: 'btn primary', onclick: () => showSecurity() }, t('app.seguranca.jaGuardei')))), 'narrow');
  }

  async function setupTotp() {
    const pass = await askPassword(t('app.seguranca.ativarTotp'));
    if (!pass) return;
    let data;
    try { data = await api('POST', '/api/seguranca/totp/iniciar', { pass }); } catch (e) { toast(e.message, 'error'); return; }
    const qr = qrcode(0, 'M');
    qr.addData(data.uri);
    qr.make();
    const qrBox = el('div', { class: 'qr' });
    qrBox.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true }); // SVG gerado localmente a partir do URI
    const input = el('input', { class: 'share-url code-input', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', placeholder: '123456', 'aria-label': t('app.seguranca.codigo6') });
    const go = async () => {
      try {
        const r = await api('POST', '/api/seguranca/totp/ativar', { code: input.value.trim() });
        toast(t('app.seguranca.totpAtivada'));
        if (r.recovery) showCodes(r.recovery); else showSecurity();
      } catch (e) { toast(e.message, 'error'); input.select(); }
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    openPanel(t('app.seguranca.ativarTotp'), el('div', { class: 'share' },
      el('p', { class: 'share-intro', text: t('app.seguranca.totpPasso1') }),
      qrBox,
      el('details', { class: 'manual' }, el('summary', { text: t('app.seguranca.totpManual') }),
        el('code', { class: 'secret', text: data.secret.replace(/(.{4})/g, '$1 ').trim() })),
      el('p', { class: 'share-intro', text: t('app.seguranca.totpPasso2') }),
      el('div', { class: 'share-create' }, input, el('button', { class: 'btn primary', onclick: go }, t('app.seguranca.ativar')))), 'narrow');
    input.focus();
  }

  async function addPasskey() {
    if (!window.PublicKeyCredential || !window.isSecureContext) { toast(t('app.seguranca.semPasskeys'), 'error'); return; }
    const pass = await askPassword(t('app.seguranca.adicionarPasskey'));
    if (!pass) return;
    const name = await ask({ title: t('app.seguranca.nomePasskey'), text: t('app.seguranca.nomePasskeyTexto'), value: describeUA(navigator.userAgent), ok: t('app.seguranca.continuar') });
    if (!name) return;
    try {
      const o = await api('POST', '/api/seguranca/passkeys/opcoes', { pass });
      const cred = await navigator.credentials.create({
        publicKey: {
          challenge: toBuf(o.challenge), rp: o.rp,
          user: { id: toBuf(o.user.id), name: o.user.name, displayName: o.user.displayName },
          pubKeyCredParams: o.pubKeyCredParams, timeout: o.timeout, attestation: o.attestation,
          authenticatorSelection: o.authenticatorSelection, ...(o.hints ? { hints: o.hints } : {}),
          excludeCredentials: o.excludeCredentials.map((c) => ({ type: 'public-key', id: toBuf(c.id) }))
        }
      });
      const r = await api('POST', '/api/seguranca/passkeys', {
        name,
        transports: typeof cred.response.getTransports === 'function' ? cred.response.getTransports() : [],
        credential: { attestationObject: toB64u(cred.response.attestationObject), clientDataJSON: toB64u(cred.response.clientDataJSON) }
      });
      toast(t('app.seguranca.passkeyAdicionada'));
      // Só reabre/atualiza o painel se ainda estiver aberto (não reaparece depois de o fechares)
      if (r.recovery) showCodes(r.recovery); else refreshSettings();
    } catch (e) {
      if (e && e.name === 'InvalidStateError') toast(t('app.seguranca.passkeyRepetida'), 'error');
      else if (e && e.name === 'NotAllowedError') toast(t('app.seguranca.cancelada'));
      else toast((e && e.message) || t('app.seguranca.passkeyFalhou'), 'error');
    }
  }

  function showSecurity() { closePanel(); goSettings('seguranca'); }
  const settingsSection = (title, ...children) => el('section', { class: 'sec' }, title ? el('h3', { text: title }) : null, ...children);

  // Conta: o utilizador e mudar a password (o formulário abre por baixo)
  function accountRows(user, changed) {
    const canChange = Boolean(state.session && state.session.auth);
    const form = canChange ? passwordForm(user) : null;
    const toggle = canChange ? el('button', { class: 'btn', id: 'pwToggle', 'aria-expanded': 'false', onclick: () => {
      form.hidden = !form.hidden;
      toggle.setAttribute('aria-expanded', String(!form.hidden));
      if (!form.hidden) form.querySelector('input[autocomplete="current-password"]').focus();
    } }, icon('i-key'), t('app.seguranca.mudarPassword')) : null;
    return [
      el('div', { class: 'sec-row' },
        el('span', { class: 'avatar', 'aria-hidden': 'true', text: user.slice(0, 1) }),
        el('div', { class: 'row-text' }, el('strong', { text: user }),
          el('span', { class: 'doc-meta', text: changed
            ? t('app.seguranca.passwordMudadaHa', { quando: ago(changed) })
            : t('app.seguranca.passwordDoServidor') })),
        toggle),
      form
    ];
  }

  function passwordForm(user) {
    const input = (id, auto) => el('input', { id, type: 'password', autocomplete: auto, required: true, maxlength: '256', class: 'set-input' });
    const cur = input('pwAtual', 'current-password');
    const nova = input('pwNova', 'new-password');
    const again = input('pwRepetir', 'new-password');
    const field = (label, inp, hint) => el('label', { class: 'pw-field', for: inp.id }, el('span', { class: 'pw-label', text: label }), inp, hint ? el('span', { class: 'doc-meta', text: hint }) : null);
    const msg = el('p', { class: 'pw-msg', role: 'alert' });
    const save = el('button', { class: 'btn primary', type: 'submit' }, t('app.seguranca.mudarPassword'));
    const form = el('form', { class: 'pw-form', hidden: true, novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      msg.textContent = '';
      const bad = !cur.value ? [cur, t('app.seguranca.escrevePasswordAtual')]
        : nova.value.length < 12 ? [nova, t('app.seguranca.passwordCurta')]
        : nova.value !== again.value ? [again, t('app.seguranca.passwordsDiferentes')]
        : nova.value === cur.value ? [nova, t('app.seguranca.passwordIgual')] : null;
      if (bad) { msg.textContent = bad[1]; bad[0].focus(); return; }
      save.disabled = true;
      try {
        await api('POST', '/api/seguranca/password', { atual: cur.value, nova: nova.value });
        toast(t('app.seguranca.passwordMudada'));
        refreshSettings();
      } catch (err) {
        msg.textContent = err.message;
        (err.status === 403 ? cur : nova).focus();
      } finally { save.disabled = false; }
    } },
    // para os gestores de passwords saberem de que conta é
    el('input', { type: 'text', autocomplete: 'username', value: user, readonly: true, hidden: true, 'aria-hidden': 'true', tabindex: '-1' }),
    field(t('app.seguranca.passwordAtual'), cur),
    field(t('app.seguranca.novaPassword'), nova, t('app.seguranca.novaPasswordDica')),
    field(t('app.seguranca.repetirPassword'), again),
    el('p', { class: 'doc-meta', text: t('app.seguranca.passwordAviso') }),
    msg,
    el('div', { class: 'sec-btns' }, el('button', { class: 'btn', type: 'button', onclick: () => { form.reset(); msg.textContent = ''; form.hidden = true; $('#pwToggle')?.setAttribute('aria-expanded', 'false'); } }, t('comum.cancelar')), save));
    return form;
  }

  // Todas as ligações públicas, de todas as notas
  async function sharesContent() {
    const list = await api('GET', '/api/partilhas');
    const linkOf = (id) => location.origin + '/p/' + id;
    if (!list.length) return [mark('partilhas', settingsSection('', el('p', { class: 'doc-empty', text: t('app.partilha.nenhumaNota') })))];
    const notes = new Set(list.map((l) => l.path)).size;
    return [mark('partilhas', settingsSection('',
      el('p', { class: 'share-intro', text: t('app.partilha.ativas', { n: list.length }) + (notes > 1 ? t('app.partilha.emNotas', { n: notes }) : '') + t('app.partilha.quemTiver') }),
      ...list.map((l) => {
        return el('div', { class: 'sec-row share-row' },
          icon('i-share'),
          el('div', { class: 'row-text' },
            el('button', { class: 'share-doc', title: t('app.partilha.abrirNota'), onclick: () => openDoc(l.path, { pin: true }) }, l.path.replace(/\//g, ' / ')),
            el('span', { class: 'doc-meta', text: t('app.partilha.criadaHa', { quando: ago(l.created) }) + ' · ' + (l.exp ? t('app.partilha.expiraA', { data: dateTimeFmt.format(new Date(l.exp)) }) : t('app.partilha.semValidadeMin')) })),
          el('div', { class: 'sec-btns' },
            el('button', { class: 'btn', onclick: async () => toast((await copyText(linkOf(l.id))) ? t('app.partilha.copiada') : t('app.partilha.naoCopiou')) }, icon('i-copy'), t('comum.copiar')),
            el('button', { class: 'btn danger-outline', onclick: (e) => confirmClick(e.currentTarget, e, { label: t('app.partilha.revogarPergunta'), title: t('app.partilha.revogarDica'), run: async () => {
              try { await api('DELETE', '/api/partilhas/' + l.id); toast(t('app.partilha.revogada')); refreshSettings(); } catch (err) { toast(err.message, 'error'); }
            } }) }, t('app.partilha.revogar'))));
      })))];
  }

  // Pastas dos modelos e do diário, e o modelo da nota do dia: são do espaço ativo (valem em todos os dispositivos)
  async function templatesContent() {
    await loadList().catch(() => {});
    const EVERYWHERE = t('app.modelos.todosDispositivos');
    const scopeAll = (row) => { row.querySelector('.scope')?.classList.add('all'); return row; };
    const info = spaceInfo();
    const where = t('app.modelos.doEspaco', { espaco: info.nome });
    // (`redraw`: as pastas mudam o que a secção mostra; o modelo da nota do dia já está à vista no seletor)
    async function saveSpace(patch, done, { redraw = true } = {}) {
      try {
        await api('PUT', '/api/espacos/' + encodeURIComponent(info.id), patch);
        if (info.principal) await loadConfig();
        await loadList();
        toast(done);
        if (redraw) { render(); refreshSettings(); }
        return true;
      } catch (e) { toast(e.message, 'error'); return false; }
    }
    const folderRow = (key, id, desc) => {
      const inp = el('input', { class: 'set-input', value: info[key], 'aria-label': settingOpt(id).label, spellcheck: 'false', autocomplete: 'off', list: 'setFolders' });
      const form = el('form', { class: 'set-inline', onsubmit: async (e) => {
        e.preventDefault();
        const v = inp.value.trim();
        if (v === info[key]) return;
        await saveSpace({ [key]: v }, t('app.modelos.guardado'));
      } }, inp, el('button', { class: 'btn', type: 'submit' }, t('comum.guardar')));
      return scopeAll(setRow(id, form, { desc, scope: EVERYWHERE }));
    };
    const dirs = spaceDirs();
    const tpls = templates();
    const chosen = dailyChoice();
    const select = el('select', { class: 'set-input', 'aria-label': settingOpt('modelo-diario').label, onchange: () => saveSpace({ modeloDiario: select.value && select.value !== 'nenhum' ? ESP.rel(select.value, state.space) : select.value }, t('app.modelos.guardado'), { redraw: false }) },
      el('option', { value: '' }, t('app.modelos.automatico')),
      el('option', { value: 'nenhum' }, t('app.modelos.nenhum')),
      ...tpls.map((x) => el('option', { value: x.path }, x.path.slice(dirs.modelos.length + 1).replace(/\//g, ' / '))),
      chosen && chosen !== 'nenhum' && !tpls.some((x) => x.path === chosen)
        ? el('option', { value: chosen }, t('app.modelos.naoExiste', { nome: ESP.rel(chosen, state.space) })) : null);
    select.value = chosen;
    const folders = el('datalist', { id: 'setFolders' }, ...[...new Set(state.docs.map((d) => ESP.rel(d.folder, state.space)).filter(Boolean))].sort(collator.compare).map((f) => el('option', { value: f })));
    return [
      folders,
      settingsSection(t('app.modelos.titulo'),
        folderRow('modelos', 'pasta-modelos', t('app.modelos.pastaDesc', { desc: settingOpt('pasta-modelos').desc, onde: where, n: tpls.length }))),
      settingsSection(t('app.modelos.notaDoDia'),
        folderRow('diario', 'pasta-diario', t('app.modelos.diarioDesc', { exemplo: `${info.diario}/${isoDate(new Date())}`, onde: where })),
        scopeAll(setRow('modelo-diario', select, { scope: EVERYWHERE })))
    ];
  }

  // Espaços: cada espaço tem as suas notas; criar, editar, apagar, unir e ordenar faz-se no gestor de espaços
  async function spacesContent() {
    await loadList().catch(() => {});
    const rows = state.spaceInfos.map((i) => el('div', { class: 'sec-row', 'data-space': i.pasta },
      spaceMark(i, 'big'),
      el('div', { class: 'row-text' }, el('strong', { text: i.nome }),
        el('span', { class: 'doc-meta', text: t('app.definicoes.notas', { n: ESP.scope(state.allDocs, i.pasta, state.spaces).length }) + (i.pasta === state.space ? t('app.definicoes.espacoAtivo') : '') })),
      i.pasta === state.space ? null : el('button', { class: 'btn', onclick: () => setSpace(i.pasta) }, t('app.definicoes.entrar'))));
    return [
      optSection('pastas-espaco',
        el('p', { class: 'share-intro', text: settingOpt('pastas-espaco').desc }),
        ...rows,
        el('div', { class: 'sec-row' }, el('button', { class: 'btn primary', onclick: () => openSpaceManager() }, icon('i-space'), t('app.definicoes.gerirEspacos'))))
    ];
  }

  async function securityContent() {
    const s = await api('GET', '/api/seguranca');
    const has2fa = s.totp || s.passkeys.length;
    const totpRow = el('div', { class: 'sec-row' },
      el('div', { class: 'row-text' }, el('strong', { text: t('app.seguranca.totpTitulo') }), el('span', { class: 'doc-meta', text: s.totp ? t('app.seguranca.ativa') : t('app.seguranca.totpDesc') })),
      s.totp
        ? el('button', { class: 'btn danger-outline', onclick: async () => { const pass = await askPassword(t('app.seguranca.desativarTotp')); if (!pass) return; try { await api('POST', '/api/seguranca/totp/desativar', { pass }); toast(t('app.seguranca.totpDesativada')); refreshSettings(); } catch (e) { toast(e.message, 'error'); } } }, t('app.seguranca.desativar'))
        : el('button', { class: 'btn primary', onclick: setupTotp }, t('app.seguranca.ativar')));
    const pkRows = s.passkeys.map((p) => el('div', { class: 'sec-row' },
      icon('i-key'),
      el('div', { class: 'row-text' }, el('strong', { text: p.name }), el('span', { class: 'doc-meta', text: t('app.seguranca.adicionada', { quando: ago(p.created) }) + (p.lastUsed ? t('app.seguranca.usada', { quando: ago(p.lastUsed) }) : t('app.seguranca.naoUsada')) })),
      el('button', { class: 'btn danger-outline', onclick: async () => { const pass = await askPassword(t('app.seguranca.removerNome', { nome: p.name })); if (!pass) return; try { await api('POST', '/api/seguranca/passkeys/' + encodeURIComponent(p.id) + '/remover', { pass }); toast(t('app.seguranca.passkeyRemovida')); refreshSettings(); } catch (e) { toast(e.message, 'error'); } } }, t('app.seguranca.remover'))));
    const recRow = has2fa ? secRow('recuperacao', { desc: t('app.seguranca.porUsar', { n: s.recoveryLeft }) + (s.recoveryOld ? t('app.seguranca.formatoAntigo') : s.recoveryLeft <= 3 ? t('app.seguranca.geraNovos') : '') },
      el('button', { class: 'btn', onclick: async () => { const pass = await askPassword(t('app.seguranca.gerarNovosTitulo'), t('app.seguranca.antigosDeixam')); if (!pass) return; try { const r = await api('POST', '/api/seguranca/recuperacao', { pass }); showCodes(r.codes); } catch (e) { toast(e.message, 'error'); } } }, t('app.seguranca.gerarNovos'))) : null;
    const devRows = (s.devices || []).map((d) => el('div', { class: 'sec-row' },
      icon('i-key'),
      el('div', { class: 'row-text' },
        el('strong', { text: describeUA(d.ua) + (d.current ? t('app.seguranca.esteDispositivo') : '') }),
        el('span', { class: 'doc-meta', text: t('app.seguranca.lembrado', { quando: ago(d.created), data: dateTimeFmt.format(new Date(d.exp)) }) + (d.lastUsed ? t('app.seguranca.entrouPasskey', { quando: ago(d.lastUsed) }) : '') })),
      el('button', { class: 'btn', onclick: async () => { try { await api('POST', '/api/seguranca/dispositivos/esquecer', { id: d.id }); toast(t('app.seguranca.dispositivoEsquecido')); refreshSettings(); } catch (e) { toast(e.message, 'error'); } } }, t('app.seguranca.esquecer'))));
    const user = state.session && state.session.user;
    return [
      s.disabledByEnv ? el('p', { class: 'warn', text: t('app.seguranca.desligado2fa') }) : null,
      user ? optSection('password', ...accountRows(user, s.passwordChanged)) : null,
      optSection('dois-passos',
        el('p', { class: 'share-intro', text: has2fa ? t('app.seguranca.ativo2fa') : t('app.seguranca.inativo2fa') }),
        totpRow,
        mark('passkeys', el('div', { class: 'sec-sub' }, el('strong', { text: settingOpt('passkeys').label }), el('button', { class: 'btn', onclick: addPasskey }, icon('i-plus'), t('app.seguranca.adicionarPasskey')))),
        ...(pkRows.length ? pkRows : [el('p', { class: 'doc-empty', text: t('app.seguranca.semPasskeysLista') })]),
        recRow),
      optSection('dispositivos',
        el('p', { class: 'share-intro', text: s.passkeys.length
          ? t('app.seguranca.lembradoDesc', { n: s.rememberDays })
          : t('app.seguranca.lembradoSemPasskey') }),
        ...(devRows.length ? devRows : [el('p', { class: 'doc-empty', text: t('app.seguranca.nenhumLembrado') })]),
        devRows.length > 1 ? el('button', { class: 'btn danger-outline', onclick: async () => { try { const r = await api('POST', '/api/seguranca/dispositivos/esquecer', { todos: true }); toast(t('app.seguranca.esquecidos', { n: r.removed })); refreshSettings(); } catch (e) { toast(e.message, 'error'); } } }, t('app.seguranca.esquecerTodos')) : null)
    ];
  }

  async function sessionsContent() {
    const s = await api('GET', '/api/seguranca');
    const via = { passkey: 'app.sessao.viaPasskey', 'passkey-dispositivo': 'app.sessao.viaPasskeyDispositivo', totp: 'app.sessao.viaTotp', recuperacao: 'app.sessao.viaRecuperacao' };
    const rows = s.sessions.map((x) => el('div', { class: 'sec-row' },
      el('div', { class: 'row-text' },
        el('strong', { text: describeUA(x.ua) + (x.current ? t('app.sessao.estaSessao') : '') }),
        el('span', { class: 'doc-meta', text: t('app.sessao.ativa', { quando: ago(x.lastSeen), ip: x.ip || t('app.sessao.ipDesconhecido'), entrou: ago(x.created) }) + (via[x.via] ? t(via[x.via]) : '') })),
      x.current ? el('span', { class: 'badge', text: t('app.sessao.atual') }) : el('button', { class: 'btn', onclick: async () => { try { await api('POST', '/api/seguranca/sessoes/terminar', { id: x.id }); toast(t('app.sessao.terminada')); refreshSettings(); } catch (e) { toast(e.message, 'error'); } } }, t('app.sessao.terminar'))));
    const exp = state.session && state.session.exp;
    return [
      optSection('sessoes-ativas',
        s.idleDays ? el('p', { class: 'share-intro', text: t('app.sessao.inativa', { n: s.idleDays }) }) : null,
        ...rows,
        s.sessions.length > 1 ? el('button', { class: 'btn danger-outline', onclick: async () => { try { const r = await api('POST', '/api/seguranca/sessoes/terminar', { outras: true }); toast(t('app.sessao.terminadas', { n: r.removed })); refreshSettings(); } catch (e) { toast(e.message, 'error'); } } }, t('app.sessao.terminarOutras')) : null),
      settingsSection(t('app.sessao.esteDispositivo'), secRow('sair', { desc: (exp ? t('app.sessao.expiraA', { data: dateTimeFmt.format(new Date(exp)) }) : '') + settingOpt('sair').desc },
        el('button', { class: 'btn danger-outline', onclick: logout }, icon('i-logout'), t('app.sessao.terminarSessao'))))
    ];
  }

  /* ---------- Integrações: tokens de API para os agentes (API em /api/v1, servidor MCP em /mcp) ---------- */

  const SCOPE_LABEL = { read: t('app.integracoes.soLeitura'), write: t('app.integracoes.leituraEscrita') };
  const mcpCommand = (token) => `claude mcp add --transport http markton ${location.origin}/mcp --header "Authorization: Bearer ${token}"`;
  const copyBtn = (label, text, done) => el('button', { class: 'btn', type: 'button', onclick: async () => toast((await copyText(text)) ? done : t('app.integracoes.naoCopiou')) }, icon('i-copy'), label);

  // O token acabado de criar: é a única vez que aparece
  function showToken(tk) {
    const cmd = mcpCommand(tk.token);
    openPanel(t('app.integracoes.tokenCriado'), el('div', { class: 'share' },
      el('p', { class: 'share-intro', text: t('app.integracoes.copiaAgora', { nome: tk.name }) }),
      el('code', { class: 'secret token-text', id: 'tokenValue', text: tk.token }),
      el('div', { class: 'share-btns' }, copyBtn(t('app.integracoes.copiarToken'), tk.token, t('app.integracoes.tokenCopiado'))),
      el('p', { class: 'share-intro', text: t('app.integracoes.ligarClaude') }),
      el('code', { class: 'secret token-text', id: 'tokenCommand', text: cmd }),
      el('div', { class: 'share-btns' },
        copyBtn(t('app.integracoes.copiarComando'), cmd, t('app.integracoes.comandoCopiado')),
        el('button', { class: 'btn primary', type: 'button', onclick: () => closePanel() }, t('app.integracoes.jaGuardei')))), 'narrow');
  }

  async function integrationsContent() {
    if (!(state.session && state.session.auth)) {
      return [settingsSection('', el('p', { class: 'doc-empty', text: t('app.integracoes.desligadas') }))];
    }
    const data = await api('GET', '/api/seguranca/tokens');
    await loadList().catch(() => {});
    const name = el('input', { class: 'set-input', id: 'tokenName', maxlength: '60', placeholder: t('app.integracoes.nomePlaceholder'), 'aria-label': t('app.integracoes.nomeToken'), autocomplete: 'off', spellcheck: 'false' });
    const scope = el('select', { class: 'set-input', id: 'tokenScope', 'aria-label': t('app.integracoes.permissao') },
      el('option', { value: 'read' }, SCOPE_LABEL.read), el('option', { value: 'write' }, SCOPE_LABEL.write));
    // Um token pode ver todos os espaços, ou só um (e nunca vê nem escreve fora dele)
    const space = el('select', { class: 'set-input', id: 'tokenSpace', 'aria-label': t('app.integracoes.espacosToken') },
      el('option', { value: '' }, t('app.integracoes.todosEspacos')), ...state.spaceInfos.map((i) => el('option', { value: i.id }, t('app.integracoes.soEspaco', { nome: i.nome }))));
    const spaceName = (id) => { const i = state.spaceInfos.find((x) => x.id === id); return i ? i.nome : null; };
    const form = el('form', { class: 'token-form', onsubmit: async (e) => {
      e.preventDefault();
      const n = name.value.trim();
      if (!n) { toast(t('app.integracoes.daNome'), 'error'); name.focus(); return; }
      const pass = await askPassword(t('app.integracoes.criarTokenTitulo'));
      if (!pass) return;
      try {
        const tk = await api('POST', '/api/seguranca/tokens', { pass, name: n, scope: scope.value, ...(space.value ? { espaco: space.value } : {}) });
        await renderSettings();
        showToken(tk);
      } catch (err) { toast(err.message, 'error'); }
    } }, name, scope, space, el('button', { class: 'btn primary', type: 'submit' }, icon('i-plus'), t('app.integracoes.criarToken')));
    const rows = data.tokens.map((tk) => el('div', { class: 'sec-row token-row' },
      icon('i-key'),
      el('div', { class: 'row-text' }, el('strong', { text: tk.name }),
        el('span', { class: 'doc-meta', text: t('app.integracoes.criadoHa', { quando: ago(tk.created) }) + ' · ' + (tk.lastUsed ? t('app.integracoes.usadoHa', { quando: ago(tk.lastUsed) }) : t('app.integracoes.naoUsado')) })),
      tk.espaco ? el('span', { class: 'badge space-badge', title: t('app.integracoes.soEsteEspaco'), text: spaceName(tk.espaco) ? t('app.integracoes.so', { nome: spaceName(tk.espaco) }) : t('app.integracoes.espacoApagado') }) : null,
      el('span', { class: 'badge', text: SCOPE_LABEL[tk.scope] }),
      el('button', { class: 'btn danger-outline', onclick: async () => {
        const pass = await askPassword(t('app.integracoes.revogarNome', { nome: tk.name }), t('app.integracoes.revogarTexto'));
        if (!pass) return;
        try { await api('POST', '/api/seguranca/tokens/' + encodeURIComponent(tk.id) + '/revogar', { pass }); toast(t('app.integracoes.revogado')); refreshSettings(); } catch (err) { toast(err.message, 'error'); }
      } }, t('app.integracoes.revogar'))));
    const example = mcpCommand('<token>');
    return [
      settingsSection('', setRow('documentacao',
        el('a', { class: 'btn', id: 'apiDocsLink', href: HELP_HASH, onclick: (e) => { e.preventDefault(); goHelp(); } }, icon('i-book'), t('app.integracoes.documentacao')), { scope: null })),
      optSection('tokens',
        el('p', { class: 'share-intro', text: t('app.integracoes.intro') }),
        ...(rows.length ? rows : [el('p', { class: 'doc-empty', text: t('app.integracoes.semTokens') })]),
        data.tokens.length >= data.max ? el('p', { class: 'doc-meta', text: t('app.integracoes.limite', { n: data.max }) }) : form),
      settingsSection(t('app.integracoes.ligarAgentes'),
        setRow('claude-code', copyBtn(t('comum.copiar'), example, t('app.integracoes.comandoCopiado')), { scope: null }),
        el('code', { class: 'secret token-text', text: example }),
        setRow('mcp', null, { desc: t('app.integracoes.mcpDesc', { url: `${location.origin}/mcp` }), scope: null }),
        setRow('api-rest', null, { desc: t('app.integracoes.apiDesc', { url: `${location.origin}/api/v1`, n: data.rate }), scope: null }))
    ];
  }

  // O backup git: o repositório (URL, token, intervalo), «Testar ligação», o estado e «Fazer backup agora». A API é a de
  // lib/backup-config.js (a mesma do assistente do primeiro arranque). O token só se escreve: o servidor diz só se está
  // definido, e «Substituir» abre o campo para um novo. Configurado no ambiente do servidor, só se mostra.
  async function backupGitSection() {
    let c = null;
    try { c = await api('GET', '/api/backup/config'); } catch { c = null; }
    if (!c) return optSection('backup-git', el('p', { class: 'share-intro', text: t('app.integracoes.gitNaoConfigurado') }));
    const b = c.estado;
    const field = (label, input, hint) => el('label', { class: 'sp-field' }, el('span', { class: 'sp-label', text: label }), input, hint ? el('span', { class: 'sp-note', text: hint }) : null);
    const url = el('input', { id: 'backupUrl', class: 'sp-input', type: 'url', autocomplete: 'off', spellcheck: 'false', maxlength: '2000', value: c.url, placeholder: 'https://github.com/…/….git', disabled: c.editavel ? null : '' });
    const token = el('input', { id: 'backupToken', class: 'sp-input', type: 'password', autocomplete: 'new-password', maxlength: '1000', hidden: c.tokenDefinido ? '' : null });
    const tokenSet = c.tokenDefinido ? el('div', { class: 'sec-btns', id: 'backupTokenSet' },
      el('span', { class: 'doc-meta', text: t('app.backupGit.definido') }),
      c.editavel ? el('button', { class: 'btn', type: 'button', id: 'backupTokenReplace', onclick: () => { tokenSet.hidden = true; token.hidden = false; token.focus(); } }, t('app.backupGit.substituir')) : null) : null;
    const MINUTOS = [5, 10, 15, 30, 60, 180, 360, 720, 1440];
    if (!MINUTOS.includes(c.intervalo)) MINUTOS.push(c.intervalo);
    const every = (n) => (n % 60 === 0 ? t('app.backupGit.horas', { n: n / 60 }) : t('app.backupGit.minutos', { n }));
    const interval = el('select', { id: 'backupInterval', class: 'sp-input sp-short', disabled: c.editavel ? null : '' },
      ...MINUTOS.sort((x, y) => x - y).map((n) => el('option', { value: String(n), selected: n === c.intervalo ? '' : null, text: every(n) })));
    // O que se manda: o token só se foi escrito (sem ele, o servidor fica com o guardado, e só para o mesmo endereço)
    const typed = () => ({ url: url.value.trim(), ...(token.hidden || !token.value ? {} : { token: token.value }) });
    const busy = (btn, on, label) => { btn.disabled = on; if (label) btn.textContent = label; };
    const testBtn = el('button', { class: 'btn', type: 'button', id: 'backupTest', onclick: async () => {
      busy(testBtn, true, t('app.backupGit.aTestar'));
      try {
        const r = await api('POST', '/api/backup/config/testar', c.editavel && url.value.trim() ? typed() : {});
        toast(t('app.backupGit.ligacaoOk', { n: r.ramos }));
      } catch (e) { toast(e.message, 'error'); }
      busy(testBtn, false, t('app.backupGit.testar'));
    } }, t('app.backupGit.testar'));
    const saveBtn = c.editavel ? el('button', { class: 'btn primary', type: 'submit', id: 'backupSave' }, t('app.backupGit.guardar')) : null;
    const offBtn = c.editavel && c.fonte ? el('button', { class: 'btn danger-outline', type: 'button', id: 'backupOff', onclick: async () => {
      try { await api('DELETE', '/api/backup/config'); toast(t('app.backupGit.desligado')); } catch (e) { toast(e.message, 'error'); }
      refreshSettings();
    } }, t('app.backupGit.desligar')) : null;
    const form = el('form', { class: 'backup-form', id: 'backupForm', onsubmit: async (e) => {
      e.preventDefault();
      if (!url.value.trim()) { toast(t('app.restauroGit.semUrl'), 'error'); url.focus(); return; }
      busy(saveBtn, true);
      try {
        await api('POST', '/api/backup/config', { ...typed(), intervalo: Number(interval.value) });
        token.value = '';
        toast(t('app.backupGit.guardado'));
        refreshSettings();
      } catch (err) { toast(err.message, 'error'); busy(saveBtn, false); }
    } },
    el('p', { class: 'share-intro', text: c.editavel ? t('app.backupGit.intro') : t('app.backupGit.ambiente') }),
    c.privados ? el('p', { class: 'share-intro', id: 'backupPrivado', text: t('app.backupGit.privados') }) : null,
    field(t('app.restauroGit.url'), url),
    field(t('app.restauroGit.token'), el('div', {}, tokenSet, token), c.editavel ? t('app.backupGit.tokenNota') : null),
    field(t('app.backupGit.intervalo'), interval),
    el('div', { class: 'sec-btns' }, testBtn, saveBtn, offBtn));
    if (!b.enabled) return optSection('backup-git', form);
    const when = b.lastSuccess ? t('app.integracoes.gitUltimo', { quando: ago(b.lastSuccess) }) + ` (${dateTimeFmt.format(new Date(b.lastSuccess))})` + (b.lastCommit ? t('app.integracoes.gitCommit', { commit: b.lastCommit }) : '') : '';
    const statusText = b.lastError ? t('app.integracoes.gitErro', { erro: b.lastError }) + (when ? ' · ' + when : '') : when || t('app.integracoes.gitNuncaCorreu');
    const runBtn = el('button', { class: 'btn', id: 'backupNow', onclick: async () => {
      runBtn.disabled = true; runBtn.textContent = t('app.integracoes.gitAEnviar');
      try { const r = await api('POST', '/api/backup/git'); toast(r.lastError ? t('app.integracoes.gitFalhou', { erro: r.lastError }) : t('app.integracoes.gitFeito'), r.lastError ? 'error' : ''); } catch (e) { toast(e.message, 'error'); }
      refreshSettings();
    } }, icon('i-cloud'), t('app.integracoes.gitAgora'));
    return optSection('backup-git', form, el('div', { class: 'sec-row' + (b.lastError ? ' error' : ''), id: 'backupStatus' },
      el('div', { class: 'row-text' }, el('strong', { text: b.repo + (b.branch && b.branch !== 'main' ? ` (${b.branch})` : '') }), el('span', { class: 'doc-meta', text: statusText })),
      runBtn));
  }

  async function dataContent() {
    let st = null;
    try { st = await api('GET', '/api/estatisticas'); } catch { /* sem ligação */ }
    return [
      // A pasta de dados não está num volume persistente (lib/persistencia.js): perde-se no próximo deploy
      st && st.dados && !st.dados.persistente ? el('div', { class: 'sec-row error', id: 'dadosAviso', role: 'alert' },
        el('div', { class: 'row-text' }, el('strong', { text: t('dados.efemeroAviso') }),
          el('a', { href: 'https://github.com/rjvc/markton#keep-the-data-on-a-volume', target: '_blank', rel: 'noopener noreferrer', text: t('dados.efemeroReadme') }))) : null,
      settingsSection(t('app.definicoes.copiaDeTudo'),
        secRow('backup-zip', {}, el('button', { class: 'btn', onclick: downloadBackup }, icon('i-download'), t('app.definicoes.descarregarZip'))),
        secRow('restaurar', {}, el('button', { class: 'btn', id: 'restoreBtn', onclick: () => $('#restoreInput').click() }, icon('i-upload'), t('app.definicoes.reporZip'))),
        secRow('restaurar-git', {}, el('button', { class: 'btn', id: 'restoreGitBtn', onclick: openRestoreGit }, icon('i-cloud'), t('app.definicoes.reporGit')))),
      await backupGitSection(),
      settingsSection(t('app.definicoes.importar'),
        secRow('importar', {},
          el('div', { class: 'sec-btns' },
            el('button', { class: 'btn', onclick: () => $('#importInput').click() }, icon('i-upload'), t('app.definicoes.ficheiros')),
            el('button', { class: 'btn', onclick: () => $('#importDirInput').click() }, icon('i-folder'), t('app.definicoes.pasta'))))),
      serverSpaceSection(st)
    ];
  }

  function serverSpaceSection(st) {
    const tile = (label, value, detail) => el('div', { class: 'stat' }, el('span', { class: 'stat-value', text: value }), el('span', { class: 'stat-label', text: label }), detail ? el('span', { class: 'stat-detail', text: detail }) : null);
    return optSection('espaco',
      st ? el('div', { class: 'stats' },
        tile(t('app.definicoes.statNotas'), bytes(st.docs.bytes), t('app.definicoes.notas', { n: st.docs.count }) + (st.docs.folders ? t('app.definicoes.statEmPastas', { n: st.docs.folders }) : '')),
        tile(t('app.definicoes.statImagens'), bytes(st.images.bytes), t('app.definicoes.contaImagens', { n: st.images.count })),
        tile(t('app.definicoes.statPdf'), bytes(st.pdfs.bytes), t('app.definicoes.contaFicheiros', { n: st.pdfs.count })),
        tile(t('app.definicoes.statHistorico'), bytes(st.history.bytes), t('app.definicoes.contaVersoes', { n: st.history.count })),
        tile(t('app.definicoes.statLixo'), bytes(st.trash.bytes))) : null,
      mediaContent());
  }

  async function offlineContent() {
    const online = navigator.onLine && !els.body.classList.contains('offline');
    const pend = Object.keys(pendings()).length;
    let drafts = 0;
    try { drafts = Object.keys(localStorage).filter((k) => k.startsWith(DRAFT_PREFIX)).length; } catch { /* sem armazenamento */ }
    let notes = 0;
    let files = 0;
    try {
      notes = (await (await caches.open('markton-api')).keys()).filter((r) => /^\/api\/docs\/[^/]+$/.test(new URL(r.url).pathname)).length;
      files = (await (await caches.open('markton-media')).keys()).length;
    } catch { /* sem cache */ }
    let used = null;
    try { used = (await navigator.storage?.estimate?.())?.usage ?? null; } catch { /* sem estimativa */ }
    const waiting = [pend ? t('app.offline.notasNovas', { n: pend }) : '', drafts ? t('app.offline.alteracoes', { n: drafts }) : ''].filter(Boolean).join(t('app.offline.e'));
    return [
      settingsSection(t('app.offline.estado'),
        setRow('estado-ligacao', el('span', { class: 'badge' + (online ? ' ok' : ' warn'), text: online ? t('app.offline.badgeOnline') : t('app.offline.badgeOffline') }),
          { label: online ? t('app.offline.comLigacao') : t('app.offline.semLigacao'), desc: online ? t('app.offline.comLigacaoDesc') : t('app.offline.semLigacaoDesc'), scope: null }),
        setRow('por-enviar', waiting && online ? el('button', { class: 'btn', onclick: async () => { await syncOutbox(); await loadList().catch(() => {}); toast(t('app.offline.enviado')); refreshSettings(); } }, t('app.offline.enviarAgora')) : null,
          { desc: waiting ? t('app.offline.aEspera', { n: pend + drafts, lista: waiting }) : t('app.offline.nadaPorEnviar'), scope: null })),
      settingsSection(t('app.offline.copiaDispositivo'),
        setRow('copia-offline', toggleSwitch(t('app.offline.guardarTodas'), offlineCopyOn(), (on) => { pref.set('markton:copia-offline', on ? '1' : '0'); if (on) { prefetchSig = ''; prefetchOffline(); } })),
        setRow('guardado',
          el('div', { class: 'sec-btns' },
            el('button', { class: 'btn', disabled: !online, onclick: async () => { prefetchSig = ''; await prefetchOffline(); toast(t('app.offline.copiaAtualizada')); refreshSettings(); } }, t('app.offline.atualizarAgora')),
            el('button', { class: 'btn danger-outline', onclick: async () => {
              const ok = await ask({ title: t('app.offline.apagarCopiaPergunta'), text: t('app.offline.apagarCopiaTexto') + (offlineCopyOn() ? t('app.offline.apagarCopiaTextoTodas') : ''), ok: t('app.offline.apagarCopia'), danger: true });
              if (!ok) return;
              clearOfflineData();
              prefetchSig = '';
              toast(t('app.offline.copiaApagada'));
              setTimeout(refreshSettings, 300);
            } }, t('app.offline.apagarCopia'))),
          { desc: t('app.offline.guardadoNotas', { n: notes }) + t('app.offline.e') + t('app.offline.guardadoFicheiros', { n: files }) + (used != null ? t('app.offline.ocupados', { tamanho: bytes(used) }) : '') + '.' }))
    ];
  }
  const n2 = (x, one, many) => `${nf.format(x)} ${x === 1 ? one : many}`;

  async function aboutContent() {
    let st = null;
    try { st = await api('GET', '/api/estatisticas'); } catch { /* sem ligação */ }
    const installed = document.documentElement.classList.contains('standalone');
    return [settingsSection('',
      el('div', { class: 'about' }, brandMark(40),
        el('div', { class: 'row-text' }, el('strong', { class: 'about-name', text: 'Markton' }), el('span', { class: 'doc-meta', text: t('app.definicoes.sobreDesc') }))),
      setRow('versao', null, { desc: st ? st.version : t('app.definicoes.semServidor'), scope: null }),
      st ? setRow('servidor', null, { desc: t('app.definicoes.nodeDesde', { versao: st.node, data: dateTimeFmt.format(new Date(st.since)) }), scope: null }) : null,
      setRow('esta-app', null, { desc: t(installed ? 'app.definicoes.instalada' : 'app.definicoes.noBrowser') + ' · ' + t(navigator.serviceWorker?.controller ? 'app.definicoes.funcionaOffline' : 'app.definicoes.semOffline'), scope: null }))];
  }

  /* ---------- Definições ---------- */

  // Uma página (como a de início), com secções; endereço #/definicoes/<secção>.
  // As secções e as opções de cada uma vêm do registo (public/js/definicoes.js); aqui só se diz como se desenha cada secção.
  const DEFS = window.MarktonDefinicoes;
  const SETTINGS_RENDER = {
    aparencia: appearanceContent,
    editor: editorContent,
    modelos: templatesContent,
    espacos: spacesContent,
    seguranca: securityContent,
    partilhas: sharesContent,
    sessoes: sessionsContent,
    integracoes: integrationsContent,
    dados: dataContent,
    'sem-ligacao': offlineContent,
    lixo: async () => [mark('lixo', trashContent())],
    atalhos: async () => [mark('atalhos', shortcutsContent())],
    sobre: aboutContent
  };
  const SETTINGS = DEFS.SECCOES.map((s) => ({ id: s.id, label: s.label, icon: s.icon, render: SETTINGS_RENDER[s.id] }));
  const SETTINGS_HASH = '#/definicoes';
  const settings = { id: '', seq: 0 };
  const atSettings = () => els.body.classList.contains('at-settings');

  // Devolve true quando a secção pedida ficou desenhada (false se entretanto se pediu outra)
  async function goSettings(id) {
    // Num ecrã estreito, sem secção: a lista das secções
    if (id === undefined) id = wide.matches ? settings.id || SETTINGS[0].id : '';
    if (id && !SETTINGS.some((x) => x.id === id)) id = SETTINGS[0].id;
    if (!atSettings()) {
      await flushSave();
      closeDrawer();
      showEmpty('settings');
      clearSettingsSearch();
    }
    settings.id = id;
    history.replaceState({ markton: true, path: null, idx: nav.idx }, '', pageHash(id ? `${SETTINGS_HASH}/${id}` : SETTINGS_HASH));
    document.title = t('app.definicoes.tituloPagina');
    return renderSettings();
  }
  function refreshSettings() { if (atSettings()) renderSettings(); }

  async function renderSettings() {
    const page = $('#settingsPage');
    const seq = ++settings.seq;
    const cur = SETTINGS.find((x) => x.id === settings.id);
    const back = icon('i-chevron');
    back.classList.add('back-chev');
    const body = el('div', { class: 'settings-body' });
    const scroll = page.scrollTop;
    // A caixa de pesquisa é sempre a mesma: voltar a desenhar a página não apaga o que lá está escrito nem lhe tira o cursor
    const searching = document.activeElement === setSearch.input;
    page.classList.toggle('in-section', Boolean(cur));
    page.replaceChildren(el('div', { class: 'settings-inner' },
      el('nav', { class: 'settings-nav', 'aria-label': t('app.definicoes.seccoes') },
        el('h1', { text: t('app.definicoes.titulo') }),
        setSearch.field,
        setSearch.list),
      body));
    renderSettingsList();
    if (searching) setSearch.input.focus({ preventScroll: true });
    if (!cur) return true;
    body.append(el('header', { class: 'settings-head' },
      el('button', { class: 'icon-btn settings-back', 'aria-label': t('app.definicoes.voltar'), onclick: () => goSettings('') }, back),
      el('h2', { text: cur.label })));
    let content;
    try { content = await cur.render(); } catch (e) { content = [el('p', { class: 'doc-empty', text: e.offline ? t('app.definicoes.precisaLigacao') : e.message })]; }
    if (seq !== settings.seq) return false;
    body.append(...[].concat(content).filter(Boolean));
    page.scrollTop = scroll;
    return true;
  }

  /* ---------- Pesquisa nas Definições ---------- */

  // As opções que existem agora neste dispositivo (ex.: «Sincronizar o scroll» só num ecrã largo)
  const SETTING_WHEN = {
    largo: () => wide.matches,
    rato: () => !barDocked(),
    painel: () => infoWide.matches,
    auth: () => Boolean(state.session && state.session.auth)
  };
  const settingOptions = () => DEFS.opcoes().filter((o) => !o.quando || SETTING_WHEN[o.quando]());
  // No telemóvel, dentro de uma secção, a lista das secções (e a caixa de pesquisa) não está à vista
  const settingsNarrow = window.matchMedia('(max-width: 760px)');

  const setSearch = { items: [], sel: 0, flash: 0 };
  setSearch.input = el('input', {
    type: 'search', id: 'settingsSearch', placeholder: t('app.definicoes.procurar'), 'aria-label': t('app.definicoes.procurarNas'),
    role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'settingsList', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false',
    oninput: () => { setSearch.sel = 0; renderSettingsList(); },
    onkeydown: (e) => {
      const n = setSearch.items.length;
      if (e.key === 'ArrowDown') { e.preventDefault(); if (n) { setSearch.sel = (setSearch.sel + 1) % n; updateSettingsSel(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (n) { setSearch.sel = (setSearch.sel - 1 + n) % n; updateSettingsSel(); } }
      else if (e.key === 'Enter') { e.preventDefault(); if (n) goSettingOption(setSearch.items[setSearch.sel].id); }
      // Esc limpa a pesquisa; já vazia, larga a caixa
      else if (e.key === 'Escape') { e.preventDefault(); if (setSearch.input.value) clearSettingsSearch(); else setSearch.input.blur(); }
    }
  });
  setSearch.field = el('label', { class: 'search settings-search' }, icon('i-search'), setSearch.input, el('kbd', { class: 'only-wide', 'aria-hidden': 'true', text: '/' }));
  setSearch.list = el('div', { class: 'settings-list', id: 'settingsList' });

  function clearSettingsSearch() {
    if (!setSearch.input.value) return;
    setSearch.input.value = '';
    setSearch.sel = 0;
    renderSettingsList();
  }

  // Por baixo da caixa: as secções ou, com pesquisa, as opções encontradas («Tema · Aparência»)
  function renderSettingsList() {
    const page = $('#settingsPage');
    const q = setSearch.input.value.trim();
    setSearch.items = q ? DEFS.procurar(q, settingOptions()) : [];
    setSearch.sel = Math.min(setSearch.sel, Math.max(0, setSearch.items.length - 1));
    setSearch.input.setAttribute('aria-expanded', String(Boolean(q)));
    if (!q) {
      setSearch.input.removeAttribute('aria-activedescendant');
      setSearch.list.replaceChildren(...SETTINGS.map((x) => el('button', {
        class: 'settings-link' + (x.id === settings.id ? ' active' : ''), 'data-section': x.id, 'aria-current': x.id === settings.id ? 'page' : null,
        onclick: () => { page.scrollTop = 0; goSettings(x.id); }
      }, icon(x.icon), el('span', { text: x.label }))));
      return;
    }
    if (!setSearch.items.length) {
      setSearch.input.removeAttribute('aria-activedescendant');
      setSearch.list.replaceChildren(el('p', { class: 'settings-none', role: 'status', text: t('app.definicoes.nenhuma') }));
      return;
    }
    setSearch.list.replaceChildren(el('ul', { class: 'settings-results', role: 'listbox', 'aria-label': t('app.definicoes.encontradas') },
      ...setSearch.items.map((o, i) => el('li', {
        role: 'option', id: 'set-res-' + i, 'data-result': o.id, 'aria-selected': String(i === setSearch.sel),
        onclick: () => goSettingOption(o.id),
        onmousemove: () => { if (setSearch.sel !== i) { setSearch.sel = i; updateSettingsSel(false); } }
      }, icon(o.seccao.icon), el('span', { class: 'res-text' }, el('span', { class: 'res-name', text: o.label }), ' ', el('span', { class: 'res-sec', text: '· ' + o.seccao.label }))))));
    updateSettingsSel(false);
  }

  function updateSettingsSel(scroll = true) {
    setSearch.list.querySelectorAll('[role="option"]').forEach((li, i) => li.setAttribute('aria-selected', String(i === setSearch.sel)));
    const cur = setSearch.list.querySelector('#set-res-' + setSearch.sel);
    if (cur) setSearch.input.setAttribute('aria-activedescendant', cur.id); else setSearch.input.removeAttribute('aria-activedescendant');
    if (cur && scroll) cur.scrollIntoView({ block: 'nearest' });
  }

  // Ctrl+F ou "/" dentro das Definições
  async function focusSettingsSearch() {
    if (settingsNarrow.matches && settings.id) await goSettings('');
    setSearch.input.focus();
    setSearch.input.select();
  }

  // Abre a secção da opção, leva-a para o meio do ecrã e destaca-a por instantes (não a altera).
  // Se a opção não estiver na página (ex.: os códigos de recuperação antes de haver 2FA), destaca a que ela indica
  // como recurso ou, à falta dela, o primeiro bloco da secção.
  async function goSettingOption(id) {
    const o = DEFS.opcao(id);
    if (!o) return;
    clearSettingsSearch();
    if (!(await goSettings(o.seccao.id))) return;
    const body = $('#settingsPage .settings-body');
    const find = (x) => (x ? body.querySelector(`[data-opt="${x}"]`) : null);
    const target = find(o.id) || find(o.recurso) || body.querySelector('.sec, .share, .shortcuts');
    if (!target) return;
    $('#settingsPage').querySelectorAll('.opt-flash').forEach((n) => n.classList.remove('opt-flash'));
    target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center' });
    target.classList.add('opt-flash');
    clearTimeout(setSearch.flash);
    setSearch.flash = setTimeout(() => target.classList.remove('opt-flash'), 2600);
  }

  // Uma opção do registo. Um id que lá não esteja é um erro: essa opção ficava fora da pesquisa.
  function settingOpt(id) {
    const o = DEFS.opcao(id);
    if (!o) throw new Error(`Setting "${id}" is missing from the settings registry (public/js/definicoes.js).`);
    return o;
  }
  // Diz que um bloco da página é a opção `id` (é para onde a pesquisa leva)
  function mark(id, node) {
    settingOpt(id);
    node.setAttribute('data-opt', id);
    return node;
  }
  // Um bloco com título que é, todo ele, uma opção (ex.: «Verificação em dois passos»)
  function optSection(id, ...children) {
    const o = settingOpt(id);
    return mark(id, settingsSection(o.linha || o.label, ...children));
  }
  // Uma linha de uma lista (.sec-row) que é uma opção; o nome e a descrição vêm do registo, salvo se forem dados aqui
  function secRow(id, { label, desc } = {}, ...controls) {
    const o = settingOpt(id);
    return el('div', { class: 'sec-row', 'data-opt': id },
      el('div', { class: 'row-text' }, el('strong', { text: label || o.linha || o.label }), el('span', { class: 'doc-meta', text: desc === undefined ? o.desc : desc })),
      ...controls);
  }

  // Controlos: escolha entre opções, interruptor e uma linha com título, descrição e onde vale.
  // A linha é de uma opção do registo: o título e a descrição vêm de lá (label e desc trocam-nos quando dependem do estado).
  const HERE = t('app.definicoes.neste');
  function setRow(id, control, { label, desc, scope = HERE } = {}) {
    const o = settingOpt(id);
    const text = desc === undefined ? o.desc : desc;
    return el('div', { class: 'set-row', 'data-opt': id },
      el('div', { class: 'row-text' }, el('strong', { text: label || o.linha || o.label }),
        text ? el('span', { class: 'doc-meta', text }) : null,
        scope ? el('span', { class: 'scope', text: scope }) : null),
      control);
  }
  function choice(label, options, value, onChange) {
    return el('div', { class: 'choice', role: 'radiogroup', 'aria-label': label },
      ...options.filter(Boolean).map(([v, text]) => el('button', {
        role: 'radio', 'aria-checked': String(v === value), class: v === value ? 'on' : null,
        onclick: () => { if (v !== value) { onChange(v); refreshSettings(); } }
      }, text)));
  }
  // Amostras de cor (cada uma mostra o tom que tem no tema em uso)
  function swatches(label, options, value, onChange) {
    return el('div', { class: 'swatches', role: 'radiogroup', 'aria-label': label },
      ...options.map(([v, text]) => el('button', {
        class: 'swatch', role: 'radio', 'aria-checked': String(v === value), 'aria-label': text, title: text, 'data-accent': v,
        onclick: () => { if (v !== value) { onChange(v); refreshSettings(); } }
      })));
  }
  function toggleSwitch(label, on, onChange) {
    return el('button', { class: 'switch', role: 'switch', 'aria-checked': String(on), 'aria-label': label, onclick: () => { onChange(!on); refreshSettings(); } }, el('span', { class: 'knob' }));
  }

  function setTextSize(v) {
    pref.set('markton:letra', v);
    const scale = { pequena: '.92', grande: '1.1', 'muito-grande': '1.22' }[v];
    if (scale) document.documentElement.style.setProperty('--text-scale', scale); else document.documentElement.style.removeProperty('--text-scale');
    requestAnimationFrame(() => editor.refresh());
  }
  function setMeasure(v) {
    pref.set('markton:largura', v);
    const w = { estreita: '680px', larga: '1040px' }[v];
    if (w) document.documentElement.style.setProperty('--measure', w); else document.documentElement.style.removeProperty('--measure');
    requestAnimationFrame(() => editor.refresh());
  }

  async function appearanceContent() {
    return [settingsSection('',
      setRow('tema', choice(t('app.definicoes.tema'), [['light', t('app.definicoes.claro')], ['dark', t('app.definicoes.escuro')], ['auto', t('app.definicoes.automatico')]], themePref(), (v) => setThemePref(v))),
      setRow('cor', swatches(t('app.definicoes.cor'), ACCENTS, accentPref(), (v) => setAccent(v))),
      setRow('letra',
        choice(t('app.definicoes.letra'), [['pequena', t('app.definicoes.pequena')], ['normal', t('app.definicoes.normal')], ['grande', t('app.definicoes.grande')], ['muito-grande', t('app.definicoes.muitoGrande')]], pref.get('markton:letra', 'normal') || 'normal', (v) => setTextSize(v))),
      setRow('largura',
        choice(t('app.definicoes.largura'), [['estreita', t('app.definicoes.estreita')], ['normal', t('app.definicoes.normal')], ['larga', t('app.definicoes.larga')]], pref.get('markton:largura', 'normal') || 'normal', (v) => setMeasure(v))),
      // Cada língua com o nome na própria língua; mudar recarrega a app (os textos leem-se ao carregar)
      setRow('lingua', choice(t('lingua.titulo'), [['auto', t('lingua.auto')], ...I18N.LINGUAS.map((l) => [l, I18N.NOMES[l]])], I18N.preferencia(), (v) => setLanguage(v))))];
  }
  async function setLanguage(v) {
    I18N.guardar(v);
    await flushSave();
    location.reload();
  }

  async function editorContent() {
    return [
      settingsSection(t('app.definicoes.vista'),
        setRow('modo', choice(t('app.definicoes.modo'), modeList().map((m) => [m, MODES[m].name]), currentMode(), (v) => setMode(v))),
        wide.matches ? setRow('scroll', toggleSwitch(t('app.definicoes.sincronizarScroll'), Boolean(state.sync), (on) => setSync(on))) : null),
      settingsSection(t('app.definicoes.escrita'),
        SETTING_WHEN.rato() ? setRow('barra-formatacao',
          choice(t('app.definicoes.barra'), [['fixa', t('app.definicoes.barraFixa')], ['selecao', t('app.definicoes.barraSelecao')]], fixedBarOn() ? 'fixa' : 'selecao',
            (v) => { pref.set('markton:barra-formatacao', v); scheduleFormatBar(); })) : null,
        setRow('menu-inserir', toggleSwitch(t('app.definicoes.menuInserir'), slashOn(), (on) => pref.set('markton:menu-inserir', on ? '1' : '0')))),
      settingsSection(t('app.definicoes.imagens'),
        (() => {
          const row = setRow('imagens',
            choice(t('app.definicoes.imagens'), [['sempre', t('app.definicoes.sempre')], ['pedir', t('app.definicoes.pedir')], ['nunca', t('app.definicoes.nunca')]], config.imagens, async (v) => {
              try {
                config = { ...CONFIG_DEFAULTS, ...(await api('PUT', '/api/config', { imagens: v })) };
                store.set('markton:config', config);
                render();
                toast(t('app.definicoes.guardado'));
              } catch (e) { toast(e.message, 'error'); refreshSettings(); }
            }), { scope: t('app.definicoes.todos') });
          row.querySelector('.scope')?.classList.add('all');
          return row;
        })()),
      settingsSection(t('app.definicoes.aoAbrir'),
        setRow('ao-abrir',
          choice(t('app.definicoes.aoAbrir'), [['inicio', t('app.definicoes.inicio')], ['ultima', t('app.definicoes.ultima')]], pref.get('markton:ao-abrir', 'inicio') === 'ultima' ? 'ultima' : 'inicio', (v) => pref.set('markton:ao-abrir', v)))), // i18n: fixo (chave guardada)
      settingsSection(t('app.definicoes.cifradas'),
        setRow('bloqueio-cifradas',
          choice(t('app.definicoes.bloquearDepois'), LOCK_MINUTES.map((n) => [String(n), n === 60 ? t('app.definicoes.umaHora') : t('app.definicoes.minutos', { n })]), String(lockMinutes()),
            (v) => { pref.set(LOCK_KEY, v); touchActivity(); }))),
      settingsSection(t('app.definicoes.listaDocs'),
        setRow('ordenar', choice(t('app.definicoes.ordenarPor'), [['name', t('app.definicoes.nome')], ['recent', t('app.definicoes.dataAlteracao')]], state.sort, (v) => setSort(v)), { desc: null }),
        wide.matches ? setRow('lista', toggleSwitch(t('app.definicoes.mostrarLista'), !els.body.classList.contains('sidebar-collapsed'), (on) => setSidebar(!on))) : null),
      infoWide.matches ? settingsSection(t('app.definicoes.painelNota'),
        setRow('painel-nota', toggleSwitch(t('app.definicoes.mostrarPainel'), infoShown(), (on) => setInfo(on)))) : null
    ];
  }

  function accountMenu(anchor) {
    const dark = isDark();
    showPopover(anchor, [
      { icon: 'i-gear', label: t('app.definicoes.menuDefinicoes'), run: () => goSettings() },
      { icon: 'i-shield', label: t('app.definicoes.menuConta'), run: () => goSettings('seguranca') },
      { icon: 'i-trash', label: t('app.definicoes.menuLixo'), run: () => goSettings('lixo') },
      { icon: dark ? 'i-sun' : 'i-moon', label: dark ? t('app.definicoes.temaClaro') : t('app.definicoes.temaEscuro'), run: () => toggleTheme() },
      matchMedia('(hover: hover)').matches ? { icon: 'i-keyboard', label: t('app.definicoes.menuAtalhos'), run: () => showShortcuts() } : null,
      '-',
      { icon: 'i-logout', label: t('app.definicoes.menuSair'), danger: true, run: () => logout() }
    ].filter(Boolean));
  }

  /* ---------- Exportação ---------- */

  // (a tabela das propriedades leva as regras da app, em style.css: uma linha por propriedade, com a chave no máximo
  // em 35 % da largura e em duas linhas, também num ecrã estreito e na impressão)
  // i18n: fixo (CSS)
  const EXPORT_CSS = `
    body{margin:0;background:#fff;color:#1F2328}
    .sheet{max-width:820px;margin:0 auto;padding:48px 24px;font:16.5px/1.7 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:break-word}
    h1,h2,h3,h4{line-height:1.25;margin:1.6em 0 .6em}h1{font-size:2em;margin-top:0;padding-bottom:.3em;border-bottom:1px solid #E4E4E7}
    h2{font-size:1.5em;padding-bottom:.3em;border-bottom:1px solid #E4E4E7}h3{font-size:1.25em}a{color:#1D3557}
    p,ul,ol,blockquote,table,pre{margin:0 0 1em}ul,ol{padding-left:1.6em}
    li.task-list-item{list-style:none;margin-left:-1.4em}li.task-list-item input{margin:0 .55em 0 0}
    blockquote{margin-left:0;padding:.1em 0 .1em 1em;border-left:4px solid #D0D1D6;color:#5F6670}
    code{font:.86em/1.5 ui-monospace,Menlo,Consolas,monospace;padding:.15em .4em;border-radius:5px;background:#EFEFF2}
    pre{overflow-x:auto;padding:14px 16px;border-radius:8px;background:#F6F7F9;border:1px solid #E4E4E7}pre code{padding:0;background:none}
    .table-wrap{overflow-x:auto;margin:0 0 1em}table{border-collapse:collapse;font-size:.95em;margin:0}
    th,td{padding:.5em .85em;border:1px solid #D0D1D6;text-align:left}th{background:#F6F7F9}
    img{max-width:100%}.mermaid{display:flex;justify-content:center;margin:0 0 1em}.mermaid svg{max-width:100%;height:auto}
    hr{border:0;border-top:2px solid #E4E4E7;margin:2em 0}
    .code-block{border:1px solid #E4E4E7;border-radius:10px;background:#F6F7F9;overflow:hidden;margin:0 0 1em}
    .code-head{padding:8px 12px;border-bottom:1px solid #E4E4E7;font:12px ui-monospace,Menlo,monospace;color:#5F6670}
    .code-head .dots,.code-copy{display:none}.code-block pre{margin:0;border:0;border-radius:0;background:transparent}
    .wikilink.missing{color:#5F6670}
    .props{display:grid;grid-template-columns:fit-content(35%) minmax(0,1fr);gap:.3em 1.2em;margin:0 0 1.6em;padding:.8em 1em;border:1px solid #E4E4E7;border-radius:8px;font-size:.92em}
    .props .prop{display:contents}
    .props dt{grid-column:1;min-width:3.5em;color:#5F6670;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden}
    .props dd{grid-column:2;margin:0;min-width:0;overflow-wrap:anywhere}.prop-empty{color:#5F6670}
    @media print{.props,.vista{break-inside:avoid}}
    .vista{margin:0 0 1em}.vista-count{margin:.4em 0 0;font-size:.85em;color:#5F6670}.vista-meta{color:#5F6670}
    .vista-task{display:flex;gap:.5em;align-items:baseline;padding:.2em 0}.vista-task.done .task-text{text-decoration:line-through;color:#5F6670}
    .task-note{font-size:.85em;color:#5F6670}.task-note::before{content:" · "}
    .due{padding:0 .4em;border:1px solid #D0D1D6;border-radius:5px;font-size:.88em;white-space:nowrap}.due.overdue{color:#B3261E;border-color:#B3261E}
    .tag{display:inline-block;padding:0 .55em;border-radius:999px;background:#E8F0EC;color:#1F6B4A;font-size:.86em;line-height:1.55;white-space:nowrap}
    .callout{margin:0 0 1em;padding:.6em .95em .65em;border:1px solid #E4E4E7;border-left:3px solid var(--co);border-radius:8px}
    .callout-title{display:flex;align-items:center;gap:.45em;font-weight:600;font-size:.9em;color:var(--co)}.callout-icon{flex:none}
    .callout-body>:first-child{margin-top:.35em}.callout-body>:last-child{margin-bottom:0}.callout-quote .callout-body{font-style:italic}
    .callout-note{--co:#2456C8;background:#EDF1FB}.callout-tip{--co:#0A7270;background:#EBF4F4}.callout-warning{--co:#9A5500;background:#F7F1EB}
    .callout-danger{--co:#BC2C1C;background:#FAEEED}.callout-success{--co:#22784A;background:#EDF4F1}.callout-quote{--co:#5C6068;background:#F2F2F3}
    @media print{.callout{break-inside:avoid}}`;

  async function inlineImages(root) {
    await Promise.all([...root.querySelectorAll('img[src^="/media/"]')].map(async (img) => {
      try {
        const blob = await (await fetch(img.getAttribute('src'), { credentials: 'same-origin' })).blob();
        const url = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
        img.setAttribute('src', url);
      } catch { /* fica a ligação */ }
    }));
  }

  // Ao exportar ou copiar, as datas das tarefas vão por extenso ("hoje" deixava de ser verdade no dia seguinte)
  function plainDueDates(root) {
    root.querySelectorAll('.due[data-due]').forEach((n) => { n.textContent = MarktonTarefas.dueLong(n.dataset.due); n.removeAttribute('title'); });
    return root;
  }

  // Os botões de copiar código não vão para o HTML exportado nem copiado
  function withoutCopyButtons(root) {
    root.querySelectorAll('.code-copy').forEach((n) => n.remove());
    root.querySelectorAll('code.code-click').forEach((n) => { for (const a of ['class', 'tabindex', 'role', 'title', 'aria-label']) n.removeAttribute(a); });
    return root;
  }
  async function exportHtml() {
    await render();
    const clone = els.preview.cloneNode(true);
    withoutCopyButtons(clone);
    plainDueDates(clone);
    clone.querySelectorAll('a.wikilink').forEach((a) => a.replaceWith(el('span', { class: 'wikilink', text: a.textContent })));
    // as vistas saem como estão agora, paradas: as tarefas deixam de se poder marcar ou abrir
    clone.querySelectorAll('.vista-task').forEach((row) => {
      row.querySelector('.task-box')?.setAttribute('disabled', '');
      const main = row.querySelector('.task-main');
      if (main) main.replaceWith(el('span', { class: 'task-main' }, ...main.childNodes));
      for (const a of ['data-path', 'data-line', 'data-text']) row.removeAttribute(a);
    });
    // os PDF anexados não vão no ficheiro: fica o nome
    clone.querySelectorAll('.pdf-embed').forEach((b) => b.replaceWith(el('span', { class: 'pdf-ref', text: t('app.exportar.pdfAnexado', { nome: b.querySelector('.pdf-name')?.textContent || 'PDF' }) })));
    await inlineImages(clone);
    const html = `<!doctype html>
<html lang="${I18N.lingua}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(nameOf(state.path))}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/katex.min.css" integrity="sha384-WwGtaC6ywCHxA5cstpj/3+xIZvTez8dq2IcBQaXRkenHZ7FVVq1ZROtURwfbtTlG" crossorigin="anonymous">
<style>${EXPORT_CSS}</style>
</head>
<body>
<article class="sheet">
${clone.innerHTML}
</article>
</body>
</html>
`;
    download(nameOf(state.path) + '.html', html, 'text/html;charset=utf-8');
  }

  async function exportPdf() {
    await render();
    const prev = document.title;
    document.title = nameOf(state.path);
    window.print();
    document.title = prev;
  }

  function downloadBackup() {
    const a = el('a', { href: '/api/backup', download: '' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast(t('app.exportar.aPreparar'));
  }

  /* ---------- Repor um backup .zip ---------- */

  // Em dois passos (lib/restauro.js): o .zip vai para o servidor, que o valida e devolve o resumo; só depois de o ver
  // se escolhe «Juntar» ou «Substituir tudo» (este com a palavra escrita). As credenciais ficam como estão: a sessão
  // continua aberta, e no fim a app recarrega com os dados repostos.
  const isZip = (f) => /\.zip$/i.test(f.name) || /^application\/(x-)?zip(-compressed)?$/.test(f.type);
  async function restoreZip(file) {
    if (file.size > 2048 * 1024 * 1024) { toast(t('app.restauro.grande', { max: 2048 }), 'error'); return; }
    setStatus(t('app.restauro.aLer'), 'dirty');
    let sum;
    try {
      const res = await fetch('/api/restauro', { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: file, credentials: 'same-origin' });
      const data = await res.json().catch(() => null);
      if (res.status === 401) { goLogin(); return; }
      if (!res.ok) throw new Error((data && data.error) || t('app.importar.erroHttp', { status: String(res.status) }));
      sum = data;
    } catch (e) {
      setStatus('');
      toast(navigator.onLine ? e.message : t('app.importar.semLigacao'), 'error');
      return;
    }
    setStatus('');
    showRestoreSummary(sum);
  }

  // Repor a partir de um repositório git de backup: o configurado no servidor, ou outro (o de outra instância) com um
  // token escrito agora, que só serve para esta reposição (o servidor não o guarda). O resto é igual ao do .zip.
  async function openRestoreGit() {
    let b = null;
    try { b = await api('GET', '/api/backup/git'); } catch { b = null; }
    const configured = Boolean(b && b.enabled);
    const url = el('input', { id: 'restoreGitUrl', class: 'sp-input', type: 'url', autocomplete: 'off', spellcheck: 'false', maxlength: '2000', placeholder: 'https://github.com/…/….git' });
    const token = el('input', { id: 'restoreGitToken', class: 'sp-input', type: 'password', autocomplete: 'off', maxlength: '1000' });
    const field = (label, input, hint) => el('label', { class: 'sp-field' }, el('span', { class: 'sp-label', text: label }), input, hint ? el('span', { class: 'sp-note', text: hint }) : null);
    const read = el('button', { class: 'btn primary', id: 'restoreGitRead', type: 'submit' }, t('app.restauroGit.ler'));
    const form = el('form', { class: 'share', id: 'restoreGitForm', onsubmit: async (e) => {
      e.preventDefault();
      const body = url.value.trim() ? { url: url.value.trim(), token: token.value } : {};
      if (!body.url && !configured) { toast(t('app.restauroGit.semUrl'), 'error'); url.focus(); return; }
      read.disabled = true;
      read.textContent = t('app.restauroGit.aLer');
      let sum;
      try {
        sum = await api('POST', '/api/restauro/git', body);
      } catch (err) {
        read.disabled = false;
        read.textContent = t('app.restauroGit.ler');
        toast(err.message, 'error');
        return;
      } finally {
        token.value = '';
      }
      showRestoreSummary(sum);
    } },
    el('p', { class: 'share-intro', text: configured ? t('app.restauroGit.configurado', { repo: b.repo }) : t('app.restauroGit.semConfigurado') }),
    field(t('app.restauroGit.url'), url),
    field(t('app.restauroGit.token'), token, t('app.restauroGit.tokenNota')),
    el('div', { class: 'share-btns' }, el('button', { class: 'btn', type: 'button', onclick: closePanel }, t('comum.cancelar')), read));
    openPanel(t('app.restauroGit.titulo'), form, 'narrow');
    (configured ? read : url).focus();
  }

  function showRestoreSummary(sum) {
    const line = (text) => el('li', { text });
    const items = [
      line(t('app.restauro.notas', { n: sum.notas })),
      sum.pastas ? line(t('app.restauro.pastas', { n: sum.pastas })) : null,
      sum.espacos.length ? line(t('app.restauro.espacos', { n: sum.espacos.length, nomes: sum.espacos.join(', ') })) : null,
      sum.imagens ? line(t('app.restauro.imagens', { n: sum.imagens })) : null,
      sum.pdfs ? line(t('app.restauro.pdfs', { n: sum.pdfs })) : null,
      sum.versoes ? line(t('app.restauro.versoes', { n: sum.versoes })) : null,
      sum.lixo ? line(t('app.restauro.lixo', { n: sum.lixo })) : null,
      sum.favoritos ? line(t('app.restauro.favoritos', { n: sum.favoritos })) : null,
      sum.partilhas ? line(t('app.restauro.partilhas', { n: sum.partilhas })) : null,
      sum.cifradas ? line(t('app.restauro.cifradas', { n: sum.cifradas })) : null,
      sum.ignorados ? line(t('app.restauro.ignorados', { n: sum.ignorados })) : null
    ];
    let done = false;
    const cancel = () => { if (!done) api('DELETE', '/api/restauro/' + sum.id).catch(() => {}); done = true; };
    const run = async (modo, btn) => {
      if (modo === 'substituir') {
        const word = t('app.restauro.palavra');
        const typed = await ask({ title: t('app.restauro.substituirTitulo'), text: t('app.restauro.substituirTexto', { palavra: word }), value: '', ok: t('app.restauro.substituir'), danger: true, placeholder: word });
        if (typed === null) return;
        if (typed.toLowerCase() !== word.toLowerCase()) { toast(t('app.restauro.palavraDiferente', { palavra: word }), 'error'); return; }
      }
      for (const b of panelBtns.querySelectorAll('button')) b.disabled = true;
      btn.textContent = t('app.restauro.aRepor');
      try {
        await flushSave().catch(() => {});
        const r = await api('POST', '/api/restauro/' + sum.id, { modo, ...(modo === 'substituir' ? { confirmado: true } : {}) });
        done = true;
        showRestoreResult(r);
      } catch (e) {
        done = true;
        toast(e.message, 'error');
        closePanel();
      }
    };
    const merge = el('button', { class: 'btn' + (sum.antigo ? ' primary' : ''), id: 'restoreMerge', type: 'button', onclick: (e) => run('juntar', e.currentTarget) }, t('app.restauro.juntar'));
    const replace = sum.antigo ? null : el('button', { class: 'btn danger-outline', id: 'restoreReplace', type: 'button', onclick: (e) => run('substituir', e.currentTarget) }, t('app.restauro.substituir'));
    const panelBtns = el('div', { class: 'share-btns' },
      el('button', { class: 'btn', type: 'button', onclick: () => { cancel(); closePanel(); } }, t('comum.cancelar')), merge, replace);
    openPanel(t('app.restauro.titulo'), el('div', { class: 'share', id: 'restoreSummary' },
      sum.commit ? el('p', { class: 'share-intro', id: 'restoreCommit', text: t('app.restauro.commit', { sha: sum.commit.sha, data: dateTimeFmt.format(new Date(sum.commit.data)) }) }) : null,
      el('p', { class: 'share-intro', text: sum.antigo ? t(sum.commit ? 'app.restauro.antigoGit' : 'app.restauro.antigo') : t('app.restauro.de', { data: dateTimeFmt.format(new Date(sum.criado)), versao: sum.app || '?' }) }),
      el('ul', { class: 'restore-list' }, ...items.filter(Boolean)),
      el('p', { class: 'share-intro', text: t('app.restauro.modos') + (sum.antigo ? '' : ' ' + t('app.restauro.modoSubstituir')) }),
      panelBtns), 'narrow');
    const onClose = () => { els.panel.removeEventListener('close', onClose); cancel(); };
    els.panel.addEventListener('close', onClose);
  }

  function showRestoreResult(r) {
    const parts = [t('app.restauro.feitoNotas', { n: r.notas })];
    if (r.renomeadas) parts.push(t('app.restauro.feitoRenomeadas', { n: r.renomeadas }));
    if (r.iguais) parts.push(t('app.restauro.feitoIguais', { n: r.iguais }));
    if (r.imagens) parts.push(t('app.restauro.feitoImagens', { n: r.imagens }));
    if (r.ignorados) parts.push(t('app.restauro.feitoIgnorados', { n: r.ignorados }));
    const reload = () => location.reload();
    openPanel(t('app.restauro.feito'), el('div', { class: 'share', id: 'restoreResult' },
      el('p', { class: 'share-intro', text: parts.join(', ') + '.' }),
      r.copia ? el('p', { class: 'share-intro', text: t('app.restauro.copia', { pasta: r.copia }) }) : null,
      el('div', { class: 'share-btns' }, el('button', { class: 'btn primary', type: 'button', onclick: reload }, t('comum.ok')))), 'narrow');
    els.panel.addEventListener('close', reload, { once: true });
  }

  /* ---------- Formatação ---------- */

  // O que a barra de formatação e os atalhos fazem. As de linha (título, listas, tarefa, citação) aplicam-se às
  // linhas selecionadas ou à do cursor; as outras, ao texto selecionado ou, sem seleção, à palavra onde está o
  // cursor (fora de uma palavra ficam as marcas, com o cursor no meio). Inserir blocos (tabela, linha, imagem, …)
  // é com os comandos de js/inserir.js: ver «Menu / e inserir», mais abaixo
  const FORMATS = {
    undo: () => editor.undo(),
    redo: () => editor.redo(),
    bold: () => editor.wrap('**'),
    italic: () => editor.wrap('*'),
    strike: () => editor.wrap('~~'),
    heading: () => editor.prefixLines('## ', /^#{1,6}\s/),
    list: () => editor.prefixLines('- ', /^\s*[-*+]\s(?!\[[ xX]\])/),
    olist: () => editor.prefixLines('1. ', /^\s*\d+[.)]\s/),
    task: () => editor.prefixLines('- [ ] ', /^\s*[-*+]\s\[[ xX]\]\s/),
    quote: () => editor.prefixLines('> ', /^>\s?/),
    link: () => {
      editor.selectWord();
      const s = editor.selectedText() || 'texto';
      editor.insert(`[${s}](https://)`, s.length + 3, s.length + 11);
    },
    // sem seleção ficam só os [[ ]], com as sugestões das notas
    wiki: () => {
      const s = editor.selectedText();
      if (s) editor.insert(`[[${s}]]`, s.length + 4, s.length + 4);
      else { editor.insert('[[]]', 2, 2); editor.startCompletion(); }
    },
    // várias linhas selecionadas: um bloco de código; senão, código em linha (o bloco vazio está em «Inserir»)
    code: () => {
      const s = editor.selectedText();
      if (s.includes('\n')) editor.insertBlock(`\`\`\`\n${s}\n\`\`\`\n`, 4, 4 + s.length);
      else editor.wrap('`');
    },
    math: () => {
      const s = editor.selectedText();
      if (s && !s.includes('\n')) { editor.wrap('$'); return; }
      const body = s || 'E = mc^2';
      editor.insertBlock(`$$\n${body}\n$$\n`, 3, 3 + body.length);
    },
    find: () => editor.openSearch()
  };

  // Barra de formatação. Há duas coisas:
  // - a barra (#fmtBar), com ou sem texto selecionado. No computador (rato e lista ao lado) é fixa, por cima do
  //   editor, e dá para a desligar nas Definições. Num ecrã de toque, ou com a lista em gaveta, fica por cima do
  //   teclado enquanto o cursor está no texto (nunca no topo, que no telemóvel não tem espaço): sem seleção mostra
  //   o que é da linha e o Inserir; com seleção, primeiro o que é do texto selecionado;
  // - o popup (#toolbar) junto ao texto selecionado, só com rato (num ecrã de toque taparia o menu de copiar/colar
  //   do sistema, e a barra de baixo já tem o mesmo).
  function scheduleFormatBar() {
    if (formatRaf) return;
    formatRaf = requestAnimationFrame(() => { formatRaf = 0; updateFormatBar(); });
  }
  function updateFormatBar() {
    const view = editor.view;
    const sel = view.state.selection.main;
    const editing = els.body.dataset.view !== 'read' || liveOn();
    const can = Boolean(state.path) && editing && !view.state.readOnly;
    const docked = barDocked();
    const bar = els.fmtBar;
    const shown = can && (docked ? editor.hasFocus() && !kbClosed : fixedBarOn());
    const first = docked && !sel.empty ? 'inline' : 'history'; // com seleção, em baixo, primeiro o que é do texto
    if (bar.dataset.first !== first) {
      const g = (name) => bar.querySelector(`[data-group="${name}"]`);
      bar.append(...(first === 'inline' ? ['inline', 'line', 'history', 'insert'] : ['history', 'line', 'inline', 'insert']).map(g));
      bar.dataset.first = first;
      bar.scrollLeft = 0;
    }
    bar.classList.toggle('docked', docked);
    // em baixo, sem seleção, não há o que formatar: ficam as de linha e o Inserir
    bar.querySelector('[data-group="inline"]').hidden = docked && sel.empty;
    const was = bar.hidden;
    bar.hidden = !shown;
    // o menu «/» fica por cima da barra; e, ao aparecer, a linha do cursor não fica atrás dela
    document.documentElement.style.setProperty('--fmt', shown && docked ? bar.offsetHeight + 'px' : '0px');
    if (shown && docked && was) editor.revealCursor();
    if (!shown && slash.ed === editor && slash.ctx && slash.ctx.botao) editor.slashClose();
    else slashPlace();

    const pop = els.toolbar;
    if (docked || !can || sel.empty || dragging || !editor.hasFocus()) { pop.hidden = true; return; }
    pop.hidden = false;
    const host = view.scrollDOM.getBoundingClientRect();
    const a = view.coordsAtPos(sel.from, 1); // null se essa ponta estiver longe do que está desenhado
    const b = view.coordsAtPos(sel.to, -1);
    const top0 = a ? a.top : -Infinity;
    const last = b ? b.bottom : Infinity;
    if (last < host.top || top0 > host.bottom) { pop.hidden = true; return; } // a seleção saiu da vista
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    let top = top0 - h - 8;
    if (top < host.top + 4) top = last + 8 + h > host.bottom - 4 ? host.top + 8 : last + 8;
    // ao centro da seleção se couber numa linha; senão, ao centro do editor
    const oneLine = a && b && Math.abs(a.top - b.top) < 4;
    const middle = oneLine ? (a.left + b.right) / 2 : (host.left + host.right) / 2;
    const left = Math.max(host.left + 8, Math.min(middle - w / 2, host.right - w - 8));
    pop.style.top = Math.round(top) + 'px';
    pop.style.left = Math.round(Math.max(8, left)) + 'px';
  }
  // (cada painel tem o seu editor: o do segundo liga-se quando ele aparece, em enterSplit)
  function bindEditor(ed) {
    ed.view.contentDOM.addEventListener('pointerdown', (e) => {
      if (slash.ed === ed && slash.ctx && slash.ctx.botao) ed.slashClose(); // um menu da barra fecha-se ao tocar no texto
      if (e.pointerType === 'mouse' && e.button === 0) { dragging = true; els.toolbar.hidden = true; }
    });
    ed.view.contentDOM.addEventListener('focus', () => setTimeout(scheduleKeyboard, 250));
    ed.view.contentDOM.addEventListener('blur', () => setTimeout(scheduleKeyboard, 50));
  }
  bindEditor(editor);
  document.addEventListener('pointerup', () => { if (dragging) { dragging = false; scheduleFormatBar(); } });
  window.addEventListener('resize', scheduleFormatBar);
  coarse.addEventListener('change', scheduleFormatBar);
  wide.addEventListener('change', scheduleFormatBar);

  /* ---------- Menu «/» e inserir ---------- */

  // Escrever «/» no início da linha ou depois de um espaço abre o menu (quando abre está em js/inserir.js e quem
  // segue o que se escreve é o editor: js/editor.js). Com rato fica junto ao cursor; em ecrãs de toque fica por cima
  // do teclado, por cima da barra de formatação. O que se escreve a seguir ao «/» filtra; Enter ou Tab escolhem, Esc
  // fecha e deixa o «/» no texto. Sem resultados o menu esconde-se, e as teclas voltam a ser do editor.
  // Os botões «Inserir» e «Título» da barra de formatação abrem este mesmo menu (ctx.botao = { el, onde }): não há
  // «/» no texto nem pesquisa, e fecha-se ao escrever, ao mexer o cursor ou com outro toque no botão.
  function slashUpdate(ed, ctx) {
    if (!ctx) { if (slash.ed === ed) slashHide(); return; }
    const same = slash.ed === ed && slash.ctx && slash.ctx.from === ctx.from && slash.ctx.botao === ctx.botao;
    if (!same) slash.cmd = null; // outro «/» (ou outro botão): volta ao primeiro passo
    const keep = same && slash.ctx.query === ctx.query;
    slash.ed = ed;
    slash.ctx = ctx;
    slashMark();
    slashRender(!keep);
  }
  function slashHide() {
    els.slashMenu.hidden = true;
    Object.assign(slash, { ed: null, ctx: null, cmd: null, items: [], index: 0 });
    slashMark();
  }
  // O botão da barra que tem o menu aberto fica assinalado
  function slashMark() {
    const open = slash.ctx && slash.ctx.botao ? slash.ctx.botao.el : null;
    els.fmtBar.querySelectorAll('[data-menu]').forEach((b) => b.setAttribute('aria-expanded', String(b === open)));
  }
  function slashRender(reset = true) {
    const { ed, ctx, cmd } = slash;
    const menu = els.slashMenu;
    if (!ed || !ctx) return;
    slash.items = cmd ? INS.opcoes(cmd, ctx.query, { hoje: isoDate(new Date()) }) : INS.procurar(ctx.query, ctx.botao ? ctx.botao.onde : 'menu');
    slash.index = reset ? 0 : Math.min(slash.index, Math.max(0, slash.items.length - 1));
    if (!slash.items.length) { menu.hidden = true; return; }
    menu.replaceChildren(
      ...(cmd ? [el('div', { class: 'slash-head', text: cmd.nome })] : []),
      ...slash.items.map((it, i) => el('button', { type: 'button', role: 'option', 'data-i': i, 'data-id': cmd ? it.valor : it.id, 'aria-selected': String(i === slash.index) },
        icon(cmd ? cmd.icon : it.icon), el('span', { class: 'slash-name', text: it.nome }), it.dica ? el('span', { class: 'slash-hint', text: it.dica }) : null)));
    menu.setAttribute('aria-label', cmd ? cmd.nome : ctx.botao ? ctx.botao.el.getAttribute('aria-label') : t('app.inserir.inserir'));
    menu.classList.toggle('docked', coarse.matches);
    menu.hidden = false;
    menu.scrollTop = 0;
    slashPlace();
    // por cima do teclado, o menu pode tapar a linha onde se está a escrever: o editor trá-la para cima dele
    if (coarse.matches) requestAnimationFrame(() => { if (slash.ed === ed && slashShown()) ed.revealCursor(); });
  }
  function slashPlace() {
    const menu = els.slashMenu;
    if (menu.hidden || !slash.ed) return;
    const docked = coarse.matches;
    menu.classList.toggle('docked', docked);
    if (docked) { menu.style.top = menu.style.left = ''; return; }
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    if (slash.ctx.botao) {
      // por baixo do botão que o abriu; se não couber (a barra está em baixo), por cima
      const r = slash.ctx.botao.el.getBoundingClientRect();
      const below = r.bottom + 6;
      menu.style.top = Math.round(below + h <= window.innerHeight - 8 ? below : Math.max(8, r.top - h - 6)) + 'px';
      menu.style.left = Math.round(Math.max(8, Math.min(r.left, window.innerWidth - w - 8))) + 'px';
      return;
    }
    const view = slash.ed.view;
    const at = view.coordsAtPos(slash.ctx.from);
    const host = view.scrollDOM.getBoundingClientRect();
    if (!at || at.bottom < host.top || at.top > host.bottom) { slash.ed.slashClose(); return; } // o «/» saiu da vista
    // por baixo da linha; se não couber, por cima
    let top = at.bottom + 6;
    if (top + h > window.innerHeight - 8) top = at.top - h - 6 >= 8 ? at.top - h - 6 : Math.max(8, window.innerHeight - h - 8);
    menu.style.top = Math.round(top) + 'px';
    menu.style.left = Math.round(Math.max(8, Math.min(at.left, window.innerWidth - w - 8))) + 'px';
  }
  function slashKey(key) {
    if (!slashShown() || !slash.ed) return false;
    if (key === 'Escape') { slash.ed.slashClose(); return true; }
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const n = slash.items.length;
      slash.index = (slash.index + (key === 'ArrowDown' ? 1 : n - 1)) % n;
      els.slashMenu.querySelectorAll('button[data-i]').forEach((b, i) => b.setAttribute('aria-selected', String(i === slash.index)));
      els.slashMenu.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
      return true;
    }
    slashChoose(slash.index); // Enter ou Tab
    return true;
  }
  function slashChoose(i) {
    const { ed, ctx, cmd } = slash;
    const it = slash.items[i];
    if (!ed || !ctx || !it) return;
    if (ctx.botao) {
      // De um botão da barra: não há «/» para tirar nem texto para filtrar. O nível do título troca a marca das
      // linhas (o mesmo nível outra vez tira-a); o bloco de código entra sem linguagem; a data da tarefa escolhe-se
      // no segundo passo
      if (!cmd && it.pede) { slash.cmd = it; slashRender(); return; }
      ed.slashClose();
      if (ctx.botao.onde === 'titulos') {
        const { prefixo } = INS.inserir(it);
        ed.prefixLines(prefixo, new RegExp('^' + prefixo.trim() + '\\s'));
      } else if (cmd && it.valor === 'escolher') pickDate(ed, cmd);
      else runInsert(ed, cmd || it, { opcao: cmd ? it.valor : undefined });
      return;
    }
    if (!cmd && it.opcoes) {
      // Segundo passo (a linguagem do código, a data da tarefa): no texto fica só o «/», e o que se escrever a
      // seguir filtra as opções
      slash.cmd = it;
      ed.slashClear();
      slashRender();
      return;
    }
    const remove = { from: ctx.from, to: ctx.to };
    if (cmd && it.valor === 'escolher') pickDate(ed, cmd, remove);
    else runInsert(ed, cmd || it, { opcao: cmd ? it.valor : undefined, remove });
  }
  // Insere um comando da lista num editor. `remove`: o «/pesquisa» que sai do texto (quando veio do menu «/»)
  function runInsert(ed, cmd, { opcao, remove } = {}) {
    // A pasta da nota e as propriedades que as notas dela já usam: é com isso que se fazem os blocos prontos
    // (as propriedades de uma nota nova e as colunas de uma vista, que também mostra as subpastas)
    const path = state.path || '';
    const pasta = folderOf(path);
    const propsOf = (keep) => state.docs.filter(keep).map((d) => d.props);
    const ins = INS.inserir(cmd, {
      opcao, pasta, selecao: remove ? '' : ed.selectedText(), agora: new Date(),
      chaves: INS.chavesComuns(propsOf((d) => d.path !== path && folderOf(d.path) === pasta)),
      colunas: INS.chavesComuns(propsOf((d) => !pasta || folderOf(d.path) === pasta || d.path.startsWith(pasta + '/')))
    });
    if (remove) ed.slashClose();
    ed.applyInsert(ins, remove);
    if (ins.tipo === 'ficheiro') {
      if (ed === editor && state.cifrada) { toast(MEDIA_REFUSED, 'error'); return; }
      mediaTarget = ed;
      els.imageInput.click();
    }
  }
  // «Outra data…»: pede-a num diálogo com o calendário do sistema. Cancelar deixa o texto como estava
  async function pickDate(ed, cmd, remove) {
    const was = remove ? ed.view.state.sliceDoc(remove.from, remove.to) : '';
    ed.slashClose();
    const date = await ask({ title: t('app.inserir.dataTarefa'), value: isoDate(new Date()), type: 'date', ok: t('app.inserir.inserir') });
    if (!date || !MarktonTarefas.validDate(date)) { ed.focus(); return; }
    // o «/» só sai se ainda lá estiver como ficou
    const still = remove && ed.view.state.sliceDoc(remove.from, remove.to) === was;
    runInsert(ed, cmd, { opcao: date, remove: still ? remove : undefined });
  }
  // Um comando escolhido fora do menu «/» (no ⋯): não há texto para filtrar. O bloco de código entra sem
  // linguagem; a data da tarefa escolhe-se num pequeno menu
  function insertFromMenu(ed, cmd, anchor) {
    if (!cmd.pede) { runInsert(ed, cmd); return; }
    const items = INS.opcoes(cmd, '', { hoje: isoDate(new Date()) }).map((o) => ({
      icon: cmd.icon, label: o.dica ? `${o.nome} (${o.dica})` : o.nome,
      run: () => (o.valor === 'escolher' ? pickDate(ed, cmd) : runInsert(ed, cmd, { opcao: o.valor }))
    }));
    setTimeout(() => showPopover(anchor, items), 0); // só depois do clique que fechou o ⋯ (esse clique fechava-o logo)
  }
  els.slashMenu.addEventListener('pointerdown', (e) => e.preventDefault()); // o editor não perde o foco
  els.slashMenu.addEventListener('mousedown', (e) => e.preventDefault());
  els.slashMenu.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (b) slashChoose(Number(b.dataset.i));
  });
  window.addEventListener('resize', slashPlace);
  coarse.addEventListener('change', slashPlace);
  // O submenu «Inserir» do ⋯ faz-se da mesma lista
  els.moreMenu.querySelector('.menu-view[data-view="insert"]').append(
    ...INS.comandos('inserir').map((c) => el('button', { role: 'menuitem', 'data-action': 'ins:' + c.id }, icon(c.icon), c.nome)));

  /* ---------- Vistas e interface ---------- */

  // (com dois painéis, cada um tem o seu modo, que não fica como o de sempre deste dispositivo)
  function setView(view, { save = !isSplit() } = {}) {
    if (view === 'split' && (!wide.matches || isSplit())) view = 'write';
    els.body.dataset.view = view;
    G.root.dataset.view = view;
    if (save) store.set('markton:vista', view);
    if (view !== 'write') scheduleRender(0);
    applyLive();
    requestAnimationFrame(() => editor.refresh());
  }

  /* ---------- Modos da nota: Markdown, Ambos, Formatado e Ler ---------- */

  // O seletor do cabeçalho tem os modos pela ordem em que se escreve e lê. Por baixo continuam as duas
  // preferências de sempre deste dispositivo: a vista («markton:vista»: write, split ou read) e, no read,
  // se se escreve no texto formatado («markton:texto-formatado»). Formatado = read com ela ligada; Ler = read
  // com ela desligada. Assim quem já tinha uma escolha guardada abre a nota no mesmo modo.
  const MODES = {
    write: { name: t('app.modos.markdown'), icon: 'i-hash', hint: t('app.modos.markdownDica'), label: t('app.modos.markdownTitulo') },
    split: { name: t('app.modos.ambos'), icon: 'i-split', hint: t('app.modos.ambosDica'), label: t('app.modos.ambosTitulo') },
    live: { name: t('app.modos.formatado'), icon: 'i-pen', hint: t('app.modos.formatadoDica'), label: t('app.modos.formatadoTitulo') },
    read: { name: t('app.modos.ler'), icon: 'i-book', hint: t('app.modos.lerDica'), label: t('app.modos.lerTitulo') }
  };
  const modeList = () => (wide.matches && !isSplit() ? ['write', 'split', 'live', 'read'] : ['write', 'live', 'read']);
  function currentMode() {
    const view = els.body.dataset.view;
    return view === 'read' ? (state.live ? 'live' : 'read') : view;
  }
  function setMode(mode) {
    if (!MODES[mode]) return;
    if (mode === 'live' || mode === 'read') {
      if (Boolean(state.live) !== (mode === 'live')) setLive(mode === 'live');
      if (els.body.dataset.view !== 'read') setView('read');
    } else setView(mode);
    syncModeSeg();
  }
  // (o seletor de cima e o do cabeçalho do painel com o foco; o do outro painel fica com o modo dele)
  function syncModeSeg() {
    const mode = currentMode();
    els.body.dataset.mode = mode;
    for (const b of [...document.querySelectorAll('.bar .mode-seg button[data-mode]'), ...G.seg.querySelectorAll('button[data-mode]')]) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  }
  // Os botões dos modos: os da barra do topo e os do cabeçalho de cada painel (o segundo pode não estar na página)
  function modeButtons() {
    return [...document.querySelectorAll('.bar .mode-seg button[data-mode]'), ...groups.flatMap((g) => [...g.seg.querySelectorAll('button[data-mode]')])];
  }
  // Os títulos dos botões levam o atalho: Ctrl+E passa ao modo seguinte, Ctrl+Shift+L entra e sai do Formatado
  function modeTitles() {
    const mod = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl';
    modeButtons().forEach((b) => {
      b.title = MODES[b.dataset.mode].label + (b.dataset.mode === 'live' ? ` (${mod}+Shift+L)` : '');
    });
  }
  modeTitles();

  /* ---------- Escrever no texto formatado ---------- */

  // No modo Formatado, o Ler mostra o próprio editor com a formatação aplicada (estilo Obsidian/Typora):
  // escreve-se em qualquer sítio, com a barra de formatação, e só a linha do cursor mostra o Markdown.
  // No modo Ler é a pré-visualização, só de leitura.
  const liveOn = () => Boolean(state.live) && els.body.dataset.view === 'read';
  function applyLive() {
    const on = liveOn();
    els.body.classList.toggle('live', on);
    G.root.classList.toggle('live', on);
    editor.setLive(on);
    scheduleFormatBar();
    syncModeSeg();
    tapHint.update();
  }
  function setLive(on, { save = !isSplit() } = {}) {
    state.live = on;
    if (save) store.set('markton:texto-formatado', on);
    applyLive();
    if (!liveOn() && els.body.dataset.view === 'read') scheduleRender(0);
    requestAnimationFrame(() => editor.refresh());
  }
  // Ctrl+Shift+L: entra no Formatado (de qualquer modo) ou, estando nele, passa a Ler
  function toggleLive() {
    const on = currentMode() !== 'live';
    setMode(on ? 'live' : 'read');
    if (on && state.path) editor.focus();
  }

  /* ---------- Ler: duplo toque (ou duplo clique) para editar ---------- */

  // No modo Ler, tocar duas vezes no texto passa para Formatado com o cursor nesse sítio. Um toque normal
  // continua a seguir ligações, marcar tarefas e mexer nas propriedades: o primeiro toque nunca é retido, e um
  // duplo toque em cima desses elementos não conta. Arrastar, tocar longamente (seleção no telemóvel) ou um
  // segundo toque longe do primeiro também não. Com o rato, o duplo clique deixa a palavra selecionada no
  // editor, por isso copiá-la continua a funcionar; arrastar para selecionar fica como estava.
  const TAP = { ms: 350, move: 10, gap: 30 };
  const NOT_TEXT = 'a, button, input, textarea, select, summary, iframe, video, audio, [contenteditable], .props, .code-copy, .pdf-embed, .vista, .mermaid';
  const tap = { down: null, last: null, touchAt: 0, eat: 0 };
  const wordRe = /[\p{L}\p{N}_]/u;
  // Onde, no Markdown, fica o ponto tocado na pré-visualização: o bloco de topo diz a primeira linha (data-line)
  // e, dentro dele, procura-se a mesma ocorrência da palavra tocada. Sem palavra (ou sem a encontrar), o início do bloco.
  function sourcePointAt(x, y) {
    let node = null; let offset = 0;
    if (document.caretPositionFromPoint) { const c = document.caretPositionFromPoint(x, y); if (c) { node = c.offsetNode; offset = c.offset; } }
    else if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); if (r) { node = r.startContainer; offset = r.startOffset; } }
    const at = document.elementFromPoint(x, y);
    const start = (node && node.nodeType === 3 ? node.parentElement : node) || at;
    let block = start && start.closest('[data-line]');
    while (block && block.parentElement && block.parentElement.closest('[data-line]') && block.parentElement !== els.preview) block = block.parentElement.closest('[data-line]');
    if (!block || !els.preview.contains(block)) return null;
    const text = editor.getValue();
    const lines = text.split('\n');
    const first = Number(block.dataset.line) || 0;
    const tops = [...els.preview.querySelectorAll('[data-line]')].filter((n) => !n.parentElement.closest('[data-line]')).map((n) => Number(n.dataset.line));
    const next = tops.filter((l) => l > first).sort((a, b) => a - b)[0] ?? lines.length;
    const from = lines.slice(0, first).reduce((n, l) => n + l.length + 1, 0);
    const to = Math.min(text.length, lines.slice(0, next).reduce((n, l) => n + l.length + 1, 0));
    const src = text.slice(from, to);
    const fallback = { anchor: from, head: from };
    if (!node || node.nodeType !== 3 || !block.contains(node)) return fallback;
    const s = node.data;
    let a = offset; let b = offset;
    while (a > 0 && wordRe.test(s[a - 1])) a--;
    while (b < s.length && wordRe.test(s[b])) b++;
    if (a === b) return fallback;
    const word = s.slice(a, b);
    // quantas vezes a palavra aparece no bloco antes desta (para escolher a mesma no Markdown)
    const before = document.createRange();
    before.setStart(block, 0);
    before.setEnd(node, a);
    let k = 0; let i = -1;
    const shown = before.toString();
    while ((i = shown.indexOf(word, i + 1)) !== -1) k++;
    const hits = [];
    i = -1;
    while ((i = src.indexOf(word, i + 1)) !== -1) hits.push(i);
    if (!hits.length) return fallback;
    const hit = hits[Math.min(k, hits.length - 1)];
    return { anchor: from + hit + (offset - a), head: from + hit + (offset - a), word: { from: from + hit, to: from + hit + word.length } };
  }
  function editAt(x, y, { selectWord = false } = {}) {
    if (!state.path || state.locked || currentMode() !== 'read') return false;
    const p = sourcePointAt(x, y);
    const top = y - els.previewPane.getBoundingClientRect().top; // o sítio tocado fica à mesma altura no editor
    tapHint.done();
    setMode('live');
    // tudo já, dentro do próprio toque: só assim o telemóvel abre o teclado
    if (p) {
      const sel = selectWord && p.word ? { anchor: p.word.from, head: p.word.to } : p;
      editor.placeCursor(sel.anchor, sel.head, Math.max(8, top - 24));
    }
    editor.focus();
    return true;
  }
  // (o texto de uma tarefa está num <label>: só conta se a caixa não se puder marcar, como no Ler)
  const tapTarget = (e) => e.target instanceof Element && els.preview.contains(e.target) && !e.target.closest(NOT_TEXT)
    && !e.target.closest('label')?.querySelector('input:not([disabled])');
  // (as duas pré-visualizações: um toque dá antes o foco ao painel dele)
  for (const pane of groups.map((g) => g.previewPane)) {
    pane.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || !e.isPrimary) { tap.down = null; return; }
      tap.down = { x: e.clientX, y: e.clientY, t: e.timeStamp };
    });
    pane.addEventListener('pointercancel', () => { tap.down = null; tap.last = null; });
    pane.addEventListener('pointerup', (e) => {
      if (e.pointerType !== 'touch') return;
      tap.touchAt = Date.now();
      const d = tap.down;
      tap.down = null;
      // um toque é curto e não se arrasta; um toque longo é para selecionar texto
      if (!d || !e.isPrimary || e.timeStamp - d.t > TAP.ms || Math.hypot(e.clientX - d.x, e.clientY - d.y) > TAP.move || !tapTarget(e)) { tap.last = null; return; }
      const prev = tap.last;
      if (prev && e.timeStamp - prev.t <= TAP.ms && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) <= TAP.gap) {
        tap.last = null;
        if (window.getSelection()?.toString().trim() && !window.getSelection().isCollapsed && prev.sel) return; // havia texto selecionado: o toque é para o largar
        window.getSelection()?.removeAllRanges();
        if (editAt(e.clientX, e.clientY)) tap.eat = e.timeStamp;
        return;
      }
      tap.last = { x: e.clientX, y: e.clientY, t: e.timeStamp, sel: Boolean(window.getSelection()?.toString().trim()) };
    });
    // O segundo toque não chega a ser um clique: o editor aparece por baixo do dedo, e o clique cairia nele
    // (numa caixa de tarefa desenhada, marcava-a)
    pane.addEventListener('touchend', (e) => {
      if (tap.eat && e.timeStamp - tap.eat < 300) e.preventDefault();
      tap.eat = 0;
    });
    pane.addEventListener('dblclick', (e) => {
      if (Date.now() - tap.touchAt < 800) return; // já tratado pelo toque
      if (!tapTarget(e)) return;
      editAt(e.clientX, e.clientY, { selectWord: true });
    });
  }

  // Dica discreta, uma vez por nota (e só até ser fechada ou usada): «Toca duas vezes para editar»
  const TAP_HINT_KEY = 'markton:dica-duplo-toque';
  const tapHint = {
    el: null, seen: new Set(), timer: 0,
    off: () => store.get(TAP_HINT_KEY) === 'fechada',
    update() {
      const ok = !this.off() && currentMode() === 'read' && Boolean(state.path) && !state.locked && !els.body.classList.contains('at-page');
      if (!ok || this.path !== state.path) this.hide();
      if (!ok || this.seen.has(state.path)) return;
      this.seen.add(state.path);
      this.path = state.path;
      if (!this.el) {
        this.el = el('div', { class: 'tap-hint', role: 'status' },
          el('span', { class: 'tap-hint-text' }),
          el('button', { class: 'tap-hint-close', 'aria-label': t('app.modos.fecharDica'), title: t('app.modos.naoMostrar'), onclick: () => this.done() }, icon('i-x')));
      }
      if (this.el.parentNode !== els.previewPane) els.previewPane.append(this.el); // (no painel com o foco)
      this.el.querySelector('.tap-hint-text').textContent = t(coarse.matches ? 'app.modos.tocaDuas' : 'app.modos.duploClique');
      this.el.hidden = false;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.hide(), 8000);
    },
    hide() { clearTimeout(this.timer); if (this.el) this.el.hidden = true; },
    // fechada ou usada: não volta a aparecer
    done() { store.set(TAP_HINT_KEY, 'fechada'); this.hide(); }
  };

  function setSidebar(collapsed) {
    els.body.classList.toggle('sidebar-collapsed', collapsed);
    const b = $('#toggleSidebar');
    const label = t(collapsed ? 'app.modos.mostrarLista' : 'app.modos.esconderLista');
    b.setAttribute('aria-pressed', String(collapsed));
    b.setAttribute('aria-label', label);
    b.title = label;
    store.set('markton:lateral-escondida', collapsed);
    requestAnimationFrame(() => editor.refresh());
  }

  function setTab(tab) {
    document.querySelectorAll('.tabs [role="tab"]').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === tab)));
    $('#panelDocs').hidden = tab !== 'docs';
    $('#panelTags').hidden = tab !== 'tags';
    store.set('markton:separador', tab);
  }

  // Painel "Sobre esta nota": fixo em ecrãs largos (fica memorizado); nos outros abre por cima e fecha ao escolher
  const infoWide = window.matchMedia('(min-width: 1200px)');
  const infoShown = () => (infoWide.matches ? !els.body.classList.contains('info-collapsed') : els.body.classList.contains('info-open'));
  function syncInfoBtn() { $('#infoBtn').setAttribute('aria-pressed', String(infoShown())); }
  function setInfo(show) {
    if (infoWide.matches) {
      els.body.classList.toggle('info-collapsed', !show);
      store.set('markton:painel-escondido', !show);
      requestAnimationFrame(() => editor.refresh());
    } else {
      if (show) els.body.classList.remove('drawer-open');
      els.body.classList.toggle('info-open', show);
    }
    syncInfoBtn();
  }
  infoWide.addEventListener('change', () => { els.body.classList.remove('info-open'); syncInfoBtn(); requestAnimationFrame(() => editor.refresh()); });

  // Cor de destaque (o theme.js aplica-a antes do primeiro desenho; os tons de cada uma estão no style.css)
  const ACCENTS = [['verde', t('app.definicoes.corVerde')], ['azul', t('app.definicoes.corAzul')], ['vermelho', t('app.definicoes.corVermelho')], ['ambar', t('app.definicoes.corAmbar')], ['violeta', t('app.definicoes.corVioleta')], ['grafite', t('app.definicoes.corGrafite')]];
  const accentPref = () => { const c = pref.get('markton:cor', 'verde'); return ACCENTS.some(([v]) => v === c) ? c : 'verde'; };
  function setAccent(v) {
    pref.set('markton:cor', v);
    if (v === 'verde') delete document.documentElement.dataset.accent; else document.documentElement.dataset.accent = v;
  }

  const darkMq = matchMedia('(prefers-color-scheme: dark)');
  const themePref = () => { const t = pref.get('markton:tema', 'light'); return ['light', 'dark', 'auto'].includes(t) ? t : 'light'; };
  const resolveTheme = (p) => (p === 'auto' ? (darkMq.matches ? 'dark' : 'light') : p);
  function setThemePref(p) { pref.set('markton:tema', p); applyTheme(resolveTheme(p), { save: false }); render(); }
  darkMq.addEventListener('change', () => { if (themePref() === 'auto') { applyTheme(resolveTheme('auto'), { save: false }); render(); } });
  function applyTheme(theme, { save = true } = {}) {
    document.documentElement.dataset.theme = theme;
    if (save) pref.set('markton:tema', theme);
    $('#hlLight').disabled = theme === 'dark';
    $('#hlDark').disabled = theme !== 'dark';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'dark' ? '#121413' : '#F3F4F1';
    renderer.initMermaid();
  }
  function toggleTheme() { applyTheme(isDark() ? 'light' : 'dark'); render(); }

  function setSync(on) {
    state.sync = on;
    els.syncBtn.setAttribute('aria-pressed', String(on));
    store.set('markton:scroll-sincronizado', on);
  }

  function setSort(sort) {
    state.sort = sort;
    store.set('markton:ordem', sort);
    renderList();
  }

  // Scroll da pré-visualização acompanha o editor no modo lado a lado, por linha de origem
  function syncPreview() {
    if (els.body.dataset.view !== 'split' || !state.sync || Date.now() < syncLock) return;
    const pane = els.previewPane;
    if (editor.atTop()) { pane.scrollTop = 0; return; }
    if (editor.atBottom()) { pane.scrollTop = pane.scrollHeight; return; }
    const line = editor.topLine();
    const blocks = [...els.preview.querySelectorAll('[data-line]')];
    if (!blocks.length) {
      pane.scrollTop = editor.scrollRatio() * (pane.scrollHeight - pane.clientHeight);
      return;
    }
    let prev = null; let next = null;
    for (const b of blocks) {
      const l = Number(b.dataset.line);
      if (l <= line) prev = { l, y: b.offsetTop };
      else { next = { l, y: b.offsetTop }; break; }
    }
    if (!prev) prev = { l: 0, y: 0 };
    if (!next) next = { l: editor.lineCount(), y: els.preview.scrollHeight };
    const t = (line - prev.l) / Math.max(1, next.l - prev.l);
    pane.scrollTop = prev.y + t * (next.y - prev.y) - 12;
  }

  // Divisória ajustável entre editor e pré-visualização (modo lado a lado)
  // (a divisória do painel com o foco: o «Ambos» só existe com um painel, que pode ser qualquer dos dois)
  const SPLIT_MIN = 20;
  const SPLIT_MAX = 80;
  function setSplit(pct, { save = true } = {}) {
    const v = Math.round(Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, pct)) * 10) / 10;
    document.documentElement.style.setProperty('--split', v + '%');
    groups.forEach((g) => g.splitter.setAttribute('aria-valuenow', String(Math.round(v))));
    if (save) store.set('markton:divisao', v);
    editor.refresh();
  }
  for (const g of groups) {
    const splitter = g.splitter;
    splitter.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      splitter.setPointerCapture(e.pointerId);
      const rect = g.workspace.getBoundingClientRect();
      els.body.classList.add('resizing');
      const move = (ev) => setSplit(((ev.clientX - rect.left) / rect.width) * 100, { save: false });
      const end = (ev) => {
        splitter.removeEventListener('pointermove', move);
        splitter.removeEventListener('pointerup', end);
        splitter.removeEventListener('pointercancel', end);
        els.body.classList.remove('resizing');
        setSplit(((ev.clientX - rect.left) / rect.width) * 100);
        syncPreview();
      };
      splitter.addEventListener('pointermove', move);
      splitter.addEventListener('pointerup', end);
      splitter.addEventListener('pointercancel', end);
    });
    splitter.addEventListener('dblclick', () => setSplit(50));
    splitter.addEventListener('keydown', (e) => {
      const cur = Number(splitter.getAttribute('aria-valuenow')) || 50;
      const step = e.shiftKey ? 10 : 2;
      if (e.key === 'ArrowLeft') setSplit(cur - step);
      else if (e.key === 'ArrowRight') setSplit(cur + step);
      else if (e.key === 'Home') setSplit(SPLIT_MIN);
      else if (e.key === 'End') setSplit(SPLIT_MAX);
      else if (e.key === 'Enter') setSplit(50);
      else return;
      e.preventDefault();
    });
  }

  // Altura do teclado no ecrã (a barra de formatação fica por cima dele). Se o teclado se fechar com o cursor
  // ainda no texto (o «voltar» do Android), a barra sai com ele, e volta quando o teclado voltar a abrir. Sem
  // teclado no ecrã (um tablet com teclado físico), a barra fica enquanto o cursor estiver no texto.
  // Com o teclado aberto, o que está à vista (visualViewport) é mais baixo do que a página, e o browser pode deslocá-lo
  // para baixo (offsetTop) para mostrar o cursor: o Chrome do Android fá-lo ao escrever perto do fundo. São duas
  // medidas diferentes:
  // - o teclado está aberto se o que está à vista é mais baixo do que a página (innerHeight − height), esteja onde
  //   estiver: contar com o offsetTop aqui fazia o teclado parecer fechado quando o Chrome deslocava a vista para
  //   baixo, e a barra desaparecia com o teclado ainda aberto;
  // - a barra fica no fundo do que está à vista: sobe o que fica escondido por baixo dele (innerHeight − height −
  //   offsetTop), arredondado para cima, para não ficar nem um bocadinho atrás do teclado
  let kbUp = false;
  let kbRaf = 0;
  function updateKeyboard() {
    const vv = window.visualViewport;
    if (!vv) return;
    const up = window.innerHeight - vv.height > 80;
    const focus = editor.hasFocus();
    if (up || !focus) kbClosed = false;
    else if (kbUp) kbClosed = true;
    const opened = up && !kbUp;
    kbUp = up;
    const open = focus && up;
    // (só conta onde a barra fica por cima do teclado: no computador, um zoom com dois dedos também encolhe a vista)
    kbBelow = open && barDocked() ? Math.max(0, Math.ceil(window.innerHeight - vv.height - vv.offsetTop)) : 0;
    els.body.classList.toggle('kb-open', mobile.matches && open);
    document.documentElement.style.setProperty('--kb', kbBelow + 'px');
    scheduleFormatBar();
    // o teclado acabou de abrir: o cursor sobe para cima dele (e da barra), se tiver ficado atrás
    if (opened && focus) requestAnimationFrame(() => { if (editor.hasFocus()) editor.revealCursor(); });
  }
  // (o teclado a abrir dá vários resize e scroll seguidos: mede-se uma vez por imagem)
  function scheduleKeyboard() {
    if (kbRaf) return;
    kbRaf = requestAnimationFrame(() => { kbRaf = 0; updateKeyboard(); });
  }
  if (window.visualViewport) {
    visualViewport.addEventListener('resize', scheduleKeyboard);
    visualViewport.addEventListener('scroll', scheduleKeyboard);
  }

  /* ---------- Sessão ---------- */

  async function loadSession() {
    let s;
    try {
      s = await api('GET', '/api/session');
      store.set('markton:sessao', { user: s.user, exp: s.exp, auth: s.auth });
    } catch (e) {
      if (e.status === 401) return;
      s = store.get('markton:sessao'); // offline: últimos dados conhecidos
      if (!s) return;
    }
    state.session = s;
    // Servidor com ALLOW_NO_AUTH: aviso bem visível em todas as páginas da app
    $('#noAuthBanner').hidden = s.auth !== false;
    if (!s.auth) { $('#accountBtn').hidden = true; return; }
    $('#accountName').textContent = s.user;
    $('#avatar').textContent = (s.user || '?').slice(0, 1);
    const until = I18N.data(s.exp, { day: 'numeric', month: 'short' });
    $('#accountMeta').textContent = t('app.sessao.ate', { data: until });
    $('#accountMeta').title = t('app.sessao.expiraA', { data: I18N.data(s.exp, { dateStyle: 'short', timeStyle: 'medium' }) });
    // DISABLE_2FA no servidor: a conta fica só com a password. Avisa sempre que a app abre, até a variável sair
    if (s.sem2fa) {
      $('#accountMeta').textContent = t('app.sessao.sem2faMeta', { meta: $('#accountMeta').textContent });
      toast(t('app.sessao.sem2faAviso'), 'error');
    }
  }

  async function logout() {
    if (state.dirty && !state.conflict) await saveNow();
    wipeKeys(); // as notas cifradas bloqueiam ao terminar a sessão
    try { await api('POST', '/api/logout'); } catch { /* sair na mesma */ }
    // Não deixar conteúdo dos documentos neste dispositivo (também com o nome de antes, folha:*, se um separador com a
    // versão antiga o tiver escrito depois da mudança de nome: ver theme.js)
    try {
      const gone = (k) => k.startsWith(DRAFT_PREFIX) || k === 'markton:ultimo' || k === TABS_KEY || k.startsWith(TABS_KEY + ':') || k === 'markton:recentes' || k === 'markton:lado' || k === 'markton:pendentes' || k === 'markton:sessao';
      Object.keys(localStorage).filter((k) => gone(k.replace(/^folha:/, 'markton:'))).forEach((k) => localStorage.removeItem(k));
    } catch { /* ignorar */ }
    clearOfflineData();
    leaving = true;
    location.replace('/login');
  }

  function openDrawer() { els.body.classList.remove('info-open'); els.body.classList.add('drawer-open'); syncInfoBtn(); }
  // Fecha o que estiver aberto por cima da nota: a lista e, em ecrãs estreitos, o painel da nota
  function closeDrawer() { els.body.classList.remove('drawer-open', 'info-open'); syncInfoBtn(); }

  function toggleMenu(open) {
    const show = open ?? els.moreMenu.hidden;
    els.moreMenu.hidden = !show;
    els.moreBtn.setAttribute('aria-expanded', String(show));
    if (show) {
      menuView('main');
      // Posição fixa calculada a partir do botão: cabe sempre no ecrã (rola se for preciso)
      const r = els.moreBtn.getBoundingClientRect();
      const top = Math.round(r.bottom + 6);
      Object.assign(els.moreMenu.style, { position: 'fixed', top: top + 'px', right: Math.max(8, Math.round(window.innerWidth - r.right)) + 'px', maxHeight: (window.innerHeight - top - 8) + 'px' });
    }
  }

  // Submenus do ⋯ (ex.: "Copiar e exportar") abrem no mesmo sítio, com "voltar"
  function menuView(name) {
    els.moreMenu.querySelectorAll('.menu-view').forEach((v) => { v.hidden = v.dataset.view !== name; });
    els.moreMenu.scrollTop = 0;
    const first = els.moreMenu.querySelector(`.menu-view[data-view="${name}"] button`);
    if (name !== 'main' && first) first.focus();
  }

  async function runAction(a) {
    if (a === 'replace-all') { showReplaceAll(); return; }
    if (!state.path) { toast(t('app.exportar.abreDocumento')); return; }
    // Notas cifradas
    if (a === 'cifrar') { encryptNote(); return; }
    if (a === 'bloquear') { lockAll(); return; }
    if (a === 'mudar-frase') { changePassphrase(); return; }
    if (a === 'decifrar') { decryptNote(); return; }
    if (state.locked && (a.startsWith('ins:') || a.startsWith('fmt:') || ['find', 'history', 'copy-md', 'copy-html', 'export-html', 'export-pdf'].includes(a))) {
      toast(t('app.exportar.desbloqueia'));
      return;
    }
    // (o texto de uma nota cifrada não sai para um ficheiro por atalho: «Exportar Markdown» dá o ficheiro cifrado)
    if (state.cifrada && (a === 'export-html' || a === 'export-pdf')) { toast(t('app.exportar.cifradaNao'), 'error'); return; }
    if (state.cifrada && a === 'export-md') { await flushSave(); downloadDoc(state.path); return; }
    // Anular, refazer e inserir: no editor (se só se estiver a ler, passa para Escrever)
    if (a.startsWith('ins:') && INS.comando(a.slice(4))) {
      if (els.body.dataset.view === 'read' && !liveOn()) setView('write');
      editor.focus();
      insertFromMenu(editor, INS.comando(a.slice(4)), els.moreBtn);
      return;
    }
    if (a.startsWith('fmt:') && FORMATS[a.slice(4)]) {
      if (els.body.dataset.view === 'read' && !liveOn()) setView('write');
      editor.focus();
      FORMATS[a.slice(4)]();
      return;
    }
    // Em barras estreitas, o painel da nota e o abrir rápido estão no menu
    if (a === 'info') setInfo(!infoShown());
    if (a === 'quick') openQuick();
    if (a === 'rename') renameDoc();
    if (a === 'move') moveDoc();
    if (a === 'move-space' && state.path) moveToSpace('doc', state.path, els.moreBtn);
    if (a === 'fav') toggleFav();
    if (a === 'find') { if (els.body.dataset.view === 'read' && !liveOn()) setView('write'); editor.openSearch(); }
    if (a === 'history') showHistory();
    if (a === 'share') showShare();
    if (a === 'copy-md') toast((await copyText(editor.getValue())) ? t('app.exportar.mdCopiado') : t('app.exportar.naoCopiou'));
    if (a === 'copy-html') { await render(); toast((await copyText(withoutCopyButtons(plainDueDates(els.preview.cloneNode(true))).innerHTML)) ? t('app.exportar.htmlCopiado') : t('app.exportar.naoCopiou')); }
    if (a === 'export-md') download(nameOf(state.path) + '.md', editor.getValue(), 'text/markdown;charset=utf-8');
    if (a === 'export-html') exportHtml();
    if (a === 'export-pdf') exportPdf();
  }

  /* ---------- Substituir em todas as notas ---------- */

  async function showReplaceAll() {
    await flushBoth();
    const sel = state.path ? editor.selectedText() : '';
    const space = state.space; // o espaço em que se abriu: a procura e a substituição ficam nele
    const find = el('input', { class: 'rep-input', placeholder: t('app.substituir.procurarEm', { espaco: spaceLabel(space) }), 'aria-label': t('app.substituir.procurar'), autocomplete: 'off', spellcheck: 'false' });
    find.value = sel && !sel.includes('\n') ? sel : '';
    const repl = el('input', { class: 'rep-input', placeholder: t('app.substituir.substituirPor'), 'aria-label': t('app.substituir.substituirPor'), autocomplete: 'off', spellcheck: 'false' });
    const opt = (label, title) => {
      const cb = el('input', { type: 'checkbox' });
      return [cb, el('label', { class: 'rep-opt', title }, cb, el('span', { text: label }))];
    };
    const [optCase, optCaseL] = opt('Aa', t('app.substituir.maiusculas'));
    const [optWord, optWordL] = opt(t('app.substituir.palavra'), t('app.substituir.palavraDica'));
    const [optRegex, optRegexL] = opt('.*', t('app.substituir.regexDica'));
    const summary = el('p', { class: 'rep-summary', 'aria-live': 'polite' });
    const list = el('div', { class: 'rep-results' });
    const applyBtn = el('button', { class: 'btn primary', text: t('app.substituir.substituir'), disabled: true });
    let results = [];
    let seq = 0;
    const params = () => ({ procurar: find.value, substituir: repl.value, maiusculas: optCase.checked, palavra: optWord.checked, regex: optRegex.checked, espaco: space });
    // "3 ocorrências", "2 notas"
    const matches = (n) => t('app.substituir.ocorrencias', { n });
    const notes = (n) => t('app.substituir.notas', { n });

    function updateBtn() {
      const on = results.filter((d) => d.on);
      const n = on.reduce((a, d) => a + d.count, 0);
      applyBtn.disabled = !on.length;
      applyBtn.textContent = on.length ? t('app.substituir.substituirEm', { n: on.length, ocorrencias: n }) : t('app.substituir.substituir');
    }
    function draw() {
      const total = results.reduce((a, d) => a + d.count, 0);
      summary.textContent = results.length ? t('app.substituir.resumo', { ocorrencias: matches(total), notas: notes(results.length) }) : find.value ? t('app.substituir.nada') : '';
      list.replaceChildren(...results.map((d) => {
        const cb = el('input', { type: 'checkbox', 'aria-label': t('app.substituir.incluir', { nome: d.name }) });
        cb.checked = d.on;
        cb.addEventListener('change', () => { d.on = cb.checked; box.classList.toggle('off', !d.on); updateBtn(); });
        const box = el('div', { class: 'rep-doc' + (d.on ? '' : ' off') },
          el('div', { class: 'rep-head' }, cb,
            el('button', { class: 'rep-name', title: t('app.substituir.abrir'), onclick: () => { closePanel(); openDoc(d.path, { preview: true }); } },
              el('span', { class: 'doc-name', text: d.name }), d.folder ? el('span', { class: 'doc-meta', text: d.folder.replace(/\//g, ' / ') }) : null),
            el('span', { class: 'count', text: String(d.count) })),
          ...d.previews.map((pv) => el('div', { class: 'rep-line' },
            el('span', { class: 'ln', text: String(pv.line) }),
            el('span', { class: 'txt' }, pv.before, el('del', { text: pv.match }), pv.to ? el('ins', { text: pv.to }) : null, pv.after))),
          d.count > d.previews.length ? el('div', { class: 'rep-more', text: t('app.substituir.eMais', { n: d.count - d.previews.length }) }) : null);
        return box;
      }));
      updateBtn();
    }
    async function search() {
      const s = ++seq;
      if (!find.value) { results = []; draw(); return; }
      summary.textContent = t('app.substituir.aProcurar');
      try {
        const r = await api('POST', '/api/substituir', params());
        if (s !== seq) return;
        const was = new Map(results.map((d) => [d.path, d.on]));
        results = r.map((d) => ({ ...d, on: was.has(d.path) ? was.get(d.path) : true }));
        draw();
      } catch (e) {
        if (s !== seq) return;
        results = [];
        list.replaceChildren();
        summary.textContent = e.offline ? t('app.substituir.precisaLigacao') : e.message;
        updateBtn();
      }
    }
    let timer = 0;
    const later = () => { clearTimeout(timer); timer = setTimeout(search, 300); };
    find.addEventListener('input', later);
    repl.addEventListener('input', later);
    [optCase, optWord, optRegex].forEach((cb) => cb.addEventListener('change', search));
    find.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); search(); } });
    repl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !applyBtn.disabled) { e.preventDefault(); applyBtn.click(); } });

    applyBtn.addEventListener('click', async () => {
      clearTimeout(timer);
      const on = results.filter((d) => d.on);
      if (!on.length) return;
      const n = on.reduce((a, d) => a + d.count, 0);
      const ok = await ask({ title: t('app.substituir.titulo'), text: t('app.substituir.confirmar', { ocorrencias: matches(n), notas: notes(on.length) }), ok: t('app.substituir.substituir') });
      if (!ok) return;
      await flushBoth();
      // Notas com alterações por gravar ficam de fora (substituir por cima perdia-as)
      const busy = on.filter((d) => d.path !== state.path && tabOf(d.path)?.dirty);
      const docs = on.filter((d) => !busy.includes(d)).map((d) => d.path);
      let r;
      try {
        r = await api('POST', '/api/substituir', { ...params(), aplicar: true, docs, bases: Object.fromEntries(on.map((d) => [d.path, d.updated])) });
      } catch (e) { toast(e.message, 'error'); return; }
      let active = false;
      for (const c of r.changed) {
        touchListEntry(c.path, c.updated);
        embedCache.delete(c.path);
        const t = tabOf(c.path);
        if (c.path === state.path) active = true;
        else if (t) { t.snap = null; t.updated = c.updated; } // volta a ser lido ao mudar para ele
        refreshOther(c.path);
      }
      if (active) await checkRemoteChange();
      const done = r.changed.reduce((a, c) => a + c.count, 0);
      const left = r.conflicts.length + busy.length;
      const feito = t('app.substituir.feito', { ocorrencias: t('app.substituir.substituidas', { n: done }), notas: notes(r.changed.length) });
      toast(left ? feito + ' ' + t('app.substituir.ficaram', { n: left }) : feito, left ? 'error' : '');
      search();
    });

    openPanel(t('app.substituir.titulo'), el('div', { class: 'rep' },
      el('div', { class: 'rep-fields' }, find, repl),
      el('div', { class: 'rep-opts' }, optCaseL, optWordL, optRegexL),
      el('div', { class: 'rep-bar' }, summary, applyBtn),
      list), 'replace-panel');
    find.focus();
    find.select();
    if (find.value) search();
  }

  /* ---------- Sem ligação ---------- */

  // Documentos criados sem ligação: ficam neste dispositivo ({ caminho: { content, created } }) até serem enviados
  const PENDING_KEY = 'markton:pendentes';
  const pendings = () => store.get(PENDING_KEY) || {};
  const isPending = (p) => Boolean(p && Object.prototype.hasOwnProperty.call(pendings(), p));
  function setPending(p, content) {
    const all = pendings();
    all[p] = { content, created: (all[p] && all[p].created) || Date.now() };
    store.set(PENDING_KEY, all);
  }
  function dropPending(p) {
    const all = pendings();
    delete all[p];
    if (Object.keys(all).length) store.set(PENDING_KEY, all); else store.del(PENDING_KEY);
  }
  function renamePending(from, to) {
    if (state.docs.some((d) => d.path !== from && d.path.toLowerCase() === to.toLowerCase())) throw Object.assign(new Error(t('app.offline.nomeExiste')), { status: 409 });
    const all = pendings();
    all[to] = all[from];
    delete all[from];
    store.set(PENDING_KEY, all);
    const d = state.docs.find((x) => x.path === from);
    if (d) Object.assign(d, { path: to, name: nameOf(to), folder: folderOf(to) });
    return { path: to, links: 0 };
  }
  // Junta as pendentes à lista (com as pastas delas)
  function mergePending() {
    for (const [p, v] of Object.entries(pendings())) {
      if (state.allDocs.some((d) => d.path === p)) continue;
      state.allDocs.push({ path: p, name: nameOf(p), folder: folderOf(p), updated: v.created, size: v.content.length, fav: false, ...noteMeta(v.content), pending: true });
      for (let f = folderOf(p); f; f = folderOf(f)) if (!state.allFolders.includes(f)) state.allFolders.push(f);
    }
    applyScope();
  }

  // Envia as pendentes (pela ordem em que foram criadas). Se o nome já estiver ocupado no servidor, fica "Nome (2)"
  let flushingPending = false;
  async function flushPending() {
    if (flushingPending) return;
    const list = Object.entries(pendings()).sort((a, b) => a[1].created - b[1].created);
    if (!list.length) return;
    flushingPending = true;
    let sent = 0;
    const notes = [];
    try {
      for (const [p0] of list) {
        if (state.path === p0 && state.dirty) setPending(p0, editor.getValue());
        const content = pendings()[p0]?.content;
        if (content == null) continue;
        let p = p0;
        let res = null;
        const taken = [];
        for (let i = 0; i < 20 && !res; i++) {
          try {
            res = await api('POST', '/api/docs', { path: p, content });
          } catch (e) {
            if (e.offline) return;
            if (e.status !== 409) { toast(I18N.t('app.offline.naoEnviou', { nome: nameOf(p0), erro: e.message }), 'error'); break; }
            taken.push(nameOf(p));
            p = childPath(folderOf(p0), uniqueName(nameOf(p0), taken));
          }
        }
        if (!res) continue;
        sent++;
        // O que se escreveu entretanto (já depois de enviar) fica no rascunho e grava-se a seguir
        const latest = pendings()[p0]?.content ?? content;
        dropPending(p0);
        if (res.path !== p0) {
          renameTabs((x) => (x === p0 ? res.path : x));
          const draft = store.get(DRAFT_PREFIX + p0);
          store.del(DRAFT_PREFIX + p0);
          if (draft) store.set(DRAFT_PREFIX + res.path, draft);
          if (state.path === res.path) setTitle(res.path);
          notes.push(I18N.t('app.offline.jaHavia', { nome: nameOf(p0), novo: nameOf(res.path) }));
        }
        const entry = state.docs.find((d) => d.path === p0 || d.path === res.path);
        if (entry) Object.assign(entry, { path: res.path, name: nameOf(res.path), folder: folderOf(res.path), updated: res.updated, pending: false });
        const t = tabOf(res.path);
        if (state.path === res.path) {
          state.updated = res.updated;
          state.lastSaved = content;
          state.dirty = editor.getValue() !== content;
          if (state.dirty) { store.set(DRAFT_PREFIX + res.path, { content: editor.getValue(), base: res.updated }); scheduleSave(300); } else setStatus(I18N.t('app.estado.guardado'));
        } else if (t) {
          t.updated = res.updated;
          t.lastSaved = content;
          t.dirty = t.snap ? t.snap.state.doc.toString() !== content : latest !== content;
          if (t.dirty && t.snap) store.set(DRAFT_PREFIX + res.path, { content: t.snap.state.doc.toString(), base: res.updated });
        }
      }
    } finally {
      flushingPending = false;
      if (sent) {
        markTabs();
        renderList();
        toast(notes.length ? notes.join(' ') : t('app.offline.enviadas', { n: sent }));
      }
    }
  }

  // Alterações por gravar de documentos que não estão à vista (separadores de fundo, ou fechados): grava-as
  async function flushDrafts() {
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(DRAFT_PREFIX)) continue;
      const p = k.slice(DRAFT_PREFIX.length);
      if (p === state.path || shownInOther(p) || isPending(p)) continue;
      const d = store.get(k);
      if (!d || typeof d.content !== 'string' || !d.base) continue;
      const t = tabOf(p);
      try {
        const res = await api('PUT', docUrl(p), { content: d.content, baseUpdated: d.base });
        if (store.get(k)?.content === d.content) store.del(k);
        // (o rascunho de uma nota cifrada é o ficheiro cifrado: o texto, se o separador o tiver, está no registo dele)
        if (d.cifrada) { try { noteCounter(p, CIF.info(d.content).counter); } catch { /* ignorar */ } }
        if (t && d.cifrada) Object.assign(t, { updated: res.updated, lastSaved: t.snap ? t.snap.state.doc.toString() : '', dirty: false });
        else if (t) { t.updated = res.updated; t.lastSaved = d.content; t.dirty = t.snap ? t.snap.state.doc.toString() !== d.content : false; }
        touchListEntry(p, res.updated);
      } catch (e) {
        if (e.offline) return;
        if (e.status === 409 && e.data && Object.hasOwn(e.data, 'contador')) {
          // O servidor diz que já tem uma versão mais recente desta nota cifrada: o rascunho fica, e resolve-se como
          // um conflito ao abrir a nota (que lê e decifra a versão do servidor: só então se regista o contador dela)
          if (t) t.conflict = true;
        } else if (e.status === 409 && e.data && typeof e.data.cifrada === 'boolean') {
          // A nota foi cifrada, decifrada ou mudou de frase-passe noutro sítio: este rascunho já não serve
          // (e o texto simples de uma nota que agora está cifrada não pode ficar neste dispositivo)
          store.del(k);
          vault.delete(p);
          if (t) Object.assign(t, { snap: null, dirty: false });
        } else if (e.status === 409 && t) t.conflict = true; // mostra-se ao abrir
      }
    }
    markTabs();
  }

  let syncingOutbox = false;
  async function syncOutbox() {
    if (syncingOutbox) return;
    syncingOutbox = true;
    try { await flushPending(); await flushDrafts(); } finally { syncingOutbox = false; }
  }

  // Guarda neste dispositivo (cache do service worker) todas as notas e as imagens delas, para ler e escrever sem ligação
  let prefetching = false;
  let prefetchSig = '';
  const offlineCopyOn = () => pref.get('markton:copia-offline') !== '0';
  async function prefetchOffline() {
    if (!offlineCopyOn() || prefetching || !window.caches || !navigator.serviceWorker?.controller || els.body.classList.contains('offline')) return;
    const docs = state.docs.filter((d) => !d.pending);
    const sig = docs.map((d) => d.path + ':' + d.updated).join('|');
    if (sig === prefetchSig) return;
    prefetching = true;
    try {
      const cache = await caches.open('markton-api');
      const media = await caches.open('markton-media');
      const todo = [];
      for (const d of docs) {
        const hit = await cache.match(docUrl(d.path));
        if (hit) { try { if ((await hit.json()).updated >= d.updated) continue; } catch { /* cópia estragada: volta a pedir */ } }
        todo.push(d);
      }
      const one = async (d) => {
        try {
          const r = await fetch(docUrl(d.path), { credentials: 'same-origin', cache: 'no-store' });
          if (!r.ok) return;
          const { content } = await r.json();
          for (const m of new Set(String(content).match(/\/media\/[A-Za-z0-9._-]+/g) || [])) {
            if (!(await media.match(m))) await fetch(m, { credentials: 'same-origin' }).catch(() => {});
          }
        } catch { /* fica para a próxima */ }
      };
      for (let i = 0; i < todo.length; i += 4) {
        if (els.body.classList.contains('offline')) return;
        await Promise.all(todo.slice(i, i + 4).map(one));
      }
      prefetchSig = sig;
    } finally {
      prefetching = false;
    }
  }

  /* ---------- Painéis ---------- */

  // Com um ecrã largo, duas notas lado a lado, como o editor dividido do VS Code ou os painéis do Obsidian. Cada
  // painel tem os seus separadores, o seu cabeçalho (nome, estado da gravação e modo) e a sua nota; a barra de
  // formatação, a barra de cima, os atalhos, o menu «/» e o «Sobre a nota» são do painel com o foco (G), e clicar ou
  // escrever num painel dá-lhe o foco. O código é o mesmo para os dois: state.path, state.tabs, …, o `editor` e os
  // elementos de els, lockEls e noticeEls são sempre os do painel com o foco, e o outro guarda os seus em `saved`
  // (como cada separador guarda os seus no registo: ver «Separadores»). Cada documento está num painel só: abri-lo
  // num painel tira-o do outro, e um painel que fica sem separadores fecha-se. groups[0] é sempre o da esquerda
  // (os separadores dele são os do espaço); o da direita guarda os seus em SIDE_KEY.
  const SIDE_KEY = 'markton:lado';
  let splitPrev = null; // o modo «Ambos» de antes de dividir (não cabe em meio ecrã), que volta ao fechar
  let movingPath = null; // o documento que está a passar de um painel para o outro (a chave de uma nota cifrada fica)
  function isSplit() { return els.body.classList.contains('split'); }
  function otherGroup() { return G === groups[0] ? groups[1] : groups[0]; }
  function otherTabs() { return isSplit() && otherGroup().saved ? otherGroup().saved.tabs : []; }
  // A nota à vista num painel, e a do painel sem o foco
  function pathOf(g) { return g === G ? state.path : g.saved ? g.saved.path : null; }
  function otherPath() { return isSplit() ? pathOf(otherGroup()) : null; }
  const shownInOther = (p) => Boolean(p) && p === otherPath();

  // Guarda o que é do painel com o foco (no registo do separador e em `saved`) e passa para `g` (só o estado)
  function swapGroup(g) {
    if (!quietSwap) { clearTimeout(state.saveTimer); clearTimeout(state.retryTimer); }
    stashActive();
    G.saved = { path: state.path, tabs: state.tabs, live: Boolean(state.live) };
    G = g;
    editor = g.editor;
    Object.assign(els, { preview: g.preview, previewPane: g.previewPane, tabsBar: g.tabsBar, tabs: g.tabs, tabNew: g.tabNew, conflict: g.conflict });
    if (isSplit()) els.title = g.title;
    Object.assign(lockEls, g.lock);
    Object.assign(noticeEls, g.notice);
    const s = g.saved || { path: null, tabs: [], live: Boolean(state.live) };
    g.saved = null;
    const tb = s.path ? s.tabs.find((x) => x.path === s.path) : null;
    state.tabs = s.tabs;
    state.live = s.live;
    Object.assign(state, tb
      ? { path: tb.path, updated: tb.updated, lastSaved: tb.lastSaved, dirty: tb.dirty, conflict: tb.conflict, titleLinked: tb.titleLinked, keepVersion: tb.keepVersion, cifrada: Boolean(tb.cifrada), locked: Boolean(tb.locked), cipherNotice: tb.cipherNotice || null }
      : { path: null, updated: 0, lastSaved: '', dirty: false, conflict: false, titleLinked: false, keepVersion: false, cifrada: false, locked: false, cipherNotice: null });
    els.body.dataset.view = g.root.dataset.view || 'write';
    els.body.classList.toggle('live', g.root.classList.contains('live'));
    els.body.classList.toggle('note-cifrada', state.cifrada);
    els.body.classList.toggle('note-locked', state.locked);
    els.body.dataset.mode = currentMode();
  }

  // O painel `g` ganha o foco (um clique, o teclado, ou uma nota que se abre nele). O que estava por gravar no outro
  // grava-se já: a gravação acaba no registo do separador dele
  function activateGroup(g) {
    if (!g || g === G || !isSplit() || quietSwap) return;
    const from = G;
    // o campo com o foco (o nome da nota, por exemplo) acaba o que estava a fazer enquanto o painel dele é o ativo
    const ae = document.activeElement;
    if (ae && ae !== document.body && from.root.contains(ae)) ae.blur();
    if (state.path && state.dirty && !state.conflict && !state.locked) {
      if (state.saving || state.renaming) from.flush = true; else saveNow();
    }
    if (from.renderTimer) { clearTimeout(from.renderTimer); from.renderTimer = 0; render(from); }
    swapGroup(g);
    afterGroupSwap();
  }
  function afterGroupSwap() {
    groups.forEach((x) => x.root.classList.toggle('active', x === G));
    setTitle(state.path);
    applyLive();
    markTabs();
    els.status.textContent = G.status.textContent;
    els.status.className = G.status.className.replace('pane-status', 'status');
    updateStats();
    renderOutline();
    loadBacklinks();
    if (state.path) { navRecord(state.path, { replace: true }); store.set('markton:ultimo', state.path); }
    saveLayout();
    if (G.changed) { G.changed = false; markDirty(); scheduleRender(); }
    const tb = tabOf(state.path);
    // (a nota deste painel mudou enquanto ele não tinha o foco, ou foi apagada: lê-se outra vez, ou abre-se a do lado)
    if (!state.path && state.tabs.length) openDoc(state.tabs[0].path, { quiet: true, replace: true });
    else if (state.path && (G.stale || (tb && !tb.snap && !state.locked))) { G.stale = false; openDoc(state.path, { reload: true, replace: true, quiet: true }); }
    else if (state.dirty && !state.conflict) scheduleSave(300);
    else if (state.path) checkRemoteChange();
  }

  // Passa de raspão pelo painel `g` para fazer nele `fn`, que é síncrona (redesenhar os separadores, bloquear a nota),
  // sem lhe dar o foco
  function withGroup(g, fn) {
    if (g === G || !isSplit()) return fn();
    const back = G;
    quietSwap++;
    swapGroup(g);
    try { return fn(); } finally {
      swapGroup(back);
      quietSwap--;
      if (state.path && state.dirty && !state.conflict && !state.locked) scheduleSave(300);
    }
  }
  // O mesmo para o que tem de esperar (fechar um separador do outro painel): dá-lhe o foco e devolve-o no fim
  async function inGroup(g, fn) {
    const back = G;
    activateGroup(g);
    try { return await fn(); } finally {
      if (isSplit() && G !== back && groups.includes(back) && !back.root.hidden) activateGroup(back);
    }
  }

  // A barra de formatação (uma só, por cima dos dois painéis, ou por cima do editor com um só) e voltar/avançar (no
  // painel da esquerda)
  function placeShared() {
    groups[0].tabsBar.prepend($('#navBack'), $('#navForward'));
    if (isSplit()) $('#groups').before(els.fmtBar);
    else G.workspace.before(els.fmtBar);
    groups.forEach((x) => x.root.classList.toggle('active', x === G));
    requestAnimationFrame(() => groups.forEach((x) => { if (x.editor && !x.root.hidden) x.editor.refresh(); }));
  }

  // Divide: o painel da direita aparece, vazio, no modo deste (quem chama abre lá uma nota)
  function enterSplit() {
    if (isSplit() || !wide.matches) return false;
    const g = groups[1];
    if (!g.editor) { g.editor = createEditor(g); bindEditor(g.editor); }
    splitPrev = els.body.dataset.view === 'split' ? 'split' : null;
    if (splitPrev) setView('write', { save: false });
    g.root.dataset.view = els.body.dataset.view;
    g.root.classList.toggle('live', liveOn());
    g.editor.setLive(liveOn());
    g.editor.setDoc('');
    g.editor.setEditable(false);
    g.saved = { path: null, tabs: [], live: Boolean(state.live) };
    groups[0].root.after(g.root);
    g.root.hidden = false;
    els.body.classList.add('split');
    els.title = G.title;
    setTitle(state.path);
    groupStatus(G, els.status.textContent, els.status.className.replace(/^status\s*/, ''));
    placeShared();
    return true;
  }

  // Tira o painel `g` (o que não tem o foco) e fica só o outro. `merge`: os separadores dele passam para o que fica
  function discardGroup(g, { merge = false } = {}) {
    if (!isSplit() || g === G) return;
    const gone = g.saved ? g.saved.tabs : [];
    if (merge) for (const t of gone) if (!state.tabs.some((x) => x.path === t.path)) state.tabs.push(Object.assign(t, { snap: null, preview: false }));
    Object.assign(g, { saved: null, stale: false, changed: false, flush: false });
    clearTimeout(g.renderTimer);
    g.editor.setDoc('');
    g.editor.setEditable(false);
    g.editor.setPrivate(false);
    g.preview.replaceChildren();
    g.tabs.replaceChildren(g.tabNew);
    g.tabsBar.hidden = true;
    for (const n of [g.conflict, g.lock.pane, g.notice.box]) n.hidden = true;
    g.root.classList.remove('note-locked', 'live');
    g.title.value = '';
    groupStatus(g, '');
    g.root.hidden = true;
    g.root.remove();
    els.body.classList.remove('split');
    if (g === groups[0]) groups.reverse(); // o que fica passa a ser o da esquerda
    els.title = $('#docTitle');
    placeShared();
    if (splitPrev && els.body.dataset.view === 'write') setView(splitPrev);
    splitPrev = null;
    renderTabs();
    setTitle(state.path);
    syncModeSeg();
    saveLayout();
  }
  // Fecha um painel (o botão ✕ do cabeçalho, ou o que ficou sem separadores): volta-se a uma só nota, a do outro
  async function closeGroup(g = G, opts) {
    if (!isSplit()) return;
    if (g === G) {
      await flushSave();
      if (!isSplit() || g !== G) return;
      activateGroup(otherGroup());
    }
    discardGroup(g, opts);
  }

  // Troca os painéis de lado
  function swapSides() {
    if (!isSplit()) return;
    groups.reverse();
    groups[0].root.after(groups[1].root);
    placeShared();
    withGroup(groups[0], renderTabs); // (os separadores da esquerda são os do espaço)
    saveLayout();
  }

  // Abre um documento no outro painel (e divide, se só houver um); num ecrã estreito, abre normalmente
  async function openSide(p, { anchor = '' } = {}) {
    if (!p) return;
    if (!wide.matches) { await openDoc(p, { pin: true }); return; }
    if (!isSplit()) {
      if (p === state.path && state.tabs.length < 2) return; // a única nota aberta: não fica nenhuma deste lado
      enterSplit();
    }
    activateGroup(otherGroup());
    const ok = await openDoc(p, { pin: true });
    if (ok && anchor) goToAnchor(anchor);
    if (ok === false && !state.tabs.length) await closeGroup(G);
  }

  // Abrir aqui um documento que está no outro painel: sai de lá (o painel fecha-se, se era o único)
  async function takeFromOther(p) {
    const og = otherGroup();
    movingPath = p;
    try {
      if (og.saved.tabs.length < 2) discardGroup(og);
      else if (og.saved.path !== p) withGroup(og, () => { state.tabs = state.tabs.filter((x) => x.path !== p); renderTabs(); });
      else await inGroup(og, () => closeTab(p));
    } finally {
      movingPath = null;
    }
  }

  // Documentos que deixaram de existir: saem também do outro painel (que se fecha, se ficar sem nenhum)
  function dropOtherTabs(gone) {
    if (!isSplit()) return;
    const og = otherGroup();
    const s = og.saved;
    if (!s.tabs.some((x) => gone(x.path))) return;
    s.tabs = s.tabs.filter((x) => !gone(x.path));
    if (!s.tabs.length) { discardGroup(og); return; }
    if (s.path && gone(s.path)) { blankGroup(og); s.path = null; }
    withGroup(og, renderTabs);
  }
  // Mudar o nome ou mover: os separadores e o cabeçalho do outro painel acompanham
  function renameOtherTabs(map) {
    if (!isSplit()) return;
    const og = otherGroup();
    const s = og.saved;
    for (const x of s.tabs) x.path = map(x.path);
    if (s.path) { s.path = map(s.path); og.title.value = nameOf(s.path); }
    withGroup(og, renderTabs);
  }
  // A nota à vista no painel sem o foco deixou de se poder mostrar (cifrada noutro sítio, chaves esquecidas,
  // apagada): sai já da vista, e volta a ser lida quando ele ganhar o foco
  function blankGroup(g) {
    const s = g.saved;
    const tb = s && s.path ? s.tabs.find((x) => x.path === s.path) : null;
    g.stale = true;
    g.editor.setDoc('');
    g.editor.setEditable(false);
    g.preview.replaceChildren();
    if (tb) Object.assign(tb, { snap: null, dirty: false });
    if (tb && isCifrada(tb.path)) { tb.locked = true; g.lock.pane.hidden = false; g.root.classList.add('note-locked'); }
  }
  // A nota à vista no painel sem o foco mudou no servidor (noutro dispositivo, numa tarefa marcada, numa
  // substituição): sem alterações por gravar, mostra-se já a nova; senão, fica para quando ele ganhar o foco
  async function refreshOther(p) {
    if (!isSplit()) return;
    const og = otherGroup();
    const s = og.saved;
    const tb = s.path && (p === undefined || p === s.path) ? s.tabs.find((x) => x.path === s.path) : null;
    if (!tb || tb.dirty || tb.conflict || tb.cifrada || tb.locked || isPending(tb.path)) return;
    let doc;
    try { doc = await api('GET', docUrl(tb.path)); } catch { return; }
    if (og === G || og.saved !== s || s.path !== tb.path || tb.dirty || og.changed) return;
    if (CIF.isEncrypted(doc.content)) { blankGroup(og); return; }
    const text = doc.content.replace(/\r\n?/g, '\n');
    if (text !== og.editor.getValue()) og.editor.replaceAll(text);
    Object.assign(tb, { updated: doc.updated, lastSaved: og.editor.getValue(), snap: og.editor.snapshot() });
    render(og);
  }
  // A lista chegou: a nota do painel sem o foco mudou noutro sítio?
  function syncOther() {
    const p = otherPath();
    const d = p && state.docs.find((x) => x.path === p);
    const tb = d && tabOf(p);
    if (tb && d.updated > tb.updated + 1 && !tb.dirty) refreshOther(p);
  }
  // Gravar o que ficou por gravar no painel sem o foco (passa por ele de raspão)
  function saveOther() {
    const p = otherPath();
    const tb = p && tabOf(p);
    if (!tb || !tb.dirty || tb.conflict || tb.locked) return false;
    if (state.saving || state.renaming) { otherGroup().flush = true; return true; }
    withGroup(otherGroup(), () => saveNow());
    return true;
  }
  function flushOther() {
    if (isSplit() && otherGroup().flush) { otherGroup().flush = false; saveOther(); }
  }
  // Antes de ler muitas notas (substituir em todas): tudo gravado, nos dois painéis
  async function flushBoth() {
    await flushSave();
    if (saveOther()) await flushSave();
  }

  // Os separadores do painel da direita, o modo dele e qual tem o foco (só no espaço onde ficaram)
  function saveLayout() {
    if (!isSplit()) { store.del(SIDE_KEY); return; }
    const g = groups[1];
    const s = g === G ? { path: state.path, tabs: state.tabs, live: Boolean(state.live) } : g.saved;
    store.set(SIDE_KEY, { space: state.space, paths: s.tabs.map((x) => x.path), active: s.path, view: g.root.dataset.view, live: s.live, focus: G === g ? 1 : 0 });
  }
  // Ao arrancar: os painéis da última vez (só com uma nota aberta à esquerda)
  // `focus`: a nota (do endereço) que fica à direita, com o foco
  async function restoreLayout(exists, focus = null) {
    const r = store.get(SIDE_KEY);
    if (!r || !wide.matches || !state.path) return;
    // (da versão anterior, com uma só nota ao lado: { path, mode })
    const old = !Array.isArray(r.paths);
    if (!old && (r.space || '') !== state.space) return;
    const left = new Set(state.tabs.map((x) => x.path));
    const paths = [...new Set((old ? [r.path] : r.paths).filter((p) => exists(p) && !left.has(p) && p !== state.path))];
    if (!paths.length) return;
    const back = G;
    enterSplit();
    activateGroup(groups[1]);
    state.tabs = paths.map((p) => newTab(p));
    setView(old || r.view === 'read' ? 'read' : r.view === 'write' ? 'write' : els.body.dataset.view);
    setLive(old ? r.mode === 'write' : typeof r.live === 'boolean' ? r.live : Boolean(state.live));
    const active = paths.includes(focus) ? focus : paths.includes(r.active) ? r.active : paths[0];
    if ((await openDoc(active, { quiet: true, replace: true })) === false && !state.tabs.length) { await closeGroup(G); return; }
    if (r.focus !== 1 && !focus) activateGroup(back);
  }

  // Clicar, tocar ou entrar com o teclado num painel dá-lhe o foco
  for (const g of groups) {
    const go = () => { if (g !== G && isSplit() && !quietSwap) activateGroup(g); };
    g.root.addEventListener('pointerdown', go, true);
    g.root.addEventListener('focusin', go, true);
    g.root.addEventListener('dragenter', () => { if (!dragTab) go(); }, true); // (um separador arrastado não muda de painel)
    g.close.addEventListener('click', () => closeGroup(g));
  }
  // Num ecrã estreito não há dois painéis: os separadores da direita passam para os da esquerda
  wide.addEventListener('change', () => {
    if (wide.matches || !isSplit()) return;
    if (G !== groups[0]) activateGroup(groups[0]);
    discardGroup(groups[1], { merge: true });
  });

  /* ---------- Modelos e nota do dia ---------- */

  // Os documentos da pasta dos modelos ("Modelos", ou a escolhida nas Definições) são modelos.
  // Variáveis: {{data}}, {{hora}}, {{dia}}, {{título}} e {{cursor}}
  // (os nomes que se procuram, em português e em inglês, valem em qualquer língua da app)
  const DAILY_TEMPLATES = ['nota do dia', 'diário', 'diario', 'daily note', 'journal']; // i18n: fixo
  // Cada espaço tem as suas pastas do diário e dos modelos (por omissão «Diário» e «Modelos», dentro do espaço) e o
  // seu modelo da nota do dia. Um modelo é uma nota da pasta dos modelos do espaço dela.
  const spaceDirs = () => ESP.folders(spaceInfo(), state.space);
  const isTemplate = (p) => ESP.isTemplate(p, state.spaceInfos, state.spaces);
  // O modelo escolhido para a nota do dia ('' automático, 'nenhum', ou o caminho completo)
  const dailyChoice = () => { const c = spaceInfo().modeloDiario || ''; return !c || c === 'nenhum' ? c : ESP.abs(c, state.space); };
  const templatesIn = (folder) => state.docs.filter((d) => d.path.startsWith(folder + '/')).sort((a, b) => collator.compare(a.path, b.path));
  const templates = () => templatesIn(spaceDirs().modelos);
  const isoDate = MarktonTarefas.isoDate;
  const fillTemplate = ESP.fillTemplate;

  // Cria o documento (o cursor fica onde estava {{cursor}}, ou no fim) e abre-o; se já existir, abre o que existe
  async function createAndOpen(p, content, { openIfExists = false } = {}) {
    const at = content.indexOf('{{cursor}}');
    const text = content.split('{{cursor}}').join('');
    let created;
    try {
      created = await createDoc(p, text);
    } catch (e) {
      if (e.status === 409 && openIfExists) { await loadList().catch(() => {}); await openDoc(p, { pin: true }); return p; }
      toast(e.status === 409 ? t('app.modelos.jaExiste', { nome: nameOf(p) }) : e.message, 'error');
      return null;
    }
    if (folderOf(created)) await loadList().catch(() => {});
    if (!wide.matches) closeDrawer();
    if (!(await openDoc(created, { pin: true }))) return created;
    if (els.body.dataset.view === 'read' && !liveOn()) setView(wide.matches ? 'split' : 'write');
    editor.setCursor(at >= 0 ? at : text.length);
    return created;
  }

  async function newFromTemplate(tpl) {
    let folder = currentFolder();
    if (isTemplate(folder + '/')) folder = state.space; // não criar documentos dentro da pasta dos modelos
    let raw;
    try { raw = (await api('GET', docUrl(tpl.path))).content; } catch (e) { toast(e.message, 'error'); return; }
    if (CIF.isEncrypted(raw)) { toast(t('app.modelos.cifrado'), 'error'); return; }
    const taken = state.docs.filter((d) => d.folder === folder).map((d) => d.name);
    const placeholder = uniqueName(t('app.docs.nomeNovo'), taken);
    const content = fillTemplate(raw, { title: placeholder });
    const name = uniqueName(titleToName(firstH1(content.split('{{cursor}}').join(''))) || placeholder, taken);
    await createAndOpen(childPath(folder, name), content);
  }

  // Um modelo de exemplo, para quem ainda não tem nenhum (na língua da app, com as variáveis dessa língua:
  // {{data}} ou {{date}}, e assim por diante; js/espacos.js preenche as duas)
  async function createFirstTemplate() {
    const dir = spaceDirs().modelos;
    const name = t('app.modelos.exemploNome');
    const p = childPath(dir, name);
    const vars = t('app.modelos.variaveis').split(' ').map((v) => `{{${v}}}`);
    const content = t('app.modelos.exemplo', { data: vars[0], hora: vars[1], cursor: vars[4] });
    try {
      await createDoc(p, content);
      await loadList().catch(() => {});
      await openDoc(p, { pin: true });
      toast(t('app.modelos.exemploCriado', { pasta: dir, variaveis: I18N.lista(vars) }));
    } catch (e) {
      toast(e.status === 409 ? t('app.modelos.exemploJaExiste', { nome: name }) : e.message, 'error');
    }
  }

  // Nota do dia: Diário/AAAA-MM-DD, a partir do modelo "Nota do dia" (ou "Diário"), se existir.
  // `day` (AAAA-MM-DD) é o dia escolhido no calendário: as datas do modelo são as desse dia; a hora é a de agora
  // O botão «Nota do dia» e o Alt+H funcionam desde o início, mas a nota do dia depende da lista (a nota que já existe
  // e o modelo «Nota do dia») e da configuração (a pasta do diário e o modelo escolhido): um clique antes de o arranque
  // as ler criava a nota com o modelo por omissão, ou noutra pasta. Espera-se por elas.
  let markListReady;
  const listReady = new Promise((resolve) => { markListReady = resolve; });
  async function dailyNote(day) {
    await listReady;
    const now = new Date();
    if (day) { const [y, m, d] = day.split('-').map(Number); now.setFullYear(y, m - 1, d); }
    const name = day || isoDate(now);
    const p = childPath(spaceDirs().diario, name);
    const existing = state.docs.find((d) => d.path.toLowerCase() === p.toLowerCase());
    if (existing) {
      if (!wide.matches) closeDrawer();
      await openDoc(existing.path, { pin: true });
      return;
    }
    const chosen = dailyChoice();
    const tpl = chosen === 'nenhum' ? null
      : chosen ? state.docs.find((d) => d.path === chosen)
      : templates().find((d) => DAILY_TEMPLATES.includes(d.name.toLowerCase()));
    let raw = '# {{dia}}\n\n{{cursor}}';
    if (tpl) {
      try { raw = (await api('GET', docUrl(tpl.path))).content; } catch (e) { toast(e.message, 'error'); return; }
      if (CIF.isEncrypted(raw)) raw = '# {{dia}}\n\n{{cursor}}'; // um modelo cifrado não serve de modelo
    }
    await createAndOpen(p, fillTemplate(raw, { title: name, now }), { openIfExists: true });
  }

  /* ---------- Calendário das notas do dia (o componente está em js/calendario.js) ---------- */

  // Três calendários com os mesmos dados: o da página de início, o do painel «Sobre esta nota» (só quando a nota
  // aberta é uma nota do dia) e o do diálogo (o comando e o botão ao lado de «Nota do dia», na lista de documentos)
  const CAL = MarktonCalendario;
  const openDay = (day) => { closePanel(); if (!infoWide.matches) closeDrawer(); return dailyNote(day); };
  const calendars = { start: CAL.create({ el, icon, open: openDay }), note: CAL.create({ el, icon, open: openDay }), dialog: CAL.create({ el, icon, open: openDay }) };
  $('#noteCal').append(calendars.note.el);
  const noteDay = () => (state.path ? CAL.dayOfNote(state.path, spaceDirs().diario) : null);
  const calendarOpen = () => els.panel.open && calendars.dialog.el.isConnected;
  // Com um calendário à vista fora da página de início, as tarefas também se mantêm em dia
  const calendarShown = () => calendarOpen() || (Boolean(noteDay()) && infoShown());
  // As notas do dia são as da pasta do diário (Definições → Modelos e diário); as tarefas, as que a página Tarefas usa
  const calendarData = () => ({ today: isoDate(new Date()), notes: CAL.dailyNotes(state.docs.filter((d) => !d.cifrada), spaceDirs().diario), tasks: tasks.items || [], selected: noteDay() });
  function updateCalendars() {
    const data = calendarData();
    if (atStart() && calendars.start.el.isConnected) calendars.start.update(data);
    calendars.note.update(data); // (escondido quando a nota aberta não é uma nota do dia)
    if (calendarOpen()) calendars.dialog.update(data);
  }
  // Página de início: o calendário é sempre o mesmo elemento (o mês onde se estava e o foco não se perdem ao redesenhar)
  function calendarBlock() {
    calendars.start.update(calendarData());
    const act = document.activeElement;
    if (calendars.start.el.contains(act)) queueMicrotask(() => act.focus({ preventScroll: true }));
    return el('section', { class: 'start-block start-cal' }, el('h2', { text: t('app.calendario.titulo') }), calendars.start.el);
  }
  // Painel «Sobre esta nota»: chamado a cada alteração da nota, só faz alguma coisa quando a nota aberta muda de dia
  let calNoteDay = null;
  function noteCalendar() {
    const day = noteDay();
    $('#noteCalCard').hidden = !day;
    if (day === calNoteDay) return;
    calNoteDay = day;
    updateCalendars();
    if (day) refreshTasks();
  }
  function showCalendar() {
    closeDrawer();
    const data = calendarData();
    calendars.dialog.update(data);
    calendars.dialog.show(data.selected || data.today);
    openPanel(t('app.calendario.titulo'), calendars.dialog.el, 'narrow cal-panel');
    calendars.dialog.focus();
    refreshTasks();
  }
  $('#calendarBtn').addEventListener('click', () => showCalendar());

  /* ---------- Abrir rápido (Ctrl+P) e comandos (Ctrl+Shift+P ou ">") ---------- */

  const quick = { el: $('#quick'), input: $('#quickInput'), list: $('#quickList'), items: [], sel: 0, mode: null };
  const QUICK_PLACEHOLDER = quick.input.placeholder;
  const RECENT_KEY = 'markton:recentes';
  const foldText = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function pushRecent(p) {
    const r = (store.get(RECENT_KEY) || []).filter((x) => x !== p);
    r.unshift(p);
    store.set(RECENT_KEY, r.slice(0, 60));
  }

  // Correspondência aproximada: todas as letras da pesquisa aparecem por ordem no texto.
  // Prefere o texto seguido e o início de palavras. Devolve { score, pos } ou null.
  function fuzzy(q, text) {
    const t = foldText(text);
    const exactPos = t.length === text.length;
    const wordStart = (i) => i === 0 || /[\s\-_/.(),]/.test(t[i - 1]);
    const sub = t.indexOf(q);
    if (sub >= 0) {
      // Seguido: escolher a ocorrência que começa uma palavra, se houver
      let at = sub;
      for (let i = sub; i >= 0; i = t.indexOf(q, i + 1)) if (wordStart(i)) { at = i; break; }
      const score = 100 + (at === 0 ? 30 : 0) + (wordStart(at) ? 15 : 0) + (q.length === t.length ? 40 : 0) - t.length * 0.05;
      return { score, pos: exactPos ? Array.from({ length: q.length }, (_, k) => at + k) : [] };
    }
    let ti = 0;
    let prev = -2;
    let score = 0;
    const pos = [];
    for (const ch of q) {
      if (ch === ' ') continue;
      const i = t.indexOf(ch, ti);
      if (i < 0) return null;
      pos.push(i);
      score += i === prev + 1 ? 4 : 1;
      if (wordStart(i)) score += 3;
      prev = i;
      ti = i + 1;
    }
    return { score: score - pos[0] * 0.1 - t.length * 0.02, pos: exactPos ? pos : [] };
  }

  function marked(text, pos) {
    if (!pos || !pos.length) return document.createTextNode(text);
    const frag = document.createDocumentFragment();
    const set = new Set(pos);
    let run = '';
    let inMark = false;
    const flush = () => { if (run) frag.append(inMark ? el('mark', { text: run }) : run); run = ''; };
    for (let i = 0; i < text.length; i++) {
      const m = set.has(i);
      if (m !== inMark) { flush(); inMark = m; }
      run += text[i];
    }
    flush();
    return frag;
  }

  const MOD = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl';
  const ALT = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌥' : 'Alt';
  function commands() {
    const doc = Boolean(state.path);
    const topFolder = state.path && state.path.includes('/') ? state.path.slice(0, state.path.indexOf('/')) : '';
    const list = [
      { label: t('app.comandos.novoDocumento'), icon: 'i-plus', keys: `${ALT}+N`, run: () => newDoc() },
      { label: t('app.comandos.novaPasta'), icon: 'i-folder-plus', keys: `${ALT}+Shift+N`, run: () => newFolder() },
      { label: t('app.comandos.novoDeModelo'), icon: 'i-template', run: () => openQuick('', 'template') },
      { label: t('app.comandos.notaDoDia'), icon: 'i-calendar', keys: `${ALT}+H`, run: () => dailyNote() },
      { label: t('app.comandos.calendario'), icon: 'i-calendar', run: () => showCalendar() },
      { label: t('app.comandos.tarefas'), icon: 'i-check', keys: `${ALT}+T`, run: () => goTasks() },
      { label: t('app.comandos.mudarEspaco'), icon: 'i-space', keys: `${ALT}+S`, run: () => pickSpace() },
      ...state.spaceInfos.filter((i) => i.pasta !== state.space).map((i) => ({ label: t('app.comandos.espaco', { nome: i.nome }), icon: 'i-space', run: () => setSpace(i.pasta) })),
      { label: t('app.comandos.gerirEspacos'), icon: 'i-space', run: () => openSpaceManager() },
      { label: t('app.comandos.novoEspaco'), icon: 'i-space', run: () => openSpaceManager('new') },
      doc && { label: t('app.comandos.moverParaEspaco'), icon: 'i-space', run: () => moveToSpace('doc', state.path, els.moreBtn) },
      topFolder && !state.space && { label: t('app.comandos.pastaEmEspaco', { pasta: topFolder }), icon: 'i-space', run: () => markSpace(topFolder) },
      ...modeList().map((m) => ({ label: t('app.comandos.vista', { nome: MODES[m].name, dica: MODES[m].hint }), icon: MODES[m].icon, keys: m === 'live' ? `${MOD}+Shift+L` : undefined, run: () => setMode(m) })),
      { label: isDark() ? t('app.comandos.temaClaro') : t('app.comandos.temaEscuro'), icon: isDark() ? 'i-sun' : 'i-moon', run: () => toggleTheme() },
      { label: t('app.comandos.lista'), icon: 'i-sidebar', keys: `${MOD}+\\`, run: () => { if (wide.matches) setSidebar(!els.body.classList.contains('sidebar-collapsed')); else openDrawer(); } },
      doc && { label: t('app.comandos.painelNota'), icon: 'i-info', run: () => setInfo(!infoShown()) },
      { label: t('app.comandos.procurarDocumentos'), icon: 'i-search', keys: `${MOD}+O`, run: () => focusSearch() },
      doc && { label: t('app.comandos.procurarSubstituir'), icon: 'i-find', keys: `${MOD}+F`, run: () => runAction('find') },
      { label: t('app.comandos.substituirTodas'), icon: 'i-find', keys: `${MOD}+Shift+H`, run: () => showReplaceAll() },
      doc && { label: t('app.comandos.mudarNome'), icon: 'i-edit', keys: 'F2', run: () => renameDoc() },
      doc && { label: t('app.comandos.moverPasta'), icon: 'i-move', run: () => moveDoc() },
      doc && { label: state.docs.find((d) => d.path === state.path)?.fav ? t('app.comandos.removerFavoritos') : t('app.comandos.adicionarFavoritos'), icon: 'i-star', run: () => toggleFav() },
      doc && { label: t('app.comandos.historico'), icon: 'i-history', run: () => runAction('history') },
      doc && !state.cifrada && { label: t('app.comandos.partilhar'), icon: 'i-share', run: () => runAction('share') },
      doc && !state.cifrada && { label: t('app.comandos.cifrar'), icon: 'i-lock', run: () => runAction('cifrar') },
      vault.size > 0 && { label: t('app.comandos.bloquear'), icon: 'i-lock', run: () => lockAll() },
      doc && state.cifrada && { label: t('app.comandos.mudarFrase'), icon: 'i-key', run: () => runAction('mudar-frase') },
      doc && state.cifrada && { label: t('app.comandos.decifrar'), icon: 'i-unlock', run: () => runAction('decifrar') },
      doc && { label: t('app.comandos.copiarMd'), icon: 'i-copy', run: () => runAction('copy-md') },
      doc && { label: t('app.comandos.copiarHtml'), icon: 'i-copy', run: () => runAction('copy-html') },
      doc && { label: t('app.comandos.exportarMd'), icon: 'i-download', run: () => runAction('export-md') },
      doc && { label: t('app.comandos.exportarHtml'), icon: 'i-download', run: () => runAction('export-html') },
      doc && { label: t('app.comandos.exportarPdf'), icon: 'i-print', run: () => runAction('export-pdf') },
      doc && { label: t('app.comandos.mostrarNaLista'), icon: 'i-folder', run: () => revealDoc(state.path) },
      wide.matches && { label: t('app.comandos.abrirAoLado'), icon: 'i-side', keys: `${MOD}+Enter`, run: () => openQuick('', 'side') },
      isSplit() && { label: t('app.comandos.trocarLado'), icon: 'i-swap', run: () => swapSides() },
      isSplit() && { label: t('app.comandos.fecharLado'), icon: 'i-x', run: () => closeGroup(G) },
      doc && { label: t('app.comandos.fecharSeparador'), icon: 'i-x', keys: `${ALT}+W`, run: () => closeTab(state.path) },
      state.tabs.length > 1 && { label: t('app.comandos.fecharOutros'), icon: 'i-x', run: () => closeTabs((tb) => tb.path === state.path) },
      doc && { label: t('app.comandos.apagar'), icon: 'i-trash', run: () => deleteDocAsk() },
      { label: t('app.comandos.definicoes'), icon: 'i-gear', keys: `${MOD}+,`, run: () => goSettings() },
      { label: t('app.comandos.lixo'), icon: 'i-trash', run: () => showTrash() },
      { label: t('app.comandos.inicio'), icon: 'i-home', keys: 'Alt+I', run: () => goHome() },
      { label: t('app.comandos.api'), icon: 'i-book', run: () => goHelp() },
      { label: t('app.comandos.backup'), icon: 'i-archive', run: () => downloadBackup() },
      { label: t('app.comandos.contaSeguranca'), icon: 'i-shield', run: () => showSecurity() },
      { label: t('app.comandos.sessoes'), icon: 'i-key', run: () => goSettings('sessoes') },
      { label: t('app.comandos.dadosBackup'), icon: 'i-archive', run: () => goSettings('dados') },
      state.session && state.session.auth && { label: t('app.comandos.mudarPassword'), icon: 'i-key', run: () => goSettings('seguranca').then(() => $('#pwToggle')?.click()) },
      { label: t('app.comandos.atalhos'), icon: 'i-keyboard', keys: '?', run: () => showShortcuts() },
      state.session && state.session.auth && { label: t('app.comandos.terminarSessao'), icon: 'i-logout', run: () => logout() },
      // Cada opção das Definições («Definições: Tema»): escolher leva à opção, sem a alterar
      ...settingOptions().map((o) => ({ label: t('app.comandos.opcao', { opcao: o.label }), meta: o.seccao.label, icon: o.seccao.icon, opt: o, run: () => goSettingOption(o.id) }))
    ];
    return list.filter(Boolean);
  }

  // Um comando corresponde à pesquisa pelo nome (aproximado). Os das opções das Definições, pelo nome seguido
  // ou pelo que a pesquisa das Definições aceita (sinónimos, secção, descrição), e estes ficam depois dos de nome.
  // Com nomes igualmente parecidos, um comando que faz alguma coisa fica antes de uma opção das Definições
  // (">modelo" continua a dar «Novo documento a partir de modelo…» e não «Definições: Modelo da nota do dia»).
  function commandMatch(q, c) {
    if (!c.opt) return fuzzy(q, c.label);
    if (foldText(c.label).includes(q)) { const m = fuzzy(q, c.label); return { ...m, score: m.score - 20 }; }
    const p = DEFS.pontuar(q.replace(/^(definicoes|settings):?\s*/, ''), c.opt);
    return p ? { score: p / 20, pos: [] } : null;
  }

  // Cria um documento com o nome escrito (na pasta do documento aberto, se o nome não tiver pasta) e abre-o
  async function createFromQuick(name) {
    const clean = name.replace(/^\/+|\/+$/g, '').trim();
    if (!clean) return;
    // "Pasta/Nome" é sempre dentro do espaço ativo
    const target = !clean.includes('/') ? childPath(currentFolder(), clean) : ESP.abs(clean, state.space);
    try {
      const p = await createDoc(target, `# ${nameOf(target)}\n\n`);
      if (folderOf(p)) await loadList().catch(() => {});
      await openDoc(p);
      if (wide.matches) editor.moveToEnd();
    } catch (e) {
      toast(e.status === 409 ? t('app.comandos.jaExiste', { nome: nameOf(target) }) : e.message, 'error');
    }
  }

  function quickResults(raw) {
    if (quick.mode === 'template') {
      const list = templates();
      if (!list.length) return [{ kind: 'tpl-new' }];
      const q = foldText(raw.trim());
      if (!q) return list.map((d) => ({ kind: 'tpl', d }));
      return list.map((d) => ({ kind: 'tpl', d, m: fuzzy(q, d.name) })).filter((r) => r.m).sort((a, b) => b.m.score - a.m.score);
    }
    if (quick.mode === 'space') {
      const q = foldText(raw.trim());
      const list = state.spaceInfos.map((i) => ({ kind: 'space', s: i.pasta, m: q ? fuzzy(q, i.nome) : null }));
      return q ? list.filter((r) => r.m).sort((a, b) => b.m.score - a.m.score) : list;
    }
    const commandMode = raw.startsWith('>');
    const q = foldText((commandMode ? raw.slice(1) : raw).trim());
    const docs = spaceDocs(); // com um espaço ativo, só as notas dele
    if (commandMode) {
      const cmds = commands();
      if (!q) return cmds.map((c) => ({ kind: 'cmd', c }));
      return cmds.map((c) => ({ kind: 'cmd', c, m: commandMatch(q, c) })).filter((r) => r.m).sort((a, b) => b.m.score - a.m.score);
    }
    const open = new Set(state.tabs.map((t) => t.path));
    if (!q) {
      // Sem pesquisa: os abertos recentemente (o atual no fim), depois os editados há menos tempo
      const exists = new Map(docs.map((d) => [d.path, d]));
      const recent = (store.get(RECENT_KEY) || []).filter((p) => exists.has(p) && p !== state.path);
      const seen = new Set(recent);
      const rest = [...docs].sort((a, b) => b.updated - a.updated).filter((d) => !seen.has(d.path) && d.path !== state.path).map((d) => d.path);
      return [...recent, ...rest].slice(0, 40).map((p) => ({ kind: 'doc', d: exists.get(p), open: open.has(p), recent: seen.has(p) }));
    }
    const qn = q.replace(/\s+/g, ' ');
    const out = [];
    for (const d of docs) {
      const byName = fuzzy(qn, d.name);
      const byPath = q.includes('/') || !byName ? fuzzy(qn, d.path) : null;
      let m = byName;
      if (byPath && (!m || byPath.score * 0.8 > m.score)) m = { score: byPath.score * 0.8, pos: [], pathPos: byPath.pos };
      if (!m) continue;
      // Abertos e recentes primeiro, entre resultados parecidos
      const bonus = (open.has(d.path) ? 4 : 0) + (d.path === state.path ? -6 : 0);
      out.push({ kind: 'doc', d, m, open: open.has(d.path), score: m.score + bonus });
    }
    out.sort((a, b) => b.score - a.score || collator.compare(a.d.name, b.d.name));
    const results = out.slice(0, 60);
    const name = (commandMode ? raw.slice(1) : raw).trim();
    if (name && !docs.some((d) => foldText(d.name) === q || foldText(d.path) === q)) results.push({ kind: 'create', name });
    return results;
  }

  function renderQuick() {
    const raw = quick.input.value;
    quick.items = quickResults(raw);
    quick.sel = Math.min(quick.sel, Math.max(0, quick.items.length - 1));
    const nodes = [];
    const tplMode = quick.mode === 'template';
    const spaceMode = quick.mode === 'space';
    if (!raw.trim() && quick.items.length) nodes.push(el('li', { class: 'q-section', role: 'presentation', text: tplMode ? t('app.comandos.modelos') : spaceMode ? t('app.comandos.espacos') : t('app.comandos.recentes') }));
    if (raw === '>' && !tplMode && !spaceMode) nodes.push(el('li', { class: 'q-section', role: 'presentation', text: t('app.comandos.comandos') }));
    quick.items.forEach((it, i) => {
      const li = el('li', { role: 'option', id: 'quick-opt-' + i, 'aria-selected': String(i === quick.sel), 'data-i': String(i) });
      if (it.kind === 'cmd') {
        li.append(icon(it.c.icon), el('span', { class: 'q-text' }, el('span', { class: 'q-name' }, marked(it.c.label, it.m && it.m.pos)),
          it.c.meta ? el('span', { class: 'q-meta', text: it.c.meta }) : null));
        if (it.c.keys) li.append(el('span', { class: 'q-side' }, ...it.c.keys.split('+').map((k) => el('kbd', { text: k }))));
      } else if (it.kind === 'space') {
        const n = ESP.scope(state.allDocs, it.s, state.spaces).length;
        li.append(spaceMark(spaceInfo(it.s), 'in-menu'), el('span', { class: 'q-text' },
          el('span', { class: 'q-name' }, marked(spaceLabel(it.s), it.m && it.m.pos)),
          el('span', { class: 'q-meta', text: t(it.s ? 'app.comandos.notas' : 'app.comandos.espacoPrincipalNotas', { n }) })));
        if (it.s === state.space) li.append(el('span', { class: 'q-side', text: t('app.comandos.atual') }));
      } else if (it.kind === 'tpl') {
        const sub = it.d.folder.slice(spaceDirs().modelos.length + 1);
        li.append(icon('i-template'), el('span', { class: 'q-text' },
          el('span', { class: 'q-name' }, marked(it.d.name, it.m && it.m.pos)),
          sub ? el('span', { class: 'q-meta', text: sub.replace(/\//g, ' / ') }) : null));
      } else if (it.kind === 'tpl-new') {
        li.append(icon('i-plus'), el('span', { class: 'q-text' }, el('span', { class: 'q-name', text: t('app.comandos.primeiroModelo') }),
          el('span', { class: 'q-meta', text: t('app.comandos.modelosSao', { pasta: spaceDirs().modelos }) })));
      } else if (it.kind === 'create') {
        li.append(icon('i-plus'), el('span', { class: 'q-text' }, el('span', { class: 'q-name', text: t('app.comandos.criar', { nome: it.name }) }),
          el('span', { class: 'q-meta', text: it.name.includes('/') ? '' : (currentFolder() ? t('app.comandos.emPasta', { pasta: currentFolder().replace(/\//g, ' / ') }) : t('app.comandos.naRaiz')) })));
      } else {
        const d = it.d;
        li.append(icon(d.cifrada ? 'i-lock' : 'i-file'), el('span', { class: 'q-text' },
          el('span', { class: 'q-name' }, marked(d.name, it.m && it.m.pos)),
          d.folder ? el('span', { class: 'q-meta', text: d.folder.replace(/\//g, ' / ') }) : null));
        if (it.open) li.append(el('span', { class: 'q-side', text: d.path === state.path ? t('app.comandos.atual') : t('app.comandos.aberto') }));
      }
      nodes.push(li);
    });
    if (!quick.items.length) nodes.push(el('li', { class: 'q-empty', role: 'presentation', text: tplMode ? t('app.comandos.nenhumModelo') : spaceMode ? t('app.comandos.nenhumEspaco') : raw.startsWith('>') ? t('app.comandos.nenhumComando') : t('app.comandos.semDocumentos') }));
    quick.list.replaceChildren(...nodes);
    updateQuickSel(false);
  }

  function updateQuickSel(scroll = true) {
    quick.list.querySelectorAll('[role="option"]').forEach((li) => li.setAttribute('aria-selected', String(Number(li.dataset.i) === quick.sel)));
    const cur = quick.list.querySelector(`#quick-opt-${quick.sel}`);
    if (cur) quick.input.setAttribute('aria-activedescendant', cur.id); else quick.input.removeAttribute('aria-activedescendant');
    if (cur && scroll) cur.scrollIntoView({ block: 'nearest' });
  }

  function openQuick(prefix = '', mode = null) {
    quick.mode = mode;
    // (o texto de sempre vem da chave do HTML, se a tiver: a página pode ter sido traduzida depois de carregar)
    const plain = quick.input.dataset.i18nPlaceholder ? t(quick.input.dataset.i18nPlaceholder) : QUICK_PLACEHOLDER;
    quick.input.placeholder = mode === 'template' ? t('app.comandos.escolherModelo') : mode === 'side' ? t('app.comandos.abrirAoLadoDica') : mode === 'space' ? t('app.comandos.mudarEspacoDica') : plain;
    if (quick.el.open) { quick.input.value = prefix; quick.sel = 0; renderQuick(); quick.input.focus(); return; }
    toggleMenu(false);
    closePopover();
    closeDrawer();
    quick.input.value = prefix;
    quick.sel = 0;
    renderQuick();
    quick.el.showModal();
    quick.input.focus();
  }

  async function runQuick(i, { toSide = false } = {}) {
    const it = quick.items[i];
    if (!it) return;
    quick.el.close();
    if (it.kind === 'doc' && (toSide || quick.mode === 'side') && wide.matches) { await openSide(it.d.path); return; }
    if (it.kind === 'cmd') { it.c.run(); return; }
    if (it.kind === 'space') { await setSpace(it.s); return; }
    if (it.kind === 'create') { await createFromQuick(it.name); return; }
    if (it.kind === 'tpl') { await newFromTemplate(it.d); return; }
    if (it.kind === 'tpl-new') { await createFirstTemplate(); return; }
    const r = await openDoc(it.d.path, { pin: true });
    if (r && wide.matches && (els.body.dataset.view !== 'read' || liveOn())) editor.focus();
  }

  quick.input.addEventListener('input', () => { quick.sel = 0; renderQuick(); });
  quick.input.addEventListener('keydown', (e) => {
    const n = quick.items.length;
    if (e.key === 'ArrowDown' || (e.ctrlKey && e.key.toLowerCase() === 'n')) { e.preventDefault(); if (n) { quick.sel = (quick.sel + 1) % n; updateQuickSel(); } }
    else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key.toLowerCase() === 'p' && !e.shiftKey)) { e.preventDefault(); if (n) { quick.sel = (quick.sel - 1 + n) % n; updateQuickSel(); } }
    else if (e.key === 'PageDown') { e.preventDefault(); if (n) { quick.sel = Math.min(n - 1, quick.sel + 8); updateQuickSel(); } }
    else if (e.key === 'PageUp') { e.preventDefault(); if (n) { quick.sel = Math.max(0, quick.sel - 8); updateQuickSel(); } }
    else if (e.key === 'Enter') { e.preventDefault(); runQuick(quick.sel, { toSide: e.ctrlKey || e.metaKey }); }
    else if (e.key === 'Escape') { e.preventDefault(); quick.el.close(); }
  });
  quick.list.addEventListener('mousemove', (e) => {
    const li = e.target.closest('[role="option"]');
    if (li && Number(li.dataset.i) !== quick.sel) { quick.sel = Number(li.dataset.i); updateQuickSel(false); }
  });
  quick.list.addEventListener('click', (e) => {
    const li = e.target.closest('[role="option"]');
    if (li) runQuick(Number(li.dataset.i));
  });
  // Clicar fora (no fundo) fecha
  quick.el.addEventListener('click', (e) => { if (e.target === quick.el) quick.el.close(); });
  $('#quickBtn').addEventListener('click', () => openQuick());
  $('#dailyBtn').addEventListener('click', () => dailyNote());
  $('#homeBtn').addEventListener('click', () => goHome());

  /* ---------- Eventos ---------- */

  function focusSearch() {
    if (els.body.classList.contains('sidebar-collapsed')) setSidebar(false);
    if (!wide.matches) openDrawer();
    setTab('docs');
    els.search.focus();
    els.search.select();
  }
  function cycleView() {
    const modes = modeList();
    const i = modes.indexOf(currentMode());
    setMode(modes[(i + 1) % modes.length]);
  }
  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  // Atalhos globais. Os de tecla simples (/, ?, F2) só quando não se está a escrever.
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && !e.shiftKey && k === 's') { e.preventDefault(); saveNow(); }
    if (e.key === 'Escape') { toggleMenu(false); closeDrawer(); closePopover(); if ((state.selected.size || state.selectMode) && !els.dialog.open && !els.panel.open) clearSelection(); }
    if (els.dialog.open || els.panel.open || quick.el.open) return;
    const ae = document.activeElement;
    const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(ae?.tagName || '');
    const typing = inField || ae?.isContentEditable;
    if (mod && e.shiftKey && e.code === 'KeyE') { e.preventDefault(); focusList(); return; }
    if (mod && !e.shiftKey && !e.altKey && k === 'e') { e.preventDefault(); cycleView(); return; }
    if (mod && e.shiftKey && !e.altKey && e.code === 'KeyL' && !e.defaultPrevented) { e.preventDefault(); toggleLive(); return; }
    if (mod && !e.altKey && (e.code === 'Backslash' || e.code === 'IntlBackslash')) {
      e.preventDefault();
      if (wide.matches) setSidebar(!els.body.classList.contains('sidebar-collapsed'));
      else els.body.classList.contains('drawer-open') ? closeDrawer() : openDrawer();
      return;
    }
    if (mod && !e.shiftKey && k === 'o') { e.preventDefault(); focusSearch(); return; }
    // Voltar / avançar (no editor tratam-se no próprio editor)
    if (!e.defaultPrevented && ((e.altKey && !mod && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) || (IS_MAC && e.metaKey && (e.key === '[' || e.key === ']')))) {
      if (inField && !IS_MAC) return; // nos campos de texto, Alt+← fica para o campo
      e.preventDefault();
      if (e.key === 'ArrowLeft' || e.key === '[') navBack(); else navForward();
      return;
    }
    // Ctrl+P: abrir rápido (em vez de imprimir; imprimir continua no botão e no menu). Ctrl+Shift+P: comandos
    if (mod && !e.altKey && k === 'p') { e.preventDefault(); openQuick(e.shiftKey ? '>' : ''); return; }
    if (mod && !e.altKey && !e.shiftKey && e.key === ',') { e.preventDefault(); goSettings(); return; }
    // Nas Definições, Ctrl+F e "/" procuram uma definição (o "/" só quando não se está a escrever)
    if (atSettings() && !e.altKey && ((mod && !e.shiftKey && k === 'f') || (!mod && !typing && e.key === '/'))) { e.preventDefault(); focusSettingsSearch(); return; }
    if (mod && e.shiftKey && !e.altKey && e.code === 'KeyH') { e.preventDefault(); showReplaceAll(); return; }
    // Separadores. Ctrl+Tab e Ctrl+PgDn só chegam aqui onde o browser os deixa passar (ex.: app instalada)
    if (e.ctrlKey && !e.altKey && (e.key === 'Tab' || e.key === 'PageDown' || e.key === 'PageUp')) {
      if (state.tabs.length < 2) return;
      e.preventDefault();
      cycleTab(e.key === 'PageUp' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1);
      return;
    }
    if (e.altKey && !mod && !inField && !(IS_MAC && typing)) {
      if (e.code === 'KeyW' && !e.shiftKey) { e.preventDefault(); if (state.path) closeTab(state.path); return; }
      const digit = /^Digit([1-9])$/.exec(e.code);
      if (digit && !e.shiftKey) { e.preventDefault(); goToTab(Number(digit[1])); return; }
    }
    if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyI' && !inField && !(IS_MAC && typing)) { e.preventDefault(); goHome(); return; }
    // Alt+N: novo documento; Alt+Shift+N: nova pasta; Alt+H: nota do dia ("hoje")
    // (no Mac, Option+letra escreve um carácter no editor: aí só fora do texto)
    if (e.altKey && !mod && e.code === 'KeyN' && !inField && !(IS_MAC && typing)) {
      e.preventDefault();
      if (e.shiftKey) newFolder(); else newDoc();
      return;
    }
    if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyH' && !inField && !(IS_MAC && typing)) {
      e.preventDefault();
      dailyNote();
      return;
    }
    // Alt+T: as tarefas de todas as notas
    if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyT' && !inField && !(IS_MAC && typing)) {
      e.preventDefault();
      goTasks();
      return;
    }
    // Alt+S: mudar de espaço
    if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyS' && !inField && !(IS_MAC && typing)) {
      e.preventDefault();
      pickSpace();
      return;
    }
    if (typing || mod || e.altKey) return;
    if (e.key === '/') { e.preventDefault(); focusSearch(); }
    else if (e.key === '?') { e.preventDefault(); showShortcuts(); }
    else if (e.key === 'F2' && state.path && !els.docList.contains(ae)) { e.preventDefault(); renameDoc(); }
  });

  function shortcutsContent() {
    const m = IS_MAC ? '⌘' : 'Ctrl';
    const alt = IS_MAC ? '⌥' : 'Alt';
    // "ou" entre duas teclas (na língua da app): fica como texto, entre as teclas
    const ou = t('app.atalhos.ou');
    const a = (k) => t('app.atalhos.' + k);
    const groups = [
      [a('geral'), [
        [`${alt}+N`, a('novoDocumento')], [`${alt}+Shift+N`, a('novaPasta')], [`${alt}+H`, a('notaDoDia')], [`${alt}+T`, a('tarefas')], [`${alt}+S`, a('mudarEspaco')], [`${m}+S`, a('guardar')],
        [`${m}+Shift+H`, a('substituirTodas')], ['Alt+I', a('inicio')], [`${m}+P`, a('abrirRapido')], [`${m}+Shift+P`, a('comandos')], [`${m}+O  ${ou}  /`, a('procurar')], [`${m}+E`, a('modoSeguinte')], [`${m}+Shift+L`, a('modoFormatado')],
        [`${m}+\\`, a('lista')], [`${m}+Shift+E`, a('irLista')],
        ['F2', a('mudarNomeDoc')], [`${m}+,`, a('definicoes')], [`${m}+F  ${ou}  /`, a('procurarDefinicao')], ['?', a('estaAjuda')], ['Esc', a('fecharMenus')]
      ]],
      [a('separadores'), [
        [IS_MAC ? '⌘+[  /  ⌘+]' : 'Alt+←  /  Alt+→', a('voltarAvancar')],
        [t('app.atalhos.cliqueLigacao', { m }), a('abrirAoLado')],
        [`${alt}+1 … ${alt}+8`, a('irSeparador')], [`${alt}+9`, a('ultimoSeparador')], [`${alt}+W`, a('fecharSeparador')],
        [`Ctrl+Tab  /  Ctrl+Shift+Tab`, a('separadorSeguinte')],
        [a('botaoMeio'), a('fecharSeparador')], [a('botaoDireito'), a('fecharOutros')], [a('arrastar'), a('mudarOrdem')]
      ]],
      [a('listaDocumentos'), [
        ['↑ ↓', a('linha')], ['→', a('abrirPasta')], ['←', a('fecharPasta')],
        ['Home / End', a('primeiraUltima')], ['Enter', a('abrir')], [a('letras'), a('saltarNome')],
        ['F2', a('mudarNome')], ['Delete', a('apagar')],
        [t('app.atalhos.clique', { m }), a('selecionarVarios')], [t('app.atalhos.shiftClique', { ou }), a('intervalo')], [`${m}+A`, a('todos')]
      ]],
      [a('editor'), [
        [`${m}+B`, a('negrito')], [`${m}+I`, a('italico')], [`${m}+K`, a('ligacao')], [`${m}+Shift+X`, a('riscado')],
        [`${m}+Z  /  ${m}+Shift+Z`, a('anular')], [`${m}+F`, a('procurarSubstituir')], ['[[', a('ligacaoNota')],
        ['/', a('inserirBloco')], [t('app.atalhos.clique', { m }), a('seguirLigacao')]
      ]]
    ];
    // (as partes ímpares do split são os separadores, " ou " e " / ")
    const between = new RegExp(`(\\s+${ou}\\s+|\\s+\\/\\s+)`);
    return el('div', { class: 'shortcuts' }, ...groups.map(([title, rows]) => el('section', { class: 'sec' },
      el('h3', { text: title }),
      el('dl', {}, ...rows.flatMap(([keys, what]) => [el('dt', {}, ...keys.split(between).map((part, i) => (i % 2 ? part : el('kbd', { text: part })))), el('dd', { text: what })])))));
  }
  function showShortcuts() { openPanel(t('app.atalhos.titulo'), shortcutsContent(), 'narrow'); }
  els.search.addEventListener('input', onSearchInput);
  els.search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') els.docList.querySelector('.doc-row')?.click();
    if (e.key === 'Escape') { els.search.value = ''; onSearchInput(); els.search.blur(); }
  });

  for (const g of groups) g.previewPane.addEventListener('scroll', () => { if (g === G) requestAnimationFrame(updateActiveHeading); }, { passive: true });

  // Pré-visualização: copiar blocos de código e seguir [[ligações]] (nos dois painéis: o clique dá antes o foco ao dele)
  for (const g of groups) MarktonMarkdown.bindCodeCopy(g.preview);
  for (const g of groups) g.preview.addEventListener('click', async (e) => {
    if (e.target.closest('.code-copy, code.code-click')) return;
    const wiki = e.target.closest('a.wikilink');
    if (wiki) {
      e.preventDefault();
      // Ctrl+clique (⌘ no Mac): abre ao lado
      if ((e.ctrlKey || e.metaKey) && wide.matches) {
        const r = resolveTarget(wiki.dataset.wiki);
        if (r.doc && r.doc !== state.path) { openSide(r.doc, { anchor: r.anchor }); return; }
      }
      followWiki(wiki.dataset.wiki);
      return;
    }
    const tag = e.target.closest('a.tag');
    if (tag) {
      e.preventDefault();
      showTag(tag.dataset.tag);
    }
  });
  // Painel "Sobre esta nota": as etiquetas e as [[ligações]] escritas nas propriedades
  $('#noteProps').addEventListener('click', (e) => {
    const tag = e.target.closest('a.tag');
    const wiki = e.target.closest('a.wikilink');
    if (!tag && !wiki) return;
    e.preventDefault();
    closeDrawer();
    if (tag) showTag(tag.dataset.tag); else followWiki(wiki.dataset.wiki);
  });
  async function followWiki(target) {
    const r = resolveTarget(target);
    if (r.doc) {
      const ok = r.doc === state.path ? true : await openDoc(r.doc, { preview: true });
      if (ok && r.anchor) goToAnchor(r.anchor);
      return;
    }
    if (!r.base) return;
    target = r.base;
    // Uma nota de outro espaço: as ligações não passam de um espaço para outro, mas o clique leva lá
    const other = findLink(target).other;
    if (other) {
      const ok = await openDoc(other.path, { preview: true });
      if (ok) { toast(t('app.comandos.estasNoEspaco', { espaco: spaceLabel(state.space) })); if (r.anchor) goToAnchor(r.anchor); }
      return;
    }
    const ok = await ask({ title: t('app.comandos.criarDocumentoTitulo'), text: t('app.comandos.criarDocumentoTexto', { nome: target }), ok: t('comum.criar') });
    if (!ok) return;
    try { const p = await createDoc(target.includes('/') ? ESP.abs(target, state.space) : childPath(currentFolder(), target), `# ${nameOf(target)}\n\n`); await openDoc(p); } catch (err) { toast(err.message, 'error'); }
  }

  window.addEventListener('hashchange', async () => {
    if (entradaNossa(history.state)) return; // voltar/avançar: trata o popstate
    const h = readHash();
    if (!h) return;
    // Um endereço com espaço (#/e/Trabalho/…) muda para ele; sem espaço, é o principal (o endereço de uma nota leva
    // ao espaço dela: os endereços de antes dos espaços isolados continuam a servir)
    let switched = false;
    const p = h.p;
    const page = !p || p.startsWith('/') || /^titulo-\d+$/.test(p);
    const want = h.space !== null ? (h.space ? ESP.find(state.spaces, h.space) : '') : page ? '' : spaceOfPath(p);
    if (want === null) toast(t('app.espacos.naoExiste', { espaco: h.space }), 'error');
    else if (want !== state.space) { await flushSave(); swapSpace(want); switched = true; }
    if (!p) { if (switched) showEmpty(); else if (h.space !== null) syncAddress(); return; }
    if (p === state.path || /^titulo-\d+$/.test(p)) return;
    if (p === '/definicoes' || p.startsWith('/definicoes/')) { goSettings(p.split('/')[2] || undefined); return; }
    if (p === '/tarefas') { goTasks(); return; }
    if (p === '/ajuda/api' || p.startsWith('/ajuda/api/')) { goHelp(p.split('/')[3] || undefined); return; }
    // Pode ter sido criado noutro dispositivo: atualizar a lista antes de desistir
    if (!state.docs.some((d) => d.path === p)) await loadList().catch(() => {});
    if (state.docs.some((d) => d.path === p)) openDoc(p, { preview: true });
    else { toast(t('app.aoLado.naoExiste', { nome: p }), 'error'); if (switched) showEmpty(); }
  });

  // Não tirar o foco ao editor: a seleção mantém-se (e o teclado continua aberto no telemóvel)
  for (const bar of [els.toolbar, els.fmtBar]) {
    bar.addEventListener('pointerdown', (e) => e.preventDefault());
    bar.addEventListener('mousedown', (e) => e.preventDefault());
  }
  els.toolbar.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-fmt]');
    if (b && state.path) { FORMATS[b.dataset.fmt](); scheduleFormatBar(); }
  });
  // Na barra há também os botões que abrem um menu (Inserir e o nível do Título): outro toque no mesmo botão fecha-o
  els.fmtBar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !state.path) return;
    const open = slash.ed === editor && slash.ctx ? slash.ctx.botao : null;
    if (open) editor.slashClose();
    if (!b.dataset.menu) FORMATS[b.dataset.fmt]();
    else if (!open || open.el !== b) { editor.focus(); editor.slashOpen({ el: b, onde: b.dataset.menu }); }
    scheduleFormatBar();
  });
  modeButtons().forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  $('#newDoc').addEventListener('click', () => newDoc());
  for (const g of groups) g.tabNew.addEventListener('click', () => newDoc());

  // Barra de separadores: clicar muda, ✕ ou botão do meio fecha, botão direito abre o menu, arrastar reordena
  const tabAt = (node) => node && node.closest && node.closest('.doctab');
  let dragTab = null;
  const clearTabDrop = () => groups.forEach((g) => g.tabs.querySelectorAll('.drop-before, .drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after')));
  // Posição de inserção (índice em state.tabs) para o ponteiro em x
  function tabDropIndex(e) {
    const nodes = [...els.tabs.querySelectorAll('.doctab')];
    for (let i = 0; i < nodes.length; i++) {
      const r = nodes[i].getBoundingClientRect();
      if (e.clientX < r.left + r.width / 2) return { i, node: nodes[i], side: 'before' };
    }
    return { i: nodes.length, node: nodes[nodes.length - 1], side: 'after' };
  }
  // (as barras dos dois painéis: um clique, ou o foco, dá antes o foco ao painel da barra; largar ali também)
  for (const g of groups) {
    g.tabs.addEventListener('click', (e) => {
      const tab = tabAt(e.target);
      if (!tab) return;
      if (e.target.closest('.doctab-close')) { e.stopPropagation(); closeTab(tab.dataset.path); return; }
      // No computador, o cursor volta ao texto (onde estava); no telemóvel não, para não abrir o teclado
      openDoc(tab.dataset.path).then((r) => { if (r && wide.matches && (els.body.dataset.view !== 'read' || liveOn())) editor.focus(); });
    });
    g.tabs.addEventListener('dblclick', (e) => { const tab = tabAt(e.target); if (tab && !e.target.closest('.doctab-close')) pinTab(tab.dataset.path); });
    g.tabs.addEventListener('mousedown', (e) => { if (e.button === 1 && tabAt(e.target)) e.preventDefault(); });
    g.tabs.addEventListener('auxclick', (e) => {
      const tab = tabAt(e.target);
      if (e.button === 1 && tab) { e.preventDefault(); closeTab(tab.dataset.path); }
    });
    g.tabs.addEventListener('contextmenu', (e) => {
      const tab = tabAt(e.target);
      if (!tab) return;
      e.preventDefault();
      tabMenu(tab.dataset.path, tab);
    });
    g.tabs.addEventListener('keydown', (e) => {
      const tab = tabAt(e.target);
      if (!tab || e.ctrlKey || e.metaKey || e.altKey) return;
      const i = state.tabs.findIndex((t) => t.path === tab.dataset.path);
      const go = (j) => { const t = state.tabs[j]; if (t) { e.preventDefault(); openDoc(t.path); els.tabs.querySelector(`.doctab[data-path="${CSS.escape(t.path)}"] .doctab-btn`)?.focus(); } };
      if (e.key === 'ArrowRight') go(i + 1);
      else if (e.key === 'ArrowLeft') go(i - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(state.tabs.length - 1);
      else if (e.key === 'Delete') { e.preventDefault(); closeTab(tab.dataset.path); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDoc(tab.dataset.path).then(() => editor.focus()); }
    });
    // Rodinha vertical desloca a barra na horizontal
    g.tabs.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && g.tabs.scrollWidth > g.tabs.clientWidth) { g.tabs.scrollLeft += e.deltaY; e.preventDefault(); }
    }, { passive: false });

    g.tabs.addEventListener('dragstart', (e) => {
      const tab = tabAt(e.target);
      if (!tab) return;
      dragTab = tab.dataset.path;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-markton-tab', dragTab);
      requestAnimationFrame(() => tab.classList.add('dragging'));
    });
    g.tabsBar.addEventListener('dragover', (e) => {
      // Também se pode largar aqui um documento arrastado da lista: abre-o num separador. Um separador só muda de
      // lugar no painel dele
      if ((!dragTab && !dragItems) || (dragTab && g !== G)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      clearTabDrop();
      const at = tabDropIndex(e);
      if (at.node) at.node.classList.add(at.side === 'before' ? 'drop-before' : 'drop-after');
    });
    g.tabsBar.addEventListener('dragleave', (e) => { if (!g.tabsBar.contains(e.relatedTarget)) clearTabDrop(); });
    g.tabsBar.addEventListener('drop', async (e) => {
      if ((!dragTab && !dragItems) || (dragTab && g !== G)) return;
      e.preventDefault();
      e.stopPropagation();
      clearTabDrop();
      let { i } = tabDropIndex(e);
      if (dragTab) {
        const t = tabOf(dragTab);
        const from = state.tabs.indexOf(t);
        dragTab = null;
        if (from < 0) return;
        state.tabs.splice(from, 1);
        state.tabs.splice(from < i ? i - 1 : i, 0, t);
        renderTabs();
        return;
      }
      const docs = dragItems.filter((it) => it.kind === 'doc').map((it) => it.path);
      endDrag();
      for (const p of docs) {
        if ((await openDoc(p)) !== true) continue;
        // Pôr o separador onde foi largado
        const t = tabOf(state.path);
        const from = state.tabs.indexOf(t);
        state.tabs.splice(from, 1);
        i = Math.min(from < i ? i - 1 : i, state.tabs.length);
        state.tabs.splice(i, 0, t);
        i++;
        renderTabs();
      }
    });
    g.tabs.addEventListener('dragend', () => {
      dragTab = null;
      clearTabDrop();
      g.tabs.querySelectorAll('.dragging').forEach((n) => n.classList.remove('dragging'));
    });
  }
  $('#newFolder').addEventListener('click', () => newFolder());
  $('#importBtn').addEventListener('click', () => showPopover($('#importBtn'), [
    { icon: 'i-file', label: t('app.importar.ficheirosMd'), run: () => els.importInput.click() },
    { icon: 'i-folder', label: t('app.importar.pasta'), run: () => $('#importDirInput').click() }
  ]));
  $('#importDirInput').addEventListener('change', () => {
    const input = $('#importDirInput');
    const list = [...input.files]
      .map((f) => ({ rel: f.webkitRelativePath || f.name, file: f }))
      .filter((f) => !f.rel.split('/').some((seg) => seg.startsWith('.')));
    input.value = '';
    if (list.length) importTree(list, state.space); // a pasta escolhida entra na raiz (ou na do espaço ativo), com o seu nome
  });
  els.importInput.addEventListener('change', () => {
    const files = [...els.importInput.files];
    els.importInput.value = '';
    const zip = files.find(isZip);
    if (zip) restoreZip(zip); else importFiles(files);
  });
  $('#restoreInput').addEventListener('change', () => {
    const f = $('#restoreInput').files[0];
    $('#restoreInput').value = '';
    if (f) restoreZip(f);
  });
  els.imageInput.addEventListener('change', () => { uploadMedia([...els.imageInput.files], mediaTarget || editor); mediaTarget = null; els.imageInput.value = ''; });
  // (o nome na barra de cima e, com dois painéis, os dos cabeçalhos; els.title é o do painel com o foco)
  for (const ti of [els.title, ...groups.map((g) => g.title)]) {
    ti.addEventListener('focus', () => { if (!ti.readOnly) ti.select(); });
    ti.addEventListener('input', sizeTitle);
    ti.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); ti.blur(); }
      if (e.key === 'Escape') { e.preventDefault(); ti.value = state.path ? nameOf(state.path) : ''; ti.blur(); }
    });
    ti.addEventListener('blur', () => { if (ti === els.title) commitTitle(); });
  }
  els.favBtn.addEventListener('click', toggleFav);
  els.sortBtn.addEventListener('click', () => setSort(state.sort === 'recent' ? 'name' : 'recent'));
  $('#selectBtn').addEventListener('click', () => setSelectMode(!(state.selectMode || state.selected.size)));
  $('#selAll').addEventListener('click', selectAllVisible);
  $('#selClose').addEventListener('click', () => clearSelection());
  $('#selMove').addEventListener('click', moveSelectionAsk);
  $('#selDelete').addEventListener('click', () => deleteItems(selectionItems()));
  $('#openDrawer').addEventListener('click', openDrawer);
  $('#closeDrawer').addEventListener('click', closeDrawer);
  $('#scrim').addEventListener('click', closeDrawer);
  $('#toggleSidebar').addEventListener('click', () => setSidebar(!els.body.classList.contains('sidebar-collapsed')));
  $('#accountBtn').addEventListener('click', (e) => accountMenu(e.currentTarget));
  $('#settingsBtn').addEventListener('click', () => goSettings());
  $('#infoBtn').addEventListener('click', () => setInfo(!infoShown()));
  $('#infoClose').addEventListener('click', () => setInfo(false));
  $('#panelClose').addEventListener('click', closePanel);
  els.panel.addEventListener('click', (e) => { if (e.target === els.panel) closePanel(); });
  els.syncBtn.addEventListener('click', () => { setSync(!state.sync); if (state.sync) syncPreview(); });
  document.querySelectorAll('.tabs [role="tab"]').forEach((t) => t.addEventListener('click', () => setTab(t.dataset.tab)));
  document.querySelectorAll('.bar-actions [data-action]').forEach((b) => b.addEventListener('click', () => runAction(b.dataset.action)));

  els.moreBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu(); });
  document.addEventListener('click', (e) => {
    if (!els.moreMenu.contains(e.target)) toggleMenu(false);
    if (popover && !popover.contains(e.target) && !e.target.closest('.row-act, [data-popover-anchor]')) closePopover();
  });
  window.addEventListener('resize', closePopover);
  els.docList.addEventListener('scroll', closePopover, { passive: true });
  els.moreMenu.addEventListener('click', (e) => {
    const sub = e.target.closest('button[data-sub]');
    if (sub) { e.stopPropagation(); menuView(sub.dataset.sub); return; }
    const back = e.target.closest('button[data-back]');
    if (back) {
      e.stopPropagation();
      const from = back.closest('.menu-view').dataset.view;
      menuView('main');
      els.moreMenu.querySelector(`[data-sub="${from}"]`).focus();
      return;
    }
    const b = e.target.closest('button[data-action]');
    if (!b) return;
    if (b.dataset.action === 'delete') {
      e.stopPropagation();
      if (!state.path) { toast(t('app.exportar.abreDocumento')); return; }
      confirmClick(b, e, { label: t('app.lista.confirmarApagarDocumento'), title: t('app.lista.cliqueApagarDocumento', { nome: nameOf(state.path) }), run: () => { toggleMenu(false); deleteDoc(); } });
      return;
    }
    toggleMenu(false);
    runAction(b.dataset.action);
  });

  for (const g of groups) g.conflictLoad.addEventListener('click', async () => {
    const p = state.path;
    store.del(DRAFT_PREFIX + p);
    state.dirty = false;
    showConflict(false);
    await openDoc(p, { reload: true });
    toast(t('app.offline.versaoServidor'));
  });
  for (const g of groups) g.conflictKeep.addEventListener('click', async () => {
    showConflict(false);
    state.dirty = true;
    await saveNow({ force: true });
    toast(t('app.offline.tuaVersao'));
  });

  // Arrastar ficheiros para a janela: .md importa, imagens entram no documento aberto
  let dragDepth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; els.dropzone.hidden = false; });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) els.dropzone.hidden = true; });
  window.addEventListener('drop', (e) => {
    dragDepth = 0;
    els.dropzone.hidden = true;
    if (!hasFiles(e)) return;
    e.preventDefault();
    // Pastas: as entradas têm de ser lidas já, dentro do evento
    const entries = [...(e.dataTransfer.items || [])].map((it) => (it.kind === 'file' && it.webkitGetAsEntry ? it.webkitGetAsEntry() : null)).filter(Boolean);
    if (entries.some((en) => en.isDirectory)) {
      const t = dropTargetOf(e.target);
      importDroppedEntries(entries, (t && destFolder(t)) || state.space);
      return;
    }
    if (!handleFiles([...e.dataTransfer.files])) toast(t('app.importar.soFicheiros'));
  });

  wide.addEventListener('change', () => {
    if (!wide.matches && els.body.dataset.view === 'split') setView('write');
    if (wide.matches) closeDrawer();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncNow();
    else {
      if (state.dirty) saveNow();
      saveOther();
    }
  });
  window.addEventListener('focus', syncNow);
  setInterval(syncNow, 20000);
  window.addEventListener('beforeunload', (e) => {
    const other = Boolean(otherPath() && tabOf(otherPath())?.dirty);
    if (state.dirty || other) { if (state.dirty) saveNow(); saveOther(); e.preventDefault(); e.returnValue = ''; }
  });
  // Atualizar os "há X minutos" da lista
  setInterval(() => { if (document.visibilityState === 'visible' && !els.search.value) renderList(); }, 60000);

  /* ---------- PWA ---------- */

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).then((reg) => {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch((e) => console.warn('Service worker não registado:', e));
    let notified = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) {
        // Primeira instalação: voltar a pedir o que já está aberto, agora através do SW, para ficar disponível offline
        fetch('/api/docs', { credentials: 'same-origin', cache: 'no-store' }).catch(() => {});
        if (state.path) fetch(docUrl(state.path), { credentials: 'same-origin', cache: 'no-store' }).catch(() => {});
        return;
      }
      if (notified) return;
      notified = true;
      if (!state.dirty) location.reload();
      else toast(t('app.pwa.novaVersao'));
    });
  }

  function setOnline(on) {
    if (els.body.classList.contains('offline') === !on) return;
    els.body.classList.toggle('offline', !on);
    if (on) {
      if (!state.path) setStatus('');
      else if (!state.dirty && !state.conflict) setStatus(t('app.offline.ligado'));
      if (state.dirty && !state.conflict) saveNow();
      saveOther();
      syncOutbox().then(() => loadList()).then(() => { refreshTasksIfShown(); return prefetchOffline(); }).catch(() => {});
    } else {
      setStatus(t('app.estado.semLigacao'), 'error');
    }
  }
  window.addEventListener('online', () => { if (els.body.classList.contains('offline')) toast(t('app.offline.restabelecida')); setOnline(true); });
  window.addEventListener('offline', () => setOnline(false));

  // Ações vindas do sistema: atalho "Novo documento", partilha para a app e abertura de ficheiros .md
  async function handleLaunchParams() {
    if (!location.search) return false;
    const params = new URLSearchParams(location.search);
    history.replaceState(history.state, '', location.pathname + location.hash);
    const shared = [params.get('titulo'), params.get('texto'), params.get('ligacao')].some(Boolean);
    if (shared) {
      const title = (params.get('titulo') || '').trim();
      const text = (params.get('texto') || '').trim();
      const link = (params.get('ligacao') || '').trim();
      const base = (title || text.split('\n')[0] || t('app.pwa.partilhado')).replace(/\//g, ' ').slice(0, 80);
      let content = title ? `# ${title}\n\n` : '';
      if (text) content += text + '\n';
      if (link && !text.includes(link)) content += `\n<${link}>\n`;
      for (let i = 1; i <= 50; i++) {
        try { const p = await createDoc(childPath(state.space, i === 1 ? base : `${base} (${i})`), content); await openDoc(p); toast(t('app.pwa.criadoDaPartilha')); return true; } catch (e) { if (e.status !== 409) { toast(e.message, 'error'); return false; } }
      }
    }
    if (params.get('acao') === 'novo') { newDoc(); return true; }
    return false;
  }

  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (launch) => {
      if (!launch.files || !launch.files.length) return;
      const files = await Promise.all(launch.files.map((h) => h.getFile()));
      importFiles(files);
    });
  }

  /* ---------- Arranque ---------- */

  (async () => {
    applyTheme(isDark() ? 'dark' : 'light', { save: false });
    setSidebar(store.get('markton:lateral-escondida') === true);
    setTab(store.get('markton:separador') === 'tags' ? 'tags' : 'docs');
    els.body.classList.toggle('info-collapsed', store.get('markton:painel-escondido') === true);
    syncInfoBtn();
    setSync(store.get('markton:scroll-sincronizado') !== false);
    setLive(store.get('markton:texto-formatado') === true, { save: false });
    state.sort = store.get('markton:ordem') === 'recent' ? 'recent' : 'name';
    state.expanded = new Set(store.get('markton:pastas-abertas') || []);
    setSplit(Number(store.get('markton:divisao')) || 50, { save: false });
    const savedView = store.get('markton:vista');
    setView(savedView || (wide.matches ? 'split' : 'write'));
    editor.setEditable(false);
    registerServiceWorker();
    loadSession();
    // (a configuração vem ao mesmo tempo que a lista, mas a primeira nota só abre com ela: as imagens de outros sites,
    // por exemplo, desenham-se com a opção do servidor e não com a cópia guardada neste dispositivo)
    const configReady = loadConfig();
    // O espaço ativo: o do endereço (#/e/Trabalho/…) ou o da última vez neste dispositivo. Confirma-se quando a lista
    // chega (loadList): se já não for um espaço, fica o principal. Um endereço sem espaço é do principal, ou, se for
    // de uma nota, do espaço dela
    const startHash = readHash();
    {
      const h = startHash;
      const want = h && h.space !== null ? h.space : h && h.p ? '' : store.get(SPACE_KEY);
      state.space = typeof want === 'string' ? want : '';
    }
    try {
      await loadList();
    } catch (e) {
      markListReady(); // (sem lista: a nota do dia faz o que pode, em vez de ficar à espera para sempre)
      if (e.status !== 401) setStatus(t('app.arranque.erroLista'), 'error');
      return;
    }
    await configReady;
    markListReady();
    if (startHash && startHash.space === null && startHash.p && !startHash.p.startsWith('/') && state.allDocs.some((d) => d.path === startHash.p)) {
      const sp = spaceOfPath(startHash.p);
      if (sp !== state.space) { state.space = sp; applyScope(); renderList(); }
    }
    store.set(SPACE_KEY, state.space);
    const fromHash = (readHash() || { p: '' }).p;
    const exists = (p) => typeof p === 'string' && state.docs.some((d) => d.path === p);
    // Separadores da última vez, os do espaço ativo (só são carregados quando se muda para eles)
    const saved = store.get(tabsKey());
    if (saved && Array.isArray(saved.paths)) {
      state.tabs = [...new Set(saved.paths.filter(exists))].map((p) => Object.assign(newTab(p), { preview: previewTabs() && p === saved.preview }));
    }
    // Com dois painéis da última vez, a nota do endereço pode ser a da direita (tinha o foco): à esquerda abre a que
    // lá estava, e a do endereço volta à direita (ver restoreLayout)
    const lado = wide.matches ? store.get(SIDE_KEY) : null;
    let toRight = lado && Array.isArray(lado.paths) && (lado.space || '') === state.space && exists(fromHash) && lado.paths.includes(fromHash)
      && !state.tabs.some((x) => x.path === fromHash) ? { path: fromHash, left: [saved && saved.active, state.tabs[0]?.path].find(exists) } : null;
    if (toRight && !toRight.left) toRight = null;
    // Ao abrir: a nota do endereço (#Nota) ou a página de início (os separadores ficam na barra)
    // Sem nota no endereço: a página de início, ou a última nota (Definições → Editor e leitura)
    const last = !fromHash && pref.get('markton:ao-abrir') === 'ultima' ? [saved && saved.active, store.get('markton:ultimo'), state.tabs[0]?.path].find(exists) : null; // i18n: fixo (chave guardada)
    if (fromHash === '/definicoes' || fromHash.startsWith('/definicoes/')) await goSettings(fromHash.split('/')[2] || undefined);
    else if (fromHash === '/tarefas') await goTasks();
    else if (fromHash === '/ajuda/api' || fromHash.startsWith('/ajuda/api/')) await goHelp(fromHash.split('/')[3] || undefined);
    else if (toRight && (await openDoc(toRight.left, { quiet: true })) !== false) { /* a do endereço vai para a direita */ }
    else if (exists(fromHash) && (await openDoc(fromHash, { quiet: true })) !== false) { /* aberta */ }
    else if (!last || (await openDoc(last, { quiet: true })) === false) showEmpty();
    // Os dois painéis da última vez
    await restoreLayout(exists, toRight && state.path === toRight.left ? toRight.path : null);
    await handleLaunchParams();
    if (!els.body.classList.contains('offline')) syncOutbox().then(() => setTimeout(prefetchOffline, 1500)).catch(() => {});
    // a app abriu: o login pode voltar a mandar para cá quando já houver sessão (ver alreadyIn em login.js)
    try { sessionStorage.removeItem('markton:salto'); } catch { /* ignorar */ }
    try { const aviso = sessionStorage.getItem('markton:aviso'); if (aviso) { sessionStorage.removeItem('markton:aviso'); toast(aviso); } } catch { /* ignorar */ }
    if (!navigator.onLine) setOnline(false);
    // o arranque acabou (a nota do endereço já está aberta): os testes ponta a ponta esperam por isto antes de navegar,
    // senão um #nota a meio do arranque era aberto duas vezes (pelo arranque e pelo hashchange)
    els.body.dataset.pronta = '';
  })();
})();
