'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLimiter, createRate, ipKey } = require('../../lib/limiter');

const MIN = 60 * 1000;

test('chave do endereço: IPv4 inteiro, IPv6 pelo /64', () => {
  assert.equal(ipKey('203.0.113.7'), '203.0.113.7');
  assert.equal(ipKey('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(ipKey('2001:db8:1:2::1'), '2001:db8:1:2::/64');
  assert.equal(ipKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), '2001:db8:1:2::/64');
  assert.equal(ipKey('2001:0DB8:0001:0002::ffff'), '2001:db8:1:2::/64');
  assert.notEqual(ipKey('2001:db8:1:3::1'), ipKey('2001:db8:1:2::1'));
  assert.equal(ipKey('[2001:db8:1:2::9]'), '2001:db8:1:2::/64');
  assert.equal(ipKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.equal(ipKey('::1'), '0:0:0:0::/64');
  assert.equal(ipKey(''), '');
});

test('por rede: 5 falhas fecham 15 minutos; endereços do mesmo /64 contam juntos', () => {
  let t = 1000;
  const l = createLimiter({ now: () => t });
  for (let i = 0; i < 5; i++) { assert.equal(l.blocked('2001:db8::' + (i + 1)), 0); l.fail('2001:db8::' + (i + 1)); }
  assert.ok(l.blocked('2001:db8::99') > 0, 'outro endereço do mesmo /64 também fica fechado');
  assert.equal(l.blocked('2001:db8:0:1::1'), 0, 'outro /64 não');
  assert.equal(l.remaining('2001:db8::99'), 0);
  assert.equal(l.remaining('198.51.100.1'), 5);
  t += 15 * MIN + 1;
  assert.equal(l.blocked('2001:db8::99'), 0);
  // entrar com sucesso limpa as falhas dessa rede
  l.fail('198.51.100.1'); l.fail('198.51.100.1');
  l.success('198.51.100.1');
  assert.equal(l.remaining('198.51.100.1'), 5);
});

test('global: falhas de muitas redes fecham o login a desconhecidos, não a quem é conhecido', () => {
  let t = 1000;
  const l = createLimiter({ now: () => t, global: 20 });
  for (let i = 0; i < 20; i++) { assert.equal(l.blocked(`10.0.${i}.1`), 0); l.fail(`10.0.${i}.1`); }
  assert.ok(l.blocked('192.0.2.50') > 0, 'uma rede nova fica fechada');
  assert.equal(l.blocked('192.0.2.50', { known: true }), 0, 'dispositivo lembrado ou rede com sessão passa');
  t += 15 * MIN + 1;
  assert.equal(l.blocked('192.0.2.50'), 0);
  // falhas de quem já tem sessão (confirmar a password) não contam para o global
  const m = createLimiter({ now: () => t, global: 3 });
  for (let i = 0; i < 5; i++) m.fail('10.9.9.9', { global: false });
  assert.equal(m.blocked('192.0.2.50'), 0);
  assert.ok(m.blocked('10.9.9.9', { known: true }) > 0, 'o limite por rede vale sempre');
});

test('códigos do segundo fator: bloqueios cada vez mais longos, até 24 horas', () => {
  let t = 1000;
  const l = createLimiter({ now: () => t });
  for (let i = 0; i < 9; i++) assert.equal(l.codeFail(), false);
  assert.equal(l.codeBlocked(), 0);
  assert.equal(l.codeFail(), true, 'a 10.ª falha fecha');
  assert.equal(l.codeBlocked(), 15 * MIN);
  t += 15 * MIN;
  assert.equal(l.codeBlocked(), 0);
  // depois do primeiro bloqueio bastam 5 falhas, e o bloqueio duplica
  for (let i = 0; i < 4; i++) assert.equal(l.codeFail(), false);
  assert.equal(l.codeFail(), true);
  assert.equal(l.codeBlocked(), 30 * MIN);
  let total = 15;
  for (let n = 0; n < 12; n++) {
    t += l.codeBlocked();
    for (let i = 0; i < 5; i++) l.codeFail();
    total += 5;
  }
  assert.equal(l.codeBlocked(), 24 * 60 * MIN, 'o bloqueio não passa de 24 horas');
  assert.ok(total <= 80);
  // um código certo repõe tudo
  l.codeSuccess();
  assert.equal(l.codeBlocked(), 0);
  for (let i = 0; i < 9; i++) assert.equal(l.codeFail(), false);
  // sem falhas durante um dia, volta ao princípio
  const k = createLimiter({ now: () => t });
  for (let i = 0; i < 10; i++) k.codeFail();
  t += 25 * 60 * MIN;
  for (let i = 0; i < 9; i++) assert.equal(k.codeFail(), false);
});

test('a limpeza esquece as redes sem falhas recentes', () => {
  let t = 1000;
  const l = createLimiter({ now: () => t });
  l.fail('10.0.0.1'); l.fail('10.0.0.2');
  t += 16 * MIN;
  l.fail('10.0.0.3');
  l.sweep();
  assert.equal(l.size(), 1);
});

test('limite de taxa: tantos pedidos por janela, por chave', () => {
  let t = 1000;
  const r = createRate({ max: 3, window: MIN, now: () => t });
  for (let i = 0; i < 3; i++) assert.equal(r.take('a'), 0);
  assert.equal(r.take('a'), MIN, 'o quarto pedido espera pelo fim da janela');
  assert.equal(r.take('b'), 0, 'outra chave tem o seu próprio limite');
  t += 20 * 1000;
  assert.equal(r.take('a'), 40 * 1000, 'o que falta para a janela acabar');
  t += 40 * 1000;
  assert.equal(r.take('a'), 0, 'janela nova');
  assert.equal(r.size(), 2);
  t += MIN;
  r.sweep();
  assert.equal(r.size(), 0);
});
