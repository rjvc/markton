'use strict';
// Notas cifradas, do lado do servidor: nunca decifra nem sabe a frase-passe; garante que uma nota cifrada só existe
// cifrada (no disco, no histórico, no lixo, nos backups) e que fica fora da pesquisa, das tarefas e da API/MCP.
// O teste faz de browser: cifra com o mesmo ficheiro que a app usa (public/js/cifra.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { startServer, client, PASS, enc } = require('../helpers/server');
const { startGitServer } = require('../helpers/git-http');
const { readZip } = require('../helpers/zip');
const C = require('../../public/js/cifra.js');

const SEGREDO = 'SEGREDO-4721';
const NOTA = 'Segredos/Cofre';
const TEXTO = `---\nestado: confidencial\ntags: [cofre]\n---\n# Cofre\n\nO código é ${SEGREDO}. Ver [[Outra]] #secreta\n\n- [ ] mudar o código ${SEGREDO} 📅 2030-01-01\n`;
const FRASE = 'correta bateria cavalo agrafo';

// Todos os ficheiros do diretório de dados (com o histórico, o lixo e os ficheiros ocultos), em texto
function ficheiros(dir, base = dir, out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '.git') ficheiros(f, base, out); } else out[path.relative(base, f).replace(/\\/g, '/')] = fs.readFileSync(f, 'latin1');
  }
  return out;
}
const comSegredo = (dir) => Object.entries(ficheiros(dir)).filter(([, t]) => t.includes(SEGREDO)).map(([n]) => n);

function agent(base, token) {
  let id = 0;
  async function request(method, p, json) {
    const res = await fetch(base + p, { method, headers: { 'Accept-Language': 'pt-PT', Authorization: 'Bearer ' + token, ...(json === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: json === undefined ? undefined : JSON.stringify(json) });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* não é JSON */ }
    return { status: res.status, data, text };
  }
  return {
    get: (p) => request('GET', p),
    post: (p, json) => request('POST', p, json),
    put: (p, json) => request('PUT', p, json),
    del: (p) => request('DELETE', p),
    async tool(name, args) {
      const r = await request('POST', '/mcp', { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } });
      assert.equal(r.status, 200);
      return { ...r.data.result, raw: r.text };
    }
  };
}

