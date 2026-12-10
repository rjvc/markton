'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../../lib/store');

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(16)]);

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-store-'));
  return { dir, s: createStore(dir), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const status = async (p, code) => assert.rejects(p, (e) => e.status === code);

test('nomes e caminhos: limpa, recusa pastas ocultas e saídas da pasta de dados', () => {
  const { s, done } = fresh();
  assert.equal(s.cleanName('  Olá: mundo?  '), 'Olá mundo');
  assert.equal(s.cleanName('.oculto'), 'oculto');
  assert.equal(s.cleanName('...'), null);
  assert.equal(s.cleanPath('A/B/C'), 'A/B/C');
  assert.equal(s.cleanPath('../../etc/passwd'), null);
  assert.equal(s.cleanPath('a/b/c/d/e/f'), null, 'profundidade máxima');
  assert.equal(s.cleanPath('.historico/x'), 'historico/x');
  done();
});

test('criar, ler, gravar, conflito e listar com pastas', async () => {
  const { s, done } = fresh();
  await s.createFolder('Trabalho/Projetos');
  const c = await s.create('Trabalho/Projetos/Plano', '# Plano');
  await status(s.create('Trabalho/Projetos/Plano', 'x'), 409);
  const d = await s.read('Trabalho/Projetos/Plano');
  assert.equal(d.content, '# Plano');
  const w = await s.write('Trabalho/Projetos/Plano', 'v2', { baseUpdated: c.updated });
  await new Promise((r) => setTimeout(r, 20));
  await status(s.write('Trabalho/Projetos/Plano', 'v3', { baseUpdated: c.updated - 1000 }), 409);
  await s.write('Trabalho/Projetos/Plano', 'v3', { baseUpdated: c.updated - 1000, force: true });
  assert.ok(w.updated >= c.updated);
  const l = await s.list();
  assert.deepEqual(l.folders, ['Trabalho', 'Trabalho/Projetos']);
  assert.deepEqual(l.docs.map((x) => [x.path, x.name, x.folder]), [['Trabalho/Projetos/Plano', 'Plano', 'Trabalho/Projetos']]);
  await status(s.read('Nao existe'), 404);
  done();
});

test('histórico: no máximo uma versão a cada 10 min; forçar guarda sempre', async () => {
  const { s, done } = fresh();
  let u = (await s.create('Doc', 'v0')).updated;
  for (let i = 1; i <= 5; i++) u = (await s.write('Doc', 'v' + i, { baseUpdated: u })).updated;
  assert.equal((await s.versions('Doc')).length, 1);
  await s.write('Doc', 'v6', { baseUpdated: u, keepVersion: true });
  const v = await s.versions('Doc');
  assert.equal(v.length, 2);
  assert.equal((await s.version('Doc', v[0].id)).content, 'v5');
  await status(s.version('Doc', '../x'), 400);
  done();
});

test('mudar o nome reescreve [[ligações]] e leva histórico, favorito e partilhas', async () => {
  const { s, done } = fresh();
  await s.create('Notas', '# Notas');
  await s.create('Outra', 'Ver [[Notas]] e [[Notas|aqui]] e [[Pasta/Inexistente]]');
  await s.setFavorite('Notas', true);
  const sh = await s.createShare('Notas', 7);
  const r = await s.rename('Notas', 'Pessoal/Diário');
  assert.equal(r.links, 1);
  assert.equal((await s.read('Outra')).content, 'Ver [[Diário]] e [[Diário|aqui]] e [[Pasta/Inexistente]]');
  const l = await s.list();
  assert.ok(l.docs.find((d) => d.path === 'Pessoal/Diário').fav);
  assert.equal((await s.resolveShare(sh.id)).name, 'Diário');
  done();
});

test('referências (backlinks) e pesquisa sem acentos', async () => {
  const { s, done } = fresh();
  await s.create('A', 'Liga a [[B]]. Fala de café.');
  await s.create('Pasta/B', '# B');
  await s.create('C', 'Nada aqui');
  assert.deepEqual((await s.backlinks('Pasta/B')).map((x) => x.path), ['A']);
  const res = await s.search('CAFE', { space: '' });
  assert.deepEqual(res.map((x) => x.path), ['A']);
  assert.match(res[0].snippet, /café/);
  assert.deepEqual(await s.search('   ', { space: '' }), []);
  done();
});

test('pastas: mudar o nome, não mover para dentro de si, apagar com e sem conteúdo', async () => {
  const { s, done } = fresh();
  await s.create('X/Doc', 'a');
  await s.createFolder('Vazia');
  await status(s.renameFolder('X', 'X/Y'), 400);
  await s.renameFolder('X', 'Z');
  assert.equal((await s.read('Z/Doc')).content, 'a');
  await status(s.removeFolder('Z'), 409); // com conteúdo e sem "all"
  const r = await s.removeFolder('Z', { all: true });
  assert.equal(r.docs, 1);
  await s.removeFolder('Vazia');
  assert.deepEqual((await s.list()).folders, []);
  done();
});

test('lixo: listar, restaurar (com nome ocupado), apagar definitivamente e purga por idade', async () => {
  const { s, dir, done } = fresh();
  await s.create('Pasta/Doc', 'conteúdo');
  const t1 = await s.remove('Pasta/Doc');
  let items = await s.trashList();
  assert.equal(items.length, 1);
  assert.equal(items[0].path, 'Pasta/Doc');
  assert.equal(items[0].kind, 'doc');
  await s.create('Pasta/Doc', 'novo com o mesmo nome');
  const r = await s.restore(t1.trash);
  assert.equal(r.path, 'Pasta/Doc (restaurado)');
  assert.equal((await s.read('Pasta/Doc (restaurado)')).content, 'conteúdo');
  await s.create('Apagar', 'x');
  const t2 = await s.remove('Apagar');
  await s.trashDelete(t2.trash);
  assert.equal((await s.trashList()).length, 0);
  await status(s.trashDelete('../fora'), 400);
  await status(s.restore('nao-existe.md'), 404);
  // purga só o que é antigo
  await s.create('Velho', 'x');
  await s.create('Recente', 'x');
  const tv = await s.remove('Velho');
  await s.remove('Recente');
  const ix = JSON.parse(fs.readFileSync(path.join(dir, '.lixo', '.indice.json'), 'utf8'));
  ix[tv.trash].deleted = Date.now() - 40 * 86400000;
  fs.writeFileSync(path.join(dir, '.lixo', '.indice.json'), JSON.stringify(ix));
  assert.equal((await s.trashPurge(30 * 86400000)).removed, 1);
  assert.deepEqual((await s.trashList()).map((x) => x.path), ['Recente']);
  assert.equal((await s.trashPurge(0)).removed, 1);
  done();
});

test('ligações públicas: validade, revogação e apagar o documento revoga', async () => {
  const { s, done } = fresh();
  await s.create('Pub', 'texto');
  const a = await s.createShare('Pub', 0);
  assert.equal(a.exp, null);
  assert.equal((await s.resolveShare(a.id)).content, 'texto');
  assert.equal(await s.resolveShare('curto'), null);
  await s.revokeShare(a.id);
  assert.equal(await s.resolveShare(a.id), null);
  const b = await s.createShare('Pub', 1);
  await s.remove('Pub');
  await s.create('Pub', 'novo documento com o mesmo nome');
  assert.equal(await s.resolveShare(b.id), null, 'um documento novo não herda partilhas');
  done();
});

test('imagens: valida pelo conteúdo e limpeza só apaga as que nada usa (nem histórico nem lixo)', async () => {
  const { s, dir, done } = fresh();
  await status(s.saveMedia(Buffer.from('<script>alert(1)</script>xxxx')), 415);
  const used = await s.saveMedia(PNG);
  const inHistory = await s.saveMedia(PNG);
  const inTrash = await s.saveMedia(PNG);
  const orphan = await s.saveMedia(PNG);
  const recent = await s.saveMedia(PNG);
  const c = await s.create('Doc', `![a](${used.url}) ![b](${inHistory.url})`);
  await s.write('Doc', `![a](${used.url})`, { baseUpdated: c.updated, keepVersion: true });
  await s.create('Lixo', `![c](${inTrash.url})`);
  await s.remove('Lixo');
  const old = new Date(Date.now() - 2 * 86400000);
  for (const m of [used, inHistory, inTrash, orphan]) fs.utimesSync(path.join(dir, '.media', m.file), old, old);
  const dry = await s.mediaCleanup({ dryRun: true });
  assert.equal(dry.removed, 1);
  const r = await s.mediaCleanup();
  assert.equal(r.removed, 1);
  const left = fs.readdirSync(path.join(dir, '.media')).sort();
  assert.deepEqual(left, [used.file, inHistory.file, inTrash.file, recent.file].sort());
  assert.equal(s.mediaFile('../x.png'), null);
  done();
});

test('lixo: o histórico vai com o documento, volta ao restaurar e é apagado com ele', async () => {
  const { s, dir, done } = fresh();
  const hist = (p) => { try { return fs.readdirSync(path.join(dir, '.historico', p)).filter((f) => /^\d+\.md$/.test(f)).length; } catch { return 0; } };
  await s.create('Segredo', 'versão 1');
  await s.write('Segredo', 'versão 2', { keepVersion: true });
  assert.equal(hist('Segredo'), 1);
  const t1 = await s.remove('Segredo');
  assert.equal(hist('Segredo'), 0, 'o histórico sai de .historico');
  // um documento novo com o mesmo nome não herda as versões do apagado
  await s.create('Segredo', 'outro documento');
  assert.deepEqual(await s.versions('Segredo'), []);
  // restaurar devolve o histórico (com o nome final)
  const r = await s.restore(t1.trash);
  assert.equal(r.path, 'Segredo (restaurado)');
  assert.equal((await s.versions('Segredo (restaurado)')).length, 1);
  // apagar definitivamente leva o histórico
  const t2 = await s.remove('Segredo (restaurado)');
  await s.trashDelete(t2.trash);
  assert.equal(fs.existsSync(path.join(dir, '.lixo', '.historico', t2.trash)), false);
  assert.equal(hist('Segredo (restaurado)'), 0);
  // pastas: o histórico dos documentos de dentro vai e volta com a pasta
  await s.create('Pasta/Doc', 'a');
  await s.write('Pasta/Doc', 'b', { keepVersion: true });
  const t3 = await s.removeFolder('Pasta', { all: true });
  assert.equal(hist('Pasta/Doc'), 0);
  await s.restore(t3.trash);
  assert.equal((await s.versions('Pasta/Doc')).length, 1);
  const t4 = await s.removeFolder('Pasta', { all: true });
  assert.equal((await s.trashPurge(0)).removed, 1);
  assert.equal(fs.existsSync(path.join(dir, '.lixo', '.historico', t4.trash)), false);
  done();
});

test('limpeza do histórico: só apaga versões de documentos que já não existem nem estão no lixo', async () => {
  const { s, dir, done } = fresh();
  const put = (p, id) => { const d = path.join(dir, '.historico', ...p.split('/')); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, id + '.md'), 'antigo'); };
  await s.create('Vivo', 'x');
  put('Vivo', 1700000000000);
  put('Orfao', 1700000000001);
  put('Pasta/Orfao', 1700000000002);
  // apagado antes de o histórico ir para o lixo: o histórico ficou no sítio antigo e ainda pode ser restaurado
  await s.create('NoLixo', 'x');
  await s.remove('NoLixo');
  put('NoLixo', 1700000000003);
  const r = await s.historyCleanup();
  assert.equal(r.removed, 2);
  assert.equal((await s.versions('Vivo')).length, 1);
  assert.equal(fs.existsSync(path.join(dir, '.historico', 'Orfao')), false);
  assert.equal(fs.existsSync(path.join(dir, '.historico', 'Pasta')), false);
  assert.equal(fs.existsSync(path.join(dir, '.historico', 'NoLixo', '1700000000003.md')), true);
  done();
});

