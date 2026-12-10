'use strict';
// Notas cifradas contra um servidor malicioso. O servidor
// malicioso é simulado com page.route (reescreve as respostas) e escrevendo diretamente nos ficheiros de dados.
// Cada teste prova uma correção: a app não aceita do servidor o que não consegue autenticar.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { test, expect, loginOk } = require('./fixtures');
const C = require('../../public/js/cifra.js');

test.describe.configure({ mode: 'serial' });
// Sem service worker: o servidor malicioso é feito com page.route, e um pedido que passe pelo service worker não é
// visto pela rota (o Playwright avisa disto). Com a máquina carregada, o service worker acabava de instalar e tomava
// conta da página a meio do primeiro passo: o pedido forjado ia ao servidor verdadeiro, que mudava mesmo o nome
// (a nota «Qualquer» ficava «Qualquer2», ou a «Banco» ficava «Banco novo», na falha da CI do PR #8).
test.use({ serviceWorkers: 'block' });
const R = 'ServidorMau';
const FRASE = 'correta bateria cavalo agrafo';
const h = (server) => ({ headers: { Origin: server.base } });
const url = (p) => '/api/docs/' + encodeURIComponent(p);
const title = (page) => page.locator('#docTitle');
const cm = (page) => page.locator('.editor-pane .cm-content');
const lockPane = (page) => page.locator('#lockPane');
const notice = (page) => page.locator('#cipherNotice');
const toast = (page) => page.locator('#toast');
const create = (page, server, p, content) => page.request.post(server.base + '/api/docs', { data: { path: p, content }, ...h(server) });
const serverDoc = async (page, server, p) => (await page.request.get(server.base + url(p), h(server))).json();
const disco = (server, p) => path.join(server.dataDir, ...p.split('/')) + '.md';
const decifrado = async (page, server, p) => (await C.decrypt((await serverDoc(page, server, p)).content, FRASE, { path: p })).text;
async function createEncrypted(page, server, p, content) {
  expect((await create(page, server, p, '# por cifrar\n')).status()).toBe(201);
  const d = await serverDoc(page, server, p);
  const { file } = await C.encrypt(content, FRASE, { path: p });
  const r = await page.request.put(server.base + url(p), { data: { content: file, baseUpdated: d.updated, cifra: 'cifrar' }, ...h(server) });
  expect(r.status()).toBe(200);
  return file;
}
function ficheiroV1(content, sal = crypto.randomBytes(16)) {
  const iv = crypto.randomBytes(12);
  const chave = crypto.pbkdf2Sync(FRASE.normalize('NFC'), sal, 600000, 32, 'sha256');
  const c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  c.setAAD(Buffer.from(C.MAGIC_V1, 'utf8'));
  const data = Buffer.concat([c.update(content, 'utf8'), c.final(), c.getAuthTag()]);
  return C.format({ version: 1, iterations: 600000, salt: sal, iv, data });
}
const openNote = async (page, server, p) => {
  await page.goto(server.base + '/#' + encodeURIComponent(p));
  await expect(title(page)).toHaveValue(p.slice(p.lastIndexOf('/') + 1));
};
const unlock = async (page) => {
  await expect(lockPane(page)).toBeVisible();
  await page.fill('#lockInput', FRASE);
  await page.click('#lockBtn');
};
const seen = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('markton:cifra-contadores') || '{}'));
const type = async (page, text) => {
  await cm(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
};
// Um «servidor» que, ao mudar o nome ou mover, responde 409 com a lista `cifradas` que quiser. Conta os pedidos e
// guarda os que chegarem com ficheiros cifrados de novo (não pode chegar nenhum)
async function forja(page, rota, lista) {
  const f = { pedidos: 0, enviados: [] };
  await page.route((u) => u.pathname === rota, async (route) => {
    f.pedidos++;
    const body = route.request().postDataJSON() || {};
    if (body.cifradas) { f.enviados.push(body.cifradas); return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"não devia chegar aqui"}' }); }
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'x', cifrada: true, cifradas: lista() }) });
  });
  return f;
}
// O pedido chegou ao servidor forjado e a app recusou-o. Espera-se pelo pedido e pelo aviso dele com o motivo completo:
// o aviso do passo anterior pode ainda estar à vista, e «Recusado: nada mudou» e «não faz parte» estão em todos
// («…o que não faz parte desta mudança (motivo). Recusado: nada mudou.»). Sem isto, o teste seguia com o aviso antigo,
// tirava a forja e o pedido ainda por fazer ia ao servidor verdadeiro.
async function recusado(page, f, motivo) {
  await expect.poll(() => f.pedidos, { message: 'o pedido chegou ao servidor forjado' }).toBe(1);
  await expect(toast(page)).toContainText(`(${motivo}). Recusado: nada mudou.`);
  await expect(page.locator('#cifraDialog')).toBeHidden();
  expect(f.enviados).toEqual([]);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
}

