'use strict';
// TOTP (RFC 6238, HMAC-SHA1, 6 dígitos, 30 s), compatível com Google Authenticator, Aegis, 1Password, etc.
const crypto = require('node:crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  let bits = 0; let value = 0; let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0; let value = 0; const out = [];
  for (const ch of clean) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('Invalid Base32');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

const generateSecret = () => base32Encode(crypto.randomBytes(20));

function hotp(secret, counter) {
  const key = base32Decode(secret);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}

const counterAt = (ms = Date.now()) => Math.floor(ms / 30000);
const totp = (secret, ms = Date.now()) => hotp(secret, counterAt(ms));

// Aceita a janela atual e as vizinhas (±30 s de desvio de relógio).
// Devolve o contador usado (para impedir reutilizar o mesmo código) ou null.
function verify(secret, code, { now = Date.now(), lastCounter = -1, window = 1 } = {}) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const base = counterAt(now);
  for (let w = -window; w <= window; w++) {
    const ctr = base + w;
    if (ctr <= lastCounter) continue;
    const expected = Buffer.from(hotp(secret, ctr));
    if (crypto.timingSafeEqual(expected, Buffer.from(c))) return ctr;
  }
  return null;
}

function otpauthUri(secret, { issuer = 'Markton', account = '' } = {}) {
  const label = encodeURIComponent(issuer) + ':' + encodeURIComponent(account || issuer);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

module.exports = { base32Encode, base32Decode, generateSecret, hotp, totp, verify, counterAt, otpauthUri };
