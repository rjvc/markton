'use strict';
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'Offline';
const h = (server) => ({ headers: { Origin: server.base } });
const title = (page) => page.locator('#docTitle');
const row = (name) => `.doc-row[data-path="${F}/${name}"]:not([data-fav])`;
const contentOf = (page, server, name) => page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/${name}`), h(server))
  .then((r) => (r.ok() ? r.json().then((d) => d.content) : null));

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('sem ligação: ler uma nota nunca aberta, escrever e criar; com ligação, envia tudo', async ({ page, context, server }) => {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/A`, content: '# A\n\nprimeira\n' }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/B`, content: '# B\n\nnunca aberta\n' }, ...h(server) });
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/A`));
  await expect(title(page)).toHaveValue('A');
  // Com o service worker a controlar a página, todas as notas ficam guardadas neste dispositivo
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(title(page)).toHaveValue('A');
  const cachedB = () => page.evaluate(async (u) => Boolean(await (await caches.open('markton-api')).match(u)), '/api/docs/' + encodeURIComponent(`${F}/B`));
  await expect.poll(cachedB, { timeout: 15000 }).toBe(true);

  await context.setOffline(true);
  await page.click(row('B'));
  await expect(title(page)).toHaveValue('B');
  await expect(page.locator('.editor-pane .cm-content')).toContainText('nunca aberta');
  await page.locator('.editor-pane .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('editado sem ligação');
  await expect(page.locator('#status')).toContainText('Sem ligação');

  // Criar sem ligação: fica "por enviar"
  await page.keyboard.press('Alt+N');
  await expect(page.locator('.inline-edit')).toBeFocused();
  await page.keyboard.type('Nova offline');
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveValue('Nova offline');
  await expect(page.locator(row('Nova offline') + ' .doc-meta')).toHaveText('por enviar');
  await page.locator('.editor-pane .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('texto criado sem ligação');
  await expect(page.locator('#status')).toContainText(/neste dispositivo/);
  expect(await contentOf(page, server, 'Nova offline')).toBeNull();
  expect(await contentOf(page, server, 'B')).not.toContain('editado');

  // De novo com ligação: a nota nova e a alteração da B (num separador de fundo) são enviadas
  await context.setOffline(false);
  await expect.poll(() => contentOf(page, server, 'Nova offline'), { timeout: 15000 }).toContain('texto criado sem ligação');
  await expect.poll(() => contentOf(page, server, 'B'), { timeout: 15000 }).toContain('editado sem ligação');
  await expect(page.locator(row('Nova offline') + ' .doc-meta')).not.toHaveText('por enviar');
  // E continua a gravar normalmente
  await page.keyboard.type(' e mais');
  await expect.poll(() => contentOf(page, server, 'Nova offline'), { timeout: 8000 }).toContain('sem ligação e mais');
});

test('nota criada sem ligação com um nome que entretanto apareceu no servidor fica "Nome (2)"', async ({ page, context, server }) => {
  await loginOk(page, server);
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/A`));
  await expect(title(page)).toHaveValue('A');
  await context.setOffline(true);
  await page.locator('.editor-pane .cm-content').click();
  await page.keyboard.press('Alt+N');
  await expect(page.locator('.inline-edit')).toBeFocused();
  await page.keyboard.type('Repetida');
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveValue('Repetida');
  await page.locator('.editor-pane .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('a minha versão');
  await expect(page.locator('#status')).toContainText(/neste dispositivo/);
  // Entretanto, noutro dispositivo
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Repetida`, content: 'a outra versão' }, ...h(server) });

  await context.setOffline(false);
  await expect.poll(() => contentOf(page, server, 'Repetida (2)'), { timeout: 15000 }).toContain('a minha versão');
  expect(await contentOf(page, server, 'Repetida')).toBe('a outra versão');
  await expect(title(page)).toHaveValue('Repetida (2)');
  await expect(page.locator('#toast')).toContainText('ficou "Repetida (2)"');
});
