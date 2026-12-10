'use strict';
// Servidor próprio: muda a password
const { isolatedTest: test, expect, login, loginOk, logoutUi, USER, PASS } = require('./fixtures');

const NOVA = 'uma-frase-nova-comprida';
// o servidor isolado é partilhado pelos outros testes isolados do mesmo worker: repõe a password
test.afterAll(async ({ request, server }) => {
  const h = { headers: { Origin: server.base } };
  const r = await request.post(server.base + '/api/login', { data: { user: USER, pass: NOVA }, ...h });
  if (r.ok()) await request.post(server.base + '/api/seguranca/password', { data: { atual: NOVA, nova: PASS }, ...h });
});

test('definições: mudar a password na app (validação, password atual, sessão continua, entrar com a nova)', async ({ page, server }) => {
  await loginOk(page, server);
  await page.goto(server.base + '/#/definicoes/seguranca');
  await page.click('#pwToggle');
  await expect(page.locator('#pwAtual')).toBeFocused();
  // validação no browser
  await page.fill('#pwAtual', PASS);
  await page.fill('#pwNova', 'curta');
  await page.fill('#pwRepetir', 'curta');
  await page.click('.pw-form button[type="submit"]');
  await expect(page.locator('.pw-msg')).toContainText('12 caracteres');
  await page.fill('#pwNova', NOVA);
  await page.fill('#pwRepetir', 'uma-frase-nova-diferente');
  await page.click('.pw-form button[type="submit"]');
  await expect(page.locator('.pw-msg')).toContainText('não são iguais');
  // password atual errada: o servidor recusa
  await page.fill('#pwAtual', 'errada-errada-errada');
  await page.fill('#pwRepetir', NOVA);
  await page.click('.pw-form button[type="submit"]');
  await expect(page.locator('.pw-msg')).toContainText('Password incorreta');
  // certo: a sessão continua
  await page.fill('#pwAtual', PASS);
  await page.click('.pw-form button[type="submit"]');
  await expect(page.locator('.toast')).toContainText('Password mudada');
  await expect(page.locator('.sec-row', { hasText: USER })).toContainText('Password mudada');
  await expect((await page.request.get(server.base + '/api/docs')).status()).toBe(200);
  // sair e entrar com a nova
  await logoutUi(page);
  await page.waitForURL(/\/login/);
  await login(page, server, { pass: PASS });
  await expect(page.locator('#error')).toBeVisible();
  await login(page, server, { pass: NOVA });
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
});
