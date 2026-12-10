'use strict';
// Repor a partir de um repositório git de backup (Definições › Dados e backup › «Repor do repositório»): a origem para
// o motor de lib/restauro.js. O repositório é clonado só com o último commit, sem checkout, para uma pasta temporária
// (dentro da pasta temporária da reposição, que se apaga sempre no fim); os ficheiros são lidos do próprio git
// (ls-tree e cat-file), por isso nunca se escreve no disco um ficheiro, uma ligação simbólica ou um submódulo do
// repositório: o motor valida cada entrada e só ele escreve.
//
// Segurança: as proteções de lib/git-seguro.js (só https, nada da rede interna com o DNS fixado, sem redirecionamentos,
// sem hooks nem submódulos, o token só no ambiente do comando e tirado de qualquer mensagem de erro), mais as da
// reposição: limites de tamanho do clone (vigiado enquanto descarrega) e de tempo; o resto (número de ficheiros, bytes
// descomprimidos, nomes, tipos) é o do motor.
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const fsSync = require('node:fs');
const unzip = require('./unzip');
const { httpError } = require('./erro');
const { checkUrl, isPublic, basicOf, safeArgs, safeEnv } = require('./git-seguro');

const MB = 1024 * 1024;

// limits: { maxClone } (bytes da pasta do clone), timeoutMs. git: o executável (os testes trocam-no).
function createGitSource({ limits = {}, git = 'git', spawnFn = spawn } = {}) {
  const L = { maxClone: 2048 * MB, timeoutMs: 10 * 60 * 1000, ...limits };

  // Corre o git com a configuração segura; `basic` vai só pelo ambiente. Devolve { stdout } ou falha com uma mensagem
  // sem segredos. `onSpawn(child)` deixa vigiar o processo (o tamanho do clone).
  function run(args, { basic = '', cwd, hooks, resolve, allowHttp = false, stdout = 'buffer', onSpawn, secrets = [] }) {
    const hidden = [...secrets, basic].filter((s) => s && s.length >= 4);
    const scrub = (s) => hidden.reduce((acc, t) => acc.split(t).join('***'), String(s || ''));
    const cfg = safeArgs({ hooks, resolve, allowHttp });
    const env = safeEnv({ basic, globalFile: path.join(hooks, 'vazio'), allowHttp });
    return new Promise((resolveP, reject) => {
      let child;
      try { child = spawnFn(git, [...cfg, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); } catch { return reject(httpError(502, 'erro.backup.semGit')); }
      const out = [];
      let err = '';
      const timer = setTimeout(() => { child.kill(); err += '\ntimeout'; }, L.timeoutMs);
      if (stdout === 'buffer') child.stdout.on('data', (c) => out.push(c));
      child.stderr.on('data', (c) => { if (err.length < 64 * 1024) err += c; });
      if (onSpawn) onSpawn(child);
      child.on('error', (e) => { clearTimeout(timer); reject(e.code === 'ENOENT' ? httpError(502, 'erro.backup.semGit') : httpError(502, 'erro.restauroGit.falhou', { erro: scrub(e.message) })); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) return resolveP({ stdout: Buffer.concat(out) });
        const msg = scrub(err.trim().split('\n').slice(-2).join(' ')).slice(0, 300);
        reject(Object.assign(httpError(502, 'erro.restauroGit.falhou', { erro: msg || 'git ' + code }), { gitStderr: scrub(err) }));
      });
      if (stdout !== 'buffer') resolveP({ child });
    });
  }

  async function dirSize(dir) {
    let n = 0;
    async function walk(d) {
      let entries;
      try { entries = await fs.readdir(d, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) await walk(f);
        else if (e.isFile()) n += (await fs.stat(f).catch(() => ({ size: 0 }))).size;
      }
    }
    await walk(dir);
    return n;
  }

  // O URL verificado (aqui, mesmo que já venha verificado do servidor: é aqui que se fixa o DNS) e se o git pode usar http
  async function target(repo) {
    const t = await checkUrl(repo.url, { allowPrivate: repo.allowPrivate, allowHttp: repo.allowHttp, lookup: repo.lookup });
    return { ...t, http: t.url.startsWith('http:') };
  }

  // Abre o repositório numa pasta (dentro de `dir`): { source, info: { commit }, cleanup }. repo: { url, basic, branch,
  // allowPrivate, allowHttp, secrets }
  async function open(dir, repo) {
    const where = await target(repo);
    const work = path.join(dir, 'git');
    const hooks = path.join(work, 'sem-hooks');
    const bare = path.join(work, 'repo.git');
    await fs.mkdir(hooks, { recursive: true });
    await fs.writeFile(path.join(hooks, 'vazio'), '');
    const base = { basic: repo.basic, hooks, resolve: where.resolve, allowHttp: where.http, secrets: repo.secrets || [] };
    const cleanup = () => fs.rm(work, { recursive: true, force: true });
    try {
      // O clone, vigiado: passa do limite, ou demora demais, e o processo morre
      let tooBig = false;
      let watcher = null;
      await run(['clone', '--bare', '--depth', '1', '--single-branch', '--no-tags', '--template=', ...(repo.branch ? ['--branch', repo.branch] : []), '--', where.url, bare], {
        ...base,
        cwd: work,
        onSpawn: (child) => {
          watcher = setInterval(async () => {
            if (tooBig) return;
            if ((await dirSize(bare)) > L.maxClone) { tooBig = true; child.kill(); }
          }, 300);
        }
      }).catch((e) => { throw tooBig ? httpError(413, 'erro.restauroGit.grande', { max: Math.round(L.maxClone / MB) }) : e; }).finally(() => clearInterval(watcher));
      if (tooBig || (await dirSize(bare)) > L.maxClone) throw httpError(413, 'erro.restauroGit.grande', { max: Math.round(L.maxClone / MB) });
      const g = (args, o = {}) => run(['--git-dir', bare, ...args], { ...base, cwd: work, ...o });
      const [sha, date] = (await g(['log', '-1', '--format=%H%x00%cI'])).stdout.toString('utf8').trim().split('\0');
      // (o git não guarda as datas dos ficheiros: sem o manifesto, as notas ficam com a data do commit)
      const when = Number.isNaN(Date.parse(date)) ? null : new Date(date);
      const listing = (await g(['ls-tree', '-r', '-t', '-z', '--long', 'HEAD'])).stdout;
      const entries = [];
      let declared = 0;
      for (const rec of listing.toString('utf8').split('\0')) {
        if (!rec) continue;
        const tab = rec.indexOf('\t');
        const [mode, type, oid, size] = rec.slice(0, tab).trim().split(/\s+/);
        const name = rec.slice(tab + 1);
        const shown = name.replace(/[\u0000-\u001f\u007f]/g, '?').slice(0, 200);
        if (mode === '120000') throw httpError(400, 'erro.zip.ligacao', { nome: shown });
        if (mode === '160000' || type === 'commit') throw httpError(400, 'erro.restauroGit.submodulo', { nome: shown });
        if (type !== 'tree' && type !== 'blob') throw httpError(400, 'erro.zip.tipo', { nome: shown });
        const safe = unzip.safeName(type === 'tree' ? name + '/' : name);
        if (!safe) throw httpError(400, 'erro.zip.caminho', { nome: shown });
        const usize = type === 'blob' ? Number(size) : 0;
        declared += usize;
        entries.push({ name: safe.segs.join('/'), segs: safe.segs, dir: safe.dir, oid, usize, mtime: when });
      }
      // Lê um ficheiro do git, a contar os bytes reais (os do ls-tree são só para recusar cedo)
      async function stream(e, sink, budget, cap = Infinity) {
        const { child } = await g(['cat-file', 'blob', e.oid], { stdout: 'stream' });
        let n = 0;
        const counter = new Transform({
          transform(chunk, _e, done) {
            n += chunk.length;
            budget.left -= chunk.length;
            if (budget.left < 0) return done(httpError(413, 'erro.zip.grandeDemais', { max: Math.round(budget.max / MB) }));
            if (n > cap) return done(httpError(413, 'erro.zip.ficheiroGrande', { nome: e.name.slice(0, 200), max: Math.round(cap / MB) }));
            done(null, chunk);
          }
        });
        const exited = new Promise((r) => child.on('close', r));
        try {
          await pipeline(child.stdout, counter, sink);
        } catch (err) {
          child.kill();
          if (err.status) throw err;
          throw httpError(400, 'erro.zip.corrompido', { nome: e.name.slice(0, 200) });
        }
        if ((await exited) !== 0 || n !== e.usize) throw httpError(400, 'erro.zip.corrompido', { nome: e.name.slice(0, 200) });
      }
      const source = {
        entries, declared,
        async read(e, budget, cap) {
          const chunks = [];
          const { Writable } = require('node:stream');
          await stream(e, new Writable({ write(c, _x, done) { chunks.push(c); done(); } }), budget, cap);
          return Buffer.concat(chunks);
        },
        async extractTo(e, dest, budget) {
          const out = fsSync.createWriteStream(dest, { flags: 'wx', mode: 0o600 });
          try { await stream(e, out, budget); } catch (err) { out.destroy(); await fs.rm(dest, { force: true }).catch(() => {}); throw err; }
        }
      };
      return { source, info: { commit: { sha: sha.slice(0, 12), data: date } }, cleanup };
    } catch (e) {
      await cleanup().catch(() => {});
      throw e;
    }
  }

  // «Testar ligação»: ls-remote com o token (para a configuração do repositório)
  async function test(dir, repo) {
    const t = await target(repo);
    const hooks = path.join(dir, 'sem-hooks');
    await fs.mkdir(hooks, { recursive: true });
    await fs.writeFile(path.join(hooks, 'vazio'), '');
    try {
      const r = await run(['ls-remote', '--heads', '--', t.url], { basic: repo.basic, hooks, resolve: t.resolve, allowHttp: t.http, cwd: dir, secrets: repo.secrets || [] });
      return { ok: true, ramos: r.stdout.toString('utf8').split('\n').filter(Boolean).length };
    } finally {
      await fs.rm(hooks, { recursive: true, force: true }).catch(() => {});
    }
  }

  return { open, test, run };
}

module.exports = { createGitSource, checkUrl, isPublic, basicOf };
