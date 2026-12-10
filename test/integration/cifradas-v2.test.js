'use strict';
// Notas cifradas, formato versão 2, do lado do servidor: o ficheiro cifrado está ligado ao caminho da nota (contra a
// troca de ficheiros entre notas com a mesma frase-passe) e leva um contador que só sobe (contra a reposição de
// versões antigas). O servidor não tem a chave: não decifra, só valida o cabeçalho. Mudar uma nota cifrada de sítio
// (nome, pasta, restaurar do lixo noutro sítio) só se faz com a app, que manda os ficheiros já cifrados para os
// caminhos novos; sem eles, 409. O teste faz de browser com o mesmo ficheiro que a app usa (public/js/cifra.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, client, enc } = require('../helpers/server');
const C = require('../../public/js/cifra.js');
const I18N = require('../../public/js/i18n.js');
// (a mensagem de um erro da cifra, em português: a chave e os parâmetros vêm no erro)
const emPt = (e) => I18N.criar('pt-PT').t(e.chave, e.params);

const FRASE = 'correta bateria cavalo agrafo';

// Um ficheiro da versão 1 (sem o caminho nem o contador; o AAD é só a primeira linha), feito com node:crypto como o
// fazia a Folha de antes. Com `sal`, a chave é a mesma de uma nota que já existe.
function ficheiroV1(texto, frase = FRASE, sal = crypto.randomBytes(16)) {
  const iv = crypto.randomBytes(12);
  const chave = crypto.pbkdf2Sync(frase.normalize('NFC'), Buffer.from(sal), 600000, 32, 'sha256');
  const c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  c.setAAD(Buffer.from(C.MAGIC_V1, 'utf8'));
  const data = Buffer.concat([c.update(texto, 'utf8'), c.final(), c.getAuthTag()]);
  return C.format({ version: 1, iterations: 600000, salt: sal, iv, data });
}

