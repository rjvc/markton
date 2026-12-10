'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractTags } = require('../../public/js/etiquetas.js');

test('etiquetas: início de linha ou depois de espaço, com acentos e subetiquetas', () => {
  assert.deepEqual(extractTags('#projeto e #Reunião\nmais #projeto/folha.'), ['projeto', 'Reunião', 'projeto/folha']);
  assert.deepEqual(extractTags('- item #a_b-c\n> citação #citada'), ['a_b-c', 'citada']);
});

test('etiquetas: sem repetidos (maiúsculas iguais), sem só números, sem títulos nem âncoras', () => {
  assert.deepEqual(extractTags('#Ideia #ideia #IDEIA'), ['Ideia']);
  assert.deepEqual(extractTags('Issue #123 e #2026 mas #v2'), ['v2']);
  assert.deepEqual(extractTags('# Título\n## Outro\n[ligação](#secao) http://x.example/#ancora [[Nota#Título]] &#39;'), []);
  assert.deepEqual(extractTags('#fim/ e #meio-'), ['fim', 'meio']);
});

test('etiquetas: ignora código, fórmulas e comentários', () => {
  const text = [
    'Texto #boa',
    '```js',
    'const x = 1; // #nao',
    '```',
    '`#nao` em linha e $#nao$',
    '$$',
    '#nao',
    '$$',
    '<!-- #nao -->',
    '~~~',
    '#nao',
    '~~~',
    'fim #outra'
  ].join('\n');
  assert.deepEqual(extractTags(text), ['boa', 'outra']);
});
