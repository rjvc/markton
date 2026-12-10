'use strict';
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'Etiquetas';
const h = (server) => ({ headers: { Origin: server.base } });
const title = (page) => page.locator('#docTitle');

async function setup(page, server) {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Alfa`, content: '# Alfa\n\nUma #ideia sobre o #projeto/folha.\n\n`#nao`\n' }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Beta`, content: '# Beta\n\nOutra #Ideia.\n' }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Gama`, content: '# Gama\n\n#projeto e mais nada.\n' }, ...h(server) });
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Alfa`));
  await expect(title(page)).toHaveValue('Alfa');
}

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('etiquetas na pré-visualização, painel com contagens e filtro na pesquisa', async ({ page, server }) => {
  await setup(page, server);
  await page.locator('.seg button[data-mode="split"]').click();
  // na pré-visualização são ligações; dentro de código não
  await expect(page.locator('#preview a.tag')).toHaveText(['#ideia', '#projeto/folha']);
  await expect(page.locator('#preview code', { hasText: '#nao' })).toHaveCount(1);

  // painel: #ideia (2, sem distinguir maiúsculas), #projeto (1) e #projeto/folha (1)
  await page.click('#tabTags');
  const rows = page.locator('#tagList .tag-row');
  await expect(rows.filter({ hasText: '#ideia' }).locator('.count')).toHaveText('2');
  await expect(rows.filter({ hasText: /^#projeto1$/ }).locator('.count')).toHaveText('1');
  await expect(rows.filter({ hasText: '#projeto/folha' }).locator('.count')).toHaveText('1');

  // clicar numa etiqueta: a lista mostra só as notas com ela (#projeto inclui #projeto/folha)
  await rows.filter({ hasText: /^#projeto1$/ }).click();
  await expect(page.locator('#search')).toHaveValue('#projeto');
  const listed = page.locator('#docList .doc-row:not([data-fav])');
  await expect(listed).toHaveCount(2);
  await expect(page.locator(`#docList .doc-row[data-path="${F}/Alfa"]`)).toHaveCount(1);
  await expect(page.locator(`#docList .doc-row[data-path="${F}/Gama"]`)).toHaveCount(1);

  // clicar na etiqueta da pré-visualização
  await page.locator('#preview a.tag', { hasText: '#ideia' }).click();
  await expect(page.locator('#search')).toHaveValue('#ideia');
  await expect(listed).toHaveCount(2);
  await expect(page.locator(`#docList .doc-row[data-path="${F}/Beta"]`)).toHaveCount(1);

  // etiqueta + texto: só a que tem as duas coisas no título
  await page.fill('#search', '#ideia beta');
  await expect(page.locator(`#docList .doc-row[data-path="${F}/Beta"]`).first()).toBeVisible();
  await expect(page.locator(`#docList .doc-row[data-path="${F}/Alfa"]`)).toHaveCount(0);
});

test('escrever uma etiqueta nova atualiza o painel e sugere as existentes', async ({ page, server }) => {
  await setup(page, server);
  await page.click('#tabTags');
  await page.click('.cm-content');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n\nMais uma #proj');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('projeto/folha');
  await page.keyboard.press('Escape');
  await page.keyboard.type('ecto/novo ');
  await expect(page.locator('#tagList .tag-row', { hasText: '#projecto/novo' })).toHaveCount(1, { timeout: 8000 });
});
