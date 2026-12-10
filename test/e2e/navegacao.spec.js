'use strict';
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

// Numa pasta própria: o servidor é partilhado com os outros ficheiros do mesmo worker
const F = 'Navegar';
const h = (server) => ({ headers: { Origin: server.base } });
const row = (name) => `.doc-row[data-path="${F}/${name}"]:not([data-fav])`;
const title = (page) => page.locator('#docTitle');

async function setup(page, server) {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Um`, content: '# Um\n\nVer [[Dois]].\n' }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Dois`, content: '# Dois\n\nVer [[Tres]].\n' }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Tres`, content: '# Tres\n\nFim.\n' }, ...h(server) });
  // Começa numa página nova, só com "Um" aberto (histórico limpo)
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Um`));
  await expect(title(page)).toHaveValue('Um');
  await page.evaluate((p) => { localStorage.setItem('markton:separadores', JSON.stringify({ paths: [p], active: p })); sessionStorage.clear(); }, `${F}/Um`);
  await page.goto('about:blank');
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Um`));
  await expect(title(page)).toHaveValue('Um');
  await page.locator('.seg button[data-mode="split"]').click();
}

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('seguir ligações e voltar com os botões, Alt+← / Alt+→ e o Voltar do browser', async ({ page, server }) => {
  await setup(page, server);
  await expect(page.locator('#navBack')).toBeDisabled();
  await expect(page.locator('#navForward')).toBeDisabled();
  await page.locator('#preview a.wikilink').click();
  await expect(title(page)).toHaveValue('Dois');
  await page.locator('#preview a.wikilink').click();
  await expect(title(page)).toHaveValue('Tres');
  await expect(page.locator('#navBack')).toBeEnabled();

  await page.click('#navBack');
  await expect(title(page)).toHaveValue('Dois');
  await expect(page.locator('#navForward')).toBeEnabled();
  // no editor: Alt+← e Alt+→
  await page.click('.cm-content');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(title(page)).toHaveValue('Um');
  await expect(page.locator('#navBack')).toBeDisabled();
  // no início, voltar não sai da app
  await page.keyboard.press('Alt+ArrowLeft');
  await page.waitForTimeout(300);
  expect(new URL(page.url()).hostname).toBe('localhost');
  await expect(title(page)).toHaveValue('Um');
  await page.keyboard.press('Alt+ArrowRight');
  await expect(title(page)).toHaveValue('Dois');
  // o Voltar do browser (botão do rato, Android) faz o mesmo
  await page.goBack();
  await expect(title(page)).toHaveValue('Um');
  await page.goForward();
  await expect(title(page)).toHaveValue('Dois');
  await page.click('#navForward');
  await expect(title(page)).toHaveValue('Tres');
  await expect(page.locator('#navForward')).toBeDisabled();
});

test('abrir outro documento corta o "avançar"; voltar reabre um separador fechado', async ({ page, server }) => {
  await setup(page, server);
  await page.dblclick(row('Dois'));
  await expect(title(page)).toHaveValue('Dois');
  await page.dblclick(row('Tres'));
  await expect(title(page)).toHaveValue('Tres');
  await page.click('#navBack');
  await expect(title(page)).toHaveValue('Dois');
  // abrir "Um" a partir daqui: o "Tres" deixa de estar à frente
  await page.click(`.doctab[data-path="${F}/Um"] .doctab-btn`);
  await expect(title(page)).toHaveValue('Um');
  await expect(page.locator('#navForward')).toBeDisabled();
  // fechar "Dois" e voltar: reabre-o
  await page.click(`.doctab[data-path="${F}/Dois"] .doctab-close`);
  await expect(page.locator(`.doctab[data-path="${F}/Dois"]`)).toHaveCount(0);
  await page.click('#navBack');
  await expect(title(page)).toHaveValue('Dois');
  await expect(page.locator(`.doctab[data-path="${F}/Dois"]`)).toHaveCount(1);
});

test('voltar a um documento que mudou de nome entretanto', async ({ page, server }) => {
  await setup(page, server);
  await page.locator('#preview a.wikilink').click();
  await expect(title(page)).toHaveValue('Dois');
  await page.dblclick(row('Tres'));
  await expect(title(page)).toHaveValue('Tres');
  // mudar o nome de "Dois" (não está ativo) pelo menu da lista
  await page.hover(row('Dois'));
  await page.click(`.row-wrap.doc:has(${row('Dois')}) .row-act:not(.danger)`);
  await page.click('.popover button:has-text("Mudar o nome")');
  await page.keyboard.type('Dois renomeado');
  await page.keyboard.press('Enter');
  await expect(page.locator(row('Dois renomeado'))).toBeVisible();
  await page.click('#navBack');
  await expect(title(page)).toHaveValue('Dois renomeado');
});

// Uma aba aberta durante a atualização tem entradas de histórico escritas pela versão anterior, com a flag de quando
// a app se chamava Folha (folha: true em vez de markton: true): continuam a ser da app, para voltar e avançar
test('entradas de histórico com a flag antiga (folha: true) continuam a voltar e avançar', async ({ page, server }) => {
  await setup(page, server);
  // a entrada atual ("Um") passa a ter só a flag antiga, como a deixava a versão anterior
  await page.evaluate(() => {
    const { markton, ...resto } = history.state;
    history.replaceState({ ...resto, folha: true }, '', location.href);
  });
  expect(await page.evaluate(() => [history.state.folha, 'markton' in history.state])).toEqual([true, false]);
  // abrir outro documento: a entrada antiga é reconhecida e "Tres" fica numa entrada nova (senão substituía "Um")
  await page.dblclick(row('Tres'));
  await expect(title(page)).toHaveValue('Tres');
  expect(await page.evaluate(() => history.state.markton)).toBe(true);
  await expect(page.locator('#navBack')).toBeEnabled();
  // voltar para a entrada antiga (popstate) abre "Um"; o hashchange não a trata como uma ligação escrita à mão
  await page.click('#navBack');
  await expect(title(page)).toHaveValue('Um');
  // ao reabrir, a entrada é regravada com a flag nova (o mesmo índice)
  expect(await page.evaluate(() => [history.state.markton, history.state.idx])).toEqual([true, 0]);
  await expect(page.locator('#navBack')).toBeDisabled();
  await expect(page.locator('#navForward')).toBeEnabled();
  await page.click('#navForward');
  await expect(title(page)).toHaveValue('Tres');
});
