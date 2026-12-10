'use strict';
// Espaços isolados (como os cofres do Obsidian): cada espaço é uma pasta de topo, e o principal («Pessoal») é a raiz
// sem as pastas dos outros. Há sempre um espaço ativo, e a lista, a pesquisa, o abrir rápido, as etiquetas, a página
// de início, as tarefas, as vistas, o calendário, os modelos, a nota do dia, o lixo e as ligações [[…]] ficam nele.
// O seletor no topo da barra lateral troca de espaço; o gestor de espaços cria, edita, apaga, une e ordena.
// Servidor próprio: os espaços são configuração do servidor e mudavam o que os outros ficheiros veem.
const { devices } = require('@playwright/test');
const { ownServerTest, expect, loginOk, openSettings, USER, PASS } = require('./fixtures');
const test = ownServerTest();
const C = require('../../public/js/cifra.js');

test.describe.configure({ mode: 'serial' });

const h = (server) => ({ headers: { Origin: server.base } });
const pad2 = (n) => String(n).padStart(2, '0');
const TODAY = (() => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; })();
const enc = encodeURIComponent;
const FRASE = 'correta bateria cavalo agrafo';

const NOTES = {
  'Trabalho/Plano': `---\nestado: ativo\n---\n# Plano\n\n#trabalho orçamento da empresa\n\n- [ ] rever o plano @${TODAY}\n\nVer [[Notas]] e [[Casa]].\n`,
  'Trabalho/Notas': '# Notas de trabalho\n\nApontamentos da empresa.\n',
  'Trabalho/Projetos/Site': '---\nestado: parado\n---\n#trabalho #site\n\nO site novo.\n',
  'Trabalho/Vistas': '# Vistas\n\n```vista\ntipo: lista\nonde: estado = ativo\n```\n',
  Casa: `---\nestado: ativo\n---\n#casa orçamento da casa\n\n- [ ] pintar a sala @${TODAY}\n`,
  Notas: '# Notas de casa\n\nApontamentos pessoais.\n',
  'Clientes/Alfa': '---\nestado: ativo\n---\n#cliente\n\n- [ ] ligar ao cliente\n'
};

const spaceBtn = (page) => page.locator('#spaceBtn');
const spaceName = (page) => page.locator('#spaceName');
const rows = (page) => page.locator('#docList .row[data-kind]:not([data-kind="root"])').evaluateAll((list) => list.map((r) => r.dataset.path));
const row = (page, p) => page.locator(`#docList .row[data-path="${p}"]`);
const title = (page) => page.locator('#docTitle');
const tabs = (page) => page.locator('.doctab').evaluateAll((list) => list.map((t) => t.dataset.path));
const toast = (page) => page.locator('#toast');
const panel = (page) => page.locator('#panel[open]');
const create = (page, server, path, content) => page.request.post(server.base + '/api/docs', { data: { path, content }, ...h(server) });
const list = async (page, server) => (await (await page.request.get(server.base + '/api/docs', h(server))).json());
const docPaths = async (page, server) => (await list(page, server)).docs.map((d) => d.path).sort();
const serverDoc = async (page, server, p) => (await page.request.get(server.base + '/api/docs/' + enc(p), h(server))).json();
const hash = (page) => page.evaluate(() => location.hash);
const menuItem = (page, text) => page.locator('.popover button', { hasText: text });
const folderMenu = async (page, f) => {
  await page.hover(`.folder-row[data-path="${f}"]`);
  await page.click(`.row-wrap.folder:has(> [data-path="${f}"]) .row-act:not(.danger)`);
};
const docMenu = async (page, p) => {
  await page.hover(`#docList .row[data-path="${p}"]`);
  await page.locator(`#docList .row-wrap:has(> [data-path="${p}"]) .row-act:not(.danger)`).first().click();
};
async function expand(page, f) {
  const r = row(page, f);
  if ((await r.getAttribute('aria-expanded')) !== 'true') await r.click();
  await expect(r).toHaveAttribute('aria-expanded', 'true');
}
// Escolhe um espaço no seletor
async function pick(page, name) {
  await spaceBtn(page).click();
  await page.locator('.popover [role="menuitemradio"]', { hasText: new RegExp(`^${name}$`) }).click();
  await expect(spaceName(page)).toHaveText(name);
}
// O gestor de espaços (seletor → «Gerir espaços…»)
async function manager(page) {
  await spaceBtn(page).click();
  await menuItem(page, 'Gerir espaços…').click();
  await expect(panel(page).locator('#panelTitle')).toHaveText('Espaços');
  await expect(panel(page).locator('.space-item').first()).toBeVisible();
}
const item = (page, name) => panel(page).locator('.space-item', { has: page.locator('strong', { hasText: new RegExp(`^${name}$`) }) });
async function itemMenu(page, name, action) {
  await item(page, name).locator('[aria-label^="Ações de"]').click();
  await menuItem(page, action).click();
}
async function createEncrypted(page, server, p, content) {
  expect((await create(page, server, p, '# por cifrar\n')).status()).toBe(201);
  const d = await serverDoc(page, server, p);
  const { file } = await C.encrypt(content, FRASE, { path: p });
  const r = await page.request.put(server.base + '/api/docs/' + enc(p), { data: { content: file, baseUpdated: d.updated, cifra: 'cifrar' }, ...h(server) });
  expect(r.status()).toBe(200);
}
const decifrado = async (page, server, p) => (await C.decrypt((await serverDoc(page, server, p)).content, FRASE, { path: p })).text;
const passphrase = async (page) => {
  await expect(page.locator('#cifraDialog')).toBeVisible();
  await page.fill('#cifra-frase', FRASE);
  await page.click('#cifraOk');
  await expect(page.locator('#cifraDialog')).toBeHidden();
};

