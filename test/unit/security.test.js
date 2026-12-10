'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSecurity } = require('../../lib/security');
const totp = require('../../lib/totp');

async function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-sec-'));
  const s = createSecurity(dir);
  await s.load();
  return { dir, s, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('TOTP: ativar exige código certo, gera códigos de recuperação e impede reutilização', async () => {
  const { dir, s, done } = await fresh();
  assert.equal(s.mfaEnabled(), false);
  const { secret, uri } = await s.totpStart('rui');
  assert.match(uri, /^otpauth:\/\//);
  await assert.rejects(s.totpActivate('000000'), (e) => e.status === 400);
  const r = await s.totpActivate(totp.totp(secret));
  assert.equal(r.recovery.length, 10);
  assert.ok(r.recovery.every((c) => /^[a-z2-7]{4}(-[a-z2-7]{4}){3}$/.test(c)), '80 bits: 16 caracteres em 4 grupos');
  assert.equal(new Set(r.recovery).size, 10);
  assert.equal(s.mfaEnabled(), true);
  // o código usado na ativação não serve para entrar
  assert.equal(await s.totpCheck(totp.totp(secret)), false);
  // os códigos de recuperação não ficam guardados em texto
  const raw = fs.readFileSync(path.join(dir, '.markton-seguranca.json'), 'utf8');
  assert.ok(!raw.includes(r.recovery[0]));
  // (o Windows não tem permissões POSIX)
  if (process.platform !== 'win32') assert.equal((fs.statSync(path.join(dir, '.markton-seguranca.json')).mode & 0o777), 0o600);
  done();
});

test('códigos de recuperação: cada um só serve uma vez; com e sem hífen', async () => {
  const { s, done } = await fresh();
  const { secret } = await s.totpStart('x');
  const { recovery } = await s.totpActivate(totp.totp(secret));
  assert.equal(await s.recoveryCheck(recovery[0]), true);
  assert.equal(await s.recoveryCheck(recovery[0]), false);
  assert.equal(await s.recoveryCheck(recovery[1].replaceAll('-', '').toUpperCase()), true);
  assert.equal(await s.recoveryCheck('  ' + recovery[2].replaceAll('-', ' ') + ' '), true, 'com espaços em vez de hífenes');
  assert.equal(await s.recoveryCheck('zzzz-zzzz'), false);
  assert.equal(await s.recoveryCheck(recovery[3].slice(0, 9)), false, 'metade de um código não serve');
  assert.equal(await s.recoveryCheck(recovery[3] + '-aaaa'), false);
  assert.equal(s.recoveryLeft(), 7);
  assert.equal(s.recoveryOld(), 0);
  done();
});

test('códigos de recuperação do formato antigo (8 caracteres): valem até se gerarem novos', async () => {
  const { dir, s, done } = await fresh();
  const { secret } = await s.totpStart('x');
  await s.totpActivate(totp.totp(secret));
  // ficheiro de uma versão anterior: hash de "abcd-efgh", sem a marca dos 80 bits
  const file = path.join(dir, '.markton-seguranca.json');
  const sec = JSON.parse(fs.readFileSync(file, 'utf8'));
  const hash = (t) => require('node:crypto').createHash('sha256').update(t).digest('hex');
  sec.recovery = ['abcd-efgh', 'ijkl-mnop'].map((c) => ({ hash: hash(c), used: false }));
  fs.writeFileSync(file, JSON.stringify(sec));
  const old = createSecurity(dir);
  await old.load();
  assert.equal(old.recoveryOld(), 2);
  assert.equal(await old.recoveryCheck('ABCDEFGH'), true);
  assert.equal(await old.recoveryCheck('abcd-efgh'), false, 'só uma vez');
  assert.equal(old.recoveryOld(), 1);
  // gerar novos: passam todos a 80 bits e os antigos deixam de servir
  const novos = await old.newRecoveryCodes();
  assert.ok(novos.every((c) => c.length === 19));
  assert.equal(old.recoveryOld(), 0);
  assert.equal(await old.recoveryCheck('ijkl-mnop'), false);
  assert.equal(await old.recoveryCheck(novos[0]), true);
  done();
});

test('desativar o último fator limpa os códigos; estado persiste entre arranques', async () => {
  const { dir, s, done } = await fresh();
  const { secret } = await s.totpStart('x');
  await s.totpActivate(totp.totp(secret));
  const again = createSecurity(dir);
  await again.load();
  assert.equal(again.mfaEnabled(), true);
  await again.totpDisable();
  assert.equal(again.mfaEnabled(), false);
  assert.equal(again.recoveryLeft(), 0);
  done();
});

test('sessões: com prazo de inatividade, uma sessão sem uso deixa de valer; a que é usada continua', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-sec-'));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const s = createSecurity(dir, { idleTtl: 400 });
  await s.load();
  const exp = Date.now() + 3600000;
  await s.sessionAdd('usada', { exp, ip: '10.0.0.1' });
  await s.sessionAdd('parada', { exp, ip: '10.0.0.2' });
  assert.equal(s.sessionList('usada').length, 2);
  assert.ok(s.sessionList('usada').every((x) => x.exp < exp), 'a lista mostra quando termina por inatividade');
  for (let i = 0; i < 4; i++) { await wait(150); assert.equal(s.sessionValid('usada'), true); s.sessionTouch('usada', '10.0.0.1'); }
  assert.equal(s.sessionValid('parada'), false, 'sem uso há mais do que o prazo');
  assert.equal(s.sessionValid('usada'), true);
  assert.deepEqual(s.sessionList('usada').map((x) => x.ip), ['10.0.0.1']);
  assert.equal(s.sessionFromNetwork('10.0.0.2'), false, 'uma sessão expirada já não torna a rede conhecida');
  assert.equal(s.sessionFromNetwork('10.0.0.1'), true);
  // ao arrancar, as sessões paradas há demasiado tempo não são carregadas
  await s.sessionAdd('outra', { exp, ip: '10.0.0.3' });
  await wait(500);
  const again = createSecurity(dir, { idleTtl: 400 });
  await again.load();
  assert.equal(again.sessionList('x').length, 0);
  // sem prazo (por omissão), só conta a validade
  const livre = createSecurity(dir);
  await livre.load();
  await livre.sessionAdd('a', { exp, ip: '10.0.0.4' });
  await wait(500);
  assert.equal(livre.sessionValid('a'), true);
  assert.equal(livre.sessionList('a')[0].exp, exp);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('passkeys: adicionar, impedir duplicados, remover', async () => {
  const { s, done } = await fresh();
  const r = await s.passkeyAdd({ id: 'abc', publicKey: { kty: 'EC' }, alg: -7, signCount: 0 }, 'Telemóvel');
  assert.equal(r.recovery.length, 10);
  await assert.rejects(s.passkeyAdd({ id: 'abc', publicKey: {}, alg: -7, signCount: 0 }), (e) => e.status === 409);
  assert.deepEqual(s.passkeyList().map((p) => p.name), ['Telemóvel']);
  await s.passkeyRemove('abc');
  assert.equal(s.mfaEnabled(), false);
  await assert.rejects(s.passkeyRemove('abc'), (e) => e.status === 404);
  done();
});

test('sessões: registar, validar, listar, terminar uma e todas as outras', async () => {
  const { s, done } = await fresh();
  const exp = Date.now() + 3600000;
  await s.sessionAdd('a', { exp, ua: 'UA1', ip: '1.1.1.1' });
  await s.sessionAdd('b', { exp, ua: 'UA2', ip: '2.2.2.2' });
  await s.sessionAdd('c', { exp: Date.now() - 1 });
  assert.equal(s.sessionValid('a'), true);
  assert.equal(s.sessionValid('c'), false);
  assert.equal(s.sessionValid('zzz'), false);
  const list = s.sessionList('a');
  assert.equal(list.length, 2);
  assert.ok(list.find((x) => x.current).ua === 'UA1');
  assert.ok(list.every((x) => !('jti' in x)), 'o identificador da sessão não é exposto');
  assert.equal(await s.sessionRemoveById(s.sessionId('b')), true);
  assert.equal(s.sessionValid('b'), false);
  await s.sessionAdd('d', { exp });
  assert.equal(await s.sessionRemoveOthers('a'), 1, 'a expirada (c) já tinha saído do registo ao ser verificada');
  assert.equal(s.sessionValid('a'), true);
  done();
});

test('dispositivos lembrados: registar, validar, expirar, listar e esquecer', async () => {
  const { dir, s, done } = await fresh();
  await s.deviceAdd('d1', { exp: Date.now() + 3600000, ua: 'Android' });
  await s.deviceAdd('d2', { exp: Date.now() + 3600000, ua: 'Windows' });
  await s.deviceAdd('velho', { exp: Date.now() - 1 });
  assert.equal(s.deviceValid('d1'), true);
  assert.equal(s.deviceValid('velho'), false);
  await s.deviceUsed('d1');
  const list = s.deviceList('d1');
  assert.deepEqual(list.map((d) => [d.id, d.current]), [['d1', true], ['d2', false]]);
  assert.ok(list[0].lastUsed);
  // persiste entre arranques
  const again = createSecurity(dir);
  await again.load();
  assert.equal(again.deviceValid('d2'), true);
  await again.deviceRemove('d2');
  assert.equal(again.deviceValid('d2'), false);
  assert.equal(await again.deviceRemoveAll(), 1);
  assert.deepEqual(again.deviceList(), []);
  done();
});
