'use strict';
// O repositório de backup configurado na app (Definições › Dados e backup; lib/backup-config.js), com um servidor git
// de teste em http://127.0.0.1 que pede o token (com BACKUP_GIT_ALLOW_PRIVATE: está na rede local): configurar, testar
// a ligação, fazer backup agora, ver o estado e a hora; o token só se escreve e nunca volta ao browser. Com o
// repositório no ambiente do servidor, a app só o mostra.
const { test, expect } = require('@playwright/test');
const { startServer } = require('../helpers/server');
const { startGitServer } = require('../helpers/git-http');
const { loginOk, openSettings } = require('./fixtures');

const TOKEN = 'ghp_tokenDasDefinicoes0123456789abcdef';

test('configurar o repositório nas Definições, testar a ligação e fazer backup agora; o token nunca volta', async ({ page }) => {
  test.setTimeout(120000);
  const git = await startGitServer({ token: TOKEN });
  const url = git.create('notas');
  const other = git.create('outro');
  const srv = await startServer({ env: { BACKUP_GIT_ALLOW_PRIVATE: 'true' } });
  const server = { ...srv, base: `http://localhost:${srv.port}` };
  const bodies = [];
  page.on('response', async (r) => { if (new URL(r.url()).pathname.startsWith('/api/')) { try { bodies.push(await r.text()); } catch { /* sem corpo */ } } });
  const toast = page.locator('#toast');
  try {
    await loginOk(page, server);
    await openSettings(page, 'dados');
    const form = page.locator('#backupForm');
    await expect(form).toContainText('repositório git privado');
    await expect(page.locator('#backupPrivado')).toContainText('BACKUP_GIT_ALLOW_PRIVATE está ligado');
    await expect(page.locator('#backupStatus')).toHaveCount(0);

    // testar: o token errado falha, o certo passa
    await page.fill('#backupUrl', url);
    await page.fill('#backupToken', 'token-errado-123456');
    await page.click('#backupTest');
    await expect(toast).toContainText('Não foi possível ler o repositório');
    await page.fill('#backupToken', TOKEN);
    await page.click('#backupTest');
    await expect(toast).toContainText('Ligação OK');
    // guardar, com outro intervalo
    await page.selectOption('#backupInterval', '30');
    await page.click('#backupSave');
    await expect(toast).toContainText('Repositório de backup guardado');

    // o token fica «definido», sem campo à vista; o estado e «Fazer backup agora» aparecem
    await expect(page.locator('#backupTokenSet')).toContainText('Definido');
    await expect(page.locator('#backupToken')).toBeHidden();
    await expect(page.locator('#backupUrl')).toHaveValue(url);
    await expect(page.locator('#backupInterval')).toHaveValue('30');
    await expect(page.locator('#backupStatus')).toContainText('Ainda não correu');
    await page.click('#backupNow');
    await expect(toast).toContainText('Backup feito');
    await expect(page.locator('#backupStatus')).toContainText(/Último backup .*\(\d.*\d\d:\d\d.*\).*commit [0-9a-f]{7}/);
    expect(git.git('notas', 'rev-list', '--count', 'main')).toBe('1');
    // testar outra vez sem escrever o token: vai o guardado (o mesmo endereço)
    await page.click('#backupTest');
    await expect(toast).toContainText('Ligação OK');

    // mudar o endereço sem escrever o token: pede-o outra vez (o guardado nunca vai para outro endereço)
    await page.fill('#backupUrl', other);
    await page.click('#backupSave');
    await expect(toast).toContainText('escreve outra vez o token');
    await page.click('#backupTokenReplace');
    await page.fill('#backupToken', TOKEN);
    await page.click('#backupSave');
    await expect(toast).toContainText('Repositório de backup guardado');
    await expect(page.locator('#backupUrl')).toHaveValue(other);

    // desligar
    await page.click('#backupOff');
    await expect(toast).toContainText('Backup automático desligado');
    await expect(page.locator('#backupStatus')).toHaveCount(0);
    await expect(page.locator('#backupUrl')).toHaveValue('');

    expect(bodies.length).toBeGreaterThan(5);
    for (const b of bodies) expect(b.includes(TOKEN)).toBe(false);
    expect(srv.output().includes(TOKEN)).toBe(false);
  } finally {
    await srv.stop();
    await git.stop();
  }
});

test('com o repositório no ambiente do servidor, a app mostra-o e não o deixa mudar', async ({ page }) => {
  const git = await startGitServer({ token: TOKEN });
  const url = git.create('notas');
  const srv = await startServer({ env: { BACKUP_GIT_URL: url, BACKUP_GIT_TOKEN: TOKEN, BACKUP_GIT_ALLOW_PRIVATE: 'true', BACKUP_INTERVAL_MIN: '60' } });
  const server = { ...srv, base: `http://localhost:${srv.port}` };
  try {
    await loginOk(page, server);
    await openSettings(page, 'dados');
    await expect(page.locator('#backupForm')).toContainText('Configurado no ambiente do servidor');
    await expect(page.locator('#backupUrl')).toBeDisabled();
    await expect(page.locator('#backupUrl')).toHaveValue(url);
    await expect(page.locator('#backupTokenSet')).toContainText('Definido');
    await expect(page.locator('#backupTokenReplace')).toHaveCount(0);
    await expect(page.locator('#backupInterval')).toHaveValue('60');
    await expect(page.locator('#backupSave')).toHaveCount(0);
    await page.click('#backupTest');
    await expect(page.locator('#toast')).toContainText('Ligação OK');
    const r = await page.request.post(server.base + '/api/backup/config', { data: { url: 'https://github.com/a/b.git', token: 'x' }, headers: { Origin: server.base } });
    expect(r.status()).toBe(409);
    expect((await r.text()).includes(TOKEN)).toBe(false);
  } finally {
    await srv.stop();
    await git.stop();
  }
});
