'use strict';
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'Embutir';
const h = (server) => ({ headers: { Origin: server.base } });
const title = (page) => page.locator('#docTitle');
const filler = Array.from({ length: 40 }, (_, i) => `Linha de enchimento ${i + 1}.`).join('\n\n');

const DOCS = {
  Alvo: `# Alvo\n\nIntro.\n\n## Secção A\n\nConteúdo A.\n\n### Sub\n\nSub A.\n\n${filler}\n\n## Secção B\n\nConteúdo B.\n\n${filler}\n`,
  Fonte: '# Fonte\n\nVer [[Alvo#Secção B]] e [[#Fim]].\n\n![[Alvo#Secção A]]\n\n![[Alvo#Secção B]]\n\n![[Nada]]\n\n' + filler + '\n\n## Fim\n\nfim.\n\n' + filler + '\n',
  Ciclo: '# Ciclo\n\n![[Ciclo2]]\n',
  Ciclo2: 'Antes.\n\n![[Ciclo]]\n'
};

async function setup(page, server, open) {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  for (const [name, content] of Object.entries(DOCS)) {
    await page.request.post(server.base + '/api/docs', { data: { path: `${F}/${name}`, content }, ...h(server) });
  }
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/${open}`));
  await expect(title(page)).toHaveValue(open);
  await page.locator('.seg button[data-mode="split"]').click();
}

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('notas embutidas: secções, inexistentes, e o índice só com os títulos desta nota', async ({ page, server }) => {
  await setup(page, server, 'Fonte');
  const embeds = page.locator('#preview .embed');
  await expect(embeds).toHaveCount(2);
  await expect(embeds.nth(0).locator('.embed-title')).toHaveText('Alvo › Secção A');
  await expect(embeds.nth(0).locator('.embed-body')).toContainText('Conteúdo A.');
  await expect(embeds.nth(0).locator('.embed-body')).toContainText('Sub A.');
  await expect(embeds.nth(0).locator('.embed-body')).not.toContainText('Conteúdo B.');
  await expect(embeds.nth(1).locator('.embed-body')).toContainText('Conteúdo B.');
  await expect(embeds.nth(1).locator('.embed-body')).not.toContainText('Intro.');
  await expect(page.locator('#preview .wikilink.missing', { hasText: 'Nada' })).toHaveCount(1);
  // o índice está no painel «Sobre esta nota», à direita
  await expect(page.locator('#outline button')).toHaveText(['Fonte', 'Fim']);
});

test('[[Nota#Título]] abre a nota no título; [[#Título]] salta dentro desta', async ({ page, server }) => {
  await setup(page, server, 'Fonte');
  await expect(page.locator('#preview a.wikilink', { hasText: 'Alvo › Secção B' }).first()).toBeVisible();
  await page.locator('#preview p a.wikilink', { hasText: 'Alvo › Secção B' }).click();
  await expect(title(page)).toHaveValue('Alvo');
  await expect(page.locator('#preview h2', { hasText: 'Secção B' })).toBeInViewport();
  await expect(page.locator('#preview h1', { hasText: 'Alvo' })).not.toBeInViewport();

  await page.click('#navBack');
  await expect(title(page)).toHaveValue('Fonte');
  await page.locator('#preview p a.wikilink', { hasText: 'Fim' }).click();
  await expect(page.locator('#preview h2', { hasText: 'Fim' })).toBeInViewport();
  await expect(title(page)).toHaveValue('Fonte');
});

test('uma nota embutida em si própria não se repete', async ({ page, server }) => {
  await setup(page, server, 'Ciclo');
  const outer = page.locator('#preview > .embed');
  await expect(outer.locator('> .embed-body')).toContainText('Antes.');
  await expect(outer.locator('.embed-note')).toHaveText('Esta nota já está embutida aqui (não se repete).');
});

test('autocompletar os títulos de [[Nota#…]] e nota embutida no texto formatado', async ({ page, server }) => {
  await setup(page, server, 'Ciclo');
  await page.click('.cm-content');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n\nVer [[Alvo#Sec');
  const tip = page.locator('.cm-tooltip-autocomplete');
  await expect(tip).toContainText('Secção A');
  await expect(tip).toContainText('Secção B');
  await tip.locator('li', { hasText: 'Secção A' }).click();
  await expect(page.locator('.cm-content')).toContainText('[[Alvo#Secção A]]');
  await page.click('.cm-content');

  // texto formatado: a linha ![[Ciclo2]] mostra a nota desenhada quando o cursor não está nela
  await page.keyboard.press('Control+Shift+L');
  await page.keyboard.press('Control+End');
  await expect(page.locator('.cm-lp-block > .embed')).toHaveCount(1);
  await expect(page.locator('.cm-lp-block .embed-body').first()).toContainText('Antes.');
  await page.keyboard.press('Control+Shift+L');
});
