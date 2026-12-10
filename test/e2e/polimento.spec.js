'use strict';
// Polimento da interface: a escala compacta (no computador) sem mexer no texto da nota, os alvos de toque de pelo
// menos 40 px no telemóvel, a cor das pastas (guardar, mudar de nome, mover, apagar e os dois temas) e os callouts
// do Obsidian (tipos, sinónimos e título; no modo formatado, na pré-visualização, na partilha pública e na
// exportação HTML; o menu «/»; e o .md fica como está escrito).
const { test, expect, loginOk, login } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'PolimentoE2E'; // tudo o que aqui se cria fica nesta pasta (o servidor é partilhado com outros ficheiros)
const h = (server) => ({ headers: { Origin: server.base } });
const enc = encodeURIComponent;
const post = (request, server, p, data) => request.post(server.base + p, { data, ...h(server) });
const getJson = async (request, server, p) => (await request.get(server.base + p, h(server))).json();
const put = (request, server, name, content) => post(request, server, '/api/docs', { path: `${F}/${name}`, content });
const contentOf = async (request, server, name) => (await getJson(request, server, '/api/docs/' + enc(`${F}/${name}`))).content;
const folderRow = (page, p) => page.locator(`.folder-row[data-path="${p}"]`);
const folderIcon = (page, p) => folderRow(page, p).locator('svg.folder-color');
// O ⋯ de uma pasta (no computador, as ações da linha aparecem com o rato por cima)
async function folderMenu(page, p) {
  await folderRow(page, p).hover();
  await page.locator('.row-wrap.folder', { has: folderRow(page, p) }).locator('.row-act[aria-haspopup="menu"]').click();
}
// Abre uma pasta da lista (se ainda não estiver aberta: fica aberta de uma visita para a outra)
async function expand(page, p) {
  const row = folderRow(page, p);
  await expect(row).toBeVisible();
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
}
const TEMAS = { claro: 'light', escuro: 'dark' };

async function open(page, server, name, mode) {
  await page.goto(server.base + '/#' + enc(`${F}/${name}`));
  await expect(page.locator('#docTitle')).toHaveValue(name.split('/').pop());
  if (mode) await page.locator(`.seg button[data-mode="${mode}"]`).click();
}

test.beforeAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: 'teste', pass: 'password-de-teste-longa' }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + enc(F) + '?tudo=1', h(server));
  for (const f of [F, `${F}/Projetos`, `${F}/Projetos/Sub`, `${F}/Arquivo`]) await post(request, server, '/api/pastas', { path: f });
  await put(request, server, 'Projetos/Plano', '# Plano\n');
  await put(request, server, 'Arquivo/Velho', '# Velho\n');
});
test.afterAll(async ({ request, server }) => {
  await request.delete(server.base + '/api/pastas/' + enc(F) + '?tudo=1', h(server));
});

/* ---------- Escala compacta e alvos de toque ---------- */

test('computador: a interface fica mais compacta (6 a 8 %), o texto da nota não muda', async ({ page, server }) => {
  await loginOk(page, server);
  // letra da interface 15 → 14 px; linhas da lista e da navegação 38 → 35 px; botões 40 → 37 px; barra do topo 52 → 48 px
  await expect(page.locator('body')).toHaveCSS('font-size', '14px');
  const h1 = (sel) => page.locator(sel).first().evaluate((n) => n.getBoundingClientRect().height);
  await expect.poll(() => h1('#homeBtn')).toBe(35);
  await expect.poll(() => h1('#settingsBtn')).toBeLessThan(32);
  await expect.poll(() => h1('.main .bar')).toBe(48);
  await expect(page.locator('#homeBtn')).toHaveCSS('font-size', '13.5px');
  // o texto da nota: 18 px, na leitura e no modo formatado
  await put(page.request, server, 'Escala', '# Escala\n\nTexto da nota.\n');
  await open(page, server, 'Escala', 'read');
  await expect(page.locator('#preview p')).toHaveCSS('font-size', '18px');
  await page.locator('.seg button[data-mode="live"]').click();
  await expect(page.locator('.editor-pane .cm-editor.cm-lp .cm-scroller')).toHaveCSS('font-size', '18px');
});

