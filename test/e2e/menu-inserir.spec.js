'use strict';
// Menu «/» do editor: escrever / no início da linha ou depois de um espaço abre um menu com os comandos de
// inserção (public/js/inserir.js). Com o teclado, o rato e o toque; no Markdown, no texto formatado e na nota ao
// lado; cada entrada; o submenu Inserir do ⋯ (a mesma lista) e a opção das Definições que o desliga.
const { test, expect, loginOk, login, openSettings, USER, PASS } = require('./fixtures');
const I = require('../../public/js/inserir.js').paraLingua('pt-PT'); // os e2e correm em pt-PT

test.describe.configure({ mode: 'serial' });

// O servidor é partilhado com outros ficheiros de teste: tudo o que aqui se cria fica nesta pasta
const F = 'MenuInserir';
const h = (server) => ({ headers: { Origin: server.base } });
const put = (request, server, name, content) => request.post(server.base + '/api/docs', { data: { path: `${F}/${name}`, content }, ...h(server) });
const contentOf = async (page, server, name) => (await (await page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/${name}`), h(server))).json()).content;
const menu = (page) => page.locator('#slashMenu');
const options = (page) => menu(page).locator('button[role="option"]');
const selected = (page) => menu(page).locator('button[aria-selected="true"]');
const ed = (page) => page.locator('.editor-pane .cm-content');
// O texto do editor, tal como está escrito (no modo Escrever cada linha é um elemento)
const text = (page, host = '.editor-pane') => page.locator(`${host} .cm-content .cm-line`).evaluateAll((ls) => ls.map((l) => l.textContent).join('\n'));
const box = (loc) => loc.evaluate((n) => { const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; });
const today = (page, days = 0) => page.evaluate((n) => MarktonTarefas.addDays(MarktonTarefas.isoDate(new Date()), n), days);

// Abre uma nota (criada com este texto) no modo Escrever, com o cursor no fim
async function open(page, server, name, content = '') {
  await put(page.request, server, name, content);
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/${name}`));
  await expect(page.locator('#docTitle')).toHaveValue(name.slice(name.lastIndexOf('/') + 1));
  await page.locator('.seg button[data-mode="write"]').click();
  await ed(page).click();
  await page.keyboard.press('Control+End');
}
// Apaga tudo e escreve «/pesquisa»: o menu fica aberto
async function slash(page, query = '') {
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.keyboard.type('/' + query);
  await expect(menu(page)).toBeVisible();
}
// O seletor de ficheiros que `acao` abre. O Playwright só pede ao browser que lhe entregue o seletor (em vez de o
// abrir) quando alguém fica à espera do «filechooser», e não espera pela resposta a esse pedido: uma tecla enviada
// logo a seguir pode ser atendida primeiro, e aí o Chrome sem janela cancela o seletor e o evento nunca chega. Uma
// ida à página entre os dois, que só volta depois de o pedido estar atendido, tira a corrida.
async function fileChooser(page, acao) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.evaluate(() => {}).then(acao)
  ]);
  return chooser;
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

