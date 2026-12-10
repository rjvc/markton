'use strict';
const { test, expect, loginOk, USER, PASS, deleteTwice } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'Lado';
const h = (server) => ({ headers: { Origin: server.base } });
const title = (page) => page.locator('#docTitle');
const sideName = (page) => page.locator('#sideName');
const tab = (page, name) => page.locator(`.doctab[data-path="${F}/${name}"]`);
const contentOf = (page, server, name) => page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/${name}`), h(server)).then((r) => r.json()).then((d) => d.content);

async function setup(page, server) {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Esq`, content: '# Esq\n\nVer [[Dir]] e [[Outra]].\n' }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Dir`, content: '# Dir\n\nTexto da direita com [[Outra]].\n' }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Outra`, content: '# Outra\n\nOutra nota.\n' }, ...h(server) });
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Esq`));
  await expect(title(page)).toHaveValue('Esq');
  await page.evaluate(() => localStorage.removeItem('markton:lado'));
  await page.locator('.seg button[data-mode="split"]').click();
}

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('Ctrl+clique abre ao lado; ligações ao lado ficam ao lado; escrever ao lado grava', async ({ page, server }) => {
  await setup(page, server);
  await page.locator('#preview a.wikilink', { hasText: 'Dir' }).click({ modifiers: ['Control'] });
  await expect(page.locator('#sidePane')).toBeVisible();
  await expect(sideName(page)).toHaveText('Dir');
  await expect(page.locator('#sidePreview')).toContainText('Texto da direita');
  await expect(title(page)).toHaveValue('Esq');
  // com a nota ao lado, a principal fica só com o editor (e o "Ambos" volta ao fechar)
  await expect(page.locator('body')).toHaveAttribute('data-view', 'write');
  await expect(page.locator('#previewPane')).toBeHidden();

  await page.locator('#sidePreview a.wikilink', { hasText: 'Outra' }).click();
  await expect(sideName(page)).toHaveText('Outra');
  await expect(title(page)).toHaveValue('Esq');

  await page.click('.side-seg button[data-side-mode="write"]');
  await page.locator('#sideEditorHost .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nEscrito ao lado.');
  await expect.poll(() => contentOf(page, server, 'Outra'), { timeout: 8000 }).toContain('Outra nota.\n\nEscrito ao lado.');
  await expect(page.locator('#sideStatus')).toHaveText(/Guardado/);
  // a principal continua a funcionar ao mesmo tempo
  await page.locator('.editor-pane .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Escrito à esquerda.');
  await expect.poll(() => contentOf(page, server, 'Esq'), { timeout: 8000 }).toContain('Escrito à esquerda.');

  await page.click('#sideClose');
  await expect(page.locator('#sidePane')).toBeHidden();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'split');
});

test('abrir ao lado pelo separador, trocar, e abrir à esquerda fecha o lado', async ({ page, server }) => {
  await setup(page, server);
  await page.dblclick(`.doc-row[data-path="${F}/Dir"]:not([data-fav])`);
  await expect(title(page)).toHaveValue('Dir');
  await page.click(`.doctab[data-path="${F}/Esq"] .doctab-btn`);
  await expect(title(page)).toHaveValue('Esq');
  // o documento passa do separador para o lado
  await tab(page, 'Dir').click({ button: 'right' });
  await page.click('.popover button:has-text("Abrir ao lado")');
  await expect(sideName(page)).toHaveText('Dir');
  await expect(tab(page, 'Dir')).toHaveCount(0);

  await page.click('#sideSwap');
  await expect(title(page)).toHaveValue('Dir');
  await expect(sideName(page)).toHaveText('Esq');
  await expect(tab(page, 'Esq')).toHaveCount(0);

  // a nota ao lado fica memorizada
  await page.reload();
  await expect(title(page)).toHaveValue('Dir');
  await expect(sideName(page)).toHaveText('Esq');

  // abrir à esquerda a nota que está ao lado fecha o lado
  await page.click(`.doc-row[data-path="${F}/Esq"]:not([data-fav])`);
  await expect(title(page)).toHaveValue('Esq');
  await expect(page.locator('#sidePane')).toBeHidden();
});

test('Ctrl+Enter no abrir rápido; mudar o nome e apagar a nota ao lado', async ({ page, server }) => {
  await setup(page, server);
  await page.keyboard.press('Control+P');
  await page.keyboard.type('Outra');
  await page.keyboard.press('Control+Enter');
  await expect(sideName(page)).toHaveText('Outra');
  await expect(title(page)).toHaveValue('Esq');

  // mudar o nome pela lista: o lado acompanha
  await page.hover(`.doc-row[data-path="${F}/Outra"]:not([data-fav])`);
  await page.click(`.row-wrap.doc:has(.doc-row[data-path="${F}/Outra"]:not([data-fav])) .row-act:not(.danger)`);
  await page.click('.popover button:has-text("Mudar o nome")');
  await page.keyboard.type('Outra nova');
  await page.keyboard.press('Enter');
  await expect(sideName(page)).toHaveText('Outra nova');
  await page.click('.side-seg button[data-side-mode="write"]');
  await page.locator('#sideEditorHost .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('mais');
  await expect.poll(() => contentOf(page, server, 'Outra nova'), { timeout: 8000 }).toContain('mais');

  // apagar: o lado fecha
  await page.hover(`.doc-row[data-path="${F}/Outra nova"]:not([data-fav])`);
  await deleteTwice(page, `.row-wrap.doc:has(.doc-row[data-path="${F}/Outra nova"]:not([data-fav])) .row-act.danger`);
  await expect(page.locator('#sidePane')).toBeHidden();
});
