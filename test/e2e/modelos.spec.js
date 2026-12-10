'use strict';
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

// Usa as pastas "Modelos" e "Diário" (nomes fixos da funcionalidade): apaga-as no fim
const h = (server) => ({ headers: { Origin: server.base } });
const title = (page) => page.locator('#docTitle');
const pad = (n) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  for (const f of ['Modelos', 'Diário', 'ModelosDestino']) await request.delete(server.base + '/api/pastas/' + encodeURIComponent(f) + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('sem modelos: criar o primeiro; depois criar um documento a partir dele', async ({ page, server }) => {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: 'ModelosDestino' }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: 'ModelosDestino/Base', content: '# Base\n' }, ...h(server) });
  await page.goto(server.base + '/#' + encodeURIComponent('ModelosDestino/Base'));
  await expect(title(page)).toHaveValue('Base');

  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('modelo');
  await page.keyboard.press('Enter');
  await expect(page.locator('#quickInput')).toHaveAttribute('placeholder', 'Escolher um modelo');
  await expect(page.locator('#quickList [role="option"]')).toHaveText(/Criar o primeiro modelo/);
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveValue('Reunião');
  await expect(page.locator('.doctab.active')).toContainText('Reunião');

  // voltar ao documento da pasta de destino e criar a partir do modelo
  await page.click('.doctab[data-path="ModelosDestino/Base"] .doctab-btn');
  await expect(title(page)).toHaveValue('Base');
  await page.keyboard.press('Control+Shift+P');
  await page.keyboard.type('a partir de modelo');
  await page.keyboard.press('Enter');
  await expect(page.locator('#quickList [role="option"]')).toHaveText([/Reunião/]);
  await page.keyboard.type('reun');
  const antes = today();
  await page.keyboard.press('Enter');
  // (o dia de antes ou o de depois, se a meia-noite passou entretanto)
  await expect(title(page)).toHaveValue(new RegExp(`^Reunião (${antes}|${today()})$`));
  const name = await title(page).inputValue();
  await expect(page).toHaveURL(new RegExp(encodeURIComponent('ModelosDestino/' + name).replace(/[()]/g, '\$&')));
  // variáveis preenchidas e cursor onde estava {{cursor}}
  await page.keyboard.type('Escrito no sítio certo');
  const saved = () => page.request.get(server.base + '/api/docs/' + encodeURIComponent('ModelosDestino/' + name), h(server)).then((r) => r.json()).then((d) => d.content);
  await expect.poll(saved, { timeout: 8000 }).toContain('## Notas\n\nEscrito no sítio certo\n\n## Próximos passos');
  const content = await saved();
  expect(content.startsWith(`# ${name}\n\n**Hora:** `)).toBe(true);
  expect(content).toMatch(/\*\*Hora:\*\* \d\d:\d\d\n/);
  expect(content).not.toContain('{{');
});

test('nota do dia: cria Diário/AAAA-MM-DD com o modelo e reabre a mesma', async ({ page, server }) => {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/docs', { data: { path: 'Modelos/Nota do dia', content: '# Dia {{data}}\n\n## Tarefas\n\n- [ ] {{cursor}}\n' }, ...h(server) });
  await page.goto(server.base + '/');
  const antes = today();
  await page.click('#dailyBtn');
  // daqui em diante o dia é o que a app escolheu: o resto do teste não depende de quando corre
  await expect(title(page)).toHaveValue(/^\d{4}-\d\d-\d\d$/);
  const dia = await title(page).inputValue();
  // (o dia de antes do clique, ou o de depois se a meia-noite passou entretanto)
  expect([antes, today()]).toContain(dia);
  await expect(page.locator('#docList')).toBeVisible();
  await page.keyboard.type('primeira');
  await expect.poll(async () => (await page.request.get(server.base + '/api/docs/' + encodeURIComponent('Diário/' + dia), h(server))).json().then((d) => d.content), { timeout: 8000 })
    .toBe(`# Dia ${dia}\n\n## Tarefas\n\n- [ ] primeira\n`);
  // Alt+H noutra altura abre a mesma nota (não cria outra)
  await page.keyboard.press('Alt+N');
  await expect(title(page)).toHaveValue(/Novo documento/);
  await page.keyboard.press('Escape');
  await page.click('.cm-content');
  await page.keyboard.press('Alt+H');
  await expect(title(page)).toHaveValue(dia);
  const list = await (await page.request.get(server.base + '/api/docs', h(server))).json();
  expect(list.docs.filter((d) => d.folder === 'Diário' && d.name.startsWith(dia))).toHaveLength(1);
  await page.request.delete(server.base + '/api/docs/' + encodeURIComponent(list.docs.find((d) => /^Novo documento/.test(d.name)).path), h(server));
});

// O botão «Nota do dia» está na página desde o início, antes de o arranque ler a lista das notas (e com ela o modelo
// «Nota do dia»). Um clique nessa altura criava a nota com o modelo por omissão («# Quinta-feira, 10 de dezembro…»)
// em vez do escolhido. Aqui a lista do arranque fica retida até depois do clique: a nota tem de sair do modelo na mesma.
// Sem service worker: a lista fica retida com page.route, que não vê os pedidos que passam por ele (o Playwright avisa
// disto). Se o service worker acabar de instalar antes do page.goto, toma conta da página e a lista vai direta ao
// servidor: o teste ficava à espera de um pedido que a rota nunca via.
test.describe('nota do dia antes da lista', () => {
  test.use({ serviceWorkers: 'block' });
  test('nota do dia pedida antes de a lista chegar: usa o modelo na mesma', async ({ page, server }) => {
    await loginOk(page, server);
    await page.request.delete(server.base + '/api/pastas/' + encodeURIComponent('Diário') + '?tudo=1', h(server));
    await page.request.post(server.base + '/api/docs', { data: { path: 'Modelos/Nota do dia', content: '# Dia {{data}}\n\n## Tarefas\n\n- [ ] {{cursor}}\n' }, ...h(server) });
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
    await page.goto(server.base + '/');
    await listAsked;
    await page.click('#dailyBtn');
    release();
    await expect(title(page)).toHaveValue(/^\d{4}-\d\d-\d\d$/);
    const dia = await title(page).inputValue();
    await expect.poll(async () => (await page.request.get(server.base + '/api/docs/' + encodeURIComponent('Diário/' + dia), h(server))).json().then((d) => d.content), { timeout: 8000 })
      .toBe(`# Dia ${dia}\n\n## Tarefas\n\n- [ ] \n`);
  });
});
