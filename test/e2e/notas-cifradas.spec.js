'use strict';
// Notas cifradas com frase-passe, no browser: cifrar, abrir, bloquear (inatividade, fechar, sair), mudar a frase-passe,
// decifrar, e os sítios por onde o texto simples podia escapar (servidor, localStorage, IndexedDB, cache offline,
// pesquisa, tarefas, vistas, calendário, notas embutidas, ligações públicas, anexos).
const fs = require('fs');
const http = require('http');
const path = require('path');
const { devices } = require('@playwright/test');
const { test, expect, loginOk, logoutUi, openSettings, USER, PASS } = require('./fixtures');
const C = require('../../public/js/cifra.js');

test.describe.configure({ mode: 'serial' });

const F = 'Cifradas';
const FRASE = 'correta bateria cavalo agrafo';
const SEGREDO = 'SEGREDO-4721';
const h = (server) => ({ headers: { Origin: server.base } });
const url = (p) => '/api/docs/' + encodeURIComponent(p);
const title = (page) => page.locator('#docTitle');
const cm = (page) => page.locator('.editor-pane .cm-content');
const lockPane = (page) => page.locator('#lockPane');
const row = (p) => `.doc-row[data-path="${p}"]:not([data-fav])`;
const tab = (p) => `.doctab[data-path="${p}"]`;
const toast = (page) => page.locator('#toast');
const texto = (extra = '') => `---\nestado: confidencial\n---\n# Cofre\n\nO código é ${SEGREDO}. #secreta\n\n- [ ] tarefa do cofre ${SEGREDO}\n${extra}`;

