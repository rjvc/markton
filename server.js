'use strict';
// Markton: editor de Markdown self-hosted. Sem dependências externas.
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { createStore } = require('./lib/store');
const espacos = require('./public/js/espacos.js');
const { zipWriter } = require('./lib/zip');
const { createRestore } = require('./lib/restauro');
const { createGitSource, checkUrl, basicOf } = require('./lib/restauro-git');
const { createBackupConfig } = require('./lib/backup-config');
const { createSecurity } = require('./lib/security');
const { createBackup } = require('./lib/backup');
const webauthn = require('./lib/webauthn');
const { createLimiter, createRate } = require('./lib/limiter');
const { createTokens } = require('./lib/tokens');
const { createNotas } = require('./lib/notas');
const { createMcp } = require('./lib/mcp');
const { migrarDados } = require('./lib/migrar');
const { createRoutes } = require('./lib/api-rotas');
const { buildOpenapi } = require('./lib/openapi');
const { aplicarNomesAntigos } = require('./lib/ambiente');
const { createSetup, createWizardState } = require('./lib/configurar');
const { verificarPersistencia } = require('./lib/persistencia');
const I18N = require('./public/js/i18n.js');
const { httpError, mensagem } = require('./lib/erro');

// As variáveis com nomes antigos (em português) passam aos nomes novos, com um aviso no log (lib/ambiente.js)
for (const aviso of aplicarNomesAntigos(process.env)) console.warn(aviso);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || '/data');
const PUBLIC_DIR = path.join(__dirname, 'public');
// A conta: AUTH_USER e AUTH_PASS no ambiente ou, sem eles, a criada no assistente do primeiro arranque
// (.markton-password.json, com o utilizador e o hash da password). Sem nenhuma das duas, o servidor arranca em modo
// de configuração (ver SETUP).
const ENV_USER = process.env.AUTH_USER || '';
// (Coolify, instalações de antes do assistente: a password era a que o Coolify gerou, SERVICE_PASSWORD_MARKTON. Só
// vale com AUTH_USER e sem AUTH_PASS; sozinha, numa instalação nova, não conta: abre-se o assistente.)
const AUTH_PASS = process.env.AUTH_PASS || (ENV_USER ? process.env.SERVICE_PASSWORD_MARKTON || '' : '');
const ENV_AUTH = Boolean(ENV_USER && AUTH_PASS);
let AUTH_USER = ENV_USER;
const ALLOW_NO_AUTH = process.env.ALLOW_NO_AUTH === 'true';
const MAX_BODY = 5 * 1024 * 1024;
// Mudar o nome, mover ou restaurar uma pasta com notas cifradas leva os ficheiros cifrados de novo (ver cipherFiles)
const MAX_MOVE_BODY = 50 * 1024 * 1024;
const MAX_LOGIN_BODY = 4 * 1024;
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000; // 1 semana
const COOKIE_SECURE = (process.env.COOKIE_SECURE || 'auto').toLowerCase(); // auto | true | false
// Atrás de um proxy (Traefik no Coolify): TRUST_PROXY=true. Desligado por omissão: sem um proxy à frente, o
// X-Forwarded-For (e o -Proto e o -Host) seria escolhido por quem faz o pedido e anulava o limite de tentativas por rede.
const TRUST_PROXY = process.env.TRUST_PROXY === 'true';
const SECRET_FILE = path.join(DATA_DIR, '.markton-secret');
let AUTH_ON = ENV_AUTH;
// Modo de configuração: não há conta (nem as variáveis nem o ficheiro da password) e o login não está desligado com
// ALLOW_NO_AUTH. Todas as páginas levam ao assistente (/configurar) e a API responde 503 até a conta ser criada.
let SETUP = false;
// Emergência: perdeste o telemóvel e os códigos de recuperação -> DISABLE_2FA=true, entra, reconfigura, remove a variável
const DISABLE_2FA = process.env.DISABLE_2FA === 'true';
// A pasta de dados num volume que sobrevive a um deploy novo (lib/persistencia.js). Sem ele, o assistente não cria a
// conta: só com a escolha explícita «Continuar só para testar», guardada em DADOS_EFEMEROS_FILE, na própria pasta (que
// um deploy novo esvazia: o bloqueio volta, e ainda bem). Com conta, só se avisa (registos e Definições › Dados e
// backup). ALLOW_EPHEMERAL_DATA=true salta o bloqueio (testes, CI, uma instalação só para experimentar).
const ALLOW_EPHEMERAL_DATA = process.env.ALLOW_EPHEMERAL_DATA === 'true';
const DADOS_EFEMEROS_FILE = path.join(DATA_DIR, '.markton-dados-efemeros.json');
let PERSISTENCIA = { verificado: false, persistente: true, motivo: 'por-verificar' };
let EFEMERO_ACEITE = null; // (ms) quando se escolheu, no assistente, continuar só para testar
const README_DADOS = 'https://github.com/rjvc/markton#keep-the-data-on-a-volume';
const REMEMBER_TTL = Math.max(1, Number(process.env.REMEMBER_DAYS || 30)) * 24 * 3600 * 1000;
// Dias sem atividade ao fim dos quais uma sessão termina (0 ou vazio = desligado: só conta a semana de validade)
const IDLE_DAYS = Number(process.env.SESSION_IDLE_DAYS || 0);
if (!Number.isFinite(IDLE_DAYS) || IDLE_DAYS < 0) {
  console.error('SESSION_IDLE_DAYS tem de ser um número de dias (0 = desligado).');
  process.exit(1);
}
const IDLE_TTL = Math.round(IDLE_DAYS * 24 * 3600 * 1000);
// Pedidos por minuto que cada token de API pode fazer (API e MCP; num lote MCP conta cada mensagem)
const API_RATE = (() => { const n = Number(process.env.API_REQUESTS_PER_MIN); return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 120; })();
// MB que cada token pode enviar por minuto (o corpo dos pedidos): sem isto, 120 notas de 5 MB por minuto enchiam o disco
// (no mínimo 5, o tamanho máximo de uma nota)
const API_MB = (() => { const n = Number(process.env.API_MB_PER_MIN); return Number.isFinite(n) && n > 0 ? Math.max(5, n) : 20; })();
// Espaço livre mínimo no disco dos dados: abaixo disto, os agentes deixam de poder escrever (507). 0 = sem limite.
// A app (o dono) continua a poder gravar.
const DISK_MIN = (() => { const n = Number(process.env.DISK_MIN_MB); return (Number.isFinite(n) && n >= 0 ? n : 256) * 1024 * 1024; })();
// HSTS também para os subdomínios: só com pedido explícito (com a app no domínio de topo, forçava HTTPS em todos)
const HSTS = 'max-age=31536000' + (process.env.HSTS_SUBDOMAINS === 'true' ? '; includeSubDomains' : '');
const TRASH_DAYS = process.env.TRASH_DAYS === undefined ? 30 : Math.max(0, Number(process.env.TRASH_DAYS) || 0);
// Endereço público fixo (ex.: https://notes.example.com): a origem aceite e a das passkeys deixam de vir do pedido
const PUBLIC_URL = (() => {
  const raw = (process.env.PUBLIC_URL || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error();
    return u;
  } catch {
    console.error('PUBLIC_URL inválido. Usa o endereço completo, por exemplo https://notes.example.com');
    return process.exit(1);
  }
})();
// Uma password curta cai com as tentativas que o limite global ainda deixa fazer (cerca de 4 800 por dia):
// o servidor não arranca com menos de 12 caracteres (o mesmo mínimo de «Mudar password» na app)
const PASS_MIN = 12;
if ((ENV_USER || AUTH_PASS) && !ENV_AUTH) {
  console.error('Define AUTH_USER e AUTH_PASS (os dois) ou nenhum: sem eles, a conta cria-se no browser, no primeiro arranque.');
  process.exit(1);
}
if (ENV_AUTH && AUTH_PASS.length < PASS_MIN) {
  console.error(`AUTH_PASS tem de ter pelo menos ${PASS_MIN} caracteres (tem ${AUTH_PASS.length}). Usa uma password mais longa, por exemplo gerada com: openssl rand -base64 24`);
  process.exit(1);
}

// Nota de boas-vindas semeada no primeiro arranque (caderno vazio), em inglês ou em português. Com WELCOME_LANG (en ou
// pt-PT) é dessa língua e semeia-se ao arrancar; sem ela, segue a língua da app: espera pelo primeiro pedido com sessão
// e sai na língua de quem entra (a das Definições ou a do browser; ver seedWelcome).
// Os textos estão em welcome/<língua>.md; o título da nota é o da língua.
const WELCOMES = { en: { file: 'en.md', title: 'Welcome' }, 'pt-pt': { file: 'pt-PT.md', title: 'Bem-vindo' } }; // i18n: fixo
const WELCOME = (() => {
  const raw = (process.env.WELCOME_LANG || '').trim().toLowerCase();
  if (!raw) return null;
  const lang = raw === 'pt' ? 'pt-pt' : raw;
  if (WELCOMES[lang]) return WELCOMES[lang];
  console.warn(`WELCOME_LANG inválido (${raw}): usa en ou pt-PT. Fica en.`);
  return WELCOMES.en;
})();
// Sem autenticação (ALLOW_NO_AUTH): aviso bem visível no log ao arrancar; a app mostra um aviso fixo no topo
const NO_AUTH_WARNING = [
  '!'.repeat(72),
  '!! WARNING: authentication is OFF (ALLOW_NO_AUTH=true).',
  '!! Anyone who can reach this server can read, change and delete every note.',
  '!! Only use this on a trusted local machine. Set AUTH_USER and AUTH_PASS to turn login on.',
  // contra DNS rebinding (ver hostAllowed): os pedidos para outros nomes recebem 421
  '!! Only requests for localhost' + (PUBLIC_URL ? ' or ' + PUBLIC_URL.host : '') + ' are answered; set PUBLIC_URL to use another address.',
  '!'.repeat(72)
].join('\n');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};

// externalImages: false tira as imagens de outros sites (definição "Imagens de outros sites: nunca")
const csp = (externalImages) => [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:" + (externalImages ? ' https:' : ''),
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-src 'self'", // só os PDFs anexados (servidos com frame-ancestors 'self')
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'"
].join('; ');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'Content-Security-Policy': csp(true)
};

// Comparação em tempo constante
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/* ---------- Limite de tentativas de login ---------- */

// Por rede (IP; em IPv6 o /64), global para quem não é conhecido, e por conta nos códigos do segundo fator
const limiter = createLimiter();
// API e MCP: tokens errados contam por rede, com as regras do login (5 falhas fecham 15 minutos), mas num contador
// à parte: um agente com um token antigo não fecha o login ao dono, nem o login falhado fecha a API aos agentes.
const API_LOCK = { perIp: 5, window: 15 * 60 * 1000 };
const apiLimiter = createLimiter(API_LOCK);
const apiRate = createRate({ max: API_RATE, window: 60 * 1000 });
const apiBytes = createRate({ max: API_MB * 1024 * 1024, window: 60 * 1000 });
setInterval(() => { limiter.sweep(); apiLimiter.sweep(); apiRate.sweep(); apiBytes.sweep(); }, 60 * 1000).unref();

// Com TRUST_PROXY (atrás de um proxy, Traefik no Coolify), o último IP de X-Forwarded-For é o que o proxy viu.
// Os anteriores podem ser falsificados pelo cliente, por isso são ignorados. Sem TRUST_PROXY, conta só a ligação.
function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (TRUST_PROXY && fwd) {
    const list = String(fwd).split(',').map((s) => s.trim()).filter(Boolean);
    if (list.length) return list[list.length - 1];
  }
  return req.socket.remoteAddress || '';
}

function isHttps(req) {
  if (COOKIE_SECURE === 'true') return true;
  if (COOKIE_SECURE === 'false') return false;
  if (PUBLIC_URL) return PUBLIC_URL.protocol === 'https:';
  if (req.socket.encrypted) return true;
  return TRUST_PROXY && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

/* ---------- Sessões: token assinado com HMAC, válido 7 dias, em cookie HttpOnly ---------- */

let SECRET = null;
let PASS_VERSION = '';
// Password mudada na app, ou conta criada no assistente: hash scrypt em .markton-password.json, que vale em vez de
// AUTH_PASS. Guarda também uma marca do AUTH_PASS dessa altura: se AUTH_PASS mudar no servidor, volta a valer AUTH_PASS
// (para repor). A marca é um hash scrypt com sal próprio: não depende da chave das sessões (mudar SESSION_SECRET não
// repõe a password). Guarda ainda o utilizador: sem AUTH_USER e AUTH_PASS no ambiente, a conta é a do ficheiro.
const PASS_FILE = path.join(DATA_DIR, '.markton-password.json');
let STORED_PASS = null; // { user, salt, hash, p, env, envSalt, changed }
// N=2^14, r=8, p=5: o custo recomendado pela OWASP sem passar dos 16 MB de memória por tentativa
const SCRYPT_P = 5;
const scrypt = (pass, salt, p = 1) => new Promise((resolve, reject) => crypto.scrypt(String(pass), Buffer.from(salt, 'base64url'), 32, { N: 16384, r: 8, p }, (e, k) => (e ? reject(e) : resolve(k))));
const envMark = async (salt) => (await scrypt('env\0' + AUTH_PASS, salt, SCRYPT_P)).toString('base64url');
// Marca antiga (dependia da chave das sessões): só serve para converter os ficheiros que já existem
const legacyEnvMark = () => crypto.createHmac('sha256', SECRET).update('env\0' + AUTH_PASS).digest('base64url').slice(0, 22);
async function writePassFile(rec) {
  const tmp = PASS_FILE + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(rec), { mode: 0o600 });
  await fs.rename(tmp, PASS_FILE);
}
async function checkPass(pass) {
  if (!STORED_PASS) return safeEqual(String(pass), AUTH_PASS);
  const got = await scrypt(pass, STORED_PASS.salt, STORED_PASS.p || 1);
  const want = Buffer.from(STORED_PASS.hash, 'base64url');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
function computePassVersion() {
  // Mudar o utilizador ou a password invalida todas as sessões existentes
  PASS_VERSION = crypto.createHmac('sha256', SECRET).update(AUTH_USER + '\0' + (STORED_PASS ? 'h:' + STORED_PASS.hash : AUTH_PASS)).digest('base64url').slice(0, 16);
}
async function loadStoredPass() {
  STORED_PASS = null;
  let p = null;
  let existe = false;
  try { p = JSON.parse(await fs.readFile(PASS_FILE, 'utf8')); existe = true; } catch (e) { existe = e.code !== 'ENOENT'; }
  const valido = Boolean(p && typeof p.hash === 'string' && typeof p.salt === 'string');
  if (!ENV_AUTH) {
    // Sem as variáveis: a conta é a do ficheiro. Um ficheiro estragado, ou de uma instalação que tinha AUTH_USER e
    // AUTH_PASS e não guardava o utilizador, não abre o assistente (era deixar criar outra conta por cima): pára aqui.
    if (!existe) return;
    if (!valido || typeof p.user !== 'string' || !p.user) {
      console.error(`${PASS_FILE} existe, mas não tem uma conta que se possa usar sem AUTH_USER e AUTH_PASS (é de uma instalação que os tinha, ou está estragado). Define AUTH_USER e AUTH_PASS para entrar (a password do ambiente passa a valer), ou apaga o ficheiro para criar a conta outra vez no browser.`);
      process.exit(1);
    }
    STORED_PASS = p;
    AUTH_USER = p.user;
    AUTH_ON = true;
    return;
  }
  if (valido) {
    let same = false;
    if (typeof p.envSalt === 'string') same = safeEqual(String(p.env), await envMark(p.envSalt));
    else if (p.env === legacyEnvMark()) {
      // Ficheiro antigo: passa a ter a marca que não depende da chave das sessões
      same = true;
      p.envSalt = crypto.randomBytes(16).toString('base64url');
      p.env = await envMark(p.envSalt);
      await writePassFile(p);
    }
    // (com as variáveis, o utilizador é sempre o de AUTH_USER; o do ficheiro, que setStoredPass lá deixa, só conta se
    // as variáveis saírem do ambiente)
    if (same) STORED_PASS = p;
    else {
      console.log('AUTH_PASS mudou no servidor: volta a valer a password do ambiente (a mudada na app foi esquecida).');
      await fs.rm(PASS_FILE, { force: true });
    }
  }
}
async function setStoredPass(pass) {
  const salt = crypto.randomBytes(16).toString('base64url');
  const hash = (await scrypt(pass, salt, SCRYPT_P)).toString('base64url');
  const envSalt = crypto.randomBytes(16).toString('base64url');
  const rec = { user: AUTH_USER, salt, hash, p: SCRYPT_P, env: await envMark(envSalt), envSalt, changed: Date.now() };
  await writePassFile(rec);
  STORED_PASS = rec;
  computePassVersion();
}
const security = createSecurity(DATA_DIR, { idleTtl: IDLE_TTL });
const tokens = createTokens(DATA_DIR);

async function loadSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32) {
    SECRET = Buffer.from(process.env.SESSION_SECRET, 'utf8');
  } else {
    try {
      SECRET = Buffer.from((await fs.readFile(SECRET_FILE, 'utf8')).trim(), 'base64url');
    } catch { SECRET = null; }
    if (!SECRET || SECRET.length < 32) {
      SECRET = crypto.randomBytes(48);
      await fs.writeFile(SECRET_FILE, SECRET.toString('base64url'), { mode: 0o600 });
    }
  }
  await loadStoredPass();
  computePassVersion();
  await security.load();
  await tokens.load();
  await fs.rm(path.join(DATA_DIR, '.markton-revogadas.json'), { force: true }); // substituído pelo registo de sessões
}

