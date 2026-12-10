'use strict';
// Seletor de modos do cabeçalho: Markdown | (Ambos) | Formatado | Ler, e o duplo toque no Ler que passa a Formatado
const { test, expect, loginOk, login, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'Modos';
const NAME = 'Viagem a Lisboa em março';
const OTHER = 'Outra nota dos modos';
const DOC = [
  '---',
  'estado: rascunho',
  '---',
  '# Viagem',
  '',
  'A casa da tia fica perto do rio e a casa nova fica longe.',
  '',
  'Ver [[' + OTHER + ']] e [o site](https://example.com).',
  '',
  '- [ ] Comprar bilhetes',
  '- [ ] Reservar hotel',
  ''
].join('\n');
// Hoje (antes desta mudança): no telemóvel Escrever | Ler ocupava 112 px; no computador Escrever | Ambos | Ler
// ocupava 178 px e o botão do lápis (texto formatado) mais 40 px ao lado
// no telemóvel, os três botões têm 40 × 40 px para o dedo (test/e2e/polimento.spec.js): 3 × 40 px no máximo
const OLD_PHONE = 3 * 40;
const OLD_DESKTOP = 178 + 40;

const h = (server) => ({ headers: { Origin: server.base } });
const url = (server, name = NAME) => server.base + '/#' + encodeURIComponent(`${F}/${name}`);
const rect = (loc) => loc.evaluate((n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; });
const seg = (page) => page.locator('.bar > .mode-seg');
const modeBtn = (page, m) => page.locator(`.bar > .mode-seg button[data-mode="${m}"]`);
const contentOf = async (page, server) => (await (await page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/${NAME}`))).json()).content;

// O centro da n-ésima ocorrência de uma palavra na pré-visualização (para tocar nela)
function wordPoint(page, word, nth = 0) {
  return page.evaluate(({ word, nth }) => {
    const walker = document.createTreeWalker(document.querySelector('#preview'), NodeFilter.SHOW_TEXT);
    let k = 0;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      let i = -1;
      while ((i = n.data.indexOf(word, i + 1)) !== -1) {
        if (k++ !== nth) continue;
        const r = document.createRange();
        r.setStart(n, i); r.setEnd(n, i + word.length);
        const b = r.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      }
    }
    return null;
  }, { word, nth });
}

// Toques no ponto p, cada um `ms` depois do anterior, pela hora marcada em cada evento (o browser usa-a no
// timeStamp): o duplo toque conta pelo intervalo entre os toques, e assim é o que o teste diz, e não o tempo que uma
// máquina carregada leva a entregar os toques. As horas sobem sempre e cada série começa 1 s depois da anterior; não
// vêm do passado, porque o browser as acerta para a abertura da página (depois de um reload, ficavam todas iguais).
let lastTap = 0;
async function taps(page, p, ...ms) {
  const cdp = await page.context().newCDPSession(page);
  let t = Math.max(Date.now() / 1000, lastTap + 1);
  for (const gap of [0, ...ms]) {
    t += gap / 1000;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }], timestamp: t });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: t + 0.04 });
  }
  lastTap = t;
  await cdp.detach();
}
const center = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

async function phone(browser, server, width = 390) {
  const ctx = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, server);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  // a app acabou de arrancar: a página de início, ao abrir, tira o # do endereço (um goto para a nota antes disso
  // perdia-se no reload a seguir)
  await expect(page.locator('#startPage .start-head')).toBeVisible();
  return { ctx, page };
}
// Volta a pôr a nota como no início
async function reset(request, server) {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  const r = await request.put(server.base + '/api/docs/' + encodeURIComponent(`${F}/${NAME}`), { data: { content: DOC, force: true }, ...h(server) });
  if (!r.ok()) throw new Error('reset: ' + r.status());
}

test.beforeAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await request.post(server.base + '/api/docs', { data: { path: `${F}/${NAME}`, content: DOC }, ...h(server) });
  await request.post(server.base + '/api/docs', { data: { path: `${F}/${OTHER}`, content: `# ${OTHER}\n\nOutro texto.\n` }, ...h(server) });
});
test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('telemóvel (390 px): três modos só com ícones, um toque muda de modo e o título continua legível', async ({ browser, server }) => {
  const { ctx, page } = await phone(browser, server);
  await page.goto(url(server));
  await expect(page.locator('#docTitle')).toHaveValue(NAME);

  // Markdown, Formatado e Ler, por esta ordem; o «lado a lado» só existe em ecrãs largos
  const visible = seg(page).locator('button:visible');
  await expect(visible).toHaveCount(3);
  await expect.poll(() => visible.evaluateAll((bs) => bs.map((b) => b.dataset.mode))).toEqual(['write', 'live', 'read']);
  // só ícones, cada um com nome para leitores de ecrã e dica
  for (const m of ['write', 'live', 'read']) {
    await expect(modeBtn(page, m).locator('svg')).toBeVisible();
    await expect(modeBtn(page, m).locator('span')).toBeHidden();
    await expect(modeBtn(page, m)).toHaveAttribute('aria-label', /./);
    await expect(modeBtn(page, m)).toHaveAttribute('title', /./);
  }
  await expect(modeBtn(page, 'write')).toHaveAttribute('aria-label', /Markdown/);
  await expect(modeBtn(page, 'live')).toHaveAttribute('aria-label', /Formatado/);
  await expect(modeBtn(page, 'read')).toHaveAttribute('aria-label', /Ler/);
  await expect(page.locator('#liveBtn')).toHaveCount(0);

  // largura: não mais do que o antigo Escrever | Ler; o título tem espaço e nada se sobrepõe nem sai do ecrã
  for (const m of ['write', 'live', 'read']) {
    await modeBtn(page, m).tap();
    await expect(modeBtn(page, m)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('body')).toHaveAttribute('data-mode', m);
    expect((await rect(seg(page))).width, m).toBeLessThanOrEqual(OLD_PHONE);
    expect((await rect(page.locator('#docTitle'))).width, m).toBeGreaterThan(150);
    const parts = [];
    for (const sel of ['#openDrawer', '#docTitle', '.bar > .mode-seg', '#moreBtn']) parts.push(await rect(page.locator(sel)));
    for (let i = 1; i < parts.length; i++) expect(parts[i].left, 'sem sobreposição').toBeGreaterThanOrEqual(parts[i - 1].right - 0.5);
    expect(parts.at(-1).right).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  }

  // cada modo mostra o que deve
  await modeBtn(page, 'write').tap();
  await expect(page.locator('.cm-editor')).toBeVisible();
  await expect(page.locator('.cm-editor.cm-lp')).toHaveCount(0);
  await modeBtn(page, 'live').tap();
  await expect(page.locator('.cm-editor.cm-lp')).toBeVisible();
  await expect(page.locator('#preview')).toBeHidden();
  await modeBtn(page, 'read').tap();
  await expect(page.locator('#preview h1')).toHaveText('Viagem');
  await expect(page.locator('.cm-editor')).toBeHidden();

  // o menu ⋯ já não tem «Escrever no texto formatado»
  await page.tap('#moreBtn');
  await expect(page.locator('#moreMenu')).toBeVisible();
  await expect(page.locator('#moreMenu [data-action="live"]')).toHaveCount(0);
  await expect(page.locator('#moreMenu')).not.toContainText('texto formatado');
  await ctx.close();
});

test('telemóvel: o duplo toque no Ler entra em Formatado no sítio tocado; um toque normal não muda nada', async ({ browser, server, request }) => {
  await reset(request, server);
  const { ctx, page } = await phone(browser, server);
  await page.evaluate(() => { localStorage.setItem('markton:vista', '"read"'); localStorage.setItem('markton:texto-formatado', 'false'); });
  await page.goto(url(server));
  await page.reload();
  await expect(page.locator('#docTitle')).toHaveValue(NAME);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read');
  await expect(page.locator('#preview h1')).toHaveText('Viagem');

  // um toque e um segundo toque demorado não contam
  const p = await wordPoint(page, 'casa', 1);
  await taps(page, p, 600);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read');

  // duplo toque na segunda «casa»: Formatado, com o cursor nessa palavra (e não na primeira)
  await taps(page, p, 100);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'live');
  await expect(modeBtn(page, 'live')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.cm-editor.cm-lp')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('cm-content'))).toBe(true);
  await page.keyboard.type('§');
  await expect.poll(() => contentOf(page, server), { timeout: 8000 }).toContain('§');
  const text = await contentOf(page, server);
  expect(text).toContain('A casa da tia'); // a primeira «casa» ficou como estava
  expect(text.indexOf('§')).toBeGreaterThan(text.indexOf('e a c'));
  expect(text.indexOf('§')).toBeLessThan(text.indexOf(' nova'));
  // na linha do cursor vê-se o Markdown; o resto está formatado
  await expect(page.locator('.cm-line', { hasText: 'nova fica longe' })).toBeVisible();
  await ctx.close();
});

test('telemóvel: ligações, caixas de tarefa e propriedades continuam com um toque, e o duplo toque nelas não muda de modo', async ({ browser, server, request }) => {
  await reset(request, server);
  const { ctx, page } = await phone(browser, server);
  await page.evaluate(() => { localStorage.setItem('markton:vista', '"read"'); localStorage.setItem('markton:texto-formatado', 'false'); });
  await page.goto(url(server));
  await page.reload();
  await expect(page.locator('#preview h1')).toHaveText('Viagem');

  // duplo toque numa caixa de tarefa e nas propriedades: fica no Ler
  const bb = await page.locator('#preview li.task-list-item input').first().boundingBox();
  await taps(page, center(bb), 100);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read');
  const props = page.locator('#preview .props');
  await expect(props).toBeVisible();
  const pb = await props.boundingBox();
  await taps(page, center(pb), 100);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read');

  // seleção de texto (como depois de um toque longo): um toque a seguir não passa a Formatado
  await page.evaluate(() => {
    const t = [...document.querySelectorAll('#preview p')].find((n) => n.textContent.includes('casa'));
    const r = document.createRange(); r.selectNodeContents(t); getSelection().removeAllRanges(); getSelection().addRange(r);
  });
  expect(await page.evaluate(() => getSelection().toString())).toContain('casa da tia');
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read');

  // um toque numa [[ligação]] segue-a, e a outra nota abre também no Ler
  await page.locator('#preview a.wikilink').tap();
  await expect(page.locator('#docTitle')).toHaveValue(OTHER);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read');
  await expect(page.locator('#preview h1')).toHaveText(OTHER);
  await ctx.close();
});

test('telemóvel: o duplo toque no texto de uma tarefa edita essa linha (a caixa continua de fora)', async ({ browser, server, request }) => {
  await reset(request, server);
  const { ctx, page } = await phone(browser, server);
  await page.evaluate(() => { localStorage.setItem('markton:vista', '"read"'); localStorage.setItem('markton:texto-formatado', 'false'); });
  await page.goto(url(server));
  await page.reload();
  await expect(page.locator('#preview h1')).toHaveText('Viagem');
  const p = await wordPoint(page, 'hotel');
  await taps(page, p, 100);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'live');
  await expect.poll(() => page.evaluate(() => document.activeElement?.classList.contains('cm-content'))).toBe(true);
  await page.keyboard.type('§');
  await expect.poll(() => contentOf(page, server), { timeout: 8000 }).toContain('§');
  const line = (await contentOf(page, server)).split(/\r?\n/).find((l) => l.includes('§'));
  expect(line.startsWith('- [ ] Reservar ')).toBe(true);
  expect(line.replace('§', '')).toBe('- [ ] Reservar hotel');
  // as caixas não mudaram
  expect(await contentOf(page, server)).toContain('- [ ] Comprar bilhetes');
  await ctx.close();
});

