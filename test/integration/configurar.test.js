'use strict';
// O assistente do primeiro arranque: sem AUTH_USER e AUTH_PASS nem conta guardada, o servidor arranca em modo de
// configuração, escreve um código nos registos e só deixa criar a conta a quem o tiver (uma vez).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, client, USER, PASS } = require('../helpers/server');

const SEM_CONTA = { AUTH_USER: '', AUTH_PASS: '', WELCOME_LANG: '' };
const CODIGO = /Setup code \/ código de configuração: ([2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4})/g;

const startSetup = ({ env = {}, dataDir } = {}) => startServer({ env: { ...SEM_CONTA, ...env }, dataDir });
// O último código que o servidor escreveu nos registos (o código sai logo a seguir à linha da porta)
async function codigoDoLog(srv, { antes = 0 } = {}) {
  for (let i = 0; i < 100; i++) {
    const todos = [...srv.output().matchAll(CODIGO)].map((m) => m[1]);
    if (todos.length > antes) return todos.at(-1);
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('o código não apareceu nos registos:\n' + srv.output());
}
const codigosNoLog = (srv) => [...srv.output().matchAll(CODIGO)].length;
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'markton-configurar-'));

test('sem variáveis nem conta: modo de configuração; todas as páginas levam ao assistente e a API dá 503', async (t) => {
  const srv = await startSetup();
  t.after(() => srv.stop());
  await codigoDoLog(srv);
  const c = client(srv.url);
  for (const p of ['/', '/login', '/#Bem-vindo', '/qualquer/coisa']) {
    const r = await c.get(p);
    assert.equal(r.status, 302, p);
    assert.equal(r.headers.get('location'), '/configurar', p);
  }
  const page = await c.get('/configurar');
  assert.equal(page.status, 200);
  assert.match(page.data, /configurar\.js/);
  // tudo o que a página do assistente carrega (scripts, folhas de estilo, ícones) e as fontes do style.css: 200
  const pedidos = [...page.data.matchAll(/<(?:script\b[^>]*\ssrc|link\b[^>]*\shref)="(\/[^"]*)"/g)].map((m) => m[1]);
  pedidos.push(...[...(await c.get('/style.css')).data.matchAll(/url\((\/vendor\/fonts\/[^)]+)\)/g)].map((m) => m[1]));
  assert.ok(pedidos.includes('/i18n/en.js') && pedidos.includes('/i18n/pt-PT.js') && pedidos.includes('/js/configurar.js'), pedidos.join(' '));
  for (const p of [...pedidos, '/manifest.webmanifest', '/icons/icon-192.png']) assert.equal((await c.get(p)).status, 200, p);
  // e só isso: a lista é explícita (a app, o login, as partilhas e o service worker levam ao assistente)
  for (const p of ['/app.js', '/login.js', '/share.html', '/js/share.js', '/js/markdown.js', '/sw.js', '/configurar.js']) {
    const r = await c.get(p);
    assert.equal(r.status, 302, p);
    assert.equal(r.headers.get('location'), '/configurar', p);
  }
  for (const [m, p] of [['GET', '/api/docs'], ['GET', '/api/session'], ['POST', '/api/login'], ['GET', '/api/v1/docs'], ['POST', '/mcp']]) {
    const r = await c.request(m, p, { json: m === 'POST' ? {} : undefined });
    assert.equal(r.status, 503, `${m} ${p}`);
    assert.equal(r.data.configurar, '/configurar');
    assert.match(r.data.error, /ainda não está configurado/);
  }
  const estado = (await c.get('/api/configurar/estado')).data;
  assert.deepEqual({ ...estado, dados: undefined }, { passo: 'codigo', passMin: 12, dados: undefined });
  assert.equal(estado.dados.bloqueado, false); // (o volume: test/integration/configurar-dados.test.js)
  // (de outro site não se tenta o código)
  const fora = await c.post('/api/configurar/codigo', { codigo: 'X' }, { headers: { Origin: 'https://mau.example' } });
  assert.equal(fora.status, 403);
  // o /healthz responde (o Coolify e o Docker veem o contentor saudável)
  assert.equal((await c.get('/healthz')).status, 200);
});