const sign = (data) => crypto.createHmac('sha256', SECRET).update(data).digest('base64url');

function signPayload(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + sign(body);
}
function readSigned(token, maxLen = 1024) {
  if (typeof token !== 'string' || token.length > maxLen) return null;
  const dot = token.indexOf('.');
  if (dot < 1 || dot !== token.lastIndexOf('.')) return null;
  const body = token.slice(0, dot);
  const sig = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(sign(body));
  if (sig.length !== expected.length || !crypto.timingSafeEqual(sig, expected)) return null;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
}

function createToken(user, jti = crypto.randomBytes(16).toString('base64url')) {
  const now = Date.now();
  const payload = { u: user, iat: now, exp: now + SESSION_TTL, jti, pv: PASS_VERSION };
  return { token: signPayload(payload), payload };
}

function verifyToken(token) {
  const p = readSigned(token, 512);
  if (!p || p.t || typeof p.exp !== 'number' || p.exp <= Date.now()) return null;
  if (p.pv !== PASS_VERSION || !safeEqual(p.u, AUTH_USER)) return null;
  // Só valem sessões registadas (permite listar e terminar sessões)
  if (!security.sessionValid(p.jti)) return null;
  return p;
}

// Os cookies chamavam-se folha_sessao e folha_dispositivo quando a app se chamava Folha. Os antigos continuam a valer
// (lê-se o do nome novo e, sem ele, o do antigo), para ninguém ter de voltar a entrar; apagam-se quando o servidor
// escreve o novo, ao sair e ao esquecer o dispositivo.
const COOKIES = { sessao: ['markton_sessao', 'folha_sessao'], dispositivo: ['markton_dispositivo', 'folha_dispositivo'] };
const cookieNames = (req, kind) => COOKIES[kind].map((n) => (isHttps(req) ? '__Host-' + n : n));

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function makeCookie(req, name, value, maxAgeSec) {
  const attrs = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSec}`];
  if (isHttps(req)) attrs.push('Secure');
  return attrs.join('; ');
}
// O valor de um cookie (kind: 'sessao' ou 'dispositivo'): o do nome novo e, sem ele, o do antigo
const readCookieOf = (req, kind) => cookieNames(req, kind).map((n) => readCookie(req, n)).find((v) => v) ?? null;
// Os Set-Cookie de um cookie: com o nome novo e, se o pedido trouxer o antigo (ou se for para apagar), o antigo apagado
function cookiesOf(req, kind, value, maxAgeSec) {
  const [novo, antigo] = cookieNames(req, kind);
  const out = [makeCookie(req, novo, value, maxAgeSec)];
  if (value === '' || readCookie(req, antigo) !== null) out.push(makeCookie(req, antigo, '', 0));
  return out;
}
const sessionCookie = (req, value, maxAgeSec) => cookiesOf(req, 'sessao', value, maxAgeSec);

function getSession(req) {
  if (!AUTH_ON) return { u: null, exp: null };
  const s = verifyToken(readCookieOf(req, 'sessao'));
  if (s) security.sessionTouch(s.jti, clientIp(req));
  return s;
}

/* ---------- Dispositivo lembrado: nos próximos logins basta a passkey (com biometria/PIN) ---------- */

const deviceCookie = (req, value, maxAgeSec) => cookiesOf(req, 'dispositivo', value, maxAgeSec);
// Devolve o id do dispositivo se o cookie for válido, assinado, da password atual e ainda registado
function readDevice(req) {
  if (!AUTH_ON) return null;
  const d = readSigned(readCookieOf(req, 'dispositivo'), 512);
  if (!d || d.t !== 'dev' || typeof d.exp !== 'number' || d.exp <= Date.now() || d.pv !== PASS_VERSION) return null;
  return security.deviceValid(d.id) ? d.id : null;
}

// remember: true cria/renova o dispositivo lembrado; false esquece-o; undefined deixa como está
// jti: o identificador da sessão, quando quem chama precisa de o saber (o assistente; por omissão, um aleatório)
async function startSession(req, res, via, { remember, jti } = {}) {
  const { token, payload } = createToken(AUTH_USER, jti);
  const ua = String(req.headers['user-agent'] || '').slice(0, 200);
  await security.sessionAdd(payload.jti, { exp: payload.exp, ua, ip: clientIp(req), via });
  const cookies = sessionCookie(req, token, Math.floor(SESSION_TTL / 1000));
  if (remember === true) {
    const old = readDevice(req);
    if (old) await security.deviceRemove(old);
    const id = crypto.randomBytes(16).toString('base64url');
    const exp = Date.now() + REMEMBER_TTL;
    await security.deviceAdd(id, { exp, ua });
    cookies.push(...deviceCookie(req, signPayload({ t: 'dev', id, exp, pv: PASS_VERSION }), Math.floor(REMEMBER_TTL / 1000)));
  } else if (remember === false) {
    const old = readDevice(req);
    if (old) await security.deviceRemove(old);
    if (readCookieOf(req, 'dispositivo')) cookies.push(...deviceCookie(req, '', 0));
  }
  res.setHeader('Set-Cookie', cookies);
  return { user: payload.u, exp: payload.exp };
}

/* ---------- Segundo fator ---------- */

const TICKET_TTL = 5 * 60 * 1000;
const tickets = new Map(); // nonce -> { tries, used }
const challenges = new Map(); // desafio -> { purpose, exp, nonce }
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of challenges) if (v.exp < now) challenges.delete(k);
  for (const [k, v] of tickets) if (v.exp < now) tickets.delete(k);
}, 60000).unref();

// lock: bilhete do login fechado pelo limite global (ver handleLogin). ok: se a password estava certa; fica só no
// servidor (o bilhete assinado vai para o browser e não pode dizer se a password estava certa)
function newTicket(remember = false, { lock = false, ok = true } = {}) {
  const n = crypto.randomBytes(16).toString('base64url');
  const exp = Date.now() + TICKET_TTL;
  tickets.set(n, { tries: 0, used: false, exp, ok });
  return signPayload({ t: 'mfa', u: AUTH_USER, pv: PASS_VERSION, n, exp, r: Boolean(remember), ...(lock ? { l: true } : {}) });
}
function readTicket(raw) {
  const t = readSigned(raw);
  if (!t || t.t !== 'mfa' || t.exp <= Date.now() || t.pv !== PASS_VERSION) return null;
  const st = tickets.get(t.n);
  if (!st || st.used || st.tries >= 5) return null;
  return { ...t, st };
}

function rpInfo(req) {
  if (PUBLIC_URL) return { rpId: PUBLIC_URL.hostname.replace(/^\[|\]$/g, ''), origin: PUBLIC_URL.origin };
  const host = String((TRUST_PROXY && req.headers['x-forwarded-host']) || req.headers.host || '').split(',')[0].trim();
  const hostname = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return { rpId: hostname, origin: (isHttps(req) ? 'https://' : 'http://') + host };
}
function newChallenge(purpose, nonce = null) {
  const c = webauthn.newChallenge();
  challenges.set(c, { purpose, exp: Date.now() + 5 * 60 * 1000, nonce });
  return c;
}
function takeChallenge(clientDataJSON, purpose, nonce = null) {
  let c;
  try { c = JSON.parse(webauthn.fromB64u(clientDataJSON).toString('utf8')).challenge; } catch { return null; }
  const st = challenges.get(c);
  if (!st || st.purpose !== purpose || st.exp < Date.now() || (nonce && st.nonce !== nonce)) return null;
  challenges.delete(c);
  return c;
}

// Confirma a password antes de mudar definições de segurança (protege contra sessão roubada)
// Além do limite da rede, um limite por sessão, que não depende do IP: à 10.ª password errada, a sessão termina
// (quem tem um cookie roubado não fica a adivinhar a password à vontade, trocando de rede ou de X-Forwarded-For)
const CONFIRM_MAX = 10;
const confirmFails = new Map(); // jti da sessão -> passwords erradas seguidas
async function confirmPassword(req, pass, session) {
  const ip = clientIp(req);
  // Quem já tem sessão só fica sujeito ao limite da sua rede (e as suas falhas não fecham o login aos outros)
  if (limiter.blocked(ip, { known: true })) throw httpError(429, 'erro.demasiadasTentativasMais');
  if (!(await checkPass(String(pass || '')))) {
    limiter.fail(ip, { global: false });
    const n = (confirmFails.get(session.jti) || 0) + 1;
    if (n >= CONFIRM_MAX) {
      confirmFails.delete(session.jti);
      await security.sessionRemove(session.jti);
      console.warn(`Sessão terminada: ${CONFIRM_MAX} passwords erradas seguidas nas Definições (${ip})`);
      throw httpError(401, 'erro.sessaoTerminadaPasswords');
    }
    confirmFails.set(session.jti, n);
    await delay(300 + crypto.randomInt(300));
    throw httpError(403, 'erro.passwordIncorreta');
  }
  confirmFails.delete(session.jti);
}

// Proteção CSRF: além do SameSite=Strict, pedidos que alteram dados têm de vir da mesma origem
function sameOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  let host;
  try { host = new URL(origin).host; } catch { return false; }
  if (PUBLIC_URL) return host === PUBLIC_URL.host;
  const expected = (TRUST_PROXY && req.headers['x-forwarded-host']) || req.headers.host;
  return host === String(expected).split(',')[0].trim();
}

// Sem autenticação (ALLOW_NO_AUTH), só se responde a pedidos feitos para este servidor pelo nome: o de PUBLIC_URL ou
// localhost. Sem isto, qualquer site que pusesse o seu nome a apontar para 127.0.0.1 ou para a rede local (DNS
// rebinding) lia e escrevia as notas: o browser trata esses pedidos como da mesma origem. Sem Host, recusa.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
function hostAllowed(req) {
  // só "nome" ou "nome:porta" (nada de "x@localhost" nem outros truques que um parser de URL aceitaria)
  const m = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/.exec(String(req.headers.host || '').trim().toLowerCase());
  if (!m) return false;
  const hostname = m[1].replace(/\.$/, '');
  if (PUBLIC_URL && hostname === PUBLIC_URL.hostname.toLowerCase()) return true;
  return LOCAL_HOSTS.has(hostname) || hostname.endsWith('.localhost');
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// Espera que a resposta escoe o que já tem (ou que a ligação feche)
const drained = (res) => new Promise((resolve) => {
  const done = () => { res.off('drain', done); res.off('close', done); resolve(); };
  res.on('drain', done);
  res.on('close', done);
});
function headersFor(res, headers = {}) {
  const extra = res.req && isHttps(res.req) ? { 'Strict-Transport-Security': HSTS } : {};
  return { ...SECURITY_HEADERS, ...extra, ...headers };
}
function send(res, status, body, headers = {}) {
  res.writeHead(status, headersFor(res, headers));
  res.end(res.req && res.req.method === 'HEAD' ? undefined : body);
}
// O tradutor de quem fez o pedido: a língua do cookie das Definições ou do Accept-Language (public/js/i18n.js)
const trDe = (req) => I18N.criar(I18N.doPedido((req && req.headers) || {}));
const tDe = (req) => trDe(req).t;
function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
}

const store = createStore(DATA_DIR);
// Repor um backup .zip (Definições › Dados e backup): lib/restauro.js
const restore = createRestore({ dataDir: DATA_DIR, store });
// Repor a partir de um repositório git (lib/restauro-git.js)
const gitSource = createGitSource();
// BACKUP_GIT_ALLOW_PRIVATE=true: o backup, «Testar ligação» e repor aceitam um repositório na rede local ou no próprio
// servidor (Gitea, Forgejo…), por https ou http. Só no ambiente: nem a app nem a API o ligam (a app só mostra que está
// ligado). Com ele ligado, quem configura o backup na app consegue chegar a máquinas da rede interna.
const ALLOW_PRIVATE = process.env.BACKUP_GIT_ALLOW_PRIVATE === 'true';
// O repositório do backup git: o do ambiente (BACKUP_GIT_*), que manda, ou o configurado na app (lib/backup-config.js,
// também pelo assistente do primeiro arranque). Mudar a configuração na app troca o backup sem reiniciar.
const backupConfig = createBackupConfig({
  dataDir: DATA_DIR, checkUrl, allowPrivate: ALLOW_PRIVATE,
  env: {
    BACKUP_GIT_REPO: process.env.BACKUP_GIT_REPO, BACKUP_GIT_URL: process.env.BACKUP_GIT_URL, BACKUP_GIT_TOKEN: process.env.BACKUP_GIT_TOKEN,
    BACKUP_GIT_BRANCH: process.env.BACKUP_GIT_BRANCH, BACKUP_GIT_HTTP: process.env.BACKUP_GIT_HTTP, BACKUP_INTERVAL_MIN: process.env.BACKUP_INTERVAL_MIN
  }
});
const backupManifest = () => store.backupManifest({ app: APP_VERSION });
let backup = createBackup({ dataDir: DATA_DIR, manifest: backupManifest });
let backupStarted = false;
async function configureBackup() {
  const cfg = await backupConfig.effective();
  const old = backup;
  old.stop();
  await old.idle();
  backup = createBackup({ dataDir: DATA_DIR, ...(cfg || {}), allowPrivate: ALLOW_PRIVATE, manifest: backupManifest });
  if (backupStarted) backup.start();
}
// O estado do backup git (um erro nosso vai na língua de quem pede; o do git fica como o git o deu)
function backupStatus(req) {
  const { lastErrorKey, lastErrorParams, ...estado } = backup.status();
  if (lastErrorKey) estado.lastError = tDe(req)(lastErrorKey, lastErrorParams || undefined);
  return estado;
}
// O repositório configurado, para repor dele ou testar a ligação (com as mesmas verificações do envio)
const configuredRepo = () => backup.source();
const fail = (status, chave, params) => { throw httpError(status, chave, params); };

async function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooBig = false;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (tooBig) {
        // Continua a ler (e a descartar) para o cliente receber o 413; corta só se for abusivo
        if (size > limit * 4) req.destroy();
        return;
      }
      if (size > limit) {
        tooBig = true;
        chunks.length = 0;
        req.res?.setHeader('Connection', 'close');
        reject(httpError(413, 'erro.ficheiroGrande'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { req.bodyBytes = size; resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

// O corpo em JSON, seja qual for o valor (undefined se não houver corpo)
async function readJson(req, limit = MAX_BODY) {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (req.headers['content-length'] !== '0' && type && type !== 'application/json') fail(415, 'erro.tipoNaoSuportado');
  const buf = await readRaw(req, limit).catch((e) => {
    if (e.status === 413) throw httpError(413, limit === MAX_BODY ? 'erro.documentoGrande' : 'erro.pedidoGrande');
    throw e;
  });
  // Um corpo só é aceite como JSON declarado (um formulário ou um fetch simples de outro site não o consegue declarar)
  if (buf.length && type !== 'application/json') fail(415, 'erro.tipoNaoSuportado');
  if (!buf.length) return undefined;
  try { return JSON.parse(buf.toString('utf8')); } catch { return fail(400, 'erro.jsonInvalido'); }
}

// O corpo como objeto JSON (vazio se não houver corpo)
async function readBody(req, limit = MAX_BODY) {
  const data = await readJson(req, limit);
  if (data === undefined) return {};
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'erro.jsonInvalido');
  return data;
}

function decodeSeg(seg) {
  try { return decodeURIComponent(seg); } catch { return fail(400, 'erro.caminhoInvalido'); }
}
// Notas cifradas que mudam de sítio: { "caminho novo": { content, baseUpdated } }, os ficheiros cifrados de novo
// pela app para os caminhos novos (lib/store.js, cipherMoves). undefined se não vierem.
function cipherFiles(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) fail(400, 'erro.pedidoInvalido');
  const out = Object.create(null);
  for (const [k, v] of Object.entries(raw)) {
    const p = store.cleanPath(k);
    if (!p || !v || typeof v !== 'object' || typeof v.content !== 'string' || (v.baseUpdated !== undefined && typeof v.baseUpdated !== 'number')) fail(400, 'erro.pedidoInvalido');
    out[p] = { content: v.content, baseUpdated: v.baseUpdated };
  }
  return out;
}
function needPath(raw, msg = 'erro.indicaNome') {
  const p = store.cleanPath(raw);
  // (um caminho válido, mas com pastas a mais: diz-se porquê, com o limite de todo o lado)
  if (!p) { const deep = store.cleanPath(raw, { anyDepth: true }); fail(400, deep ? (t) => espacos.deepMessage([deep], t) : msg); }
  return p;
}
const allow = (req, ...methods) => { if (!methods.includes(req.method)) fail(405, 'erro.metodoNaoPermitido'); };
// O espaço ativo na app, que limita um pedido: a pasta dele ('' = o espaço principal; os espaços são isolados, por
// isso nunca são todas as notas). É obrigatório: um pedido que se esqueça dele dá 400, em vez de ler o principal
async function spaceParam(raw) {
  if (raw === undefined || raw === null) fail(400, 'erro.espacoEmFalta');
  if (raw === '') return '';
  const p = typeof raw === 'string' ? store.cleanPath(raw) : null;
  if (!p || !(await store.spaces()).includes(p)) fail(400, 'erro.espacoInvalido');
  return p;
}

/* ---------- API autenticada ---------- */

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', recurso, ...]
  const [, resource] = parts;

  if (resource === 'docs' && parts.length === 2) {
    allow(req, 'GET', 'POST');
    if (req.method === 'GET') return sendJson(res, 200, await store.list({ t: tDe(req) }));
    const body = await readBody(req);
    const p = needPath(body.path ?? body.name, 'erro.indicaNomeDocumento');
    return sendJson(res, 201, await store.create(p, typeof body.content === 'string' ? body.content : ''));
  }

  if (resource === 'docs') {
    const p = needPath(decodeSeg(parts[2]), 'erro.nomeInvalido');
    const action = parts[3];
    if (!action) {
      allow(req, 'GET', 'PUT', 'DELETE');
      if (req.method === 'GET') return sendJson(res, 200, await store.read(p));
      if (req.method === 'DELETE') return sendJson(res, 200, await store.remove(p));
      const body = await readBody(req);
      if (typeof body.content !== 'string') fail(400, 'erro.conteudoEmFalta');
      // `cifra`: cifrar, decifrar ou mudar a frase-passe de uma nota ('cifrar' | 'decifrar' | 'frase'). Quem cifra e
      // decifra é o browser; o servidor só confirma o formato e nunca grava texto numa nota cifrada sem este pedido
      if (body.cifra !== undefined && body.cifra !== null && typeof body.cifra !== 'string') fail(400, 'erro.pedidoInvalido');
      return sendJson(res, 200, await store.write(p, body.content, { baseUpdated: body.baseUpdated, force: Boolean(body.force), keepVersion: Boolean(body.guardarVersao), cifra: body.cifra ?? null }));
    }
    if (action === 'rename' && parts.length === 4) {
      allow(req, 'POST');
      const body = await readBody(req, MAX_MOVE_BODY);
      const to = needPath(body.path ?? body.name, 'erro.indicaNovoNome');
      // (uma nota cifrada só muda de sítio com o ficheiro cifrado de novo pela app, em `cifradas`: senão, 409)
      return sendJson(res, 200, await store.rename(p, to, { updateLinks: body.updateLinks !== false, cifradas: cipherFiles(body.cifradas) }));
    }
    if (action === 'favorito' && parts.length === 4) {
      allow(req, 'POST');
      const body = await readBody(req);
      return sendJson(res, 200, await store.setFavorite(p, Boolean(body.on)));
    }
    if (action === 'historico') {
      allow(req, 'GET');
      if (parts.length === 4) return sendJson(res, 200, await store.versions(p));
      if (parts.length === 5) return sendJson(res, 200, await store.version(p, parts[4]));
    }
    if (action === 'referencias' && parts.length === 4) {
      allow(req, 'GET');
      return sendJson(res, 200, await store.backlinks(p));
    }
    if (action === 'mencoes' && parts.length === 4) {
      allow(req, 'GET', 'POST');
      if (req.method === 'GET') return sendJson(res, 200, await store.mentions(p));
      // Liga as menções num documento: { em: caminho, baseUpdated }
      const body = await readBody(req);
      const from = needPath(body.em, 'erro.indicaDocumento');
      return sendJson(res, 200, await store.linkMentionsIn(p, from, { baseUpdated: typeof body.baseUpdated === 'number' ? body.baseUpdated : undefined }));
    }
    if (action === 'partilhas' && parts.length === 4) {
      allow(req, 'GET', 'POST');
      if (req.method === 'GET') return sendJson(res, 200, await store.sharesOf(p));
      const body = await readBody(req);
      const days = Number(body.dias);
      if (![0, 1, 7, 30, 90, 365].includes(days)) fail(400, 'erro.validadeInvalida');
      // embutidas: as notas embutidas aprovadas (os caminhos que o diálogo mostrou), ou nada
      return sendJson(res, 201, await store.createShare(p, days, body.embutidas));
    }
    // As notas embutidas que uma partilha pode incluir (o diálogo de partilha mostra-as antes de as aprovar)
    if (action === 'embutidas' && parts.length === 4) {
      allow(req, 'GET');
      return sendJson(res, 200, await store.shareEmbeds(p, { t: tDe(req) }));
    }
    fail(404, 'erro.rotaInexistente');
  }

  if (resource === 'partilhas' && parts.length === 2) {
    allow(req, 'GET');
    return sendJson(res, 200, await store.allShares());
  }

  // Configuração que vale em todos os dispositivos (pastas dos modelos e do diário, modelo da nota do dia)
  if (resource === 'config' && parts.length === 2) {
    allow(req, 'GET', 'PUT');
    if (req.method === 'GET') return sendJson(res, 200, await store.getConfig());
    return sendJson(res, 200, applyImagePolicy(await store.setConfig(await readBody(req))));
  }

  if (resource === 'partilhas' && parts.length === 3) {
    allow(req, 'DELETE', 'PUT');
    // Incluir as notas embutidas (a lista das aprovadas), juntar-lhe as novas ou deixar de as incluir (null): a ligação
    // fica a mesma
    if (req.method === 'PUT') return sendJson(res, 200, await store.updateShare(parts[2], (await readBody(req)).embutidas ?? null));
    await store.revokeShare(parts[2]);
    return sendJson(res, 200, { ok: true });
  }

  if (resource === 'pastas') {
    if (parts.length === 2) {
      allow(req, 'POST');
      const body = await readBody(req);
      return sendJson(res, 201, await store.createFolder(needPath(body.path, 'erro.indicaNomePasta')));
    }
    const p = needPath(decodeSeg(parts[2]), 'erro.pastaInvalida');
    if (parts.length === 3) {
      allow(req, 'DELETE');
      return sendJson(res, 200, await store.removeFolder(p, { all: url.searchParams.get('tudo') === '1' }));
    }
    if (parts[3] === 'rename' && parts.length === 4) {
      allow(req, 'POST');
      const body = await readBody(req, MAX_MOVE_BODY);
      return sendJson(res, 200, await store.renameFolder(p, needPath(body.path, 'erro.indicaNovoNome'), { cifradas: cipherFiles(body.cifradas), t: tDe(req) }));
    }
    // A cor da pasta na lista: { cor } (uma das cores dos espaços, ou '' para tirar). Fica na configuração do espaço
    if (parts[3] === 'cor' && parts.length === 4) {
      allow(req, 'POST');
      const body = await readBody(req);
      return sendJson(res, 200, await store.setFolderColor(p, typeof body.cor === 'string' ? body.cor : ''));
    }
    // Usar (ou deixar de usar) a pasta como espaço: { on }. Fica na configuração, vale em todos os dispositivos
    if (parts[3] === 'espaco' && parts.length === 4) {
      allow(req, 'POST');
      const body = await readBody(req);
      return sendJson(res, 200, await store.setSpace(p, body.on !== false, { t: tDe(req) }));
    }
    fail(404, 'erro.rotaInexistente');
  }

  // Espaços (como os cofres do Obsidian, isolados uns dos outros): a lista com o número de notas e o tamanho, criar,
  // editar (nome, cor ou ícone, pastas do diário e dos modelos), eliminar (vai para o lixo), unir e reordenar.
  // Só a app faz isto (a API dos agentes só lista os espaços).
  if (resource === 'espacos') {
    if (parts.length === 2) {
      allow(req, 'GET', 'POST');
      if (req.method === 'GET') return sendJson(res, 200, { espacos: await store.spacesSummary({ t: tDe(req) }) });
      const body = await readBody(req);
      return sendJson(res, 201, await store.createSpace({ nome: body.nome, cor: body.cor, icone: body.icone, boasVindas: Boolean(body.boasVindas), t: tDe(req) }));
    }
    if (parts[2] === 'ordem' && parts.length === 3) {
      allow(req, 'PUT');
      const body = await readBody(req);
      return sendJson(res, 200, await store.reorderSpaces(body.ordem));
    }
    const id = decodeSeg(parts[2]);
    if (parts.length === 3) {
      allow(req, 'PUT', 'DELETE');
      if (req.method === 'DELETE') {
        // (pede o nome do espaço escrito, como na app)
        const sp = (await store.spacesSummary({ t: tDe(req) })).find((x) => x.id === id);
        if (!sp) fail(404, 'erro.espacoNaoExiste');
        if (url.searchParams.get('confirmar') !== sp.nome) fail(400, 'erro.eliminarEscreveNome');
        return sendJson(res, 200, await store.deleteSpace(id));
      }
      const body = await readBody(req, MAX_MOVE_BODY);
      const patch = {};
      for (const k of ['nome', 'cor', 'icone', 'diario', 'modelos', 'modeloDiario']) if (k in body) patch[k] = body[k];
      return sendJson(res, 200, await store.updateSpace(id, patch, { cifradas: cipherFiles(body.cifradas), t: tDe(req) }));
    }
    if (parts[3] === 'unir' && parts.length === 4) {
      allow(req, 'POST');
      const body = await readBody(req, MAX_MOVE_BODY);
      if (typeof body.para !== 'string') fail(400, 'erro.indicaEspacoUnir');
      return sendJson(res, 200, await store.mergeSpaces({ de: id, para: body.para, modo: body.modo === 'raiz' ? 'raiz' : 'pasta', aplicar: Boolean(body.aplicar), mapa: body.mapa, cifradas: cipherFiles(body.cifradas), t: tDe(req) }));
    }
    fail(404, 'erro.rotaInexistente');
  }

  if (resource === 'lixo') {
    if (parts.length === 2) {
      allow(req, 'GET', 'DELETE');
      // (com `espaco`, só o lixo desse espaço: o lixo da app é o do espaço ativo)
      const raw = url.searchParams.get('espaco');
      const space = raw === null ? undefined : await spaceParam(raw);
      if (req.method === 'GET') {
        let items = await store.trashList();
        if (space !== undefined) { const live = await store.spaces(); items = items.filter((it) => espacos.inSpace(it.path, space, live)); }
        return sendJson(res, 200, { items, days: TRASH_DAYS });
      }
      if (url.searchParams.get('tudo') !== '1') fail(400, 'erro.confirmacaoEmFalta');
      return sendJson(res, 200, await store.trashPurge(0, { space }));
    }
    if (parts[2] === 'restaurar' && parts.length === 3) {
      allow(req, 'POST');
      const body = await readBody(req, MAX_MOVE_BODY);
      const kind = body.kind === 'folder' ? 'folder' : body.kind === 'doc' ? 'doc' : null;
      const p = body.path ? needPath(body.path, 'erro.caminhoInvalido') : null;
      return sendJson(res, 200, await store.restore(body.trash, p, kind, { cifradas: cipherFiles(body.cifradas) }));
    }
    if (parts.length === 3) {
      allow(req, 'DELETE');
      await store.trashDelete(decodeSeg(parts[2]));
      return sendJson(res, 200, { ok: true });
    }
  }

  if (resource === 'media' && parts[2] === 'limpar' && parts.length === 3) {
    allow(req, 'GET', 'POST');
    return sendJson(res, 200, await store.mediaCleanup({ dryRun: req.method === 'GET' }));
  }

  if (resource === 'backup' && parts[2] === 'git' && parts.length === 3) {
    allow(req, 'GET', 'POST');
    if (req.method === 'POST') { try { await backup.run('manual'); } catch { /* o estado leva o erro */ } }
    return sendJson(res, 200, backupStatus(req));
  }
  // A configuração do repositório de backup (lib/backup-config.js): a mesma API para as Definições e para o assistente
  // do primeiro arranque. O token só se escreve: nenhuma resposta o leva (a vista diz só se está definido).
  if (resource === 'backup' && parts[2] === 'config' && parts.length === 3) {
    allow(req, 'GET', 'POST', 'DELETE');
    if (req.method === 'POST') {
      await backupConfig.save(await readBody(req, 16 * 1024));
      await configureBackup();
      console.log('Backup git: repositório configurado na app (' + backup.status().repo + ')');
    } else if (req.method === 'DELETE') {
      await backupConfig.remove();
      await configureBackup();
      console.log('Backup git: desligado na app');
    }
    return sendJson(res, 200, { ...(await backupConfig.view()), estado: backupStatus(req) });
  }
  // «Testar ligação»: o URL e o token escritos (o token guardado só vai para o endereço guardado), ou o configurado
  if (resource === 'backup' && parts[2] === 'config' && parts[3] === 'testar' && parts.length === 4) {
    allow(req, 'POST');
    const body = await readBody(req, 16 * 1024);
    const repo = (await backupConfig.testTarget(body, basicOf)) || configuredRepo();
    if (!repo) fail(400, 'erro.restauroGit.semRepositorio');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'markton-testar-'));
    try {
      return sendJson(res, 200, await gitSource.test(dir, repo));
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  // Procurar e substituir em todas as notas (pré-visualização; com "aplicar", substitui)
  if (resource === 'substituir' && parts.length === 2) {
    allow(req, 'POST');
    const body = await readBody(req);
    const opts = {
      find: typeof body.procurar === 'string' ? body.procurar : '',
      replace: typeof body.substituir === 'string' ? body.substituir.slice(0, 5000) : '',
      regex: Boolean(body.regex),
      caseSensitive: Boolean(body.maiusculas),
      wholeWord: Boolean(body.palavra)
    };
    const only = Array.isArray(body.docs) ? body.docs.filter((x) => typeof x === 'string').slice(0, 5000) : null;
    const bases = body.bases && typeof body.bases === 'object' ? body.bases : {};
    return sendJson(res, 200, await store.replaceAll(opts, { apply: Boolean(body.aplicar), only, bases, space: await spaceParam(body.espaco) }));
  }

  // Espaço usado no servidor e versão (Definições: Dados e backup, Sobre)
  if (resource === 'estatisticas' && parts.length === 2) {
    allow(req, 'GET');
    return sendJson(res, 200, { ...(await store.stats()), version: APP_VERSION, node: process.version, since: STARTED, dados: estadoDados() });
  }

  // Tarefas (- [ ]) de todas as notas, para a vista Tarefas e a página de início. São as operações da API
  // dos agentes (lib/notas.js): as mesmas regras e a mesma deteção de conflitos.
  if (resource === 'tarefas' && parts.length === 2) {
    allow(req, 'GET');
    const status = { abertas: 'open', feitas: 'done', todas: 'all' }[url.searchParams.get('estado') || 'abertas'];
    if (!status) fail(400, 'erro.estadoInvalido');
    // Com um espaço ativo na app, só as tarefas das notas dele
    const space = await spaceParam(url.searchParams.get('espaco'));
    return sendJson(res, 200, await notas.listTasks({ status, limit: 5000 }, { space }));
  }
  if (resource === 'tarefas' && parts[2] === 'concluir' && parts.length === 3) {
    allow(req, 'POST');
    const body = await readBody(req, 64 * 1024);
    return sendJson(res, 200, await notas.call('complete_task', { path: body.path, line: body.line, text: body.text, done: body.done }, { canWrite: true, app: true, t: tDe(req), lingua: I18N.doPedido(req.headers) }));
  }

  if (resource === 'pesquisa' && parts.length === 2) {
    allow(req, 'GET');
    return sendJson(res, 200, await store.search(String(url.searchParams.get('q') || '').slice(0, 200), { space: await spaceParam(url.searchParams.get('espaco')) }));
  }

  if (resource === 'media' && parts.length === 2) {
    allow(req, 'POST');
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const pdf = type === 'application/pdf';
    if (!type.startsWith('image/') && !pdf) fail(415, 'erro.soImagensPdf');
    return sendJson(res, 201, await store.saveMedia(await readRaw(req, pdf ? store.PDF_MAX : store.MEDIA_MAX)));
  }

  if (resource === 'backup' && parts.length === 2) {
    allow(req, 'GET');
    // Em fluxo: cada ficheiro vai para a resposta antes de se ler o seguinte (a memória não cresce com os anexos)
    const stamp = new Date().toISOString().slice(0, 10);
    const entries = store.backupEntries({ app: APP_VERSION });
    const first = await entries.next(); // (um erro antes de começar ainda dá uma resposta de erro normal)
    res.writeHead(200, headersFor(res, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="markton-backup-${stamp}.zip"`,
      'Cache-Control': 'no-store'
    }));
    const z = zipWriter();
    try {
      for (let it = first; !it.done; it = await entries.next()) {
        if (!res.write(z.entry(it.value))) await drained(res);
        if (res.destroyed) return undefined; // quem pediu desistiu
      }
      return res.end(z.end());
    } catch (e) {
      console.error('Backup .zip interrompido:', e);
      return res.destroy();
    }
  }

  // Repor um backup .zip, em dois passos (lib/restauro.js): POST /api/restauro com o .zip valida-o e devolve o resumo;
  // POST /api/restauro/<id> com { modo: 'substituir' | 'juntar' } repõe-o (DELETE desiste). Só com a sessão do browser.
  if (resource === 'restauro' && parts.length === 2) {
    allow(req, 'POST');
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!['application/zip', 'application/x-zip-compressed', 'application/octet-stream'].includes(type)) fail(415, 'erro.restauro.soZip');
    try {
      return sendJson(res, 200, await restore.prepare(req));
    } catch (e) {
      req.resume(); // (o resto do .zip é lido e deitado fora, para a resposta de erro chegar)
      throw e;
    }
  }
  // Repor a partir do repositório git: o configurado no servidor (BACKUP_GIT_*), ou um URL e um token escritos agora
  // (outra instância). O token escrito nunca é guardado, nem vai para os registos ou para as mensagens de erro.
  if (resource === 'restauro' && parts[2] === 'git' && parts.length === 3) {
    allow(req, 'POST');
    const body = await readBody(req, 16 * 1024);
    let repo;
    if (body.url !== undefined && body.url !== null && body.url !== '') {
      if (typeof body.url !== 'string' || body.url.length > 2000) fail(400, 'erro.restauroGit.url');
      if (body.token !== undefined && (typeof body.token !== 'string' || body.token.length > 1000)) fail(400, 'erro.restauroGit.token');
      const token = (body.token || '').trim();
      repo = { url: body.url, basic: basicOf(token), branch: '', allowPrivate: ALLOW_PRIVATE, secrets: [token] };
    } else {
      repo = configuredRepo();
      if (!repo) fail(400, 'erro.restauroGit.semRepositorio');
    }
    return sendJson(res, 200, await restore.prepareWith((dir) => gitSource.open(dir, repo)));
  }
  if (resource === 'restauro' && parts.length === 3) {
    allow(req, 'POST', 'DELETE');
    if (req.method === 'DELETE') { await restore.cancel(parts[2]); return sendJson(res, 200, { ok: true }); }
    const body = await readBody(req);
    if (body.modo !== 'substituir' && body.modo !== 'juntar') fail(400, 'erro.restauro.modo');
    // (substituir tudo só com a confirmação escrita na app)
    if (body.modo === 'substituir' && body.confirmado !== true) fail(400, 'erro.restauro.confirmar');
    const result = await restore.apply(parts[2], body.modo);
    applyImagePolicy(await store.getConfig());
    console.log(`Backup reposto (${body.modo}): ${result.notas} nota(s)` + (result.copia ? `; o que havia antes está em ${result.copia}` : ''));
    return sendJson(res, 200, result);
  }

  fail(404, 'erro.rotaInexistente');
}