test('telemóvel: a dica «Toca duas vezes para editar» aparece uma vez por nota e não volta depois de fechada', async ({ browser, server, request }) => {
  await reset(request, server);
  const { ctx, page } = await phone(browser, server);
  await page.evaluate(() => { localStorage.setItem('markton:vista', '"read"'); localStorage.setItem('markton:texto-formatado', 'false'); localStorage.removeItem('markton:dica-duplo-toque'); });
  await page.goto(url(server));
  await page.reload();
  await expect(page.locator('#preview h1')).toHaveText('Viagem');
  const hint = page.locator('.tap-hint');
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText('Toca duas vezes para editar');
  await expect(hint).toBeInViewport();
  // não tapa o texto de que precisamos nem o seletor
  await expect(page.locator('#preview h1')).toBeInViewport();

  // noutros modos não aparece
  await modeBtn(page, 'write').tap();
  await expect(hint).toBeHidden();
  await modeBtn(page, 'read').tap();
  await expect(hint).toBeHidden(); // já apareceu nesta nota

  // outra nota: aparece outra vez; fechada, não volta (nem nesta, nem noutras, nem depois de recarregar)
  await page.goto(url(server, OTHER));
  await expect(page.locator('#docTitle')).toHaveValue(OTHER);
  await expect(hint).toBeVisible();
  await page.locator('.tap-hint-close').tap();
  await expect(hint).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('markton:dica-duplo-toque'))).toBe('"fechada"');
  await page.goto(url(server));
  await page.reload();
  await expect(page.locator('#preview h1')).toHaveText('Viagem');
  await page.waitForTimeout(300);
  await expect(hint).toBeHidden();
  await ctx.close();
});

