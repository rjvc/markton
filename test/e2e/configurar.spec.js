'use strict';
// O assistente do primeiro arranque no browser: um servidor sem AUTH_USER nem AUTH_PASS, o código lido do registo do
// servidor de teste, e os passos todos até à nota de boas-vindas, já com a sessão iniciada. No fim, o assistente está
// concluído: /configurar leva à app e a API dele dá 404.
//
// A língua é a do browser (o locale do contexto: pt-BR dá português, en-US inglês) e cada teste corre em três browsers:
// - num browser novo;
// - num browser que já usou o Markton neste endereço, antes de a pasta de dados ficar vazia (foi o que o dono fez).
//   O service worker dessa versão serve os ficheiros que guardou, e uma versão anterior ao assistente não tinha os
//   textos dele: o assistente mostrava as chaves («configurar.passo», «configurar.rodape»);
// - atrás de um proxy ou CDN que guardou os textos (/i18n/*.js) de uma versão anterior, no endereço sem a versão. Foi
//   o que aconteceu em markton.rint.pt: o Cloudflare guarda os .js e troca o no-cache do servidor por max-age=14400, e
//   o passo do backup mostrava app.restauroGit.url, app.backupGit.testar, configurar.backupGuardar…
// Em cada passo (o código, a conta, o segundo fator com a app autenticadora ou a passkey, o backup e o fim), nas duas
// línguas, nenhum texto no ecrã pode ter a forma de uma chave, nenhum elemento da página (nem os escondidos) pode ter
// ficado com a chave em vez do texto, e nenhum pedido do assistente pode levar um 302 ou um 404 (só a entrada,
// / → /configurar).
const base = require('@playwright/test');
const { startServer, USER, PASS } = require('../helpers/server');
const { startGitServer } = require('../helpers/git-http');
const totp = require('../../lib/totp');

const { expect } = base;
const SEM_CONTA = { AUTH_USER: '', AUTH_PASS: '', WELCOME_LANG: '' };
// (sem distinguir maiúsculas: o innerText vem com o text-transform, e o passo está em maiúsculas: CONFIGURAR.PASSO)
const CHAVE = /\b(configurar|app|erro|ui)\.[a-zA-Z]/i;
const CODIGO = /Setup code \/ código de configuração: ([2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4})/g;

const TEXTOS = {
  'pt-PT': {
    passo: (n) => `Passo ${n} de 5`, nome: 'Português', codigo: 'Escreve o código de configuração', conta: 'Cria a tua conta',
    seguranca: 'Verificação em dois passos', backup: 'Backup (opcional)', fim: 'Tudo pronto', boasVindas: 'Bem-vindo',
    errado: 'Código de configuração errado.', curta: 'pelo menos 12 caracteres', diferentes: 'não são iguais',
    totpOk: 'App autenticadora ativada.', passkeyOk: 'Passkey adicionada.', semUrl: 'Escreve o endereço do repositório.'
  },
  en: {
    passo: (n) => `Step ${n} of 5`, nome: 'English', codigo: 'Enter the setup code', conta: 'Create your account',
    seguranca: 'Two-step verification', backup: 'Backup (optional)', fim: 'All set', boasVindas: 'Welcome',
    errado: 'Wrong setup code.', curta: 'at least 12 characters', diferentes: "don't match",
    totpOk: 'Authenticator app turned on.', passkeyOk: 'Passkey added.', semUrl: 'Write the repository address.'
  }
};

async function codigoDoLog(server) {
  await expect.poll(() => [...server.output().matchAll(CODIGO)].length).toBeGreaterThan(0);
  return [...server.output().matchAll(CODIGO)].at(-1)[1];
}

