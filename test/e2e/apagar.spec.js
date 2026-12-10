'use strict';
// Apagar tira logo o documento de tudo o que o mostra (lista, resultados da pesquisa, separadores, favoritos,
// página de início e tarefas), sem recarregar a página; Anular volta a pô-lo lá.
// Havia três maneiras de o documento apagado continuar à vista:
//  1. acabado de criar, sem outro separador para onde ir (a lista só era redesenhada quando a resposta do servidor
//     mudava, e essa nota nunca tinha estado numa resposta: depois de apagada, a resposta voltava a ser a anterior);
//  2. com a pesquisa ativa (os resultados «No conteúdo» ficavam os de quando se escreveu a pesquisa);
//  3. uma leitura da lista pedida antes de apagar e respondida depois voltava a pô-lo na lista.
// E as tarefas de uma nota apagada ficavam na página Tarefas e no «Para hoje» até à sincronização seguinte.
const { test, expect, login, loginOk, USER, PASS } = require('./fixtures');

const P = 'ApagarE2E'; // tudo o que aqui se cria por API começa assim (o servidor é partilhado com outros ficheiros)
const h = (server) => ({ headers: { Origin: server.base } });
const enc = encodeURIComponent;
const pad = (n) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const SOON = { timeout: 3000 }; // «logo»: sem esperar pela sincronização (20 s) nem pelo redesenho periódico (60 s)

const rows = (page, p) => page.locator(`#docList .doc-row[data-path="${p}"]`);
const wrap = (p) => `#docList .row-wrap.doc:has([data-path="${p}"])`;
const tab = (page, p) => page.locator(`.doctab[data-path="${p}"]`);
const toast = (page) => page.locator('#toast');
const post = (page, server, url, data) => page.request.post(server.base + url, { data, ...h(server) });
const onServer = async (page, server, p) => (await (await page.request.get(server.base + '/api/docs')).json()).docs.some((d) => d.path === p);

// As formas de apagar um documento. `open`: precisa do documento aberto (apaga o que está aberto)
const WAYS = {
  'caixote (dois cliques)': {
    async run(page, p) {
      await rows(page, p).first().hover();
      const b = page.locator(`${wrap(p)} .row-act.danger`).first();
      await b.click();
      await expect(b).toHaveClass(/confirming/);
      await b.click();
    }
  },
  'menu ⋯ da lista': {
    async run(page, p) {
      await rows(page, p).first().hover();
      await page.locator(`${wrap(p)} .row-act:not(.danger)`).first().click();
      const item = page.locator('.popover button.danger');
      await item.click();
      await expect(item).toHaveText('Confirmar: apagar documento');
      await item.click();
    }
  },
  'tecla Delete na lista': {
    async run(page, p) {
      await rows(page, p).first().focus();
      await page.keyboard.press('Delete');
      await expect(page.locator(`${wrap(p)} .row-act.danger`).first()).toHaveClass(/confirming/);
      await page.keyboard.press('Delete');
    }
  },
  'seleção múltipla': {
    many: true,
    async run(page, p) {
      await rows(page, p).first().click({ modifiers: ['Control'] });
      await expect(page.locator('#selCount')).toHaveText('1 item');
      await page.click('#selDelete');
      await expect(page.locator('#dialogTitle')).toHaveText('Apagar 1 item?');
      await page.click('#dialogOk');
    }
  },
  'comandos (Ctrl+Shift+P)': {
    open: true,
    async run(page, p) {
      await page.keyboard.press('Control+Shift+P');
      await page.keyboard.type('Apagar o documento');
      await page.keyboard.press('Enter');
      await expect(page.locator('#dialogTitle')).toHaveText(`Apagar "${p.split('/').pop()}"?`);
      await page.click('#dialogOk');
    }
  },
  'menu ⋯ do documento': {
    open: true,
    async run(page, p) {
      await page.click('#moreBtn');
      const b = page.locator('[data-action="delete"]');
      await b.click();
      await expect(b).toHaveText('Confirmar: apagar documento');
      await b.click();
    }
  }
};

async function expectGone(page, server, p, way) {
  await expect(toast(page)).toContainText(way.many ? '1 item foi para o lixo.' : `"${p.split('/').pop()}" foi para o lixo.`);
  await expect(rows(page, p)).toHaveCount(0, SOON);
  await expect(tab(page, p)).toHaveCount(0);
  expect(await onServer(page, server, p)).toBe(false);
}
async function undo(page, way) {
  await page.click('.toast-btn');
  await expect(toast(page)).toContainText(way.many ? 'Tudo reposto.' : 'Documento reposto.');
}

