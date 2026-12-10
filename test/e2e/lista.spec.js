'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, loginOk } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const api = (page, server) => ({
  docs: async () => (await (await page.request.get(server.base + '/api/docs')).json()),
  post: (p, data) => page.request.post(server.base + p, { data, headers: { Origin: server.base } })
});

test('preparar dados', async ({ page, server }) => {
  await loginOk(page, server);
  const a = api(page, server);
  await a.post('/api/pastas', { path: 'Alfa' });
  await a.post('/api/pastas', { path: 'Beta' });
  for (const n of ['Um', 'Dois', 'Tres']) await a.post('/api/docs', { path: 'Alfa/' + n, content: '# ' + n });
  for (const n of ['Solto A', 'Solto B']) await a.post('/api/docs', { path: n, content: '# ' + n });
});

test('menu ⋯ da pasta tem largura do conteúdo', async ({ page, server }) => {
  await loginOk(page, server);
  await page.hover('.folder-row[data-path="Alfa"]');
  await page.click('.row-wrap.folder:has(> [data-path="Alfa"]) .row-act:not(.danger)');
  await expect(page.locator('.popover')).toBeVisible();
  await expect.poll(async () => { const b = await page.locator('.popover').boundingBox(); return Boolean(b && b.width > 180 && b.width < 360); }).toBe(true);
});

test('teclado na lista: setas, abrir/fechar pastas, Enter, letras', async ({ page, server }) => {
  await loginOk(page, server);
  await page.keyboard.press('Control+Shift+E');
  const focused = () => page.evaluate(() => document.activeElement.dataset.path || document.activeElement.className);
  await page.focus('.folder-row[data-path="Alfa"]');
  // → abre a pasta, → outra vez entra nela
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.folder-row[data-path="Alfa"]')).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(focused).toBe('Alfa');
  await page.keyboard.press('ArrowRight');
  await expect.poll(focused).toBe('Alfa/Dois'); // ordem por nome
  await page.keyboard.press('ArrowDown');
  await expect.poll(focused).toBe('Alfa/Tres');
  // ← sobe para a pasta mãe; ← outra vez fecha-a
  await page.keyboard.press('ArrowLeft');
  await expect.poll(focused).toBe('Alfa');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.folder-row[data-path="Alfa"]')).toHaveAttribute('aria-expanded', 'false');
  // letras saltam para o nome
  await page.keyboard.type('so');
  await expect.poll(focused).toBe('Solto A');
  await page.keyboard.press('End');
  await expect.poll(focused).toBe('Solto B');
  // Enter abre; Enter outra vez vai para o editor
  await page.keyboard.press('Enter');
  await expect(page.locator('#docTitle')).toHaveValue('Solto B');
  await page.focus('.doc-row[data-path="Solto B"]:not([data-fav])');
  await page.keyboard.press('Enter');
  await expect(page.locator('.cm-content')).toBeFocused();
});

