/* Markton: callouts no formato do Obsidian. Uma citação cuja primeira linha é «[!tipo]» (com um título opcional na
 * mesma linha) é um callout: um bloco colorido, com ícone e título.
 *
 *   > [!warning] Antes de publicar
 *   > Confirma as ligações.
 *
 * O ficheiro .md fica como está escrito: isto só muda o desenho (pré-visualização, modo formatado, partilhas públicas e
 * exportação). As regras estão aqui, num só ficheiro, que o browser (window.MarktonCallouts), os testes e o desenho
 * (js/markdown.js, js/livepreview.js) usam. Os títulos por omissão vêm das traduções (markdown.callout.<tipo>). */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./i18n.js') : root.MarktonI18n);
  if (node) module.exports = api;
  else root.MarktonCallouts = api;
})(typeof self !== 'undefined' ? self : this, (I18N) => {
  'use strict';

  // Os tipos que se desenham, cada um com a sua cor e o seu ícone (style.css: .callout-<tipo>)
  const KINDS = ['note', 'tip', 'warning', 'danger', 'success', 'quote'];
  // As palavras aceites (as do Obsidian) e o tipo de cada uma. Uma palavra que não esteja aqui fica com o aspeto de
  // «note», com a própria palavra como título (como no Obsidian)
  const TYPES = {
    note: 'note', info: 'note', todo: 'note', abstract: 'note', summary: 'note', tldr: 'note', example: 'note',
    tip: 'tip', hint: 'tip', important: 'tip',
    warning: 'warning', caution: 'warning', attention: 'warning',
    danger: 'danger', error: 'danger', bug: 'danger', failure: 'danger', fail: 'danger', missing: 'danger',
    success: 'success', check: 'success', done: 'success',
    quote: 'quote', cite: 'quote'
  };
  // A primeira linha do callout (sem o «>»): [!tipo], um + ou - opcional (dobrável no Obsidian; aqui fica aberto)
  // e o título. O tipo é uma palavra de letras, números, - e _, até 30 caracteres
  const HEAD = /^\[!([A-Za-z][\w-]{0,29})\]([+-]?)(?:[ \t]+(.*?))?[ \t]*$/;

  /**
   * A primeira linha de uma citação (já sem o «>» nem os espaços antes) é o começo de um callout?
   * Devolve { type (a palavra, em minúsculas), kind (um de KINDS), title (o escrito, ou ''), fold ('', '+' ou '-') }
   * ou null.
   */
  function parse(line) {
    const m = HEAD.exec(String(line || ''));
    if (!m) return null;
    const type = m[1].toLowerCase();
    return { type, kind: Object.hasOwn(TYPES, type) ? TYPES[type] : 'note', title: (m[3] || '').trim(), fold: m[2] || '' };
  }

  // O título que se mostra quando não há título escrito: o nome do tipo na língua da app (ou na de `t`); uma palavra
  // que não está na lista aparece como foi escrita, com a primeira letra em maiúscula
  function defaultTitle(type, t = I18N.t) {
    if (Object.hasOwn(TYPES, type)) return t('markdown.callout.' + type);
    return type.charAt(0).toUpperCase() + type.slice(1);
  }

  // Os ícones (traços num quadrado de 24, como os da app). Vão no HTML do callout, para a exportação e a partilha
  // pública os terem sem mais nada
  const ICONS = {
    note: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.6v.1',
    tip: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1.1 2V16h5v-.2c.1-.8.5-1.5 1.1-2A6 6 0 0 0 12 3z',
    warning: 'M10.3 4.2L2.6 17.6A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-2.9L13.7 4.2a2 2 0 0 0-3.4 0zM12 9.5v4.5M12 17.3v.1',
    danger: 'M8.3 2.5h7.4l5.8 5.8v7.4l-5.8 5.8H8.3l-5.8-5.8V8.3zM9 9l6 6M15 9l-6 6',
    success: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.4l2.7 2.7L16.2 9.5',
    quote: 'M6 17h3l2-4V7H5v6h3zM14 17h3l2-4V7h-6v6h3z'
  };
  // O ícone de um tipo, em SVG (o markdown.js passa-o pelo DOMPurify com o resto da nota)
  const icon = (kind) => `<svg class="callout-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[kind] || ICONS.note}"/></svg>`;

  return { KINDS, TYPES, parse, defaultTitle, icon };
});
