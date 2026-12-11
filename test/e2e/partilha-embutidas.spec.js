'use strict';
// Partilhar uma nota com as notas embutidas: a opção do diálogo (desligada por omissão), os nomes das notas que ficam
// visíveis, o aviso das embutidas novas (de depois de partilhar) e o botão que as junta; e a página pública, que
// mostra as aprovadas (só a secção, com ![[Nota#Título]]) e deixa as outras como hoje: só o nome, sem o texto.
const { test, expect, loginOk } = require('./fixtures');
const C = require('../../public/js/cifra.js');

test.describe.configure({ mode: 'serial' });

const F = 'PartilhaEmbutidasE2E'; // tudo o que aqui se cria fica nesta pasta (o servidor é partilhado com outros ficheiros)
const h = (server) => ({ headers: { Origin: server.base } });
const enc = encodeURIComponent;
const RAIZ = `${F}/Raiz Pi`;
const O = `${F}/Outras`;
const TEXTO_RAIZ = '# Raiz Pi\n\nIntro da raiz.\n\n![[Embutida Rho]]\n\n![[Seccoes Sigma#Parte B]]\n\n![[Cifrada Upsilon]]\n';
const NOTAS = {
  [RAIZ]: TEXTO_RAIZ,
  [`${O}/Embutida Rho`]: '## Rho\n\nrho-visivel-e2e\n\n![[Dentro Phi]]\n',
  [`${O}/Dentro Phi`]: 'phi-visivel-e2e\n',
  [`${O}/Seccoes Sigma`]: '# Parte A\n\nsigma-a-segredo-e2e\n\n# Parte B\n\nsigma-b-visivel-e2e\n\n# Parte C\n\nsigma-c-segredo-e2e\n',
  [`${O}/Privada Tau`]: 'tau-segredo-e2e\n'
};
// O que a página pública nunca mostra nem recebe
const SEGREDOS = [F, 'Outras', 'sigma-a-segredo-e2e', 'sigma-c-segredo-e2e', 'upsilon-segredo-e2e'];

async function preparar(page, server) {
  await loginOk(page, server);
  for (const [p, content] of Object.entries(NOTAS)) await page.request.post(server.base + '/api/docs', { data: { path: p, content }, ...h(server) });
  // uma nota cifrada embutida: nunca vai (o diálogo só diz que há uma que não pode ir)
  const cif = `${O}/Cifrada Upsilon`;
  await page.request.post(server.base + '/api/docs', { data: { path: cif, content: 'upsilon-segredo-e2e\n' }, ...h(server) });
  const d = await (await page.request.get(server.base + '/api/docs/' + enc(cif))).json();
  const { file } = await C.encrypt('upsilon-segredo-e2e\n', 'correta bateria cavalo agrafo', { path: cif, counter: 1 });
  expect((await page.request.put(server.base + '/api/docs/' + enc(cif), { data: { content: file, baseUpdated: d.updated, cifra: 'cifrar' }, ...h(server) })).status()).toBe(200);
}

async function abrirPartilha(page, server) {
  await page.goto(server.base + '/#' + enc(RAIZ));
  await expect(page.locator('#docTitle')).toHaveValue('Raiz Pi');
  await page.click('.bar-actions [data-action="share"]');
  await expect(page.locator('.share-create')).toBeVisible();
}

// Uma página anónima (sem sessão), com o que o servidor lhe envia guardado em `seen`
async function abrirPublica(browser, url, opts = {}) {
  const ctx = await browser.newContext(opts);
  const anon = await ctx.newPage();
  const seen = [];
  const problems = [];
  anon.on('response', async (r) => { if (r.url().includes('/api/publico/')) seen.push(await r.text().catch(() => '')); });
  anon.on('pageerror', (e) => problems.push(String(e)));
  anon.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await anon.goto(url);
  await expect(anon.locator('#pubTitle')).toHaveText('Raiz Pi');
  return { ctx, anon, seen, problems };
}

let url = ''; // a ligação criada no primeiro teste