test('restaurar: o tipo é o do item no lixo e não o do pedido', async () => {
  const { s, dir, done } = fresh();
  await s.create('PastaX/Dentro', 'a');
  const t = await s.removeFolder('PastaX', { all: true });
  await status(s.restore(t.trash, null, 'doc'), 400);
  assert.equal(fs.existsSync(path.join(dir, 'PastaX.md')), false);
  const r = await s.restore(t.trash, null, 'folder');
  assert.equal(r.kind, 'folder');
  assert.equal((await s.read('PastaX/Dentro')).content, 'a');
  done();
});

test('mudar o nome só nas maiúsculas nunca sobrescreve outro documento', async () => {
  const { s, dir, done } = fresh();
  await s.create('Nota', 'conteúdo de Nota');
  // Num disco que distingue maiúsculas (Linux) cabem os dois; nos outros, o segundo é recusado
  const both = await s.create('nota', 'conteúdo de nota').then(() => true, () => false);
  if (both) {
    await status(s.rename('Nota', 'nota'), 409);
    assert.equal((await s.read('nota')).content, 'conteúdo de nota');
    assert.equal((await s.read('Nota')).content, 'conteúdo de Nota');
  } else {
    await s.rename('Nota', 'nota');
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.md')), ['nota.md']);
    assert.equal((await s.read('nota')).content, 'conteúdo de Nota');
  }
  done();
});

