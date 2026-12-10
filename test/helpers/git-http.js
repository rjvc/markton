'use strict';
// Um servidor git de teste em http://127.0.0.1 (porta escolhida pelo sistema): o `git http-backend` (CGI) à frente de
// repositórios bare numa pasta temporária. Aceita clone, fetch e push (http.receivepack). Com `token`, só responde a
// quem mandar «Authorization: Basic x-access-token:<token>» (como o GitHub); os cabeçalhos recebidos ficam em `seen`.
// Está em 127.0.0.1: o Markton só lhe chega com BACKUP_GIT_ALLOW_PRIVATE (allowPrivate).
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const git = (...args) => execFileSync('git', ['-c', 'safe.directory=*', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function startGitServer({ token = '' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'markton-git-'));
  const seen = [];
  const expected = token ? 'Basic ' + Buffer.from('x-access-token:' + token).toString('base64') : '';
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, authorization: req.headers.authorization || '' });
    if (expected && req.headers.authorization !== expected) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="teste"' });
      return res.end();
    }
    const u = new URL(req.url, 'http://x');
    const env = {
      ...process.env,
      GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: '1', REQUEST_METHOD: req.method, PATH_INFO: decodeURIComponent(u.pathname),
      QUERY_STRING: u.search.slice(1), CONTENT_TYPE: req.headers['content-type'] || '', REMOTE_USER: 'teste', REMOTE_ADDR: '127.0.0.1',
      GIT_PROTOCOL: req.headers['git-protocol'] || '', HTTP_CONTENT_ENCODING: req.headers['content-encoding'] || '',
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*'
    };
    if (req.headers['content-length']) env.CONTENT_LENGTH = req.headers['content-length'];
    const cgi = spawn('git', ['http-backend'], { env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    req.pipe(cgi.stdin);
    let head = Buffer.alloc(0);
    let started = false;
    cgi.stdout.on('data', (chunk) => {
      if (started) return res.write(chunk);
      head = Buffer.concat([head, chunk]);
      const sep = head.indexOf('\r\n\r\n');
      if (sep < 0) return;
      started = true;
      let status = 200;
      const headers = {};
      for (const line of head.slice(0, sep).toString('latin1').split('\r\n')) {
        const i = line.indexOf(':');
        const k = line.slice(0, i).trim();
        const v = line.slice(i + 1).trim();
        if (/^status$/i.test(k)) status = parseInt(v, 10);
        else headers[k] = v;
      }
      res.writeHead(status, headers);
      res.write(head.slice(sep + 4));
    });
    cgi.on('close', () => { if (!started) res.writeHead(500); res.end(); });
    cgi.on('error', () => { res.writeHead(500); res.end(); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, root, seen,
    // um repositório bare vazio, que aceita push; devolve o URL
    create(name) {
      const dir = path.join(root, name + '.git');
      git('init', '-q', '--bare', '-b', 'main', dir);
      git('--git-dir', dir, 'config', 'http.receivepack', 'true');
      return `${base}/${name}.git`;
    },
    path: (name) => path.join(root, name + '.git'),
    git: (name, ...args) => git('--git-dir', path.join(root, name + '.git'), ...args),
    async stop() {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

module.exports = { startGitServer };
