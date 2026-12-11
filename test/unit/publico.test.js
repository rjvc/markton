'use strict';
// As notas embutidas de uma partilha (lib/publico.js): as que o diálogo mostra (embedCandidates) e as que a página
// pública recebe (publicWithEmbeds), com as regras da app: profundidade, ciclos, secções, e nada de fora da lista.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { publicBody, embedCandidates, publicWithEmbeds } = require('../../lib/publico');

let tick = 0;
const notas = (o) => Object.entries(o).map(([p, content]) => ({
  path: p, name: p.slice(p.lastIndexOf('/') + 1), folder: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '',
  updated: ++tick, content: content === null ? '' : content, encrypted: content === null
}));

test('embedCandidates: as embutidas e as de dentro delas, até à profundidade da app, sem ciclos nem a própria nota', () => {
  const docs = notas({
    'R/Raiz': '![[A]] ![[#Título da raiz]] \\![[Escapada]] `![[Codigo]]` <!-- ![[Comentada]] -->\n\n```vista\n![[Vista]]\n```\n![[Raiz]]',
    'P/A': '![[B]]',
    'P/B': '![[A]] ![[C]]', // A: ciclo
    'P/C': '![[D]]',
    'P/D': 'fundo demais',
    'P/Escapada': 'x', 'P/Codigo': 'x', 'P/Comentada': 'x', 'P/Vista': 'x'
  });
  assert.deepEqual(embedCandidates({ root: 'R/Raiz', docs, spaces: [] }), { notas: ['P/A', 'P/B', 'P/C'], excluidas: 0 });
});

test('embedCandidates: ![[Nota#Título]] só conta as embutidas dessa secção; cifradas e inexistentes só contam', () => {
  const docs = notas({
    'Raiz': '![[S#Dois]] ![[Cifrada]] ![[Nao Existe]] ![[S#Nao Ha]]',
    'S': '# Um\n![[Da Um]]\n# Dois\n![[Da Dois]]\n# Tres\n![[Da Tres]]',
    'Da Um': 'x', 'Da Dois': 'x', 'Da Tres': 'x',
    'Cifrada': null
  });
  assert.deepEqual(embedCandidates({ root: 'Raiz', docs, spaces: [] }), { notas: ['S', 'Da Dois'], excluidas: 2 });
});

test('embedCandidates: os espaços são isolados (uma nota de outro espaço não se embute)', () => {
  const docs = notas({ 'Raiz': '![[Outra]] ![[Aqui]]', 'Trabalho/Outra': 'x', 'Aqui': 'x' });
  assert.deepEqual(embedCandidates({ root: 'Raiz', docs, spaces: ['Trabalho'] }), { notas: ['Aqui'], excluidas: 1 });
});

test('publicWithEmbeds: só as aprovadas, com as regras da página pública e só a secção', () => {
  const docs = notas({
    'Raiz': 'Início\n\n![[A]]\n\n![[N]]\n\n![[S#Dois|apelido]]\n\n![[Cifrada]]',
    'A': '---\nx: segredo-prop\n---\nTexto A [[P/Q|ligação]] <!-- segredo-com -->\n\n![[N]]\n\n![[Raiz]]\n\n![[A]]',
    'N': 'segredo-n',
    'S': '# Um\nsegredo-um\n![[U]]\n# Dois\nvisivel-dois\n# Tres\nsegredo-tres',
    'U': 'segredo-u (aprovada, mas fora da secção embutida)',
    'Cifrada': null
  });
  const r = publicWithEmbeds({ root: 'Raiz', docs, spaces: [], approved: ['A', 'S', 'U', 'Cifrada', 'Raiz', 'Fora'] });
  assert.equal(r.content, 'Início\n\n![[@1]]\n\nN\n\n![[@2]]\n\nCifrada');
  assert.deepEqual(Object.keys(r.embutidas), ['1', '2']);
  assert.deepEqual(r.embutidas[2], { nota: 2, nome: 'S', titulo: 'Dois', content: '# Dois\nvisivel-dois\n' });
  // A: sem propriedades nem comentário, ligações só com o texto, a não aprovada (N) e a raiz só com o nome; a própria
  // A (ciclo) fica em ![[@1]] (a página diz que já está embutida, como a app)
  assert.equal(r.embutidas[1].content, 'Texto A ligação \n\nN\n\nRaiz\n\n![[@1]]');
  const json = JSON.stringify(r);
  for (const s of ['segredo', 'P/Q', '"U"']) assert.ok(!json.includes(s), s);
});

test('publicWithEmbeds: a profundidade da app (3); as que a página não chega a mostrar vêm só com o nome', () => {
  const docs = notas({ 'Raiz': '![[A]]', 'A': '![[B]]', 'B': '![[C]]', 'C': '![[D]]', 'D': 'segredo-d' });
  const r = publicWithEmbeds({ root: 'Raiz', docs, spaces: [], approved: ['A', 'B', 'C', 'D'] });
  assert.deepEqual(Object.values(r.embutidas).map((e) => [e.nome, 'content' in e]), [['A', true], ['B', true], ['C', true], ['D', false]]);
  assert.ok(!JSON.stringify(r).includes('segredo-d'));
});

test('publicBody sem notas aprovadas: igual ao de antes (só o texto)', () => {
  assert.equal(publicBody('![[P/A]] e ![[B#T]] e [[C|c]]'), 'A e B › T e c');
});
