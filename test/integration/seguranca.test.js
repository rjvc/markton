'use strict';
// Controlo de acesso, tokens e limites: o que tem de falhar, falha.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, client, USER, PASS } = require('../helpers/server');
const { createAuthenticator } = require('../helpers/authenticator');
const totp = require('../../lib/totp');

const rmData = (dir) => fs.rmSync(dir, { recursive: true, force: true });

// Assina um token como o servidor (com a chave real do diretório de dados), para testar o que é validado além da assinatura
function signer(dataDir) {
  const secret = Buffer.from(fs.readFileSync(path.join(dataDir, '.markton-secret'), 'utf8').trim(), 'base64url');
  return (payload) => {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return body + '.' + crypto.createHmac('sha256', secret).update(body).digest('base64url');
  };
}
const payloadOf = (token) => JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));

test('sem sessão, nenhuma rota de dados responde', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  const routes = [
    ['GET', '/api/docs'], ['POST', '/api/docs'], ['GET', '/api/docs/Bem-vindo'], ['PUT', '/api/docs/Bem-vindo'], ['DELETE', '/api/docs/Bem-vindo'],
    ['POST', '/api/docs/Bem-vindo/rename'], ['POST', '/api/docs/Bem-vindo/favorito'], ['GET', '/api/docs/Bem-vindo/historico'],
    ['GET', '/api/docs/Bem-vindo/historico/1'], ['GET', '/api/docs/Bem-vindo/referencias'], ['GET', '/api/docs/Bem-vindo/mencoes'],
    ['POST', '/api/docs/Bem-vindo/mencoes'], ['GET', '/api/docs/Bem-vindo/partilhas'], ['POST', '/api/docs/Bem-vindo/partilhas'],
    ['GET', '/api/partilhas'], ['DELETE', '/api/partilhas/abc'], ['GET', '/api/config'], ['PUT', '/api/config'],
    ['POST', '/api/pastas'], ['DELETE', '/api/pastas/X'], ['POST', '/api/pastas/X/rename'],
    ['GET', '/api/lixo'], ['DELETE', '/api/lixo?tudo=1'], ['POST', '/api/lixo/restaurar'], ['DELETE', '/api/lixo/x.md'],
    ['GET', '/api/media/limpar'], ['POST', '/api/media/limpar'], ['POST', '/api/media'],
    ['GET', '/api/backup'], ['GET', '/api/backup/git'], ['POST', '/api/backup/git'],
    ['POST', '/api/substituir'], ['GET', '/api/estatisticas'], ['GET', '/api/pesquisa?q=a'], ['GET', '/api/session'],
    ['GET', '/api/seguranca'], ['POST', '/api/seguranca/password'], ['POST', '/api/seguranca/totp/iniciar'], ['POST', '/api/seguranca/totp/ativar'],
    ['POST', '/api/seguranca/totp/desativar'], ['POST', '/api/seguranca/recuperacao'], ['POST', '/api/seguranca/passkeys/opcoes'],
    ['POST', '/api/seguranca/passkeys'], ['POST', '/api/seguranca/passkeys/x/remover'], ['POST', '/api/seguranca/dispositivos/esquecer'],
    ['POST', '/api/seguranca/sessoes/terminar'], ['GET', '/api/seguranca/tokens'], ['POST', '/api/seguranca/tokens'],
    ['POST', '/api/seguranca/tokens/x/revogar'], ['GET', '/api/rota-que-nao-existe']
  ];
  // API e MCP dos agentes: só com token de API (o cookie da sessão nunca conta, venha de onde vier)
  const agentRoutes = [
    ['GET', '/api/v1'], ['GET', '/api/v1/notes'], ['POST', '/api/v1/notes'], ['GET', '/api/v1/notes/Bem-vindo'],
    ['PUT', '/api/v1/notes/Bem-vindo'], ['DELETE', '/api/v1/notes/Bem-vindo'], ['POST', '/api/v1/notes/Bem-vindo/append'],
    ['GET', '/api/v1/notes/Bem-vindo/backlinks'], ['GET', '/api/v1/search?q=a'], ['GET', '/api/v1/tags'], ['GET', '/api/v1/daily'],
    ['POST', '/api/v1/daily'], ['POST', '/mcp'], ['GET', '/mcp']
  ];
  for (const [method, p] of agentRoutes) {
    const r = await c.request(method, p, method === 'GET' || method === 'DELETE' ? {} : { json: {} });
    assert.equal(r.status, 401, `${method} ${p}`);
  }
  for (const [method, p] of routes) {
    const r = await c.request(method, p, method === 'GET' || method === 'DELETE' ? {} : { json: {} });
    assert.equal(r.status, 401, `${method} ${p}`);
  }
  // ficheiros da app, imagens e PDF: só com sessão
  for (const p of ['/', '/index.html', '/app.js', '/js/editor.js', '/js/livepreview.js', '/media/' + 'a'.repeat(32) + '.png']) {
    assert.equal((await c.get(p)).status, 302, p);
  }
  // com sessão, mas vindo de outra origem: nada que altere dados é aceite
  const s = client(srv.url);
  await s.login();
  for (const [method, p] of routes.filter(([m]) => m !== 'GET')) {
    const r = await s.request(method, p, { ...(method === 'DELETE' ? {} : { json: {} }), headers: { Origin: 'https://outro.example' } });
    assert.equal(r.status, 403, `${method} ${p} de outra origem`);
  }
  assert.equal((await s.get('/api/docs')).status, 200);
  for (const [method, p] of agentRoutes) {
    const r = await s.request(method, p, method === 'GET' || method === 'DELETE' ? {} : { json: {} });
    assert.equal(r.status, 401, `${method} ${p} com sessão`);
  }
  assert.equal((await s.get('/api/docs/Bem-vindo')).status, 200, 'a nota continua lá');
});

