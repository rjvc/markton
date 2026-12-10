'use strict';
// Limites e defesas do servidor: cada teste prova que um ataque concreto é recusado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { startServer, client, USER, PASS, enc } = require('../helpers/server');
const { readZip } = require('../helpers/zip');
const totp = require('../../lib/totp');

const xff = (ip) => ({ headers: { 'X-Forwarded-For': ip } });
async function writeToken(c, scope = 'write') {
  const r = await c.post('/api/seguranca/tokens', { pass: PASS, name: 'agente', scope });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.token;
}
// Um pedido com o Host escolhido (o que o browser manda depois de um DNS rebinding)
function rawRequest(port, method, p, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers, setHost: !('Host' in headers) && !headers.noHost }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

test('TRUST_PROXY desligado por omissão: o X-Forwarded-For não anula o limite por rede, nem o -Proto decide o HTTPS', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  // o ataque: um X-Forwarded-For novo em cada tentativa, para nunca ser bloqueado
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await client(srv.url).post('/api/login', { user: USER, pass: 'errada' + i }, xff(`198.51.100.${i + 1}`))).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429, 429]);
  // o cabeçalho X-Forwarded-Proto não torna o pedido HTTPS (nem HSTS, nem cookie __Host-)
  const r = await client(srv.url).get('/login', { headers: { 'X-Forwarded-Proto': 'https' } });
  assert.equal(r.headers.get('strict-transport-security'), null);
});

test('confirmar a password nas Definições: à 10.ª errada a sessão termina, mesmo trocando de rede', async (t) => {
  const srv = await startServer({ env: { TRUST_PROXY: 'true' } }); // atrás de um proxy, com IPs que mudam de verdade
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const codes = [];
  const confirm = (who, pass, ip) => who.post('/api/seguranca/tokens', { pass, name: 'x', scope: 'read' }, xff(ip));
  for (let i = 0; i < 10; i++) codes.push((await confirm(c, 'tentativa' + i, `100.64.0.${i + 1}`)).status);
  assert.deepEqual(codes, [403, 403, 403, 403, 403, 403, 403, 403, 403, 401]);
  assert.equal((await c.get('/api/docs')).status, 401, 'a sessão já não vale');
  assert.match(srv.output(), /Sessão terminada: 10 passwords erradas/);
  // a password certa limpa a contagem
  const d = client(srv.url);
  await d.login();
  for (let i = 0; i < 6; i++) await confirm(d, 'x' + i, `100.65.0.${i + 1}`);
  assert.equal((await confirm(d, PASS, '100.65.1.1')).status, 201);
  for (let i = 0; i < 6; i++) assert.equal((await confirm(d, 'y' + i, `100.66.0.${i + 1}`)).status, 403);
});

test('ALLOW_NO_AUTH: só responde a pedidos para localhost ou para PUBLIC_URL (DNS rebinding)', async (t) => {
  const srv = await startServer({ env: { AUTH_USER: '', AUTH_PASS: '', ALLOW_NO_AUTH: 'true', PUBLIC_URL: 'http://notas.casa.lan:3000' } });
  t.after(() => srv.stop());
  const evil = { Host: `evil.example:${srv.port}`, Origin: `http://evil.example:${srv.port}`, 'Sec-Fetch-Site': 'same-origin' };
  // os cabeçalhos que o browser manda depois do rebinding
  assert.equal((await rawRequest(srv.port, 'GET', '/api/docs', evil)).status, 421);
  assert.equal((await rawRequest(srv.port, 'POST', '/api/docs', { ...evil, 'Content-Type': 'application/json' }, JSON.stringify({ path: 'Escrito por evil', content: 'x' }))).status, 421);
  assert.equal((await rawRequest(srv.port, 'GET', '/api/backup', evil)).status, 421);
  assert.equal((await rawRequest(srv.port, 'GET', '/api/docs', { Host: `evil.example@localhost:${srv.port}` })).status, 421);
  assert.ok([400, 421].includes((await rawRequest(srv.port, 'GET', '/api/docs', { noHost: true })).status), 'sem Host não dá para validar: recusa');
  // os nomes certos continuam a funcionar
  for (const host of [`localhost:${srv.port}`, `127.0.0.1:${srv.port}`, `[::1]:${srv.port}`, 'notas.casa.lan:3000']) {
    assert.equal((await rawRequest(srv.port, 'GET', '/api/docs', { Host: host })).status, 200, host);
  }
  assert.equal((await rawRequest(srv.port, 'GET', '/healthz', { Host: 'qualquer' })).status, 200, 'o healthcheck responde sempre');
  assert.ok(!fs.readdirSync(srv.dataDir).some((f) => f.startsWith('Escrito por')));
  // 12. aviso no arranque: um só (o do #72), com os nomes a que o servidor responde
  assert.match(srv.output(), /WARNING: authentication is OFF/);
  assert.match(srv.output(), /Only requests for localhost or notas\.casa\.lan:3000 are answered/);
  assert.equal(srv.output().match(/ALLOW_NO_AUTH=true/g).length, 1, 'o aviso não aparece duas vezes');
});

