'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, USER, PASS } = require('../helpers/server');
const { createAuthenticator } = require('../helpers/authenticator');
const totp = require('../../lib/totp');

test('autenticação, sessões e segundo fator', async (t) => {
  const srv = await startServer({ env: { TRUST_PROXY: 'true' } }); // (um dos passos faz de proxy com X-Forwarded-Proto)
  t.after(() => srv.stop());
  const origin = srv.url;
  const rp = { rpId: '127.0.0.1', origin };

  await t.test('sem sessão: página redireciona para o login e a API dá 401', async () => {
    const c = client(srv.url);
    const r = await c.get('/');
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/login');
    assert.equal((await c.get('/api/docs')).status, 401);
    assert.equal((await c.get('/app.js')).status, 302);
    assert.equal((await c.get('/login')).status, 200);
    for (const p of ['/favicon.ico', '/icon.svg', '/manifest.webmanifest', '/sw.js', '/vendor/codemirror.min.js']) assert.equal((await c.get(p)).status, 200, p);
  });

  await t.test('ícones da app instalada: os do manifesto e os das páginas existem, sem sessão, com o tamanho declarado', async () => {
    const c = client(srv.url);
    const manifest = (await c.get('/manifest.webmanifest')).data;
    const icons = [...manifest.icons, ...manifest.shortcuts.flatMap((s) => s.icons), ...manifest.file_handlers.flatMap((f) => f.icons)];
    assert.ok(manifest.icons.some((i) => i.sizes === '192x192' && i.purpose === 'any'));
    assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any'));
    assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
    for (const icon of icons) {
      const res = await c.get(icon.src, { raw: true });
      assert.equal(res.status, 200, icon.src);
      assert.equal(res.headers.get('content-type'), icon.type, icon.src);
      const buf = Buffer.from(await res.arrayBuffer());
      if (icon.type === 'image/png') assert.equal(`${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`, icon.sizes, icon.src);
    }
    // as páginas pedem os mesmos ícones (com a mesma versão no endereço) sem precisarem de sessão
    const login = (await c.get('/login')).data;
    const linked = [...login.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(linked.length, 3);
    const version = new URL(manifest.icons[0].src, srv.url).search;
    assert.match(version, /^\?v=\d+$/);
    for (const href of linked) {
      assert.equal(new URL(href, srv.url).search, version, href);
      assert.equal((await c.get(href)).status, 200, href);
    }
  });

  await t.test('login: cookie HttpOnly/SameSite=Strict, sessão de 7 dias', async () => {
    const c = client(srv.url);
    const r = await c.post('/api/login', { user: USER, pass: PASS });
    assert.equal(r.status, 200);
    const cookie = r.headers.getSetCookie()[0];
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, /Max-Age=604800/);
    assert.equal((await c.get('/api/docs')).status, 200);
    // atrás de HTTPS: prefixo __Host-, Secure e HSTS
    const h = await client(srv.url).post('/api/login', { user: USER, pass: PASS }, { headers: { 'X-Forwarded-Proto': 'https' } });
    assert.match(h.headers.getSetCookie()[0], /^__Host-markton_sessao=.*Secure/);
    assert.match(h.headers.get('strict-transport-security'), /max-age=31536000/);
  });

  await t.test('CSRF: outra origem e Content-Type não JSON são recusados', async () => {
    const c = client(srv.url, { origin: 'https://evil.example' });
    assert.equal((await c.post('/api/login', { user: USER, pass: PASS })).status, 403);
    const d = client(srv.url);
    const r = await d.request('POST', '/api/login', { body: JSON.stringify({ user: USER, pass: PASS }), headers: { 'Content-Type': 'text/plain' } });
    assert.equal(r.status, 415);
    const s = await d.request('POST', '/api/login', { json: { user: USER, pass: PASS }, headers: { 'Sec-Fetch-Site': 'cross-site' } });
    assert.equal(s.status, 403);
  });

  await t.test('token adulterado é recusado; logout termina a sessão no servidor', async () => {
    const c = client(srv.url);
    await c.login();
    const [k, v] = [...c.jar][0];
    c.jar.set(k, v.slice(0, -2) + (v.endsWith('A') ? 'BB' : 'AA'));
    assert.equal((await c.get('/api/docs')).status, 401);
    const d = client(srv.url);
    await d.login();
    const saved = new Map(d.jar);
    await d.post('/api/logout', {});
    assert.equal((await d.get('/api/docs')).status, 401);
    d.jar.clear(); for (const [a, b] of saved) d.jar.set(a, b);
    assert.equal((await d.get('/api/docs')).status, 401, 'cookie antigo não volta a servir');
  });

  await t.test('lista de sessões e terminar outras', async () => {
    const a = client(srv.url); await a.login();
    const b = client(srv.url); await b.login();
    const s = (await a.get('/api/seguranca')).data;
    assert.ok(s.sessions.length >= 2);
    assert.equal(s.sessions.filter((x) => x.current).length, 1);
    const other = s.sessions.find((x) => !x.current);
    await a.post('/api/seguranca/sessoes/terminar', { outras: true });
    assert.equal((await b.get('/api/docs')).status, 401);
    assert.equal((await a.get('/api/docs')).status, 200);
    assert.equal((await a.post('/api/seguranca/sessoes/terminar', { id: other.id })).status, 404);
  });

  let secret;
  let recovery;
  await t.test('TOTP: configurar exige password; ativar exige código', async () => {
    const c = client(srv.url); await c.login();
    assert.equal((await c.post('/api/seguranca/totp/iniciar', { pass: 'errada' })).status, 403);
    const st = await c.post('/api/seguranca/totp/iniciar', { pass: PASS });
    secret = st.data.secret;
    assert.equal((await c.post('/api/seguranca/totp/ativar', { code: '000000' })).status, 400);
    // usa a janela seguinte, para o código de login (janela atual) continuar disponível
    const act = await c.post('/api/seguranca/totp/ativar', { code: totp.totp(secret, Date.now() - 30000) });
    assert.equal(act.status, 200);
    recovery = act.data.recovery;
    assert.equal(recovery.length, 10);
  });

  await t.test('login com TOTP: password dá bilhete, código dá sessão; código reutilizado falha', async () => {
    const c = client(srv.url);
    const r = await c.post('/api/login', { user: USER, pass: PASS });
    assert.equal(r.status, 200);
    assert.equal(r.data.mfa, true);
    assert.equal(r.headers.getSetCookie().length, 0, 'sem sessão antes do segundo fator');
    assert.equal((await c.get('/api/docs')).status, 401);
    assert.equal((await c.post('/api/login/codigo', { ticket: r.data.ticket, code: '111111' })).status, 401);
    const code = totp.totp(secret);
    const ok = await c.post('/api/login/codigo', { ticket: r.data.ticket, code });
    assert.equal(ok.status, 200);
    assert.equal((await c.get('/api/docs')).status, 200);
    // o mesmo bilhete não serve duas vezes; o mesmo código também não
    assert.equal((await client(srv.url).post('/api/login/codigo', { ticket: r.data.ticket, code })).status, 401);
    const r2 = await client(srv.url).post('/api/login', { user: USER, pass: PASS });
    assert.equal((await client(srv.url).post('/api/login/codigo', { ticket: r2.data.ticket, code })).status, 401);
  });

  await t.test('login com código de recuperação (uma vez só)', async () => {
    const c = client(srv.url);
    const r = await c.post('/api/login', { user: USER, pass: PASS });
    const ok = await c.post('/api/login/codigo', { ticket: r.data.ticket, code: recovery[0] });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.recoveryLeft, 9);
    const r2 = await client(srv.url).post('/api/login', { user: USER, pass: PASS });
    assert.equal((await client(srv.url).post('/api/login/codigo', { ticket: r2.data.ticket, code: recovery[0] })).status, 401);
  });

  await t.test('bilhete adulterado ou inventado é recusado', async () => {
    const c = client(srv.url);
    assert.equal((await c.post('/api/login/codigo', { ticket: 'abc.def', code: '123456' })).data.restart, true);
  });

  await t.test('passkey: registar exige password; login com passkey; contador e desafio verificados', async () => {
    const c = client(srv.url);
    const r = await c.post('/api/login', { user: USER, pass: PASS });
    await c.post('/api/login/codigo', { ticket: r.data.ticket, code: recovery[1] });
    const auth = createAuthenticator();
    assert.equal((await c.post('/api/seguranca/passkeys/opcoes', { pass: 'x' })).status, 403);
    const o = (await c.post('/api/seguranca/passkeys/opcoes', { pass: PASS })).data;
    assert.equal(o.rp.id, '127.0.0.1');
    assert.equal(o.authenticatorSelection.residentKey, 'required');
    const reg = await c.post('/api/seguranca/passkeys', { name: 'Teste', transports: ['internal', 'hybrid', 'lixo'], credential: auth.create({ challenge: o.challenge, ...rp }) });
    assert.equal(reg.status, 201);
    // o mesmo desafio não serve duas vezes
    assert.equal((await c.post('/api/seguranca/passkeys', { name: 'X', credential: auth.create({ challenge: o.challenge, ...rp }) })).status, 400);

    const d = client(srv.url);
    const l = await d.post('/api/login', { user: USER, pass: PASS });
    assert.equal(l.data.methods.passkey, true);
    const lo = (await d.post('/api/login/passkey/opcoes', { ticket: l.data.ticket })).data;
    assert.deepEqual(lo.allowCredentials.map((x) => x.id), [auth.id]);
    assert.deepEqual(lo.allowCredentials[0].transports, ['internal', 'hybrid']);
    const ok = await d.post('/api/login/passkey', { ticket: l.data.ticket, credential: auth.get({ challenge: lo.challenge, ...rp }) });
    assert.equal(ok.status, 200);
    assert.equal((await d.get('/api/docs')).status, 200);
    const sess = (await d.get('/api/seguranca')).data.sessions.find((x) => x.current);
    assert.equal(sess.via, 'passkey');

    // origem errada é recusada
    const e = client(srv.url);
    const l2 = await e.post('/api/login', { user: USER, pass: PASS });
    const lo2 = (await e.post('/api/login/passkey/opcoes', { ticket: l2.data.ticket })).data;
    assert.equal((await e.post('/api/login/passkey', { ticket: l2.data.ticket, credential: auth.get({ challenge: lo2.challenge, rpId: rp.rpId, origin: 'https://evil.example' }) })).status, 401);
  });

  await t.test('lembrar-me: com o dispositivo lembrado basta a passkey (com verificação do utilizador)', async () => {
    const auth = createAuthenticator();
    // regista uma passkey nova numa sessão completa
    const c = client(srv.url);
    const r0 = await c.post('/api/login', { user: USER, pass: PASS });
    await c.post('/api/login/codigo', { ticket: r0.data.ticket, code: recovery[2] });
    const o = (await c.post('/api/seguranca/passkeys/opcoes', { pass: PASS })).data;
    await c.post('/api/seguranca/passkeys', { name: 'Telemóvel', credential: auth.create({ challenge: o.challenge, ...rp }) });

    // login completo com "lembrar"
    const d = client(srv.url);
    assert.equal((await d.get('/api/login/estado')).data.device, false);
    const l = await d.post('/api/login', { user: USER, pass: PASS, lembrar: true });
    const lo = (await d.post('/api/login/passkey/opcoes', { ticket: l.data.ticket })).data;
    const ok = await d.post('/api/login/passkey', { ticket: l.data.ticket, credential: auth.get({ challenge: lo.challenge, ...rp }) });
    assert.equal(ok.data.remembered, true);
    const devCookie = ok.headers.getSetCookie().find((x) => x.startsWith('markton_dispositivo='));
    assert.match(devCookie, /HttpOnly/);
    assert.match(devCookie, /SameSite=Strict/);
    assert.match(devCookie, /Max-Age=2592000/);

    // sai: o dispositivo continua lembrado e pede só passkey
    await d.post('/api/logout', {});
    assert.equal((await d.get('/api/docs')).status, 401);
    const st = (await d.get('/api/login/estado')).data;
    assert.equal(st.device, true);
    assert.equal(st.user, USER);
    const po = (await d.post('/api/login/passkey/opcoes', { dispositivo: true })).data;
    // dispositivo lembrado: passkey detetável (lista vazia) para o Android mostrar todos os fornecedores
    assert.deepEqual(po.allowCredentials, []);
    assert.equal(po.userVerification, 'required');
    assert.equal(po.userVerification, 'required');
    // sem verificação do utilizador (só presença) é recusado
    assert.equal((await d.post('/api/login/passkey', { dispositivo: true, credential: auth.get({ challenge: po.challenge, ...rp, flags: 0x01 }) })).status, 401);
    const po2 = (await d.post('/api/login/passkey/opcoes', { dispositivo: true })).data;
    const in2 = await d.post('/api/login/passkey', { dispositivo: true, credential: auth.get({ challenge: po2.challenge, ...rp }) });
    assert.equal(in2.status, 200);
    assert.equal((await d.get('/api/docs')).status, 200);
    const sec = (await d.get('/api/seguranca')).data;
    assert.equal(sec.sessions.find((x) => x.current).via, 'passkey-dispositivo');
    const me = sec.devices.find((x) => x.current);
    assert.ok(me);

    // sem o cookie do dispositivo não há atalho
    const e = client(srv.url);
    assert.equal((await e.post('/api/login/passkey/opcoes', { dispositivo: true })).status, 401);
    // cookie do dispositivo adulterado também não
    const [ck] = [...d.jar].filter(([k]) => k === 'markton_dispositivo');
    e.jar.set(ck[0], ck[1].slice(0, -3) + 'AAA');
    assert.equal((await e.get('/api/login/estado')).data.device, false);

    // esquecer o dispositivo no painel
    await d.post('/api/seguranca/dispositivos/esquecer', { id: me.id });
    assert.equal((await d.get('/api/login/estado')).data.device, false);
    // e um login completo sem "lembrar" esquece-o também
    const f = client(srv.url);
    const lf = await f.post('/api/login', { user: USER, pass: PASS, lembrar: true });
    const lfo = (await f.post('/api/login/passkey/opcoes', { ticket: lf.data.ticket })).data;
    await f.post('/api/login/passkey', { ticket: lf.data.ticket, credential: auth.get({ challenge: lfo.challenge, ...rp }) });
    assert.equal((await f.get('/api/login/estado')).data.device, true);
    await f.post('/api/logout', {});
    const lg = await f.post('/api/login', { user: USER, pass: PASS, lembrar: false });
    const lgo = (await f.post('/api/login/passkey/opcoes', { ticket: lg.data.ticket })).data;
    await f.post('/api/login/passkey', { ticket: lg.data.ticket, credential: auth.get({ challenge: lgo.challenge, ...rp }) });
    assert.equal((await f.get('/api/login/estado')).data.device, false);
  });

  await t.test('DISABLE_2FA permite entrar só com password (emergência)', async () => {
    await srv.stop({ keepData: true });
    const again = await startServer({ dataDir: srv.dataDir, env: { DISABLE_2FA: 'true' } });
    try {
      const c = client(again.url);
      const r = await c.post('/api/login', { user: USER, pass: PASS });
      assert.equal(r.data.mfa, undefined);
      assert.equal((await c.get('/api/seguranca')).data.disabledByEnv, true);
    } finally {
      await again.stop({ keepData: true });
    }
  });
});

