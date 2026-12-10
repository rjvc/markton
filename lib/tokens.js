'use strict';
// Tokens de API (Definições → Integrações): dão aos agentes do dono acesso à API (/api/v1) e ao servidor MCP (/mcp).
// O token só é mostrado ao criar. No servidor fica o hash SHA-256: o token tem 256 bits aleatórios, por isso
// não se adivinha a partir do hash, nem com o ficheiro na mão (uma password precisa de scrypt; isto não).
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const PREFIX = 'markton_';
// Os tokens criados quando a app se chamava Folha começam por folha_ e continuam a valer (no ficheiro está o hash do
// token inteiro, prefixo incluído)
const TOKEN_RE = /^(?:markton|folha)_[a-f0-9]{64}$/;
const SCOPES = ['read', 'write']; // só leitura | leitura e escrita
const MAX = 20;

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const { httpError } = require('./erro');

function createTokens(DATA_DIR) {
  const FILE = path.join(DATA_DIR, '.markton-tokens.json');
  let tokens = []; // { id, name, scope, hash, created, lastUsed, pv, espaco? } (espaco: o id do espaço a que está limitado)
  let writing = Promise.resolve();
  let touchTimer = null;

  async function writeAtomic(file, data) {
    const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    await fs.writeFile(tmp, data, { mode: 0o600 });
    await fs.rename(tmp, file);
  }
  const save = () => { writing = writing.catch(() => {}).then(() => writeAtomic(FILE, JSON.stringify({ tokens }))); return writing; };

  async function load() {
    try {
      const raw = JSON.parse(await fs.readFile(FILE, 'utf8'));
      tokens = (Array.isArray(raw.tokens) ? raw.tokens : []).filter((t) => t && typeof t.id === 'string' && typeof t.hash === 'string' && SCOPES.includes(t.scope));
    } catch { tokens = []; }
  }

  const cleanName = (raw) => String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const pub = (t) => ({ id: t.id, name: t.name, scope: t.scope, created: t.created, lastUsed: t.lastUsed || null, espaco: t.espaco || null });

  // pv: a versão da password quando o token foi criado. Como as sessões e os dispositivos lembrados,
  // um token deixa de valer quando o utilizador ou a password mudam.
  // espaco: o id de um espaço (o token só vê e escreve nesse espaço), ou null (todos os espaços)
  async function create({ name, scope, pv, espaco = null }) {
    const n = cleanName(name);
    if (!n) throw httpError(400, 'erro.tokenSemNome');
    if (!SCOPES.includes(scope)) throw httpError(400, 'erro.permissaoInvalida');
    tokens = tokens.filter((t) => t.pv === pv); // os de uma password antiga já não valem: saem do ficheiro
    if (tokens.length >= MAX) throw httpError(400, 'erro.limiteTokens', { max: MAX });
    const token = PREFIX + crypto.randomBytes(32).toString('hex');
    if (espaco !== null && (typeof espaco !== 'string' || !/^(principal|e[0-9a-f]{16})$/.test(espaco))) throw httpError(400, 'erro.espacoInvalido');
    const rec = { id: crypto.randomBytes(9).toString('base64url'), name: n, scope, hash: sha256(token), created: Date.now(), lastUsed: null, pv, ...(espaco ? { espaco } : {}) };
    tokens.push(rec);
    await save();
    return { ...pub(rec), token };
  }

  // O registo do token, ou null se não existir, tiver sido revogado ou for de uma password antiga
  function verify(raw, pv) {
    if (typeof raw !== 'string' || !TOKEN_RE.test(raw)) return null;
    const h = Buffer.from(sha256(raw));
    let found = null;
    for (const t of tokens) {
      const x = Buffer.from(t.hash);
      if (x.length === h.length && crypto.timingSafeEqual(x, h) && t.pv === pv) found = t;
    }
    return found ? { id: found.id, name: found.name, scope: found.scope, espaco: found.espaco || null } : null;
  }

  // Última utilização: fica logo em memória (é o que a lista mostra) e vai para o disco no máximo de 30 em 30 s
  function touch(id) {
    const t = tokens.find((x) => x.id === id);
    if (!t) return;
    t.lastUsed = Date.now();
    if (!touchTimer) {
      touchTimer = setTimeout(() => { touchTimer = null; save().catch(() => {}); }, 30000);
      touchTimer.unref();
    }
  }

  async function revoke(id) {
    const before = tokens.length;
    tokens = tokens.filter((t) => t.id !== id);
    if (tokens.length === before) throw httpError(404, 'erro.tokenNaoEncontrado');
    await save();
  }

  // Apaga os tokens que já não valem (a password mudou). Devolve quantos saíram.
  async function prune(pv) {
    const before = tokens.length;
    tokens = tokens.filter((t) => t.pv === pv);
    if (tokens.length !== before) await save();
    return before - tokens.length;
  }

  const list = (pv) => tokens.filter((t) => t.pv === pv).map(pub).sort((a, b) => b.created - a.created);

  function flush() {
    if (!touchTimer) return writing;
    clearTimeout(touchTimer);
    touchTimer = null;
    return save();
  }

  return { load, create, verify, touch, revoke, prune, list, flush, MAX, FILE };
}

module.exports = { createTokens, TOKEN_RE };