const create = (page, server, p, content) => page.request.post(server.base + '/api/docs', { data: { path: p, content }, ...h(server) });
const serverDoc = async (page, server, p) => (await page.request.get(server.base + url(p), h(server))).json();
// O texto que o servidor tem, decifrado aqui no teste com a frase-passe (o servidor não o consegue fazer)
const decifrado = async (page, server, p, frase = FRASE) => (await C.decrypt((await serverDoc(page, server, p)).content, frase, { path: p })).text;
// Uma nota já cifrada (como se tivesse sido cifrada noutro dispositivo)
async function createEncrypted(page, server, p, content = texto(), frase = FRASE) {
  await create(page, server, p, '# por cifrar\n');
  const d = await serverDoc(page, server, p);
  const { file } = await C.encrypt(content, frase, { path: p });
  const r = await page.request.put(server.base + url(p), { data: { content: file, baseUpdated: d.updated, cifra: 'cifrar' }, ...h(server) });
  expect(r.status()).toBe(200);
}
const openNote = async (page, server, p) => {
  await page.goto(server.base + '/#' + encodeURIComponent(p));
  await expect(title(page)).toHaveValue(p.slice(p.lastIndexOf('/') + 1));
};
const menu = async (page, action) => {
  await page.click('#moreBtn');
  await page.click(`#moreMenu [data-action="${action}"]`);
};
const unlock = async (page, frase = FRASE) => {
  await expect(lockPane(page)).toBeVisible();
  await page.fill('#lockInput', frase);
  await page.click('#lockBtn');
};
const unlocked = async (page) => {
  await expect(lockPane(page)).toBeHidden();
  await expect(cm(page)).toContainText(SEGREDO);
};
const type = async (page, text) => {
  await cm(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
};

// Onde é que alguma destas palavras está guardada neste browser: localStorage, sessionStorage, IndexedDB e todas as
// caches (a cópia offline das notas e a app). Tem de dar sempre uma lista vazia.
const guardado = (page, words = [SEGREDO]) => page.evaluate(async (ws) => {
  const found = [];
  const check = (where, text) => { if (ws.some((w) => String(text).includes(w))) found.push(where); };
  for (const [name, s] of [['localStorage', localStorage], ['sessionStorage', sessionStorage]]) {
    for (let i = 0; i < s.length; i++) check(`${name}:${s.key(i)}`, s.key(i) + '=' + s.getItem(s.key(i)));
  }
  for (const name of await caches.keys()) {
    const c = await caches.open(name);
    for (const req of await c.keys()) {
      if (new URL(req.url).pathname.startsWith('/vendor/')) continue;
      const res = await c.match(req);
      if (res) check(`cache ${name}:${new URL(req.url).pathname}`, await res.text());
    }
  }
  for (const { name } of (indexedDB.databases ? await indexedDB.databases() : [])) {
    const db = await new Promise((ok, no) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    for (const st of db.objectStoreNames) {
      const all = await new Promise((ok, no) => { const r = db.transaction(st).objectStore(st).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      check(`indexedDB ${name}/${st}`, JSON.stringify(all));
    }
    db.close();
  }
  return found;
}, words);
// Uma porta à frente do servidor que se pode desligar, para um «sem rede» que nada do browser contorna. A emulação
// do Chromium (context.setOffline) não chega: no page.reload, enquanto o documento antigo sai, ela cai por um
// instante, o documento recebe um «online» a sério e a app grava logo o rascunho (setOnline → saveNow). Esse pedido
// sai de um documento que já não é o da página: o context.route não o vê e a emulação não o corta, e o servidor
// recebia a nota antes do tempo. Desligada, a porta fecha a ligação de todos os pedidos, como uma rede em baixo.
// Guarda o corpo de todos os pedidos que lhe chegam (também os que o Playwright não vê).
async function redeCortavel(server) {
  let cortada = false;
  const corpos = [];
  const ligacoes = new Set();
  const proxy = http.createServer((req, res) => {
    if (cortada) { req.socket.destroy(); return; }
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => {
      if (cortada) { req.socket.destroy(); return; }
      const body = Buffer.concat(partes);
      if (body.length) corpos.push(body.toString('utf8'));
      const up = http.request({ host: '127.0.0.1', port: server.port, method: req.method, path: req.url, headers: req.headers }, (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      });
      up.on('error', () => res.destroy());
      up.end(body);
    });
  });
  proxy.on('connection', (s) => { ligacoes.add(s); s.on('close', () => ligacoes.delete(s)); });
  await new Promise((ok) => proxy.listen(0, ok));
  return {
    base: `http://localhost:${proxy.address().port}`,
    corpos,
    // (as ligações abertas também caem: um pedido não volta a sair por uma que ficou de antes)
    cortar() { cortada = true; for (const s of ligacoes) s.destroy(); },
    ligar() { cortada = false; },
    fechar: () => new Promise((ok) => { for (const s of ligacoes) s.destroy(); proxy.close(ok); })
  };
}
// (um teste com a porta: abre-a antes e fecha-a depois)
const testComRede = test.extend({
  rede: async ({ server }, use) => {
    const rede = await redeCortavel(server);
    await use(rede);
    await rede.fechar();
  }
});
// O rascunho local de uma nota (o que fica neste dispositivo enquanto a gravação não chega ao servidor)
const rascunho = (page, p) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), 'markton:rascunho:' + p);
// O que está à vista na página (sem os campos de frase-passe)
const naPagina = (page) => page.evaluate(() => document.body.innerText + ' ' + document.title + ' ' + location.href + ' ' + JSON.stringify(history.state));

test.afterAll(async ({ request, server }) => {
  await request.post(server.base + '/api/login', { data: { user: USER, pass: PASS }, ...h(server) });
  await request.delete(server.base + '/api/pastas/' + F + '?tudo=1', h(server));
  for (const d of ['2031-05-04', '2031-05-05']) await request.delete(server.base + url('Diário/' + d), h(server));
  await request.delete(server.base + '/api/lixo?tudo=1', h(server));
});

test('cifrar uma nota: o aviso, a frase-passe duas vezes, e a partir daí só existe cifrada (servidor, rascunhos, cópia offline)', async ({ page, server }) => {
  const P = `${F}/Cofre`;
  await loginOk(page, server);
  await page.request.post(server.base + '/api/pastas', { data: { path: F }, ...h(server) });
  await create(page, server, P, texto());
  await openNote(page, server, P);
  // com o service worker a controlar a página, a nota fica guardada para ler sem ligação (em texto simples, por agora)
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(cm(page)).toContainText(SEGREDO);
  await expect.poll(() => guardado(page), { timeout: 15000 }).toContain('cache markton-api:' + url(P));
  // uma ligação pública e uma versão no histórico, que cifrar tem de anular e apagar
  const share = await (await page.request.post(server.base + url(P) + '/partilhas', { data: { dias: 7 }, ...h(server) })).json();
  await type(page, '\nmais uma linha');
  await expect(page.locator('#status')).toContainText('Guardado');

  await menu(page, 'cifrar');
  const dlg = page.locator('#cifraDialog');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.cifra-warn')).toContainText('Não há recuperação');
  await expect(dlg.locator('.cifra-warn')).toContainText('ninguém consegue abrir esta nota');
  // as duas frases têm de ser iguais, e com pelo menos 12 caracteres (11 não chegam)
  await page.fill('#cifra-frase', FRASE);
  await page.fill('#cifra-repetir', FRASE + 'x');
  await page.click('#cifraOk');
  await expect(page.locator('#cifraError')).toHaveText('As duas frases-passe não são iguais.');
  for (const curta of ['curta', 'onze letras']) {
    await page.fill('#cifra-frase', curta);
    await page.fill('#cifra-repetir', curta);
    await page.click('#cifraOk');
    await expect(page.locator('#cifraError')).toContainText('pelo menos 12 caracteres');
  }
  expect((await serverDoc(page, server, P)).content).toContain(SEGREDO); // ainda nada mudou
  // a frase-passe nunca vai para o servidor: nenhum pedido a leva
  const pedidos = [];
  page.on('request', (r) => pedidos.push(r.url() + ' ' + (r.postData() || '') + ' ' + JSON.stringify(r.headers())));
  await page.fill('#cifra-frase', FRASE);
  await page.fill('#cifra-repetir', FRASE);
  await page.click('#cifraOk');
  await expect(dlg).toBeHidden();
  await expect(toast(page)).toContainText('Nota cifrada');

  // fica aberta neste separador, com o cadeado na lista e no separador
  await expect(page.locator('body')).toHaveClass(/note-cifrada/);
  await expect(lockPane(page)).toBeHidden();
  await expect(cm(page)).toContainText(SEGREDO);
  await expect(page.locator(row(P) + ' .lock-mark')).toBeVisible();
  await expect(page.locator(tab(P) + ' .lock-mark.open')).toBeVisible();
  // no servidor: o ficheiro cifrado, com o cabeçalho legível
  const cifrada = await serverDoc(page, server, P);
  expect(cifrada.cifrada).toBe(true);
  expect(cifrada.content.startsWith('Nota cifrada pelo Markton, versão 2\n')).toBe(true);
  expect(cifrada.content).not.toContain(SEGREDO);
  expect(await decifrado(page, server, P)).toBe(texto('\nmais uma linha'));
  // o histórico (texto simples) foi apagado e a ligação pública deixou de existir
  expect(await (await page.request.get(server.base + url(P) + '/historico', h(server))).json()).toEqual([]);
  expect((await page.request.get(server.base + '/api/publico/' + share.id)).status()).toBe(404);
  // neste browser: nada em texto simples (a cópia offline passou a ser a cifrada)
  await expect.poll(() => guardado(page), { timeout: 15000 }).toEqual([]);
  const copia = await page.evaluate(async (u) => (await (await (await caches.open('markton-api')).match(u)).json()).content, url(P));
  expect(copia.startsWith('Nota cifrada pelo Markton, versão 2\n')).toBe(true);

  // escrever: cada gravação é cifrada de novo, com um IV novo; o rascunho local, enquanto existe, também é cifrado
  const iv1 = Buffer.from(C.parse(cifrada.content).iv).toString('hex');
  await type(page, '\nSEGUNDO-9911 escrito depois');
  const visto = [];
  for (let i = 0; i < 40; i++) {
    const d = await rascunho(page, P);
    if (d) visto.push(d);
    if ((await page.locator('#status').textContent()).includes('Guardado') && visto.length) break;
    await page.waitForTimeout(50);
  }
  await expect(page.locator('#status')).toContainText('Guardado');
  expect(visto.length).toBeGreaterThan(0);
  for (const d of visto) {
    expect(d.cifrada).toBe(true);
    expect(d.content.startsWith('Nota cifrada pelo Markton, versão 2\n')).toBe(true);
    expect(JSON.stringify(d)).not.toContain('SEGUNDO-9911');
  }
  const depois = await serverDoc(page, server, P);
  expect(depois.content).not.toContain('SEGUNDO-9911');
  expect(Buffer.from(C.parse(depois.content).iv).toString('hex')).not.toBe(iv1);
  expect(Buffer.from(C.parse(depois.content).salt).toString('hex')).toBe(Buffer.from(C.parse(cifrada.content).salt).toString('hex'));
  expect(await decifrado(page, server, P)).toContain('SEGUNDO-9911 escrito depois');
  await expect.poll(() => guardado(page, [SEGREDO, 'SEGUNDO-9911'])).toEqual([]);
  // a versão anterior ficou no histórico, cifrada; aqui lê-se (com a chave deste separador) e some-se ao bloquear
  await menu(page, 'history');
  await expect(page.locator('#panel .h-view')).toContainText('SEGUNDO-9911');
  const versoes = await (await page.request.get(server.base + url(P) + '/historico', h(server))).json();
  expect(versoes.length).toBe(1);
  expect((await (await page.request.get(server.base + url(P) + '/historico/' + versoes[0].id, h(server))).json()).content).not.toContain(SEGREDO);
  await page.keyboard.press('Escape');
  // nenhum pedido levou a frase-passe, nem o texto da nota (desde que foi cifrada, só sai daqui cifrado)
  expect(pedidos.some((r) => r.includes(url(P)) && r.includes('"cifra":"cifrar"'))).toBe(true);
  for (const r of pedidos) {
    expect(r).not.toContain(FRASE);
    expect(r).not.toContain(SEGREDO);
    expect(r).not.toContain('SEGUNDO-9911');
  }

  // recarregar a página (ou fechar o separador do browser): a nota volta bloqueada, sem texto nenhum à vista
  await page.reload();
  await expect(lockPane(page)).toBeVisible();
  await expect(page.locator('body')).toHaveClass(/note-locked/);
  await expect(cm(page)).toBeHidden();
  expect(await naPagina(page)).not.toContain(SEGREDO);
  expect(await page.evaluate(() => document.querySelector('#preview').textContent + document.querySelector('.cm-content').textContent)).not.toContain(SEGREDO);
  expect(await guardado(page, [SEGREDO, 'SEGUNDO-9911'])).toEqual([]);
  // frase-passe errada: erro claro; a certa abre
  await unlock(page, 'frase errada 123');
  await expect(page.locator('#lockError')).toContainText('Frase-passe errada');
  await expect(lockPane(page)).toBeVisible();
  await unlock(page);
  await unlocked(page);
  await expect(cm(page)).toContainText('SEGUNDO-9911 escrito depois');
  await expect(page.locator(tab(P) + ' .lock-mark.open')).toBeVisible();
  expect(await guardado(page, [SEGREDO, 'SEGUNDO-9911', FRASE])).toEqual([]);
});

test('volta a bloquear sozinha: por inatividade (configurável), ao fechar o separador, com «Bloquear agora» e ao terminar a sessão', async ({ page, server }) => {
  const P = `${F}/Bloqueio`;
  await page.clock.install();
  await loginOk(page, server);
  await createEncrypted(page, server, P);
  await openNote(page, server, P);
  await unlock(page);
  await unlocked(page);

  // por omissão, 5 minutos: aos 4 ainda está aberta
  await page.clock.fastForward('04:00');
  await page.waitForTimeout(300);
  await expect(lockPane(page)).toBeHidden();
  // o que estiver por gravar grava-se (cifrado) antes de bloquear
  await type(page, '\nESCRITO-ANTES-7733');
  await page.clock.fastForward('05:10');
  await expect(lockPane(page)).toBeVisible();
  await expect(page.locator('#lockError')).toHaveText('Bloqueada por inatividade.');
  await expect(page.locator(tab(P) + ' .lock-mark.open')).toHaveCount(0);
  expect(await naPagina(page)).not.toContain(SEGREDO);
  expect(await page.evaluate(() => document.querySelector('#preview').textContent + document.querySelector('.cm-content').textContent + document.querySelector('#outline').textContent)).not.toMatch(/SEGREDO|ESCRITO|Cofre/);
  await expect.poll(() => decifrado(page, server, P)).toContain('ESCRITO-ANTES-7733');
  expect(await guardado(page, [SEGREDO, 'ESCRITO-ANTES-7733'])).toEqual([]);
  // anular (Ctrl+Z) não traz o texto de volta
  await page.keyboard.press('Control+z');
  expect(await page.evaluate(() => document.querySelector('.cm-content').textContent)).not.toContain(SEGREDO);

  // o tempo escolhe-se nas Definições: 1 minuto
  await openSettings(page, 'editor');
  const opt = page.locator('.set-row[data-opt="bloqueio-cifradas"]');
  await expect(opt).toContainText('Bloquear depois de');
  await expect(opt.locator('[role="radio"][aria-checked="true"]')).toHaveText('5 min');
  await opt.locator('[role="radio"]', { hasText: '1 min' }).click();
  await expect(opt.locator('[role="radio"][aria-checked="true"]')).toHaveText('1 min');
  await page.click(tab(P) + ' .doctab-btn');
  await unlock(page);
  await unlocked(page);
  // mexer na app adia o bloqueio: 40 s, uma tecla, mais 40 s, e continua aberta
  await page.clock.fastForward('00:40');
  await cm(page).click();
  await page.keyboard.press('ArrowLeft');
  await page.clock.fastForward('00:40');
  await page.waitForTimeout(300);
  await expect(lockPane(page)).toBeHidden();
  await page.clock.fastForward('01:05');
  await expect(lockPane(page)).toBeVisible();

  // «Bloquear agora»
  await unlock(page);
  await unlocked(page);
  await menu(page, 'bloquear');
  await expect(lockPane(page)).toBeVisible();
  expect(await naPagina(page)).not.toContain(SEGREDO);

  // fechar o separador da nota esquece a chave: ao reabrir, pede a frase-passe
  await unlock(page);
  await unlocked(page);
  await page.click(tab(P) + ' .doctab-close');
  await expect(page.locator(tab(P))).toHaveCount(0);
  await page.click(row(P));
  await expect(title(page)).toHaveValue('Bloqueio');
  await expect(lockPane(page)).toBeVisible();
  // mudar para outra nota e voltar, sem fechar: continua aberta (é o mesmo separador)
  await unlock(page);
  await unlocked(page);
  await page.dblclick(row(P));
  await create(page, server, `${F}/Normal`, '# Normal\n\ntexto normal\n');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.dblclick(row(`${F}/Normal`));
  await expect(title(page)).toHaveValue('Normal');
  await expect(page.locator('body')).not.toHaveClass(/note-cifrada/);
  await expect(cm(page)).not.toContainText(SEGREDO);
  await page.click(tab(P) + ' .doctab-btn');
  await unlocked(page);

  // terminar a sessão: ao entrar de novo, está bloqueada e não ficou nada neste browser
  await logoutUi(page);
  await page.waitForURL((u) => u.pathname.startsWith('/login'));
  expect(await guardado(page, [SEGREDO, 'ESCRITO-ANTES-7733'])).toEqual([]);
  await loginOk(page, server);
  await openNote(page, server, P);
  await expect(lockPane(page)).toBeVisible();
  expect(await naPagina(page)).not.toContain(SEGREDO);
});

test('mudar a frase-passe e decifrar: as duas pedem a frase-passe atual', async ({ page, server }) => {
  const P = `${F}/Mudar`;
  const NOVA = 'outra frase-passe bem comprida';
  await loginOk(page, server);
  await createEncrypted(page, server, P);
  await openNote(page, server, P);
  await unlock(page);
  await unlocked(page);
  const antes = C.parse((await serverDoc(page, server, P)).content);

  await menu(page, 'mudar-frase');
  const dlg = page.locator('#cifraDialog');
  await expect(dlg.locator('.cifra-warn')).toContainText('Não há recuperação');
  // a frase-passe atual errada não muda nada
  await page.fill('#cifra-atual', 'não é esta frase');
  await page.fill('#cifra-frase', NOVA);
  await page.fill('#cifra-repetir', NOVA);
  await page.click('#cifraOk');
  await expect(page.locator('#cifraError')).toContainText('Frase-passe errada');
  // as novas têm de ser iguais
  await page.fill('#cifra-atual', FRASE);
  await page.fill('#cifra-repetir', NOVA + '!');
  await page.click('#cifraOk');
  await expect(page.locator('#cifraError')).toHaveText('As duas frases-passe novas não são iguais.');
  expect(Buffer.from(C.parse((await serverDoc(page, server, P)).content).salt)).toEqual(Buffer.from(antes.salt));
  await page.fill('#cifra-repetir', NOVA);
  await page.click('#cifraOk');
  await expect(dlg).toBeHidden();
  await expect(toast(page)).toContainText('Frase-passe mudada');
  // fica aberta (já com a chave nova), e gravar continua a funcionar
  await unlocked(page);
  const depois = (await serverDoc(page, server, P)).content;
  expect(Buffer.from(C.parse(depois).salt)).not.toEqual(Buffer.from(antes.salt));
  await expect(C.decrypt(depois, FRASE, { path: P })).rejects.toMatchObject({ chave: 'cifra.fraseErrada' });
  expect(await decifrado(page, server, P, NOVA)).toBe(texto());
  await type(page, '\ncom a chave nova');
  await expect.poll(() => decifrado(page, server, P, NOVA)).toContain('com a chave nova');
  // depois de bloquear, só a nova abre
  await page.reload();
  await unlock(page, FRASE);
  await expect(page.locator('#lockError')).toContainText('Frase-passe errada');
  await unlock(page, NOVA);
  await unlocked(page);

  // decifrar: com a frase-passe errada fica como está; com a certa volta a ser uma nota normal
  await menu(page, 'decifrar');
  await expect(dlg).toContainText('volta a ser texto simples');
  await page.fill('#cifra-frase', FRASE);
  await page.click('#cifraOk');
  await expect(page.locator('#cifraError')).toContainText('Frase-passe errada');
  expect((await serverDoc(page, server, P)).cifrada).toBe(true);
  await page.fill('#cifra-frase', NOVA);
  await page.click('#cifraOk');
  await expect(dlg).toBeHidden();
  await expect(toast(page)).toContainText('Nota decifrada');
  await expect(page.locator('body')).not.toHaveClass(/note-cifrada/);
  await expect(cm(page)).toContainText(SEGREDO);
  await expect(page.locator(row(P) + ' .lock-mark')).toHaveCount(0);
  await expect(page.locator(tab(P) + ' .lock-mark')).toHaveCount(0);
  const plana = await serverDoc(page, server, P);
  expect(plana.cifrada).toBeUndefined();
  expect(plana.content).toBe(texto('\ncom a chave nova'));
  // e volta a poder ser escrita e encontrada como as outras
  await type(page, '\nde novo normal');
  await expect.poll(async () => (await serverDoc(page, server, P)).content).toContain('de novo normal');
  await page.fill('#search', SEGREDO);
  await expect(page.locator(`.doc-list ${row(P)}`).first()).toBeVisible();
  // o ⋯ volta a oferecer «Cifrar nota…»
  await page.click('#moreBtn');
  await expect(page.locator('#moreMenu [data-action="cifrar"]')).toBeVisible();
  await expect(page.locator('#moreMenu [data-action="decifrar"]')).toBeHidden();
  // (a nota ficou em texto simples: sai daqui, para não andar nas cópias offline dos testes seguintes)
  await page.request.delete(server.base + url(P), h(server));
});

test('fica fora da pesquisa, das Tarefas, das vistas, do calendário e das notas embutidas; sem ligação pública, sem anexos, sem título automático', async ({ page, server }) => {
  const P = `${F}/Novo documento`;
  await page.clock.setFixedTime(new Date('2031-05-10T10:00:00'));
  await loginOk(page, server);
  // (palavras só desta nota: as notas dos outros testes, entretanto decifradas, têm o resto do texto)
  const UNICO = 'UNICO-8842';
  await createEncrypted(page, server, P, texto(`- [ ] tarefa unica8842 📅 2031-05-12\n${UNICO} #etiqueta8842\n`));
  await create(page, server, `${F}/Vizinha`, '---\nestado: aberto\n---\n# Vizinha\n\n- [ ] tarefa da vizinha\n');
  await create(page, server, `${F}/Painel`, ['# Painel', '', '```vista', `de: pasta "${F}"`, 'ordenar: nome', 'colunas: nome, estado', 'tipo: lista', '```', '', '```vista', 'tipo: tarefas', `de: pasta "${F}"`, '```', '', `![[${P}]]`, ''].join('\n'));
  await create(page, server, 'Diário/2031-05-04', '# dia normal\n');
  await createEncrypted(page, server, 'Diário/2031-05-05', '# dia secreto ' + SEGREDO + '\n');
  await page.reload();

  // calendário (página de início): o dia da nota cifrada não tem marca, nem a tarefa com data dela aparece
  const cal = page.locator('.start-cal .cal');
  await expect(cal.locator('.cal-day[data-date="2031-05-04"] .cal-mark.note')).toBeVisible();
  await expect(cal.locator('.cal-day[data-date="2031-05-05"] .cal-mark')).toHaveCount(0);
  await expect(cal.locator('.cal-day[data-date="2031-05-12"] .cal-mark')).toHaveCount(0);

  // pesquisa no conteúdo: nada; a nota continua a encontrar-se pelo nome, com o cadeado
  await page.fill('#search', UNICO);
  await expect(page.locator('.doc-list')).toContainText('Nada encontrado no texto.');
  await expect(page.locator('.doc-list .doc-row')).toHaveCount(0);
  await page.fill('#search', 'tarefa unica8842');
  await expect(page.locator('.doc-list')).toContainText('Nada encontrado no texto.');
  await page.fill('#search', 'etiqueta8842');
  await expect(page.locator('.doc-list')).toContainText('Nada encontrado no texto.');
  await page.fill('#search', '#etiqueta8842');
  await expect(page.locator('.doc-list')).toContainText('Nenhum documento tem esta etiqueta.');
  await page.fill('#search', 'estado:confidencial');
  await expect(page.locator(`.doc-list ${row(P)}`)).toHaveCount(0);
  // pelo nome encontra-se (o nome não é segredo), com o cadeado; no conteúdo, o servidor não a devolve
  await page.fill('#search', 'Novo documento');
  await expect(page.locator(`.doc-list ${row(P)} .lock-mark`)).toBeVisible();
  await expect(page.locator('.doc-list')).not.toContainText('A procurar');
  await expect(page.locator(`.doc-list ${row(P)}`)).toHaveCount(1);
  await page.fill('#search', '');

  // Tarefas: só as das notas normais
  await page.click('#tasksBtn');
  await expect(page.locator('#tasksPage .task-row', { hasText: 'tarefa da vizinha' })).toBeVisible();
  await expect(page.locator('#tasksPage')).not.toContainText('unica8842');

  // vistas e notas embutidas, noutra nota
  await openNote(page, server, `${F}/Painel`);
  const lista = page.locator('#preview .vista-lista');
  await expect(lista).toContainText('Vizinha');
  await expect(lista).not.toContainText('Novo documento');
  await expect(page.locator('#preview .vista-tarefas')).toContainText('tarefa da vizinha');
  await expect(page.locator('#preview .vista-tarefas')).not.toContainText('unica8842');
  await expect(page.locator('#preview .embed')).toContainText('Nota cifrada');
  await expect(page.locator('#preview')).not.toContainText(UNICO);

  // com a nota aberta e desbloqueada: continua fora de tudo isso (o texto só existe no separador dela)
  await openNote(page, server, P);
  await unlock(page);
  await unlocked(page);
  await expect(cm(page)).toContainText(UNICO);
  await page.fill('#search', UNICO);
  await expect(page.locator('.doc-list')).toContainText('Nada encontrado no texto.');
  await page.fill('#search', '');
  await page.click('#tasksBtn');
  await expect(page.locator('#tasksPage .task-row', { hasText: 'tarefa da vizinha' })).toBeVisible();
  await expect(page.locator('#tasksPage')).not.toContainText('unica8842');
  await page.dblclick(row(`${F}/Painel`));
  await expect(title(page)).toHaveValue('Painel');
  await expect(page.locator('#preview .vista-lista')).toContainText('Vizinha');
  await expect(page.locator('#preview .vista-lista')).not.toContainText('Novo documento');
  await expect(page.locator('#preview .vista-tarefas')).not.toContainText('unica8842');
  await expect(page.locator('#preview')).not.toContainText(UNICO);
  await expect(page.locator('#preview .embed')).toContainText('Nota cifrada');
  await page.click(tab(P) + ' .doctab-btn');
  await unlocked(page);

  // sem ligação pública
  await menu(page, 'share');
  await expect(toast(page)).toContainText('não pode ter ligação pública');
  await expect(page.locator('#panel')).toBeHidden();
  const s = await page.request.post(server.base + url(P) + '/partilhas', { data: { dias: 1 }, ...h(server) });
  expect(s.status()).toBe(409);

  // imagens e PDF: a app recusa e explica porquê, sem enviar nada
  const uploads = [];
  page.on('request', (r) => { if (r.url().includes('/api/media')) uploads.push(r.url()); });
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.setInputFiles('#imageInput', { name: 'foto.png', mimeType: 'image/png', buffer: PNG });
  await expect(toast(page)).toContainText('não pode ter imagens nem PDF');
  await expect(toast(page)).toContainText('sem cifra');
  // largar um ficheiro na janela dá no mesmo
  const dt = await page.evaluateHandle((b64) => {
    const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const d = new DataTransfer();
    d.items.add(new File([bin], 'largada.png', { type: 'image/png' }));
    return d;
  }, PNG.toString('base64'));
  await page.dispatchEvent('body', 'drop', { dataTransfer: dt });
  await expect(toast(page)).toContainText('não pode ter imagens nem PDF');
  await page.waitForTimeout(300);
  expect(uploads).toEqual([]);
  await expect(cm(page)).not.toContainText('/media/');

  // não se exporta em HTML (ao lado, abre-se num painel como outra nota qualquer: ver lado-a-lado.spec.js)
  await page.click('#moreBtn');
  await page.click('#moreMenu [data-sub="export"]');
  await page.click('#moreMenu [data-action="export-html"]');
  await expect(toast(page)).toContainText('não se exporta em HTML nem PDF');

  // o primeiro "# Título" não muda o nome de uma nota cifrada (numa nota normal «Novo documento» mudava)
  await cm(page).click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('# Titulo Novo Secreto\n\n');
  await expect.poll(() => decifrado(page, server, P)).toContain('# Titulo Novo Secreto');
  await page.waitForTimeout(1800);
  await expect(title(page)).toHaveValue('Novo documento');
  expect((await serverDoc(page, server, P)).name).toBe('Novo documento');
  expect(await guardado(page, [UNICO, 'Titulo Novo Secreto'])).toEqual([]);

  // uma nota com anexos não se cifra (os anexos ficariam por cifrar); um modelo também não
  await create(page, server, `${F}/Com imagem`, '# Com imagem\n\n![foto](/media/abcdef0123456789.png)\n');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await openNote(page, server, `${F}/Com imagem`);
  await menu(page, 'cifrar');
  await expect(toast(page)).toContainText('tem imagens ou PDF anexados');
  await expect(page.locator('#cifraDialog')).toBeHidden();
  expect((await serverDoc(page, server, `${F}/Com imagem`)).cifrada).toBeUndefined();
});

testComRede('sem ligação: a cópia offline e o rascunho são o ficheiro cifrado; o que se escreveu recupera-se com a frase-passe', async ({ page, context, server, rede }) => {
  const P = `${F}/Offline`;
  // O browser chega ao servidor pela porta que se desliga (os pedidos diretos do teste, como o serverDoc, não)
  const app = { ...server, base: rede.base };
  // Prova de que o texto nunca sai em claro: o corpo de todos os pedidos deste browser (da página e do service
  // worker, vistos pelo Playwright e pela porta) e todos os ficheiros da pasta de dados do servidor (notas,
  // histórico, lixo) são vistos no fim
  const corpos = [];
  context.on('request', (r) => { const b = r.postData(); if (b) corpos.push(b); });
  const noDisco = (palavra) => {
    const out = [];
    const ver = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) { if (e.name !== '.git-backup') ver(full); } else if (fs.readFileSync(full, 'utf8').includes(palavra)) out.push(full);
      }
    };
    ver(server.dataDir);
    return out;
  };
  await loginOk(page, app);
  await createEncrypted(page, server, P);
  await openNote(page, app, P);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await unlock(page);
  await unlocked(page);
  await expect.poll(() => page.evaluate(async (u) => Boolean(await (await caches.open('markton-api')).match(u)), url(P)), { timeout: 15000 }).toBe(true);

  // Sem rede: a emulação, para a app saber que está offline, e a porta cortada, para nada chegar ao servidor (ver
  // redeCortavel)
  rede.cortar();
  await context.setOffline(true);
  await type(page,'\nOFFLINE-5566 escrito sem rede');
  await expect(page.locator('#status')).toContainText('Sem ligação');
  // o que fica neste dispositivo é o rascunho cifrado
  await expect.poll(async () => (await rascunho(page, P))?.cifrada).toBe(true);
  const d = await rascunho(page, P);
  expect(d.content.startsWith('Nota cifrada pelo Markton, versão 2\n')).toBe(true);
  expect((await C.decrypt(d.content, FRASE, { path: P })).text).toContain('OFFLINE-5566 escrito sem rede');
  expect(await guardado(page, [SEGREDO, 'OFFLINE-5566'])).toEqual([]);
  // cifrar, decifrar e mudar a frase-passe só com ligação
  await menu(page, 'decifrar');
  await expect(toast(page)).toContainText('Sem ligação');
  await expect(page.locator('#cifraDialog')).toBeHidden();

  // recarregar sem rede: a app abre da cache, a nota vem cifrada e pede a frase-passe; o rascunho é recuperado
  await page.reload();
  await expect(title(page)).toHaveValue('Offline');
  await expect(lockPane(page)).toBeVisible();
  expect(await naPagina(page)).not.toMatch(/SEGREDO|OFFLINE-5566/);
  expect(await guardado(page, [SEGREDO, 'OFFLINE-5566'])).toEqual([]);
  await unlock(page);
  await unlocked(page);
  await expect(cm(page)).toContainText('OFFLINE-5566 escrito sem rede');
  expect((await serverDoc(page, server, P)).content).not.toContain('OFFLINE-5566');
  expect(await decifrado(page, server, P)).not.toContain('OFFLINE-5566');

  // com rede outra vez: segue para o servidor, cifrado
  rede.ligar();
  await context.setOffline(false);
  await expect.poll(() => decifrado(page, server, P), { timeout: 20000 }).toContain('OFFLINE-5566 escrito sem rede');
  expect((await serverDoc(page, server, P)).content).not.toContain('OFFLINE-5566');
  await expect.poll(() => rascunho(page, P)).toBeNull();
  expect(await guardado(page, [SEGREDO, 'OFFLINE-5566'])).toEqual([]);
  // nenhum pedido levou o texto em claro, e o servidor não o tem em ficheiro nenhum (só cifrado)
  expect(corpos.length).toBeGreaterThan(0);
  expect(rede.corpos.length).toBeGreaterThan(0);
  expect([...corpos, ...rede.corpos].filter((b) => b.includes('OFFLINE-5566') || b.includes(SEGREDO))).toEqual([]);
  expect(noDisco('OFFLINE-5566')).toEqual([]);
});

