'use strict';
// Duas notas lado a lado (ecrãs largos): cada painel tem os seus separadores e o seu cabeçalho (nome, estado da
// gravação e modo); a barra de formatação, os atalhos, o menu «/» e o «Sobre a nota» são do painel com o foco.
// No telemóvel não há dois painéis.
const { test, expect, loginOk, USER, PASS, deleteTwice } = require('./fixtures');
const C = require('../../public/js/cifra.js');

test.describe.configure({ mode: 'serial' });

const F = 'Lado';
const h = (server) => ({ headers: { Origin: server.base } });
const url = (p) => '/api/docs/' + encodeURIComponent(p);
const left = (page) => page.locator('#group');
const right = (page) => page.locator('#group2');
const tab = (g, name) => g.locator(`.doctab[data-path="${F}/${name}"]`);
const editorOf = (g) => g.locator('.editor-pane .cm-content');
const contentOf = (page, server, name) => page.request.get(server.base + url(`${F}/${name}`), h(server)).then((r) => r.json()).then((d) => d.content);

async function put(page, server, name, content) {
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/${name}`, content }, ...h(server) });
}
async function setup(page, server) {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await put(page, server, 'Esq', '# Esq\n\nVer [[Dir]] e [[Outra]].\n\nalfa\n');
  await put(page, server, 'Dir', '# Dir\n\nTexto da direita com [[Outra]].\n\nbeta\n');
  await put(page, server, 'Outra', '# Outra\n\nOutra nota.\n');
  await page.evaluate(() => { localStorage.removeItem('markton:lado'); localStorage.removeItem('markton:vista'); });
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Esq`));
  await expect(page.locator('#docTitle')).toHaveValue('Esq');
}
// Esq à esquerda, Dir à direita (Ctrl+clique numa ligação abre ao lado)
async function twoNotes(page, server) {
  await setup(page, server);
  await page.locator('#preview a.wikilink', { hasText: 'Dir' }).click({ modifiers: ['Control'] });
  await expect(right(page)).toBeVisible();
  await expect(page.locator('#paneTitle2')).toHaveValue('Dir');
  await expect(page.locator('#paneTitle')).toHaveValue('Esq');
}
// Seleciona a última palavra da nota de um painel (o clique dá-lhe o foco)
async function selectLastWord(page, g) {
  await editorOf(g).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.press('Control+Shift+ArrowLeft');
}

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('1440 px: cada painel tem separadores e modo; a barra, o Ctrl+E e o foco seguem o painel; fechar volta a uma nota', async ({ page, server }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await twoNotes(page, server);
  await expect(page.locator('body')).toHaveClass(/\bsplit\b/);

  // os dois painéis são iguais: separadores, cabeçalho com o nome, o estado da gravação e o seletor de modo
  for (const [g, name] of [[left(page), 'Esq'], [right(page), 'Dir']]) {
    await expect(g.locator('.doctabs')).toBeVisible();
    await expect(tab(g, name)).toBeVisible();
    await expect(g.locator('.pane-head')).toBeVisible();
    await expect(g.locator('.pane-title')).toHaveValue(name);
    await expect(g.locator('.pane-status')).toHaveText(/Guardado/);
    await expect(g.locator('.pane-seg button')).toHaveCount(3);
    await expect(g.locator('.pane-seg button[data-mode="write"]')).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(tab(left(page), 'Dir')).toHaveCount(0);
  await expect(tab(right(page), 'Esq')).toHaveCount(0);
  // a barra de formatação é uma só, por cima dos dois; o «Ambos» não está nos painéis
  await expect(page.locator('#fmtBar')).toHaveCount(1);
  await expect(page.locator('#fmtBar')).toBeVisible();
  await expect(page.locator('.pane-seg button[data-mode="split"]')).toHaveCount(0);

  // quem abriu ao lado foi para lá: o painel da direita tem o foco
  await expect(right(page)).toHaveClass(/\bactive\b/);
  await expect(left(page)).not.toHaveClass(/\bactive\b/);

  // o foco muda com um clique: a linha de cor, o «Sobre a nota» e o título da janela vão com ele
  await left(page).locator('.preview-pane, .editor-pane').first().click();
  await expect(left(page)).toHaveClass(/\bactive\b/);
  await expect(right(page)).not.toHaveClass(/\bactive\b/);
  await expect(page.locator('#outline')).toContainText('Esq');
  await expect(page).toHaveTitle(/^Esq/);
  await right(page).locator('.pane-head').click();
  await expect(right(page)).toHaveClass(/\bactive\b/);
  await expect(page.locator('#outline')).toContainText('Dir');
  await expect(page).toHaveTitle(/^Dir/);

  // o negrito da barra vai para a nota com o foco: primeiro à esquerda…
  await selectLastWord(page, left(page));
  await expect(left(page)).toHaveClass(/\bactive\b/);
  await page.click('#fmtBar button[data-fmt="bold"]');
  await expect.poll(() => contentOf(page, server, 'Esq'), { timeout: 8000 }).toContain('**alfa**');
  expect(await contentOf(page, server, 'Dir')).not.toContain('**');
  // …e depois à direita
  await selectLastWord(page, right(page));
  await expect(right(page)).toHaveClass(/\bactive\b/);
  await page.click('#fmtBar button[data-fmt="bold"]');
  await expect.poll(() => contentOf(page, server, 'Dir'), { timeout: 8000 }).toContain('**beta**');
  expect((await contentOf(page, server, 'Esq')).match(/\*\*/g)).toHaveLength(2);
  await expect(right(page).locator('.pane-status')).toHaveText(/Guardado/);

  // Ctrl+E muda só o modo do painel com o foco (Markdown → Formatado → Ler)
  await page.keyboard.press('Control+e');
  await expect(right(page).locator('.pane-seg button[data-mode="live"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(right(page)).toHaveAttribute('data-view', 'read');
  await expect(right(page)).toHaveClass(/\blive\b/);
  await expect(left(page)).toHaveAttribute('data-view', 'write');
  await expect(left(page).locator('.pane-seg button[data-mode="write"]')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+e');
  await expect(right(page).locator('.pane-seg button[data-mode="read"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(right(page).locator('.preview-pane')).toContainText('Texto da direita');
  await expect(left(page)).toHaveAttribute('data-view', 'write');
  // à esquerda, depois de lhe dar o foco
  await editorOf(left(page)).click();
  await page.keyboard.press('Control+e');
  await expect(left(page).locator('.pane-seg button[data-mode="live"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(right(page).locator('.pane-seg button[data-mode="read"]')).toHaveAttribute('aria-pressed', 'true');
  // o seletor de cada cabeçalho é do seu painel
  await right(page).locator('.pane-seg button[data-mode="write"]').click();
  await expect(right(page)).toHaveAttribute('data-view', 'write');
  await expect(left(page)).toHaveClass(/\blive\b/);

  // fechar um painel volta ao ecrã de uma só nota
  await page.click('#paneClose2');
  await expect(right(page)).toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/\bsplit\b/);
  await expect(page.locator('#docTitle')).toBeVisible();
  await expect(page.locator('#docTitle')).toHaveValue('Esq');
  await expect(left(page).locator('.pane-head')).toBeHidden();
  await expect(page.locator('.bar .mode-seg')).toBeVisible();
  await expect(tab(left(page), 'Dir')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('markton:lado'))).toBeNull();
});

test('fechar o painel da esquerda: fica a nota da direita, sozinha', async ({ page, server }) => {
  await twoNotes(page, server);
  await page.click('#paneClose');
  await expect(page.locator('body')).not.toHaveClass(/\bsplit\b/);
  await expect(page.locator('#docTitle')).toHaveValue('Dir');
  await expect(page.locator('.doctab[data-path="Lado/Esq"]')).toHaveCount(0);
  await expect(page.locator('.doctab[data-path="Lado/Dir"]')).toBeVisible();
  // e volta a dividir-se como antes
  await page.keyboard.press('Control+P');
  await page.keyboard.type('Outra');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('body')).toHaveClass(/\bsplit\b/);
  const g = page.locator('.group.active');
  await expect(g.locator('.pane-title')).toHaveValue('Outra');
  await expect(page.locator('.group:not(.active) .pane-title')).toHaveValue('Dir');
});

test('ligações ficam no painel; escrever nos dois grava cada nota; trocar; fica memorizado; abrir aqui tira do outro', async ({ page, server }) => {
  await twoNotes(page, server);
  // uma ligação na nota da direita abre à direita
  await right(page).locator('.pane-seg button[data-mode="read"]').click();
  await right(page).locator('.preview-pane a.wikilink', { hasText: 'Outra' }).click();
  await expect(page.locator('#paneTitle2')).toHaveValue('Outra');
  await expect(tab(right(page), 'Dir')).toBeVisible();
  await expect(page.locator('#paneTitle')).toHaveValue('Esq');

  await right(page).locator('.pane-seg button[data-mode="write"]').click();
  await editorOf(right(page)).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nEscrito ao lado.');
  await expect.poll(() => contentOf(page, server, 'Outra'), { timeout: 8000 }).toContain('Outra nota.\n\nEscrito ao lado.');
  await expect(page.locator('#paneStatus2')).toHaveText(/Guardado/);
  // a da esquerda continua a funcionar ao mesmo tempo
  await editorOf(left(page)).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Escrito à esquerda.');
  await expect.poll(() => contentOf(page, server, 'Esq'), { timeout: 8000 }).toContain('Escrito à esquerda.');
  // escrever logo a seguir a mudar de painel não se perde
  await editorOf(right(page)).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Mais.');
  await editorOf(left(page)).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' E mais.');
  await expect.poll(() => contentOf(page, server, 'Outra'), { timeout: 8000 }).toContain('Escrito ao lado. Mais.');
  await expect.poll(() => contentOf(page, server, 'Esq'), { timeout: 8000 }).toContain('Escrito à esquerda. E mais.');

  // trocar os painéis de lado (pelos comandos)
  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('Trocar os painéis');
  await page.keyboard.press('Enter');
  await expect(page.locator('#groups > .group:not([hidden])').first().locator('.pane-title')).toHaveValue('Outra');
  await expect(page.locator('#groups > .group:not([hidden])').last().locator('.pane-title')).toHaveValue('Esq');

  // os painéis ficam memorizados
  await page.reload();
  await expect(page.locator('body')).toHaveClass(/\bsplit\b/);
  await expect(page.locator('#groups > .group:not([hidden])').first().locator('.pane-title')).toHaveValue('Outra');
  await expect(page.locator('#groups > .group:not([hidden])').last().locator('.pane-title')).toHaveValue('Esq');
  await expect(page.locator('#groups > .group:not([hidden])').first().locator('.doctab')).toHaveCount(2);

  // abrir no painel com o foco uma nota do outro tira-a de lá; o outro fecha-se, se ficar vazio
  await editorOf(page.locator('#groups > .group:not([hidden])').first()).click();
  await page.click(`.doc-row[data-path="${F}/Esq"]:not([data-fav])`);
  await expect(page.locator('body')).not.toHaveClass(/\bsplit\b/);
  await expect(page.locator('#docTitle')).toHaveValue('Esq');
  await expect(page.locator('#groups > .group:not([hidden]) .doctab')).toHaveCount(3);
});

test('Ctrl+Enter no abrir rápido; mudar o nome e apagar a nota do outro painel', async ({ page, server }) => {
  await setup(page, server);
  await page.keyboard.press('Control+P');
  await page.keyboard.type('Outra');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('#paneTitle2')).toHaveValue('Outra');
  await expect(page.locator('#paneTitle')).toHaveValue('Esq');
  // o foco volta para a esquerda
  await editorOf(left(page)).click();
  await expect(left(page)).toHaveClass(/\bactive\b/);

  // mudar o nome pela lista: o painel da direita acompanha
  await page.hover(`.doc-row[data-path="${F}/Outra"]:not([data-fav])`);
  await page.click(`.row-wrap.doc:has(.doc-row[data-path="${F}/Outra"]:not([data-fav])) .row-act:not(.danger)`);
  await page.click('.popover button:has-text("Mudar o nome")');
  await page.keyboard.type('Outra nova');
  await page.keyboard.press('Enter');
  await expect(page.locator('#paneTitle2')).toHaveValue('Outra nova');
  await expect(right(page).locator(`.doctab[data-path="${F}/Outra nova"]`)).toBeVisible();
  await editorOf(right(page)).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('mais');
  await expect.poll(() => contentOf(page, server, 'Outra nova'), { timeout: 8000 }).toContain('mais');

  // apagar: o painel da direita fica sem separadores e fecha-se
  await editorOf(left(page)).click();
  await page.hover(`.doc-row[data-path="${F}/Outra nova"]:not([data-fav])`);
  await deleteTwice(page, `.row-wrap.doc:has(.doc-row[data-path="${F}/Outra nova"]:not([data-fav])) .row-act.danger`);
  await expect(right(page)).toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/\bsplit\b/);
  await expect(page.locator('#docTitle')).toHaveValue('Esq');
});

test('notas cifradas: abrem-se, desbloqueiam e gravam cifradas no painel da direita', async ({ page, server }) => {
  const FRASE = 'correta bateria cavalo agrafo';
  const P = `${F}/Cofre`;
  await setup(page, server);
  await put(page, server, 'Cofre', '# por cifrar\n');
  const d = await (await page.request.get(server.base + url(P), h(server))).json();
  const { file } = await C.encrypt('# Cofre\n\nO código é SEGREDO-9.\n', FRASE, { path: P });
  expect((await page.request.put(server.base + url(P), { data: { content: file, baseUpdated: d.updated, cifra: 'cifrar' }, ...h(server) })).status()).toBe(200);
  await page.reload();
  await expect(page.locator('#docTitle')).toHaveValue('Esq');

  await page.keyboard.press('Control+P');
  await page.keyboard.type('Cofre');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('#paneTitle2')).toHaveValue('Cofre');
  await expect(page.locator('#lockPane2')).toBeVisible();
  await expect(page.locator('#lockPane')).toBeHidden();
  await page.fill('#lockInput2', FRASE);
  await page.click('#lockBtn2');
  await expect(page.locator('#lockPane2')).toBeHidden();
  await expect(editorOf(right(page))).toContainText('SEGREDO-9');
  await editorOf(right(page)).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Mais um.');
  await expect.poll(async () => (await C.decrypt(await contentOf(page, server, 'Cofre'), FRASE, { path: P })).text, { timeout: 8000 }).toContain('Mais um.');
  expect(await contentOf(page, server, 'Cofre')).not.toContain('SEGREDO');
  // a da esquerda continua normal
  await editorOf(left(page)).click();
  await expect(page.locator('body')).not.toHaveClass(/note-cifrada/);
  // bloquear tudo: a nota da direita sai da vista já, mesmo sem o foco
  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('Bloquear');
  await page.keyboard.press('Enter');
  await expect(page.locator('#lockPane2')).toBeVisible();
  await expect(right(page)).not.toContainText('SEGREDO-9');
  await expect(page.locator('#paneTitle')).toHaveValue('Esq');
});

test('conflito na nota do outro painel: aparece lá e resolve-se lá', async ({ page, server }) => {
  await twoNotes(page, server);
  await editorOf(right(page)).click();
  await page.keyboard.press('Control+End');
  // o servidor muda a nota enquanto se escreve nela, e o foco passa para a esquerda antes de gravar
  const d = await (await page.request.get(server.base + url(`${F}/Dir`), h(server))).json();
  await page.request.put(server.base + url(`${F}/Dir`), { data: { content: '# Dir\n\nmudado noutro sítio\n', baseUpdated: d.updated }, ...h(server) });
  await page.keyboard.type('daqui');
  await editorOf(left(page)).click();
  await expect(page.locator('#conflict2')).toBeVisible();
  await expect(page.locator('#conflict')).toBeHidden();
  await expect(page.locator('#paneStatus2')).toHaveText(/onflito/);
  await page.click('#conflictKeep2');
  await expect(right(page)).toHaveClass(/\bactive\b/);
  await expect.poll(() => contentOf(page, server, 'Dir'), { timeout: 8000 }).toContain('daqui');
  await expect(page.locator('#conflict2')).toBeHidden();
});

test('390 px (telemóvel): continua uma só nota, sem painéis', async ({ browser, server }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'pt-PT' });
  const page = await ctx.newPage();
  await setup(page, server);
  // mesmo com dois painéis memorizados de um ecrã largo
  await page.evaluate((f) => localStorage.setItem('markton:lado', JSON.stringify({ space: '', paths: [f + '/Dir'], active: f + '/Dir', view: 'write', live: false, focus: 0 })), F);
  await page.reload();
  await expect(page.locator('#docTitle')).toHaveValue('Esq');
  await expect(page.locator('body')).not.toHaveClass(/\bsplit\b/);
  await expect(right(page)).toBeHidden();
  // o segundo painel nem está na página, e o cabeçalho do primeiro não se vê
  await expect(page.locator('#group2')).toHaveCount(0);
  await expect(page.locator('.pane-head')).toHaveCount(1);
  await expect(page.locator('.pane-head')).toBeHidden();
  await expect(page.locator('.bar .mode-seg')).toBeVisible();
  await expect(page.locator('.bar .mode-seg button:visible')).toHaveCount(3);

  // abrir «ao lado» (Ctrl+Enter no abrir rápido) abre a nota no lugar dela, como sempre
  await page.evaluate(() => document.querySelector('#quickBtn').click());
  await page.keyboard.type('Dir');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('#docTitle')).toHaveValue('Dir');
  await expect(page.locator('body')).not.toHaveClass(/\bsplit\b/);
  await expect(right(page)).toBeHidden();
  // os separadores (só com mais de um) e a barra de formatação por cima do teclado continuam os de sempre
  await expect(page.locator('#docTabsBar')).toBeVisible();
  await expect(page.locator('#docTabsBar .doctab')).toHaveCount(2);
  await page.locator('#group .editor-pane .cm-content').click();
  await expect(page.locator('#fmtBar')).toHaveClass(/\bdocked\b/);
  await ctx.close();
});

test('de um ecrã largo para um estreito: os separadores da direita passam para os da esquerda', async ({ page, server }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await twoNotes(page, server);
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(page.locator('body')).not.toHaveClass(/\bsplit\b/);
  await expect(right(page)).toBeHidden();
  await expect(page.locator('#group .doctab')).toHaveCount(2);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('body')).not.toHaveClass(/\bsplit\b/);
});