test.beforeAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/docs/' + enc('Bem-vindo'), h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
  for (const [path, content] of Object.entries(NOTES)) {
    const r = await request.post(server.base + '/api/docs', { data: { path, content }, ...h(server) });
    expect(r.status(), path).toBe(201);
  }
  for (const f of ['Trabalho', 'Clientes']) expect((await request.post(server.base + `/api/pastas/${f}/espaco`, { data: { on: true }, ...h(server) })).status()).toBe(200);
});

test('seletor: sempre à vista, no espaço principal «Pessoal»; o menu lista os espaços e «Gerir espaços…»', async ({ page, server }) => {
  await loginOk(page, server);
  await expect(page.locator('#spaceBar')).toBeVisible();
  await expect(spaceName(page)).toHaveText('Pessoal');
  // o principal é a raiz sem as pastas dos outros espaços
  await expect.poll(() => rows(page)).toEqual(['Casa', 'Notas']);
  await expect.poll(() => hash(page)).toBe('');
  await spaceBtn(page).click();
  await expect(page.locator('.popover [role="menuitemradio"]')).toHaveText(['Pessoal', 'Trabalho', 'Clientes']);
  await expect(page.locator('.popover [role="menuitemradio"][aria-checked="true"]')).toHaveText('Pessoal');
  await expect(menuItem(page, 'Gerir espaços…')).toBeVisible();
  await expect(menuItem(page, 'Tudo')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Alt+S: escolher pelo nome
  await page.keyboard.press('Alt+s');
  await expect(page.locator('#quickInput')).toHaveAttribute('placeholder', 'Mudar de espaço');
  await expect(page.locator('#quickList [role="option"] .q-name')).toHaveText(['Pessoal', 'Trabalho', 'Clientes']);
  await page.fill('#quickInput', 'trab');
  await page.keyboard.press('Enter');
  await expect(spaceName(page)).toHaveText('Trabalho');
  // nos comandos
  await page.keyboard.press('Control+Shift+p');
  await page.fill('#quickInput', '>espaço: pessoal');
  await expect(page.locator('#quickList [role="option"] .q-name').first()).toHaveText('Espaço: Pessoal');
  await page.keyboard.press('Enter');
  await expect(spaceName(page)).toHaveText('Pessoal');
});

// O menu de espaços aberto logo a seguir a carregar a página, antes de a lista chegar, ficava só com «Gerir espaços…»
// (os espaços vêm com a lista, e o menu não voltava a ser desenhado). Aqui a lista fica retida até o menu estar aberto.
// Sem service worker: a lista fica retida com page.route, que não vê os pedidos que passam por ele (o Playwright
// avisa disto). Se o service worker acabar de instalar antes do page.reload, toma conta da página e a lista vai
// direta ao servidor: o teste ficava à espera de um pedido que a rota nunca via.
test.describe('lista retida com o seletor aberto', () => {
  test.use({ serviceWorkers: 'block' });
  test('seletor aberto antes de a lista chegar: os espaços aparecem quando ela chega', async ({ page, server }) => {
    await loginOk(page, server);
    let release;
    const held = new Promise((r) => { release = r; });
    let asked;
    const listAsked = new Promise((r) => { asked = r; });
    await page.route((u) => u.pathname === '/api/docs', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      asked();
      await held;
      await route.fallback();
    });
    await page.reload();
    await listAsked;
    await spaceBtn(page).click();
    await expect(menuItem(page, 'Gerir espaços…')).toBeVisible();
    await expect(page.locator('.popover [role="menuitemradio"]')).toHaveCount(0); // (ainda sem a lista)
    release();
    await expect(page.locator('.popover [role="menuitemradio"]')).toHaveText(['Pessoal', 'Trabalho', 'Clientes']);
    await expect(page.locator('.popover [role="menuitemradio"][aria-checked="true"]')).toHaveText('Pessoal');
    await menuItem(page, 'Trabalho').click();
    await expect(spaceName(page)).toHaveText('Trabalho');
  });
});

