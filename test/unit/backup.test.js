'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createBackup } = require('../../lib/backup');

const git = (...args) => execFileSync('git', ['-c', 'safe.directory=*', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const silent = { error: () => {}, log: () => {} };

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-backup-'));
  const data = path.join(root, 'data');
  const remote = path.join(root, 'remote.git');
  fs.mkdirSync(path.join(data, 'Pasta'), { recursive: true });
  git('init', '-q', '--bare', '-b', 'main', remote);
  fs.writeFileSync(path.join(data, 'A.md'), '# A');
  fs.writeFileSync(path.join(data, 'Pasta', 'B.md'), '# B');
  // segredos e pastas que nunca podem ir para o backup
  fs.writeFileSync(path.join(data, '.markton-secret'), 'segredo');
  fs.writeFileSync(path.join(data, '.markton-seguranca.json'), '{"totp":{"secret":"X"}}');
  fs.writeFileSync(path.join(data, '.markton-sessoes.json'), '{}');
  fs.writeFileSync(path.join(data, '.markton-partilhas.json'), '{"links":{}}');
  fs.writeFileSync(path.join(data, '.markton-password.json'), '{"hash":"x"}');
  fs.writeFileSync(path.join(data, '.markton-dispositivos.json'), '{}');
  fs.writeFileSync(path.join(data, '.markton-tokens.json'), '{"tokens":[{"hash":"x"}]}');
  fs.mkdirSync(path.join(data, '.lixo'));
  fs.writeFileSync(path.join(data, '.lixo', 'x.md'), 'x');
  fs.mkdirSync(path.join(data, '.historico'));
  fs.writeFileSync(path.join(data, '.historico', 'v.md'), 'v');
  fs.mkdirSync(path.join(data, '.media'));
  fs.writeFileSync(path.join(data, '.media', 'a.png'), 'png');
  fs.writeFileSync(path.join(data, '.markton-meta.json'), '{"favoritos":[]}');
  return { root, data, remote, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const files = (remote) => git('--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main').split('\n').filter(Boolean).sort();

const TUDO = ['.historico/v.md', '.lixo/x.md', '.markton-meta.json', '.markton-partilhas.json', '.media/a.png'];

test('envia o mesmo que o .zip (notas, imagens, histórico, lixo, partilhas, favoritos) e nunca segredos', async () => {
  const { data, remote, done } = setup();
  const b = createBackup({ dataDir: data, url: 'file://' + remote, log: silent });
  const r = await b.run('manual');
  assert.equal(r.pushed, true);
  assert.deepEqual(files(remote), [...TUDO, 'A.md', 'Pasta/B.md']);
  done();
});

test('o manifesto do backup vai no commit, escrito a cada envio', async () => {
  const { data, remote, done } = setup();
  let n = 0;
  const manifest = () => ({ formato: 'markton-backup', versao: 2, n: ++n });
  const b = createBackup({ dataDir: data, url: 'file://' + remote, log: silent, manifest });
  await b.run('manual');
  assert.ok(files(remote).includes('.markton-backup.json'));
  const m = JSON.parse(git('--git-dir', remote, 'show', 'main:.markton-backup.json'));
  assert.equal(m.formato, 'markton-backup');
  assert.equal(m.n, 1);
  done();
});

test('o manifesto não cria commits sozinho: só a data de criação mudou, não há alterações', async () => {
  const { data, remote, done } = setup();
  const manifest = () => ({ formato: 'markton-backup', versao: 2, criado: new Date().toISOString(), notas: 2 });
  const b = createBackup({ dataDir: data, url: 'file://' + remote, log: silent, manifest });
  await b.run();
  await new Promise((r) => setTimeout(r, 5));
  const r2 = await b.run();
  assert.equal(r2.changes, 0);
  assert.equal(git('--git-dir', remote, 'rev-list', '--count', 'main'), '1');
  done();
});

test('só cria commit quando há alterações e não reenvia sem necessidade', async () => {
  const { data, remote, done } = setup();
  const b = createBackup({ dataDir: data, url: 'file://' + remote, log: silent });
  await b.run();
  const r2 = await b.run();
  assert.equal(r2.changes, 0);
  assert.equal(r2.pushed, false);
  fs.writeFileSync(path.join(data, 'A.md'), '# A alterado');
  fs.rmSync(path.join(data, 'Pasta', 'B.md'));
  const r3 = await b.run();
  assert.equal(r3.changes, 2);
  assert.deepEqual(files(remote), [...TUDO, 'A.md']);
  assert.equal(git('--git-dir', remote, 'rev-list', '--count', 'main'), '2');
  assert.match(b.status().lastCommit, /^[0-9a-f]{7}$/);
  done();
});

test('repositório remoto com conteúdo prévio (ex.: README): junta sem perder documentos', async () => {
  const { root, data, remote, done } = setup();
  const seed = path.join(root, 'seed');
  git('init', '-q', '-b', 'main', seed);
  fs.writeFileSync(path.join(seed, 'README.md'), 'readme');
  git('-C', seed, 'add', '.');
  execFileSync('git', ['-C', seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  git('-C', seed, 'push', '-q', remote, 'main');
  const b = createBackup({ dataDir: data, url: 'file://' + remote, log: silent });
  await b.run();
  assert.ok(files(remote).includes('A.md'));
  done();
});

test('erros de envio não expõem o token', async () => {
  const { data, done } = setup();
  const token = 'token-falso-de-teste-nao-e-segredo'; // falso: só se verifica que não aparece nos erros
  const b = createBackup({ dataDir: data, url: 'http://127.0.0.1:9/nao/existe.git', token, insecureHttp: true, log: silent });
  await assert.rejects(b.run(), (e) => !e.message.includes(token));
  assert.ok(b.status().lastError);
  assert.ok(!b.status().lastError.includes(token));
  const cfg = fs.readFileSync(path.join(data, '.git-backup', 'config'), 'utf8');
  assert.ok(!cfg.includes(token), 'o token não fica na configuração do git');
  done();
});

test('sem configuração fica desligado', async () => {
  const b = createBackup({ dataDir: os.tmpdir(), log: silent });
  assert.equal(b.enabled, false);
  await assert.rejects(b.run(), (e) => e.status === 400);
});

test('repo "dono/nome" usa o GitHub', () => {
  const b = createBackup({ dataDir: os.tmpdir(), repo: 'rui/folha-dados', log: silent });
  assert.equal(b.status().repo, 'rui/folha-dados');
});

test('o que passou a estar excluído sai do repositório no backup seguinte', async () => {
  const { data, remote, done } = setup();
  // um backup antigo que ainda levava o ficheiro da password
  const gd = path.join(data, '.git-backup');
  const g = (...a) => git('--git-dir', gd, '--work-tree', data, ...a);
  fs.mkdirSync(gd);
  g('init', '-q', '-b', 'main');
  g('add', '-f', '.markton-password.json', 'A.md');
  execFileSync('git', ['-c', 'safe.directory=*', '--git-dir', gd, '--work-tree', data, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'antigo']);
  g('push', '-q', 'file://' + remote, 'HEAD:refs/heads/main');
  assert.ok(files(remote).includes('.markton-password.json'));
  const b = createBackup({ dataDir: data, url: 'file://' + remote, log: silent });
  await b.run('manual');
  assert.ok(!files(remote).includes('.markton-password.json'));
  assert.ok(fs.existsSync(path.join(data, '.markton-password.json')), 'o ficheiro continua no servidor');
  done();
});

test('o token vai pelo ambiente do git e nunca pela linha de comandos; credenciais no URL não aparecem em erros', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'lib', 'backup.js'), 'utf8');
  assert.ok(!/pre\.push\([^)]*extraHeader/.test(src), 'o cabeçalho de autenticação não é um argumento');
  assert.match(src, /GIT_CONFIG_VALUE_0/);
  const { data, done } = setup();
  const b = createBackup({ dataDir: data, url: 'http://utilizador:palavra-secreta@127.0.0.1:9/nao/existe.git', insecureHttp: true, log: silent });
  await assert.rejects(b.run(), (e) => !e.message.includes('palavra-secreta'));
  assert.ok(!b.status().lastError.includes('palavra-secreta'));
  assert.ok(!b.status().repo.includes('palavra-secreta'));
  done();
});

test('o token chega ao servidor git no cabeçalho Authorization', async () => {
  const http = require('node:http');
  const seen = [];
  const srv = http.createServer((req, res) => { seen.push(req.headers.authorization || ''); res.writeHead(404); res.end(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { data, done } = setup();
  const token = 'outro-token-falso-de-teste'; // falso, como o de cima
  const b = createBackup({ dataDir: data, url: `http://127.0.0.1:${srv.address().port}/dono/repo.git`, token, insecureHttp: true, log: silent });
  await assert.rejects(b.run());
  await new Promise((r) => srv.close(r));
  assert.ok(seen.length > 0, 'o git contactou o servidor');
  assert.ok(seen.includes('Basic ' + Buffer.from('x-access-token:' + token).toString('base64')));
  done();
});

test('lista branca: só o conteúdo do backup; qualquer outro ficheiro oculto fica de fora', async () => {
  const { data, remote, done } = setup();
  // um ficheiro de segredos que uma versão futura junte a /data, e outros que não são notas
  fs.writeFileSync(path.join(data, '.markton-oauth.json'), '{"segredo":1}');
  fs.writeFileSync(path.join(data, '.markton-config.json'), '{"imagens":"pedir"}');
  fs.writeFileSync(path.join(data, 'A.md.1a2b3c4d.tmp'), 'temporário');
  fs.writeFileSync(path.join(data, 'Pasta', 'notas.txt'), 'não é uma nota');
  fs.mkdirSync(path.join(data, '.outra'));
  fs.writeFileSync(path.join(data, '.outra', 'x.md'), 'x');
  const b = createBackup({ dataDir: data, url: 'file://' + remote, log: silent });
  await b.run('manual');
  assert.deepEqual(files(remote), [...TUDO.slice(0, 2), '.markton-config.json', ...TUDO.slice(2), 'A.md', 'Pasta/B.md']);
  done();
});

test('todos os ficheiros .markton-* que o código escreve estão excluídos (salvo configuração, favoritos, partilhas e manifesto)', async () => {
  const root = path.join(__dirname, '..', '..');
  const src = [path.join(root, 'server.js'), ...fs.readdirSync(path.join(root, 'lib')).map((f) => path.join(root, 'lib', f))]
    .filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const names = [...new Set(src.match(/\.markton-[a-z0-9-]+(?:\.json)?/g))];
  assert.ok(names.includes('.markton-tokens.json') && names.includes('.markton-secret'), names.join(' '));
  const { data, remote, done } = setup();
  for (const n of names) fs.writeFileSync(path.join(data, n), '{}');
  const b = createBackup({ dataDir: data, url: 'file://' + remote, log: silent });
  await b.run('manual');
  const sent = files(remote).filter((f) => f.startsWith('.markton-'));
  assert.deepEqual(sent, ['.markton-backup.json', '.markton-config.json', '.markton-meta.json', '.markton-partilhas.json']);
  done();
});

test('credenciais no URL: não ficam escritas no repositório local e vão no cabeçalho Authorization', async () => {
  const http = require('node:http');
  const seen = [];
  const srv = http.createServer((req, res) => { seen.push(req.headers.authorization || ''); res.writeHead(404); res.end(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { data, done } = setup();
  const b = createBackup({ dataDir: data, url: `http://dono:palavra%40secreta@127.0.0.1:${srv.address().port}/dono/repo.git`, insecureHttp: true, log: silent });
  await assert.rejects(b.run());
  await new Promise((r) => srv.close(r));
  const cfg = fs.readFileSync(path.join(data, '.git-backup', 'config'), 'utf8');
  assert.ok(!cfg.includes('palavra') && !cfg.includes('dono:'), cfg);
  assert.ok(seen.includes('Basic ' + Buffer.from('dono:palavra@secreta').toString('base64')));
  done();
});

test('http:// é recusado sem BACKUP_GIT_HTTP=true (nem chega a contactar o servidor)', async () => {
  const { data, done } = setup();
  const b = createBackup({ dataDir: data, url: 'http://dono:segredo@127.0.0.1:9/x.git', log: silent });
  await assert.rejects(b.run(), /http:\/\//);
  assert.match(b.status().lastError, /https:\/\//);
  assert.ok(!fs.existsSync(path.join(data, '.git-backup')), 'nem o repositório local é criado');
  done();
});
