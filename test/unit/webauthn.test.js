'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const w = require('../../lib/webauthn');
// (os erros levam a chave do motivo: lib/erro.js)
const motivo = (chave) => (e) => e.chave === 'erro.webauthn.' + chave;
const { cbor, createAuthenticator } = require('../helpers/authenticator');

const rp = { rpId: 'notes.example.com', origin: 'https://notes.example.com' };

test('CBOR: descodifica inteiros, negativos, bytes, texto, arrays, mapas e booleanos', () => {
  const v = cbor(new Map([[1, 2], [-1, 'texto'], ['b', Buffer.from([1, 2, 3])], [3, 70000]]));
  const { value } = w.cborDecode(v);
  assert.equal(value.get(1), 2);
  assert.equal(value.get(-1), 'texto');
  assert.deepEqual(value.get('b'), Buffer.from([1, 2, 3]));
  assert.equal(value.get(3), 70000);
  assert.deepEqual(w.cborDecode(Buffer.from([0x83, 0x01, 0xf4, 0xf5])).value, [1, false, true]);
  assert.throws(() => w.cborDecode(Buffer.from([0x5f])));
  assert.throws(() => w.cborDecode(Buffer.from([0x45, 1, 2])), motivo('cborTruncado'));
});

test('registo e autenticação com passkey ES256', () => {
  const a = createAuthenticator();
  const ch = w.newChallenge();
  const reg = w.verifyRegistration(a.create({ challenge: ch, ...rp }), { challenge: ch, ...rp });
  assert.equal(reg.id, a.id);
  assert.equal(reg.alg, -7);
  const cred = { publicKey: reg.publicKey, alg: reg.alg, signCount: reg.signCount };
  const ch2 = w.newChallenge();
  const r = w.verifyAssertion(a.get({ challenge: ch2, ...rp }), cred, { challenge: ch2, ...rp });
  assert.equal(r.signCount, 1);
});

test('rejeita desafio, origem, rpId e assinatura errados', () => {
  const a = createAuthenticator();
  const ch = w.newChallenge();
  const reg = w.verifyRegistration(a.create({ challenge: ch, ...rp }), { challenge: ch, ...rp });
  const cred = { publicKey: reg.publicKey, alg: -7, signCount: 0 };
  const ch2 = w.newChallenge();
  assert.throws(() => w.verifyAssertion(a.get({ challenge: ch2, ...rp }), cred, { challenge: w.newChallenge(), ...rp }), motivo('desafio'));
  assert.throws(() => w.verifyAssertion(a.get({ challenge: ch2, ...rp, origin: 'https://evil.example' }), cred, { challenge: ch2, ...rp }), motivo('origem'));
  assert.throws(() => w.verifyAssertion(a.get({ challenge: ch2, rpId: 'evil.example', origin: rp.origin }), cred, { challenge: ch2, ...rp }), motivo('rpId'));
  const good = a.get({ challenge: ch2, ...rp });
  const bad = { ...good, signature: Buffer.from(crypto.randomBytes(64)).toString('base64url') };
  assert.throws(() => w.verifyAssertion(bad, cred, { challenge: ch2, ...rp }));
  // outra chave não serve
  const other = createAuthenticator();
  assert.throws(() => w.verifyAssertion(other.get({ challenge: ch2, ...rp }), cred, { challenge: ch2, ...rp }), motivo('assinatura'));
});

test('rejeita presença do utilizador ausente e contador que não aumenta (passkey clonada)', () => {
  const a = createAuthenticator();
  const ch = w.newChallenge();
  const reg = w.verifyRegistration(a.create({ challenge: ch, ...rp }), { challenge: ch, ...rp });
  const ch2 = w.newChallenge();
  assert.throws(() => w.verifyAssertion(a.get({ challenge: ch2, ...rp, flags: 0x00 }), { publicKey: reg.publicKey, alg: -7, signCount: 0 }, { challenge: ch2, ...rp }), motivo('presenca'));
  const r1 = w.verifyAssertion(a.get({ challenge: ch2, ...rp }), { publicKey: reg.publicKey, alg: -7, signCount: 0 }, { challenge: ch2, ...rp });
  assert.throws(() => w.verifyAssertion(a.get({ challenge: ch2, ...rp, sameCounter: true }), { publicKey: reg.publicKey, alg: -7, signCount: r1.signCount }, { challenge: ch2, ...rp }), motivo('contador'));
});

test('rejeita tipo de operação trocado (create usado como get)', () => {
  const a = createAuthenticator();
  const ch = w.newChallenge();
  const created = a.create({ challenge: ch, ...rp });
  assert.throws(() => w.verifyAssertion({ ...a.get({ challenge: ch, ...rp }), clientDataJSON: created.clientDataJSON }, { publicKey: {}, alg: -7, signCount: 0 }, { challenge: ch, ...rp }), motivo('tipo'));
});