test('revogar uma partilha com um identificador que não existe dá 404 (mesmo "__proto__")', async () => {
  const { s, done } = fresh();
  await status(s.revokeShare('__proto__'), 404);
  await status(s.revokeShare('constructor'), 404);
  done();
});

test('substituir com uma expressão catastrófica: erro 400 a tempo e nenhuma nota alterada', async () => {
  const { s, done } = fresh();
  await s.create('Normal', 'aaa bbb');
  await s.create('Armadilha', 'a'.repeat(40) + '!');
  const opts = { find: '(a+)+$', replace: 'X', regex: true };
  const t0 = Date.now();
  await status(s.replaceAll(opts, { apply: true, space: '' }), 400);
  assert.ok(Date.now() - t0 < 6000);
  assert.equal((await s.read('Normal')).content, 'aaa bbb');
  assert.equal((await s.read('Armadilha')).content, 'a'.repeat(40) + '!');
  // uma expressão normal continua a funcionar
  const r = await s.replaceAll({ find: 'b+', replace: 'c', regex: true }, { apply: true, space: '' });
  assert.deepEqual(r.changed.map((x) => x.path), ['Normal']);
  assert.equal((await s.read('Normal')).content, 'aaa c');
  done();
});

/* ---------- Uma escrita de cada vez por nota ---------- */

const cifra = require('../../public/js/cifra.js');
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

test('bloqueio por nota: a mesma nota uma de cada vez e por ordem; notas diferentes ao mesmo tempo', async () => {
  const { s, done } = fresh();
  const log = [];
  const passo = (nome, ms) => async () => { log.push(nome + '>'); await pausa(ms); log.push('<' + nome); return nome; };
  const r = await Promise.all([s.withLock('A', passo('a1', 30)), s.withLock('a', passo('a2', 5)), s.withLock('B', passo('b1', 5)), s.withLock(['A', 'B'], passo('ab', 1))]);
  assert.deepEqual(r, ['a1', 'a2', 'b1', 'ab']);
  // a1 e b1 correm a par; a2 só depois de a1 ("A" e "a" são a mesma nota num disco que não distingue maiúsculas);
  // ab só depois de todos os que chegaram antes
  assert.deepEqual(log.filter((x) => /a1|a2|ab/.test(x)), ['a1>', '<a1', 'a2>', '<a2', 'ab>', '<ab']);
  assert.ok(log.indexOf('b1>') < log.indexOf('<a1'), log.join(' '));
  assert.ok(log.indexOf('ab>') > log.indexOf('<b1'), log.join(' '));
  // um erro lá dentro sai para quem chamou e não prende a nota
  await assert.rejects(s.withLock('A', async () => { throw new Error('falhou'); }), /falhou/);
  assert.equal(await s.withLock('A', () => 'livre'), 'livre');
  done();
});

test('bloqueio por nota: quem já o tem volta a entrar; ler e gravar lá dentro é um passo só', async () => {
  const { s, done } = fresh();
  await s.create('Conta', '0');
  // 50 «ler, somar 1, gravar» ao mesmo tempo: sem o bloqueio à volta da leitura, perdiam-se somas
  await Promise.all(Array.from({ length: 50 }, () => s.withLock('Conta', async () => {
    const d = await s.read('Conta');
    await pausa(1);
    await s.write('Conta', String(Number(d.content) + 1));
  })));
  assert.equal((await s.read('Conta')).content, '50');
  // lá dentro: criar, gravar, apagar e mudar o nome da própria nota não ficam à espera de si próprios
  await s.withLock(['X', 'Y'], async () => {
    await s.create('X', 'um');
    await s.write('X', 'dois');
    await s.rename('X', 'Y', { updateLinks: false });
    await s.remove('Y');
  });
  assert.equal((await s.list()).docs.some((d) => d.path === 'X' || d.path === 'Y'), false);
  // pedir outra nota por cima da que já se tem dava um bloqueio eterno: é recusado logo
  await assert.rejects(s.withLock('X', () => s.rename('X', 'Z')), /Bloqueio encadeado/);
  // as operações de pasta e de lixo correm sozinhas e não ficam presas
  await s.create('Pasta/N', 'x');
  await Promise.all([s.renameFolder('Pasta', 'Outra'), s.write('Solta', 'a'), s.historyCleanup()]);
  assert.equal((await s.read('Outra/N')).content, 'x');
  done();
});

