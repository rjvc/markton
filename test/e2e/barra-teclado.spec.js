'use strict';
// A barra de formatação por cima do teclado do ecrã (telemóvel). O browser dos testes não tem teclado: simula-se o
// que está à vista (visualViewport) a encolher, como faz o Chrome do Android ao abrir o teclado, e a deslocar-se para
// baixo (offsetTop), como ele faz quando se escreve perto do fundo da nota. A barra tem de ficar toda dentro do que
// está à vista, e o cursor por cima dela. No computador, a barra fica onde sempre esteve: fixa por cima do editor.
const { test, expect, loginOk, login, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'BarraTeclado';
const LINHAS = Array.from({ length: 60 }, (_, i) => `linha ${i + 1}`);
const NOTA = '# Nota longa\n\n' + LINHAS.join('\n\n') + '\n';
const h = (server) => ({ headers: { Origin: server.base } });
const put = (request, server, name) => request.post(server.base + '/api/docs', { data: { path: `${F}/${name}`, content: NOTA }, ...h(server) });
const open = async (page, server, name) => {
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/${name}`));
  await expect(page.locator('#docTitle')).toHaveValue(name);
};
const bar = (page) => page.locator('#fmtBar');
const line = (page, text) => page.locator('.editor-pane .cm-line', { hasText: new RegExp(`^${text}$`) });
const box = (loc) => loc.evaluate((n) => { const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; });

// O que está à vista, simulado antes de a app arrancar: a app ouve o resize e o scroll deste visualViewport.
// window.__teclado(altura, offsetTop) põe o que está à vista com esta altura, deslocado offsetTop para baixo
const VISTA = () => {
  const vv = window.visualViewport;
  const s = { height: null, top: 0 };
  Object.defineProperty(vv, 'height', { configurable: true, get: () => (s.height === null ? window.innerHeight : s.height) });
  Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => s.top });
  Object.defineProperty(vv, 'pageTop', { configurable: true, get: () => window.scrollY + s.top });
  window.__teclado = (height, top = 0) => {
    s.height = height;
    s.top = top;
    vv.dispatchEvent(new Event('resize'));
    vv.dispatchEvent(new Event('scroll'));
  };
};
const teclado = (page, height, top = 0) => page.evaluate(([hh, t]) => window.__teclado(hh, t), [height, top]);
const vista = (page) => page.evaluate(() => ({ top: visualViewport.offsetTop, bottom: visualViewport.offsetTop + visualViewport.height }));

// A barra está à vista e toda dentro do que está à vista (com o teclado por baixo)
async function dentro(page, msg) {
  await expect(bar(page), msg).toBeVisible();
  await expect.poll(async () => {
    const [b, v] = [await box(bar(page)), await vista(page)];
    return b.top >= v.top - 0.5 && b.bottom <= v.bottom + 0.5 ? 'dentro' : `barra ${b.top}–${b.bottom}, à vista ${v.top}–${v.bottom}`;
  }, { message: msg }).toBe('dentro');
}

test.beforeAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
});
test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('telemóvel (390 px): com o teclado aberto, a barra fica toda dentro do que está à vista, mesmo com a vista deslocada', async ({ browser, server }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript(VISTA);
  const page = await ctx.newPage();
  await login(page, server);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await expect(page.locator('#startPage .start-head')).toBeVisible();
  await put(page.request, server, 'Longa');
  await open(page, server, 'Longa');
  await page.locator('.seg button[data-mode="write"]').tap();
  await line(page, 'linha 3').tap();
  await expect(bar(page)).toHaveClass(/docked/);

  // o teclado abre: ficam 500 px à vista, em cima
  await teclado(page, 500);
  await dentro(page, 'teclado aberto, vista em cima');
  await expect(page.locator('body')).toHaveClass(/kb-open/);

  // o Chrome do Android desloca a vista para baixo para mostrar o cursor, perto do fundo: a barra vai com ela e não
  // desaparece (o teclado continua aberto), por pouco ou por muito que a vista desça (no máximo 844 − 500 = 344)
  for (const top of [150, 300, 344]) {
    await teclado(page, 500, top);
    await dentro(page, `vista deslocada ${top} px para baixo`);
    await expect(page.locator('body'), `vista deslocada ${top} px`).toHaveClass(/kb-open/);
  }

  // a vista volta para cima, com o teclado aberto
  await teclado(page, 500, 0);
  await dentro(page, 'vista de volta ao topo');

  // escreve-se perto do fundo: o editor vai até ao fundo do ecrã, por baixo do teclado, mas a linha do cursor fica
  // por cima da barra, à vista (sem isso, era o Chrome que deslocava a página toda para a mostrar)
  await page.keyboard.press('Control+End');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Enter');
  await page.keyboard.type('fim');
  await expect.poll(async () => {
    const [c, b] = [await box(page.locator('.editor-pane .cm-activeLine')), await box(bar(page))];
    return c.bottom <= b.top + 0.5 ? 'por cima da barra' : `cursor ${c.top}–${c.bottom}, barra ${b.top}–${b.bottom}`;
  }).toBe('por cima da barra');

  // o teclado fecha com o cursor ainda no texto (o «voltar» do Android): a barra sai com ele; e volta com ele
  await teclado(page, 844, 0);
  await expect(bar(page)).toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/kb-open/);
  await teclado(page, 500, 0);
  await dentro(page, 'teclado aberto outra vez');
  await ctx.close();
});

test('computador (1440 px): a barra continua fixa por cima do editor, no mesmo sítio, e o visualViewport não a mexe', async ({ browser, server }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(VISTA);
  const page = await ctx.newPage();
  await loginOk(page, server);
  await put(page.request, server, 'Computador');
  await open(page, server, 'Computador');
  await page.locator('.seg button[data-mode="write"]').click();
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).not.toHaveClass(/docked/);
  await line(page, 'linha 3').click();

  // o sítio de sempre: no fluxo da página (não flutua), por baixo da barra do topo, colada ao editor e com a largura
  // dele
  const antes = await box(bar(page));
  const topo = await box(page.locator('header.bar'));
  const host = await box(page.locator('#editorHost'));
  const pane = await box(page.locator('.editor-pane'));
  expect(await bar(page).evaluate((n) => getComputedStyle(n).position)).toBe('static');
  expect(antes.top).toBeGreaterThanOrEqual(topo.bottom);
  expect(antes.top).toBeLessThan(topo.bottom + 60);
  expect(Math.abs(host.top - antes.bottom)).toBeLessThan(4);
  expect(antes.left).toBe(pane.left);
  expect(antes.width).toBe(pane.width);
  expect(antes.height).toBeLessThanOrEqual(40);

  // o que está à vista encolhe e desloca-se (ex.: zoom com dois dedos no trackpad): a barra não sai do sítio
  await teclado(page, 500, 200);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await box(bar(page))).toEqual(antes);
  await expect(page.locator('body')).not.toHaveClass(/kb-open/);
  await teclado(page, 900, 0);
  expect(await box(bar(page))).toEqual(antes);
  await ctx.close();
});