test('o assistente de ponta a ponta pela API: código, conta, sessão; depois as rotas dele dão 404, também depois de reiniciar', async (t) => {
  const dataDir = tmpDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  let srv = await startSetup({ dataDir });
  t.after(() => srv.stop());
  const codigo = await codigoDoLog(srv);
  const c = client(srv.url);

  // sem o bilhete (o código ainda não foi dado) não se cria a conta
  const semBilhete = await c.post('/api/configurar/conta', { user: 'dono', pass: 'uma-password-bem-longa' });
  assert.equal(semBilhete.status, 401);
  assert.equal(semBilhete.data.restart, true);

  // recusado: o código errado
  const errado = await c.post('/api/configurar/codigo', { codigo: 'ABCD-EFGH-JKLM' });
  assert.equal(errado.status, 401);
  assert.equal(errado.data.motivo, 'errado');
  assert.match(errado.data.error, /Código de configuração errado/);

  // o código certo (em minúsculas, sem hífenes) dá um bilhete, num cookie HttpOnly
  const ok = await c.post('/api/configurar/codigo', { codigo: codigo.toLowerCase().replace(/-/g, '') });
  assert.equal(ok.status, 200);
  const cookie = ok.headers.getSetCookie().find((x) => x.startsWith('markton_configurar='));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.equal((await c.get('/api/configurar/estado')).data.passo, 'conta');

  // recusado: um segundo uso do mesmo código (noutro browser)
  const outro = client(srv.url);
  const segundo = await outro.post('/api/configurar/codigo', { codigo });
  assert.equal(segundo.status, 401);
  assert.equal(segundo.data.motivo, 'usado');
  assert.equal((await outro.post('/api/configurar/conta', { user: 'intruso', pass: 'outra-password-longa' })).status, 401);

  // as regras da password: 12 caracteres ou mais
  const curta = await c.post('/api/configurar/conta', { user: 'dono', pass: 'curta' });
  assert.equal(curta.status, 400);
  assert.match(curta.data.error, /pelo menos 12 caracteres/);
  assert.equal((await c.post('/api/configurar/conta', { user: '', pass: 'uma-password-bem-longa' })).status, 400);

  const conta = await c.post('/api/configurar/conta', { user: 'dono', pass: 'uma-password-bem-longa' });
  assert.equal(conta.status, 201);
  assert.equal(conta.data.user, 'dono');
  assert.equal(conta.data.boasVindas, 'Bem-vindo', 'a nota de boas-vindas na língua de quem configurou');
  assert.ok(fs.existsSync(path.join(dataDir, 'Bem-vindo.md')));
  // já com a sessão iniciada
  const sessao = await c.get('/api/session');
  assert.equal(sessao.status, 200);
  assert.equal(sessao.data.user, 'dono');
  assert.equal(sessao.data.auth, true);
  // guardada como a password mudada na app: hash scrypt em .markton-password.json, com o utilizador
  const rec = JSON.parse(fs.readFileSync(path.join(dataDir, '.markton-password.json'), 'utf8'));
  assert.equal(rec.user, 'dono');
  assert.equal(typeof rec.hash, 'string');
  assert.doesNotMatch(JSON.stringify(rec), /uma-password-bem-longa/);
  // a segurança das Definições (2FA, passkeys) já responde, com a sessão
  assert.equal((await c.get('/api/seguranca')).status, 200);

  async function semAssistente(base, comSessao, label) {
    const x = client(base);
    for (const p of ['/configurar', '/configurar.html', '/js/configurar.js', '/api/configurar/estado']) assert.equal((await x.get(p)).status, 404, `${label}: GET ${p}`);
    for (const p of ['/api/configurar/codigo', '/api/configurar/conta']) assert.equal((await x.post(p, { codigo, user: 'x', pass: 'y'.repeat(20) })).status, 404, `${label}: POST ${p}`);
    // com sessão também
    for (const p of ['/configurar', '/api/configurar/estado']) assert.equal((await comSessao.get(p)).status, 404, `${label}: com sessão ${p}`);
    // e a app pede o login
    assert.equal((await x.get('/')).headers.get('location'), '/login', label);
  }
  await semAssistente(srv.url, c, 'logo depois');

  // depois de reiniciar: a conta é a do ficheiro, e o assistente continua a não existir (nem há código nos registos)
  await srv.stop({ keepData: true });
  srv = await startSetup({ dataDir });
  assert.equal(codigosNoLog(srv), 0);
  const d = client(srv.url);
  await d.login('dono', 'uma-password-bem-longa');
  await semAssistente(srv.url, d, 'depois de reiniciar');
  assert.equal((await d.post('/api/login', { user: 'dono', pass: 'errada-mas-longa' })).status, 401);
});

