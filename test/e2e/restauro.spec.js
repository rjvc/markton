'use strict';
// Backup e reposição pela app, de um servidor para outro (lib/restauro.js): o .zip de «Backup de tudo» do servidor A,
// reposto no servidor B pelas Definições com «Substituir tudo», deixa B igual a A (notas, pastas, espaços, anexos,
// histórico, lixo, favoritos, partilha pública, nota cifrada, configuração) e a sessão de B continua aberta. Largar o
// mesmo .zip na janela e escolher «Juntar» não substitui nada: uma nota diferente entra com outro nome.
const { test, expect } = require('@playwright/test');
const { startServer, client, enc } = require('../helpers/server');
const { loginOk, openSettings } = require('./fixtures');
const C = require('../../public/js/cifra.js');

const FRASE = 'correta bateria cavalo agrafo';
// um PNG de 1×1 de verdade (o browser tem de o conseguir desenhar)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const doc = (p) => '/api/docs/' + enc(p);

async function servers() {
  const a = await startServer();
  const b = await startServer();
  return [{ ...a, base: `http://localhost:${a.port}` }, { ...b, base: `http://localhost:${b.port}` }];
}

// O servidor A: dois espaços (o principal e Trabalho), subpastas, histórico, favorito, partilha, lixo, imagem, PDF,
// nota cifrada e configuração
async function seed(srv) {
  const c = client(srv.base);
  await c.login();
  expect((await c.post('/api/espacos', { nome: 'Trabalho', cor: 'ambar' })).status).toBe(201);
  const img = (await c.request('POST', '/api/media', { body: PNG, headers: { 'Content-Type': 'image/png' } })).data;
  const pdf = (await c.request('POST', '/api/media', { body: PDF, headers: { 'Content-Type': 'application/pdf' } })).data;
  expect((await c.post('/api/docs', { path: 'Casa/Obras/Plano', content: `# Plano\n\n![foto](${img.url})\n\n![PDF](${pdf.url})\n` })).status).toBe(201);
  expect((await c.post('/api/docs', { path: 'Trabalho/Projetos/Relatório', content: '# Relatório v1' })).status).toBe(201);
  for (const v of ['# Relatório v2', '# Relatório v3']) {
    const d = (await c.get(doc('Trabalho/Projetos/Relatório'))).data;
    expect((await c.put(doc('Trabalho/Projetos/Relatório'), { content: v, baseUpdated: d.updated, guardarVersao: true })).status).toBe(200);
  }
  expect((await c.post(doc('Trabalho/Projetos/Relatório') + '/favorito', { on: true })).status).toBe(200);
  const share = (await c.post(doc('Casa/Obras/Plano') + '/partilhas', { dias: 0 })).data;
  expect((await c.post('/api/docs', { path: 'Trabalho/Apagada', content: 'vai para o lixo' })).status).toBe(201);
  expect((await c.del(doc('Trabalho/Apagada'))).status).toBe(200);
  expect((await c.post('/api/docs', { path: 'Trabalho/Cofre', content: 'rascunho' })).status).toBe(201);
  const file = (await C.encrypt('# Cofre\n\nO código é 4242.', FRASE, { path: 'Trabalho/Cofre' })).file;
  expect((await c.put(doc('Trabalho/Cofre'), { content: file, baseUpdated: (await c.get(doc('Trabalho/Cofre'))).data.updated, cifra: 'cifrar' })).status).toBe(200);
  expect((await c.put('/api/config', { diario: 'Jornal', modelos: 'Moldes' })).status).toBe(200);
  return { share, img };
}

// O estado que tem de ficar igual (pedido com a sessão do browser: também prova que ela continua aberta)
async function snapshot(request, base) {
  const get = async (p) => {
    const r = await request.get(base + p);
    expect(r.status(), p).toBe(200);
    return r.json();
  };
  const list = await get('/api/docs');
  const docs = {};
  for (const d of list.docs) docs[d.path] = { content: (await get(doc(d.path))).content, fav: d.fav, cifrada: Boolean(d.cifrada), updated: Math.floor(d.updated) };
  const versions = {};
  for (const p of Object.keys(docs)) versions[p] = (await get(doc(p) + '/historico')).map((v) => v.id);
  return {
    docs, folders: list.folders, versions,
    trash: (await get('/api/lixo')).items.map((i) => ({ trash: i.trash, path: i.path, kind: i.kind })),
    shares: (await get('/api/partilhas')).map((s) => ({ id: s.id, path: s.path })),
    spaces: (await get('/api/espacos')).espacos.map((s) => ({ id: s.id, pasta: s.pasta, nome: s.nome, cor: s.cor })),
    config: await get('/api/config')
  };
}