// Cria uma nota com «Novo documento» e fica com o nome proposto (Escape); devolve o caminho
async function newAtRoot(page) {
  await page.click('#newDoc');
  const input = page.locator('#docList .inline-edit');
  await expect(input).toBeFocused();
  await input.press('Escape');
  await expect(input).toHaveCount(0);
  await expect(page.locator('#docTitle')).toHaveValue(/^Novo documento/);
  const p = await page.locator('#docTitle').inputValue();
  expect(p).toMatch(/^Novo documento/);
  await expect(rows(page, p)).toHaveCount(1);
  return p;
}

const made = new Set(); // o que os testes criaram, para apagar no fim
test.afterEach(async ({ page, server }) => {
  for (const p of made) await page.request.delete(server.base + '/api/docs/' + enc(p), h(server)).catch(() => {});
  made.clear();
});
test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  const list = await (await request.get(server.base + '/api/docs')).json();
  for (const f of list.folders.filter((x) => x.startsWith(P) && !x.includes('/'))) await request.delete(server.base + '/api/pastas/' + enc(f) + '?tudo=1', h(server));
  for (const d of list.docs.filter((x) => x.path.startsWith(P) && !x.folder)) await request.delete(server.base + '/api/docs/' + enc(d.path), h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

let n = 0;
for (const [name, way] of Object.entries(WAYS)) {
  const id = ++n;

  test(`nota acabada de criar na raiz sai logo da lista: ${name}`, async ({ page, server }) => {
    await loginOk(page, server);
    const p = await newAtRoot(page);
    made.add(p);
    await expect(tab(page, p)).toHaveCount(1);
    await way.run(page, p);
    await expectGone(page, server, p, way);
    // sem separadores, fica a página de início, que também já não a mostra
    await expect(page.locator('#startPage')).toBeVisible();
    await expect(page.locator(`#startPage .start-item[data-path="${p}"]`)).toHaveCount(0);
    // Anular volta a pô-la na lista (apagada sozinha, volta a abrir-se)
    await undo(page, way);
    await expect(rows(page, p)).toHaveCount(1);
    if (!way.many) await expect(tab(page, p)).toHaveCount(1);
    expect(await onServer(page, server, p)).toBe(true);
  });

  test(`com a pesquisa ativa, a nota apagada sai logo dos resultados: ${name}`, async ({ page, server }) => {
    const p = `${P} pesquisa ${id}`;
    const word = `pirilampo${id}apagar`;
    made.add(p);
    await loginOk(page, server);
    await post(page, server, '/api/docs', { path: p, content: `# Nota\n\nTexto com ${word}.\n` });
    await page.reload();
    await expect(rows(page, p)).toHaveCount(1);
    if (way.open) {
      await rows(page, p).dblclick();
      await expect(page.locator('#docTitle')).toHaveValue(p);
    }
    // a palavra só está no texto: a nota aparece em «No conteúdo», com o excerto
    await page.fill('#search', word);
    await expect(page.locator(`${wrap(p)} .doc-snippet, ${wrap(p)}`).first()).toContainText(word);
    await expect(page.locator('#docList')).toContainText('Nenhum título corresponde.');
    await way.run(page, p);
    await expectGone(page, server, p, way);
    await expect(page.locator('#docList')).toContainText('Nada encontrado no texto.');
    await expect(page.locator('#search')).toHaveValue(word);
    // Anular: volta aos resultados
    await undo(page, way);
    await expect(rows(page, p)).toHaveCount(1);
  });
}

test('telemóvel (gaveta): nota acabada de criar e nota nos resultados da pesquisa', async ({ browser, server }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, server);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await expect(page.locator('#startPage .start-head')).toBeVisible();
  const drawer = async () => { if (!(await page.evaluate(() => document.body.classList.contains('drawer-open')))) await page.tap('#openDrawer'); };
  const tapTwice = async (p) => {
    const b = page.locator(`${wrap(p)} .row-act.danger`).first();
    await b.tap();
    await expect(b).toHaveClass(/confirming/);
    // um segundo toque intencional, não o segundo toque de um toque duplo (esse não conta): o botão de 40 px
    // quase não se mexe ao virar «Apagar?», por isso espera-se o intervalo do toque duplo, como faz quem confirma
    await page.waitForTimeout(600);
    await b.tap();
  };

  // acabada de criar na raiz
  await drawer();
  await page.tap('#newDoc');
  const input = page.locator('#docList .inline-edit');
  await expect(input).toBeFocused();
  await input.press('Escape');
  await expect(page.locator('#docTitle')).toHaveValue(/^Novo documento/);
  const p = await page.locator('#docTitle').inputValue();
  made.add(p);
  await drawer();
  await expect(rows(page, p)).toHaveCount(1);
  await tapTwice(p);
  await expect(toast(page)).toContainText(`"${p}" foi para o lixo.`);
  await expect(rows(page, p)).toHaveCount(0, SOON);
  await page.tap('.toast-btn');
  await expect(toast(page)).toContainText('Documento reposto.');
  await drawer();
  await expect(rows(page, p)).toHaveCount(1);

  // nos resultados da pesquisa
  const q = `${P} telemóvel`;
  made.add(q);
  await post(page, server, '/api/docs', { path: q, content: 'Texto com pirilampomovelapagar.\n' });
  await page.reload();
  await drawer();
  await page.fill('#search', 'pirilampomovelapagar');
  await expect(page.locator(wrap(q))).toContainText('pirilampomovelapagar');
  await tapTwice(q);
  await expect(toast(page)).toContainText(`"${q}" foi para o lixo.`);
  await expect(rows(page, q)).toHaveCount(0, SOON);
  await ctx.close();
});

