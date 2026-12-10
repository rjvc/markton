'use strict';
// Copiar código: o botão nos blocos ``` e no ```código``` no meio do texto (no Ler e no Formatado), e o `código` com
// uma crase que no Ler se copia com um clique. Com o navigator.clipboard (localhost é um contexto seguro) e sem ele
// (http simples: textarea escondida + document.execCommand('copy')).
const { test, expect, loginOk, USER, PASS } = require('./fixtures');

test.describe.configure({ mode: 'serial' });

const DOC = [
  '# Copiar',
  '',
  'Texto com `x` e ```123``` no meio.',
  '',
  '```js',
  'const a = 1;',
  'console.log(a);',
  '```',
  '',
  '```',
  'sem língua',
  '  linha dois',
  '```',
  '',
  '```bash',
  'echo um',
  '```',
  '',
  'Fim.',
  ''
].join('\n');
const JS = 'const a = 1;\nconsole.log(a);';
const PLAIN = 'sem língua\n  linha dois';
const ONE = 'echo um';

const NAME = 'Copiar código';
const h = (server) => ({ headers: { Origin: server.base } });

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/docs/' + encodeURIComponent(NAME), h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

async function openDoc(page, server, mode) {
  await page.request.post(server.base + '/api/docs', { data: { path: NAME, content: DOC }, ...h(server) });
  await page.goto(server.base + '/#' + encodeURIComponent(NAME));
  await expect(page.locator('#docTitle')).toHaveValue(NAME);
  await page.locator(`.seg button[data-mode="${mode}"]`).click();
  await expect(page.locator(`.seg button[data-mode="${mode}"]`)).toHaveAttribute('aria-pressed', 'true');
}
// (no Windows, a área de transferência do sistema devolve as mudanças de linha como \r\n)
// A pré-visualização pode voltar a ser desenhada logo depois de abrir a nota (ao sincronizar quando a janela ganha o
// foco), e com isso o foco do teclado perdia-se: espera-se que fique quieta meio segundo
const previewSettled = (page) => page.evaluate(() => new Promise((resolve) => {
  let timer = setTimeout(done, 500);
  const obs = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(done, 500); });
  function done() { obs.disconnect(); resolve(); }
  obs.observe(document.querySelector('#preview'), { childList: true });
}));
const clipboard = async (page) => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
const setClipboard = (page, s) => page.evaluate((v) => navigator.clipboard.writeText(v), s);

// Sem navigator.clipboard (como por http simples): regista o que o execCommand('copy') copiava
async function withoutClipboard(page, { execOk = true } = {}) {
  await page.addInitScript((ok) => {
    Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined, configurable: true });
    window.__copias = [];
    const orig = document.execCommand.bind(document);
    document.execCommand = (cmd, ...rest) => {
      if (cmd !== 'copy') return orig(cmd, ...rest);
      const a = document.activeElement;
      window.__copias.push(a && a.tagName === 'TEXTAREA' ? a.value.slice(a.selectionStart, a.selectionEnd) : String(window.getSelection()));
      return ok;
    };
  }, execOk);
}
const copias = (page) => page.evaluate(() => window.__copias);

// O editor do texto formatado que está à vista
const cmState = (page) => page.evaluate(() => {
  const dom = [...document.querySelectorAll('.cm-editor.cm-lp')].find((e) => e.offsetParent);
  const v = window.CM.EditorView.findFromDOM(dom);
  return { doc: v.state.doc.toString(), anchor: v.state.selection.main.anchor, head: v.state.selection.main.head };
});

