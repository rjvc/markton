'use strict';
// O painel «Sobre esta nota» da página pública (/p/<id>): o índice (salta para o título e marca a secção à vista),
// as #etiquetas do texto, a data e as palavras. No computador fica à direita; no telemóvel abre por cima com o botão
// da barra e fecha com o botão, o X, Esc ou um clique fora. Nunca mostra a pasta, as propriedades, as referências
// nem as menções (nem o servidor as envia).
const { test, expect, loginOk } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'PartilhaPainelE2E'; // tudo o que aqui se cria fica nesta pasta (o servidor é partilhado com outros ficheiros)
const h = (server) => ({ headers: { Origin: server.base } });
const enc = encodeURIComponent;
const post = (request, server, p, data) => request.post(server.base + p, { data, ...h(server) });
const put = (request, server, p, content) => post(request, server, '/api/docs', { path: `${F}/${p}`, content });

const paragrafos = (n, palavra) => Array.from({ length: n }, (_, i) => `${palavra} ${i + 1}: ` + 'texto de enchimento para a secção ficar comprida. '.repeat(6)).join('\n\n');
const GUIA = [
  '---',
  'estado: privado-e2e-4471',
  'tags: [etiqueta-propriedade-e2e]',
  '---',
  '',
  '# Guia Omicron',
  '',
  'Começo com #etiqueta-texto-e2e e uma ligação a [[Outras/Contrato Delta]].',
  '',
  '## Secção Um',
  '',
  paragrafos(8, 'Um'),
  '',
  '## Secção Dois',
  '',
  paragrafos(8, 'Dois'),
  '',
  '## Secção Três',
  '',
  paragrafos(8, 'Três'),
  '',
  '### Detalhe da Três',
  '',
  paragrafos(14, 'Fim'),
  ''
].join('\n');
// O que a página nunca pode mostrar nem receber
const SEGREDOS = [F, 'Cofre', 'privado-e2e-4471', 'etiqueta-propriedade-e2e', 'Outras', 'Referencia Beta', 'Mencao Gama', 'linha-da-referencia', 'linha-da-mencao'];

let partilhada; // { guia, semTitulos }: os ids das duas partilhas
async function preparar(page, server) {
  if (partilhada) return partilhada;
  await loginOk(page, server);
  await put(page.request, server, 'Cofre/Guia Omicron', GUIA);
  await put(page.request, server, 'Outras/Contrato Delta', 'Contrato.\n');
  await put(page.request, server, 'Outras/Referencia Beta', 'Ver [[Guia Omicron]] na linha-da-referencia.\n');
  await put(page.request, server, 'Outras/Mencao Gama', 'O Guia Omicron na linha-da-mencao.\n');
  await put(page.request, server, 'Cofre/Sem Titulos', 'Só um parágrafo, sem títulos nenhuns.\n\nE outro.\n');
  const share = async (p) => (await (await post(page.request, server, '/api/docs/' + enc(`${F}/${p}`) + '/partilhas', { dias: 1 })).json()).id;
  partilhada = { guia: await share('Cofre/Guia Omicron'), semTitulos: await share('Cofre/Sem Titulos') };
  return partilhada;
}

// Uma página anónima (sem sessão), com o que o servidor lhe envia guardado em `seen`
async function abrir(browser, server, id, opts = {}) {
  const ctx = await browser.newContext(opts);
  const anon = await ctx.newPage();
  const seen = [];
  const problems = [];
  anon.on('response', async (r) => { if (!/\.(js|css|woff2?|ttf|svg|ico|png)(\?|$)/.test(r.url())) seen.push(r.url() + '\n' + await r.text().catch(() => '')); });
  anon.on('pageerror', (e) => problems.push(String(e)));
  anon.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  await anon.goto(`${server.base}/p/${id}`);
  return { ctx, anon, seen, problems };
}
const link = (anon, name) => anon.locator('#pubOutline a', { hasText: name });