test('isolamento: a lista, a pesquisa, o abrir rápido, as etiquetas, as tarefas, as vistas e substituir ficam no espaço', async ({ page, server }) => {
  await loginOk(page, server);
  await pick(page, 'Trabalho');
  await expect.poll(() => rows(page)).toEqual(['Trabalho/Projetos', 'Trabalho/Notas', 'Trabalho/Plano', 'Trabalho/Vistas']);
  await expect.poll(() => hash(page)).toBe('#/e/Trabalho/');
  // página de início e etiquetas
  await expect(page.locator('.start-today .task-text')).toHaveText(['rever o plano']);
  await page.click('#tabTags');
  await expect(page.locator('#tagList .tag-name')).toHaveText(['#site', '#trabalho']);
  await page.click('#tabDocs');
  // pesquisa: «orçamento» está nas duas, mas só a do espaço aparece
  await page.fill('#search', 'orçamento');
  await expect(page.locator('#docList .row[data-kind="doc"]')).toHaveCount(1);
  await expect(row(page, 'Trabalho/Plano')).toBeVisible();
  await page.fill('#search', '#casa');
  await expect(page.locator('#docList .doc-empty')).toHaveText('Nenhum documento tem esta etiqueta.');
  await page.fill('#search', '');
  // abrir rápido: «Casa» é do principal, aqui só se pode criar
  await page.keyboard.press('Control+p');
  await page.fill('#quickInput', 'Casa');
  await expect(page.locator('#quickList [role="option"]')).toHaveCount(1);
  await expect(page.locator('#quickList [role="option"]')).toContainText('Criar "Casa"');
  await page.keyboard.press('Escape');
  // substituir em todas as notas
  await page.keyboard.press('Control+Shift+H');
  await expect(panel(page).locator('.rep-input').first()).toHaveAttribute('placeholder', 'Procurar nas notas de Trabalho');
  await panel(page).locator('.rep-input').first().fill('orçamento');
  await expect(panel(page).locator('.rep-doc .doc-name')).toHaveText(['Plano']);
  await page.keyboard.press('Escape');
  // tarefas
  await page.click('#tasksBtn');
  await expect(page.locator('#tasksPage .task-text')).toHaveText(['rever o plano']);
  await expect.poll(() => hash(page)).toBe('#/e/Trabalho//tarefas');
  // trocar na página Tarefas: fica-se nela, com as do outro espaço
  await pick(page, 'Pessoal');
  await expect(page.locator('#tasksPage .task-text')).toHaveText(['pintar a sala']);
  await expect.poll(() => hash(page)).toBe('#/tarefas');
  // vistas: só as notas do espaço (Casa e Alfa também têm «estado: ativo»)
  await pick(page, 'Trabalho');
  await page.click('#homeBtn');
  await row(page, 'Trabalho/Vistas').dblclick();
  await expect(page.locator('#preview .vista-lista .wikilink')).toHaveText(['Plano']);
  // de volta ao principal: as etiquetas e a pesquisa dele
  await pick(page, 'Pessoal');
  await page.click('#tabTags');
  await expect(page.locator('#tagList .tag-name')).toHaveText(['#casa']);
  await page.click('#tabDocs');
  await page.fill('#search', 'orçamento');
  await expect(page.locator('#docList .row[data-kind="doc"]')).toHaveCount(1);
  await expect(row(page, 'Casa')).toBeVisible();
  await page.fill('#search', '');
});

test('ligações: [[Nome]] só dentro do espaço; uma nota de outro espaço fica partida, com «Existe no espaço X», e o clique leva lá', async ({ page, server }) => {
  await loginOk(page, server);
  await pick(page, 'Trabalho');
  await row(page, 'Trabalho/Plano').dblclick();
  // [[Notas]] é a do espaço (há outra «Notas» no principal)
  const notas = page.locator('#preview a.wikilink', { hasText: 'Notas' });
  await expect(notas).not.toHaveClass(/missing/);
  // [[Casa]] só existe no principal
  const casa = page.locator('#preview a.wikilink', { hasText: 'Casa' });
  await expect(casa).toHaveClass(/missing/);
  await expect(casa).toHaveAttribute('title', 'Existe no espaço «Pessoal»: clica para ir para lá');
  await notas.click();
  await expect(title(page)).toHaveValue('Notas');
  await expect(page.locator('#preview')).toContainText('Apontamentos da empresa.');
  await expect.poll(() => hash(page)).toBe('#/e/Trabalho/' + enc('Trabalho/Notas'));
  await page.goBack();
  await expect(title(page)).toHaveValue('Plano');
  await casa.click();
  await expect(title(page)).toHaveValue('Casa');
  await expect(spaceName(page)).toHaveText('Pessoal');
  await expect(toast(page)).toContainText('Estás no espaço «Pessoal»');
  await expect.poll(() => hash(page)).toBe('#Casa');
  // as referências também ficam no espaço: «Notas» do principal não é referida pelo Plano
  await page.goto(server.base + '/#Notas');
  await expect(title(page)).toHaveValue('Notas');
  await expect(page.locator('#backlinks')).toBeHidden();
});

