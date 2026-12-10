'use strict';
// Notas cifradas, formato 2: o ficheiro está ligado ao caminho da nota (trocar ficheiros no disco não abre a nota
// errada), um contador por gravação (uma versão antiga reposta é assinalada), mudar de sítio (nome, pasta, pasta
// inteira, restaurar do lixo) cifra de novo para o caminho novo, e as notas da versão 1 abrem e passam à 2.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { test, expect, loginOk } = require('./fixtures');
const C = require('../../public/js/cifra.js');

test.describe.configure({ mode: 'serial' });

const R = 'CifradasV2'; // tudo numa pasta só deste ficheiro (o servidor é partilhado com outros ficheiros)
const FRASE = 'correta bateria cavalo agrafo';
const OUTRA = 'outra frase-passe bem comprida';
const SEGREDO = 'SEGREDO-9081';
const h = (server) => ({ headers: { Origin: server.base } });
const url = (p) => '/api/docs/' + encodeURIComponent(p);
const title = (page) => page.locator('#docTitle');
const cm = (page) => page.locator('.editor-pane .cm-content');
const lockPane = (page) => page.locator('#lockPane');
const dlg = (page) => page.locator('#cifraDialog');
const notice = (page) => page.locator('#cipherNotice');
const toast = (page) => page.locator('#toast');
const texto = (extra = '') => `# Cofre\n\nO código é ${SEGREDO}.\n${extra}`;

