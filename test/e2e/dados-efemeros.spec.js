'use strict';
// A pasta de dados fora de um volume persistente, no browser (lib/persistencia.js; o resultado da verificação entra por
// MARKTON_TEST_PERSISTENCIA, só nos testes): o assistente mostra o que fazer e só cria a conta com a escolha explícita;
// com conta, as Definições › Dados e backup avisam.
const { test, expect } = require('@playwright/test');
const { startServer, USER, PASS } = require('../helpers/server');

const CODIGO = /Setup code \/ código de configuração: ([2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4})/g;
const AVISO = 'Os dados não estão num volume persistente: perdem-se no próximo deploy.';
const README = 'https://github.com/rjvc/markton#keep-the-data-on-a-volume';

test('assistente sem volume persistente: o ecrã do aviso, e só com «Continuar só para testar» se chega ao código e à conta', async ({ page }) => {
  const srv = await startServer({ env: { AUTH_USER: '', AUTH_PASS: '', WELCOME_LANG: '', ALLOW_EPHEMERAL_DATA: '', MARKTON_TEST_PERSISTENCIA: 'nao' } });
  try {
    await page.goto(`http://localhost:${srv.port}/`);
    await expect(page).toHaveURL(/\/configurar$/);
    const ecra = page.locator('[data-passo="dados"]');
    await expect(ecra).toBeVisible();
    await expect(page.locator('#setupTitle')).toHaveText('Os dados não sobreviviam ao próximo deploy');
    await expect(ecra).toContainText('docker run -d --name markton -p 3000:3000 -v markton_data:/data');
    await expect(ecra).toContainText('Persistent Storage');
    await expect(page.locator('#dadosReadme')).toHaveAttribute('href', README);
    await expect(page.locator('[data-passo="codigo"]')).toBeHidden();
    // nada de chaves por traduzir no ecrã
    expect(await page.locator('.setup-card').innerText()).not.toMatch(/\b(dados|configurar|erro)\.[a-zA-Z]/);

    // recarregar não salta o ecrã: a escolha é explícita
    await page.reload();
    await expect(ecra).toBeVisible();

    await page.click('#dadosContinuar');
    await expect(page.locator('[data-passo="codigo"]')).toBeVisible();
    await expect(page.locator('#dadosAviso')).toBeVisible();
    await expect(page.locator('#dadosAviso')).toHaveText(AVISO);
    await expect.poll(() => [...srv.output().matchAll(CODIGO)].length).toBeGreaterThan(0);
    await page.fill('#setupCode', [...srv.output().matchAll(CODIGO)].at(-1)[1]);
    await page.click('#codeSubmit');
    await expect(page.locator('[data-passo="conta"]')).toBeVisible();
    await expect(page.locator('#dadosAviso')).toBeVisible();

    // depois de recarregar (a escolha ficou no servidor), segue direto, com o aviso
    await page.reload();
    await expect(page.locator('[data-passo="conta"]')).toBeVisible();
    await expect(page.locator('#dadosAviso')).toBeVisible();
  } finally {
    await srv.stop();
  }
});

test('assistente num volume persistente: nem o ecrã nem o aviso', async ({ page }) => {
  const srv = await startServer({ env: { AUTH_USER: '', AUTH_PASS: '', WELCOME_LANG: '', ALLOW_EPHEMERAL_DATA: '', MARKTON_TEST_PERSISTENCIA: 'sim' } });
  try {
    await page.goto(`http://localhost:${srv.port}/configurar`);
    await expect(page.locator('[data-passo="codigo"]')).toBeVisible();
    await expect(page.locator('[data-passo="dados"]')).toBeHidden();
    await expect(page.locator('#dadosAviso')).toBeHidden();
  } finally {
    await srv.stop();
  }
});

test('com conta e sem volume persistente: o aviso nas Definições › Dados e backup (e não com volume)', async ({ page }) => {
  for (const [volume, visivel] of [['nao', true], ['sim', false]]) {
    const srv = await startServer({ env: { MARKTON_TEST_PERSISTENCIA: volume, ALLOW_EPHEMERAL_DATA: '' } });
    try {
      const base = `http://localhost:${srv.port}`;
      await page.goto(base + '/login');
      await page.fill('#user', USER);
      await page.fill('#pass', PASS);
      await page.click('#submit');
      await page.waitForURL((u) => !u.pathname.startsWith('/login'));
      await page.goto(base + '/#/definicoes/dados');
      await expect(page.locator('#restoreBtn')).toBeVisible();
      if (visivel) {
        await expect(page.locator('#dadosAviso')).toContainText(AVISO);
        await expect(page.locator('#dadosAviso a')).toHaveAttribute('href', README);
      } else {
        await expect(page.locator('#dadosAviso')).toHaveCount(0);
      }
    } finally {
      await srv.stop();
    }
  }
});
