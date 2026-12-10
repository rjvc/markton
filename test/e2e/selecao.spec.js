'use strict';
const { test, expect, loginOk } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const post = (page, server, p, data) => page.request.post(server.base + p, { data, headers: { Origin: server.base } });

test('preparar', async ({ page, server }) => {
  await loginOk(page, server);
  for (const n of ['S1', 'S2', 'S3', 'S4']) await post(page, server, '/api/docs', { path: n, content: '# ' + n });
  await post(page, server, '/api/docs/S1/favorito', { fav: true });
});

const row = (page, n) => page.locator(`.doc-row[data-path="${n}"]:not([data-fav])`);

test('clique simples + Shift+clique seleciona o intervalo', async ({ page, server }) => {
  await loginOk(page, server);
  await row(page, 'S1').click();
  await row(page, 'S3').click({ modifiers: ['Shift'] });
  await expect(page.locator('#selCount')).toHaveText('3 itens');
  for (const n of ['S1', 'S2', 'S3']) await expect(row(page, n)).toHaveClass(/selected/);
  await expect(row(page, 'S4')).not.toHaveClass(/selected/);
});

test('depois de Ctrl+clique, clicar na caixa acrescenta sem cancelar', async ({ page, server }) => {
  await loginOk(page, server);
  await row(page, 'S1').click({ modifiers: ['Control'] });
  await row(page, 'S2').click({ modifiers: ['Control'] });
  await expect(page.locator('#selCount')).toHaveText('2 itens');
  await row(page, 'S4').locator('.sel-check').click();
  await expect(page.locator('#selCount')).toHaveText('3 itens');
  await row(page, 'S1').locator('.sel-check').click();
  await expect(page.locator('#selCount')).toHaveText('2 itens');
  // Shift+clique a partir da última caixa marcada
  await row(page, 'S2').locator('.sel-check').click();
  await row(page, 'S4').click({ modifiers: ['Shift'] });
  await expect(page.locator('#selCount')).toHaveText('3 itens');
});

test('com seleção ativa, clique simples acrescenta/retira; hover não muda a altura', async ({ page, server }) => {
  await loginOk(page, server);
  await row(page, 'S1').click({ modifiers: ['Control'] });
  await row(page, 'S2').click();
  await expect(page.locator('#selCount')).toHaveText('2 itens');
  await row(page, 'S3').click({ modifiers: ['Shift'] });
  await expect(page.locator('#selCount')).toHaveText('3 itens');
  await row(page, 'S3').click();
  await expect(page.locator('#selCount')).toHaveText('2 itens');
  await expect(row(page, 'S4').locator('.doc-meta')).toHaveText(/^(agora|há \d+ min)$/);
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.mouse.move(0, 0);
  const h0 = (await row(page, 'S4').boundingBox()).height;
  await row(page, 'S4').hover();
  expect((await row(page, 'S4').boundingBox()).height).toBe(h0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#selBar')).toBeHidden();
});

test('⋯ abre e fecha no mesmo botão; documentos também têm menu (duplicar)', async ({ page, server }) => {
  await loginOk(page, server);
  const wrap = page.locator('.row-wrap.doc:has(> .doc-row[data-path="S4"]:not([data-fav]))');
  await wrap.hover();
  const more = wrap.locator('.row-act:not(.danger)');
  await more.click();
  await expect(page.locator('.popover')).toBeVisible();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await more.click();
  await expect(page.locator('.popover')).toHaveCount(0);
  await more.click();
  await page.locator('.popover button', { hasText: 'Duplicar' }).click();
  await expect(page.locator('#docTitle')).toHaveValue('S4 (cópia)');
  await expect(page.locator('.doc-row[data-path="S4 (cópia)"]').first()).toBeVisible();
});