test('ALTO: o servidor não consegue que a app cifre o texto de uma nota para o caminho de outra (mudar o nome, mover a pasta)', async ({ page, server }) => {
  const A = `${R}/T1/Banco`;
  const B = `${R}/T1/Saude`;
  const N = `${R}/T1/Qualquer`;
  await loginOk(page, server);
  await createEncrypted(page, server, A, '# A\n\nNOTA-DO-BANCO\n');
  const fileB = await createEncrypted(page, server, B, '# B\n\nNOTA-DA-SAUDE\n');
  const fileA = (await serverDoc(page, server, A)).content;
  expect((await create(page, server, N, '# Qualquer\n')).status()).toBe(201);
  // as duas notas cifradas abertas (a chave de B fica em memória, no separador dela)
  await openNote(page, server, B); await unlock(page); await expect(cm(page)).toContainText('NOTA-DA-SAUDE');
  await page.dblclick('.doctab-btn[aria-selected="true"]'); // (fica com separador próprio)
  await openNote(page, server, A); await unlock(page); await expect(cm(page)).toContainText('NOTA-DO-BANCO');
  await page.dblclick('.doctab-btn[aria-selected="true"]');

  // 1) mudar o nome de uma nota normal: «tens de cifrar B para A». Recusado, sem pedir frase-passe nenhuma
  await openNote(page, server, N);
  let f = await forja(page, url(N) + '/rename', () => [{ de: B, para: A, content: fileB, updated: 0 }]);
  await title(page).fill('Qualquer2');
  await title(page).press('Enter');
  await recusado(page, f, `"${N}" não é uma nota cifrada`);

  // 2) mudar o nome da própria nota A: o servidor manda o ficheiro de B como se fosse o de A, ou o par trocado
  await openNote(page, server, A);
  await expect(cm(page)).toContainText('NOTA-DO-BANCO');
  for (const [lista, porque] of [
    [[{ de: A, para: `${R}/T1/Banco novo`, content: fileB, updated: 0 }], `o ficheiro enviado como "${A}" é de "${B}"`],
    [[{ de: B, para: `${R}/T1/Banco novo`, content: fileB, updated: 0 }], `"${B}" não faz parte do que se está a mudar`],
    [[{ de: A, para: B, content: fileA, updated: 0 }], `"${A}" iria para "${B}", e não para "${R}/T1/Banco novo"`],
    [[{ de: A, para: `${R}/T1/Banco novo`, content: fileA, updated: 0 }, { de: B, para: A, content: fileB, updated: 0 }], 'mais de uma nota']
  ]) {
    f = await forja(page, url(A) + '/rename', () => lista);
    await title(page).fill('Banco novo');
    await title(page).press('Enter');
    await recusado(page, f, porque);
    await expect(title(page)).toHaveValue('Banco');
  }

  // 3) mudar o nome da pasta: trocar A e B (com a frase-passe pedida uma vez para as duas), ou mandar repetidos
  await page.reload(); // (sem chaves em memória: tem de pedir a frase-passe, e nem assim aceita)
  await expect(page.locator(`.folder-row[data-path="${R}/T1"]`)).toBeVisible();
  for (const [lista, porque] of [
    [[{ de: A, para: `${R}/T1b/Saude`, content: fileA, updated: 0 }, { de: B, para: `${R}/T1b/Banco`, content: fileB, updated: 0 }], `"${A}" iria para "${R}/T1b/Saude", e não para "${R}/T1b/Banco"`],
    [[{ de: A, para: `${R}/T1b/Banco`, content: fileB, updated: 0 }], `o ficheiro enviado como "${A}" é de "${B}"`],
    [[{ de: A, para: `${R}/T1b/Banco`, content: fileA, updated: 0 }, { de: A, para: `${R}/T1b/Banco`, content: fileA, updated: 0 }], 'notas repetidas'],
    [[{ de: `${R}/Outra/Coisa`, para: `${R}/T1b/Coisa`, content: fileB, updated: 0 }], `"${R}/Outra/Coisa" não faz parte do que se está a mudar`]
  ]) {
    f = await forja(page, '/api/pastas/' + encodeURIComponent(`${R}/T1`) + '/rename', () => lista);
    await page.hover(`.folder-row[data-path="${R}/T1"]`);
    await page.click(`.row-wrap.folder:has(> [data-path="${R}/T1"]) .row-act:not(.danger)`);
    await page.locator('.popover button', { hasText: 'Mudar o nome' }).click();
    await page.locator('#docList .inline-edit').fill('T1b');
    await page.keyboard.press('Enter');
    await recusado(page, f, porque);
    await page.keyboard.press('Escape');
  }
  // nada mudou no servidor: cada nota abre com o seu texto, no seu caminho
  expect(await decifrado(page, server, A)).toContain('NOTA-DO-BANCO');
  expect(await decifrado(page, server, B)).toContain('NOTA-DA-SAUDE');

  // 4) com mais de uma nota (legítimas), o pedido da frase-passe mostra o que vai para onde
  await page.hover(`.folder-row[data-path="${R}/T1"]`);
  await page.click(`.row-wrap.folder:has(> [data-path="${R}/T1"]) .row-act:not(.danger)`);
  await page.locator('.popover button', { hasText: 'Mudar o nome' }).click();
  await page.locator('#docList .inline-edit').fill('T1c');
  await page.keyboard.press('Enter');
  await expect(page.locator('#cifraDialog .cifra-moves')).toContainText(`${R} / T1 / Banco → ${R} / T1c / Banco`);
  await expect(page.locator('#cifraDialog .cifra-moves')).toContainText(`${R} / T1 / Saude → ${R} / T1c / Saude`);
  await page.fill('#cifra-frase', FRASE);
  await page.click('#cifraOk');
  await expect(page.locator('#cifraDialog')).toBeHidden();
  await expect.poll(async () => (await page.request.get(server.base + url(`${R}/T1c/Banco`), h(server))).status()).toBe(200);
  expect(await decifrado(page, server, `${R}/T1c/Banco`)).toContain('NOTA-DO-BANCO');
  expect(await decifrado(page, server, `${R}/T1c/Saude`)).toContain('NOTA-DA-SAUDE');
});

