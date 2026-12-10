'use strict';
const { test, expect, loginOk, USER, PASS, deleteTwice } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

// Numa pasta própria: o servidor é partilhado com os outros ficheiros do mesmo worker
const F = 'Separadores';
const h = (server) => ({ headers: { Origin: server.base } });
const row = (name) => `.doc-row[data-path="${F}/${name}"]:not([data-fav])`;
const tab = (name) => `.doctab[data-path="${F}/${name}"]`;
const tabNames = (page) => page.locator('.doctab .doctab-name').allTextContents();
// Duplo clique na lista: abre num separador fixo (um clique só pré-visualiza)
async function pin(page, name) {
  await page.dblclick(row(name));
  await expect(page.locator(tab(name))).toHaveCount(1);
  await expect(page.locator(tab(name))).not.toHaveClass(/preview/);
}
const serverText = async (page, server, name) => (await (await page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/${name}`))).json()).content;

async function setup(page, server) {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  for (const n of ['Alfa', 'Beta', 'Gama', 'Delta']) {
    await page.request.post(server.base + '/api/docs', { data: { path: `${F}/${n}`, content: `# ${n}\n\nTexto de ${n}.\n` }, ...h(server) });
  }
  // Começar só com Alfa aberto
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Alfa`));
  await expect(page.locator('#docTitle')).toHaveValue('Alfa');
  await page.evaluate((p) => localStorage.setItem('markton:separadores', JSON.stringify({ paths: [p], active: p })), `${F}/Alfa`);
  await page.reload();
  await expect(page.locator('.doctab')).toHaveCount(1);
  await expect(page.locator('#docTitle')).toHaveValue('Alfa');
  await page.locator('.seg button[data-mode="write"]').click();
  if (!(await page.locator(row('Beta')).isVisible())) await page.click(`.folder-row[data-path="${F}"]`);
}

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('um clique pré-visualiza (o separador é reaproveitado); duplo clique, editar ou Enter fixam', async ({ page, server }) => {
  await setup(page, server);
  await page.click(row('Beta'));
  await expect(page.locator('#docTitle')).toHaveValue('Beta');
  await expect(page.locator(tab('Beta'))).toHaveClass(/preview/);
  await expect(page.locator(`${tab('Beta')} .doctab-name`)).toHaveCSS('font-style', 'italic');
  // Outro clique: ocupa o lugar do separador de pré-visualização
  await page.click(row('Gama'));
  await expect(page.locator('#docTitle')).toHaveValue('Gama');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Gama']);
  // Editar fixa
  await page.click('.cm-content');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('x');
  await expect(page.locator(tab('Gama'))).not.toHaveClass(/preview/);
  await page.keyboard.press('Control+z');
  await page.click(row('Delta'));
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Gama', 'Delta']);
  // Duplo clique no separador fixa
  await page.dblclick(`${tab('Delta')} .doctab-btn`);
  await expect(page.locator(tab('Delta'))).not.toHaveClass(/preview/);
  // Duplo clique na lista abre logo fixo
  await page.dblclick(row('Beta'));
  await expect(page.locator('#docTitle')).toHaveValue('Beta');
  await expect(page.locator(tab('Beta'))).not.toHaveClass(/preview/);
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Gama', 'Delta', 'Beta']);
  // A pré-visualização fica memorizada ao recarregar; Enter na lista (no documento aberto) fixa
  await page.click(`${tab('Beta')} .doctab-close`);
  await page.click(row('Beta'));
  await expect(page.locator(tab('Beta'))).toHaveClass(/preview/);
  await page.reload();
  await expect(page.locator('#docTitle')).toHaveValue('Beta');
  await expect(page.locator(tab('Beta'))).toHaveClass(/preview/);
  await page.focus(row('Beta'));
  await page.keyboard.press('Enter');
  await expect(page.locator(tab('Beta'))).not.toHaveClass(/preview/);
  await expect(page.locator('.cm-content')).toBeFocused();
});

test('duplo clique na lista cria separadores; mudar mantém o texto, o anular e grava no servidor', async ({ page, server }) => {
  await setup(page, server);
  await pin(page, 'Beta');
  await expect(page.locator('#docTitle')).toHaveValue('Beta');
  await pin(page, 'Gama');
  await expect(page.locator('#docTitle')).toHaveValue('Gama');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Beta', 'Gama']);
  await expect(page.locator(tab('Gama'))).toHaveClass(/active/);
  await expect(page.locator(`${tab('Gama')} .doctab-btn`)).toHaveAttribute('aria-selected', 'true');

  // Abrir um documento que já está aberto só muda de separador
  await page.click(row('Alfa'));
  await expect(page.locator('#docTitle')).toHaveValue('Alfa');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Beta', 'Gama']);

  // Escrever em Alfa, mudar para Beta (grava Alfa), voltar e anular
  await page.click('.cm-content');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Escrito em Alfa.');
  await page.click(`${tab('Beta')} .doctab-btn`);
  await expect(page.locator('#docTitle')).toHaveValue('Beta');
  await expect(page.locator('.cm-content')).toContainText('Texto de Beta.');
  await expect.poll(() => serverText(page, server, 'Alfa')).toContain('Escrito em Alfa.');

  await page.click(`${tab('Alfa')} .doctab-btn`);
  await expect(page.locator('#docTitle')).toHaveValue('Alfa');
  await expect(page.locator('.cm-content')).toContainText('Escrito em Alfa.');
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toBe(`#${F}/Alfa`);
  // O cursor ficou onde estava e o histórico de anular também
  await page.keyboard.type(' Mais.');
  await expect(page.locator('.cm-content')).toContainText('Escrito em Alfa. Mais.');
  await page.keyboard.press('Control+z');
  await expect(page.locator('.cm-content')).not.toContainText('Mais.');
  await expect(page.locator('#status')).toHaveText(/Guardado/, { timeout: 5000 });
});