// Um Markton com conta neste endereço, usado neste browser: entrar instala o service worker, que guarda a app e os
// textos. Na cache fica a versão dos textos de antes do assistente (sem as chaves configurar.*), como num browser que
// usou o Markton antes do #6. Depois, o mesmo endereço (a mesma porta) sem conta e com a pasta de dados vazia.
async function usadoAntes(context) {
  const antigo = await startServer({ env: { WELCOME_LANG: '' } });
  const url = `http://localhost:${antigo.port}`;
  const page = await context.newPage();
  await page.goto(url + '/login');
  await page.fill('#user', USER);
  await page.fill('#pass', PASS);
  await page.click('#submit');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await expect.poll(() => page.evaluate(async () => Boolean(await caches.match('/i18n/en.js') && await caches.match('/i18n/pt-PT.js')))).toBe(true);
  await page.evaluate(async () => {
    const cache = await caches.open((await caches.keys()).find((k) => k.startsWith('markton-app-')));
    for (const f of ['/i18n/en.js', '/i18n/pt-PT.js']) {
      const txt = await (await cache.match(f)).text();
      await cache.put(f, new Response(txt.split('\n').filter((l) => !l.includes('"configurar.')).join('\n'), { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } }));
    }
  });
  await page.close();
  await antigo.stop();
  return startServer({ env: { ...SEM_CONTA, PORT: String(antigo.port) } });
}

// Um proxy ou CDN entre o browser e o servidor, que guardou os textos da versão anterior no endereço deles sem a versão
// (/i18n/en.js): a de markton.rint.pt antes do #9 e do #10, sem as chaves que eles trouxeram (o restauro e o backup
// git, e o botão do passo do backup). Como o Cloudflare, guarda pelo endereço completo: um endereço que ainda não viu
// (/i18n/en.js?v=…) vai ao servidor.
const DEPOIS_DO_8 = /^\s*"(app\.restauroGit\.|app\.backupGit\.|erro\.restauroGit\.|erro\.backupGit\.|configurar\.backupGuardar")/;
async function atrasDeUmCdn(context) {
  await context.route((u) => /^\/i18n\/(en|pt-PT)\.js$/.test(u.pathname) && !u.search, async (route) => {
    const res = await route.fetch();
    const antigo = (await res.text()).split('\n').filter((l) => !DEPOIS_DO_8.test(l)).join('\n');
    await route.fulfill({ response: res, body: antigo, headers: { ...res.headers(), 'cache-control': 'max-age=14400' } });
  });
  return startServer({ env: SEM_CONTA });
}

// Os pedidos que a página fez enquanto esteve no assistente
function registarPedidos(page) {
  const pedidos = [];
  let ativo = true;
  page.on('response', (r) => { if (ativo) pedidos.push({ url: new URL(r.url()), status: r.status(), sw: r.fromServiceWorker(), nav: r.request().isNavigationRequest(), location: r.headers().location }); });
  return {
    parar: () => { ativo = false; },
    falhados: () => pedidos
      .filter((p) => !(p.nav && p.url.pathname === '/' && p.status === 302 && p.location === '/configurar'))
      .filter((p) => p.status === 302 || p.status === 404)
      .map((p) => `${p.status} ${p.sw ? '(service worker) ' : ''}${p.url.pathname}`)
  };
}

// Nada no ecrã (nem no título da página) com a forma de uma chave por traduzir; e nenhum elemento da página, mesmo
// dos passos escondidos, com a chave no lugar do texto (data-i18n="chave" que ficou «chave»)
async function semChaves(page, passo) {
  const linhas = [await page.title(), ...(await page.locator('body').innerText()).split('\n')].filter((l) => CHAVE.test(l));
  expect(linhas, `textos por traduzir no passo «${passo}»`).toEqual([]);
  const porTraduzir = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('*')) {
      for (const a of el.attributes) {
        if (!a.name.startsWith('data-i18n')) continue;
        const alvo = a.name === 'data-i18n' ? el.textContent : el.getAttribute(a.name.slice('data-i18n-'.length));
        if (alvo === a.value) out.push(`${el.id || el.tagName.toLowerCase()}: ${a.value}`);
      }
    }
    return out;
  });
  expect(porTraduzir, `elementos com a chave em vez do texto no passo «${passo}»`).toEqual([]);
}

async function noPasso(page, tx, n, titulo) {
  await expect(page.locator('#setupStep')).toHaveText(tx.passo(n));
  await expect(page.locator('#setupTitle')).toHaveText(titulo);
  await semChaves(page, titulo);
}

// Uma passkey num autenticador virtual do Chromium (com verificação do utilizador, sem pedir nada)
async function autenticadorVirtual(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true }
  });
}