test('computador: o painel à direita, o índice salta para o título e marca a secção à vista', async ({ page, server, browser }) => {
  const { guia } = await preparar(page, server);
  const { ctx, anon, seen, problems } = await abrir(browser, server, guia);
  await expect(anon.locator('#pubDoc h1')).toHaveText('Guia Omicron');
  const panel = anon.locator('#pubPanel');
  await expect(panel).toBeVisible();
  await expect(anon.locator('#pubPanelBtn')).toBeHidden(); // fixo: não há nada para abrir
  // à direita do texto
  const doc = await anon.locator('#pubDoc').boundingBox();
  const box = await panel.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(doc.x + doc.width);

  // o índice: os títulos da nota, por nível, como ligações
  await expect(anon.locator('#pubOutline a')).toHaveText(['Guia Omicron', 'Secção Um', 'Secção Dois', 'Secção Três', 'Detalhe da Três']);
  await expect(anon.locator('#pubOutline li')).toHaveClass(['l1', 'l2', 'l2', 'l2', 'l3']);
  await expect(link(anon, 'Guia Omicron')).toHaveClass(/active/);
  await expect(link(anon, 'Guia Omicron')).toHaveAttribute('aria-current', 'location');

  // clicar num título: a página desliza até ele (por baixo da barra do topo), que fica marcado e com o foco
  await link(anon, 'Secção Três').click();
  const tres = anon.locator('#pubDoc h2', { hasText: 'Secção Três' });
  const barH = await anon.locator('.public-bar').evaluate((b) => b.offsetHeight);
  await expect.poll(() => tres.evaluate((x) => Math.round(x.getBoundingClientRect().top))).toBeGreaterThanOrEqual(barH);
  await expect.poll(() => tres.evaluate((x) => Math.round(x.getBoundingClientRect().top))).toBeLessThan(barH + 40);
  await expect(link(anon, 'Secção Três')).toHaveClass(/active/);
  await expect(link(anon, 'Secção Três')).toHaveAttribute('aria-current', 'location');
  await expect(anon.locator('#pubOutline a.active')).toHaveCount(1);
  await expect(tres).toBeFocused();
  expect(new URL(anon.url()).hash).toBe('#titulo-4');

  // ao fazer scroll, marca a secção que está à vista
  await anon.locator('#pubDoc p', { hasText: 'Um 3:' }).evaluate((p) => window.scrollTo(0, p.getBoundingClientRect().top + window.scrollY - 120));
  await expect(link(anon, 'Secção Um')).toHaveClass(/active/);
  await expect(link(anon, 'Secção Três')).not.toHaveClass(/active/);
  await anon.evaluate(() => window.scrollTo(0, 0));
  await expect(link(anon, 'Guia Omicron')).toHaveClass(/active/);

  // «Sobre esta nota»: as #etiquetas do texto, a data e as palavras; nada das propriedades
  await expect(anon.locator('#pubTags .tag')).toHaveText(['#etiqueta-texto-e2e']);
  const details = anon.locator('#pubDetails');
  await expect(details.locator('dt')).toHaveText(['Alterada', 'Palavras']);
  const words = Number((await details.locator('dd').nth(1).textContent()).replace(/\D/g, ''));
  expect(words).toBeGreaterThan(1000);

  // nada da pasta, das propriedades, das referências nem das menções: nem na página nem no que o servidor enviou
  await expect(anon.locator('#pubPanel h3')).toHaveText(['Índice', 'Etiquetas', 'Detalhes']);
  const text = await anon.locator('body').innerText();
  for (const s of SEGREDOS) expect(text, s).not.toContain(s);
  for (const s of SEGREDOS) expect(seen.join('\n'), s).not.toContain(s);
  // a ligação a outra nota fica só com o nome (sem a pasta), em texto
  await expect(anon.locator('#pubDoc')).toContainText('uma ligação a Contrato Delta.');
  await expect(anon.locator('#pubPanel a')).toHaveCount(5); // só as do índice
  expect(problems).toEqual([]);
  await ctx.close();
});

test('uma nota sem títulos não mostra o índice (os detalhes ficam)', async ({ page, server, browser }) => {
  const { semTitulos } = await preparar(page, server);
  const { ctx, anon } = await abrir(browser, server, semTitulos);
  await expect(anon.locator('#pubDoc')).toContainText('Só um parágrafo');
  await expect(anon.locator('#pubPanel')).toBeVisible();
  await expect(anon.locator('#pubOutlineCard')).toBeHidden();
  await expect(anon.locator('#pubOutline a')).toHaveCount(0);
  await expect(anon.locator('#pubTagsCard')).toBeHidden();
  await expect(anon.locator('#pubDetails dt')).toHaveText(['Alterada', 'Palavras']);
  await expect(anon.locator('#pubDetails dd').nth(1)).toHaveText('8');
  await ctx.close();
});

