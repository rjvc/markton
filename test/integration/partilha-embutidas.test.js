'use strict';
// Partilha pública com as notas embutidas incluídas (![[Nota]], ![[Nota#Título]] e as de dentro delas). Quem partilha
// aprova a lista (tudo ou nada); a partilha guarda-a (os caminhos, que acompanham as mudanças de nome e de pasta), e a
// página pública recebe só o texto dessas notas, na versão de agora e com as regras da nota partilhada: sem
// propriedades, comentários nem consultas das vistas, e com as ligações só com o texto. Nunca o de uma nota que não
// está na lista (também a que foi embutida depois de partilhar), de uma cifrada (também a que foi aprovada e cifrada
// depois), nem de uma apagada ou no lixo. Cada nota tem um marcador próprio: o que não pode ir não aparece em lado
// nenhum do JSON público.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, client, enc } = require('../helpers/server');
const C = require('../../public/js/cifra.js');

const RAIZ_PASTA = 'Partilha Raiz Omega';
const RAIZ = `${RAIZ_PASTA}/Nota Raiz`;
const P = 'Privado Cofre Sigma'; // a pasta das outras notas (o nome não pode chegar à página)
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(16)]);

const raiz = (extra = '') => [
  '---',
  'estado: raiz-propriedade-segredo-101',
  '---',
  '# Nota Raiz',
  '',
  'Texto da raiz-visivel-100.',
  '',
  '![[Aprovada Alfa]]',
  '',
  '![[Seccoes Gama#Parte Dois]]',
  '',
  '![[Nao Aprovada Delta]]',
  '',
  '![[Cifrada Depois Epsilon]]',
  '',
  '![[Cifrada No Disco Kappa]]',
  '',
  '![[Lixo Zeta]]',
  '',
  '![[Apagada Eta]]',
  '',
  '![[Nivel Um]]',
  '',
  '![[Cifrada Antes Lambda]]',
  '',
  '![[Nao Existe Mu]]',
  '',
  extra
].join('\n');

const NOTAS = {
  // aprovada: propriedades, comentário, consulta de vista e ligações não podem ir; o resto sim; tem uma embutida
  // aprovada (Beta), uma não aprovada (Iota) e uma que faz ciclo (a própria Alfa, por Beta)
  [`${P}/Aprovada Alfa`]: [
    '---',
    'segredo: alfa-propriedade-segredo-201',
    '---',
    '# Alfa',
    '',
    'alfa-visivel-200 com [[Privado Cofre Sigma/Contrato Secreto Nu|o contrato]] e [[Contrato Secreto Nu]].',
    '',
    '<!-- alfa-comentario-segredo-202 -->',
    '',
    '```vista',
    'pasta: alfa-vista-segredo-203',
    '```',
    '',
    '![[Aninhada Beta]]',
    '',
    '![[Nao Aprovada Iota]]',
    ''
  ].join('\n'),
  [`${P}/Aninhada Beta`]: 'beta-visivel-300\n\n![[Aprovada Alfa]]\n\n![image](/media/IMAGEM)\n',
  [`${P}/Nao Aprovada Iota`]: 'iota-segredo-1001\n',
  [`${P}/Seccoes Gama`]: '# Parte Um\n\ngama-parte-um-segredo-401\n\n# Parte Dois\n\ngama-parte-dois-visivel-400\n\n## Sub da Dois\n\ngama-sub-visivel-402\n\n# Parte Tres\n\ngama-parte-tres-segredo-403\n',
  [`${P}/Nao Aprovada Delta`]: 'delta-segredo-501\n',
  [`${P}/Cifrada Depois Epsilon`]: 'epsilon-segredo-601\n',
  [`${P}/Cifrada No Disco Kappa`]: 'kappa-segredo-1101\n',
  [`${P}/Lixo Zeta`]: 'zeta-segredo-701\n',
  [`${P}/Apagada Eta`]: 'eta-segredo-801\n',
  // a profundidade: a raiz embute Um, Um embute Dois, Dois embute Três, Três embute Quatro (já não aparece)
  [`${P}/Nivel Um`]: 'nivel-um-visivel-1\n\n![[Nivel Dois]]\n',
  [`${P}/Nivel Dois`]: 'nivel-dois-visivel-2\n\n![[Nivel Tres]]\n',
  [`${P}/Nivel Tres`]: 'nivel-tres-visivel-3\n\n![[Nivel Quatro]]\n',
  [`${P}/Nivel Quatro`]: 'nivel-quatro-segredo-4\n',
  [`${P}/Contrato Secreto Nu`]: 'nu-segredo-1201\n',
  [`${P}/Nova Theta`]: 'theta-segredo-901\n',
  [`${P}/Solta Xi`]: 'xi-segredo-1301\n'
};