test('tokens: só valem sessões assinadas, registadas, dentro da validade e do tipo certo', async (t) => {
  const srv = await startServer({ env: { REMEMBER_DAYS: '30' } });
  t.after(() => srv.stop());
  const sign = signer(srv.dataDir);
  const c = client(srv.url);
  const login = await c.post('/api/login', { user: USER, pass: PASS, lembrar: true });
  assert.equal(login.status, 200);
  const real = payloadOf(c.jar.get('markton_sessao'));
  const device = c.jar.get('markton_dispositivo');
  assert.ok(device, 'cookie do dispositivo lembrado');
  const tryCookie = async (value, name = 'markton_sessao') => {
    const x = client(srv.url);
    x.jar.set(name, value);
    return (await x.get('/api/docs')).status;
  };
  const now = Date.now();
  assert.equal(await tryCookie(sign(real)), 200, 'o token verdadeiro, assinado de novo, vale');
  assert.equal(await tryCookie(sign({ ...real, jti: crypto.randomBytes(16).toString('base64url') })), 401, 'sessão que o servidor não registou');
  assert.equal(await tryCookie(sign({ ...real, exp: now - 1000 })), 401, 'fora da validade');
  assert.equal(await tryCookie(sign({ ...real, exp: 'nunca' })), 401, 'validade que não é um número');
  assert.equal(await tryCookie(sign({ ...real, u: 'outro' })), 401, 'outro utilizador');
  assert.equal(await tryCookie(sign({ ...real, pv: 'x'.repeat(16) })), 401, 'de outra password');
  assert.equal(await tryCookie(sign({ ...real, t: 'dev' })), 401, 'tipo que não é de sessão');
  assert.equal(await tryCookie(device), 401, 'o cookie do dispositivo não serve de sessão');
  assert.equal(await tryCookie(c.jar.get('markton_sessao') + 'x'), 401, 'assinatura estragada');
  assert.equal(await tryCookie(c.jar.get('markton_sessao').split('.')[0] + '.'), 401, 'sem assinatura');
  assert.equal(await tryCookie('a.b.c'), 401);
  assert.equal(await tryCookie(sign(null)), 401);
  assert.equal(await tryCookie('x'.repeat(5000)), 401);
  // o bilhete do segundo fator não é uma sessão
  const ticket = sign({ t: 'mfa', u: USER, pv: real.pv, n: 'abc', exp: now + 60000, r: false });
  assert.equal(await tryCookie(ticket), 401);
  // o cookie do dispositivo sozinho não dá acesso a nada (só deixa pedir a passkey)
  const onlyDevice = client(srv.url);
  onlyDevice.jar.set('markton_dispositivo', device);
  assert.equal((await onlyDevice.get('/api/docs')).status, 401);
  assert.equal((await onlyDevice.get('/api/seguranca')).status, 401);
  // sessão terminada: o mesmo token deixa de valer, mesmo com a assinatura certa
  const cookie = c.jar.get('markton_sessao');
  await c.post('/api/logout', {});
  assert.equal(await tryCookie(cookie), 401);
  assert.equal(await tryCookie(sign(real)), 401);
});

