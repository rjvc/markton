'use strict';
// Callouts no formato do Obsidian (public/js/callouts.js): que primeira linha de uma citação é um callout, o tipo de
// cada palavra (com os sinónimos), o título e o título por omissão em cada língua.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../public/js/callouts.js');
const I18N = require('../../public/js/i18n.js');
const pt = I18N.criar('pt-PT').t;
const en = I18N.criar('en').t;

test('os cinco tipos pedidos e a citação, cada um com a sua cor e o seu ícone', () => {
  assert.deepEqual(C.KINDS, ['note', 'tip', 'warning', 'danger', 'success', 'quote']);
  for (const k of ['note', 'tip', 'warning', 'danger', 'success']) assert.equal(C.parse(`[!${k}]`).kind, k);
  for (const k of C.KINDS) assert.match(C.icon(k), new RegExp(`^<svg class="callout-icon" viewBox="0 0 24 24"[^>]*aria-hidden="true"><path d="[^"<>]+"/></svg>$`));
});

test('sinónimos do Obsidian: info, hint, caution, error, check, quote e os outros', () => {
  const kind = (w) => C.parse(`[!${w}]`).kind;
  for (const w of ['info', 'todo', 'abstract', 'summary', 'tldr', 'example']) assert.equal(kind(w), 'note', w);
  for (const w of ['hint', 'important']) assert.equal(kind(w), 'tip', w);
  for (const w of ['caution', 'attention']) assert.equal(kind(w), 'warning', w);
  for (const w of ['error', 'bug', 'failure', 'fail', 'missing']) assert.equal(kind(w), 'danger', w);
  for (const w of ['check', 'done']) assert.equal(kind(w), 'success', w);
  for (const w of ['quote', 'cite']) assert.equal(kind(w), 'quote', w);
  // sem distinguir maiúsculas; uma palavra desconhecida fica com o aspeto de nota (como no Obsidian)
  assert.deepEqual(C.parse('[!WARNING]'), { type: 'warning', kind: 'warning', title: '', fold: '' });
  assert.deepEqual(C.parse('[!question]'), { type: 'question', kind: 'note', title: '', fold: '' });
});

test('título na mesma linha (opcional), com a marca de dobrar do Obsidian', () => {
  assert.deepEqual(C.parse('[!tip] Escreve / no editor'), { type: 'tip', kind: 'tip', title: 'Escreve / no editor', fold: '' });
  assert.deepEqual(C.parse('[!danger]-  Cuidado **mesmo**  '), { type: 'danger', kind: 'danger', title: 'Cuidado **mesmo**', fold: '-' });
  assert.deepEqual(C.parse('[!note]+'), { type: 'note', kind: 'note', title: '', fold: '+' });
});

test('o que não é um callout', () => {
  for (const s of ['', 'texto', '[note]', '[!]', '[! note]', '[!note', ' [!note]', '[!note]x', '[!1abc]', '[!' + 'a'.repeat(31) + ']', 'antes [!note]']) {
    assert.equal(C.parse(s), null, JSON.stringify(s));
  }
});

test('título por omissão: o nome do tipo na língua da app; uma palavra desconhecida como foi escrita', () => {
  assert.equal(C.defaultTitle('note', pt), 'Nota');
  assert.equal(C.defaultTitle('warning', pt), 'Aviso');
  assert.equal(C.defaultTitle('caution', pt), 'Cuidado');
  assert.equal(C.defaultTitle('warning', en), 'Warning');
  assert.equal(C.defaultTitle('tldr', en), 'TL;DR');
  assert.equal(C.defaultTitle('question', pt), 'Question');
  // todas as palavras aceites têm o nome nas duas línguas
  for (const w of Object.keys(C.TYPES)) {
    assert.notEqual(pt('markdown.callout.' + w), 'markdown.callout.' + w, w);
    assert.notEqual(en('markdown.callout.' + w), 'markdown.callout.' + w, w);
  }
});

test('palavras que são nomes de propriedades dos objetos (constructor, toString…) são um callout desconhecido, como as outras', () => {
  const t = I18N.criar('en').t;
  for (const w of ['constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
    const c = C.parse(`[!${w}] x`);
    assert.equal(c.kind, 'note', w);
    assert.equal(C.defaultTitle(w.toLowerCase(), t), w.toLowerCase()[0].toUpperCase() + w.toLowerCase().slice(1), w);
  }
});