test('AUTH_PASS com menos de 12 caracteres: o servidor não arranca', async () => {
  await assert.rejects(startServer({ env: { AUTH_PASS: 'folha2024' } }), /AUTH_PASS tem de ter pelo menos 12 caracteres/);
});

test('login fechado pelo limite global: com o segundo fator, o dono entra numa rede nova, sem a resposta revelar a password', async (t) => {
  const srv = await startServer({ env: { TRUST_PROXY: 'true' } });
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login(USER, PASS);
  const secret = (await c.post('/api/seguranca/totp/iniciar', { pass: PASS })).data.secret;
  assert.equal((await c.post('/api/seguranca/totp/ativar', { code: totp.totp(secret, Date.now() - 30000) })).status, 200);
  // um atacante mantém o login fechado: 50 falhas de redes diferentes
  await Promise.all(Array.from({ length: 50 }, (_, i) => client(srv.url).post('/api/login', { user: USER, pass: 'errada' + i }, xff(`10.${i}.0.1`))));
  // password errada e password certa: a mesma resposta (vai sempre para o segundo fator)
  const wrong = await client(srv.url).post('/api/login', { user: USER, pass: 'errada-outra-vez' }, xff('192.0.2.50'));
  const right = await client(srv.url).post('/api/login', { user: USER, pass: PASS }, xff('192.0.2.51'));
  for (const r of [wrong, right]) {
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.data).sort(), ['bloqueio', 'methods', 'mfa', 'ticket']);
    assert.equal(r.data.bloqueio, true);
  }
  // com a password errada, nem o código certo entra
  const code = totp.totp(secret);
  const w = await client(srv.url).post('/api/login/codigo', { ticket: wrong.data.ticket, code }, xff('192.0.2.50'));
  assert.equal(w.status, 401);
  assert.equal(w.data.error, 'Password ou código incorretos.');
  // com a password certa e um código errado: a mesma resposta
  const r2 = await client(srv.url).post('/api/login', { user: USER, pass: PASS }, xff('192.0.2.52'));
  const bad = await client(srv.url).post('/api/login/codigo', { ticket: r2.data.ticket, code: '000000' }, xff('192.0.2.52'));
  assert.equal(bad.status, 401);
  assert.equal(bad.data.error, w.data.error);
  // a passkey não revela que passkeys existem a quem só tem o bilhete
  const o = await client(srv.url).post('/api/login/passkey/opcoes', { ticket: wrong.data.ticket }, xff('192.0.2.50'));
  assert.deepEqual(o.data.allowCredentials, []);
  // password certa e código certo: entra
  const dono = client(srv.url);
  const ok = await dono.post('/api/login/codigo', { ticket: right.data.ticket, code }, xff('192.0.2.51'));
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await dono.get('/api/docs')).status, 200);
});