// segundoFator: 'totp' (a app autenticadora, com os códigos de recuperação), 'passkey' ou nada (saltar).
// recarregar: recarrega a página no passo do segundo fator (a conta já existe): o assistente continua nesse passo e pede
// a password, que a página recarregada já não tem.
async function percorrer(page, server, { lingua, mudarPara, segundoFator, recarregar }) {
  const pedidos = registarPedidos(page);
  // qualquer página leva ao assistente, já na língua do browser
  await page.goto(server.base + '/');
  await expect(page).toHaveURL(/\/configurar$/);
  await expect(page.locator('#setupStep')).not.toBeEmpty();
  await semChaves(page, 'código');
  let tx = TEXTOS[lingua];
  await noPasso(page, tx, 1, tx.codigo);
  await expect(page.locator('html')).toHaveAttribute('lang', lingua);
  await expect(page.locator(`#setupLang [data-lingua="${lingua}"]`)).toHaveAttribute('aria-pressed', 'true');

  // a língua muda-se no rodapé (a página recarrega nessa língua, no mesmo passo)
  if (mudarPara) {
    await page.locator(`#setupLang [data-lingua="${mudarPara}"]`).click();
    tx = TEXTOS[mudarPara];
    await noPasso(page, tx, 1, tx.codigo);
    await expect(page.locator('html')).toHaveAttribute('lang', mudarPara);
    await expect(page.locator(`#setupLang [data-lingua="${mudarPara}"]`)).toHaveAttribute('aria-pressed', 'true');
  }

  // 1. O código: diz onde o encontrar
  await expect(page.locator('[data-passo="codigo"]')).toContainText('docker logs markton');
  await expect(page.locator('[data-passo="codigo"]')).toContainText('docker compose logs markton');
  await expect(page.locator('[data-passo="codigo"]')).toContainText('Coolify');
  await page.fill('#setupCode', 'ABCD-EFGH-JKLM');
  await page.click('#codeSubmit');
  await expect(page.locator('#codeError')).toContainText(tx.errado);
  await semChaves(page, 'código errado');
  await page.fill('#setupCode', (await codigoDoLog(server)).toLowerCase());
  await page.click('#codeSubmit');

  // 2. A conta: as mesmas regras da password (12 caracteres ou mais)
  await noPasso(page, tx, 2, tx.conta);
  await page.fill('#newUser', 'dono');
  await page.fill('#newPass', 'curta');
  await page.fill('#newPass2', 'curta');
  await page.click('#accountSubmit');
  await expect(page.locator('#accountError')).toContainText(tx.curta);
  await page.fill('#newPass', 'uma-password-bem-longa');
  await page.fill('#newPass2', 'outra-coisa-qualquer');
  await page.click('#accountSubmit');
  await expect(page.locator('#accountError')).toContainText(tx.diferentes);
  await semChaves(page, 'conta com erros');
  await page.fill('#newPass2', 'uma-password-bem-longa');
  await page.click('#accountSubmit');

  // 3. O segundo fator: opcional (a língua já não se muda: a conta existe)
  await noPasso(page, tx, 3, tx.seguranca);
  await expect(page.locator('#setupLang')).toBeHidden();
  await expect(page.locator('#mfaPassField')).toBeHidden();
  if (recarregar) {
    // a conta existe e a sessão é a do assistente: recarregar volta a este passo, e pede a password
    await page.reload();
    await noPasso(page, tx, 3, tx.seguranca);
    await expect(page.locator('#mfaPassField')).toBeVisible();
    await page.fill('#mfaPass', 'uma-password-bem-longa');
  }
  if (segundoFator === 'totp') {
    await page.click('#useTotp');
    await expect(page.locator('#totpQr svg')).toBeVisible();
    await expect(page.locator('#mfaPassField')).toBeHidden();
    await semChaves(page, 'app autenticadora');
    const secret = (await page.locator('#totpSecret').textContent()).replace(/\s/g, '');
    await page.fill('#totpCode', totp.totp(secret));
    await page.click('#totpSubmit');
    await expect(page.locator('#mfaOk')).toHaveText(tx.totpOk);
    await expect(page.locator('#codesList')).not.toBeEmpty();
    await semChaves(page, 'códigos de recuperação');
    await page.click('#mfaNext');
  } else if (segundoFator === 'passkey') {
    await autenticadorVirtual(page);
    await page.click('#usePasskey');
    await expect(page.locator('#mfaOk')).toHaveText(tx.passkeyOk);
    await expect(page.locator('#codesList')).not.toBeEmpty();
    await semChaves(page, 'passkey');
    await page.click('#mfaNext');
  } else {
    await page.click('#mfaSkip');
  }
  // 4. O backup: o repositório git (opcional); sem endereço, diz o que falta; aqui saltado
  await noPasso(page, tx, 4, tx.backup);
  await expect(page.locator('#backupUrl')).toBeVisible();
  await expect(page.locator('#backupToken')).toHaveAttribute('type', 'password');
  await page.click('#backupTest');
  await expect(page.locator('#backupError')).toHaveText(tx.semUrl);
  await semChaves(page, 'backup sem endereço');
  await page.click('#backupSkip');
  // 5. Pronto
  await noPasso(page, tx, 5, tx.fim);
  pedidos.parar();
  expect(pedidos.falhados(), 'pedidos do assistente com 302 ou 404').toEqual([]);

  // A nota de boas-vindas, já com a sessão iniciada e na língua do assistente
  await page.click('#finish');
  await expect(page.locator('#docTitle')).toHaveValue(tx.boasVindas);
  await expect(page.locator('html')).toHaveAttribute('lang', mudarPara || lingua);
  await assistenteConcluido(page, server);
}