test('teclado: / abre o menu junto ao cursor, filtra sem acentos, Enter e Tab escolhem, Esc fecha e deixa o /', async ({ page, server }) => {
  await loginOk(page, server);
  await open(page, server, 'Teclado', '# Teclado\n\n');
  await expect(menu(page)).toBeHidden();
  await page.keyboard.type('/');
  await expect(menu(page)).toBeVisible();
  await expect(menu(page)).not.toHaveClass(/docked/);
  // todos os comandos da lista, pela ordem dela, com o primeiro escolhido
  await expect(options(page)).toHaveText(I.comandos('menu').map((c) => new RegExp('^' + c.nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))));
  await expect(selected(page)).toHaveAttribute('data-id', 'titulo-1');
  // junto ao cursor: por baixo da linha onde se escreveu, dentro do ecrã
  const line = await box(page.locator('.editor-pane .cm-line').last());
  const m = await box(menu(page));
  expect(m.top).toBeGreaterThanOrEqual(line.bottom);
  expect(m.top - line.bottom).toBeLessThan(16);
  expect(Math.abs(m.left - line.left)).toBeLessThan(40);
  expect(m.bottom).toBeLessThanOrEqual(page.viewportSize().height);

  // filtra enquanto se escreve, sem distinguir acentos nem maiúsculas
  await page.keyboard.type('tab');
  await expect(options(page).first()).toHaveAttribute('data-id', 'tabela');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('TITULO');
  await expect(options(page)).toHaveText([/^Título 1/, /^Título 2/, /^Título 3/]);
  // as setas mudam a escolha (e dão a volta)
  await page.keyboard.press('ArrowDown');
  await expect(selected(page)).toHaveAttribute('data-id', 'titulo-2');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(selected(page)).toHaveAttribute('data-id', 'titulo-3');
  // Enter escolhe: o «/titulo» sai e fica o bloco
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeHidden();
  await expect.poll(() => text(page)).toBe('# Teclado\n\n### ');
  await page.keyboard.type('Secção\n\n');
  // Tab também escolhe
  await page.keyboard.type('/citac');
  await expect(selected(page)).toHaveAttribute('data-id', 'citacao');
  await page.keyboard.press('Tab');
  await expect.poll(() => text(page)).toBe('# Teclado\n\n### Secção\n\n> ');
  await page.keyboard.type('Uma frase');
  // depois de texto e de um espaço também abre; Esc fecha e deixa o / no texto
  await page.keyboard.type(' /');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await expect.poll(() => text(page)).toBe('# Teclado\n\n### Secção\n\n> Uma frase /');
  // fechado com Esc, continuar a escrever não o reabre
  await page.keyboard.type('tab');
  await expect(menu(page)).toBeHidden();
  // sem resultados o menu esconde-se e o Enter volta a ser do editor; ao apagar letras reaparece
  await page.keyboard.type(' /tabx');
  await expect(menu(page)).toBeHidden();
  await page.keyboard.press('Backspace');
  await expect(options(page).first()).toHaveAttribute('data-id', 'tabela');
  await page.keyboard.type('x');
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page)).toBe('# Teclado\n\n### Secção\n\n> Uma frase /tab /tabx\n> ');
  // apagar o / fecha; anular desfaz a inserção de uma vez
  await page.keyboard.type('/');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Backspace');
  await expect(menu(page)).toBeHidden();
  await page.keyboard.type('/linha');
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page)).toBe('# Teclado\n\n### Secção\n\n> Uma frase /tab /tabx\n\n---\n');
  await page.keyboard.press('Control+z');
  await expect.poll(() => text(page)).toBe('# Teclado\n\n### Secção\n\n> Uma frase /tab /tabx\n> /linha');
  await expect.poll(() => contentOf(page, server, 'Teclado'), { timeout: 8000 }).toContain('### Secção\n\n> Uma frase /tab /tabx\n> /linha');
});

test('não abre dentro de código, de fórmulas, de ligações e URLs, nem a meio de uma palavra', async ({ page, server }) => {
  await loginOk(page, server);
  await open(page, server, 'NaoAbre', '```\ncódigo\n```\n\n$$\nx\n$$\n\ntexto\n');
  const never = async (typed) => { await page.keyboard.type(typed); await expect(menu(page)).toBeHidden(); };
  // dentro do bloco de código e do bloco da fórmula
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await never(' /');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await never(' /');
  // a meio de uma palavra, num URL, em código em linha e numa ligação
  await page.keyboard.press('Control+End');
  await never('e/ou km/h ');
  await never('https://example.com/caminho ');
  await never('`ls /');
  await never('` [texto /');
  await never('](https://example.com) [[Pasta /');
  await never(']] $a /');
  await never('$ ');
  // colar um / não abre (nem continuar a escrever a seguir a ele): só abre quando se escreve o /
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', 'colado /');
    document.querySelector('.editor-pane .cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect.poll(() => text(page)).toMatch(/colado \/$/);
  await expect(menu(page)).toBeHidden();
  await never('tab ');
  // e a seguir a isto tudo, um / depois de um espaço abre
  await page.keyboard.type('/');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
});

test('rato: clicar numa entrada insere-a e o editor fica com o foco', async ({ page, server }) => {
  await loginOk(page, server);
  await open(page, server, 'Rato', 'Compras ');
  await page.keyboard.type('/');
  await options(page).filter({ hasText: 'Título 2' }).click();
  await expect(menu(page)).toBeHidden();
  await expect.poll(() => text(page)).toBe('## Compras');
  await page.keyboard.type(' da semana\n/');
  await options(page).filter({ hasText: /^Lista numerada/ }).click();
  await page.keyboard.type('pão');
  await expect.poll(() => text(page)).toBe('## Compras da semana\n1. pão');
  // clicar fora (noutro sítio do texto) fecha o menu
  await page.keyboard.type(' /');
  await expect(menu(page)).toBeVisible();
  await page.locator('.editor-pane .cm-line').first().click();
  await expect(menu(page)).toBeHidden();
  // sair do editor também
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' /');
  await expect(menu(page)).toBeVisible();
  await page.locator('#docTitle').click();
  await expect(menu(page)).toBeHidden();
});

