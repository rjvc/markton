'use strict';
// Repor a partir do repositório git de backup, pela app (lib/restauro-git.js), com um servidor git de teste em
// http://127.0.0.1 que pede o token: o servidor A faz o backup git; o servidor B (com BACKUP_GIT_ALLOW_PRIVATE, a
// variável que aceita um repositório na rede local) repõe-no pelas Definições, com o URL e o token escritos na app, e
// fica igual a A. Depois, no servidor A, «Juntar» do repositório configurado (por omissão) não substitui nada. O token
// escrito nunca volta ao browser.
const { test, expect } = require('@playwright/test');
const { loginOk, openSettings } = require('./fixtures');
const { startGitServer } = require('../helpers/git-http');
const { doc, servers, seed, snapshot } = require('./restauro-dados');

const TOKEN = 'ghp_tokenDoBackupGitNoBrowser1234567890';

test('backup git num servidor e «Substituir tudo» noutro pelo repositório; «Juntar» do repositório configurado', async ({ page }) => {
  test.setTimeout(180000);
  const git = await startGitServer({ token: TOKEN });
  const url = git.create('backup');
  const [a, b] = await servers({ BACKUP_GIT_URL: url, BACKUP_GIT_TOKEN: TOKEN, BACKUP_GIT_ALLOW_PRIVATE: 'true' }, { BACKUP_GIT_ALLOW_PRIVATE: 'true' });
  const bodies = [];
  page.on('response', async (r) => {
    if (!new URL(r.url()).pathname.startsWith('/api/')) return;
    try { bodies.push(await r.text()); } catch { /* sem corpo */ }
  });
  try {
    await seed(a);

    // 1) o backup git do servidor A
    await loginOk(page, a);
    const before = await snapshot(page.request, a.base);
    const st = await (await page.request.post(a.base + '/api/backup/git', { headers: { Origin: a.base } })).json();
    expect(st.lastError).toBeNull();

    // 2) o servidor B, com uma nota que vai sair; repõe pelas Definições com o URL e o token escritos
    await page.context().clearCookies();
    await loginOk(page, b);
    expect((await page.request.post(b.base + '/api/docs', { data: { path: 'Local/Antiga', content: 'de antes' }, headers: { Origin: b.base } })).status()).toBe(201);
    await openSettings(page, 'dados');
    await page.click('#restoreGitBtn');
    const form = page.locator('#restoreGitForm');
    await expect(form).toContainText('Escreve o endereço do repositório');
    await page.fill('#restoreGitUrl', url);
    await page.fill('#restoreGitToken', TOKEN);
    await page.click('#restoreGitRead');
    const summary = page.locator('#restoreSummary');
    await expect(summary).toBeVisible({ timeout: 60000 });
    await expect(summary.locator('#restoreCommit')).toContainText(/Último commit [0-9a-f]{12}, de /);
    await expect(summary).toContainText(`${Object.keys(before.docs).length} notas`);
    await expect(summary).toContainText('1 espaço: Trabalho');
    await expect(summary).toContainText('1 ligação pública');
    await page.click('#restoreReplace');
    await page.fill('#dialogInput', 'SUBSTITUIR');
    await page.click('#dialogOk');
    const result = page.locator('#restoreResult');
    await expect(result).toBeVisible();
    await expect(result).toContainText('.restauro-');
    await result.locator('.btn.primary').click();
    await page.waitForLoadState('load');
    await page.locator('body[data-pronta]').waitFor({ state: 'attached' });
    expect(new URL(page.url()).pathname.startsWith('/login')).toBe(false);
    expect(await snapshot(page.request, b.base)).toEqual(before);
    expect((await page.request.get(b.base + doc('Local/Antiga'))).status()).toBe(404);

    // 3) no servidor A, «Juntar» do repositório configurado (o endereço fica vazio): nada é substituído
    await page.context().clearCookies();
    await loginOk(page, a);
    const d = await (await page.request.get(a.base + doc('Casa/Obras/Plano'))).json();
    expect((await page.request.put(a.base + doc('Casa/Obras/Plano'), { data: { content: 'mudado em A', baseUpdated: d.updated }, headers: { Origin: a.base } })).status()).toBe(200);
    await openSettings(page, 'dados');
    await page.click('#restoreGitBtn');
    await expect(form).toContainText('repositório configurado neste servidor');
    await page.click('#restoreGitRead');
    await expect(summary).toBeVisible({ timeout: 60000 });
    await page.click('#restoreMerge');
    await expect(result).toContainText('1 com outro nome');
    await result.locator('.btn.primary').click();
    await page.locator('body[data-pronta]').waitFor({ state: 'attached' });
    expect((await (await page.request.get(a.base + doc('Casa/Obras/Plano'))).json()).content).toBe('mudado em A');
    expect((await (await page.request.get(a.base + doc('Casa/Obras/Plano (2)'))).json()).content).toBe(before.docs['Casa/Obras/Plano'].content);

    // o token nunca voltou ao browser
    expect(bodies.length).toBeGreaterThan(5);
    for (const body of bodies) expect(body.includes(TOKEN)).toBe(false);
  } finally {
    await a.stop();
    await b.stop();
    await git.stop();
  }
});
