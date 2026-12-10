'use strict';
// O código de configuração do primeiro arranque (lib/configurar.js), com o relógio simulado
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSetup, gerarCodigo, normalizar, ALFABETO, TAMANHO } = require('../../lib/configurar');

// Um assistente com o relógio na mão do teste e os códigos que foram para os registos
function setupDeTeste(opts = {}) {
  let agora = 1_000_000;
  const registos = [];
  const s = createSetup({ now: () => agora, log: (codigo, motivo) => registos.push({ codigo, motivo }), ...opts });
  s.start();
  return { s, registos, codigo: () => registos.at(-1).codigo, avancar: (ms) => { agora += ms; } };
}

test('o código: 3 grupos de 4 de um alfabeto sem ambiguidades, de crypto.randomBytes', () => {
  assert.equal(ALFABETO.length, 32);
  for (const c of ['0', 'O', '1', 'I']) assert.ok(!ALFABETO.includes(c), c);
  const { registos } = setupDeTeste();
  assert.equal(registos.length, 1);
  assert.equal(registos[0].motivo, 'inicio');
  assert.match(registos[0].codigo, /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
  // cada byte escolhe um símbolo (byte & 31): sem enviesamento
  assert.equal(gerarCodigo(() => Buffer.alloc(TAMANHO, 0)), '2'.repeat(12));
  assert.equal(gerarCodigo(() => Buffer.alloc(TAMANHO, 255)), 'Z'.repeat(12));
  const vistos = new Set(Array.from({ length: 50 }, () => gerarCodigo()));
  assert.equal(vistos.size, 50);
});

test('o código certo troca-se por um bilhete; escreve-se com ou sem hífenes, em minúsculas', () => {
  const { s, codigo } = setupDeTeste();
  assert.equal(normalizar(' abcd-efgh jklm '), 'ABCDEFGHJKLM');
  const r = s.trocar(codigo().toLowerCase().replace(/-/g, ' '));
  assert.equal(r.ok, true);
  assert.ok(r.bilhete.length >= 40);
  assert.equal(s.bilheteValido(r.bilhete), true);
  assert.equal(s.bilheteValido('outro'), false);
});

test('recusado: o código errado', () => {
  const { s, codigo } = setupDeTeste();
  assert.deepEqual(s.trocar('ABCD-EFGH-JKLM'), { ok: false, motivo: 'errado' });
  assert.deepEqual(s.trocar(''), { ok: false, motivo: 'errado' });
  assert.deepEqual(s.trocar(codigo().slice(0, -1)), { ok: false, motivo: 'errado' });
  assert.equal(s.falhas(), 3);
  assert.equal(s.trocar(codigo()).ok, true, 'o certo continua a valer');
});

test('recusado: o código expirado (passada 1 hora), e sai um novo nos registos', () => {
  const { s, registos, codigo, avancar } = setupDeTeste();
  const antigo = codigo();
  avancar(60 * 60 * 1000 - 1);
  s.tick();
  assert.equal(registos.length, 1, 'ainda vale');
  avancar(1);
  assert.deepEqual(s.trocar(antigo), { ok: false, motivo: 'expirado' });
  assert.equal(registos.length, 2);
  assert.equal(registos[1].motivo, 'expirou');
  assert.notEqual(codigo(), antigo);
  assert.deepEqual(s.trocar(antigo), { ok: false, motivo: 'errado' }, 'o antigo não volta a valer');
  assert.equal(s.trocar(codigo()).ok, true, 'o novo vale');
});

test('o código expira sozinho: o tick escreve o novo nos registos sem esperar por uma tentativa', () => {
  const { s, registos, avancar } = setupDeTeste();
  avancar(60 * 60 * 1000);
  s.tick();
  assert.deepEqual(registos.map((r) => r.motivo), ['inicio', 'expirou']);
});

test('recusado: um segundo uso do mesmo código', () => {
  const { s, codigo } = setupDeTeste();
  const c = codigo();
  assert.equal(s.trocar(c).ok, true);
  assert.deepEqual(s.trocar(c), { ok: false, motivo: 'usado' });
  assert.deepEqual(s.trocar('ABCD-EFGH-JKLM'), { ok: false, motivo: 'usado' });
});

test('recusado: qualquer código depois de esgotado o limite global de tentativas (e sai um código novo)', () => {
  const { s, registos, codigo } = setupDeTeste({ maxFails: 10 });
  const certo = codigo();
  for (let i = 0; i < 9; i++) assert.equal(s.trocar('ABCD-EFGH-JKLM').motivo, 'errado');
  assert.deepEqual(s.trocar('ABCD-EFGH-JKLM'), { ok: false, motivo: 'esgotado' });
  assert.equal(registos.at(-1).motivo, 'esgotado');
  // o que era o código certo deixou de valer
  assert.deepEqual(s.trocar(certo), { ok: false, motivo: 'errado' });
  assert.equal(s.trocar(codigo()).ok, true, 'só o novo, que saiu nos registos');
});

test('o bilhete gasta-se uma vez só; se expirar sem conta, sai um código novo', () => {
  const { s, registos, codigo, avancar } = setupDeTeste();
  const { bilhete } = s.trocar(codigo());
  assert.equal(s.gastar(bilhete), true);
  assert.equal(s.gastar(bilhete), false, 'dois pedidos ao mesmo tempo: só um gasta o bilhete');

  const b = setupDeTeste();
  const r = b.s.trocar(b.codigo());
  b.avancar(60 * 60 * 1000);
  assert.equal(b.s.bilheteValido(r.bilhete), false);
  assert.equal(b.registos.at(-1).motivo, 'bilhete');
  assert.equal(b.s.trocar(b.codigo()).ok, true);
  assert.ok(registos.length >= 1);
});

test('depois de fechado (conta criada) nada vale: nem o código, nem o bilhete', () => {
  const { s, codigo } = setupDeTeste();
  const c = codigo();
  const { bilhete } = s.trocar(c);
  s.fechar();
  assert.equal(s.ativo(), false);
  assert.equal(s.bilheteValido(bilhete), false);
  assert.deepEqual(s.trocar(c), { ok: false, motivo: 'fechado' });
  s.reabrir();
  assert.deepEqual(s.trocar(c), { ok: false, motivo: 'fechado' });
});

test('a comparação do código é em tempo constante (hashes com timingSafeEqual)', () => {
  const src = require('node:fs').readFileSync(require.resolve('../../lib/configurar'), 'utf8');
  assert.match(src, /timingSafeEqual\(sha256\(a\), sha256\(b\)\)/);
  assert.match(src, /randomBytes/);
});