test('ecrã de toque: o menu fica por cima do teclado, a toda a largura, e escolhe-se com um toque', async ({ browser, server }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, server);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await expect(page.locator('#startPage .start-head')).toBeVisible(); // a app acabou de arrancar (ver modos.spec.js)
  await put(page.request, server, 'Toque', '# Toque\n\nlinha\n');
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Toque`));
  await expect(page.locator('#docTitle')).toHaveValue('Toque');
  await page.locator('.seg button[data-mode="write"]').tap();
  await ed(page).locator('.cm-line', { hasText: 'linha' }).tap();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('/');
  await expect(menu(page)).toBeVisible();
  await expect(menu(page)).toHaveClass(/docked/);
  const m = await box(menu(page));
  expect(Math.round(m.width)).toBe(390);
  // em baixo, logo por cima da barra de formatação (que fica por cima do teclado enquanto se escreve)
  const bar = await box(page.locator('#fmtBar'));
  expect(Math.round(bar.bottom)).toBe(780);
  expect(Math.abs(m.bottom - bar.top)).toBeLessThan(1.5);
  expect(m.height).toBeLessThanOrEqual(210);
  // a linha onde se escreve continua à vista, por cima do menu
  const line = await box(page.locator('.editor-pane .cm-line').last());
  expect(line.bottom).toBeLessThanOrEqual(m.top);
  // a lista rola e escolhe-se com um toque; o editor não perde o foco
  await page.keyboard.type('tar');
  await options(page).filter({ hasText: /^Tarefa/ }).first().tap();
  await expect(menu(page)).toBeHidden();
  await page.keyboard.type('Comprar pão');
  await expect.poll(() => text(page)).toBe('# Toque\n\nlinha\n- [ ] Comprar pão');
  // uma entrada lá de baixo: rola-se a lista e toca-se
  await page.keyboard.type('\n/');
  const last = options(page).filter({ hasText: 'Lista de notas' });
  await last.scrollIntoViewIfNeeded();
  await last.tap();
  await expect.poll(() => contentOf(page, server, 'Toque'), { timeout: 8000 }).toContain('tipo: lista');
  await ctx.close();
});

test('texto formatado: o menu abre e o bloco inserido aparece desenhado', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Formatado', '# Formatado\n\nUm parágrafo.\n');
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Formatado`));
  await expect(page.locator('#docTitle')).toHaveValue('Formatado');
  await page.locator('.seg button[data-mode="live"]').click();
  const live = page.locator('.cm-editor.cm-lp');
  await expect(live).toBeVisible();
  await live.locator('.cm-line', { hasText: 'Um parágrafo.' }).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n/');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.type('titulo 2');
  await expect(options(page)).toHaveCount(1);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Novo título\n\n/tab');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Produto');
  // com o cursor fora, o título e a tabela aparecem desenhados
  await live.locator('.cm-line', { hasText: 'Um parágrafo.' }).click();
  await expect(live.locator('.cm-lp-h2')).toHaveText('Novo título');
  await expect(live.locator('.cm-lp-block table th')).toHaveText(['Produto', 'Coluna 2', 'Coluna 3']);
  await expect(live.locator('.cm-lp-block table tbody tr')).toHaveCount(2);
  await expect.poll(() => contentOf(page, server, 'Formatado'), { timeout: 8000 })
    .toBe('# Formatado\n\nUm parágrafo.\n\n## Novo título\n\n| Produto | Coluna 2 | Coluna 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n');
  await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('.seg button[data-mode="read"]')).toHaveAttribute('aria-pressed', 'true');
});

