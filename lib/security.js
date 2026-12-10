'use strict';
// Segundo fator (TOTP, passkeys, códigos de recuperação) e registo de sessões.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const totp = require('./totp');
const { ipKey } = require('./limiter');
const { httpError } = require('./erro');

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// idleTtl: ms sem atividade ao fim dos quais uma sessão deixa de valer (0 = só conta a validade normal)
function createSecurity(DATA_DIR, { idleTtl = 0 } = {}) {
  const SEC_FILE = path.join(DATA_DIR, '.markton-seguranca.json');
  const SESS_FILE = path.join(DATA_DIR, '.markton-sessoes.json');
  const DEV_FILE = path.join(DATA_DIR, '.markton-dispositivos.json');
  let sec = null;
  let sessions = new Map(); // jti -> { created, exp, lastSeen, ua, ip, via }
  let devices = new Map(); // id -> { created, exp, lastUsed, ua } (dispositivos lembrados)
  let writing = Promise.resolve();

  async function writeAtomic(file, data) {
    const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    await fs.writeFile(tmp, data, { mode: 0o600 });
    await fs.rename(tmp, file);
  }
  const queue = (fn) => { writing = writing.catch(() => {}).then(fn); return writing; };
  const saveSec = () => queue(() => writeAtomic(SEC_FILE, JSON.stringify(sec)));
  const saveSessions = () => queue(() => writeAtomic(SESS_FILE, JSON.stringify(Object.fromEntries(sessions))));
  const saveDevices = () => queue(() => writeAtomic(DEV_FILE, JSON.stringify(Object.fromEntries(devices))));

  async function load() {
    try { sec = JSON.parse(await fs.readFile(SEC_FILE, 'utf8')); } catch { sec = {}; }
    sec.passkeys ||= [];
    sec.recovery ||= [];
    try {
      const raw = JSON.parse(await fs.readFile(SESS_FILE, 'utf8'));
      const now = Date.now();
      sessions = new Map(Object.entries(raw).filter(([, v]) => alive(v, now)));
    } catch { sessions = new Map(); }
    try {
      const raw = JSON.parse(await fs.readFile(DEV_FILE, 'utf8'));
      const now = Date.now();
      devices = new Map(Object.entries(raw).filter(([, v]) => v.exp > now));
    } catch { devices = new Map(); }
  }

  /* ---------- Estado ---------- */

  const mfaEnabled = () => Boolean((sec.totp && sec.totp.enabled) || sec.passkeys.length);
  const methods = () => ({ totp: Boolean(sec.totp && sec.totp.enabled), passkey: sec.passkeys.length > 0, recovery: sec.recovery.some((r) => !r.used) });

  /* ---------- TOTP ---------- */

  function totpStart(account) {
    const secret = totp.generateSecret();
    sec.pendingTotp = { secret, created: Date.now() };
    return saveSec().then(() => ({ secret, uri: totp.otpauthUri(secret, { issuer: 'Markton', account }) }));
  }

  async function totpActivate(code) {
    const p = sec.pendingTotp;
    if (!p || Date.now() - p.created > 15 * 60 * 1000) throw httpError(400, 'erro.recomecarAutenticadora');
    const ctr = totp.verify(p.secret, code);
    if (ctr === null) throw httpError(400, 'erro.codigoIncorretoHora');
    sec.totp = { secret: p.secret, enabled: true, lastCounter: ctr, created: Date.now() };
    delete sec.pendingTotp;
    const codes = sec.recovery.some((r) => !r.used) ? null : newRecoveryCodesUnsaved();
    await saveSec();
    return { recovery: codes };
  }

  async function totpDisable() {
    delete sec.totp;
    delete sec.pendingTotp;
    if (!mfaEnabled()) sec.recovery = [];
    await saveSec();
  }

  async function totpCheck(code) {
    if (!sec.totp || !sec.totp.enabled) return false;
    const ctr = totp.verify(sec.totp.secret, code, { lastCounter: sec.totp.lastCounter ?? -1 });
    if (ctr === null) return false;
    sec.totp.lastCounter = ctr; // o mesmo código não serve duas vezes
    await saveSec();
    return true;
  }

  /* ---------- Códigos de recuperação ---------- */

  const groups = (raw) => raw.match(/.{4}/g).join('-'); // abcd-efgh-…
  function newRecoveryCodesUnsaved() {
    const codes = [];
    for (let i = 0; i < 10; i++) {
      // 80 bits (16 caracteres): nem com o ficheiro de segurança na mão se adivinham a partir do hash
      codes.push(groups(totp.base32Encode(crypto.randomBytes(10)).toLowerCase()));
    }
    sec.recovery = codes.map((c) => ({ hash: sha256(c), used: false, bits: 80 }));
    return codes;
  }
  async function newRecoveryCodes() {
    if (!mfaEnabled()) throw httpError(400, 'erro.ativaSegundoFator');
    const codes = newRecoveryCodesUnsaved();
    await saveSec();
    return codes;
  }
  async function recoveryCheck(code) {
    // com ou sem hífenes e espaços; 16 caracteres, ou 8 nos códigos gerados antes (valem até gerares novos)
    const c = String(code || '').toLowerCase().replace(/[\s-]/g, '');
    if (!/^(?:[a-z2-7]{8}|[a-z2-7]{16})$/.test(c)) return false;
    const h = sha256(groups(c));
    const r = sec.recovery.find((x) => !x.used && crypto.timingSafeEqual(Buffer.from(x.hash), Buffer.from(h)));
    if (!r) return false;
    r.used = true;
    await saveSec();
    return true;
  }

  /* ---------- Passkeys ---------- */

  const passkeyList = () => sec.passkeys.map((p) => ({ id: p.id, name: p.name, created: p.created, lastUsed: p.lastUsed || null }));
  const TRANSPORTS = new Set(['internal', 'hybrid', 'usb', 'nfc', 'ble', 'smart-card']);
  // Para allowCredentials: com os transportes conhecidos o browser vai direto ao autenticador certo
  const passkeyAllow = () => sec.passkeys.map((p) => (p.transports && p.transports.length ? { type: 'public-key', id: p.id, transports: p.transports } : { type: 'public-key', id: p.id }));
  const passkeyById = (id) => sec.passkeys.find((p) => p.id === id);
  async function passkeyAdd(cred, name) {
    if (passkeyById(cred.id)) throw httpError(409, 'erro.passkeyJaRegistada');
    if (sec.passkeys.length >= 20) throw httpError(400, 'erro.limitePasskeys');
    const transports = Array.isArray(cred.transports) ? [...new Set(cred.transports.filter((t) => TRANSPORTS.has(t)))] : [];
    sec.passkeys.push({ id: cred.id, publicKey: cred.publicKey, alg: cred.alg, signCount: cred.signCount, transports, name: String(name || 'Passkey').slice(0, 60), created: Date.now() });
    const codes = sec.recovery.some((r) => !r.used) ? null : newRecoveryCodesUnsaved();
    await saveSec();
    return { recovery: codes };
  }
  async function passkeyUsed(id, signCount) {
    const p = passkeyById(id);
    if (!p) return;
    p.signCount = signCount;
    p.lastUsed = Date.now();
    await saveSec();
  }
  async function passkeyRemove(id) {
    const before = sec.passkeys.length;
    sec.passkeys = sec.passkeys.filter((p) => p.id !== id);
    if (sec.passkeys.length === before) throw httpError(404, 'erro.passkeyNaoEncontrada');
    if (!mfaEnabled()) sec.recovery = [];
    await saveSec();
  }

  /* ---------- Sessões ---------- */

  const sessionId = (jti) => sha256(jti).slice(0, 16);
  async function sessionAdd(jti, info) {
    sessions.set(jti, { created: Date.now(), lastSeen: Date.now(), ...info });
    await saveSessions();
  }
  // Dentro da validade e, se houver prazo de inatividade, usada há menos tempo do que esse prazo
  const alive = (s, now = Date.now()) => s.exp > now && (!idleTtl || now - (s.lastSeen || s.created || 0) <= idleTtl);
  const sessionValid = (jti) => {
    const s = sessions.get(jti);
    if (!s) return false;
    if (alive(s)) return true;
    // expirou: sai já do registo (deixa de aparecer na lista e de contar como rede conhecida)
    sessions.delete(jti);
    saveSessions().catch(() => {});
    return false;
  };
  let touchTimer = null;
  function sessionTouch(jti, ip) {
    const s = sessions.get(jti);
    if (!s) return;
    const now = Date.now();
    // a atividade regista-se no máximo uma vez por minuto (ou mais vezes, se o prazo de inatividade for curto)
    if (now - s.lastSeen < (idleTtl ? Math.min(60000, idleTtl / 10) : 60000) && s.ip === ip) return;
    s.lastSeen = now;
    s.ip = ip;
    if (!touchTimer) touchTimer = setTimeout(() => { touchTimer = null; saveSessions().catch(() => {}); }, 30000);
  }
  // Há alguma sessão aberta nesta rede (o mesmo IP, ou o mesmo /64 em IPv6)?
  function sessionFromNetwork(ip) {
    const k = ipKey(ip);
    if (!k) return false;
    const now = Date.now();
    for (const s of sessions.values()) if (alive(s, now) && s.ip && ipKey(s.ip) === k) return true;
    return false;
  }
  async function sessionRemove(jti) { if (sessions.delete(jti)) await saveSessions(); }
  async function sessionRemoveById(id) {
    for (const k of sessions.keys()) if (sessionId(k) === id) { sessions.delete(k); await saveSessions(); return true; }
    return false;
  }
  async function sessionRemoveOthers(keepJti) {
    let n = 0;
    for (const k of [...sessions.keys()]) if (k !== keepJti) { sessions.delete(k); n++; }
    await saveSessions();
    return n;
  }
  function sessionList(currentJti) {
    const now = Date.now();
    return [...sessions.entries()].filter(([, s]) => alive(s, now))
      .map(([jti, s]) => ({ id: sessionId(jti), created: s.created, lastSeen: s.lastSeen, exp: idleTtl ? Math.min(s.exp, s.lastSeen + idleTtl) : s.exp, ua: s.ua || '', ip: s.ip || '', via: s.via || 'password', current: jti === currentJti }))
      .sort((a, b) => b.lastSeen - a.lastSeen);
  }
  /* ---------- Dispositivos lembrados ("Lembrar-me") ---------- */

  async function deviceAdd(id, info) {
    devices.set(id, { created: Date.now(), lastUsed: null, ...info });
    await saveDevices();
  }
  const deviceValid = (id) => {
    const d = devices.get(id);
    return Boolean(d && d.exp > Date.now());
  };
  async function deviceUsed(id) {
    const d = devices.get(id);
    if (!d) return;
    d.lastUsed = Date.now();
    await saveDevices();
  }
  async function deviceRemove(id) { if (devices.delete(id)) await saveDevices(); }
  async function deviceRemoveAll() { const n = devices.size; devices.clear(); await saveDevices(); return n; }
  function deviceList(currentId) {
    const now = Date.now();
    return [...devices.entries()].filter(([, d]) => d.exp > now)
      .map(([id, d]) => ({ id, created: d.created, exp: d.exp, lastUsed: d.lastUsed, ua: d.ua || '', current: id === currentId }))
      .sort((a, b) => (b.lastUsed || b.created) - (a.lastUsed || a.created));
  }

  /* ---------- Conta nova (assistente do primeiro arranque) ---------- */

  // Esquece o segundo fator, as sessões e os dispositivos lembrados de uma conta que já não existe (a pasta de dados
  // pode vir de outra instalação, ou o dono apagou a conta para a criar outra vez). Devolve se havia alguma coisa.
  async function reset() {
    const havia = mfaEnabled() || sessions.size > 0 || devices.size > 0;
    sec = { passkeys: [], recovery: [] };
    sessions = new Map();
    devices = new Map();
    await Promise.all([saveSec(), saveSessions(), saveDevices()]);
    return havia;
  }

  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [k, s] of sessions) if (s.exp <= now) { sessions.delete(k); changed = true; }
    if (changed) saveSessions().catch(() => {});
    let dchanged = false;
    for (const [k, d] of devices) if (d.exp <= now) { devices.delete(k); dchanged = true; }
    if (dchanged) saveDevices().catch(() => {});
  }, 3600 * 1000).unref();

  return {
    load, mfaEnabled, methods,
    totpStart, totpActivate, totpDisable, totpCheck,
    newRecoveryCodes, recoveryCheck, recoveryLeft: () => sec.recovery.filter((r) => !r.used).length,
    // códigos por usar do formato antigo (40 bits): as Definições sugerem gerar novos
    recoveryOld: () => sec.recovery.filter((r) => !r.used && r.bits !== 80).length,
    passkeyList, passkeyById, passkeyAllow, passkeyAdd, passkeyUsed, passkeyRemove,
    sessionAdd, sessionValid, sessionTouch, sessionRemove, sessionRemoveById, sessionRemoveOthers, sessionList, sessionId, sessionFromNetwork,
    deviceAdd, deviceValid, deviceUsed, deviceRemove, deviceRemoveAll, deviceList,
    reset,
    flush: () => saveSessions()
  };
}

module.exports = { createSecurity };
