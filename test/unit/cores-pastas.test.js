'use strict';
// A cor das pastas (lib/store.js): grava-se na configuração do espaço da pasta, segue-a quando muda de nome, de sítio
// ou de espaço (também numa união de espaços), sai quando a pasta é apagada e volta se for reposta do lixo
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const I18N = require('../../public/js/i18n.js');
const { createStore } = require('../../lib/store');

const PT = { t: I18N.criar('pt-PT').t };
function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-cores-'));
  return { dir, s: createStore(dir), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const config = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.markton-config.json'), 'utf8'));
const cores = async (s) => (await s.list(PT)).coresPastas;
const status = (p, code) => assert.rejects(p, (e) => e.status === code);
const idOf = async (s, pasta) => (await s.spacesSummary(PT)).find((x) => (pasta === 'principal' ? x.principal : x.pasta === pasta)).id;
const merge = async (s, de, para, modo) => {
  const prev = await s.mergeSpaces({ de: await idOf(s, de), para: await idOf(s, para), modo });
  return s.mergeSpaces({ de: await idOf(s, de), para: await idOf(s, para), modo, aplicar: true, mapa: prev.movimentos });
};

test('dar e tirar a cor; uma cor que não é da paleta, ou uma pasta que não existe, são recusadas', async () => {
  const { dir, s, done } = fresh();
  try {
    await s.createFolder('Clientes/Ativos');
    assert.deepEqual(await s.setFolderColor('Clientes', 'azul'), { path: 'Clientes', cor: 'azul' });
    await s.setFolderColor('Clientes/Ativos', 'verde');
    assert.deepEqual(await cores(s), { Clientes: 'azul', 'Clientes/Ativos': 'verde' });
    assert.deepEqual(config(dir).principal.cores, { Clientes: 'azul', 'Clientes/Ativos': 'verde' });
    await s.setFolderColor('Clientes', '');
    assert.deepEqual(await cores(s), { 'Clientes/Ativos': 'verde' });
    await status(s.setFolderColor('Clientes', 'roxo'), 400);
    await status(s.setFolderColor('Nada', 'azul'), 404);
    await status(s.setFolderColor('../fora', 'azul'), 400);
  } finally { done(); }
});

test('mudar o nome e mover (também para outro espaço) levam a cor, com a das subpastas', async () => {
  const { dir, s, done } = fresh();
  try {
    await s.create('Trabalho/Ler', 'x');
    await s.setSpace('Trabalho', true);
    await s.createFolder('Pr/Sub');
    await s.setFolderColor('Pr', 'ambar');
    await s.setFolderColor('Pr/Sub', 'rosa');
    await s.renameFolder('Pr', 'Projetos');
    assert.deepEqual(await cores(s), { Projetos: 'ambar', 'Projetos/Sub': 'rosa' });
    await s.renameFolder('Projetos', 'Trabalho/Projetos');
    assert.deepEqual(await cores(s), { 'Trabalho/Projetos': 'ambar', 'Trabalho/Projetos/Sub': 'rosa' });
    const c = config(dir);
    assert.equal(c.principal.cores, undefined, 'saiu do principal');
    assert.deepEqual(c.espacosInfo.Trabalho.cores, { Projetos: 'ambar', 'Projetos/Sub': 'rosa' }, 'no espaço, com o caminho dentro dele');
  } finally { done(); }
});

test('apagar tira a cor (uma pasta nova com o mesmo nome não a herda); repor do lixo trá-la de volta', async () => {
  const { s, done } = fresh();
  try {
    await s.create('A/Pl/Nota', 'x');
    await s.setFolderColor('A/Pl', 'azul');
    await s.setFolderColor('A', 'verde');
    const { trash } = await s.removeFolder('A', { all: true });
    assert.deepEqual(await cores(s), {});
    await s.createFolder('A/Pl');
    assert.deepEqual(await cores(s), {}, 'a pasta nova não tem cor');
    const r = await s.restore(trash, undefined, 'folder');
    assert.equal(r.path, 'A (restaurado)');
    assert.deepEqual(await cores(s), { 'A (restaurado)': 'verde', 'A (restaurado)/Pl': 'azul' });
    // repor no sítio de onde veio
    const again = await s.removeFolder('A (restaurado)', { all: true });
    await s.removeFolder('A', { all: true });
    await s.restore(again.trash, 'A', 'folder');
    assert.deepEqual(await cores(s), { A: 'verde', 'A/Pl': 'azul' });
  } finally { done(); }
});

test('unir espaços: as cores vão com as pastas (na pasta, na raiz de outro espaço e na raiz do principal)', async () => {
  const { dir, s, done } = fresh();
  try {
    // na pasta: A/Sub → B/A/Sub
    await s.create('A/Sub/X', 'x');
    await s.create('B/Y', 'y');
    await s.setSpace('A', true);
    await s.setSpace('B', true);
    await s.setFolderColor('A/Sub', 'azul');
    await merge(s, 'A', 'B', 'pasta');
    assert.deepEqual(await cores(s), { 'B/A/Sub': 'azul' });
    assert.deepEqual(config(dir).espacosInfo.B.cores, { 'A/Sub': 'azul' });
    assert.equal(config(dir).principal.cores, undefined, 'sem caminhos velhos');

    // na raiz de B: C/Sub → B/Sub; uma pasta de B com cor fica com a dela
    await s.create('C/Sub/Z', 'z');
    await s.create('C/Y2/W', 'w');
    await s.create('B/Y2/V', 'v');
    await s.setSpace('C', true);
    await s.setFolderColor('C/Sub', 'rosa');
    await s.setFolderColor('C/Y2', 'ciano');
    await s.setFolderColor('B/Y2', 'violeta');
    await merge(s, 'C', 'B', 'raiz');
    assert.deepEqual(await cores(s), { 'B/A/Sub': 'azul', 'B/Sub': 'rosa', 'B/Y2': 'violeta' });

    // na raiz do principal, com uma pasta que tem o nome de outro espaço (B → «B (de D)»)
    await s.create('D/B/Q', 'q');
    await s.create('D/Livre/R', 'r');
    await s.setSpace('D', true);
    await s.setFolderColor('D/B', 'grafite');
    await s.setFolderColor('D/Livre', 'vermelho');
    await merge(s, 'D', 'principal', 'raiz');
    const depois = await cores(s);
    assert.equal(depois['B (de D)'], 'grafite');
    assert.equal(depois.Livre, 'vermelho');
    assert.equal(Object.keys(depois).some((k) => k.startsWith('D/')), false);
    assert.equal(Object.keys(config(dir).principal.cores).some((k) => k.startsWith('D/')), false, 'sem caminhos velhos');

    // na pasta, para o principal: nada muda de sítio e a cor fica
    await s.create('E/F/G', 'g');
    await s.setSpace('E', true);
    await s.setFolderColor('E/F', 'verde');
    await merge(s, 'E', 'principal', 'pasta');
    assert.equal((await cores(s))['E/F'], 'verde');
  } finally { done(); }
});
