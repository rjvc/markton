'use strict';
// A app em inglês e em português: a língua vem do browser (pt-* dá pt-PT, o resto dá en), escolhe-se nas Definições
// (fica guardada e vai num cookie para o servidor), e o lang do <html>, os textos, as datas, os números e o calendário
// acompanham-na. Os ecrãs principais em inglês: login, lista e editor, Definições, gestor de espaços, notas cifradas,
// partilha pública e a página da API. (Os outros e2e correm em pt-PT: playwright.config.js.)
// O relógio do browser fica em 15 de fevereiro de 2028 (terça-feira), como em calendario.spec.js.
const { test, expect, loginOk, USER, PASS } = require('./fixtures');
const C = require('../../public/js/cifra.js');

test.describe.configure({ mode: 'serial' });
test.use({ locale: 'en-US', extraHTTPHeaders: { 'Accept-Language': 'en-US,en;q=0.9' } });

const F = 'LinguaE2E'; // tudo o que aqui se cria fica nesta pasta (o servidor é partilhado com outros ficheiros)
const NOW = new Date(2028, 1, 15, 12, 0, 0);
const FRASE = 'correct horse battery staple';
const h = (server) => ({ headers: { Origin: server.base } });
const url = (p) => '/api/docs/' + encodeURIComponent(p);
const startCal = (page) => page.locator('.start-cal .cal');
const settings = async (page, section) => {
  await page.keyboard.press('Control+,');
  await page.click(`.settings-link[data-section="${section}"]`);
};

test.beforeAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + encodeURIComponent(F) + '?tudo=1', h(server));
  const post = (path, content) => request.post(server.base + '/api/docs', { data: { path, content }, ...h(server) });
  await post(`${F}/Plan`, '# Plan\n\n- [ ] overdue thing @2028-02-14\n- [ ] due today @2028-02-15\n- [ ] next week 📅 2028-02-20\n- [ ] next year @2029-03-01\n');
  // uma nota cifrada (o ficheiro cifrado vai pela API, como a app o faria)
  const p = `${F}/Vault`;
  await post(p, '# x\n');
  const d = await (await request.get(server.base + url(p), h(server))).json();
  const { file } = await C.encrypt('# Vault\n\nsecret', FRASE, { path: p });
  expect((await request.put(server.base + url(p), { data: { content: file, baseUpdated: d.updated, cifra: 'cifrar' }, ...h(server) })).status()).toBe(200);
});
test.afterAll(async ({ request, server }) => {
  await request.delete(server.base + '/api/pastas/' + encodeURIComponent(F) + '?tudo=1', h(server));
});

test('login: o servidor serve a página na língua do browser (Accept-Language) e os erros vêm nessa língua', async ({ page, server, request }) => {
  await page.goto(server.base + '/login');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveTitle('Sign in | Markton');
  await expect(page.locator('#loginTitle')).toHaveText('Sign in');
  await expect(page.locator('label[for="user"]')).toHaveText('Username');
  await expect(page.locator('#passToggle')).toHaveAttribute('aria-label', 'Show password');
  // o HTML já vem traduzido do servidor (sem esperar pelo JavaScript)
  const html = await (await request.get(server.base + '/login', { headers: { 'Accept-Language': 'en-GB,en;q=0.9' } })).text();
  expect(html).toContain('<html lang="en"');
  expect(html).toMatch(/id="loginTitle"[^>]*>Sign in</);
  const pt = await (await request.get(server.base + '/login', { headers: { 'Accept-Language': 'pt-BR,pt;q=0.9' } })).text();
  expect(pt).toContain('<html lang="pt-PT"');
  expect(pt).toMatch(/id="loginTitle"[^>]*>Entrar</);
  // validação no browser e erro do servidor
  await page.fill('#user', '');
  await page.click('#submit');
  await expect(page.locator('#errorText')).toHaveText('Enter your username.');
  await page.fill('#user', USER);
  await page.fill('#pass', 'not-the-password-at-all');
  await page.click('#submit');
  await expect(page.locator('#errorText')).toContainText(/incorrect|wrong/i);
  await expect(page.locator('#errorText')).not.toContainText(/incorret|errad/i);
});

