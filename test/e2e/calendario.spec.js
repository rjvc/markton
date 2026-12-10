'use strict';
// O calendário das notas do dia (public/js/calendario.js): na página de início, no painel «Sobre esta nota» e no
// diálogo (comando e botão da lista de documentos). O relógio do browser fica parado em 15 de fevereiro de 2028
// (terça-feira, ano bissexto): os dias das notas e das tarefas são sempre os mesmos e não se cruzam com os dos outros testes.
const { devices } = require('@playwright/test');
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

// A pasta do diário é a das Definições (aqui «Agenda», não a «Diário» de origem): reposta no fim
const DIARY = 'Agenda';
const F = 'CalTarefas';
const NOW = new Date(2028, 1, 15, 12, 0, 0);
const h = (server) => ({ headers: { Origin: server.base } });
const title = (page) => page.locator('#docTitle');
const startCal = (page) => page.locator('.start-cal .cal');
const noteCal = (page) => page.locator('#noteCal .cal');
const dialogCal = (page) => page.locator('#panel[open] .cal');
const day = (cal, date) => cal.locator(`.cal-day[data-date="${date}"]`);
const month = (cal) => cal.locator('.cal-month');
const noteDays = (cal) => cal.locator('.cal-day[data-note]').evaluateAll((bs) => bs.map((b) => b.dataset.date));
const taskDays = (cal) => cal.locator('.cal-day[data-tasks]').evaluateAll((bs) => bs.map((b) => [b.dataset.date, b.dataset.tasks]));
const saved = (page, server, p) => page.request.get(server.base + '/api/docs/' + encodeURIComponent(p), h(server)).then((r) => r.json()).then((d) => d.content);
const diaryDocs = async (page, server) => (await (await page.request.get(server.base + '/api/docs', h(server))).json()).docs.filter((d) => d.folder === DIARY).map((d) => d.name).sort();
// A app volta a ler a lista e as tarefas ao ganhar o foco (e de 20 em 20 segundos)
const resync = (page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

const TASKS = [
  '# Plano',
  '',
  '- [ ] atrasada @2028-02-12',
  '- [ ] outra atrasada 📅 2028-02-12',
  '- [ ] para hoje @2028-02-15',
  '- [ ] futura @2028-02-20',
  '- [x] já feita @2028-02-21',
  '- [ ] no dia 29 @2028-02-29',
  '- [ ] sem data',
  ''
].join('\n');

async function wipe(request, server) {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  for (const f of [DIARY, F, 'Modelos', 'Diário']) await request.delete(server.base + '/api/pastas/' + encodeURIComponent(f) + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
}

test.beforeAll(async ({ request, server }) => {
  await wipe(request, server);
  const post = (path, content) => request.post(server.base + '/api/docs', { data: { path, content }, ...h(server) });
  await request.put(server.base + '/api/config', { data: { diario: DIARY }, ...h(server) });
  await post('Modelos/Nota do dia', '# Dia {{data}}\n\n{{dia}}\n\n- [ ] {{cursor}}\n');
  await post(`${DIARY}/2028-02-10`, '# Dia 10\n');
  await post(`${DIARY}/2028-02-15`, '# Hoje\n');
  await post(`${DIARY}/Ideias`, 'Não é uma nota do dia.\n');
  await post('Diário/2028-02-11', 'Na pasta de origem, que já não é a do diário.\n');
  await post(`${F}/Plano`, TASKS);
});
test.afterAll(async ({ request, server }) => {
  await wipe(request, server);
  await request.put(server.base + '/api/config', { data: { diario: 'Diário' }, ...h(server) });
});

async function open(page, server, now = NOW) {
  await page.clock.setFixedTime(now);
  await loginOk(page, server);
  await expect(startCal(page)).toBeVisible();
}

test('página de início: o mês de hoje, a semana a começar à segunda, hoje destacado e as marcas das notas e das tarefas', async ({ page, server }) => {
  await open(page, server);
  const cal = startCal(page);
  await expect(month(cal)).toHaveText('fevereiro de 2028');
  // a semana começa à segunda-feira
  await expect(cal.locator('thead th')).toHaveText(['S', 'T', 'Q', 'Q', 'S', 'S', 'D']);
  await expect(cal.locator('thead th').first()).toHaveAttribute('aria-label', 'segunda-feira');
  await expect(cal.locator('thead th').last()).toHaveAttribute('aria-label', 'domingo');
  const dates = await cal.locator('.cal-day').evaluateAll((bs) => bs.map((b) => b.dataset.date));
  expect(dates).toHaveLength(42);
  expect([dates[0], dates[1], dates[41]]).toEqual(['2028-01-31', '2028-02-01', '2028-03-12']); // 1 de fevereiro de 2028 é uma terça-feira
  expect(dates.filter((_, i) => i % 7 === 0).every((d) => new Date(d + 'T12:00:00Z').getUTCDay() === 1)).toBe(true);
  // os dias dos meses vizinhos ficam a cinzento; 2028 é bissexto
  await expect(day(cal, '2028-01-31')).toHaveClass(/outside/);
  await expect(day(cal, '2028-02-29')).not.toHaveClass(/outside/);
  await expect(day(cal, '2028-03-01')).toHaveClass(/outside/);

  // hoje
  await expect(cal.locator('.cal-day.today')).toHaveCount(1);
  await expect(cal.locator('.cal-day.today')).toHaveAttribute('data-date', '2028-02-15');
  await expect(day(cal, '2028-02-15')).toHaveAttribute('aria-current', 'date');
  await expect(day(cal, '2028-02-15')).toHaveAttribute('tabindex', '0');

  // um ponto nos dias com nota do dia: só as da pasta do diário das Definições com uma data como nome
  await expect.poll(() => noteDays(cal)).toEqual(['2028-02-10', '2028-02-15']);
  await expect(day(cal, '2028-02-10').locator('.cal-mark.note')).toBeVisible();
  await expect(day(cal, '2028-02-11').locator('.cal-mark')).toHaveCount(0);
  // outra marca nos dias com tarefas por fazer; as atrasadas têm uma marca diferente; as feitas não contam
  await expect.poll(() => taskDays(cal)).toEqual([['2028-02-12', 'overdue'], ['2028-02-15', 'open'], ['2028-02-20', 'open'], ['2028-02-29', 'open']]);
  await expect(day(cal, '2028-02-12').locator('.cal-mark.overdue')).toBeVisible();
  await expect(day(cal, '2028-02-20').locator('.cal-mark.tasks')).toBeVisible();
  await expect(day(cal, '2028-02-15').locator('.cal-mark')).toHaveCount(2);
  await expect(day(cal, '2028-02-21').locator('.cal-mark')).toHaveCount(0);
  const shape = (cls) => cal.locator(`.cal-day .cal-mark.${cls}`).first().evaluate((n) => { const s = getComputedStyle(n); return [s.backgroundColor, s.borderRadius, s.transform, s.borderTopWidth].join('|'); });
  await expect.poll(async () => new Set([await shape('note'), await shape('tasks'), await shape('overdue')]).size).toBe(3);

  // passar o rato por cima de um dia diz quantas tarefas tem e se tem nota do dia; fora dos dias, fica a legenda
  await expect(cal.locator('.cal-legend')).toHaveText(/nota do dia\s*tarefas\s*atrasadas/);
  await expect(cal.locator('.cal-tip')).toBeHidden();
  await day(cal, '2028-02-12').hover();
  await expect(cal.locator('.cal-tip')).toHaveText('sáb, 12 fev · sem nota do dia · 2 tarefas atrasadas');
  await expect(cal.locator('.cal-legend')).toBeHidden();
  await day(cal, '2028-02-15').hover();
  await expect(cal.locator('.cal-tip')).toHaveText('ter, 15 fev (hoje) · com nota do dia · 1 tarefa por fazer');
  await day(cal, '2028-02-10').hover();
  await expect(cal.locator('.cal-tip')).toHaveText('qui, 10 fev · com nota do dia · sem tarefas');
  await page.locator('.start-head h1').hover();
  await expect(cal.locator('.cal-legend')).toBeVisible();
  // quem ouve o ecrã tem o mesmo no nome de cada dia
  await expect(day(cal, '2028-02-12')).toHaveAttribute('aria-label', 'sábado, 12 de fevereiro de 2028, sem nota do dia, 2 tarefas atrasadas');

  // marcar a tarefa de hoje como feita tira a marca desse dia; desmarcá-la repõe-na
  const row = page.locator('.start-today .task-row', { hasText: 'para hoje' });
  await row.locator('.task-box').check();
  await expect(day(cal, '2028-02-15')).not.toHaveAttribute('data-tasks', /./);
  await expect(day(cal, '2028-02-15').locator('.cal-mark')).toHaveCount(1);
  await row.locator('.task-box').uncheck();
  await expect(day(cal, '2028-02-15')).toHaveAttribute('data-tasks', 'open');
});

test('navegar entre meses: as setas do cabeçalho, «Hoje» e o teclado (setas entre dias, Home, End, PageUp, PageDown)', async ({ page, server }) => {
  await open(page, server);
  const cal = startCal(page);
  await cal.locator('[data-cal="next"]').click();
  await expect(month(cal)).toHaveText('março de 2028');
  await expect(cal.locator('.cal-day').first()).toHaveAttribute('data-date', '2028-02-28');
  await expect(cal.locator('.cal-day.today')).toHaveCount(0);
  await cal.locator('[data-cal="prev"]').click();
  await cal.locator('[data-cal="prev"]').click();
  await expect(month(cal)).toHaveText('janeiro de 2028');
  await expect(cal.locator('.cal-day').first()).toHaveAttribute('data-date', '2027-12-27');
  await cal.locator('[data-cal="prev"]').click();
  await expect(month(cal)).toHaveText('dezembro de 2027'); // passa de ano
  // «Hoje» volta ao mês de hoje, com o foco no dia de hoje
  await cal.locator('[data-cal="today"]').click();
  await expect(month(cal)).toHaveText('fevereiro de 2028');
  await expect(day(cal, '2028-02-15')).toBeFocused();

  // teclado: setas entre dias e semanas; ao sair do mês, o calendário acompanha
  await page.keyboard.press('ArrowRight');
  await expect(day(cal, '2028-02-16')).toBeFocused();
  await expect(cal.locator('.cal-tip')).toHaveText('qua, 16 fev · sem nota do dia · sem tarefas');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(day(cal, '2028-02-14')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(day(cal, '2028-02-07')).toBeFocused();
  await page.keyboard.press('End');
  await expect(day(cal, '2028-02-13')).toBeFocused(); // domingo
  await page.keyboard.press('Home');
  await expect(day(cal, '2028-02-07')).toBeFocused(); // segunda-feira
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await expect(day(cal, '2028-02-28')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(day(cal, '2028-02-29')).toBeFocused(); // ano bissexto
  await expect(month(cal)).toHaveText('fevereiro de 2028');
  await page.keyboard.press('ArrowRight');
  await expect(month(cal)).toHaveText('março de 2028');
  await expect(day(cal, '2028-03-01')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(month(cal)).toHaveText('fevereiro de 2028');
  await expect(day(cal, '2028-02-23')).toBeFocused();
  await page.keyboard.press('PageDown');
  await expect(month(cal)).toHaveText('março de 2028');
  await expect(day(cal, '2028-03-23')).toBeFocused();
  await page.keyboard.press('PageUp');
  await page.keyboard.press('PageUp');
  await expect(month(cal)).toHaveText('janeiro de 2028');
  await expect(day(cal, '2028-01-23')).toBeFocused();
  // só um dia recebe o Tab
  await expect(cal.locator('.cal-day[tabindex="0"]')).toHaveCount(1);

  // a página de início redesenha-se (chegou uma nota nova): o mês onde se estava e o foco ficam
  await page.request.post(server.base + '/api/docs', { data: { path: `${DIARY}/2028-01-20`, content: 'Janeiro.\n' }, ...h(server) });
  await resync(page);
  await expect(day(cal, '2028-01-20')).toHaveAttribute('data-note', '');
  await expect(month(cal)).toHaveText('janeiro de 2028');
  await expect(day(cal, '2028-01-23')).toBeFocused();
  // Enter abre a nota do dia com o foco
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(day(cal, '2028-01-13')).toBeFocused();
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  await expect(day(cal, '2028-01-20')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveValue('2028-01-20');
});

test('clicar num dia abre a nota desse dia; se não existir, cria-a com o modelo «Nota do dia» na pasta do diário', async ({ page, server }) => {
  await open(page, server);
  // um dia com nota: abre a que existe
  await day(startCal(page), '2028-02-10').click();
  await expect(title(page)).toHaveValue('2028-02-10');
  await expect(page).toHaveURL(new RegExp(encodeURIComponent(`${DIARY}/2028-02-10`)));
  await expect(page.locator('.cm-content')).toContainText('Dia 10');

  // a nota aberta é uma nota do dia: o painel «Sobre esta nota» tem o calendário, com esse dia marcado
  const cal = noteCal(page);
  await expect(page.locator('#noteCalCard')).toBeVisible();
  await expect(month(cal)).toHaveText('fevereiro de 2028');
  await expect(cal.locator('.cal-day.selected')).toHaveAttribute('data-date', '2028-02-10');
  await expect(cal.locator('td[aria-selected="true"] .cal-day')).toHaveAttribute('data-date', '2028-02-10');
  await expect(cal.locator('.cal-day.today')).toHaveAttribute('data-date', '2028-02-15');
  await expect.poll(() => noteDays(cal)).toEqual(['2028-02-10', '2028-02-15']);
  await expect.poll(() => taskDays(cal)).toEqual([['2028-02-12', 'overdue'], ['2028-02-15', 'open'], ['2028-02-20', 'open'], ['2028-02-29', 'open']]);

  // um dia sem nota: cria-a com o modelo, com as datas desse dia (não as de hoje) e o cursor no sítio do modelo
  await day(cal, '2028-02-22').click();
  await expect(title(page)).toHaveValue('2028-02-22');
  await expect(page).toHaveURL(new RegExp(encodeURIComponent(`${DIARY}/2028-02-22`)));
  await page.keyboard.type('comprar pão');
  await expect.poll(() => saved(page, server, `${DIARY}/2028-02-22`), { timeout: 8000 })
    .toBe('# Dia 2028-02-22\n\nTerça-feira, 22 de fevereiro de 2028\n\n- [ ] comprar pão\n');
  await expect(cal.locator('.cal-day.selected')).toHaveAttribute('data-date', '2028-02-22');
  await expect(day(cal, '2028-02-22')).toHaveAttribute('data-note', '');
  // uma tarefa com data escrita nessa nota aparece no dia dela
  await page.keyboard.type(' @2028-02-24');
  await expect.poll(() => saved(page, server, `${DIARY}/2028-02-22`), { timeout: 8000 }).toContain('comprar pão @2028-02-24');
  await resync(page);
  await expect(day(cal, '2028-02-24')).toHaveAttribute('data-tasks', 'open');

  // navegar no painel não muda a nota aberta; escrever na nota não tira o calendário do mês onde se está
  await cal.locator('[data-cal="next"]').click();
  await expect(month(cal)).toHaveText('março de 2028');
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('!');
  await expect(month(cal)).toHaveText('março de 2028');
  await expect(title(page)).toHaveValue('2028-02-22');
  await cal.locator('[data-cal="today"]').click();
  await expect(month(cal)).toHaveText('fevereiro de 2028');

  // teclado no painel: setas e Enter; o dia que já tem nota abre a mesma (não cria outra)
  await day(cal, '2028-02-22').focus();
  await page.keyboard.press('ArrowUp');
  await expect(day(cal, '2028-02-15')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveValue('2028-02-15');
  await expect(cal.locator('.cal-day.selected')).toHaveAttribute('data-date', '2028-02-15');
  await day(cal, '2028-02-22').click();
  await expect(title(page)).toHaveValue('2028-02-22');
  await expect(page.locator('.cm-content')).toContainText('comprar pão');
  expect((await diaryDocs(page, server)).filter((n) => n === '2028-02-22')).toHaveLength(1);
  // nada foi criado na pasta «Diário» de origem
  const all = (await (await page.request.get(server.base + '/api/docs', h(server))).json()).docs;
  expect(all.filter((d) => d.folder === 'Diário').map((d) => d.name)).toEqual(['2028-02-11']);

  // uma nota que não é do dia não tem calendário no painel (nem as outras notas da pasta do diário)
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Plano`));
  await expect(title(page)).toHaveValue('Plano');
  await expect(page.locator('#infoPane')).toBeVisible();
  await expect(page.locator('#noteCalCard')).toBeHidden();
  await page.goto(server.base + '/#' + encodeURIComponent(`${DIARY}/Ideias`));
  await expect(title(page)).toHaveValue('Ideias');
  await expect(page.locator('#noteCalCard')).toBeHidden();
  await page.request.delete(server.base + '/api/docs/' + encodeURIComponent(`${DIARY}/2028-02-22`), h(server));
});

test('comando «Calendário das notas do dia» e botão da lista de documentos: abrem o calendário num diálogo', async ({ page, server }) => {
  await open(page, server);
  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('calendário');
  await expect(page.locator('#quickList [role="option"]').first()).toContainText('Calendário das notas do dia');
  await page.keyboard.press('Enter');
  const cal = dialogCal(page);
  await expect(cal).toBeVisible();
  await expect(page.locator('#panelTitle')).toHaveText('Notas do dia');
  await expect(month(cal)).toHaveText('fevereiro de 2028');
  // abre com o foco em hoje: as setas e o Enter funcionam logo
  await expect(day(cal, '2028-02-15')).toBeFocused();
  await expect.poll(() => noteDays(cal)).toEqual(['2028-02-10', '2028-02-15']);
  await expect.poll(() => taskDays(cal)).toEqual([['2028-02-12', 'overdue'], ['2028-02-15', 'open'], ['2028-02-20', 'open'], ['2028-02-29', 'open']]);
  await page.keyboard.press('ArrowRight');
  await expect(day(cal, '2028-02-16')).toBeFocused();
  await page.keyboard.press('Enter');
  // cria a nota desse dia e fecha o diálogo
  await expect(title(page)).toHaveValue('2028-02-16');
  await expect(page.locator('#panel')).not.toHaveAttribute('open', '');
  await expect.poll(() => saved(page, server, `${DIARY}/2028-02-16`)).toContain('# Dia 2028-02-16\n\nQuarta-feira, 16 de fevereiro de 2028');

  // o botão ao lado de «Nota do dia»: com uma nota do dia aberta, o calendário abre no dia dela
  await expect(page.locator('#calendarBtn')).toHaveAttribute('aria-label', 'Calendário das notas do dia');
  await page.click('#calendarBtn');
  await expect(cal).toBeVisible();
  await expect(day(cal, '2028-02-16')).toBeFocused();
  await expect(cal.locator('.cal-day.selected')).toHaveAttribute('data-date', '2028-02-16');
  await expect(day(cal, '2028-02-16')).toHaveAttribute('data-note', '');
  // Esc fecha sem abrir nada
  await page.keyboard.press('Escape');
  await expect(page.locator('#panel')).not.toHaveAttribute('open', '');
  await expect(title(page)).toHaveValue('2028-02-16');
  // as definições do diário encontram-se por «calendário»
  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('calendario');
  await expect(page.locator('#quickList [role="option"]')).toContainText(['Calendário das notas do dia', 'Definições: Pasta do diário']);
  await page.keyboard.press('Escape');
  await page.request.delete(server.base + '/api/docs/' + encodeURIComponent(`${DIARY}/2028-02-16`), h(server));
});

test('telemóvel: na página de início, na gaveta (com toque longo) e no painel da nota', async ({ browser, server }) => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'pt-PT' });
  const page = await ctx.newPage();
  await open(page, server);
  const noOverflow = () => page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth);

  // página de início: o calendário cabe no ecrã, com as mesmas marcas
  const start = startCal(page);
  await start.scrollIntoViewIfNeeded();
  await expect(month(start)).toHaveText('fevereiro de 2028');
  await expect.poll(() => taskDays(start)).toEqual([['2028-02-12', 'overdue'], ['2028-02-15', 'open'], ['2028-02-20', 'open'], ['2028-02-29', 'open']]);
  expect(await noOverflow()).toBe(true);
  const box = await start.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width);
  // os dias têm tamanho para o dedo
  expect((await day(start, '2028-02-15').boundingBox()).height).toBeGreaterThanOrEqual(40);

  // na gaveta: o botão ao lado de «Nota do dia» abre o calendário
  await page.locator('#openDrawer').tap();
  await expect(page.locator('#calendarBtn')).toBeVisible();
  await page.locator('#calendarBtn').tap();
  const cal = dialogCal(page);
  await expect(cal).toBeVisible();
  await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
  expect(await noOverflow()).toBe(true);

  // toque longo num dia: diz o que ele tem e não o abre
  const d12 = day(cal, '2028-02-12');
  const b = await d12.boundingBox();
  const at = { pointerType: 'touch', pointerId: 7, isPrimary: true, bubbles: true, clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 };
  await d12.dispatchEvent('pointerdown', at);
  await expect(cal.locator('.cal-tip')).toHaveText('sáb, 12 fev · sem nota do dia · 2 tarefas atrasadas');
  await d12.dispatchEvent('pointerup', at);
  await d12.dispatchEvent('click', { bubbles: true });
  await expect(cal).toBeVisible();
  await expect(title(page)).toHaveValue('');
  expect(await diaryDocs(page, server)).not.toContain('2028-02-12');
  // um toque que se arrasta (a rolar a página) não conta como toque longo
  await d12.dispatchEvent('pointerdown', { ...at, pointerId: 8 });
  await d12.dispatchEvent('pointermove', { ...at, pointerId: 8, clientY: at.clientY + 40 });
  await page.waitForTimeout(700);
  await d12.dispatchEvent('pointerup', { ...at, pointerId: 8 });

  // um toque abre a nota desse dia e fecha o diálogo
  await day(cal, '2028-02-10').tap();
  await expect(title(page)).toHaveValue('2028-02-10');
  await expect(page.locator('#panel')).not.toHaveAttribute('open', '');

  // ⋯ → «Sobre a nota»: o painel abre por cima, com o calendário; escolher um dia abre-o e fecha o painel
  await page.locator('#moreBtn').tap();
  await page.locator('#moreMenu [data-action="info"]').tap();
  await expect(page.locator('body')).toHaveClass(/info-open/);
  const side = noteCal(page);
  await expect(side).toBeVisible();
  await expect(side.locator('.cal-day.selected')).toHaveAttribute('data-date', '2028-02-10');
  // (o painel entra a deslizar: espera-se que pare)
  await expect.poll(async () => { const sb = await side.boundingBox(); return sb.x >= 0 && sb.x + sb.width <= page.viewportSize().width; }).toBe(true);
  await day(side, '2028-02-15').tap();
  await expect(title(page)).toHaveValue('2028-02-15');
  await expect(page.locator('body')).not.toHaveClass(/info-open/);
  await expect(page.locator('.cm-content')).toContainText('Hoje');
  await ctx.close();
});

test('fuso: hoje é o dia no relógio de quem vê, e a nota criada é a desse dia', async ({ browser, server }) => {
  // O mesmo instante (29 de fevereiro de 2028, 11:00 UTC) é dia 1 de março nas ilhas Line e ainda dia 29 na Samoa Americana
  const instant = new Date('2028-02-29T11:00:00Z');
  const inZone = async (timezoneId) => {
    const ctx = await browser.newContext({ timezoneId, locale: 'pt-PT', viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await open(page, server, instant);
    return { ctx, page, cal: startCal(page) };
  };

  const west = await inZone('Pacific/Pago_Pago');
  await expect(month(west.cal)).toHaveText('fevereiro de 2028');
  await expect(west.cal.locator('.cal-day.today')).toHaveAttribute('data-date', '2028-02-29');
  // a tarefa de dia 29 é de hoje; as de dias anteriores estão atrasadas
  await expect.poll(() => taskDays(west.cal)).toEqual([['2028-02-12', 'overdue'], ['2028-02-15', 'overdue'], ['2028-02-20', 'overdue'], ['2028-02-29', 'open']]);
  await west.ctx.close();

  const east = await inZone('Pacific/Kiritimati');
  await expect(month(east.cal)).toHaveText('março de 2028');
  await expect(east.cal.locator('.cal-day.today')).toHaveAttribute('data-date', '2028-03-01');
  await expect(east.cal.locator('.cal-day').first()).toHaveAttribute('data-date', '2028-02-28');
  // aqui já é dia 1: a tarefa de dia 29 está atrasada
  await expect(day(east.cal, '2028-02-29')).toHaveAttribute('data-tasks', 'overdue');
  await east.cal.locator('.cal-day.today').click();
  await expect(title(east.page)).toHaveValue('2028-03-01');
  await expect.poll(() => saved(east.page, server, `${DIARY}/2028-03-01`)).toContain('# Dia 2028-03-01\n\nQuarta-feira, 1 de março de 2028');
  await east.page.request.delete(server.base + '/api/docs/' + encodeURIComponent(`${DIARY}/2028-03-01`), h(server));
  await east.ctx.close();
});

test('sem ligação: o calendário faz-se com o que está guardado no dispositivo e cria a nota de um dia', async ({ page, context, server }) => {
  await open(page, server);
  // Com o service worker a controlar a página, as notas ficam guardadas neste dispositivo
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(startCal(page)).toBeVisible();
  const cached = (p) => page.evaluate(async (u) => Boolean(await (await caches.open('markton-api')).match(u)), '/api/docs/' + encodeURIComponent(p));
  for (const p of [`${F}/Plano`, 'Modelos/Nota do dia', `${DIARY}/2028-02-10`]) await expect.poll(() => cached(p), { timeout: 15000 }).toBe(true);

  await context.setOffline(true);
  await page.click('#tasksBtn');
  await expect(page.locator('#tasksPage .tasks-note')).toContainText('Sem ligação');
  await page.click('#homeBtn');
  const cal = startCal(page);
  await expect.poll(() => noteDays(cal)).toEqual(['2028-02-10', '2028-02-15']);
  // a cópia local traz também as tarefas feitas: continuam a não contar
  await expect.poll(() => taskDays(cal)).toEqual([['2028-02-12', 'overdue'], ['2028-02-15', 'open'], ['2028-02-20', 'open'], ['2028-02-29', 'open']]);
  await day(cal, '2028-02-12').hover();
  await expect(cal.locator('.cal-tip')).toHaveText('sáb, 12 fev · sem nota do dia · 2 tarefas atrasadas');

  // um dia sem nota: cria-a neste dispositivo, com o modelo guardado, e segue para o servidor quando houver ligação
  await day(cal, '2028-02-17').click();
  await expect(title(page)).toHaveValue('2028-02-17');
  await expect(page.locator('.editor-pane .cm-content')).toContainText('Dia 2028-02-17');
  await expect(day(noteCal(page), '2028-02-17')).toHaveAttribute('data-note', '');
  await expect(noteCal(page).locator('.cal-day.selected')).toHaveAttribute('data-date', '2028-02-17');
  await context.setOffline(false);
  await expect.poll(() => saved(page, server, `${DIARY}/2028-02-17`).catch(() => ''), { timeout: 20000 }).toContain('# Dia 2028-02-17\n\nQuinta-feira, 17 de fevereiro de 2028');
  await page.request.delete(server.base + '/api/docs/' + encodeURIComponent(`${DIARY}/2028-02-17`), h(server));
});
