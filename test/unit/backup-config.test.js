'use strict';
// A configuração do repositório de backup (lib/backup-config.js): o ambiente manda; o token configurado na app fica num
// ficheiro .markton-* com permissões 600, nunca volta na vista, nunca vai para outro endereço, e nunca entra no backup
// .zip nem no git nem nos registos; o URL passa pela verificação da reposição (só https, nada da rede interna).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createBackupConfig, FILE } = require('../../lib/backup-config');
const { createBackup } = require('../../lib/backup');
const { createStore } = require('../../lib/store');
const { checkUrl, basicOf } = require('../../lib/git-seguro');
const { startGitServer } = require('../helpers/git-http');

const TOKEN = 'ghp_tokenGuardadoNaApp0123456789abcdef';
const dataDir = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'markton-backupcfg-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
// (as verificações de DNS dos testes não saem da máquina: os URL aceites são IP públicos escritos à mão)
const URL_A = 'https://140.82.112.3/dono/notas.git';
const URL_B = 'https://140.82.112.4/dono/outro.git';
async function rejects(promise, chave, status = 400) {
  await assert.rejects(promise, (e) => { assert.equal(e.chave, chave, e.message); assert.equal(e.status, status); return true; });
}

test('sem nada: desligado e editável', async (t) => {
  const cfg = createBackupConfig({ dataDir: dataDir(t), env: {}, checkUrl });
  assert.deepEqual(await cfg.view(), { fonte: null, editavel: true, url: '', tokenDefinido: false, intervalo: 10, privados: false });
  assert.equal(await cfg.effective(), null);
});

test('guardar: o token fica num .markton-* com permissões 600 e nunca volta na vista', async (t) => {
  const dir = dataDir(t);
  const cfg = createBackupConfig({ dataDir: dir, env: {}, checkUrl });
  const v = await cfg.save({ url: URL_A, token: TOKEN, intervalo: 30 });
  assert.deepEqual(v, { fonte: 'app', editavel: true, url: URL_A, tokenDefinido: true, intervalo: 30, privados: false });
  assert.ok(!JSON.stringify(v).includes(TOKEN));
  assert.match(FILE, /^\.markton-/);
  const file = path.join(dir, FILE);
  // (no Windows não há permissões POSIX: o ficheiro fica com as da pasta de dados; ver o README)
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(await cfg.effective(), { repo: '', url: URL_A, token: TOKEN, branch: 'main', insecureHttp: false, intervalMin: 30 });
  // sem token no pedido e o mesmo endereço: fica o guardado
  await cfg.save({ url: URL_A, intervalo: 60 });
  assert.equal((await cfg.effective()).token, TOKEN);
  // outro endereço sem token: recusado (o token guardado nunca vai para outro servidor)
  await rejects(cfg.save({ url: URL_B }), 'erro.backupConfig.tokenOutraVez');
  assert.equal((await cfg.effective()).url, URL_A);
  // com um token novo, ou vazio de propósito, já pode
  await cfg.save({ url: URL_B, token: '' });
  assert.deepEqual(await cfg.view(), { fonte: 'app', editavel: true, url: URL_B, tokenDefinido: false, intervalo: 10, privados: false });
  await cfg.remove();
  assert.equal(fs.existsSync(file), false);
});

test('o URL passa pela mesma verificação da reposição; o intervalo tem limites', async (t) => {
  const cfg = createBackupConfig({ dataDir: dataDir(t), env: {}, checkUrl });
  for (const [url, chave] of [['file:///etc', 'erro.restauroGit.soHttps'], ['ssh://git@github.com/a/b.git', 'erro.restauroGit.soHttps'], ['http://github.com/a.git', 'erro.restauroGit.soHttps'],
    ['https://127.0.0.1/a.git', 'erro.restauroGit.redeInterna'], ['https://10.0.0.1/a.git', 'erro.restauroGit.redeInterna'], ['https://[::1]/a.git', 'erro.restauroGit.redeInterna'],
    ['https://localhost/a.git', 'erro.restauroGit.redeInterna'], ['https://dono:x@github.com/a.git', 'erro.restauroGit.credenciaisNoUrl'], ['', 'erro.restauroGit.url']]) {
    await rejects(cfg.save({ url, token: TOKEN }), chave);
  }
  for (const intervalo of [0, 4, 1441, 2.5, 'x']) await rejects(cfg.save({ url: URL_A, intervalo }), 'erro.backupConfig.intervalo');
  await rejects(cfg.save({ url: URL_A, token: 5 }), 'erro.restauroGit.token');
  assert.equal(await cfg.effective(), null);
});