test('dois pedidos ao mesmo tempo para criar a conta: uma só conta', async (t) => {
  const srv = await startSetup();
  t.after(() => srv.stop());
  const c = client(srv.url);
  assert.equal((await c.post('/api/configurar/codigo', { codigo: await codigoDoLog(srv) })).status, 200);
  const pedidos = await Promise.all(Array.from({ length: 5 }, (_, i) => c.post('/api/configurar/conta', { user: 'dono' + i, pass: 'uma-password-bem-longa-' + i })));
  const criadas = pedidos.filter((r) => r.status === 201);
  assert.equal(criadas.length, 1, pedidos.map((r) => r.status).join(','));
  // (os outros: o bilhete já foi gasto, a conta já está a ser criada, ou o assistente já não existe)
  for (const r of pedidos) if (r.status !== 201) assert.ok([401, 404, 409].includes(r.status), String(r.status));
  const i = Number(criadas[0].data.user.slice(4));
  const rec = JSON.parse(fs.readFileSync(path.join(srv.dataDir, '.markton-password.json'), 'utf8'));
  assert.equal(rec.user, 'dono' + i);
  // só a conta que ficou entra
  await client(srv.url).login('dono' + i, 'uma-password-bem-longa-' + i);
  for (let k = 0; k < 5; k++) {
    if (k === i) continue;
    assert.equal((await client(srv.url).post('/api/login', { user: 'dono' + k, pass: 'uma-password-bem-longa-' + k })).status, 401);
  }
});

test('o limite por rede: à 5.ª tentativa errada, nem o código certo passa dessa rede', async (t) => {
  const srv = await startSetup();
  t.after(() => srv.stop());
  const codigo = await codigoDoLog(srv);
  const c = client(srv.url);
  for (let i = 0; i < 5; i++) assert.equal((await c.post('/api/configurar/codigo', { codigo: 'ABCD-EFGH-JKLM' })).status, 401);
  const certo = await c.post('/api/configurar/codigo', { codigo });
  assert.equal(certo.status, 429);
});

test('o limite global: esgotadas as tentativas (de redes diferentes), nenhum código passa, nem o que era o certo; sai um novo nos registos', async (t) => {
  const srv = await startSetup({ env: { TRUST_PROXY: 'true' } });
  t.after(() => srv.stop());
  const antigo = await codigoDoLog(srv);
  const c = client(srv.url);
  const de = (n) => ({ headers: { 'X-Forwarded-For': `203.0.113.${n}` } });
  for (let i = 1; i <= 9; i++) assert.equal((await c.post('/api/configurar/codigo', { codigo: 'ABCD-EFGH-JKLM' }, de(i))).data.motivo, 'errado');
  const ultima = await c.post('/api/configurar/codigo', { codigo: 'ABCD-EFGH-JKLM' }, de(10));
  assert.equal(ultima.status, 401);
  assert.equal(ultima.data.motivo, 'esgotado');
  assert.match(ultima.data.error, /Há um novo nos registos/);
  const novo = await codigoDoLog(srv, { antes: 1 });
  assert.notEqual(novo, antigo);
  assert.match(srv.output(), /Too many wrong codes/);
  // o código que era o certo deixou de valer
  assert.equal((await c.post('/api/configurar/codigo', { codigo: antigo }, de(11))).status, 401);
  assert.equal((await c.post('/api/configurar/codigo', { codigo: novo }, de(12))).status, 200);
});

test('com AUTH_USER e AUTH_PASS definidos: não há assistente (nem código nos registos)', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  assert.equal(codigosNoLog(srv), 0);
  assert.doesNotMatch(srv.output(), /there is no account yet/);
  const c = client(srv.url);
  for (const p of ['/configurar', '/configurar.html', '/js/configurar.js', '/api/configurar/estado']) assert.equal((await c.get(p)).status, 404, p);
  assert.equal((await c.post('/api/configurar/codigo', { codigo: 'ABCD-EFGH-JKLM' })).status, 404);
  assert.equal((await c.post('/api/configurar/conta', { user: 'x', pass: 'y'.repeat(20) })).status, 404);
  assert.equal((await c.get('/')).headers.get('location'), '/login');
  await c.login();
  assert.equal((await c.get('/api/session')).data.user, USER);
  assert.equal((await c.get('/configurar')).status, 404);
});