test('favorito aberto num separador, com tarefas: sai da lista, dos favoritos, dos separadores, da página de início e do «Para hoje»', async ({ page, server }) => {
  const p = `${P} início`;
  const other = `${P} outra`;
  made.add(p); made.add(other);
  await loginOk(page, server);
  await post(page, server, '/api/docs', { path: p, content: `# Início\n\n- [ ] Tarefa da nota apagada @${today()}\n` });
  await post(page, server, '/api/docs', { path: other, content: `# Outra\n\n- [ ] Tarefa que fica @${today()}\n` });
  await post(page, server, `/api/docs/${enc(p)}/favorito`, { on: true });
  await page.reload();
  // aberta num separador fixo (fica nos recentes) e noutro em pré-visualização; depois, a página de início
  await rows(page, other).click();
  await expect(page.locator('#docTitle')).toHaveValue(other);
  await expect(tab(page, other)).toHaveClass(/preview/);
  await rows(page, p).first().dblclick();
  await expect(page.locator('#docTitle')).toHaveValue(p);
  await page.click('#homeBtn');
  const start = page.locator('#startPage');
  await expect(start).toBeVisible();
  await expect(rows(page, p)).toHaveCount(2); // nos favoritos e em «Todos»
  await expect(start.locator(`.start-item[data-path="${p}"]`)).toHaveCount(3); // recentes, editados e favoritos
  await expect(start.locator(`.task-row[data-path="${p}"]`)).toHaveCount(1);
  await expect(tab(page, p)).toHaveCount(1);

  await WAYS['caixote (dois cliques)'].run(page, p);
  await expect(toast(page)).toContainText(`"${p}" foi para o lixo.`);
  await expect(rows(page, p)).toHaveCount(0, SOON);
  await expect(tab(page, p)).toHaveCount(0);
  await expect(start.locator(`.start-item[data-path="${p}"]`)).toHaveCount(0);
  await expect(start.locator(`.task-row[data-path="${p}"]`)).toHaveCount(0, SOON);
  // o resto fica como estava
  await expect(start.locator(`.task-row[data-path="${other}"]`)).toHaveCount(1);
  await expect(tab(page, other)).toHaveCount(1);

  // a nota em pré-visualização: também sai do separador
  await rows(page, other).click();
  await expect(page.locator('#docTitle')).toHaveValue(other);
  await WAYS['tecla Delete na lista'].run(page, other);
  await expect(toast(page)).toContainText(`"${other}" foi para o lixo.`);
  await expect(rows(page, other)).toHaveCount(0, SOON);
  await expect(tab(page, other)).toHaveCount(0);
  // Anular repõe-a (e abre-a); de volta ao início, lá está a tarefa dela
  await page.click('.toast-btn');
  await expect(toast(page)).toContainText('Documento reposto.');
  await expect(rows(page, other)).toHaveCount(1);
  await expect(tab(page, other)).toHaveCount(1);
  await page.click('#homeBtn');
  await expect(start.locator(`.task-row[data-path="${other}"]`)).toHaveCount(1);
  await expect(start.locator(`.task-row[data-path="${p}"]`)).toHaveCount(0);
});

