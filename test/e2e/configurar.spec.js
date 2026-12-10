'use strict';
// O assistente do primeiro arranque no browser: um servidor sem AUTH_USER nem AUTH_PASS, o código lido do registo do
// servidor de teste, e os passos todos até à nota de boas-vindas, já com a sessão iniciada.
const base = require('@playwright/test');
const { startServer } = require('../helpers/server');
const totp = require('../../lib/totp');

const { expect } = base;
// Um servidor novo, sem conta, para cada teste (o assistente só se faz uma vez)
const test = base.test.extend({
  server: async ({}, use) => {
    const srv = await startServer({ env: { AUTH_USER: '', AUTH_PASS: '', WELCOME_LANG: '' } });
    await use({ ...srv, base: `http://localhost:${srv.port}` });
    await srv.stop();
  }
});

const CODIGO = /Setup code \/ código de configuração: ([2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4})/g;
async function codigoDoLog(server) {
  await expect.poll(() => [...server.output().matchAll(CODIGO)].length).toBeGreaterThan(0);
  return [...server.output().matchAll(CODIGO)].at(-1)[1];
}

test('português: a língua, o código dos registos, a conta, saltar o 2FA e o backup, e a nota de boas-vindas', async ({ page, server }) => {
  // qualquer página leva ao assistente
  await page.goto(server.base + '/');
  await expect(page).toHaveURL(/\/configurar$/);
  await expect(page.locator('#setupStep')).toHaveText('Passo 1 de 6');

  // 1. A língua (a página recarrega nessa língua e segue para o código)
  await page.click('[data-lingua="pt-PT"]');
  await expect(page.locator('#setupStep')).toHaveText('Passo 2 de 6');
  await expect(page.locator('#setupTitle')).toHaveText('Escreve o código de configuração');
  // 2. O código: diz onde o encontrar
  await expect(page.locator('[data-passo="codigo"]')).toContainText('docker compose logs markton');
  await expect(page.locator('[data-passo="codigo"]')).toContainText('Coolify');
  await page.fill('#setupCode', 'ABCD-EFGH-JKLM');
  await page.click('#codeSubmit');
  await expect(page.locator('#codeError')).toContainText('Código de configuração errado.');
  await page.fill('#setupCode', await codigoDoLog(server));
  await page.click('#codeSubmit');

  // 3. A conta: as mesmas regras da password (12 caracteres ou mais)
  await expect(page.locator('#setupStep')).toHaveText('Passo 3 de 6');
  await page.fill('#newUser', 'dono');
  await page.fill('#newPass', 'curta');
  await page.fill('#newPass2', 'curta');
  await page.click('#accountSubmit');
  await expect(page.locator('#accountError')).toContainText('pelo menos 12 caracteres');
  await page.fill('#newPass', 'uma-password-bem-longa');
  await page.fill('#newPass2', 'outra-coisa-qualquer');
  await page.click('#accountSubmit');
  await expect(page.locator('#accountError')).toContainText('não são iguais');
  await page.fill('#newPass2', 'uma-password-bem-longa');
  await page.click('#accountSubmit');

  // 4. O segundo fator: opcional
  await expect(page.locator('#setupStep')).toHaveText('Passo 4 de 6');
  await expect(page.locator('#useTotp')).toBeVisible();
  await page.click('#mfaSkip');
  // 5. O backup: nas Definições › Dados e backup
  await expect(page.locator('#setupStep')).toHaveText('Passo 5 de 6');
  await expect(page.locator('#backupLink')).toHaveAttribute('href', '/#/definicoes/dados');
  await page.click('#backupSkip');
  // 6. A nota de boas-vindas, já com a sessão iniciada
  await expect(page.locator('#setupStep')).toHaveText('Passo 6 de 6');
  await page.click('#finish');
  await expect(page.locator('#docTitle')).toHaveValue('Bem-vindo');
  await expect(page.locator('.workspace .cm-content')).toContainText('Bem-vindo ao Markton');

  // o assistente deixou de existir
  const r = await page.request.get(server.base + '/configurar');
  expect(r.status()).toBe(404);
});

test('inglês, com a app autenticadora: os códigos de recuperação, e depois o login pede o código', async ({ page, server }) => {
  await page.goto(server.base + '/configurar');
  await page.click('[data-lingua="en"]');
  await expect(page.locator('#setupStep')).toHaveText('Step 2 of 6');
  await page.fill('#setupCode', (await codigoDoLog(server)).toLowerCase());
  await page.click('#codeSubmit');
  await page.fill('#newUser', 'owner');
  await page.fill('#newPass', 'a-long-enough-password');
  await page.fill('#newPass2', 'a-long-enough-password');
  await page.click('#accountSubmit');

  await expect(page.locator('#setupTitle')).toHaveText('Two-step verification');
  await page.click('#useTotp');
  await expect(page.locator('#totpQr svg')).toBeVisible();
  const secret = (await page.locator('#totpSecret').textContent()).replace(/\s/g, '');
  await page.fill('#totpCode', totp.totp(secret));
  await page.click('#totpSubmit');
  await expect(page.locator('#mfaOk')).toContainText('Authenticator app turned on.');
  await expect(page.locator('#codesList')).not.toBeEmpty();
  await page.click('#mfaNext');
  await expect(page.locator('#setupTitle')).toHaveText('Backup (optional)');
  await page.click('#backupSkip');
  await page.click('#finish');
  await expect(page.locator('#docTitle')).toHaveValue('Welcome');

  const sec = await (await page.request.get(server.base + '/api/seguranca')).json();
  expect(sec.totp).toBe(true);
  expect(sec.recoveryLeft).toBe(10);
  // ao voltar a entrar, a password sozinha já não chega
  await page.request.post(server.base + '/api/logout', { headers: { Origin: server.base } });
  const login = await (await page.request.post(server.base + '/api/login', { headers: { Origin: server.base }, data: { user: 'owner', pass: 'a-long-enough-password' } })).json();
  expect(login.mfa).toBe(true);
});
