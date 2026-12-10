'use strict';
// Backup e reposição pela app, de um servidor para outro (lib/restauro.js): o .zip de «Backup de tudo» do servidor A,
// reposto no servidor B pelas Definições com «Substituir tudo», deixa B igual a A (notas, pastas, espaços, anexos,
// histórico, lixo, favoritos, partilha pública, nota cifrada, configuração) e a sessão de B continua aberta. Largar o
// mesmo .zip na janela e escolher «Juntar» não substitui nada: uma nota diferente entra com outro nome.
const { test, expect } = require('@playwright/test');
const { loginOk, openSettings } = require('./fixtures');
const { FRASE, doc, servers, seed, snapshot } = require('./restauro-dados');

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
