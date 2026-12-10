'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const I18N = require('../../public/js/i18n.js');
const en = require('../../public/i18n/en.js');
const pt = require('../../public/i18n/pt-PT.js');
const { procurar, ficheirosDaInterface, portugues, stringsDe } = require('../helpers/textos-fixos');

const params = (v) => [...new Set((typeof v === 'string' ? [v] : Object.values(v)).flatMap((s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1])))].sort();

test('as duas línguas têm exatamente as mesmas chaves', () => {
  const soEn = Object.keys(en).filter((k) => !Object.hasOwn(pt, k));
  const soPt = Object.keys(pt).filter((k) => !Object.hasOwn(en, k));
  assert.deepEqual(soEn, [], 'chaves só em en.js (faltam em pt-PT.js)');
  assert.deepEqual(soPt, [], 'chaves só em pt-PT.js (faltam em en.js)');
});

test('cada texto tem os mesmos parâmetros nas duas línguas, e os plurais têm a forma other', () => {
  for (const k of Object.keys(en)) {
    for (const [nome, d] of [['en', en], ['pt-PT', pt]]) {
      const v = d[k];
      assert.ok(typeof v === 'string' || (v && typeof v === 'object' && typeof v.other === 'string'), `${nome} ${k}: texto ou { one, other }`);
      if (typeof v === 'object') {
        assert.deepEqual(Object.keys(v).filter((f) => !['zero', 'one', 'other'].includes(f)), [], `${nome} ${k}: só zero, one e other`);
        assert.ok(params(v).includes('n') || Object.values(v).every((s) => !/\{/.test(s)) || params(v).length, `${nome} ${k}`);
      }
      assert.ok(String(typeof v === 'string' ? v : v.other).trim(), `${nome} ${k}: vazio`);
    }
    assert.deepEqual(params(en[k]), params(pt[k]), `${k}: os parâmetros diferem entre en e pt-PT`);
  }
});

test('nenhum texto português fixo nos ficheiros da interface', () => {
  const achados = ficheirosDaInterface().flatMap(procurar);
  assert.deepEqual(achados.map((a) => `${a.ficheiro}:${a.linha} ${a.texto}`), []);
});

// As chaves que a interface usa, ficheiro a ficheiro (os mesmos do teste acima: public/*.html e *.js, public/js,
// server.js e lib): os data-i18n="…" e data-i18n-title="…" (e afins) do HTML, também os que o JavaScript escreve, e
// nos .js as strings com a forma de uma chave, com o prefixo de uma que existe ('configurar.passo', num t('…') ou num
// mapa como o dos títulos dos passos do assistente) ou dentro de um t('…') (um prefixo com um erro). Os comentários não
// contam. Fica de fora o que se monta em tempo de execução (t('def.seccao.' + id)): a parte fixa acaba em ponto.
const PREFIXOS = new Set(Object.keys(en).map((k) => k.split('.')[0]));
const FORMA_DE_CHAVE = /^[a-z][A-Za-z]*(?:\.[\w-]+)+$/;
const ATRIBUTO_I18N = /\sdata-i18n(?:-[a-z]+(?:-[a-z]+)*)?=(["'])([^"'$]+)\1/g;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function chavesUsadas(ficheiro) {
  const src = fs.readFileSync(ficheiro, 'utf8');
  const rel = path.relative(path.join(__dirname, '..', '..'), ficheiro).replace(/\\/g, '/');
  const out = [];
  if (ficheiro.endsWith('.html')) {
    for (const m of src.matchAll(ATRIBUTO_I18N)) out.push({ chave: m[2], onde: `${rel}:${src.slice(0, m.index).split('\n').length}` });
    return out;
  }
  const linhas = src.split('\n');
  for (const { linha, texto } of stringsDe(src)) {
    const onde = `${rel}:${linha}`;
    for (const m of texto.matchAll(ATRIBUTO_I18N)) out.push({ chave: m[2], onde });
    if (!FORMA_DE_CHAVE.test(texto)) continue;
    const emT = new RegExp('\\bt\\(\\s*([\'"`])' + escRe(texto) + '\\1').test(linhas[linha - 1] || '');
    if (PREFIXOS.has(texto.split('.')[0]) || emT) out.push({ chave: texto, onde });
  }
  return out;
}

test('cada chave que a interface usa existe em en.js e em pt-PT.js (o assistente e o resto da app)', () => {
  const usadas = ficheirosDaInterface().flatMap(chavesUsadas);
  const faltam = usadas.filter((u) => !Object.hasOwn(en, u.chave) || !Object.hasOwn(pt, u.chave))
    .map((u) => `${u.onde} ${u.chave}${Object.hasOwn(en, u.chave) ? ' (falta em pt-PT.js)' : Object.hasOwn(pt, u.chave) ? ' (falta em en.js)' : ''}`);
  assert.deepEqual(faltam, []);
  // o assistente: as do HTML (data-i18n), as do script (t('…') e o mapa dos títulos) e as do passo do backup que o
  // dono viu por traduzir; e a app: as das páginas e as do servidor
  const de = (f) => new Set(usadas.filter((u) => u.onde.startsWith(f + ':')).map((u) => u.chave));
  const html = de('public/configurar.html');
  for (const k of ['configurar.backupGuardar', 'app.restauroGit.url', 'app.restauroGit.token', 'app.backupGit.tokenNota', 'app.backupGit.testar', 'app.seguranca.codigo6']) assert.ok(html.has(k), k);
  const js = de('public/js/configurar.js');
  for (const k of ['configurar.passo', 'configurar.fimTitulo', 'app.backupGit.ligacaoOk', 'login.semLigacao']) assert.ok(js.has(k), k);
  assert.ok(de('public/index.html').size > 50 && de('public/app.js').size > 500 && de('server.js').size > 50 && de('lib/notas.js').size > 5);
});

test('o detetor das chaves usadas: data-i18n no HTML e no JavaScript, strings com a forma de chave, comentários fora', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markton-chaves-'));
  try {
    const html = path.join(dir, 'p.html');
    fs.writeFileSync(html, '<p data-i18n="configurar.naoExiste"></p>\n<input data-i18n-aria-label="app.outraQueFalta">');
    const js = path.join(dir, 'p.js');
    fs.writeFileSync(js, [
      "// t('lista.notas') num comentário não conta; nem data-i18n=\"x.y\"",
      "const a = t('configurar.passo'); const b = { x: 'app.semEla' }; const c = t('confgurar.erroNoPrefixo');",
      "el.innerHTML = `<b data-i18n=\"erro.tambem\"></b>`; const d = 'nao.e.chave'; const e = t('def.seccao.' + id);"
    ].join('\n'));
    assert.deepEqual(chavesUsadas(html).map((u) => u.chave), ['configurar.naoExiste', 'app.outraQueFalta']);
    assert.deepEqual(chavesUsadas(js).map((u) => u.chave), ['configurar.passo', 'app.semEla', 'confgurar.erroNoPrefixo', 'erro.tambem']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('o detetor de textos fixos encontra o português e deixa as chaves e o código', () => {
  assert.equal(portugues('Nota não encontrada'), true);
  assert.equal(portugues('Guardar a nota'), true);
  assert.equal(portugues('lista.vazia'), false);
  assert.equal(portugues('pedir'), false);
  assert.equal(portugues('Save the note'), false);
  const s = stringsDe("const a = 'x'; // 'Comentário'\n/* 'também não' */ const b = `Olá ${nome} à ${`dentro`}`; const r = /'não'/g; t('Fim');");
  assert.deepEqual(s.map((x) => x.texto), ['x', 'Olá ', ' à ', 'dentro', '', 'Fim']);
});

test('a língua vem do browser: pt-* dá pt-PT e o resto dá en', () => {
  assert.equal(I18N.escolher(['pt-BR', 'en']), 'pt-PT');
  assert.equal(I18N.escolher(['pt']), 'pt-PT');
  assert.equal(I18N.escolher(['en-GB', 'pt-PT']), 'en');
  assert.equal(I18N.escolher(['fr-FR', 'pt-PT']), 'en');
  assert.equal(I18N.escolher([]), 'en');
  assert.equal(I18N.escolher(['', 'x y', 'pt-PT']), 'pt-PT');
});

test('Accept-Language: a de maior q; o cookie das Definições ganha', () => {
  assert.equal(I18N.doAcceptLanguage('pt-PT,pt;q=0.9,en;q=0.8'), 'pt-PT');
  assert.equal(I18N.doAcceptLanguage('en-US,en;q=0.9,pt;q=0.8'), 'en');
  assert.equal(I18N.doAcceptLanguage('en;q=0.5, pt-BR'), 'pt-PT');
  assert.equal(I18N.doAcceptLanguage('de, pt;q=0.9'), 'en');
  assert.equal(I18N.doAcceptLanguage(''), 'en');
  assert.equal(I18N.doAcceptLanguage('*'), 'en');
  assert.equal(I18N.doPedido({ 'accept-language': 'pt-PT' }), 'pt-PT');
  assert.equal(I18N.doPedido({ 'accept-language': 'pt-PT', cookie: 'x=1; markton-lingua=en' }), 'en');
  assert.equal(I18N.doPedido({ 'accept-language': 'en', cookie: 'markton-lingua=pt-PT' }), 'pt-PT');
  assert.equal(I18N.doPedido({ 'accept-language': 'pt', cookie: 'markton-lingua=fr' }), 'pt-PT', 'um valor estranho no cookie conta como Automática');
  assert.equal(I18N.doPedido({}), 'en');
});

test('t: parâmetros, plurais com Intl.PluralRules e números formatados na língua', () => {
  assert.equal(I18N.t('chave.que.nao.existe'), 'chave.que.nao.existe');
  const k = Object.keys(en).find((c) => typeof en[c] === 'object' && /\{n\}/.test(en[c].other));
  if (k) {
    assert.match(I18N.criar('en').t(k, { n: 1 }), /\b1\b/);
    assert.match(I18N.criar('pt-PT').t(k, { n: 2 }), /\b2\b/);
  }
  // pt-PT: o 0 vai para o plural (em pt-BR seria singular)
  const pr = new Intl.PluralRules('pt-PT');
  assert.equal(pr.select(0), 'other', 'em pt-PT o 0 é plural');
  assert.equal(pr.select(1), 'one');
  assert.equal(I18N.criar('en').numero(1234.5), '1,234.5');
  assert.equal(I18N.criar('pt-PT').numero(1234.5), '1234,5');
  assert.equal(I18N.criar('pt-PT').numero(12345), '12 345');
});

test('datas e calendário em cada língua; o primeiro dia da semana', () => {
  const d = new Date(2026, 11, 9, 15, 4);
  assert.equal(I18N.criar('en').data(d, { day: 'numeric', month: 'long', year: 'numeric' }), 'December 9, 2026');
  assert.equal(I18N.criar('pt-PT').data(d, { day: 'numeric', month: 'long', year: 'numeric' }), '9 de dezembro de 2026');
  assert.equal(I18N.criar('en').diasDaSemana()[0], 'Sunday');
  assert.equal(I18N.criar('pt-PT').diasDaSemana()[1], 'segunda-feira');
  assert.equal(I18N.criar('pt-PT').meses()[2], 'março');
  assert.equal(I18N.criar('en').primeiroDia, 0);
  assert.equal(I18N.criar('pt-PT').primeiroDia, 1);
  assert.equal(I18N.criar('en').relativo(-1, 'day'), 'yesterday');
  assert.equal(I18N.criar('pt-PT').relativo(-1, 'day'), 'ontem');
});

test('localizar: o servidor traduz as páginas (lang, data-i18n e atributos), escapando o HTML', () => {
  const html = '<html lang="pt-PT" data-theme="light"><b data-i18n="comum.cancelar"></b><i data-i18n="comum.ok">fica</i><button data-i18n-title="comum.fechar" data-i18n-aria-label="comum.fechar"></button>';
  assert.equal(I18N.localizar(html, 'en'), '<html lang="en" data-theme="light"><b data-i18n="comum.cancelar">Cancel</b><i data-i18n="comum.ok">fica</i><button data-i18n-title="comum.fechar" title="Close" data-i18n-aria-label="comum.fechar" aria-label="Close"></button>');
  assert.match(I18N.localizar(html, 'pt-PT'), /lang="pt-PT".*>Cancelar<.*title="Fechar"/);
  assert.equal(I18N.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
});
