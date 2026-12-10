'use strict';
// A tabela das propriedades em ecrãs estreitos e no tablet: uma linha por propriedade, com a chave junto ao seu valor,
// na pré-visualização, no texto formatado (aberto já com o modo ligado, como fica memorizado), na nota ao lado e no
// painel «Sobre esta nota». A 320, 390 e 1024 px. E a exportação para HTML, que leva as mesmas regras: a 390 px e na
// impressão.
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'PropsLarguras';
const h = (server) => ({ headers: { Origin: server.base } });
const url = (server, name) => server.base + '/api/docs/' + encodeURIComponent(`${F}/${name}`);
const contentOf = async (page, server, name) => (await (await page.request.get(url(server, name), h(server))).json()).content;

// A nota do erro reportado: duas propriedades vazias, uma data, uma caixa e uma lista
const PROPOSTA = ['---', 'estado:', 'cliente: ACME', 'data: 2026-12-15', 'valor:', 'pago: false', 'tags: [cliente, proposta]', '---', '', '# Proposta site ACME', '', 'Texto da proposta.', ''].join('\n');
const CHAVES = ['estado', 'cliente', 'data', 'valor', 'pago', 'tags'];
// Uma chave comprida: parte-se por palavras e fica em duas linhas, no máximo
const LONGA = ['---', 'responsável pela proposta comercial deste cliente: Ana', 'nome-sem-espaços-para-partir-a-meio-da-palavra: sim', '---', '', '# Longa', ''].join('\n');
const OUTRA = '# Outra\n\nVer [[Proposta]].\n';

async function seed(request, server) {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
  await request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  for (const [name, content] of [['Proposta', PROPOSTA], ['Longa', LONGA], ['Outra', OUTRA]]) {
    await request.post(server.base + '/api/docs', { data: { path: `${F}/${name}`, content }, ...h(server) });
  }
}
test.beforeEach(async ({ request, server }) => { await seed(request, server); });
test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