const create = (page, server, p, content) => page.request.post(server.base + '/api/docs', { data: { path: p, content }, ...h(server) });
const serverDoc = async (page, server, p) => (await page.request.get(server.base + url(p), h(server))).json();
const status = async (page, server, p) => (await page.request.get(server.base + url(p), h(server))).status();
const decifrado = async (page, server, p, frase = FRASE) => (await C.decrypt((await serverDoc(page, server, p)).content, frase, { path: p })).text;
const disco = (server, p) => path.join(server.dataDir, ...p.split('/')) + '.md';
async function createEncrypted(page, server, p, frase = FRASE, content = texto()) {
  expect((await create(page, server, p, '# por cifrar\n')).status()).toBe(201);
  const d = await serverDoc(page, server, p);
  const { file } = await C.encrypt(content, frase, { path: p });
  const r = await page.request.put(server.base + url(p), { data: { content: file, baseUpdated: d.updated, cifra: 'cifrar' }, ...h(server) });
  expect(r.status()).toBe(200);
  return file;
}
// Um ficheiro da versão 1 (sem caminho nem contador), como os que a app escrevia antes
function ficheiroV1(content, frase = FRASE) {
  const sal = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const chave = crypto.pbkdf2Sync(frase.normalize('NFC'), sal, 600000, 32, 'sha256');
  const c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  c.setAAD(Buffer.from(C.MAGIC_V1, 'utf8'));
  const data = Buffer.concat([c.update(content, 'utf8'), c.final(), c.getAuthTag()]);
  return C.format({ version: 1, iterations: 600000, salt: sal, iv, data });
}
const openNote = async (page, server, p) => {
  await page.goto(server.base + '/#' + encodeURIComponent(p));
  await expect(title(page)).toHaveValue(p.slice(p.lastIndexOf('/') + 1));
};
const unlock = async (page, frase = FRASE) => {
  await expect(lockPane(page)).toBeVisible();
  await page.fill('#lockInput', frase);
  await page.click('#lockBtn');
};
const unlocked = async (page, marca = SEGREDO) => {
  await expect(lockPane(page)).toBeHidden();
  await expect(cm(page)).toContainText(marca);
};
const type = async (page, text) => {
  await cm(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
};
const passphrase = async (page, frase) => {
  await expect(dlg(page)).toBeVisible();
  await page.fill('#cifra-frase', frase);
  await page.click('#cifraOk');
};
const folderMenu = async (page, f) => {
  await page.hover(`.folder-row[data-path="${f}"]`);
  await page.click(`.row-wrap.folder:has(> [data-path="${f}"]) .row-act:not(.danger)`);
};
const docs = async (page, server) => {
  const r = await page.request.get(server.base + '/api/docs', h(server));
  const j = await r.json();
  if (!j.docs) throw new Error('GET /api/docs ' + r.status() + ' ' + JSON.stringify(j));
  return j.docs.map((d) => d.path);
};

test('ficheiros trocados no disco: a nota não abre o da outra e diz porquê (não «frase-passe errada»)', async ({ page, server }) => {
  const A = `${R}/Troca/Banco`;
  const B = `${R}/Troca/Saúde`;
  await loginOk(page, server);
  await createEncrypted(page, server, A, FRASE, texto('\nNOTA-DO-BANCO\n'));
  await createEncrypted(page, server, B, FRASE, texto('\nNOTA-DA-SAUDE\n'));
  // quem tem acesso aos ficheiros troca-os (mesma frase-passe: na versão 1, abriria o texto da outra)
  const fa = fs.readFileSync(disco(server, A), 'utf8');
  const fb = fs.readFileSync(disco(server, B), 'utf8');
  fs.writeFileSync(disco(server, A), fb);
  fs.writeFileSync(disco(server, B), fa);

  await openNote(page, server, A);
  await unlock(page);
  await expect(page.locator('#lockError')).toContainText('Este ficheiro não pertence a esta nota (pode ter sido trocado ou movido fora do Markton)');
  await expect(page.locator('#lockError')).toContainText(B);
  await expect(page.locator('#lockError')).not.toContainText('Frase-passe errada');
  await expect(lockPane(page)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('NOTA-DA-SAUDE');

  // com a nota aberta, trocada por baixo: ao sincronizar bloqueia com a mesma explicação
  fs.writeFileSync(disco(server, A), fa);
  fs.writeFileSync(disco(server, B), fb);
  await openNote(page, server, A);
  await unlock(page);
  await unlocked(page, 'NOTA-DO-BANCO');
  fs.writeFileSync(disco(server, A), fb);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(toast(page)).toContainText('não pertence a esta nota');
  await expect(lockPane(page)).toBeVisible();
  await expect(page.locator('body')).not.toContainText('NOTA-DA-SAUDE');
  fs.writeFileSync(disco(server, A), fa);
});

test('uma versão antiga reposta no servidor abre com o aviso «mais antiga do que a última que este dispositivo abriu»', async ({ page, server }) => {
  const P = `${R}/Reposta/Caderno`;
  await loginOk(page, server);
  const antiga = await createEncrypted(page, server, P);
  expect(C.info(antiga).counter).toBe(1);
  await openNote(page, server, P);
  await unlock(page);
  await unlocked(page);
  await expect(notice(page)).toBeHidden();
  // gravar aqui sobe o contador
  await type(page, '\nESCRITO-DEPOIS');
  await expect.poll(async () => C.info((await serverDoc(page, server, P)).content).counter).toBeGreaterThan(1);
  const atual = (await serverDoc(page, server, P)).content;
  expect(await decifrado(page, server, P)).toContain('ESCRITO-DEPOIS');

  // o servidor repõe o ficheiro antigo (válido: mesma chave, mesmo caminho)
  fs.writeFileSync(disco(server, P), antiga);
  await page.reload();
  await expect(title(page)).toHaveValue('Caderno');
  await unlock(page);
  await unlocked(page);
  await expect(cm(page)).not.toContainText('ESCRITO-DEPOIS');
  await expect(notice(page)).toBeVisible();
  await expect(notice(page)).toContainText('Esta versão é mais antiga do que a última que este dispositivo abriu');
  await expect(notice(page)).not.toHaveClass(/discreto/);
  // a nota abre na mesma; «Entendido» tira o aviso
  await page.click('#cipherNoticeBtn');
  await expect(notice(page)).toBeHidden();

  // num dispositivo novo (sem nada guardado), a mesma versão antiga não tem aviso: é o limite documentado
  fs.writeFileSync(disco(server, P), atual);
  const outro = await page.context().browser().newContext();
  const p2 = await outro.newPage();
  await loginOk(p2, server);
  fs.writeFileSync(disco(server, P), antiga);
  await openNote(p2, server, P);
  await unlock(p2);
  await unlocked(p2);
  await expect(notice(p2)).toBeHidden();
  await outro.close();
  fs.writeFileSync(disco(server, P), atual);
});

test('mudar o nome, mover a nota, mudar o nome e mover a pasta, e restaurar do lixo: continua a abrir', async ({ page, server }) => {
  await loginOk(page, server);
  await createEncrypted(page, server, `${R}/Mover/Um`, FRASE, texto('\nUM\n'));
  await createEncrypted(page, server, `${R}/Mover/Dois`, FRASE, texto('\nDOIS\n'));
  await createEncrypted(page, server, `${R}/Mover/Três`, OUTRA, texto('\nTRES\n'));
  await createEncrypted(page, server, `${R}/Mover/Sub/Quatro`, FRASE, texto('\nQUATRO\n'));
  expect((await create(page, server, `${R}/Mover/Normal`, '# normal\n')).status()).toBe(201);

  // pela API (agentes, MCP) não se muda de sítio uma nota cifrada, nem a pasta onde está: 409
  const api = await page.request.post(server.base + url(`${R}/Mover/Um`) + '/rename', { data: { path: `${R}/Mover/Um pela API` }, ...h(server) });
  expect(api.status()).toBe(409);
  const apiPasta = await page.request.post(server.base + '/api/pastas/' + encodeURIComponent(`${R}/Mover`) + '/rename', { data: { path: `${R}/Mover pela API` }, ...h(server) });
  expect(apiPasta.status()).toBe(409);
  expect(await status(page, server, `${R}/Mover/Um`)).toBe(200);

  // 1) mudar o nome de uma nota aberta: a chave está em memória, não pede nada
  await openNote(page, server, `${R}/Mover/Um`);
  await unlock(page);
  await unlocked(page, 'UM');
  await title(page).fill('Um novo');
  await title(page).press('Enter');
  await expect.poll(() => docs(page, server)).toContain(`${R}/Mover/Um novo`);
  await expect(page).toHaveURL(/Um%20novo/); // (a app já reabriu a nota no caminho novo)
  await expect(dlg(page)).toBeHidden();
  await unlocked(page, 'UM');
  expect(await decifrado(page, server, `${R}/Mover/Um novo`)).toContain('UM');

  // 2) mover uma nota bloqueada: pede a frase-passe; cancelar não move nada
  await openNote(page, server, `${R}/Mover/Dois`);
  await expect(lockPane(page)).toBeVisible();
  const moverNota = async () => {
    await page.click('#moreBtn');
    await page.click('#moreMenu [data-action="move"]');
    await page.fill('#dialogInput', `${R}/Outra`);
    await page.keyboard.press('Enter');
  };
  await moverNota();
  await expect(dlg(page)).toBeVisible();
  await expect(dlg(page)).toContainText('cifrada de novo para o caminho novo');
  await page.click('#cifraCancel');
  await expect(toast(page)).toContainText('nada mudou');
  expect(await status(page, server, `${R}/Mover/Dois`)).toBe(200);
  expect(await status(page, server, `${R}/Outra/Dois`)).toBe(404);
  await moverNota();
  await passphrase(page, 'não é esta');
  await expect(page.locator('#cifraError')).toContainText('Frase-passe errada');
  await passphrase(page, FRASE);
  await expect(dlg(page)).toBeHidden();
  await expect(page.locator('#crumb')).toHaveText(/Outra \/$/);
  expect(await status(page, server, `${R}/Mover/Dois`)).toBe(404);
  expect(await decifrado(page, server, `${R}/Outra/Dois`)).toContain('DOIS');
  await unlock(page);
  await unlocked(page, 'DOIS');

  // 3) mudar o nome da pasta: uma frase-passe experimentada em todas, e a das que não abrem pedida à parte.
  //    Cancelar a meio não muda nada (tudo ou nada)
  await page.reload(); // (sem chaves em memória)
  await expect(page.locator(`.folder-row[data-path="${R}/Mover"]`)).toBeVisible();
  const mudarNomePasta = async (de, para) => {
    await folderMenu(page, de);
    await page.locator('.popover button', { hasText: 'Mudar o nome' }).click();
    await page.locator('#docList .inline-edit').fill(para);
    await page.keyboard.press('Enter');
  };
  await mudarNomePasta(`${R}/Mover`, 'Movida');
  await expect(dlg(page)).toContainText('Há 3 notas cifradas a mudar de sítio');
  await passphrase(page, 'nenhuma destas');
  await expect(page.locator('#cifraError')).toContainText('Esta frase-passe não abre nenhuma destas notas.');
  await passphrase(page, FRASE);
  await expect(page.locator('#cifraTitle')).toHaveText('Frase-passe de "Três"');
  await page.click('#cifraCancel');
  await expect(toast(page)).toContainText('nada mudou');
  for (const p of [`${R}/Mover/Um novo`, `${R}/Mover/Três`, `${R}/Mover/Sub/Quatro`, `${R}/Mover/Normal`]) expect(await status(page, server, p)).toBe(200);
  expect((await docs(page, server)).filter((p) => p.startsWith(`${R}/Movida/`))).toEqual([]);
  await mudarNomePasta(`${R}/Mover`, 'Movida');
  await passphrase(page, FRASE);
  await expect(page.locator('#cifraTitle')).toHaveText('Frase-passe de "Três"');
  await passphrase(page, OUTRA);
  await expect(dlg(page)).toBeHidden();
  await expect.poll(() => docs(page, server)).toContain(`${R}/Movida/Normal`);
  expect(await decifrado(page, server, `${R}/Movida/Um novo`)).toContain('UM');
  expect(await decifrado(page, server, `${R}/Movida/Três`, OUTRA)).toContain('TRES');
  expect(await decifrado(page, server, `${R}/Movida/Sub/Quatro`)).toContain('QUATRO');
  expect(await status(page, server, `${R}/Mover/Um novo`)).toBe(404);

  // 4) mover a pasta para dentro de outra
  await folderMenu(page, `${R}/Movida/Sub`);
  await page.locator('.popover button', { hasText: /^Mover para…$/ }).click();
  await page.fill('#dialogInput', `${R}/Outra`);
  await page.keyboard.press('Enter');
  await passphrase(page, FRASE);
  await expect(dlg(page)).toBeHidden();
  await expect.poll(() => docs(page, server)).toContain(`${R}/Outra/Sub/Quatro`);
  expect(await decifrado(page, server, `${R}/Outra/Sub/Quatro`)).toContain('QUATRO');
  await openNote(page, server, `${R}/Outra/Sub/Quatro`);
  await unlock(page);
  await unlocked(page, 'QUATRO');

  // 5) restaurar do lixo: no mesmo sítio não pede nada; com o nome ocupado volta «(restaurado)» e pede a frase-passe
  const lixo = async () => {
    await page.click('#accountBtn');
    await page.click('.popover button:has-text("Lixo")');
    await expect(page.locator('.settings-head h2')).toHaveText('Lixo');
  };
  expect((await page.request.delete(server.base + url(`${R}/Outra/Dois`), h(server))).status()).toBeLessThan(300);
  await lixo();
  await page.click('.trash-item:has-text("Dois") .btn:has-text("Restaurar")');
  await expect.poll(() => docs(page, server)).toContain(`${R}/Outra/Dois`);
  await expect(dlg(page)).toBeHidden();
  expect(await decifrado(page, server, `${R}/Outra/Dois`)).toContain('DOIS');

  expect((await page.request.delete(server.base + url(`${R}/Outra/Dois`), h(server))).status()).toBeLessThan(300);
  expect((await create(page, server, `${R}/Outra/Dois`, '# outra no mesmo sítio\n')).status()).toBe(201);
  await lixo();
  await page.click('.trash-item:has-text("Dois") .btn:has-text("Restaurar")');
  await passphrase(page, FRASE);
  await expect(dlg(page)).toBeHidden();
  await expect.poll(() => docs(page, server)).toContain(`${R}/Outra/Dois (restaurado)`);
  expect(await decifrado(page, server, `${R}/Outra/Dois (restaurado)`)).toContain('DOIS');
  await openNote(page, server, `${R}/Outra/Dois (restaurado)`);
  await unlock(page);
  await unlocked(page, 'DOIS');
});

test('uma nota da versão 1 abre com um aviso forte, passa à versão 2 ao gravar (com o lembrete de mudar a frase-passe), e depois a versão 1 é recusada', async ({ page, server }) => {
  const P = `${R}/Antigas/Versão um`;
  const Q = `${R}/Antigas/Outra antiga`;
  await loginOk(page, server);
  const v1 = ficheiroV1(texto('\nDA-VERSAO-1\n'));
  for (const p of [P, Q]) {
    expect((await create(page, server, p, '# por cifrar\n')).status()).toBe(201);
    const d = await serverDoc(page, server, p);
    const r = await page.request.put(server.base + url(p), { data: { content: v1, baseUpdated: d.updated, cifra: 'cifrar' }, ...h(server) });
    expect(r.status()).toBe(200);
  }

  // abre, com um aviso que não é discreto: pode ser o ficheiro de outra nota, ou uma versão antiga
  await openNote(page, server, P);
  await unlock(page);
  await unlocked(page, 'DA-VERSAO-1');
  await expect(notice(page)).toBeVisible();
  await expect(notice(page)).not.toHaveClass(/discreto|lembrete/);
  await expect(notice(page)).toContainText('versão 1');
  await expect(notice(page)).toContainText('pode ser o ficheiro de outra nota');
  await expect(notice(page)).toContainText('versão antiga');
  // «Atualizar agora» grava já na versão 2 (mesmo texto, mesma frase-passe), e lembra que mudar a frase-passe é o que
  // impede os ficheiros antigos de abrir
  const antes = Math.floor(Date.now() / 1000);
  await expect(page.locator('#cipherNoticeBtn')).toHaveText('Atualizar agora');
  await page.click('#cipherNoticeBtn');
  await expect.poll(async () => C.info((await serverDoc(page, server, P)).content).version).toBe(2);
  await expect(notice(page)).toHaveClass(/lembrete/);
  await expect(notice(page)).toContainText('muda a frase-passe');
  await page.click('#cipherNoticeBtn');
  await expect(notice(page)).toBeHidden();
  const info = C.info((await serverDoc(page, server, P)).content);
  expect(info.path).toBe(P);
  // (o primeiro contador de uma nota que este dispositivo nunca viu na versão 2 é o do relógio, como ao cifrar)
  expect(info.counter).toBeGreaterThanOrEqual(antes);
  expect(await decifrado(page, server, P)).toContain('DA-VERSAO-1');

  // ou ao escrever: a primeira gravação já é da versão 2
  await openNote(page, server, Q);
  await unlock(page);
  await unlocked(page, 'DA-VERSAO-1');
  await expect(notice(page)).toBeVisible();
  await type(page, '\nESCRITO-NA-V2');
  await expect.poll(async () => C.info((await serverDoc(page, server, Q)).content).version).toBe(2);
  await expect(notice(page)).toHaveClass(/lembrete/);
  expect(await decifrado(page, server, Q)).toContain('ESCRITO-NA-V2');

  // o servidor não volta a pôr a versão 1 por cima da 2…
  const d = await serverDoc(page, server, P);
  const volta = await page.request.put(server.base + url(P), { data: { content: v1, baseUpdated: d.updated, force: true }, ...h(server) });
  expect(volta.status()).toBe(409);
  // …e se o ficheiro da versão 1 for reposto no disco, este dispositivo (que já viu a 2) recusa-o, com «Abrir mesmo
  // assim»
  fs.writeFileSync(disco(server, P), v1);
  await openNote(page, server, P);
  await unlock(page);
  await expect(page.locator('#lockError')).toContainText('chegou no formato antigo (versão 1)');
  await expect(page.locator('#lockError')).toContainText('Não foi aberto');
  await expect(lockPane(page)).toBeVisible();
  await expect(cm(page)).not.toContainText('DA-VERSAO-1');
  await page.click('#lockForce');
  await unlocked(page, 'DA-VERSAO-1');
  await expect(notice(page)).toContainText('Abriste esta nota mesmo assim');
  await expect(notice(page)).not.toHaveClass(/lembrete/);
});