test('atalhos globais: Ctrl+E, Ctrl+\\, Ctrl+O, Alt+N, ? e F2', async ({ page, server }) => {
  await loginOk(page, server);
  // com uma nota aberta (a app abre na página de início)
  await page.locator('#startPage .start-item').first().click();
  await expect(page.locator('.workspace .cm-content')).toBeVisible();
  await page.locator('.statusbar').click({ position: { x: 300, y: 10 } }); // um sítio sem botões
  await page.evaluate(() => document.activeElement.blur());
  const view = () => page.evaluate(() => document.body.dataset.view);
  const before = await view();
  await page.keyboard.press('Control+e');
  await expect.poll(view).not.toBe(before);
  await page.keyboard.press('Control+\\');
  await expect(page.locator('body')).toHaveClass(/sidebar-collapsed/);
  await page.keyboard.press('Control+\\');
  await expect(page.locator('body')).not.toHaveClass(/sidebar-collapsed/);
  await page.keyboard.press('Control+o');
  await expect(page.locator('#search')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('?');
  await expect(page.locator('.panel-dialog')).toContainText('Atalhos de teclado');
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('F2');
  await expect(page.locator('#docTitle')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+n');
  await expect(page.locator('.inline-edit')).toHaveValue(/^Novo documento/);
  await page.keyboard.press('Escape');
  // no editor, Ctrl+E também funciona; as letras não ativam atalhos
  await page.click('.cm-content');
  await page.keyboard.type('?/');
  await expect(page.locator('.panel-dialog')).toBeHidden();
});

test('seleção múltipla: Ctrl+clique, Shift+clique, mover para pasta', async ({ page, server }) => {
  await loginOk(page, server);
  await page.click('.doc-row[data-path="Solto A"]:not([data-fav])', { modifiers: ['Control'] });
  await page.click('.doc-row[data-path="Solto B"]:not([data-fav])', { modifiers: ['Shift'] });
  await expect(page.locator('#selCount')).toHaveText(/\d+ itens/);
  const n = Number((await page.locator('#selCount').innerText()).split(' ')[0]);
  expect(n).toBeGreaterThanOrEqual(2);
  // ficar só com os dois soltos
  await page.click('#selClose');
  await page.click('.doc-row[data-path="Solto A"]:not([data-fav])', { modifiers: ['Control'] });
  await page.click('.doc-row[data-path="Solto B"]:not([data-fav])', { modifiers: ['Control'] });
  await expect(page.locator('#selCount')).toHaveText('2 itens');
  await page.click('#selMove');
  await page.fill('#dialogInput', 'Beta');
  await page.keyboard.press('Enter');
  await expect(page.locator('#toast')).toContainText('2 itens movidos para Beta');
  const paths = (await api(page, server).docs()).docs.map((d) => d.path);
  expect(paths).toEqual(expect.arrayContaining(['Beta/Solto A', 'Beta/Solto B']));
  await expect(page.locator('#selBar')).toBeHidden();
});

test('arrastar vários de uma vez', async ({ page, server }) => {
  await loginOk(page, server);
  await page.click('.folder-row[data-path="Beta"]');
  await page.click('.doc-row[data-path="Beta/Solto A"]', { modifiers: ['Control'] });
  await page.click('.doc-row[data-path="Beta/Solto B"]', { modifiers: ['Control'] });
  const src = await page.locator('.doc-row[data-path="Beta/Solto A"]').boundingBox();
  await page.mouse.move(src.x + 40, src.y + 15);
  await page.mouse.down();
  await page.mouse.move(src.x + 50, src.y + 25, { steps: 3 });
  await page.waitForTimeout(150);
  const dst = await page.locator('.folder-row[data-path="Alfa"]').boundingBox();
  await page.mouse.move(dst.x + 60, dst.y + 15, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#toast')).toContainText('2 itens movidos para Alfa');
  const paths = (await api(page, server).docs()).docs.map((d) => d.path);
  expect(paths).toEqual(expect.arrayContaining(['Alfa/Solto A', 'Alfa/Solto B']));
});

test('apagar vários pede confirmação e Anular repõe tudo; pasta selecionada leva o conteúdo', async ({ page, server }) => {
  await loginOk(page, server);
  await page.click('#selectBtn');
  await expect(page.locator('#selCount')).toHaveText('Toca para selecionar');
  await page.click('.folder-row[data-path="Alfa"]');
  await page.click('.folder-row[data-path="Beta"]');
  await expect(page.locator('#selCount')).toHaveText('2 itens');
  await page.click('#selDelete');
  await expect(page.locator('#dialogTitle')).toHaveText('Apagar 2 itens?');
  await expect(page.locator('#dialogText')).toContainText('5 documentos dentro');
  await page.click('#dialogOk');
  await expect(page.locator('#toast')).toContainText('2 itens foram para o lixo');
  let d = await api(page, server).docs();
  expect(d.docs.filter((x) => x.path.startsWith('Alfa/'))).toHaveLength(0);
  await page.click('.toast-btn');
  await expect(page.locator('#toast')).toContainText('Tudo reposto');
  d = await api(page, server).docs();
  expect(d.folders).toEqual(expect.arrayContaining(['Alfa', 'Beta']));
  expect(d.docs.filter((x) => x.path.startsWith('Alfa/'))).toHaveLength(5);
});

test('importar pasta: estrutura, imagens relativas e do Obsidian, ignora ocultos', async ({ page, server }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-import-'));
  const root = path.join(dir, 'Viagem');
  fs.mkdirSync(path.join(root, 'img'), { recursive: true });
  fs.mkdirSync(path.join(root, 'Dias'), { recursive: true });
  fs.mkdirSync(path.join(root, '.obsidian'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Roteiro.md'), '# Roteiro\n\n![Foto](img/foto.png)\n\n![[mapa.png]]\n\nVer [[Dia 1]].');
  fs.writeFileSync(path.join(root, 'Dias', 'Dia 1.md'), '# Dia 1\n\n<img src="../img/foto.png" width="200">');
  fs.writeFileSync(path.join(root, 'img', 'foto.png'), PNG);
  fs.writeFileSync(path.join(root, 'img', 'mapa.png'), PNG);
  fs.writeFileSync(path.join(root, '.obsidian', 'config.md'), 'oculto');
  fs.writeFileSync(path.join(root, 'bilhete.pdf'), 'pdf');
  await loginOk(page, server);
  await page.setInputFiles('#importDirInput', root);
  await expect(page.locator('#toast')).toContainText('2 notas importadas', { timeout: 15000 });
  await expect(page.locator('#toast')).toContainText('2 imagens');
  const d = await api(page, server).docs();
  expect(d.docs.map((x) => x.path)).toEqual(expect.arrayContaining(['Viagem/Roteiro', 'Viagem/Dias/Dia 1']));
  expect(d.docs.some((x) => x.path.includes('config'))).toBe(false);
  const roteiro = await (await page.request.get(server.base + '/api/docs/' + encodeURIComponent('Viagem/Roteiro'))).json();
  expect(roteiro.content).toMatch(/!\[Foto\]\(\/media\/[a-f0-9]{32}\.png\)/);
  expect(roteiro.content).toMatch(/!\[mapa\]\(\/media\/[a-f0-9]{32}\.png\)/);
  const dia = await (await page.request.get(server.base + '/api/docs/' + encodeURIComponent('Viagem/Dias/Dia 1'))).json();
  expect(dia.content).toMatch(/<img src="\/media\/[a-f0-9]{32}\.png" width="200">/);
  fs.rmSync(dir, { recursive: true, force: true });
});