test('cada entrada: títulos, listas, tarefa, citação, tabela, fórmula, diagrama, linha, ligação, data e hora', async ({ page, server }) => {
  await loginOk(page, server);
  await open(page, server, 'Entradas', '');
  const pick = async (query, id) => {
    await slash(page, query);
    await expect(selected(page)).toHaveAttribute('data-id', id);
    await page.keyboard.press('Enter');
    await expect(menu(page)).toBeHidden();
  };
  await pick('titulo 1', 'titulo-1');
  await expect.poll(() => text(page)).toBe('# ');
  await pick('h2', 'titulo-2');
  await expect.poll(() => text(page)).toBe('## ');
  await pick('titulo 3', 'titulo-3');
  await expect.poll(() => text(page)).toBe('### ');
  await pick('lista', 'lista');
  await expect.poll(() => text(page)).toBe('- ');
  await pick('numerada', 'lista-numerada');
  await expect.poll(() => text(page)).toBe('1. ');
  await pick('tarefa', 'tarefa');
  await expect.poll(() => text(page)).toBe('- [ ] ');
  await pick('citacao', 'citacao');
  await expect.poll(() => text(page)).toBe('> ');
  // tabela 3×3, com o primeiro cabeçalho selecionado (escrever troca-o)
  await pick('tabela', 'tabela');
  await expect.poll(() => text(page)).toBe('| Coluna 1 | Coluna 2 | Coluna 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n');
  await page.keyboard.type('Nome');
  await expect.poll(() => text(page)).toContain('| Nome | Coluna 2 | Coluna 3 |');
  await pick('formula', 'formula');
  await expect.poll(() => text(page)).toBe('$$\nE = mc^2\n$$\n');
  await page.keyboard.type('a^2');
  await expect.poll(() => text(page)).toBe('$$\na^2\n$$\n');
  await pick('mermaid', 'mermaid');
  await expect.poll(() => text(page)).toBe('```mermaid\nflowchart TD\n  A[Início] --> B[Fim]\n```\n');
  await pick('linha', 'linha');
  await expect.poll(() => text(page)).toBe('---\n');
  await pick('ligacao', 'ligacao');
  await expect.poll(() => text(page)).toBe('[texto](https://)');
  await page.keyboard.type('https://example.com');
  await expect.poll(() => text(page)).toBe('[texto](https://example.com)');
  await pick('hoje', 'data');
  await expect.poll(() => text(page)).toBe(await today(page));
  await pick('hora', 'hora');
  await expect.poll(() => text(page)).toMatch(/^\d\d:\d\d$/);
  // os diagramas desenham-se na pré-visualização
  await pick('diagrama', 'mermaid');
  await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('#preview .mermaid svg, #preview svg[id^="mermaid"]').first()).toBeVisible({ timeout: 15000 });
});

test('bloco de código: o segundo passo escolhe a linguagem (e o que se escreve filtra-a)', async ({ page, server }) => {
  await loginOk(page, server);
  await open(page, server, 'Codigo', '');
  await slash(page, 'codigo');
  await page.keyboard.press('Enter');
  // o menu continua aberto, agora com as linguagens; no texto fica só o /
  await expect(menu(page).locator('.slash-head')).toHaveText('Bloco de código');
  await expect(options(page).first()).toHaveText(/^Sem linguagem/);
  await expect.poll(() => text(page)).toBe('/');
  await page.keyboard.type('py');
  await expect(options(page)).toHaveText([/^Python/]);
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeHidden();
  await expect.poll(() => text(page)).toBe('```python\n\n```\n');
  // o cursor fica dentro do bloco
  await page.keyboard.type('print(1)');
  await expect.poll(() => text(page)).toBe('```python\nprint(1)\n```\n');
  // sem linguagem (a primeira opção), e uma que não está na lista
  await slash(page, 'cod');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page)).toBe('```\n\n```\n');
  await slash(page, 'cod');
  await page.keyboard.press('Enter');
  await page.keyboard.type('kotlin');
  await expect(options(page)).toHaveText([/^Usar «kotlin»/]);
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page)).toBe('```kotlin\n\n```\n');
  // Esc no segundo passo: fecha e deixa o / no texto
  await slash(page, 'cod');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await expect.poll(() => text(page)).toBe('/');
});

