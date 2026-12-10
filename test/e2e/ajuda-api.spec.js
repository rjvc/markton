'use strict';
// A página «API e MCP» (#/ajuda/api): índice, configuração de cada cliente pronta a copiar, Testar ligação,
// capacidades e a referência completa, gerada do que o servidor serve (/api/v1/openapi.json).
const { devices } = require('@playwright/test');
const { ownServerTest, expect, loginOk, openSettings, PASS, USER } = require('./fixtures');
const test = ownServerTest();

// Servidor só deste ficheiro: testar um token errado conta como tentativa falhada (5 fecham a API à rede),
// e o atalho da página de início depende de haver ou não tokens.
test.describe.configure({ mode: 'serial' });

const SECTIONS = ['Começar', 'Ligar um cliente', 'O que os agentes podem fazer', 'Regras importantes', 'Referência MCP', 'Referência REST', 'Erros', 'OpenAPI'];
const help = (page) => page.locator('#helpPage');
const link = (page, id) => page.locator(`.help-link[data-section="${id}"]`);
const section = (page, id) => page.locator(`.help-section[data-section="${id}"]`);
const codeOf = (page, name) => page.locator(`.help-code[data-code="${name}"] code`);
// (no Windows, a área de transferência devolve as quebras de linha com CR LF)
// O JSON de um bloco de código (null enquanto não estiver lá todo)
const json = async (loc) => { try { return JSON.parse(await loc.textContent()); } catch { return null; } };
const clipboard = async (page) => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
const noOverflow = async (page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'a janela não pode correr para os lados').toBe(true);
  expect(await help(page).evaluate((el) => el.scrollWidth <= el.clientWidth), 'a página da ajuda não pode correr para os lados').toBe(true);
};
async function newToken(page, server, name, scope) {
  const r = await page.request.post(server.base + '/api/seguranca/tokens', { data: { pass: PASS, name, scope } });
  expect(r.status()).toBe(201);
  return (await r.json()).token;
}
async function runTest(page, token) {
  await page.fill('#helpTokenInput', token);
  await page.click('#helpTestBtn');
}

