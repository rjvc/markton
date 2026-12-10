'use strict';
// A mudança de nome dos ficheiros internos (.folha-* → .markton-*, lib/migrar.js) e das variáveis de ambiente
// (nomes em português → em inglês, lib/ambiente.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { migrarDados } = require('../../lib/migrar');
const { RENOMEADAS, aplicarNomesAntigos } = require('../../lib/ambiente');

function pasta(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markton-migrar-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [n, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true });
    fs.writeFileSync(path.join(dir, n), c);
  }
  return dir;
}
const ler = (dir) => Object.fromEntries(fs.readdirSync(dir).sort().filter((n) => fs.statSync(path.join(dir, n)).isFile()).map((n) => [n, fs.readFileSync(path.join(dir, n), 'utf8')]));

const FOLHA = {
  '.folha-secret': 'segredo',
  '.folha-password.json': '{"hash":"h"}',
  '.folha-seguranca.json': '{"totp":{"secret":"S"}}',
  '.folha-sessoes.json': '{"a":{}}',
  '.folha-dispositivos.json': '{}',
  '.folha-tokens.json': '{"tokens":[]}',
  '.folha-config.json': '{"espacos":["Trabalho"]}',
  '.folha-meta.json': '{"favoritos":["A"]}',
  '.folha-partilhas.json': '{}',
  '.folha-revogadas.json': '[]',
  '.folha-tokens.json.1a2b3c4d.tmp': 'meio escrito',
  'A.md': '# A',
  '.cifra-diario-0011223344556677.json': '{}',
  '.espaco-uniao-0011223344556677.json': '{}'
};

test('migrar: cada .folha-* passa a .markton-* com o mesmo conteúdo; o resto fica como está; a segunda vez não faz nada', async (t) => {
  const dir = pasta(t, { ...FOLHA, 'Pasta/.folha-config.json': 'numa pasta de notas: não é interno' });
  const r = await migrarDados(dir);
  assert.equal(r.mudados.length, 11);
  assert.deepEqual(r.ficaram, []);
  const esperado = {};
  for (const [n, c] of Object.entries(FOLHA)) esperado[n.replace(/^\.folha-/, '.markton-')] = c;
  assert.deepEqual(ler(dir), Object.fromEntries(Object.entries(esperado).sort(([a], [b]) => (a < b ? -1 : 1))));
  assert.equal(fs.readFileSync(path.join(dir, 'Pasta', '.folha-config.json'), 'utf8'), 'numa pasta de notas: não é interno');
  assert.deepEqual(await migrarDados(dir), { mudados: [], ficaram: [], maisRecentes: [] });
  assert.deepEqual(await migrarDados(path.join(dir, 'nao-existe')), { mudados: [], ficaram: [], maisRecentes: [] });
});

test('migrar: com o nome novo já lá, não escreve por cima nem apaga o antigo (vale o novo)', async (t) => {
  const dir = pasta(t, { '.folha-secret': 'antigo', '.markton-secret': 'novo', '.folha-meta.json': '{}' });
  const r = await migrarDados(dir);
  assert.deepEqual(r, { mudados: ['.folha-meta.json'], ficaram: ['.folha-secret'], maisRecentes: [] });
  assert.deepEqual(ler(dir), { '.folha-secret': 'antigo', '.markton-meta.json': '{}', '.markton-secret': 'novo' });
});

test('migrar: um .folha-* escrito depois do .markton-* (a Folha ainda a correr) fica, e é assinalado como mais recente', async (t) => {
  const dir = pasta(t, { '.markton-sessoes.json': '{"novo":{}}', '.folha-sessoes.json': '{"da-folha":{}}', '.markton-meta.json': '{}', '.folha-meta.json': '{"velho":1}' });
  const antes = new Date(Date.now() - 3600e3);
  fs.utimesSync(path.join(dir, '.markton-sessoes.json'), antes, antes); // o Markton escreveu há uma hora; a Folha depois
  fs.utimesSync(path.join(dir, '.folha-meta.json'), antes, antes); // aqui ao contrário: o antigo é o mais velho
  const r = await migrarDados(dir);
  assert.deepEqual(r, { mudados: [], ficaram: ['.folha-meta.json', '.folha-sessoes.json'], maisRecentes: ['.folha-sessoes.json'] });
  assert.equal(fs.readFileSync(path.join(dir, '.folha-sessoes.json'), 'utf8'), '{"da-folha":{}}', 'nada se perde');
  assert.equal(fs.readFileSync(path.join(dir, '.markton-sessoes.json'), 'utf8'), '{"novo":{}}');
});

test('migrar: um ficheiro que não se consegue mudar (ex.: montado à parte, EBUSY) para o arranque com uma mensagem que diz o que fazer', async (t) => {
  const dir = pasta(t, { '.folha-meta.json': '{}', '.folha-secret': 'segredo' });
  const fsp = require('node:fs/promises');
  const rename = fsp.rename;
  t.after(() => { fsp.rename = rename; });
  fsp.rename = async (de, para) => { if (de.endsWith('.folha-secret')) throw Object.assign(new Error('resource busy'), { code: 'EBUSY' }); return rename(de, para); };
  await assert.rejects(migrarDados(dir), { message: 'Não foi possível mudar .folha-secret para .markton-secret (EBUSY). Se o ficheiro está montado à parte, monta-o com o nome novo.' });
  fsp.rename = rename;
  // nada se perdeu, e a vez seguinte acaba
  assert.deepEqual(ler(dir), { '.folha-secret': 'segredo', '.markton-meta.json': '{}' });
  assert.deepEqual((await migrarDados(dir)).mudados, ['.folha-secret']);
});