test('telemóvel: usar o duplo toque também esconde a dica para sempre', async ({ browser, server, request }) => {
  await reset(request, server);
  const { ctx, page } = await phone(browser, server);
  await page.evaluate(() => { localStorage.setItem('markton:vista', '"read"'); localStorage.setItem('markton:texto-formatado', 'false'); localStorage.removeItem('markton:dica-duplo-toque'); });
  await page.goto(url(server));
  await page.reload();
  await expect(page.locator('.tap-hint')).toBeVisible();
  const p = await wordPoint(page, 'rio');
  await taps(page, p, 100);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'live');
  await expect(page.locator('.tap-hint')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('markton:dica-duplo-toque'))).toBe('"fechada"');
  await ctx.close();
});

test('computador: quatro modos, o ativo com o nome, sem ocupar mais do que antes; a escolha fica guardada', async ({ page, server, request }) => {
  await reset(request, server);
  await loginOk(page, server);
  await page.goto(url(server));
  await expect(page.locator('#docTitle')).toHaveValue(NAME);
  const visible = seg(page).locator('button:visible');
  await expect.poll(() => visible.evaluateAll((bs) => bs.map((b) => b.dataset.mode))).toEqual(['write', 'split', 'live', 'read']);
  const names = { write: 'Markdown', split: 'Ambos', live: 'Formatado', read: 'Ler' };
  const titleBefore = (await rect(page.locator('#docTitle'))).width;
  for (const m of ['write', 'split', 'live', 'read']) {
    await modeBtn(page, m).click();
    await expect(page.locator('body')).toHaveAttribute('data-mode', m);
    await expect(modeBtn(page, m)).toHaveAttribute('aria-pressed', 'true');
    // o modo ativo mostra o nome; os outros só o ícone
    await expect(modeBtn(page, m).locator('span')).toHaveText(names[m]);
    await expect(modeBtn(page, m).locator('span')).toBeVisible();
    for (const o of Object.keys(names).filter((x) => x !== m)) await expect(modeBtn(page, o).locator('span')).toBeHidden();
    expect((await rect(seg(page))).width, m).toBeLessThanOrEqual(OLD_DESKTOP);
    expect((await rect(page.locator('#docTitle'))).width, m).toBeGreaterThanOrEqual(titleBefore - 1);
  }
  await expect(page.locator('#liveBtn')).toHaveCount(0);

  // Formatado fica guardado como antes: vista «read» com o texto formatado ligado
  await modeBtn(page, 'live').click();
  expect(await page.evaluate(() => [localStorage.getItem('markton:vista'), localStorage.getItem('markton:texto-formatado')])).toEqual(['"read"', 'true']);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'live');
  await expect(page.locator('.cm-editor.cm-lp')).toBeVisible();
  // Ler: vista «read» com ele desligado
  await modeBtn(page, 'read').click();
  expect(await page.evaluate(() => [localStorage.getItem('markton:vista'), localStorage.getItem('markton:texto-formatado')])).toEqual(['"read"', 'false']);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read');
  await expect(page.locator('#preview h1')).toHaveText('Viagem');
  // Markdown
  await modeBtn(page, 'write').click();
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'write');

  // o menu ⋯ não tem a entrada; as Definições têm os quatro modos
  await page.click('#moreBtn');
  await expect(page.locator('#moreMenu [data-action="rename"]')).toBeVisible();
  await expect(page.locator('#moreMenu [data-action="live"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('computador: Ctrl+E passa pelos modos, Ctrl+Shift+L entra e sai do Formatado, e os comandos têm os modos', async ({ page, server, request }) => {
  await reset(request, server);
  await loginOk(page, server);
  await page.goto(url(server));
  await expect(page.locator('#docTitle')).toHaveValue(NAME);
  await modeBtn(page, 'write').click();
  await page.locator('.cm-content').click();
  for (const m of ['split', 'live', 'read', 'write']) {
    await page.keyboard.press('Control+e');
    await expect(page.locator('body')).toHaveAttribute('data-mode', m);
  }
  await page.keyboard.press('Control+Shift+L');
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'live');
  await page.keyboard.press('Control+Shift+L');
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read');

  // comandos (Ctrl+Shift+P)
  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('vista');
  for (const label of ['Vista: Markdown (código-fonte)', 'Vista: Ambos (lado a lado)', 'Vista: Formatado (escrever no texto formatado)', 'Vista: Ler (só leitura)']) {
    await expect(page.locator('#quickList .q-name', { hasText: label }), label).toHaveCount(1);
  }
  await expect(page.locator('#quickList')).not.toContainText('Desligar a escrita no texto formatado');
  const fmt = page.locator('#quickList [role="option"]', { hasText: 'Vista: Formatado' });
  await expect(fmt).toContainText('ShiftL'); // as teclas aparecem em <kbd>
  await fmt.click();
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'live');
});

