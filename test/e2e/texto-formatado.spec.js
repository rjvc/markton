'use strict';
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const DOC = [
  '# Notas',
  '',
  'Primeiro parágrafo com **negrito** e [[Bem-vindo]].',
  '',
  '- [ ] tarefa um',
  '- [x] tarefa dois',
  '',
  '| A | B |',
  '|---|---|',
  '| 1 | 2 |',
  '',
  '$$',
  '\\int_0^1 x\\,dx',
  '$$',
  '',
  'Último parágrafo.',
  ''
].join('\n');

const NAMES = ['Formatado', 'Formatado2'];
const h = (server) => ({ headers: { Origin: server.base } });
const serverText = async (page, server, name) => (await (await page.request.get(server.base + '/api/docs/' + encodeURIComponent(name))).json()).content;

async function openDoc(page, server, name) {
  await page.request.post(server.base + '/api/docs', { data: { path: name, content: DOC }, ...h(server) });
  await page.goto(server.base + '/#' + encodeURIComponent(name));
  await expect(page.locator('#docTitle')).toHaveValue(name);
  await page.locator('.seg button[data-mode="read"]').click();
}

// O servidor de testes é partilhado com outros ficheiros: no fim, apagar o que se criou (e esvaziar o lixo)
test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  for (const name of NAMES) await request.delete(server.base + '/api/docs/' + name, h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('desligado, o Ler é a pré-visualização só de leitura', async ({ page, server }) => {
  await loginOk(page, server);
  await openDoc(page, server, 'Formatado');
  await expect(page.locator('.seg button[data-mode="read"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.seg button[data-mode="live"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#preview h1')).toHaveText('Notas');
  await expect(page.locator('#editorHost')).toBeHidden();
});

test('ligado: escrever em qualquer sítio, com a barra de formatação, e o Markdown fica certo', async ({ page, server }) => {
  await loginOk(page, server);
  await openDoc(page, server, 'Formatado');
  await page.locator('.seg button[data-mode="live"]').click();
  await expect(page.locator('.seg button[data-mode="live"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#preview')).toBeHidden();
  const ed = page.locator('.cm-editor.cm-lp');
  await expect(ed).toBeVisible();
  await expect(page.locator('#toolbar')).toBeHidden(); // o popup de formatação só aparece com texto selecionado
  await expect(page.locator('#fmtBar')).toBeVisible(); // a barra fixa também está no texto formatado

  // Fora da linha do cursor, as marcas escondem-se e os blocos aparecem desenhados
  await page.locator('#docTitle').click();
  await expect(ed.locator('.cm-lp-h1')).toHaveText('Notas');
  await expect(ed.locator('.cm-line', { hasText: 'Primeiro' })).toHaveText('Primeiro parágrafo com negrito e Bem-vindo.');
  await expect(ed.locator('.cm-lp-block table td').first()).toHaveText('1');
  await expect(ed.locator('.cm-lp-math .katex')).toBeVisible();

  // Na linha do cursor vê-se o Markdown
  await ed.locator('.cm-line', { hasText: 'Primeiro' }).click();
  await expect(ed.locator('.cm-line', { hasText: 'Primeiro' })).toContainText('**negrito**');

  // Escrever e formatar (sem seleção: com o atalho)
  await page.keyboard.press('End');
  await page.keyboard.type(' Mais texto');
  await page.keyboard.press('Control+b');
  await page.keyboard.type('forte');
  await expect(page.locator('#status')).toHaveText(/Guardado às/, { timeout: 5000 });
  expect(await serverText(page, server, 'Formatado')).toContain('Primeiro parágrafo com **negrito** e [[Bem-vindo]]. Mais texto**forte**\n');

  // Caixa de tarefa marca-se com um clique
  await ed.locator('.cm-lp-task').first().click();
  await expect(page.locator('#status')).toHaveText(/Guardado às/, { timeout: 5000 });
  expect(await serverText(page, server, 'Formatado')).toContain('- [x] tarefa um\n- [x] tarefa dois');

  // Clicar na tabela desenhada mostra o Markdown dela
  await ed.locator('.cm-lp-block table').click();
  await expect(ed.locator('.cm-lp-tablesrc').first()).toContainText('| A | B |');
});

test('ligado: Ctrl+clique segue [[ligações]]; o modo fica memorizado e desliga-se com Ctrl+Shift+L', async ({ page, server }) => {
  await loginOk(page, server);
  await openDoc(page, server, 'Formatado2');
  await page.locator('.seg button[data-mode="live"]').click();
  await page.reload();
  await expect(page.locator('.seg button[data-mode="live"]')).toHaveAttribute('aria-pressed', 'true'); // memorizado no dispositivo
  await expect(page.locator('.cm-editor.cm-lp')).toBeVisible();
  await page.locator('#docTitle').click();
  await page.locator('.cm-lp-wiki', { hasText: 'Bem-vindo' }).click({ modifiers: ['Control'] });
  await expect(page.locator('#docTitle')).toHaveValue('Bem-vindo');

  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+Shift+L');
  await expect(page.locator('.seg button[data-mode="read"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#preview')).toBeVisible();
  await expect(page.locator('.cm-editor.cm-lp')).toHaveCount(0);
});
