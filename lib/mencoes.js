'use strict';
// Menções sem ligação: o nome de uma nota escrito noutra sem [[ ]].
// Não contam dentro de código, fórmulas, comentários, [[ligações]], [ligações](url), endereços e etiquetas HTML.

const { stripCode } = require('../public/js/etiquetas.js');

const blank = (s) => s.replace(/[^\n]/g, ' ');
const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MIN_NAME = 3;

// O texto com o que não conta trocado por espaços (as posições mantêm-se).
// Dentro de uma ligação ou etiqueta não pode abrir outra ([ ( <): assim cada tentativa pára na abertura seguinte
// e o texto é percorrido uma só vez. Sem isto, uma linha longa com muitos "[[", "[a](" ou "<" sem fecho fazia cada
// tentativa ir até ao fim da linha, e o servidor ficava parado durante minutos (tempo quadrático).
function masked(text) {
  return stripCode(text)
    .replace(/!?\[\[[^[\]\n]*\]\]/g, blank)
    .replace(/!?\[[^[\]\n]*\]\([^()\n]*\)/g, blank)
    .replace(/<[^<>\n]+>/g, blank)
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, blank);
}

// [[início, fim]] de cada menção do nome (palavra inteira, sem distinguir maiúsculas)
function mentionRanges(text, name) {
  const n = String(name || '').trim();
  if (n.length < MIN_NAME) return [];
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escRe(n).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}_])`, 'giu');
  return [...masked(String(text)).matchAll(re)].map((m) => [m.index, m.index + m[0].length]);
}

// Troca as menções por [[alvo]] (ou [[alvo|texto]], se o texto for diferente do alvo)
function linkMentions(text, name, target) {
  const ranges = mentionRanges(text, name);
  let out = '';
  let last = 0;
  for (const [a, b] of ranges) {
    const t = text.slice(a, b);
    out += text.slice(last, a) + (t === target ? `[[${target}]]` : `[[${target}|${t}]]`);
    last = b;
  }
  return { text: out + text.slice(last), count: ranges.length };
}

module.exports = { mentionRanges, linkMentions };