// O que nunca pode chegar a quem tem a ligação: as pastas e os caminhos, as propriedades, os comentários e as consultas
// das vistas (da raiz e das aprovadas), o texto das notas que nunca foram aprovadas (ou que não chegam a aparecer) e o
// nome de uma que nem está escrita em nenhuma. (Os nomes escritos no texto que a página mostra, como o de uma ligação
// ou de uma embutida não aprovada, ficam: são o texto da nota.)
const SEMPRE_FORA = [
  RAIZ_PASTA, RAIZ, P, 'raiz-propriedade-segredo-101', 'estado',
  'alfa-propriedade-segredo-201', 'segredo:', 'alfa-comentario-segredo-202', 'alfa-vista-segredo-203', 'nu-segredo-1201',
  'iota-segredo-1001', 'gama-parte-um-segredo-401', 'gama-parte-tres-segredo-403', 'delta-segredo-501',
  'nivel-quatro-segredo-4', 'xi-segredo-1301', 'Solta Xi',
  'lambda-segredo-1401', 'Cifrada Antes Lambda/', 'Nao Existe Mu/'
];
const FRASE = 'correta bateria cavalo agrafo';

test('partilha com notas embutidas: só as aprovadas, na versão de agora, com as regras da nota partilhada', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const img = await c.request('POST', '/api/media', { body: PNG, headers: { 'Content-Type': 'image/png' } });
  assert.equal(img.status, 201);
  const outraImg = await c.request('POST', '/api/media', { body: PNG, headers: { 'Content-Type': 'image/png' } });
  NOTAS[`${P}/Aninhada Beta`] = NOTAS[`${P}/Aninhada Beta`].replace('IMAGEM', img.data.file);
  NOTAS[`${P}/Nao Aprovada Delta`] += `\n![image](/media/${outraImg.data.file})\n`;
  assert.equal((await c.post('/api/docs', { path: RAIZ, content: raiz() })).status, 201);
  for (const [p, content] of Object.entries(NOTAS)) assert.equal((await c.post('/api/docs', { path: p, content })).status, 201, p);
  // uma nota cifrada desde o início: nunca aparece na lista (só se diz que há uma que não pode ir)
  const lambda = `${P}/Cifrada Antes Lambda`;
  assert.equal((await c.post('/api/docs', { path: lambda, content: 'lambda-segredo-1401\n' })).status, 201);
  const lambdaDoc = (await c.get('/api/docs/' + enc(lambda))).data;
  assert.equal((await c.put('/api/docs/' + enc(lambda), { content: (await C.encrypt('lambda-segredo-1401\n', FRASE, { path: lambda, counter: 1 })).file, baseUpdated: lambdaDoc.updated, cifra: 'cifrar' })).status, 200);

  const url = '/api/docs/' + enc(RAIZ);
  const candidatas = async () => (await c.get(url + '/embutidas')).data;
  const publico = async (id, lingua = 'pt-PT') => client(srv.url, { lingua }).get('/api/publico/' + id);
  const caminhos = (l) => l.map((x) => (typeof x === 'string' ? x : x.path)).sort();

  // 1. O diálogo: as notas que ficam visíveis (também as de dentro, até à profundidade da app) e quantas não podem ir
  const antes = await candidatas();
  const esperadas = ['Aprovada Alfa', 'Aninhada Beta', 'Nao Aprovada Iota', 'Seccoes Gama', 'Nao Aprovada Delta', 'Cifrada Depois Epsilon', 'Cifrada No Disco Kappa', 'Lixo Zeta', 'Apagada Eta', 'Nivel Um', 'Nivel Dois', 'Nivel Tres'].map((n) => `${P}/${n}`);
  assert.deepEqual(caminhos(antes.notas), esperadas.sort());
  assert.ok(antes.notas.every((n) => n.name === n.path.slice(n.path.lastIndexOf('/') + 1)));
  // (a cifrada e a que não existe: só o número, nunca quais)
  assert.equal(antes.excluidas, 2);
  assert.ok(!JSON.stringify(antes).includes('Lambda') && !JSON.stringify(antes).includes('Mu'));
  // a raiz não se inclui a si própria, nem o Quatro (fundo demais)
  assert.ok(!caminhos(antes.notas).includes(RAIZ) && !caminhos(antes.notas).includes(`${P}/Nivel Quatro`));

  // 2. Uma ligação sem a opção: como antes, nenhuma nota embutida (só o nome, como texto)
  const s = await c.post(url + '/partilhas', { dias: 7 });
  assert.equal(s.status, 201);
  const id = s.data.id;
  assert.equal(s.data.embutidas, undefined);
  let pub = await publico(id);
  assert.deepEqual(Object.keys(pub.data).sort(), ['content', 'exp', 'imagens', 'name', 'updated']);
  for (const m of ['alfa-visivel-200', 'beta-visivel-300', 'gama-parte-dois-visivel-400', ...SEMPRE_FORA]) assert.ok(!JSON.stringify(pub.data).includes(m), `sem a opção: «${m}»`);
  assert.match(pub.data.content, /^Aprovada Alfa$/m);

  // 3. Ligar a opção na mesma ligação, com a lista que o diálogo mostrou menos as não aprovadas (Delta, Iota), e com
  // uma nota que não está embutida (Xi) e um caminho inventado: o servidor só grava as que estão embutidas
  const aprovadas = esperadas.filter((p) => !/Nao Aprovada/.test(p));
  const on = await c.put('/api/partilhas/' + id, { embutidas: [...aprovadas, `${P}/Solta Xi`, 'Inventada/Qualquer'] });
  assert.equal(on.status, 200);
  assert.equal(on.data.id, id, 'a mesma ligação');
  assert.deepEqual(caminhos(on.data.embutidas), [...aprovadas].sort());
  assert.deepEqual(caminhos((await c.get(url + '/partilhas')).data[0].embutidas), [...aprovadas].sort());
  assert.equal((await c.put('/api/partilhas/' + id, { embutidas: 'tudo' })).status, 400);
  assert.equal((await c.put('/api/partilhas/' + 'x'.repeat(32), { embutidas: [] })).status, 404);

  for (const lingua of ['pt-PT', 'en']) {
    pub = await publico(id, lingua);
    assert.equal(pub.status, 200);
    assert.deepEqual(Object.keys(pub.data).sort(), ['content', 'embutidas', 'exp', 'imagens', 'name', 'updated']);
    const json = JSON.stringify(pub.data);
    for (const m of ['raiz-visivel-100', 'alfa-visivel-200', 'beta-visivel-300', 'gama-parte-dois-visivel-400', 'gama-sub-visivel-402', 'epsilon-segredo-601', 'kappa-segredo-1101', 'zeta-segredo-701', 'eta-segredo-801', 'nivel-um-visivel-1', 'nivel-dois-visivel-2', 'nivel-tres-visivel-3']) {
      assert.ok(json.includes(m), `${lingua}: devia ter «${m}»`);
    }
    for (const m of SEMPRE_FORA) assert.ok(!json.includes(m), `${lingua}: o JSON público tem «${m}»`);
    // as notas embutidas aprovadas ficam no texto como ![[@N]]; as outras, só com o nome (como antes)
    assert.match(pub.data.content, /^Nao Aprovada Delta$/m);
    assert.match(pub.data.content, /^!\[\[@\d+\]\]$/m);
    const porNome = Object.fromEntries(Object.values(pub.data.embutidas).map((e) => [e.nome + (e.titulo ? '#' + e.titulo : ''), e]));
    // a secção: só a Parte Dois (com o subtítulo), nunca a Um nem a Três
    assert.equal(porNome['Seccoes Gama#Parte Dois'].content.trim(), '# Parte Dois\n\ngama-parte-dois-visivel-400\n\n## Sub da Dois\n\ngama-sub-visivel-402');
    // a aprovada vem com as mesmas regras: sem propriedades, comentário nem consulta; ligações só com o texto; a
    // embutida aprovada (Beta) em ![[@N]], a não aprovada (Iota) só com o nome
    const alfa = porNome['Aprovada Alfa'].content;
    assert.ok(!alfa.includes('---') && !alfa.replace(/!\[\[@\d+\]\]/g, '').includes('[[') && !alfa.includes('<!--'));
    assert.match(alfa, /^alfa-visivel-200 com o contrato e Contrato Secreto Nu\.$/m);
    assert.ok(alfa.includes(lingua === 'en' ? '(view: the result' : '(vista: o resultado'));
    assert.match(alfa, /^!\[\[@\d+\]\]$/m);
    assert.match(alfa, /^Nao Aprovada Iota$/m);
    // o Quatro: fundo demais (nem o nome, porque nunca foi aprovado)
    assert.ok(!('Nivel Quatro' in porNome));
  }
  // (o nome do contrato fica como texto da ligação, que é o que a página mostra; o texto dele nunca)
  assert.ok(!JSON.stringify(pub.data).includes('nu-segredo-1201'));

  // A imagem de uma nota embutida aprovada é servida; a de uma não aprovada não
  const anon = client(srv.url);
  assert.equal((await anon.get(`/p/${id}/media/${img.data.file}`)).status, 200);
  assert.equal((await anon.get(`/p/${id}/media/${outraImg.data.file}`)).status, 404);

  // 4. A versão de agora: mudar uma nota aprovada muda a página
  const beta = `${P}/Aninhada Beta`;
  const betaDoc = (await c.get('/api/docs/' + enc(beta))).data;
  assert.equal((await c.put('/api/docs/' + enc(beta), { content: betaDoc.content.replace('beta-visivel-300', 'beta-mudada-301'), baseUpdated: betaDoc.updated })).status, 200);
  pub = await publico(id);
  assert.ok(JSON.stringify(pub.data).includes('beta-mudada-301') && !JSON.stringify(pub.data).includes('beta-visivel-300'));

  // 5. Aprovada e depois cifrada (na app): sai da lista e nunca aparece
  const eps = `${P}/Cifrada Depois Epsilon`;
  const epsDoc = (await c.get('/api/docs/' + enc(eps))).data;
  assert.equal((await c.put('/api/docs/' + enc(eps), { content: (await C.encrypt('epsilon-segredo-601\n', FRASE, { path: eps, counter: 1 })).file, baseUpdated: epsDoc.updated, cifra: 'cifrar' })).status, 200);
  assert.ok(!caminhos((await c.get(url + '/partilhas')).data[0].embutidas).includes(eps));
  // Aprovada e cifrada por fora da app (o ficheiro trocado no disco, a lista ainda com ela): também nunca aparece
  const kappa = `${P}/Cifrada No Disco Kappa`;
  assert.ok(caminhos((await c.get(url + '/partilhas')).data[0].embutidas).includes(kappa));
  fs.writeFileSync(path.join(srv.dataDir, ...kappa.split('/')) + '.md', (await C.encrypt('kappa-segredo-1101\n', FRASE, { path: kappa, counter: 1 })).file);

  // 6. Aprovada e depois para o lixo, ou apagada de vez: sai da lista; e se voltar do lixo, não volta à lista
  const zeta = `${P}/Lixo Zeta`;
  const lixoZeta = await c.del('/api/docs/' + enc(zeta));
  assert.equal(lixoZeta.status, 200);
  const eta = `${P}/Apagada Eta`;
  const lixoEta = await c.del('/api/docs/' + enc(eta));
  assert.equal((await c.del('/api/lixo/' + enc(lixoEta.data.trash))).status, 200);
  pub = await publico(id);
  let json = JSON.stringify(pub.data);
  for (const m of ['epsilon-segredo-601', 'kappa-segredo-1101', 'zeta-segredo-701', 'eta-segredo-801', ...SEMPRE_FORA]) assert.ok(!json.includes(m), `depois de cifrar e apagar: «${m}»`);
  assert.ok(json.includes('alfa-visivel-200'));
  assert.equal((await c.post('/api/lixo/restaurar', { trash: lixoZeta.data.trash })).status, 200);
  pub = await publico(id);
  assert.ok(!JSON.stringify(pub.data).includes('zeta-segredo-701'), 'restaurada do lixo: não volta à lista');
  assert.ok(!caminhos((await c.get(url + '/partilhas')).data[0].embutidas).includes(zeta));

  // 7. Uma nota embutida depois de partilhar: não aparece; o diálogo mostra-a como nova, e incluí-la junta-a à lista
  let raizDoc = (await c.get(url)).data;
  assert.equal((await c.put(url, { content: raizDoc.content + '\n![[Nova Theta]]\n', baseUpdated: raizDoc.updated })).status, 200);
  pub = await publico(id);
  assert.ok(!JSON.stringify(pub.data).includes('theta-segredo-901'), 'embutida depois de partilhar');
  assert.match(pub.data.content, /^Nova Theta$/m);
  const lista = (await c.get(url + '/partilhas')).data[0].embutidas;
  const novas = (await candidatas()).notas.filter((n) => !lista.includes(n.path));
  assert.deepEqual(caminhos(novas), [`${P}/Lixo Zeta`, `${P}/Nao Aprovada Delta`, `${P}/Nao Aprovada Iota`, `${P}/Nova Theta`].sort());
  assert.equal((await c.put('/api/partilhas/' + id, { embutidas: [...lista, `${P}/Nova Theta`] })).status, 200);
  pub = await publico(id);
  assert.ok(JSON.stringify(pub.data).includes('theta-segredo-901'));

  // 8. Mudar o nome e a pasta de uma nota aprovada: a lista acompanha (e a ligação na raiz também)
  assert.equal((await c.post('/api/docs/' + enc(`${P}/Aprovada Alfa`) + '/rename', { path: 'Outro Cofre Tau/Alfa Renomeada' })).status, 200);
  let depois = caminhos((await c.get(url + '/partilhas')).data[0].embutidas);
  assert.ok(depois.includes('Outro Cofre Tau/Alfa Renomeada') && !depois.includes(`${P}/Aprovada Alfa`), JSON.stringify(depois));
  assert.equal((await c.post('/api/pastas/' + enc('Outro Cofre Tau') + '/rename', { path: 'Cofre Final Upsilon' })).status, 200);
  depois = caminhos((await c.get(url + '/partilhas')).data[0].embutidas);
  assert.ok(depois.includes('Cofre Final Upsilon/Alfa Renomeada') && !depois.some((p) => p.startsWith('Outro Cofre Tau/')), JSON.stringify(depois));
  pub = await publico(id);
  json = JSON.stringify(pub.data);
  assert.ok(json.includes('alfa-visivel-200') && json.includes('Alfa Renomeada') && json.includes('beta-mudada-301'));
  for (const m of ['Outro Cofre Tau', 'Cofre Final Upsilon', 'iota-segredo-1001', 'delta-segredo-501', ...SEMPRE_FORA]) assert.ok(!json.includes(m), `depois de mudar de nome: «${m}»`);

  // 9. Desligar a opção: a mesma ligação, sem notas embutidas
  const off = await c.put('/api/partilhas/' + id, { embutidas: null });
  assert.equal(off.status, 200);
  assert.equal(off.data.id, id);
  assert.equal(off.data.embutidas, undefined);
  pub = await publico(id);
  assert.deepEqual(Object.keys(pub.data).sort(), ['content', 'exp', 'imagens', 'name', 'updated']);
  assert.ok(!JSON.stringify(pub.data).includes('alfa-visivel-200'));

  // 10. Criar uma ligação já com a opção; revogar acaba com tudo
  const s2 = await c.post(url + '/partilhas', { dias: 1, embutidas: (await candidatas()).notas.map((n) => n.path) });
  assert.equal(s2.status, 201);
  assert.ok(Array.isArray(s2.data.embutidas) && s2.data.embutidas.length > 0);
  assert.ok(JSON.stringify((await publico(s2.data.id)).data).includes('alfa-visivel-200'));
  assert.equal((await c.del('/api/partilhas/' + s2.data.id)).status, 200);
  assert.equal((await publico(s2.data.id)).status, 404);
  assert.equal((await anon.get(`/p/${s2.data.id}/media/${img.data.file}`)).status, 404);

  // As rotas do diálogo pedem sessão
  assert.equal((await anon.get(url + '/embutidas')).status, 401);
  assert.equal((await anon.put('/api/partilhas/' + id, { embutidas: [] })).status, 401);
});
