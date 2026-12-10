'use strict';
// Vista Tarefas (#/tarefas): as - [ ] de todas as notas, com datas e filtros; marcar feita altera a nota;
// o bloco «Para hoje» da página de início; as datas na pré-visualização e no texto formatado; telemóvel e sem ligação.
const { test, expect, loginOk, login, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

// O servidor é partilhado com outros ficheiros de teste: tudo o que aqui se conta é desta pasta
const F = 'TarefasE2E';
const h = (server) => ({ headers: { Origin: server.base } });
const pad = (n) => String(n).padStart(2, '0');
// O dia (do calendário de quem corre os testes) daqui a n dias
const day = (n = 0) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const tasksPage = (page) => page.locator('#tasksPage');
const row = (page, text) => page.locator(`#tasksPage .task-row[data-path^="${F}/"]`, { hasText: text });
const group = (page, title) => page.locator('#tasksPage .task-group', { has: page.locator('h2', { hasText: title }) });
const mine = (loc) => loc.locator(`.task-row[data-path^="${F}/"] .task-text`);
const contentOf = (page, server, name) => page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/${name}`), h(server))
  .then((r) => (r.ok() ? r.json().then((d) => d.content) : null));
const put = (request, server, name, content) => request.post(server.base + '/api/docs', { data: { path: `${F}/${name}`, content }, ...h(server) });

const COMPRAS = () => [
  '# Compras',
  '',
  `- [ ] Pagar a renda 📅 ${day(-1)} #casa`,
  `- [ ] Comprar pão @${day(0)}`,
  `- [x] Ir ao banco @${day(-2)}`,
  '',
  '```',
  '- [ ] isto é código, não é tarefa',
  '```',
  ''
].join('\n');
const PROJETO = () => [
  '# Projeto',
  '',
  `- [ ] Rever o orçamento @${day(3)} #trabalho`,
  `- [ ] Marcar férias 📅 ${day(30)}`,
  '- [ ] Arrumar a secretária',
  ''
].join('\n');

async function seed(request, server) {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
  await request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await request.post(server.base + '/api/pastas', { data: { path: `${F}/Sub` }, ...h(server) });
  await put(request, server, 'Compras', COMPRAS());
  await put(request, server, 'Sub/Projeto', PROJETO());
}
// Só as tarefas desta pasta
const onlyMine = (page) => page.locator('#tasksPage select[aria-label="Pasta"]').selectOption(F);

