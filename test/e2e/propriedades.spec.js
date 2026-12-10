'use strict';
// Propriedades (o bloco "---" do topo das notas) e vistas (blocos ```vista): a tabela na pré-visualização e no painel,
// a edição no texto formatado, a pesquisa chave:valor, as sugestões do editor, as vistas em tabela, lista e tarefas,
// a página pública (sem fugas), a exportação HTML e o telemóvel.
const { devices } = require('@playwright/test');
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

// O servidor é partilhado com outros ficheiros de teste: tudo o que aqui se cria fica nesta pasta
const F = 'PropsE2E';
const h = (server) => ({ headers: { Origin: server.base } });
const url = (server, name) => server.base + '/api/docs/' + encodeURIComponent(`${F}/${name}`);
const put = (request, server, name, content) => request.post(server.base + '/api/docs', { data: { path: `${F}/${name}`, content }, ...h(server) });
const contentOf = async (page, server, name) => (await (await page.request.get(url(server, name), h(server))).json()).content;
const title = (page) => page.locator('#docTitle');

const ALFA = [
  '---',
  'estado: ativo',
  'cliente: Alfa Lda',
  'data: 2026-01-15',
  'valor: 1200',
  'urgente: true',
  'tags: [cliente-e2e, norte-e2e]',
  '# um comentário, que não é um título',
  '---',
  '',
  '# Alfa',
  '',
  'Quatro palavras de texto. #extra-e2e',
  '',
  '- [ ] Ligar ao cliente Alfa',
  '- [x] Enviar a proposta Alfa',
  ''
].join('\n');
const BETA = ['---', 'estado: ativo', 'cliente: Beta SA', 'data: 2026-03-01', 'valor: 300', 'tags: [cliente-e2e]', '---', '', '# Beta', '', '- [ ] Visitar a Beta', ''].join('\n');
const GAMA = ['---', 'estado: fechado', 'cliente: Gama', 'data: 2025-11-20', '---', '', '# Gama', ''].join('\n');
const PAINEL = [
  '# Painel',
  '',
  '```vista',
  `de: pasta "${F}/Clientes"`,
  'onde: estado = ativo e data >= 2026-01-01',
  'ordenar: data desc',
  'colunas: nome, estado, data, valor',
  '```',
  '',
  'Entre as vistas.',
  '',
  '```vista',
  `de: pasta "${F}/Clientes"`,
  'ordenar: nome',
  'colunas: nome, estado',
  'tipo: lista',
  '```',
  ''
].join('\n');

