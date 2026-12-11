/* Markton: página pública só de leitura */
(() => {
  'use strict';
  const I18N = MarktonI18n;
  const { t } = I18N;
  I18N.aplicar();
  const id = location.pathname.split('/')[2] || '';
  const docEl = document.getElementById('pubDoc');
  const isDark = () => document.documentElement.dataset.theme === 'dark';
  let imagens = 'pedir'; // imagens de outros sites: aqui pede-se sempre antes de as carregar (ou nunca, se a app assim estiver)
  // As notas embutidas que quem partilhou aprovou (se a partilha as incluir): o servidor deixa cada uma no texto como
  // ![[@N]] e manda aqui o nome, o título (com ![[Nota#Título]]) e o texto que se mostra. Todas as outras ligações e
  // notas embutidas já chegam só com o texto (lib/publico.js).
  let embeds = Object.create(null);
  function resolveEmbed(target) {
    const m = /^@(\d+)$/.exec(target);
    const e = m ? embeds[m[1]] : null;
    if (!e) return null; // não revela outras notas
    // (sem href: o título é só o nome; doc: o número da nota, para não a repetir dentro dela própria)
    return { doc: 'n' + e.nota, key: m[1], label: e.titulo ? `${e.nome} › ${e.titulo}` : e.nome, section: e.titulo || '' };
  }
  async function loadEmbed(doc, r) {
    const e = embeds[r.key];
    // (null: não há esse título na nota; sem texto: a página não chega a mostrá-la, como na app)
    return { content: !e || e.content === undefined ? null : (e.content ?? '') };
  }
  const renderer = MarktonMarkdown.create({
    isDark,
    externalImages: () => imagens,
    resolveWiki: resolveEmbed,
    loadEmbed,
    properties: false, // as propriedades não são públicas (o servidor nem as envia)
    // sem renderView: um bloco ```vista mostra só o texto da consulta, nunca notas de quem partilhou
    mediaUrl: (src) => `/p/${encodeURIComponent(id)}/media/${src.slice('/media/'.length)}`
  });
  let content = '';

  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('markton:tema', t); } catch { /* ignorar */ }
    document.getElementById('hlLight').disabled = t === 'dark';
    document.getElementById('hlDark').disabled = t !== 'dark';
    document.querySelector('#pubTheme use').setAttribute('href', t === 'dark' ? '#i-sun' : '#i-moon');
    renderer.initMermaid();
  }

  async function render() {
    // (a nota partilhada é a 'n0': as embutidas contam a profundidade a partir dela, como na app)
    const frag = await renderer.renderFragment(content, { path: 'n0' });
    docEl.replaceChildren(...frag.childNodes);
    renderOutline();
  }

  /* ---------- Painel «Sobre esta nota» ---------- */
  // Só com o que vem da própria nota, e do que o servidor já envia para a página: o índice (dos títulos desenhados),
  // as #etiquetas escritas no texto, a data da última alteração e as palavras. As propriedades nunca chegam aqui
  // (o servidor não as envia), nem a pasta, as referências ou as menções: diziam nomes e caminhos de outras notas.
  const panel = document.getElementById('pubPanel');
  const panelBtn = document.getElementById('pubPanelBtn');
  const bar = document.querySelector('.public-bar');
  const outlineEl = document.getElementById('pubOutline');
  const M = MarktonMarkdown;
  // Como na app: fixo à direita em ecrãs largos; nos outros, fechado, abre por cima com o botão da barra
  const wide = window.matchMedia('(min-width: 1200px)');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let headings = [];
  let scrollLock = 0; // depois de escolher um título, o scroll até lá não muda o que está marcado

  // A altura da barra do topo (fica por cima do texto ao fazer scroll): o painel começa por baixo dela, e um título
  // escolhido no índice também
  const syncBar = () => document.documentElement.style.setProperty('--pub-bar', bar.offsetHeight + 'px');

  function renderOutline() {
    headings = M.outlineHeadings(docEl);
    document.getElementById('pubOutlineCard').hidden = !headings.length;
    M.fillOutline(outlineEl, headings, { link: true, untitled: t('app.docs.semTexto'), pick: goToHeading });
    updateActive();
  }

  function goToHeading(i, { focus = true } = {}) {
    const h = headings[i];
    if (!h) return;
    scrollLock = Date.now() + 1000;
    M.markOutline(outlineEl, i);
    if (!wide.matches) setPanel(false, { restoreFocus: false });
    h.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
    try { history.replaceState(null, '', '#' + h.id); } catch { /* ignorar */ }
    // o foco vai para o título: o Tab continua a partir dali, e um leitor de ecrã lê-o
    if (focus) {
      h.setAttribute('tabindex', '-1');
      h.focus({ preventScroll: true });
    }
  }

  function updateActive() {
    if (!headings.length || Date.now() < scrollLock) return;
    M.markOutline(outlineEl, M.activeHeading(headings, (h) => h.getBoundingClientRect().top, bar.offsetHeight + 40));
  }
  let scrollFrame = 0;
  window.addEventListener('scroll', () => {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; updateActive(); });
  }, { passive: true });
  window.addEventListener('scrollend', () => { scrollLock = 0; });

  function renderAbout(data) {
    const tags = MarktonEtiquetas.extractTags(content, { props: false });
    document.getElementById('pubTagsCard').hidden = !tags.length;
    document.getElementById('pubTags').replaceChildren(...tags.map((tag) => {
      const li = document.createElement('li');
      li.append(Object.assign(document.createElement('span'), { className: 'tag', textContent: '#' + tag }));
      return li;
    }));
    const rows = [
      [t('app.docs.infoAlterada'), I18N.data(data.updated, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })],
      [t('app.docs.infoPalavras'), I18N.numero(M.countWords(content))]
    ];
    document.getElementById('pubDetails').replaceChildren(...rows.flatMap(([k, v]) => [
      Object.assign(document.createElement('dt'), { textContent: k }),
      Object.assign(document.createElement('dd'), { textContent: v, title: v })
    ]));
    panel.hidden = false;
    panelBtn.hidden = false;
    syncBar();
  }

  // Abrir e fechar (só em ecrãs estreitos): com o botão, o X do painel, Esc ou um clique fora. Aberto, o foco vai
  // para o painel e o texto por trás fica inerte; fechado, volta ao botão
  const isOpen = () => document.body.classList.contains('info-open');
  function setPanel(open, { restoreFocus = true } = {}) {
    if (open && wide.matches) return;
    if (open === isOpen()) return;
    document.body.classList.toggle('info-open', open);
    panelBtn.setAttribute('aria-expanded', String(open));
    document.querySelector('.public-main').inert = open;
    if (open) {
      syncBar();
      document.getElementById('pubPanelClose').focus();
    } else if (restoreFocus && (panel.contains(document.activeElement) || document.activeElement === document.body)) panelBtn.focus();
  }
  panelBtn.addEventListener('click', () => setPanel(!isOpen()));
  document.getElementById('pubPanelClose').addEventListener('click', () => setPanel(false));
  document.getElementById('pubScrim').addEventListener('click', () => setPanel(false));
  document.addEventListener('click', (e) => {
    if (isOpen() && !panel.contains(e.target) && !panelBtn.contains(e.target)) setPanel(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) { e.preventDefault(); setPanel(false); }
  });
  // Ao passar a ecrã largo o painel fica fixo: sai o modo por cima
  wide.addEventListener('change', () => { if (wide.matches) setPanel(false, { restoreFocus: false }); syncBar(); });
  window.addEventListener('resize', syncBar);

  async function load() {
    let data;
    try {
      const res = await fetch('/api/publico/' + encodeURIComponent(id), { cache: 'no-store', credentials: 'omit' });
      data = await res.json();
      if (!res.ok) throw new Error(data.error || '');
    } catch (e) {
      docEl.replaceChildren(Object.assign(document.createElement('div'), { className: 'empty-state' }));
      docEl.firstChild.append(Object.assign(document.createElement('h2'), { textContent: t('publica.indisponivel') }), Object.assign(document.createElement('p'), { textContent: (e && e.message) || t('publica.naoExiste') }));
      return;
    }
    content = data.content;
    if (data.embutidas && typeof data.embutidas === 'object') embeds = Object.assign(Object.create(null), data.embutidas);
    if (data.imagens === 'nunca') imagens = 'nunca';
    document.title = data.name + ' | Markton';
    document.getElementById('pubTitle').textContent = data.name;
    const fmt = (ms) => I18N.data(ms, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    document.getElementById('pubFoot').textContent = data.exp
      ? t('publica.atualizadoValida', { data: fmt(data.updated), ate: fmt(data.exp) })
      : t('publica.atualizado', { data: fmt(data.updated) });
    await render();
    renderAbout(data);
    // Um endereço com #titulo-N (copiado do índice) abre nesse título
    const m = /^#titulo-(\d+)$/.exec(location.hash);
    if (m) goToHeading(Number(m[1]) - 1, { focus: false });
  }

  MarktonMarkdown.bindCodeCopy(docEl);
  document.getElementById('pubTheme').addEventListener('click', () => { applyTheme(isDark() ? 'light' : 'dark'); if (content) render(); });
  document.getElementById('pubPrint').addEventListener('click', () => window.print());
  applyTheme(isDark() ? 'dark' : 'light');
  load();
})();