test('tarefa com data: escolhe-se a data no segundo passo ou no calendário', async ({ page, server }) => {
  await loginOk(page, server);
  await open(page, server, 'Datas', '');
  await slash(page, 'tarefa com');
  await expect(selected(page)).toHaveAttribute('data-id', 'tarefa-data');
  await page.keyboard.press('Enter');
  await expect(menu(page).locator('.slash-head')).toHaveText('Tarefa com data');
  await expect(options(page).first()).toHaveText(/^Hoje/);
  await expect(options(page).last()).toHaveText(/^Outra data…/);
  await page.keyboard.type('ama');
  await expect(options(page)).toHaveText([/^Amanhã/]);
  await page.keyboard.press('Enter');
  const tomorrow = await today(page, 1);
  await expect.poll(() => text(page)).toBe(`- [ ]  📅 ${tomorrow}`);
  // o cursor fica antes da data, para escrever a tarefa
  await page.keyboard.type('Pagar a renda');
  await expect.poll(() => text(page)).toBe(`- [ ] Pagar a renda 📅 ${tomorrow}`);
  // numa linha que já tem texto: a linha passa a ser a tarefa
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.keyboard.type('Ligar ao banco /prazo');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter'); // Hoje
  await expect.poll(() => text(page)).toBe(`- [ ] Ligar ao banco 📅 ${await today(page)}`);
  // uma data escrita por extenso
  await slash(page, 'tarefa com');
  await page.keyboard.press('Enter');
  await page.keyboard.type('2027-03-15');
  await expect(options(page)).toHaveText([/^15 de março de 2027/]);
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page)).toBe('- [ ]  📅 2027-03-15');
  // «Outra data…» pede-a num diálogo com o calendário; cancelar deixa tudo como estava
  await slash(page, 'tarefa com');
  await page.keyboard.press('Enter');
  await options(page).filter({ hasText: 'Outra data…' }).click();
  await expect(page.locator('#dialog')).toBeVisible();
  await expect(page.locator('#dialogInput')).toHaveAttribute('type', 'date');
  await page.locator('#dialogCancel').click();
  await expect(page.locator('#dialog')).toBeHidden();
  await expect.poll(() => text(page)).toBe('/');
  await slash(page, 'tarefa com');
  await page.keyboard.press('Enter');
  await page.keyboard.type('outra');
  await page.keyboard.press('Enter');
  await page.locator('#dialogInput').fill('2028-01-02');
  await page.locator('#dialogOk').click();
  await expect.poll(() => text(page)).toBe('- [ ]  📅 2028-01-02');
  await page.keyboard.type('Renovar o domínio');
  await expect.poll(() => contentOf(page, server, 'Datas'), { timeout: 8000 }).toBe('- [ ] Renovar o domínio 📅 2028-01-02');
  // a data conta: aparece como etiqueta na pré-visualização
  await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('#preview .due-chip, #preview .due').first()).toBeVisible();
});

test('imagem ou ficheiro abre o seletor; ligação a nota e nota embutida abrem as sugestões', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Destino', '# Destino\n\nTexto da nota de destino.\n');
  await open(page, server, 'Ligacoes', '');
  // imagem: o seletor de ficheiros do sistema
  await slash(page, 'imagem');
  await expect(selected(page)).toHaveAttribute('data-id', 'imagem');
  const chooser = await fileChooser(page, () => page.keyboard.press('Enter'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  await chooser.setFiles({ name: 'ponto.png', mimeType: 'image/png', buffer: png });
  await expect.poll(() => text(page), { timeout: 8000 }).toMatch(/^!\[ponto\]\(\/media\/[a-f0-9]+\.png\)$/);
  // ligação a nota: ficam os [[ ]] e abre a sugestão das notas
  await slash(page, 'ligacao a nota');
  await expect(selected(page)).toHaveAttribute('data-id', 'ligacao-nota');
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page)).toBe('[[]]');
  const tip = page.locator('.cm-tooltip-autocomplete');
  await expect(tip).toContainText('Destino');
  await page.keyboard.type('Dest');
  await tip.locator('li', { hasText: 'Destino' }).click();
  await expect.poll(() => text(page)).toBe('[[Destino]]');
  // nota embutida
  await slash(page, 'embutida');
  await expect(selected(page)).toHaveAttribute('data-id', 'nota-embutida');
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page)).toBe('![[]]');
  await expect(tip).toContainText('Destino');
  await page.keyboard.type('Dest');
  await tip.locator('li', { hasText: 'Destino' }).click();
  await expect.poll(() => text(page)).toBe('![[Destino]]');
  await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('#preview')).toContainText('Texto da nota de destino.');
});