async function seed(request, server) {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
  await request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await request.post(server.base + '/api/pastas', { data: { path: `${F}/Clientes` }, ...h(server) });
  await put(request, server, 'Clientes/Alfa', ALFA);
  await put(request, server, 'Clientes/Beta', BETA);
  await put(request, server, 'Clientes/Gama', GAMA);
  await put(request, server, 'Painel', PAINEL);
}
async function open(page, server, name, mode) {
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/${name}`));
  await expect(title(page)).toHaveValue(name.split('/').pop());
  if (mode) await page.locator(`.seg button[data-mode="${mode}"]`).click();
}
async function openLive(page, server, name) {
  await open(page, server, name, 'read');
  await page.locator('.seg button[data-mode="live"]').click();
  await expect(page.locator('.seg button[data-mode="live"]')).toHaveAttribute('aria-pressed', 'true');
}

test.beforeEach(async ({ request, server }) => { await seed(request, server); });
test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('as propriedades aparecem numa tabela na pré-visualização e no painel, e não contam como texto da nota', async ({ page, server }) => {
  await loginOk(page, server);
  await open(page, server, 'Clientes/Alfa', 'read');

  // uma tabela compacta, e não o texto cru (nem uma linha horizontal e um título, que é o que o Markdown faria)
  const props = page.locator('#preview dl.props');
  await expect(props.locator('dt')).toHaveText(['estado', 'cliente', 'data', 'valor', 'urgente', 'tags']);
  await expect(props.locator('dd')).toHaveText(['ativo', 'Alfa Lda', '15 jan 2026', '1200', 'Sim', '#cliente-e2e #norte-e2e']);
  await expect(page.locator('#preview hr')).toHaveCount(0);
  await expect(page.locator('#preview h1')).toHaveText(['Alfa']);
  await expect(page.locator('#preview h2')).toHaveCount(0);
  await expect(page.locator('#preview')).not.toContainText('estado: ativo');

  // painel «Sobre esta nota»: as propriedades; as etiquetas juntam as de "tags:" às do texto; o índice só tem o título
  await expect(page.locator('#noteProps dt')).toHaveText(['estado', 'cliente', 'data', 'valor', 'urgente', 'tags']);
  await expect(page.locator('#noteProps dd').first()).toHaveText('ativo');
  await expect(page.locator('#noteTags .tag-chip')).toHaveText(['#cliente-e2e', '#norte-e2e', '#extra-e2e']);
  await expect(page.locator('#outline button')).toHaveText(['Alfa']);
  // as palavras são só as do texto (título, frase e duas tarefas), sem as propriedades
  const words = page.locator('#noteDetails dd').nth(2);
  await expect(words).toHaveText('15');

  // uma etiqueta das propriedades filtra a lista, como as outras
  await props.locator('a.tag', { hasText: '#norte-e2e' }).click();
  await expect(page.locator('#search')).toHaveValue('#norte-e2e');
  await expect(page.locator(`#docList .doc-row[data-path="${F}/Clientes/Alfa"]`)).toHaveCount(1);
  await expect(page.locator(`#docList .doc-row[data-path="${F}/Clientes/Beta"]`)).toHaveCount(0);

  // uma nota sem propriedades não tem tabela nem cartão
  await page.fill('#search', '');
  await open(page, server, 'Painel', 'read');
  await expect(page.locator('#preview dl.props')).toHaveCount(0);
  await expect(page.locator('#notePropsCard')).toBeHidden();
});

test('texto formatado: os valores editam-se no sítio e só muda a linha dessa propriedade', async ({ page, server }) => {
  await loginOk(page, server);
  await openLive(page, server, 'Clientes/Alfa');
  const box = page.locator('.cm-lp-props');
  const field = (key) => box.locator('.prop', { has: page.locator('.prop-key', { hasText: new RegExp(`^${key}$`) }) }).locator('.prop-value');
  await expect(box.locator('.prop-key')).toHaveText(['estado', 'cliente', 'data', 'valor', 'urgente', 'tags']);
  await expect(field('estado')).toHaveValue('ativo');
  await expect(field('data')).toHaveValue('2026-01-15');
  await expect(field('urgente')).toBeChecked();
  await expect(field('tags')).toHaveValue('cliente-e2e, norte-e2e');
  // o texto cru não está à vista
  await expect(page.locator('.cm-content')).not.toContainText('estado: ativo');

  // mudar um texto: só essa linha muda (o comentário e o resto ficam como estavam)
  await field('estado').fill('em pausa');
  await field('estado').press('Enter');
  await expect.poll(() => contentOf(page, server, 'Clientes/Alfa')).toBe(ALFA.replace('estado: ativo', 'estado: em pausa'));
  // uma caixa, uma data e uma lista
  await field('urgente').uncheck();
  await field('data').fill('2026-02-20');
  await field('tags').fill('cliente-e2e, sul-e2e, com: dois pontos');
  await field('tags').press('Enter');
  const want = ALFA.replace('estado: ativo', 'estado: em pausa').replace('urgente: true', 'urgente: false')
    .replace('data: 2026-01-15', 'data: 2026-02-20').replace('tags: [cliente-e2e, norte-e2e]', 'tags: [cliente-e2e, sul-e2e, "com: dois pontos"]');
  await expect.poll(() => contentOf(page, server, 'Clientes/Alfa')).toBe(want);
  // a tabela continua no sítio e o painel acompanha
  await expect(field('estado')).toHaveValue('em pausa');
  await expect(page.locator('#noteProps dd').first()).toHaveText('em pausa');

  // juntar uma propriedade (o nome tem de ser válido e novo) e tirar outra
  await box.locator('.prop-add').click();
  await box.locator('.prop-new-key').fill('estado');
  await box.locator('.prop-new-value').fill('x');
  await box.locator('.prop-new-ok').click();
  await expect(box.locator('.prop-new-msg')).toContainText('já tem essa propriedade');
  await box.locator('.prop-new-key').fill('responsável');
  await box.locator('.prop-new-value').fill('Rita');
  await box.locator('.prop-new-value').press('Enter');
  await expect(box.locator('.prop-key')).toHaveText(['estado', 'cliente', 'data', 'valor', 'urgente', 'tags', 'responsável']);
  await box.locator('.prop', { has: page.locator('.prop-key', { hasText: /^valor$/ }) }).locator('.prop-del').click();
  await expect(box.locator('.prop-key')).toHaveText(['estado', 'cliente', 'data', 'urgente', 'tags', 'responsável']);
  await expect.poll(() => contentOf(page, server, 'Clientes/Alfa'))
    .toBe(want.replace('valor: 1200\n', '').replace('# um comentário, que não é um título\n', '# um comentário, que não é um título\nresponsável: Rita\n'));

  // «Editar em texto» mostra as linhas tal como estão escritas; ao sair delas volta a tabela
  await box.locator('.prop-raw').click();
  await expect(page.locator('.cm-lp-props')).toHaveCount(0);
  await expect(page.locator('.cm-line.cm-fm').nth(1)).toHaveText('estado: em pausa');
  await page.locator('.cm-line', { hasText: 'Quatro palavras' }).click();
  await expect(page.locator('.cm-lp-props')).toHaveCount(1);
});

