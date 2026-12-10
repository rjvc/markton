'use strict';
// Servidor próprio: estes testes ligam a verificação em dois passos, que ficaria ligada para os outros ficheiros
const { ownServerTest, expect, login, loginOk, openSettings, logoutUi, PASS } = require('./fixtures');
const test = ownServerTest();
const totp = require('../../lib/totp');

test.describe.configure({ mode: 'serial' });

let secret;
let codes = [];

test('ativar app autenticadora: QR, código e códigos de recuperação', async ({ page, server }) => {
  await loginOk(page, server);
  await openSettings(page, 'seguranca');
  await expect(page.locator('#settingsPage')).toContainText('Verificação em dois passos');
  await page.click('.sec-row .btn:has-text("Ativar")');
  await page.fill('#dialogInput', PASS);
  await page.keyboard.press('Enter'); // Enter tem de confirmar, não cancelar
  await expect(page.locator('.qr svg')).toBeVisible();
  await page.click('.manual summary');
  secret = (await page.locator('.secret').innerText()).replace(/\s/g, '');
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  // a janela anterior, para o código atual continuar livre para o login a seguir
  await page.fill('.code-input', totp.totp(secret, Date.now() - 30000));
  await page.click('.share-create .btn:has-text("Ativar")');
  await expect(page.locator('.codes')).toBeVisible();
  codes = (await page.locator('.codes').innerText()).trim().split(/\s+/);
  expect(codes).toHaveLength(10);
  for (const c of codes) expect(c).toMatch(/^[a-z2-7]{4}(-[a-z2-7]{4}){3}$/); // 80 bits
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/codigos.png' });
  await page.click('.btn:has-text("Já guardei")');
  await expect(page.locator('#settingsPage')).toContainText('App autenticadora (TOTP)');
});

test('login com app autenticadora', async ({ page, server }) => {
  await login(page, server);
  await expect(page.locator('#mfaForm')).toBeVisible();
  await page.fill('#code', '000000');
  await expect(page.locator('#mfaErrorText')).toHaveText('Código incorreto.');
  await page.fill('#code', totp.totp(secret));
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
});

test('adicionar passkey e entrar com ela (autenticador virtual)', async ({ page, server }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true }
  });
  // entra com código de recuperação? Não: usa TOTP da janela seguinte para não colidir com o teste anterior
  await login(page, server);
  await page.waitForSelector('#mfaForm');
  await page.fill('#code', totp.totp(secret, Date.now() + 30000));
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
  await openSettings(page, 'seguranca');
  await page.click('.sec-sub .btn:has-text("Adicionar passkey")');
  await page.fill('#dialogInput', PASS);
  await page.keyboard.press('Enter');
  await page.fill('#dialogInput', 'Autenticador de teste');
  await page.keyboard.press('Enter');
  await expect(page.locator('#settingsPage')).toContainText('Autenticador de teste');
  await logoutUi(page);
  await page.waitForURL(/\/login/);
  await page.fill('#user', 'teste');
  await page.fill('#pass', PASS);
  await page.click('#submit');
  await expect(page.locator('#passkeyBtn')).toBeVisible();
  await page.click('#passkeyBtn');
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
  await openSettings(page, 'sessoes');
  await expect(page.locator('.sec-row').filter({ hasText: 'esta sessão' })).toContainText('com passkey');
});

test('código de recuperação e terminar a sessão de outro dispositivo', async ({ page, server, browser }) => {
  const other = await browser.newContext();
  const op = await other.newPage();
  await login(op, server);
  await op.click('#useRecovery').catch(() => {});
  await expect(op.locator('#codeLabel')).toHaveText('Código de recuperação');
  await op.fill('#code', codes[0]);
  await op.click('#codeSubmit');
  await op.locator('#startPage:not([hidden]) .start-head').waitFor();
  await expect(op.locator('#toast')).toContainText('Restam 9');
  await login(page, server);
  await page.click('#useRecovery');
  await page.fill('#code', codes[1]);
  await page.click('#codeSubmit');
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
  await openSettings(page, 'seguranca');
  await expect(page.locator('.sec-row').filter({ hasText: 'Códigos de recuperação' })).toContainText('8 por usar');
  await openSettings(page, 'sessoes');
  await page.click('.btn:has-text("Terminar todas as outras sessões")');
  await expect(page.locator('#toast')).toContainText('terminad');
  expect((await op.request.get(server.base + '/api/docs')).status()).toBe(401);
  expect((await page.request.get(server.base + '/api/docs')).status()).toBe(200);
  await other.close();
});

test('lembrar este dispositivo: depois de sair, entra só com a passkey (biometria)', async ({ page, server }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true }
  });
  // login completo (password + código) com "Lembrar este dispositivo"
  await page.goto(server.base + '/login');
  await page.fill('#user', 'teste');
  await page.fill('#pass', PASS);
  await page.check('#remember');
  await page.click('#submit');
  await page.click('#useRecovery');
  await page.fill('#code', codes[2]);
  await page.click('#codeSubmit');
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
  // regista a passkey deste "dispositivo"
  await openSettings(page, 'seguranca');
  await page.click('.sec-sub .btn:has-text("Adicionar passkey")');
  await page.fill('#dialogInput', PASS);
  await page.keyboard.press('Enter');
  await page.fill('#dialogInput', 'Este telemóvel');
  await page.keyboard.press('Enter');
  // espera pela passkey nova na lista (o texto "este dispositivo" já existia antes do registo terminar)
  await expect(page.locator('.sec-row').filter({ hasText: 'Este telemóvel' })).toBeVisible();
  await expect(page.locator('#settingsPage')).toContainText('este dispositivo');
  await logoutUi(page);
  await page.waitForURL(/\/login/);
  // ecrã de desbloqueio: sem password
  await expect(page.locator('#unlockView')).toBeVisible();
  await expect(page.locator('#loginForm')).toBeHidden();
  await page.click('#unlockBtn');
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
  await openSettings(page, 'sessoes');
  await expect(page.locator('.sec-row').filter({ hasText: 'esta sessão' })).toContainText('dispositivo lembrado');
  // sem biometria (utilizador não verificado) é recusado
  await logoutUi(page);
  await page.waitForURL(/\/login/);
  await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
  await page.click('#unlockBtn');
  await expect(page.locator('#unlockErrorText')).not.toBeEmpty();
  // "Entrar com password" continua disponível
  await page.click('#usePassword');
  await expect(page.locator('#loginForm')).toBeVisible();
  expect(errors).toEqual([]);
});