test('cifrada, decifrada ou com outra frase-passe noutro dispositivo: este separador larga o que tinha', async ({ page, server }) => {
  const P = `${F}/Outro dispositivo`;
  await loginOk(page, server);
  await create(page, server, P, texto());
  await openNote(page, server, P);
  await expect(cm(page)).toContainText(SEGREDO);
  const sync = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));

  // 1) aberta aqui em texto simples e cifrada noutro sítio: ao sincronizar, bloqueia e não fica texto por aqui
  const d = await serverDoc(page, server, P);
  const { file } = await C.encrypt(texto(), FRASE, { path: P });
  expect((await page.request.put(server.base + url(P), { data: { content: file, baseUpdated: d.updated, cifra: 'cifrar' }, ...h(server) })).status()).toBe(200);
  await sync();
  await expect(lockPane(page)).toBeVisible();
  await expect(toast(page)).toContainText('cifrada noutro sítio');
  expect(await naPagina(page)).not.toContain(SEGREDO);
  await expect.poll(() => guardado(page)).toEqual([]);

  // 2) escrever numa cópia antiga em texto simples não passa por cima da nota cifrada: o servidor recusa e o
  //    rascunho em texto simples é apagado deste dispositivo
  const outra = `${F}/Outro dispositivo 2`;
  await create(page, server, outra, texto());
  await openNote(page, server, outra);
  await expect(cm(page)).toContainText(SEGREDO);
  const d2 = await serverDoc(page, server, outra);
  const c2 = await C.encrypt(texto(), FRASE, { path: outra });
  expect((await page.request.put(server.base + url(outra), { data: { content: c2.file, baseUpdated: d2.updated, cifra: 'cifrar' }, ...h(server) })).status()).toBe(200);
  await type(page, '\nESCRITO-NA-COPIA-ANTIGA');
  await expect(lockPane(page)).toBeVisible();
  expect((await serverDoc(page, server, outra)).content).toBe(c2.file);
  await expect.poll(() => guardado(page, [SEGREDO, 'ESCRITO-NA-COPIA-ANTIGA'])).toEqual([]);

  // 3) aberta aqui com a frase-passe antiga, e a frase-passe muda noutro sítio: bloqueia e pede a nova;
  //    gravar com a chave antiga é recusado
  await openNote(page, server, P);
  await unlock(page);
  await unlocked(page);
  const d3 = await serverDoc(page, server, P);
  const nova = await C.encrypt(texto('\nmudada noutro sítio\n'), 'a frase-passe do outro dispositivo', { path: P, counter: C.info(d3.content).counter + 1 });
  expect((await page.request.put(server.base + url(P), { data: { content: nova.file, baseUpdated: d3.updated, cifra: 'frase' }, ...h(server) })).status()).toBe(200);
  await type(page, '\nescrito com a chave antiga');
  await expect(lockPane(page)).toBeVisible();
  expect((await serverDoc(page, server, P)).content).toBe(nova.file);
  await unlock(page);
  await expect(page.locator('#lockError')).toContainText('Frase-passe errada');
  await unlock(page, 'a frase-passe do outro dispositivo');
  await unlocked(page);
  await expect(cm(page)).toContainText('mudada noutro sítio');

  // 4) decifrada noutro sítio: volta a ser uma nota normal aqui também
  const d4 = await serverDoc(page, server, P);
  expect((await page.request.put(server.base + url(P), { data: { content: texto('\ndecifrada noutro sítio\n'), baseUpdated: d4.updated, cifra: 'decifrar' }, ...h(server) })).status()).toBe(200);
  await sync();
  await expect(toast(page)).toContainText('decifrada noutro sítio');
  await expect(page.locator('body')).not.toHaveClass(/note-cifrada/);
  await expect(cm(page)).toContainText('decifrada noutro sítio');
  await page.request.delete(server.base + url(P), h(server));
});