test('ALTO: restaurar do lixo só aceita o destino pedido (ou «(restaurado)») e as notas que estavam no item', async ({ page, server }) => {
  const P = `${R}/T5/Cofre`;
  const X = `${R}/T5/Outro cofre`;
  await loginOk(page, server);
  const fileP = await createEncrypted(page, server, P, '# P\n\nNOTA-P\n');
  const fileX = await createEncrypted(page, server, X, '# X\n\nNOTA-X\n');
  expect((await page.request.delete(server.base + url(P), h(server))).status()).toBeLessThan(300);
  await page.goto(server.base + '/');
  await page.click('#accountBtn');
  await page.click('.popover button:has-text("Lixo")');
  // Uma só rota para as três respostas. Tirar a rota (unrouteAll) e pô-la de novo em cada volta desligava e voltava a
  // ligar a interceção, e de vez em quando (cerca de 1 em 10 com os 2 workers da CI) o pedido da volta seguinte
  // chegava ao servidor verdadeiro, que repunha a nota a sério («Reposto.» em vez da recusa).
  let resposta = null;
  const enviados = [];
  await page.route((u) => u.pathname === '/api/lixo/restaurar', async (route) => {
    const body = route.request().postDataJSON() || {};
    if (body.cifradas) { enviados.push(body); return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }); }
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'x', cifrada: true, ...resposta }) });
  });
  for (const [r, porque] of [
    [{ destino: X, cifradas: [{ de: P, para: X, content: fileP, updated: 0 }] }, 'destino inesperado'],
    [{ destino: `${P} (restaurado)`, cifradas: [{ de: X, para: `${P} (restaurado)`, content: fileX, updated: 0 }] }, 'não faz parte'],
    [{ destino: `${P} (restaurado)`, cifradas: [{ de: P, para: `${P} (restaurado)`, content: fileX, updated: 0 }] }, 'é de']
  ]) {
    resposta = r;
    await page.click('.trash-item:has-text("Cofre") .btn:has-text("Restaurar")');
    await expect(toast(page)).toContainText('Recusado: nada mudou');
    await expect(toast(page)).toContainText(porque);
    expect(enviados).toEqual([]);
  }
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  expect(await decifrado(page, server, X)).toContain('NOTA-X');
});