// (o caso real: o autosave do separador em texto simples a chegar ao mesmo tempo que o «Cifrar nota»)
test('corrida: gravar texto simples a par de cifrar deixa sempre a nota cifrada e o histórico sem texto (300 rondas)', async () => {
  const { s, dir, done } = fresh();
  const { key } = await cifra.encrypt('x', 'correta bateria cavalo agrafo', { path: 'x' });
  let recusadas = 0;
  for (let i = 0; i < 300; i++) {
    const n = 'R' + i;
    await s.create(n, 'TEXTO SIMPLES ANTIGO ' + i);
    const file = await cifra.encryptWith(key, 'cifrado ' + i, { path: n, counter: 1 });
    // (umas vezes chega primeiro o texto simples, outras o pedido de cifrar)
    const pedidos = [
      () => s.write(n, 'TEXTO SIMPLES NOVO ' + i, {}).catch((e) => { assert.equal(e.status, 409); assert.equal(e.data.cifrada, true); recusadas++; }),
      () => s.write(n, file, { cifra: 'cifrar' })
    ];
    await Promise.all((i % 2 ? pedidos.reverse() : pedidos).map((f) => f()));
    const fim = await s.read(n);
    assert.equal(fim.cifrada, true, `ronda ${i}: a nota ficou em texto simples`);
    assert.equal(fim.content, file);
    assert.deepEqual(await s.versions(n), [], `ronda ${i}: ficou histórico`);
    assert.equal(fs.existsSync(path.join(dir, '.historico', n)), false);
  }
  // (o texto simples que chegou depois de cifrar foi recusado; o que chegou antes foi gravado e depois cifrado)
  assert.ok(recusadas > 0 && recusadas < 300, String(recusadas));
  done();
});

test('corrida: mudar a frase-passe a par de gravar com a chave antiga nunca deixa versões da chave antiga', async () => {
  const { s, done } = fresh();
  const antiga = (await cifra.encrypt('x', 'correta bateria cavalo agrafo', { path: 'x' })).key;
  const nova = (await cifra.encrypt('x', 'outra frase-passe bem comprida', { path: 'x' })).key;
  for (let i = 0; i < 100; i++) {
    const n = 'F' + i;
    await s.create(n, 'texto');
    await s.write(n, await cifra.encryptWith(antiga, 'v1', { path: n, counter: 1 }), { cifra: 'cifrar' });
    const [velho, novo] = [await cifra.encryptWith(antiga, 'v2 com a chave antiga', { path: n, counter: 2 }), await cifra.encryptWith(nova, 'v2', { path: n, counter: 3 })];
    const pedidos = [
      () => s.write(n, velho).catch((e) => { assert.equal(e.status, 409); }),
      () => s.write(n, novo, { cifra: 'frase' })
    ];
    await Promise.all((i % 2 ? pedidos.reverse() : pedidos).map((f) => f()));
    const fim = await s.read(n);
    assert.equal(await cifra.decryptWith(nova, fim.content, { path: n }), 'v2', `ronda ${i}`);
    assert.deepEqual(await s.versions(n), [], `ronda ${i}: ficou uma versão cifrada com a frase-passe antiga`);
  }
  done();
});