test('a pesquisa aceita chave:valor', async ({ page, server }) => {
  await loginOk(page, server);
  await open(page, server, 'Painel');
  const rows = (name) => page.locator(`#docList .doc-row[data-path="${F}/Clientes/${name}"]`);
  await page.fill('#search', 'estado:ativo');
  await expect(page.locator('#docList .list-section').first()).toHaveText('Com estado: ativo');
  await expect(rows('Alfa')).toHaveCount(1);
  await expect(rows('Beta')).toHaveCount(1);
  await expect(rows('Gama')).toHaveCount(0);
  // sem distinguir maiúsculas; as datas pelo início; os números iguais; com etiquetas e texto à mistura
  await page.fill('#search', 'Estado:FECHADO');
  await expect(rows('Gama')).toHaveCount(1);
  await expect(rows('Alfa')).toHaveCount(0);
  await page.fill('#search', 'data:2026-03');
  await expect(rows('Beta')).toHaveCount(1);
  await expect(rows('Alfa')).toHaveCount(0);
  await page.fill('#search', 'valor:1200 #cliente-e2e');
  await expect(rows('Alfa')).toHaveCount(1);
  await expect(rows('Beta')).toHaveCount(0);
  await page.fill('#search', 'cliente:"beta sa"');
  await expect(rows('Beta')).toHaveCount(1);
  await expect(rows('Alfa')).toHaveCount(0);
  await page.fill('#search', 'estado:ativo beta');
  await expect(rows('Beta').first()).toBeVisible();
  await expect(rows('Alfa')).toHaveCount(0);
  // só a chave: as notas que a têm preenchida
  await page.fill('#search', 'urgente:');
  await expect(rows('Alfa')).toHaveCount(1);
  await expect(rows('Beta')).toHaveCount(0);
  // uma chave que nenhuma nota tem continua a ser texto (ex.: uma hora)
  await page.fill('#search', '12:30');
  await expect(page.locator('#docList .list-section').first()).toHaveText('Títulos');
});