test('MÉDIO: um 409 com «contador» não fica guardado sem ser autenticado; é um conflito, e a nota continua a gravar', async ({ page, server }) => {
  const P = `${R}/T2/Diario`;
  await loginOk(page, server);
  await createEncrypted(page, server, P, '# D\n\nTEXTO\n');
  await openNote(page, server, P); await unlock(page); await expect(cm(page)).toContainText('TEXTO');
  const visto = (await seen(page))[P];
  let forjados = 0;
  await page.route((u) => u.pathname === url(P), async (route) => {
    if (route.request().method() === 'PUT') {
      forjados++;
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'x', cifrada: true, contador: Number.MAX_SAFE_INTEGER }) });
    }
    return route.continue();
  });
  await type(page, '\nMAIS');
  // a app leu e decifrou a versão do servidor: o contador dela é o 1, e não o que o 409 dizia. Não repete em ciclo
  await expect(page.locator('#conflict')).toBeVisible({ timeout: 15000 });
  expect((await seen(page))[P]).toBe(visto);
  await page.waitForTimeout(500);
  expect(forjados).toBe(1);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  // o servidor volta a ser honesto: «Manter a minha» grava, com o contador seguinte ao autenticado
  await page.click('#conflictKeep');
  await expect.poll(() => decifrado(page, server, P)).toContain('MAIS');
  expect(C.info((await serverDoc(page, server, P)).content).counter).toBe(visto + 1);
  await type(page, '\nDEPOIS');
  await expect.poll(() => decifrado(page, server, P)).toContain('DEPOIS');
  await expect(page.locator('#status')).not.toContainText('Contador inválido');
  expect((await seen(page))[P]).toBeLessThan(1000);
});

test('MÉDIO: um ficheiro da versão 1 (de outra nota) tem sempre um aviso forte; num dispositivo que já viu a nota na 2 é recusado', async ({ page, server }) => {
  const A = `${R}/T3/Banco`;
  await loginOk(page, server);
  const v2 = await createEncrypted(page, server, A, '# A\n\nNOTA-DO-BANCO\n');
  const v1 = ficheiroV1('# B\n\nNOTA-DE-OUTRA\n');
  fs.writeFileSync(disco(server, A), v1);
  // num dispositivo que nunca viu a nota: abre, mas o aviso diz que pode ser de outra nota (e não é discreto)
  await openNote(page, server, A); await unlock(page);
  await expect(cm(page)).toContainText('NOTA-DE-OUTRA');
  await expect(notice(page)).toBeVisible();
  await expect(notice(page)).not.toHaveClass(/discreto|lembrete/);
  await expect(notice(page)).toContainText('pode ser o ficheiro de outra nota cifrada com a mesma frase-passe');
  // num dispositivo que já a viu na versão 2: recusado, com «Abrir mesmo assim»
  const outro = await page.context().browser().newContext();
  const p2 = await outro.newPage();
  await loginOk(p2, server);
  fs.writeFileSync(disco(server, A), v2);
  await openNote(p2, server, A); await unlock(p2);
  await expect(cm(p2)).toContainText('NOTA-DO-BANCO');
  fs.writeFileSync(disco(server, A), v1);
  await p2.reload();
  await expect(title(p2)).toHaveValue('Banco');
  await unlock(p2);
  await expect(p2.locator('#lockError')).toContainText('o ficheiro de outra nota');
  await expect(lockPane(p2)).toBeVisible();
  await expect(p2.locator('body')).not.toContainText('NOTA-DE-OUTRA');
  await expect(p2.locator('#lockForce')).toBeVisible();
  // «Abrir mesmo assim» mostra-a, com o aviso de que este dispositivo já a tinha visto na versão 2
  await p2.click('#lockForce');
  await expect(cm(p2)).toContainText('NOTA-DE-OUTRA');
  await expect(notice(p2)).toContainText('Abriste esta nota mesmo assim');
  // e com a nota aberta, trocada por baixo (agora uma versão 1 com a mesma chave: da mesma nota, de antes do formato
  // novo): bloqueia com a mesma explicação, sem mostrar o texto antigo
  fs.writeFileSync(disco(server, A), v2);
  const outro2 = await page.context().browser().newContext();
  const p3 = await outro2.newPage();
  await loginOk(p3, server);
  await openNote(p3, server, A); await unlock(p3);
  await expect(cm(p3)).toContainText('NOTA-DO-BANCO');
  const antigaDaMesma = ficheiroV1('# A\n\nVERSAO-ANTIGA-V1\n', Buffer.from(C.parse(v2).salt));
  fs.writeFileSync(disco(server, A), antigaDaMesma);
  await p3.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(toast(p3)).toContainText('chegou no formato antigo');
  await expect(lockPane(p3)).toBeVisible();
  await expect(p3.locator('body')).not.toContainText('VERSAO-ANTIGA-V1');
  await outro.close();
  await outro2.close();
});

