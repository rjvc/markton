'use strict';
const { test, expect, login, loginOk, deleteTwice, logoutUi } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

test('login: erro com password errada e entrada sem diálogos nativos', async ({ page, server }) => {
  page.on('dialog', (d) => { throw new Error('diálogo nativo: ' + d.message()); });
  await login(page, server, { pass: 'errada' });
  await expect(page.locator('#errorText')).toHaveText('Utilizador ou password incorretos.');
  await page.fill('#pass', 'password-de-teste-longa');
  await page.click('#submit');
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
  // abre na página de início
  await expect(page.locator('#startPage')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('editar grava no servidor e sobrevive a recarregar', async ({ page, server }) => {
  await loginOk(page, server);
  await page.goto(server.base + '/#Bem-vindo');
  await page.click('.cm-content');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nLinha nova escrita no teste');
  await expect(page.locator('#status')).toHaveText(/Guardado às/, { timeout: 5000 });
  const doc = await (await page.request.get(server.base + '/api/docs/Bem-vindo')).json();
  expect(doc.content).toContain('Linha nova escrita no teste');
  // depois de recarregar, o editor mostra a versão gravada (o CodeMirror só desenha as linhas visíveis)
  await page.reload(); // o endereço tem a nota: abre-a, não a página de início
  await expect(page.locator('#docTitle')).toHaveValue('Bem-vindo');
  await page.click('.cm-content');
  await page.keyboard.press('Control+End');
  await expect(page.locator('.cm-content')).toContainText('Linha nova escrita no teste');
});

test('pré-visualização: código, tabela, fórmula, diagrama e ligação entre notas', async ({ page, server }) => {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/docs', { data: { path: 'Render', content: '# Render\n\n```js\nconst a = 1;\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n$E=mc^2$\n\n```mermaid\ngraph LR\n  A --> B\n```\n\nVer [[Bem-vindo]].\n' }, headers: { Origin: server.base } });
  await page.goto(server.base + '/#Render');
  const p = page.locator('#preview');
  await expect(p.locator('.code-block .lang')).toHaveText('js');
  await expect(p.locator('table td').first()).toHaveText('1');
  await expect(p.locator('.katex').first()).toBeVisible();
  await expect(p.locator('.mermaid svg')).toBeVisible();
  await expect(p.locator('.render-error')).toHaveCount(0);
  await p.locator('a.wikilink').click();
  await expect(page.locator('#docTitle')).toHaveValue('Bem-vindo');
});

test('nova pasta e novo documento criados no local, com nome editável', async ({ page, server }) => {
  await loginOk(page, server);
  await page.click('#newFolder');
  const input = page.locator('.inline-edit');
  await expect(input).toHaveValue('Nova pasta');
  await expect(input).toBeFocused();
  await page.keyboard.type('Projetos');
  await page.keyboard.press('Enter');
  await expect(page.locator('.folder-row[data-path="Projetos"]')).toBeVisible();
  await page.click('#newDoc');
  await expect(page.locator('.inline-edit')).toHaveValue(/^Novo documento/);
  await page.keyboard.type('Ideias');
  await page.keyboard.press('Enter');
  await expect(page.locator('#docTitle')).toHaveValue('Ideias');
  await expect(page.locator('.cm-content')).toContainText('# Ideias');
  // mudar o nome diretamente no título
  await page.click('#docTitle');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Ideias soltas');
  await page.keyboard.press('Enter');
  await expect(page.locator('.doc-row[data-path="Ideias soltas"]')).toBeVisible();
});

test('título automático: o nome acompanha o primeiro "# título" até o mudares à mão', async ({ page, server }) => {
  await loginOk(page, server);
  await page.click('#newDoc');
  await expect(page.locator('.inline-edit')).toHaveValue(/^Novo documento/);
  await page.keyboard.press('Escape'); // fica com o nome por omissão
  await page.click('.cm-content');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('# Reunião de equipa\n\nNotas da reunião.');
  await expect(page.locator('#docTitle')).toHaveValue('Reunião de equipa', { timeout: 8000 });
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toBe('#Reunião de equipa');
  // continua a acompanhar enquanto o nome for igual ao título
  await page.click('.cm-content');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await page.keyboard.type(' semanal');
  await expect(page.locator('#docTitle')).toHaveValue('Reunião de equipa semanal', { timeout: 8000 });
  // o que se escreveu entretanto não se perdeu nem foi para um duplicado
  const list = await (await page.request.get(server.base + '/api/docs')).json();
  expect(list.docs.filter((d) => d.path.startsWith('Reunião')).map((d) => d.path)).toEqual(['Reunião de equipa semanal']);
  // mudar o nome à mão desliga a ligação
  await page.click('#docTitle');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Atas');
  await page.keyboard.press('Enter');
  await expect(page.locator('#docTitle')).toHaveValue('Atas');
  await page.click('.cm-content');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await page.keyboard.type(' (março)');
  // (o texto do estado depende de a nota ter sido reaberta depois de mudar o nome: o que conta é estar gravado)
  await expect.poll(async () => (await (await page.request.get(server.base + '/api/docs/Atas')).json()).content, { timeout: 8000 }).toContain('(março)');
  await page.waitForTimeout(2000);
  await expect(page.locator('#docTitle')).toHaveValue('Atas');
  // um documento existente com nome diferente do título nunca muda sozinho
  await page.goto(server.base + '/#Bem-vindo');
  await expect(page.locator('#docTitle')).toHaveValue('Bem-vindo');
});

test('arrastar documento para uma pasta', async ({ page, server }) => {
  await loginOk(page, server);
  await page.dragAndDrop('.doc-row[data-path="Ideias soltas"]', '.folder-row[data-path="Projetos"]');
  await expect(page.locator('#toast')).toContainText('movido para Projetos');
  const list = await (await page.request.get(server.base + '/api/docs')).json();
  expect(list.docs.map((d) => d.path)).toContain('Projetos/Ideias soltas');
});

test('apagar documento com Anular e restaurar a partir do Lixo', async ({ page, server }) => {
  await loginOk(page, server);
  await page.goto(server.base + '/#' + encodeURIComponent('Projetos/Ideias soltas'));
  await page.hover('.doc-row[data-path="Projetos/Ideias soltas"]');
  await deleteTwice(page, '.row-wrap.doc:has([data-path="Projetos/Ideias soltas"]) .row-act.danger');
  await expect(page.locator('#toast')).toContainText('foi para o lixo');
  await page.click('.toast-btn');
  await expect(page.locator('.doc-row[data-path="Projetos/Ideias soltas"]')).toBeVisible();
  // apagar de novo e restaurar pelo painel do lixo
  await page.hover('.doc-row[data-path="Projetos/Ideias soltas"]');
  await deleteTwice(page, '.row-wrap.doc:has([data-path="Projetos/Ideias soltas"]) .row-act.danger');
  await expect(page.locator('#toast')).toContainText('foi para o lixo');
  await page.click('#accountBtn');
  await page.click('.popover button:has-text("Lixo")');
  await expect(page.locator('.settings-head h2')).toHaveText('Lixo');
  await expect(page.locator('.trash-item')).toHaveCount(1);
  await page.click('.trash-item .btn:has-text("Restaurar")');
  await expect(page.locator('.trash-list')).toContainText('O lixo está vazio.');
});

test('diálogos: Enter confirma no campo; Escape cancela; em ações perigosas o foco fica em Cancelar', async ({ page, server }) => {
  await loginOk(page, server);
  await page.goto(server.base + '/#Render');
  // (com a nota aberta: o painel «Sobre esta nota» aparece quando ela abre, e tapava o menu aberto antes)
  await expect(page.locator('#docTitle')).toHaveValue('Render');
  await page.click('#moreBtn');
  await page.click('[data-action="move"]');
  await expect(page.locator('#dialogInput')).toBeFocused();
  await page.fill('#dialogInput', 'Arquivo');
  await page.keyboard.press('Enter');
  await expect(page.locator('#docTitle')).toHaveValue('Render');
  await expect(page.locator('#crumb')).toHaveText('Arquivo /');
  await page.click('#moreBtn');
  await page.click('[data-action="move"]');
  await page.fill('#dialogInput', 'Outra');
  await page.keyboard.press('Escape');
  await expect(page.locator('#crumb')).toHaveText('Arquivo /');
  // diálogo perigoso sem campo (apagar pelos comandos): Enter não apaga
  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('Apagar o documento');
  await page.keyboard.press('Enter');
  await expect(page.locator('#dialogCancel')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#docTitle')).toHaveValue('Render');
  await expect(page.locator('.doc-row[data-path="Arquivo/Render"]').first()).toBeVisible();
});

test('apagar pede dois cliques intencionais: o caixote passa a pedir confirmação', async ({ page, server }) => {
  const h = { headers: { Origin: server.base } };
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: 'Apagar-me' }, ...h });
  await page.request.post(server.base + '/api/docs', { data: { path: 'Apagar-me/Nota', content: 'x' }, ...h });
  await page.request.post(server.base + '/api/docs', { data: { path: 'Apagar-me/Outra', content: 'y' }, ...h });
  await page.reload();
  const folderBtn = page.locator('.row-wrap.folder:has(> [data-path="Apagar-me"]) > .row-actions .row-act.danger');
  const folderRow = page.locator('.folder-row[data-path="Apagar-me"]');

  // primeiro clique: só pede confirmação (com o que vai para o lixo)
  await folderRow.hover();
  await folderBtn.click();
  await expect(folderBtn).toHaveClass(/confirming/);
  await expect(folderBtn).toHaveText('Apagar tudo?');
  await expect(folderBtn).toHaveAttribute('title', /2 documentos/);
  // Esc cancela
  await page.keyboard.press('Escape');
  await expect(folderBtn).not.toHaveClass(/confirming/);
  // clicar noutro sítio também cancela
  await folderRow.hover();
  await folderBtn.click();
  await page.locator('#docTitle').click();
  await expect(folderBtn).not.toHaveClass(/confirming/);
  // um duplo clique não apaga (o segundo clique do duplo clique não conta)
  await folderRow.hover();
  await folderBtn.dblclick();
  await expect(folderBtn).toHaveClass(/confirming/);
  await expect(folderRow).toBeVisible();
  // e volta ao normal sozinho ao fim de uns segundos
  await expect(folderBtn).not.toHaveClass(/confirming/, { timeout: 6000 });

  // no menu ⋯ do documento: o item "Apagar documento" também pede confirmação
  await folderRow.click();
  const docRow = page.locator('.doc-row[data-path="Apagar-me/Nota"]');
  await docRow.hover();
  await page.locator('.row-wrap.doc:has([data-path="Apagar-me/Nota"]) .row-act:not(.danger)').click();
  const item = page.locator('.popover button.danger');
  await item.click();
  await expect(item).toHaveText('Confirmar: apagar documento');
  await expect(docRow).toBeVisible();
  await item.click();
  await expect(page.locator('#toast')).toContainText('"Nota" foi para o lixo.');
  await expect(docRow).toHaveCount(0);

  // teclado: Delete uma vez pede confirmação, a segunda apaga
  const other = page.locator('.doc-row[data-path="Apagar-me/Outra"]');
  await other.focus();
  await page.keyboard.press('Delete');
  await expect(page.locator('.row-wrap.doc:has([data-path="Apagar-me/Outra"]) .row-act.danger')).toHaveClass(/confirming/);
  await expect(other).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(page.locator('#toast')).toContainText('"Outra" foi para o lixo.');

  // a pasta (já vazia): dois cliques, sem mais diálogos
  await folderRow.hover();
  await deleteTwice(page, '.row-wrap.folder:has(> [data-path="Apagar-me"]) > .row-actions .row-act.danger');
  await expect(page.locator('#toast')).toContainText('A pasta "Apagar-me" foi para o lixo.');
  await expect(folderRow).toHaveCount(0);
  await expect(page.locator('#dialog')).toBeHidden();
});

test('partilha pública abre sem sessão e não mostra outras notas', async ({ page, server, browser }) => {
  await loginOk(page, server);
  await page.goto(server.base + '/#' + encodeURIComponent('Arquivo/Render')); // movida pelo teste dos diálogos
  await expect(page.locator('#docTitle')).toHaveValue('Render');
  await page.click('.bar-actions [data-action="share"]');
  await page.click('.share-create .btn');
  await expect(page.locator('.share-url').first()).toHaveValue(/\/p\/./);
  const url = await page.locator('.share-url').first().inputValue();
  const ctx = await browser.newContext();
  const anon = await ctx.newPage();
  await anon.goto(url);
  await expect(anon.locator('#pubTitle')).toHaveText('Render');
  await expect(anon.locator('#pubDoc .mermaid svg')).toBeVisible();
  await expect(anon.locator('#pubDoc a.wikilink')).toHaveCount(0);
  await ctx.close();
});

test('logout apaga dados locais e volta ao login', async ({ page, server }) => {
  await loginOk(page, server);
  await logoutUi(page);
  await page.waitForURL(/\/login/);
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys.filter((k) => k.startsWith('markton:rascunho:') || k === 'markton:sessao')).toEqual([]);
  expect((await page.request.get(server.base + '/api/docs')).status()).toBe(401);
});