/* ---------- API para agentes: /api/v1 (REST) e /mcp (MCP), só com token de API ---------- */

// As operações (lib/notas.js) são as mesmas nos dois sítios. Daqui não se chega a definições, sessões,
// partilhas, segundo fator nem password: essas rotas só aceitam a sessão do browser, nunca um token.
const notas = createNotas(store, { maxBytes: MAX_BODY });
const mcp = createMcp({ notas, version: () => APP_VERSION });
const apiRoutes = createRoutes(notas);

const isAgentPath = (p) => p === '/mcp' || p === '/api/v1' || p.startsWith('/api/v1/');
function bearerToken(req) {
  const m = /^Bearer[ \t]+(\S{1,200})$/i.exec(String(req.headers.authorization || '').trim());
  return m ? m[1] : null;
}

async function handleAgent(req, res, url) {
  if (!AUTH_ON) return sendJson(res, 404, { error: tDe(req)('erro.apiDesligada') });
  const ip = clientIp(req);
  const wait = apiLimiter.blocked(ip, { known: true });
  if (wait) return tooMany(res, wait);
  const raw = bearerToken(req);
  if (!raw) {
    res.setHeader('WWW-Authenticate', 'Bearer realm="Markton"');
    return sendJson(res, 401, { error: tDe(req)('erro.faltaToken') });
  }
  const token = tokens.verify(raw, PASS_VERSION);
  if (!token) {
    // Um token errado ou revogado conta como uma tentativa de login falhada (o token nunca vai para o registo)
    apiLimiter.fail(ip, { global: false });
    await delay(200 + crypto.randomInt(200));
    console.warn(`Token de API inválido de ${ip}`);
    res.setHeader('WWW-Authenticate', 'Bearer realm="Markton", error="invalid_token"');
    return sendJson(res, 401, { error: tDe(req)('erro.tokenInvalido') });
  }
  const busy = apiRate.take(token.id);
  if (busy) return rateLimited(res, busy);
  tokens.touch(token.id);
  // Um token limitado a um espaço só vê e escreve nesse espaço (a pasta dele; null se o espaço já não existir)
  const space = token.espaco ? await store.spaceFolderOf(token.espaco) : undefined;
  // (t e lingua: as mensagens, as descrições e os modelos na língua do pedido; um agente sem Accept-Language recebe inglês)
  const ctx = { canWrite: token.scope === 'write', token, beforeWrite: diskCheck, space, t: tDe(req), lingua: I18N.doPedido(req.headers) };
  if (url.pathname === '/mcp') return handleMcp(req, res, ctx);
  return handleApiV1(req, res, url, ctx);
}