test('BAIXO: um servidor que finge mudar o nome não apaga o contador visto (a versão antiga continua a dar aviso)', async ({ page, server }) => {
  const P = `${R}/T4/Caderno`;
  await loginOk(page, server);
  const antiga = await createEncrypted(page, server, P, '# C\n\nVELHO\n');
  await openNote(page, server, P); await unlock(page); await expect(cm(page)).toContainText('VELHO');
  await type(page, '\nNOVO');
  await expect.poll(async () => C.info((await serverDoc(page, server, P)).content).counter).toBeGreaterThan(1);
  const visto = (await seen(page))[P];
  expect(visto).toBeGreaterThan(1);
  // o servidor responde 200 a «mudar o nome» sem fazer nada
  await page.route((u) => u.pathname === url(P) + '/rename', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ path: `${R}/T4/Outro`, links: 0 }) }));
  await title(page).fill('Outro');
  await title(page).press('Enter');
  await page.waitForTimeout(500);
  expect((await seen(page))[P]).toBe(visto);
  expect((await seen(page))[`${R}/T4/Outro`]).toBeUndefined();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  // e depois repõe a versão antiga no caminho original: o aviso aparece
  fs.writeFileSync(disco(server, P), antiga);
  await page.goto('about:blank');
  await openNote(page, server, P); await unlock(page);
  await expect(cm(page)).toContainText('VELHO');
  await expect(notice(page)).toContainText('Esta versão é mais antiga do que a última que este dispositivo abriu');
});

test('BAIXO: mudar de sítio começa acima do que se viu no caminho novo (sem falso aviso de versão antiga)', async ({ page, server }) => {
  const P = `${R}/T6/Origem`;
  const D = `${R}/T6/Destino`;
  await loginOk(page, server);
  await createEncrypted(page, server, P, '# O\n\nORIGEM\n');
  // este dispositivo viu, há pouco, outra nota no caminho de destino (com um contador grande, do relógio)
  const grande = Math.floor(Date.now() / 1000) + 1000;
  await page.evaluate(([d, n]) => { const m = JSON.parse(localStorage.getItem('markton:cifra-contadores') || '{}'); m[d] = n; localStorage.setItem('markton:cifra-contadores', JSON.stringify(m)); }, [D, grande]);
  await openNote(page, server, P); await unlock(page); await expect(cm(page)).toContainText('ORIGEM');
  await title(page).fill('Destino');
  await title(page).press('Enter');
  await expect.poll(async () => (await page.request.get(server.base + url(D), h(server))).status()).toBe(200);
  expect(C.info((await serverDoc(page, server, D)).content).counter).toBe(grande + 1);
  await page.goto('about:blank');
  await openNote(page, server, D); await unlock(page);
  await expect(cm(page)).toContainText('ORIGEM');
  await expect(notice(page)).toBeHidden();
});

test('BAIXO: uma nota que este dispositivo viu cifrada e chega em texto simples tem um aviso forte', async ({ page, server }) => {
  const P = `${R}/T7/Segredos`;
  await loginOk(page, server);
  await createEncrypted(page, server, P, '# S\n\nCIFRADO\n');
  await openNote(page, server, P); await unlock(page); await expect(cm(page)).toContainText('CIFRADO');
  // o servidor põe texto simples no lugar dela
  fs.writeFileSync(disco(server, P), '# S\n\nescreve aqui o PIN\n');
  await page.goto('about:blank');
  await openNote(page, server, P);
  await expect(cm(page)).toContainText('escreve aqui o PIN');
  await expect(notice(page)).toBeVisible();
  await expect(notice(page)).toContainText('Esta nota era cifrada neste dispositivo e chegou em texto simples');
  expect((await seen(page))[P]).toBeGreaterThan(0);
  // fica até a pessoa confirmar que foi ela que a decifrou
  await page.goto('about:blank');
  await openNote(page, server, P);
  await expect(notice(page)).toBeVisible();
  await page.click('#cipherNoticeBtn');
  await expect(notice(page)).toBeHidden();
  expect((await seen(page))[P]).toBeUndefined();
});