test('telemóvel: cifrar, bloquear e abrir com o ecrã estreito e de toque', async ({ browser, server }) => {
  const P = `${F}/Movel`;
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await ctx.newPage();
  await loginOk(page, server);
  const MOVEL = 'MOVEL-3344';
  await create(page, server, P, texto(MOVEL));
  await openNote(page, server, P);
  const vw = page.viewportSize().width;

  await menu(page, 'cifrar');
  const dlg = page.locator('#cifraDialog');
  await expect(dlg).toBeVisible();
  // o diálogo cabe no ecrã, com o aviso e os dois campos
  const box = await dlg.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vw);
  await expect(dlg.locator('.cifra-warn')).toContainText('Não há recuperação');
  await page.fill('#cifra-frase', FRASE);
  await page.fill('#cifra-repetir', FRASE);
  await page.click('#cifraOk');
  await expect(dlg).toBeHidden();
  await expect(page.locator('body')).toHaveClass(/note-cifrada/);
  expect((await serverDoc(page, server, P)).cifrada).toBe(true);
  await expect.poll(() => guardado(page, [MOVEL])).toEqual([]);

  // «Bloquear agora» está no ⋯; o pedido da frase-passe cabe no ecrã e não deixa nada da nota à vista
  await menu(page, 'bloquear');
  await expect(lockPane(page)).toBeVisible();
  const lb = await page.locator('#lockForm').boundingBox();
  expect(lb.x).toBeGreaterThanOrEqual(0);
  expect(lb.x + lb.width).toBeLessThanOrEqual(vw);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  expect(await naPagina(page)).not.toContain(SEGREDO);
  for (const sel of ['.fmtbar', '.editor-pane', '.preview-pane']) await expect(page.locator(sel).first()).toBeHidden();
  // (num ecrã de toque o campo não rouba o foco: o teclado não tapa o pedido)
  expect(await page.evaluate(() => document.activeElement && document.activeElement.id)).not.toBe('lockInput');
  await page.locator('#lockInput').tap();
  await page.fill('#lockInput', 'errada errada');
  await page.locator('#lockBtn').tap();
  await expect(page.locator('#lockError')).toContainText('Frase-passe errada');
  await page.fill('#lockInput', FRASE);
  await page.locator('#lockBtn').tap();
  await expect(lockPane(page)).toBeHidden();
  await expect(page.locator('.cm-content').first()).toContainText(SEGREDO);
  // recarregar: bloqueada outra vez
  await page.reload();
  await expect(lockPane(page)).toBeVisible();
  expect(await guardado(page, [MOVEL])).toEqual([]);
  await ctx.close();
});