test('limite de tentativas falhadas por IP (não contornável com X-Forwarded-For)', async (t) => {
  const srv = await startServer({ env: { TRUST_PROXY: 'true' } }); // atrás de um proxy (os testes fazem de proxy)
  t.after(() => srv.stop());
  for (let i = 0; i < 5; i++) {
    const r = await client(srv.url).post('/api/login', { user: USER, pass: 'errada' }, { headers: { 'X-Forwarded-For': `9.9.9.${i}, 5.5.5.5` } });
    assert.equal(r.status, 401);
  }
  const blocked = await client(srv.url).post('/api/login', { user: USER, pass: PASS }, { headers: { 'X-Forwarded-For': '1.2.3.4, 5.5.5.5' } });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get('retry-after'));
  // outro IP real não é afetado
  assert.equal((await client(srv.url).post('/api/login', { user: USER, pass: PASS }, { headers: { 'X-Forwarded-For': '6.6.6.6' } })).status, 200);
});

test('mudar a password invalida todas as sessões', async (t) => {
  const srv = await startServer();
  const c = client(srv.url);
  await c.login();
  await srv.stop({ keepData: true });
  const again = await startServer({ dataDir: srv.dataDir, env: { AUTH_PASS: 'outra-password-bem-longa' } });
  t.after(async () => { await again.stop({ keepData: true }); require('node:fs').rmSync(srv.dataDir, { recursive: true, force: true }); });
  const c2 = client(again.url);
  for (const [k, v] of c.jar) c2.jar.set(k, v);
  assert.equal((await c2.get('/api/docs')).status, 401);
});