test('propriedades: um bloco pronto com as chaves das outras notas da pasta (ou um exemplo), ou vai para o que já existe', async ({ page, server }) => {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: `${F}/Clientes` }, ...h(server) });
  await put(page.request, server, 'Clientes/Alfa', '---\ncliente: Alfa Lda\nestado: ativo\ndata: 2026-01-15\n---\n\n# Alfa\n\n- [ ] Ligar ao cliente Alfa\n- [x] Enviar a proposta\n');
  await put(page.request, server, 'Clientes/Beta', '---\ncliente: Beta SA\nestado: fechado\ndata: 2026-03-01\nvalor: 300\n---\n\n# Beta\n\n- [ ] Faturar à Beta\n');
  await put(page.request, server, 'Clientes/Gama', '---\ncliente: Gama\nestado: ativo\n---\n\n# Gama\n');
  // numa pasta onde as outras notas têm propriedades: as chaves mais comuns delas, por preencher
  await open(page, server, 'Clientes/Nova', '# Nova\n\nTexto ');
  await expect(page.locator('#docTitle')).toHaveValue('Nova');
  await page.keyboard.type('/prop');
  await expect(selected(page)).toHaveAttribute('data-id', 'propriedades');
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page)).toBe('---\ncliente: \nestado: \ndata: \n---\n\n# Nova\n\nTexto ');
  // o cursor fica no valor da primeira
  await page.keyboard.type('Delta');
  await expect.poll(() => text(page)).toBe('---\ncliente: Delta\nestado: \ndata: \n---\n\n# Nova\n\nTexto ');
  await expect.poll(() => contentOf(page, server, 'Clientes/Nova'), { timeout: 8000 }).toContain('cliente: Delta\nestado: \ndata: \n---');
  // a nota já tem o bloco: o menu leva o cursor para lá (para o fim da última propriedade), sem mexer no texto
  await page.keyboard.press('Control+End');
  await page.keyboard.type('/propriedades');
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page)).toBe('---\ncliente: Delta\nestado: \ndata: \n---\n\n# Nova\n\nTexto ');
  await page.keyboard.type('2026-12-24');
  await expect.poll(() => text(page)).toBe('---\ncliente: Delta\nestado: \ndata: 2026-12-24\n---\n\n# Nova\n\nTexto ');
  // na pré-visualização é a tabela das propriedades
  await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('#preview .props')).toContainText('Delta');

  // numa pasta sem propriedades: um exemplo (estado, a data de hoje e as etiquetas)
  await open(page, server, 'Exemplo', '# Exemplo\n\n');
  await page.keyboard.type('/prop');
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page)).toBe(`---\nestado: \ndata: ${await today(page)}\ntags: []\n---\n\n# Exemplo\n\n`);
  await page.keyboard.type('rascunho');
  await expect.poll(() => text(page)).toContain('---\nestado: rascunho\ndata: ');
});