test('backup pela app e «Substituir tudo» noutro servidor; depois «Juntar» largando o .zip na janela', async ({ page, browser }, testInfo) => {
  test.setTimeout(180000);
  const [a, b] = await servers();
  try {
    const { share } = await seed(a);

    // 1) o backup, descarregado pela própria app no servidor A
    await loginOk(page, a);
    const before = await snapshot(page.request, a.base);
    await openSettings(page, 'dados');
    const download = page.waitForEvent('download');
    await page.locator('.sec-row', { hasText: 'Backup de tudo' }).locator('.btn').click();
    const zipPath = testInfo.outputPath('backup.zip');
    await (await download).saveAs(zipPath);

    // 2) o servidor B, com uma nota que vai sair (fica na cópia .restauro-*)
    await page.context().clearCookies();
    await loginOk(page, b);
    expect((await page.request.post(b.base + '/api/docs', { data: { path: 'Local/Antiga', content: 'de antes' }, headers: { Origin: b.base } })).status()).toBe(201);
    await openSettings(page, 'dados');
    await page.locator('#restoreInput').setInputFiles(zipPath);
    const summary = page.locator('#restoreSummary');
    await expect(summary).toBeVisible();
    await expect(summary).toContainText(`${Object.keys(before.docs).length} notas`);
    await expect(summary).toContainText('1 espaço: Trabalho');
    await expect(summary).toContainText('1 nota cifrada');
    await expect(summary).toContainText(/Backup de .*Markton/);
    // «Substituir tudo» pede a palavra escrita; outra palavra não muda nada
    await page.click('#restoreReplace');
    await page.fill('#dialogInput', 'sim');
    await page.click('#dialogOk');
    await expect(page.locator('#toast')).toContainText('Não é «SUBSTITUIR»');
    expect((await page.request.get(b.base + doc('Local/Antiga'))).status()).toBe(200);
    await page.click('#restoreReplace');
    await page.fill('#dialogInput', 'SUBSTITUIR');
    await page.click('#dialogOk');
    const result = page.locator('#restoreResult');
    await expect(result).toBeVisible();
    await expect(result).toContainText('.restauro-');
    await result.locator('.btn.primary').click();
    await page.waitForLoadState('load');
    await page.locator('body[data-pronta]').waitFor({ state: 'attached' });
    // a sessão continua aberta (não voltou ao login) e fica tudo igual
    expect(new URL(page.url()).pathname.startsWith('/login')).toBe(false);
    expect(await snapshot(page.request, b.base)).toEqual(before);
    expect((await page.request.get(b.base + doc('Local/Antiga'))).status()).toBe(404);

    // a imagem aparece na nota
    await page.goto(b.base + '/#' + encodeURIComponent('Casa/Obras/Plano'));
    await expect(page.locator('#docTitle')).toHaveValue('Plano');
    await page.locator('.seg button[data-mode="read"]').click();
    const foto = page.locator('#preview img[alt="foto"]');
    await expect(foto).toBeVisible();
    await expect.poll(() => foto.evaluate((im) => im.complete && im.naturalWidth)).toBe(1);
    // a nota cifrada abre com a mesma frase-passe
    await page.goto(b.base + '/#' + encodeURIComponent('Trabalho/Cofre'));
    await expect(page.locator('#lockPane')).toBeVisible();
    await page.fill('#lockInput', FRASE);
    await page.click('#lockBtn');
    await expect(page.locator('.editor-pane .cm-content')).toContainText('O código é 4242.');
    // a partilha pública funciona sem sessão
    const anon = await browser.newPage();
    await anon.goto(b.base + '/p/' + share.id);
    await expect(anon.locator('body')).toContainText('Plano');
    await anon.close();

    // 3) «Juntar», largando o mesmo .zip na janela: nada é substituído
    const d = await (await page.request.get(b.base + doc('Casa/Obras/Plano'))).json();
    expect((await page.request.put(b.base + doc('Casa/Obras/Plano'), { data: { content: 'mudado em B', baseUpdated: d.updated }, headers: { Origin: b.base } })).status()).toBe(200);
    await page.goto(b.base + '/');
    await page.locator('body[data-pronta]').waitFor({ state: 'attached' });
    const bytes = require('node:fs').readFileSync(zipPath).toString('base64');
    await page.evaluate((b64) => {
      const raw = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([raw], 'markton-backup.zip', { type: 'application/zip' }));
      window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, bytes);
    await expect(summary).toBeVisible();
    await page.click('#restoreMerge');
    await expect(result).toContainText('1 nota reposta');
    await expect(result).toContainText('1 com outro nome');
    await result.locator('.btn.primary').click();
    await page.locator('body[data-pronta]').waitFor({ state: 'attached' });
    expect((await (await page.request.get(b.base + doc('Casa/Obras/Plano'))).json()).content).toBe('mudado em B');
    expect((await (await page.request.get(b.base + doc('Casa/Obras/Plano (2)'))).json()).content).toBe(before.docs['Casa/Obras/Plano'].content);
    // e outra vez, pelas Definições: mais uma cópia com outro nome, e nada substituído
    await openSettings(page, 'dados');
    await page.locator('#restoreInput').setInputFiles(zipPath);
    await page.click('#restoreMerge');
    await expect(result).toContainText('1 com outro nome');
    await result.locator('.btn.primary').click();
    await page.locator('body[data-pronta]').waitFor({ state: 'attached' });
    expect((await page.request.get(b.base + doc('Casa/Obras/Plano (3)'))).status()).toBe(200);
    expect((await (await page.request.get(b.base + doc('Casa/Obras/Plano'))).json()).content).toBe('mudado em B');
    const after = await snapshot(page.request, b.base);
    for (const p of Object.keys(before.docs)) if (p !== 'Casa/Obras/Plano') expect(after.docs[p]).toEqual(before.docs[p]);
  } finally {
    await a.stop();
    await b.stop();
  }
});
