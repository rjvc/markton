/* Markton: etiquetas (#projeto, #projeto/markton) escritas no texto das notas. O mesmo ficheiro serve o servidor e o
 * cliente (window.MarktonEtiquetas): a lista, a pesquisa, a API e o MCP leem as notas com as mesmas regras.
 *
 * Uma etiqueta começa no início da linha ou depois de um espaço, tem pelo menos uma letra (ou _) e não conta dentro
 * de blocos de código, código em linha, fórmulas ou comentários HTML. Nas propriedades do topo da nota só contam as
 * de "tags:" (ou "etiquetas:"), escritas sem "#". */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./propriedades.js') : root.MarktonPropriedades);
  if (node) module.exports = api;
  else root.MarktonEtiquetas = api;
})(typeof self !== 'undefined' ? self : this, (P) => {
  'use strict';

  const TAG_RE = /(^|\s)#([\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*)/gu;
  // O nome sem os - _ / do fim; '' se não servir (sem letras, ou com mais de 80 caracteres)
  const cleanTag = (t) => {
    const tag = t.replace(/[-_/]+$/, '');
    return tag && tag.length <= 80 && /[\p{L}_]/u.test(tag) ? tag : '';
  };
  const blank = (s) => s.replace(/[^\n]/g, ' ');

  // Comentários HTML (<!-- … -->) trocados por espaços; um comentário sem fecho vai até ao fim (como no markdown-it,
  // que também o esconde). Percorre o texto uma só vez: /<!--[\s\S]*?-->/ voltava ao resto do texto em cada "<!--"
  // sem fecho, e uma nota com muitos deixava o servidor parado durante minutos.
  function blankComments(text) {
    let i = text.indexOf('<!--');
    if (i < 0) return text;
    let out = '';
    let last = 0;
    while (i >= 0) {
      const end = text.indexOf('-->', i + 4);
      const stop = end < 0 ? text.length : end + 3;
      out += text.slice(last, i) + blank(text.slice(i, stop));
      last = stop;
      i = end < 0 ? -1 : text.indexOf('<!--', stop);
    }
    return out + text.slice(last);
  }

  // Substitui por espaços (mantém as posições) o que não deve ter etiquetas (nem menções: lib/mencoes.js): as
  // propriedades, os blocos de código (``` ou ~~~) e de fórmulas ($$), os comentários, o código e as fórmulas em linha
  function stripCode(text) {
    let fence = null;
    const lines = P.mask(text).split('\n').map((line) => {
      const t = line.trim();
      if (fence) {
        if (fence === '$$' ? t.endsWith('$$') : t.startsWith(fence)) fence = null;
        return blank(line);
      }
      const m = /^(`{3,}|~{3,})/.exec(t);
      if (m) { fence = m[1]; return blank(line); }
      if (t.startsWith('$$')) {
        if (!(t.length > 2 && t.endsWith('$$'))) fence = '$$';
        return blank(line);
      }
      return line;
    });
    return blankComments(lines.join('\n'))
      .replace(/(`+)[^`\n]*?\1/g, blank)
      .replace(/\$[^$\n]+\$/g, blank);
  }

  // As etiquetas de uma nota: primeiro as das propriedades ("tags: [a, b]"), depois as do texto (sem repetidos,
  // sem distinguir maiúsculas; fica a primeira forma escrita). props: false deixa só as do texto (a página pública
  // nunca mostra as propriedades, nem as etiquetas que vêm delas)
  function extractTags(text, { props = true } = {}) {
    const seen = new Map();
    if (props) for (const tag of P.tagsOf(P.parse(text).props)) seen.set(tag.toLowerCase(), tag);
    for (const m of stripCode(text).matchAll(TAG_RE)) {
      const tag = cleanTag(m[2]);
      if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
    }
    return [...seen.values()];
  }

  return { TAG_RE, cleanTag, stripCode, extractTags };
});