test('lista, editor, tarefas e calendário em inglês: datas em inglês e a semana a começar ao domingo', async ({ page, server }) => {
  await page.clock.setFixedTime(NOW);
  await loginOk(page, server);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#tasksBtn')).toContainText('Tasks');
  // o calendário da página de início
  const cal = startCal(page);
  await expect(cal.locator('.cal-month')).toHaveText('February 2028');
  await expect(cal.locator('thead th').first()).toHaveAttribute('aria-label', 'Sunday');
  await expect(cal.locator('thead th').last()).toHaveAttribute('aria-label', 'Saturday');
  const dates = await cal.locator('.cal-day').evaluateAll((bs) => bs.map((b) => b.dataset.date));
  expect(dates[0]).toBe('2028-01-30'); // domingo
  expect(dates.filter((_, i) => i % 7 === 0).every((d) => new Date(d + 'T12:00:00Z').getUTCDay() === 0)).toBe(true);
  await cal.locator('.cal-day[data-date="2028-02-14"]').hover();
  await expect(cal.locator('.cal-tip')).toHaveText('Mon, Feb 14 · no daily note · 1 overdue task');

  // a vista Tarefas: grupos e datas
  await page.click('#tasksBtn');
  await expect(page).toHaveTitle('Tasks | Markton');
  const row = (text) => page.locator(`#tasksPage .task-row[data-path^="${F}/"]`, { hasText: text });
  await expect(row('overdue thing').locator('.due')).toHaveText('yesterday');
  await expect(row('due today').locator('.due')).toHaveText('today');
  await expect(row('next week').locator('.due')).toHaveText('Feb 20');
  await expect(row('next year').locator('.due')).toHaveText('Mar 1, 2029');
  await expect(page.locator('#tasksPage .task-group h2', { hasText: 'Overdue' })).toBeVisible();

  // a lista e o editor
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Plan`));
  await expect(page.locator('#docTitle')).toHaveValue('Plan');
  await expect(page.locator('.workspace .cm-content')).toContainText('overdue thing');
  await expect(page.locator(`.doc-row[data-path="${F}/Plan"], [data-path="${F}/Plan"]`).first()).toBeVisible();
  await expect(page.locator('#search')).toHaveAttribute('placeholder', /Search/);
  // nada em português à vista na barra lateral nem no cabeçalho
  const visible = await page.locator('.sidebar, .topbar, header').first().innerText();
  expect(visible).not.toMatch(/\b(Pesquisar|Documentos|Tarefas|Nova nota|Definições)\b/);
});

test('vistas em inglês: o menu «/» escreve a consulta em inglês, e as vistas antigas em português continuam a funcionar', async ({ page, server }) => {
  const post = (path, content) => page.request.post(server.base + '/api/docs', { data: { path, content }, ...h(server) });
  await loginOk(page, server);
  await post(`${F}/Clients/Alpha`, '---\nstatus: active\ndate: 2028-01-10\n---\n# Alpha\n');
  await post(`${F}/Clients/Beta`, '---\nstatus: closed\ndate: 2028-02-01\n---\n# Beta\n');
  // uma vista de antes, escrita em português
  await post(`${F}/Clients/Board`, `# Board\n\n\`\`\`vista\nde: pasta "${F}/Clients"\nonde: status = active\ntipo: lista\n\`\`\`\n`);
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Clients/Board`));
  await expect(page.locator('#docTitle')).toHaveValue('Board');
  await page.locator('.seg button[data-mode="write"]').click();
  await page.locator('.editor-pane .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n/view');
  await expect(page.locator('#slashMenu button[aria-selected="true"]')).toHaveAttribute('data-id', 'vista');
  await expect(page.locator('#slashMenu button[aria-selected="true"] .slash-hint')).toHaveText('table');
  await page.keyboard.press('Enter');
  const lines = (await page.locator('.editor-pane .cm-content .cm-line').evaluateAll((ls) => ls.map((l) => l.textContent))).filter((l) => l && !l.startsWith('#'));
  expect(lines.slice(lines.lastIndexOf('```vista'))).toEqual(['```vista', `from: folder "${F}/Clients"`, 'sort: date desc', 'columns: name, status, date', 'type: table', '```']);

  // as duas desenhadas no Ler, sem erros: a nova em tabela (com «Name»), a antiga em lista
  await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('#preview .vista-error')).toHaveCount(0);
  const table = page.locator('#preview .vista-tabela');
  await expect(table.locator('thead th')).toHaveText(['Name', 'Status', 'Date']);
  await expect(table.locator('tbody tr td:first-child')).toHaveText(['Beta', 'Alpha', 'Board']);
  await expect(page.locator('#preview .vista-lista li')).toHaveText([/Alpha/]);
});