test('notas cifradas a mudar de sítio: se falhar a meio, desfaz tudo; um diário de um processo que morreu desfaz-se ao arrancar', async () => {
  const C = require('../../public/js/cifra.js');
  const FRASE = 'correta bateria cavalo agrafo';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-store-'));
  const falhar = { at: -1 };
  const s = createStore(dir, { faults: { place: async (i) => { if (i === falhar.at) throw Object.assign(new Error('disco cheio (simulado)'), { code: 'ENOSPC' }); } } });
  const disco = (p) => path.join(dir, ...p.split('/')) + '.md';
  const ler = (p) => fs.readFileSync(disco(p), 'utf8');
  const temporarios = () => fs.readdirSync(dir).filter((n) => n.startsWith('.cifra-'));
  const nota = async (p, texto) => {
    await s.create(p, 'rascunho');
    const { file, key } = await C.encrypt(texto, FRASE, { path: p, counter: 1 });
    await s.write(p, file, { baseUpdated: (await s.read(p)).updated, cifra: 'cifrar' });
    return key;
  };
  // o que a app mandaria: cada nota cifrada de novo para o caminho novo
  const cifradas = async (pares, chaves) => {
    const out = {};
    for (const [de, para] of pares) {
      const atual = ler(de);
      const texto = await C.decryptWith(chaves[de], atual, { path: de });
      out[para] = { content: await C.encryptWith(chaves[de], texto, { path: para, counter: C.info(atual).counter + 1 }), baseUpdated: fs.statSync(disco(de)).mtimeMs };
    }
    return out;
  };
  const chaves = { 'P/Um': await nota('P/Um', 'um'), 'P/Dois': await nota('P/Dois', 'dois') };
  await s.create('P/Normal', 'normal');
  const antes = { um: ler('P/Um'), dois: ler('P/Dois') };

  // pasta: o segundo ficheiro falha ao entrar no lugar; tudo volta como estava (o primeiro já tinha entrado)
  falhar.at = 1;
  const pedido = await cifradas([['P/Um', 'Q/Um'], ['P/Dois', 'Q/Dois']], chaves);
  await assert.rejects(s.renameFolder('P', 'Q', { cifradas: pedido }), /disco cheio/);
  assert.equal(ler('P/Um'), antes.um);
  assert.equal(ler('P/Dois'), antes.dois);
  assert.equal(ler('P/Normal'), 'normal');
  assert.equal(fs.existsSync(path.join(dir, 'Q')), false);
  assert.deepEqual(temporarios(), []);
  assert.equal(await C.decryptWith(chaves['P/Um'], ler('P/Um'), { path: 'P/Um' }), 'um');
  // uma nota: falha logo no primeiro
  falhar.at = 0;
  await assert.rejects(s.rename('P/Um', 'P/Um novo', { cifradas: await cifradas([['P/Um', 'P/Um novo']], chaves) }), /disco cheio/);
  assert.equal(ler('P/Um'), antes.um);
  assert.equal(fs.existsSync(disco('P/Um novo')), false);
  assert.deepEqual(temporarios(), []);
  // restaurar do lixo noutro sítio: o item volta para o lixo
  await s.remove('P/Dois');
  await s.create('P/Dois', 'outra no mesmo sítio');
  const lixo = (await s.trashList()).find((x) => x.path === 'P/Dois');
  const noLixo = path.join(dir, '.lixo', lixo.trash);
  const cifraLixo = fs.readFileSync(noLixo, 'utf8');
  const texto = await C.decryptWith(chaves['P/Dois'], cifraLixo, { path: 'P/Dois' });
  const r = { 'P/Dois (restaurado)': { content: await C.encryptWith(chaves['P/Dois'], texto, { path: 'P/Dois (restaurado)', counter: 2 }), baseUpdated: fs.statSync(noLixo).mtimeMs } };
  await assert.rejects(s.restore(lixo.trash, 'P/Dois (restaurado)', 'doc', { cifradas: r }), /disco cheio/);
  assert.equal(fs.readFileSync(noLixo, 'utf8'), cifraLixo);
  assert.equal(fs.existsSync(disco('P/Dois (restaurado)')), false);
  assert.deepEqual(temporarios(), []);
  // sem falhas, corre até ao fim e não deixa nada para trás
  falhar.at = -1;
  await s.renameFolder('P', 'Q', { cifradas: await cifradas([['P/Um', 'Q/Um']], chaves) });
  assert.equal(await C.decryptWith(chaves['P/Um'], ler('Q/Um'), { path: 'Q/Um' }), 'um');
  assert.deepEqual(temporarios(), []);

  // o processo morreu a meio: a pasta já se moveu e um ficheiro já entrou no lugar; o diário ficou
  const chaveTres = await nota('R/Tres', 'tres');
  const velho = ler('R/Tres');
  fs.mkdirSync(path.join(dir, 'S'));
  fs.renameSync(path.join(dir, 'R'), path.join(dir, 'S', 'R'));
  const novo = await C.encryptWith(chaveTres, 'tres', { path: 'S/R/Tres', counter: 2 });
  const id = 'a'.repeat(16);
  const plano = { src: path.join(dir, 'R'), dst: path.join(dir, 'S', 'R'), files: [{ tmp: path.join(dir, `.cifra-${id}.tmp`), bak: path.join(dir, `.cifra-${id}.bak`), file: disco('S/R/Tres') }] };
  fs.renameSync(disco('S/R/Tres'), plano.files[0].bak);
  fs.writeFileSync(disco('S/R/Tres'), novo);
  fs.writeFileSync(path.join(dir, '.cifra-diario-' + id + '.json'), JSON.stringify(plano));
  fs.writeFileSync(path.join(dir, '.cifra-' + 'b'.repeat(16) + '.tmp'), 'órfão de outra vez');
  const rec = await createStore(dir).recover();
  assert.deepEqual(rec, { desfeito: 1, apagados: 1, orfaos: [], ignorados: [], unioes: 0 });
  assert.equal(ler('R/Tres'), velho);
  assert.equal(fs.existsSync(path.join(dir, 'S', 'R')), false);
  assert.deepEqual(temporarios(), []);
  // e sem nada pendente, não faz nada
  assert.deepEqual(await createStore(dir).recover(), { desfeito: 0, apagados: 0, orfaos: [], ignorados: [], unioes: 0 });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('notas cifradas a mudar de sítio passam por real(): ligações simbólicas não são seguidas (nota, pasta, lixo, temporários e diário)', async (t) => {
  const C = require('../../public/js/cifra.js');
  const FRASE = 'correta bateria cavalo agrafo';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-store-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'data');
  fs.mkdirSync(dir);
  const s = createStore(dir);
  const ligar = (alvo, link, tipo) => {
    try { fs.symlinkSync(alvo, link, tipo); return true; } catch (e) { t.skip('sem permissão para criar ligações simbólicas aqui: ' + e.code); return false; }
  };
  // um ficheiro cifrado fora dos dados, ligado como se fosse uma nota: mudar-lhe o nome não o lê (nem o põe num 409)
  const { file: cifradoFora } = await C.encrypt('SEGREDO FORA', FRASE, { path: 'Atalho', counter: 1 });
  const fora = path.join(root, 'fora.md');
  fs.writeFileSync(fora, cifradoFora);
  if (!ligar(fora, path.join(dir, 'Atalho.md'), 'file')) return;
  await assert.rejects(s.rename('Atalho', 'Outro'), (e) => e.status === 400 && !JSON.stringify(e.data || {}).includes(cifradoFora.slice(-40)));
  assert.equal(fs.readFileSync(fora, 'utf8'), cifradoFora);
  assert.equal(fs.existsSync(path.join(dir, 'Outro.md')), false);
  // o mesmo no lixo: restaurar uma ligação que lá esteja
  fs.mkdirSync(path.join(dir, '.lixo'));
  if (!ligar(fora, path.join(dir, '.lixo', 'Atalho 2026-12-08 10-00-00.md'), 'file')) return;
  const noLixo = (await s.trashList()).find((x) => x.trash.startsWith('Atalho'));
  assert.ok(noLixo, 'a ligação aparece no lixo');
  await assert.rejects(s.restore(noLixo.trash, 'Atalho restaurado', 'doc'), (e) => e.status === 400);
  assert.equal(fs.existsSync(path.join(dir, 'Atalho restaurado.md')), false);

  // uma nota cifrada a sério, a mudar para uma pasta ligada para fora dos dados: recusado, nada escrito fora
  await s.create('P/Nota', 'rascunho');
  const { file, key } = await C.encrypt('dentro', FRASE, { path: 'P/Nota', counter: 1 });
  await s.write('P/Nota', file, { baseUpdated: (await s.read('P/Nota')).updated, cifra: 'cifrar' });
  const pastaFora = path.join(root, 'pasta-fora');
  fs.mkdirSync(pastaFora);
  if (!ligar(pastaFora, path.join(dir, 'Ligada'), 'junction')) return;
  const novo = { 'Ligada/Nota': { content: await C.encryptWith(key, 'dentro', { path: 'Ligada/Nota', counter: 2 }), baseUpdated: fs.statSync(path.join(dir, 'P', 'Nota.md')).mtimeMs } };
  await assert.rejects(s.rename('P/Nota', 'Ligada/Nota', { cifradas: novo }), (e) => e.status === 400);
  assert.deepEqual(fs.readdirSync(pastaFora), []);
  assert.equal(fs.readFileSync(path.join(dir, 'P', 'Nota.md'), 'utf8'), file);

  // um temporário .cifra-*.tmp que já exista como ligação para fora: nunca se escreve através dele
  // (os nomes são aleatórios; aqui prova-se que um diário ligado para fora não é lido nem desfeito)
  const planoFora = path.join(root, 'diario-fora.json');
  const id = 'c'.repeat(16);
  fs.writeFileSync(planoFora, JSON.stringify({ src: path.join(dir, 'P'), dst: path.join(dir, 'Z'), files: [{ tmp: path.join(dir, `.cifra-${id}.tmp`), bak: path.join(dir, `.cifra-${id}.bak`), file: path.join(dir, 'P', 'Nota.md') }] }));
  if (!ligar(planoFora, path.join(dir, `.cifra-diario-${id}.json`), 'file')) return;
  assert.deepEqual(await createStore(dir).recover(), { desfeito: 0, apagados: 0, orfaos: [], ignorados: [], unioes: 0 });
  assert.equal(fs.existsSync(planoFora), true, 'o ficheiro fora dos dados não é apagado');
  assert.equal(fs.existsSync(path.join(dir, `.cifra-diario-${id}.json`)), false, 'a ligação é tirada');
  // um diário a sério cujos caminhos passam por uma pasta ligada para fora: não é desfeito (nada se move para fora)
  fs.writeFileSync(path.join(pastaFora, 'Nota.md'), 'de fora');
  fs.writeFileSync(path.join(dir, `.cifra-${id}.bak`), 'bak');
  fs.writeFileSync(path.join(dir, `.cifra-diario-${id}.json`), JSON.stringify({ src: path.join(dir, 'Q'), dst: path.join(dir, 'Ligada'), files: [{ tmp: path.join(dir, `.cifra-${id}.tmp`), bak: path.join(dir, `.cifra-${id}.bak`), file: path.join(dir, 'Ligada', 'Nota.md') }] }));
  // (o diário que não se validou fica, e o .bak que ele refere também: nada é apagado)
  assert.deepEqual(await createStore(dir).recover(), { desfeito: 0, apagados: 0, orfaos: [], ignorados: [`.cifra-diario-${id}.json`], unioes: 0 });
  assert.equal(fs.readFileSync(path.join(dir, `.cifra-${id}.bak`), 'utf8'), 'bak');
  assert.equal(fs.readFileSync(path.join(pastaFora, 'Nota.md'), 'utf8'), 'de fora');
  assert.equal(fs.existsSync(path.join(dir, 'Q')), false);
});

test('notas cifradas a mudar de sítio, com o processo a morrer: um diário por operação (duas ao mesmo tempo não se apagam), o diário sai antes das cópias, e uma cópia .bak sem diário nunca é apagada', async (t) => {
  const C = require('../../public/js/cifra.js');
  const FRASE = 'correta bateria cavalo agrafo';
  const novaPasta = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-store-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
  const disco = (dir, p) => path.join(dir, ...p.split('/')) + '.md';
  const cifra = (dir) => fs.readdirSync(dir).filter((n) => n.startsWith('.cifra')).sort();
  const nunca = () => new Promise(() => {});
  async function notas(dir, s, lista) {
    const keys = {};
    for (const [p, texto] of lista) {
      await s.create(p, 'rascunho');
      const { file, key } = await C.encrypt(texto, FRASE, { path: p, counter: 1 });
      await s.write(p, file, { baseUpdated: (await s.read(p)).updated, cifra: 'cifrar' });
      keys[p] = key;
    }
    return keys;
  }
  async function pedido(dir, keys, pares) {
    const out = {};
    for (const [de, para] of pares) {
      const atual = fs.readFileSync(disco(dir, de), 'utf8');
      const texto = await C.decryptWith(keys[de], atual, { path: de });
      out[para] = { content: await C.encryptWith(keys[de], texto, { path: para, counter: C.info(atual).counter + 1 }), baseUpdated: fs.statSync(disco(dir, de)).mtimeMs };
    }
    return out;
  }
  const abre = async (dir, key, p) => C.decryptWith(key, fs.readFileSync(disco(dir, p), 'utf8'), { path: p });

  // N2b (a prova J2): A → A2 para depois de se mover; B → B2 corre do princípio ao fim entretanto; o processo morre
  // com A a meio (o ficheiro movido já passou a .bak, o novo ainda não entrou). Antes, B apagava o diário de A e o
  // arranque apagava o .bak: a nota perdia-se.
  {
    const dir = novaPasta();
    let parar = true;
    let parado;
    const emPausa = new Promise((r) => { parado = r; });
    const s = createStore(dir, { faults: { place: async () => { if (parar) { parar = false; parado(); await nunca(); } } } });
    const keys = await notas(dir, s, [['A', 'texto de A'], ['B', 'texto de B']]);
    const pa = await pedido(dir, keys, [['A', 'A2']]);
    const pb = await pedido(dir, keys, [['B', 'B2']]);
    s.rename('A', 'A2', { cifradas: pa, updateLinks: false }).catch(() => {});
    await emPausa;
    const diarioA = cifra(dir).filter((n) => n.startsWith('.cifra-diario-'));
    assert.equal(diarioA.length, 1);
    await s.rename('B', 'B2', { cifradas: pb, updateLinks: false });
    assert.equal(await abre(dir, keys.B, 'B2'), 'texto de B');
    assert.deepEqual(cifra(dir).filter((n) => n.startsWith('.cifra-diario-')), diarioA, 'B só apagou o seu diário');
    // o processo morre no passo seguinte de A
    const planoA = JSON.parse(fs.readFileSync(path.join(dir, diarioA[0]), 'utf8'));
    fs.renameSync(disco(dir, 'A2'), planoA.files[0].bak);
    const rec = await createStore(dir).recover();
    assert.deepEqual(rec, { desfeito: 1, apagados: 0, orfaos: [], ignorados: [], unioes: 0 });
    assert.equal(await abre(dir, keys.A, 'A'), 'texto de A', 'a nota A voltou, inteira, ao sítio de antes');
    assert.equal(fs.existsSync(disco(dir, 'A2')), false);
    assert.equal(await abre(dir, keys.B, 'B2'), 'texto de B');
    assert.deepEqual(cifra(dir), []);
  }

  // N2a (a prova J1): o processo morre enquanto apaga as cópias .bak. O diário já saiu (o movimento conta como feito),
  // por isso o arranque não desfaz só parte: as notas ficam todas no sítio novo, e a cópia que sobrou fica onde está.
  {
    const dir = novaPasta();
    let baks = 0;
    const s = createStore(dir, { faults: { dropBak: async () => { if (++baks === 2) await nunca(); } } });
    const keys = await notas(dir, s, [['P/Um', 'um'], ['P/Dois', 'dois']]);
    s.renameFolder('P', 'Q', { cifradas: await pedido(dir, keys, [['P/Um', 'Q/Um'], ['P/Dois', 'Q/Dois']]) }).catch(() => {});
    for (let i = 0; i < 200 && baks < 2; i++) await pausa(10);
    assert.equal(baks, 2);
    const sobra = cifra(dir);
    assert.equal(sobra.length, 1, 'ao morrer: só uma cópia .bak, já sem diário');
    assert.match(sobra[0], /^\.cifra-[0-9a-f]{16}\.bak$/);
    const copia = fs.readFileSync(path.join(dir, sobra[0]), 'utf8');
    const rec = await createStore(dir).recover();
    assert.deepEqual(rec, { desfeito: 0, apagados: 0, orfaos: sobra, ignorados: [], unioes: 0 });
    assert.equal(await abre(dir, keys['P/Um'], 'Q/Um'), 'um');
    assert.equal(await abre(dir, keys['P/Dois'], 'Q/Dois'), 'dois');
    assert.equal(fs.existsSync(path.join(dir, 'P')), false);
    // a cópia sem diário nunca é apagada, nem no arranque seguinte
    assert.equal(fs.readFileSync(path.join(dir, sobra[0]), 'utf8'), copia);
    assert.deepEqual((await createStore(dir).recover()).orfaos, sobra);
    assert.equal(fs.readFileSync(path.join(dir, sobra[0]), 'utf8'), copia);
  }

  // um diário cortado a meio (o processo morreu ao escrevê-lo: nada se tinha movido) sai, com os seus .tmp
  {
    const dir = novaPasta();
    const s = createStore(dir);
    await notas(dir, s, [['N', 'n']]);
    fs.writeFileSync(path.join(dir, '.cifra-diario-' + 'd'.repeat(16) + '.json'), '{"src":"');
    fs.writeFileSync(path.join(dir, '.cifra-' + 'e'.repeat(16) + '.tmp'), 'novo');
    assert.deepEqual(await createStore(dir).recover(), { desfeito: 0, apagados: 1, orfaos: [], ignorados: [], unioes: 0 });
    assert.deepEqual(cifra(dir), []);
  }
});

test('recover(): só olha para ficheiros comuns com os nomes exatos (uma pasta «Xcifra-…_tmp», ou uma pasta com o nome de um temporário, não o fazem falhar)', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = createStore(dir);
  // a prova: uma nota numa pasta da raiz que só bate com os temporários se o «.» valer qualquer carácter
  await s.create('Xcifra-0123456789abcdef_tmp/Receita', 'olá');
  await s.create('Xcifra-diario-0123456789abcdef_json/Outra', 'olá');
  for (const n of ['.cifra-0123456789abcdef.tmp', '.cifra-0123456789abcdef.bak', '.cifra-diario-0123456789abcdef.json']) {
    fs.mkdirSync(path.join(dir, n));
    fs.writeFileSync(path.join(dir, n, 'dentro.txt'), 'x');
  }
  assert.deepEqual(await createStore(dir).recover(), { desfeito: 0, apagados: 0, orfaos: [], ignorados: [], unioes: 0 });
  assert.equal((await s.read('Xcifra-0123456789abcdef_tmp/Receita')).content, 'olá');
  assert.equal((await s.read('Xcifra-diario-0123456789abcdef_json/Outra')).content, 'olá');
  for (const n of ['.cifra-0123456789abcdef.tmp', '.cifra-0123456789abcdef.bak', '.cifra-diario-0123456789abcdef.json']) {
    assert.equal(fs.readFileSync(path.join(dir, n, 'dentro.txt'), 'utf8'), 'x');
  }
});