function rateLimited(res, wait) {
  const secs = Math.ceil(wait / 1000);
  res.setHeader('Retry-After', String(secs));
  const t = tDe(res.req);
  return sendJson(res, 429, { error: t('erro.demasiadosPedidosToken', { max: API_RATE, segundos: t('erro.segundos', { n: secs }) }) });
}
// Conta o corpo do pedido nos MB por minuto do token. false se passou do limite (e já respondeu 429)
function chargeBytes(req, res, ctx) {
  const wait = req.bodyBytes ? apiBytes.take(ctx.token.id, req.bodyBytes) : 0;
  if (!wait) return true;
  const secs = Math.ceil(wait / 1000);
  res.setHeader('Retry-After', String(secs));
  const t = tDe(req);
  sendJson(res, 429, { error: t('erro.demasiadosDadosToken', { max: API_MB, segundos: t('erro.segundos', { n: secs }) }) });
  return false;
}
// Antes de um agente escrever: com pouco espaço livre no disco dos dados (DISK_MIN_MB), recusa com 507.
// O espaço livre é lido no máximo a cada 10 segundos.
let disk = { at: 0, free: Infinity };
async function diskCheck() {
  if (!DISK_MIN) return;
  if (Date.now() - disk.at > 10000) {
    let free = Infinity;
    try { const s = await fs.statfs(DATA_DIR); free = Number(s.bavail) * Number(s.bsize); } catch { /* sem informação: não limita */ }
    disk = { at: Date.now(), free };
  }
  if (disk.free < DISK_MIN) fail(507, 'erro.poucoDisco', { mb: Math.round(DISK_MIN / 1048576) });
}

async function handleMcp(req, res, ctx) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: tDe(req)('erro.mcpSoPost') });
  }
  let body;
  try { body = await readJson(req); } catch (e) { if (e.status !== 400) throw e; }
  if (!chargeBytes(req, res, ctx)) return;
  // Num lote, cada mensagem conta como um pedido no limite por minuto (a primeira já contou)
  if (Array.isArray(body) && body.length > 1 && body.length <= 50) {
    const wait = apiRate.take(ctx.token.id, body.length - 1);
    if (wait) return rateLimited(res, wait);
  }
  const out = body === undefined ? mcp.parseError(ctx.t) : await mcp.handle(body, ctx);
  if (out.body === undefined) return send(res, out.status, '', { 'Cache-Control': 'no-store' });
  return sendJson(res, out.status, out.body);
}