test('nota do dia, modelos e calendário: cada espaço tem as suas pastas Diário e Modelos', async ({ page, server }) => {
  await loginOk(page, server);
  for (const [p, c] of [['Modelos/Nota do dia', '# Pessoal {{data}}\n\n{{cursor}}\n'], ['Trabalho/Modelos/Nota do dia', '# Trabalho {{data}}\n\n{{cursor}}\n'], ['Trabalho/Modelos/Ata', '# Ata\n']]) {
    expect((await create(page, server, p, c)).status()).toBe(201);
  }
  await page.reload();
  await page.locator('#startPage:not([hidden]) .start-head').waitFor();
  await pick(page, 'Trabalho');
  await page.keyboard.press('Alt+h');
  await expect(title(page)).toHaveValue(TODAY);
  await expect.poll(() => docPaths(page, server)).toContain(`Trabalho/Diário/${TODAY}`);
  await expect(page.locator('#preview h1')).toHaveText('Trabalho ' + TODAY);
  await page.keyboard.press('Control+Shift+p');
  await page.fill('#quickInput', '>a partir de modelo');
  await page.keyboard.press('Enter');
  await expect(page.locator('#quickList [role="option"] .q-name')).toHaveText(['Ata', 'Nota do dia']);
  await page.keyboard.press('Escape');
  await page.click('#homeBtn');
  await expect(page.locator(`.start-cal .cal-day[data-date="${TODAY}"]`)).toHaveAttribute('data-note', /.*/);

  // no principal, o calendário não mostra a nota do dia de Trabalho
  await pick(page, 'Pessoal');
  await expect(page.locator(`.start-cal .cal-day[data-date="${TODAY}"]`)).not.toHaveAttribute('data-note', /.*/);
  await page.keyboard.press('Alt+h');
  await expect(title(page)).toHaveValue(TODAY);
  await expect.poll(() => docPaths(page, server)).toContain(`Diário/${TODAY}`);
  await expect(page.locator('#preview h1')).toHaveText('Pessoal ' + TODAY);
  await page.keyboard.press('Control+Shift+p');
  await page.fill('#quickInput', '>a partir de modelo');
  await page.keyboard.press('Enter');
  await expect(page.locator('#quickList [role="option"] .q-name')).toHaveText(['Nota do dia']);
  await page.keyboard.press('Escape');
  // Definições → Modelos e diário: as pastas do espaço ativo
  await pick(page, 'Trabalho');
  await openSettings(page, 'modelos');
  await expect(page.locator('#settingsPage')).toContainText('do espaço «Trabalho»');
});

