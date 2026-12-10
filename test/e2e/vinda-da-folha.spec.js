'use strict';
// Vinda da Folha: o que o browser guardou quando a app se chamava Folha (chaves folha:* no localStorage e no
// sessionStorage) passa para markton:* sem se perder nada, e os contadores das notas cifradas (a defesa contra a
// reposição de versões antigas) continuam a valer. As notas cifradas pela Folha (versões 1 e 2, ficheiros gerados
// pelo servidor da Folha, em test/fixtures/dados-folha) abrem no browser e, ao gravar, passam ao cabeçalho do Markton.
// Servidor próprio: o login daqui não pode depender do que outros ficheiros fizeram ao servidor (com o do
// security.spec.js, que liga a verificação em dois passos, ficava à espera do código).
const fs = require('fs');
const path = require('path');
const { ownServerTest, expect, loginOk } = require('./fixtures');
const test = ownServerTest();
const C = require('../../public/js/cifra.js');
const F = require('../fixtures/dados-folha.json');

test.describe.configure({ mode: 'serial' });

const DADOS = path.join(__dirname, '..', 'fixtures', 'dados-folha');
const V2 = F.cifradas.v2; // contador 5
const V1 = F.cifradas.v1;
const h = (server) => ({ headers: { Origin: server.base } });
const url = (p) => '/api/docs/' + encodeURIComponent(p);
const notice = (page) => page.locator('#cipherNotice');
const cm = (page) => page.locator('.editor-pane .cm-content');
const serverDoc = async (page, server, p) => (await page.request.get(server.base + url(p), h(server))).json();
const ficheiro = (p) => fs.readFileSync(path.join(DADOS, ...p.split('/')) + '.md', 'utf8');

// Põe no servidor a nota cifrada tal como a Folha a escreveu (o mesmo ficheiro, byte a byte), se ainda lá não estiver
async function notaDaFolha(page, server, p) {
  if ((await page.request.get(server.base + url(p), h(server))).status() === 200) return;
  const r0 = await page.request.post(server.base + '/api/docs', { data: { path: p, content: '# por cifrar\n' }, ...h(server) });
  expect(r0.status()).toBe(201);
  const d = await serverDoc(page, server, p);
  const r = await page.request.put(server.base + url(p), { data: { content: ficheiro(p), baseUpdated: d.updated, cifra: 'cifrar' }, ...h(server) });
  expect(r.status()).toBe(200);
  expect((await serverDoc(page, server, p)).content).toBe(ficheiro(p));
}
async function abrir(page, server, p) {
  await page.goto(server.base + '/#' + encodeURIComponent(p));
  await expect(page.locator('#docTitle')).toHaveValue(p.slice(p.lastIndexOf('/') + 1));
  await expect(page.locator('#lockPane')).toBeVisible();
  await page.fill('#lockInput', F.frase);
  await page.click('#lockBtn');
  await expect(page.locator('#lockPane')).toBeHidden();
}
const guardado = (page) => page.evaluate(() => {
  const tudo = (s) => Object.fromEntries(Object.keys(s).map((k) => [k, s.getItem(k)]));
  return { local: tudo(localStorage), sessao: tudo(sessionStorage) };
});