test('pedidos com corpo só são aceites como JSON declarado', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const body = JSON.stringify({ path: 'Sem tipo', content: 'x' });
  assert.equal((await c.request('POST', '/api/docs', { body: new Blob([body]) })).status, 415, 'sem Content-Type');
  assert.equal((await c.request('POST', '/api/docs', { body, headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await c.request('POST', '/api/docs', { body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status, 415);
  assert.equal((await c.request('POST', '/api/docs', { body, headers: { 'Content-Type': 'application/json; charset=utf-8' } })).status, 201);
  assert.equal((await c.request('POST', '/api/login', { body: new Blob([JSON.stringify({ user: USER, pass: PASS })]) })).status, 415);
  // sem corpo continua a funcionar (ex.: terminar sessão)
  assert.equal((await c.request('POST', '/api/logout', {})).status, 200);
});

test('limite por rede em IPv6: os endereços do mesmo /64 contam juntos', async (t) => {
  const srv = await startServer({ env: { TRUST_PROXY: 'true' } }); // os testes fazem de proxy (X-Forwarded-For)
  t.after(() => srv.stop());
  const fail = (ip) => client(srv.url).post('/api/login', { user: USER, pass: 'errada' }, { headers: { 'X-Forwarded-For': ip } });
  const codes = [];
  for (let i = 1; i <= 7; i++) codes.push((await fail('2001:db8:1:2::' + i.toString(16))).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429, 429]);
  assert.equal((await client(srv.url).post('/api/login', { user: USER, pass: PASS }, { headers: { 'X-Forwarded-For': '2001:db8:1:2:ffff::1' } })).status, 429);
  assert.equal((await client(srv.url).post('/api/login', { user: USER, pass: PASS }, { headers: { 'X-Forwarded-For': '2001:db8:1:3::1' } })).status, 200, 'outro /64 não é afetado');
});

test('limite global: falhas de muitas redes fecham o login a desconhecidos, não a quem já é conhecido', async (t) => {
  const srv = await startServer({ env: { TRUST_PROXY: 'true' } }); // os testes fazem de proxy (X-Forwarded-For)
  t.after(() => srv.stop());
  const hdr = (ip) => ({ headers: { 'X-Forwarded-For': ip } });
  // o dono: uma sessão aberta numa rede e um dispositivo lembrado
  const dono = client(srv.url);
  assert.equal((await dono.post('/api/login', { user: USER, pass: PASS, lembrar: true }, hdr('198.51.100.7'))).status, 200);
  const device = dono.jar.get('markton_dispositivo');
  // 50 falhas, cada uma de uma rede diferente
  const res = await Promise.all(Array.from({ length: 50 }, (_, i) => client(srv.url).post('/api/login', { user: USER, pass: 'errada' + i }, hdr(`10.${i}.0.1`))));
  assert.ok(res.every((r) => r.status === 401));
  const novo = await client(srv.url).post('/api/login', { user: USER, pass: PASS }, hdr('192.0.2.99'));
  assert.equal(novo.status, 429, 'uma rede desconhecida fica de fora, mesmo com a password certa');
  assert.ok(novo.headers.get('retry-after'));
  assert.equal((await client(srv.url).post('/api/login', { user: USER, pass: PASS }, hdr('198.51.100.7'))).status, 200, 'a rede onde há sessão entra');
  const lembrado = client(srv.url);
  lembrado.jar.set('markton_dispositivo', device);
  assert.equal((await lembrado.post('/api/login', { user: USER, pass: PASS }, hdr('203.0.113.200'))).status, 200, 'o dispositivo lembrado entra de qualquer rede');
  // a sessão aberta continua a funcionar
  assert.equal((await dono.get('/api/docs')).status, 200);
});

test('segundo fator: códigos errados fecham o passo dos códigos para a conta inteira; a passkey continua a servir', async (t) => {
  const srv = await startServer({ env: { TRUST_PROXY: 'true' } }); // os testes fazem de proxy (X-Forwarded-For)
  t.after(() => srv.stop());
  const hdr = (ip) => ({ headers: { 'X-Forwarded-For': ip } });
  const rp = { rpId: '127.0.0.1', origin: srv.url };
  const c = client(srv.url);
  await c.login();
  const st = await c.post('/api/seguranca/totp/iniciar', { pass: PASS });
  const secret = st.data.secret;
  assert.equal((await c.post('/api/seguranca/totp/ativar', { code: totp.totp(secret, Date.now() - 30000) })).status, 200);
  const auth = createAuthenticator();
  const opts = await c.post('/api/seguranca/passkeys/opcoes', { pass: PASS });
  assert.equal((await c.post('/api/seguranca/passkeys', { credential: auth.create({ challenge: opts.data.challenge, ...rp }), name: 'Teste' })).status, 201);

  // quem sabe a password tenta adivinhar o código, de redes sempre diferentes
  const ticket = async (ip) => (await client(srv.url).post('/api/login', { user: USER, pass: PASS }, hdr(ip))).data.ticket;
  const t1 = await ticket('10.1.0.1');
  const t2 = await ticket('10.1.0.2');
  const guesses = await Promise.all(Array.from({ length: 10 }, (_, i) => client(srv.url).post('/api/login/codigo', { ticket: i < 5 ? t1 : t2, code: '000000' }, hdr(`10.2.${i}.1`))));
  assert.ok(guesses.every((r) => r.status === 401));
  // a partir daqui nem o código certo entra, venha de onde vier
  const t3 = await ticket('10.1.0.3');
  const certo = await client(srv.url).post('/api/login/codigo', { ticket: t3, code: totp.totp(secret) }, hdr('10.3.0.1'));
  assert.equal(certo.status, 429);
  assert.ok(Number(certo.headers.get('retry-after')) > 60);
  // a passkey não se adivinha: continua a servir
  const p = client(srv.url);
  const t4 = (await p.post('/api/login', { user: USER, pass: PASS }, hdr('10.1.0.4'))).data.ticket;
  const o = await p.post('/api/login/passkey/opcoes', { ticket: t4 }, hdr('10.1.0.4'));
  const ok = await p.post('/api/login/passkey', { ticket: t4, credential: auth.get({ challenge: o.data.challenge, ...rp }) }, hdr('10.1.0.4'));
  assert.equal(ok.status, 200);
  assert.equal((await p.get('/api/docs')).status, 200);
  assert.match(srv.output(), /demasiados códigos errados/);
});

test('contador da passkey: um valor que volta atrás (ou a zero) é recusado', async () => {
  const w = require('../../lib/webauthn');
  const rp = { rpId: 'notes.example', origin: 'https://notes.example' };
  const a = createAuthenticator();
  const ch = w.newChallenge();
  const reg = w.verifyRegistration(a.create({ challenge: ch, ...rp }), { challenge: ch, ...rp });
  const stored = (signCount) => ({ publicKey: reg.publicKey, alg: -7, signCount });
  // guardado 5, recebido 0: recusado
  assert.throws(() => w.verifyAssertion(a.get({ challenge: ch, ...rp, sameCounter: true }), stored(5), { challenge: ch, ...rp }), (e) => e.chave === 'erro.webauthn.contador');
  // passkey sincronizada (sempre 0): aceite
  assert.equal(w.verifyAssertion(a.get({ challenge: ch, ...rp, sameCounter: true }), stored(0), { challenge: ch, ...rp }).signCount, 0);
  // contador a subir: aceite
  assert.equal(w.verifyAssertion(a.get({ challenge: ch, ...rp }), stored(0), { challenge: ch, ...rp }).signCount, 1);
  assert.throws(() => w.verifyAssertion(a.get({ challenge: ch, ...rp, sameCounter: true }), stored(1), { challenge: ch, ...rp }), (e) => e.chave === 'erro.webauthn.contador');
});

test('password mudada na app: mudar a chave das sessões não repõe a do ambiente', async (t) => {
  const srv = await startServer();
  const NOVA = 'uma-password-nova-bem-comprida';
  const c = client(srv.url);
  await c.login();
  assert.equal((await c.post('/api/seguranca/password', { atual: PASS, nova: NOVA })).status, 200);
  const file = path.join(srv.dataDir, '.markton-password.json');
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(rec.p, 5, 'custo do scrypt guardado com o hash');
  assert.equal(typeof rec.envSalt, 'string');
  await srv.stop({ keepData: true });
  const b = await startServer({ dataDir: srv.dataDir, env: { SESSION_SECRET: 'outra-chave-das-sessoes-com-mais-de-32-caracteres' } });
  t.after(async () => { await b.stop({ keepData: true }); rmData(srv.dataDir); });
  assert.ok(fs.existsSync(file), 'o ficheiro da password continua lá');
  assert.equal((await client(b.url).post('/api/login', { user: USER, pass: PASS })).status, 401, 'a do ambiente não volta a valer');
  await client(b.url).login(USER, NOVA);
  // as sessões antigas deixam de valer (a chave mudou)
  const old = client(b.url);
  for (const [k, v] of c.jar) old.jar.set(k, v);
  assert.equal((await old.get('/api/docs')).status, 401);
});

test('password mudada numa versão anterior (marca antiga): continua a valer e passa para a marca nova', async (t) => {
  const first = await startServer();
  const dir = first.dataDir;
  await first.stop({ keepData: true });
  // ficheiro como a versão anterior o escrevia: scrypt com p=1 e marca HMAC com a chave das sessões
  const secret = Buffer.from(fs.readFileSync(path.join(dir, '.markton-secret'), 'utf8').trim(), 'base64url');
  const NOVA = 'password-de-uma-versao-antiga';
  const salt = crypto.randomBytes(16).toString('base64url');
  const hash = crypto.scryptSync(NOVA, Buffer.from(salt, 'base64url'), 32, { N: 16384, r: 8, p: 1 }).toString('base64url');
  const env = crypto.createHmac('sha256', secret).update('env\0' + PASS).digest('base64url').slice(0, 22);
  const file = path.join(dir, '.markton-password.json');
  fs.writeFileSync(file, JSON.stringify({ salt, hash, env, changed: 1 }));
  const a = await startServer({ dataDir: dir });
  await client(a.url).login(USER, NOVA);
  assert.equal((await client(a.url).post('/api/login', { user: USER, pass: PASS }, { headers: { 'X-Forwarded-For': '10.0.0.9' } })).status, 401);
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(typeof rec.envSalt, 'string', 'convertido ao arrancar');
  assert.equal(rec.hash, hash, 'o hash da password não muda');
  await a.stop({ keepData: true });
  // depois de convertido, já não depende da chave das sessões
  const b = await startServer({ dataDir: dir, env: { SESSION_SECRET: 'outra-chave-das-sessoes-com-mais-de-32-caracteres' } });
  t.after(async () => { await b.stop({ keepData: true }); rmData(dir); });
  await client(b.url).login(USER, NOVA);
});

test('PUBLIC_URL: a origem aceite e a das passkeys ficam fixas, venha o pedido como vier', async (t) => {
  const srv = await startServer({ env: { PUBLIC_URL: 'https://notes.example.com' } });
  t.after(() => srv.stop());
  const ok = client(srv.url, { origin: 'https://notes.example.com' });
  const r = await ok.post('/api/login', { user: USER, pass: PASS });
  assert.equal(r.status, 200);
  assert.match(r.headers.getSetCookie()[0], /^__Host-markton_sessao=.*Secure/, 'cookie seguro, mesmo sem o proxy o dizer');
  // a origem que o pedido diz ter (Host / X-Forwarded-Host) deixa de contar
  assert.equal((await client(srv.url).post('/api/login', { user: USER, pass: PASS })).status, 403);
  const forjado = client(srv.url, { origin: 'https://evil.example' });
  assert.equal((await forjado.post('/api/login', { user: USER, pass: PASS }, { headers: { 'X-Forwarded-Host': 'evil.example' } })).status, 403);
  const opts = await ok.post('/api/seguranca/passkeys/opcoes', { pass: PASS }, { headers: { 'X-Forwarded-Host': 'evil.example', Origin: 'https://notes.example.com' } });
  assert.equal(opts.status, 200);
  assert.equal(opts.data.rp.id, 'notes.example.com');
  // passkey criada para a origem fixa: aceite; para a origem do pedido: recusada
  const a = createAuthenticator();
  const bad = await ok.post('/api/seguranca/passkeys', { credential: a.create({ challenge: opts.data.challenge, rpId: '127.0.0.1', origin: srv.url }) });
  assert.equal(bad.status, 400);
  const opts2 = await ok.post('/api/seguranca/passkeys/opcoes', { pass: PASS });
  const good = await ok.post('/api/seguranca/passkeys', { credential: a.create({ challenge: opts2.data.challenge, rpId: 'notes.example.com', origin: 'https://notes.example.com' }) });
  assert.equal(good.status, 201);
});

test('ficheiros da app: o caminho é normalizado antes de decidir o acesso; CSP sem eval', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const anon = client(srv.url);
  // tentativas de chegar à app sem sessão a partir de uma pasta pública
  for (const p of ['/vendor/..%2fapp.js', '/vendor/..%2Findex.html', '/vendor/%2e%2e%2fapp.js', '/icons/..%2fjs/editor.js', '/vendor/..%5capp.js', '/vendor//..%2f..%2fserver.js', '/vendor/..%2f..%2fserver.js']) {
    const r = await anon.request('GET', p, { raw: true });
    const body = await r.text();
    assert.ok([302, 400, 403, 404].includes(r.status), `${p} -> ${r.status}`);
    assert.ok(!/MarktonEditor|createStore|<title>Folha/.test(body), `${p} não devolve ficheiros da app`);
  }
  // o que é público continua público, e a app continua a abrir com sessão
  assert.equal((await anon.get('/vendor/purify.min.js')).status, 200);
  assert.equal((await anon.get('/icons/icon-192.png')).status, 200);
  const c = client(srv.url);
  await c.login();
  const app = await c.request('GET', '/app.js', { raw: true });
  assert.equal(app.status, 200);
  const csp = app.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.ok(!csp.includes('unsafe-eval'));
  // com sessão, sair de public/ continua a não ser possível (o caminho fica dentro de public/ e não existe)
  const fora = await c.request('GET', '/vendor/..%2f..%2fserver.js', { raw: true });
  assert.equal(fora.status, 404);
  assert.ok(!/createStore/.test(await fora.text()));
});

test('substituir com uma expressão catastrófica: o servidor continua a responder e nada é alterado', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  await c.post('/api/docs', { path: 'Armadilha', content: 'a'.repeat(40) + '!' });
  await c.post('/api/docs', { path: 'Normal', content: 'aaa bbb' });
  const t0 = Date.now();
  const slow = c.post('/api/substituir', { espaco: '', procurar: '(a+)+$', substituir: 'X', regex: true, aplicar: true, docs: ['Armadilha', 'Normal'] });
  // enquanto a expressão corre (até ao prazo de 2 s), os outros pedidos são atendidos logo
  const waits = [];
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const h0 = Date.now();
    assert.equal((await client(srv.url).get('/healthz')).status, 200);
    waits.push(Date.now() - h0);
  }
  assert.ok(Math.max(...waits) < 700, `pedidos atendidos durante a substituição: ${waits.join(', ')} ms`);
  const r = await slow;
  assert.equal(r.status, 400);
  assert.match(r.data.error, /demora demasiado/);
  assert.ok(Date.now() - t0 >= 1500, 'a expressão esteve mesmo a correr até ao prazo');
  assert.equal((await c.get('/api/docs/Armadilha')).data.content, 'a'.repeat(40) + '!');
  assert.equal((await c.get('/api/docs/Normal')).data.content, 'aaa bbb');
  // e uma expressão normal continua a funcionar a seguir
  const ok = await c.post('/api/substituir', { espaco: '', procurar: 'b+', substituir: 'c', regex: true, aplicar: true, docs: ['Normal'] });
  assert.equal(ok.status, 200);
  assert.equal((await c.get('/api/docs/Normal')).data.content, 'aaa c');
});