test('fechar: ✕, botão do meio e Alt+W; o vizinho fica ativo', async ({ page, server }) => {
  await setup(page, server);
  for (const n of ['Beta', 'Gama', 'Delta']) await pin(page, n);
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Beta', 'Gama', 'Delta']);

  // Fechar um que não está ativo não muda o documento
  await page.hover(tab('Beta'));
  await page.click(`${tab('Beta')} .doctab-close`);
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Gama', 'Delta']);
  await expect(page.locator('#docTitle')).toHaveValue('Delta');

  // Fechar o ativo abre o vizinho
  await page.click(`${tab('Gama')} .doctab-btn`);
  await page.click(`${tab('Gama')}`, { button: 'middle' });
  await expect(page.locator('#docTitle')).toHaveValue('Delta');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Delta']);

  await page.click('.cm-content');
  await page.keyboard.press('Alt+w');
  await expect(page.locator('#docTitle')).toHaveValue('Alfa');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa']);

  // Fechar o último mostra a página de início
  await page.click(`${tab('Alfa')} .doctab-close`);
  await expect(page.locator('#docTabsBar')).toBeHidden();
  await expect(page.locator('#docTitle')).toHaveValue('');
  await expect(page.locator('#startPage')).toBeVisible();
  await expect(page.locator('#workspace')).toBeHidden();
});

