'use strict';
const { test, expect, login, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

// Num ecrã de toque, ou com a lista em gaveta (ecrãs estreitos), um toque abre logo num separador fixo:
// a pré-visualização (separador em itálico, reaproveitado) só existe com rato e com a lista ao lado.
const F = 'Toque';
const h = (server) => ({ headers: { Origin: server.base } });
const row = (name) => `.doc-row[data-path="${F}/${name}"]:not([data-fav])`;
const tab = (name) => `.doctab[data-path="${F}/${name}"]`;
const title = (page) => page.locator('#docTitle');
const tabNames = (page) => page.locator('.doctab .doctab-name').allTextContents();
const fixed = async (page, name) => {
  await expect(page.locator(tab(name))).toHaveCount(1);
  await expect(page.locator(tab(name))).not.toHaveClass(/preview/);
};
const drawerOpen = (page) => page.evaluate(() => document.body.classList.contains('drawer-open'));

test.beforeAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  const docs = {
    Alfa: '# Alfa\n\nVer [[Beta]] e [[Gama]].\n',
    Beta: '# Beta\n\nTexto de Beta, com a palavra pirilampo.\n',
    Gama: '# Gama\n\nTexto de Gama.\n',
    Delta: '# Delta\n\nAponta para [[Alfa]].\n',
    Epsilon: '# Epsilon\n\nTexto de Epsilon.\n'
  };
  for (const [n, content] of Object.entries(docs)) await request.post(server.base + '/api/docs', { data: { path: `${F}/${n}`, content }, ...h(server) });
});
test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

