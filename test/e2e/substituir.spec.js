'use strict';
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'Substituir';
const h = (server) => ({ headers: { Origin: server.base } });
const title = (page) => page.locator('#docTitle');
const contentOf = (page, server, name) => page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/${name}`), h(server)).then((r) => r.json()).then((d) => d.content);

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('substituir em todas as notas: opções, pré-visualização, escolher notas e aplicar', async ({ page, server }) => {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  const docs = { A: 'Cor azul.\nOutra azul.\n', B: 'Céu AZUL e azulejo.\n', C: 'Nada a ver.\n' };
  for (const [n, content] of Object.entries(docs)) await page.request.post(server.base + '/api/docs', { data: { path: `${F}/${n}`, content }, ...h(server) });
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/A`));
  await expect(title(page)).toHaveValue('A');

  await page.keyboard.press('Control+Shift+H');
  const panel = page.locator('#panel.replace-panel');
  await expect(panel).toBeVisible();
  await page.keyboard.type('azul');
  const doc = (name) => panel.locator('.rep-doc', { has: page.locator('.doc-name', { hasText: new RegExp(`^${name}$`) }) });
  await expect(doc('A').locator('.count')).toHaveText('2');
  await expect(doc('B').locator('.count')).toHaveText('2'); // AZUL e azulejo
  await expect(doc('C')).toHaveCount(0);

  await panel.locator('.rep-opt', { hasText: 'Palavra inteira' }).click();
  await expect(doc('B').locator('.count')).toHaveText('1');
  await panel.locator('.rep-input').nth(1).fill('verde');
  await expect(doc('A').locator('.rep-line ins').first()).toHaveText('verde');
  await expect(doc('A').locator('.rep-line').first()).toContainText('Cor azulverde.');

  // B fica de fora
  await doc('B').locator('input[type="checkbox"]').uncheck();
  await expect(panel.locator('.rep-bar .btn.primary')).toHaveText('Substituir 2 em 1 nota');
  await panel.locator('.rep-bar .btn.primary').click();
  await page.click('#dialogOk');
  await expect(page.locator('#toast')).toContainText('2 ocorrências substituídas em 1 nota.');
  expect(await contentOf(page, server, 'A')).toBe('Cor verde.\nOutra verde.\n');
  expect(await contentOf(page, server, 'B')).toBe(docs.B);
  // a lista atualiza-se: já só há a B
  await expect(panel.locator('.rep-doc')).toHaveCount(1);
  await page.keyboard.press('Escape');
  // a nota aberta mostra o texto novo
  await expect(page.locator('.editor-pane .cm-content')).toContainText('Cor verde.');

  // expressão regular inválida: mensagem clara
  await page.keyboard.press('Control+Shift+H');
  await panel.locator('.rep-opt', { hasText: '.*' }).click();
  await panel.locator('.rep-input').first().fill('(');
  await expect(panel.locator('.rep-summary')).toContainText('Expressão regular inválida');
});
