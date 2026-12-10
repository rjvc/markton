'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMatcher, replaceIn, previews, countIn } = require('../../lib/substituir');

const run = (text, opts, rep) => replaceIn(text, buildMatcher(opts), rep, Boolean(opts.regex));

test('substituir texto: sem distinguir maiúsculas por omissão, com $ literal', () => {
  assert.deepEqual(run('Olá mundo, olá MUNDO', { find: 'mundo' }, 'planeta'), { text: 'Olá planeta, olá planeta', count: 2 });
  assert.deepEqual(run('Olá mundo, olá MUNDO', { find: 'mundo', caseSensitive: true }, 'x'), { text: 'Olá x, olá MUNDO', count: 1 });
  assert.equal(run('custa 5 euros', { find: '5 euros' }, '$1 e $&').text, 'custa $1 e $&');
  assert.equal(run('a.b axb', { find: 'a.b' }, 'Z').text, 'Z axb', 'o ponto é literal');
});

test('substituir: palavra inteira (com acentos) e expressão regular com grupos', () => {
  assert.equal(run('ação acção ação-x reação', { find: 'ação', wholeWord: true }, 'X').text, 'X acção X-x reação');
  assert.equal(run('2026-12-07 e 2025-01-31', { find: '(\\d{4})-(\\d\\d)-(\\d\\d)', regex: true }, '$3/$2/$1').text, '07/12/2026 e 31/01/2025');
});

test('substituir: erros claros para expressões inválidas ou vazias', () => {
  assert.throws(() => buildMatcher({ find: '' }), (e) => e.chave === 'erro.substituir.vazio');
  assert.throws(() => buildMatcher({ find: '(', regex: true }), (e) => e.status === 400 && e.chave === 'erro.substituir.regex' && Boolean(e.params.motivo));
  assert.throws(() => buildMatcher({ find: 'a*', regex: true }), (e) => e.chave === 'erro.substituir.vazia');
});

test('pré-visualização: linha, contexto e o texto novo', () => {
  const text = 'primeira linha\nhoje 2026-12-07 foi bom\nfim';
  const re = buildMatcher({ find: '(\\d{4})-(\\d\\d)-(\\d\\d)', regex: true });
  assert.deepEqual(previews(text, re, '$3/$2/$1', true), [{ line: 2, before: 'hoje ', match: '2026-12-07', to: '07/12/2026', after: ' foi bom' }]);
  assert.equal(countIn('a A a', buildMatcher({ find: 'a' })), 3);
});

test('expressões regulares num fio à parte: resultado igual, prazo, fila e erros', async () => {
  const { compute, runInWorker } = require('../../lib/substituir');
  const docs = [{ path: 'A', content: 'um dois dois' }, { path: 'B', content: 'nada' }, { path: 'C', content: 'dois' }];
  const opts = { find: 'do(is)', replace: 'tr$1', regex: true };
  // o fio devolve o mesmo que o cálculo direto
  assert.deepEqual(await runInWorker({ opts, docs, apply: true }), compute(opts, docs, true));
  assert.deepEqual(await runInWorker({ opts, docs, apply: false }), compute(opts, docs, false));
  assert.deepEqual(compute(opts, docs, true), [{ path: 'A', count: 2, text: 'um tris tris' }, { path: 'C', count: 1, text: 'tris' }]);

  // expressão catastrófica: terminada no prazo, com erro 400, e o fio principal nunca fica preso
  const slow = { opts: { find: '(a+)+$', replace: 'X', regex: true }, docs: [{ path: 'A', content: 'a'.repeat(40) + '!' }], apply: true };
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 20);
  const t0 = Date.now();
  await assert.rejects(runInWorker(slow, { ms: 400 }), (e) => e.status === 400 && e.chave === 'erro.substituir.lenta');
  clearInterval(timer);
  assert.ok(Date.now() - t0 < 3000, 'terminada perto do prazo');
  assert.ok(ticks >= 8, `o fio principal continuou a trabalhar (${ticks} voltas)`);

  // uma de cada vez: as seguintes esperam pela sua vez e a partir de um limite são recusadas (429)
  const many = Array.from({ length: 7 }, () => runInWorker(slow, { ms: 150 }).catch((e) => e.status));
  assert.deepEqual((await Promise.all(many)).sort(), [400, 400, 400, 400, 400, 429, 429]);
  // depois disso volta a aceitar trabalho
  assert.equal((await runInWorker({ opts, docs, apply: false })).length, 2);

  // um resultado enorme dá erro 400 (não deita o servidor abaixo), com expressão regular ou texto simples
  const big = (regex) => ({ find: 'a', replace: 'b'.repeat(5000), regex });
  const huge = [{ path: 'Grande', content: 'a'.repeat(200000) }];
  await assert.rejects(runInWorker({ opts: big(true), docs: huge, apply: true }, { ms: 20000, memoryMb: 16 }), (e) => e.status === 400 && e.chave === 'erro.substituir.memoria');
  await assert.rejects(runInWorker({ opts: big(true), docs: huge, apply: true }, { ms: 20000 }), (e) => e.status === 400 && e.chave === 'erro.substituir.grande' && e.params.nota === 'Grande');
  assert.throws(() => compute(big(false), huge, true), (e) => e.status === 400 && e.chave === 'erro.substituir.grande');
  // dentro do limite continua a substituir
  assert.equal(compute({ find: 'a', replace: 'bb' }, [{ path: 'P', content: 'a'.repeat(1000) }], true)[0].text.length, 2000);
});