/* ---------- Gravações, bloqueio e rascunhos de notas cifradas ---------- */

test('bloquear com uma gravação a meio: a resposta que chega depois não repõe o texto nem deixa a nota «por gravar»', async ({ page, server }) => {
  const P = `${F}/Retida`;
  await loginOk(page, server);
  await createEncrypted(page, server, P);
  await openNote(page, server, P);
  await unlock(page);
  await unlocked(page);

  // o PUT da gravação fica retido (uma ligação lenta) até o teste o soltar
  let soltar;
  const livre = new Promise((r) => { soltar = r; });
  let retido;
  const chegou = new Promise((r) => { retido = r; });
  let puts = 0;
  await page.route('**' + url(P), async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    puts++;
    retido();
    await livre;
    await route.continue();
  });
  await type(page, '\nESCRITO-RETIDO-6120');
  await chegou;
  // bloquear agora: espera um pouco pela gravação e, como não chega, bloqueia na mesma
  await menu(page, 'bloquear');
  await expect(lockPane(page)).toBeVisible();
  await expect(page.locator('#status')).toHaveText('Nota cifrada · bloqueada');
  expect(await naPagina(page)).not.toContain('ESCRITO-RETIDO-6120');
  // (até o servidor responder, o que se escreveu está no rascunho, cifrado)
  expect((await rascunho(page, P)).cifrada).toBe(true);
  expect(await guardado(page, [SEGREDO, 'ESCRITO-RETIDO-6120'])).toEqual([]);

  // a gravação chega agora ao servidor, com a nota já bloqueada
  const resposta = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(url(P)));
  soltar();
  expect((await resposta).status()).toBe(200);
  // dantes: o texto voltava para a memória como «o que está gravado», a nota ficava «por gravar», tentava gravar
  // outra vez sem chave («Não foi possível cifrar») e o browser avisava ao sair
  await page.waitForTimeout(1500);
  await expect(page.locator('#status')).toHaveText('Nota cifrada · bloqueada');
  await expect(page.locator('#status')).not.toHaveClass(/error|dirty/);
  await expect(lockPane(page)).toBeVisible();
  expect(puts).toBe(1);
  const sair = () => page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  expect(await sair()).toBe(false);
  await expect(page.locator(tab(P))).not.toHaveClass(/dirty/);
  expect(await page.evaluate(() => document.querySelector('.cm-content').textContent)).not.toMatch(/SEGREDO|ESCRITO/);
  expect(await naPagina(page)).not.toContain('ESCRITO-RETIDO-6120');
  // gravou-se o que estava escrito, e o rascunho já não é preciso
  expect(await decifrado(page, server, P)).toContain('ESCRITO-RETIDO-6120');
  expect(await rascunho(page, P)).toBeNull();
  expect(await guardado(page, [SEGREDO, 'ESCRITO-RETIDO-6120'])).toEqual([]);

  // o mesmo com a nota num separador de fundo: bloqueia-se tudo com a gravação dela ainda a caminho
  await page.unroute('**' + url(P));
  await unlock(page);
  await unlocked(page);
  await expect(cm(page)).toContainText('ESCRITO-RETIDO-6120');
  await create(page, server, `${F}/Ao lado`, '# Ao lado\n\ntexto normal\n');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator(row(`${F}/Ao lado`))).toBeVisible();
  let soltar2;
  const livre2 = new Promise((r) => { soltar2 = r; });
  let retido2;
  const chegou2 = new Promise((r) => { retido2 = r; });
  await page.route('**' + url(P), async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    retido2();
    await livre2;
    await route.continue();
  });
  await type(page, '\nSEGUNDA-RETIDA-8841');
  await chegou2;
  const resposta2 = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(url(P)));
  // (mudar de nota espera pela gravação uns segundos e depois muda na mesma)
  await page.dblclick(row(`${F}/Ao lado`));
  await expect(title(page)).toHaveValue('Ao lado', { timeout: 15000 });
  await expect(page.locator(tab(P) + ' .lock-mark.open')).toHaveCount(1);
  await page.keyboard.press('Control+p');
  await page.fill('#quickInput', '>bloquear as notas cifradas');
  await expect(page.locator('#quickList [role="option"]').first()).toContainText('Bloquear as notas cifradas agora');
  await page.keyboard.press('Enter');
  await expect(page.locator(tab(P) + ' .lock-mark.open')).toHaveCount(0);
  soltar2();
  expect((await resposta2).status()).toBe(200);
  await page.waitForTimeout(800);
  await expect(page.locator(tab(P))).not.toHaveClass(/dirty/);
  expect(await sair()).toBe(false);
  expect(await decifrado(page, server, P)).toContain('SEGUNDA-RETIDA-8841');
  expect(await guardado(page, [SEGREDO, 'SEGUNDA-RETIDA-8841'])).toEqual([]);
  // ao voltar a ela, pede a frase-passe e está lá tudo
  await page.click(tab(P) + ' .doctab-btn');
  await unlock(page);
  await unlocked(page);
  await expect(cm(page)).toContainText('SEGUNDA-RETIDA-8841');
});