test('imagens de outros sites: a opção vale em todos os dispositivos, muda a CSP e a página pública', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const cspOf = async () => (await c.request('GET', '/', { raw: true })).headers.get('content-security-policy');
  assert.equal((await c.get('/api/config')).data.imagens, 'pedir', 'por omissão, pede antes de carregar');
  assert.match(await cspOf(), /img-src 'self' data: blob: https:;/);
  await c.post('/api/docs', { path: 'Com imagem', content: '![x](https://imagens.exemplo.test/a.png)\n' });
  const share = await c.post('/api/docs/' + encodeURIComponent('Com imagem') + '/partilhas', { dias: 1 });
  const pub = () => client(srv.url).get('/api/publico/' + share.data.id);
  assert.equal((await pub()).data.imagens, 'pedir', 'na página pública pede-se sempre');

  assert.equal((await c.put('/api/config', { imagens: 'talvez' })).status, 400);
  assert.equal((await c.put('/api/config', { imagens: 'pedir' })).data.imagens, 'pedir');
  assert.match(await cspOf(), /img-src 'self' data: blob: https:;/);
  assert.equal((await pub()).data.imagens, 'pedir');

  assert.equal((await c.put('/api/config', { imagens: 'nunca' })).data.imagens, 'nunca');
  assert.match(await cspOf(), /img-src 'self' data: blob:;/, 'com "nunca" o browser nem deixa pedir');
  assert.equal((await pub()).data.imagens, 'nunca');
  const page = await client(srv.url).request('GET', '/p/' + share.data.id, { raw: true });
  assert.match(page.headers.get('content-security-policy'), /img-src 'self' data: blob:;/);
});
