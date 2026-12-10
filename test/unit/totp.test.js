'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const t = require('../../lib/totp');

const RFC_SECRET = t.base32Encode(Buffer.from('12345678901234567890'));

test('vetores oficiais RFC 6238 (SHA1, últimos 6 dígitos)', () => {
  for (const [s, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]) {
    assert.equal(t.totp(RFC_SECRET, s * 1000), code, `t=${s}`);
  }
});

test('vetor RFC 4226 HOTP', () => {
  assert.deepEqual([0, 1, 2, 9].map((c) => t.hotp(RFC_SECRET, c)), ['755224', '287082', '359152', '520489']);
});

test('base32 ida e volta, tolera espaços e minúsculas', () => {
  const buf = Buffer.from('qualquer coisa ✓');
  const s = t.base32Encode(buf);
  assert.deepEqual(t.base32Decode(s.toLowerCase().replace(/(.{4})/g, '$1 ')), buf);
  assert.throws(() => t.base32Decode('!!!!'));
});

test('verify aceita a janela vizinha e recusa códigos fora da janela', () => {
  const now = 1_800_000_000_000;
  const sec = t.generateSecret();
  assert.notEqual(t.verify(sec, t.totp(sec, now - 30000), { now }), null);
  assert.notEqual(t.verify(sec, t.totp(sec, now + 30000), { now }), null);
  assert.equal(t.verify(sec, t.totp(sec, now - 120000), { now }), null);
  assert.equal(t.verify(sec, '12345', { now }), null);
  assert.equal(t.verify(sec, 'abcdef', { now }), null);
});

test('verify impede reutilizar o mesmo código (lastCounter)', () => {
  const now = 1_800_000_000_000;
  const sec = t.generateSecret();
  const code = t.totp(sec, now);
  const ctr = t.verify(sec, code, { now });
  assert.equal(ctr, t.counterAt(now));
  assert.equal(t.verify(sec, code, { now, lastCounter: ctr }), null);
});

test('URI otpauth para apps autenticadoras', () => {
  const uri = t.otpauthUri('ABCDEF', { issuer: 'Markton', account: 'rui' });
  assert.match(uri, /^otpauth:\/\/totp\/Markton:rui\?secret=ABCDEF&issuer=Markton/);
});