test('diálogo: a opção (desligada), a lista das notas que ficam visíveis e a ligação criada com elas', async ({ page, server }) => {
  await preparar(page, server);
  await abrirPartilha(page, server);
  const opt = page.locator('#shareEmbeds');
  await expect(opt).not.toBeChecked();
  await expect(page.locator('label[for="shareEmbeds"]')).toHaveText('Incluir notas embutidas');
  await expect(page.locator('.share-embeds-new .share-embed-names')).toHaveCount(0);
  await opt.check();
  // tudo ou nada: as embutidas, também a de dentro (Phi); a cifrada não, só se diz que há uma que não pode ir
  await expect(page.locator('.share-embeds-new .share-embed-note').first()).toHaveText('Estas 3 notas embutidas também ficam visíveis:');
  await expect(page.locator('.share-embeds-new .share-embed-names li')).toHaveText(['Embutida Rho', 'Dentro Phi', 'Seccoes Sigma']);
  await expect(page.locator('.share-embeds-new')).toContainText('1 nota embutida não pode ser incluída (cifrada ou não encontrada).');
  await expect(page.locator('.share-embeds-new')).not.toContainText('Upsilon');
  await page.click('.share-create .btn');
  await expect(page.locator('.share-url').first()).toHaveValue(/\/p\/./);
  url = await page.locator('.share-url').first().inputValue();
  const item = page.locator('.share-item').first();
  await expect(item.locator(`input[id^="shareEmb-"]`)).toBeChecked();
  await expect(item.locator('.share-embed-note').first()).toHaveText('Mostra 3 notas embutidas:');
  await expect(item.locator('.share-embed-names li')).toHaveText(['Embutida Rho', 'Dentro Phi', 'Seccoes Sigma']);
  await expect(item.locator('.share-embed-new')).toHaveCount(0);
});

test('página pública: as aprovadas (a de dentro também, e só a secção de ![[Nota#Título]]); a cifrada fica só com o nome', async ({ browser }) => {
  const { ctx, anon, seen, problems } = await abrirPublica(browser, url);
  const doc = anon.locator('#pubDoc');
  const boxes = doc.locator('> .embed');
  await expect(boxes).toHaveCount(2);
  await expect(boxes.nth(0).locator('> .embed-title')).toHaveText('Embutida Rho');
  await expect(boxes.nth(0)).toContainText('rho-visivel-e2e');
  // a de dentro, numa caixa dentro da caixa
  await expect(boxes.nth(0).locator('.embed .embed-title')).toHaveText('Dentro Phi');
  await expect(boxes.nth(0).locator('.embed')).toContainText('phi-visivel-e2e');
  // a secção: só a Parte B
  await expect(boxes.nth(1).locator('> .embed-title')).toHaveText('Seccoes Sigma › Parte B');
  await expect(boxes.nth(1)).toContainText('sigma-b-visivel-e2e');
  await expect(boxes.nth(1).locator('h1')).toHaveText(['Parte B']);
  // o título de uma embutida é só o nome (não leva a lado nenhum)
  await expect(doc.locator('.embed-title')).toHaveCount(3);
  await expect(doc.locator('a.wikilink, a.embed-title')).toHaveCount(0);
  // a cifrada: como hoje, só o nome, em texto
  await expect(doc.locator('p', { hasText: 'Cifrada Upsilon' })).toHaveText('Cifrada Upsilon');
  // o índice só tem os títulos da própria nota
  await expect(anon.locator('#pubOutline a')).toHaveText(['Raiz Pi']);
  const text = await anon.locator('body').innerText();
  for (const s of SEGREDOS) {
    expect(text, s).not.toContain(s);
    expect(seen.join('\n'), s).not.toContain(s);
  }
  expect(problems).toEqual([]);
  await ctx.close();
});