test('sem segundo fator, o login fechado continua fechado (429)', async (t) => {
  const srv = await startServer({ env: { TRUST_PROXY: 'true' } });
  t.after(() => srv.stop());
  await Promise.all(Array.from({ length: 50 }, (_, i) => client(srv.url).post('/api/login', { user: USER, pass: 'errada' + i }, xff(`10.${i}.0.1`))));
  assert.equal((await client(srv.url).post('/api/login', { user: USER, pass: PASS }, xff('192.0.2.60'))).status, 429);
});

test('lote MCP: cada mensagem conta no limite de pedidos por minuto', async (t) => {
  const srv = await startServer({ env: { API_REQUESTS_PER_MIN: '10' } });
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const token = await writeToken(c);
  const mcp = (body) => client(srv.url, { origin: null }).post('/mcp', body, { headers: { Authorization: 'Bearer ' + token } });
  const batch = (n) => Array.from({ length: n }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'list_tags', arguments: {} } }));
  const ok = await mcp(batch(10)); // 10 mensagens = os 10 pedidos do minuto
  assert.equal(ok.status, 200);
  assert.equal(ok.data.length, 10);
  assert.equal((await mcp(batch(1)[0])).status, 429);
  // o ataque: 50 chamadas num só pedido, para contarem como 1
  const other = await writeToken(c);
  const big = await client(srv.url, { origin: null }).post('/mcp', batch(50), { headers: { Authorization: 'Bearer ' + other } });
  assert.equal(big.status, 429);
});

test('agentes: MB por minuto por token, e nada de escritas com o disco quase cheio', async (t) => {
  const srv = await startServer({ env: { API_MB_PER_MIN: '5' } });
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const token = await writeToken(c);
  const api = client(srv.url, { origin: null });
  const auth = { headers: { Authorization: 'Bearer ' + token } };
  const big = 'x'.repeat(3 * 1024 * 1024);
  assert.equal((await api.post('/api/v1/notes', { path: 'Grande 1', content: big }, auth)).status, 201);
  const second = await api.post('/api/v1/notes', { path: 'Grande 2', content: big }, auth);
  assert.equal(second.status, 429);
  assert.match(second.data.error, /5 MB por minuto/);
  assert.ok(second.headers.get('retry-after'));
  assert.equal(fs.existsSync(path.join(srv.dataDir, 'Grande 2.md')), false, 'nada foi gravado');
  assert.equal((await api.get('/api/v1/notes', auth)).status, 200, 'ler continua');

  const cheio = await startServer({ env: { DISK_MIN_MB: String(1e12) } }); // «menos de 1 PB livre»
  t.after(() => cheio.stop());
  const d = client(cheio.url);
  await d.login();
  const tk = await writeToken(d);
  const a2 = { headers: { Authorization: 'Bearer ' + tk } };
  assert.equal((await client(cheio.url, { origin: null }).post('/api/v1/notes', { path: 'Nova', content: 'x' }, a2)).status, 507);
  const viaMcp = await client(cheio.url, { origin: null }).post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_note', arguments: { path: 'Nova', content: 'x' } } }, a2);
  assert.equal(viaMcp.data.result.isError, true);
  assert.match(viaMcp.data.result.content[0].text, /Pouco espaço livre/);
  assert.equal((await client(cheio.url, { origin: null }).get('/api/v1/notes', a2)).status, 200, 'ler continua');
  assert.equal((await d.post('/api/docs', { path: 'Do dono', content: 'x' })).status, 201, 'a app continua a gravar');
});

