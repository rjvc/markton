'use strict';
// Pesquisa nas Definições: a caixa por cima das secções, os comandos («Definições: Tema») e o índice,
// que tem de ter todas as opções que as secções mostram.
const { test, expect, login, loginOk } = require('./fixtures');
const { startServer } = require('../helpers/server');

test.describe.configure({ mode: 'serial' });

const box = (page) => page.locator('#settingsSearch');
const results = (page) => page.locator('.settings-results [role="option"]');
const selected = (page) => page.locator('.settings-results [role="option"][aria-selected="true"]');
const option = (page, id) => page.locator(`.settings-body [data-opt="${id}"]`);
const heading = (page) => page.locator('.settings-head h2');

// A opção a que a pesquisa levou: à vista, destacada e com o foco
async function expectFound(page, id, section) {
  await expect(heading(page)).toHaveText(section);
  await expect(option(page, id)).toHaveClass(/opt-flash/);
  await expect(option(page, id)).toBeInViewport();
  await expect(option(page, id)).toBeFocused();
}

test('pesquisa: por nome, sinónimo e sem acentos; escolher abre a secção e destaca a opção', async ({ page, server }) => {
  await loginOk(page, server);
  await page.keyboard.press('Control+,');
  await expect(heading(page)).toHaveText('Aparência');

  // a caixa fica por cima da lista das secções
  await expect(box(page)).toBeVisible();
  await expect(box(page)).toHaveAttribute('placeholder', 'Procurar definições');
  const boxY = (await box(page).boundingBox()).y;
  const firstLinkY = (await page.locator('.settings-link').first().boundingBox()).y;
  const titleY = (await page.locator('.settings-nav h1').boundingBox()).y;
  expect(boxY).toBeGreaterThan(titleY);
  expect(boxY).toBeLessThan(firstLinkY);

  // sinónimo: os resultados ocupam o lugar das secções, com a opção e a secção
  await box(page).fill('escuro');
  await expect(results(page).first()).toHaveText('Tema · Aparência');
  await expect(selected(page)).toHaveText('Tema · Aparência');
  await expect(page.locator('.settings-link')).toHaveCount(0);

  // sem acentos nem maiúsculas (os outros casos da procura estão nos testes de js/definicoes.js)
  await box(page).fill('CODIGOS DE RECUPERACAO');
  await expect(results(page).first()).toHaveText('Códigos de recuperação · Conta e segurança');
  // pelo nome da secção: as opções dela
  await box(page).fill('aparencia');
  await expect(results(page)).toHaveText(['Tema · Aparência', 'Cor de destaque · Aparência', 'Tamanho da letra · Aparência', 'Largura do texto · Aparência', 'Língua · Aparência']);

  // sem resultados
  await box(page).fill('xyzzy');
  await expect(page.locator('.settings-none')).toHaveText('Nenhuma definição encontrada');
  await expect(results(page)).toHaveCount(0);

  // escolher: abre a secção, leva à opção e destaca-a; a pesquisa fica limpa e as secções voltam
  await box(page).fill('git');
  await results(page).first().click();
  await expectFound(page, 'backup-git', 'Dados e backup');
  await expect(page).toHaveURL(/#\/definicoes\/dados$/);
  await expect(box(page)).toHaveValue('');
  await expect(page.locator('.settings-link.active')).toHaveText('Dados e backup');
  // o destaque é só por instantes
  await expect(option(page, 'backup-git')).not.toHaveClass(/opt-flash/);

  // escolher leva à opção, não a altera
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await box(page).fill('escuro');
  await results(page).first().click();
  await expectFound(page, 'tema', 'Aparência');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // uma opção que ainda não está na página (os códigos só aparecem com 2FA): destaca a que a contém
  await box(page).fill('codigos de recuperacao');
  await results(page).first().click();
  await expectFound(page, 'dois-passos', 'Conta e segurança');
  await expect(option(page, 'recuperacao')).toHaveCount(0);

  // uma opção ao fundo de uma secção comprida fica à vista
  await page.setViewportSize({ width: 1440, height: 520 });
  await box(page).fill('sem uso');
  await expect(results(page).first()).toHaveText('Imagens e PDF sem uso · Dados e backup');
  await results(page).first().click();
  await expectFound(page, 'media', 'Dados e backup');
});

test('pesquisa: Ctrl+F e "/" põem o cursor na caixa; setas, Enter e Esc', async ({ page, server }) => {
  await loginOk(page, server);
  // fora das Definições, "/" continua a ser a pesquisa dos documentos
  await page.keyboard.press('/');
  await expect(page.locator('#search')).toBeFocused();
  await page.keyboard.press('Escape');

  await page.keyboard.press('Control+,');
  await expect(heading(page)).toHaveText('Aparência');
  await page.locator('.settings-head h2').click();
  await page.keyboard.press('/');
  await expect(box(page)).toBeFocused();
  await expect(page.locator('#search')).not.toBeFocused();

  // a escrever, "/" é uma letra como as outras
  await page.keyboard.type('a/b');
  await expect(box(page)).toHaveValue('a/b');
  await box(page).fill('');

  await page.keyboard.type('sess');
  await expect(results(page)).toHaveText(['Sessões ativas · Sessões', 'Terminar sessão · Sessões']);
  await expect(selected(page)).toHaveText('Sessões ativas · Sessões');
  await expect(box(page)).toHaveAttribute('aria-activedescendant', 'set-res-0');
  await page.keyboard.press('ArrowDown');
  await expect(selected(page)).toHaveText('Terminar sessão · Sessões');
  await expect(box(page)).toHaveAttribute('aria-activedescendant', 'set-res-1');
  // dá a volta
  await page.keyboard.press('ArrowDown');
  await expect(selected(page)).toHaveText('Sessões ativas · Sessões');
  await page.keyboard.press('ArrowUp');
  await expect(selected(page)).toHaveText('Terminar sessão · Sessões');
  await page.keyboard.press('Enter');
  await expectFound(page, 'sair', 'Sessões');
  await expect(box(page)).toHaveValue('');

  // Ctrl+F (em vez da procura do browser), também a partir de um campo da página
  await page.keyboard.press('Control+f');
  await expect(box(page)).toBeFocused();
  await page.keyboard.type('tema');
  await expect(results(page).first()).toHaveText('Tema · Aparência');
  // Esc limpa a pesquisa (as secções voltam) e o cursor fica na caixa; outro Esc larga-a
  await page.keyboard.press('Escape');
  await expect(box(page)).toHaveValue('');
  await expect(box(page)).toBeFocused();
  await expect(page.locator('.settings-link')).toHaveCount(13);
  await expect(heading(page)).toHaveText('Sessões');
  await page.keyboard.press('Escape');
  await expect(box(page)).not.toBeFocused();

  // mudar uma opção volta a desenhar a página: o que está escrito na caixa mantém-se
  await page.click('.settings-link[data-section="aparencia"]');
  await box(page).fill('letra');
  await page.locator('.set-row[data-opt="tema"] .choice button', { hasText: 'Escuro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(box(page)).toHaveValue('letra');
  await expect(results(page).first()).toHaveText('Tamanho da letra · Aparência');
  await page.locator('.set-row[data-opt="tema"] .choice button', { hasText: 'Claro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // ao sair das Definições e voltar, a pesquisa começa vazia
  await page.keyboard.press('Alt+i');
  await expect(page.locator('#startPage')).toBeVisible();
  await page.keyboard.press('Control+,');
  await expect(box(page)).toHaveValue('');
  await expect(page.locator('.settings-link')).toHaveCount(13);
});

test('telemóvel: a caixa está no topo da lista das secções e leva à opção destacada', async ({ browser, server }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, server);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await expect(page.locator('#startPage')).toBeVisible();
  await page.locator('#openDrawer').tap();
  await page.locator('#settingsBtn').tap();

  // primeiro a lista das secções, com a caixa por cima
  await expect(page.locator('.settings-link')).toHaveCount(13);
  await expect(heading(page)).toBeHidden();
  await expect(box(page)).toBeVisible();
  expect((await box(page).boundingBox()).y).toBeLessThan((await page.locator('.settings-link').first().boundingBox()).y);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  await box(page).fill('escuro');
  await expect(results(page).first()).toHaveText('Tema · Aparência');
  expect(await overflow()).toBeLessThanOrEqual(0);
  // o que só existe no computador não aparece (sincronizar o scroll, mostrar a lista)
  await box(page).fill('scroll');
  await expect(page.locator('.settings-none')).toHaveText('Nenhuma definição encontrada');
  await box(page).fill('sidebar');
  await expect(page.locator('.settings-none')).toBeVisible();

  await box(page).fill('escuro');
  await results(page).first().tap();
  await expectFound(page, 'tema', 'Aparência');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await overflow()).toBeLessThanOrEqual(0);

  // voltar: a lista das secções, com a pesquisa limpa
  await page.locator('.settings-back').tap();
  await expect(page.locator('.settings-link')).toHaveCount(13);
  await expect(box(page)).toHaveValue('');

  // uma opção ao fundo de uma secção comprida: faz scroll até ela
  await box(page).fill('sem uso');
  await results(page).first().tap();
  await expectFound(page, 'media', 'Dados e backup');
  await expect.poll(() => page.locator('#settingsPage').evaluate((n) => n.scrollTop)).toBeGreaterThan(0);

  // dentro de uma secção a caixa não está à vista: Ctrl+F (teclado ligado ao telemóvel) volta à lista e põe lá o cursor
  await page.keyboard.press('Control+f');
  await expect(box(page)).toBeFocused();
  await expect(page.locator('.settings-link')).toHaveCount(13);
  await expect(heading(page)).toBeHidden();
  await ctx.close();
});

test('comandos (Ctrl+Shift+P): «Definições: Tema» leva diretamente à opção', async ({ page, server }) => {
  await loginOk(page, server);
  const cmd = (name) => page.locator('#quickList [role="option"]', { hasText: name });
  const first = page.locator('#quickList [role="option"][aria-selected="true"]');

  // por sinónimo, a partir de qualquer sítio da app
  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('escuro');
  await expect(cmd('Definições: Tema')).toHaveCount(1);
  await expect(cmd('Definições: Tema').locator('.q-meta')).toHaveText('Aparência');
  // o comando que muda o tema continua primeiro; o das Definições só leva à opção
  await expect(first.locator('.q-name')).toHaveText('Tema escuro');
  await cmd('Definições: Tema').click();
  await expect(page.locator('#quick')).toBeHidden();
  await expectFound(page, 'tema', 'Aparência');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // pelo teclado, com sinónimo e sem acentos
  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('2fa');
  await expect(first.locator('.q-name')).toHaveText('Definições: Verificação em dois passos');
  await page.keyboard.press('Enter');
  await expectFound(page, 'dois-passos', 'Conta e segurança');

  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('definicoes git');
  await expect(first.locator('.q-name')).toHaveText('Definições: Backup automático (GitHub)');
  await page.keyboard.press('Enter');
  await expectFound(page, 'backup-git', 'Dados e backup');

  // com nomes igualmente parecidos, o comando que faz alguma coisa fica antes da opção das Definições
  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('modelo');
  await expect(first.locator('.q-name')).toHaveText('Novo documento a partir de modelo…');
  await expect(cmd('Definições: Modelo da nota do dia')).toHaveCount(1);
  await page.keyboard.press('Escape');

  // pelo nome: todas as opções estão lá
  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('definições: largura');
  await expect(first.locator('.q-name')).toHaveText('Definições: Largura do texto');
  await page.keyboard.press('Escape');
  const names = await page.evaluate(() => window.MarktonDefinicoes.opcoes().map((o) => 'Definições: ' + o.label));
  await page.keyboard.press('Control+Shift+P');
  await expect.poll(() => page.locator('#quickList [role="option"] .q-name').allTextContents()).toEqual(expect.arrayContaining(names));
  await page.keyboard.press('Escape');
});

// As linhas de opções de uma secção (.set-row e .sec-row) têm de ser uma opção do índice ou estar dentro de uma.
// A exceção são os avisos (role="alert", sem nada que se possa mudar), que não são opções: o de os dados não estarem
// num volume persistente (lib/persistencia.js) aparece em Dados e backup em qualquer contentor sem volume, incluindo
// aquele onde estes testes correm. Uma linha com role="alert" e um controlo conta como opção.
// Devolve as linhas fora do índice: orphans (o texto das que deviam lá estar) e notices (o id dos avisos).
const outsideIndex = () => {
  const controls = 'button, input, select, textarea, [role="switch"], [role="radio"]';
  const text = (row) => row.textContent.trim().slice(0, 80);
  const notice = (row) => row.matches('[role="alert"]') && !row.querySelector(controls);
  const rows = [...document.querySelectorAll('.settings-body .set-row, .settings-body .sec-row')].filter((row) => !row.closest('[data-opt]'));
  return { orphans: rows.filter((row) => !notice(row)).map(text), notices: rows.filter(notice).map((row) => row.id || text(row)) };
};

// Com e sem volume persistente (MARKTON_TEST_PERSISTENCIA, só nos testes): sem volume, Dados e backup mostra o aviso,
// como num `docker run` sem -v; o índice e a pesquisa têm de ser os mesmos nos dois casos.
for (const [volume, aviso] of [['sim', false], ['nao', true]]) {
  test(`índice (${aviso ? 'sem' : 'com'} volume persistente): todas as opções de todas as secções estão na pesquisa (e o índice não tem opções a mais)`, async ({ page }) => {
    const srv = await startServer({ env: { MARKTON_TEST_PERSISTENCIA: volume } });
    try {
      await checkIndex(page, { ...srv, base: `http://localhost:${srv.port}` }, aviso);
    } finally {
      await srv.stop();
    }
  });
}

async function checkIndex(page, server, aviso) {
  await loginOk(page, server);
  await page.keyboard.press('Control+,');
  const sections = await page.evaluate(() => window.MarktonDefinicoes.SECCOES.map((s) => ({
    id: s.id, label: s.label, options: s.opcoes.map((o) => ({ id: o.id, label: o.label, fallback: o.recurso || null }))
  })));
  // as secções da página são as do registo
  await expect(page.locator('.settings-link')).toHaveText(sections.map((s) => s.label));
  const index = new Set(sections.flatMap((s) => s.options.map((o) => o.id)));

  let total = 0;
  const seen = [];
  for (const s of sections) {
    await page.click(`.settings-link[data-section="${s.id}"]`);
    await expect(heading(page)).toHaveText(s.label);
    await expect(page.locator('.settings-body [data-opt]').first(), `"${s.label}" não mostra nenhuma opção`).toBeVisible();

    // nenhuma linha fora do índice (os avisos não são opções)
    const outside = await page.evaluate(outsideIndex);
    expect(outside.orphans, `opções de "${s.label}" sem entrada no índice`).toEqual([]);
    seen.push(...outside.notices.map((n) => `${s.id}: ${n}`));
    const shown = await page.evaluate(() => [...document.querySelectorAll('.settings-body [data-opt]')].map((n) => n.dataset.opt));
    expect(shown.length, `"${s.label}" não mostra nenhuma opção`).toBeGreaterThan(0);
    for (const id of shown) {
      expect(index.has(id), `"${id}" não está no índice`).toBe(true);
      expect(s.options.some((o) => o.id === id), `"${id}" está no índice noutra secção, não em "${s.label}"`).toBe(true);
    }
    // e nenhuma entrada do índice sem a sua opção na página (ou a opção que ela indica como recurso)
    for (const o of s.options) {
      expect(shown.includes(o.id) || shown.includes(o.fallback), `"${o.label}" está no índice mas não em "${s.label}"`).toBe(true);
    }
    total += shown.length;
  }
  expect(total).toBeGreaterThan(35);
  // o único aviso que a verificação deixou passar é o dos dados, e só sem volume
  expect(seen).toEqual(aviso ? ['dados: dadosAviso'] : []);

  // cada opção encontra-se pelo próprio nome, com a secção ao lado
  for (const s of sections) {
    for (const o of s.options) {
      await box(page).fill(o.label);
      await expect(page.locator(`.settings-results [data-result="${o.id}"]`), o.label).toHaveText(`${o.label} · ${s.label}`);
    }
  }

  // com o aviso no topo de Dados e backup, as setas e o Enter levam à opção escolhida (não ao aviso)
  await box(page).fill('dados');
  const dados = sections.find((s) => s.id === 'dados');
  await expect(results(page)).toHaveText(dados.options.map((o) => `${o.label} · ${dados.label}`));
  await box(page).press('ArrowDown');
  await box(page).press('Enter');
  await expectFound(page, dados.options[1].id, dados.label);
  await expect(page.locator('#dadosAviso')).toHaveCount(aviso ? 1 : 0);
  if (aviso) await expect(page.locator('#dadosAviso')).toBeVisible();

  // a verificação apanha mesmo uma linha desenhada sem passar pelo registo, e um «aviso» com um controlo
  await page.evaluate(() => {
    const row = document.createElement('div');
    row.className = 'set-row';
    row.textContent = 'Opção nova, esquecida no índice';
    const alert = document.createElement('div');
    alert.className = 'sec-row';
    alert.setAttribute('role', 'alert');
    alert.textContent = 'Aviso com um botão';
    alert.append(document.createElement('button'));
    document.querySelector('.settings-body').append(row, alert);
  });
  expect((await page.evaluate(outsideIndex)).orphans).toEqual(['Opção nova, esquecida no índice', 'Aviso com um botão']);
}