test('o ambiente manda: BACKUP_GIT_* ganham ao ficheiro, e a app não edita', async (t) => {
  const dir = dataDir(t);
  await createBackupConfig({ dataDir: dir, env: {}, checkUrl }).save({ url: URL_A, token: TOKEN });
  for (const env of [{ BACKUP_GIT_REPO: 'dono/dados', BACKUP_GIT_TOKEN: 'do-ambiente' }, { BACKUP_GIT_URL: 'https://u:segredo@git.exemplo.pt/x.git' }, { BACKUP_GIT_TOKEN: 'só-o-token' }]) {
    const cfg = createBackupConfig({ dataDir: dir, env: { ...env, BACKUP_INTERVAL_MIN: '15' }, checkUrl });
    const v = await cfg.view();
    assert.equal(v.fonte, 'ambiente');
    assert.equal(v.editavel, false);
    assert.equal(v.intervalo, 15);
    assert.ok(!JSON.stringify(v).includes('segredo') && !JSON.stringify(v).includes('do-ambiente') && !JSON.stringify(v).includes(TOKEN), JSON.stringify(v));
    const e = await cfg.effective();
    assert.equal(e.repo, env.BACKUP_GIT_REPO || '');
    assert.equal(e.url, env.BACKUP_GIT_URL || '');
    assert.equal(e.token, env.BACKUP_GIT_TOKEN || '');
    await rejects(cfg.save({ url: URL_B, token: 'x' }), 'erro.backupConfig.ambiente', 409);
    await rejects(cfg.remove(), 'erro.backupConfig.ambiente', 409);
  }
  assert.equal((await createBackupConfig({ dataDir: dir, env: { BACKUP_GIT_REPO: 'dono/dados' }, checkUrl }).view()).url, 'dono/dados');
});

test('testar a ligação: o token guardado só vai para o endereço guardado', async (t) => {
  const cfg = createBackupConfig({ dataDir: dataDir(t), env: {}, checkUrl });
  await cfg.save({ url: URL_A, token: TOKEN });
  assert.equal((await cfg.testTarget({ url: URL_A }, basicOf)).basic, basicOf(TOKEN));
  assert.equal((await cfg.testTarget({ url: URL_B }, basicOf)).basic, '');
  assert.equal((await cfg.testTarget({ url: URL_B, token: 'outro' }, basicOf)).basic, basicOf('outro'));
  assert.equal(await cfg.testTarget({}, basicOf), null);
});

test('o ficheiro do token nunca entra no backup .zip nem no git, nem aparece nos registos do backup', async (t) => {
  const dir = dataDir(t);
  const store = createStore(dir);
  await store.create('Nota', '# Nota');
  // (o servidor git de teste é local: allowPrivate, como com BACKUP_GIT_ALLOW_PRIVATE)
  const srv = await startGitServer();
  t.after(() => srv.stop());
  const url = srv.create('remoto');
  const remote = srv.path('remoto');
  const cfg = createBackupConfig({ dataDir: dir, env: {}, checkUrl, allowPrivate: true });
  await cfg.save({ url: 'http://127.0.0.1:9/x.git', token: TOKEN });
  assert.ok(fs.readFileSync(path.join(dir, FILE), 'utf8').includes(TOKEN));
  // o .zip
  const names = [];
  for await (const e of store.backupEntries({ app: 't' })) { names.push(e.name); assert.ok(!e.data.includes(TOKEN), e.name); }
  assert.ok(names.includes('Nota.md') && !names.includes(FILE), names.join(', '));
  // o git (a lista branca), com o token da configuração e um push que falha: o erro e o registo ficam sem ele
  const logs = [];
  const log = { log: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) };
  const local = createBackup({ dataDir: dir, url, allowPrivate: true, log });
  await local.run('manual');
  const tree = execFileSync('git', ['-c', 'safe.directory=*', '--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' });
  assert.match(tree, /Nota\.md/);
  assert.ok(!tree.includes(FILE));
  const failing = createBackup({ dataDir: dir, ...(await cfg.effective()), allowPrivate: true, log });
  await assert.rejects(failing.run('manual'), (e) => !e.message.includes(TOKEN));
  assert.ok(logs.length > 0);
  for (const l of logs) assert.ok(!l.includes(TOKEN), l);
  assert.ok(!failing.status().lastError.includes(TOKEN));
});

test('BACKUP_GIT_ALLOW_PRIVATE: só do ambiente; nada do que chega pela API o liga, e a vista só diz se está ligado', async (t) => {
  const dir = dataDir(t);
  const off = createBackupConfig({ dataDir: dir, env: {}, checkUrl });
  for (const body of [{ privados: true }, { allowPrivate: true }, { BACKUP_GIT_ALLOW_PRIVATE: 'true' }, { env: { BACKUP_GIT_ALLOW_PRIVATE: 'true' } }]) {
    for (const url of ['http://192.168.1.10/a.git', 'https://192.168.1.10/a.git', 'https://localhost/a.git']) {
      await assert.rejects(off.save({ url, token: TOKEN, ...body }), (e) => ['erro.restauroGit.redeInterna', 'erro.restauroGit.soHttps'].includes(e.chave));
    }
  }
  assert.equal((await off.view()).privados, false);
  assert.equal(fs.existsSync(path.join(dir, FILE)), false);
  // ligado no ambiente: os mesmos endereços são aceites, por http e por https
  const on = createBackupConfig({ dataDir: dir, env: {}, checkUrl, allowPrivate: true });
  for (const url of ['http://192.168.1.10/a.git', 'https://192.168.1.10:3000/a.git', 'http://localhost:3000/a.git', 'https://[fd00::5]/a.git']) {
    assert.equal((await on.save({ url, token: TOKEN })).url, url);
  }
  assert.equal((await on.view()).privados, true);
  // e o que se guarda no ficheiro nunca liga a opção
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8'))).sort(), ['intervalo', 'token', 'url']);
  assert.equal((await createBackupConfig({ dataDir: dir, env: {}, checkUrl }).effective()).insecureHttp, false);
});