test('vista, vista de tarefas e lista de notas: blocos que funcionam logo, sobre a pasta da nota', async ({ page, server }) => {
  await loginOk(page, server);
  await open(page, server, 'Clientes/Painel', '# Painel\n\n');
  await expect(page.locator('#docTitle')).toHaveValue('Painel');
  // vista: a pasta da nota, as chaves usadas nela e uma linha comentada por instrução
  await page.keyboard.type('/vista');
  await expect(options(page)).toHaveText([/^Vista/, /^Vista de tarefas/, /^Lista de notas/]);
  await page.keyboard.press('Enter');
  const vista = (await text(page)).split('\n');
  expect(vista.filter((l) => l && !l.startsWith('#'))).toEqual(['```vista', `de: pasta "${F}/Clientes"`, 'ordenar: data desc', 'colunas: nome, cliente, estado, data', 'tipo: tabela', '```']);
  for (const instrucao of ['de', 'onde', 'ordenar', 'colunas', 'tipo']) expect(vista.some((l) => l.startsWith(`# ${instrucao}: `) && l.includes(`Ex.: ${instrucao}:`)), instrucao).toBe(true);
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n/vista de tarefas');
  await expect(selected(page)).toHaveAttribute('data-id', 'vista-tarefas');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n/lista de notas');
  await expect(selected(page)).toHaveAttribute('data-id', 'vista-lista');
  await page.keyboard.press('Enter');
  const saved = await expect.poll(() => contentOf(page, server, 'Clientes/Painel'), { timeout: 8000 });
  await saved.toContain('tipo: tarefas\n# tarefas: abertas (as por fazer), feitas ou todas\ntarefas: abertas');
  await saved.toContain(`de: pasta "${F}/Clientes"\n# onde: só as notas com estas propriedades. Ex.: onde: estado = ativo\nordenar: nome\ntipo: lista`);

  // funcionam logo: na pré-visualização aparecem a tabela (da data mais recente para a mais antiga), as tarefas por fazer e a lista
  await page.locator('.seg button[data-mode="read"]').click();
  const table = page.locator('#preview .vista-tabela');
  await expect(table.locator('thead th')).toHaveText(['Nome', 'Cliente', 'Estado', 'Data']);
  await expect(table.locator('tbody tr td:first-child')).toHaveText(['Nova', 'Beta', 'Alfa', 'Gama', 'Painel']);
  await expect(page.locator('#preview .vista-error')).toHaveCount(0);
  const tasks = page.locator('#preview .vista-tarefas .vista-task');
  await expect(tasks).toHaveCount(2);
  await expect(page.locator('#preview .vista-tarefas')).toContainText('Ligar ao cliente Alfa');
  await expect(page.locator('#preview .vista-tarefas')).toContainText('Faturar à Beta');
  await expect(page.locator('#preview .vista-tarefas')).not.toContainText('Enviar a proposta');
  await expect(page.locator('#preview .vista-lista li')).toHaveText([/Alfa/, /Beta/, /Gama/, /Nova/, /Painel/]);

  // na raiz (sem pasta) a vista é sobre todas as notas: não leva «de:»
  await page.request.post(server.base + '/api/docs', { data: { path: 'MenuInserirRaiz', content: '' }, ...h(server) });
  await page.goto(server.base + '/#MenuInserirRaiz');
  await expect(page.locator('#docTitle')).toHaveValue('MenuInserirRaiz');
  await page.locator('.seg button[data-mode="write"]').click();
  await ed(page).click();
  await page.keyboard.type('/lista de notas');
  await page.keyboard.press('Enter');
  expect((await text(page)).split('\n').filter((l) => l && !l.startsWith('#'))).toEqual(['```vista', 'ordenar: nome', 'tipo: lista', '```']);
  await page.request.delete(server.base + '/api/docs/MenuInserirRaiz', h(server));
});