test('migrar: o processo morto a meio (SIGKILL) deixa cada ficheiro com um dos dois nomes, e a vez seguinte acaba', async (t) => {
  const dir = pasta(t, FOLHA);
  const total = Object.keys(FOLHA).filter((n) => n.startsWith('.folha-')).length;
  let feitos = 0;
  // (três arranques que morrem: depois de 1, de mais 5 e de mais 3 ficheiros; n conta os de cada arranque)
  for (const n of [1, 5, 3]) {
    feitos += n;
    assert.ok(feitos < total);
    const code = `require(${JSON.stringify(path.join(__dirname, '..', '..', 'lib', 'migrar.js'))}).migrarDados(process.argv[1], { depoisDeMudar: (k) => { if (k === ${n}) process.kill(process.pid, 'SIGKILL'); } }).then(() => process.exit(0));`;
    const r = spawnSync(process.execPath, ['-e', code, dir], { encoding: 'utf8' });
    assert.notEqual(r.status, 0, 'o processo foi morto: ' + r.stderr);
    const nomes = fs.readdirSync(dir);
    // nenhum ficheiro se perdeu nem ficou com os dois nomes
    for (const antigo of Object.keys(FOLHA).filter((x) => x.startsWith('.folha-'))) {
      const novo = antigo.replace('.folha-', '.markton-');
      assert.equal(nomes.includes(antigo) + nomes.includes(novo), 1, antigo);
    }
    assert.equal(nomes.filter((x) => x.startsWith('.markton-')).length, feitos);
  }
  await migrarDados(dir);
  const esperado = {};
  for (const [n, c] of Object.entries(FOLHA)) esperado[n.replace(/^\.folha-/, '.markton-')] = c;
  assert.deepEqual(ler(dir), Object.fromEntries(Object.entries(esperado).sort(([a], [b]) => (a < b ? -1 : 1))));
});

test('variáveis: os nomes antigos continuam a valer, com um aviso; com os dois, vale o novo', () => {
  assert.deepEqual(RENOMEADAS, {
    LIXO_DIAS: 'TRASH_DAYS',
    LEMBRAR_DIAS: 'REMEMBER_DAYS',
    SESSAO_INATIVA_DIAS: 'SESSION_IDLE_DAYS',
    API_PEDIDOS_MIN: 'API_REQUESTS_PER_MIN',
    API_MB_MIN: 'API_MB_PER_MIN',
    DISCO_MIN_MB: 'DISK_MIN_MB',
    HSTS_SUBDOMINIOS: 'HSTS_SUBDOMAINS',
    BACKUP_INTERVALO_MIN: 'BACKUP_INTERVAL_MIN'
  });
  for (const [antigo, novo] of Object.entries(RENOMEADAS)) {
    const env = { [antigo]: '7' };
    const avisos = aplicarNomesAntigos(env);
    assert.equal(env[novo], '7', antigo);
    assert.deepEqual(avisos, [`AVISO: a variável ${antigo} está obsoleta: usa ${novo} (por agora, ${antigo} continua a valer).`]);
    const dois = { [antigo]: '7', [novo]: '3' };
    assert.match(aplicarNomesAntigos(dois)[0], new RegExp(`${antigo} está obsoleta e foi ignorada: vale ${novo}`));
    assert.equal(dois[novo], '3');
  }
  // só com os nomes novos, nada muda e não há avisos
  const env = { TRASH_DAYS: '5', PORT: '1' };
  assert.deepEqual(aplicarNomesAntigos(env), []);
  assert.deepEqual(env, { TRASH_DAYS: '5', PORT: '1' });
  // vazio conta como não definido (como `${X:-30}` no Compose): o docker-compose.yaml (o do Coolify) passa os dois nomes, vazios
  // quando ninguém os definiu; um nome novo vazio não esconde o antigo, e os dois vazios dão o valor por omissão
  for (const [antigo, novo] of Object.entries(RENOMEADAS)) {
    const soAntigo = { [antigo]: '0', [novo]: '' };
    assert.equal(aplicarNomesAntigos(soAntigo).length, 1);
    assert.deepEqual(soAntigo, { [antigo]: '0', [novo]: '0' }, antigo);
    const nenhum = { [antigo]: '', [novo]: '' };
    assert.deepEqual(aplicarNomesAntigos(nenhum), []);
    assert.deepEqual(nenhum, {}, antigo);
  }
});

test('variáveis: o servidor só lê os nomes novos (os antigos passam por lib/ambiente.js)', () => {
  const src = ['server.js', ...fs.readdirSync(path.join(__dirname, '..', '..', 'lib')).map((f) => path.join('lib', f))]
    .filter((f) => f !== path.join('lib', 'ambiente.js'))
    .map((f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8')).join('\n');
  for (const [antigo, novo] of Object.entries(RENOMEADAS)) {
    assert.doesNotMatch(src, new RegExp(`process\\.env\\.${antigo}\\b`), antigo);
    assert.match(src, new RegExp(`process\\.env\\.${novo}\\b`), novo);
  }
});
