'use strict';
// Barra do topo em ecrãs estreitos: o título tem o espaço todo, os modos (Markdown | Formatado | Ler) são só ícones
// e o resto (pasta, favoritos, abrir rápido, «Sobre a nota») passa para o menu ⋯. Mais em modos.spec.js.
const { test, expect, loginOk, login, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'BarraTopo';
const NAME = 'Viagem a Lisboa em março';
const h = (server) => ({ headers: { Origin: server.base } });
const url = (server) => server.base + '/#' + encodeURIComponent(`${F}/${NAME}`);
const rect = (loc) => loc.evaluate((n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; });

async function phone(browser, server, width = 387) {
  const ctx = await browser.newContext({ viewport: { width, height: 760 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, server);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await expect(page.locator('#startPage .start-head')).toBeVisible(); // a app acabou de arrancar (ver modos.spec.js)
  return { ctx, page };
}

test.beforeAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await request.post(server.base + '/api/docs', { data: { path: `${F}/${NAME}`, content: `# ${NAME}\n\n## Etapas\n\ntexto\n` }, ...h(server) });
});
test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('telemóvel: o título lê-se, os modos cabem em ícones e nada se sobrepõe', async ({ browser, server }) => {
  const { ctx, page } = await phone(browser, server);
  await page.goto(url(server));
  await expect(page.locator('#docTitle')).toHaveValue(NAME);

  // o que saiu da barra
  for (const sel of ['#crumb', '#favBtn', '#quickBtn', '#infoBtn']) await expect(page.locator(sel), sel).toBeHidden();
  // o título fica com espaço para se perceber (antes viam-se uma ou duas letras)
  expect((await rect(page.locator('#docTitle'))).width).toBeGreaterThan(130);
  // Markdown | Formatado | Ler, sem o «lado a lado»
  await expect.poll(() => page.locator('.bar .seg button:visible').evaluateAll((bs) => bs.map((b) => b.dataset.mode))).toEqual(['write', 'live', 'read']);

  // os elementos visíveis da barra seguem-se sem se sobreporem e cabem no ecrã
  const parts = [];
  for (const sel of ['#openDrawer', '#docTitle', '.bar > .seg', '#moreBtn']) parts.push(await rect(page.locator(sel)));
  for (let i = 1; i < parts.length; i++) expect(parts[i].left, 'sem sobreposição').toBeGreaterThanOrEqual(parts[i - 1].right - 0.5);
  expect(parts.at(-1).right).toBeLessThanOrEqual(387);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(387);

  // mudar de modo continua a funcionar
  await page.locator('.seg button[data-mode="read"]').tap();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'read');
  await expect(page.locator('.seg button[data-mode="read"]')).toHaveAttribute('aria-pressed', 'true');
  await ctx.close();
});

test('telemóvel: «Sobre a nota» e abrir rápido estão no menu ⋯ (o texto formatado está no seletor)', async ({ browser, server }) => {
  const { ctx, page } = await phone(browser, server);
  await page.goto(url(server));
  await expect(page.locator('#docTitle')).toHaveValue(NAME);
  const menu = page.locator('#moreMenu');

  await page.tap('#moreBtn');
  await menu.locator('[data-action="info"]').tap();
  await expect(page.locator('#infoPane')).toBeInViewport();
  await expect(page.locator('#outline button')).toHaveText([NAME, 'Etapas']);
  await page.tap('#infoClose');
  await expect(page.locator('#infoPane')).not.toBeInViewport();

  // o texto formatado já não está no menu: é o modo Formatado do seletor
  await page.tap('#moreBtn');
  await expect(menu.locator('[data-action="live"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.locator('.seg button[data-mode="live"]').tap();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'read');
  await expect(page.locator('body')).toHaveClass(/\blive\b/);
  await page.locator('.seg button[data-mode="read"]').tap();
  await expect(page.locator('body')).not.toHaveClass(/\blive\b/);

  await page.tap('#moreBtn');
  await menu.locator('[data-action="quick"]').tap();
  await expect(page.locator('#quick')).toBeVisible();
  await page.keyboard.press('Escape');

  // no Início não há documento: a lupa continua na barra e o menu não mostra o que é da nota
  await page.goto(server.base + '/');
  await expect(page.locator('#quickBtn')).toBeVisible();
  await page.tap('#moreBtn');
  await expect(menu).toBeVisible();
  for (const a of ['info', 'quick']) await expect(menu.locator(`[data-action="${a}"]`)).toBeHidden();
  await ctx.close();
});

test('telemóvel muito estreito (320 px): a barra continua a caber', async ({ browser, server }) => {
  const { ctx, page } = await phone(browser, server, 320);
  await page.goto(url(server));
  await expect(page.locator('#docTitle')).toHaveValue(NAME);
  expect((await rect(page.locator('#docTitle'))).width).toBeGreaterThan(70);
  expect((await rect(page.locator('#moreBtn'))).right).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await ctx.close();
});

test('ecrã largo: a barra fica como estava e o menu não duplica os botões', async ({ page, server }) => {
  await loginOk(page, server);
  await page.goto(url(server));
  await expect(page.locator('#docTitle')).toHaveValue(NAME);
  await expect(page.locator('#crumb')).toHaveText(F + ' /');
  for (const sel of ['#favBtn', '#quickBtn', '#infoBtn']) await expect(page.locator(sel), sel).toBeVisible();
  await expect.poll(() => page.locator('.bar .seg button:visible').evaluateAll((bs) => bs.map((b) => b.dataset.mode))).toEqual(['write', 'split', 'live', 'read']);
  await page.click('#moreBtn');
  await expect(page.locator('#moreMenu [data-action="rename"]')).toBeVisible();
  for (const a of ['info', 'quick']) await expect(page.locator(`#moreMenu [data-action="${a}"]`)).toBeHidden();
  await page.keyboard.press('Escape');
});
