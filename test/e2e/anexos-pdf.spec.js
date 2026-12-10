'use strict';
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'AnexosPDF';
const h = (server) => ({ headers: { Origin: server.base } });
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('anexar um PDF: fica na nota, vê-se na pré-visualização sem recarregar ao escrever, e no modo ao vivo', async ({ page, server }) => {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Contrato`, content: '# Contrato\n\nVer o anexo.\n' }, ...h(server) });
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Contrato`));
  await expect(page.locator('#docTitle')).toHaveValue('Contrato');
  await page.locator('.seg button[data-mode="split"]').click();
  await page.locator('.editor-pane .cm-content').click();
  await page.keyboard.press('Control+End');

  await page.setInputFiles('#imageInput', { name: 'Proposta final.pdf', mimeType: 'application/pdf', buffer: PDF });
  await expect(page.locator('#toast')).toContainText('PDF inserido.');
  await expect(page.locator('.editor-pane .cm-content')).toContainText(/!\[Proposta final\]\(\/media\/[a-f0-9]{32}\.pdf\)/);

  const box = page.locator('#preview .pdf-embed');
  await expect(box).toHaveCount(1);
  await expect(box.locator('.pdf-name')).toHaveText('Proposta final');
  const src = await box.locator('a.pdf-open').getAttribute('href');
  expect(src).toMatch(/^\/media\/[a-f0-9]{32}\.pdf$/);
  await expect(box.locator('iframe')).toHaveAttribute('src', src + '#view=FitH');
  const res = await page.request.get(server.base + src);
  expect(res.headers()['content-type']).toBe('application/pdf');

  // escrever noutra parte da nota não recarrega o PDF (o mesmo iframe fica no lugar)
  await page.locator('#preview iframe').evaluate((f) => { f.__marca = 1; });
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('Nota: ');
  await expect(page.locator('#preview p').first()).toHaveText('Nota: # Contrato');
  expect(await page.locator('#preview iframe').evaluate((f) => f.__marca)).toBe(1);

  // fica gravado na nota
  await expect(page.locator('#status')).toContainText('Guardado');
  const doc = await page.request.get(server.base + '/api/docs/' + encodeURIComponent(`${F}/Contrato`), h(server)).then((r) => r.json());
  expect(doc.content).toContain(`![Proposta final](${src})`);

  // modo ao vivo: o PDF aparece no editor
  await page.locator('.seg button[data-mode="read"]').click();
  await page.locator('.seg button[data-mode="live"]').click();
  await expect(page.locator('.seg button[data-mode="live"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.editor-pane .cm-lp-pdf iframe')).toHaveAttribute('src', src + '#view=FitH');
});