test('telemóvel: tudo o que se toca tem pelo menos 40 × 40 px (lista, menus, barra do topo e de formatação)', async ({ browser, server }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await login(page, server);
  await page.locator('#startPage:not([hidden]) .start-head').waitFor();
  // os alvos à vista, com o tamanho de cada um
  const small = (scope) => page.evaluate((sel) => {
    const out = [];
    for (const n of document.querySelectorAll(sel)) {
      const r = n.getBoundingClientRect();
      if (!r.width || !r.height || n.closest('[hidden]') || getComputedStyle(n).visibility === 'hidden') continue;
      if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
      // (o tamanho sem transformações: os menus abrem com uma pequena animação de escala)
      const w = n.offsetWidth ?? r.width;
      const hh = n.offsetHeight ?? r.height;
      if (w < 40 || hh < 40) out.push(`${n.id ? '#' + n.id : n.className.baseVal ?? n.className} «${(n.textContent || n.getAttribute('aria-label') || '').trim().slice(0, 24)}» ${w}×${hh}`);
    }
    return out;
  }, scope);
  const TARGETS = 'button:not(.cal-day):not(.cal-today):not(.link-btn.start-more), [role="treeitem"], .search, #docTitle';
  await expect.poll(() => small('.main .bar ' + TARGETS.split(', ').join(', .main .bar '))).toEqual([]);
  await page.click('#openDrawer');
  await expect(page.locator('#drawer')).toBeInViewport();
  await page.waitForTimeout(300); // (a gaveta desliza)
  // a gaveta: navegação, separadores, pesquisa, as linhas da lista (pastas e notas) e as ações de cada uma
  await expand(page, F);
  await expand(page, `${F}/Projetos`);
  await expect(page.locator(`.doc-row[data-path="${F}/Projetos/Plano"]`)).toBeVisible();
  await expect.poll(() => small('#drawer ' + TARGETS.split(', ').join(', #drawer '))).toEqual([]);
  // o menu de uma pasta (e o submenu da cor)
  await page.locator('.row-wrap.folder', { has: folderRow(page, `${F}/Projetos`) }).locator('.row-act[aria-haspopup="menu"]').click();
  await expect(page.locator('.popover button', { hasText: 'Cor' })).toBeVisible();
  await expect.poll(() => small('.popover button')).toEqual([]);
  await page.locator('.popover button', { hasText: 'Cor' }).click();
  await expect(page.locator('.popover button[role="menuitemradio"]')).toHaveCount(9);
  await expect.poll(() => small('.popover button')).toEqual([]);
  await page.keyboard.press('Escape'); // (fecha o menu e a gaveta)
  // a nota aberta: a barra do topo, o menu ⋯ e a barra de formatação por cima do teclado
  await page.goto(server.base + '/#' + enc(`${F}/Projetos/Plano`));
  await expect(page.locator('#docTitle')).toHaveValue('Plano');
  await expect.poll(() => small('.main .bar ' + TARGETS.split(', ').join(', .main .bar '))).toEqual([]);
  await page.locator('.seg button[data-mode="write"]').click();
  await page.locator('.editor-pane .cm-content').click();
  await expect(page.locator('.fmtbar.docked')).toBeVisible();
  await expect.poll(() => small('.fmtbar.docked button')).toEqual([]);
  await page.click('#moreBtn');
  await expect(page.locator('#moreMenu')).toBeVisible();
  await expect.poll(() => small('.menu:not([hidden]) button')).toEqual([]);
  await ctx.close();
});

/* ---------- Cor das pastas ---------- */

