'use strict';
const { test, expect, loginOk } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const page$ = (page) => page.locator('#settingsPage');

test('definições: uma página com secções, Ctrl+, , endereço próprio e opções que se aplicam logo', async ({ page, server }) => {
  await loginOk(page, server);

  // Ctrl+, abre na primeira secção
  await page.keyboard.press('Control+,');
  await expect(page$(page)).toBeVisible();
  await expect(page.locator('.workspace')).toBeHidden();
  await expect(page.locator('#docTitle')).toHaveAttribute('placeholder', 'Definições');
  await expect(page.locator('.settings-head h2')).toHaveText('Aparência');
  await expect(page).toHaveURL(/#\/definicoes\/aparencia$/);
  await expect(page.locator('.settings-link')).toHaveText(['Aparência', 'Editor e leitura', 'Modelos e diário', 'Espaços', 'Conta e segurança', 'Partilhas', 'Sessões', 'Integrações', 'Dados e backup', 'Sem ligação', 'Lixo', 'Atalhos de teclado', 'Sobre']);

  // tema: aplica-se logo e diz onde vale
  const theme = page.locator('.set-row', { hasText: 'Tema' });
  await expect(theme.locator('.scope')).toHaveText('Neste dispositivo');
  await theme.locator('.choice button', { hasText: 'Escuro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('.set-row', { hasText: 'Tema' }).locator('.choice button', { hasText: 'Claro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // cor de destaque: aplica-se logo, tem um tom para o claro e outro para o escuro, e fica memorizada
  const nib = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--nib').trim());
  const swatch = (name) => page.locator('.set-row', { hasText: 'Cor de destaque' }).getByRole('radio', { name });
  await expect(swatch('Verde')).toHaveAttribute('aria-checked', 'true');
  await expect.poll(nib).toBe('#1F6B4A');
  await swatch('Azul').click();
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'azul');
  await expect(swatch('Azul')).toHaveAttribute('aria-checked', 'true');
  await expect.poll(nib).toBe('#2B50E0');
  // cada amostra mostra a sua cor, não a que está escolhida
  await expect(swatch('Vermelho')).toHaveCSS('background-color', 'rgb(186, 46, 27)');
  await page.locator('.set-row', { hasText: 'Tema' }).locator('.choice button', { hasText: 'Escuro' }).click();
  await expect.poll(nib).toBe('#8FA8FF');
  await expect(swatch('Vermelho')).toHaveCSS('background-color', 'rgb(240, 144, 127)');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'azul');
  await expect.poll(nib).toBe('#8FA8FF');
  await page.locator('.set-row', { hasText: 'Tema' }).locator('.choice button', { hasText: 'Claro' }).click();
  await swatch('Verde').click();
  await expect(page.locator('html')).not.toHaveAttribute('data-accent', /.+/);
  await expect.poll(nib).toBe('#1F6B4A');

  // editor e leitura: interruptores e escolhas
  await page.click('.settings-link[data-section="editor"]');
  await expect(page.locator('.settings-head h2')).toHaveText('Editor e leitura');
  const sort = page.locator('.set-row', { hasText: 'Ordenar por' });
  await sort.locator('.choice button', { hasText: 'Data de alteração' }).click();
  await expect(page.locator('#sortBtn')).toContainText('Data');
  await page.locator('.set-row', { hasText: 'Ordenar por' }).locator('.choice button', { hasText: 'Nome' }).click();
  const list = () => page.locator('.set-row', { hasText: 'Mostrar a lista' }).locator('.switch');
  await expect(list()).toHaveAttribute('aria-checked', 'true');
  await list().click();
  await expect(page.locator('body')).toHaveClass(/sidebar-collapsed/);
  await list().click();
  await expect(page.locator('body')).not.toHaveClass(/sidebar-collapsed/);

  // endereço próprio: abre direto na secção (também depois de recarregar)
  await page.goto(server.base + '/#/definicoes/dados');
  await expect(page.locator('.settings-head h2')).toHaveText('Dados e backup');
  await expect(page$(page)).toContainText('Backup de tudo (.zip)');
  await expect(page$(page)).toContainText('Backup automático (GitHub)');
  await expect(page$(page)).toContainText('Imagens e PDF sem uso');
  const download = page.waitForEvent('download');
  await page.locator('.sec-row', { hasText: 'Backup de tudo' }).locator('.btn').click();
  expect((await download).suggestedFilename()).toMatch(/^markton-backup-\d{4}-\d\d-\d\d\.zip$/);

  // sessões e atalhos
  await page.click('.settings-link[data-section="sessoes"]');
  await expect(page.locator('.sec-row', { hasText: 'esta sessão' })).toBeVisible();
  await page.click('.settings-link[data-section="atalhos"]');
  await expect(page$(page)).toContainText('Abrir rápido');

  // o menu ⋯ ficou só com o documento; o resto está no menu da conta
  await page.locator('.start-item, .doc-row').first().click();
  await expect(page$(page)).toBeHidden();
  await expect(page.locator('.workspace')).toBeVisible();
  await page.click('#moreBtn');
  for (const a of ['trash', 'security', 'theme', 'shortcuts', 'backup']) await expect(page.locator(`#moreMenu [data-action="${a}"]`)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.click('#accountBtn');
  await expect(page.locator('.popover button')).toHaveText(['Definições', 'Conta e segurança', 'Lixo', 'Tema escuro', 'Atalhos de teclado', 'Terminar sessão']);
  await page.click('.popover button:has-text("Conta e segurança")');
  await expect(page.locator('.settings-head h2')).toHaveText('Conta e segurança');
  await expect(page$(page)).toContainText('Verificação em dois passos');
});

test('definições (fase 2): tema automático, letra, largura, abrir na última nota, sem ligação, espaço e sobre', async ({ page, server }) => {
  const h = { headers: { Origin: server.base } };
  await loginOk(page, server);
  await page.request.post(server.base + '/api/docs', { data: { path: 'Ultima aberta', content: '# Última\n' }, ...h });

  // tema automático segue o sistema
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(server.base + '/#/definicoes/aparencia');
  const row = (t) => page.locator('.set-row', { hasText: t });
  await row('Tema').locator('.choice button', { hasText: 'Automático' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  // e fica depois de recarregar (aplicado antes do primeiro desenho)
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(row('Tema').locator('.choice button.on')).toHaveText('Automático');
  await row('Tema').locator('.choice button', { hasText: 'Claro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // letra e largura: variáveis CSS, também depois de recarregar
  const cssVar = (v) => page.evaluate((x) => document.documentElement.style.getPropertyValue(x), v);
  await row('Tamanho da letra').locator('.choice button', { hasText: 'Grande' }).first().click();
  await expect.poll(() => cssVar('--text-scale')).toBe('1.1');
  await row('Largura do texto').locator('.choice button', { hasText: 'Estreita' }).click();
  await expect.poll(() => cssVar('--measure')).toBe('680px');
  await page.reload();
  await expect.poll(() => cssVar('--text-scale')).toBe('1.1');
  await expect.poll(() => cssVar('--measure')).toBe('680px');
  await row('Tamanho da letra').locator('.choice button', { hasText: 'Normal' }).click();
  await row('Largura do texto').locator('.choice button', { hasText: 'Normal' }).click();
  await expect.poll(() => cssVar('--text-scale')).toBe('');

  // ao abrir: a última nota
  await page.goto(server.base + '/#' + encodeURIComponent('Ultima aberta'));
  await expect(page.locator('#docTitle')).toHaveValue('Ultima aberta');
  await page.goto(server.base + '/#/definicoes/editor');
  await row('Mostrar').locator('.choice button', { hasText: 'Última nota aberta' }).click();
  await page.goto(server.base + '/');
  await expect(page.locator('#docTitle')).toHaveValue('Ultima aberta');
  await page.goto(server.base + '/#/definicoes/editor');
  await row('Mostrar').locator('.choice button', { hasText: 'Página de início' }).click();
  await page.goto(server.base + '/');
  await expect(page.locator('#startPage')).toBeVisible();

  // sem ligação: estado, interruptor da cópia
  await page.goto(server.base + '/#/definicoes/sem-ligacao');
  await expect(page.locator('.badge.ok')).toHaveText('Online');
  await expect(row('Por enviar')).toContainText('Nada por enviar.');
  const copy = () => row('Guardar todas as notas').locator('.switch');
  await expect(copy()).toHaveAttribute('aria-checked', 'true');
  await copy().click();
  await expect(copy()).toHaveAttribute('aria-checked', 'false');
  expect(await page.evaluate(() => localStorage.getItem('markton:copia-offline'))).toBe('0');
  await copy().click();

  // dados: espaço no servidor
  await page.click('.settings-link[data-section="dados"]');
  await expect(page.locator('.stat', { hasText: 'Notas' })).toContainText(/\d+ notas?/);
  await expect(page.locator('.stat')).toHaveCount(5);

  // sobre: versão
  await page.click('.settings-link[data-section="sobre"]');
  await expect(row('Versão')).toContainText(/[a-f0-9]{12}/);
  await expect(row('Servidor')).toContainText('Node v');
  await page.request.delete(server.base + '/api/docs/' + encodeURIComponent('Ultima aberta'), h);
});

test('definições (fase 3): partilhas de todas as notas e modelos/diário em todos os dispositivos', async ({ page, server }) => {
  const h = { headers: { Origin: server.base } };
  await loginOk(page, server);
  // O servidor é o mesmo dos outros ficheiros que correm neste worker: as ligações que tenham deixado não contam aqui
  for (const s of await (await page.request.get(server.base + '/api/partilhas')).json()) await page.request.delete(server.base + '/api/partilhas/' + s.id, h);
  for (const [p, c] of [['Partilhada A', '# A'], ['Partilhada B', '# B'], ['Coisas/Modelos/Dia', '# Jornal de {{data}}\n\nmodelo escolhido']]) {
    await page.request.post(server.base + '/api/docs', { data: { path: p, content: c }, ...h });
  }
  for (const p of ['Partilhada A', 'Partilhada B']) await page.request.post(server.base + '/api/docs/' + encodeURIComponent(p) + '/partilhas', { data: { dias: 7 }, ...h });

  // partilhas: todas numa lista; revogar com dois cliques; abrir a nota
  await page.goto(server.base + '/#/definicoes/partilhas');
  const rows = page.locator('.share-row');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('#settingsPage .share-intro')).toContainText('2 ligações públicas ativas em 2 notas');
  const revoke = rows.filter({ hasText: 'Partilhada A' }).locator('.btn', { hasText: 'Revogar' });
  await revoke.click();
  await expect(rows).toHaveCount(2); // o primeiro clique só arma
  await rows.filter({ hasText: 'Partilhada A' }).locator('.btn.confirming').click();
  await expect(rows).toHaveCount(1);
  expect((await (await page.request.get(server.base + '/api/partilhas')).json()).map((x) => x.path)).toEqual(['Partilhada B']);
  await rows.locator('.share-doc').click();
  await expect(page.locator('#docTitle')).toHaveValue('Partilhada B');

  // modelos e diário: valem no servidor (em todos os dispositivos); repõe no fim, mesmo se falhar
  try { await templatesAndDaily(page, server); } finally {
    await page.request.put(server.base + '/api/config', { data: { modelos: 'Modelos', diario: 'Diário', modeloDiario: '' }, ...h });
  }
  await page.request.delete(server.base + '/api/partilhas/' + (await (await page.request.get(server.base + '/api/partilhas')).json())[0].id, h);
  for (const p of ['Partilhada A', 'Partilhada B', 'Coisas/Modelos/Dia']) await page.request.delete(server.base + '/api/docs/' + encodeURIComponent(p), h);
});

async function templatesAndDaily(page, server) {
  const h = { headers: { Origin: server.base } };
  await page.goto(server.base + '/#/definicoes/modelos');
  const row = (t) => page.locator('.set-row', { hasText: t });
  await expect(row('Pasta dos modelos').locator('.scope')).toHaveText('Em todos os dispositivos');
  await row('Pasta dos modelos').locator('input').fill('Coisas/Modelos');
  await row('Pasta dos modelos').locator('button', { hasText: 'Guardar' }).click();
  await expect(row('Pasta dos modelos')).toContainText('1 modelo agora');
  await row('Pasta do diário').locator('input').fill('Jornal');
  await row('Pasta do diário').locator('button', { hasText: 'Guardar' }).click();
  await expect(row('Pasta do diário')).toContainText('Jornal/');
  await expect(row('Pasta do diário').locator('input')).toHaveValue('Jornal');
  await expect(row('Modelo da nota do dia').locator('option[value="Coisas/Modelos/Dia"]')).toHaveCount(1);
  await row('Modelo da nota do dia').locator('select').selectOption('Coisas/Modelos/Dia');
  await expect(row('Modelo da nota do dia').locator('select')).toHaveValue('Coisas/Modelos/Dia');
  await expect.poll(async () => (await (await page.request.get(server.base + '/api/config')).json()).modeloDiario).toBe('Coisas/Modelos/Dia');
  // a mesma pasta para as duas coisas é recusada
  await row('Pasta do diário').locator('input').fill('coisas/modelos');
  await row('Pasta do diário').locator('button', { hasText: 'Guardar' }).click();
  await expect(page.locator('.toast')).toContainText('pastas diferentes');

  // nota do dia: na pasta e com o modelo escolhidos
  await page.click('#dailyBtn');
  await expect(page.locator('#docTitle')).toHaveValue(/^\d{4}-\d\d-\d\d$/);
  const today = await page.locator('#docTitle').inputValue();
  const doc = await (await page.request.get(server.base + '/api/docs/' + encodeURIComponent('Jornal/' + today))).json();
  expect(doc.content).toContain('# Jornal de ' + today);
  expect(doc.content).toContain('modelo escolhido');
  await page.request.delete(server.base + '/api/docs/' + encodeURIComponent('Jornal/' + today), h);
}
