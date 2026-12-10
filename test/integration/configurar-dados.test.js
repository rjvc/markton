'use strict';
// A pasta de dados fora de um volume persistente (lib/persistencia.js): o assistente não cria a conta sem a escolha
// explícita «Continuar só para testar»; com conta, só se avisa (registos e Definições). O resultado da verificação
// entra por MARKTON_TEST_PERSISTENCIA (só com NODE_ENV=test): «nao» ou «sim».
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, client, USER, PASS } = require('../helpers/server');

const SEM_CONTA = { AUTH_USER: '', AUTH_PASS: '', WELCOME_LANG: '', ALLOW_EPHEMERAL_DATA: '' };
const CODIGO = /Setup code \/ código de configuração: ([2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4})/g;
const AVISO = /!! WARNING: the data folder \(.+\) is not on a persistent volume: it will be lost on the next deploy\./;
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'markton-dados-'));

const assistente = ({ volume, env = {}, dataDir } = {}) => startServer({ env: { ...SEM_CONTA, MARKTON_TEST_PERSISTENCIA: volume ? 'sim' : 'nao', ...env }, dataDir });
async function codigoDoLog(srv) {
  for (let i = 0; i < 100; i++) {
    const todos = [...srv.output().matchAll(CODIGO)].map((m) => m[1]);
    if (todos.length) return todos.at(-1);
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('o código não apareceu nos registos:\n' + srv.output());
}
// O código e a conta: { codigo, conta } com o estado HTTP de cada passo
async function criarConta(srv, c = client(srv.url)) {
  const codigo = await c.post('/api/configurar/codigo', { codigo: await codigoDoLog(srv) });
  if (codigo.status !== 200) return { codigo: codigo.status, conta: null, resposta: codigo };
  const conta = await c.post('/api/configurar/conta', { user: 'dono', pass: 'uma-password-bem-longa' });
  return { codigo: 200, conta: conta.status, resposta: conta };
}

test('num volume persistente: sem aviso e sem bloqueio, o assistente cria a conta', async (t) => {
  const srv = await assistente({ volume: true });
  t.after(() => srv.stop());
  const c = client(srv.url);
  assert.deepEqual((await c.get('/api/configurar/estado')).data.dados, { persistente: true, motivo: 'teste', bloqueado: false, aceite: false });
  assert.doesNotMatch(srv.output(), AVISO);
  assert.deepEqual((({ codigo, conta }) => ({ codigo, conta }))(await criarConta(srv, c)), { codigo: 200, conta: 201 });
  assert.equal((await c.get('/api/estatisticas')).data.dados.persistente, true);
});

test('sem volume persistente: aviso nos registos, e o assistente não troca o código nem cria a conta', async (t) => {
  const srv = await assistente({ volume: false });
  t.after(() => srv.stop());
  const c = client(srv.url);
  assert.match(srv.output(), AVISO);
  assert.match(srv.output(), /AVISO: a pasta de dados \(.+\) não está num volume persistente: perde-se no próximo deploy\./);
  assert.match(srv.output(), /The setup wizard will not create the account until then/);
  assert.deepEqual((await c.get('/api/configurar/estado')).data.dados, { persistente: false, motivo: 'teste', bloqueado: true, aceite: false });
  // o código certo é recusado (e continua a servir depois da escolha: não se gasta)
  const r = await criarConta(srv, c);
  assert.equal(r.codigo, 409);
  assert.match(r.resposta.data.error, /não está num volume persistente/);
  assert.equal(r.resposta.data.dados.bloqueado, true);
  // a conta também não (mesmo a quem já tivesse um bilhete)
  assert.equal((await c.post('/api/configurar/conta', { user: 'dono', pass: 'uma-password-bem-longa' })).status, 409);
  assert.equal(fs.existsSync(path.join(srv.dataDir, '.markton-password.json')), false);
  // (a escolha não se faz de outro site)
  assert.equal((await c.post('/api/configurar/dados-efemeros', {}, { headers: { Origin: 'https://mau.example' } })).status, 403);
});

test('sem volume persistente, com a escolha explícita: cria a conta; a escolha fica na pasta de dados (e vai-se com ela)', async (t) => {
  const dataDir = tmpDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  let srv = await assistente({ volume: false, dataDir });
  const c = client(srv.url);
  const escolha = await c.post('/api/configurar/dados-efemeros', {});
  assert.equal(escolha.status, 200);
  assert.deepEqual(escolha.data.dados, { persistente: false, motivo: 'teste', bloqueado: false, aceite: true });
  assert.match(srv.output(), /Configuração: escolhido continuar só para testar/);
  const gravada = JSON.parse(fs.readFileSync(path.join(dataDir, '.markton-dados-efemeros.json'), 'utf8'));
  assert.ok(gravada.aceite > 0);
  // reiniciar com a mesma pasta (sem conta ainda): a escolha mantém-se
  await srv.stop({ keepData: true });
  srv = await assistente({ volume: false, dataDir });
  assert.match(srv.output(), /The setup wizard was told to continue for testing only/);
  assert.deepEqual((({ codigo, conta }) => ({ codigo, conta }))(await criarConta(srv)), { codigo: 200, conta: 201 });
  await srv.stop();

  // um deploy novo: outra pasta, vazia, e o bloqueio volta
  const novo = await assistente({ volume: false });
  t.after(() => novo.stop());
  assert.equal((await client(novo.url).get('/api/configurar/estado')).data.dados.bloqueado, true);
});

test('com conta e sem volume persistente: só o aviso (registos e Definições), nunca o bloqueio', async (t) => {
  const srv = await startServer({ env: { MARKTON_TEST_PERSISTENCIA: 'nao', ALLOW_EPHEMERAL_DATA: '' } });
  t.after(() => srv.stop());
  assert.match(srv.output(), AVISO);
  assert.doesNotMatch(srv.output(), /setup wizard/);
  const c = client(srv.url);
  await c.login(USER, PASS);
  assert.deepEqual((await c.get('/api/estatisticas')).data.dados, { persistente: false, motivo: 'teste', bloqueado: false, aceite: false });
});

test('ALLOW_EPHEMERAL_DATA=true: sem volume, o assistente cria a conta, e os avisos ficam', async (t) => {
  const srv = await assistente({ volume: false, env: { ALLOW_EPHEMERAL_DATA: 'true' } });
  t.after(() => srv.stop());
  assert.match(srv.output(), AVISO);
  assert.match(srv.output(), /ALLOW_EPHEMERAL_DATA=true: the setup wizard creates the account anyway/);
  const c = client(srv.url);
  assert.deepEqual((await c.get('/api/configurar/estado')).data.dados, { persistente: false, motivo: 'teste', bloqueado: false, aceite: false });
  assert.deepEqual((({ codigo, conta }) => ({ codigo, conta }))(await criarConta(srv, c)), { codigo: 200, conta: 201 });
  assert.equal((await c.get('/api/estatisticas')).data.dados.persistente, false);
});

test('MARKTON_TEST_PERSISTENCIA só vale nos testes (NODE_ENV=test)', async (t) => {
  const srv = await startServer({ env: { MARKTON_TEST_PERSISTENCIA: 'nao', NODE_ENV: 'production', ALLOW_EPHEMERAL_DATA: '' } });
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login(USER, PASS);
  assert.notEqual((await c.get('/api/estatisticas')).data.dados.motivo, 'teste');
});