test('computador: duplo clique no Ler passa a Formatado com a palavra selecionada; arrastar continua a selecionar', async ({ page, server, request }) => {
  await reset(request, server);
  await loginOk(page, server);
  await page.goto(url(server));
  await modeBtn(page, 'read').click();
  await expect(page.locator('#preview h1')).toHaveText('Viagem');
  await expect(page.locator('.tap-hint')).toHaveText('Faz duplo clique para editar');

  // arrastar para selecionar texto para copiar: fica no Ler, com o texto selecionado
  // (repete-se se a pré-visualização se redesenhar a meio, logo a seguir a abrir)
  await expect(async () => {
    const a = await wordPoint(page, 'tia');
    const b = await wordPoint(page, 'rio');
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
    expect(await page.evaluate(() => getSelection().toString())).toContain('fica perto do');
  }).toPass({ timeout: 8000 });
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read');

  // duplo clique na segunda «casa»: Formatado, com essa palavra selecionada (dá para a copiar)
  const p = await wordPoint(page, 'casa', 1);
  await page.mouse.dblclick(p.x, p.y);
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'live');
  await expect.poll(() => page.evaluate(() => getSelection().toString())).toBe('casa');
  await page.keyboard.type('lar');
  await expect.poll(() => contentOf(page, server), { timeout: 8000 }).toContain('A casa da tia fica perto do rio e a lar nova fica longe.');
});
