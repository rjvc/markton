'use strict';
// Backup automático dos documentos para um repositório git (ex.: repositório privado no GitHub).
// Usa um git-dir próprio (/data/.git-backup) com /data como árvore de trabalho, e nunca inclui segredos.
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { httpError } = require('./erro');
const { checkUrl, safeArgs, safeEnv } = require('./git-seguro');

// O que vai para o repositório: lista branca, a mesma do backup .zip (lib/store.js, backupEntries), para que um backup
// git se reponha tal como está (lib/restauro.js). Tudo fica de fora (os segredos .markton-*.json de hoje e os que uma
// versão futura juntar, os temporários, os diários, as cópias .restauro-*), menos as notas (.md) nas pastas que não são
// ocultas, as imagens e PDF (.media), o histórico (.historico), o lixo (.lixo, com o índice e o histórico dos itens), a
// configuração, os favoritos, as partilhas públicas e o manifesto (.markton-backup.json, escrito antes de cada commit:
// o git não guarda as datas das notas nem as pastas vazias).
const EXCLUDE = [
  '*',
  '!*/',
  '!*.md',
  '.*',
  '!/.media/',
  '!/.media/*',
  '/.media/*.tmp',
  '!/.historico/',
  '!/.lixo/',
  '!/.lixo/.historico/',
  '!/.lixo/.indice.json',
  '!/.markton-config.json',
  '!/.markton-meta.json',
  '!/.markton-partilhas.json',
  '!/.markton-backup.json'
];