test('BAIXO (N3): restaurar só aceita «X (restaurado)» se essa nota ainda não existir', async ({ page, server }) => {
  const P = `${R}/N3/Cofre`;
  const Y = `${P} (restaurado)`;
  await loginOk(page, server);
  const fileP = await createEncrypted(page, server, P, '# P\n\nNOTA-P\n');
  expect((await page.request.delete(server.base + url(P), h(server))).status()).toBeLessThan(300);
  // um restauro anterior já deixou uma «Cofre (restaurado)», cifrada; e o nome «Cofre» está outra vez ocupado
  const fileY = await createEncrypted(page, server, Y, '# Y\n\nNOTA-Y\n');
  expect((await create(page, server, P, '# outra no mesmo sítio\n')).status()).toBe(201);
  await page.goto(server.base + '/');
  await page.click('#accountBtn');
  await page.click('.popover button:has-text("Lixo")');
  // o servidor diz que o destino é a «(restaurado)» que já existe: recusado, nada enviado, a nota que lá está fica
  const enviados = [];
  await page.route((u) => u.pathname === '/api/lixo/restaurar', async (route) => {
    const body = route.request().postDataJSON() || {};
    if (body.cifradas) { enviados.push(body); return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }); }
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'x', cifrada: true, destino: Y, cifradas: [{ de: P, para: Y, content: fileP, updated: 0 }] }) });
  });
  await page.click('.trash-item:has-text("Cofre") .btn:has-text("Restaurar")');
  await expect(toast(page)).toContainText('Recusado: nada mudou');
  await expect(toast(page)).toContainText(`"${Y}" já existe`);
  await expect(page.locator('#cifraDialog')).toBeHidden();
  expect(enviados).toEqual([]);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  expect((await serverDoc(page, server, Y)).content).toBe(fileY);
  // com o servidor honesto, volta como «Cofre (restaurado 2)», cifrada para lá
  await page.click('.trash-item:has-text("Cofre") .btn:has-text("Restaurar")');
  await expect(page.locator('#cifraDialog')).toBeVisible();
  await page.fill('#cifra-frase', FRASE);
  await page.click('#cifraOk');
  await expect(page.locator('#cifraDialog')).toBeHidden();
  await expect.poll(() => decifrado(page, server, `${P} (restaurado 2)`).catch(() => '')).toContain('NOTA-P');
  expect(await decifrado(page, server, Y)).toContain('NOTA-Y');
});

test('BAIXO (N1): a chave de uma versão 1 recusada também se esquece por inatividade; «Abrir mesmo assim» deixa de estar lá', async ({ page, server }) => {
  const A = `${R}/N1/Banco`;
  await page.clock.install();
  await loginOk(page, server);
  await createEncrypted(page, server, A, '# A\n\nNOTA-DO-BANCO\n');
  await openNote(page, server, A); await unlock(page); await expect(cm(page)).toContainText('NOTA-DO-BANCO');
  fs.writeFileSync(disco(server, A), ficheiroV1('# B\n\nSEGREDO-V1\n'));
  await page.goto('about:blank');
  await openNote(page, server, A); await unlock(page);
  await expect(page.locator('#lockForce')).toBeVisible();
  // 2 horas sem tocar na app (o máximo configurável é 60 min)
  await page.clock.fastForward('02:00:00');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#lockForce')).toBeHidden();
  await expect(page.locator('#lockError')).toHaveText('Bloqueada por inatividade.');
  await expect(lockPane(page)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('SEGREDO-V1');
  // só com a frase-passe outra vez (e volta a ser recusada, com «Abrir mesmo assim»)
  await unlock(page);
  await expect(page.locator('#lockForce')).toBeVisible();
  await page.click('#lockForce');
  await expect(cm(page)).toContainText('SEGREDO-V1');
});
