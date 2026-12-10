'use strict';
// O deploy/docker-compose.coolify.yml e as instalações que vêm da v1.0.0. No Coolify, o volume dos dados chama-se
// «<uuid do recurso>_<chave do volume>» (bootstrap/helpers/parsers.php, applicationParser), por isso mudar a chave do
// volume ou o caminho onde se monta deixa a app numa pasta de dados vazia. E o ambiente que o Coolify guardou numa
// instalação da v1.0.0 (AUTH_USER e a SERVICE_PASSWORD_MARKTON gerada, sem AUTH_PASS) tem de continuar a entrar com a
// mesma conta, sem mexer em nada.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, client } = require('../helpers/server');

const ROOT = path.join(__dirname, '..', '..');
const linhas = () => fs.readFileSync(path.join(ROOT, 'deploy', 'docker-compose.coolify.yml'), 'utf8').split(/\r?\n/);

// As chaves de um bloco YAML (as linhas com exatamente `indent` espaços, até à linha seguinte com menos), sem
// comentários nem linhas em branco
function bloco(ls, inicio, indent) {
  const out = [];
  for (let i = inicio + 1; i < ls.length; i++) {
    const l = ls[i];
    if (!l.trim() || l.trim().startsWith('#')) continue;
    const n = l.length - l.trimStart().length;
    if (n < indent) break;
    if (n === indent) out.push({ i, texto: l.trim() });
  }
  return out;
}
const chaves = (itens) => itens.filter((x) => /^[A-Za-z0-9_.-]+:/.test(x.texto)).map((x) => x.texto.split(':')[0]);
function servico() {
  const ls = linhas();
  const s = ls.indexOf('services:');
  assert.ok(s >= 0, 'services: no topo');
  return { ls, nomes: chaves(bloco(ls, s, 2)) };
}
// Os itens da lista `nome:` do serviço markton (environment, volumes)
function lista(nome) {
  const { ls } = servico();
  const m = ls.indexOf('  markton:');
  const k = bloco(ls, m, 4).find((x) => x.texto === nome + ':');
  assert.ok(k, `markton.${nome}`);
  return bloco(ls, k.i, 6).map((x) => x.texto.replace(/^- /, ''));
}

// O ambiente que o contentor recebe: cada linha de environment com as variáveis do .env que o Coolify escreve
// (`vars`), com as regras de interpolação do Compose (${X}, ${X:-d}, ${X-d}, ${X:?msg}, ${X?msg}; `- X` sem valor
// passa X tal como está). Um ${X:?} sem valor falha, como o deploy falharia.
function ambienteDoContentor(vars) {
  const env = {};
  for (const item of lista('environment')) {
    const eq = item.indexOf('=');
    if (eq < 0) { if (item in vars) env[item] = vars[item]; continue; }
    const k = item.slice(0, eq);
    const v = item.slice(eq + 1).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-?])([^}]*))?\}/g, (_, nome, op, resto) => {
      const definida = nome in vars;
      const cheia = definida && vars[nome] !== '';
      if (!op) return definida ? vars[nome] : '';
      if (op === ':-') return cheia ? vars[nome] : resto;
      if (op === '-') return definida ? vars[nome] : resto;
      if (op === ':?' ? !cheia : !definida) throw new Error(`o deploy falha: ${nome}: ${resto}`);
      return vars[nome];
    });
    assert.doesNotMatch(v, /\$/, `${k}: só as formas \${X...} (a interpolação deste teste não conhece outras)`);
    env[k] = v;
  }
  return env;
}

// As Environment Variables que o Coolify tem numa instalação feita com o compose da v1.0.0
// (AUTH_USER=${AUTH_USER:?...} e AUTH_PASS=${SERVICE_PASSWORD_MARKTON}): o AUTH_USER que o dono definiu, a password
// que o Coolify gerou e o domínio. Não há AUTH_PASS: o compose da v1.0.0 não o tinha como variável.
const V100 = {
  AUTH_USER: 'dono',
  SERVICE_PASSWORD_MARKTON: 'GeradaPeloCoolify0123456789abcdef',
  SERVICE_URL_MARKTON: 'https://notas.example.test',
  SERVICE_URL_MARKTON_3000: 'https://notas.example.test',
  SERVICE_FQDN_MARKTON: 'notas.example.test',
  SERVICE_FQDN_MARKTON_3000: 'notas.example.test'
};

test('Coolify: o serviço continua a ser «markton» (o nome está no domínio, SERVICE_URL_MARKTON_3000)', () => {
  assert.deepEqual(servico().nomes, ['markton']);
  assert.ok(lista('environment').includes('SERVICE_URL_MARKTON_3000'));
});

test('Coolify: os dados continuam no volume «markton_data», montado em /data (outro nome ou caminho era uma pasta vazia)', () => {
  assert.deepEqual(lista('volumes'), ['markton_data:/data']);
  const ls = linhas();
  assert.deepEqual(chaves(bloco(ls, ls.indexOf('volumes:'), 2)), ['markton_data'], 'volumes: no topo');
  // (a pasta de dados é a de omissão do servidor: o compose não a muda)
  assert.ok(!lista('environment').some((x) => x.startsWith('DATA_DIR')), 'sem DATA_DIR');
  assert.match(fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'), /const DATA_DIR = path\.resolve\(process\.env\.DATA_DIR \|\| '\/data'\);/);
});

test('Coolify: uma instalação da v1.0.0 (AUTH_USER e SERVICE_PASSWORD_MARKTON, sem AUTH_PASS) entra com a mesma conta, sem assistente', async (t) => {
  const env = ambienteDoContentor(V100);
  assert.equal(env.AUTH_USER, 'dono');
  assert.equal(env.AUTH_PASS, '', 'AUTH_PASS vazio: vale a password que o Coolify gerou');
  assert.equal(env.SERVICE_PASSWORD_MARKTON, V100.SERVICE_PASSWORD_MARKTON);
  const srv = await startServer({ env: { ...env, SERVICE_PASSWORD_MARKTON: env.SERVICE_PASSWORD_MARKTON } });
  t.after(() => srv.stop());
  assert.doesNotMatch(srv.output(), /Setup code/, 'sem assistente');
  const c = client(srv.url);
  await c.login('dono', V100.SERVICE_PASSWORD_MARKTON);
  assert.equal((await c.get('/api/docs')).status, 200);
});

test('Coolify: numa instalação nova, sem variáveis, o deploy não falha e abre-se o assistente', async (t) => {
  // (o Coolify gera a SERVICE_PASSWORD_MARKTON e o domínio; o dono não definiu nada)
  const { AUTH_USER, ...nova } = V100;
  const env = ambienteDoContentor(nova);
  assert.equal(env.AUTH_USER, '');
  const srv = await startServer({ env: { ...env, WELCOME_LANG: '' } });
  t.after(() => srv.stop());
  for (let i = 0; i < 100 && !/Setup code/.test(srv.output()); i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(srv.output(), /Setup code/);
  assert.equal((await client(srv.url).get('/api/docs')).status, 503);
});