test('atalhos Alt+número, menu do botão direito e separadores repostos ao recarregar', async ({ page, server }) => {
  await setup(page, server);
  for (const n of ['Beta', 'Gama', 'Delta']) await pin(page, n);
  await page.click('.cm-content');
  await page.keyboard.press('Alt+2');
  await expect(page.locator('#docTitle')).toHaveValue('Beta');
  await page.keyboard.press('Alt+9');
  await expect(page.locator('#docTitle')).toHaveValue('Delta');
  await page.keyboard.press('Alt+1');
  await expect(page.locator('#docTitle')).toHaveValue('Alfa');

  // Recarregar repõe os separadores e o ativo
  await page.click(`${tab('Gama')} .doctab-btn`);
  await page.reload();
  await expect(page.locator('#docTitle')).toHaveValue('Gama');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Beta', 'Gama', 'Delta']);
  // Os outros só são carregados quando se muda para eles
  await page.click(`${tab('Beta')} .doctab-btn`);
  await expect(page.locator('#docTitle')).toHaveValue('Beta');
  await expect(page.locator('.cm-content')).toContainText('Texto de Beta.');

  // Botão direito: fechar os outros
  await page.click(tab('Beta'), { button: 'right' });
  await page.click('.popover button:has-text("Fechar os outros")');
  await expect.poll(() => tabNames(page)).toEqual(['Beta']);
  await expect(page.locator('#docTitle')).toHaveValue('Beta');
});

test('mudar o nome, mover e apagar acompanham os separadores', async ({ page, server }) => {
  await setup(page, server);
  await pin(page, 'Beta');
  await pin(page, 'Gama');
  // Mudar o nome de um documento aberto noutro separador
  await page.hover(row('Beta'));
  await page.click(`.row-wrap.doc:has(${row('Beta')}) .row-act:not(.danger)`);
  await page.click('.popover button:has-text("Mudar o nome")');
  await expect(page.locator('.inline-edit')).toBeFocused();
  await page.keyboard.type('Beta nova');
  await page.keyboard.press('Enter');
  await expect(page.locator(tab('Beta nova'))).toBeVisible();
  await expect(page.locator(tab('Beta'))).toHaveCount(0);
  await expect(page.locator('#docTitle')).toHaveValue('Gama');
  await page.click(`${tab('Beta nova')} .doctab-btn`);
  await expect(page.locator('#docTitle')).toHaveValue('Beta nova');
  await expect(page.locator('.cm-content')).toContainText('Texto de Beta.');

  // Apagar o documento ativo fecha o separador e passa para o vizinho
  await page.hover(row('Beta nova'));
  await deleteTwice(page, `.row-wrap.doc:has(${row('Beta nova')}) .row-act.danger`);
  await expect(page.locator('#toast')).toContainText('foi para o lixo');
  await expect(page.locator(tab('Beta nova'))).toHaveCount(0);
  await expect(page.locator('#docTitle')).toHaveValue('Gama');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Gama']);
  // Repor volta a abrir num separador
  await page.click('.toast-btn');
  await expect(page.locator('#docTitle')).toHaveValue('Beta nova');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Gama', 'Beta nova']);
});

test('arrastar muda a ordem dos separadores', async ({ page, server }) => {
  await setup(page, server);
  await pin(page, 'Beta');
  await pin(page, 'Gama');
  await expect.poll(() => tabNames(page)).toEqual(['Alfa', 'Beta', 'Gama']);
  const target = await page.locator(tab('Alfa')).boundingBox();
  await page.locator(tab('Gama')).dragTo(page.locator(tab('Alfa')), { targetPosition: { x: Math.round(target.width / 4), y: Math.round(target.height / 2) } });
  await expect.poll(() => tabNames(page)).toEqual(['Gama', 'Alfa', 'Beta']);
  await expect(page.locator('#docTitle')).toHaveValue('Gama');
});

test('nomes iguais em pastas diferentes mostram a pasta', async ({ page, server }) => {
  await setup(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: `${F}/Sub` }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Sub/Alfa`, content: '# Alfa\n\noutro\n' }, ...h(server) });
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Sub/Alfa`));
  await expect(page.locator('.doctab')).toHaveCount(2);
  await expect(page.locator(`.doctab[data-path="${F}/Sub/Alfa"] .doctab-folder`)).toHaveText('Sub');
  await expect(page.locator(`${tab('Alfa')} .doctab-folder`)).toHaveText(F);
});
