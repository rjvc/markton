'use strict';
const { test, expect, loginOk } = require('./fixtures');

const post = (page, server, p, data) => page.request.post(server.base + p, { data, headers: { Origin: server.base } });
const docs = async (page, server) => (await (await page.request.get(server.base + '/api/docs')).json()).docs;

test('abrir um documento não altera a data de edição', async ({ page, server }) => {
  await loginOk(page, server);
  const samples = {
    'Simples': '# Simples\n\ntexto',
    'Windows': '# Windows\r\n\r\nlinha 1\r\nlinha 2\r\n',
    'Sem titulo': 'só texto',
    'Nome Diferente': '# Outro título\n\nx',
    'Com BOM': '﻿# Com BOM\n\nx'
  };
  // Numa pasta própria: o servidor é partilhado pelos testes do mesmo worker (não mexe na ordem da raiz)
  await post(page, server, '/api/pastas', { path: 'Abrir' });
  for (const [n, c] of Object.entries(samples)) await post(page, server, '/api/docs', { path: 'Abrir/' + n, content: c });
  await page.reload();
  await page.click('.folder-row[data-path="Abrir"]');
  const before = Object.fromEntries((await docs(page, server)).map((d) => [d.path, d.updated]));
  for (const n of Object.keys(samples)) {
    await page.click(`.doc-row[data-path="Abrir/${n}"]:not([data-fav])`);
    await expect(page.locator('#docTitle')).toHaveValue(n);
    await page.waitForTimeout(2500);
  }
  const after = Object.fromEntries((await docs(page, server)).map((d) => [d.path, d.updated]));
  expect(after).toEqual(before);
});
