'use strict';
// Arranque: a nota de boas-vindas semeada (WELCOME_LANG) e o aviso de ALLOW_NO_AUTH no log
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, client, ROOT } = require('../helpers/server');

// (um browser sem língua pedida: sem WELCOME_LANG, a nota de boas-vindas segue a língua de quem entra primeiro)
async function notes(srv) {
  const c = client(srv.url, { lingua: null });
  await c.login();
  return (await c.get('/api/docs')).data.docs.map((d) => d.path);
}

test('sem WELCOME_LANG semeia a nota de boas-vindas em inglês', async (t) => {
  const srv = await startServer({ env: { WELCOME_LANG: '' } });
  t.after(() => srv.stop());
  assert.deepEqual(await notes(srv), ['Welcome']);
  const text = fs.readFileSync(path.join(srv.dataDir, 'Welcome.md'), 'utf8');
  assert.equal(text, fs.readFileSync(path.join(ROOT, 'welcome', 'en.md'), 'utf8'));
  assert.match(text, /^# Welcome to Markton/);
});

test('sem WELCOME_LANG, quem entra primeiro com o browser em português recebe a nota em português (e só uma)', async (t) => {
  const srv = await startServer({ env: { WELCOME_LANG: '' } });
  t.after(() => srv.stop());
  // ao arrancar ainda não há nota: espera pelo primeiro pedido com sessão
  assert.equal(fs.readdirSync(srv.dataDir).filter((f) => f.endsWith('.md')).length, 0);
  const c = client(srv.url, { lingua: 'pt-PT' });
  await c.login();
  // dois pedidos ao mesmo tempo esperam pela mesma nota (só uma); um pedido em inglês depois já não muda nada
  // (os dois ao mesmo tempo são da mesma língua: com línguas diferentes, qual chega primeiro é ao acaso)
  const [a, b] = await Promise.all([c.get('/api/docs'), c.get('/api/docs')]);
  const later = await c.get('/api/docs', { headers: { 'Accept-Language': 'en' } });
  for (const r of [a, b, later]) assert.deepEqual(r.data.docs.map((d) => d.path), ['Bem-vindo']);
  assert.match(fs.readFileSync(path.join(srv.dataDir, 'Bem-vindo.md'), 'utf8'), /^# Bem-vindo ao Markton/);
});

test('WELCOME_LANG=pt-PT semeia a nota em português', async (t) => {
  const srv = await startServer({ env: { WELCOME_LANG: 'pt-PT' } });
  t.after(() => srv.stop());
  assert.deepEqual(await notes(srv), ['Bem-vindo']);
  assert.match(fs.readFileSync(path.join(srv.dataDir, 'Bem-vindo.md'), 'utf8'), /^# Bem-vindo ao Markton/);
});

test('WELCOME_LANG desconhecido: avisa no log e fica o inglês', async (t) => {
  const srv = await startServer({ env: { WELCOME_LANG: 'xx' } });
  t.after(() => srv.stop());
  assert.deepEqual(await notes(srv), ['Welcome']);
  assert.match(srv.output(), /WELCOME_LANG/);
});

test('as notas de boas-vindas não falam de nada pessoal', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'welcome'))) {
    const text = fs.readFileSync(path.join(ROOT, 'welcome', f), 'utf8');
    assert.doesNotMatch(text, /coolify|folha/i, f);
    assert.match(text, /Markton/, f);
  }
});

test('com ALLOW_NO_AUTH o arranque deixa um aviso bem visível no log', async (t) => {
  const srv = await startServer({ env: { AUTH_USER: '', AUTH_PASS: '', ALLOW_NO_AUTH: 'true' } });
  t.after(() => srv.stop());
  assert.match(srv.output(), /WARNING: authentication is OFF \(ALLOW_NO_AUTH=true\)/);
  assert.equal((await client(srv.url).get('/api/session')).data.auth, false);
});

test('com autenticação não há aviso de ALLOW_NO_AUTH', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  assert.doesNotMatch(srv.output(), /authentication is OFF/);
});

// (sem nenhuma das duas, nem ALLOW_NO_AUTH, arranca o assistente do primeiro arranque: test/integration/configurar.test.js)
test('só uma de AUTH_USER e AUTH_PASS: o servidor recusa arrancar', async () => {
  await assert.rejects(startServer({ env: { AUTH_USER: 'eu', AUTH_PASS: '' } }), /Define AUTH_USER e AUTH_PASS \(os dois\) ou nenhum/);
  await assert.rejects(startServer({ env: { AUTH_USER: '', AUTH_PASS: 'password-de-teste-longa' } }), /Define AUTH_USER e AUTH_PASS \(os dois\) ou nenhum/);
});

test('variáveis com o nome antigo (em português): continuam a valer, com um aviso no log que diz o nome novo', async (t) => {
  const srv = await startServer({ env: { LIXO_DIAS: '7', SESSAO_INATIVA_DIAS: '2' } });
  t.after(() => srv.stop());
  assert.match(srv.output(), /AVISO: a variável LIXO_DIAS está obsoleta: usa TRASH_DAYS/);
  assert.match(srv.output(), /AVISO: a variável SESSAO_INATIVA_DIAS está obsoleta: usa SESSION_IDLE_DAYS/);
  const c = client(srv.url);
  await c.login();
  assert.equal((await c.get('/api/lixo')).data.days, 7);
});

