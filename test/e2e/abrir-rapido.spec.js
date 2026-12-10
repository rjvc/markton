'use strict';
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

// Numa pasta própria: o servidor é partilhado com os outros ficheiros do mesmo worker
const F = 'Rapido';
const h = (server) => ({ headers: { Origin: server.base } });
const opt = (page) => page.locator('#quickList [role="option"]');
const selected = (page) => page.locator('#quickList [role="option"][aria-selected="true"]');

async function setup(page, server) {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  for (const n of ['Orçamento anual', 'Reunião de equipa', 'Receitas']) {
    await page.request.post(server.base + '/api/docs', { data: { path: `${F}/${n}`, content: `# ${n}\n\nTexto.\n` }, ...h(server) });
  }
  await page.reload();
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
}

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('Ctrl+P: procura aproximada sem acentos, Enter abre num separador fixo', async ({ page, server }) => {
  await setup(page, server);
  await page.keyboard.press('Control+p');
  await expect(page.locator('#quick')).toBeVisible();
  await expect(page.locator('#quickInput')).toBeFocused();
  // letras por ordem, sem acentos: "orcam" → "Orçamento anual"
  await page.keyboard.type('orcam');
  await expect(selected(page).locator('.q-name')).toHaveText('Orçamento anual');
  await expect(selected(page).locator('mark')).toHaveText('Orçam');
  await page.keyboard.press('Enter');
  await expect(page.locator('#quick')).toBeHidden();
  await expect(page.locator('#docTitle')).toHaveValue('Orçamento anual');
  await expect(page.locator(`.doctab[data-path="${F}/Orçamento anual"]`)).not.toHaveClass(/preview/);
  // aproximada: "rde" → "Reunião de equipa" antes de "Receitas"
  await page.keyboard.press('Control+p');
  await page.keyboard.type('reu eq');
  await expect(selected(page).locator('.q-name')).toHaveText('Reunião de equipa');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page.locator('#docTitle')).toHaveValue('Reunião de equipa');
});

test('sem pesquisa mostra os recentes; Esc fecha; clicar num resultado abre', async ({ page, server }) => {
  await setup(page, server);
  for (const n of ['Receitas', 'Orçamento anual']) {
    await page.keyboard.press('Control+p');
    await page.keyboard.type(n);
    await page.keyboard.press('Enter');
    await expect(page.locator('#docTitle')).toHaveValue(n);
  }
  await page.click('#quickBtn');
  await expect(page.locator('#quickList .q-section')).toHaveText('Recentes');
  // o atual não aparece; o anterior vem primeiro
  await expect(opt(page).first().locator('.q-name')).toHaveText('Receitas');
  await page.keyboard.press('Escape');
  await expect(page.locator('#quick')).toBeHidden();
  await page.keyboard.press('Control+p');
  await opt(page).filter({ hasText: 'Receitas' }).first().click();
  await expect(page.locator('#docTitle')).toHaveValue('Receitas');
});

test('criar um documento novo com o nome escrito', async ({ page, server }) => {
  await setup(page, server);
  await page.keyboard.press('Control+p');
  await page.keyboard.type(`${F}/Ideias para o verão`);
  const create = opt(page).filter({ hasText: 'Criar' });
  await expect(create).toHaveCount(1);
  await create.click();
  await expect(page.locator('#docTitle')).toHaveValue('Ideias para o verão');
  await expect(page.locator('.cm-content')).toContainText('# Ideias para o verão');
  const doc = await (await page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/Ideias para o verão`))).json();
  expect(doc.content).toBe('# Ideias para o verão\n\n');
});

test('comandos: Ctrl+Shift+P ou ">", com procura aproximada', async ({ page, server }) => {
  await setup(page, server);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.keyboard.press('Control+Shift+P');
  await expect(page.locator('#quickInput')).toHaveValue('>');
  await expect(page.locator('#quickList .q-section')).toHaveText('Comandos');
  await page.keyboard.type('tema');
  await expect(selected(page).locator('.q-name')).toHaveText('Tema escuro');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // ">" escrito à mão também passa para comandos
  await page.keyboard.press('Control+p');
  await page.keyboard.type('>vista ler');
  await page.keyboard.press('Enter');
  await expect(page.locator('body')).toHaveAttribute('data-view', 'read');
  await page.keyboard.press('Control+p');
  await page.keyboard.type('>tema');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});
