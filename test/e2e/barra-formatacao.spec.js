'use strict';
// A barra de formatação, com ou sem texto selecionado. No computador (rato e lista ao lado) é fixa, por cima do
// editor, e dá para a desligar nas Definições (fica só o popup junto ao texto selecionado, que se mantém). Num ecrã
// de toque, ou com a lista em gaveta (telemóvel e tablet), fica por cima do teclado enquanto o cursor está no texto.
// O botão «Inserir» e os níveis do «Título» leem a lista de public/js/inserir.js.
const { test, expect, loginOk, login, openSettings, USER, PASS } = require('./fixtures');
const I = require('../../public/js/inserir.js').paraLingua('pt-PT'); // os e2e correm em pt-PT

test.describe.configure({ mode: 'serial' });

const F = 'BarraFormatacao';
const NOTA = '# Nota\n\numa palavra importante aqui\n\noutra linha\n';
const h = (server) => ({ headers: { Origin: server.base } });
const put = (request, server, name, content = NOTA) => request.post(server.base + '/api/docs', { data: { path: `${F}/${name}`, content }, ...h(server) });
const url = (server, name) => server.base + '/#' + encodeURIComponent(`${F}/${name}`);
// Abre a nota e espera que esteja aberta (antes disso o editor está vazio e não se escreve nele)
const open = async (page, server, name) => { await page.goto(url(server, name)); await expect(page.locator('#docTitle')).toHaveValue(name); };
const content = (page, server, name) => page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/${name}`), h(server)).then((r) => r.json()).then((d) => d.content);
const bar = (page) => page.locator('#fmtBar'); // a barra
const pop = (page) => page.locator('#toolbar'); // o popup junto ao texto selecionado
const menu = (page) => page.locator('#slashMenu'); // o menu dos botões «Inserir» e «Título» (o mesmo do «/»)
const fmt = (page, name) => bar(page).locator(`[data-fmt="${name}"]`);
const drop = (page, name) => bar(page).locator(`[data-menu="${name}"]`);
const ed = (page) => page.locator('.editor-pane .cm-content');
const line = (page, text) => page.locator('.editor-pane .cm-line', { hasText: text });
// O texto do editor, tal como está escrito (no modo Escrever cada linha é um elemento)
const text = (page) => page.locator('.editor-pane .cm-content .cm-line').evaluateAll((ls) => ls.map((l) => l.textContent).join('\n'));
const box = (loc) => loc.evaluate((n) => { const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; });
// Os botões da barra que estão à vista, pela ordem em que aparecem
const labels = (page) => bar(page).locator('button').evaluateAll((bs) => bs.filter((b) => b.offsetParent).map((b) => b.getAttribute('aria-label')));
const names = (page) => menu(page).locator('.slash-name');
const item = (page, id) => menu(page).locator(`button[data-id="${id}"]`); // uma entrada do menu, pelo id do comando

const LINHA = ['Título', 'Lista', 'Lista numerada', 'Tarefa', 'Citação'];
const TEXTO = ['Negrito', 'Itálico', 'Riscado', 'Código', 'Ligação', 'Ligação para outra nota'];

// Põe o cursor na linha com este texto, `col` letras depois do início
async function cursor(page, lineText, col) {
  await line(page, lineText).click();
  await page.keyboard.press('Home');
  for (let i = 0; i < col; i++) await page.keyboard.press('ArrowRight');
}
async function touch(browser, server, viewport) {
  const ctx = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, server);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await expect(page.locator('#startPage .start-head')).toBeVisible(); // a app acabou de arrancar (ver modos.spec.js)
  return { ctx, page };
}
// O teclado do ecrã a abrir e a fechar: o browser dos testes não tem um, por isso mexe-se na altura do que fica à vista
const keyboard = (page, height) => page.evaluate((kb) => {
  Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => window.innerHeight - kb });
  window.visualViewport.dispatchEvent(new Event('resize'));
}, height);

test.beforeAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
});
test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('computador: a barra está fixa por cima do editor e as de linha aplicam-se à linha do cursor', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Linha');
  await open(page, server, 'Linha');
  await page.locator('.seg button[data-mode="write"]').click();

  // está lá sem se tocar no editor: fina, por baixo da barra do topo e colada ao editor
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).not.toHaveClass(/docked/);
  await expect(pop(page)).toBeHidden();
  await expect.poll(() => labels(page)).toEqual(['Anular', 'Refazer', ...LINHA, ...TEXTO, 'Inserir']);
  const b = await box(bar(page));
  const top = await box(page.locator('header.bar'));
  const host = await box(page.locator('#editorHost'));
  expect(b.height).toBeLessThanOrEqual(40);
  expect(b.top).toBeGreaterThanOrEqual(top.bottom);
  expect(host.top - b.bottom).toBeGreaterThanOrEqual(-1);
  expect(host.top - b.bottom).toBeLessThan(4);
  await expect(page.locator('header.bar').locator('#fmtBar, #toolbar')).toHaveCount(0);

  // tarefa na linha do cursor, sem selecionar nada: o cursor fica onde estava e o editor não perde o foco
  await cursor(page, 'outra linha', 5);
  await fmt(page, 'task').click();
  await expect(ed(page)).toBeFocused();
  await page.keyboard.type('!');
  await expect.poll(() => text(page)).toContain('\n- [ ] outra! linha');
  await expect(pop(page)).toBeHidden();
  // as marcas trocam-se (não se empilham), e o mesmo botão outra vez tira a marca
  await fmt(page, 'list').click();
  await expect.poll(() => text(page)).toContain('\n- outra! linha');
  await fmt(page, 'olist').click();
  await expect.poll(() => text(page)).toContain('\n1. outra! linha');
  await fmt(page, 'quote').click();
  await expect.poll(() => text(page)).toContain('\n> 1. outra! linha');
  await fmt(page, 'quote').click();
  await expect.poll(() => text(page)).toContain('\n1. outra! linha');
  await fmt(page, 'olist').click();
  await expect.poll(() => text(page)).toContain('\noutra! linha');

  // título: escolhe-se o nível num menu por baixo do botão (a lista vem de js/inserir.js)
  await drop(page, 'titulos').click();
  await expect(menu(page)).toBeVisible();
  await expect(drop(page, 'titulos')).toHaveAttribute('aria-expanded', 'true');
  await expect(names(page)).toHaveText(I.comandos('titulos').map((c) => c.nome));
  await expect(names(page)).toHaveText(['Título 1', 'Título 2', 'Título 3']);
  const m = await box(menu(page));
  const t = await box(drop(page, 'titulos'));
  expect(m.top).toBeGreaterThanOrEqual(t.bottom);
  expect(m.top - t.bottom).toBeLessThan(12);
  expect(Math.abs(m.left - t.left)).toBeLessThan(2);
  await item(page, 'titulo-2').click();
  await expect(menu(page)).toBeHidden();
  await expect(drop(page, 'titulos')).toHaveAttribute('aria-expanded', 'false');
  await expect(ed(page)).toBeFocused();
  await expect.poll(() => text(page)).toContain('\n## outra! linha');
  // com o teclado: as setas escolhem, Enter aplica (outro nível troca a marca)
  await drop(page, 'titulos').click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page)).toContain('\n### outra! linha');
  // o mesmo nível outra vez tira o título; Esc fecha sem mexer no texto
  await drop(page, 'titulos').click();
  await item(page, 'titulo-3').click();
  await expect.poll(() => text(page)).toContain('\noutra! linha');
  await drop(page, 'titulos').click();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await expect.poll(() => text(page)).toContain('\noutra! linha');

  // anular e refazer
  await fmt(page, 'undo').click();
  await expect.poll(() => text(page)).toContain('\n### outra! linha');
  await fmt(page, 'redo').click();
  await expect.poll(() => text(page)).toContain('\noutra! linha');
  await expect.poll(() => content(page, server, 'Linha'), { timeout: 8000 }).toBe('# Nota\n\numa palavra importante aqui\n\noutra! linha\n');
});

test('computador: formatar sem seleção é na palavra do cursor, ou ficam as marcas com o cursor no meio', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Palavra');
  await open(page, server, 'Palavra');
  await page.locator('.seg button[data-mode="write"]').click();
  await expect(bar(page)).toBeVisible();

  // com o cursor dentro de «importante»
  await cursor(page, 'importante', 15);
  await fmt(page, 'bold').click();
  await expect.poll(() => text(page)).toContain('uma palavra **importante** aqui');
  await expect(pop(page)).toBeHidden(); // não ficou nada selecionado
  await fmt(page, 'bold').click(); // outra vez: tira
  await expect.poll(() => text(page)).toContain('uma palavra importante aqui');
  // itálico e negrito juntos: cada botão mexe só nas suas marcas
  await fmt(page, 'italic').click();
  await expect.poll(() => text(page)).toContain('uma palavra *importante* aqui');
  await fmt(page, 'bold').click();
  await expect.poll(() => text(page)).toContain('uma palavra ***importante*** aqui');
  await fmt(page, 'italic').click();
  await expect.poll(() => text(page)).toContain('uma palavra **importante** aqui');
  await fmt(page, 'bold').click();
  await expect.poll(() => text(page)).toContain('uma palavra importante aqui');
  await fmt(page, 'strike').click();
  await expect.poll(() => text(page)).toContain('uma palavra ~~importante~~ aqui');
  await fmt(page, 'strike').click();
  await fmt(page, 'code').click();
  await expect.poll(() => text(page)).toContain('uma palavra `importante` aqui');
  await fmt(page, 'code').click();
  await expect.poll(() => text(page)).toContain('uma palavra importante aqui');
  // o cursor não saiu do sítio: o que se escreve entra a meio da palavra
  await page.keyboard.type('_');
  await expect.poll(() => text(page)).toContain('uma palavra imp_ortante aqui');
  await page.keyboard.press('Backspace');

  // fora de uma palavra (e no fim de uma: quem a acabou de escrever quer o que vem a seguir): só as marcas
  await page.keyboard.press('End');
  await fmt(page, 'bold').click();
  await expect.poll(() => text(page)).toContain('importante aqui****');
  await page.keyboard.type('forte');
  await expect.poll(() => text(page)).toContain('importante aqui**forte**');
  await page.keyboard.press('End');
  await page.keyboard.type(' ');
  await fmt(page, 'strike').click();
  await expect.poll(() => text(page)).toContain('aqui**forte** ~~~~');
  await fmt(page, 'strike').click(); // sem nada lá dentro, o botão outra vez tira as marcas
  await expect.poll(() => text(page)).toContain('aqui**forte** \n');
  await fmt(page, 'code').click();
  await page.keyboard.type('x');
  await expect.poll(() => text(page)).toContain('aqui**forte** `x`');

  // ligação: a palavra do cursor fica como texto e escreve-se logo o endereço
  await cursor(page, 'uma palavra', 2);
  await fmt(page, 'link').click();
  await page.keyboard.type('https://example.com');
  await expect.poll(() => text(page)).toContain('[uma](https://example.com) palavra');
  // ligação a outra nota: os [[ ]] com as sugestões das notas
  await page.keyboard.press('End');
  await page.keyboard.type(' ');
  await fmt(page, 'wiki').click();
  await expect(page.locator('.cm-tooltip-autocomplete')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => text(page)).toContain('`x` [[]]');
  await expect.poll(() => content(page, server, 'Palavra'), { timeout: 8000 }).toContain('[uma](https://example.com) palavra importante aqui**forte** `x` [[]]');
});

test('computador: Inserir abre o menu de inserções, com a lista de js/inserir.js', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Inserir');
  await open(page, server, 'Inserir');
  await page.locator('.seg button[data-mode="write"]').click();
  // sem nunca ter tocado no editor: o botão põe lá o cursor
  await drop(page, 'inserir').click();
  await expect(menu(page)).toBeVisible();
  await expect(ed(page)).toBeFocused();
  await expect(drop(page, 'inserir')).toHaveAttribute('aria-expanded', 'true');
  // a mesma lista do submenu Inserir do ⋯ (imagem ou PDF, tabela, código, fórmula, ligação, [[nota]], linha, propriedades, vista…)
  const lista = I.comandos('inserir').map((c) => c.nome);
  await expect(names(page)).toHaveText(lista);
  for (const nome of ['Imagem ou ficheiro', 'Tabela', 'Bloco de código', 'Fórmula', 'Ligação', 'Ligação a nota', 'Linha horizontal', 'Propriedades', 'Vista']) expect(lista).toContain(nome);
  const m = await box(menu(page));
  const t = await box(drop(page, 'inserir'));
  expect(m.top).toBeGreaterThanOrEqual(t.bottom);
  expect(Math.abs(m.left - t.left)).toBeLessThan(2);
  // outro clique no botão fecha; escrever também (e o que se escreve vai para o texto)
  await drop(page, 'inserir').click();
  await expect(menu(page)).toBeHidden();
  await expect(drop(page, 'inserir')).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Control+End');
  await drop(page, 'inserir').click();
  await expect(menu(page)).toBeVisible();
  await page.keyboard.type('fim');
  await expect(menu(page)).toBeHidden();
  await expect.poll(() => text(page)).toContain('outra linha\nfim');
  // clicar no texto também fecha
  await drop(page, 'inserir').click();
  await expect(menu(page)).toBeVisible();
  await line(page, 'fim').click({ position: { x: 30, y: 8 } }); // (ao lado do menu, que está por cima do meio da linha)
  await expect(menu(page)).toBeHidden();

  // uma tabela, e anular e refazer na barra
  await page.keyboard.press('Control+End');
  await drop(page, 'inserir').click();
  await item(page, 'tabela').click();
  await expect(menu(page)).toBeHidden();
  await expect.poll(() => text(page)).toContain('| Coluna 1 | Coluna 2 | Coluna 3 |');
  await fmt(page, 'undo').click();
  await expect.poll(() => text(page)).not.toContain('| Coluna 1 |');
  await fmt(page, 'redo').click();
  await expect.poll(() => text(page)).toContain('| Coluna 1 | Coluna 2 | Coluna 3 |');
  // a tarefa com data pede a data no mesmo menu
  await page.keyboard.press('Control+End');
  await drop(page, 'inserir').click();
  await item(page, 'tarefa-data').click();
  await expect(menu(page).locator('.slash-head')).toHaveText('Tarefa com data');
  await menu(page).locator('button', { hasText: 'Amanhã' }).click();
  await expect(menu(page)).toBeHidden();
  const amanha = await page.evaluate(() => MarktonTarefas.addDays(MarktonTarefas.isoDate(new Date()), 1));
  await expect.poll(() => text(page)).toContain('- [ ]  📅 ' + amanha);
  // o bloco de código (sem linguagem) fica à volta do que estiver selecionado
  await line(page, 'outra linha').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await drop(page, 'inserir').click();
  await item(page, 'codigo').click();
  await expect.poll(() => text(page)).toContain('```\noutra linha\n```');
  await expect.poll(() => content(page, server, 'Inserir'), { timeout: 8000 }).toContain('```\noutra linha\n```');
});

test('computador: com texto selecionado, o popup junto à seleção mantém-se e a barra continua lá', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Selecao');
  await open(page, server, 'Selecao');
  await page.locator('.seg button[data-mode="write"]').click();
  await ed(page).click();
  await expect(pop(page)).toBeHidden();

  // duplo clique seleciona a palavra: o popup aparece colado à seleção, dentro do ecrã
  const word = line(page, 'importante');
  const wb = await box(word);
  await page.mouse.dblclick(wb.left + 150, (wb.top + wb.bottom) / 2);
  await expect(pop(page)).toBeVisible();
  await expect(bar(page)).toBeVisible();
  const p = await box(pop(page));
  expect(p.left).toBeGreaterThanOrEqual(0);
  expect(p.right).toBeLessThanOrEqual(page.viewportSize().width);
  expect(Math.min(Math.abs(p.bottom - wb.top), Math.abs(p.top - wb.bottom)), 'por cima ou por baixo da linha selecionada').toBeLessThan(16);
  await expect(pop(page).locator('button')).toHaveCount(12);
  await expect.poll(() => labels(page)).toEqual(['Anular', 'Refazer', ...LINHA, ...TEXTO, 'Inserir']); // a barra não muda de ordem

  // formatar não tira o foco nem a seleção: dá para aplicar duas coisas seguidas, no popup ou na barra
  const selected = await page.evaluate(() => getSelection().toString());
  expect(selected.trim().length).toBeGreaterThan(2);
  await pop(page).locator('[data-fmt="bold"]').click();
  await expect.poll(() => text(page)).toContain('uma palavra **importante** aqui');
  await expect(pop(page)).toBeVisible();
  await fmt(page, 'bold').click(); // na barra: tira o negrito
  await expect.poll(() => text(page)).toContain('uma palavra importante aqui');
  await expect(pop(page)).toBeVisible();
  await fmt(page, 'italic').click();
  await expect.poll(() => text(page)).toContain('uma palavra *importante* aqui');
  await pop(page).locator('[data-fmt="italic"]').click();
  await expect.poll(() => text(page)).toContain('uma palavra importante aqui');
  await fmt(page, 'link').click();
  await expect.poll(() => text(page)).toContain('uma palavra [importante](https://) aqui');
  await page.keyboard.press('Control+z');

  // ficar sem seleção esconde o popup; a barra fica
  await page.keyboard.press('ArrowRight');
  await expect(pop(page)).toBeHidden();
  await expect(bar(page)).toBeVisible();
  // seleção com o teclado também o mostra; sair do editor esconde-o
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(pop(page)).toBeVisible();
  // várias linhas selecionadas: as de linha aplicam-se a todas (menos às que estão em branco)
  await page.keyboard.press('Control+a');
  await fmt(page, 'list').click();
  await expect.poll(() => text(page)).toBe('- Nota\n\n- uma palavra importante aqui\n\n- outra linha\n');
  await page.keyboard.press('Control+z');
  await expect.poll(() => text(page)).toBe(NOTA);
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(pop(page)).toBeVisible();
  await page.locator('#docTitle').click();
  await expect(pop(page)).toBeHidden();
  await expect(bar(page)).toBeVisible();
});

test('computador: só nos modos Escrever e Ambos e no texto formatado', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Modos');
  await open(page, server, 'Modos');
  await page.locator('.seg button[data-mode="write"]').click();
  await expect(bar(page)).toBeVisible();
  // Ambos: continua numa linha só, por cima do editor
  await page.locator('.seg button[data-mode="split"]').click();
  await expect(bar(page)).toBeVisible();
  expect((await box(bar(page))).height).toBeLessThanOrEqual(40);
  expect((await box(page.locator('#editorHost'))).top).toBeGreaterThanOrEqual((await box(bar(page))).bottom - 1);
  // Ler (sem escrita): não há barra
  await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('#preview')).toBeVisible();
  await expect(bar(page)).toBeHidden();
  // texto formatado: volta, e formata a linha do cursor
  await page.locator('.seg button[data-mode="live"]').click();
  await expect(page.locator('body')).toHaveClass(/\blive\b/);
  await expect(bar(page)).toBeVisible();
  await line(page, 'outra linha').click();
  await expect(pop(page)).toBeHidden();
  await fmt(page, 'quote').click();
  await expect.poll(() => content(page, server, 'Modos'), { timeout: 8000 }).toContain('> outra linha');
  // com seleção, o popup também aparece no texto formatado
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await expect(pop(page)).toBeVisible();
  await pop(page).locator('[data-fmt="quote"]').click();
  await expect.poll(() => content(page, server, 'Modos'), { timeout: 8000 }).not.toContain('> outra linha');
  await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('.seg button[data-mode="read"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(bar(page)).toBeHidden();
  // nas páginas (Início, Definições) também não
  await page.locator('.seg button[data-mode="write"]').click();
  await expect(bar(page)).toBeVisible();
  await page.click('#homeBtn');
  await expect(page.locator('#startPage')).toBeVisible();
  await expect(bar(page)).toBeHidden();
});

test('Definições: «só ao selecionar texto» tira a barra fixa e fica só o popup', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Opcao');
  await openSettings(page, 'editor');
  const row = page.locator('.set-row[data-opt="barra-formatacao"]');
  await expect(row).toContainText('Barra de formatação');
  await expect(row.locator('.choice button')).toHaveText(['Fixa por cima do editor', 'Só ao selecionar texto']);
  await expect(row.locator('.choice button[aria-checked="true"]')).toHaveText('Fixa por cima do editor'); // por omissão
  await row.locator('.choice button', { hasText: 'Só ao selecionar texto' }).click();
  await expect(row.locator('.choice button[aria-checked="true"]')).toHaveText('Só ao selecionar texto');
  // encontra-se na pesquisa das Definições
  await page.fill('#settingsSearch', 'barra de formatação');
  await expect(page.locator('#settingsList [role="option"]').first()).toContainText('Barra de formatação');
  await page.fill('#settingsSearch', '');

  await open(page, server, 'Opcao');
  await expect(page.locator('#docTitle')).toHaveValue('Opcao');
  await page.locator('.seg button[data-mode="write"]').click();
  await ed(page).click();
  await expect(bar(page)).toBeHidden();
  await expect(pop(page)).toBeHidden();
  const wb = await box(line(page, 'importante'));
  await page.mouse.dblclick(wb.left + 150, (wb.top + wb.bottom) / 2);
  await expect(pop(page)).toBeVisible();
  await expect(bar(page)).toBeHidden();
  await pop(page).locator('[data-fmt="bold"]').click();
  await expect.poll(() => text(page)).toContain('uma palavra **importante** aqui');
  // fica guardado no dispositivo
  await expect(page.locator('#status')).toHaveText(/Guardado/, { timeout: 8000 });
  await page.reload();
  await expect(page.locator('#docTitle')).toHaveValue('Opcao');
  await ed(page).click();
  await expect(bar(page)).toBeHidden();

  // voltar a ligar
  await openSettings(page, 'editor');
  await row.locator('.choice button', { hasText: 'Fixa por cima do editor' }).click();
  await open(page, server, 'Opcao');
  await expect(page.locator('#docTitle')).toHaveValue('Opcao');
  await expect(bar(page)).toBeVisible();
});

test('menu ⋯: mantém o submenu Inserir, e anular e refazer', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Menu', '# Menu\n\ntexto\n');
  await open(page, server, 'Menu');
  // a ler: inserir passa para Escrever
  await page.locator('.seg button[data-mode="read"]').click();
  await page.click('#moreBtn');
  await page.locator('#moreMenu [data-sub="insert"]').click();
  await expect(page.locator('#moreMenu [data-view="insert"]')).toBeVisible();
  // (os comandos do submenu vêm da lista de public/js/inserir.js: ver test/e2e/menu-inserir.spec.js)
  await page.locator('#moreMenu [data-action="ins:tabela"]').click();
  await expect(page.locator('#moreMenu')).toBeHidden();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'write');
  await expect.poll(() => content(page, server, 'Menu'), { timeout: 8000 }).toContain('| Coluna 1 | Coluna 2 | Coluna 3 |');
  // anular e refazer
  await page.click('#moreBtn');
  await page.locator('#moreMenu [data-action="fmt:undo"]').click();
  await expect.poll(() => content(page, server, 'Menu'), { timeout: 8000 }).not.toContain('| Coluna 1 |');
  await page.click('#moreBtn');
  await page.locator('#moreMenu [data-action="fmt:redo"]').click();
  await expect.poll(() => content(page, server, 'Menu'), { timeout: 8000 }).toContain('| Coluna 1 | Coluna 2 | Coluna 3 |');
  // voltar atrás num submenu põe o foco no item de onde se veio
  await page.click('#moreBtn');
  await page.locator('#moreMenu [data-sub="insert"]').click();
  await page.locator('#moreMenu [data-view="insert"] [data-back]').click();
  await expect(page.locator('#moreMenu [data-sub="insert"]')).toBeFocused();
  await page.keyboard.press('Escape');
});

test('telemóvel (390 px): a barra fica por cima do teclado enquanto se escreve, sem seleção', async ({ browser, server }) => {
  const { ctx, page } = await touch(browser, server, { width: 390, height: 780 });
  await put(page.request, server, 'Telemovel');
  await open(page, server, 'Telemovel');
  await expect(page.locator('#docTitle')).toHaveValue('Telemovel');
  await page.locator('.seg button[data-mode="write"]').tap();
  // sem o cursor no texto não há barra, e a do topo é a compacta: lista, título, os modos e ⋯
  await expect(bar(page)).toBeHidden();
  const topo = () => box(page.locator('header.bar'));
  const antes = await topo();
  for (const sel of ['#crumb', '#favBtn', '#quickBtn', '#infoBtn']) await expect(page.locator(sel), sel).toBeHidden();
  await expect.poll(() => page.locator('.bar .seg button:visible').evaluateAll((bs) => bs.map((b) => b.dataset.mode))).toEqual(['write', 'live', 'read']);

  await line(page, 'outra linha').tap();
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).toHaveClass(/docked/);
  await expect(pop(page)).toBeHidden();
  // (a barra é posta por cima do teclado depois de aparecer: espera-se pelo lugar final)
  await expect.poll(async () => { const r = await box(bar(page)); return [Math.round(r.width), Math.round(r.bottom)]; }).toEqual([390, 780]);
  const b = await box(bar(page));
  expect(b.top, 'em baixo, nunca no topo').toBeGreaterThan(700);
  // o que não precisa de seleção, tudo à vista sem deslizar
  await expect.poll(() => labels(page)).toEqual(['Anular', 'Refazer', ...LINHA, 'Inserir']);
  expect((await box(drop(page, 'inserir'))).right).toBeLessThanOrEqual(390);
  // a barra do topo não mudou e nada passou para lá
  await expect.poll(topo).toEqual(antes);
  await expect(page.locator('header.bar').locator('#fmtBar, #toolbar, [data-fmt], [data-menu]')).toHaveCount(0);
  const partes = [];
  for (const sel of ['#openDrawer', '#docTitle', '.bar > .seg', '#moreBtn']) partes.push(await box(page.locator(sel)));
  for (let i = 1; i < partes.length; i++) expect(partes[i].left, 'sem sobreposição').toBeGreaterThanOrEqual(partes[i - 1].right - 0.5);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  // tarefa, lista e citação na linha do cursor: um toque, e o cursor continua no texto (o teclado não fecha)
  await fmt(page, 'task').tap();
  await expect.poll(() => text(page)).toContain('\n- [ ] outra linha');
  await expect(ed(page)).toBeFocused();
  await expect(bar(page)).toBeVisible();
  await fmt(page, 'list').tap();
  await expect.poll(() => text(page)).toContain('\n- outra linha');
  await fmt(page, 'quote').tap();
  await expect.poll(() => text(page)).toContain('\n> - outra linha');
  await fmt(page, 'undo').tap();
  await fmt(page, 'undo').tap();
  await fmt(page, 'undo').tap();
  await expect.poll(() => text(page)).toBe(NOTA);
  await fmt(page, 'redo').tap();
  await expect.poll(() => text(page)).toContain('\n- [ ] outra linha');
  await fmt(page, 'undo').tap();

  // título: o nível escolhe-se num menu a toda a largura, por cima da barra
  await drop(page, 'titulos').tap();
  await expect(menu(page)).toBeVisible();
  await expect(menu(page)).toHaveClass(/docked/);
  await expect(names(page)).toHaveText(['Título 1', 'Título 2', 'Título 3']);
  const m = await box(menu(page));
  expect(Math.round(m.width)).toBe(390);
  expect(Math.abs(m.bottom - b.top)).toBeLessThan(1.5);
  await expect(bar(page)).toBeVisible();
  await item(page, 'titulo-2').tap();
  await expect(menu(page)).toBeHidden();
  await expect.poll(() => text(page)).toContain('\n## outra linha');
  await expect(ed(page)).toBeFocused();
  // outro toque no botão fecha o menu
  await drop(page, 'titulos').tap();
  await expect(menu(page)).toBeVisible();
  await drop(page, 'titulos').tap();
  await expect(menu(page)).toBeHidden();

  // inserir: a lista de js/inserir.js; rola-se e toca-se
  await page.keyboard.press('Control+End');
  await drop(page, 'inserir').tap();
  await expect(names(page)).toHaveText(I.comandos('inserir').map((c) => c.nome));
  await item(page, 'tabela').tap();
  await expect(menu(page)).toBeHidden();
  await expect.poll(() => text(page)).toContain('| Coluna 1 | Coluna 2 | Coluna 3 |');
  await page.keyboard.press('Control+End');
  await drop(page, 'inserir').tap();
  const ultima = item(page, 'vista-lista');
  await ultima.scrollIntoViewIfNeeded();
  await ultima.tap();
  await expect.poll(() => text(page)).toContain('tipo: lista');
  await expect(bar(page)).toBeVisible();
  // o menu «/» também fica por cima da barra
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n/');
  await expect(menu(page)).toBeVisible();
  expect(Math.abs((await box(menu(page))).bottom - (await box(bar(page))).top)).toBeLessThan(1.5);
  await page.keyboard.press('Escape');
  await expect.poll(() => content(page, server, 'Telemovel'), { timeout: 8000 }).toContain('## outra linha');
  await ctx.close();
});

test('telemóvel: com seleção vem primeiro o que formata o texto, e a barra desliza', async ({ browser, server }) => {
  const { ctx, page } = await touch(browser, server, { width: 390, height: 780 });
  await put(page.request, server, 'Deslizar');
  await open(page, server, 'Deslizar');
  await expect(page.locator('#docTitle')).toHaveValue('Deslizar');
  await page.locator('.seg button[data-mode="write"]').tap();
  await line(page, 'outra linha').tap();
  await page.keyboard.press('End');
  await expect(bar(page)).toBeVisible();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft'); // «linha»
  await expect(fmt(page, 'bold')).toBeVisible();
  await expect.poll(() => labels(page)).toEqual([...TEXTO, ...LINHA, 'Anular', 'Refazer', 'Inserir']);
  await expect(pop(page)).toBeHidden(); // em ecrãs de toque não há popup: taparia o menu de copiar/colar do sistema
  await expect.poll(async () => (await box(fmt(page, 'bold'))).left < (await box(drop(page, 'titulos'))).left).toBe(true);
  // não cabe tudo: desliza na horizontal (sem passar da largura do ecrã)
  const medidas = () => bar(page).evaluate((n) => ({ largura: n.clientWidth, total: n.scrollWidth, pos: n.scrollLeft, overflow: getComputedStyle(n).overflowX }));
  await expect.poll(async () => { const s = await medidas(); return [s.largura, s.total > 390, s.overflow]; }).toEqual([390, true, 'auto']);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(fmt(page, 'bold')).toBeInViewport();
  await expect(drop(page, 'inserir')).not.toBeInViewport();

  await fmt(page, 'bold').tap();
  await expect.poll(() => text(page)).toContain('outra **linha**');
  await expect(ed(page)).toBeFocused();
  await expect(fmt(page, 'bold')).toBeVisible(); // a seleção mantém-se: dá para aplicar outra
  await fmt(page, 'italic').tap();
  await expect.poll(() => text(page)).toContain('outra ***linha***');
  // desliza-se com o dedo até ao fim: lá estão as de linha, o anular e o Inserir
  const r = await box(bar(page));
  const y = Math.round((r.top + r.bottom) / 2);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 320, y }] });
  for (let x = 310; x >= 40; x -= 10) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] }); await page.waitForTimeout(20); }
  // (o dedo para antes de levantar: sem balanço, senão o toque seguinte só travava a barra)
  for (let i = 0; i < 4; i++) { await page.waitForTimeout(60); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 40, y }] }); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(async () => (await medidas()).pos).toBeGreaterThan(100);
  await expect(drop(page, 'inserir')).toBeInViewport();
  await expect(fmt(page, 'bold')).not.toBeInViewport();
  await expect(ed(page)).toBeFocused();
  await expect.poll(() => page.evaluate(() => getSelection().toString())).toBe('linha'); // deslizar não mexe na seleção
  await fmt(page, 'quote').tap();
  await expect.poll(() => text(page)).toContain('> outra ***linha***');
  // sem seleção, a barra volta ao princípio e ao que é da linha
  await expect.poll(() => labels(page)).toEqual(['Anular', 'Refazer', ...LINHA, 'Inserir']);
  expect((await medidas()).pos).toBe(0);
  await ctx.close();
});

test('telemóvel: a barra some quando o teclado fecha ou o editor perde o foco, e não aparece a Ler', async ({ browser, server }) => {
  const { ctx, page } = await touch(browser, server, { width: 390, height: 780 });
  await put(page.request, server, 'Teclado');
  await open(page, server, 'Teclado');
  await expect(page.locator('#docTitle')).toHaveValue('Teclado');
  await page.locator('.seg button[data-mode="write"]').tap();
  await line(page, 'outra linha').tap();
  await expect(bar(page)).toBeVisible();
  // o teclado abre: a barra sobe para cima dele
  await keyboard(page, 300);
  await expect.poll(async () => Math.round((await box(bar(page))).bottom)).toBe(480);
  await expect(page.locator('body')).toHaveClass(/kb-open/);
  // o teclado fecha com o cursor ainda no texto (o «voltar» do Android): a barra sai com ele
  await keyboard(page, 0);
  await expect(bar(page)).toBeHidden();
  await expect(ed(page)).toBeFocused();
  // e volta quando o teclado voltar
  await keyboard(page, 300);
  await expect(bar(page)).toBeVisible();
  expect(Math.round((await box(bar(page))).bottom)).toBe(480);
  // o editor perde o foco: some
  await page.locator('#docTitle').tap();
  await expect(bar(page)).toBeHidden();
  await keyboard(page, 0);
  await line(page, 'outra linha').tap();
  await expect(bar(page)).toBeVisible();
  // abrir a lista de documentos também a tira
  await page.locator('#openDrawer').tap();
  await expect(bar(page)).toBeHidden();
  await page.locator('#closeDrawer').tap();

  // Ler (sem escrita): não aparece, toque-se onde se tocar
  await page.locator('.seg button[data-mode="read"]').tap();
  await expect(page.locator('#preview')).toBeVisible();
  await page.locator('#preview p', { hasText: 'outra linha' }).tap();
  await expect(bar(page)).toBeHidden();
  await expect(pop(page)).toBeHidden();
  // texto formatado (o modo Formatado do seletor): aí escreve-se, e a barra aparece
  await page.locator('.seg button[data-mode="live"]').tap();
  await expect(page.locator('body')).toHaveClass(/\blive\b/);
  await line(page, 'outra linha').tap();
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).toHaveClass(/docked/);
  await fmt(page, 'task').tap();
  await expect.poll(() => content(page, server, 'Teclado'), { timeout: 8000 }).toContain('- [ ] outra linha');
  await page.locator('.seg button[data-mode="read"]').tap();
  await expect(page.locator('body')).not.toHaveClass(/\blive\b/);
  await expect(bar(page)).toBeHidden();
  await ctx.close();
});

test('tablet (1024 px, ecrã tátil): a barra também fica por cima do teclado, não no topo', async ({ browser, server }) => {
  const { ctx, page } = await touch(browser, server, { width: 1024, height: 768 });
  await put(page.request, server, 'Tablet');
  await open(page, server, 'Tablet');
  await expect(page.locator('#docTitle')).toHaveValue('Tablet');
  expect(await page.evaluate(() => matchMedia('(min-width: 960px)').matches && matchMedia('(pointer: coarse)').matches)).toBe(true);
  await page.locator('.seg button[data-mode="write"]').tap();
  // sem o cursor no texto não há barra (nem fixa por cima do editor)
  await expect(bar(page)).toBeHidden();
  const host = await box(page.locator('#editorHost'));
  await line(page, 'outra linha').tap();
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).toHaveClass(/docked/);
  // (a barra é posta por cima do teclado depois de aparecer: espera-se pelo lugar final)
  await expect.poll(async () => { const r = await box(bar(page)); return [Math.round(r.width), Math.round(r.bottom)]; }).toEqual([1024, 768]);
  const b = await box(bar(page));
  expect(b.top).toBeGreaterThan(700);
  expect((await box(page.locator('#editorHost'))).top, 'o editor não desce: nada entra por cima dele').toBe(host.top);
  await expect.poll(() => labels(page)).toEqual(['Anular', 'Refazer', ...LINHA, 'Inserir']);
  await expect(drop(page, 'inserir')).toContainText('Inserir'); // aqui há espaço para o nome
  // sem seleção
  await fmt(page, 'task').tap();
  await expect.poll(() => text(page)).toContain('\n- [ ] outra linha');
  await drop(page, 'titulos').tap();
  await expect(menu(page)).toHaveClass(/docked/);
  await item(page, 'titulo-1').tap();
  await expect.poll(() => text(page)).toContain('\n# outra linha');
  await drop(page, 'inserir').tap();
  await item(page, 'linha').tap();
  await expect.poll(() => text(page)).toContain('# outra linha\n\n---');
  // com seleção: primeiro o que formata o texto; sem popup
  await line(page, 'importante').tap();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await expect(fmt(page, 'bold')).toBeVisible();
  await expect.poll(() => labels(page)).toEqual([...TEXTO, ...LINHA, 'Anular', 'Refazer', 'Inserir']);
  await expect(pop(page)).toBeHidden();
  await fmt(page, 'strike').tap();
  await expect.poll(() => text(page)).toContain('~~uma palavra importante aqui~~');
  // Ler: não aparece
  await page.locator('.seg button[data-mode="read"]').tap();
  await expect(bar(page)).toBeHidden();
  // a opção da barra fixa é só do computador: aqui não existe
  await page.tap('#settingsBtn');
  await page.tap('.settings-link[data-section="editor"]');
  await expect(page.locator('.set-row[data-opt="menu-inserir"]')).toBeVisible();
  await expect(page.locator('.set-row[data-opt="barra-formatacao"]')).toHaveCount(0);
  await ctx.close();
});

test('janela estreita com rato (lista em gaveta): a barra fica em baixo enquanto se escreve', async ({ browser, server }) => {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 700 } });
  const page = await ctx.newPage();
  await loginOk(page, server);
  await put(page.request, server, 'Estreita');
  await open(page, server, 'Estreita');
  await expect(page.locator('#docTitle')).toHaveValue('Estreita');
  await page.locator('.seg button[data-mode="write"]').click();
  await expect(bar(page)).toBeHidden();
  await line(page, 'outra linha').click();
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).toHaveClass(/docked/);
  expect(Math.round((await box(bar(page))).bottom)).toBe(700);
  // os menus da barra abrem por cima dela, junto ao botão
  await drop(page, 'inserir').click();
  await expect(menu(page)).toBeVisible();
  await expect(menu(page)).not.toHaveClass(/docked/);
  expect((await box(menu(page))).bottom).toBeLessThanOrEqual((await box(bar(page))).top);
  await item(page, 'tabela').click();
  await expect.poll(() => text(page)).toContain('| Coluna 1 | Coluna 2 | Coluna 3 |');
  await page.locator('#docTitle').click();
  await expect(bar(page)).toBeHidden();
  await ctx.close();
});