// As rotas estão em lib/api-rotas.js: a mesma tabela encaminha os pedidos e gera a documentação
async function handleApiV1(req, res, url, ctx) {
  // Antes de ler o corpo: um token só de leitura não altera nada
  if (req.method !== 'GET' && req.method !== 'HEAD' && !ctx.canWrite) fail(403, 'erro.tokenSoLeitura');
  const found = apiRoutes.match(req.method, url.pathname.split('/').filter(Boolean).slice(2)); // sem ['api', 'v1']
  if (!found) fail(404, 'erro.rotaInexistente');
  if (!found.route) {
    res.setHeader('Allow', found.allow.join(', '));
    fail(405, 'erro.metodoNaoPermitido');
  }
  const { route } = found;
  if (route.special === 'info') return sendJson(res, 200, { name: 'Markton', api: 1, token: { name: ctx.token.name, scope: ctx.token.scope, ...(ctx.token.espaco ? { space: ctx.space ?? null } : {}) } });
  if (route.special === 'openapi') return sendOpenapi(req, res);
  const params = Object.fromEntries(Object.entries(found.params).map(([k, v]) => [k, decodeSeg(v)]));
  const body = route.hasBody ? await readBody(req, route.maxBody) : {};
  if (!chargeBytes(req, res, ctx)) return;
  const result = await notas.call(route.op, apiRoutes.args(route, { params, query: url.searchParams, body }), ctx);
  return sendJson(res, apiRoutes.status(route, result), result);
}

// A API descrita em OpenAPI 3.1 (lib/openapi.js), com o endereço deste servidor. Não tem dados do dono.
function sendOpenapi(req, res) {
  return sendJson(res, 200, buildOpenapi({
    notas,
    routes: apiRoutes,
    origin: rpInfo(req).origin,
    version: APP_VERSION,
    lingua: I18N.doPedido(req.headers),
    limits: {
      requestsPerMinute: API_RATE,
      badTokens: API_LOCK.perIp,
      lockMinutes: Math.round(API_LOCK.window / 60000),
      maxNoteBytes: MAX_BODY,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
    }
  }));
}

async function sendMedia(req, res, name) {
  const m = store.mediaFile(name);
  if (!m) return send(res, 404, tDe(req)('erro.naoEncontrado'), { 'Content-Type': 'text/plain; charset=utf-8' });
  try {
    // (uma ligação simbólica em .media, vinda de um backup clonado para restaurar, não é seguida)
    if (!(await fs.lstat(m.file)).isFile()) throw new Error('not a file');
    const data = await fs.readFile(m.file);
    // PDF: o visualizador do browser não funciona com "sandbox"; pode ser mostrado só dentro da própria app
    const pdf = m.type === 'application/pdf';
    return send(res, 200, data, {
      'Content-Type': m.type,
      'Cache-Control': 'private, max-age=31536000, immutable',
      'Content-Security-Policy': pdf ? "default-src 'none'; frame-ancestors 'self'" : "default-src 'none'; sandbox",
      ...(pdf ? { 'X-Frame-Options': 'SAMEORIGIN', 'Content-Disposition': 'inline' } : {})
    });
  } catch {
    return send(res, 404, tDe(req)('erro.naoEncontrado'), { 'Content-Type': 'text/plain; charset=utf-8' });
  }
}

/* ---------- Partilhas públicas (só leitura) ---------- */

// Imagens de outros sites (Definições): com "nunca", a CSP deixa de as permitir, na app e na página pública.
// Na página pública pede-se sempre antes de carregar (quem lê não escolheu confiar na nota), salvo com "nunca".
let IMAGE_MODE = 'pedir';
function applyImagePolicy(config) {
  IMAGE_MODE = config.imagens;
  SECURITY_HEADERS['Content-Security-Policy'] = csp(IMAGE_MODE !== 'nunca');
  return config;
}