test('Definições: secções em inglês, e a língua escolhe-se (Automática, English, Português), guarda-se e recarrega a app', async ({ page, server, request }) => {
  await loginOk(page, server);
  await settings(page, 'aparencia');
  await expect(page.locator('.settings-head h2')).toHaveText('Appearance');
  await expect(page.locator('.settings-link').first()).toHaveText('Appearance');
  const row = page.locator('[data-opt="lingua"]');
  await expect(row.locator('strong')).toHaveText('Language');
  await expect(row.locator('[role="radio"]')).toHaveText(['Automatic', 'English', 'Português']);
  await expect(row.locator('[role="radio"][aria-checked="true"]')).toHaveText('Automatic');

  // Português: a app recarrega em português e o servidor passa a responder em português (cookie)
  await row.locator('[role="radio"]', { hasText: 'Português' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-PT');
  await expect(page.locator('.settings-head h2')).toHaveText('Aparência');
  await expect(page.locator('[data-opt="lingua"] [role="radio"][aria-checked="true"]')).toHaveText('Português');
  expect(await page.evaluate(() => localStorage.getItem('markton:lingua'))).toBe('pt-PT');
  const cookies = await page.context().cookies();
  expect(cookies.find((c) => c.name === 'markton-lingua')?.value).toBe('pt-PT');
  const missing = await page.request.get(server.base + url(`${F}/Does not exist`), h(server));
  expect(missing.status()).toBe(404);
  expect((await missing.json()).error).toMatch(/não/i);
  // a escolha fica depois de recarregar, mesmo com o browser em inglês
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-PT');

  // de volta a Automática: segue o browser (inglês) e o cookie desaparece
  await page.locator('[data-opt="lingua"] [role="radio"]', { hasText: 'Automática' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('.settings-head h2')).toHaveText('Appearance');
  expect(await page.evaluate(() => localStorage.getItem('markton:lingua'))).toBe(null);
  expect((await page.context().cookies()).find((c) => c.name === 'markton-lingua')).toBeUndefined();
  const again = await page.request.get(server.base + url(`${F}/Does not exist`), h(server));
  expect((await again.json()).error).not.toMatch(/não/i);
});

test('gestor de espaços em inglês: o espaço principal chama-se «Personal»', async ({ page, server }) => {
  await loginOk(page, server);
  await page.click('#spaceBtn');
  await page.locator('.popover [role="menuitem"]', { hasText: 'Manage spaces…' }).click();
  await expect(page.locator('#panel #panelTitle')).toHaveText('Spaces');
  await expect(page.locator('#panel .space-item strong').first()).toHaveText('Personal');
  await expect(page.locator('#panel')).not.toContainText(/Pessoal|Gerir|notas\b/);
});

test('nota cifrada em inglês: o ecrã de bloqueio e o erro da frase-passe', async ({ page, server }) => {
  await loginOk(page, server);
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Vault`));
  await expect(page.locator('#lockPane')).toBeVisible();
  await expect(page.locator('#lockTitle')).toHaveText('Encrypted note');
  await expect(page.locator('#lockInput')).toHaveAttribute('placeholder', 'Passphrase');
  await page.fill('#lockInput', 'wrong passphrase here');
  await page.click('#lockBtn');
  await expect(page.locator('#lockError')).toHaveText(/Wrong passphrase/);
  await page.fill('#lockInput', FRASE);
  await page.click('#lockBtn');
  await expect(page.locator('#lockPane')).toBeHidden();
  await expect(page.locator('.workspace .cm-content')).toContainText('secret');
});

test('partilha pública: a página e a data na língua de quem lê (inglês e português)', async ({ page, server, browser }) => {
  await loginOk(page, server);
  const r = await page.request.post(server.base + url(`${F}/Plan`) + '/partilhas', { data: { dias: 30 }, ...h(server) });
  expect(r.status()).toBe(201);
  const share = await r.json();
  const link = share.url || `${server.base}/p/${share.id}`;
  for (const [locale, title, foot, badge] of [
    ['en-GB', 'Plan', /^Updated [A-Z][a-z]+ \d{1,2}, \d{4} at \d{1,2}:\d{2}\s?[AP]M · link valid until [A-Z][a-z]+ \d{1,2}, \d{4}/, 'Read-only'],
    ['pt-PT', 'Plan', /^Atualizado a \d{1,2} de [a-zç]+ de \d{4},? (às )?\d{2}:\d{2} · ligação válida até \d{1,2} de [a-zç]+ de \d{4}/, 'Só leitura']
  ]) {
    const ctx = await browser.newContext({ locale });
    const anon = await ctx.newPage();
    await anon.goto(link);
    await expect(anon.locator('#pubTitle')).toHaveText(title);
    await expect(anon.locator('.public-bar .badge')).toHaveText(badge);
    await expect(anon.locator('#pubFoot')).toHaveText(foot);
    await anon.goto(server.base + '/p/nao-existe-de-todo');
    await expect(anon.locator('#pubDoc h2')).toHaveText(locale === 'pt-PT' ? 'Ligação indisponível' : 'Link unavailable');
    await ctx.close();
  }
});

test('página da API e do MCP em inglês', async ({ page, server }) => {
  await loginOk(page, server);
  await page.goto(server.base + '/#/ajuda/api');
  await expect(page).toHaveTitle(/API and MCP/);
  await expect(page.locator('h1').filter({ hasText: 'API and MCP' }).first()).toBeVisible();
  await expect(page.locator('#helpPage, .help-page, main').first()).not.toContainText(/Ligar o Claude|Pedidos por minuto|Começar/);
});
