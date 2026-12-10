'use strict';
// WebAuthn / passkeys mínimo, sem dependências: registo (atestação "none") e autenticação com ES256 ou RS256.
const crypto = require('node:crypto');
const { httpError } = require('./erro');
// (os erros levam a chave do motivo, erro.webauthn.*: o servidor mostra-o na língua de quem regista a passkey)
const falha = (chave) => httpError(400, 'erro.webauthn.' + chave);

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s || ''), 'base64url');

/* ---------- CBOR (subconjunto usado pelo WebAuthn) ---------- */

function cborDecode(buf) {
  let pos = 0;
  function readLength(info) {
    if (info < 24) return info;
    if (info === 24) return buf[pos++];
    if (info === 25) { const v = buf.readUInt16BE(pos); pos += 2; return v; }
    if (info === 26) { const v = buf.readUInt32BE(pos); pos += 4; return v; }
    if (info === 27) { const v = Number(buf.readBigUInt64BE(pos)); pos += 8; return v; }
    throw falha('cborIndefinido');
  }
  function item(depth = 0) {
    if (depth > 16) throw falha('cborFundo');
    if (pos >= buf.length) throw falha('cborFim');
    const b = buf[pos++];
    const type = b >> 5;
    const info = b & 31;
    switch (type) {
      case 0: return readLength(info);
      case 1: return -1 - readLength(info);
      case 2: { const n = readLength(info); const v = buf.subarray(pos, pos + n); pos += n; if (v.length !== n) throw falha('cborTruncado'); return Buffer.from(v); }
      case 3: { const n = readLength(info); const v = buf.toString('utf8', pos, pos + n); pos += n; return v; }
      case 4: { const n = readLength(info); const a = []; for (let i = 0; i < n; i++) a.push(item(depth + 1)); return a; }
      case 5: { const n = readLength(info); const m = new Map(); for (let i = 0; i < n; i++) { const k = item(depth + 1); m.set(k, item(depth + 1)); } return m; }
      case 7:
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        throw falha('cborSimples');
      default: throw falha('cborTipo');
    }
  }
  const value = item();
  return { value, length: pos };
}

/* ---------- Dados do autenticador ---------- */

function parseAuthData(buf) {
  if (buf.length < 37) throw falha('authDataCurto');
  const rpIdHash = buf.subarray(0, 32);
  const flags = buf[32];
  const signCount = buf.readUInt32BE(33);
  const out = { rpIdHash, flags, signCount, up: !!(flags & 1), uv: !!(flags & 4), at: !!(flags & 64) };
  if (out.at) {
    let p = 37 + 16; // aaguid
    const idLen = buf.readUInt16BE(p); p += 2;
    out.credentialId = buf.subarray(p, p + idLen); p += idLen;
    const { value } = cborDecode(buf.subarray(p));
    out.cosePublicKey = value;
  }
  return out;
}

// Chave COSE -> JWK (para guardar) ; JWK -> KeyObject (para verificar)
function coseToJwk(cose) {
  const kty = cose.get(1);
  const alg = cose.get(3);
  if (kty === 2 && alg === -7) { // EC2 P-256, ES256
    if (cose.get(-1) !== 1) throw falha('curva');
    return { alg: -7, jwk: { kty: 'EC', crv: 'P-256', x: b64u(cose.get(-2)), y: b64u(cose.get(-3)) } };
  }
  if (kty === 3 && alg === -257) { // RSA, RS256
    return { alg: -257, jwk: { kty: 'RSA', n: b64u(cose.get(-1)), e: b64u(cose.get(-2)) } };
  }
  throw falha('algoritmo');
}

function checkClientData(clientDataJSON, { type, challenge, origin }) {
  let cd;
  try { cd = JSON.parse(Buffer.from(clientDataJSON).toString('utf8')); } catch { throw falha('clientData'); }
  if (cd.type !== type) throw falha('tipo');
  const got = fromB64u(cd.challenge);
  const exp = fromB64u(challenge);
  if (got.length !== exp.length || !crypto.timingSafeEqual(got, exp)) throw falha('desafio');
  if (cd.origin !== origin) throw falha('origem');
  if (cd.crossOrigin) throw falha('outraOrigem');
  return cd;
}

function checkRpId(authData, rpId) {
  const expected = crypto.createHash('sha256').update(rpId).digest();
  if (!crypto.timingSafeEqual(authData.rpIdHash, expected)) throw falha('rpId');
  if (!authData.up) throw falha('presenca');
}

const newChallenge = () => b64u(crypto.randomBytes(32));

// Registo: devolve { id, publicKey (jwk), alg, signCount }
function verifyRegistration({ attestationObject, clientDataJSON }, expected) {
  checkClientData(fromB64u(clientDataJSON), { type: 'webauthn.create', ...expected });
  const { value: att } = cborDecode(fromB64u(attestationObject));
  if (!(att instanceof Map) || !Buffer.isBuffer(att.get('authData'))) throw falha('atestacao');
  const auth = parseAuthData(att.get('authData'));
  checkRpId(auth, expected.rpId);
  if (!auth.at || !auth.credentialId) throw falha('semCredencial');
  const { alg, jwk } = coseToJwk(auth.cosePublicKey);
  crypto.createPublicKey({ key: jwk, format: 'jwk' }); // valida a chave
  return { id: b64u(auth.credentialId), publicKey: jwk, alg, signCount: auth.signCount, uv: auth.uv };
}

// Autenticação: verifica a assinatura; devolve o novo signCount
function verifyAssertion({ authenticatorData, clientDataJSON, signature }, credential, expected) {
  const cdBuf = fromB64u(clientDataJSON);
  checkClientData(cdBuf, { type: 'webauthn.get', ...expected });
  const authBuf = fromB64u(authenticatorData);
  const auth = parseAuthData(authBuf);
  checkRpId(auth, expected.rpId);
  const data = Buffer.concat([authBuf, crypto.createHash('sha256').update(cdBuf).digest()]);
  const key = crypto.createPublicKey({ key: credential.publicKey, format: 'jwk' });
  const ok = crypto.verify('sha256', data, credential.alg === -257 ? { key, padding: crypto.constants.RSA_PKCS1_PADDING } : key, fromB64u(signature));
  if (!ok) throw falha('assinatura');
  // Contador: se algum for > 0, tem de aumentar; senão pode ser uma passkey clonada (também se voltar a 0).
  // As passkeys sincronizadas (iCloud, Google) mandam sempre 0 e ficam de fora.
  const before = Number(credential.signCount) || 0;
  if ((auth.signCount > 0 || before > 0) && auth.signCount <= before) throw falha('contador');
  return { signCount: auth.signCount, uv: auth.uv };
}

module.exports = { cborDecode, verifyRegistration, verifyAssertion, newChallenge, b64u, fromB64u };
