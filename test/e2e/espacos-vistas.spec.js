'use strict';
// Vistas num espaço que não é o principal: as notas e as tarefas são só as desse espaço. Uma vista «type: tasks» num
// espaço chegou a listar as tarefas do principal (a app pedia /api/tarefas sem o espaço ativo).
// Servidor à parte (os espaços são configuração do servidor), mas pode ser o mesmo de outros ficheiros que também o
// usam (ex.: espacos.spec.js): por isso o espaço, a pasta e as tarefas daqui têm nomes só deles, as contas do
// principal só olham para o que é daqui, e no fim tudo é apagado (o espaço, a pasta e o lixo).
const { isolatedTest: test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const h = (server) => ({ headers: { Origin: server.base } });
const enc = encodeURIComponent;
const SPACE = 'Oficina';
const MAIN = 'Quintal'; // uma pasta do principal (não é um espaço)
// A mesma vista nos dois espaços: as tarefas (todas), uma lista de «tudo» e uma lista de uma pasta
const vistas = (title, folder) => `# ${title}\n\n\`\`\`vista\ntype: tasks\ntasks: all\n\`\`\`\n\n\`\`\`vista\nfrom: all\ntype: list\n\`\`\`\n\n\`\`\`vista\nde: pasta "${folder}"\ntipo: lista\n\`\`\`\n`;
const NOTES = {
  [`${SPACE}/Painel da oficina`]: vistas('Painel da oficina', 'Projetos'),
  [`${SPACE}/Plano da oficina`]: '# Plano\n\n- [ ] afiar o formão\n- [x] encomendar tábuas\n',
  [`${SPACE}/Projetos/Mesa`]: '# Mesa\n\n- [ ] envernizar a mesa\n',
  [`${MAIN}/Painel do quintal`]: vistas('Painel do quintal', `${MAIN}/Projetos`),
  [`${MAIN}/Canteiros`]: '# Canteiros\n\n- [ ] pintar o portão\n- [x] pagar a água\n',
  [`${MAIN}/Projetos/Horta`]: '# Horta\n\n- [ ] semear favas\n'
};
const SPACE_TASKS = ['afiar o formão', 'encomendar tábuas', 'envernizar a mesa'];
const MAIN_TASKS = ['pintar o portão', 'pagar a água', 'semear favas'];

const spaceName = (page) => page.locator('#spaceName');
const views = (page) => page.locator('#preview .vista');
const texts = (loc) => loc.evaluateAll((l) => l.map((x) => x.textContent.trim()));
async function pick(page, name) {
  await page.locator('#spaceBtn').click();
  await page.locator('.popover [role="menuitemradio"]', { hasText: new RegExp(`^${name}$`) }).click();
  await expect(spaceName(page)).toHaveText(name);
}
async function open(page, name) {
  await page.keyboard.press('Control+p');
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expect(page.locator('#docTitle')).toHaveValue(name);
  await expect(views(page)).toHaveCount(3);
}
async function cleanup(request, server) {
  const list = await (await request.get(server.base + '/api/espacos', h(server))).json();
  const mine = list.espacos.find((x) => x.pasta === SPACE);
  if (mine) await request.delete(server.base + '/api/espacos/' + mine.id + '?confirmar=' + enc(SPACE), h(server));
  for (const f of [SPACE, MAIN]) await request.delete(server.base + '/api/pastas/' + enc(f) + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
}

test.beforeAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await cleanup(request, server);
  for (const [path, content] of Object.entries(NOTES)) {
    const r = await request.post(server.base + '/api/docs', { data: { path, content }, ...h(server) });
    expect(r.status(), path).toBe(201);
  }
  expect((await request.post(server.base + `/api/pastas/${SPACE}/espaco`, { data: { on: true }, ...h(server) })).status()).toBe(200);
});
test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await cleanup(request, server);
});

test('vistas num espaço: as tarefas, «from: all» e uma pasta são só desse espaço, e o principal só vê as dele', async ({ page, server }) => {
  await loginOk(page, server);
  // (o menu dos espaços só os tem depois de a lista chegar: abri-lo antes deixava-o só com «Gerir espaços…»)
  await expect(page.locator(`#docList .row[data-path="${MAIN}"]`)).toBeVisible();
  await pick(page, SPACE);
  await open(page, 'Painel da oficina');
  // as tarefas: as do espaço (e nenhuma do principal)
  await expect(views(page).nth(0).locator('.task-text')).toHaveText(SPACE_TASKS, { useInnerText: true });
  expect(await views(page).nth(0).locator('.task-row').evaluateAll((l) => l.map((r) => r.dataset.path))).toEqual([`${SPACE}/Plano da oficina`, `${SPACE}/Plano da oficina`, `${SPACE}/Projetos/Mesa`]);
  // «from: all» é o espaço todo, e a pasta «Projetos» é a de dentro do espaço
  await expect(views(page).nth(1).locator('.wikilink')).toHaveText(['Mesa', 'Painel da oficina', 'Plano da oficina']);
  await expect(views(page).nth(2).locator('.wikilink')).toHaveText(['Mesa']);

  // no principal, a mesma vista só mostra o que é do principal (as notas de outros ficheiros de teste também contam
  // aqui: só se olha para as daqui)
  await pick(page, 'Pessoal');
  await open(page, 'Painel do quintal');
  await expect.poll(() => texts(views(page).nth(0).locator('.task-text'))).toEqual(expect.arrayContaining(MAIN_TASKS));
  const mainTasks = await texts(views(page).nth(0).locator('.task-text'));
  for (const x of SPACE_TASKS) expect(mainTasks, x).not.toContain(x);
  const all = await texts(views(page).nth(1).locator('.wikilink'));
  expect(all).toEqual(expect.arrayContaining(['Canteiros', 'Horta', 'Painel do quintal']));
  for (const x of ['Mesa', 'Painel da oficina', 'Plano da oficina']) expect(all, x).not.toContain(x);
  await expect(views(page).nth(2).locator('.wikilink')).toHaveText(['Horta']);

  // e de volta ao espaço: as tarefas lidas no principal não ficam na vista
  await pick(page, SPACE);
  await open(page, 'Painel da oficina');
  await expect(views(page).nth(0).locator('.task-text')).toHaveText(SPACE_TASKS, { useInnerText: true });
});