// O envio tem as proteções de lib/git-seguro.js, as mesmas da reposição: o URL é verificado antes de cada envio (só
// https, nada da rede interna, com o DNS fixado para esse envio), sem redirecionamentos, sem hooks, protocol.allow
// restrito, e o token só no ambiente de cada comando.
// insecureHttp: aceitar um BACKUP_GIT_URL em http:// (o token e as notas iam sem cifra). Só com pedido explícito.
// allowPrivate: BACKUP_GIT_ALLOW_PRIVATE (um repositório na rede local ou no próprio servidor, por https ou http).
// manifest: () => o manifesto do backup (lib/store.js, backupManifest), escrito em .markton-backup.json antes de cada commit
// lookup, execFileFn: para os testes (a resolução de nomes de checkUrl; ver o que vai na linha de comandos e no ambiente)
function createBackup({ dataDir, repo = '', url = '', token = '', branch = 'main', intervalMin = 10, insecureHttp = false, allowPrivate = false, manifest = null, log = console, lookup, execFileFn = execFile } = {}) {
  const exec = execFileFn;
  const given = url || (repo ? `https://github.com/${repo.replace(/^\/+|\.git$/g, '')}.git` : '');
  const enabled = Boolean(given);
  const GIT_DIR = path.join(dataDir, '.git-backup');
  // Credenciais escritas no próprio URL (https://utilizador:token@servidor/…): nunca aparecem em erros e nunca ficam
  // escritas no repositório local (/data/.git-backup/config, dentro do volume e de qualquer cópia dele). O remoto
  // fica sem elas e vão, como o token, por um cabeçalho passado pelo ambiente.
  const userinfo = (/^[a-z][a-z0-9+.-]*:\/\/([^@/]+)@/i.exec(given) || [])[1] || '';
  const remote = userinfo ? given.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]+@/i, '$1') : given;
  const display = repo || remote;
  const plainHttp = /^http:\/\//i.test(remote) && !insecureHttp && !allowPrivate;
  const HOOKS = path.join(GIT_DIR, 'sem-hooks');
  // lastError: o último erro, em inglês (o do git vem em inglês); lastErrorKey: a chave do texto (erro.backup.*), quando é
  // um erro nosso, para o servidor o mostrar na língua de quem pede
  const state = { enabled, repo: display, branch, running: false, lastRun: null, lastSuccess: null, lastCommit: null, lastError: null, lastErrorKey: null, lastErrorParams: null, lastChanges: 0 };
  let timer = null;
  let pending = null;

  const decode = (t) => { try { return decodeURIComponent(t); } catch { return t; } };
  const basic = token ? Buffer.from('x-access-token:' + token).toString('base64')
    : userinfo ? Buffer.from(userinfo.split(':').map(decode).join(':')).toString('base64') : '';
  const secrets = [token, basic].filter(Boolean);
  const hidden = [...secrets, userinfo, userinfo.includes(':') ? userinfo.slice(userinfo.indexOf(':') + 1) : ''].filter((t) => t.length >= 4);
  const scrub = (s) => hidden.reduce((acc, t) => acc.split(t).join('***'), String(s || ''));

  // O destino verificado do envio em curso (checkUrl): o DNS fica fixado nesses endereços
  let target = null;
  function git(args, { allowFail = false, auth = false } = {}) {
    const allowHttp = Boolean(target && target.url.startsWith('http:'));
    const pre = [...safeArgs({ hooks: HOOKS, resolve: target && target.resolve, allowHttp }), '--git-dir', GIT_DIR, '--work-tree', dataDir];
    // As credenciais vão pelo ambiente e não pela linha de comandos (que qualquer processo do contentor consegue ler)
    const env = safeEnv({ basic: auth ? basic : '', globalFile: path.join(HOOKS, 'vazio'), allowHttp });
    return new Promise((resolve, reject) => {
      exec('git', [...pre, ...args], {
        cwd: dataDir,
        timeout: 180000,
        maxBuffer: 16 * 1024 * 1024,
        env
      }, (err, stdout, stderr) => {
        if (err && !allowFail) {
          const e = new Error(scrub((stderr || err.message).trim().split('\n').slice(-3).join(' ')));
          e.code = err.code;
          return reject(e);
        }
        resolve({ ok: !err, stdout: String(stdout), stderr: scrub(stderr) });
      });
    });
  }

  // O manifesto só se reescreve quando muda mais do que a data em que foi criado: sem isto, cada backup tinha um commit.
  async function writeManifest(m) {
    const file = path.join(dataDir, '.markton-backup.json');
    const same = (a) => JSON.stringify({ ...a, criado: null });
    try { if (same(JSON.parse(await fs.readFile(file, 'utf8'))) === same(m)) return; } catch { /* não há, ou está estragado */ }
    const tmp = file + '.' + process.pid + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(m), { mode: 0o600 });
    await fs.rename(tmp, file);
  }

  async function ensureRepo() {
    let fresh = false;
    try { await fs.access(path.join(GIT_DIR, 'HEAD')); } catch { fresh = true; }
    if (fresh) {
      await fs.mkdir(GIT_DIR, { recursive: true });
      await git(['init', '-q', '-b', branch]);
    }
    await git(['config', 'user.name', 'Markton']);
    await git(['config', 'user.email', 'markton@localhost']);
    await git(['config', 'core.quotepath', 'false']);
    const cur = await git(['remote', 'get-url', 'origin'], { allowFail: true });
    if (!cur.ok) await git(['remote', 'add', 'origin', remote]);
    else if (cur.stdout.trim() !== remote) await git(['remote', 'set-url', 'origin', remote]);
    await fs.mkdir(path.join(GIT_DIR, 'info'), { recursive: true });
    await fs.writeFile(path.join(GIT_DIR, 'info', 'exclude'), EXCLUDE.join('\n') + '\n');
    // O que passou a estar excluído mas já tinha sido enviado deixa de ser seguido (o próximo commit tira-o do repositório)
    const ignored = await git(['ls-files', '-z', '--cached', '--ignored', '--exclude-standard'], { allowFail: true });
    const paths = ignored.ok ? ignored.stdout.split('\0').filter(Boolean) : [];
    for (let i = 0; i < paths.length; i += 200) {
      await git(['rm', '-q', '--cached', '--ignore-unmatch', '--', ...paths.slice(i, i + 200)], { allowFail: true });
    }
  }

  async function runOnce(reason) {
    state.running = true;
    state.lastRun = Date.now();
    try {
      if (plainHttp) throw httpError(502, 'erro.backup.http');
      target = await checkUrl(remote, { allowPrivate, allowHttp: insecureHttp, lookup });
      await fs.mkdir(HOOKS, { recursive: true });
      await fs.writeFile(path.join(HOOKS, 'vazio'), '');
      await ensureRepo();
      if (manifest) await writeManifest(await manifest());
      await git(['add', '-A', '.']);
      const st = await git(['status', '--porcelain']);
      const changes = st.stdout.split('\n').filter(Boolean).length;
      state.lastChanges = changes;
      if (changes) {
        // (a mensagem do commit é um registo do repositório, não um texto da app)
        await git(['commit', '-q', '-m', `Backup ${new Date().toISOString().slice(0, 16).replace('T', ' ')} (${changes} ${changes === 1 ? 'alteração' : 'alterações'})`]); // i18n: fixo
      }
      const head = await git(['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true });
      if (!head.ok) { state.lastSuccess = Date.now(); state.lastError = null; state.lastErrorKey = null; state.lastErrorParams = null; return { pushed: false, changes }; }
      const sha = head.stdout.trim();
      const lastFile = path.join(GIT_DIR, 'markton-ultimo-envio');
      const last = (await fs.readFile(lastFile, 'utf8').catch(() => '')).trim();
      let pushed = false;
      if (last !== sha || reason === 'manual') {
        let push = await git(['push', '-q', 'origin', `HEAD:refs/heads/${branch}`], { allowFail: true, auth: true });
        if (!push.ok && /rejected|fetch first|non-fast-forward/i.test(push.stderr)) {
          // O repositório remoto tem commits que não temos (ex.: README criado no GitHub): junta sem mudar os documentos
          await git(['fetch', '-q', 'origin', branch], { auth: true });
          await git(['merge', '-q', '-s', 'ours', '--allow-unrelated-histories', '--no-edit', '-m', 'Junta o histórico remoto', 'FETCH_HEAD']); // i18n: fixo
          push = await git(['push', '-q', 'origin', `HEAD:refs/heads/${branch}`], { allowFail: true, auth: true });
        }
        if (!push.ok) throw push.stderr.trim() ? new Error(push.stderr.trim().split('\n').slice(-2).join(' ')) : httpError(502, 'erro.backup.enviar');
        const now = (await git(['rev-parse', 'HEAD'])).stdout.trim();
        await fs.writeFile(lastFile, now);
        state.lastCommit = now.slice(0, 7);
        pushed = true;
      } else {
        state.lastCommit = sha.slice(0, 7);
      }
      state.lastSuccess = Date.now();
      state.lastError = null;
      state.lastErrorKey = null;
      state.lastErrorParams = null;
      return { pushed, changes };
    } catch (e) {
      const erro = e.code === 'ENOENT' ? httpError(502, 'erro.backup.semGit') : e;
      state.lastErrorKey = erro.chave || null;
      state.lastErrorParams = erro.params || null;
      state.lastError = scrub(erro.message);
      log.error('Backup git falhou:', state.lastError);
      throw erro.chave ? erro : Object.assign(new Error(state.lastError), { status: 502 });
    } finally {
      state.running = false;
    }
  }

  // Uma execução de cada vez; pedidos durante uma execução juntam-se à seguinte
  function run(reason = 'auto') {
    if (!enabled) return Promise.reject(httpError(400, 'erro.backup.desligado'));
    if (!pending) pending = runOnce(reason).finally(() => { pending = null; });
    return pending;
  }

  function start() {
    if (!enabled || timer) return;
    const every = Math.max(1, Number(intervalMin) || 10) * 60 * 1000;
    timer = setInterval(() => run().catch(() => {}), every);
    timer.unref();
    setTimeout(() => run().catch(() => {}), 15000).unref();
  }
  function stop() { clearInterval(timer); timer = null; }

  // O repositório configurado, para repor a partir dele (lib/restauro-git.js): o URL sem credenciais e o cabeçalho
  // de autenticação (nunca vão para o browser)
  const source = () => (enabled ? { url: remote, basic, branch, allowHttp: insecureHttp, allowPrivate, secrets: hidden } : null);

  // Espera pelo envio que estiver a correr (antes de trocar a configuração: os dois mexiam no mesmo repositório local)
  const idle = () => (pending ? pending.then(() => {}, () => {}) : Promise.resolve());

  return { enabled, run, start, stop, idle, source, status: () => ({ ...state }), EXCLUDE };
}

module.exports = { createBackup };
