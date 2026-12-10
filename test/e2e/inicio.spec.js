'use strict';
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'Inicio';
const h = (server) => ({ headers: { Origin: server.base } });
const start = (page) => page.locator('#startPage');

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('página de início: ao abrir a app, ao fechar os separadores, com a casa e Alt+I', async ({ page, server }) => {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Plano de vendas`, content: '# Plano\n\n#vendas-inicio\n' }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Ata`, content: 'Ata.\n' }, ...h(server) });

  // ao abrir: a página de início, com ações e as notas alteradas há pouco
  await page.goto(server.base + '/');
  await expect(start(page)).toBeVisible();
  await expect(page.locator('.workspace')).toBeHidden();
  await expect(start(page).locator('.start-head h1')).toHaveText(/^(Bom dia|Boa tarde|Boa noite)\.$/);
  await expect(start(page).locator('.start-action')).toContainText(['Novo documento', 'Nota do dia', 'Abrir rápido']);
  const edited = start(page).locator('.start-block', { has: page.locator('h2', { hasText: 'Alterados recentemente' }) });
  await expect(edited.locator('.start-item-name').first()).toHaveText('Ata');

  // abrir uma nota a partir daqui
  await edited.locator('.start-item', { hasText: 'Plano de vendas' }).click();
  await expect(page.locator('#docTitle')).toHaveValue('Plano de vendas');
  await expect(start(page)).toBeHidden();

  // Alt+I volta ao início; a nota fica nos separadores e nos abertos recentemente
  await page.locator('#docTitle').click();
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Alt+i');
  await expect(start(page)).toBeVisible();
  await expect(page.locator(`.doctab[data-path="${F}/Plano de vendas"]`)).toBeVisible();
  const recent = start(page).locator('.start-block', { has: page.locator('h2', { hasText: 'Abertos recentemente' }) });
  await expect(recent.locator('.start-item-name').first()).toHaveText('Plano de vendas');

  // etiquetas: filtra a lista
  await start(page).locator('.tag-chip', { hasText: '#vendas-inicio' }).click();
  await expect(page.locator('#search')).toHaveValue('#vendas-inicio');

  // ao recarregar sem nota no endereço: início, com os separadores à mão
  await page.goto(server.base + '/');
  await expect(start(page)).toBeVisible();
  await page.locator(`.doctab[data-path="${F}/Plano de vendas"] .doctab-btn`).click();
  await expect(page.locator('#docTitle')).toHaveValue('Plano de vendas');

  // fechar todos os separadores: início
  while (await page.locator('.doctab').count()) await page.locator('.doctab .doctab-close').first().click();
  await expect(start(page)).toBeVisible();

  // o botão da casa: ocupa o canto da barra lateral, sem logo nem nome da app
  await expect(page.locator('#homeBtn')).toContainText('Início');
  await expect(page.locator('.drawer img, .drawer .brand')).toHaveCount(0);
  await recent.locator('.start-item').first().click();
  await expect(start(page)).toBeHidden();
  await page.locator('#homeBtn').click();
  await expect(start(page)).toBeVisible();
  await expect(page.locator('#docTitle')).toHaveAttribute('placeholder', 'Início');
});
