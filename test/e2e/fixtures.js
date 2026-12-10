'use strict';
const base = require('@playwright/test');
const { startServer, USER, PASS } = require('../helpers/server');

async function serverFixture({}, use) {
  const srv = await startServer();
  // localhost (não 127.0.0.1): as passkeys exigem um domínio como rpId
  await use({ ...srv, base: `http://localhost:${srv.port}` });
  await srv.stop();
}

// Um servidor por worker, com dados próprios (partilhado pelos ficheiros que correm nesse worker)
const test = base.test.extend({ server: [serverFixture, { scope: 'worker' }] });

// Servidor só para um ficheiro: para testes que deixam o servidor num estado que estraga os outros
// (ex.: a verificação em dois passos ligada faz o loginOk dos outros ficheiros ficar à espera do código).
// Definições diferentes do fixture de worker fazem o Playwright usar um worker (e um servidor) à parte.
const isolatedTest = test.extend({ server: [serverFixture, { scope: 'worker' }] });

async function login(page, server, { pass = PASS } = {}) {
  await page.goto(server.base + '/login');
  await page.fill('#user', USER);
  await page.fill('#pass', pass);
  await page.click('#submit');
}
async function loginOk(page, server) {
  await login(page, server);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  // a app abre na página de início (ou na nota do endereço)
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content').first().waitFor();
  // e acabou de arrancar: um page.goto('/#nota') a meio do arranque abria a nota duas vezes (pelo arranque e pelo
  // hashchange) e a segunda limpava o que já se tinha escrito, por exemplo a frase-passe de uma nota cifrada
  await page.locator('body[data-pronta]').waitFor({ state: 'attached' });
}

// Apagar pede dois cliques: o primeiro só pede confirmação
async function deleteTwice(page, selector) {
  const btn = page.locator(selector);
  await btn.click();
  await base.expect(btn).toHaveClass(/confirming/);
  await btn.click();
}

// Definições: o botão da engrenagem (no rodapé da lista) e depois a secção
async function openSettings(page, section) {
  await page.click('#settingsBtn');
  await page.click(`.settings-link[data-section="${section}"]`);
  await base.expect(page.locator('.settings-head h2')).toBeVisible();
}
// Sair: menu da conta (avatar) → Terminar sessão
async function logoutUi(page) {
  await page.click('#accountBtn');
  await page.click('.popover button:has-text("Terminar sessão")');
}

module.exports = { test, isolatedTest, expect: base.expect, login, loginOk, deleteTwice, openSettings, logoutUi, USER, PASS };