test('menu ⋯ → Inserir: a mesma lista de comandos (sem as marcas de linha), com a data escolhida num menu', async ({ page, server }) => {
  await loginOk(page, server);
  await open(page, server, 'Mais', 'antes ');
  await page.click('#moreBtn');
  await page.locator('#moreMenu [data-sub="insert"]').click();
  const sub = page.locator('#moreMenu [data-view="insert"] button[data-action]');
  await expect(sub).toHaveText(I.comandos('inserir').map((c) => c.nome));
  await sub.filter({ hasText: 'Tabela' }).click();
  await expect(page.locator('#moreMenu')).toBeHidden();
  await expect.poll(() => text(page)).toBe('antes\n\n| Coluna 1 | Coluna 2 | Coluna 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n');
  // bloco de código: sem o menu / não há onde escrever a linguagem; entra sem ela, com o texto selecionado lá dentro
  await page.keyboard.press('Control+a');
  await page.keyboard.type('x = 1');
  await page.keyboard.press('Control+a');
  await page.click('#moreBtn');
  await page.locator('#moreMenu [data-sub="insert"]').click();
  await page.locator('#moreMenu [data-action="ins:codigo"]').click();
  await expect.poll(() => text(page)).toBe('```\nx = 1\n```\n');
  // tarefa com data: a data escolhe-se num pequeno menu
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Entregar o relatório');
  await page.click('#moreBtn');
  await page.locator('#moreMenu [data-sub="insert"]').click();
  await page.locator('#moreMenu [data-action="ins:tarefa-data"]').click();
  const pop = page.locator('.popover');
  await expect(pop.locator('button').first()).toHaveText(/^Hoje/);
  await pop.locator('button', { hasText: 'Amanhã' }).click();
  await expect.poll(() => text(page)).toBe(`- [ ] Entregar o relatório 📅 ${await today(page, 1)}`);
});

test('nota ao lado: o menu também abre no editor da direita', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Esq', '# Esq\n\nVer [[Dir]].\n');
  await put(page.request, server, 'Dir', '# Dir\n');
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Esq`));
  await expect(page.locator('#docTitle')).toHaveValue('Esq');
  await page.locator('.seg button[data-mode="split"]').click();
  await page.locator('#preview a.wikilink', { hasText: 'Dir' }).click({ modifiers: ['Control'] });
  await expect(page.locator('#sidePane')).toBeVisible();
  await page.click('.side-seg button[data-side-mode="write"]');
  await page.locator('#sideEditorHost .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n/');
  await expect(menu(page)).toBeVisible();
  // junto ao cursor do editor da direita
  const host = await box(page.locator('#sideEditorHost'));
  const m = await box(menu(page));
  expect(m.left).toBeGreaterThanOrEqual(host.left - 1);
  await page.keyboard.type('tarefa');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Do lado direito');
  await expect.poll(() => contentOf(page, server, 'Dir'), { timeout: 8000 }).toBe('# Dir\n\n- [ ] Do lado direito');
  expect(await contentOf(page, server, 'Esq')).toBe('# Esq\n\nVer [[Dir]].\n');
  await page.click('#sideClose');
});

test('Definições → Editor e leitura: o menu / pode ser desligado (ligado por omissão) e fica memorizado', async ({ page, server }) => {
  await loginOk(page, server);
  await open(page, server, 'Desligar', '');
  await page.keyboard.type('/');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');

  await openSettings(page, 'editor');
  const sw = page.locator('.set-row[data-opt="menu-inserir"] .switch');
  await expect(page.locator('.set-row[data-opt="menu-inserir"]')).toContainText('Menu / para inserir blocos');
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  // encontra-se na pesquisa das Definições
  await page.locator('#settingsSearch, .settings-search input').first().fill('slash');
  await expect(page.locator('.settings-results, .set-results').first()).toContainText('Menu / para inserir blocos');

  // desligado: escrever / é só escrever /
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Desligar`));
  await expect(page.locator('#docTitle')).toHaveValue('Desligar');
  await page.locator('.seg button[data-mode="write"]').click();
  await ed(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' /tab');
  await expect(menu(page)).toBeHidden();
  await page.keyboard.press('Enter');
  await expect.poll(() => text(page)).toBe('/ /tab\n');
  // continua desligado depois de recarregar; o submenu Inserir do ⋯ continua a funcionar
  await page.reload();
  await expect(page.locator('#docTitle')).toHaveValue('Desligar');
  await ed(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('/');
  await expect(menu(page)).toBeHidden();
  await page.click('#moreBtn');
  await page.locator('#moreMenu [data-sub="insert"]').click();
  await page.locator('#moreMenu [data-action="ins:linha"]').click();
  await expect.poll(() => text(page)).toContain('---');

  // voltar a ligar
  await openSettings(page, 'editor');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Desligar`));
  await expect(page.locator('#docTitle')).toHaveValue('Desligar');
  await page.locator('.seg button[data-mode="write"]').click();
  await ed(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' /');
  await expect(menu(page)).toBeVisible();
});
