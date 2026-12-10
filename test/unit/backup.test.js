'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { createBackup } = require('../../lib/backup');
const { startGitServer } = require('../helpers/git-http');

const git = (...args) => execFileSync('git', ['-c', 'safe.directory=*', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const silent = { error: () => {}, log: () => {} };

// O repositório remoto é servido pelo servidor git de teste em http://127.0.0.1: o envio só lá chega com
// BACKUP_GIT_ALLOW_PRIVATE (allowPrivate). `url` é o endereço; `remote`, a pasta do repositório bare.
async function setup({ token = '' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-backup-'));
  const data = path.join(root, 'data');
  const srv = await startGitServer({ token });
  const url = srv.create('remote');
  const remote = srv.path('remote');
  fs.mkdirSync(path.join(data, 'Pasta'), { recursive: true });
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
  return { root, data, remote, url, srv, done: async () => { await srv.stop(); fs.rmSync(root, { recursive: true, force: true }); } };
}
const files = (remote) => git('--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main').split('\n').filter(Boolean).sort();

const TUDO = ['.historico/v.md', '.lixo/x.md', '.markton-meta.json', '.markton-partilhas.json', '.media/a.png'];

test('envia o mesmo que o .zip (notas, imagens, histórico, lixo, partilhas, favoritos) e nunca segredos', async () => {
  const { data, remote, url, done } = await setup();
  const b = createBackup({ dataDir: data, url, allowPrivate: true, log: silent });
  const r = await b.run('manual');
  assert.equal(r.pushed, true);
  assert.deepEqual(files(remote), [...TUDO, 'A.md', 'Pasta/B.md']);
  await done();
});

test('o manifesto do backup vai no commit, escrito a cada envio', async () => {
  const { data, remote, url, done } = await setup();
  let n = 0;
  const manifest = () => ({ formato: 'markton-backup', versao: 2, n: ++n });
  const b = createBackup({ dataDir: data, url, allowPrivate: true, log: silent, manifest });
  await b.run('manual');
  assert.ok(files(remote).includes('.markton-backup.json'));
  const m = JSON.parse(git('--git-dir', remote, 'show', 'main:.markton-backup.json'));
  assert.equal(m.formato, 'markton-backup');
  assert.equal(m.n, 1);
  await done();
});

test('o manifesto não cria commits sozinho: só a data de criação mudou, não há alterações', async () => {
  const { data, remote, url, done } = await setup();
  const manifest = () => ({ formato: 'markton-backup', versao: 2, criado: new Date().toISOString(), notas: 2 });
  const b = createBackup({ dataDir: data, url, allowPrivate: true, log: silent, manifest });
  await b.run();
  await new Promise((r) => setTimeout(r, 5));
  const r2 = await b.run();
  assert.equal(r2.changes, 0);
  assert.equal(git('--git-dir', remote, 'rev-list', '--count', 'main'), '1');
  await done();
});

test('só cria commit quando há alterações e não reenvia sem necessidade', async () => {
  const { data, remote, url, done } = await setup();
  const b = createBackup({ dataDir: data, url, allowPrivate: true, log: silent });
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
  await done();
});

test('repositório remoto com conteúdo prévio (ex.: README): junta sem perder documentos', async () => {
  const { root, data, remote, url, done } = await setup();
  const seed = path.join(root, 'seed');
  git('init', '-q', '-b', 'main', seed);
  fs.writeFileSync(path.join(seed, 'README.md'), 'readme');
  git('-C', seed, 'add', '.');
  execFileSync('git', ['-C', seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  git('-C', seed, 'push', '-q', remote, 'main');
  const b = createBackup({ dataDir: data, url, allowPrivate: true, log: silent });
  await b.run();
  assert.ok(files(remote).includes('A.md'));
  await done();
});

test('erros de envio não expõem o token', async () => {
  const { data, done } = await setup();
  const token = 'token-falso-de-teste-nao-e-segredo'; // falso: só se verifica que não aparece nos erros
  const b = createBackup({ dataDir: data, url: 'http://127.0.0.1:9/nao/existe.git', token, allowPrivate: true, log: silent });
  await assert.rejects(b.run(), (e) => !e.message.includes(token));
  assert.ok(b.status().lastError);
  assert.ok(!b.status().lastError.includes(token));
  const cfg = fs.readFileSync(path.join(data, '.git-backup', 'config'), 'utf8');
  assert.ok(!cfg.includes(token), 'o token não fica na configuração do git');
  await done();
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
  const { data, remote, url, done } = await setup();
  // um backup antigo que ainda levava o ficheiro da password
  const gd = path.join(data, '.git-backup');
  const g = (...a) => git('--git-dir', gd, '--work-tree', data, ...a);
  fs.mkdirSync(gd);
  g('init', '-q', '-b', 'main');
  g('add', '-f', '.markton-password.json', 'A.md');
  execFileSync('git', ['-c', 'safe.directory=*', '--git-dir', gd, '--work-tree', data, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'antigo']);
  g('push', '-q', 'file://' + remote, 'HEAD:refs/heads/main');
  assert.ok(files(remote).includes('.markton-password.json'));
  const b = createBackup({ dataDir: data, url, allowPrivate: true, log: silent });
  await b.run('manual');
  assert.ok(!files(remote).includes('.markton-password.json'));
  assert.ok(fs.existsSync(path.join(data, '.markton-password.json')), 'o ficheiro continua no servidor');
  await done();
});

test('o token vai pelo ambiente do git e nunca pela linha de comandos; credenciais no URL não aparecem em erros', async () => {
  const src = ['backup.js', 'git-seguro.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', '..', 'lib', f), 'utf8')).join('\n');
  assert.ok(!/pre\.push\([^)]*extraHeader/.test(src), 'o cabeçalho de autenticação não é um argumento');
  assert.match(src, /GIT_CONFIG_VALUE_0/);
  const { data, done } = await setup();
  const b = createBackup({ dataDir: data, url: 'http://utilizador:palavra-secreta@127.0.0.1:9/nao/existe.git', allowPrivate: true, log: silent });
  await assert.rejects(b.run(), (e) => !e.message.includes('palavra-secreta'));
  assert.ok(!b.status().lastError.includes('palavra-secreta'));
  assert.ok(!b.status().repo.includes('palavra-secreta'));
  await done();
});

test('o token chega ao servidor git no cabeçalho Authorization', async () => {
  const http = require('node:http');
  const seen = [];
  const srv = http.createServer((req, res) => { seen.push(req.headers.authorization || ''); res.writeHead(404); res.end(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { data, done } = await setup();
  const token = 'outro-token-falso-de-teste'; // falso, como o de cima
  const b = createBackup({ dataDir: data, url: `http://127.0.0.1:${srv.address().port}/dono/repo.git`, token, allowPrivate: true, log: silent });
  await assert.rejects(b.run());
  await new Promise((r) => srv.close(r));
  assert.ok(seen.length > 0, 'o git contactou o servidor');
  assert.ok(seen.includes('Basic ' + Buffer.from('x-access-token:' + token).toString('base64')));
  await done();
});

test('lista branca: só o conteúdo do backup; qualquer outro ficheiro oculto fica de fora', async () => {
  const { data, remote, url, done } = await setup();
  // um ficheiro de segredos que uma versão futura junte a /data, e outros que não são notas
  fs.writeFileSync(path.join(data, '.markton-oauth.json'), '{"segredo":1}');
  fs.writeFileSync(path.join(data, '.markton-config.json'), '{"imagens":"pedir"}');
  fs.writeFileSync(path.join(data, 'A.md.1a2b3c4d.tmp'), 'temporário');
  fs.writeFileSync(path.join(data, 'Pasta', 'notas.txt'), 'não é uma nota');
  fs.mkdirSync(path.join(data, '.outra'));
  fs.writeFileSync(path.join(data, '.outra', 'x.md'), 'x');
  const b = createBackup({ dataDir: data, url, allowPrivate: true, log: silent });
  await b.run('manual');
  assert.deepEqual(files(remote), [...TUDO.slice(0, 2), '.markton-config.json', ...TUDO.slice(2), 'A.md', 'Pasta/B.md']);
  await done();
});

test('todos os ficheiros .markton-* que o código escreve estão excluídos (salvo configuração, favoritos, partilhas e manifesto)', async () => {
  const root = path.join(__dirname, '..', '..');
  const src = [path.join(root, 'server.js'), ...fs.readdirSync(path.join(root, 'lib')).map((f) => path.join(root, 'lib', f))]
    .filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const names = [...new Set(src.match(/\.markton-[a-z0-9-]+(?:\.json)?/g))];
  assert.ok(names.includes('.markton-tokens.json') && names.includes('.markton-secret'), names.join(' '));
  const { data, remote, url, done } = await setup();
  for (const n of names) fs.writeFileSync(path.join(data, n), '{}');
  const b = createBackup({ dataDir: data, url, allowPrivate: true, log: silent });
  await b.run('manual');
  const sent = files(remote).filter((f) => f.startsWith('.markton-'));
  assert.deepEqual(sent, ['.markton-backup.json', '.markton-config.json', '.markton-meta.json', '.markton-partilhas.json']);
  await done();
});

test('credenciais no URL: não ficam escritas no repositório local e vão no cabeçalho Authorization', async () => {
  const http = require('node:http');
  const seen = [];
  const srv = http.createServer((req, res) => { seen.push(req.headers.authorization || ''); res.writeHead(404); res.end(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { data, done } = await setup();
  const b = createBackup({ dataDir: data, url: `http://dono:palavra%40secreta@127.0.0.1:${srv.address().port}/dono/repo.git`, allowPrivate: true, log: silent });
  await assert.rejects(b.run());
  await new Promise((r) => srv.close(r));
  const cfg = fs.readFileSync(path.join(data, '.git-backup', 'config'), 'utf8');
  assert.ok(!cfg.includes('palavra') && !cfg.includes('dono:'), cfg);
  assert.ok(seen.includes('Basic ' + Buffer.from('dono:palavra@secreta').toString('base64')));
  await done();
});

test('http:// é recusado sem BACKUP_GIT_HTTP=true (nem chega a contactar o servidor)', async () => {
  const { data, done } = await setup();
  const b = createBackup({ dataDir: data, url: 'http://dono:segredo@127.0.0.1:9/x.git', log: silent });
  await assert.rejects(b.run(), /http:\/\//);
  assert.match(b.status().lastError, /https:\/\//);
  assert.ok(!fs.existsSync(path.join(data, '.git-backup')), 'nem o repositório local é criado');
  await done();
});

// O envio tem as mesmas proteções do clone da reposição (lib/git-seguro.js): sem BACKUP_GIT_ALLOW_PRIVATE só https e
// nada da rede interna (também por um nome que lá vá dar), sem redirecionamentos, protocol.allow restrito, sem hooks,
// o DNS fixado, e o token só no ambiente do comando.
const lookupTo = (...addrs) => async () => addrs.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

test('envio sem BACKUP_GIT_ALLOW_PRIVATE: rede interna, localhost, file://, ssh:// e git:// recusados, sem contactar ninguém', async () => {
  const { data, url, srv, done } = await setup();
  const porNome = url.replace('127.0.0.1', 'git.markton.test');
  for (const [u, chave, extra] of [
    [url, 'erro.backup.http', {}], [url, 'erro.restauroGit.redeInterna', { insecureHttp: true }],
    [url.replace('http:', 'https:'), 'erro.restauroGit.redeInterna', {}], ['https://localhost/a.git', 'erro.restauroGit.redeInterna', {}],
    ['https://192.168.1.10/a.git', 'erro.restauroGit.redeInterna', {}], ['https://[::1]/a.git', 'erro.restauroGit.redeInterna', {}],
    [porNome.replace('http:', 'https:'), 'erro.restauroGit.redeInterna', { lookup: lookupTo('127.0.0.1') }],
    ['file:///tmp/x.git', 'erro.restauroGit.soHttps', {}], ['ssh://git@github.com/a/b.git', 'erro.restauroGit.soHttps', {}], ['git://github.com/a/b.git', 'erro.restauroGit.soHttps', {}]
  ]) {
    const b = createBackup({ dataDir: data, url: u, token: 'token-falso-123456', log: silent, ...extra });
    await assert.rejects(b.run('manual'), (e) => e.chave === chave || (assert.fail(`${u}: ${e.chave} ${e.message}`)));
    assert.equal(b.status().lastErrorKey, chave);
  }
  assert.deepEqual(srv.seen, [], 'o servidor git nunca foi contactado');
  assert.equal(git('--git-dir', srv.path('remote'), 'rev-list', '--all', '--count'), '0');
  await done();
});

test('envio com BACKUP_GIT_ALLOW_PRIVATE: aceite por http e por https (o https local só falha na ligação)', async () => {
  const { data, remote, url, done } = await setup();
  const r = await createBackup({ dataDir: data, url, allowPrivate: true, log: silent }).run('manual');
  assert.equal(r.pushed, true);
  assert.ok(files(remote).includes('A.md'));
  // https para um endereço privado: passa a verificação e chega ao git (que não consegue ligar à porta 1)
  const b = createBackup({ dataDir: data, url: 'https://127.0.0.1:1/x.git', allowPrivate: true, log: silent });
  await assert.rejects(b.run('manual'), (e) => !e.chave);
  assert.equal(b.status().lastErrorKey, null);
  await done();
});

test('envio: a configuração segura em cada comando, o DNS fixado, e o token só no ambiente', async () => {
  const TOKEN = 'ghp_tokenDoEnvio0123456789abcdef';
  const { data, remote, url, srv, done } = await setup({ token: TOKEN });
  const calls = [];
  const execFileFn = (cmd, args, opts, cb) => { calls.push({ args, env: opts.env }); return execFile(cmd, args, opts, cb); };
  // git.markton.test não existe no DNS: o git só chega ao servidor pelo endereço fixado
  const porNome = url.replace('127.0.0.1', 'git.markton.test');
  const b = createBackup({ dataDir: data, url: porNome, token: TOKEN, allowPrivate: true, lookup: lookupTo('127.0.0.1'), execFileFn, log: silent });
  const r = await b.run('manual');
  assert.equal(r.pushed, true);
  assert.ok(files(remote).includes('A.md'));
  const basic = Buffer.from('x-access-token:' + TOKEN).toString('base64');
  assert.ok(srv.seen.some((s) => s.authorization === 'Basic ' + basic));
  const port = new URL(url).port;
  const push = calls.find((c) => c.args.includes('push'));
  assert.ok(push, 'houve um push');
  for (const c of calls) {
    const line = c.args.join(' ');
    assert.ok(!line.includes(TOKEN) && !line.includes(basic), line);
    for (const k of ['protocol.allow=never', 'protocol.https.allow=always', 'http.followRedirects=false', 'submodule.recurse=false', 'credential.helper=', `http.curloptResolve=git.markton.test:${port}:127.0.0.1`]) {
      assert.ok(c.args.includes(k), k + ' em ' + line);
    }
    assert.ok(c.args.some((a) => /^core\.hooksPath=.+sem-hooks$/.test(a)), line);
    assert.equal(c.env.GIT_CONFIG_NOSYSTEM, '1');
    assert.equal(c.env.GIT_TERMINAL_PROMPT, '0');
  }
  // o token vai só nos comandos que falam com o servidor, e só pelo ambiente
  assert.equal(push.env.GIT_CONFIG_VALUE_0, 'Authorization: Basic ' + basic);
  for (const c of calls.filter((x) => !x.args.includes('push') && !x.args.includes('fetch'))) assert.equal(c.env.GIT_CONFIG_COUNT, '0');
  const cfg = fs.readFileSync(path.join(data, '.git-backup', 'config'), 'utf8');
  assert.ok(!cfg.includes(TOKEN) && !cfg.includes(basic), cfg);
  await done();
});

test('envio: um redirecionamento não é seguido (nem para o servidor git verdadeiro)', async () => {
  const http = require('node:http');
  const { data, url, srv, done } = await setup();
  const redir = http.createServer((req, res) => { res.writeHead(301, { Location: url.replace(/\/remote\.git$/, '') + req.url.replace(/^\/x/, '') }); res.end(); });
  await new Promise((r) => redir.listen(0, '127.0.0.1', r));
  const b = createBackup({ dataDir: data, url: `http://127.0.0.1:${redir.address().port}/x/remote.git`, allowPrivate: true, log: silent });
  await assert.rejects(b.run('manual'));
  await new Promise((r) => redir.close(r));
  assert.deepEqual(srv.seen, [], 'o servidor git nunca foi contactado');
  await done();
});
