'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mentionRanges, linkMentions } = require('../../lib/mencoes');

const found = (text, name) => mentionRanges(text, name).map(([a, b]) => text.slice(a, b));

test('menções: palavra inteira, sem distinguir maiúsculas, com acentos', () => {
  assert.deepEqual(found('O Projeto Folha e o projeto folha; projetos não.', 'Projeto Folha'), ['Projeto Folha', 'projeto folha']);
  assert.deepEqual(found('Reunião, reuniões, Reunião.', 'Reunião'), ['Reunião', 'Reunião']);
  assert.deepEqual(found('Projeto\nFolha', 'Projeto Folha'), ['Projeto\nFolha']);
  assert.deepEqual(found('ab ab', 'ab'), [], 'nomes curtos não contam');
});

test('menções: não contam ligações, código, endereços, HTML nem comentários', () => {
  const text = [
    'Ver [[Plano]] e [[Outro|o plano]] e ![[Plano]]',
    '[o plano](https://x.example/plano) e https://plano.example/Plano',
    '`Plano` e <span title="Plano">x</span> <!-- Plano -->',
    '```',
    'Plano',
    '```',
    'Fica só este Plano.'
  ].join('\n');
  assert.deepEqual(found(text, 'Plano'), ['Plano']);
});

test('ligar menções: [[Nome]] ou [[Nome|texto]], e o resto fica igual', () => {
  const r = linkMentions('O Plano e o plano, mas não [[Plano]] nem `Plano`.', 'Plano', 'Plano');
  assert.equal(r.count, 2);
  assert.equal(r.text, 'O [[Plano]] e o [[Plano|plano]], mas não [[Plano]] nem `Plano`.');
  assert.equal(linkMentions('Ver Plano.', 'Plano', 'Pasta/Plano').text, 'Ver [[Pasta/Plano|Plano]].');
});