test('ligação pública: sem comentários, caminhos de outras notas nem consultas de vistas; anexos só do texto mostrado', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const up = async () => (await (await c.request('POST', '/api/media', { body: Buffer.concat([png, Buffer.alloc(64)]), headers: { 'Content-Type': 'image/png' }, raw: true })).json()).url;
  const shown = await up();
  const hidden = await up();
  const text = [
    'Texto visível. <!-- lembrar: o PIN é 1234 -->',
    'Ver [[Clientes/Silva - dívida]] e [[Clientes/Costa|o Costa]] e ![[Privado/Diário#Hoje]].',
    `![a](${shown})`,
    `<!-- ![b](${hidden}) -->`,
    '```vista',
    'de: pasta "Clientes"',
    'onde: dívida > 1000',
    '```',
    '`[[código fica]]`'
  ].join('\n');
  await c.post('/api/docs', { path: 'Partilhada', content: text });
  const id = (await c.post('/api/docs/' + enc('Partilhada') + '/partilhas', { dias: 7 })).data.id;
  const pub = (await client(srv.url).get('/api/publico/' + id)).data;
  const json = JSON.stringify(pub);
  for (const secret of ['PIN', '1234', 'Clientes', 'Privado', 'dívida > 1000', hidden]) assert.ok(!json.includes(secret), secret);
  assert.match(pub.content, /Ver Silva - dívida e o Costa e Diário › Hoje\./);
  assert.match(pub.content, /`\[\[código fica\]\]`/);
  assert.ok(pub.content.includes(shown));
  const media = (u) => client(srv.url).get(`/p/${id}/media/${u.slice('/media/'.length)}`);
  assert.equal((await media(shown)).status, 200);
  assert.equal((await media(hidden)).status, 404, 'uma imagem só referida num comentário não é servida');
});

test('DISABLE_2FA: aviso no arranque e na sessão (a app mostra-o)', async (t) => {
  const srv = await startServer({ env: { DISABLE_2FA: 'true' } });
  t.after(() => srv.stop());
  assert.match(srv.output(), /AVISO: DISABLE_2FA=true/);
  const c = client(srv.url);
  await c.login();
  assert.equal((await c.get('/api/session')).data.sem2fa, true);
  const normal = await startServer();
  t.after(() => normal.stop());
  const d = client(normal.url);
  await d.login();
  assert.equal((await d.get('/api/session')).data.sem2fa, undefined);
  assert.doesNotMatch(normal.output(), /AVISO/);
});

test('backup .zip em fluxo: sai em bocados, sem tamanho fechado à partida, e é um ZIP válido', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  await c.post('/api/docs', { path: 'Pasta/Nota', content: '# Olá\n' });
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2 * 1024 * 1024, 7)]);
  for (let i = 0; i < 3; i++) assert.equal((await c.request('POST', '/api/media', { body: png, headers: { 'Content-Type': 'image/png' }, raw: true })).status, 201);
  const res = await c.request('GET', '/api/backup', { raw: true });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-length'), null);
  assert.equal(res.headers.get('transfer-encoding'), 'chunked');
  assert.equal(res.headers.get('content-type'), 'application/zip');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  const files = readZip(Buffer.from(await res.arrayBuffer()));
  assert.equal(files['Pasta/Nota.md'].plain.toString(), '# Olá\n');
  assert.equal(Object.keys(files).filter((n) => n.startsWith('media/')).length, 3);
});

test('HSTS sem includeSubDomains por omissão (com HSTS_SUBDOMAINS=true, com)', async (t) => {
  const a = await startServer({ env: { PUBLIC_URL: 'https://notes.example.com' } });
  t.after(() => a.stop());
  assert.equal((await client(a.url).get('/login')).headers.get('strict-transport-security'), 'max-age=31536000');
  const b = await startServer({ env: { PUBLIC_URL: 'https://notes.example.com', HSTS_SUBDOMAINS: 'true' } });
  t.after(() => b.stop());
  assert.equal((await client(b.url).get('/login')).headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
});

test('anexos: uma ligação simbólica em .media não é seguida', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'folha-fora-')), 'segredo.png');
  fs.writeFileSync(outside, 'SEGREDO FORA DE /data');
  fs.mkdirSync(path.join(srv.dataDir, '.media'), { recursive: true });
  const name = 'a'.repeat(32) + '.png';
  try { fs.symlinkSync(outside, path.join(srv.dataDir, '.media', name), 'file'); } catch (e) { t.skip('sem permissão para criar ligações simbólicas aqui: ' + e.code); return; }
  const r = await c.get('/media/' + name);
  assert.equal(r.status, 404);
  assert.ok(!String(r.data).includes('SEGREDO'));
  fs.rmSync(path.dirname(outside), { recursive: true, force: true });
});
