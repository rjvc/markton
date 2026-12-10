'use strict';
// Uma instalação da Folha (o nome da app antes de se chamar Markton) passa ao Markton sem perder nada: os ficheiros
// internos .folha-* mudam de nome no arranque (lib/migrar.js), e a password, o 2FA, as passkeys, as sessões, os
// dispositivos lembrados, os tokens de API, os espaços, os favoritos, as partilhas e as notas cifradas continuam a valer.
// test/fixtures/dados-folha/ é uma pasta de dados feita pelo servidor da Folha (ver test/fixtures/dados-folha.json).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { startServer, client, USER, enc, ROOT } = require('../helpers/server');
const { createAuthenticator } = require('../helpers/authenticator');
const totp = require('../../lib/totp');
const C = require('../../public/js/cifra.js');

const FIX = path.join(__dirname, '..', 'fixtures', 'dados-folha');
const INFO = require('../fixtures/dados-folha.json');
const INTERNOS = ['config.json', 'dispositivos.json', 'meta.json', 'partilhas.json', 'password.json', 'secret', 'seguranca.json', 'sessoes.json', 'tokens.json'];
const internos = (dir) => fs.readdirSync(dir).filter((n) => /^\.(folha|markton)-/.test(n)).sort();
function copia() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markton-folha-'));
  fs.cpSync(FIX, dir, { recursive: true });
  return dir;
}
const rm = (dir) => fs.rmSync(dir, { recursive: true, force: true });