test('editor de uma nota cifrada: sem correção ortográfica, autocorreção, sugestões nem maiúsculas automáticas', async ({ page, server }) => {
  const P = `${F}/Ortografia`;
  const N = `${F}/Com ortografia`;
  const attrs = () => cm(page).evaluate((e) => Object.fromEntries(['spellcheck', 'autocorrect', 'autocomplete', 'autocapitalize', 'data-gramm', 'lang', 'aria-label'].map((a) => [a, e.getAttribute(a)])));
  const NORMAL = { spellcheck: 'true', autocorrect: 'on', autocomplete: null, autocapitalize: 'sentences', 'data-gramm': null, lang: 'pt-PT', 'aria-label': 'Texto do documento' };
  const CIFRADA = { spellcheck: 'false', autocorrect: 'off', autocomplete: 'off', autocapitalize: 'off', 'data-gramm': 'false', lang: 'pt-PT', 'aria-label': 'Texto do documento' };
  await loginOk(page, server);
  await create(page, server, N, '# Com ortografia\n\ntexto normal\n');
  await createEncrypted(page, server, P);

  // uma nota normal: a ortografia e a autocorreção ajudam a escrever
  await openNote(page, server, N);
  await expect(cm(page)).toContainText('texto normal');
  await expect.poll(attrs).toEqual(NORMAL);
  // a cifrada: desligadas logo ao abrir (bloqueada) e com o texto à vista
  await page.dblclick(row(P));
  await expect(lockPane(page)).toBeVisible();
  await expect.poll(attrs).toEqual(CIFRADA);
  await unlock(page);
  await unlocked(page);
  await expect.poll(attrs).toEqual(CIFRADA);
  // (nem as sugestões de escrita do browser, que o editor já desliga em todas as notas)
  await expect(cm(page)).toHaveAttribute('writingsuggestions', 'false');
  // mudar de separador reconfigura: normal → cifrada → normal
  await page.dblclick(row(N));
  await expect(title(page)).toHaveValue('Com ortografia');
  await expect.poll(attrs).toEqual(NORMAL);
  await page.click(tab(P) + ' .doctab-btn');
  await unlocked(page);
  await expect.poll(attrs).toEqual(CIFRADA);
  // bloquear não as volta a ligar; fechar o separador da cifrada (fica a normal à vista), sim
  await menu(page, 'bloquear');
  await expect(lockPane(page)).toBeVisible();
  await expect.poll(attrs).toEqual(CIFRADA);
  await page.click(tab(P) + ' .doctab-close');
  await expect(title(page)).toHaveValue('Com ortografia');
  await expect.poll(attrs).toEqual(NORMAL);

  // cifrar a nota que está aberta: desligam-se no momento; decifrar: voltam
  await menu(page, 'cifrar');
  await page.fill('#cifra-frase', FRASE);
  await page.fill('#cifra-repetir', FRASE);
  await page.click('#cifraOk');
  await expect(page.locator('#cifraDialog')).toBeHidden();
  await expect(page.locator('body')).toHaveClass(/note-cifrada/);
  await expect.poll(attrs).toEqual(CIFRADA);
  await page.reload();
  await expect(lockPane(page)).toBeVisible();
  await expect.poll(attrs).toEqual(CIFRADA);
  await unlock(page);
  await expect(cm(page)).toContainText('texto normal');
  await expect.poll(attrs).toEqual(CIFRADA);
  await menu(page, 'decifrar');
  await page.fill('#cifra-frase', FRASE);
  await page.click('#cifraOk');
  await expect(page.locator('#cifraDialog')).toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/note-cifrada/);
  await expect.poll(attrs).toEqual(NORMAL);
  // sem nenhuma nota aberta (página de início) e de volta a uma normal: ligadas
  await page.click(tab(N) + ' .doctab-close');
  await page.dblclick(row(N));
  await expect(cm(page)).toContainText('texto normal');
  await expect.poll(attrs).toEqual(NORMAL);
});

