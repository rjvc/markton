'use strict';
// Abrir a app a partir de outro site ou de outra app (ligação, atalho, PWA lançada pelo sistema): o cookie da
// sessão (SameSite=Strict) não vem nessa navegação. Com sessão válida, não se volta a pedir nada.
const { test, expect, loginOk, login, logoutUi } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const h = (server) => ({ headers: { Origin: server.base } });
// localhost e 127.0.0.1 são sites diferentes: uma ligação de um para o outro é uma navegação vinda de fora
async function openFromElsewhere(page, server, target) {
  await page.goto(`http://127.0.0.1:${server.port}/healthz`);
  await page.evaluate((u) => { const a = document.createElement('a'); a.href = u; a.id = 'fora'; a.textContent = 'abrir'; document.body.append(a); }, target);
  await page.click('#fora');
}

test('com sessão válida, abrir a app vindo de outro site entra direto (e na nota do endereço)', async ({ page, server }) => {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/docs', { data: { path: 'Vinda de fora', content: '# Vinda de fora\n\ntexto\n' }, ...h(server) });
  const prompts = [];
  page.on('request', (r) => { if (/\/api\/login\/(passkey|codigo)|\/api\/login$/.test(new URL(r.url()).pathname)) prompts.push(r.url()); });

  await openFromElsewhere(page, server, server.base + '/');
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
  expect(new URL(page.url()).pathname).toBe('/');

  await openFromElsewhere(page, server, server.base + '/#' + encodeURIComponent('Vinda de fora'));
  await expect(page.locator('#docTitle')).toHaveValue('Vinda de fora');
  expect(prompts, 'não se pediu password, código nem passkey').toEqual([]);

  // e os pedidos de dados vindos de outro site continuam sem sessão
  const r = await page.request.get(server.base + '/api/login/estado');
  expect((await r.json()).session).toBe(true);
});

test('sem sessão, o login aparece normalmente (e não fica às voltas)', async ({ page, server }) => {
  await loginOk(page, server);
  await logoutUi(page);
  await page.waitForURL(/\/login/);
  await expect(page.locator('#loginForm')).toBeVisible();
  await openFromElsewhere(page, server, server.base + '/');
  await page.waitForURL(/\/login/);
  await expect(page.locator('#loginForm')).toBeVisible();
  await expect(page.locator('#user')).toBeVisible();
  expect((await (await page.request.get(server.base + '/api/login/estado')).json()).session).toBe(false);
  // entrar continua a funcionar
  await login(page, server);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
});