async function handlePublic(req, res, p) {
  const noIndex = { 'X-Robots-Tag': 'noindex, nofollow' };
  const parts = p.split('/').filter(Boolean); // ['p', id, 'media', file] ou ['api','publico',id]
  if (parts[0] === 'api') {
    const view = parts.length === 3 ? await store.publicView(parts[2], { t: tDe(req) }) : null;
    if (!view) return send(res, 404, JSON.stringify({ error: tDe(req)('erro.ligacaoNaoExiste') }), { ...noIndex, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    // Quem lê recebe só o que a página mostra: sem propriedades, comentários, caminhos de outras notas nem as
    // consultas das vistas; e, se a partilha as incluir, as notas embutidas aprovadas, com as mesmas regras
    // (lib/publico.js)
    return send(res, 200, JSON.stringify({ ...view, imagens: IMAGE_MODE === 'nunca' ? 'nunca' : 'pedir' }), { ...noIndex, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  }
  if (parts.length === 2) {
    return serveStatic(req, res, new URL('/share.html', 'http://localhost'), noIndex);
  }
  if (parts.length === 4 && parts[2] === 'media') {
    const view = await store.publicView(parts[1]);
    // Só imagens referidas no texto que a página pública mostra (nem nas propriedades nem em comentários), o da nota
    // ou o de uma nota embutida aprovada
    const shown = view ? [view.content, ...Object.values(view.embutidas || {}).map((e) => e.content || '')] : [];
    if (!shown.some((c) => c.includes('/media/' + parts[3]))) return send(res, 404, tDe(req)('erro.naoEncontrado'), { ...noIndex, 'Content-Type': 'text/plain; charset=utf-8' });
    return sendMedia(req, res, parts[3]);
  }
  return send(res, 404, tDe(req)('erro.naoEncontrado'), { ...noIndex, 'Content-Type': 'text/plain; charset=utf-8' });
}

/* ---------- Ficheiros estáticos (com compressão) ---------- */

const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg', '.json', '.webmanifest', '.ttf']);
const compressed = new Map(); // ficheiro -> { mtime, br, gzip }

// O caminho pedido, descodificado e já sem "..", barras invertidas nem barras repetidas (null se for inválido).
// Tudo o que decide o acesso a um ficheiro olha para este caminho, nunca para o endereço como veio.
function staticPath(pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return null; }
  if (rel.includes('\0') || rel.includes('\\') || !rel.startsWith('/')) return null;
  rel = path.posix.normalize(rel);
  return rel.split('/').includes('..') ? null : rel;
}

// O manifesto da app instalada numa língua: a descrição e o atalho «Nova nota» (o resto não tem texto)
function manifestoEm(txt, lingua) {
  const { t } = I18N.criar(lingua);
  const m = JSON.parse(txt);
  m.lang = lingua;
  m.description = t('manifesto.descricao');
  for (const s of m.shortcuts || []) if (s.url === '/?acao=novo') Object.assign(s, { name: t('manifesto.novo'), short_name: t('manifesto.novoCurto') });
  return JSON.stringify(m, null, 2) + '\n';
}

// Os scripts e as folhas de estilo que as páginas carregam levam a versão dos ficheiros (?v=…, a do service worker):
// cada deploy muda-lhes o endereço. Sem isto, um proxy ou CDN à frente do servidor servia os de antes do deploy, ao
// lado da página nova: o Cloudflare à frente de markton.rint.pt guarda os .js e troca o no-cache daqui por
// max-age=14400 (4 horas no browser). Os textos (/i18n/*.js) eram de antes do #9 e do #10, e o passo do backup do
// assistente mostrava as chaves (app.restauroGit.url, configurar.backupGuardar…).
const comVersao = (html) => html.replace(/(<(?:script|link)\b[^>]*?\s(?:src|href))="(\/(?!\/)[^"?#]+\.(?:js|css))"/g, (m, a, u) => `${a}="${u}?v=${SW_VERSION}"`);

async function serveStatic(req, res, url, extraHeaders = {}) {
  let rel = staticPath(url.pathname);
  if (!rel) return send(res, 400, tDe(req)('erro.pedidoInvalidoCurto'));
  if (rel === '/') rel = '/index.html';
  if (rel === '/login') rel = '/login.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, tDe(req)('erro.proibido'));
  if (rel === '/sw.js') {
    // O service worker tem de ser sempre revalidado e leva a versão do deploy atual
    return send(res, 200, SW_SOURCE, {
      'Content-Type': MIME['.js'],
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Service-Worker-Allowed': '/'
    });
  }
  let st;
  try { st = await fs.stat(file); } catch { st = null; }
  if (!st || !st.isFile()) return send(res, 404, tDe(req)('erro.naoEncontrado'), { 'Content-Type': 'text/plain; charset=utf-8' });
  const ext = path.extname(file);
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': rel.startsWith('/vendor/') ? 'private, max-age=604800, immutable' : 'no-cache',
    ...extraHeaders
  };
  // As páginas saem já traduzidas na língua de quem pede (public/js/i18n.js); a app volta a traduzi-las no browser
  // (e o manifesto da app instalada, que o browser pede sem cookies: aí vale o Accept-Language)
  const lingua = ext === '.html' || ext === '.webmanifest' ? I18N.doPedido(req.headers) : null;
  if (lingua) Object.assign(headers, { 'Content-Language': lingua, Vary: 'Accept-Language, Cookie' });
  const localizar = (txt) => (ext === '.html' ? comVersao(I18N.localizar(txt, lingua)) : manifestoEm(txt, lingua));
  const read = async () => (lingua ? Buffer.from(localizar(await fs.readFile(file, 'utf8'))) : fs.readFile(file));
  const accept = String(req.headers['accept-encoding'] || '');
  const enc = !COMPRESSIBLE.has(ext) || st.size < 1024 ? null : /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;
  if (!enc) return send(res, 200, await read(), headers);
  const key = lingua ? file + '\0' + lingua : file;
  let c = compressed.get(key);
  if (!c || c.mtime !== st.mtimeMs) { c = { mtime: st.mtimeMs }; compressed.set(key, c); }
  if (!c[enc]) {
    const raw = await read();
    c[enc] = enc === 'br'
      ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
      : zlib.gzipSync(raw, { level: 9 });
  }
  return send(res, 200, c[enc], { ...headers, 'Content-Encoding': enc, Vary: lingua ? 'Accept-Encoding, Accept-Language, Cookie' : 'Accept-Encoding' });
}

// Ficheiros acessíveis sem sessão: página de login, página pública e o que precisam
// (o manifesto é pedido pelo browser sem cookies; service worker, ícones e bibliotecas não têm dados)
const PUBLIC_PATHS = new Set(['/login', '/login.html', '/login.js', '/theme.js', '/style.css', '/icon.svg', '/favicon.ico',
  '/manifest.webmanifest', '/sw.js', '/share.html', '/js/share.js', '/js/i18n.js', '/i18n/en.js', '/i18n/pt-PT.js', '/js/markdown.js', '/js/seccoes.js', '/js/callouts.js', '/js/tarefas.js', '/js/propriedades.js', '/js/etiquetas.js']);
const isPublicAsset = (pathname) => {
  const p = staticPath(pathname);
  return Boolean(p) && (PUBLIC_PATHS.has(p) || p.startsWith('/vendor/') || p.startsWith('/icons/'));
};

// Versão da app (Definições → Sobre): muda com qualquer alteração ao código, do cliente ou do servidor.
// Serve para confirmar que o que está a correr é o que foi publicado.
async function appVersion(swVersion) {
  const hash = crypto.createHash('sha256').update(swVersion);
  const lib = path.join(__dirname, 'lib');
  const files = [__filename, ...(await fs.readdir(lib)).filter((f) => f.endsWith('.js')).sort().map((f) => path.join(lib, f))];
  for (const f of files) hash.update(path.basename(f)).update(await fs.readFile(f));
  return hash.digest('hex').slice(0, 12);
}

// Versão do service worker: hash do conteúdo de public/, muda a cada deploy com alterações
let SW_SOURCE = '';
let SW_VERSION = '';
let APP_VERSION = '';
const STARTED = Date.now();
async function buildServiceWorker() {
  const hash = crypto.createHash('sha256');
  async function walk(dir) {
    const entries = (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else { hash.update(path.relative(PUBLIC_DIR, full)); hash.update(await fs.readFile(full)); }
    }
  }
  await walk(PUBLIC_DIR);
  const version = hash.digest('hex').slice(0, 12);
  SW_VERSION = version;
  SW_SOURCE = (await fs.readFile(path.join(PUBLIC_DIR, 'sw.js'), 'utf8')).replace('__VERSION__', version);
  return version;
}

function tooMany(res, wait) {
  const mins = Math.ceil(wait / 60000);
  res.setHeader('Retry-After', String(Math.ceil(wait / 1000)));
  const t = tDe(res.req);
  return sendJson(res, 429, { error: t('erro.demasiadasTentativas', { minutos: t('erro.minutos', { n: mins }) }) });
}

// Conhecido: traz o cookie de um dispositivo lembrado, ou vem de uma rede onde há uma sessão aberta.
// Só estes passam quando o login está fechado por excesso de falhas vindas de muitas redes.
const isKnown = (req) => Boolean(readDevice(req)) || security.sessionFromNetwork(clientIp(req));
const loginBlocked = (req) => limiter.blocked(clientIp(req), { known: isKnown(req) });

// chave: o texto do erro (erro.*), na língua do pedido.
// password: false quando a password estava certa e falhou o segundo passo (não conta para o limite global da password)
async function loginFailed(req, res, chave, { password = true } = {}) {
  const ip = clientIp(req);
  limiter.fail(ip, { global: password });
  await delay(400 + crypto.randomInt(400));
  console.warn(`Login falhado de ${ip}`);
  const left = limiter.remaining(ip);
  const t = tDe(req);
  return sendJson(res, 401, { error: left ? t(chave) : t('erro.demasiadasTentativas', { minutos: t('erro.minutos', { n: 15 }) }), remaining: left });
}

// Passo 1: utilizador e password. Com segundo fator ativo devolve um bilhete (5 min) em vez da sessão.
async function handleLogin(req, res) {
  const ip = clientIp(req);
  const own = limiter.blocked(ip, { known: true });
  if (own) return tooMany(res, own);
  // Login fechado a quem não é conhecido, por muitas falhas vindas de muitas redes (limite global). Com o segundo
  // fator ativo, o dono entra na mesma num dispositivo ou numa rede novos: ver mais abaixo.
  const locked = loginBlocked(req);
  const mfa = security.mfaEnabled() && !DISABLE_2FA;
  if (locked && !mfa) return tooMany(res, locked);
  const body = await readBody(req, MAX_LOGIN_BODY);
  const user = typeof body.user === 'string' ? body.user.trim() : '';
  const pass = typeof body.pass === 'string' ? body.pass : '';
  const okUser = safeEqual(user, AUTH_USER);
  const okPass = await checkPass(pass);
  const remember = Boolean(body.lembrar);
  if (locked) {
    // A password sozinha não chega, e a resposta não diz se estava certa: segue sempre para o segundo fator (um
    // bilhete «de bloqueio»), que só deixa entrar se a password estava certa e o código ou a passkey também.
    // Cada tentativa conta como falhada para a rede (certa ou errada, para não o revelar); entrar limpa a conta.
    limiter.fail(ip);
    await delay(400 + crypto.randomInt(400));
    console.warn(`Login com o acesso fechado de ${ip}: pedido o segundo fator`);
    return sendJson(res, 200, { mfa: true, ticket: newTicket(remember, { lock: true, ok: okUser && okPass }), methods: security.methods(), bloqueio: true });
  }
  if (!(okUser && okPass)) return loginFailed(req, res, 'erro.utilizadorOuPassword');
  if (mfa) {
    return sendJson(res, 200, { mfa: true, ticket: newTicket(remember), methods: security.methods() });
  }
  limiter.success(clientIp(req));
  return sendJson(res, 200, { ...(await startSession(req, res, 'password', { remember })), remembered: remember });
}

// Uma tentativa falhada com um bilhete de bloqueio: a mesma resposta com a password errada ou com o código errado
const LOCK_FAIL = 'erro.passwordOuCodigo';

// Passo 2: código da app autenticadora ou código de recuperação
async function handleLoginCode(req, res) {
  const body = await readBody(req, MAX_LOGIN_BODY);
  const t = readTicket(body.ticket);
  // (com um bilhete de bloqueio só conta o limite da rede: o global é o que fechou o login)
  const wait = t && t.l ? limiter.blocked(clientIp(req), { known: true }) : loginBlocked(req);
  if (wait) return tooMany(res, wait);
  if (!t) return sendJson(res, 401, { error: tDe(req)('erro.pedidoExpiradoPassword'), restart: true });
  // Códigos errados contam para a conta inteira, venham de onde vierem (quem aqui chega já sabe a password)
  const codeWait = limiter.codeBlocked();
  if (codeWait) {
    res.setHeader('Retry-After', String(Math.ceil(codeWait / 1000)));
    return sendJson(res, 429, { error: tDe(req)('erro.demasiadosCodigos') });
  }
  t.st.tries++;
  // Bilhete de bloqueio com a password errada: falha sem olhar para o código (que nem conta para o limite dos códigos)
  if (t.l && !t.st.ok) return loginFailed(req, res, LOCK_FAIL, { password: false });
  const code = String(body.code || '').trim();
  const isTotp = /^\d{6}$/.test(code.replace(/\s/g, ''));
  const ok = isTotp ? await security.totpCheck(code) : await security.recoveryCheck(code);
  if (!ok) {
    if (limiter.codeFail()) console.warn('Segundo fator: demasiados códigos errados depois da password certa. Se não foste tu, muda a password.');
    return loginFailed(req, res, t.l ? LOCK_FAIL : 'erro.codigoIncorreto', { password: false });
  }
  t.st.used = true;
  limiter.codeSuccess();
  limiter.success(clientIp(req));
  const via = isTotp ? 'totp' : 'recuperacao';
  const out = await startSession(req, res, via, { remember: Boolean(t.r) });
  return sendJson(res, 200, { ...out, remembered: Boolean(t.r), recoveryLeft: via === 'recuperacao' ? security.recoveryLeft() : undefined });
}

async function handleLoginPasskeyOptions(req, res) {
  const body = await readBody(req, MAX_LOGIN_BODY);
  const { rpId } = rpInfo(req);
  const allowCredentials = security.passkeyAllow();
  if (body.dispositivo) {
    // Dispositivo lembrado: só passkey, mas com verificação do utilizador (biometria/PIN) obrigatória
    const dev = readDevice(req);
    if (!dev || !allowCredentials.length || DISABLE_2FA) return sendJson(res, 401, { error: tDe(req)('erro.entraComPassword'), restart: true });
    // Lista vazia (passkey detetável): no Android abre o seletor do Credential Manager com todos os
    // fornecedores (Google, Bitwarden, …) em vez de saltar para "chave USB / outro dispositivo".
    // O servidor continua a só aceitar passkeys registadas (passkeyById).
    return sendJson(res, 200, { challenge: newChallenge('login-dev', dev), rpId, timeout: 60000, userVerification: 'required', allowCredentials: [], hints: ['client-device'] });
  }
  const t = readTicket(body.ticket);
  if (!t) return sendJson(res, 401, { error: tDe(req)('erro.pedidoExpiradoPassword'), restart: true });
  // Com um bilhete de bloqueio (que se obtém sem saber a password) não se mostra que passkeys existem: lista vazia,
  // e o browser oferece as passkeys detetáveis deste site (as do Markton são todas)
  return sendJson(res, 200, { challenge: newChallenge('login', t.n), rpId, timeout: 60000, userVerification: 'preferred', allowCredentials: t.l ? [] : allowCredentials });
}

async function handleLoginPasskey(req, res) {
  // Uma passkey não se adivinha: só vale o limite da própria rede (o dono entra mesmo com o login fechado aos outros)
  const wait = limiter.blocked(clientIp(req), { known: true });
  if (wait) return tooMany(res, wait);
  const body = await readBody(req, 64 * 1024);
  if (body.dispositivo) return handleLoginDevicePasskey(req, res, body);
  const t = readTicket(body.ticket);
  if (!t) return sendJson(res, 401, { error: tDe(req)('erro.pedidoExpiradoPassword'), restart: true });
  t.st.tries++;
  if (t.l && !t.st.ok) return loginFailed(req, res, LOCK_FAIL, { password: false });
  const cred = body.credential || {};
  const stored = security.passkeyById(String(cred.id || ''));
  if (!stored || !takeChallenge(cred.clientDataJSON, 'login', t.n)) return loginFailed(req, res, 'erro.passkeyNaoReconhecida', { password: false });
  let result;
  try {
    const { challenge } = { challenge: JSON.parse(webauthn.fromB64u(cred.clientDataJSON).toString('utf8')).challenge };
    result = webauthn.verifyAssertion(cred, stored, { challenge, ...rpInfo(req) });
  } catch (e) {
    return loginFailed(req, res, 'erro.passkeyNaoReconhecida', { password: false });
  }
  await security.passkeyUsed(stored.id, result.signCount);
  t.st.used = true;
  limiter.success(clientIp(req));
  return sendJson(res, 200, { ...(await startSession(req, res, 'passkey', { remember: Boolean(t.r) })), remembered: Boolean(t.r) });
}

async function handleLoginDevicePasskey(req, res, body) {
  const dev = readDevice(req);
  if (!dev || DISABLE_2FA) return sendJson(res, 401, { error: tDe(req)('erro.entraComPassword'), restart: true });
  const cred = body.credential || {};
  const stored = security.passkeyById(String(cred.id || ''));
  const challenge = takeChallenge(cred.clientDataJSON, 'login-dev', dev);
  if (!stored || !challenge) return loginFailed(req, res, 'erro.passkeyNaoReconhecida', { password: false });
  let result;
  try { result = webauthn.verifyAssertion(cred, stored, { challenge, ...rpInfo(req) }); } catch { return loginFailed(req, res, 'erro.passkeyNaoReconhecida', { password: false }); }
  if (!result.uv) return loginFailed(req, res, 'erro.passkeyConfirmar', { password: false });
  await security.passkeyUsed(stored.id, result.signCount);
  await security.deviceUsed(dev);
  limiter.success(clientIp(req));
  return sendJson(res, 200, await startSession(req, res, 'passkey-dispositivo'));
}

// Estado para a página de login: este dispositivo está lembrado e pode entrar só com passkey?
function handleLoginState(req, res) {
  const dev = readDevice(req);
  const can = Boolean(dev && security.methods().passkey && !DISABLE_2FA);
  // session: há uma sessão válida neste browser. O cookie da sessão é SameSite=Strict, por isso não vem na
  // navegação quando a app é aberta a partir de outro site ou de outra app (ligação, atalho, PWA lançada pelo
  // sistema) e o pedido cai no login. Este pedido já é feito pela própria página e traz o cookie: o login vê
  // que há sessão e segue para a app, em vez de voltar a pedir a passkey.
  return sendJson(res, 200, { device: can, user: can ? AUTH_USER : null, session: Boolean(AUTH_ON && getSession(req)) });
}

// O dispositivo continua lembrado depois de sair (o próximo login é só com passkey), salvo se pedires para o esquecer
async function handleLogout(req, res, session) {
  if (session && session.jti) await security.sessionRemove(session.jti);
  let forget = false;
  try { forget = Boolean((await readBody(req, MAX_LOGIN_BODY)).esquecer); } catch { /* sem corpo */ }
  const cookies = sessionCookie(req, '', 0);
  if (forget) {
    const dev = readDevice(req);
    if (dev) await security.deviceRemove(dev);
    cookies.push(...deviceCookie(req, '', 0));
  }
  res.setHeader('Set-Cookie', cookies);
  return sendJson(res, 200, { ok: true });
}

/* ---------- Definições de segurança (com sessão) ---------- */

async function handleSecurity(req, res, parts, session) {
  const [, , what, sub, action] = parts; // api, seguranca, what, sub, action
  if (!what) {
    allow(req, 'GET');
    return sendJson(res, 200, {
      totp: security.methods().totp,
      passkeys: security.passkeyList(),
      recoveryLeft: security.recoveryLeft(),
      recoveryOld: security.recoveryOld(),
      sessions: security.sessionList(session.jti),
      devices: security.deviceList(readDevice(req)),
      rememberDays: Math.round(REMEMBER_TTL / 86400000),
      idleDays: IDLE_DAYS,
      disabledByEnv: DISABLE_2FA,
      passwordChanged: STORED_PASS ? STORED_PASS.changed : null
    });
  }
  const body = req.method === 'GET' ? {} : await readBody(req, 64 * 1024);
  // Mudar a password: pede a atual; termina todas as outras sessões e esquece os dispositivos lembrados
  if (what === 'password' && !sub) {
    allow(req, 'POST');
    const nova = typeof body.nova === 'string' ? body.nova : '';
    if (nova.length < 12) fail(400, 'erro.passwordCurta');
    if (nova.length > 256) fail(400, 'erro.passwordLonga');
    await confirmPassword(req, body.atual, session);
    if (await checkPass(nova)) fail(400, 'erro.passwordIgual');
    await setStoredPass(nova);
    await tokens.prune(PASS_VERSION); // os tokens de API são da password antiga: deixam de valer
    await security.sessionRemoveOthers(session.jti);
    await security.sessionRemove(session.jti);
    await security.deviceRemoveAll();
    await startSession(req, res, 'password');
    res.setHeader('Set-Cookie', [...[].concat(res.getHeader('Set-Cookie') || []), ...deviceCookie(req, '', 0)]);
    return sendJson(res, 200, { ok: true, changed: STORED_PASS.changed });
  }
  if (what === 'totp') {
    if (sub === 'iniciar') { allow(req, 'POST'); await confirmPassword(req, body.pass, session); return sendJson(res, 200, await security.totpStart(AUTH_USER)); }
    if (sub === 'ativar') { allow(req, 'POST'); return sendJson(res, 200, await security.totpActivate(body.code)); }
    if (sub === 'desativar') { allow(req, 'POST'); await confirmPassword(req, body.pass, session); await security.totpDisable(); return sendJson(res, 200, { ok: true }); }
  }
  if (what === 'recuperacao' && !sub) {
    allow(req, 'POST');
    await confirmPassword(req, body.pass, session);
    return sendJson(res, 200, { codes: await security.newRecoveryCodes() });
  }
  if (what === 'passkeys') {
    if (sub === 'opcoes') {
      allow(req, 'POST');
      await confirmPassword(req, body.pass, session);
      const { rpId } = rpInfo(req);
      // (o prefixo 'folha:' fica: é o id que as passkeys criadas quando a app se chamava Folha já têm)
      const userId = webauthn.b64u(crypto.createHash('sha256').update('folha:' + AUTH_USER).digest().subarray(0, 16));
      return sendJson(res, 200, {
        challenge: newChallenge('register', session.jti),
        rp: { name: 'Markton', id: rpId },
        user: { id: userId, name: AUTH_USER, displayName: AUTH_USER },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        timeout: 60000,
        attestation: 'none',
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'preferred' },
        hints: ['client-device'],
        excludeCredentials: security.passkeyAllow()
      });
    }
    if (!sub) {
      allow(req, 'POST');
      const cred = body.credential || {};
      const challenge = takeChallenge(cred.clientDataJSON, 'register', session.jti);
      if (!challenge) fail(400, 'erro.pedidoExpirado');
      let reg;
      try { reg = webauthn.verifyRegistration(cred, { challenge, ...rpInfo(req) }); } catch (e) { fail(400, (t) => t('erro.passkeyRegisto', { motivo: mensagem(e, t) })); }
      return sendJson(res, 201, await security.passkeyAdd({ ...reg, transports: body.transports }, body.name));
    }
    if (sub && action === 'remover') {
      allow(req, 'POST');
      await confirmPassword(req, body.pass, session);
      await security.passkeyRemove(decodeSeg(sub));
      return sendJson(res, 200, { ok: true });
    }
  }
  // Tokens de API (Definições → Integrações): criar e revogar pedem a password; o token só é devolvido ao criar
  if (what === 'tokens') {
    if (!sub) {
      allow(req, 'GET', 'POST');
      if (req.method === 'GET') return sendJson(res, 200, { tokens: tokens.list(PASS_VERSION), max: tokens.MAX, rate: API_RATE });
      await confirmPassword(req, body.pass, session);
      // `espaco`: o id de um espaço, para o token só ver e escrever nesse espaço; sem ele, todos os espaços
      let espaco = null;
      if (body.espaco !== undefined && body.espaco !== null && body.espaco !== '') {
        if (typeof body.espaco !== 'string' || (await store.spaceFolderOf(body.espaco)) === null) fail(400, 'erro.espacoNaoExiste');
        espaco = body.espaco;
      }
      return sendJson(res, 201, await tokens.create({ name: body.name, scope: body.scope, pv: PASS_VERSION, espaco }));
    }
    if (action === 'revogar') {
      allow(req, 'POST');
      await confirmPassword(req, body.pass, session);
      await tokens.revoke(decodeSeg(sub));
      return sendJson(res, 200, { ok: true });
    }
  }
  if (what === 'dispositivos' && sub === 'esquecer') {
    allow(req, 'POST');
    const cur = readDevice(req);
    if (body.todos) {
      const n = await security.deviceRemoveAll();
      if (cur) res.setHeader('Set-Cookie', deviceCookie(req, '', 0));
      return sendJson(res, 200, { removed: n });
    }
    await security.deviceRemove(String(body.id || ''));
    if (cur && cur === body.id) res.setHeader('Set-Cookie', deviceCookie(req, '', 0));
    return sendJson(res, 200, { ok: true });
  }
  if (what === 'sessoes' && sub === 'terminar') {
    allow(req, 'POST');
    if (body.outras) return sendJson(res, 200, { removed: await security.sessionRemoveOthers(session.jti) });
    const ok = await security.sessionRemoveById(String(body.id || ''));
    if (!ok) fail(404, 'erro.sessaoNaoEncontrada');
    return sendJson(res, 200, { ok: true });
  }
  fail(404, 'erro.rotaInexistente');
}

/* ---------- Primeiro arranque sem conta: o assistente (/configurar) ---------- */

// O código de configuração (lib/configurar.js) sai nos registos, e só lá: é o que impede quem chegue primeiro a uma
// instância acabada de publicar de ficar com ela. As tentativas erradas contam no limite por rede do login e num
// limite global do próprio código (esgotado, sai um código novo).
const SETUP_CODE_LINES = {
  inicio: [],
  expirou: ['The previous code expired (1 hour).', 'O código anterior expirou (1 hora).'], // i18n: fixo (registo do arranque)
  esgotado: ['Too many wrong codes: the previous code no longer works.', 'Demasiados códigos errados: o anterior deixou de valer.'], // i18n: fixo (registo do arranque)
  bilhete: ['The previous code was used, but no account was created in time.', 'O código anterior foi usado, mas a conta não chegou a ser criada.'] // i18n: fixo (registo do arranque)
};
function printSetupCode(code, motivo) {
  const bar = '='.repeat(72);
  const lines = [
    bar,
    '== Markton: there is no account yet. Open this server in a browser to create it.',
    '== Markton: ainda não há conta. Abre este servidor no browser para a criar.', // i18n: fixo (registo do arranque)
    ...(SETUP_CODE_LINES[motivo] || []).map((l) => '== ' + l),
    `== Setup code / código de configuração: ${code}`, // i18n: fixo (registo do arranque)
    '== Valid for 1 hour, once. / Vale 1 hora, uma vez.', // i18n: fixo (registo do arranque)
    bar
  ];
  console.log(lines.join('\n'));
}
const setup = createSetup({ log: printSetupCode });
// O script do assistente fica em /js/configurar.js: no #6 era /configurar.js, e um service worker de uma instalação
// anterior pode ter guardado essa versão em cache (ver o início de public/js/configurar.js)
const SETUP_PATHS = new Set(['/configurar', '/configurar.html', '/js/configurar.js', '/js/configurar-dados.js']);
// Os ficheiros que o assistente carrega (configurar.html e o que o style.css pede): em modo de configuração só se
// servem estes. Tudo o resto (a app, o login, as partilhas, o service worker) leva ao assistente. O /sw.js fica de fora
// de propósito: um service worker instalado agora tomaria conta da página do assistente.
const SETUP_ASSETS = new Set(['/theme.js', '/style.css', '/js/i18n.js', '/i18n/en.js', '/i18n/pt-PT.js', '/vendor/qrcode.min.js',
  '/icon.svg', '/favicon.ico', '/manifest.webmanifest']);
const isSetupAsset = (rel) => Boolean(rel) && (SETUP_ASSETS.has(rel) || rel.startsWith('/vendor/fonts/') || rel.startsWith('/icons/'));
const isSetupPath = (pathname) => pathname === '/api/configurar' || pathname.startsWith('/api/configurar/') || SETUP_PATHS.has(staticPath(pathname));
const setupCookieName = (req) => (isHttps(req) ? '__Host-' : '') + 'markton_configurar';
const SETUP_ERRORS = { errado: 'erro.configurarErrado', expirado: 'erro.configurarExpirado', usado: 'erro.configurarUsado', esgotado: 'erro.configurarEsgotado' };
const USER_MAX = 120;
let creatingAccount = false;

async function handleSetup(req, res, url) {
  const p = url.pathname;
  const t = tDe(req);
  const mutating = req.method !== 'GET' && req.method !== 'HEAD';
  if (mutating && !sameOrigin(req)) return sendJson(res, 403, { error: t('erro.origemNaoPermitida') });
  if (p === '/api/configurar/estado') {
    allow(req, 'GET');
    const ticket = setup.bilheteValido(readCookie(req, setupCookieName(req)));
    return sendJson(res, 200, { passo: ticket ? 'conta' : 'codigo', passMin: PASS_MIN, dados: estadoDados() });
  }
  if (p === '/api/configurar/dados-efemeros') { allow(req, 'POST'); return handleSetupEphemeral(req, res); }
  if (p === '/api/configurar/codigo') { allow(req, 'POST'); return handleSetupCode(req, res); }
  if (p === '/api/configurar/conta') { allow(req, 'POST'); return handleSetupAccount(req, res); }
  if (p === '/api/configurar' || p.startsWith('/api/configurar/')) return sendJson(res, 404, { error: t('erro.rotaInexistente') });
  const rel = staticPath(p);
  if (SETUP_PATHS.has(rel)) {
    if (mutating) return send(res, 405, t('erro.metodoNaoPermitidoCurto'));
    return serveStatic(req, res, new URL(rel.startsWith('/js/') ? rel : '/configurar.html', 'http://localhost'), { 'Cache-Control': 'no-store' });
  }
  // A API (a da app, a dos agentes e o MCP) ainda não existe: 503, com o sítio do assistente
  if (p.startsWith('/api/') || isAgentPath(p) || mutating) {
    res.setHeader('Retry-After', '60');
    return sendJson(res, 503, { error: t('erro.porConfigurar'), configurar: '/configurar' });
  }
  if (isSetupAsset(rel)) return serveStatic(req, res, url);
  // Qualquer outra página ou ficheiro (a app, o login) leva ao assistente
  return send(res, 302, '', { Location: '/configurar', 'Cache-Control': 'no-store' });
}

// Os dados num volume persistente: o que o assistente e as Definições mostram
const dadosBloqueados = () => SETUP && !PERSISTENCIA.persistente && !ALLOW_EPHEMERAL_DATA && !EFEMERO_ACEITE;
const estadoDados = () => ({ persistente: PERSISTENCIA.persistente, motivo: PERSISTENCIA.motivo, bloqueado: dadosBloqueados(), aceite: Boolean(EFEMERO_ACEITE) });
const recusarSemVolume = (req, res) => sendJson(res, 409, { error: tDe(req)('erro.dadosNaoPersistentes'), dados: estadoDados() });

// «Continuar só para testar»: fica escrito na pasta de dados (que se perde no próximo deploy, e com ela a escolha)
async function handleSetupEphemeral(req, res) {
  if (PERSISTENCIA.persistente || !dadosBloqueados()) return sendJson(res, 200, { dados: estadoDados() });
  EFEMERO_ACEITE = Date.now();
  await fs.writeFile(DADOS_EFEMEROS_FILE, JSON.stringify({ aceite: EFEMERO_ACEITE, motivo: PERSISTENCIA.motivo }), { mode: 0o600 });
  console.warn(`Configuração: escolhido continuar só para testar, sem volume persistente em ${DATA_DIR} (${clientIp(req)}). Os dados perdem-se no próximo deploy.`);
  return sendJson(res, 200, { dados: estadoDados() });
}

// Com conta: o assistente só continua para a sessão que a criou nele (os passos do segundo fator e do backup, também
// depois de recarregar a página ou de reiniciar o servidor), até ela fazer ou saltar o último passo
// (/api/configurar/concluir) ou a sessão acabar. Para tudo o resto acabou: /configurar leva à app e a API dele dá 404,
// com ou sem sessão. É o caso de uma conta do ambiente (AUTH_USER e AUTH_PASS) e de uma conta criada no assistente
// antes de o .markton-assistente.json existir (sem ele, não há sessão do assistente: está concluído).
const wizard = createWizardState(path.join(DATA_DIR, '.markton-assistente.json'));
const wizardOpen = (session) => Boolean(AUTH_ON && !ENV_AUTH && STORED_PASS && session && wizard.aberto(session.jti));

async function handleSetupDone(req, res, url) {
  const p = url.pathname;
  const t = tDe(req);
  const mutating = req.method !== 'GET' && req.method !== 'HEAD';
  const api = p === '/api/configurar' || p.startsWith('/api/configurar/');
  const rel = staticPath(p);
  if (!wizardOpen(getSession(req))) {
    if (api) return sendJson(res, 404, { error: t('erro.rotaInexistente') });
    if (mutating || rel.startsWith('/js/')) return send(res, 404, t('erro.naoEncontrado'), { 'Content-Type': 'text/plain; charset=utf-8' });
    return send(res, 302, '', { Location: '/', 'Cache-Control': 'no-store' });
  }
  if (mutating && !sameOrigin(req)) return sendJson(res, 403, { error: t('erro.origemNaoPermitida') });
  if (p === '/api/configurar/estado') {
    allow(req, 'GET');
    return sendJson(res, 200, { passo: 'seguranca', passMin: PASS_MIN, boasVindas: welcomePath, dados: estadoDados() });
  }
  if (p === '/api/configurar/concluir') {
    allow(req, 'POST');
    await wizard.concluir();
    console.log('Configuração: o assistente foi concluído. /configurar passa a levar à app.');
    return sendJson(res, 200, { ok: true });
  }
  if (api) return sendJson(res, 404, { error: t('erro.rotaInexistente') });
  if (mutating) return send(res, 405, t('erro.metodoNaoPermitidoCurto'));
  return serveStatic(req, res, new URL(rel.startsWith('/js/') ? rel : '/configurar.html', 'http://localhost'), { 'Cache-Control': 'no-store' });
}

// Passo do código: troca-o por um bilhete, num cookie HttpOnly deste browser (o código deixa de servir)
async function handleSetupCode(req, res) {
  if (dadosBloqueados()) return recusarSemVolume(req, res);
  const ip = clientIp(req);
  const wait = limiter.blocked(ip, { known: true });
  if (wait) return tooMany(res, wait);
  const body = await readBody(req, MAX_LOGIN_BODY);
  const r = setup.trocar(typeof body.codigo === 'string' ? body.codigo : '');
  const t = tDe(req);
  if (!r.ok) {
    limiter.fail(ip, { global: false });
    await delay(300 + crypto.randomInt(300));
    console.warn(`Configuração: código recusado (${r.motivo}) de ${ip}`);
    const left = limiter.remaining(ip);
    return sendJson(res, 401, { error: left ? t(SETUP_ERRORS[r.motivo] || SETUP_ERRORS.errado) : t('erro.demasiadasTentativas', { minutos: t('erro.minutos', { n: 15 }) }), motivo: r.motivo, remaining: left });
  }
  limiter.success(ip);
  console.log(`Configuração: código aceite (${ip}). Falta criar a conta nesse browser.`);
  res.setHeader('Set-Cookie', makeCookie(req, setupCookieName(req), r.bilhete, Math.max(1, Math.floor((r.exp - Date.now()) / 1000))));
  return sendJson(res, 200, { ok: true });
}

// Grava o ficheiro da conta só se ainda não existir (atómico: um ficheiro completo, ou nenhum). false se já existia.
async function createPassFileOnce(rec) {
  const tmp = PASS_FILE + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(rec), { mode: 0o600 });
  try {
    // link falha com EEXIST se o ficheiro já existir, mesmo vindo de outro processo
    try { await fs.link(tmp, PASS_FILE); } catch (e) {
      if (e.code === 'EEXIST') return false;
      if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EXDEV'].includes(e.code)) throw e;
      // (um disco sem ligações: a criação exclusiva também falha com EEXIST se já existir)
      try { await fs.writeFile(PASS_FILE, JSON.stringify(rec), { flag: 'wx', mode: 0o600 }); } catch (e2) { if (e2.code === 'EEXIST') return false; throw e2; }
    }
    return true;
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

// Passo da conta: o utilizador e a password, com as regras de «Mudar password». Só uma vez, mesmo com dois pedidos
// ao mesmo tempo: o bilhete gasta-se antes de qualquer espera, e o ficheiro só se cria se não existir.
async function handleSetupAccount(req, res) {
  if (dadosBloqueados()) return recusarSemVolume(req, res);
  const body = await readBody(req, MAX_LOGIN_BODY);
  const t = tDe(req);
  const cookie = readCookie(req, setupCookieName(req));
  if (!setup.bilheteValido(cookie)) return sendJson(res, 401, { error: t('erro.configurarSemBilhete'), restart: true });
  const user = typeof body.user === 'string' ? body.user.trim() : '';
  const pass = typeof body.pass === 'string' ? body.pass : '';
  if (!user) fail(400, 'erro.configurarUtilizador');
  if (user.length > USER_MAX || /[\u0000-\u001f\u007f]/.test(user)) fail(400, 'erro.configurarUtilizadorInvalido', { max: USER_MAX });
  if (pass.length < PASS_MIN) fail(400, 'erro.configurarPasswordCurta');
  if (pass.length > 256) fail(400, 'erro.configurarPasswordLonga');
  if (creatingAccount || !setup.gastar(cookie)) return sendJson(res, 409, { error: t('erro.contaJaCriada') });
  creatingAccount = true;
  let rec;
  try {
    const salt = crypto.randomBytes(16).toString('base64url');
    const envSalt = crypto.randomBytes(16).toString('base64url');
    rec = { user, salt, hash: (await scrypt(pass, salt, SCRYPT_P)).toString('base64url'), p: SCRYPT_P, env: await envMark(envSalt), envSalt, changed: Date.now(), created: Date.now() };
    if (!(await createPassFileOnce(rec))) {
      console.error(`Configuração: ${PASS_FILE} apareceu entretanto (outro processo?). A conta não foi criada aqui; reinicia o servidor.`);
      setup.fechar();
      return sendJson(res, 409, { error: t('erro.contaJaCriada') });
    }
  } catch (e) {
    creatingAccount = false;
    setup.reabrir(); // (sai um código novo nos registos, para tentar outra vez)
    throw e;
  }
  // A conta existe: o assistente deixa de existir
  STORED_PASS = rec;
  AUTH_USER = user;
  AUTH_ON = true;
  SETUP = false;
  setup.fechar();
  computePassVersion();
  // (uma pasta de dados com o segundo fator, sessões ou dispositivos de uma conta que já não existe: são esquecidos)
  if (await security.reset()) console.warn('Configuração: a pasta de dados tinha segundo fator, sessões ou dispositivos lembrados de uma conta anterior: foram esquecidos.');
  await tokens.prune(PASS_VERSION);
  console.log('Configuração: conta criada no browser. O assistente continua só nesta sessão, até ao último passo.');
  const jti = crypto.randomBytes(16).toString('base64url');
  const out = await startSession(req, res, 'password', { jti });
  // (os passos que faltam, o segundo fator e o backup, são desta sessão; sem a marca, recarregar a página já não os
  // mostra, mas a conta existe e o resto faz-se nas Definições)
  try { await wizard.abrir(jti); } catch (e) { console.error('Configuração: não foi possível gravar o estado do assistente:', e && e.message); }
  res.setHeader('Set-Cookie', [...[].concat(res.getHeader('Set-Cookie') || []), makeCookie(req, setupCookieName(req), '', 0)]);
  // A nota de boas-vindas (caderno vazio), já na língua escolhida no assistente: o último passo abre-a
  if (welcomePending || welcomeSeeding) await seedWelcome(req);
  return sendJson(res, 201, { ...out, boasVindas: welcomePath });
}

const server = http.createServer(async (req, res) => {
  res.req = req;
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { return send(res, 400, tDe(req)('erro.pedidoInvalidoCurto')); }
  const p = url.pathname;

  if (p === '/healthz') return send(res, 200, 'ok', { 'Content-Type': 'text/plain' });
  if (!SETUP && !AUTH_ON && !hostAllowed(req)) {
    const t = tDe(req);
    return send(res, 421, PUBLIC_URL ? t('erro.semAutenticacaoHost', { host: PUBLIC_URL.host }) : t('erro.semAutenticacaoLocal'), { 'Content-Type': 'text/plain; charset=utf-8' });
  }

  try {
    // Sem conta: só o assistente. Com conta: o resto do assistente na sessão que a criou e, concluído, /configurar
    // leva à app e a API dele dá 404, também depois de reiniciar (handleSetupDone)
    if (SETUP) return await handleSetup(req, res, url);
    if (isSetupPath(p)) return await handleSetupDone(req, res, url);

    // API e MCP dos agentes: só com token de API. Não usam o cookie da sessão, por isso ficam fora da regra da origem
    // (um site alheio não consegue pôr o cabeçalho Authorization num pedido sem o servidor o autorizar por CORS).
    if (isAgentPath(p)) {
      // A descrição OpenAPI não tem dados do dono: a página «API e MCP» da app lê-a com a sessão, sem token.
      // É a única coisa de /api/v1 que a sessão abre, e só a ler; com um cabeçalho Authorization vale o token.
      if (p === '/api/v1/openapi.json' && req.method === 'GET' && AUTH_ON && !req.headers.authorization && getSession(req)) return sendOpenapi(req, res);
      return await handleAgent(req, res, url);
    }

    const mutating = req.method !== 'GET' && req.method !== 'HEAD';
    if (mutating && !sameOrigin(req)) return sendJson(res, 403, { error: tDe(req)('erro.origemNaoPermitida') });

    // Partilhas públicas: só leitura, sem sessão
    if (!mutating && (p.startsWith('/p/') || p.startsWith('/api/publico/'))) return await handlePublic(req, res, p);

    if (p === '/api/login/estado' && req.method === 'GET') return handleLoginState(req, res);
    if (p.startsWith('/api/login')) {
      if (req.method !== 'POST') return sendJson(res, 405, { error: tDe(req)('erro.metodoNaoPermitido') });
      if (!AUTH_ON) return sendJson(res, 200, { user: null, exp: null });
      if (p === '/api/login') return await handleLogin(req, res);
      if (p === '/api/login/codigo') return await handleLoginCode(req, res);
      if (p === '/api/login/passkey/opcoes') return await handleLoginPasskeyOptions(req, res);
      if (p === '/api/login/passkey') return await handleLoginPasskey(req, res);
      return sendJson(res, 404, { error: tDe(req)('erro.rotaInexistente') });
    }

    const session = getSession(req);

    if (p === '/api/logout') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: tDe(req)('erro.metodoNaoPermitido') });
      return await handleLogout(req, res, session);
    }

    if (!session) {
      if (p.startsWith('/api/')) return sendJson(res, 401, { error: tDe(req)('erro.sessaoExpirada') });
      if (mutating) return send(res, 405, tDe(req)('erro.metodoNaoPermitidoCurto'));
      if (isPublicAsset(p)) return await serveStatic(req, res, url);
      // Navegação sem sessão: vai para o login (o fragmento #documento é preservado pelo browser)
      return send(res, 302, '', { Location: '/login', 'Cache-Control': 'no-store' });
    }

    if (p === '/login' || p === '/login.html') return send(res, 302, '', { Location: '/', 'Cache-Control': 'no-store' });
    if (welcomePending || welcomeSeeding) await seedWelcome(req);
    if (p === '/api/session') return sendJson(res, 200, { user: session.u, exp: session.exp, auth: AUTH_ON, ...(DISABLE_2FA && AUTH_ON ? { sem2fa: true } : {}) });
    if (p.startsWith('/api/seguranca')) {
      if (!AUTH_ON) return sendJson(res, 400, { error: tDe(req)('erro.autenticacaoDesligada') });
      return await handleSecurity(req, res, p.split('/').filter(Boolean), session);
    }
    if (p.startsWith('/api/')) return await handleApi(req, res, url);
    if (mutating) return send(res, 405, tDe(req)('erro.metodoNaoPermitidoCurto'));
    if (p.startsWith('/media/')) return await sendMedia(req, res, p.slice(7));
    return await serveStatic(req, res, url);
  } catch (err) {
    if (!err.status) console.error(err);
    if (!res.headersSent) sendJson(res, err.status || 500, { error: err.status ? mensagem(err, tDe(req)) : tDe(req)('erro.interno'), ...(err.data || {}) });
  }
});
server.headersTimeout = 20000;
server.requestTimeout = 120000;