test('página Tarefas: as tarefas das notas apagadas saem logo e voltam com Anular (pasta e seleção múltipla)', async ({ page, server }) => {
  const F = `${P} pasta`;
  const a = `${F}/Alfa`;
  const b = `${F}/Beta`;
  const mine = (p) => page.locator(`#tasksPage .task-row[data-path="${p}"]`);
  await loginOk(page, server);
  await page.evaluate(() => localStorage.removeItem('markton:tarefas'));
  await post(page, server, '/api/pastas', { path: F });
  await post(page, server, '/api/docs', { path: a, content: `- [ ] Tarefa de Alfa @${today()}\n` });
  await post(page, server, '/api/docs', { path: b, content: '- [ ] Tarefa de Beta\n- [ ] Outra de Beta\n' });
  await page.reload();
  await page.click('#tasksBtn');
  await expect(mine(a)).toHaveCount(1);
  await expect(mine(b)).toHaveCount(2);

  // seleção múltipla: as duas notas
  await page.click(`.folder-row[data-path="${F}"]`);
  await rows(page, a).click({ modifiers: ['Control'] });
  await rows(page, b).click({ modifiers: ['Control'] });
  await page.click('#selDelete');
  await expect(page.locator('#dialogTitle')).toHaveText('Apagar 2 itens?');
  await page.click('#dialogOk');
  await expect(toast(page)).toContainText('2 itens foram para o lixo.');
  await expect(rows(page, a)).toHaveCount(0, SOON);
  await expect(mine(a)).toHaveCount(0, SOON);
  await expect(mine(b)).toHaveCount(0, SOON);
  await page.click('.toast-btn');
  await expect(toast(page)).toContainText('Tudo reposto.');
  await expect(rows(page, a)).toHaveCount(1);
  await expect(mine(a)).toHaveCount(1, SOON);
  await expect(mine(b)).toHaveCount(2, SOON);

  // a pasta com tudo o que tem
  const folderBtn = page.locator(`#docList .row-wrap.folder:has(> [data-path="${F}"]) > .row-actions .row-act.danger`);
  await page.locator(`.folder-row[data-path="${F}"]`).hover();
  await folderBtn.click();
  await expect(folderBtn).toHaveText('Apagar tudo?');
  await folderBtn.click();
  await expect(toast(page)).toContainText('2 documentos foram para o lixo.');
  await expect(page.locator(`.folder-row[data-path="${F}"]`)).toHaveCount(0, SOON);
  await expect(mine(a)).toHaveCount(0, SOON);
  await expect(mine(b)).toHaveCount(0, SOON);
  await page.click('.toast-btn');
  await expect(toast(page)).toContainText('Pasta reposta.');
  await expect(rows(page, b)).toHaveCount(1);
  await expect(mine(a)).toHaveCount(1, SOON);
  await expect(mine(b)).toHaveCount(2, SOON);
});

// Sem service worker: a leitura da lista fica retida com page.route, que não vê os pedidos que passam por ele (o
// Playwright avisa disto). Se o service worker acabar de instalar antes, toma conta da página e a leitura vai direta
// ao servidor: o teste ficava à espera de um pedido que a rota nunca via.
test.describe('lista retida antes de apagar', () => {
  test.use({ serviceWorkers: 'block' });
  test('uma leitura da lista pedida antes de apagar e respondida depois não volta a pôr a nota na lista', async ({ page, server }) => {
    const p = `${P} corrida`;
    made.add(p);
    await loginOk(page, server);
    await post(page, server, '/api/docs', { path: p, content: 'x' });
    await page.reload();
    await expect(rows(page, p)).toHaveCount(1);
    // a próxima leitura da lista (a da sincronização) fica retida, com a resposta de antes de apagar
    let release;
    const hold = new Promise((r) => { release = r; });
    let held = null;
    let delivered;
    const done = new Promise((r) => { delivered = r; });
    await page.route('**/api/docs', async (route) => {
      if (route.request().method() !== 'GET' || held) return route.continue();
      held = true;
      const res = await route.fetch();
      const body = await res.body();
      expect(JSON.parse(body.toString()).docs.some((d) => d.path === p)).toBe(true);
      await hold;
      await route.fulfill({ response: res, body });
      delivered();
    });
    const asked = page.waitForRequest((r) => r.url().endsWith('/api/docs') && r.method() === 'GET');
    await page.evaluate(() => window.dispatchEvent(new Event('focus'))); // sincroniza
    await asked;
    await WAYS['caixote (dois cliques)'].run(page, p);
    await expect(toast(page)).toContainText(`"${p}" foi para o lixo.`);
    await expect(rows(page, p)).toHaveCount(0, SOON);
    // chega agora a resposta antiga
    release();
    await done;
    await page.waitForTimeout(500);
    await expect(rows(page, p)).toHaveCount(0);
  });
});
