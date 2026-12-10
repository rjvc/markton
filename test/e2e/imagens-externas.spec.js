'use strict';
// Imagens de outros sites nas notas: sempre, pedir (botão no lugar da imagem; por omissão) ou nunca.
// Servidor próprio: a opção vale para a app inteira e mudava o que os outros ficheiros veem.
const { ownServerTest, expect, loginOk, USER, PASS } = require('./fixtures');
const test = ownServerTest();

test.describe.configure({ mode: 'serial' });

const SITE = 'https://imagens.exemplo.test';
const NOTA = [
  '# Imagens', '',
  `![gato](${SITE}/gato.png)`, '',
  'texto no meio', '',
  `<img src="${SITE}/cao.png" alt="cão" srcset="${SITE}/cao-2x.png 2x">`, '',
  `<div class="fundo" style="background:url(${SITE}/fundo.png)">com fundo</div>`, '',
  '| A |', '|---|', `| ![tabela](${SITE}/tabela.png) |`, ''
].join('\n');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const h = (server) => ({ headers: { Origin: server.base } });

// Regista os pedidos ao outro site (respondidos aqui, sem rede)
async function watch(page) {
  const asked = [];
  await page.route(SITE + '/**', (route) => { asked.push(new URL(route.request().url()).pathname); route.fulfill({ status: 200, contentType: 'image/png', body: PNG }); });
  return asked;
}
const setMode = (page, server, imagens) => page.request.put(server.base + '/api/config', { data: { imagens }, ...h(server) });
// O servidor é partilhado com outros ficheiros: no fim, a opção volta ao valor por omissão e a nota sai
test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.put(server.base + '/api/config', { data: { imagens: 'pedir' }, ...h(server) });
  await request.delete(server.base + '/api/docs/Imagens', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

const open = async (page, server) => {
  await page.goto(server.base + '/#Imagens');
  await page.reload();
  await expect(page.locator('#docTitle')).toHaveValue('Imagens');
};

test('por omissão pede antes de carregar; com «sempre», as imagens carregam', async ({ page, server }) => {
  const asked = await watch(page);
  await loginOk(page, server);
  await page.request.post(server.base + '/api/docs', { data: { path: 'Imagens', content: NOTA }, ...h(server) });
  await open(page, server);
  // por omissão: «Pedir» (uma imagem de outro site diria a esse site quando a nota é aberta)
  await expect(page.locator('#preview button.img-ext').first()).toBeVisible();
  await page.waitForTimeout(300);
  expect(asked, 'nenhum pedido ao outro site').toEqual([]);
  expect((await setMode(page, server, 'sempre')).ok()).toBe(true);
  await open(page, server);
  await expect(page.locator('#preview img[alt="gato"]')).toBeVisible();
  await expect(page.locator('#preview .img-ext')).toHaveCount(0);
  await expect.poll(() => asked.includes('/gato.png')).toBe(true);
});

test('pedir: um botão no lugar de cada imagem, nenhum pedido ao outro site até se clicar', async ({ page, server }) => {
  const asked = await watch(page);
  await loginOk(page, server);
  expect((await setMode(page, server, 'pedir')).ok()).toBe(true);
  await open(page, server);
  const p = page.locator('#preview');
  await expect(p.locator('button.img-ext')).toHaveCount(3);
  await expect(p.locator('button.img-ext').first()).toHaveText('Mostrar imagem de imagens.exemplo.test');
  await expect(p.locator('img')).toHaveCount(0);
  // o fundo em style e o srcset também não pedem nada
  await expect(p.locator('.fundo')).not.toHaveAttribute('style');
  // texto formatado: o mesmo, dentro do editor
  await page.locator('.seg button[data-mode="live"]').click();
  await expect(page.locator('.seg button[data-mode="live"]')).toHaveAttribute('aria-pressed', 'true');
  const ed = page.locator('.editor-pane');
  await expect(ed.locator('button.img-ext').first()).toBeVisible();
  await page.waitForTimeout(500);
  expect(asked, 'nenhum pedido antes de clicar').toEqual([]);
  // clicar mostra as imagens (e continuam à vista ao voltar a desenhar)
  await ed.locator('button.img-ext').first().click();
  await expect(ed.locator('img.cm-lp-img').first()).toBeVisible();
  await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('.seg button[data-mode="read"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(p.locator('img[alt="gato"]')).toBeVisible();
  await expect(p.locator('img[alt="tabela"]')).toBeVisible();
  // a que está em HTML não aparecia desenhada no editor: continua por mostrar até se clicar nela
  await expect(p.locator('button.img-ext')).toHaveCount(1);
  expect(asked).not.toContain('/cao.png');
  await p.locator('button.img-ext').click();
  await expect(p.locator('img[alt="cão"]')).toBeVisible();
  await expect(p.locator('button.img-ext')).toHaveCount(0);
  expect(asked).toContain('/gato.png');
  expect(asked.filter((a) => /fundo|2x/.test(a)), 'fundo e srcset continuam sem ser pedidos').toEqual([]);
});

test('definições: a opção muda em Editor e leitura e aplica-se logo', async ({ page, server }) => {
  await watch(page);
  await loginOk(page, server);
  await page.click('#settingsBtn');
  await page.click('.settings-link[data-section="editor"]');
  const group = page.getByRole('radiogroup', { name: 'Imagens de outros sites' });
  await expect(group.getByRole('radio', { name: 'Pedir' })).toHaveAttribute('aria-checked', 'true');
  await group.getByRole('radio', { name: 'Nunca' }).click();
  await expect.poll(async () => (await (await page.request.get(server.base + '/api/config')).json()).imagens).toBe('nunca');
});

test('nunca: fica só o aviso, sem botão, e a CSP não deixa pedir; na página pública também', async ({ page, browser, server }) => {
  const asked = await watch(page);
  await loginOk(page, server);
  await open(page, server);
  const p = page.locator('#preview');
  await expect(p.locator('span.img-ext')).toHaveCount(3);
  await expect(p.locator('span.img-ext').first()).toHaveText('Imagem de imagens.exemplo.test (não carregada)');
  await expect(p.locator('button.img-ext, img')).toHaveCount(0);
  expect((await page.request.get(server.base + '/')).headers()['content-security-policy']).toContain("img-src 'self' data: blob:;");
  const share = await (await page.request.post(server.base + '/api/docs/Imagens/partilhas', { data: { dias: 1 }, ...h(server) })).json();
  const ctx = await browser.newContext();
  const anon = await ctx.newPage();
  const askedPub = await watch(anon);
  await anon.goto(`${server.base}/p/${share.id}`);
  await expect(anon.locator('#pubDoc span.img-ext')).toHaveCount(3);
  await expect(anon.locator('#pubDoc button.img-ext, #pubDoc img')).toHaveCount(0);
  // de volta a "sempre": na página pública pede-se à mesma
  await setMode(page, server, 'sempre');
  await anon.reload();
  await expect(anon.locator('#pubDoc button.img-ext')).toHaveCount(3);
  expect(askedPub).toEqual([]);
  await anon.locator('#pubDoc button.img-ext').first().click();
  await expect(anon.locator('#pubDoc img[alt="gato"]')).toBeVisible();
  await ctx.close();
  expect(asked).toEqual([]);
});
