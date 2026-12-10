'use strict';
// Repor a partir de um repositório git (lib/restauro-git.js): os URL perigosos são recusados (só https, nada da rede
// interna, nem por um nome que lá vá dar); o token nunca vai na linha de comandos, nem para as mensagens de erro, nem
// fica no remote do clone; a pasta temporária apaga-se sempre, também quando o clone falha.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { execFileSync } = require('node:child_process');
const { createStore } = require('../../lib/store');
const { createRestore } = require('../../lib/restauro');
const { createGitSource, checkUrl, basicOf } = require('../../lib/restauro-git');
const { startGitServer } = require('../helpers/git-http');

const TOKEN = 'ghp_tokenSecretoDeTeste1234567890';
const BASIC = basicOf(TOKEN);
const git = (cwd, ...args) => execFileSync('git', ['-c', 'safe.directory=*', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tmp = (t, prefix) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const lookupTo = (...addrs) => async () => addrs.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
async function rejects(promise, chave, status = 400) {
  await assert.rejects(promise, (e) => { assert.equal(e.chave, chave, e.message); assert.equal(e.status, status); return true; });
}

test('só https: file://, ssh://, git://, http:// e outros esquemas são recusados', async () => {
  for (const url of ['file:///etc', 'file://' + os.tmpdir(), 'ssh://git@github.com/a/b.git', 'git://github.com/a/b.git', 'http://github.com/a/b.git',
    'ext::sh -c touch% /tmp/x', 'ftp://github.com/a/b.git', 'git@github.com:a/b.git']) {
    // (os que nem são um URL dão o erro de endereço inválido)
    await assert.rejects(checkUrl(url, { lookup: lookupTo('140.82.112.3') }), (e) => ['erro.restauroGit.soHttps', 'erro.restauroGit.url'].includes(e.chave) && e.status === 400);
  }
  for (const url of ['file:///etc', 'ssh://git@github.com/a/b.git', 'git://github.com/a/b.git', 'http://github.com/a/b.git']) await rejects(checkUrl(url), 'erro.restauroGit.soHttps');
  await rejects(checkUrl('não é um URL'), 'erro.restauroGit.url');
  await rejects(checkUrl('https://dono:token@github.com/a/b.git'), 'erro.restauroGit.credenciaisNoUrl');
  await rejects(checkUrl('https://github.com/a/b.git?x=1', { lookup: lookupTo('140.82.112.3') }), 'erro.restauroGit.url');
});

test('nada da rede interna: endereços privados, loopback, link-local, IPv6 local e nomes que lá vão dar', async () => {
  const internos = ['https://127.0.0.1/a.git', 'https://127.1.2.3/a.git', 'https://10.0.0.5/a.git', 'https://172.16.0.1/a.git', 'https://172.31.255.255/a.git',
    'https://192.168.1.1/a.git', 'https://169.254.169.254/latest', 'https://0.0.0.0/a.git', 'https://100.64.0.1/a.git', 'https://[::1]/a.git',
    'https://[fc00::1]/a.git', 'https://[::]/a.git', 'https://[::7f00:1]/a.git', 'https://[::ffff:10.0.0.1]/a.git', 'https://[fd12:3456::1]/a.git', 'https://[fe80::1]/a.git', 'https://[::ffff:127.0.0.1]/a.git', 'https://[::ffff:a00:1]/a.git',
    'https://localhost/a.git', 'https://LOCALHOST:8443/a.git', 'https://git.localhost/a.git', 'https://nas.local/a.git', 'https://git.internal/a.git'];
  for (const url of internos) await rejects(checkUrl(url, { lookup: lookupTo('140.82.112.3') }), 'erro.restauroGit.redeInterna');
  // um nome que resolve para dentro (ou para dentro e para fora ao mesmo tempo)
  for (const addrs of [['10.1.2.3'], ['127.0.0.1'], ['169.254.169.254'], ['::1'], ['fd00::5'], ['140.82.112.3', '192.168.0.10']]) {
    await rejects(checkUrl('https://git.exemplo.pt/a.git', { lookup: lookupTo(...addrs) }), 'erro.restauroGit.redeInterna');
  }
  await rejects(checkUrl('https://nao-existe.exemplo.pt/a.git', { lookup: async () => { throw new Error('ENOTFOUND'); } }), 'erro.restauroGit.nome');
  await rejects(checkUrl('https://vazio.exemplo.pt/a.git', { lookup: lookupTo() }), 'erro.restauroGit.nome');
});

test('um nome público: o git liga-se aos endereços verificados (sem DNS rebinding)', async () => {
  const r = await checkUrl('https://github.com/dono/notas.git', { lookup: lookupTo('140.82.112.3', '2606:50c0::1') });
  assert.equal(r.url, 'https://github.com/dono/notas.git');
  assert.equal(r.resolve, 'github.com:443:140.82.112.3,[2606:50c0::1]');
  assert.equal((await checkUrl('https://140.82.112.3:8443/a.git')).resolve, null);
  assert.equal((await checkUrl('https://[2606:50c0::1]/a.git')).host, '2606:50c0::1');
  // com BACKUP_GIT_ALLOW_PRIVATE (allowPrivate): ver os testes dele, mais abaixo
});

// Um git falso: guarda os argumentos e o ambiente, escreve o token no stderr e falha
function fakeGit(calls) {
  return (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    calls.push({ cmd, args, env: opts.env });
    setImmediate(() => {
      child.stderr.end(`fatal: unable to access 'https://x-access-token:${TOKEN}@github.com/': Authorization: Basic ${BASIC} recusado\n`);
      child.stdout.end();
      setImmediate(() => child.emit('close', 128));
    });
    return child;
  };
}

test('o token nunca vai na linha de comandos nem nas mensagens de erro; vai só no ambiente desse comando', async (t) => {
  const calls = [];
  const src = createGitSource({ spawnFn: fakeGit(calls) });
  const dir = tmp(t, 'markton-git-');
  let err;
  await assert.rejects(src.open(dir, { url: 'https://140.82.112.3/dono/notas.git', basic: BASIC, secrets: [TOKEN] }), (e) => { err = e; return true; });
  assert.equal(err.chave, 'erro.restauroGit.falhou');
  for (const s of [err.message, JSON.stringify(err.params), err.gitStderr]) {
    assert.ok(!s.includes(TOKEN) && !s.includes(BASIC), s);
  }
  assert.equal(calls.length, 1);
  const [{ args, env }] = calls;
  const line = args.join(' ');
  assert.ok(!line.includes(TOKEN) && !line.includes(BASIC), line);
  assert.ok(!/extraHeader/i.test(line));
  assert.equal(env.GIT_CONFIG_KEY_0, 'http.extraHeader');
  assert.equal(env.GIT_CONFIG_VALUE_0, 'Authorization: Basic ' + BASIC);
  assert.ok(!Object.entries(process.env).some(([, v]) => String(v).includes(TOKEN)), 'o ambiente do próprio processo fica limpo');
  // a configuração segura: sem hooks, só https, sem redirecionamentos, sem submódulos, sem credenciais guardadas
  for (const c of ['protocol.allow=never', 'protocol.https.allow=always', 'http.followRedirects=false', 'submodule.recurse=false', 'credential.helper=']) assert.ok(args.includes(c), c);
  assert.ok(args.some((a) => /^core\.hooksPath=.+sem-hooks$/.test(a)));
  assert.ok(!args.includes('protocol.http.allow=always'));
  assert.deepEqual(args.slice(args.indexOf('clone'), args.indexOf('--') ), ['clone', '--bare', '--depth', '1', '--single-branch', '--no-tags', '--template=']);
  assert.equal(env.GIT_TERMINAL_PROMPT, '0');
  assert.equal(env.GIT_CONFIG_NOSYSTEM, '1');
  // e a pasta do clone já não existe
  assert.deepEqual(fs.readdirSync(dir), []);
});

// Um repositório com um backup, servido em http://127.0.0.1 (o servidor git de teste) e que pede o token
async function repoWithBackup(t, files) {
  const srv = await startGitServer({ token: TOKEN });
  t.after(() => srv.stop());
  const url = srv.create('notas');
  const work = tmp(t, 'markton-work-');
  git(work, 'init', '-q', '-b', 'main');
  for (const [name, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    fs.writeFileSync(path.join(work, name), data);
  }
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'backup');
  git(work, 'push', '-q', path.join(srv.root, 'notas.git'), 'main');
  return { srv, url };
}
const local = (url, basic = BASIC) => ({ url, basic, branch: '', allowPrivate: true, secrets: [TOKEN] });
const MANIFESTO = JSON.stringify({ formato: 'markton-backup', versao: 2, app: '9.9.9', criado: '2026-12-01T10:00:00.000Z', espacos: [], pastas: ['Casa'], datas: { 'Casa/Plano.md': 1764583200000 } });

test('clona com o token no cabeçalho, lê as notas do git, e o remote do clone não guarda o token', async (t) => {
  const { srv, url } = await repoWithBackup(t, { 'Casa/Plano.md': '# Plano', '.markton-backup.json': MANIFESTO });
  const dir = tmp(t, 'markton-git-');
  const src = createGitSource();
  const r = await src.open(dir, local(url));
  try {
    assert.match(r.info.commit.sha, /^[0-9a-f]{12}$/);
    assert.ok(!Number.isNaN(Date.parse(r.info.commit.data)));
    const names = r.source.entries.map((e) => e.name + (e.dir ? '/' : '')).sort();
    assert.deepEqual(names, ['.markton-backup.json', 'Casa/', 'Casa/Plano.md']);
    const e = r.source.entries.find((x) => x.name === 'Casa/Plano.md');
    assert.equal((await r.source.read(e, { left: 1e6, max: 1e6 })).toString(), '# Plano');
    // nada do token no que o clone escreveu no disco
    const cfg = fs.readFileSync(path.join(dir, 'git', 'repo.git', 'config'), 'utf8');
    assert.ok(!cfg.includes(TOKEN) && !cfg.includes(BASIC) && !cfg.includes('x-access-token'), cfg);
    assert.match(cfg, new RegExp(url.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')));
  } finally {
    await r.cleanup();
  }
  assert.ok(srv.seen.some((s) => s.authorization === 'Basic ' + BASIC));
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('token errado: o erro não tem o token, e a pasta temporária é apagada (pelo motor, também)', async (t) => {
  const { url } = await repoWithBackup(t, { 'A.md': '# A' });
  const data = tmp(t, 'markton-dados-');
  const store = createStore(data);
  const restore = createRestore({ dataDir: data, store });
  const src = createGitSource();
  const outro = 'outro-token-errado-123456';
  let err;
  await assert.rejects(restore.prepareWith((dir) => src.open(dir, { ...local(url, basicOf(outro)), secrets: [outro] })), (e) => { err = e; return true; });
  assert.equal(err.chave, 'erro.restauroGit.falhou');
  assert.ok(!err.message.includes(outro) && !err.message.includes(basicOf(outro)), err.message);
  assert.deepEqual(fs.readdirSync(data).filter((n) => n.startsWith('.restauro')), []);
  // um servidor que nem existe (a ligação é recusada): o mesmo
  await assert.rejects(restore.prepareWith((dir) => src.open(dir, local('http://127.0.0.1:1/nada.git'))));
  assert.deepEqual(fs.readdirSync(data).filter((n) => n.startsWith('.restauro')), []);
  // e um URL recusado antes de clonar
  await rejects(restore.prepareWith((dir) => src.open(dir, { url: 'file://' + data, basic: '' })), 'erro.restauroGit.soHttps');
  assert.deepEqual(fs.readdirSync(data).filter((n) => n.startsWith('.restauro')), []);
});

test('ligações simbólicas e submódulos no repositório são recusados; um repositório grande demais também', async (t) => {
  const { srv, url } = await repoWithBackup(t, { 'A.md': '# A' });
  // um commit com uma ligação simbólica (modo 120000), feito à mão no repositório bare
  const blob = execFileSync('git', ['-c', 'safe.directory=*', '--git-dir', path.join(srv.root, 'notas.git'), 'hash-object', '-w', '--stdin'], { input: '/etc/passwd' }).toString().trim();
  const tree = execFileSync('git', ['-c', 'safe.directory=*', '--git-dir', path.join(srv.root, 'notas.git'), 'mktree'], { input: `120000 blob ${blob}\tligacao.md\n` }).toString().trim();
  const commit = srv.git('notas', '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit-tree', tree, '-m', 'x');
  srv.git('notas', 'update-ref', 'refs/heads/main', commit);
  const data = tmp(t, 'markton-dados-');
  const restore = createRestore({ dataDir: data, store: createStore(data) });
  await rejects(restore.prepareWith((dir) => createGitSource().open(dir, local(url))), 'erro.zip.ligacao');
  // um submódulo (modo 160000)
  const sub = execFileSync('git', ['-c', 'safe.directory=*', '--git-dir', path.join(srv.root, 'notas.git'), 'mktree'], { input: `160000 commit ${commit}\tsub\n` }).toString().trim();
  srv.git('notas', 'update-ref', 'refs/heads/main', srv.git('notas', '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit-tree', sub, '-m', 'y'));
  await rejects(restore.prepareWith((dir) => createGitSource().open(dir, local(url))), 'erro.restauroGit.submodulo');
  // grande demais para o limite do clone
  srv.git('notas', 'update-ref', 'refs/heads/main', commit);
  await rejects(restore.prepareWith((dir) => createGitSource({ limits: { maxClone: 10 } }).open(dir, local(url))), 'erro.restauroGit.grande', 413);
  assert.deepEqual(fs.readdirSync(data).filter((n) => n.startsWith('.restauro')), []);
});

test('do repositório à pasta de dados: o motor repõe o backup tal como do .zip', async (t) => {
  const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(16)]);
  const media = 'a'.repeat(32) + '.png';
  const { url } = await repoWithBackup(t, {
    'Casa/Plano.md': '# Plano', [`.media/${media}`]: PNG, '.historico/Casa/Plano/1764583100000.md': '# Plano v1',
    '.markton-meta.json': JSON.stringify({ favoritos: ['Casa/Plano'] }), '.markton-backup.json': MANIFESTO
  });
  const data = tmp(t, 'markton-dados-');
  const store = createStore(data);
  const restore = createRestore({ dataDir: data, store });
  const sum = await restore.prepareWith((dir) => createGitSource().open(dir, local(url)));
  assert.equal(sum.notas, 1);
  assert.equal(sum.imagens, 1);
  assert.equal(sum.versoes, 1);
  assert.equal(sum.favoritos, 1);
  assert.match(sum.commit.sha, /^[0-9a-f]{12}$/);
  await restore.apply(sum.id, 'substituir');
  assert.equal(fs.readFileSync(path.join(data, 'Casa', 'Plano.md'), 'utf8'), '# Plano');
  assert.equal(Math.floor(fs.statSync(path.join(data, 'Casa', 'Plano.md')).mtimeMs), 1764583200000);
  assert.ok(fs.readFileSync(path.join(data, '.media', media)).equals(PNG));
  assert.ok(fs.existsSync(path.join(data, '.historico', 'Casa', 'Plano', '1764583100000.md')));
  assert.deepEqual(fs.readdirSync(data).filter((n) => n.startsWith('.restauro-tmp')), []);
});

test('um backup git antigo (sem manifesto) só se junta, com as notas e as imagens', async (t) => {
  const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(16)]);
  const media = 'b'.repeat(32) + '.png';
  const { url } = await repoWithBackup(t, { 'Velha.md': '# Velha', [`.media/${media}`]: PNG, '.markton-meta.json': '{"favoritos":[]}' });
  const data = tmp(t, 'markton-dados-');
  const restore = createRestore({ dataDir: data, store: createStore(data) });
  const sum = await restore.prepareWith((dir) => createGitSource().open(dir, local(url)));
  assert.equal(sum.antigo, true);
  assert.equal(sum.notas, 1);
  assert.equal(sum.imagens, 1);
  await rejects(restore.apply(sum.id, 'substituir'), 'erro.restauro.antigoSoJuntar');
});

// BACKUP_GIT_ALLOW_PRIVATE (allowPrivate): os mesmos endereços que, sem ele, são recusados
const PRIVADOS = ['127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.1.10', '169.254.10.10', '[::1]', '[fd12:3456::1]', 'localhost', 'gitea.local', 'git.internal'];

test('sem BACKUP_GIT_ALLOW_PRIVATE: endereços privados e localhost são recusados, por https e por http', async () => {
  for (const h of PRIVADOS) {
    await rejects(checkUrl(`https://${h}/dono/notas.git`, { lookup: lookupTo('192.168.1.10') }), 'erro.restauroGit.redeInterna');
    await rejects(checkUrl(`http://${h}/dono/notas.git`, { lookup: lookupTo('192.168.1.10') }), 'erro.restauroGit.soHttps');
  }
});

test('com BACKUP_GIT_ALLOW_PRIVATE: aceites por https e por http, com o DNS fixado; http para a Internet continua recusado', async () => {
  for (const h of PRIVADOS) {
    for (const scheme of ['https', 'http']) {
      const r = await checkUrl(`${scheme}://${h}:3000/dono/notas.git`, { allowPrivate: true, lookup: lookupTo('192.168.1.10') });
      assert.equal(r.port, 3000);
      if (!/^[\d[]/.test(h)) assert.equal(r.resolve, `${h}:3000:192.168.1.10`);
    }
  }
  // um nome que resolve para dentro
  assert.equal((await checkUrl('http://git.casa.pt/a.git', { allowPrivate: true, lookup: lookupTo('10.0.0.7') })).resolve, 'git.casa.pt:80:10.0.0.7');
  // https para a Internet, sim; http para a Internet, não (nem por um nome com um endereço dentro e outro fora)
  assert.ok(await checkUrl('https://github.com/a/b.git', { allowPrivate: true, lookup: lookupTo('140.82.112.3') }));
  await rejects(checkUrl('http://github.com/a/b.git', { allowPrivate: true, lookup: lookupTo('140.82.112.3') }), 'erro.restauroGit.soHttps');
  await rejects(checkUrl('http://misto.exemplo.pt/a.git', { allowPrivate: true, lookup: lookupTo('10.0.0.7', '140.82.112.3') }), 'erro.restauroGit.soHttps');
  // e file://, ssh://, git:// continuam recusados
  for (const url of ['file:///etc', 'ssh://git@192.168.1.10/a.git', 'git://192.168.1.10/a.git']) await rejects(checkUrl(url, { allowPrivate: true }), 'erro.restauroGit.soHttps');
});

test('repor e testar a ligação: sem a opção, o servidor git local é recusado; com ela, funciona (e o DNS fixado é o que o git usa)', async (t) => {
  const { url } = await repoWithBackup(t, { 'A.md': '# A' });
  const data = tmp(t, 'markton-dados-');
  const restore = createRestore({ dataDir: data, store: createStore(data) });
  const src = createGitSource();
  // sem a opção
  await rejects(restore.prepareWith((dir) => src.open(dir, { ...local(url), allowPrivate: false })), 'erro.restauroGit.soHttps');
  await rejects(src.test(tmp(t, 'markton-testar-'), { ...local(url), allowPrivate: false }), 'erro.restauroGit.soHttps');
  const porNome = url.replace('127.0.0.1', 'git.markton.test');
  await rejects(src.test(tmp(t, 'markton-testar-'), { ...local(porNome), allowPrivate: false, lookup: lookupTo('127.0.0.1') }), 'erro.restauroGit.soHttps');
  await rejects(src.test(tmp(t, 'markton-testar-'), { ...local(porNome.replace('http:', 'https:')), allowPrivate: false, lookup: lookupTo('127.0.0.1') }), 'erro.restauroGit.redeInterna');
  // com a opção: o nome git.markton.test não existe no DNS; o git só lá chega pelo endereço fixado
  assert.deepEqual(await src.test(tmp(t, 'markton-testar-'), { ...local(porNome), lookup: lookupTo('127.0.0.1') }), { ok: true, ramos: 1 });
  const sum = await restore.prepareWith((dir) => src.open(dir, { ...local(porNome), lookup: lookupTo('127.0.0.1') }));
  assert.equal(sum.notas, 1);
  await restore.cancel(sum.id);
});