test('cor da pasta: escolhe-se no menu da pasta, o ícone fica dessa cor (claro e escuro) e grava-se na configuração do espaço', async ({ page, server }) => {
  await loginOk(page, server);
  await expand(page, F);
  const projetos = folderRow(page, `${F}/Projetos`);
  await expect(projetos).toBeVisible();
  // sem cor: a pasta fica como estava (só o nome, sem ícone)
  await expect(folderIcon(page, `${F}/Projetos`)).toHaveCount(0);
  await expect(projetos.locator('svg').nth(1)).toBeHidden();
  // menu da pasta › Cor › Azul
  await folderMenu(page, `${F}/Projetos`);
  await page.locator('.popover button', { hasText: 'Cor' }).click();
  const radios = page.locator('.popover button[role="menuitemradio"]');
  await expect(radios).toHaveText(['Sem cor', 'Verde', 'Azul', 'Vermelho', 'Âmbar', 'Violeta', 'Grafite', 'Rosa', 'Ciano']);
  await expect(radios.first()).toHaveAttribute('aria-checked', 'true');
  await radios.filter({ hasText: 'Azul' }).click();
  await expect(folderIcon(page, `${F}/Projetos`)).toBeVisible();
  await expect(folderIcon(page, `${F}/Projetos`)).toHaveAttribute('data-cor', 'azul');
  await expect(folderIcon(page, `${F}/Projetos`)).toHaveCSS('color', 'rgb(43, 80, 224)');
  // as outras pastas ficam como estavam
  await expect(folderIcon(page, `${F}/Arquivo`)).toHaveCount(0);
  // grava-se na configuração do espaço (o principal: principal.cores), e vem com a lista
  const config = await getJson(page.request, server, '/api/config');
  expect(config.principal.cores[`${F}/Projetos`]).toBe('azul');
  expect((await getJson(page.request, server, '/api/docs')).coresPastas[`${F}/Projetos`]).toBe('azul');
  // o menu mostra a escolhida
  await folderMenu(page, `${F}/Projetos`);
  await page.locator('.popover button', { hasText: 'Cor' }).click();
  await expect(radios.filter({ hasText: 'Azul' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');

  // no tema escuro, o tom do escuro; com outra cor também
  await post(page.request, server, '/api/pastas/' + enc(`${F}/Arquivo`) + '/cor', { cor: 'ambar' });
  await page.evaluate(() => localStorage.setItem('markton:tema', 'dark'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(folderIcon(page, `${F}/Projetos`)).toHaveCSS('color', 'rgb(143, 168, 255)');
  await expect(folderIcon(page, `${F}/Arquivo`)).toHaveCSS('color', 'rgb(242, 181, 68)');
  await page.evaluate(() => localStorage.setItem('markton:tema', 'light'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(folderIcon(page, `${F}/Arquivo`)).toHaveCSS('color', 'rgb(166, 106, 8)');

  // tirar a cor: «Sem cor»
  await folderMenu(page, `${F}/Arquivo`);
  await page.locator('.popover button', { hasText: 'Cor' }).click();
  await radios.filter({ hasText: 'Sem cor' }).click();
  await expect(folderIcon(page, `${F}/Arquivo`)).toHaveCount(0);
  expect((await getJson(page.request, server, '/api/config')).principal.cores[`${F}/Arquivo`]).toBeUndefined();
  // uma cor que não existe não se grava
  expect((await post(page.request, server, '/api/pastas/' + enc(`${F}/Arquivo`) + '/cor', { cor: 'roxo' })).status()).toBe(400);
});

test('cor da pasta: mudar o nome e mover mantêm a cor (também a das subpastas); apagar tira-a', async ({ page, server }) => {
  await loginOk(page, server);
  const cores = async () => (await getJson(page.request, server, '/api/docs')).coresPastas;
  await post(page.request, server, '/api/pastas/' + enc(`${F}/Projetos/Sub`) + '/cor', { cor: 'rosa' });
  expect(await cores()).toMatchObject({ [`${F}/Projetos`]: 'azul', [`${F}/Projetos/Sub`]: 'rosa' });
  // mudar o nome na lista (duplo clique no nome)
  await expand(page, F);
  await folderRow(page, `${F}/Projetos`).dblclick();
  const input = page.locator('.inline-edit');
  await input.fill('Clientes');
  await input.press('Enter');
  await expect(folderRow(page, `${F}/Clientes`)).toBeVisible();
  await expect(folderIcon(page, `${F}/Clientes`)).toHaveAttribute('data-cor', 'azul');
  let c = await cores();
  expect(c).toMatchObject({ [`${F}/Clientes`]: 'azul', [`${F}/Clientes/Sub`]: 'rosa' });
  expect(c[`${F}/Projetos`]).toBeUndefined();
  // mover para dentro de outra pasta (a API que a app usa para mover)
  expect((await post(page.request, server, '/api/pastas/' + enc(`${F}/Clientes`) + '/rename', { path: `${F}/Arquivo/Clientes` })).status()).toBe(200);
  c = await cores();
  expect(c).toMatchObject({ [`${F}/Arquivo/Clientes`]: 'azul', [`${F}/Arquivo/Clientes/Sub`]: 'rosa' });
  expect(c[`${F}/Clientes`]).toBeUndefined();
  await page.reload();
  await expand(page, F);
  await expand(page, `${F}/Arquivo`);
  await expect(folderIcon(page, `${F}/Arquivo/Clientes`)).toHaveAttribute('data-cor', 'azul');
  // apagar a pasta tira a cor dela e das subpastas (e não volta com uma pasta nova com o mesmo nome)
  expect((await page.request.delete(server.base + '/api/pastas/' + enc(`${F}/Arquivo/Clientes`) + '?tudo=1', h(server))).status()).toBe(200);
  c = await cores();
  expect(Object.keys(c).filter((k) => k.startsWith(`${F}/Arquivo/Clientes`))).toEqual([]);
  expect(JSON.stringify((await getJson(page.request, server, '/api/config')).principal)).not.toContain('Clientes');
  await post(page.request, server, '/api/pastas', { path: `${F}/Arquivo/Clientes` });
  expect((await cores())[`${F}/Arquivo/Clientes`]).toBeUndefined();
});

/* ---------- Callouts ---------- */

const NOTA = [
  '# Avisos', '',
  '> [!note]', '> Uma nota.', '',
  '> [!TIP] Dica com **negrito**', '> Corpo da dica.', '',
  '> [!warning]- Antes de publicar', '> Confirma as ligações.', '',
  '> [!danger]', '> Perigo.', '',
  '> [!success] Feito', '> Tudo certo.', '',
  '> [!info]', '> Informação.', '',
  '> [!hint]', '> Sugestão.', '',
  '> [!caution]', '> Cuidado.', '',
  '> [!error]', '> Erro.', '',
  '> [!check]', '> Confirmado.', '',
  '> [!quote] Alguém', '> Uma citação.', '',
  '> Citação normal.', ''
].join('\n');
const TIPOS = ['note', 'tip', 'warning', 'danger', 'success', 'info', 'hint', 'caution', 'error', 'check', 'quote'];
const CLASSES = ['note', 'tip', 'warning', 'danger', 'success', 'note', 'tip', 'warning', 'danger', 'success', 'quote'];
const TITULOS = ['Nota', 'Dica com negrito', 'Antes de publicar', 'Perigo', 'Feito', 'Informação', 'Sugestão', 'Cuidado', 'Erro', 'Confirmado', 'Alguém'];
const CORPOS = ['Uma nota.', 'Corpo da dica.', 'Confirma as ligações.', 'Perigo.', 'Tudo certo.', 'Informação.', 'Sugestão.', 'Cuidado.', 'Erro.', 'Confirmado.', 'Uma citação.'];
// O que os callouts mostram (dentro de `root`)
async function expectCallouts(root, { live = false } = {}) {
  const co = root.locator('.callout');
  await expect(co).toHaveCount(TIPOS.length);
  await expect.poll(() => co.evaluateAll((ns) => ns.map((n) => n.dataset.callout))).toEqual(TIPOS);
  await expect.poll(() => co.evaluateAll((ns) => ns.map((n) => [...n.classList].find((c) => c.startsWith('callout-'))))).toEqual(CLASSES.map((k) => 'callout-' + k));
  await expect(co.locator('.callout-title')).toHaveText(TITULOS);
  await expect(co.locator('.callout-body')).toHaveText(CORPOS);
  await expect(co.locator('.callout-title svg.callout-icon')).toHaveCount(TIPOS.length);
  // o título leva a formatação; a citação normal continua citação
  await expect(co.nth(1).locator('.callout-title strong')).toHaveText('negrito');
  await expect(root.locator(live ? '.cm-line.cm-lp-quote' : 'blockquote')).toHaveText('Citação normal.');
}

test('callouts: tipos, sinónimos e título na pré-visualização e no modo formatado; o .md não muda', async ({ page, server }) => {
  // alto o bastante para a nota caber toda: o editor só desenha as linhas que se veem
  await page.setViewportSize({ width: 1440, height: 2600 });
  await loginOk(page, server);
  await put(page.request, server, 'Avisos', NOTA);
  await open(page, server, 'Avisos', 'read');
  if ((await page.locator('.seg button[data-mode="read"]').getAttribute('aria-pressed')) !== 'true') await page.locator('.seg button[data-mode="read"]').click();
  const preview = page.locator('#preview');
  await expectCallouts(preview);
  // cada tipo com a sua cor (a borda à esquerda), nos dois temas
  const borders = () => preview.locator('.callout').evaluateAll((ns) => ns.slice(0, 5).map((n) => getComputedStyle(n).borderLeftColor));
  await expect.poll(borders).toEqual(['rgb(36, 86, 200)', 'rgb(10, 114, 112)', 'rgb(154, 85, 0)', 'rgb(188, 44, 28)', 'rgb(34, 120, 74)']); // (5 cores diferentes)
  await page.evaluate(() => { localStorage.setItem('markton:tema', 'dark'); });
  await page.reload();
  await expect(preview.locator('.callout')).toHaveCount(TIPOS.length);
  await expect.poll(borders).toEqual(['rgb(143, 176, 255)', 'rgb(95, 207, 203)', 'rgb(240, 181, 74)', 'rgb(244, 140, 126)', 'rgb(125, 203, 154)']);
  await page.evaluate(() => { localStorage.setItem('markton:tema', 'light'); });
  await page.reload();

  // modo formatado: desenhados como na pré-visualização enquanto o cursor não está lá dentro
  await page.locator('.seg button[data-mode="live"]').click();
  const live = page.locator('.editor-pane .cm-content');
  await expect(live.locator('.cm-lp-block .callout')).toHaveCount(TIPOS.length);
  await expectCallouts(live, { live: true });
  // clicar num callout mostra o texto dele, num bloco com a cor do tipo; os outros continuam desenhados
  await live.locator('.cm-lp-block .callout[data-callout="warning"] .callout-body').click();
  await expect(live.locator('.cm-line.cm-lp-callout-warning')).toHaveCount(2);
  await expect(live.locator('.cm-line.cm-lp-callout-first')).toContainText('[!warning]- Antes de publicar');
  await expect(live.locator('.cm-lp-block .callout')).toHaveCount(TIPOS.length - 1);
  // o ficheiro .md fica exatamente como foi escrito
  await page.locator('#docTitle').click();
  expect(await contentOf(page.request, server, 'Avisos')).toBe(NOTA);
});

test('callouts: na partilha pública (com a CSP, sem erros) e na exportação HTML', async ({ page, server, browser }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Publico', NOTA);
  const share = await (await post(page.request, server, '/api/docs/' + enc(`${F}/Publico`) + '/partilhas', { dias: 1 })).json();
  const ctx = await browser.newContext();
  const anon = await ctx.newPage();
  const problems = [];
  anon.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy/i.test(m.text())) problems.push(m.text()); });
  anon.on('pageerror', (e) => problems.push(String(e)));
  const res = await anon.goto(`${server.base}/p/${share.id}`);
  expect(res.headers()['content-security-policy']).toContain("script-src 'self'");
  await expect(anon.locator('#pubDoc h1')).toHaveText('Avisos');
  await expectCallouts(anon.locator('#pubDoc'));
  await expect(anon.locator('#pubDoc .callout-warning').first()).toHaveCSS('border-left-color', 'rgb(154, 85, 0)');
  // sem erros nem avisos da CSP (os ícones são SVG no próprio HTML, sem estilos nem scripts à parte)
  expect(problems).toEqual([]);
  await ctx.close();

  // exportar em HTML: os callouts vão desenhados, com o estilo no próprio ficheiro
  await open(page, server, 'Publico', 'read');
  await expect(page.locator('#preview .callout')).toHaveCount(TIPOS.length);
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+Shift+p');
  await page.locator('#quickInput').fill('>Exportar HTML');
  await page.keyboard.press('Enter');
  const html = require('fs').readFileSync(await (await download).path(), 'utf8');
  for (const [i, t] of TIPOS.entries()) expect(html).toContain(`<div class="callout callout-${CLASSES[i]}" data-callout="${t}"`);
  expect(html.match(/data-callout="([a-z]+)"/g).map((x) => x.slice(14, -1))).toEqual(TIPOS);
  expect(html).toContain('<span class="callout-title-text">Antes de publicar</span>');
  expect(html).toContain('<svg class="callout-icon"');
  expect(html).toMatch(/\.callout-warning\{--co:#9A5500/);
  expect(await contentOf(page.request, server, 'Publico')).toBe(NOTA);
});

test('callouts: um callout com HTML perigoso no título ou no corpo sai limpo', async ({ page, server }) => {
  await loginOk(page, server);
  const nota = '> [!danger] <img src=x onerror="window.__xss=1"> Título\n> <script>window.__xss=2</script>corpo <a href="javascript:alert(1)">x</a>\n';
  await put(page.request, server, 'Perigoso', nota);
  await open(page, server, 'Perigoso', 'read');
  if ((await page.locator('.seg button[data-mode="read"]').getAttribute('aria-pressed')) !== 'true') await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('#preview .callout-danger .callout-title')).toContainText('Título');
  await expect(page.locator('#preview .callout [onerror], #preview .callout script, #preview .callout a[href^="javascript"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
});

test('callouts: o menu «/» insere um callout, com o tipo escolhido no segundo passo', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Inserir', '');
  await open(page, server, 'Inserir', 'write');
  await page.locator('.editor-pane .cm-content').click();
  await page.keyboard.type('/destaque');
  const menu = page.locator('#slashMenu');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(menu.locator('.slash-head')).toHaveText('Destaque (callout)');
  await expect(menu.locator('button[role="option"]')).toHaveText([/^Nota/, /^Dica/, /^Aviso/, /^Perigo/, /^Sucesso/, /^Citação/]);
  await page.keyboard.type('caution');
  await expect(menu.locator('button[role="option"]')).toHaveText([/^Aviso/]);
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  // o texto de exemplo fica selecionado: escrever troca-o
  await page.keyboard.type('Confirma antes de enviar.');
  await expect.poll(() => contentOf(page.request, server, 'Inserir')).toBe('> [!warning]\n> Confirma antes de enviar.\n');
  await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('#preview .callout-warning .callout-title')).toHaveText('Aviso');
  await expect(page.locator('#preview .callout-warning .callout-body')).toHaveText('Confirma antes de enviar.');
});
