'use strict';
const { devices } = require('@playwright/test');
const { test, expect, loginOk } = require('./fixtures');

for (const name of ['iPhone SE', 'Galaxy S9+', 'Pixel 7']) {
  test(`login sem scroll em ${name}`, async ({ browser, server }) => {
    const { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = devices[name];
    const ctx = await browser.newContext({ viewport, deviceScaleFactor, isMobile, hasTouch, userAgent });
    const page = await ctx.newPage();
    await page.goto(server.base + '/login');
    await expect(page.locator('#remember')).toBeVisible();
    const overflow = await page.evaluate(() => document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight);
    expect(overflow).toBe(0);
    await ctx.close();
  });
}

test('app instalada bloqueia o zoom; no browser normal não', async ({ browser, server }) => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await ctx.newPage();
  await page.goto(server.base + '/login');
  await expect(page.locator('meta[name="viewport"]')).not.toHaveAttribute('content', /user-scalable=no/);
  // O Chromium não emula display-mode; simula a app instalada pelo outro sinal que o theme.js usa
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/(^|\s)standalone(\s|$)/);
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /user-scalable=no/);
  await expect(page.locator('body')).toHaveCSS('touch-action', 'pan-x pan-y');
  await ctx.close();
});

for (const width of [320, 360, 412]) {
  test(`app sem scroll horizontal a ${width}px (a página não pode ficar mais larga do que o ecrã)`, async ({ browser, server }) => {
    const ctx = await browser.newContext({ viewport: { width, height: 700 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.goto(server.base + '/login');
    await page.fill('#user', 'teste');
    await page.fill('#pass', 'password-de-teste-longa');
    await page.click('#submit');
    await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
    expect(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])).toEqual([width, width]);
    // o rodapé da gaveta (conta e definições) fica visível e clicável
    await page.click('#openDrawer');
    await expect(page.locator('#settingsBtn')).toBeInViewport();
    await expect(page.locator('#accountBtn')).toBeInViewport();
    await page.click('#settingsBtn');
    // num ecrã estreito: primeiro a lista das secções, depois a secção, com Voltar
    await expect(page.locator('.settings-link')).toHaveCount(13);
    await page.click('.settings-link[data-section="seguranca"]');
    await expect(page.locator('#settingsPage')).toContainText('Verificação em dois passos');
    await expect(page.locator('.settings-nav')).toBeHidden();
    await page.click('.settings-back');
    await expect(page.locator('.settings-nav')).toBeVisible();
    expect(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])).toEqual([width, width]);
    // integrações: o comando comprido para o Claude Code parte a linha, não alarga a página
    await page.click('.settings-link[data-section="integracoes"]');
    await expect(page.locator('#settingsPage')).toContainText('claude mcp add');
    expect(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])).toEqual([width, width]);
    expect(await page.locator('#settingsPage').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await ctx.close();
  });
}

for (const name of ['iPhone SE', 'Pixel 7']) {
  test(`menu ⋯ cabe no ecrã em ${name}; exportar fica num submenu`, async ({ browser, server }) => {
    const { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = devices[name];
    const ctx = await browser.newContext({ viewport, deviceScaleFactor, isMobile, hasTouch, userAgent });
    const page = await ctx.newPage();
    await loginOk(page, server);
    await page.click('#moreBtn');
    const menu = page.locator('#moreMenu');
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    await expect(menu.locator('[data-action="export-pdf"]')).toBeHidden();
    await expect(menu.locator('[data-action="shortcuts"]')).toBeHidden();
    await menu.locator('[data-sub="export"]').click();
    await expect(menu.locator('[data-action="export-pdf"]')).toBeVisible();
    await expect(menu.locator('[data-action="rename"]')).toBeHidden();
    await menu.locator('[data-view="export"] [data-back]').click();
    await expect(menu.locator('[data-action="rename"]')).toBeVisible();
    await ctx.close();
  });
}