test('mudar a password na app: pede a atual, termina as outras sessões; AUTH_PASS novo no servidor repõe', async (t) => {
  const srv = await startServer();
  const a = client(srv.url);
  const b = client(srv.url);
  await a.login();
  await b.login();
  const NOVA = 'uma-password-nova-bem-comprida';
  assert.equal((await a.post('/api/seguranca/password', { atual: 'errada-errada-errada', nova: NOVA })).status, 403);
  assert.equal((await a.post('/api/seguranca/password', { atual: PASS, nova: 'curta' })).status, 400);
  assert.equal((await a.post('/api/seguranca/password', { atual: PASS, nova: PASS })).status, 400);
  const r = await a.post('/api/seguranca/password', { atual: PASS, nova: NOVA });
  assert.equal(r.status, 200);
  // a sessão de quem mudou continua (cookie novo); as outras terminam
  assert.equal((await a.get('/api/docs')).status, 200);
  assert.equal((await b.get('/api/docs')).status, 401);
  assert.equal(typeof (await a.get('/api/seguranca')).data.passwordChanged, 'number');
  // a antiga deixa de servir, a nova serve
  assert.equal((await client(srv.url).request('POST', '/api/login', { json: { user: USER, pass: PASS } })).status, 401);
  await client(srv.url).login(USER, NOVA);
  // continua depois de reiniciar
  await srv.stop({ keepData: true });
  const same = await startServer({ dataDir: srv.dataDir });
  await client(same.url).login(USER, NOVA);
  await same.stop({ keepData: true });
  // mudar AUTH_PASS no servidor repõe o acesso com a password do ambiente
  const reset = await startServer({ dataDir: srv.dataDir, env: { AUTH_PASS: 'reposta-no-servidor-123' } });
  t.after(async () => { await reset.stop({ keepData: true }); require('node:fs').rmSync(srv.dataDir, { recursive: true, force: true }); });
  await client(reset.url).login(USER, 'reposta-no-servidor-123');
  assert.equal((await client(reset.url).request('POST', '/api/login', { json: { user: USER, pass: NOVA } })).status, 401);
});

