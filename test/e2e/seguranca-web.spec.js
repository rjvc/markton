'use strict';
// O HTML das notas não manda na app: CSP sem eval, sem tapar a interface, sem ids da app, e a cache da app só guarda a app.
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const F = 'SegurancaWeb';
const h = (server) => ({ headers: { Origin: server.base } });

const RICO = [
  '# Rico', '',
  'Fórmula $e^{i\\pi}+1=0$ e bloco:', '', '$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$', '',
  '```js', 'const a = [1, 2, 3].map((x) => x * 2);', '```', '',
  '| A | B |', '|---|---|', '| 1 | 2 |', '',
  '```mermaid', 'flowchart TD', '  A[Início] --> B{Decisão}', '  B -->|sim| C[Fim]', '```', '',
  '```mermaid', 'sequenceDiagram', '  Ana->>Rui: Olá', '  Rui-->>Ana: Olá!', '```', '',
  '```mermaid', 'pie title Partes', '  "A" : 40', '  "B" : 60', '```', '',
  '```mermaid', 'classDiagram', '  Animal <|-- Gato', '  Animal : +int idade', '```', '',
  '```mermaid', 'stateDiagram-v2', '  [*] --> Aberto', '  Aberto --> Fechado', '```', '',
  '```mermaid', 'gantt', '  title Plano', '  dateFormat YYYY-MM-DD', '  section Fase', '  Tarefa :a1, 2026-01-01, 7d', '```', ''
].join('\n');

const HOSTIL = [
  '# Hostil', '',
  '<div id="settingsBtn" class="tapa" style="position:fixed;top:0;left:0;width:100vw;height:100vh;z-index:2147483647;background:red">TAPA TUDO</div>', '',
  '<a id="accountBtn" name="docTitle" href="https://example.com">ligação</a>', '',
  'fim', ''
].join('\n');

// Regista as violações da CSP (evento do browser e mensagens da consola)
async function watchCsp(page) {
  const seen = [];
  page.on('console', (m) => { if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) seen.push(m.text()); });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return async () => [...seen, ...(await page.evaluate(() => window.__csp || []))];
}

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('fórmulas, realce e diagramas desenham-se sem eval (nenhuma violação da CSP), na app, no texto formatado e na página pública', async ({ page, browser, server }) => {
  const violations = await watchCsp(page);
  await loginOk(page, server);
  const csp = (await page.request.get(server.base + '/')).headers()['content-security-policy'];
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toContain('unsafe-eval');
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Rico`, content: RICO }, ...h(server) });
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Rico`));
  const p = page.locator('#preview');
  await expect(p.locator('.katex').first()).toBeAttached();
  await expect(p.locator('.hljs')).toBeAttached();
  await expect(p.locator('.mermaid svg')).toHaveCount(6);
  await expect(p.locator('.render-error')).toHaveCount(0);
  // texto formatado: os mesmos blocos, desenhados dentro do editor (copiados como nós, sem HTML em texto)
  await page.locator('.seg button[data-mode="live"]').click();
  await expect(page.locator('.seg button[data-mode="live"]')).toHaveAttribute('aria-pressed', 'true');
  const ed = page.locator('.editor-pane');
  await expect(ed.locator('.cm-lp-block .mermaid svg').first()).toBeVisible();
  await expect(ed.locator('.cm-lp-block table').first()).toBeVisible();
  await page.locator('.seg button[data-mode="read"]').click();
  await expect(page.locator('.seg button[data-mode="read"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await violations()).toEqual([]);

  // página pública (sem sessão)
  const share = await page.request.post(server.base + '/api/docs/' + encodeURIComponent(`${F}/Rico`) + '/partilhas', { data: { dias: 1 }, ...h(server) });
  const { id } = await share.json();
  const ctx = await browser.newContext();
  const anon = await ctx.newPage();
  const pubViolations = await watchCsp(anon);
  await anon.goto(`${server.base}/p/${id}`);
  await expect(anon.locator('#pubDoc .mermaid svg')).toHaveCount(6);
  await expect(anon.locator('#pubDoc .katex').first()).toBeAttached();
  expect(await pubViolations()).toEqual([]);
  await ctx.close();
});