test('versão 2 no servidor: o caminho, o contador e as mudanças de sítio', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const doc = (p) => '/api/docs/' + enc(p);
  const ler = async (p) => (await c.get(doc(p))).data;
  const disco = (p) => fs.readFileSync(path.join(srv.dataDir, ...p.split('/')) + '.md', 'utf8');
  const existe = (p) => fs.existsSync(path.join(srv.dataDir, ...p.split('/')) + '.md');
  // cria uma nota e cifra-a (como a app: texto primeiro, depois o pedido de cifrar)
  async function cifrada(p, texto, ficheiro) {
    assert.equal((await c.post('/api/docs', { path: p, content: 'rascunho' })).status, 201);
    const r = await c.put(doc(p), { content: ficheiro, baseUpdated: (await ler(p)).updated, cifra: 'cifrar' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  const { key } = await C.encrypt('x', FRASE, { path: 'x' });

  await t.test('gravar: só no caminho do ficheiro; o contador só sobe; nunca volta à versão 1', async () => {
    await cifrada('Cofres/A', 'a', await C.encryptWith(key, 'a', { path: 'Cofres/A', counter: 1 }));
    let d = await ler('Cofres/A');
    // o ficheiro de outra nota (o mesmo que trocar os ficheiros no servidor): recusado, mesmo a forçar
    for (const extra of [{}, { force: true }]) {
      const r = await c.put(doc('Cofres/A'), { content: await C.encryptWith(key, 'b', { path: 'Cofres/B', counter: 9 }), baseUpdated: d.updated, ...extra });
      assert.equal(r.status, 400);
      assert.match(r.data.error, /Cofres\/B/);
    }
    // o contador tem de subir: o mesmo ou menos é recusado (mesmo a forçar), e a resposta diz qual é o atual
    for (const [n, extra] of [[1, {}], [1, { force: true }]]) {
      const r = await c.put(doc('Cofres/A'), { content: await C.encryptWith(key, 'a2', { path: 'Cofres/A', counter: n }), baseUpdated: d.updated, ...extra });
      assert.equal(r.status, 409);
      assert.equal(r.data.contador, 1);
      assert.equal(r.data.cifrada, true);
    }
    assert.equal((await c.put(doc('Cofres/A'), { content: await C.encryptWith(key, 'a5', { path: 'Cofres/A', counter: 5 }), baseUpdated: d.updated })).status, 200);
    d = await ler('Cofres/A');
    const menor = await c.put(doc('Cofres/A'), { content: await C.encryptWith(key, 'a3', { path: 'Cofres/A', counter: 3 }), baseUpdated: d.updated, force: true });
    assert.equal(menor.status, 409);
    assert.equal(menor.data.contador, 5);
    assert.equal(C.info(disco('Cofres/A')).counter, 5);
    // a versão 1 (mesmo com a chave da nota) não entra por cima da versão 2
    const v1 = ficheiroV1('a antiga', FRASE, C.parse(disco('Cofres/A')).salt);
    const volta = await c.put(doc('Cofres/A'), { content: v1, baseUpdated: d.updated, force: true });
    assert.equal(volta.status, 409);
    assert.match(volta.data.error, /versão 1/);
    assert.equal(C.info(disco('Cofres/A')).version, 2);
    // e com a nota de outro caminho também não se cria
    assert.equal((await c.post('/api/docs', { path: 'Cofres/Outra', content: disco('Cofres/A') })).status, 400);
    assert.equal(existe('Cofres/Outra'), false);
  });

  await t.test('versão 1: abre-se e grava-se como antes, e passa à versão 2 na primeira gravação da app', async () => {
    const v1 = ficheiroV1('velha');
    await cifrada('Velha', 'velha', v1);
    assert.equal((await ler('Velha')).cifrada, true);
    const sal = C.parse(v1).salt;
    // (uma app antiga, ainda na versão 1, continua a gravar)
    let d = await ler('Velha');
    assert.equal((await c.put(doc('Velha'), { content: ficheiroV1('velha 2', FRASE, sal), baseUpdated: d.updated })).status, 200);
    assert.equal(C.info(disco('Velha')).version, 1);
    // a app de agora decifra-a (a versão 1 não tem caminho: abre onde estiver) e grava-a na versão 2
    const k = (await C.decrypt(disco('Velha'), FRASE, { path: 'Velha' })).key;
    d = await ler('Velha');
    assert.equal((await c.put(doc('Velha'), { content: await C.encryptWith(k, 'velha 3', { path: 'Velha', counter: 1 }), baseUpdated: d.updated })).status, 200);
    assert.deepEqual(C.info(disco('Velha')), { version: 2, path: 'Velha', counter: 1 });
    assert.equal(await C.decryptWith(k, disco('Velha'), { path: 'Velha' }), 'velha 3');
    d = await ler('Velha');
    assert.equal((await c.put(doc('Velha'), { content: ficheiroV1('velha 4', FRASE, sal), baseUpdated: d.updated })).status, 409);
  });

  await t.test('mudar o nome ou mover uma nota cifrada pela API: 409, e nada muda', async () => {
    await cifrada('Soltas/Velha2', 'v1', ficheiroV1('v1 solta'));
    for (const [de, para] of [['Cofres/A', 'Cofres/A2'], ['Cofres/A', 'Outra pasta/A'], ['Soltas/Velha2', 'Soltas/Nova']]) {
      const antes = disco(de);
      const r = await c.post(doc(de) + '/rename', { path: para });
      assert.equal(r.status, 409, `${de} → ${para}`);
      assert.match(r.data.error, /cifrada.*frase-passe/);
      assert.deepEqual(r.data.cifradas.map((x) => [x.de, x.para, x.content]), [[de, para, antes]]);
      assert.equal(disco(de), antes);
      assert.equal(existe(para), false);
    }
    // mudar só as maiúsculas também é mudar de caminho
    assert.equal((await c.post(doc('Cofres/A') + '/rename', { path: 'Cofres/a' })).status, 409);
  });

  await t.test('mudar o nome com o ficheiro cifrado de novo: só para o caminho certo, da versão atual, com o contador seguinte', async () => {
    const r = await c.post(doc('Cofres/A') + '/rename', { path: 'Cofres/A2' });
    const { content, updated } = r.data.cifradas[0];
    const texto = await C.decryptWith(key, content, { path: 'Cofres/A' });
    const tentar = (ficheiro, base = updated) => c.post(doc('Cofres/A') + '/rename', { path: 'Cofres/A2', cifradas: { 'Cofres/A2': { content: ficheiro, baseUpdated: base } } });
    // para outro caminho, ou que nem é cifrado: 400
    assert.equal((await tentar(await C.encryptWith(key, texto, { path: 'Cofres/A3', counter: 6 }))).status, 400);
    assert.equal((await tentar('texto simples')).status, 400);
    // feito a partir de uma versão que já não é a atual, ou sem subir o contador: 409, para a app o refazer
    assert.equal((await tentar(await C.encryptWith(key, texto, { path: 'Cofres/A2', counter: 6 }), updated - 5000)).status, 409);
    assert.equal((await tentar(await C.encryptWith(key, texto, { path: 'Cofres/A2', counter: 5 }))).status, 409);
    // com outra chave (a frase-passe não muda ao mudar de nome): 400
    const outra = await C.encrypt(texto, 'outra frase-passe comprida', { path: 'Cofres/A2', counter: 6 });
    assert.equal((await tentar(outra.file)).status, 400);
    assert.equal(existe('Cofres/A2'), false);
    const nova = await C.encryptWith(key, texto, { path: 'Cofres/A2', counter: 6 });
    const ok = await tentar(nova);
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(existe('Cofres/A'), false);
    assert.equal(disco('Cofres/A2'), nova);
    assert.equal(await C.decryptWith(key, disco('Cofres/A2'), { path: 'Cofres/A2' }), texto);
    // a versão 1 que muda de sítio passa à versão 2
    const r1 = await c.post(doc('Soltas/Velha2') + '/rename', { path: 'Soltas/Nova' });
    const k1 = (await C.decrypt(r1.data.cifradas[0].content, FRASE, { path: 'Soltas/Velha2' }));
    const f1 = await C.encryptWith(k1.key, k1.text, { path: 'Soltas/Nova', counter: 1 });
    assert.equal((await c.post(doc('Soltas/Velha2') + '/rename', { path: 'Soltas/Nova', cifradas: { 'Soltas/Nova': { content: f1, baseUpdated: r1.data.cifradas[0].updated } } })).status, 200);
    assert.deepEqual(C.info(disco('Soltas/Nova')), { version: 2, path: 'Soltas/Nova', counter: 1 });
  });

  await t.test('pasta com notas cifradas: 409 sem os ficheiros novos; com eles, tudo de uma vez', async () => {
    // Cofres: A2 (versão 2), Sub/V1 (versão 1) e uma nota normal
    await cifrada('Cofres/Sub/V1', 'v1', ficheiroV1('v1 na subpasta'));
    assert.equal((await c.post('/api/docs', { path: 'Cofres/Normal', content: 'normal' })).status, 201);
    const r = await c.post('/api/pastas/Cofres/rename', { path: 'Arquivo/Cofres' });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /pasta tem notas cifradas/);
    assert.deepEqual(r.data.cifradas.map((x) => `${x.de} → ${x.para}`).sort(), ['Cofres/A2 → Arquivo/Cofres/A2', 'Cofres/Sub/V1 → Arquivo/Cofres/Sub/V1']);
    assert.ok(fs.existsSync(path.join(srv.dataDir, 'Cofres')) && !fs.existsSync(path.join(srv.dataDir, 'Arquivo')));
    const novos = {};
    for (const x of r.data.cifradas) {
      const { text, key: k } = await C.decrypt(x.content, FRASE, { path: x.de });
      novos[x.para] = { content: await C.encryptWith(k, text, { path: x.para, counter: C.info(x.content).counter + 1 }), baseUpdated: x.updated };
    }
    // só com uma das duas: 409, e nada se move (tudo ou nada)
    const [primeira] = Object.keys(novos);
    const meia = await c.post('/api/pastas/Cofres/rename', { path: 'Arquivo/Cofres', cifradas: { [primeira]: novos[primeira] } });
    assert.equal(meia.status, 409);
    assert.equal(meia.data.cifradas.length, 1);
    assert.ok(fs.existsSync(path.join(srv.dataDir, 'Cofres')) && !fs.existsSync(path.join(srv.dataDir, 'Arquivo')));
    assert.equal(fs.readdirSync(srv.dataDir).filter((n) => n.startsWith('.cifra-')).length, 0, 'sem temporários para trás');
    const ok = await c.post('/api/pastas/Cofres/rename', { path: 'Arquivo/Cofres', cifradas: novos });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(await C.decryptWith(key, disco('Arquivo/Cofres/A2'), { path: 'Arquivo/Cofres/A2' }), 'a5');
    assert.equal((await C.decrypt(disco('Arquivo/Cofres/Sub/V1'), FRASE, { path: 'Arquivo/Cofres/Sub/V1' })).text, 'v1 na subpasta');
    assert.equal(disco('Arquivo/Cofres/Normal'), 'normal');
    assert.equal(fs.readdirSync(srv.dataDir).filter((n) => n.startsWith('.cifra-')).length, 0);
  });

  await t.test('restaurar do lixo: no sítio de onde veio fica como está; noutro sítio, só com os ficheiros novos', async () => {
    const P = 'Arquivo/Cofres/A2';
    const antes = disco(P);
    const del = await c.del(doc(P));
    assert.equal((await c.post('/api/lixo/restaurar', { trash: del.data.trash })).status, 200);
    assert.equal(disco(P), antes);
    // o nome ficou ocupado entretanto: volta com outro nome, e para isso tem de ser cifrada de novo
    const del2 = await c.del(doc(P));
    assert.equal((await c.post('/api/docs', { path: P, content: 'outra nota com o mesmo nome' })).status, 201);
    const r = await c.post('/api/lixo/restaurar', { trash: del2.data.trash });
    assert.equal(r.status, 409);
    assert.equal(r.data.destino, P + ' (restaurado)');
    assert.deepEqual(r.data.cifradas.map((x) => [x.de, x.para]), [[P, P + ' (restaurado)']]);
    const x = r.data.cifradas[0];
    const novo = await C.encryptWith(key, await C.decryptWith(key, x.content, { path: x.de }), { path: x.para, counter: C.info(x.content).counter + 1 });
    const ok = await c.post('/api/lixo/restaurar', { trash: del2.data.trash, path: r.data.destino, cifradas: { [x.para]: { content: novo, baseUpdated: x.updated } } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.path, P + ' (restaurado)');
    assert.equal(await C.decryptWith(key, disco(P + ' (restaurado)'), { path: P + ' (restaurado)' }), 'a5');
    // uma pasta inteira, com o nome ocupado: todas as notas cifradas de dentro
    const delF = await c.del('/api/pastas/Arquivo?tudo=1');
    assert.equal(delF.status, 200);
    assert.equal((await c.post('/api/pastas', { path: 'Arquivo' })).status, 201);
    const rf = await c.post('/api/lixo/restaurar', { trash: delF.data.trash });
    assert.equal(rf.status, 409);
    assert.equal(rf.data.destino, 'Arquivo (restaurado)');
    // (as duas cifradas: "A2 (restaurado)" e a da subpasta; a outra "A2" é uma nota normal)
    assert.deepEqual(rf.data.cifradas.map((x) => x.para).sort(), ['Arquivo (restaurado)/Cofres/A2 (restaurado)', 'Arquivo (restaurado)/Cofres/Sub/V1']);
    const novos = {};
    for (const it of rf.data.cifradas) {
      const { text, key: k } = await C.decrypt(it.content, FRASE, { path: it.de });
      novos[it.para] = { content: await C.encryptWith(k, text, { path: it.para, counter: C.info(it.content).counter + 1 }), baseUpdated: it.updated };
    }
    const okF = await c.post('/api/lixo/restaurar', { trash: delF.data.trash, path: rf.data.destino, cifradas: novos });
    assert.equal(okF.status, 200, JSON.stringify(okF.data));
    for (const p of Object.keys(novos)) assert.equal(C.info(disco(p)).path, p);
  });

  await t.test('trocar os ficheiros de duas notas no disco: o servidor não dá por isso, mas o ficheiro não abre noutro caminho', async () => {
    await cifrada('Troca/Um', 'um', await C.encryptWith(key, 'texto do um', { path: 'Troca/Um', counter: 1 }));
    await cifrada('Troca/Dois', 'dois', await C.encryptWith(key, 'texto do dois', { path: 'Troca/Dois', counter: 1 }));
    const f1 = path.join(srv.dataDir, 'Troca', 'Um.md');
    const f2 = path.join(srv.dataDir, 'Troca', 'Dois.md');
    const [a, b] = [fs.readFileSync(f1, 'utf8'), fs.readFileSync(f2, 'utf8')];
    fs.writeFileSync(f1, b);
    fs.writeFileSync(f2, a);
    const lida = await ler('Troca/Um');
    assert.equal(lida.cifrada, true);
    assert.equal(lida.content, b);
    // (com a chave em memória, como a app com a nota aberta, e com a frase-passe, como ao desbloquear)
    await assert.rejects(C.decryptWith(key, lida.content, { path: 'Troca/Um' }), (e) => e.code === 'caminho' && /não pertence a esta nota/.test(emPt(e)) && /Troca\/Dois/.test(e.message));
    await assert.rejects(C.decrypt(lida.content, FRASE, { path: 'Troca/Um' }), (e) => e.code === 'caminho');
    // e se o cabeçalho também for mudado para o caminho certo, a autenticação falha
    await assert.rejects(C.decryptWith(key, lida.content.replace('"Troca/Dois"', '"Troca/Um"'), { path: 'Troca/Um' }), (e) => e.code === 'frase');
  });
});

test('arranque: nada na pasta de dados com um nome parecido com os temporários das notas cifradas impede o servidor de arrancar', async (t) => {
  const { PASS } = require('../helpers/server');
  const srv = await startServer();
  const dir = srv.dataDir;
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const c = client(srv.url);
  await c.login();
  // a prova: um agente com token de escrita cria uma nota numa pasta da raiz com um nome que só bate com os dos
  // temporários se o «.» das expressões valer qualquer carácter
  const tok = await c.post('/api/seguranca/tokens', { pass: PASS, name: 'agente', scope: 'write' });
  assert.equal(tok.status, 201);
  const r = await fetch(srv.url + '/api/v1/notes', { method: 'POST', headers: { Authorization: 'Bearer ' + tok.data.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'Xcifra-0123456789abcdef_tmp/Receita', content: 'olá' }) });
  assert.equal(r.status, 201);
  await srv.stop({ keepData: true });
  // e, à mão, pastas com os nomes exatos de um temporário, de uma cópia e de um diário: não são ficheiros comuns
  for (const n of ['.cifra-0123456789abcdef.tmp', '.cifra-0123456789abcdef.bak', '.cifra-diario-0123456789abcdef.json']) {
    fs.mkdirSync(path.join(dir, n));
    fs.writeFileSync(path.join(dir, n, 'dentro.txt'), 'x');
  }
  const s2 = await startServer({ dataDir: dir });
  try {
    const c2 = client(s2.url);
    await c2.login();
    assert.equal((await c2.get('/api/docs/' + enc('Xcifra-0123456789abcdef_tmp/Receita'))).data.content, 'olá');
    for (const n of ['.cifra-0123456789abcdef.tmp', '.cifra-0123456789abcdef.bak', '.cifra-diario-0123456789abcdef.json']) {
      assert.equal(fs.readFileSync(path.join(dir, n, 'dentro.txt'), 'utf8'), 'x', n + ' fica como estava');
    }
  } finally { await s2.stop(); }

  // um diário que não se consegue desfazer (a nota está dentro de um ficheiro, não de uma pasta): o erro fica no
  // log, e o servidor arranca na mesma
  const id = 'f'.repeat(16);
  fs.writeFileSync(path.join(dir, 'F.md'), 'um ficheiro');
  fs.writeFileSync(path.join(dir, `.cifra-${id}.bak`), 'cópia');
  fs.writeFileSync(path.join(dir, `.cifra-diario-${id}.json`), JSON.stringify({ src: path.join(dir, 'A'), dst: path.join(dir, 'B'), files: [{ tmp: path.join(dir, `.cifra-${id}.tmp`), bak: path.join(dir, `.cifra-${id}.bak`), file: path.join(dir, 'F.md', 'x.md') }] }));
  const s3 = await startServer({ dataDir: dir });
  try {
    assert.match(s3.output(), /ERRO: notas cifradas: não foi possível ver os movimentos a meio ao arrancar/);
    const c3 = client(s3.url);
    await c3.login();
    assert.equal((await c3.get('/api/docs/' + enc('Xcifra-0123456789abcdef_tmp/Receita'))).data.content, 'olá');
    assert.equal(fs.readFileSync(path.join(dir, `.cifra-${id}.bak`), 'utf8'), 'cópia', 'a cópia não se perde');
  } finally { await s3.stop(); }
});