test('variáveis: com o nome antigo e o novo, vale o novo (e o log diz que o antigo foi ignorado)', async (t) => {
  const srv = await startServer({ env: { LIXO_DIAS: '7', TRASH_DAYS: '3' } });
  t.after(() => srv.stop());
  assert.match(srv.output(), /AVISO: a variável LIXO_DIAS está obsoleta e foi ignorada: vale TRASH_DAYS/);
  const c = client(srv.url);
  await c.login();
  assert.equal((await c.get('/api/lixo')).data.days, 3);
  // um valor inválido no nome antigo é recusado como no novo, com o nome novo na mensagem
  await assert.rejects(startServer({ env: { SESSAO_INATIVA_DIAS: 'abc' } }), /SESSION_IDLE_DAYS tem de ser um número/);
});

test('sem nomes antigos não há avisos de variáveis obsoletas', async (t) => {
  const srv = await startServer({ env: { TRASH_DAYS: '3' } });
  t.after(() => srv.stop());
  assert.doesNotMatch(srv.output(), /obsoleta/);
});

// O ambiente que o docker-compose.coolify.yml dá ao contentor, para as variáveis que mudaram de nome, a partir das
// Environment Variables do Coolify (só a forma ${X:-valor} que o ficheiro usa nelas)
function ambienteCoolify(vars) {
  const { RENOMEADAS } = require('../../lib/ambiente');
  const nomes = new Set([...Object.keys(RENOMEADAS), ...Object.values(RENOMEADAS)]);
  const yml = fs.readFileSync(path.join(ROOT, 'deploy', 'docker-compose.coolify.yml'), 'utf8');
  const env = {};
  for (const [, k, v] of yml.matchAll(/^\s+- ([A-Z_0-9]+)=(.*)$/gm)) {
    if (!nomes.has(k)) continue;
    const m = /^\$\{([A-Z_0-9]+):-([^}]*)\}$/.exec(v);
    assert.ok(m, `${k}: só a forma \${X:-valor}`);
    env[k] = vars[m[1]] || m[2]; // (:- vale o valor por omissão também com a variável vazia)
  }
  return env;
}

test('Coolify: uma instalação que tinha LIXO_DIAS e SESSAO_INATIVA_DIAS nas variáveis continua com esses valores (não com os de omissão)', async (t) => {
  const { RENOMEADAS } = require('../../lib/ambiente');
  // cada nome novo que o ficheiro passa leva também o antigo, sem valor por omissão (senão um escondia o outro)
  const env0 = ambienteCoolify({});
  for (const [antigo, novo] of Object.entries(RENOMEADAS)) {
    if (!(novo in env0)) continue;
    assert.equal(env0[antigo], '', `${antigo} passa, vazio`);
    assert.equal(env0[novo], '', `${novo} vazio: vale o valor por omissão do servidor`);
  }

  // LIXO_DIAS=0 era «nunca apagar o lixo»: com o valor de omissão (30), a manutenção apagava o que lá está há mais tempo
  const antiga = await startServer({ env: ambienteCoolify({ LIXO_DIAS: '0', SESSAO_INATIVA_DIAS: '2' }) });
  t.after(() => antiga.stop());
  assert.match(antiga.output(), /AVISO: a variável LIXO_DIAS está obsoleta: usa TRASH_DAYS/);
  assert.match(antiga.output(), /AVISO: a variável SESSAO_INATIVA_DIAS está obsoleta: usa SESSION_IDLE_DAYS/);
  const a = client(antiga.url);
  await a.login();
  assert.equal((await a.get('/api/lixo')).data.days, 0);

  // sem nada definido: os valores de omissão, sem avisos
  const nova = await startServer({ env: ambienteCoolify({}) });
  t.after(() => nova.stop());
  assert.doesNotMatch(nova.output(), /obsoleta/);
  const n = client(nova.url);
  await n.login();
  assert.equal((await n.get('/api/lixo')).data.days, 30);

  // com o nome novo, vale o novo
  const mudada = await startServer({ env: ambienteCoolify({ TRASH_DAYS: '12', LIXO_DIAS: '0' }) });
  t.after(() => mudada.stop());
  const m = client(mudada.url);
  await m.login();
  assert.equal((await m.get('/api/lixo')).data.days, 12);
});

// O servidor dos testes abre a porta que o sistema lhe dá (PORT=0) e o teste lê-a do log dele. Antes, o teste pedia
// uma porta livre e passava-a ao servidor; no Windows a mesma porta chegava a ser dada a dois ficheiros de teste ao
// mesmo tempo, e um deles falava com o servidor do outro (test/helpers/server.js)
test('arranque dos testes: com a porta ocupada, o servidor falha com o erro dele, e o teste nunca fala com o servidor que lá está', async (t) => {
  const a = await startServer();
  t.after(() => a.stop());
  assert.match(a.output(), new RegExp(`Markton a correr na porta ${a.port},`), 'o log diz a porta aberta, não a pedida (0)');
  const b = await startServer();
  t.after(() => b.stop());
  assert.notEqual(b.port, a.port, 'dois servidores, duas portas');
  // o servidor b pede a porta do a: termina com EADDRINUSE, e o erro diz como terminou e o que ele escreveu
  const err = await startServer({ env: { PORT: String(a.port) } }).then(() => null, (e) => e);
  assert.ok(err, 'o arranque falha: o /healthz do servidor a não conta como o de b');
  assert.match(err.message, /O servidor terminou ao arrancar \(código de saída 1\)/);
  assert.match(err.message, /EADDRINUSE/);
});

test('arranque dos testes: um servidor que termina a meio diz como terminou (para os passos seguintes falharem com a causa)', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  assert.equal(srv.ended(), null);
  process.kill(srv.pid);
  for (let i = 0; i < 100 && !srv.ended(); i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(srv.ended(), /^O servidor terminou \((sinal SIGTERM|código de saída \d+)\):\n/);
  assert.match(srv.ended(), /Markton a correr na porta/, 'com o que ele escreveu');
});
