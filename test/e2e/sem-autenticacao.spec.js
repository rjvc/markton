'use strict';
// Servidor com ALLOW_NO_AUTH: a app mostra um aviso fixo no topo; com autenticação, não
const base = require('@playwright/test');
const { test, expect, loginOk } = require('./fixtures');
const { startServer } = require('../helpers/server');

const noAuth = base.test.extend({
  server: [async ({}, use) => {
    const srv = await startServer({ env: { AUTH_USER: '', AUTH_PASS: '', ALLOW_NO_AUTH: 'true' } });
    await use({ ...srv, base: `http://localhost:${srv.port}` });
    await srv.stop();
  }, { scope: 'worker' }]
});

noAuth('sem autenticação: aviso bem visível no topo da app, mesmo noutras páginas', async ({ page, server }) => {
  await page.goto(server.base + '/');
  const banner = page.locator('#noAuthBanner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Sem autenticação');
  await expect(banner).toContainText('ALLOW_NO_AUTH');
  await expect(page.locator('#accountBtn')).toBeHidden();
  // continua visível ao abrir uma nota
  await page.goto(server.base + '/#Bem-vindo');
  await expect(page.locator('#docTitle')).toHaveValue('Bem-vindo');
  await expect(banner).toBeVisible();
});

test('com autenticação não há aviso', async ({ page, server }) => {
  await loginOk(page, server);
  await expect(page.locator('#accountBtn')).toBeVisible();
  await expect(page.locator('#noAuthBanner')).toBeHidden();
});