test('abre-se das Integrações, dos comandos e pelo endereço; o índice leva a cada secção', async ({ page, server }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await loginOk(page, server);
  // sem tokens, a página de início não tem o atalho
  await expect(page.locator('#startPage .start-action', { hasText: 'API e MCP' })).toHaveCount(0);

  // Definições → Integrações: a ligação «Documentação», no topo
  await openSettings(page, 'integracoes');
  const first = page.locator('.settings-body [data-opt]').first();
  await expect(first).toHaveAttribute('data-opt', 'documentacao');
  await expect(first.locator('#apiDocsLink')).toHaveText('Documentação');
  await expect(page.locator('#apiDocsLink')).toHaveAttribute('href', '#/ajuda/api');
  await page.click('#apiDocsLink');
  await expect(help(page)).toBeVisible();
  await expect(page.locator('#settingsPage')).toBeHidden();
  await expect(page.locator('.help-nav h1')).toHaveText('API e MCP');
  await expect(page).toHaveTitle('API e MCP | Markton');
  await expect(page).toHaveURL(/#\/ajuda\/api$/);

  // o índice: as secções, com a primeira marcada
  await expect(page.locator('.help-link')).toHaveText(SECTIONS);
  await expect(link(page, 'comecar')).toHaveClass(/active/);
  await expect(page.locator('.help-section > h2')).toHaveText(SECTIONS);
  // a referência chega do servidor
  await expect(page.locator('[data-tool="read_note"]')).toBeAttached();

  // clicar leva à secção, marca-a e põe-na no endereço
  await link(page, 'rest').click();
  await expect(section(page, 'rest').locator('h2')).toBeInViewport();
  await expect(link(page, 'rest')).toHaveClass(/active/);
  await expect(link(page, 'rest')).toHaveAttribute('aria-current', 'true');
  await expect(link(page, 'comecar')).not.toHaveClass(/active/);
  await expect(page).toHaveURL(/#\/ajuda\/api\/rest$/);
  // uma secção curta, no fim: o índice fica na que se pediu
  await link(page, 'erros').click();
  await expect(section(page, 'erros').locator('h2')).toBeInViewport();
  await expect(link(page, 'erros')).toHaveClass(/active/);
  // ao correr a página, o índice acompanha
  await page.waitForTimeout(300);
  await section(page, 'regras').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await expect(link(page, 'regras')).toHaveClass(/active/);
  await expect.poll(() => page.url()).toMatch(/#\/ajuda\/api\/regras$/);
  // os clientes do passo 2 levam à configuração de cada um
  await link(page, 'comecar').click();
  await page.click('[data-client-link="claude-desktop"]');
  await expect(page.locator('[data-client="claude-desktop"] h3')).toBeInViewport();
  await expect(link(page, 'clientes')).toHaveClass(/active/);

  // o endereço de uma secção abre nela (também ao recarregar)
  await page.goto(server.base + '/#/ajuda/api/erros');
  await page.reload();
  await expect(section(page, 'erros').locator('h2')).toBeInViewport();
  await expect(link(page, 'erros')).toHaveClass(/active/);
  await expect(page.locator('.help-error-table tbody tr')).toHaveCount(9);

  // sair da página (início) e voltar pelos comandos
  await page.click('#homeBtn');
  await expect(help(page)).toBeHidden();
  await expect(page.locator('#startPage')).toBeVisible();
  await page.keyboard.press('Control+Shift+P');
  await page.fill('#quickInput', '>api e mcp');
  await expect(page.locator('#quickList li').first()).toContainText('API e MCP: documentação');
  await page.keyboard.press('Enter');
  await expect(help(page)).toBeVisible();
  await expect(link(page, 'comecar')).toHaveClass(/active/);
  // «Abrir as Integrações» (passo 1) leva às Definições; a pesquisa das Definições encontra a documentação
  await page.click('#helpTokens');
  await expect(page.locator('.settings-head h2')).toHaveText('Integrações');
  await page.fill('.settings-search input', 'openapi');
  await expect(page.locator('.settings-results [data-result="documentacao"]')).toHaveText('Documentação da API e do MCP · Integrações');
  expect(errors).toEqual([]);
});

test('referência completa: todas as ferramentas e todas as rotas que o servidor serve, com argumentos, exemplos e erros', async ({ page, server }) => {
  await loginOk(page, server);
  await page.goto(server.base + '/#/ajuda/api/mcp');
  await expect(page.locator('[data-tool="read_note"]')).toBeAttached();
  const doc = await (await page.request.get(server.base + '/api/v1/openapi.json', { headers: { 'Accept-Language': 'pt-PT' } })).json();
  const token = await newToken(page, server, 'Referência', 'write');
  const served = (await (await page.request.post(server.base + '/mcp', { headers: { Authorization: 'Bearer ' + token, 'Accept-Language': 'pt-PT' }, data: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).json()).result.tools;

  // Referência MCP: cada ferramenta do servidor, com a descrição e os argumentos do esquema
  expect(served.length).toBeGreaterThan(10);
  await expect(page.locator('[data-tool]')).toHaveCount(served.length);
  for (const t of served) {
    const card = page.locator(`[data-tool="${t.name}"]`);
    await expect(card.locator('h3'), t.name).toHaveText(t.name);
    await expect(card, t.name).toContainText(t.description);
    const args = Object.keys(t.inputSchema.properties);
    await expect(card.locator('.help-args tbody tr'), t.name).toHaveCount(args.length);
    for (const a of args) await expect(card.locator(`tr[data-arg="${a}"] td`).nth(3), `${t.name}.${a}`).toHaveText(t.inputSchema.properties[a].description);
    await expect(card.locator('.help-example'), `${t.name}: exemplo de chamada e de resposta`).toHaveCount(2);
  }
  // nome, tipo, obrigatório e descrição
  const update = page.locator('[data-tool="update_note"]');
  await expect(update.locator('.help-badge')).toHaveText('escrita');
  await expect(update.locator('tr[data-arg="mode"] td')).toHaveText(['mode', 'string: "append", "replace"', 'sim', /acrescenta no fim/]);
  await expect(update.locator('tr[data-arg="baseUpdated"] td').nth(2)).toHaveText('não');
  await expect(page.locator('[data-tool="search_notes"] tr[data-arg="limit"] td').nth(1)).toHaveText('integer (1 a 40)');
  await expect(page.locator('[data-tool="read_note"] .help-badge')).toHaveText('leitura');
  await expect(page.locator('[data-tool="daily_note"]')).toContainText('Com um token só de leitura, create não existe');
  // exemplo de chamada e de resposta
  const read = page.locator('[data-tool="read_note"]');
  await read.locator('summary', { hasText: 'Exemplo de chamada' }).click();
  await expect.poll(() => json(codeOf(page, 'mcp-call-read_note'))).toEqual({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_note', arguments: { space: 'Trabalho', path: 'Plano' } } });
  await read.locator('summary', { hasText: 'Exemplo de resposta' }).click();
  await expect.poll(() => json(codeOf(page, 'mcp-response-read_note'))).toHaveProperty('result.isError', false);
  const response = await json(codeOf(page, 'mcp-response-read_note'));
  expect(response.result.isError).toBe(false);
  expect(response.result.content[1].text).toContain('# Plano');

  // Referência REST: cada rota do OpenAPI, com método, caminho, parâmetros, resposta, curl e erros
  const routes = Object.entries(doc.paths).flatMap(([p, item]) => Object.keys(item).map((m) => ({ key: `${m.toUpperCase()} ${p}`, op: item[m] })));
  expect(routes.length).toBe(16);
  await expect(page.locator('[data-route]')).toHaveCount(routes.length);
  for (const r of routes) {
    const card = page.locator(`[data-route="${r.key}"]`);
    await expect(card, r.key).toContainText(r.op.summary);
    await expect(card.locator('.help-code').first(), r.key).toContainText('curl ');
    await expect(card.locator('.help-route-errors summary'), r.key).toContainText('401');
  }
  const replace = page.locator('[data-route="PUT /notes/{path}"]');
  await expect(replace.locator('h3')).toHaveText('PUT /api/v1/notes/{path}');
  await expect(replace.locator('.help-badge')).toHaveText('escrita');
  await expect(replace).toContainText('No servidor MCP: update_note com mode: "replace"');
  await expect(replace.locator('tr[data-param="path"] td')).toHaveText(['path', 'caminho', 'string', 'sim', /codificado num só segmento/]);
  await expect(replace.locator('tr[data-param="baseUpdated"] td')).toHaveText(['baseUpdated', 'corpo (JSON)', 'number', 'sim', /versão lida/]);
  await expect(replace.locator('.help-response')).toHaveText('Resposta: 200, em JSON.');
  await expect(codeOf(page, 'curl-replace_note')).toContainText(`curl -X PUT "${server.base}/api/v1/notes/Plano?space=Trabalho"`);
  await expect(codeOf(page, 'curl-replace_note')).toContainText('-H "Authorization: Bearer $MARKTON_TOKEN"');
  await replace.locator('.help-route-errors summary').click();
  await expect(replace.locator('.help-route-errors summary')).toHaveText('Erros: 400, 401, 403, 404, 409, 413, 415, 429');
  await expect(replace.locator('.help-errors')).toContainText('A nota mudou desde que a leste');
  await expect(page.locator('[data-route="POST /daily"] .help-response')).toHaveText('Resposta: 200 ou 201, em JSON.');
  await expect(page.locator('[data-route="GET /search"] tr[data-param="q"] td').nth(1)).toHaveText('endereço');

  // Capacidades: uma linha por coisa que um agente pode fazer, com a permissão; e o que nunca pode
  const caps = routes.filter((r) => r.op['x-mcp-tool']);
  await expect(page.locator('.help-capabilities tbody tr')).toHaveCount(caps.length);
  const cap = (id) => page.locator(`tr[data-capability="${id}"] td`);
  await expect(cap('search_notes')).toHaveText(['Procurar nas notas', 'search_notes', 'GET /api/v1/search', 'leitura']);
  await expect(cap('append_note')).toHaveText(['Acrescentar texto no fim de uma nota', 'update_note com mode: "append"', 'POST /api/v1/notes/{path}/append', 'escrita']);
  await expect(cap('create_daily_note')).toHaveText(['Criar a nota do dia, se faltar', 'daily_note com create: true', 'POST /api/v1/daily', 'escrita']);
  await expect(cap('move_to_trash').nth(3)).toHaveText('escrita');
  for (const text of ['Listar etiquetas', 'Referências a uma nota', 'Listar tarefas', 'Marcar uma tarefa como feita', 'Ler uma nota', 'Criar uma nota', 'Substituir o conteúdo']) await expect(page.locator('.help-capabilities')).toContainText(text);
  for (const never of ['definições', 'sessões', 'password', '2FA', 'partilhas', 'Apagar definitivamente', 'tokens de API']) await expect(page.locator('#helpNever'), never).toContainText(never);

  // Regras: as que a página tem de explicar, com os números deste servidor
  const rules = section(page, 'regras');
  await expect(rules.locator('[data-rule]')).toHaveCount(8);
  await expect(rules.locator('[data-rule="conflitos"]')).toContainText('baseUpdated');
  await expect(rules.locator('[data-rule="historico"]')).toContainText('Histórico de versões');
  await expect(rules.locator('[data-rule="limite"]')).toContainText('120 pedidos por minuto');
  await expect(rules.locator('[data-rule="bloqueio"]')).toContainText('Ao fim de 5 em 15 minutos');
  await expect(rules.locator('[data-rule="hoje"]')).toContainText(doc['x-markton'].limits.timeZone);
  await expect(rules.locator('[data-rule="password"]')).toContainText('revoga todos os tokens');

  // Erros: os códigos, o que significam e o que fazer
  await expect(page.locator('.help-error-table tbody tr td:first-child code')).toHaveText(['400', '401', '403', '404', '405', '409', '413', '415', '429']);
  await expect(page.locator('tr[data-error="409"] td')).toHaveText([/409\s*Conflito/, /a nota mudou desde que a leste/, /Volta a ler a nota/]);

  // OpenAPI: a ligação abre o ficheiro com a sessão (sem token)
  await link(page, 'openapi').click();
  await expect(page.locator('#helpOpenapi')).toHaveAttribute('href', '/api/v1/openapi.json');
  await expect(page.locator('#helpOpenapiDownload')).toHaveAttribute('download', 'markton-openapi.json');
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.click('#helpOpenapi')]);
  await popup.waitForLoadState();
  expect(JSON.parse(await popup.locator('body').innerText()).openapi).toBe('3.1.0');
  await popup.close();
});

test('copiar a configuração de cada cliente, com o endereço deste servidor', async ({ page, server, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await loginOk(page, server);
  await page.goto(server.base + '/#/ajuda/api/clientes');
  const mcp = server.base + '/mcp';
  const copy = async (name) => { await page.click(`.help-code[data-code="${name}"] .help-copy`); return clipboard(page); };
  await expect(page.locator('[data-client] > h3')).toHaveText(['Claude Code', 'Claude Desktop', 'Cursor', 'VS Code', 'n8n', 'curl', 'claude.ai na web']);

  // Claude Code: o comando
  const command = `claude mcp add --transport http markton ${mcp} --header "Authorization: Bearer <token>"`;
  await expect(codeOf(page, 'claude-code')).toHaveText(command);
  expect(await copy('claude-code')).toBe(command);
  await expect(page.locator('.toast')).toHaveText('Comando copiado.');

  // Claude Desktop: o JSON do claude_desktop_config.json, com o mcp-remote e o cabeçalho
  const desktop = JSON.parse(await copy('claude-desktop'));
  expect(desktop).toEqual({ mcpServers: { markton: { command: 'npx', args: ['-y', 'mcp-remote', mcp, '--header', 'Authorization:${AUTH_HEADER}'], env: { AUTH_HEADER: 'Bearer <token>' } } } });
  await expect(page.locator('.toast')).toHaveText('Configuração copiada.');
  await expect(page.locator('[data-client="claude-desktop"]')).toContainText('claude_desktop_config.json');

  // Cursor e VS Code: JSON com url e headers
  expect(JSON.parse(await copy('cursor'))).toEqual({ mcpServers: { markton: { url: mcp, headers: { Authorization: 'Bearer <token>' } } } });
  expect(JSON.parse(await copy('vscode'))).toEqual({ mcpServers: { markton: { type: 'http', url: mcp, headers: { Authorization: 'Bearer <token>' }, tools: ['*'] } } });

  // n8n: o cabeçalho do nó HTTP Request e o endereço do nó MCP Client
  const n8n = page.locator('[data-client="n8n"]');
  await expect(n8n).toContainText('HTTP Request');
  await expect(n8n).toContainText('MCP Client');
  await n8n.locator('[data-copy="n8n-name"]').click();
  expect(await clipboard(page)).toBe('Authorization');
  await n8n.locator('[data-copy="n8n-value"]').click();
  expect(await clipboard(page)).toBe('Bearer <token>');
  await n8n.locator('[data-copy="n8n-mcp"]').click();
  expect(await clipboard(page)).toBe(mcp);

  // curl
  expect(await copy('curl')).toBe(`curl "${server.base}/api/v1" \\\n  -H "Authorization: Bearer $MARKTON_TOKEN"`);
  expect(await copy('curl-token')).toBe('export MARKTON_TOKEN="<token>"');
  expect(await copy('curl-mcp')).toContain(`curl -X POST "${mcp}"`);

  // claude.ai na web: ainda não dá, e diz porquê
  await expect(page.locator('[data-client="claude-ai"]')).toContainText('Ainda não dá');
  await expect(page.locator('[data-client="claude-ai"]')).toContainText('OAuth');
  await expect(page.locator('[data-client="claude-ai"] .help-code')).toHaveCount(0);

  // um exemplo da referência REST também se copia
  await link(page, 'rest').click();
  await page.click('.help-code[data-code="curl-search_notes"] .help-copy');
  expect(await clipboard(page)).toBe(`curl "${server.base}/api/v1/search?q=or%C3%A7amento&space=Trabalho&limit=5" \\\n  -H "Authorization: Bearer $MARKTON_TOKEN"`);
});

test('Testar ligação: token válido, só de leitura e inválido; o token nunca é guardado', async ({ page, server, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await loginOk(page, server);
  const write = await newToken(page, server, 'Claude Code no portátil', 'write');
  const read = await newToken(page, server, 'Bot que só lê', 'read');
  const requests = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname === '/api/v1' || u.pathname === '/mcp') requests.push(r); });
  await page.goto(server.base + '/#/ajuda/api');
  await expect(page.locator('[data-tool="read_note"]')).toBeAttached();
  const result = page.locator('#helpTestResult');
  await expect(result).toBeHidden();

  // vazio e mal copiado: nem chega a ir ao servidor (não gasta tentativas)
  await page.click('#helpTestBtn');
  await expect(result).toHaveText('Cola um token para testar.');
  await runTest(page, 'markton_abc123');
  await expect(result).toHaveClass(/error/);
  await expect(result).toContainText('Isto não é um token do Markton');
  await expect(result).toContainText('Não foi enviado nada ao servidor');
  expect(requests).toEqual([]);

  // válido, de leitura e escrita: o nome, a permissão e as ferramentas que vê
  await runTest(page, write);
  await expect(result).toHaveClass(/ok/);
  await expect(result).toContainText('Ligação boa.');
  await expect(result).toContainText('O token «Claude Code no portátil» é válido e dá leitura e escrita.');
  await expect(result.locator('[data-scope]')).toHaveAttribute('data-scope', 'write');
  await expect(result).toContainText('O servidor MCP mostra-lhe 12 ferramentas.');
  await expect(page.locator('#helpTokenInput'), 'o token não fica no campo').toHaveValue('');
  // o pedido é o de um agente: GET /api/v1 com o token e sem os cookies da sessão
  expect(requests.map((r) => `${r.method()} ${new URL(r.url()).pathname}`)).toEqual(['GET /api/v1', 'POST /mcp']);
  for (const r of requests) {
    const headers = await r.allHeaders();
    expect(headers.authorization).toBe('Bearer ' + write);
    expect(headers.cookie).toBeUndefined();
  }

  // com um clique, os exemplos ficam com o token; e sai deles com outro
  await expect(codeOf(page, 'claude-code')).toContainText('Bearer <token>');
  await page.click('#helpUseToken');
  const command = `claude mcp add --transport http markton ${server.base}/mcp --header "Authorization: Bearer ${write}"`;
  await expect(codeOf(page, 'claude-code')).toHaveText(command);
  await expect(page.locator('#helpTokenNote')).toContainText('Não fica guardado');
  await expect.poll(() => json(codeOf(page, 'claude-desktop'))).toHaveProperty('mcpServers.markton.env.AUTH_HEADER', 'Bearer ' + write);
  await page.click('.help-code[data-code="claude-code"] .help-copy');
  expect(await clipboard(page)).toBe(command);
  await page.click('#helpForgetToken');
  await expect(codeOf(page, 'claude-code')).toContainText('Bearer <token>');
  await expect(help(page)).not.toContainText(write);
  await page.click('#helpUseToken');
  await expect(codeOf(page, 'claude-code')).toContainText(write);

  // nada fica guardado: nem no browser, nem ao sair da página e voltar, nem ao recarregar
  const stored = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  expect(await stored()).not.toContain(write);
  await page.click('#homeBtn');
  await expect(help(page)).toBeHidden();
  expect(await page.content()).not.toContain(write);
  // com tokens, a página de início tem o atalho para a documentação
  await page.locator('#startPage .start-action', { hasText: 'API e MCP' }).click();
  await expect(help(page)).toBeVisible();
  await expect(result).toBeHidden();
  await expect(codeOf(page, 'claude-code')).toContainText('Bearer <token>');
  expect(await page.content()).not.toContain(write);
  expect(await stored()).not.toContain(write);

  // só de leitura
  await runTest(page, `  Bearer ${read} `); // colado com o prefixo e espaços: aceita na mesma
  await expect(result).toContainText('O token «Bot que só lê» é válido e dá só leitura.');
  await expect(result.locator('[data-scope]')).toHaveAttribute('data-scope', 'read');
  await expect(result).toContainText('8 ferramentas (as de escrita não aparecem a um token só de leitura)');

  // inválido (bem formado, mas não existe): diz que não vale e não oferece pô-lo nos exemplos
  await runTest(page, 'markton_' + 'a'.repeat(64));
  await expect(result).toHaveClass(/error/);
  await expect(result).toContainText('Token inválido ou revogado.');
  await expect(page.locator('#helpUseToken')).toHaveCount(0);
  await expect(codeOf(page, 'claude-code')).toContainText('Bearer <token>');

  // revogado: deixa de valer
  const list = await (await page.request.get(server.base + '/api/seguranca/tokens')).json();
  const id = list.tokens.find((t) => t.name === 'Bot que só lê').id;
  expect((await page.request.post(`${server.base}/api/seguranca/tokens/${id}/revogar`, { data: { pass: PASS } })).status()).toBe(200);
  await runTest(page, read);
  await expect(result).toContainText('Token inválido ou revogado.');
  // o outro continua bom
  await runTest(page, write);
  await expect(result).toContainText('Ligação boa.');
});

test('só com sessão: sem ela, o endereço da página vai para o login e a descrição não se lê', async ({ browser, server }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(server.base + '/#/ajuda/api');
  await page.waitForURL((u) => u.pathname === '/login');
  expect((await page.request.get(server.base + '/api/v1/openapi.json')).status()).toBe(401);
  expect((await page.request.get(server.base + '/js/ajuda-api.js', { maxRedirects: 0 })).status()).toBe(302);
  // depois de entrar, abre na página pedida
  await page.fill('#user', USER);
  await page.fill('#pass', PASS);
  await page.click('#submit');
  await expect(help(page)).toBeVisible();
  await expect(page.locator('.help-nav h1')).toHaveText('API e MCP');
  await ctx.close();
});

for (const [name, opts] of [['Pixel 7', devices['Pixel 7']], ['320px', { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true }]]) {
  test(`telemóvel (${name}): índice no topo, sem scroll horizontal, copiar e testar`, async ({ browser, server }) => {
    const ctx = await browser.newContext({ ...opts, locale: 'pt-PT' });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await loginOk(page, server);
    const token = await newToken(page, server, 'Telemóvel ' + name, 'read');
    await page.goto(server.base + '/#/ajuda/api');
    await expect(page.locator('[data-tool="read_note"]')).toBeAttached();
    await noOverflow(page);

    // o índice é uma faixa no topo (as secções lado a lado), por cima do conteúdo, e fica à vista ao correr a página
    const boxes = await page.locator('.help-link').evaluateAll((list) => list.map((n) => n.getBoundingClientRect().top));
    expect(new Set(boxes.map(Math.round)).size, 'as secções do índice ficam numa só linha').toBe(1);
    const navBottom = await page.locator('#helpNav').evaluate((n) => n.getBoundingClientRect().bottom);
    expect(navBottom).toBeLessThan(await section(page, 'comecar').evaluate((n) => n.getBoundingClientRect().top) + 1);
    await link(page, 'clientes').click();
    await expect(page.locator('#helpNav')).toBeInViewport();
    await expect(section(page, 'clientes').locator('h2')).toBeInViewport();
    await expect(link(page, 'clientes')).toHaveClass(/active/);
    // o título da secção não fica debaixo do índice
    const top = await section(page, 'clientes').locator('h2').evaluate((n) => n.getBoundingClientRect().top);
    expect(top).toBeGreaterThanOrEqual(await page.locator('#helpNav').evaluate((n) => n.getBoundingClientRect().bottom) - 1);
    // as secções do fim do índice alcançam-se (a faixa corre para os lados)
    await link(page, 'openapi').click();
    await expect(link(page, 'openapi')).toBeInViewport();
    await expect(link(page, 'openapi')).toHaveClass(/active/);
    await expect(page.locator('#helpOpenapi')).toBeInViewport();
    await noOverflow(page);

    // a configuração comprida parte a linha, e copia-se
    await link(page, 'clientes').click();
    await page.click('.help-code[data-code="claude-code"] .help-copy');
    expect(await clipboard(page)).toBe(`claude mcp add --transport http markton ${server.base}/mcp --header "Authorization: Bearer <token>"`);
    for (const id of ['mcp', 'rest', 'capacidades', 'erros']) { await link(page, id).click(); await noOverflow(page); }

    // Testar ligação
    await link(page, 'comecar').click();
    await runTest(page, token);
    await expect(page.locator('#helpTestResult')).toContainText('é válido e dá só leitura');
    await page.click('#helpUseToken');
    await expect(codeOf(page, 'claude-code')).toContainText(token);
    await noOverflow(page);
    expect(errors).toEqual([]);
    await ctx.close();
  });
}