// Começa só com Alfa aberto (num separador fixo), no modo Ler
async function start(page, server, { saved = null } = {}) {
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Alfa`));
  await expect(title(page)).toHaveValue('Alfa');
  await page.evaluate(([p, s]) => localStorage.setItem('markton:separadores', JSON.stringify(s || { paths: [p], active: p })), [`${F}/Alfa`, saved]);
  await page.reload();
  await expect(title(page)).toHaveValue('Alfa');
  await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('#preview a.wikilink', { hasText: 'Beta' })).toBeVisible();
}
async function touchPage(browser, server, viewport) {
  const ctx = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, server);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await expect(page.locator('#startPage .start-head')).toBeVisible(); // a app acabou de arrancar (ver modos.spec.js)
  return { ctx, page };
}
async function showFolder(page) {
  if (!(await page.locator(row('Beta')).isVisible())) await page.locator(`.folder-row[data-path="${F}"]`).click();
  await expect(page.locator(row('Beta'))).toBeVisible();
}

test('telemóvel: um toque abre logo num separador fixo (lista, ligação, pesquisa, referência e abrir rápido)', async ({ browser, server }) => {
  const { ctx, page } = await touchPage(browser, server, { width: 390, height: 780 });
  await start(page, server);
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);

  // Lista (na gaveta): um toque abre fixo e a gaveta fecha-se
  await page.tap('#openDrawer');
  await showFolder(page);
  await page.tap(row('Beta'));
  await expect(title(page)).toHaveValue('Beta');
  await fixed(page, 'Beta');
  await expect.poll(() => drawerOpen(page)).toBe(false);
  // Outro toque não ocupa o lugar do anterior: fica mais um separador
  await page.tap('#openDrawer');
  await page.tap(row('Gama'));
  await expect(title(page)).toHaveValue('Gama');
  await fixed(page, 'Gama');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Beta', 'Gama']);
  await expect.poll(() => drawerOpen(page)).toBe(false);

  // Resultado da pesquisa
  await page.tap('#openDrawer');
  await page.fill('#search', 'Epsilon');
  await expect(page.locator(row('Gama'))).toHaveCount(0);
  await page.tap(row('Epsilon'));
  await expect(title(page)).toHaveValue('Epsilon');
  await fixed(page, 'Epsilon');
  await expect.poll(() => drawerOpen(page)).toBe(false);
  await page.tap('#openDrawer');
  await page.fill('#search', '');
  await page.tap('#closeDrawer');

  // Ligação [[ ]] no texto: fechar Beta e Gama e segui-las a partir de Alfa
  for (const n of ['Beta', 'Gama']) await page.locator(`${tab(n)} .doctab-close`).tap();
  await page.locator(`${tab('Alfa')} .doctab-btn`).tap();
  await expect(title(page)).toHaveValue('Alfa');
  await page.locator('#preview a.wikilink', { hasText: 'Beta' }).tap();
  await expect(title(page)).toHaveValue('Beta');
  await fixed(page, 'Beta');
  await page.locator(`${tab('Alfa')} .doctab-btn`).tap();
  await expect(title(page)).toHaveValue('Alfa');
  await page.locator('#preview a.wikilink', { hasText: 'Gama' }).tap();
  await expect(title(page)).toHaveValue('Gama');
  await fixed(page, 'Gama');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Gama', 'Beta', 'Epsilon']);

  // Referência no painel «Sobre esta nota» (Delta aponta para Alfa)
  await page.locator(`${tab('Alfa')} .doctab-btn`).tap();
  await expect(title(page)).toHaveValue('Alfa');
  await page.tap('#moreBtn');
  await page.locator('#moreMenu [data-action="info"]').tap();
  await page.locator('#backlinkList button', { hasText: 'Delta' }).tap();
  await expect(title(page)).toHaveValue('Delta');
  await fixed(page, 'Delta');
  await expect(page.locator('#infoPane')).not.toBeInViewport();

  // Abrir rápido
  await page.locator(`${tab('Beta')} .doctab-close`).tap();
  await page.tap('#moreBtn');
  await page.locator('#moreMenu [data-action="quick"]').tap();
  await page.fill('#quickInput', 'Beta');
  await page.locator('#quickList [role="option"]', { hasText: 'Beta' }).first().tap();
  await expect(title(page)).toHaveValue('Beta');
  await fixed(page, 'Beta');
  await expect(page.locator('.doctab.preview')).toHaveCount(0);

  // Ficam fixos também depois de recarregar
  await page.reload();
  await expect(title(page)).toHaveValue('Beta');
  await expect(page.locator('.doctab')).toHaveCount(5);
  await expect(page.locator('.doctab.preview')).toHaveCount(0);
  await ctx.close();
});

test('telemóvel: um separador que tinha ficado em pré-visualização abre fixo', async ({ browser, server }) => {
  const { ctx, page } = await touchPage(browser, server, { width: 390, height: 780 });
  const saved = { paths: [`${F}/Alfa`, `${F}/Beta`], active: `${F}/Alfa`, preview: `${F}/Beta` };
  await start(page, server, { saved });
  await expect(page.locator('.doctab')).toHaveCount(2);
  await expect(page.locator('.doctab.preview')).toHaveCount(0);
  // e o próximo documento não lhe ocupa o lugar
  await page.locator('#preview a.wikilink', { hasText: 'Gama' }).tap();
  await expect(title(page)).toHaveValue('Gama');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Gama', 'Beta']);
  await ctx.close();
});

test('tablet (toque, com a lista ao lado): um toque abre logo num separador fixo', async ({ browser, server }) => {
  const { ctx, page } = await touchPage(browser, server, { width: 1024, height: 768 });
  await start(page, server);
  // a lista está à vista, sem gaveta
  await expect(page.locator('#openDrawer')).toBeHidden();
  await showFolder(page);
  await page.tap(row('Beta'));
  await expect(title(page)).toHaveValue('Beta');
  await fixed(page, 'Beta');
  await page.tap(row('Gama'));
  await expect(title(page)).toHaveValue('Gama');
  await fixed(page, 'Gama');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Beta', 'Gama']);
  // ligação no texto
  await page.locator(`${tab('Gama')} .doctab-close`).tap();
  await page.locator(`${tab('Alfa')} .doctab-btn`).tap();
  await expect(title(page)).toHaveValue('Alfa');
  await page.locator('#preview a.wikilink', { hasText: 'Gama' }).tap();
  await expect(title(page)).toHaveValue('Gama');
  await fixed(page, 'Gama');
  await ctx.close();
});

test('janela estreita com rato (lista em gaveta): um clique abre logo num separador fixo', async ({ page, server }) => {
  await page.setViewportSize({ width: 800, height: 800 });
  await loginOk(page, server);
  await start(page, server);
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(false);
  await page.click('#openDrawer');
  await showFolder(page);
  await page.click(row('Beta'));
  await expect(title(page)).toHaveValue('Beta');
  await fixed(page, 'Beta');
  await expect.poll(() => drawerOpen(page)).toBe(false);
  await page.click('#openDrawer');
  await page.click(row('Gama'));
  await expect(title(page)).toHaveValue('Gama');
  await fixed(page, 'Gama');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Beta', 'Gama']);
  // ligação no texto
  await page.click(`${tab('Gama')} .doctab-close`);
  await page.click(`${tab('Alfa')} .doctab-btn`);
  await expect(title(page)).toHaveValue('Alfa');
  await page.locator('#preview a.wikilink', { hasText: 'Gama' }).click();
  await expect(title(page)).toHaveValue('Gama');
  await fixed(page, 'Gama');
});

test('computador (rato, lista ao lado): continua a abrir em pré-visualização; duplo clique e abrir rápido fixam', async ({ page, server }) => {
  await loginOk(page, server);
  await start(page, server);
  await showFolder(page);
  const preview = async (name) => { await expect(title(page)).toHaveValue(name); await expect(page.locator(tab(name))).toHaveClass(/preview/); };

  // Lista: um clique pré-visualiza e o seguinte ocupa o mesmo separador
  await page.click(row('Beta'));
  await preview('Beta');
  await page.click(row('Gama'));
  await preview('Gama');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Gama']);

  // Ligação [[ ]]
  await page.click(`${tab('Alfa')} .doctab-btn`);
  await expect(title(page)).toHaveValue('Alfa');
  await page.locator('#preview a.wikilink', { hasText: 'Beta' }).click();
  await preview('Beta');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Beta']);

  // Resultado da pesquisa
  await page.fill('#search', 'Epsilon');
  await expect(page.locator(row('Gama'))).toHaveCount(0);
  await page.click(row('Epsilon'));
  await preview('Epsilon');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Epsilon']);
  await page.fill('#search', '');

  // Referência no painel «Sobre esta nota»
  await page.click(`${tab('Alfa')} .doctab-btn`);
  await expect(title(page)).toHaveValue('Alfa');
  await page.locator('#backlinkList button', { hasText: 'Delta' }).click();
  await preview('Delta');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Delta']);

  // Duplo clique na lista e abrir rápido abrem fixo, como antes
  await showFolder(page);
  await page.dblclick(row('Gama'));
  await expect(title(page)).toHaveValue('Gama');
  await fixed(page, 'Gama');
  await page.keyboard.press('Control+p');
  await page.fill('#quickInput', 'Beta');
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveValue('Beta');
  await fixed(page, 'Beta');
  await expect(page.locator(tab('Delta'))).toHaveClass(/preview/);

  // Ao estreitar a janela (a lista passa a gaveta), o que estava em pré-visualização fica fixo
  await page.setViewportSize({ width: 800, height: 800 });
  await expect(page.locator('.doctab.preview')).toHaveCount(0);
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Delta', 'Gama', 'Beta']);
});
