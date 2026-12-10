'use strict';
// Notas preparadas para levar as expressões regulares a um tempo quadrático (muitos "<!--", "[[", "[a](" ou "<" sem
// fecho) têm de ser lidas em tempo linear: no servidor, uma só nota destas deixava-o parado durante minutos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { extractTags, stripCode } = require('../../public/js/etiquetas.js');
const { mentionRanges } = require('../../lib/mencoes');
const tarefas = require('../../public/js/tarefas.js');
const { createStore } = require('../../lib/store');

// 400 KB de cada padrão (com uma regex que volta atrás, 100 000 "<!--" levavam 57 s na lista e 171 s nas menções)
const N = 400 * 1024;
const PATOLOGICOS = {
  comentarios: '<!--'.repeat(N / 4),
  wiki: '[['.repeat(N / 2),
  embutidas: '![['.repeat(N / 3),
  ligacoes: '[a]('.repeat(N / 4),
  menores: '<'.repeat(N),
  wikiBarra: '[[a|'.repeat(N / 4)
};
const LIMITE_MS = 1500; // com o tempo quadrático eram dezenas de segundos

function rapido(nome, fn) {
  const t0 = process.hrtime.bigint();
  fn();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < LIMITE_MS, `${nome}: ${Math.round(ms)} ms`);
}

test('etiquetas e menções: textos patológicos em tempo linear (servidor)', () => {
  for (const [nome, texto] of Object.entries(PATOLOGICOS)) {
    rapido('extractTags ' + nome, () => extractTags(texto));
    rapido('mentionRanges ' + nome, () => mentionRanges(texto, 'Plano de trabalho'));
    rapido('parseTasks ' + nome, () => tarefas.parseTasks('- [ ] ' + texto));
    rapido('displayText ' + nome, () => tarefas.displayText(texto));
  }
});

test('comentário sem fecho: esconde até ao fim (como o markdown-it), e o resto das regras fica igual', () => {
  assert.deepEqual(extractTags('#a <!-- #b --> #c <!-- #d\n#e'), ['a', 'c']);
  assert.equal(stripCode('x <!-- y --> z'), 'x            z');
  assert.equal(stripCode('a <!-- b\nc'), 'a       \n ');
  // ligações sem "[" lá dentro continuam a contar; as menções dentro delas não contam
  assert.deepEqual(mentionRanges('[[Plano]] e [o Plano](x) e <b title="Plano"> e Plano', 'Plano').length, 1);
});

test('referências e menções no armazenamento: uma nota com 400 KB de "[[" não bloqueia', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-redos-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createStore(dir);
  await store.create('Plano', '# Plano\n');
  await store.create('Outra', 'Ver o Plano e [[Plano]]\n');
  for (const [nome, texto] of Object.entries(PATOLOGICOS)) await store.create('Ataque ' + nome, texto);
  for (const op of ['list', 'backlinks', 'mentions']) {
    const t0 = Date.now();
    const r = op === 'list' ? await store.list() : await store[op]('Plano');
    assert.ok(Date.now() - t0 < 4 * LIMITE_MS, `${op}: ${Date.now() - t0} ms`);
    if (op === 'backlinks') assert.deepEqual(r.map((x) => x.path), ['Outra']);
  }
});