test('notas cifradas: o servidor só guarda, valida e esconde', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-cifradas-'));
  // (o repositório do backup: no servidor git de teste em 127.0.0.1, com BACKUP_GIT_ALLOW_PRIVATE)
  const gitSrv = await startGitServer();
  const gitUrl = gitSrv.create('remote');
  const remote = gitSrv.path('remote');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir);
  const srv = await startServer({ env: { BACKUP_GIT_URL: gitUrl, BACKUP_GIT_ALLOW_PRIVATE: 'true' }, dataDir });
  t.after(async () => { await srv.stop(); await gitSrv.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  const c = client(srv.url);
  await c.login();
  const url = '/api/docs/' + enc(NOTA);
  const disco = () => fs.readFileSync(path.join(dataDir, 'Segredos', 'Cofre.md'), 'utf8');
  const ler = async () => (await c.get(url)).data;
  let chave; // a chave derivada, como a que fica na memória do separador
  let ficheiro;
  let partilha;
  let textoAtual;

  await t.test('antes de cifrar: uma nota normal, com histórico, ligação pública, tarefas e pesquisa', async () => {
    assert.equal((await c.post('/api/docs', { path: NOTA, content: '# Cofre\n\nrascunho ' + SEGREDO })).status, 201);
    assert.equal((await c.post('/api/docs', { path: 'Outra', content: '# Outra\n\nVer [[Cofre]] e o Cofre outra vez.\n' })).status, 201);
    const d = await ler();
    const w = await c.put(url, { content: TEXTO, baseUpdated: d.updated, guardarVersao: true });
    assert.equal(w.status, 200);
    assert.ok((await c.get(url + '/historico')).data.length >= 1, 'há uma versão em texto simples no histórico');
    const share = await c.post(url + '/partilhas', { dias: 7 });
    assert.equal(share.status, 201);
    partilha = share.data.id;
    assert.equal((await c.get('/api/publico/' + partilha, { raw: true })).status, 200);
    assert.ok((await c.get('/api/pesquisa?espaco=&q=' + SEGREDO)).data.some((x) => x.path === NOTA));
    assert.ok((await c.get('/api/tarefas?espaco=')).data.tasks.some((x) => x.path === NOTA));
    assert.ok(comSegredo(dataDir).length >= 2, 'o texto está no disco (nota e histórico)');
  });

  await t.test('cifrar só com o pedido explícito e com um ficheiro cifrado válido', async () => {
    const d = await ler();
    const feito = await C.encrypt(TEXTO, FRASE, { path: NOTA, counter: 1 });
    chave = feito.key;
    ficheiro = feito.file;
    // conteúdo cifrado sem dizer que é para cifrar: recusado (um agente ou um separador antigo não cifram uma nota)
    const semPedido = await c.put(url, { content: ficheiro, baseUpdated: d.updated });
    assert.equal(semPedido.status, 409);
    assert.equal(semPedido.data.cifrada, false);
    // pedido de cifrar com texto simples, ou com um ficheiro estragado
    assert.equal((await c.put(url, { content: TEXTO, baseUpdated: d.updated, cifra: 'cifrar' })).status, 400);
    assert.equal((await c.put(url, { content: ficheiro.replace('iv: ', 'iv: A'), baseUpdated: d.updated, cifra: 'cifrar' })).status, 400);
    assert.equal((await c.put(url, { content: C.MAGIC + '\n\n' + TEXTO, baseUpdated: d.updated, cifra: 'cifrar' })).status, 400);
    assert.equal((await c.put(url, { content: ficheiro, baseUpdated: d.updated, cifra: 'outra-coisa' })).status, 400);
    assert.equal((await c.put(url, { content: ficheiro, baseUpdated: d.updated, cifra: 1 })).status, 400);
    assert.equal(disco(), TEXTO, 'nada mudou até aqui');
    // com a nota alterada entretanto noutro sítio, o conflito do costume
    assert.equal((await c.put(url, { content: ficheiro, baseUpdated: d.updated - 5000, cifra: 'cifrar' })).status, 409);
    const ok = await c.put(url, { content: ficheiro, baseUpdated: d.updated, cifra: 'cifrar' });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(disco(), ficheiro);
    // cifrar outra vez o que já está cifrado não faz sentido
    assert.equal((await c.put(url, { content: ficheiro, baseUpdated: ok.data.updated, cifra: 'cifrar' })).status, 400);
  });

  await t.test('depois de cifrar: nem o disco, nem o histórico, nem as partilhas têm o texto', async () => {
    assert.deepEqual(comSegredo(dataDir), [], 'texto simples no disco');
    assert.deepEqual((await c.get(url + '/historico')).data, []);
    assert.equal(fs.existsSync(path.join(dataDir, '.historico', 'Segredos', 'Cofre')), false);
    // a ligação pública que havia deixou de existir, e não se criam outras
    assert.equal((await c.get('/api/publico/' + partilha, { raw: true })).status, 404);
    assert.deepEqual((await c.get(url + '/partilhas')).data, []);
    const nova = await c.post(url + '/partilhas', { dias: 7 });
    assert.equal(nova.status, 409);
    assert.match(nova.data.error, /cifrada/);
  });

  await t.test('na app: a lista só diz que é cifrada; ler devolve o ficheiro cifrado', async () => {
    const l = (await c.get('/api/docs')).data.docs.find((x) => x.path === NOTA);
    assert.equal(l.cifrada, true);
    assert.deepEqual(l.tags || [], []);
    assert.deepEqual(l.props || {}, {});
    assert.equal((await c.get('/api/docs')).data.docs.find((x) => x.path === 'Outra').cifrada, undefined);
    const d = await ler();
    assert.equal(d.cifrada, true);
    assert.equal(d.content, ficheiro);
    assert.equal(await C.decryptWith(chave, d.content, { path: NOTA }), TEXTO);
  });

  await t.test('fora da pesquisa, das etiquetas, das tarefas, das referências, das menções e do substituir', async () => {
    for (const q of [SEGREDO, 'Cofre', 'código', 'confidencial', '#secreta', 'AES-256-GCM', 'cifrada']) {
      assert.ok(!(await c.get('/api/pesquisa?espaco=&q=' + enc(q))).data.some((x) => x.path === NOTA), `pesquisa por "${q}"`);
    }
    assert.ok(!(await c.get('/api/tarefas?estado=todas&espaco=')).data.tasks.some((x) => x.path === NOTA));
    // a nota cifrada ligava a «Outra» e falava nela: já não conta
    assert.deepEqual((await c.get('/api/docs/Outra/referencias')).data, []);
    assert.deepEqual((await c.get('/api/docs/Outra/mencoes')).data, []);
    // as outras notas continuam a poder ligar-lhe (o nome não é segredo)
    assert.deepEqual((await c.get(url + '/referencias')).data.map((x) => x.path), ['Outra']);
    // substituir em todas as notas não lhe toca (nem a encontra: o cabeçalho também é texto)
    const rep = (await c.post('/api/substituir', { espaco: '', procurar: 'cifra', substituir: 'XXXX', aplicar: true })).data;
    assert.ok(!JSON.stringify(rep).includes(NOTA));
    assert.equal(disco(), ficheiro);
    // ligar menções dentro dela é recusado
    const lig = await c.post('/api/docs/Outra/mencoes', { em: NOTA });
    assert.equal(lig.status, 409);
    assert.equal(disco(), ficheiro);
  });

  await t.test('texto simples por cima de uma nota cifrada é recusado, mesmo a forçar', async () => {
    const d = await ler();
    for (const extra of [{}, { force: true }, { guardarVersao: true }, { cifra: 'frase' }, { cifra: 'cifrar' }]) {
      const r = await c.put(url, { content: '# Cofre\n\ntexto simples ' + SEGREDO, baseUpdated: d.updated, ...extra });
      assert.ok(r.status === 409 || r.status === 400, JSON.stringify(extra));
      if (!extra.cifra) assert.equal(r.data.cifrada, true);
    }
    // um ficheiro que só parece cifrado (cabeçalho e depois texto) é texto simples como outro qualquer: também não entra
    for (const extra of [{}, { force: true }]) {
      const falso = await c.put(url, { content: ficheiro.split('\n\n')[0] + '\n\n' + SEGREDO + '\n', baseUpdated: d.updated, ...extra });
      assert.equal(falso.status, 409);
      assert.equal(falso.data.cifrada, true);
    }
    // marcar a tarefa (que o servidor nem vê) é recusado
    const tarefa = await c.post('/api/tarefas/concluir', { path: NOTA, line: 9, text: `mudar o código ${SEGREDO} 📅 2030-01-01`, done: true });
    assert.equal(tarefa.status, 409);
    assert.equal(disco(), ficheiro);
    assert.deepEqual(comSegredo(dataDir), []);
  });

  await t.test('gravar: sempre cifrado, com a mesma chave; a chave só muda com «Mudar frase-passe»', async () => {
    let d = await ler();
    const novo = TEXTO + '\nMais uma linha ' + SEGREDO + '\n';
    const f2 = await C.encryptWith(chave, novo, { path: NOTA, counter: 2 });
    assert.notDeepEqual(C.parse(f2).iv, C.parse(ficheiro).iv);
    const w = await c.put(url, { content: f2, baseUpdated: d.updated, guardarVersao: true });
    assert.equal(w.status, 200);
    assert.equal(disco(), f2);
    // a versão anterior fica no histórico, cifrada
    const hist = (await c.get(url + '/historico')).data;
    assert.equal(hist.length, 1);
    assert.equal((await c.get(url + '/historico/' + hist[0].id)).data.content, ficheiro);
    assert.deepEqual(comSegredo(dataDir), []);
    // outra frase-passe (outro sal) sem o pedido: recusado, mesmo a forçar (um separador antigo não repõe a chave antiga)
    d = await ler();
    const outra = await C.encrypt(novo, 'uma frase-passe nova e comprida', { path: NOTA, counter: 3 });
    for (const extra of [{}, { force: true }]) {
      const r = await c.put(url, { content: outra.file, baseUpdated: d.updated, ...extra });
      assert.equal(r.status, 409);
      assert.equal(r.data.cifrada, true);
      assert.match(r.data.error, /frase-passe/);
    }
    assert.equal(disco(), f2);
    // com o pedido: grava, e o histórico (cifrado com a frase-passe antiga) é apagado
    const m = await c.put(url, { content: outra.file, baseUpdated: d.updated, cifra: 'frase' });
    assert.equal(m.status, 200);
    assert.equal(disco(), outra.file);
    assert.deepEqual((await c.get(url + '/historico')).data, []);
    chave = outra.key;
    ficheiro = outra.file;
    textoAtual = novo;
  });

  await t.test('API REST e MCP: só dizem que a nota é cifrada; nenhuma escrita passa', async () => {
    const tok = (await c.post('/api/seguranca/tokens', { pass: PASS, name: 'Agente', scope: 'write' })).data;
    const a = agent(srv.url, tok.token);
    const v1 = '/api/v1/notes/' + enc(NOTA);
    const lida = await a.get(v1);
    assert.equal(lida.status, 200);
    assert.equal(lida.data.encrypted, true);
    assert.equal(lida.data.path, NOTA);
    for (const k of ['content', 'tags', 'properties']) assert.equal(k in lida.data, false, k);
    assert.ok(!lida.text.includes('AES-256-GCM') && !lida.text.includes(ficheiro.trim().slice(-20)), 'nem o ficheiro cifrado sai pela API');
    const lista = (await a.get('/api/v1/notes')).data.notes;
    const item = lista.find((x) => x.path === NOTA);
    assert.equal(item.encrypted, true);
    assert.deepEqual([item.tags, item.properties], [undefined, undefined]);
    assert.equal(lista.find((x) => x.path === 'Outra').encrypted, undefined);
    assert.ok(!(await a.get('/api/v1/search?q=' + SEGREDO)).data.results.some((x) => x.path === NOTA));
    assert.ok(!(await a.get('/api/v1/search?q=Cofre')).data.results.some((x) => x.path === NOTA));
    assert.ok(!(await a.get('/api/v1/tasks?status=all')).data.tasks.some((x) => x.path === NOTA));
    assert.ok(!(await a.get('/api/v1/notes?tag=secreta')).data.notes.length);
    assert.ok(!(await a.get('/api/v1/notes?property=' + enc('estado:confidencial'))).data.notes.length);
    // escritas: 409, e a nota fica como estava
    const d = await ler();
    const escritas = [
      await a.put(v1, { content: '# por cima', baseUpdated: d.updated }),
      await a.put(v1, { content: ficheiro, baseUpdated: d.updated }),
      await a.post(v1 + '/append', { content: 'mais uma linha' }),
      await a.del(v1),
      await a.post('/api/v1/tasks/complete', { path: NOTA, line: 9, text: 'mudar o código', done: true })
    ];
    for (const r of escritas) {
      assert.equal(r.status, 409, r.text);
      assert.equal(r.data.encrypted, true);
      assert.match(r.data.error, /cifrada/);
    }
    assert.equal(disco(), ficheiro);
    // um agente não cria notas cifradas
    assert.equal((await a.post('/api/v1/notes', { path: 'Agente/Cifrada', content: ficheiro })).status, 400);
    assert.equal((await a.put('/api/v1/notes/Outra', { content: ficheiro, baseUpdated: (await c.get('/api/docs/Outra')).data.updated })).status, 400);
    // MCP: as mesmas regras
    const r = await a.tool('read_note', { path: NOTA });
    assert.ok(!r.isError);
    // (uma nota normal vem em dois blocos, os dados e o Markdown: de uma cifrada vem só o dos dados)
    assert.equal(r.content.length, 1);
    const dados = JSON.parse(r.content[0].text);
    assert.equal(dados.encrypted, true);
    assert.deepEqual(Object.keys(dados).sort(), ['encrypted', 'folder', 'name', 'path', 'updated']);
    assert.ok(!r.raw.includes(SEGREDO) && !r.raw.includes('AES-256-GCM'));
    for (const [name, args] of [
      ['update_note', { path: NOTA, content: 'x', mode: 'append' }],
      ['update_note', { path: NOTA, content: 'x', mode: 'replace', baseUpdated: d.updated }],
      ['move_to_trash', { path: NOTA }],
      ['complete_task', { path: NOTA, line: 9, text: 'mudar o código' }]
    ]) {
      const w = await a.tool(name, args);
      assert.equal(w.isError, true, name);
      assert.match(w.content[0].text, /cifrada/);
    }
    const s = await a.tool('search_notes', { query: SEGREDO });
    assert.ok(!s.raw.includes(NOTA));
    const l = await a.tool('list_notes', {});
    assert.equal(JSON.parse(l.content[0].text).notes.find((x) => x.path === NOTA).encrypted, true);
    assert.equal(disco(), ficheiro);
  });

  await t.test('backups: o ZIP e o git só levam a nota cifrada', async () => {
    const r = await c.get('/api/backup', { raw: true });
    const zip = readZip(Buffer.from(await r.arrayBuffer()));
    assert.equal(zip['Segredos/Cofre.md'].plain.toString('utf8'), ficheiro);
    for (const [n, f] of Object.entries(zip)) assert.ok(!f.plain.toString('latin1').includes(SEGREDO), n);
    const g = (await c.post('/api/backup/git', {})).data;
    assert.equal(g.lastError, null);
    const noGit = execFileSync('git', ['--git-dir', remote, 'show', 'main:Segredos/Cofre.md'], { encoding: 'utf8' });
    assert.equal(noGit, ficheiro);
    // (git grep sai com 1 quando não encontra nada)
    let achados = '';
    try { achados = execFileSync('git', ['--git-dir', remote, 'grep', '-l', SEGREDO, 'main'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { assert.equal(e.status, 1); }
    assert.equal(achados, '');
  });

  await t.test('mudar o nome e mover: só com o ficheiro cifrado de novo pela app; as ligações das outras notas acompanham', async () => {
    const NOVA = 'Segredos/Caixa forte';
    // sem o ficheiro cifrado para o caminho novo (a API, um script): 409, e nada muda
    const r = await c.post(url + '/rename', { path: NOVA });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /cifrada/);
    assert.equal(r.data.cifradas.length, 1);
    const pedido = r.data.cifradas[0];
    assert.deepEqual([pedido.de, pedido.para, pedido.content], [NOTA, NOVA, ficheiro]);
    assert.equal(disco(), ficheiro);
    assert.equal(fs.existsSync(path.join(dataDir, 'Segredos', 'Caixa forte.md')), false);
    // a app decifra-a e cifra-a para o caminho novo, com o contador seguinte
    const texto = await C.decryptWith(chave, pedido.content, { path: NOTA });
    const nova = await C.encryptWith(chave, texto, { path: NOVA, counter: C.info(ficheiro).counter + 1 });
    const ok = await c.post(url + '/rename', { path: NOVA, cifradas: { [NOVA]: { content: nova, baseUpdated: pedido.updated } } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    const movida = fs.readFileSync(path.join(dataDir, 'Segredos', 'Caixa forte.md'), 'utf8');
    assert.equal(movida, nova);
    assert.equal(await C.decryptWith(chave, movida, { path: NOVA }), texto);
    await assert.rejects(C.decryptWith(chave, movida, { path: NOTA }), (e) => e.code === 'caminho');
    assert.match((await c.get('/api/docs/Outra')).data.content, /\[\[Caixa forte\]\]/);
    // e de volta (o mesmo protocolo)
    const volta = await c.post('/api/docs/' + enc(NOVA) + '/rename', { path: NOTA });
    assert.equal(volta.status, 409);
    ficheiro = await C.encryptWith(chave, texto, { path: NOTA, counter: C.info(nova).counter + 1 });
    assert.equal((await c.post('/api/docs/' + enc(NOVA) + '/rename', { path: NOTA, cifradas: { [NOTA]: { content: ficheiro, baseUpdated: volta.data.cifradas[0].updated } } })).status, 200);
    assert.equal(disco(), ficheiro);
  });

  await t.test('lixo: apagar e restaurar não decifram nada', async () => {
    assert.equal((await c.del(url)).status, 200);
    assert.deepEqual(comSegredo(dataDir), []);
    const item = (await c.get('/api/lixo')).data.items.find((x) => x.path === NOTA);
    assert.ok(item);
    assert.equal((await c.post('/api/lixo/restaurar', { trash: item.trash })).status, 200);
    assert.equal(disco(), ficheiro);
    assert.equal((await ler()).cifrada, true);
  });

  await t.test('importar: uma nota cifrada válida entra como está (ex.: de um backup); uma estragada é só texto', async () => {
    // (na versão 2, só no caminho para que foi cifrada: o ficheiro de outra nota é recusado)
    const outroSitio = await c.post('/api/docs', { path: 'Importada', content: ficheiro });
    assert.equal(outroSitio.status, 400);
    assert.match(outroSitio.data.error, /Segredos\/Cofre/);
    const ok = await c.post('/api/docs', { path: 'Importada', content: await C.encryptWith(chave, 'importada', { path: 'Importada', counter: 1 }) });
    assert.equal(ok.status, 201);
    assert.equal((await c.get('/api/docs/Importada')).data.cifrada, true);
    // cifrado é só o ficheiro válido de uma ponta à outra: o resto entra como o texto que é, e nunca passa por cifrado
    for (const [nome, texto] of [['Estragada', ficheiro.replace('sal: ', 'sal: !')], ['Falsa', C.MAGIC + '\n\ntexto normal']]) {
      assert.equal((await c.post('/api/docs', { path: nome, content: texto })).status, 201);
      const lida = (await c.get('/api/docs/' + nome)).data;
      assert.equal(lida.cifrada, undefined, nome);
      assert.equal(lida.content, texto);
      assert.equal((await c.get('/api/docs')).data.docs.find((x) => x.path === nome).cifrada, undefined);
    }
  });

  await t.test('decifrar só com o pedido explícito; a nota volta a ser uma nota normal', async () => {
    const d = await ler();
    assert.equal((await c.put(url, { content: ficheiro, baseUpdated: d.updated, cifra: 'decifrar' })).status, 400);
    assert.equal((await c.put('/api/docs/Outra', { content: 'x', baseUpdated: (await c.get('/api/docs/Outra')).data.updated, cifra: 'decifrar' })).status, 400);
    const texto = await C.decryptWith(chave, d.content, { path: NOTA });
    assert.equal(texto, textoAtual);
    const r = await c.put(url, { content: texto, baseUpdated: d.updated, cifra: 'decifrar' });
    assert.equal(r.status, 200);
    assert.equal(disco(), texto);
    const l = (await c.get('/api/docs')).data.docs.find((x) => x.path === NOTA);
    assert.equal(l.cifrada, undefined);
    assert.ok(l.tags.includes('secreta'));
    assert.ok((await c.get('/api/pesquisa?espaco=&q=' + SEGREDO)).data.some((x) => x.path === NOTA));
    assert.ok((await c.get('/api/tarefas?espaco=')).data.tasks.some((x) => x.path === NOTA));
    assert.equal((await c.post(url + '/partilhas', { dias: 1 })).status, 201);
    // as versões de quando estava cifrada continuam cifradas no histórico
    for (const v of (await c.get(url + '/historico')).data) assert.ok(C.isEncrypted((await c.get(url + '/historico/' + v.id)).data.content));
  });
});

// Ponto fraco antigo: «cifrada» era decidido só pela primeira linha. Uma nota normal que começasse por essa linha
// não se gravava (400), e uma nota cifrada cujo texto começasse por ela não se decifrava.
test('o formato é inequívoco: uma nota cujo texto começa pela linha do cabeçalho é uma nota normal', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const tok = (await c.post('/api/seguranca/tokens', { pass: PASS, name: 'Agente', scope: 'write' })).data;
  const a = agent(srv.url, tok.token);
  const url = '/api/docs/Manual';
  const TEXTOS = [
    C.MAGIC,
    C.MAGIC + '\n',
    C.MAGIC + '\n\nComo é o formato de uma nota cifrada? #manual\n',
    C.MAGIC + '\n' + 'cifra: AES-256-GCM\nchave: PBKDF2-HMAC-SHA256\niteracoes: 600000\nsal: AAAA\niv: AAAA\n\nAAAA\n',
    C.PREFIX + '3\n\numa versão que ainda não existe\n'
  ];
  const { key, file: outro } = await C.encrypt('outra coisa', FRASE, { path: 'Manual' });

  await t.test('grava-se, lê-se e pesquisa-se como texto (na app e na API)', async () => {
    assert.equal((await c.post('/api/docs', { path: 'Manual', content: TEXTOS[0] })).status, 201);
    for (const texto of TEXTOS) {
      const d = (await c.get(url)).data;
      assert.equal(d.cifrada, undefined);
      const r = await c.put(url, { content: texto, baseUpdated: d.updated });
      assert.ok(r.status === 200, `${r.status} ${JSON.stringify(r.data)} para ${JSON.stringify(texto.slice(0, 50))}`);
      const lida = (await c.get(url)).data;
      assert.equal(lida.content, texto);
      assert.equal(lida.cifrada, undefined);
      const api = (await a.get('/api/v1/notes/Manual')).data;
      assert.equal(api.encrypted, undefined);
      assert.equal(api.content, texto);
    }
    await c.put(url, { content: TEXTOS[2], force: true });
    assert.ok((await c.get('/api/pesquisa?espaco=&q=formato')).data.some((x) => x.path === 'Manual'));
    assert.ok((await c.get('/api/docs')).data.docs.find((x) => x.path === 'Manual').tags.includes('manual'));
    // um agente também a escreve (e continua a não poder criar uma nota cifrada a sério)
    assert.equal((await a.post('/api/v1/notes/Manual/append', { content: 'mais uma linha' })).status, 200);
    assert.equal((await a.post('/api/v1/notes', { path: 'Do agente', content: C.MAGIC + '\n\ntexto' })).status, 201);
    assert.equal((await a.post('/api/v1/notes', { path: 'Cifrada pelo agente', content: outro })).status, 400);
  });

  await t.test('cifrada, decifra-se: o texto que volta começa pelo cabeçalho e não é recusado', async () => {
    for (const texto of TEXTOS) {
      let d = (await c.get(url)).data;
      await c.put(url, { content: texto, force: true });
      d = (await c.get(url)).data;
      const file = await C.encryptWith(key, texto, { path: 'Manual', counter: 1 });
      assert.equal((await c.put(url, { content: file, baseUpdated: d.updated, cifra: 'cifrar' })).status, 200);
      d = (await c.get(url)).data;
      assert.equal(d.cifrada, true);
      assert.equal(await C.decryptWith(key, d.content, { path: 'Manual' }), texto);
      // enquanto está cifrada, o texto (mesmo com cara de cifrado) não entra por cima sem o pedido de decifrar
      assert.equal((await c.put(url, { content: texto, baseUpdated: d.updated })).status, 409);
      const r = await c.put(url, { content: texto, baseUpdated: d.updated, cifra: 'decifrar' });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      d = (await c.get(url)).data;
      assert.equal(d.cifrada, undefined);
      assert.equal(d.content, texto);
    }
  });

  await t.test('o que é mesmo um ficheiro cifrado continua a só entrar com o pedido de cifrar', async () => {
    const d = (await c.get(url)).data;
    const r = await c.put(url, { content: outro, baseUpdated: d.updated });
    assert.equal(r.status, 409);
    assert.equal(r.data.cifrada, false);
    assert.equal((await c.get(url)).data.cifrada, undefined);
  });
});

// A decisão «a nota está cifrada?» era tomada a ler o ficheiro e a gravação vinha vários `await` depois, sem
// bloqueio: um autosave em texto simples a par de um «Cifrar nota» deixava texto simples na nota (cifrar respondia
// 200 e a nota ficava em texto) ou no histórico. Agora há uma escrita de cada vez por nota (lib/store.js, withLock),
// e é o mesmo bloqueio para a app e para a API/MCP.
test('corrida: gravar em texto simples a par de «Cifrar nota» nunca deixa texto simples (250 rondas)', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const c = client(srv.url);
  await c.login();
  const tok = (await c.post('/api/seguranca/tokens', { pass: PASS, name: 'Agente', scope: 'write' })).data;
  const a = agent(srv.url, tok.token);
  const { key } = await C.encrypt('x', FRASE, { path: 'x' });
  const RONDAS = 250;
  const MARCA = 'TEXTO-SIMPLES-4721';
  const falhas = [];
  let cifradas = 0;
  let recusadas = 0;
  for (let i = 0; i < RONDAS; i++) {
    const nota = 'Corrida/N' + i;
    const url = '/api/docs/' + enc(nota);
    assert.equal((await c.post('/api/docs', { path: nota, content: `${MARCA} antigo ${i}\n` })).status, 201);
    const d = (await c.get(url)).data;
    const file = await C.encryptWith(key, `segredo ${i}`, { path: nota, counter: 1 });
    // (a app manda sempre a versão que leu; sem ela, cifrar nunca é recusado por conflito: as duas formas contam)
    const base = i % 2 ? { baseUpdated: d.updated } : {};
    const gravar = () => c.put(url, { content: `${MARCA} novo ${i}\n`, baseUpdated: d.updated });
    const pedirCifrar = () => c.put(url, { content: file, cifra: 'cifrar', ...base });
    // de três em três rondas, um agente a acrescentar ao mesmo tempo (lê e grava: o bloqueio é o mesmo)
    const agente = () => (i % 3 === 0 ? a.post('/api/v1/notes/' + enc(nota) + '/append', { content: `${MARCA} do agente ${i}` }) : null);
    // (umas vezes sai primeiro o texto simples, outras o pedido de cifrar)
    const [texto, cifrar] = i % 4 < 2
      ? await Promise.all([gravar(), pedirCifrar(), agente()])
      : (await Promise.all([pedirCifrar(), gravar(), agente()])).slice(0, 2).reverse();
    assert.ok([200, 409].includes(texto.status) && [200, 409].includes(cifrar.status), `${texto.status} ${cifrar.status}`);
    if (!base.baseUpdated) assert.equal(cifrar.status, 200, 'sem versão de partida, cifrar nunca é recusado');
    const disco = fs.readFileSync(path.join(srv.dataDir, 'Corrida', `N${i}.md`), 'utf8');
    if (cifrar.status !== 200) {
      // (com a versão de partida, o autosave pode ter chegado primeiro: cifrar é recusado e a app é avisada)
      recusadas++;
      assert.equal(C.isEncrypted(disco), false);
      continue;
    }
    cifradas++;
    // cifrar respondeu 200: a nota está cifrada, e não ficou texto simples em lado nenhum
    if (!C.isEncrypted(disco)) falhas.push(`ronda ${i}: a nota ficou em texto simples`);
    const hist = path.join(srv.dataDir, '.historico', 'Corrida', 'N' + i);
    if (fs.existsSync(hist)) falhas.push(`ronda ${i}: ficou histórico (${fs.readdirSync(hist).join(', ')})`);
    const lida = (await c.get(url)).data;
    if (lida.cifrada !== true) falhas.push(`ronda ${i}: o servidor não diz que é cifrada`);
    const vs = (await c.get(url + '/historico')).data;
    if (vs.length) falhas.push(`ronda ${i}: ${vs.length} versões no histórico`);
  }
  assert.deepEqual(falhas, []);
  assert.ok(cifradas >= RONDAS / 2, `${cifradas} cifradas, ${recusadas} recusadas`);
  // e, no fim, nenhuma nota cifrada tem a marca em lado nenhum do disco (nota, histórico, lixo)
  const todos = ficheiros(srv.dataDir);
  for (let i = 0; i < RONDAS; i++) {
    if (!C.isEncrypted(fs.readFileSync(path.join(srv.dataDir, 'Corrida', `N${i}.md`), 'utf8'))) continue;
    const sitios = Object.keys(todos).filter((n) => (n.includes(`/N${i}.md`) || n.includes(`/N${i}/`)) && todos[n].includes(MARCA));
    assert.deepEqual(sitios, [], `ronda ${i}`);
  }
});
