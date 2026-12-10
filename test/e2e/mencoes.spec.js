'use strict';
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'Mencoes';
const h = (server) => ({ headers: { Origin: server.base } });
const title = (page) => page.locator('#docTitle');
const names = async (items) => (await items.locator('.doc-name').allInnerTexts()).sort();
const contentOf = (page, server, name) => page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/${name}`), h(server)).then((r) => r.json()).then((d) => d.content);

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('menções sem ligação: ver, ligar uma (com a nota aberta noutro separador) e ligar todas', async ({ page, server }) => {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  const docs = { Alvo: '# Alvo\n', Um: 'Falei com o Alvo ontem.\n', Dois: 'O alvo e o Alvo.\n', Tres: 'Já ligado: [[Alvo]] e Alvo.\n' };
  for (const [n, content] of Object.entries(docs)) await page.request.post(server.base + '/api/docs', { data: { path: `${F}/${n}`, content }, ...h(server) });

  // "Um" fica aberto num separador de fundo
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Um`));
  await expect(title(page)).toHaveValue('Um');
  await page.dblclick(`.doc-row[data-path="${F}/Alvo"]:not([data-fav])`);
  await expect(title(page)).toHaveValue('Alvo');

  const mentions = page.locator('#mentionList li');
  await expect(mentions).toHaveCount(2);
  await expect.poll(() => names(mentions)).toEqual(['Dois (2)', 'Um']);
  await expect(page.locator('#backlinkList li .doc-name')).toHaveText(['Tres']);
  await expect(page.locator('#mentionLinkAll')).toBeVisible();

  await mentions.filter({ hasText: 'Falei com o Alvo' }).locator('.mention-link').click();
  await expect(page.locator('#toast')).toContainText('1 menção ligada');
  await expect(mentions).toHaveCount(1);
  await expect.poll(() => names(page.locator('#backlinkList li'))).toEqual(['Tres', 'Um']);
  expect(await contentOf(page, server, 'Um')).toBe('Falei com o [[Alvo]] ontem.\n');
  // o separador de "Um" mostra a versão nova
  await page.click(`.doctab[data-path="${F}/Um"] .doctab-btn`);
  await expect(page.locator('.editor-pane .cm-content')).toContainText('Falei com o [[Alvo]] ontem.');

  // ligar todas
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Quatro`, content: 'Mais Alvo aqui.\n' }, ...h(server) });
  await page.click(`.doctab[data-path="${F}/Alvo"] .doctab-btn`);
  await expect(title(page)).toHaveValue('Alvo');
  await expect(mentions).toHaveCount(2);
  await page.click('#mentionLinkAll');
  await expect(page.locator('#toast')).toContainText('3 menções ligadas em 2 notas');
  await expect(page.locator('#mentions')).toBeHidden();
  expect(await contentOf(page, server, 'Dois')).toBe('O [[Alvo|alvo]] e o [[Alvo]].\n');
  expect(await contentOf(page, server, 'Quatro')).toBe('Mais [[Alvo]] aqui.\n');
  expect(await contentOf(page, server, 'Tres')).toBe(docs.Tres);
});
