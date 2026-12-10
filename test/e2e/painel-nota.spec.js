'use strict';
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'Painel';
const h = (server) => ({ headers: { Origin: server.base } });
const title = (page) => page.locator('#docTitle');
const info = (page) => page.locator('#infoPane');

async function setup(page, server) {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Caminho`, content: '# Caminho\n\nSeis dias a pé. #viagens-painel\n\n## Etapas\n\nUma, duas.\n' }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Lista`, content: 'Ver [[Caminho]].\n' }, ...h(server) });
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Caminho`));
  await expect(title(page)).toHaveValue('Caminho');
}

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('painel «Sobre esta nota»: índice, referências, etiquetas e detalhes; esconde-se e fica memorizado', async ({ page, server }) => {
  await setup(page, server);
  // aberto por omissão em ecrãs largos, com o botão marcado
  await expect(info(page)).toBeVisible();
  await expect(page.locator('#infoBtn')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#outline button')).toHaveText(['Caminho', 'Etapas']);
  await expect(page.locator('#backlinkList li .doc-name')).toHaveText(['Lista']);
  await expect(page.locator('#noteTags .tag-chip')).toHaveText(['#viagens-painel']);
  await expect(page.locator('#noteDetails dt')).toHaveText(['Pasta', 'Alterada', 'Palavras', 'Leitura']);
  await expect(page.locator('#noteDetails dd').first()).toHaveText(F);
  // já não há separador «Índice» na barra lateral
  await expect(page.locator('.tabs [role="tab"]')).toHaveText(['Documentos', 'Etiquetas']);

  // a etiqueta filtra a lista
  await page.locator('#noteTags .tag-chip').click();
  await expect(page.locator('#search')).toHaveValue('#viagens-painel');
  await page.fill('#search', '');

  // esconder: a nota fica com o espaço todo; a escolha mantém-se ao recarregar
  await page.click('#infoBtn');
  await expect(info(page)).toBeHidden();
  await expect(page.locator('#infoBtn')).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(title(page)).toHaveValue('Caminho');
  await expect(info(page)).toBeHidden();
  await page.click('#infoBtn');
  await expect(info(page)).toBeVisible();

  // no início e nas definições não há nota: nem painel nem botão
  await page.click('#homeBtn');
  await expect(info(page)).toBeHidden();
  await expect(page.locator('#infoBtn')).toBeHidden();
});

test('painel «Sobre esta nota» num ecrã estreito: abre por cima e fecha ao escolher um título', async ({ page, server }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await setup(page, server);
  await expect(info(page)).not.toBeInViewport();
  // numa barra estreita o botão está no menu ⋯
  await expect(page.locator('#infoBtn')).toBeHidden();
  await page.click('#moreBtn');
  await page.locator('#moreMenu [data-action="info"]').click();
  await expect(info(page)).toBeInViewport();
  await expect(page.locator('#outline button')).toHaveText(['Caminho', 'Etapas']);
  await page.locator('#outline button', { hasText: 'Etapas' }).click();
  await expect(info(page)).not.toBeInViewport();
  await expect(page.locator('#infoBtn')).toHaveAttribute('aria-pressed', 'false');
});