// `mode`: read (Ler, a pré-visualização) ou live (Formatado)
async function open(page, server, name, mode = 'read') {
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/${name}`));
  await expect(page.locator('#docTitle')).toHaveValue(name);
  await page.locator(`.seg button[data-mode="${mode}"]`).click();
}

// As caixas das chaves e dos valores (a n-ésima chave é a do n-ésimo valor)
// (`line`: a altura de uma linha de texto da chave; `inner`: a largura da tabela por dentro, se for uma <dl>)
const boxes = (page, keys, values) => page.evaluate(([k, v]) => {
  const rect = (n) => { const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const ks = [...document.querySelectorAll(k)];
  const vs = [...document.querySelectorAll(v)];
  const dl = ks[0] && ks[0].closest('dl.props');
  const cs = dl && getComputedStyle(dl);
  return {
    n: [ks.length, vs.length], view: window.innerWidth,
    inner: dl ? dl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) : null,
    rows: ks.map((n, i) => ({ key: n.textContent, line: parseFloat(getComputedStyle(n).lineHeight), k: rect(n), v: vs[i] ? rect(vs[i]) : null }))
  };
}, [keys, values]);

// Uma linha por propriedade: cada chave tem o seu valor à direita, na mesma linha (ou por baixo dela, em `stacked`),
// as linhas vêm umas por baixo das outras, nenhuma chave tem mais de duas linhas e tudo cabe na largura do ecrã
async function expectRows(page, keys, values, { count, stacked = false } = {}) {
  await expect(page.locator(keys).first()).toBeVisible();
  // (a tabela pode ser desenhada de novo a meio: mede-se até dar)
  await expect.poll(async () => (await boxes(page, keys, values)).n).toEqual([count, count]);
  const { rows, view, inner } = await boxes(page, keys, values);
  let floor = -Infinity;
  for (const { key, line, k, v } of rows) {
    const where = `«${key}» em ${keys}`;
    expect(k.width, `${where}: a chave não fica espremida`).toBeGreaterThanOrEqual(40);
    if (inner) expect(k.width, `${where}: a chave ocupa no máximo 35 % da tabela`).toBeLessThanOrEqual(inner * 0.35 + 1);
    expect(k.height, `${where}: a chave tem no máximo duas linhas`).toBeLessThanOrEqual(2 * line + 1);
    expect(v.width, `${where}: o valor tem o seu lugar`).toBeGreaterThanOrEqual(60);
    expect(k.left, `${where}: cabe no ecrã`).toBeGreaterThanOrEqual(0);
    expect(v.right, `${where}: cabe no ecrã`).toBeLessThanOrEqual(view + 1);
    expect(k.top, `${where}: por baixo da linha anterior`).toBeGreaterThanOrEqual(floor - 1);
    if (stacked) {
      expect(v.top, `${where}: o valor por baixo da chave`).toBeGreaterThanOrEqual(k.bottom - 1);
      expect(Math.abs(v.left - k.left), `${where}: o valor alinhado com a chave`).toBeLessThanOrEqual(2);
    } else {
      expect(k.top < v.bottom && v.top < k.bottom, `${where}: a chave e o valor na mesma linha`).toBe(true);
      expect(v.left, `${where}: o valor à direita da chave`).toBeGreaterThanOrEqual(k.right - 1);
    }
    floor = Math.max(k.bottom, v.bottom);
  }
}

for (const width of [320, 390, 1024]) {
  test(`${width} px: cada chave junto ao seu valor, na leitura, no texto formatado, ao lado e no painel`, async ({ browser, server }) => {
    const touch = width < 960;
    const ctx = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: touch, isMobile: width < 700, locale: 'pt-PT' });
    const page = await ctx.newPage();
    await loginOk(page, server);
    const live = '.cm-lp-props';
    const field = (key) => page.locator(`${live} .prop`, { has: page.locator('.prop-key', { hasText: new RegExp(`^${key}$`) }) }).locator('.prop-value');

    // --- pré-visualização (Ler, sem escrita): os valores vazios têm o «—» e a data vem por extenso
    await open(page, server, 'Proposta');
    await expect(page.locator('#preview dl.props dt')).toHaveText(CHAVES);
    await expect(page.locator('#preview dl.props dd')).toHaveText(['—', 'ACME', '15 dez 2026', '—', 'Não', '#cliente #proposta']);
    await expectRows(page, '#preview dl.props dt', '#preview dl.props dd', { count: 6 });
    await open(page, server, 'Longa');
    await expectRows(page, '#preview dl.props dt', '#preview dl.props dd', { count: 2 });

    // --- a nota ao lado (só em ecrãs largos)
    if (width >= 960) {
      await open(page, server, 'Outra');
      await page.locator('#preview a.wikilink', { hasText: 'Proposta' }).click({ modifiers: ['Control'] });
      await expect(page.locator('#paneTitle2')).toHaveValue('Proposta');
      await page.click('#group2 .pane-seg button[data-mode="read"]');
      await expect(page.locator('#preview2 dl.props dd')).toHaveText(['—', 'ACME', '15 dez 2026', '—', 'Não', '#cliente #proposta']);
      await expectRows(page, '#preview2 dl.props dt', '#preview2 dl.props dd', { count: 6 });
      await page.click('#paneClose2');
      await expect(page.locator('#group2')).toBeHidden();
    }

    // --- texto formatado, com o modo já ligado ao abrir a página (é assim que fica memorizado): a nota abre-se com
    // o editor ainda só de leitura, e a tabela tem de acompanhar quando ele passa a aceitar escrita
    await page.evaluate(() => localStorage.setItem('markton:texto-formatado', 'true'));
    await open(page, server, 'Proposta');
    await page.reload();
    await expect(page.locator('body')).toHaveClass(/\blive\b/);
    await expect(page.locator(`${live} .prop-key`)).toHaveText(CHAVES);
    await expect(page.locator(`${live} .prop-del`)).toHaveCount(6);
    await expect(page.locator(`${live} .prop-add`)).toBeVisible();
    for (const key of CHAVES) await expect(field(key)).toBeEnabled();
    const stacked = width < 360;
    await expectRows(page, `${live} .prop-key`, `${live} .prop-cell`, { count: 6, stacked });
    // o botão de tirar fica na linha do seu valor
    const dels = await boxes(page, `${live} .prop-cell`, `${live} .prop-del`);
    for (const { k, v } of dels.rows) expect(k.top < v.bottom && v.top < k.bottom && v.left >= k.right - 1).toBe(true);
    // um valor vazio tem o campo à vista (com o «—» da leitura), e a data lê-se como no resto da app
    await expect(field('estado')).toHaveAttribute('placeholder', '—');
    await expect.poll(() => field('valor').evaluate((n) => getComputedStyle(n).borderTopColor)).toMatch(/^rgba?\((?!0, 0, 0, 0\))/); // (com cor: nem vazia nem transparente)
    await expect(field('data')).toHaveValue('2026-12-15');
    await expect(page.locator(`${live} .prop-date-text`)).toHaveText('15 dez 2026');
    await expect(page.locator(`${live} .prop-date-text`)).toBeVisible();

    // sem os botões de tirar (é o que se vê enquanto o editor não aceita escrita), a tabela continua direita:
    // era aqui que as chaves e os valores se trocavam
    await page.evaluate(() => document.querySelectorAll('.cm-lp-props .prop-del').forEach((n) => { n.hidden = true; n.style.display = 'none'; }));
    await expectRows(page, `${live} .prop-key`, `${live} .prop-cell`, { count: 6, stacked });
    await page.evaluate(() => document.querySelectorAll('.cm-lp-props .prop-del').forEach((n) => { n.hidden = false; n.style.display = ''; }));

    // os campos escrevem: um valor vazio e a data (ao editar vê-se o campo do browser; ao sair, a data por extenso)
    await field('valor').fill('1200');
    await field('valor').press('Enter');
    await expect.poll(() => contentOf(page, server, 'Proposta')).toBe(PROPOSTA.replace('valor:', 'valor: 1200'));
    await field('data').focus();
    await expect(page.locator(`${live} .prop-date-text`)).toBeHidden();
    await field('data').fill('2026-12-20');
    await field('valor').focus();
    await expect(page.locator(`${live} .prop-date-text`)).toHaveText('20 dez 2026');
    await expect(page.locator(`${live} .prop-date-text`)).toBeVisible();
    await expect.poll(() => contentOf(page, server, 'Proposta')).toBe(PROPOSTA.replace('valor:', 'valor: 1200').replace('2026-12-15', '2026-12-20'));
    await expectRows(page, `${live} .prop-key`, `${live} .prop-cell`, { count: 6, stacked });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

    await open(page, server, 'Longa', 'live');
    await expectRows(page, `${live} .prop-key`, `${live} .prop-cell`, { count: 2, stacked });

    // --- painel «Sobre esta nota» (em ecrãs estreitos abre-se pelo menu ⋯)
    await open(page, server, 'Proposta', 'live');
    await expect(page.locator(`${live} .prop-key`)).toHaveText(CHAVES);
    if (await page.locator('#infoBtn').isVisible()) await page.click('#infoBtn');
    else { await page.click('#moreBtn'); await page.locator('#moreMenu [data-action="info"]').click(); }
    await expect(page.locator('#noteProps dt')).toHaveText(CHAVES);
    // (o painel entra a deslizar: mede-se quando já está no sítio)
    await expect.poll(() => page.locator('#infoPane').evaluate((n) => n.getBoundingClientRect().right <= window.innerWidth + 1)).toBe(true);
    await expect(page.locator('#noteProps dd')).toHaveText(['—', 'ACME', '20 dez 2026', '1200', 'Não', '#cliente #proposta']);
    await expectRows(page, '#noteProps dt', '#noteProps dd', { count: 6 });
    await ctx.close();
  });
}

// A exportação para HTML tem o seu próprio CSS (o ficheiro abre-se fora da app): leva as mesmas regras da tabela
test('exportação HTML: a 390 px e na impressão, a tabela fica como na app', async ({ page, server, browser }) => {
  await loginOk(page, server);
  const exportar = async (name) => {
    await open(page, server, name);
    await expect(page.locator('#preview dl.props dt').first()).toBeVisible();
    const download = page.waitForEvent('download');
    await page.keyboard.press('Control+Shift+p');
    await page.locator('#quickInput').fill('>Exportar HTML');
    await page.keyboard.press('Enter');
    return require('fs').readFileSync(await (await download).path(), 'utf8');
  };
  const proposta = await exportar('Proposta');
  const longa = await exportar('Longa');
  expect(proposta).toContain('<dl class="props"');

  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, locale: 'pt-PT' });
  const mobile = await ctx.newPage();
  const DT = '.sheet dl.props dt';
  const DD = '.sheet dl.props dd';
  const VALORES = ['—', 'ACME', '15 dez 2026', '—', 'Não', '#cliente #proposta'];
  // o ficheiro exportado, aberto sozinho (sem ir buscar nada à rede: o CSS das fórmulas vem de fora)
  await mobile.route(/^https?:/, (r) => r.abort());
  for (const media of ['screen', 'print']) {
    await mobile.emulateMedia({ media });
    await mobile.setContent(proposta);
    await expect(mobile.locator(DT)).toHaveText(CHAVES);
    await expect(mobile.locator(DD)).toHaveText(VALORES);
    await expectRows(mobile, DT, DD, { count: 6 });
    await mobile.setContent(longa);
    await expectRows(mobile, DT, DD, { count: 2 });
    expect(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  }
  await mobile.unroute(/^https?:/);

  // e a própria app, ao imprimir (é o «Exportar PDF»): as mesmas linhas
  await mobile.emulateMedia({ media: 'screen' });
  await loginOk(mobile, server);
  for (const [name, count] of [['Proposta', 6], ['Longa', 2]]) {
    await open(mobile, server, name);
    await expect(mobile.locator('#preview dl.props dt')).toHaveCount(count);
    await mobile.emulateMedia({ media: 'print' });
    await expectRows(mobile, '#preview dl.props dt', '#preview dl.props dd', { count });
    await mobile.emulateMedia({ media: 'screen' });
  }
  await ctx.close();
});
