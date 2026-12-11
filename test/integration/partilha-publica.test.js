'use strict';
// A página pública de uma nota partilhada (/p/<id>) e o que o servidor lhe envia (/api/publico/<id>): só o que a página
// mostra. O painel «Sobre esta nota» da página usa só isso (o índice dos títulos, as #etiquetas do texto, a data e as
// palavras): nunca a pasta, o caminho, as propriedades, as referências nem as menções, que diziam nomes e caminhos de
// outras notas (privadas).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, enc } = require('../helpers/server');

const PASTA = 'Cofre Privado Zeta';
const NOTA = `${PASTA}/Plano Kappa`;
const PARTILHADA = [
  '---',
  'estado: confidencial-omega-7731',
  'tags: [etiqueta-das-propriedades-xq]',
  'relacionada: "[[Arquivo Secreto/Contrato Sigma]]"',
  '---',
  '',
  '# Plano Kappa',
  '',
  'Texto público com #etiqueta-do-texto.',
  '',
  '## Ligações',
  '',
  'Ver [[Arquivo Secreto/Contrato Sigma]] e [[Arquivo Secreto/Contrato Sigma|o contrato]] e ![[Diário Íntimo/Dia Lambda#Manhã]].',
  '',
  '## Fim',
  ''
].join('\n');
// As outras notas: as ligadas a partir da partilhada, duas que a referem e uma que a menciona sem [[ ]]
const OUTRAS = {
  'Arquivo Secreto/Contrato Sigma': 'Cláusula privada sigma-segredo-551.\n',
  'Diário Íntimo/Dia Lambda': '# Manhã\n\nsegredo-do-diario-lambda\n',
  'Notas Pessoais Rho/Reunião Tau': 'Falar de [[Plano Kappa]] na reunião-tau-882.\n',
  'Outra Pasta Upsilon/Resumo Phi': 'Ver [[Cofre Privado Zeta/Plano Kappa|o plano]] no resumo-phi-417.\n',
  'Rascunhos Chi/Ideia Psi': 'O Plano Kappa avança na ideia-psi-309.\n'
};
// Nada disto pode chegar a quem tem a ligação: a pasta e o caminho da nota, as propriedades (valores, chaves e a
// etiqueta que vem delas), o caminho e o texto das notas ligadas, e os nomes, pastas e textos das que a referem ou
// mencionam
const SEGREDOS = [
  PASTA, NOTA, enc(NOTA), enc(PASTA),
  'confidencial-omega-7731', 'estado', 'etiqueta-das-propriedades-xq', 'relacionada',
  'Arquivo Secreto', 'sigma-segredo-551', 'Diário Íntimo', 'segredo-do-diario-lambda',
  'Notas Pessoais Rho', 'Reunião Tau', 'reunião-tau-882',
  'Outra Pasta Upsilon', 'Resumo Phi', 'resumo-phi-417', 'o plano',
  'Rascunhos Chi', 'Ideia Psi', 'ideia-psi-309'
];

test('página pública: o JSON e o HTML não têm a pasta, o caminho, as propriedades, as referências nem as menções', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  assert.equal((await c.post('/api/docs', { path: NOTA, content: PARTILHADA })).status, 201);
  for (const [p, content] of Object.entries(OUTRAS)) assert.equal((await c.post('/api/docs', { path: p, content })).status, 201, p);

  // Na app (com sessão) a nota tem mesmo pasta, propriedades, referências e uma menção: a prova vale alguma coisa
  const doc = (await c.get('/api/docs')).data.docs.find((d) => d.path === NOTA);
  assert.deepEqual(doc.props, { estado: 'confidencial-omega-7731', tags: ['etiqueta-das-propriedades-xq'], relacionada: '[[Arquivo Secreto/Contrato Sigma]]' });
  const refs = (await c.get('/api/docs/' + enc(NOTA) + '/referencias')).data;
  assert.deepEqual(refs.map((r) => r.path).sort(), ['Notas Pessoais Rho/Reunião Tau', 'Outra Pasta Upsilon/Resumo Phi']);
  const ments = (await c.get('/api/docs/' + enc(NOTA) + '/mencoes')).data;
  assert.deepEqual(ments.map((m) => m.path), ['Rascunhos Chi/Ideia Psi']);

  const share = await c.post('/api/docs/' + enc(NOTA) + '/partilhas', { dias: 7 });
  assert.equal(share.status, 201);
  const id = share.data.id;

  for (const lingua of ['pt-PT', 'en']) {
    const anon = client(srv.url, { lingua });
    const pub = await anon.get('/api/publico/' + id);
    assert.equal(pub.status, 200);
    // Só os campos que a página usa: o nome (sem pastas), o texto, a data, a validade e as imagens de outros sites
    assert.deepEqual(Object.keys(pub.data).sort(), ['content', 'exp', 'imagens', 'name', 'updated']);
    assert.equal(pub.data.name, 'Plano Kappa');
    assert.equal(typeof pub.data.updated, 'number');
    const json = JSON.stringify(pub.data);
    for (const s of SEGREDOS) assert.ok(!json.includes(s), `${lingua}: o JSON público tem «${s}»`);
    // As propriedades nem chegam: o texto começa depois delas
    assert.ok(!pub.data.content.includes('---'), 'sem o bloco das propriedades');

    // As [[ligações]] e ![[notas embutidas]] do texto ficam só com o texto que a página mostra: o texto da ligação
    // ou o nome da nota, sem a pasta e sem o caminho resolvido; a nota embutida não vem (fica o nome e o título)
    assert.match(pub.data.content, /^Ver Contrato Sigma e o contrato e Dia Lambda › Manhã\.$/m);
    assert.ok(!pub.data.content.includes('[['), 'nenhuma ligação por resolver');
    // As #etiquetas escritas no texto estão à vista na nota: podem ir (o painel mostra-as)
    assert.ok(pub.data.content.includes('#etiqueta-do-texto'));

    // O HTML da página é o mesmo para todas as partilhas: nada da nota, e nada das outras
    const page = await anon.get('/p/' + id);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const html = String(page.data);
    for (const s of [...SEGREDOS, 'Plano Kappa', 'Contrato Sigma', 'Dia Lambda']) assert.ok(!html.includes(s), `${lingua}: o HTML público tem «${s}»`);
    // e tem o painel, com o índice e os detalhes, sem lugar para propriedades, referências ou menções
    assert.match(html, /<aside class="info public-info" id="pubPanel"/);
    assert.match(html, /id="pubOutline"/);
    assert.match(html, /id="pubDetails"/);
    for (const s of ['noteProps', 'backlinkList', 'mentionList', 'Propriedades', 'Properties']) assert.ok(!html.includes(s), `${lingua}: o HTML público tem «${s}»`);
  }

  // O script da página pública só fala com /api/publico (e as imagens em /p/<id>/media): nunca pede a lista das
  // notas, as referências, as menções nem as propriedades
  const js = String((await client(srv.url).get('/js/share.js')).data);
  assert.match(js, /'\/api\/publico\/'/);
  for (const s of ['/api/docs', '/referencias', '/mencoes', 'MarktonPropriedades.parse', 'props: true']) assert.ok(!js.includes(s), `share.js tem «${s}»`);
});