test('uma pasta de dados da Folha arranca no Markton: a mesma password, o 2FA, a passkey, os tokens, os espaços, as partilhas e as notas cifradas', async (t) => {
  const dir = copia();
  assert.deepEqual(internos(dir), INTERNOS.map((n) => '.folha-' + n), 'a pasta tem todos os ficheiros internos da Folha');
  const antes = Object.fromEntries(INTERNOS.map((n) => [n, fs.readFileSync(path.join(dir, '.folha-' + n), 'utf8')]));
  // AUTH_PASS é a de quando a Folha foi instalada; a password foi depois mudada na app
  const srv = await startServer({ dataDir: dir, env: { AUTH_PASS: INFO.authPass } });
  t.after(async () => { await srv.stop(); rm(dir); });
  // Cada passo fala com este servidor: se ele terminou, o passo falha com a causa (como terminou e o que escreveu) e
  // não com um erro de login. Os passos que precisam da sessão aberta com a passkey são saltados se ela não abriu.
  const passo = (nome, fn) => t.test(nome, async (st) => {
    if (srv.ended()) throw new Error(srv.ended());
    try { return await fn(st); } catch (e) { if (srv.ended()) throw new Error(srv.ended(), { cause: e }); throw e; }
  });
  const semDono = (st) => st.skip('precisa da sessão aberta com a passkey, e esse passo falhou');

  // os ficheiros mudaram de nome, com o mesmo conteúdo (os que só mudam com o uso, comparados antes de os usar)
  assert.deepEqual(internos(dir), INTERNOS.map((n) => '.markton-' + n));
  for (const n of ['config.json', 'meta.json', 'partilhas.json', 'password.json', 'secret', 'seguranca.json', 'tokens.json']) {
    assert.equal(fs.readFileSync(path.join(dir, '.markton-' + n), 'utf8'), antes[n], n);
  }
  assert.match(srv.output(), /Dados da Folha: 9 ficheiro\(s\) interno\(s\) passaram a \.markton-\*/);

  await passo('login com a password mudada na Folha e o código do 2FA (sem password nova)', async () => {
    assert.equal((await client(srv.url).post('/api/login', { user: USER, pass: INFO.authPass })).status, 401, 'a do ambiente não volta a valer');
    const c = client(srv.url);
    const r = await c.post('/api/login', { user: USER, pass: INFO.password });
    assert.equal(r.status, 200);
    assert.ok(r.data.ticket, 'o segundo fator continua ligado');
    const { secret } = JSON.parse(antes['seguranca.json']).totp;
    assert.equal((await c.post('/api/login/codigo', { ticket: r.data.ticket, code: totp.totp(secret) })).status, 200);
    assert.equal((await c.get('/api/session')).data.user, USER);
    assert.ok(c.jar.has('markton_sessao'));
  });

  // (a mesma passkey em todos os passos: o contador dela tem de subir de login para login)
  const auth = createAuthenticator(INFO.passkey);
  let dono = null;
  await passo('login com a passkey registada na Folha', async () => {
    const p = client(srv.url);
    const r = await p.post('/api/login', { user: USER, pass: INFO.password });
    const o = await p.post('/api/login/passkey/opcoes', { ticket: r.data.ticket });
    const ok = await p.post('/api/login/passkey', { ticket: r.data.ticket, credential: auth.get({ challenge: o.data.challenge, rpId: '127.0.0.1', origin: srv.url }) });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal((await p.get('/api/docs')).status, 200);
    dono = p;
  });

  await passo('os tokens de API da Folha (folha_…) continuam a valer, com a permissão e o espaço deles', async () => {
    const api = (tok, p) => fetch(srv.url + p, { headers: { Authorization: 'Bearer ' + tok } }).then(async (r) => ({ status: r.status, data: await r.json() }));
    assert.match(INFO.tokens.write, /^folha_[a-f0-9]{64}$/);
    const w = await api(INFO.tokens.write, '/api/v1');
    assert.equal(w.status, 200);
    assert.deepEqual(w.data, { name: 'Markton', api: 1, token: { name: 'Claude Code', scope: 'write' } });
    const r = await api(INFO.tokens.read, '/api/v1');
    assert.deepEqual([r.data.token.scope, r.data.token.space], ['read', 'Trabalho']);
    const notes = await api(INFO.tokens.read, '/api/v1/notes');
    assert.deepEqual(notes.data.notes.map((n) => n.path), ['Plano'], 'só vê o espaço Trabalho');
    // um token qualquer com o formato antigo não vale
    assert.equal((await api('folha_' + '0'.repeat(64), '/api/v1')).status, 401);
  });

  await passo('os espaços, os favoritos, a configuração e as partilhas', async (st) => {
    if (!dono) return semDono(st);
    const c = dono;
    const espacos = (await c.get('/api/espacos')).data.espacos;
    const trabalho = espacos.find((e) => e.nome === 'Trabalho');
    assert.deepEqual([trabalho.id, trabalho.cor], [INFO.espacoTrabalho, 'azul']);
    const docs = (await c.get('/api/docs')).data.docs;
    assert.equal(docs.find((d) => d.path === 'Ideias').fav, true);
    assert.equal((await c.get('/api/config')).data.imagens, 'sempre');
    const pub = await client(srv.url).get('/api/publico/' + INFO.partilha);
    assert.equal(pub.status, 200);
    assert.match(pub.data.content, /^# Ideias\n/);
  });

  await passo('as notas cifradas pela Folha (versão 1 e 2) abrem, e gravar escreve o cabeçalho do Markton', async (st) => {
    if (!dono) return semDono(st);
    const c = dono;
    const docs = (await c.get('/api/docs')).data.docs;
    for (const p of [INFO.cifradas.v1, INFO.cifradas.v2]) assert.equal(docs.find((d) => d.path === p).cifrada, true, p);
    const v2 = (await c.get('/api/docs/' + enc(INFO.cifradas.v2))).data;
    assert.ok(v2.content.startsWith('Nota cifrada pela Folha, versão 2\n'));
    const aberta = await C.decrypt(v2.content, INFO.frase, { path: INFO.cifradas.v2 });
    assert.equal(aberta.text, '# Cofre\n\nO código do cofre é 4721.\n');
    const v1 = (await c.get('/api/docs/' + enc(INFO.cifradas.v1))).data;
    assert.ok(v1.content.startsWith('Nota cifrada pela Folha, versão 1\n'));
    assert.equal((await C.decrypt(v1.content, INFO.frase, { path: INFO.cifradas.v1 })).text, '# Diário antigo\n\nEscrito na versão 1.\n');
    // os agentes continuam a não as ler
    const ag = await fetch(srv.url + '/api/v1/notes/' + enc(INFO.cifradas.v2), { headers: { Authorization: 'Bearer ' + INFO.tokens.write } });
    assert.equal(ag.status, 200);
    const lida = await ag.json();
    assert.equal(lida.encrypted, true);
    assert.equal('content' in lida, false);
    // gravar (a app cifra de novo com a mesma chave e o contador seguinte): o ficheiro passa ao cabeçalho do Markton
    const next = await C.encryptWith(aberta.key, aberta.text + '\nmais uma linha\n', { path: INFO.cifradas.v2, counter: C.info(v2.content).counter + 1 });
    const put = await c.put('/api/docs/' + enc(INFO.cifradas.v2), { content: next, baseUpdated: v2.updated });
    assert.equal(put.status, 200, JSON.stringify(put.data));
    const disco = fs.readFileSync(path.join(dir, 'Pessoal', 'Cofre v2.md'), 'utf8');
    assert.ok(disco.startsWith(C.MAGIC + '\n'));
    assert.match((await C.decrypt(disco, INFO.frase, { path: INFO.cifradas.v2 })).text, /mais uma linha/);
  });
});

// Migra `dir` num processo à parte que morre (SIGKILL) depois de `n` ficheiros mudarem de nome
function migrarEMorrer(dir, n) {
  const code = `require(${JSON.stringify(path.join(ROOT, 'lib', 'migrar.js'))}).migrarDados(process.argv[1], { depoisDeMudar: (k) => { if (k === ${n}) process.kill(process.pid, 'SIGKILL'); } }).then(() => process.exit(0));`;
  return spawnSync(process.execPath, ['-e', code, dir], { encoding: 'utf8' });
}

test('a sessão aberta e o dispositivo lembrado na Folha (cookies folha_*) continuam a valer; uma migração morta a meio acaba no arranque seguinte', async (t) => {
  const a = await startServer();
  const dir = a.dataDir;
  const c = client(a.url);
  assert.equal((await c.post('/api/login', { user: USER, pass: 'password-de-teste-longa', lembrar: true })).status, 200);
  const tok = (await c.post('/api/seguranca/tokens', { pass: 'password-de-teste-longa', name: 'Agente', scope: 'read' })).data.token;
  await c.post('/api/docs', { path: 'Antes', content: '# Antes\n' });
  await c.post('/api/docs/' + enc('Antes') + '/favorito', { on: true });
  await a.stop({ keepData: true });
  t.after(() => rm(dir));

  // a pasta e o browser ficam como os da Folha: os ficheiros .folha-*, os cookies folha_* e o token folha_…
  const nomes = internos(dir);
  assert.ok(nomes.length >= 5 && nomes.every((n) => n.startsWith('.markton-')), nomes.join(' '));
  for (const n of nomes) fs.renameSync(path.join(dir, n), path.join(dir, n.replace('.markton-', '.folha-')));
  const sessao = c.jar.get('markton_sessao');
  const dispositivo = c.jar.get('markton_dispositivo');
  assert.ok(sessao && dispositivo);
  c.jar.clear();
  c.jar.set('folha_sessao', sessao);
  c.jar.set('folha_dispositivo', dispositivo);

  // um arranque que morre a meio da migração: parte dos ficheiros com o nome novo, o resto com o antigo
  const r = migrarEMorrer(dir, 2);
  assert.notEqual(r.status, 0, 'o processo foi morto a meio: ' + r.stdout + r.stderr);
  const meio = internos(dir);
  assert.equal(meio.filter((n) => n.startsWith('.markton-')).length, 2, meio.join(' '));
  assert.equal(meio.filter((n) => n.startsWith('.folha-')).length, nomes.length - 2, meio.join(' '));

  // o arranque seguinte acaba a migração, e não se perdeu nada
  const b = await startServer({ dataDir: dir });
  t.after(() => b.stop({ keepData: true }));
  assert.deepEqual(internos(dir), nomes);
  assert.match(b.output(), new RegExp(`Dados da Folha: ${nomes.length - 2} ficheiro`));
  const s = client(b.url);
  for (const [k, v] of c.jar) s.jar.set(k, v);
  const sess = await s.get('/api/session');
  assert.equal(sess.status, 200, 'a sessão da Folha continua aberta, sem novo login');
  assert.equal(sess.data.user, USER);
  assert.equal((await s.get('/api/docs')).data.docs.find((d) => d.path === 'Antes').fav, true);
  const api = await fetch(b.url + '/api/v1', { headers: { Authorization: 'Bearer ' + tok } });
  assert.equal(api.status, 200, 'o token continua a valer');
  // o dispositivo lembrado (cookie folha_dispositivo) é reconhecido: esquecê-lo apaga o cookie com os dois nomes
  const esq = await s.request('POST', '/api/seguranca/dispositivos/esquecer', { json: { todos: true }, raw: true });
  assert.equal(esq.status, 200);
  const apagados = esq.headers.getSetCookie().filter((x) => /Max-Age=0/.test(x)).map((x) => x.split('=')[0]).sort();
  assert.deepEqual(apagados, ['folha_dispositivo', 'markton_dispositivo']);
  // sair apaga o cookie da sessão com os dois nomes, e a sessão deixa de valer
  const out = await s.request('POST', '/api/logout', { json: {}, raw: true });
  assert.deepEqual(out.headers.getSetCookie().filter((x) => /Max-Age=0/.test(x)).map((x) => x.split('=')[0]).sort(), ['folha_sessao', 'markton_sessao']);
  const velho = client(b.url);
  velho.jar.set('folha_sessao', sessao);
  assert.equal((await velho.get('/api/session')).status, 401);
  // entrar de novo dá o cookie novo e apaga o antigo, se o browser ainda o tiver
  const novo = client(b.url);
  novo.jar.set('folha_sessao', sessao);
  const lg = await novo.request('POST', '/api/login', { json: { user: USER, pass: 'password-de-teste-longa' }, raw: true });
  const set = lg.headers.getSetCookie();
  assert.match(set[0], /^markton_sessao=[^;]+;/);
  assert.ok(set.some((x) => /^folha_sessao=; .*Max-Age=0/.test(x)));
});

test('a migração não escreve por cima: com o nome novo e o antigo, vale o novo, o antigo fica e o log avisa', async (t) => {
  const srv = await startServer();
  const dir = srv.dataDir;
  await srv.stop({ keepData: true });
  t.after(() => rm(dir));
  const cfg = path.join(dir, '.markton-config.json');
  fs.writeFileSync(cfg, JSON.stringify({ imagens: 'nunca' }));
  fs.writeFileSync(path.join(dir, '.folha-config.json'), JSON.stringify({ imagens: 'sempre' }));
  // (a Folha escreveu-o depois do Markton, por exemplo por ainda estar a correr: o log diz que é o mais recente)
  const antes = new Date(Date.now() - 3600e3);
  fs.utimesSync(cfg, antes, antes);
  const b = await startServer({ dataDir: dir });
  t.after(() => b.stop({ keepData: true }));
  assert.match(b.output(), /AVISO: \.folha-config\.json: já existe o ficheiro \.markton-\* com o mesmo nome, e é esse que vale/);
  assert.ok(b.output().includes('AVISO: .folha-config.json: o .folha-* é mais recente do que o .markton-* (a Folha escreveu-o depois da mudança'), b.output());
  assert.equal(JSON.parse(fs.readFileSync(cfg, 'utf8')).imagens, 'nunca');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '.folha-config.json'), 'utf8')).imagens, 'sempre');
  const c = client(b.url);
  await c.login();
  assert.equal((await c.get('/api/config')).data.imagens, 'nunca');
});