test.describe('com o navigator.clipboard', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('Ler: os blocos (com e sem língua, de uma linha) e o ```123``` copiam o texto exato; o `x` não tem botão', async ({ page, server }) => {
    await loginOk(page, server);
    await openDoc(page, server, 'read');
    const blocks = page.locator('#preview .code-block');
    await expect(blocks).toHaveCount(3);
    await expect(blocks.nth(0).locator('.lang')).toHaveText('js');
    await expect(blocks.nth(1).locator('.lang')).toHaveText('texto');
    await expect(blocks.nth(2).locator('.lang')).toHaveText('bash');
    const btn = blocks.nth(0).locator('button.code-copy');
    await expect(btn).toHaveAttribute('aria-label', 'Copiar código');

    await btn.click();
    expect(await clipboard(page)).toBe(JS);
    await expect(btn).toHaveText('Copiado');
    await expect(page.locator('.code-copy-status[aria-live="polite"]')).toHaveText('Código copiado');
    await expect(btn).toHaveText('Copiar', { timeout: 4000 });

    await blocks.nth(1).locator('button.code-copy').click();
    expect(await clipboard(page)).toBe(PLAIN);
    await blocks.nth(2).locator('button.code-copy').click();
    expect(await clipboard(page)).toBe(ONE);

    // ```123``` no meio do texto: um botão pequeno, na mesma linha, que copia só o 123
    const p = page.locator('#preview p', { hasText: 'Texto com' });
    await expect(p.locator('.code-copy')).toHaveCount(1);
    const inline = p.locator('.code-inline-copy .code-copy-inline');
    await expect(inline).toHaveAttribute('aria-label', 'Copiar código');
    const [lineBox, btnBox, codeBox] = [await p.boundingBox(), await inline.boundingBox(), await p.locator('.code-inline-copy code').boundingBox()];
    expect(btnBox.height).toBeLessThan(lineBox.height + 1); // não parte a linha
    expect(Math.abs(btnBox.y + btnBox.height / 2 - (codeBox.y + codeBox.height / 2))).toBeLessThan(6);
    await inline.click();
    expect(await clipboard(page)).toBe('123');
    await expect(inline).toHaveAttribute('data-msg', 'Copiado');

    // `x`: sem botão
    const x = p.locator('code', { hasText: /^x$/ });
    await expect(x).toHaveClass(/code-click/);
    await expect(x.locator('xpath=following-sibling::*[1][contains(@class,"code-copy")]')).toHaveCount(0);
    await expect(page.locator('#preview .code-copy')).toHaveCount(4);
  });

  test('Ler: o `x` copia-se com um clique; duplo e triplo clique só selecionam e não copiam', async ({ page, server }) => {
    await loginOk(page, server);
    await openDoc(page, server, 'read');
    const x = page.locator('#preview p code.code-click', { hasText: /^x$/ });
    await expect(x).toHaveAttribute('title', 'Clicar para copiar');
    await expect(x).toHaveAttribute('aria-label', 'Copiar código: x');
    await expect(x).toHaveCSS('cursor', 'pointer');

    await setClipboard(page, 'antes');
    await x.dblclick();
    await page.waitForTimeout(800);
    expect(await clipboard(page)).toBe('antes');
    expect(await page.evaluate(() => String(window.getSelection()).trim())).toBe('x');
    await expect(page.locator('.seg button[data-mode="read"]')).toHaveAttribute('aria-pressed', 'true');
    await x.click({ clickCount: 3 });
    await page.waitForTimeout(800);
    expect(await clipboard(page)).toBe('antes');
    expect(await page.evaluate(() => String(window.getSelection()))).toContain('Texto com');

    await page.evaluate(() => window.getSelection().removeAllRanges());
    await x.click();
    await expect.poll(() => clipboard(page)).toBe('x');
    await expect(x).toHaveAttribute('data-msg', 'Copiado');
    await expect(page.locator('.code-copy-status')).toHaveText('Código copiado');
  });

  test('Ler: com o teclado, Tab até ao botão e Enter', async ({ page, server }) => {
    await loginOk(page, server);
    await openDoc(page, server, 'read');
    const x = page.locator('#preview p code.code-click', { hasText: /^x$/ });
    await previewSettled(page);
    await x.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => clipboard(page)).toBe('x');
    await page.keyboard.press('Tab');
    await expect(page.locator('#preview .code-copy-inline')).toBeFocused();
    await page.keyboard.press('Tab');
    const btn = page.locator('#preview .code-block').nth(0).locator('button.code-copy');
    await expect(btn).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => clipboard(page)).toBe(JS);
    await expect(btn).toBeFocused();
  });

  test('Formatado: os botões copiam sem mexer no cursor nem no documento; o `x` não tem botão', async ({ page, server }) => {
    await loginOk(page, server);
    await openDoc(page, server, 'live');
    const ed = page.locator('.cm-editor.cm-lp');
    await ed.locator('.cm-line', { hasText: 'Fim.' }).click();
    const heads = ed.locator('.cm-lp-codehead');
    await expect(heads).toHaveCount(3);
    await expect(heads.nth(0).locator('.cm-lp-lang')).toHaveText('js');
    await expect(heads.nth(1).locator('.cm-lp-lang')).toHaveText('código');
    await expect(heads.nth(2).locator('.cm-lp-lang')).toHaveText('bash');
    const before = await cmState(page);

    const btn = heads.nth(0).locator('button.code-copy');
    await expect(btn).toHaveAttribute('aria-label', 'Copiar código');
    await btn.click();
    expect(await clipboard(page)).toBe(JS);
    await expect(btn).toHaveText('Copiado');
    await expect(page.locator('.code-copy-status')).toHaveText('Código copiado');
    await heads.nth(1).locator('button.code-copy').click();
    expect(await clipboard(page)).toBe(PLAIN);
    await heads.nth(2).locator('button.code-copy').click();
    expect(await clipboard(page)).toBe(ONE);

    // ```123``` no meio do texto: um botão pequeno; o `x` não tem
    const line = ed.locator('.cm-line', { hasText: 'Texto com' });
    await expect(line.locator('.code-copy')).toHaveCount(1);
    await line.locator('.cm-lp-copywrap .code-copy-inline').click();
    expect(await clipboard(page)).toBe('123');

    // o cursor ficou onde estava, o documento igual, e os blocos continuam desenhados
    expect(await cmState(page)).toEqual(before);
    await expect(heads).toHaveCount(3);
    await expect(ed).toHaveClass(/cm-focused/);

    // o `x` no Formatado: o clique põe lá o cursor (para escrever), não copia
    await setClipboard(page, 'antes');
    await line.locator('.cm-lp-code', { hasText: /^x$/ }).click();
    await page.waitForTimeout(600);
    expect(await clipboard(page)).toBe('antes');
    await expect(line).toContainText('```123```'); // a linha do cursor mostra o Markdown
  });

  test('Formatado: com o teclado, o botão recebe o foco e copia com Enter', async ({ page, server }) => {
    await loginOk(page, server);
    await openDoc(page, server, 'live');
    const ed = page.locator('.cm-editor.cm-lp');
    await ed.locator('.cm-line', { hasText: 'Fim.' }).click();
    const before = await cmState(page);
    const inline = ed.locator('.cm-lp-copywrap .code-copy-inline');
    await inline.focus();
    await expect(inline).toBeFocused();
    await page.keyboard.press('Tab');
    const btn = ed.locator('.cm-lp-codehead').nth(0).locator('button.code-copy');
    await expect(btn).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => clipboard(page)).toBe(JS);
    expect(await cmState(page)).toEqual(before);
  });
});