test('SESSION_IDLE_DAYS: a sessão sem uso termina; por omissão não há prazo de inatividade', async (t) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await t.test('com prazo', async () => {
    const srv = await startServer({ env: { SESSION_IDLE_DAYS: String(1.5 / 86400) } }); // 1,5 segundos
    try {
      const c = client(srv.url);
      await c.login();
      // em uso, continua válida para lá do prazo
      for (let i = 0; i < 4; i++) { await wait(600); assert.equal((await c.get('/api/session')).status, 200); }
      const sec = await c.get('/api/seguranca');
      assert.ok(sec.data.idleDays > 0);
      assert.ok(sec.data.sessions[0].exp < Date.now() + 5000, 'a lista mostra o fim por inatividade');
      await wait(2000);
      assert.equal((await c.get('/api/session')).status, 401);
      assert.equal((await c.get('/api/docs')).status, 401);
    } finally { await srv.stop(); }
  });
  await t.test('por omissão', async () => {
    const srv = await startServer();
    try {
      const c = client(srv.url);
      await c.login();
      const sec = await c.get('/api/seguranca');
      assert.equal(sec.data.idleDays, 0);
      assert.ok(sec.data.sessions[0].exp > Date.now() + 6 * 86400000);
    } finally { await srv.stop(); }
  });
  await t.test('valor inválido não arranca', async () => {
    await assert.rejects(startServer({ env: { SESSION_IDLE_DAYS: 'abc' } }), /SESSION_IDLE_DAYS/);
  });
});

test('/api/login/estado diz se já há sessão (o login segue para a app em vez de pedir a passkey)', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  assert.equal((await client(srv.url).get('/api/login/estado')).data.session, false);
  const c = client(srv.url);
  await c.login();
  const st = await c.get('/api/login/estado');
  assert.equal(st.data.session, true);
  assert.equal(st.data.device, false);
  await c.post('/api/logout', {});
  assert.equal((await c.get('/api/login/estado')).data.session, false);
});
