'use strict';
// O que os testes de reposição (restauro.spec.js e restauro-git.spec.js) partilham: os dois servidores, o servidor A
// com um pouco de tudo, e o estado que tem de ficar igual depois de repor.
const { expect } = require('@playwright/test');
const { startServer, client, enc } = require('../helpers/server');
const C = require('../../public/js/cifra.js');

const FRASE = 'correta bateria cavalo agrafo';
// um PNG de 1×1 de verdade (o browser tem de o conseguir desenhar)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const doc = (p) => '/api/docs/' + enc(p);

async function servers(envA = {}, envB = {}) {
  const a = await startServer({ env: envA });
  const b = await startServer({ env: envB });
  return [{ ...a, base: `http://localhost:${a.port}` }, { ...b, base: `http://localhost:${b.port}` }];
}

// O servidor A: dois espaços (o principal e Trabalho), subpastas, histórico, favorito, partilha, lixo, imagem, PDF,
// nota cifrada e configuração
async function seed(srv) {
  const c = client(srv.base);
  await c.login();
  expect((await c.post('/api/espacos', { nome: 'Trabalho', cor: 'ambar' })).status).toBe(201);
  const img = (await c.request('POST', '/api/media', { body: PNG, headers: { 'Content-Type': 'image/png' } })).data;
  const pdf = (await c.request('POST', '/api/media', { body: PDF, headers: { 'Content-Type': 'application/pdf' } })).data;
  expect((await c.post('/api/docs', { path: 'Casa/Obras/Plano', content: `# Plano\n\n![foto](${img.url})\n\n![PDF](${pdf.url})\n` })).status).toBe(201);
  expect((await c.post('/api/docs', { path: 'Trabalho/Projetos/Relatório', content: '# Relatório v1' })).status).toBe(201);
  for (const v of ['# Relatório v2', '# Relatório v3']) {
    const d = (await c.get(doc('Trabalho/Projetos/Relatório'))).data;
    expect((await c.put(doc('Trabalho/Projetos/Relatório'), { content: v, baseUpdated: d.updated, guardarVersao: true })).status).toBe(200);
  }
  expect((await c.post(doc('Trabalho/Projetos/Relatório') + '/favorito', { on: true })).status).toBe(200);
  const share = (await c.post(doc('Casa/Obras/Plano') + '/partilhas', { dias: 0 })).data;
  expect((await c.post('/api/docs', { path: 'Trabalho/Apagada', content: 'vai para o lixo' })).status).toBe(201);
  expect((await c.del(doc('Trabalho/Apagada'))).status).toBe(200);
  expect((await c.post('/api/docs', { path: 'Trabalho/Cofre', content: 'rascunho' })).status).toBe(201);
  const file = (await C.encrypt('# Cofre\n\nO código é 4242.', FRASE, { path: 'Trabalho/Cofre' })).file;
  expect((await c.put(doc('Trabalho/Cofre'), { content: file, baseUpdated: (await c.get(doc('Trabalho/Cofre'))).data.updated, cifra: 'cifrar' })).status).toBe(200);
  expect((await c.put('/api/config', { diario: 'Jornal', modelos: 'Moldes' })).status).toBe(200);
  return { share, img };
}

// O estado que tem de ficar igual (pedido com a sessão do browser: também prova que ela continua aberta)
async function snapshot(request, base) {
  const get = async (p) => {
    const r = await request.get(base + p);
    expect(r.status(), p).toBe(200);
    return r.json();
  };
  const list = await get('/api/docs');
  const docs = {};
  for (const d of list.docs) docs[d.path] = { content: (await get(doc(d.path))).content, fav: d.fav, cifrada: Boolean(d.cifrada), updated: Math.floor(d.updated) };
  const versions = {};
  for (const p of Object.keys(docs)) versions[p] = (await get(doc(p) + '/historico')).map((v) => v.id);
  return {
    docs, folders: list.folders, versions,
    trash: (await get('/api/lixo')).items.map((i) => ({ trash: i.trash, path: i.path, kind: i.kind })),
    shares: (await get('/api/partilhas')).map((s) => ({ id: s.id, path: s.path })),
    spaces: (await get('/api/espacos')).espacos.map((s) => ({ id: s.id, pasta: s.pasta, nome: s.nome, cor: s.cor })),
    config: await get('/api/config')
  };
}

module.exports = { FRASE, PNG, PDF, doc, servers, seed, snapshot };