test.beforeEach(async ({ request, server }) => { await seed(request, server); });
test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('vista Tarefas: junta as tarefas de todas as notas, por data ou por nota, com filtros', async ({ page, server }) => {
  await loginOk(page, server);
  await page.evaluate(() => localStorage.removeItem('markton:tarefas'));
  await page.goto(server.base + '/');
  await expect(page.locator('#startPage')).toBeVisible();

  // o botão da barra lateral abre a página, com endereço próprio
  await expect(page.locator('#tasksBtn')).toContainText('Tarefas');
  await page.click('#tasksBtn');
  await expect(tasksPage(page)).toBeVisible();
  await expect(page.locator('#startPage')).toBeHidden();
  await expect(page.locator('#workspace')).toBeHidden();
  await expect(page).toHaveURL(/#\/tarefas$/);
  await expect(page).toHaveTitle('Tarefas | Markton');
  await expect(page.locator('#docTitle')).toHaveAttribute('placeholder', 'Tarefas');
  await expect(page.locator('#tasksBtn')).toHaveCSS('font-weight', '600'); // o botão fica marcado como a página atual
  await expect(tasksPage(page).locator('h1')).toContainText('Tarefas');
  await expect(tasksPage(page).locator('[role="radio"][aria-checked="true"]')).toHaveText(['Abertas', 'Por data']);

  // por data: atrasadas, hoje, próximos 7 dias, mais tarde e sem data (as feitas e as de blocos de código não entram)
  await expect(mine(group(page, 'Atrasadas'))).toHaveText(['Pagar a renda #casa']);
  await expect(mine(group(page, 'Hoje'))).toHaveText(['Comprar pão']);
  await expect(mine(group(page, 'Próximos 7 dias'))).toHaveText(['Rever o orçamento #trabalho']);
  await expect(mine(group(page, 'Mais tarde'))).toHaveText(['Marcar férias']);
  await expect(mine(group(page, 'Sem data'))).toHaveText(['Arrumar a secretária']);
  await expect(tasksPage(page)).not.toContainText('isto é código');
  await expect(row(page, 'Ir ao banco')).toHaveCount(0);
  // cada tarefa diz de que nota é e mostra a data numa etiqueta (a vermelho quando está atrasada)
  await expect(row(page, 'Pagar a renda').locator('.task-note')).toHaveText('Compras');
  await expect(row(page, 'Pagar a renda').locator('.due')).toHaveText('ontem');
  await expect(row(page, 'Pagar a renda').locator('.due')).toHaveClass(/overdue/);
  await expect(row(page, 'Comprar pão').locator('.due')).toHaveText('hoje');
  await expect(row(page, 'Comprar pão').locator('.due')).not.toHaveClass(/overdue/);
  await expect(row(page, 'Rever o orçamento').locator('.due')).not.toHaveClass(/overdue/);
  await expect(row(page, 'Arrumar a secretária').locator('.due')).toHaveCount(0);

  // filtro por pasta (inclui as subpastas)
  await onlyMine(page);
  await expect(tasksPage(page).locator('.task-row')).toHaveCount(5);
  await expect(tasksPage(page).locator('.tasks-count')).toContainText('5 de ');
  await tasksPage(page).locator('select[aria-label="Pasta"]').selectOption(`${F}/Sub`);
  await expect(tasksPage(page).locator('.task-text')).toHaveText(['Rever o orçamento #trabalho', 'Marcar férias', 'Arrumar a secretária']);
  await onlyMine(page);

  // feitas e todas
  await tasksPage(page).getByRole('radio', { name: 'Feitas' }).click();
  await expect(tasksPage(page).locator('.task-text')).toHaveText(['Ir ao banco']);
  await expect(row(page, 'Ir ao banco')).toHaveClass(/done/);
  await expect(row(page, 'Ir ao banco').locator('.task-box')).toBeChecked();
  await expect(row(page, 'Ir ao banco').locator('.due')).not.toHaveClass(/overdue/); // feita: já não está atrasada
  await expect(group(page, 'Com data passada')).toHaveCount(1);
  await tasksPage(page).getByRole('radio', { name: 'Todas' }).click();
  await expect(tasksPage(page).locator('.task-row')).toHaveCount(6);
  await tasksPage(page).getByRole('radio', { name: 'Abertas' }).click();
  await expect(tasksPage(page).locator('.task-row')).toHaveCount(5);

  // filtro por etiqueta
  await tasksPage(page).locator('select[aria-label="Etiqueta"]').selectOption('casa');
  await expect(tasksPage(page).locator('.task-text')).toHaveText(['Pagar a renda #casa']);
  await tasksPage(page).locator('select[aria-label="Etiqueta"]').selectOption('');

  // filtro por texto (sem olhar a maiúsculas nem a acentos; também procura no nome da nota)
  const filter = tasksPage(page).locator('input[type="search"]');
  await filter.fill('ORCAMENTO');
  await expect(tasksPage(page).locator('.task-text')).toHaveText(['Rever o orçamento #trabalho']);
  await filter.fill('compras');
  await expect(tasksPage(page).locator('.task-text')).toHaveText(['Pagar a renda #casa', 'Comprar pão']);
  await filter.fill('não há nada assim');
  await expect(tasksPage(page).locator('.tasks-empty')).toContainText('Nenhuma tarefa corresponde aos filtros.');
  await tasksPage(page).getByRole('button', { name: 'Limpar os filtros' }).click();
  await expect(filter).toHaveValue('');
  await expect(row(page, 'Pagar a renda')).toHaveCount(1);
  await onlyMine(page);

  // por nota (a escolha fica guardada neste dispositivo)
  await tasksPage(page).getByRole('radio', { name: 'Por nota' }).click();
  await expect(tasksPage(page).locator('.task-group h2 .task-group-note > span:first-child')).toHaveText(['Compras', 'Projeto']);
  await expect(tasksPage(page).locator('.task-group').first().locator('.task-text')).toHaveText(['Pagar a renda #casa', 'Comprar pão']);
  await expect(tasksPage(page).locator('.task-group').nth(1).locator('.task-text')).toHaveText(['Rever o orçamento #trabalho', 'Marcar férias', 'Arrumar a secretária']);
  await expect(tasksPage(page).locator('.task-note')).toHaveCount(0);
  await page.reload();
  await expect(tasksPage(page)).toBeVisible(); // o endereço #/tarefas abre a vista
  await expect(tasksPage(page).locator('[role="radio"][aria-checked="true"]')).toHaveText(['Abertas', 'Por nota']);
  // o título do grupo abre a nota
  await tasksPage(page).locator('.task-group-note', { hasText: 'Projeto' }).click();
  await expect(page.locator('#docTitle')).toHaveValue('Projeto');
  await expect(tasksPage(page)).toBeHidden();

  // Alt+T, a partir de uma nota
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Alt+t');
  await expect(tasksPage(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/tarefas$/);
  await expect(page.locator(`.doctab[data-path="${F}/Sub/Projeto"]`)).toBeVisible(); // a nota fica nos separadores

  // pelos comandos
  await page.click('#homeBtn');
  await expect(page.locator('#startPage')).toBeVisible();
  await page.keyboard.press('Control+Shift+P');
  await page.locator('#quickInput').fill('>tarefas');
  await expect(page.locator('#quickList [role="option"]').first()).toContainText('Tarefas');
  await page.keyboard.press('Enter');
  await expect(tasksPage(page)).toBeVisible();
  await tasksPage(page).getByRole('radio', { name: 'Por data' }).click();
});

test('marcar uma tarefa como feita altera a nota, com histórico; se a nota mudou, não mexe', async ({ page, server }) => {
  // Os pedidos da vista Tarefas que vão a caminho (ver «a nota mudou noutro sítio», mais abaixo)
  const vista = (u) => u.pathname === '/api/tarefas';
  const aCaminho = new Set();
  const seguros = new Set();
  page.on('request', (r) => { if (vista(new URL(r.url()))) aCaminho.add(r); });
  page.on('requestfinished', (r) => aCaminho.delete(r));
  page.on('requestfailed', (r) => aCaminho.delete(r));
  await loginOk(page, server);
  await page.goto(server.base + '/#/tarefas');
  await expect(tasksPage(page)).toBeVisible();
  await onlyMine(page);
  const before = await contentOf(page, server, 'Compras');

  const box = row(page, 'Comprar pão').locator('.task-box');
  await expect(box).toHaveAttribute('aria-label', 'Marcar como feita: Comprar pão');
  await box.check();
  await expect.poll(() => contentOf(page, server, 'Compras')).toBe(before.replace('- [ ] Comprar pão', '- [x] Comprar pão'));
  // fica à vista, riscada, para se poder desfazer; ao voltar à vista já não está nas abertas
  await expect(row(page, 'Comprar pão')).toHaveClass(/done/);
  await expect(box).toBeChecked();
  // a versão anterior fica no histórico
  const versions = await (await page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/Compras`) + '/historico', h(server))).json();
  expect(versions.length).toBeGreaterThan(0);
  const old = await (await page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/Compras`) + '/historico/' + versions[0].id, h(server))).json();
  expect(old.content).toContain('- [ ] Comprar pão');

  // desmarcar volta a abri-la
  await box.uncheck();
  await expect.poll(() => contentOf(page, server, 'Compras')).toBe(before);
  await expect(row(page, 'Comprar pão')).not.toHaveClass(/done/);
  await box.check();
  await expect.poll(() => contentOf(page, server, 'Compras')).toContain('- [x] Comprar pão');
  await page.click('#homeBtn');
  await page.click('#tasksBtn');
  await expect(row(page, 'Pagar a renda')).toHaveCount(1);
  await expect(row(page, 'Comprar pão')).toHaveCount(0);

  // a nota mudou noutro sítio (a tarefa já não está nessa linha): avisa, não altera nada e atualiza a lista
  const changed = '# Projeto\n\nUma linha nova.\n\n' + PROJETO().split('\n').slice(2).join('\n').replace('Arrumar a secretária', 'Arrumar a secretária e a estante');
  // A app atualiza a vista sozinha (syncNow: de 20 em 20 s e ao ganhar o foco, e ao abrir a vista). Se a lista nova
  // chegar entre a mudança e o clique, o clique já é na tarefa nova e não há conflito para provar (falhava de vez em
  // quando com os 2 workers da CI). Por isso: os GET /api/tarefas novos ficam à espera até o aviso aparecer; os que já
  // iam a caminho antes disso acabam antes da mudança (o servidor, mais lento com a carga, podia ler a nota já mudada);
  // e força-se aqui uma atualização (o foco), para o teste passar sempre pelo caso em que ela chega antes do clique.
  let soltar;
  const segura = new Promise((r) => { soltar = r; });
  await page.route(vista, async (route) => { seguros.add(route.request()); await segura; await route.continue(); });
  await expect.poll(() => [...aCaminho].filter((r) => !seguros.has(r)).length).toBe(0);
  const cur = await (await page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/Sub/Projeto`), h(server))).json();
  await page.request.put(server.base + '/api/docs/' + encodeURIComponent(`${F}/Sub/Projeto`), { data: { content: changed, baseUpdated: cur.updated }, ...h(server) });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await row(page, 'Arrumar a secretária').locator('.task-box').click(); // click e não check: a app desfaz a marca (a nota mudou), e o check falha se isso acontecer antes de ele confirmar
  await expect(page.locator('#toast')).toContainText('A nota mudou entretanto');
  soltar(); // a rota fica até ao fim do teste: tirá-la agora despachava ela própria os pedidos que estavam seguros
  await expect(row(page, 'Arrumar a secretária e a estante')).toHaveCount(1);
  await expect(row(page, 'Arrumar a secretária e a estante').locator('.task-box')).not.toBeChecked();
  expect(await contentOf(page, server, 'Sub/Projeto')).toBe(changed);
  // com a lista atualizada, já dá
  await row(page, 'Arrumar a secretária e a estante').locator('.task-box').check();
  await expect.poll(() => contentOf(page, server, 'Sub/Projeto')).toContain('- [x] Arrumar a secretária e a estante');
});

test('clicar no texto abre a nota nessa linha; a nota aberta acompanha o que se marca na vista', async ({ page, server }) => {
  await loginOk(page, server);
  await page.evaluate(() => localStorage.setItem('markton:vista', JSON.stringify('write')));
  await page.goto(server.base + '/#/tarefas');
  await onlyMine(page);

  await row(page, 'Marcar férias').locator('.task-main').click();
  await expect(page.locator('#docTitle')).toHaveValue('Projeto');
  await expect(tasksPage(page)).toBeHidden();
  await expect(page).toHaveURL(new RegExp('#' + encodeURIComponent(`${F}/Sub/Projeto`).replace(/%2F/g, '(%2F|/)') + '$'));
  await expect(page.locator('.editor-pane .cm-activeLine')).toContainText('Marcar férias');

  // de volta à vista, marca-se uma tarefa dessa nota: ao reabrir o separador, o texto já vem alterado
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Alt+t');
  await expect(tasksPage(page).locator('select[aria-label="Pasta"]')).toHaveValue(F); // os filtros mantêm-se
  await row(page, 'Rever o orçamento').locator('.task-box').check();
  await expect.poll(() => contentOf(page, server, 'Sub/Projeto')).toContain('- [x] Rever o orçamento');
  await page.locator(`.doctab[data-path="${F}/Sub/Projeto"] .doctab-btn`).click();
  await expect(page.locator('.editor-pane .cm-content')).toContainText('- [x] Rever o orçamento');
  // e continua a gravar sem conflito
  await page.locator('.editor-pane .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('- [ ] Tarefa nova');
  await expect.poll(() => contentOf(page, server, 'Sub/Projeto'), { timeout: 8000 }).toContain('- [ ] Tarefa nova');
  await expect(page.locator('#conflict')).toBeHidden();
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Alt+t');
  await expect(row(page, 'Tarefa nova')).toHaveCount(1);
  await expect(row(page, 'Rever o orçamento')).toHaveCount(0);
  // voltar ao separador sem ter mexido em nada: o texto está como ficou, sem avisos de alterações de fora
  await page.locator(`.doctab[data-path="${F}/Sub/Projeto"] .doctab-btn`).click();
  await expect(page.locator('.editor-pane .cm-content')).toContainText('- [ ] Tarefa nova');
  await page.waitForTimeout(400);
  await expect(page.locator('#toast')).not.toContainText('outro dispositivo');

  // no modo Ler: abre a pré-visualização na tarefa
  await page.evaluate(() => localStorage.setItem('markton:vista', JSON.stringify('read')));
  await page.goto(server.base + '/#/tarefas');
  await onlyMine(page);
  await row(page, 'Comprar pão').locator('.task-main').click();
  await expect(page.locator('#docTitle')).toHaveValue('Compras');
  await expect(page.locator('#preview li.task-list-item.task-flash')).toContainText('Comprar pão');
  await page.evaluate(() => localStorage.removeItem('markton:vista'));
});

test('página de início: o bloco «Para hoje» mostra as atrasadas e as de hoje', async ({ page, server }) => {
  await loginOk(page, server);
  await page.goto(server.base + '/');
  const block = page.locator('#startPage .start-today');
  await expect(block.locator('h2')).toContainText('Para hoje');
  await expect(mine(block)).toHaveText(['Pagar a renda #casa', 'Comprar pão']);
  await expect(block.locator(`.task-row[data-path^="${F}/"] .due`)).toHaveText(['ontem', 'hoje']);
  await expect(block.locator(`.task-row[data-path^="${F}/"] .due`).first()).toHaveClass(/overdue/);
  await expect(block).not.toContainText('Rever o orçamento'); // as dos próximos dias não entram

  // marcar feita aqui também altera a nota
  await block.locator('.task-row', { hasText: 'Pagar a renda' }).locator('.task-box').check();
  await expect.poll(() => contentOf(page, server, 'Compras')).toContain('- [x] Pagar a renda');
  await expect(block.locator('.task-row', { hasText: 'Pagar a renda' })).toHaveClass(/done/);
  // ao voltar ao início, já só está a de hoje
  await block.locator('.task-row', { hasText: 'Comprar pão' }).locator('.task-main').click();
  await expect(page.locator('#docTitle')).toHaveValue('Compras');
  await page.click('#homeBtn');
  await expect(mine(block)).toHaveText(['Comprar pão']);

  // a ligação para a vista com todas
  await block.locator('.start-more').click();
  await expect(tasksPage(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/tarefas$/);
});

test('as datas das tarefas aparecem como etiqueta na pré-visualização e no texto formatado', async ({ page, server }) => {
  await loginOk(page, server);
  await page.evaluate(() => { localStorage.setItem('markton:vista', JSON.stringify('read')); localStorage.removeItem('markton:live'); });
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Compras`));
  await expect(page.locator('#docTitle')).toHaveValue('Compras');
  await page.locator('.seg button[data-mode="read"]').click();

  // pré-visualização: a data passa a etiqueta; atrasada a vermelho, salvo se a tarefa já estiver feita
  const li = (text) => page.locator('#preview li.task-list-item', { hasText: text });
  await expect(li('Pagar a renda').locator('.due')).toHaveText('ontem');
  await expect(li('Pagar a renda').locator('.due')).toHaveClass(/overdue/);
  await expect(li('Pagar a renda').locator('.due')).toHaveAttribute('data-due', day(-1));
  await expect(li('Pagar a renda')).not.toContainText('📅');
  await expect(li('Comprar pão').locator('.due')).toHaveText('hoje');
  await expect(li('Comprar pão').locator('.due')).toHaveClass(/today/);
  await expect(li('Comprar pão')).not.toContainText('@' + day(0));
  await expect(li('Ir ao banco').locator('.due')).not.toHaveClass(/overdue/);
  const red = await page.evaluate(() => { const s = document.createElement('span'); s.style.color = 'var(--danger)'; document.body.append(s); const c = getComputedStyle(s).color; s.remove(); return c; });
  await expect(li('Pagar a renda').locator('.due')).toHaveCSS('color', red);
  await expect(li('Ir ao banco').locator('.due')).not.toHaveCSS('color', red);
  // no bloco de código fica como está escrito
  await expect(page.locator('#preview pre .due')).toHaveCount(0);

  // texto formatado: a mesma etiqueta; na linha do cursor vê-se o que está escrito
  await page.locator('.seg button[data-mode="live"]').click();
  const ed = page.locator('.cm-editor.cm-lp');
  await expect(ed).toBeVisible();
  const line = (text) => ed.locator('.cm-line', { hasText: text });
  await expect(line('Pagar a renda').locator('.due.cm-lp-due')).toHaveText('ontem');
  await expect(line('Pagar a renda').locator('.due')).toHaveClass(/overdue/);
  await expect(line('Ir ao banco').locator('.due')).not.toHaveClass(/overdue/);
  await expect(line('Comprar pão').locator('.due')).toHaveText('hoje');
  await line('Comprar pão').locator('.due').click(); // clicar na etiqueta põe lá o cursor
  await expect(line('Comprar pão')).toContainText('@' + day(0));
  await expect(line('Comprar pão').locator('.due')).toHaveCount(0);
  await expect(line('Comprar pão').locator('.cm-lp-duesrc')).toHaveText('@' + day(0));
  await expect(line('Pagar a renda').locator('.due')).toHaveText('ontem');
  await page.locator('.seg button[data-mode="read"]').click();
  await page.evaluate(() => localStorage.removeItem('markton:vista'));
});