test('o editor sugere as chaves e os valores que já existem', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Nova', '---\ncliente: Delta\n---\n\n# Nova\n');
  await open(page, server, 'Nova', 'write');
  const tip = page.locator('.cm-tooltip-autocomplete');
  // numa linha nova das propriedades: as chaves que as outras notas usam (menos as que esta já tem)
  await page.locator('.cm-line', { hasText: 'cliente: Delta' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('es');
  await expect(tip).toContainText('estado');
  await expect(tip).not.toContainText('cliente');
  await tip.locator('li', { hasText: 'estado' }).click();
  // a seguir à chave, os valores que ela já tem
  await expect(tip).toContainText('ativo');
  await expect(tip).toContainText('fechado');
  await page.keyboard.type('fe');
  await expect(tip).not.toContainText('ativo');
  await tip.locator('li', { hasText: 'fechado' }).click();
  await expect(page.locator('.cm-line', { hasText: 'estado: fechado' })).toHaveCount(1);
  // as linhas das propriedades não ficam com ar de título
  await expect(page.locator('.cm-line.cm-fm')).toHaveCount(4);
  // fora das propriedades não há sugestões destas
  await page.locator('.cm-line', { hasText: '# Nova' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('es');
  await expect(tip).toHaveCount(0);
  await expect.poll(() => contentOf(page, server, 'Nova')).toBe('---\ncliente: Delta\nestado: fechado\n---\n\n# Nova\nes\n');
});

test('vista: tabela e lista com ligações, que se atualizam quando as notas mudam; consulta inválida mostra o erro', async ({ page, server }) => {
  await loginOk(page, server);
  await open(page, server, 'Painel', 'read');
  const table = page.locator('#preview .vista-tabela');
  await expect(table.locator('th')).toHaveText(['Nome', 'Estado', 'Data', 'Valor']);
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table.locator('tbody tr').nth(0).locator('td')).toHaveText(['Beta', 'ativo', '1 mar 2026', '300']);
  await expect(table.locator('tbody tr').nth(1).locator('td')).toHaveText(['Alfa', 'ativo', '15 jan 2026', '1200']);
  await expect(table.locator('.vista-count')).toHaveText('2 notas');
  const list = page.locator('#preview .vista-lista');
  await expect(list.locator('li')).toHaveText(['Alfa · ativo', 'Beta · ativo', 'Gama · fechado']);
  // o texto da consulta não aparece
  await expect(page.locator('#preview')).not.toContainText('ordenar:');

  // outra nota muda (noutro dispositivo, ou por um agente): a vista acompanha sem recarregar
  const gama = await (await page.request.get(url(server, 'Clientes/Gama'), h(server))).json();
  await page.request.put(url(server, 'Clientes/Gama'), { data: { content: GAMA.replace('estado: fechado', 'estado: ativo').replace('2025-11-20', '2026-06-01'), baseUpdated: gama.updated }, ...h(server) });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(table.locator('tbody tr')).toHaveCount(3, { timeout: 30000 });
  await expect(table.locator('tbody tr').first().locator('td')).toHaveText(['Gama', 'ativo', '1 jun 2026', '—']);
  await expect(list.locator('li')).toHaveText(['Alfa · ativo', 'Beta · ativo', 'Gama · ativo']);

  // a ligação abre a nota
  await table.locator('a.wikilink', { hasText: 'Beta' }).click();
  await expect(title(page)).toHaveValue('Beta');

  // uma consulta inválida mostra o erro (com a linha) no lugar do bloco; corrigida, mostra o resultado
  await put(page.request, server, 'Errada', '```vista\nde: pasta "' + F + '"\nonde: estado =\n```\n');
  await open(page, server, 'Errada', 'split');
  const err = page.locator('#preview .vista-error');
  await expect(err.locator('.vista-error-msg')).toContainText('Vista inválida (linha 2)');
  await expect(err.locator('pre')).toContainText('onde: estado =');
  await page.locator('.cm-line', { hasText: 'onde: estado =' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' ativo');
  await expect(page.locator('#preview .vista-error')).toHaveCount(0);
  await expect(page.locator('#preview .vista-tabela tbody tr')).toHaveCount(3);
});

test('vista no texto formatado: desenhada no lugar do bloco e atualizada ao mudar uma propriedade da própria nota', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Clientes/Delta', '---\nestado: fechado\ndata: 2026-04-04\n---\n\n# Delta\n\n```vista\nde: pasta "' + F + '/Clientes"\nonde: estado = ativo\ncolunas: nome, estado\n```\n');
  await openLive(page, server, 'Clientes/Delta');
  const rows = page.locator('.cm-lp-block .vista-tabela tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.locator('td:first-child')).toHaveText(['Alfa', 'Beta']);
  // mudar o estado desta nota na tabela de propriedades: passa a constar da vista
  const estado = page.locator('.cm-lp-props .prop-value').first();
  await estado.fill('ativo');
  await estado.press('Enter');
  await expect(rows.locator('td:first-child')).toHaveText(['Alfa', 'Beta', 'Delta']);
  // clicar no bloco (fora das ligações) mostra a consulta
  await page.locator('.cm-lp-block .vista-count').click();
  await expect(page.locator('.cm-content')).toContainText('onde: estado = ativo');
});

test('vista de tarefas: as tarefas das notas escolhidas, e marcar como feita altera a nota', async ({ page, server }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Por fazer', [
    '# Por fazer', '', '- [ ] Tarefa desta nota', '', '```vista', 'tipo: tarefas', `de: pasta "${F}"`, 'onde: estado = ativo ou nome = "Por fazer"', '```', ''
  ].join('\n'));
  await open(page, server, 'Por fazer', 'read');
  const tasks = page.locator('#preview .vista-tarefas .vista-task');
  // só as que estão por fazer, das notas com estado ativo (as propriedades da nota contam) e desta nota
  await expect(tasks.locator('.task-text')).toHaveText(['Ligar ao cliente Alfa', 'Visitar a Beta', 'Tarefa desta nota']);
  await expect(tasks.first().locator('.task-note')).toHaveText('Alfa');

  // marcar uma de outra nota: muda essa nota no servidor e sai da vista (só as abertas)
  await tasks.filter({ hasText: 'Visitar a Beta' }).locator('.task-box').check();
  await expect.poll(() => contentOf(page, server, 'Clientes/Beta')).toContain('- [x] Visitar a Beta');
  await expect(tasks.locator('.task-text')).toHaveText(['Ligar ao cliente Alfa', 'Tarefa desta nota']);
  // marcar a desta nota: muda o texto no editor e grava-se
  await tasks.filter({ hasText: 'Tarefa desta nota' }).locator('.task-box').check();
  await expect.poll(() => contentOf(page, server, 'Por fazer')).toContain('- [x] Tarefa desta nota');
  await expect(tasks.locator('.task-text')).toHaveText(['Ligar ao cliente Alfa']);
  // clicar no texto abre a nota nessa linha
  await tasks.first().locator('.task-main').click();
  await expect(title(page)).toHaveValue('Alfa');
});

test('página pública: sem propriedades e a vista sem a consulta; a exportação HTML leva a tabela parada', async ({ page, server, browser }) => {
  await loginOk(page, server);
  await put(page.request, server, 'Pública', '---\nestado: secreto-e2e\ncliente: Confidencial Lda\n---\n\n# Pública\n\nTexto à vista.\n\n```vista\nde: pasta "' + F + '/Clientes"\ncolunas: nome, estado\n```\n');
  const share = await (await page.request.post(url(server, 'Pública') + '/partilhas', { data: { dias: 1 }, ...h(server) })).json();
  const ctx = await browser.newContext();
  const anon = await ctx.newPage();
  const seen = [];
  anon.on('response', async (r) => { if (r.url().includes('/api/')) seen.push(await r.text().catch(() => '')); });
  await anon.goto(`${server.base}/p/${share.id}`);
  await expect(anon.locator('#pubDoc h1')).toHaveText('Pública');
  await expect(anon.locator('#pubDoc')).toContainText('Texto à vista.');
  // nem na página nem no que o servidor envia
  await expect(anon.locator('#pubDoc dl.props')).toHaveCount(0);
  await expect(anon.locator('body')).not.toContainText('secreto-e2e');
  await expect(anon.locator('body')).not.toContainText('Confidencial');
  expect(seen.join('\n')).not.toContain('secreto-e2e');
  expect(seen.join('\n')).not.toContain('Confidencial');
  // a vista não corre nem mostra a consulta (que diz que pastas há): fica só um aviso
  await expect(anon.locator('#pubDoc .vista')).toHaveCount(0);
  await expect(anon.locator('#pubDoc pre code')).toContainText('vista: o resultado não aparece na página pública');
  await expect(anon.locator('body')).not.toContainText('colunas: nome, estado');
  expect(seen.join('\n')).not.toContain('Clientes');
  await expect(anon.locator('#pubDoc')).not.toContainText('Alfa');
  await expect(anon.locator('#pubDoc')).not.toContainText('Beta');
  await ctx.close();

  // exportar em HTML: as propriedades e a vista vão desenhadas, sem ligações para a app
  await open(page, server, 'Pública', 'read');
  await expect(page.locator('#preview .vista-tabela tbody tr')).toHaveCount(3);
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+Shift+p');
  await page.locator('#quickInput').fill('>Exportar HTML');
  await page.keyboard.press('Enter');
  const file = await (await download).path();
  const html = require('fs').readFileSync(file, 'utf8');
  expect(html).toContain('<dl class="props"');
  expect(html).toMatch(/<table>[\s\S]*<th>Nome<\/th>[\s\S]*Alfa[\s\S]*Beta[\s\S]*Gama[\s\S]*<\/table>/);
  expect(html).not.toContain('<a class="wikilink"');
  expect(html).not.toContain('de: pasta');
});

test('telemóvel: as propriedades e as vistas cabem no ecrã', async ({ browser, server }) => {
  const { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = devices['Pixel 7'];
  const ctx = await browser.newContext({ viewport, deviceScaleFactor, isMobile, hasTouch, userAgent });
  const page = await ctx.newPage();
  await loginOk(page, server);
  const fits = async (loc) => {
    await expect(loc).toBeVisible();
    // (a pré-visualização pode ser desenhada de novo a meio: mede-se até dar)
    await expect.poll(async () => { const b = await loc.boundingBox(); return Boolean(b && b.x >= 0 && b.x + b.width <= viewport.width + 1); }).toBe(true);
  };
  const noSideScroll = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await open(page, server, 'Clientes/Alfa', 'read');
  await expect(page.locator('#preview dl.props dt')).toHaveCount(6);
  await fits(page.locator('#preview dl.props'));
  await noSideScroll();
  // no texto formatado (o modo Formatado do seletor): os campos editam-se com o dedo
  await page.locator('.seg button[data-mode="live"]').tap();
  await expect(page.locator('body')).toHaveClass(/\blive\b/);
  const box = page.locator('.cm-lp-props');
  await expect(box.locator('.prop-key')).toHaveCount(6);
  await fits(box.locator('.props-box'));
  const estado = box.locator('.prop-value').first();
  await estado.tap();
  await estado.fill('fechado');
  await estado.press('Enter');
  await expect.poll(() => contentOf(page, server, 'Clientes/Alfa')).toBe(ALFA.replace('estado: ativo', 'estado: fechado'));
  await noSideScroll();

  // a vista: a tabela desliza dentro do bloco, a página não
  await page.locator('.seg button[data-mode="read"]').tap();
  await expect(page.locator('body')).not.toHaveClass(/\blive\b/);
  await open(page, server, 'Painel', 'read');
  await expect(page.locator('#preview .vista-tabela tbody tr')).toHaveCount(1);
  await fits(page.locator('#preview .vista-tabela'));
  await fits(page.locator('#preview .vista-lista'));
  await noSideScroll();
  await ctx.close();
});