test('gestor: criar (com nota de boas-vindas), editar (o nome muda a pasta), ordenar e apagar (escrevendo o nome)', async ({ page, server }) => {
  await loginOk(page, server);
  await manager(page);
  await expect(panel(page).locator('.space-item strong')).toHaveText(['Pessoal', 'Trabalho', 'Clientes']);
  await expect(item(page, 'Clientes').locator('.doc-meta')).toContainText('1 nota');
  // criar
  await panel(page).locator('button', { hasText: 'Novo espaço' }).click();
  await page.fill('#sp-nome', 'Obras');
  await panel(page).locator('.sp-color[data-cor="azul"]').click();
  await panel(page).locator('button[type="submit"]').click();
  await expect(spaceName(page)).toHaveText('Obras');
  await expect(title(page)).toHaveValue('Bem-vindo');
  await expect(page.locator('#spaceMark')).toHaveAttribute('data-cor', 'azul');
  expect(await docPaths(page, server)).toContain('Obras/Bem-vindo');
  await expect.poll(() => hash(page)).toBe('#/e/Obras/' + enc('Obras/Bem-vindo'));
  // o nome da pasta do diário do principal não serve (as notas do dia dele iam parar ao espaço novo)
  await manager(page);
  await panel(page).locator('button', { hasText: 'Novo espaço' }).click();
  await page.fill('#sp-nome', 'Diário');
  await panel(page).locator('button[type="submit"]').click();
  await expect(panel(page).locator('.sp-error')).toContainText('«Diário» é a pasta do diário ou dos modelos do espaço principal');
  await panel(page).locator('button', { hasText: 'Voltar' }).click();

  // editar: o nome (muda a pasta; o separador aberto acompanha) e o ícone
  await itemMenu(page, 'Obras', 'Editar…');
  await page.fill('#sp-nome', 'Casa nova');
  await page.fill('#sp-icone', '🏗');
  await panel(page).locator('button[type="submit"]').click();
  await expect(item(page, 'Casa nova')).toBeVisible();
  await expect(spaceName(page)).toHaveText('Casa nova');
  await expect(page.locator('#spaceMark')).toHaveAttribute('data-icone', '🏗');
  await expect.poll(() => tabs(page)).toEqual(['Casa nova/Bem-vindo']);
  await expect.poll(() => hash(page)).toBe('#/e/Casa%20nova/' + enc('Casa nova/Bem-vindo'));
  expect(await docPaths(page, server)).toContain('Casa nova/Bem-vindo');
  expect(await docPaths(page, server)).not.toContain('Obras/Bem-vindo');
  // o principal também muda de nome (só o que se mostra)
  await itemMenu(page, 'Pessoal', 'Editar…');
  await page.fill('#sp-nome', 'Eu');
  await panel(page).locator('button[type="submit"]').click();
  await expect(item(page, 'Eu')).toBeVisible();
  await itemMenu(page, 'Eu', 'Editar…');
  await page.fill('#sp-nome', 'Pessoal');
  await panel(page).locator('button[type="submit"]').click();
  await expect(item(page, 'Pessoal')).toBeVisible();

  // ordenar: «Casa nova» sobe para antes de Clientes
  await item(page, 'Casa nova').locator('[aria-label="Subir «Casa nova»"]').click();
  await expect(panel(page).locator('.space-item strong')).toHaveText(['Pessoal', 'Trabalho', 'Casa nova', 'Clientes']);
  expect((await list(page, server)).espacos).toEqual(['Trabalho', 'Casa nova', 'Clientes']);
  await page.keyboard.press('Escape');
  await spaceBtn(page).click();
  await expect(page.locator('.popover [role="menuitemradio"]')).toHaveText(['Pessoal', 'Trabalho', 'Casa nova', 'Clientes']);
  await page.keyboard.press('Escape');

  // apagar: escreve-se o nome; um nome diferente não apaga nada
  await manager(page);
  await itemMenu(page, 'Casa nova', 'Apagar…');
  await expect(page.locator('#dialogText')).toContainText('as suas 1 nota');
  await page.fill('#dialogInput', 'casa nova');
  await page.click('#dialogOk');
  await expect(toast(page)).toContainText('O nome não é igual');
  expect((await list(page, server)).espacos).toContain('Casa nova');
  await itemMenu(page, 'Casa nova', 'Apagar…');
  await page.fill('#dialogInput', 'Casa nova');
  await page.click('#dialogOk');
  await expect(toast(page)).toContainText('O espaço «Casa nova» foi para o lixo com 1 nota');
  await expect(spaceName(page)).toHaveText('Pessoal'); // era o ativo
  await expect(panel(page).locator('.space-item strong')).toHaveText(['Pessoal', 'Trabalho', 'Clientes']);
  expect(await docPaths(page, server)).not.toContain('Casa nova/Bem-vindo');
  // está no lixo do principal, e restaurá-lo volta a fazer dele um espaço
  await page.keyboard.press('Escape');
  await openSettings(page, 'lixo');
  const trashItem = page.locator('.trash-item', { hasText: 'Espaço «Casa nova»' });
  await expect(trashItem).toBeVisible();
  await trashItem.locator('button', { hasText: 'Restaurar' }).click();
  await expect.poll(async () => (await list(page, server)).espacos).toContain('Casa nova');
  await spaceBtn(page).click();
  await expect(page.locator('.popover [role="menuitemradio"]', { hasText: 'Casa nova' })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('unir: numa pasta (por omissão) e na raiz, com colisões e ligações reescritas; a pré-visualização mostra tudo', async ({ page, server }) => {
  await loginOk(page, server);
  for (const [p, c] of [['Arquivo/Notas', '# Notas do arquivo\n'], ['Arquivo/Ref', 'Ver [[Notas]].\n'], ['Arquivo/Sub/Fundo', '#antigo\n']]) {
    expect((await create(page, server, p, c)).status()).toBe(201);
  }
  expect((await page.request.post(server.base + '/api/pastas/Arquivo/espaco', { data: { on: true }, ...h(server) })).status()).toBe(200);
  await page.reload();
  await page.locator('#startPage:not([hidden]) .start-head').waitFor();

  // 1) Clientes em Trabalho, numa pasta «Clientes»
  await manager(page);
  await itemMenu(page, 'Clientes', 'Unir a outro espaço…');
  await page.selectOption('#sp-para', { label: 'Trabalho' });
  const preview = panel(page).locator('.sp-preview');
  await expect(preview).toContainText('1 nota vai para a pasta «Trabalho / Clientes».');
  await panel(page).locator('button', { hasText: /^Unir$/ }).click();
  await expect(toast(page)).toContainText('«Clientes» foi unido a «Trabalho»');
  await expect.poll(() => docPaths(page, server)).toContain('Trabalho/Clientes/Alfa');
  expect((await list(page, server)).espacos).not.toContain('Clientes');

  // 2) Arquivo no principal, na raiz: «Notas» já existe, e a ligação de Ref para ela é reescrita
  await itemMenu(page, 'Arquivo', 'Unir a outro espaço…');
  await page.selectOption('#sp-para', { label: 'Pessoal' });
  await panel(page).locator('.sp-radio', { hasText: 'Na raiz do destino' }).click();
  await expect(preview).toContainText('3 notas vão para a raiz de «Pessoal».');
  await expect(preview).toContainText('1 nota tem o mesmo nome de outra');
  await expect(preview).toContainText('1 ligação [[…]] é reescrita');
  await preview.locator('summary').click();
  await expect(preview.locator('.sp-collisions li')).toHaveText(['Notas → Notas (de Arquivo)']);
  await panel(page).locator('button', { hasText: /^Unir$/ }).click();
  await expect(toast(page)).toContainText('«Arquivo» foi unido a «Pessoal»: 3 notas, 1 ligação reescrita');
  const paths = await docPaths(page, server);
  expect(paths).toEqual(expect.arrayContaining(['Notas', 'Notas (de Arquivo)', 'Ref', 'Sub/Fundo']));
  expect(paths.filter((p) => p.startsWith('Arquivo/'))).toEqual([]);
  expect((await serverDoc(page, server, 'Ref')).content).toBe('Ver [[Notas (de Arquivo)]].\n');
  expect((await serverDoc(page, server, 'Notas')).content).toBe(NOTES.Notas);
  // as etiquetas vieram com as notas
  await page.keyboard.press('Escape');
  await page.click('#tabTags');
  await expect(page.locator('#tagList .tag-name')).toContainText(['#antigo']);
  await page.click('#tabDocs');
});

test('mover para o espaço: uma nota e uma pasta, também com notas cifradas', async ({ page, server }) => {
  await loginOk(page, server);
  expect((await create(page, server, 'Solta', 'Uma nota solta.\n')).status()).toBe(201);
  expect((await create(page, server, 'Caixa/Um', 'Um.\n')).status()).toBe(201);
  await createEncrypted(page, server, 'Caixa/Cofre', '# Cofre\n\nSEGREDO-77\n');
  await createEncrypted(page, server, 'Secreta', '# Secreta\n\nSEGREDO-88\n');
  await page.reload();
  await page.locator('#startPage:not([hidden]) .start-head').waitFor();
  await expect(spaceName(page)).toHaveText('Pessoal');

  // uma nota: ⋯ → «Mover para o espaço…» → Trabalho
  await docMenu(page, 'Solta');
  await menuItem(page, 'Mover para o espaço…').click();
  await menuItem(page, 'Trabalho').click();
  await expect(toast(page)).toContainText('"Solta" foi para o espaço «Trabalho»');
  await expect.poll(() => docPaths(page, server)).toContain('Trabalho/Solta');
  await expect(row(page, 'Solta')).toHaveCount(0);
  await toast(page).locator('button', { hasText: 'Ir para lá' }).click();
  await expect(spaceName(page)).toHaveText('Trabalho');
  await expect(title(page)).toHaveValue('Solta');

  // uma nota cifrada: pede a frase-passe e é cifrada de novo para o caminho novo
  await pick(page, 'Pessoal');
  await docMenu(page, 'Secreta');
  await menuItem(page, 'Mover para o espaço…').click();
  await menuItem(page, 'Trabalho').click();
  await passphrase(page);
  await expect.poll(() => docPaths(page, server)).toContain('Trabalho/Secreta');
  expect(await decifrado(page, server, 'Trabalho/Secreta')).toContain('SEGREDO-88');

  // uma pasta com uma nota cifrada dentro
  await folderMenu(page, 'Caixa');
  await menuItem(page, 'Mover para o espaço…').click();
  await menuItem(page, 'Trabalho').click();
  await passphrase(page);
  await expect.poll(() => docPaths(page, server)).toEqual(expect.arrayContaining(['Trabalho/Caixa/Um', 'Trabalho/Caixa/Cofre']));
  expect(await decifrado(page, server, 'Trabalho/Caixa/Cofre')).toContain('SEGREDO-77');
  expect((await docPaths(page, server)).filter((p) => p.startsWith('Caixa/'))).toEqual([]);

  // para o principal, uma pasta com o nome de um espaço levava a nota para dentro dele: fica «(de …)»
  expect((await create(page, server, 'Trabalho/Casa nova/Ideia', 'Uma ideia.')).status()).toBe(201);
  await page.reload();
  await pick(page, 'Trabalho');
  await expand(page, 'Trabalho/Casa nova');
  await docMenu(page, 'Trabalho/Casa nova/Ideia');
  await menuItem(page, 'Mover para o espaço…').click();
  await menuItem(page, 'Pessoal').click();
  await expect.poll(() => docPaths(page, server)).toContain('Casa nova (de Trabalho)/Ideia');
  expect(await docPaths(page, server)).not.toContain('Casa nova/Ideia');
});

test('unir e mudar o nome com notas cifradas: a app cifra-as de novo para os caminhos do plano dela', async ({ page, server }) => {
  await loginOk(page, server);
  await createEncrypted(page, server, 'Cofres/Um', '# Um\n\nSEGREDO-1\n');
  expect((await create(page, server, 'Cofres/Dois', '# Dois\n')).status()).toBe(201);
  expect((await page.request.post(server.base + '/api/pastas/Cofres/espaco', { data: { on: true }, ...h(server) })).status()).toBe(200);
  await page.reload();
  await page.locator('#startPage:not([hidden]) .start-head').waitFor();
  // mudar o nome do espaço
  await manager(page);
  await itemMenu(page, 'Cofres', 'Editar…');
  await page.fill('#sp-nome', 'Cofre');
  await panel(page).locator('button[type="submit"]').click();
  await passphrase(page);
  await expect(item(page, 'Cofre')).toBeVisible();
  expect(await decifrado(page, server, 'Cofre/Um')).toContain('SEGREDO-1');
  // unir ao Trabalho, numa pasta
  await itemMenu(page, 'Cofre', 'Unir a outro espaço…');
  await page.selectOption('#sp-para', { label: 'Trabalho' });
  await expect(panel(page).locator('.sp-preview')).toContainText('1 nota cifrada é cifrada de novo');
  await panel(page).locator('button', { hasText: /^Unir$/ }).click();
  await passphrase(page);
  await expect(toast(page)).toContainText('«Cofre» foi unido a «Trabalho»');
  expect(await decifrado(page, server, 'Trabalho/Cofre/Um')).toContain('SEGREDO-1');
  expect(await docPaths(page, server)).toContain('Trabalho/Cofre/Dois');
});

test('endereço: #/e/<espaço>/… abre nesse espaço; sem espaço é o principal (ou o da nota); um que não existe fica no principal', async ({ page, server }) => {
  await loginOk(page, server);
  await page.goto(server.base + '/#/e/Trabalho/' + enc('Trabalho/Plano'));
  await expect(title(page)).toHaveValue('Plano');
  await expect(spaceName(page)).toHaveText('Trabalho');
  // um endereço antigo, sem espaço, de uma nota de Trabalho: abre no espaço dela
  await page.goto(server.base + '/#/tarefas');
  await expect(page.locator('#tasksPage .task-text').first()).toBeVisible();
  await expect(spaceName(page)).toHaveText('Pessoal');
  await page.evaluate((x) => { location.hash = x; }, '#' + enc('Trabalho/Notas'));
  await expect(title(page)).toHaveValue('Notas');
  await expect(spaceName(page)).toHaveText('Trabalho');
  // uma página sem espaço: o principal
  await page.evaluate(() => { location.hash = '#/tarefas'; });
  await expect(spaceName(page)).toHaveText('Pessoal');
  await expect(page.locator('#tasksPage .task-text')).toHaveText(['pintar a sala']);
  // um espaço que não existe: avisa e fica no principal
  await page.evaluate(() => { location.hash = '#/e/Fantasma/'; });
  await expect(toast(page)).toContainText('O espaço «Fantasma» não existe');
  await expect(spaceName(page)).toHaveText('Pessoal');
  // (ao abrir a app com esse endereço)
  await page.goto(server.base + '/?de=fora#/e/Fantasma/');
  await expect(toast(page)).toContainText('O espaço «Fantasma» já não existe');
  await expect(spaceName(page)).toHaveText('Pessoal');
  await expect.poll(() => hash(page)).toBe('');
});

test('tokens: na criação escolhe-se «todos os espaços» ou um só', async ({ page, server }) => {
  await loginOk(page, server);
  await openSettings(page, 'integracoes');
  await expect(page.locator('#tokenSpace option').first()).toHaveText('Todos os espaços');
  await expect.poll(() => page.locator('#tokenSpace option').allTextContents()).toEqual(expect.arrayContaining(['Só o espaço «Pessoal»', 'Só o espaço «Trabalho»']));
  await page.fill('#tokenName', 'Bot do trabalho');
  await page.selectOption('#tokenSpace', { label: 'Só o espaço «Trabalho»' });
  await page.click('.token-form button[type="submit"]');
  await page.fill('#dialogInput', PASS);
  await page.click('#dialogOk');
  await expect(page.locator('#tokenValue')).toHaveText(/markton_[a-f0-9]{64}/);
  const token = (await page.locator('#tokenValue').textContent()).trim();
  await page.click('#panel button:has-text("Já guardei")');
  await expect(page.locator('.token-row', { hasText: 'Bot do trabalho' }).locator('.space-badge')).toHaveText('Só «Trabalho»');
  // o token só vê o espaço dele
  const auth = { headers: { Authorization: 'Bearer ' + token } };
  const notes = await (await page.request.get(server.base + '/api/v1/notes', auth)).json();
  expect(notes.space).toBe('Trabalho');
  expect(notes.notes.map((n) => n.path)).toContain('Plano');
  const outside = await page.request.get(server.base + '/api/v1/notes?space=Pessoal', auth);
  expect(outside.status()).toBe(403);
});

test('telemóvel (390 px): o seletor na gaveta e o gestor de espaços cabem no ecrã', async ({ browser, server }) => {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await loginOk(page, server);
  await page.evaluate(() => { localStorage.removeItem('markton:espaco'); });
  await page.goto(server.base + '/');
  await page.locator('#startPage:not([hidden]) .start-head').waitFor();
  await expect(spaceBtn(page)).not.toBeInViewport();
  await page.tap('#openDrawer');
  await expect(spaceBtn(page)).toBeInViewport();
  await expect(spaceName(page)).toHaveText('Pessoal');
  const btn = await spaceBtn(page).boundingBox();
  expect(btn.height).toBeGreaterThanOrEqual(40);
  await spaceBtn(page).tap();
  await expect(page.locator('.popover')).toBeVisible();
  await expect.poll(async () => { const b = await page.locator('.popover').boundingBox(); return Boolean(b && b.x >= 0 && b.x + b.width <= 390); }).toBe(true);
  await page.locator('.popover [role="menuitemradio"]', { hasText: 'Trabalho' }).tap();
  await expect(spaceName(page)).toHaveText('Trabalho');
  await expect(row(page, 'Trabalho/Plano')).toBeVisible();
  await expect.poll(() => hash(page)).toBe('#/e/Trabalho/');
  // o gestor
  await spaceBtn(page).tap();
  await menuItem(page, 'Gerir espaços…').tap();
  await expect(panel(page).locator('.space-item').first()).toBeVisible();
  for (const it of await panel(page).locator('.space-item').all()) {
    const b = await it.boundingBox();
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
  }
  await itemMenu(page, 'Trabalho', 'Editar…');
  await expect(page.locator('#sp-nome')).toHaveValue('Trabalho');
  const form = await panel(page).locator('.sp-form').boundingBox();
  expect(form.x + form.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth)).toBe(0);
  await ctx.close();
});

test('limite de pastas: criar e mover para lá dele é recusado; unir com uma nota que ficaria funda demais diz porquê na pré-visualização, e «Unir» fica desligado', async ({ page, server }) => {
  await loginOk(page, server);
  for (const [p, c] of [['Fundas/a/b/c/Fundo', '# Fundo\n'], ['Fundas/Uma', '# Uma\n'], ['Rasa/x/y/Nota', '# Nota\n']]) expect((await create(page, server, p, c)).status()).toBe(201);
  expect((await page.request.post(server.base + '/api/pastas/Fundas/espaco', { data: { on: true }, ...h(server) })).status()).toBe(200);
  expect((await page.request.post(server.base + '/api/espacos', { data: { nome: 'Destino' }, ...h(server) })).status()).toBe(201);
  // criar: uma nota e uma pasta para lá do limite
  for (const r of [await create(page, server, 'Fundas/a/b/c/d/Mais', 'x'), await page.request.post(server.base + '/api/pastas', { data: { path: 'Fundas/a/b/c/d' }, ...h(server) })]) {
    expect(r.status()).toBe(400);
    expect((await r.json()).error).toContain('Fica fundo demais (no máximo 4 pastas umas dentro das outras');
  }
  // mover: uma nota, e uma pasta cujas notas ficariam fundas demais (nada muda de sítio)
  const moveDoc = await page.request.post(server.base + '/api/docs/' + enc('Rasa/x/y/Nota') + '/rename', { data: { path: 'Rasa/a/b/c/d/Nota' }, ...h(server) });
  expect(moveDoc.status()).toBe(400);
  const moveFolder = await page.request.post(server.base + '/api/pastas/' + enc('Rasa/x') + '/rename', { data: { path: 'Rasa/a/b/x' }, ...h(server) });
  expect(moveFolder.status()).toBe(400);
  expect((await moveFolder.json()).error).toContain('«Rasa/a/b/x/y/Nota»');
  expect(await docPaths(page, server)).toContain('Rasa/x/y/Nota');

  await page.reload();
  await page.locator('#startPage:not([hidden]) .start-head').waitFor();
  await manager(page);
  await itemMenu(page, 'Fundas', 'Unir a outro espaço…');
  await page.selectOption('#sp-para', { label: 'Destino' });
  const preview = panel(page).locator('.sp-preview');
  const go = panel(page).locator('button', { hasText: /^Unir$/ });
  await expect(preview.locator('.sp-error')).toContainText('Não é possível unir assim: 1 nota ficaria funda demais (no máximo 4 pastas umas dentro das outras');
  await expect(preview.locator('.sp-error')).toContainText('Une «Na raiz do destino»');
  await expect(go).toBeDisabled();
  await preview.locator('summary').click();
  await expect(preview.locator('li')).toHaveText(['Fundas/a/b/c/Fundo → Destino/Fundas/a/b/c/Fundo']);
  // na raiz do destino, cabe
  await panel(page).locator('.sp-radio', { hasText: 'Na raiz do destino' }).click();
  await expect(preview).toContainText('2 notas vão para a raiz de «Destino».');
  await expect(go).toBeEnabled();
  // e nada mudou de sítio
  expect(await docPaths(page, server)).toEqual(expect.arrayContaining(['Fundas/a/b/c/Fundo', 'Fundas/Uma']));
});