test('duplicar uma nota cifrada: pede a frase-passe e a cópia fica com sal e chave só dela', async ({ page, server }) => {
  const P = `${F}/Original`;
  const COPIA = `${F}/Original (cópia)`;
  await loginOk(page, server);
  await createEncrypted(page, server, P);
  await openNote(page, server, P);
  await expect(lockPane(page)).toBeVisible();
  const duplicar = async (p) => {
    const wrap = page.locator(`.row-wrap.doc:has(> .doc-row[data-path="${p}"]:not([data-fav]))`);
    await wrap.hover();
    await wrap.locator('.row-act:not(.danger)').click();
    await page.locator('.popover button', { hasText: 'Duplicar' }).click();
  };
  const dlg = page.locator('#cifraDialog');
  const original = (await serverDoc(page, server, P)).content;

  // com a nota bloqueada: pede a frase-passe; cancelar não cria nada
  await duplicar(P);
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('chave só dela');
  await expect(page.locator('#cifra-frase')).toHaveAttribute('autocomplete', 'current-password');
  await page.click('#cifraCancel');
  await expect(dlg).toBeHidden();
  expect((await page.request.get(server.base + url(COPIA), h(server))).status()).toBe(404);
  // a frase-passe errada não cria nada
  await duplicar(P);
  await page.fill('#cifra-frase', 'não é esta a frase-passe');
  await page.click('#cifraOk');
  await expect(page.locator('#cifraError')).toContainText('Frase-passe errada');
  expect((await page.request.get(server.base + url(COPIA), h(server))).status()).toBe(404);
  // a certa: a cópia abre-se logo (quem deu a frase-passe fica com ela aberta)
  const pedidos = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/docs')) pedidos.push(r.postData() || ''); });
  await page.fill('#cifra-frase', FRASE);
  await page.click('#cifraOk');
  await expect(dlg).toBeHidden();
  await expect(toast(page)).toContainText('cifrada com a mesma frase-passe');
  await expect(title(page)).toHaveValue('Original (cópia)');
  await unlocked(page);
  await expect(page.locator(row(COPIA) + ' .lock-mark')).toHaveCount(1);
  // o que foi para o servidor é um ficheiro cifrado novo: outro sal (outra chave), outro IV, outro corpo
  expect(pedidos.length).toBe(1);
  expect(pedidos[0]).not.toContain(SEGREDO);
  expect(pedidos[0]).not.toContain(FRASE);
  const copia = (await serverDoc(page, server, COPIA));
  expect(copia.cifrada).toBe(true);
  const [a, b] = [C.parse(original), C.parse(copia.content)];
  expect(Buffer.from(b.salt)).not.toEqual(Buffer.from(a.salt));
  expect(Buffer.from(b.iv)).not.toEqual(Buffer.from(a.iv));
  expect(Buffer.from(b.data)).not.toEqual(Buffer.from(a.data));
  // a mesma frase-passe abre as duas, mas a chave de uma (a que fica em memória com a nota aberta) não abre a outra
  expect(await decifrado(page, server, COPIA)).toBe(texto());
  const chaveOriginal = (await C.decrypt(original, FRASE, { path: P })).key;
  await expect(C.decryptWith(chaveOriginal, copia.content, { path: COPIA })).rejects.toMatchObject({ chave: 'cifra.outraFrase' });
  // a cópia está cifrada para o caminho dela (só abre lá), e o original não abre no lugar da cópia
  expect(C.info(copia.content).path).toBe(COPIA);
  await expect(C.decrypt(original, FRASE, { path: COPIA })).rejects.toMatchObject({ chave: 'cifra.outraNota' });
  // (e o servidor não aceita o ficheiro de uma no lugar da outra: a chave de uma nota só muda com «Mudar frase-passe»)
  const troca = await page.request.put(server.base + url(COPIA), { data: { content: original, baseUpdated: copia.updated }, ...h(server) });
  expect(troca.status()).toBe(400); // (é o ficheiro de outro caminho)
  // a original ficou como estava
  expect((await serverDoc(page, server, P)).content).toBe(original);
  expect(await guardado(page, [SEGREDO, FRASE])).toEqual([]);

  // com a nota aberta e com alterações: grava primeiro, pede a frase-passe na mesma, e a cópia leva o que lá está
  await type(page, '\nSO-NA-COPIA-3305');
  await expect.poll(() => decifrado(page, server, COPIA)).toContain('SO-NA-COPIA-3305');
  await duplicar(COPIA);
  await expect(dlg).toBeVisible();
  await page.fill('#cifra-frase', FRASE);
  await page.click('#cifraOk');
  await expect(dlg).toBeHidden();
  await expect(title(page)).toHaveValue('Original (cópia) (cópia)');
  await expect(cm(page)).toContainText('SO-NA-COPIA-3305');
  const terceira = C.parse((await serverDoc(page, server, COPIA + ' (cópia)')).content);
  expect(Buffer.from(terceira.salt)).not.toEqual(Buffer.from(b.salt));
  // uma nota normal duplica-se como sempre, sem pedir nada
  await create(page, server, `${F}/Simples`, '# Simples\n\ntexto\n');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator(row(`${F}/Simples`))).toBeVisible();
  await duplicar(`${F}/Simples`);
  await expect(title(page)).toHaveValue('Simples (cópia)');
  await expect(dlg).toBeHidden();
  expect((await serverDoc(page, server, `${F}/Simples (cópia)`)).content).toBe('# Simples\n\ntexto\n');
});