// O assistente acabou: /configurar leva à app (também nesta sessão, a que o fez), e a API dele dá 404
async function assistenteConcluido(page, server) {
  const r = await page.request.get(server.base + '/configurar', { maxRedirects: 0 });
  expect(r.status()).toBe(302);
  expect(r.headers().location).toBe('/');
  await page.goto(server.base + '/configurar');
  await expect(page).toHaveURL(server.base + '/');
  await expect(page.locator('#docTitle, #startPage').first()).toBeVisible();
  for (const p of ['/api/configurar/estado', '/api/configurar/concluir']) expect((await page.request.get(server.base + p)).status(), `GET ${p}`).toBe(404);
  for (const p of ['/api/configurar/codigo', '/api/configurar/conta', '/api/configurar/concluir']) {
    expect((await page.request.post(server.base + p, { headers: { Origin: server.base }, data: {} })).status(), `POST ${p}`).toBe(404);
  }
  expect((await page.request.get(server.base + '/api/session')).status()).toBe(200);
}

// Um servidor novo, sem conta, para cada teste (o assistente só se faz uma vez)
const test = base.test.extend({
  onde: ['novo', { option: true }],
  server: async ({ context, onde }, use) => {
    const srv = onde === 'usado' ? await usadoAntes(context) : onde === 'cdn' ? await atrasDeUmCdn(context) : await startServer({ env: SEM_CONTA });
    await use({ ...srv, base: `http://localhost:${srv.port}` });
    await srv.stop();
  }
});

const ONDE = { novo: 'num browser novo', usado: 'num browser que já usou o Markton neste endereço', cdn: 'atrás de um CDN com os textos de uma versão anterior' };
// Em cada browser, as duas línguas; o segundo fator varia, para cada língua passar pela app autenticadora, pela passkey
// e por saltar
const CASOS = {
  novo: { pt: { segundoFator: 'passkey' }, en: { segundoFator: 'totp', recarregar: true } },
  usado: { pt: { segundoFator: 'totp' }, en: { mudarPara: 'pt-PT' } },
  cdn: { pt: {}, en: { segundoFator: 'passkey' } }
};

