'use strict';
// O texto de uma nota para a página pública (ligação partilhada): só o que quem lê vê desenhado. O Markdown ia cru
// para o browser, e quem tinha a ligação lia no JSON o que a página não mostra:
//  - as propriedades (frontmatter): saem, como já saíam;
//  - os comentários HTML (<!-- … -->): saem (um sem fecho esconde o resto da nota, como ao desenhar);
//  - as ligações e as notas embutidas ([[Pasta/Nota|texto]], ![[Nota]]): ficam só com o texto que a página mostra
//    (o texto da ligação, ou só o nome da nota, sem as pastas);
//  - as consultas dos blocos ```vista (nomes de pastas e de propriedades): ficam só com um aviso.
// O código (blocos ``` e `em linha`) fica como está: é mostrado tal como foi escrito.
const propriedades = require('../public/js/propriedades.js');
const I18N = require('../public/js/i18n.js');

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
// Código em linha (fica como está) ou uma ligação a outra nota (passa a texto)
const INLINE = /(`+)[^`\n]*?\1|!?\[\[([^[\]\n]+)\]\]/g;

function linkText(inner) {
  const bar = inner.indexOf('|');
  if (bar >= 0 && inner.slice(bar + 1).trim()) return inner.slice(bar + 1).trim();
  const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
  const hash = target.indexOf('#');
  const doc = hash < 0 ? target : target.slice(0, hash).trim();
  const anchor = hash < 0 ? '' : target.slice(hash + 1).trim();
  const name = doc.slice(doc.lastIndexOf('/') + 1).trim();
  return name && anchor ? `${name} › ${anchor}` : name || anchor;
}
const plainLinks = (line) => line.replace(INLINE, (m, ticks, inner) => (ticks ? m : linkText(inner)));

// t: o tradutor de quem lê (o aviso das vistas vai na língua dele)
function publicBody(text, t = I18N.t) {
  const out = [];
  let fence = null; // { mark, vista }
  let comment = false;
  for (const line of propriedades.body(String(text)).split('\n')) {
    if (fence) {
      const c = FENCE_CLOSE.exec(line);
      if (c && c[1][0] === fence.mark[0] && c[1].length >= fence.mark.length) { fence = null; out.push(line); } else if (!fence.vista) out.push(line);
      continue;
    }
    let rest = line;
    if (comment) {
      const end = rest.indexOf('-->');
      if (end < 0) continue;
      rest = rest.slice(end + 3);
      comment = false;
    } else {
      const m = FENCE_OPEN.exec(line);
      if (m) {
        fence = { mark: m[1], vista: m[2].toLowerCase() === 'vista' };
        out.push(line);
        if (fence.vista) out.push(t('servidor.vistaPublica'));
        continue;
      }
    }
    let kept = '';
    for (;;) {
      const start = rest.indexOf('<!--');
      if (start < 0) { kept += rest; break; }
      kept += rest.slice(0, start);
      const end = rest.indexOf('-->', start + 4);
      if (end < 0) { comment = true; break; }
      rest = rest.slice(end + 3);
    }
    out.push(plainLinks(kept));
  }
  return out.join('\n');
}

module.exports = { publicBody };