test('uma nota embutida depois de partilhar: fica desligada na página; o diálogo avisa e inclui-a com um clique', async ({ page, server, browser }) => {
  await loginOk(page, server);
  const d = await (await page.request.get(server.base + '/api/docs/' + enc(RAIZ))).json();
  expect((await page.request.put(server.base + '/api/docs/' + enc(RAIZ), { data: { content: d.content + '\n![[Privada Tau]]\n', baseUpdated: d.updated }, ...h(server) })).status()).toBe(200);

  // na página: só o nome, sem o texto (nem no que o servidor envia)
  let pub = await abrirPublica(browser, url);
  await expect(pub.anon.locator('#pubDoc p', { hasText: 'Privada Tau' })).toHaveText('Privada Tau');
  await expect(pub.anon.locator('#pubDoc > .embed')).toHaveCount(2);
  expect(pub.seen.join('\n')).not.toContain('tau-segredo-e2e');
  await pub.ctx.close();

  // no diálogo: o aviso, com o nome, e o botão que a junta (a mesma ligação)
  await abrirPartilha(page, server);
  const item = page.locator('.share-item').first();
  const aviso = item.locator('.share-embed-new');
  await expect(aviso.locator('p')).toHaveText('1 nota embutida nova não incluída');
  await expect(aviso.locator('li')).toHaveText(['Privada Tau']);
  await aviso.locator('button').click();
  await expect(page.locator('#toast')).toContainText('1 nota embutida incluída.');
  await expect(item.locator('.share-embed-new')).toHaveCount(0);
  await expect(item.locator('.share-embed-names li')).toHaveText(['Embutida Rho', 'Dentro Phi', 'Seccoes Sigma', 'Privada Tau']);
  await expect(page.locator('.share-url').first()).toHaveValue(url);

  pub = await abrirPublica(browser, url);
  await expect(pub.anon.locator('#pubDoc > .embed')).toHaveCount(3);
  await expect(pub.anon.locator('#pubDoc > .embed').nth(2)).toContainText('tau-segredo-e2e');
  await pub.ctx.close();
});

test('desligar e voltar a ligar a opção: a mesma ligação; ligar mostra os nomes antes de os tornar visíveis', async ({ page, server, browser }) => {
  await loginOk(page, server);
  await abrirPartilha(page, server);
  const item = page.locator('.share-item').first();
  const cb = item.locator('input[id^="shareEmb-"]');
  await cb.uncheck();
  await expect(page.locator('#toast')).toContainText('As notas embutidas deixaram de estar incluídas.');
  await expect(item.locator('input[id^="shareEmb-"]')).not.toBeChecked();
  await expect(page.locator('.share-url').first()).toHaveValue(url);
  let pub = await abrirPublica(browser, url);
  await expect(pub.anon.locator('#pubDoc .embed')).toHaveCount(0);
  await expect(pub.anon.locator('#pubDoc')).toContainText('Embutida Rho');
  expect(pub.seen.join('\n')).not.toContain('rho-visivel-e2e');
  await pub.ctx.close();

  // ligar: primeiro os nomes, e só o botão as torna visíveis
  await item.locator('input[id^="shareEmb-"]').check();
  await expect(item.locator('.share-embed-names li')).toHaveText(['Embutida Rho', 'Dentro Phi', 'Seccoes Sigma', 'Privada Tau']);
  pub = await abrirPublica(browser, url);
  expect(pub.seen.join('\n')).not.toContain('rho-visivel-e2e');
  await pub.ctx.close();
  await item.getByRole('button', { name: 'Incluir estas 4 notas' }).click();
  await expect(page.locator('#toast')).toContainText('Notas embutidas incluídas.');
  await expect(page.locator('.share-url').first()).toHaveValue(url);
  pub = await abrirPublica(browser, url);
  await expect(pub.anon.locator('#pubDoc > .embed')).toHaveCount(3);
  await pub.ctx.close();

  // revogar acaba com tudo
  await item.locator('.btn.danger-outline').click();
  await expect(page.locator('#toast')).toContainText('Ligação revogada.');
  const r = await page.request.get(url.replace('/p/', '/api/publico/'));
  expect(r.status()).toBe(404);
});