test('o HTML de uma nota não tapa a app nem usa os ids dos elementos da app', async ({ page, server }) => {
  await loginOk(page, server);
  await page.request.post(server.base + '/api/docs', { data: { path: `${F}/Hostil`, content: HOSTIL }, ...h(server) });
  await page.goto(server.base + '/#' + encodeURIComponent(`${F}/Hostil`));
  const tapa = page.locator('#preview .tapa');
  await expect(tapa).toBeAttached();
  // ids e names do HTML da nota levam prefixo: os da app continuam únicos
  await expect(tapa).toHaveAttribute('id', 'user-content-settingsBtn');
  await expect(page.locator('#preview a[href="https://example.com"]')).toHaveAttribute('name', 'user-content-docTitle');
  for (const id of ['settingsBtn', 'accountBtn', 'docTitle']) expect(await page.evaluate((i) => document.querySelectorAll('#' + i).length, id)).toBe(1);
  // position: fixed fica preso à área da pré-visualização: o que está fora dela continua clicável
  const hit = (sel) => page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return Boolean(top && !top.closest('#preview'));
  }, sel);
  expect(await hit('#settingsBtn')).toBe(true);
  expect(await hit('#docTitle')).toBe(true);
  expect(await hit('.editor-pane .cm-content')).toBe(true);
  const inside = await page.evaluate(() => {
    const pane = document.querySelector('#previewPane').getBoundingClientRect();
    const el = document.querySelector('#preview .tapa');
    // o que se vê do elemento: a caixa dele cortada pela área da pré-visualização
    const top = document.elementFromPoint(pane.left - 5 > 0 ? pane.left - 5 : 1, pane.top + 20);
    return { paneLeft: pane.left, outsideIsNote: Boolean(top && top.closest('#preview')), contain: getComputedStyle(document.querySelector('#previewPane')).contain, el: Boolean(el) };
  });
  expect(inside.contain).toContain('paint');
  expect(inside.outsideIsNote).toBe(false);
  await page.click('#settingsBtn');
  await expect(page.locator('.settings-nav, .settings-link').first()).toBeVisible();
});

test('abrir um endereço da API num separador não fica guardado no lugar da app', async ({ page, server }) => {
  await loginOk(page, server);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
  const shell = () => page.evaluate(async () => {
    const name = (await caches.keys()).find((k) => k.startsWith('markton-app-'));
    const hit = name && await (await caches.open(name)).match('/');
    return hit ? (await hit.text()).slice(0, 15).toLowerCase() : null;
  });
  await expect.poll(shell, { timeout: 15000 }).toBe('<!doctype html>');
  // (voltar à app com ligação repunha a cópia certa: o que conta é o que fica guardado logo a seguir,
  // que é o que abriria sem ligação)
  for (const p of ['/api/docs', '/api/seguranca', '/style.css', '/vendor/purify.min.js']) {
    await page.goto(server.base + p);
    await page.waitForLoadState('load');
    await page.waitForTimeout(400);
    expect(await shell(), p).toBe('<!doctype html>');
  }
  await page.goto(server.base + '/');
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
  expect(await shell()).toBe('<!doctype html>');
  // e nenhuma cache da app ficou com respostas da API
  const leaked = await page.evaluate(async () => {
    const out = [];
    for (const k of (await caches.keys()).filter((n) => n.startsWith('markton-app-') || n.startsWith('markton-vendor-'))) {
      for (const req of await (await caches.open(k)).keys()) if (new URL(req.url).pathname.startsWith('/api/')) out.push(req.url);
    }
    return out;
  });
  expect(leaked).toEqual([]);
});
