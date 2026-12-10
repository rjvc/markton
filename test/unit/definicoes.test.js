'use strict';
// O registo das Definições (secções, opções e sinónimos) e a pesquisa que procura nele.
const test = require('node:test');
const assert = require('node:assert/strict');
const DEF = require('../../public/js/definicoes.js');
// Os testes antigos são do registo em português; os do fim, do inglês (a língua por omissão no servidor)
const D = DEF.paraLingua('pt-PT');
const EN = DEF.paraLingua('en');

const ids = (q, lista) => D.procurar(q, lista).map((o) => o.id);

test('registo: ids únicos, e cada opção com nome, descrição e palavras-chave', () => {
  const seccoes = D.SECCOES.map((s) => s.id);
  assert.equal(new Set(seccoes).size, seccoes.length, 'secções repetidas');
  const todas = D.opcoes();
  assert.equal(new Set(todas.map((o) => o.id)).size, todas.length, 'opções repetidas');
  assert.equal(todas.length, D.SECCOES.reduce((n, s) => n + s.opcoes.length, 0));
  for (const s of D.SECCOES) {
    assert.ok(s.label && s.icon, `secção ${s.id} sem nome ou ícone`);
    assert.ok(s.opcoes.length, `secção ${s.id} sem opções: não se encontrava na pesquisa`);
  }
  for (const o of todas) {
    assert.match(o.id, /^[a-z0-9-]+$/, `id ${o.id}`);
    assert.ok(o.label.trim(), `${o.id} sem nome`);
    assert.ok(o.desc.trim(), `${o.id} sem descrição`);
    assert.ok(Array.isArray(o.chaves) && o.chaves.length, `${o.id} sem palavras-chave`);
    if (o.quando) assert.ok(D.QUANDO.includes(o.quando), `${o.id}: condição desconhecida "${o.quando}"`);
    if (o.recurso) {
      const r = D.opcao(o.recurso);
      assert.ok(r, `${o.id}: o recurso "${o.recurso}" não existe`);
      assert.equal(r.seccao.id, o.seccao.id, `${o.id}: o recurso tem de ser da mesma secção`);
      assert.ok(!r.recurso, `${o.id}: o recurso não pode ter recurso`);
    }
  }
  assert.equal(D.opcao('tema').seccao.label, 'Aparência');
  assert.equal(D.opcao('nao-existe'), null);
});

test('pesquisa: pelo nome, pela descrição e pela secção', () => {
  assert.equal(ids('tema')[0], 'tema');
  assert.equal(ids('largura do texto')[0], 'largura');
  // todas as palavras têm de aparecer, em qualquer ordem
  assert.equal(ids('recuperação códigos')[0], 'recuperacao');
  assert.deepEqual(ids('tema xyzzy'), []);
  // pela descrição
  assert.ok(ids('repositório privado').includes('backup-git'));
  // pelo nome da secção vêm as opções dela
  assert.deepEqual(ids('aparência'), ['tema', 'cor', 'letra', 'largura', 'lingua']);
  // o nome vale mais do que a descrição: «Tema» antes da cor, que só fala em "escuro" na descrição
  assert.deepEqual(ids('escuro').slice(0, 2), ['tema', 'cor']);
});

test('pesquisa: sinónimos', () => {
  assert.equal(ids('escuro')[0], 'tema');
  assert.equal(ids('password')[0], 'password');
  assert.equal(ids('palavra-passe')[0], 'password');
  assert.equal(ids('2FA')[0], 'dois-passos');
  assert.equal(ids('autenticador')[0], 'dois-passos');
  assert.equal(ids('git')[0], 'backup-git');
  assert.equal(ids('logout')[0], 'sair');
  assert.equal(ids('reciclagem')[0], 'lixo');
  assert.equal(ids('sidebar')[0], 'lista');
  assert.equal(ids('barra de formatação')[0], 'barra-formatacao');
  assert.equal(ids('toolbar')[0], 'barra-formatacao');
  assert.equal(ids('slash')[0], 'menu-inserir');
  // a barra fixa é só do computador com rato: num ecrã de toque a opção não existe
  assert.equal(D.opcao('barra-formatacao').quando, 'rato');
});

test('pesquisa: sem distinguir acentos nem maiúsculas', () => {
  assert.equal(ids('CODIGOS DE RECUPERACAO')[0], 'recuperacao');
  assert.equal(ids('códigos de recuperação')[0], 'recuperacao');
  assert.deepEqual(ids('APARENCIA'), ids('aparência'));
  assert.equal(ids('Ligacoes Publicas')[0], 'partilhas');
  assert.equal(D.dobrar('Açúcar À Mão'), 'acucar a mao');
});

test('pesquisa: início de palavra; a meio de uma palavra só no nome', () => {
  // "git" não apanha "dígitos" numa descrição: só o backup para o GitHub e repor do repositório
  assert.deepEqual(ids('git'), ['backup-git', 'restaurar-git']);
  // a meio do nome ainda encontra (pass·word)
  assert.ok(ids('word').includes('password'));
  assert.deepEqual(ids('xyzzy'), []);
  assert.deepEqual(ids(''), []);
  assert.deepEqual(ids('   '), []);
});

test('pesquisa: só nas opções que lhe derem', () => {
  const semTema = D.opcoes().filter((o) => o.id !== 'tema');
  assert.ok(!ids('escuro', semTema).includes('tema'));
  assert.equal(D.pontuar('escuro', D.opcao('tema')) > 0, true);
  assert.equal(D.pontuar('escuro', D.opcao('lixo')), 0);
});

test('registo em inglês: os mesmos ids, textos em inglês e a pesquisa nas duas línguas', () => {
  assert.equal(DEF.lingua, 'en', 'no node a língua por omissão é o inglês');
  assert.deepEqual(EN.opcoes().map((o) => o.id), D.opcoes().map((o) => o.id));
  assert.equal(EN.opcao('tema').label, 'Theme');
  assert.equal(EN.opcao('tema').seccao.label, 'Appearance');
  assert.equal(EN.opcao('imagens').linha, 'Load');
  assert.equal(EN.opcao('lingua').label, 'Language');
  assert.equal(D.opcao('lingua').label, 'Língua');
  for (const o of EN.opcoes()) {
    assert.ok(o.label.trim() && o.desc.trim() && o.chaves.length, o.id);
    assert.notEqual(o.label, 'def.' + o.id + '.label', o.id + ': falta a tradução');
  }
  const idsEn = (q) => EN.procurar(q).map((o) => o.id);
  assert.equal(idsEn('dark')[0], 'tema');
  assert.equal(idsEn('recovery codes')[0], 'recuperacao');
  assert.equal(idsEn('trash')[0], 'lixo');
  assert.equal(idsEn('language')[0], 'lingua');
  // quem procura na outra língua também encontra
  assert.equal(idsEn('escuro')[0], 'tema');
  assert.equal(idsEn('idioma')[0], 'lingua');
  assert.equal(ids('language')[0], 'lingua');
  assert.equal(ids('trash')[0], 'lixo');
  assert.deepEqual(idsEn('git'), ['backup-git', 'restaurar-git']);
});