// Avisos em cada arranque: os modos que baixam a proteção ficam à vista nos registos (e não esquecidos num redeploy)
function startupWarnings() {
  if (DISABLE_2FA && AUTH_ON) console.warn('AVISO: DISABLE_2FA=true: a verificação em dois passos está DESLIGADA e só a password protege a conta. Remove a variável assim que voltares a entrar.');
  if (TRUST_PROXY) console.log('TRUST_PROXY=true: o IP e o esquema vêm de X-Forwarded-For e X-Forwarded-Proto (só com um proxy à frente que os escreva).');
  if (!PERSISTENCIA.persistente) console.warn(avisoDados());
}

// O aviso de dados sem volume persistente, nos registos de cada arranque
const MOTIVOS_DADOS = {
  raiz: 'nothing is mounted there, so it is inside the container', // i18n: fixo (registo do arranque)
  anonimo: 'an anonymous volume, which a new container does not reuse', // i18n: fixo (registo do arranque)
  tmpfs: 'a tmpfs, in memory', // i18n: fixo (registo do arranque)
  'empty-dir': 'a Kubernetes emptyDir', // i18n: fixo (registo do arranque)
  teste: 'test' // i18n: fixo (registo do arranque)
};
function avisoDados() {
  const bar = '!'.repeat(72);
  return [
    bar,
    `!! WARNING: the data folder (${DATA_DIR}) is not on a persistent volume: it will be lost on the next deploy.`,
    `!! AVISO: a pasta de dados (${DATA_DIR}) não está num volume persistente: perde-se no próximo deploy.`, // i18n: fixo (registo do arranque)
    `!! It is ${MOTIVOS_DADOS[PERSISTENCIA.motivo] || PERSISTENCIA.motivo}. Mount a named volume or a host folder at ${DATA_DIR}:`,
    '!!   docker run -v markton_data:/data ..., the markton_data volume of the Compose files, or in Coolify the',
    '!!   Docker Compose build pack (or a Persistent Storage at /data). See ' + README_DADOS,
    ...(SETUP && !AUTH_ON ? [ALLOW_EPHEMERAL_DATA
      ? '!! ALLOW_EPHEMERAL_DATA=true: the setup wizard creates the account anyway.'
      : EFEMERO_ACEITE
        ? '!! The setup wizard was told to continue for testing only.'
        : '!! The setup wizard will not create the account until then (or until you choose to continue for testing only).'] : []),
    bar
  ].join('\n');
}