test.describe('sem o navigator.clipboard (http simples)', () => {
  test('Ler e Formatado: copia pela textarea e o execCommand("copy") recebe o texto certo', async ({ page, server }) => {
    await withoutClipboard(page);
    await loginOk(page, server);
    await openDoc(page, server, 'read');
    expect(await page.evaluate(() => navigator.clipboard)).toBeUndefined();
    const blocks = page.locator('#preview .code-block');
    await blocks.nth(0).locator('button.code-copy').click();
    await blocks.nth(1).locator('button.code-copy').click();
    await page.locator('#preview .code-copy-inline').click();
    await page.locator('#preview code.code-click', { hasText: /^x$/ }).click();
    await expect.poll(() => copias(page)).toEqual([JS, PLAIN, '123', 'x']);
    await expect(blocks.nth(0).locator('button.code-copy')).toHaveText('Copiado');
    expect(await page.locator('textarea[aria-hidden="true"]').count()).toBe(0); // a textarea sai logo

    await page.locator('.seg button[data-mode="live"]').click();
    const ed = page.locator('.cm-editor.cm-lp');
    await ed.locator('.cm-line', { hasText: 'Fim.' }).click();
    const before = await cmState(page);
    await ed.locator('.cm-lp-codehead').nth(0).locator('button.code-copy').click();
    await ed.locator('.cm-lp-codehead').nth(2).locator('button.code-copy').click();
    await ed.locator('.cm-lp-copywrap .code-copy-inline').click();
    await expect.poll(() => copias(page)).toEqual([JS, PLAIN, '123', 'x', JS, ONE, '123']);
    expect(await cmState(page)).toEqual(before);
  });

  test('se nem isso der, o código fica selecionado para o Ctrl+C', async ({ page, server }) => {
    await withoutClipboard(page, { execOk: false });
    await loginOk(page, server);
    await openDoc(page, server, 'read');
    const btn = page.locator('#preview .code-block').nth(0).locator('button.code-copy');
    await btn.click();
    await expect(btn).toHaveText('Prima Ctrl+C');
    expect(await page.evaluate(() => String(window.getSelection()))).toBe(JS);
    await expect(page.locator('.code-copy-status')).toContainText('O código está selecionado');

    await page.locator('.seg button[data-mode="live"]').click();
    const ed = page.locator('.cm-editor.cm-lp');
    await ed.locator('.cm-line', { hasText: 'Fim.' }).click();
    await ed.locator('.cm-lp-codehead').nth(0).locator('button.code-copy').click();
    const st = await cmState(page);
    expect(st.doc.slice(Math.min(st.anchor, st.head), Math.max(st.anchor, st.head))).toBe(JS);
  });
});

test('no telemóvel (390 px) os botões estão sempre à vista', async ({ browser, server }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'pt-PT' });
  const page = await ctx.newPage();
  await loginOk(page, server);
  await openDoc(page, server, 'read');
  const btn = page.locator('#preview .code-block').nth(0).locator('button.code-copy');
  await expect(btn).toBeVisible();
  await expect(btn).toHaveCSS('opacity', '1');
  await ctx.close();
});