test('telemóvel (390 px): fechado por omissão; abre com o botão e fecha com o botão, o X, Esc e um clique fora', async ({ page, server, browser }) => {
  const { guia } = await preparar(page, server);
  const { ctx, anon, problems } = await abrir(browser, server, guia, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await expect(anon.locator('#pubDoc h1')).toHaveText('Guia Omicron');
  const btn = anon.locator('#pubPanelBtn');
  const panel = anon.locator('#pubPanel');
  await expect(btn).toBeVisible();
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
  await expect(btn).toHaveAttribute('aria-controls', 'pubPanel');
  await expect(btn).toHaveAttribute('aria-label', 'Sobre esta nota');
  await expect(panel).toBeHidden(); // fechado: nem à vista nem ao alcance do Tab
  await expect(panel).toHaveAttribute('aria-labelledby', 'pubPanelTitle');

  const open = async () => {
    await btn.click();
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
    await expect(panel).toBeVisible();
    await expect(anon.locator('#pubPanelClose')).toBeFocused(); // o foco entra no painel
    await expect(anon.locator('.public-main')).toHaveJSProperty('inert', true); // o texto por trás não recebe o foco
  };
  const closed = async ({ focusBtn = true } = {}) => {
    await expect(btn).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toBeHidden();
    await expect(anon.locator('.public-main')).toHaveJSProperty('inert', false);
    if (focusBtn) await expect(btn).toBeFocused(); // e volta ao botão
  };
  // por cima do texto, sem tapar a barra do topo (onde está o botão)
  await open();
  const barH = await anon.locator('.public-bar').evaluate((b) => b.offsetHeight);
  // (depois de deslizar para dentro)
  await expect.poll(async () => { const b = await panel.boundingBox(); return Math.round(b.x + b.width); }).toBe(390);
  expect((await panel.boundingBox()).y).toBeGreaterThanOrEqual(barH - 1);
  await expect(anon.locator('#pubOutline a')).toHaveCount(5);
  // o botão da barra fecha
  await btn.click();
  await closed();
  // Esc fecha
  await open();
  await anon.keyboard.press('Escape');
  await closed();
  // o X do painel fecha
  await open();
  await anon.locator('#pubPanelClose').click();
  await closed();
  // um clique fora (no texto, à esquerda) fecha
  await open();
  await anon.mouse.click(20, 400);
  await closed();
  // escolher um título fecha o painel e leva ao título
  await open();
  await link(anon, 'Secção Dois').click();
  await closed({ focusBtn: false });
  const dois = anon.locator('#pubDoc h2', { hasText: 'Secção Dois' });
  await expect(dois).toBeFocused();
  await expect.poll(() => dois.evaluate((x) => Math.round(x.getBoundingClientRect().top))).toBeLessThan(barH + 40);
  await expect.poll(() => dois.evaluate((x) => Math.round(x.getBoundingClientRect().top))).toBeGreaterThanOrEqual(barH);
  await btn.click();
  await expect(link(anon, 'Secção Dois')).toHaveClass(/active/);
  await anon.keyboard.press('Escape');
  await closed();
  expect(problems).toEqual([]);
  await ctx.close();
});

test('o painel segue o tema claro e escuro', async ({ page, server, browser }) => {
  const { guia } = await preparar(page, server);
  const { ctx, anon } = await abrir(browser, server, guia);
  await expect(anon.locator('#pubOutline a')).toHaveCount(5);
  const colors = () => anon.locator('#pubPanel .info-card').first().evaluate((c) => [getComputedStyle(c).backgroundColor, getComputedStyle(c.closest('.info')).backgroundColor, getComputedStyle(c.querySelector('a')).color]);
  const light = await colors();
  const sheetLight = await anon.locator('#pubDoc').evaluate((d) => getComputedStyle(d).backgroundColor);
  expect(light[0]).toBe(sheetLight); // os cartões têm o fundo da folha, como na app
  await anon.locator('#pubTheme').click();
  await expect(anon.locator('html')).toHaveAttribute('data-theme', 'dark');
  const dark = await colors();
  expect(dark[0]).toBe(await anon.locator('#pubDoc').evaluate((d) => getComputedStyle(d).backgroundColor));
  expect(dark).not.toEqual(light);
  // mudar de tema volta a desenhar a nota: o índice continua lá, com a secção marcada
  await expect(anon.locator('#pubOutline a')).toHaveCount(5);
  await expect(anon.locator('#pubOutline a.active')).toHaveCount(1);
  await ctx.close();
});