(async () => {
  await fs.mkdir(DATA_DIR, { recursive: true });
  // Os ficheiros internos de quando a app se chamava Folha (.folha-*) passam a .markton-*, antes de alguém os ler
  // (lib/migrar.js). Se isto falhar, o servidor não arranca: arrancar sem eles era arrancar sem a password mudada, o
  // 2FA, as sessões e os tokens.
  const mig = await migrarDados(DATA_DIR);
  if (mig.mudados.length) console.log(`Dados da Folha: ${mig.mudados.length} ficheiro(s) interno(s) passaram a .markton-* (${mig.mudados.join(', ')})`);
  if (mig.ficaram.length) console.warn(`AVISO: ${mig.ficaram.join(', ')}: já existe o ficheiro .markton-* com o mesmo nome, e é esse que vale. O .folha-* ficou como estava; apaga-o depois de confirmares que está tudo bem.`);
  if (mig.maisRecentes.length) console.warn(`AVISO: ${mig.maisRecentes.join(', ')}: o .folha-* é mais recente do que o .markton-* (a Folha escreveu-o depois da mudança, por exemplo por ainda estar a correr). O que lá está não entra no Markton: para o usar, para o servidor e põe-no no lugar do .markton-* com o mesmo nome.`);
  await loadSecret();
  // Sem conta (nem as variáveis nem o ficheiro da password) e sem ALLOW_NO_AUTH: o assistente do primeiro arranque
  SETUP = !AUTH_ON && !ALLOW_NO_AUTH;
  // A pasta de dados está num volume persistente? (nos testes, o resultado pode vir de MARKTON_TEST_PERSISTENCIA:
  // «nao» ou «sim»)
  const testePersistencia = process.env.NODE_ENV === 'test' ? process.env.MARKTON_TEST_PERSISTENCIA : '';
  PERSISTENCIA = testePersistencia ? { verificado: true, persistente: testePersistencia !== 'nao', motivo: 'teste' } : verificarPersistencia({ dataDir: DATA_DIR });
  try { EFEMERO_ACEITE = Number(JSON.parse(await fs.readFile(DADOS_EFEMEROS_FILE, 'utf8')).aceite) || null; } catch { /* sem escolha */ }
  startupWarnings();
  // Uma nota cifrada a mudar de sítio quando o processo morreu: desfaz-se (e os temporários .cifra-* vão-se); uma união
  // de espaços com as notas já no sítio novo: acaba-se (lib/store.js, recover)
  // (se falhar, fica no log e o servidor arranca na mesma: nada aqui pode impedir o arranque)
  try {
    const rec = await store.recover();
    if (rec.desfeito) console.log(`Notas cifradas: ${rec.desfeito} movimento(s) que ficaram a meio foram desfeitos (tudo voltou ao sítio de antes)`);
    if (rec.apagados) console.log(`Notas cifradas: ${rec.apagados} ficheiros temporários apagados`);
    // (nunca apagados: são versões cifradas de notas, e só se apagam à mão, depois de as ver)
    if (rec.orfaos.length) console.warn(`AVISO: notas cifradas: ${rec.orfaos.length} cópia(s) .cifra-*.bak sem diário na pasta de dados (${rec.orfaos.join(', ')}). Ficam onde estão; cada uma é o ficheiro cifrado de uma nota antes de mudar de sítio (abre-se com a frase-passe no caminho que o cabeçalho indica). Podem ser apagadas depois de confirmares que as notas estão bem.`);
    if (rec.unioes) console.log(`Espaços: ${rec.unioes} união(ões) que ficaram a meio foram acabadas (o histórico, os favoritos, as partilhas e a configuração acompanharam as notas)`);
    if (rec.ignorados.length) console.warn(`AVISO: diário(s) de um movimento ou de uma união de espaços a meio que não foi possível acabar nem desfazer (${rec.ignorados.join(', ')}). Ficam na pasta de dados, com os ficheiros que referem.`);
  } catch (e) {
    console.error('ERRO: notas cifradas: não foi possível ver os movimentos a meio ao arrancar (o servidor arranca na mesma):', e && e.stack ? e.stack : e);
  }
  // Uma reposição de backup que ficou a meio: desfaz-se (lib/restauro.js); os .zip preparados e não repostos vão-se
  try {
    const r = await restore.recover();
    if (r.desfeito) console.log('Backup: uma reposição que ficou a meio foi desfeita (tudo voltou ao estado de antes)');
    if (r.ignorado) console.warn('AVISO: backup: o diário de uma reposição a meio (.restauro-diario.json) não é válido. Fica na pasta de dados, com as pastas .restauro-tmp-*.');
  } catch (e) {
    console.error('ERRO: backup: não foi possível ver se ficou uma reposição a meio (o servidor arranca na mesma):', e && e.stack ? e.stack : e);
  }
  // O assistente que ficou a meio depois de criar a conta (só vale para a sessão que a criou; ver handleSetupDone)
  await wizard.load();
  applyImagePolicy(await store.getConfig());
  const swVersion = await buildServiceWorker();
  APP_VERSION = await appVersion(swVersion);
  console.log(`Service worker versão ${swVersion}`);
  const { docs } = await store.list();
  if (docs.length === 0) {
    if (WELCOME) await createWelcome(WELCOME);
    else welcomePending = true;
  }
  try { await configureBackup(); } catch (e) { console.error('ERRO: backup git: a configuração não se leu (fica desligado):', e && e.message); }
  backupStarted = true;
  backup.start();
  setTimeout(runMaintenance, 5 * 60 * 1000).unref();
  setInterval(runMaintenance, 24 * 3600 * 1000).unref();
  // (a porta que ficou aberta: com PORT=0 é o sistema que a escolhe, e os testes leem-na desta linha)
  server.listen(PORT, () => {
    console.log(`Markton a correr na porta ${server.address().port}, dados em ${DATA_DIR}${backup.enabled ? ' | backup git: ' + backup.status().repo : ''}`);
    if (SETUP) {
      setup.start();
      setInterval(() => setup.tick(), 30 * 1000).unref();
    } else if (!AUTH_ON) console.warn(NO_AUTH_WARNING);
  });
})();

// O caminho da nota de boas-vindas, se foi semeada por este processo (o assistente abre-a no fim)
let welcomePath = null;
async function createWelcome(w) {
  const welcome = await fs.readFile(path.join(__dirname, 'welcome', w.file), 'utf8').catch(() => '# ' + w.title + '\n');
  await store.create(w.title, welcome);
  welcomePath = w.title;
}
// Sem WELCOME_LANG: a nota de boas-vindas sai no primeiro pedido com sessão, na língua de quem pede, se o caderno
// ainda estiver vazio (os pedidos que chegam ao mesmo tempo esperam pela mesma)
let welcomePending = false;
let welcomeSeeding = null;
function seedWelcome(req) {
  if (!welcomeSeeding) {
    welcomePending = false;
    welcomeSeeding = (async () => {
      const { docs } = await store.list();
      if (!docs.length) await createWelcome(trDe(req).lingua === 'pt-PT' ? WELCOMES['pt-pt'] : WELCOMES.en);
    })().catch((e) => console.error('Nota de boas-vindas:', e)).finally(() => { welcomeSeeding = null; });
  }
  return welcomeSeeding;
}

// Manutenção diária: esvazia o lixo antigo e apaga imagens que nada usa
async function runMaintenance() {
  try {
    if (TRASH_DAYS > 0) {
      const r = await store.trashPurge(TRASH_DAYS * 24 * 3600 * 1000);
      if (r.removed) console.log(`Lixo: ${r.removed} itens com mais de ${TRASH_DAYS} dias apagados definitivamente`);
    }
    const h = await store.historyCleanup();
    if (h.removed) console.log(`Histórico: ${h.removed} versões de documentos que já não existem apagadas`);
    const m = await store.mediaCleanup();
    if (m.removed) console.log(`Imagens: ${m.removed} sem uso apagadas (${Math.round(m.bytes / 1024)} KB)`);
  } catch (e) {
    console.error('Manutenção falhou:', e);
  }
}

process.on('SIGTERM', async () => {
  await security.flush().catch(() => {});
  await tokens.flush().catch(() => {});
  process.exit(0);
});