// O diário de uma união de espaços (lib/store.js, finishMerge e recover): acabar duas vezes dá o mesmo resultado, mesmo
// com destinos que eram a origem de outro movimento; sem nada movido, ou cortado a meio, sai sem mudar nada; a meio de
// outra forma (umas notas movidas e outras não), fica e é avisado.
test('unir espaços: o diário da união — acabar outra vez dá o mesmo; sem nada movido sai; a meio de outra forma fica', async (t) => {
  const nunca = () => new Promise(() => {});
  const novaPasta = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-uniao-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
  const diarios = (dir) => fs.readdirSync(dir).filter((n) => /^\.espaco-uniao-[0-9a-f]{16}\.json$/.test(n));
  const estado = async (dir) => {
    const s = createStore(dir);
    const { docs, espacos: live } = await s.list();
    const out = { espacos: live, favs: docs.filter((d) => d.fav).map((d) => d.path).sort(), notas: {}, versoes: {} };
    for (const d of docs) {
      out.notas[d.path] = (await s.read(d.path)).content;
      out.versoes[d.path] = await Promise.all((await s.versions(d.path)).map(async (v) => (await s.version(d.path, v.id)).content));
    }
    return out;
  };
  async function prepara(dir) {
    const s = createStore(dir);
    // "Tt/Tt/X" → "Tt/X" só depois de "Tt/X" → "X" (unir na raiz do principal)
    for (const [p, a, b] of [['Tt/Tt/X', 'dentro', 'dentro 2'], ['Tt/X', 'fora', 'fora 2']]) {
      await s.create(p, a);
      await s.write(p, b);
      await s.setFavorite(p, true);
    }
    await s.createShare('Tt/Tt/X', 7);
    await s.setSpace('Tt', true);
    return (await s.spacesSummary()).find((i) => i.pasta === 'Tt').id;
  }

  // o processo "morre" logo depois de mover as notas: o diário fica
  const dir = novaPasta();
  const id = await prepara(dir);
  let parado;
  const emPausa = new Promise((r) => { parado = r; });
  const s = createStore(dir, { faults: { mergeMoved: async () => { parado(); await nunca(); } } });
  const prev = await s.mergeSpaces({ de: id, para: 'principal', modo: 'raiz' });
  assert.deepEqual(prev.movimentos, [['Tt/Tt/X', 'Tt/X'], ['Tt/X', 'X']]);
  s.mergeSpaces({ de: id, para: 'principal', modo: 'raiz', aplicar: true, mapa: prev.movimentos }).catch(() => {});
  await emPausa;
  const [nome] = diarios(dir);
  const diario = fs.readFileSync(path.join(dir, nome), 'utf8');
  assert.deepEqual((await estado(dir)).favs, ['Tt/X'], 'ao morrer, os favoritos ainda são os de antes');

  const rec = await createStore(dir).recover();
  assert.deepEqual(rec, { desfeito: 0, apagados: 0, orfaos: [], ignorados: [], unioes: 1 });
  const depois = await estado(dir);
  assert.deepEqual(depois, {
    espacos: [], favs: ['Tt/X', 'X'],
    notas: { 'Tt/X': 'dentro 2', X: 'fora 2' },
    versoes: { 'Tt/X': ['dentro'], X: ['fora'] }
  });
  assert.deepEqual((await createStore(dir).allShares()).map((x) => x.path), ['Tt/X']);
  assert.deepEqual(diarios(dir), []);
  // o processo morreu já com tudo (ou parte) feito, e o diário ainda lá estava: acabar outra vez não muda nada
  fs.writeFileSync(path.join(dir, nome), diario);
  assert.equal((await createStore(dir).recover()).unioes, 1);
  assert.deepEqual(await estado(dir), depois);
  assert.deepEqual((await createStore(dir).allShares()).map((x) => x.path), ['Tt/X']);

  // sem nada movido (o movimento foi desfeito, ou nem começou): o diário sai, e fica tudo como estava
  const dir2 = novaPasta();
  await prepara(dir2);
  const antes = await estado(dir2);
  fs.writeFileSync(path.join(dir2, nome), diario);
  assert.deepEqual(await createStore(dir2).recover(), { desfeito: 0, apagados: 0, orfaos: [], ignorados: [], unioes: 0 });
  assert.deepEqual(await estado(dir2), antes);
  assert.deepEqual(diarios(dir2), []);
  // cortado a meio (o processo morreu ao escrevê-lo): sai
  fs.writeFileSync(path.join(dir2, nome), diario.slice(0, 40));
  assert.equal((await createStore(dir2).recover()).unioes, 0);
  assert.deepEqual(diarios(dir2), []);
  // a meio de outra forma (só uma das notas mudou de sítio): fica, e o servidor avisa
  fs.renameSync(path.join(dir2, 'Tt', 'X.md'), path.join(dir2, 'X.md'));
  fs.writeFileSync(path.join(dir2, nome), diario);
  assert.deepEqual(await createStore(dir2).recover(), { desfeito: 0, apagados: 0, orfaos: [], ignorados: [nome], unioes: 0 });
  assert.deepEqual(diarios(dir2), [nome]);
});