test('frase-passe: mínimo de 12 caracteres e aviso de força (quatro palavras) ao cifrar e ao mudar', async ({ page, server }) => {
  const P = `${F}/Força`;
  await loginOk(page, server);
  await create(page, server, P, '# Força\n\ntexto\n');
  await openNote(page, server, P);
  const dlg = page.locator('#cifraDialog');
  const forca = page.locator('#cifra-frase-forca');
  const niveis = async () => {
    await expect(forca).toHaveAttribute('data-level', 'vazia');
    await expect(forca).toContainText('quatro palavras ao acaso');
    await expect(page.locator('#cifra-frase')).toHaveAttribute('aria-describedby', 'cifra-frase-forca');
    await page.fill('#cifra-frase', 'onze letras');
    await expect(forca).toHaveAttribute('data-level', 'curta');
    await expect(forca).toContainText('falta 1 caráter');
    await page.fill('#cifra-frase', '123456789012');
    await expect(forca).toHaveAttribute('data-level', 'fraca');
    await expect(forca).toContainText('quatro palavras ao acaso');
    await page.fill('#cifra-frase', 'Tr0ub4dor&3xyz');
    await expect(forca).toHaveAttribute('data-level', 'razoavel');
    await page.fill('#cifra-frase', FRASE);
    await expect(forca).toHaveAttribute('data-level', 'forte');
    await expect(forca).toHaveText('Forte.');
  };
  await menu(page, 'cifrar');
  await expect(dlg).toContainText('pelo menos 12 caracteres');
  await niveis();
  // só o campo da frase-passe nova tem aviso (repetir não)
  await expect(dlg.locator('.cifra-strength')).toHaveCount(1);
  // 11 caracteres não cifram; uma fraca com 12 cifra (o aviso não proíbe: só o mínimo é obrigatório)
  await page.fill('#cifra-frase', 'onze letras');
  await page.fill('#cifra-repetir', 'onze letras');
  await page.click('#cifraOk');
  await expect(page.locator('#cifraError')).toContainText('pelo menos 12 caracteres');
  expect((await serverDoc(page, server, P)).cifrada).toBeUndefined();
  await page.fill('#cifra-frase', FRASE);
  await page.fill('#cifra-repetir', FRASE);
  await page.click('#cifraOk');
  await expect(dlg).toBeHidden();
  expect((await serverDoc(page, server, P)).cifrada).toBe(true);

  // mudar a frase-passe: o mesmo aviso e o mesmo mínimo na nova (a atual não tem aviso)
  await menu(page, 'mudar-frase');
  await expect(dlg).toContainText('pelo menos 12 caracteres');
  await expect(dlg.locator('.cifra-strength')).toHaveCount(1);
  await niveis();
  await page.fill('#cifra-atual', FRASE);
  await page.fill('#cifra-frase', 'onze letras');
  await page.fill('#cifra-repetir', 'onze letras');
  await page.click('#cifraOk');
  await expect(page.locator('#cifraError')).toContainText('pelo menos 12 caracteres');
  expect(await decifrado(page, server, P)).toContain('texto');
  await page.click('#cifraCancel');

  // uma nota de antes deste mínimo, com uma frase-passe de 8 caracteres, continua a abrir-se
  const ANTIGA = `${F}/Antiga`;
  await create(page, server, ANTIGA, '# por cifrar\n');
  const d = await serverDoc(page, server, ANTIGA);
  const { file } = await C.encrypt(texto(), 'oito1234', { check: false, path: ANTIGA });
  expect((await page.request.put(server.base + url(ANTIGA), { data: { content: file, baseUpdated: d.updated, cifra: 'cifrar' }, ...h(server) })).status()).toBe(200);
  await openNote(page, server, ANTIGA);
  await unlock(page, 'oito1234');
  await unlocked(page);
});

test('gestores de passwords: frase-passe nova e atual marcadas como tal, com o nome da nota como utilizador', async ({ page, server }) => {
  const P = `${F}/Gestor`;
  await loginOk(page, server);
  await create(page, server, P, '# Gestor\n\ntexto\n');
  await openNote(page, server, P);
  const dlg = page.locator('#cifraDialog');
  // o «utilizador» escondido: o nome da nota (e não o da conta da app), antes dos campos da frase-passe
  const conta = async () => {
    const u = dlg.locator('input[autocomplete="username"]');
    await expect(u).toHaveCount(1);
    await expect(u).toHaveValue('Nota: ' + P);
    await expect(u).toBeHidden();
    expect(await u.evaluate((e) => ({ type: e.type, name: e.name, readOnly: e.readOnly, antes: Boolean(e.compareDocumentPosition(e.form.querySelector('input[type=password]')) & Node.DOCUMENT_POSITION_FOLLOWING) }))).toEqual({ type: 'text', name: 'username', readOnly: true, antes: true });
    expect(await dlg.locator('input[type="password"]').evaluateAll((es) => es.some((e) => e.hasAttribute('data-lpignore') || e.hasAttribute('data-1p-ignore') || e.autocomplete === 'off'))).toBe(false);
    await expect(page.locator('#cifraForm')).not.toHaveAttribute('autocomplete');
  };
  const auto = (id, v) => expect(page.locator(id)).toHaveAttribute('autocomplete', v);

  // cifrar: as duas são a frase-passe nova
  await menu(page, 'cifrar');
  await conta();
  await auto('#cifra-frase', 'new-password');
  await auto('#cifra-repetir', 'new-password');
  await page.fill('#cifra-frase', FRASE);
  await page.fill('#cifra-repetir', FRASE);
  await page.click('#cifraOk');
  await expect(dlg).toBeHidden();
  // (fechado o diálogo, os campos e a frase-passe saem da página)
  await expect(dlg.locator('input')).toHaveCount(0);
  // mudar: a atual e as duas novas
  await menu(page, 'mudar-frase');
  await conta();
  await auto('#cifra-atual', 'current-password');
  await auto('#cifra-frase', 'new-password');
  await auto('#cifra-repetir', 'new-password');
  await page.click('#cifraCancel');
  // decifrar: a atual
  await menu(page, 'decifrar');
  await conta();
  await auto('#cifra-frase', 'current-password');
  await page.click('#cifraCancel');
  // desbloquear: a atual, com o nome da nota; ao mudar de nota, o utilizador muda com ela
  await menu(page, 'bloquear');
  await expect(lockPane(page)).toBeVisible();
  await auto('#lockInput', 'current-password');
  await expect(page.locator('#lockForm')).not.toHaveAttribute('autocomplete');
  const u = page.locator('#lockUser');
  await expect(u).toHaveValue('Nota: ' + P);
  await expect(u).toBeHidden();
  expect(await u.evaluate((e) => [e.type, e.name, e.autocomplete, e.readOnly])).toEqual(['text', 'username', 'username', true]);
  await createEncrypted(page, server, `${F}/Gestor 2`);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.dblclick(row(`${F}/Gestor 2`));
  await expect(title(page)).toHaveValue('Gestor 2');
  await expect(lockPane(page)).toBeVisible();
  await expect(u).toHaveValue(`Nota: ${F}/Gestor 2`);
  // a página de entrada da app continua a ser a única com o utilizador da conta
  await unlock(page);
  await unlocked(page);
});

test('uma nota normal cujo texto começa pela linha do cabeçalho de uma nota cifrada abre-se e grava-se como texto', async ({ page, server }) => {
  const P = `${F}/Sobre o formato`;
  await loginOk(page, server);
  await create(page, server, P, C.MAGIC + '\n\nComo é o ficheiro de uma nota cifrada.\n');
  await openNote(page, server, P);
  // não é uma nota cifrada: não pede frase-passe, e o texto está à vista
  await expect(lockPane(page)).toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/note-cifrada/);
  await expect(cm(page)).toContainText('Como é o ficheiro de uma nota cifrada.');
  await expect(page.locator(row(P) + ' .lock-mark')).toHaveCount(0);
  // escrever grava (dantes o servidor recusava com «falta o corpo cifrado» e a app ficava a tentar)
  await type(page, '\nLINHA-NOVA-7718');
  await expect(page.locator('#status')).toContainText('Guardado');
  const d = await serverDoc(page, server, P);
  expect(d.cifrada).toBeUndefined();
  expect(d.content).toBe(C.MAGIC + '\n\nComo é o ficheiro de uma nota cifrada.\n\nLINHA-NOVA-7718');
  // cifra-se e decifra-se como outra qualquer
  await menu(page, 'cifrar');
  await page.fill('#cifra-frase', FRASE);
  await page.fill('#cifra-repetir', FRASE);
  await page.click('#cifraOk');
  await expect(page.locator('#cifraDialog')).toBeHidden();
  expect(await decifrado(page, server, P)).toBe(d.content);
  await menu(page, 'decifrar');
  await page.fill('#cifra-frase', FRASE);
  await page.click('#cifraOk');
  await expect(page.locator('#cifraDialog')).toBeHidden();
  await expect(toast(page)).toContainText('Nota decifrada');
  await expect(cm(page)).toContainText('LINHA-NOVA-7718');
  const fim = await serverDoc(page, server, P);
  expect(fim.cifrada).toBeUndefined();
  expect(fim.content).toBe(d.content);
});