test('as chaves folha:* do browser passam a markton:*, os contadores das notas cifradas juntam-se e uma versão antiga continua a ser assinalada', async ({ page, server }) => {
  // o browser de quem usava a Folha: preferências, uma chave do separador e os contadores das notas cifradas. Há
  // também contadores já com o nome novo (um separador com o Markton gravou antes): ficam os maiores de cada nota.
  await page.goto(server.base + '/login');
  await page.evaluate(({ v2 }) => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('folha:tema', 'dark');
    localStorage.setItem('folha:cifra-contadores', JSON.stringify({ [v2]: 9, 'Outra/Nota': 3 }));
    localStorage.setItem('markton:cifra-contadores', JSON.stringify({ [v2]: 2, 'Outra/Nota': 7, 'Só/Nova': 4 }));
    localStorage.setItem('folha:pastas-abertas', JSON.stringify(['Pessoal']));
    localStorage.setItem('markton:pastas-abertas', JSON.stringify(['Trabalho'])); // as duas: vale a nova
    sessionStorage.setItem('folha:qualquer', 'do-separador');
    // notas criadas sem ligação, por enviar: uma só no nome antigo (um separador com a Folha), outra só no novo
    localStorage.setItem('folha:pendentes', JSON.stringify({ 'Pendente da Folha': { content: '# Pendente da Folha\n\nESCRITA-OFFLINE-NA-FOLHA\n', created: Date.now() - 2000 } }));
    localStorage.setItem('markton:pendentes', JSON.stringify({ 'Pendente do Markton': { content: '# Pendente do Markton\n', created: Date.now() - 1000 } }));
  }, { v2: V2 });

  await loginOk(page, server);
  const g = await guardado(page);
  expect(Object.keys(g.local).filter((k) => k.startsWith('folha:'))).toEqual([]);
  expect(Object.keys(g.sessao).filter((k) => k.startsWith('folha:'))).toEqual([]);
  expect(g.local['markton:tema']).toBe('dark');
  expect(JSON.parse(g.local['markton:cifra-contadores'])).toEqual({ [V2]: 9, 'Outra/Nota': 7, 'Só/Nova': 4 });
  expect(g.sessao['markton:qualquer']).toBe('do-separador');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // as duas notas por enviar juntaram-se, e a app (com ligação) enviou as duas
  for (const p of ['Pendente da Folha', 'Pendente do Markton']) {
    await expect.poll(async () => (await page.request.get(server.base + url(p), h(server))).status()).toBe(200);
  }
  expect((await serverDoc(page, server, 'Pendente da Folha')).content).toContain('ESCRITA-OFFLINE-NA-FOLHA');

  // a nota da Folha com o contador 5, num dispositivo que já viu o 9: é uma versão antiga, e o Markton diz
  await notaDaFolha(page, server, V2);
  await abrir(page, server, V2);
  await expect(cm(page)).toContainText('O código do cofre é 4721.');
  await expect(notice(page)).toContainText('Esta versão é mais antiga do que a última que este dispositivo abriu');
  expect((await serverDoc(page, server, V2)).content).toBe(ficheiro(V2)); // abrir não muda o ficheiro
});

test('as notas cifradas pela Folha (versões 1 e 2) abrem no browser e, ao gravar, passam ao cabeçalho do Markton', async ({ page, server }) => {
  await loginOk(page, server);
  await notaDaFolha(page, server, V2);
  await notaDaFolha(page, server, V1);

  // versão 2: abre sem avisos (este browser não viu contador nenhum) e a gravação seguinte já é do Markton
  await abrir(page, server, V2);
  await expect(cm(page)).toContainText('O código do cofre é 4721.');
  await expect(notice(page)).toBeHidden();
  await cm(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nESCRITO-NO-MARKTON');
  await expect.poll(async () => (await serverDoc(page, server, V2)).content.split('\n')[0]).toBe(C.MAGIC);
  const novo = (await serverDoc(page, server, V2)).content;
  expect(novo).not.toMatch(/Folha/);
  const info = C.info(novo);
  expect(info.counter).toBe(6);
  expect(info.path).toBe(V2);
  const d = await C.decrypt(novo, F.frase, { path: V2 });
  expect(d.text).toContain('O código do cofre é 4721.');
  expect(d.text).toContain('ESCRITO-NO-MARKTON');

  // versão 1: abre com o aviso de sempre e «Atualizar agora» grava na versão 2, com o cabeçalho do Markton
  await abrir(page, server, V1);
  await expect(cm(page)).toContainText('Escrito na versão 1.');
  await expect(notice(page)).toContainText('versão 1');
  await page.click('#cipherNoticeBtn');
  await expect.poll(async () => (await serverDoc(page, server, V1)).content.split('\n')[0]).toBe(C.MAGIC);
  const v1 = (await serverDoc(page, server, V1)).content;
  expect(v1).not.toMatch(/Folha/);
  expect(C.info(v1).version).toBe(2);
  expect((await C.decrypt(v1, F.frase, { path: V1 })).text).toContain('Escrito na versão 1.');
});
