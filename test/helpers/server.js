'use strict';
// Arranca o servidor real (node server.js) num diretório temporário, numa porta escolhida pelo sistema.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const USER = 'teste';
const PASS = 'password-de-teste-longa';

// Quanto se espera pelo arranque. Com a máquina carregada (outras suites, modelos a correr no CPU) o arranque passa
// bem dos 15 s: a migração, o scrypt da password guardada e o carregar dos módulos disputam o CPU com tudo o resto.
const START_TIMEOUT = 60000;

const como = (code, signal) => (signal ? `sinal ${signal}` : `código de saída ${code}`);

// O servidor arranca com PORT=0: é o sistema que escolhe a porta no momento em que o servidor a abre, e o teste lê-a
// da linha «Markton a correr na porta N» que esse processo escreve. Antes, o teste pedia uma porta livre, fechava-a e
// passava-a ao servidor, que só a abria segundos depois; no Windows, a mesma porta livre chega a ser dada a dois
// processos com milissegundos de diferença, e os ficheiros de teste correm em paralelo. Um dos servidores falhava com
// EADDRINUSE, mas o /healthz dele era respondido pelo servidor de outro ficheiro, e o teste seguia a falar com esse.
async function startServer({ env = {}, dataDir, timeout = START_TIMEOUT } = {}) {
  const dir = dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'folha-teste-'));
  // Os testes contam com a nota de boas-vindas em português («Bem-vindo»); o servidor semeia a inglesa por omissão
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    // (ALLOW_EPHEMERAL_DATA: os testes correm também dentro de contentores, numa pasta temporária sem volume; sem isto, o
    // assistente não criava a conta. Os testes do bloqueio desligam-no; ver test/integration/configurar-dados.test.js)
    env: { ...process.env, PORT: '0', DATA_DIR: dir, AUTH_USER: USER, AUTH_PASS: PASS, WELCOME_LANG: 'pt-PT', NODE_ENV: 'test', ALLOW_EPHEMERAL_DATA: 'true', ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  let stopping = false;
  let ended = null; // como terminou (código ou sinal), se terminou sem ser pelo stop()
  child.once('exit', (code, signal) => { if (!stopping) ended = como(code, signal); });
  let port;
  try {
    port = await new Promise((resolve, reject) => {
      // (no fim do prazo mata o processo, e a falha sai quando ele acabar, com tudo o que escreveu)
      let late = false;
      const timer = setTimeout(() => { late = true; child.kill(); }, timeout);
      const done = (fn, v) => { clearTimeout(timer); fn(v); };
      const read = (d) => {
        output += d;
        const m = /Markton a correr na porta (\d+)/.exec(output);
        if (m) done(resolve, Number(m[1]));
      };
      child.stdout.on('data', read);
      child.stderr.on('data', (d) => { output += d; });
      child.once('error', (e) => done(reject, new Error('O servidor não arrancou: ' + e.message)));
      // (o close vem depois de os pipes acabarem: a saída já está toda em `output`)
      child.once('close', (code, signal) => done(reject, new Error(late
        ? `O servidor não arrancou em ${timeout / 1000} s:\n${output}`
        : `O servidor terminou ao arrancar (${como(code, signal)}):\n${output}`)));
    });
  } finally {
    if (!port && !dataDir) fs.rmSync(dir, { recursive: true, force: true });
  }
  const url = `http://127.0.0.1:${port}`;
  // (um pedido de ida e volta ao próprio servidor, que dá tempo a chegarem as linhas que o arranque escreveu em stderr)
  const h = await fetch(url + '/healthz').catch((e) => {
    child.kill();
    throw new Error(`O servidor não respondeu ao /healthz (${e.cause?.code || e.message}${ended ? ', ' + ended : ''}):\n${output}`);
  });
  if (!h.ok) { child.kill(); throw new Error(`O servidor não respondeu ao /healthz (${h.status}):\n${output}`); }
  return {
    url, port, pid: child.pid, dataDir: dir, output: () => output,
    // null enquanto o servidor estiver a correr; se terminou sem ser pelo stop(), como terminou e o que escreveu
    ended: () => (ended ? `O servidor terminou (${ended}):\n${output}` : null),
    async stop({ keepData = false } = {}) {
      stopping = true;
      // No Windows o SIGTERM termina o processo à força: fica signalCode e não exitCode
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise((r) => child.once('exit', r));
        child.kill('SIGTERM');
        await exited;
      }
      if (!keepData && !dataDir) fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

// Cliente HTTP com cookies (como um browser), cabeçalho Origin e JSON por omissão. lingua: o Accept-Language (por
// omissão português, a língua em que os testes leem as mensagens; null não o manda, e o servidor responde em inglês)
function client(base, { origin = base, lingua = 'pt-PT' } = {}) {
  const jar = new Map();
  async function request(method, p, { json, body, headers = {}, raw = false } = {}) {
    const h = { ...headers };
    if (lingua && !('Accept-Language' in h)) h['Accept-Language'] = lingua;
    if (origin && method !== 'GET' && method !== 'HEAD' && !('Origin' in h)) h.Origin = origin;
    if (jar.size) h.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (json !== undefined) { h['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    const res = await fetch(base + p, { method, headers: h, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i); const v = pair.slice(i + 1);
      if (/Max-Age=0/i.test(c) || v === '') jar.delete(k); else jar.set(k, v);
    }
    if (raw) return res;
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* não é JSON */ }
    return { status: res.status, headers: res.headers, data };
  }
  return {
    jar, request,
    get: (p, o) => request('GET', p, o),
    post: (p, json, o = {}) => request('POST', p, { ...o, json }),
    put: (p, json, o = {}) => request('PUT', p, { ...o, json }),
    del: (p, o) => request('DELETE', p, o),
    async login(user = USER, pass = PASS) {
      const r = await request('POST', '/api/login', { json: { user, pass } });
      if (r.status !== 200) throw new Error('login falhou: ' + JSON.stringify(r.data));
      return r;
    }
  };
}

const enc = encodeURIComponent;

module.exports = { startServer, client, USER, PASS, enc, ROOT };