for (const onde of Object.keys(ONDE)) {
  test.describe(`browser em pt-BR, ${ONDE[onde]}`, () => {
    // (sem o Accept-Language da configuração: vale o do browser, como para quem o abre)
    test.use({ locale: 'pt-BR', extraHTTPHeaders: {}, onde });

    test(`português: os erros do código e da conta; ${CASOS[onde].pt.segundoFator || 'saltar o segundo fator'}; o backup; a nota de boas-vindas; depois, sem assistente`, async ({ page, server }) => {
      await percorrer(page, server, { lingua: 'pt-PT', ...CASOS[onde].pt });
    });
  });

  test.describe(`browser em en-US, ${ONDE[onde]}`, () => {
    test.use({ locale: 'en-US', extraHTTPHeaders: {}, onde });

    const caso = CASOS[onde].en;
    test(`inglês: ${caso.mudarPara ? 'mudar para português no rodapé, e a conta nasce em português' : caso.segundoFator}${caso.recarregar ? ', recarregando a página a meio' : ''}; depois, sem assistente`, async ({ page, server }) => {
      await percorrer(page, server, { lingua: 'en', ...caso });
      if (caso.segundoFator === 'totp') {
        const sec = await (await page.request.get(server.base + '/api/seguranca')).json();
        expect(sec.totp).toBe(true);
        expect(sec.recoveryLeft).toBe(10);
        // ao voltar a entrar, a password sozinha já não chega
        await page.request.post(server.base + '/api/logout', { headers: { Origin: server.base } });
        const login = await (await page.request.post(server.base + '/api/login', { headers: { Origin: server.base }, data: { user: 'dono', pass: 'uma-password-bem-longa' } })).json();
        expect(login.mfa).toBe(true);
      }
      if (caso.segundoFator === 'passkey') {
        const sec = await (await page.request.get(server.base + '/api/seguranca')).json();
        expect(sec.passkeys.length).toBe(1);
      }
    });
  });
}

// O passo do backup usa a mesma API das Definições (/api/backup/config): testar a ligação (o token errado falha, o
// certo passa), guardar e continuar; o token fica no servidor e nunca volta ao browser, e o backup passa a correr.
// (BACKUP_GIT_ALLOW_PRIVATE: o servidor git de teste está em 127.0.0.1)
base.test.describe('o passo do backup', () => {
  base.test.use({ locale: 'pt-BR', extraHTTPHeaders: {} });
  base.test('testar a ligação, guardar e continuar (o token nunca volta ao browser)', async ({ page }) => {
    const TOKEN = 'ghp_tokenDoAssistente0123456789abcdef';
    const git = await startGitServer({ token: TOKEN });
    const url = git.create('notas');
    const server = await startServer({ env: { ...SEM_CONTA, BACKUP_GIT_ALLOW_PRIVATE: 'true' } });
    const srvBase = `http://localhost:${server.port}`;
    const bodies = [];
    page.on('response', async (r) => { if (new URL(r.url()).pathname.startsWith('/api/')) { try { bodies.push(await r.text()); } catch { /* sem corpo */ } } });
    try {
      await page.goto(srvBase + '/configurar');
      await page.fill('#setupCode', await codigoDoLog(server));
      await page.click('#codeSubmit');
      await page.fill('#newUser', 'dono');
      await page.fill('#newPass', 'uma-password-bem-longa');
      await page.fill('#newPass2', 'uma-password-bem-longa');
      await page.click('#accountSubmit');
      await page.click('#mfaSkip');
      await expect(page.locator('#backupUrl')).toBeVisible();
      await expect(page.locator('#backupPrivado')).toBeVisible();
      // sem endereço, diz o que falta
      await page.click('#backupTest');
      await expect(page.locator('#backupError')).toContainText('Escreve o endereço do repositório');
      // file:// é sempre recusado
      await page.fill('#backupUrl', 'file:///etc');
      await page.click('#backupTest');
      await expect(page.locator('#backupError')).toContainText('https://');
      // o token errado: o repositório recusa
      await page.fill('#backupUrl', url);
      await page.fill('#backupToken', 'token-errado-123456');
      await page.click('#backupTest');
      await expect(page.locator('#backupError')).toContainText('Não foi possível ler o repositório');
      await page.fill('#backupToken', TOKEN);
      await page.click('#backupTest');
      await expect(page.locator('#backupOk')).toContainText('Ligação OK');
      await page.click('#backupSave');
      await expect(page.locator('#finish')).toBeVisible();

      const c = await (await page.request.get(srvBase + '/api/backup/config')).json();
      expect(c).toMatchObject({ fonte: 'app', editavel: true, tokenDefinido: true, intervalo: 10, privados: true });
      expect(c.url).toBe(url);
      expect(c.estado.enabled).toBe(true);
      const r = await (await page.request.post(srvBase + '/api/backup/git', { headers: { Origin: srvBase } })).json();
      expect(r.lastError).toBeNull();
      expect(git.git('notas', 'rev-list', '--count', 'main')).toBe('1');
      for (const b of bodies) expect(b.includes(TOKEN)).toBe(false);
      expect(server.output().includes(TOKEN)).toBe(false);
    } finally {
      await server.stop();
      await git.stop();
    }
  });
});
