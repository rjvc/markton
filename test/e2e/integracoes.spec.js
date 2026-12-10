'use strict';
// Definições → Integrações: tokens de API para os agentes (API em /api/v1 e servidor MCP em /mcp)
const { test, expect, loginOk, openSettings, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const TOKEN = /^markton_[a-f0-9]{64}$/;
const row = (page, name) => page.locator('.token-row', { hasText: name });
const confirmPassword = async (page) => {
  await expect(page.locator('#dialogInput')).toHaveAttribute('type', 'password');
  await page.fill('#dialogInput', PASS);
  await page.keyboard.press('Enter');
};

test('integrações: criar um token (pede a password), vê-lo uma só vez, usá-lo e revogá-lo', async ({ page, server, playwright }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // um agente: pedidos sem os cookies do browser, só com o token
  const agent = await playwright.request.newContext();
  const auth = (token) => ({ headers: { Authorization: 'Bearer ' + token } });

  await loginOk(page, server);
  await openSettings(page, 'integracoes');
  await expect(page.locator('.settings-head h2')).toHaveText('Integrações');
  await expect(page).toHaveURL(/#\/definicoes\/integracoes$/);
  await expect(page.locator('#settingsPage')).toContainText('Ainda não há tokens.');
  await expect(page.locator('#settingsPage')).toContainText(`claude mcp add --transport http markton ${server.base}/mcp --header "Authorization: Bearer <token>"`);

  // sem nome não cria; criar pede a password, e cancelar não cria nada
  await page.click('.token-form button[type="submit"]');
  await expect(page.locator('.toast')).toContainText('Dá um nome');
  await page.fill('#tokenName', 'Claude Code');
  await expect(page.locator('#tokenScope')).toHaveValue('read');
  await page.selectOption('#tokenScope', { label: 'Leitura e escrita' });
  await page.click('.token-form button[type="submit"]');
  await expect(page.locator('#dialogTitle')).toHaveText('Criar token de API');
  await page.click('#dialogCancel');
  await expect(page.locator('#settingsPage')).toContainText('Ainda não há tokens.');

  // com a password: o token aparece, com o comando para o Claude Code
  await page.click('.token-form button[type="submit"]');
  await confirmPassword(page);
  await expect(page.locator('#panelTitle')).toHaveText('Token criado');
  await expect(page.locator('#tokenValue')).toHaveText(/markton_[a-f0-9]{64}/);
  const token = (await page.locator('#tokenValue').textContent()).trim();
  expect(token).toMatch(TOKEN);
  await expect(page.locator('#tokenCommand')).toHaveText(`claude mcp add --transport http markton ${server.base}/mcp --header "Authorization: Bearer ${token}"`);
  await page.click('.btn:has-text("Já guardei")');
  await expect(page.locator('#tokenValue')).toBeHidden();

  // na lista fica o nome, a permissão e a utilização; o token não volta a aparecer, nem ao recarregar
  await expect(row(page, 'Claude Code')).toContainText('Leitura e escrita');
  await expect(row(page, 'Claude Code')).toContainText('ainda não usado');
  await expect(page.locator('#tokenName')).toHaveValue('');
  await page.reload();
  await expect(row(page, 'Claude Code')).toBeVisible();
  expect(await page.content()).not.toContain(token);
  expect(JSON.stringify((await (await page.request.get(server.base + '/api/seguranca/tokens')).json()))).not.toContain(token);

  // o agente escreve uma nota com o token: a app vê-a e a lista mostra que o token foi usado
  const made = await agent.post(server.base + '/api/v1/notes', { ...auth(token), data: { path: 'Agentes/Do Claude', content: '# Escrita pelo agente\n\n#agente' } });
  expect(made.status()).toBe(201);
  const tools = await agent.post(server.base + '/mcp', { ...auth(token), data: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
  expect((await tools.json()).result.tools.map((t) => t.name)).toContain('update_note');
  await page.reload();
  await expect(row(page, 'Claude Code')).toContainText(/usado (agora mesmo|há)/);
  await expect(page.locator('#docList')).toContainText('Agentes');

  // um token só de leitura lê mas não escreve
  await page.fill('#tokenName', 'Bot que só lê');
  await page.click('.token-form button[type="submit"]');
  await confirmPassword(page);
  await expect(page.locator('#tokenValue')).toHaveText(/markton_[a-f0-9]{64}/);
  const readToken = (await page.locator('#tokenValue').textContent()).trim();
  expect(readToken).toMatch(TOKEN);
  expect(readToken).not.toBe(token);
  await page.click('.btn:has-text("Já guardei")');
  await expect(row(page, 'Bot que só lê')).toContainText('Só leitura');
  await expect(page.locator('.token-row')).toHaveCount(2);
  const read = await agent.get(server.base + '/api/v1/notes/' + encodeURIComponent('Agentes/Do Claude'), auth(readToken));
  expect((await read.json()).content).toBe('# Escrita pelo agente\n\n#agente');
  expect((await agent.post(server.base + '/api/v1/notes', { ...auth(readToken), data: { path: 'Do leitor', content: 'x' } })).status()).toBe(403);
  const readTools = await agent.post(server.base + '/mcp', { ...auth(readToken), data: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
  expect((await readTools.json()).result.tools.map((t) => t.name)).not.toContain('update_note');

  // revogar pede a password; o token deixa logo de servir e sai da lista
  await row(page, 'Claude Code').locator('.btn', { hasText: 'Revogar' }).click();
  await expect(page.locator('#dialogTitle')).toHaveText('Revogar "Claude Code"');
  await page.click('#dialogCancel');
  expect((await agent.get(server.base + '/api/v1', auth(token))).status()).toBe(200);
  await row(page, 'Claude Code').locator('.btn', { hasText: 'Revogar' }).click();
  await confirmPassword(page);
  await expect(page.locator('.toast')).toContainText('Token revogado');
  await expect(row(page, 'Claude Code')).toHaveCount(0);
  await expect(page.locator('.token-row')).toHaveCount(1);
  expect((await agent.get(server.base + '/api/v1', auth(token))).status()).toBe(401);
  expect((await agent.get(server.base + '/api/v1', auth(readToken))).status()).toBe(200);

  // arrumar: o servidor é partilhado com outros testes
  await row(page, 'Bot que só lê').locator('.btn', { hasText: 'Revogar' }).click();
  await confirmPassword(page);
  await expect(page.locator('#settingsPage')).toContainText('Ainda não há tokens.');
  await page.request.delete(server.base + '/api/docs/' + encodeURIComponent('Agentes/Do Claude'), { headers: { Origin: server.base } });
  await page.request.delete(server.base + '/api/pastas/Agentes', { headers: { Origin: server.base } });
  await agent.dispose();
  expect(errors).toEqual([]);
});

test('integrações: no telemóvel, a secção e o token cabem no ecrã', async ({ page, server }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await loginOk(page, server);
  await page.goto(server.base + '/#/definicoes/integracoes');
  await expect(page.locator('.settings-head h2')).toHaveText('Integrações');
  await page.fill('#tokenName', 'Telemóvel');
  await page.click('.token-form button[type="submit"]');
  await confirmPassword(page);
  await expect(page.locator('#tokenValue')).toBeVisible();
  // nada sai do ecrã para os lados (o token e o comando partem a linha)
  for (const sel of ['#tokenValue', '#tokenCommand']) {
    const box = await page.locator(sel).boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  await page.click('.btn:has-text("Já guardei")');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await row(page, 'Telemóvel').locator('.btn', { hasText: 'Revogar' }).click();
  await confirmPassword(page);
  await expect(page.locator('#settingsPage')).toContainText('Ainda não há tokens.');
});
