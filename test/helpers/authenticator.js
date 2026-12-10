'use strict';
// Autenticador WebAuthn simulado (ES256) para testar o servidor sem browser.
const crypto = require('node:crypto');

// Codificador CBOR mínimo (inteiros, bytes, texto, mapas)
function cbor(v) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    if (n < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
    const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b;
  };
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v, 'utf8'); return Buffer.concat([head(3, b.length), b]); }
  if (v instanceof Map) {
    const parts = [head(5, v.size)];
    for (const [k, x] of v) parts.push(cbor(k), cbor(x));
    return Buffer.concat(parts);
  }
  throw new Error('tipo CBOR não suportado no teste');
}

const b64u = (b) => Buffer.from(b).toString('base64url');
const sha = (b) => crypto.createHash('sha256').update(b).digest();

// `saved` (o que export() deu): o mesmo autenticador, com a mesma chave, noutro processo (os dados de teste da Folha)
function createAuthenticator(saved) {
  const { privateKey, publicKey } = saved
    ? { privateKey: crypto.createPrivateKey({ key: saved.jwk, format: 'jwk' }), publicKey: crypto.createPublicKey({ key: saved.jwk, format: 'jwk' }) }
    : crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = saved ? Buffer.from(saved.id, 'base64url') : crypto.randomBytes(16);
  let counter = saved ? saved.counter : 0;
  const clientData = (type, challenge, origin) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

  return {
    id: b64u(credId),
    export: () => ({ id: b64u(credId), counter, jwk: privateKey.export({ format: 'jwk' }) }),
    create({ challenge, rpId, origin, flags = 0x45 }) {
      const cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]);
      const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
      const authData = Buffer.concat([sha(rpId), Buffer.from([flags]), Buffer.alloc(4), Buffer.alloc(16), len, credId, cbor(cose)]);
      const att = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
      return { attestationObject: b64u(att), clientDataJSON: b64u(clientData('webauthn.create', challenge, origin)) };
    },
    get({ challenge, rpId, origin, flags = 0x05, sameCounter = false }) {
      if (!sameCounter) counter++;
      const cnt = Buffer.alloc(4); cnt.writeUInt32BE(counter);
      const authData = Buffer.concat([sha(rpId), Buffer.from([flags]), cnt]);
      const cd = clientData('webauthn.get', challenge, origin);
      const signature = crypto.sign('sha256', Buffer.concat([authData, sha(cd)]), privateKey);
      return { id: b64u(credId), authenticatorData: b64u(authData), clientDataJSON: b64u(cd), signature: b64u(signature) };
    }
  };
}

module.exports = { cbor, createAuthenticator };
