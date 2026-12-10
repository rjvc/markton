'use strict';
// A configuração do repositório de backup git (Definições › Dados e backup, e o passo do backup no assistente do
// primeiro arranque): o URL, o token e o intervalo. A API é a mesma para os dois sítios: GET/POST/DELETE
// /api/backup/config e POST /api/backup/config/testar.
//
// - O ambiente manda: com BACKUP_GIT_REPO, BACKUP_GIT_URL ou BACKUP_GIT_TOKEN definidos, a configuração vem dele e a
//   app só a mostra (não se edita).
// - Configurado na app, fica em .markton-backup-git.json, com permissões 600 (só o dono do processo o lê; no Windows
//   as permissões POSIX não existem e o ficheiro fica com as da pasta de dados: é o melhor que se consegue). Esse
//   ficheiro nunca entra no backup .zip nem no git (as listas brancas de lib/store.js e lib/backup.js).
// - O token só se escreve: nunca volta ao browser (a vista diz só se está definido), nunca vai para os registos nem
//   para as mensagens de erro. Mudar o endereço pede o token outra vez: o guardado nunca vai para outro servidor.
// - O URL passa pela mesma verificação da reposição e do envio (lib/git-seguro.js, checkUrl): só https, nada da rede
//   interna (salvo com BACKUP_GIT_ALLOW_PRIVATE no ambiente).
const fs = require('node:fs/promises');
const path = require('node:path');
const { httpError } = require('./erro');

const FILE = '.markton-backup-git.json';
const INTERVALOS = { min: 5, max: 24 * 60, omissao: 10 };

// allowPrivate: BACKUP_GIT_ALLOW_PRIVATE, do ambiente (nada do que chega pela API o liga); a vista diz se está ligado
function createBackupConfig({ dataDir, env = process.env, checkUrl, allowPrivate = false, lookup }) {
  const file = path.join(dataDir, FILE);
  const fromEnv = Boolean(env.BACKUP_GIT_REPO || env.BACKUP_GIT_URL || env.BACKUP_GIT_TOKEN);
  const envInterval = () => Number(env.BACKUP_INTERVAL_MIN || INTERVALOS.omissao);

  async function load() {
    let raw;
    try { raw = JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; }
    if (!raw || typeof raw.url !== 'string' || !raw.url) return null;
    return {
      url: raw.url,
      token: typeof raw.token === 'string' ? raw.token : '',
      intervalo: Number.isInteger(raw.intervalo) ? raw.intervalo : INTERVALOS.omissao
    };
  }

  async function write(cfg) {
    const tmp = file + '.' + process.pid + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(cfg), { mode: 0o600 });
    await fs.chmod(tmp, 0o600).catch(() => {});
    await fs.rename(tmp, file);
  }

  // O que vai para createBackup (lib/backup.js); null sem repositório
  async function effective() {
    if (fromEnv) {
      return {
        repo: env.BACKUP_GIT_REPO || '', url: env.BACKUP_GIT_URL || '', token: env.BACKUP_GIT_TOKEN || '',
        branch: env.BACKUP_GIT_BRANCH || 'main', insecureHttp: env.BACKUP_GIT_HTTP === 'true', intervalMin: envInterval()
      };
    }
    const c = await load();
    if (!c) return null;
    return { repo: '', url: c.url, token: c.token, branch: 'main', insecureHttp: false, intervalMin: c.intervalo };
  }

  // O que o browser vê: nunca o token
  async function view() {
    if (fromEnv) {
      return { fonte: 'ambiente', editavel: false, url: env.BACKUP_GIT_REPO || stripCredentials(env.BACKUP_GIT_URL || ''), tokenDefinido: Boolean(env.BACKUP_GIT_TOKEN), intervalo: envInterval(), privados: allowPrivate };
    }
    const c = await load();
    if (!c) return { fonte: null, editavel: true, url: '', tokenDefinido: false, intervalo: INTERVALOS.omissao, privados: allowPrivate };
    return { fonte: 'app', editavel: true, url: c.url, tokenDefinido: Boolean(c.token), intervalo: c.intervalo, privados: allowPrivate };
  }

  // body: { url, token?, intervalo? }. token: ausente = fica o guardado (só com o mesmo endereço); '' = sem token
  async function save(body) {
    if (fromEnv) throw httpError(409, 'erro.backupConfig.ambiente');
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!url || url.length > 2000) throw httpError(400, 'erro.restauroGit.url');
    if (body.token !== undefined && (typeof body.token !== 'string' || body.token.length > 1000)) throw httpError(400, 'erro.restauroGit.token');
    const intervalo = body.intervalo === undefined ? INTERVALOS.omissao : Number(body.intervalo);
    if (!Number.isInteger(intervalo) || intervalo < INTERVALOS.min || intervalo > INTERVALOS.max) throw httpError(400, 'erro.backupConfig.intervalo', { min: INTERVALOS.min, max: INTERVALOS.max });
    const checked = await checkUrl(url, { allowPrivate, lookup });
    const old = await load();
    let token;
    if (body.token !== undefined) token = body.token.trim();
    else if (old && old.url === checked.url) token = old.token;
    else if (old && old.token) throw httpError(400, 'erro.backupConfig.tokenOutraVez');
    else token = '';
    await write({ url: checked.url, token, intervalo });
    return view();
  }

  async function remove() {
    if (fromEnv) throw httpError(409, 'erro.backupConfig.ambiente');
    await fs.rm(file, { force: true });
  }

  // Para «Testar ligação»: o repositório a testar ({ url, basic, allowPrivate, secrets }), do que vem no
  // pedido ou do configurado. O token guardado só vai para o endereço guardado.
  async function testTarget(body, basicOf) {
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (url) {
      if (url.length > 2000) throw httpError(400, 'erro.restauroGit.url');
      if (body.token !== undefined && (typeof body.token !== 'string' || body.token.length > 1000)) throw httpError(400, 'erro.restauroGit.token');
      let token = typeof body.token === 'string' ? body.token.trim() : '';
      if (body.token === undefined && !fromEnv) {
        const old = await load();
        if (old && old.url === (await checkUrl(url, { allowPrivate, lookup })).url) token = old.token;
      }
      return { url, basic: basicOf(token), allowPrivate, lookup, secrets: [token] };
    }
    return null; // (o configurado: quem chama usa backup.source())
  }

  return { load, effective, view, save, remove, testTarget, fromEnv, FILE, INTERVALOS };
}

function stripCredentials(u) {
  return String(u).replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]+@/i, '$1');
}

module.exports = { createBackupConfig, FILE, INTERVALOS };