test('telemóvel: a vista cabe no ecrã, marca-se com o dedo e abre-se a nota', async ({ browser, server }) => {
  const ctx = await browser.newContext({ viewport: { width: 387, height: 760 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, server);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await expect(page.locator('#startPage')).toBeVisible();
  // o bloco «Para hoje» cabe no ecrã
  await expect(page.locator(`#startPage .start-today .task-row[data-path^="${F}/"]`)).toHaveCount(2);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);

  // pelo botão da barra lateral (que se fecha)
  await page.locator('#openDrawer').tap();
  await page.locator('#tasksBtn').tap();
  await expect(tasksPage(page)).toBeVisible();
  await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
  await onlyMine(page);
  await expect(tasksPage(page).locator('.task-row')).toHaveCount(5);
  expect(await overflow()).toBeLessThanOrEqual(0);
  // nada sai do ecrã: os filtros e as linhas
  for (const sel of ['.tasks-head', '.tasks-filters', '.task-rows']) {
    const r = await tasksPage(page).locator(sel).first().evaluate((n) => { const b = n.getBoundingClientRect(); return { left: b.left, right: b.right }; });
    expect(r.left, sel).toBeGreaterThanOrEqual(0);
    expect(r.right, sel).toBeLessThanOrEqual(387);
  }
  // a caixa é grande o suficiente para o dedo
  const boxArea = await row(page, 'Comprar pão').locator('.task-check').evaluate((n) => { const b = n.getBoundingClientRect(); return { w: b.width, h: b.height }; });
  expect(boxArea.w).toBeGreaterThanOrEqual(32);
  expect(boxArea.h).toBeGreaterThanOrEqual(40);

  await row(page, 'Comprar pão').locator('.task-box').tap();
  await expect.poll(() => contentOf(page, server, 'Compras')).toContain('- [x] Comprar pão');
  await expect(row(page, 'Comprar pão')).toHaveClass(/done/);

  await row(page, 'Marcar férias').locator('.task-main').tap();
  await expect(page.locator('#docTitle')).toHaveValue('Projeto');
  await expect(tasksPage(page)).toBeHidden();
  await ctx.close();
});

test('sem ligação: a vista faz-se com as notas guardadas no dispositivo e o que se marca segue depois', async ({ page, context, server }) => {
  await loginOk(page, server);
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Compras`));
  await expect(page.locator('#docTitle')).toHaveValue('Compras');
  // Com o service worker a controlar a página, as notas ficam guardadas neste dispositivo
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(page.locator('#docTitle')).toHaveValue('Compras');
  const cached = (name) => page.evaluate(async (u) => Boolean(await (await caches.open('markton-api')).match(u)), '/api/docs/' + encodeURIComponent(`${F}/${name}`));
  await expect.poll(() => cached('Sub/Projeto'), { timeout: 15000 }).toBe(true);
  await expect.poll(() => cached('Compras'), { timeout: 15000 }).toBe(true);

  await context.setOffline(true);
  await page.click('#tasksBtn');
  await expect(tasksPage(page)).toBeVisible();
  await expect(tasksPage(page).locator('.tasks-note')).toContainText('Sem ligação');
  await onlyMine(page);
  await expect(mine(group(page, 'Atrasadas'))).toHaveText(['Pagar a renda #casa']);
  await expect(mine(group(page, 'Hoje'))).toHaveText(['Comprar pão']);
  await expect(tasksPage(page).locator('.task-row')).toHaveCount(5);
  // as feitas também (a cópia local tem as notas inteiras)
  await tasksPage(page).getByRole('radio', { name: 'Feitas' }).click();
  await expect(tasksPage(page).locator('.task-text')).toHaveText(['Ir ao banco']);
  await tasksPage(page).getByRole('radio', { name: 'Abertas' }).click();

  // marcar sem ligação: fica neste dispositivo (numa nota aberta e numa que nunca foi aberta)
  await row(page, 'Comprar pão').locator('.task-box').check();
  await expect(row(page, 'Comprar pão')).toHaveClass(/done/);
  await row(page, 'Marcar férias').locator('.task-box').check();
  await expect(row(page, 'Marcar férias')).toHaveClass(/done/);
  // a página de início usa a mesma cópia
  await page.click('#homeBtn');
  await expect(mine(page.locator('#startPage .start-today'))).toHaveText(['Pagar a renda #casa']);

  // de novo com ligação: as alterações são enviadas
  await context.setOffline(false);
  await expect.poll(() => contentOf(page, server, 'Compras'), { timeout: 20000 }).toContain('- [x] Comprar pão');
  await expect.poll(() => contentOf(page, server, 'Sub/Projeto'), { timeout: 20000 }).toContain('- [x] Marcar férias');
  expect(await contentOf(page, server, 'Compras')).toContain('- [ ] Pagar a renda');
  await page.click('#tasksBtn');
  await expect(tasksPage(page).locator('.tasks-note')).toBeHidden();
  await expect(row(page, 'Pagar a renda')).toHaveCount(1);
  await expect(row(page, 'Comprar pão')).toHaveCount(0);
  await expect(row(page, 'Marcar férias')).toHaveCount(0);
});