test('ALLOW_NO_AUTH=true sem conta: continua sem autenticação, sem assistente', async (t) => {
  const srv = await startSetup({ env: { ALLOW_NO_AUTH: 'true' } });
  t.after(() => srv.stop());
  assert.equal(codigosNoLog(srv), 0);
  assert.equal((await client(srv.url).get('/api/session')).data.auth, false);
  assert.equal((await client(srv.url).get('/configurar')).status, 404);
});

test('uma instalação com as variáveis que as tira do ambiente: a conta passa a ser a do ficheiro (com a password mudada na app)', async (t) => {
  const dataDir = tmpDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  let srv = await startServer({ dataDir });
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const nova = 'a-password-mudada-na-app';
  assert.equal((await c.post('/api/seguranca/password', { atual: PASS, nova })).status, 200);
  await srv.stop({ keepData: true });

  srv = await startSetup({ dataDir });
  assert.equal(codigosNoLog(srv), 0, 'há conta: nada de assistente');
  await client(srv.url).login(USER, nova);
  await srv.stop({ keepData: true });

  // com as variáveis de volta, iguais, continua a valer a password da app; com outro AUTH_PASS, vale o do ambiente
  // (é assim que se repõe uma password esquecida)
  srv = await startServer({ dataDir });
  await client(srv.url).login(USER, nova);
  await srv.stop({ keepData: true });
  srv = await startServer({ dataDir, env: { AUTH_PASS: 'outra-password-do-ambiente' } });
  await client(srv.url).login(USER, 'outra-password-do-ambiente');
});

test('um .markton-password.json antigo, sem o utilizador, e sem as variáveis: o servidor não arranca (nem abre o assistente)', async (t) => {
  const dataDir = tmpDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dataDir, '.markton-password.json'), JSON.stringify({ salt: 'c2FsdA', hash: 'aGFzaA', p: 5, env: 'x', envSalt: 'y', changed: 1 }));
  await assert.rejects(startSetup({ dataDir }), /não tem uma conta que se possa usar sem AUTH_USER e AUTH_PASS/);
  // estragado também não
  fs.writeFileSync(path.join(dataDir, '.markton-password.json'), '{ isto não é json');
  await assert.rejects(startSetup({ dataDir }), /não tem uma conta que se possa usar/);
});

test('o antigo .folha-password.json conta como conta (passa a .markton-password.json antes de se decidir)', async (t) => {
  const dataDir = tmpDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  // uma conta criada no assistente, com o nome do tempo da Folha
  let srv = await startSetup({ dataDir });
  const c = client(srv.url);
  assert.equal((await c.post('/api/configurar/codigo', { codigo: await codigoDoLog(srv) })).status, 200);
  assert.equal((await c.post('/api/configurar/conta', { user: 'dono', pass: 'uma-password-bem-longa' })).status, 201);
  await srv.stop({ keepData: true });
  fs.renameSync(path.join(dataDir, '.markton-password.json'), path.join(dataDir, '.folha-password.json'));
  srv = await startSetup({ dataDir });
  t.after(() => srv.stop());
  assert.equal(codigosNoLog(srv), 0);
  await client(srv.url).login('dono', 'uma-password-bem-longa');
});

test('Coolify: SERVICE_PASSWORD_MARKTON só vale com AUTH_USER e sem AUTH_PASS (as instalações de antes do assistente continuam a entrar)', async (t) => {
  const antiga = await startServer({ env: { AUTH_PASS: '', SERVICE_PASSWORD_MARKTON: 'a-password-gerada-pelo-coolify' } });
  t.after(() => antiga.stop());
  assert.equal(codigosNoLog(antiga), 0);
  await client(antiga.url).login(USER, 'a-password-gerada-pelo-coolify');

  // numa instalação nova (sem AUTH_USER), a password gerada não conta: abre-se o assistente
  const nova = await startSetup({ env: { SERVICE_PASSWORD_MARKTON: 'a-password-gerada-pelo-coolify' } });
  t.after(() => nova.stop());
  await codigoDoLog(nova);
  assert.equal((await client(nova.url).get('/api/docs')).status, 503);
});
