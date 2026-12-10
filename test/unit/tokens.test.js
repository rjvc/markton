'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTokens, TOKEN_RE } = require('../../lib/tokens');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-tokens-'));
  return { dir, file: path.join(dir, '.markton-tokens.json'), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const status = async (p, code) => assert.rejects(p, (e) => e.status === code);
const PV = 'versao-1';

test('criar: o token aparece uma vez e no ficheiro fica só o hash', async () => {
  const { dir, file, done } = fresh();
  const t = createTokens(dir);
  await t.load();
  const made = await t.create({ name: '  Claude Code\n no portátil ', scope: 'write', pv: PV });
  assert.match(made.token, TOKEN_RE);
  assert.equal(made.name, 'Claude Code no portátil');
  assert.equal(made.scope, 'write');
  assert.equal(made.lastUsed, null);
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes(made.token), 'o token não fica escrito');
  assert.ok(!raw.includes(made.token.slice(6)), 'nem sem o prefixo');
  assert.ok(raw.includes(crypto.createHash('sha256').update(made.token).digest('hex')), 'fica o hash SHA-256');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // a lista nunca devolve o token nem o hash
  const list = t.list(PV);
  assert.deepEqual(Object.keys(list[0]).sort(), ['created', 'espaco', 'id', 'lastUsed', 'name', 'scope']);
  // dois tokens nunca são iguais
  const other = await t.create({ name: 'Outro', scope: 'read', pv: PV });
  assert.notEqual(other.token, made.token);
  assert.notEqual(other.id, made.id);
  done();
});

test('verificar: só o token certo, da password atual, e que não foi revogado', async () => {
  const { dir, done } = fresh();
  const t = createTokens(dir);
  await t.load();
  const a = await t.create({ name: 'Leitura', scope: 'read', pv: PV });
  const b = await t.create({ name: 'Escrita', scope: 'write', pv: PV });
  assert.deepEqual(t.verify(a.token, PV), { id: a.id, name: 'Leitura', scope: 'read', espaco: null });
  assert.equal(t.verify(b.token, PV).scope, 'write');
  const wrong = 'markton_' + crypto.randomBytes(32).toString('hex');
  for (const bad of [wrong, a.token.slice(0, -1), a.token.toUpperCase(), a.token + '0', a.token.slice(6), '', null, undefined, 42, {}]) {
    assert.equal(t.verify(bad, PV), null, String(bad));
  }
  assert.equal(t.verify(a.token, 'versao-2'), null, 'a password mudou');
  await t.revoke(a.id);
  assert.equal(t.verify(a.token, PV), null, 'revogado');
  assert.ok(t.verify(b.token, PV), 'o outro continua');
  await status(t.revoke(a.id), 404);
  await status(t.revoke('nao-existe'), 404);
  done();
});

test('os tokens ficam guardados entre arranques, com a última utilização', async () => {
  const { dir, done } = fresh();
  const t = createTokens(dir);
  await t.load();
  const a = await t.create({ name: 'Bot', scope: 'read', pv: PV });
  const before = Date.now();
  t.touch(a.id);
  t.touch('nao-existe');
  assert.ok(t.list(PV)[0].lastUsed >= before, 'a lista mostra logo a utilização');
  await t.flush();
  const again = createTokens(dir);
  await again.load();
  assert.equal(again.verify(a.token, PV).id, a.id);
  assert.ok(again.list(PV)[0].lastUsed >= before);
  // um ficheiro estragado não impede o arranque
  fs.writeFileSync(path.join(dir, '.markton-tokens.json'), '{nope');
  const broken = createTokens(dir);
  await broken.load();
  assert.deepEqual(broken.list(PV), []);
  done();
});

test('mudar a password: os tokens antigos deixam de valer e saem do ficheiro', async () => {
  const { dir, file, done } = fresh();
  const t = createTokens(dir);
  await t.load();
  const old = await t.create({ name: 'Antigo', scope: 'write', pv: PV });
  assert.deepEqual(t.list('versao-2'), [], 'não aparecem na lista da password nova');
  assert.equal(await t.prune('versao-2'), 1);
  assert.equal(await t.prune('versao-2'), 0);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).tokens.length, 0);
  assert.equal(t.verify(old.token, PV), null);
  // criar com a password nova também limpa os que ficaram de uma antiga
  await t.create({ name: 'A', scope: 'read', pv: PV });
  await t.create({ name: 'B', scope: 'read', pv: 'versao-2' });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).tokens.map((x) => x.name), ['B']);
  done();
});

test('validação: nome, permissão e limite de tokens', async () => {
  const { dir, done } = fresh();
  const t = createTokens(dir);
  await t.load();
  await status(t.create({ name: '   ', scope: 'read', pv: PV }), 400);
  await status(t.create({ scope: 'read', pv: PV }), 400);
  await status(t.create({ name: 'X', scope: 'admin', pv: PV }), 400);
  await status(t.create({ name: 'X', pv: PV }), 400);
  assert.equal((await t.create({ name: 'n'.repeat(200), scope: 'read', pv: PV })).name.length, 60);
  for (let i = 1; i < t.MAX; i++) await t.create({ name: 'T' + i, scope: 'read', pv: PV });
  await status(t.create({ name: 'A mais', scope: 'read', pv: PV }), 400);
  assert.equal(t.list(PV).length, t.MAX);
  done();
});
