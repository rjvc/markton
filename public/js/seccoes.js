/* Markton: os títulos de uma nota e a secção de um título, para [[Nota#Título]] e ![[Nota#Título]]. O mesmo ficheiro
 * serve o cliente (window.MarktonSeccoes: js/markdown.js) e o servidor (lib/publico.js: a página pública recebe só a
 * secção de uma nota embutida com ![[Nota#Título]]), com as mesmas regras. */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./propriedades.js') : root.MarktonPropriedades);
  if (node) module.exports = api;
  else root.MarktonSeccoes = api;
})(typeof self !== 'undefined' ? self : this, (P) => {
  'use strict';

  // As propriedades do topo da nota (frontmatter; as regras estão em js/propriedades.js) não são texto da nota:
  // não contam para títulos. Aqui ficam trocadas por espaços (as linhas mantêm-se).
  const maskProps = (text) => (P ? P.mask(text) : String(text));

  const foldTitle = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[*_`~[\]]/g, '').replace(/\s+/g, ' ').trim();

  // [{ line (0-based), level, text }] dos títulos "# …" (fora de blocos de código)
  function headingsOf(text) {
    const out = [];
    let fence = null;
    maskProps(text).split('\n').forEach((line, i) => {
      const t = line.trim();
      const f = /^(`{3,}|~{3,})/.exec(t);
      if (fence) { if (f && t.startsWith(fence)) fence = null; return; }
      if (f) { fence = f[1]; return; }
      const m = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
      if (m && m[2]) out.push({ line: i, level: m[1].length, text: m[2].replace(/\[\[([^[\]|]*\|)?([^[\]]*)\]\]/g, '$2').replace(/[*_`~]/g, '').trim() });
    });
    return out;
  }
  const findHeading = (text, anchor) => {
    const want = foldTitle(anchor);
    const h = headingsOf(text).find((x) => foldTitle(x.text) === want);
    return h ? h.line : -1;
  };
  // A secção de um título: do título até ao próximo do mesmo nível ou acima. null se não existir
  function sectionOf(text, anchor) {
    const hs = headingsOf(text);
    const want = foldTitle(anchor);
    const i = hs.findIndex((x) => foldTitle(x.text) === want);
    if (i < 0) return null;
    const next = hs.slice(i + 1).find((x) => x.level <= hs[i].level);
    const lines = String(text).split('\n');
    return lines.slice(hs[i].line, next ? next.line : lines.length).join('\n').replace(/\s+$/, '') + '\n';
  }
  // "Nota#Título" -> ["Nota", "Título"]
  const splitAnchor = (t) => { const i = t.indexOf('#'); return i < 0 ? [t.trim(), ''] : [t.slice(0, i).trim(), t.slice(i + 1).trim()]; };

  return { maskProps, foldTitle, headingsOf, findHeading, sectionOf, splitAnchor };
});
