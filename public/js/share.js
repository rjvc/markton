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
  const renderer = MarktonMarkdown.create({
    isDark,
    externalImages: () => imagens,
    resolveWiki: () => null, // não revela outras notas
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
    const frag = await renderer.renderFragment(content);
    docEl.replaceChildren(...frag.childNodes);
  }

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
    if (data.imagens === 'nunca') imagens = 'nunca';
    document.title = data.name + ' | Markton';
    document.getElementById('pubTitle').textContent = data.name;
    const fmt = (ms) => I18N.data(ms, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    document.getElementById('pubFoot').textContent = data.exp
      ? t('publica.atualizadoValida', { data: fmt(data.updated), ate: fmt(data.exp) })
      : t('publica.atualizado', { data: fmt(data.updated) });
    await render();
  }

  docEl.addEventListener('click', async (e) => {
    const b = e.target.closest('.code-copy');
    if (!b) return;
    try { await navigator.clipboard.writeText(b.closest('.code-block').querySelector('pre code').textContent); b.textContent = t('comum.copiado'); } catch { b.textContent = t('comum.falhou'); }
    setTimeout(() => { b.textContent = t('comum.copiar'); }, 1500);
  });
  document.getElementById('pubTheme').addEventListener('click', () => { applyTheme(isDark() ? 'light' : 'dark'); if (content) render(); });
  document.getElementById('pubPrint').addEventListener('click', () => window.print());
  applyTheme(isDark() ? 'dark' : 'light');
  load();
})();
