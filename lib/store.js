'use strict';
// Markton: armazenamento em ficheiros .md normais, com pastas, histórico, favoritos, partilhas e imagens.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const { extractTags } = require('../public/js/etiquetas.js');
const propriedades = require('../public/js/propriedades.js');
const { parseTasks } = require('../public/js/tarefas.js');
const { mentionRanges, linkMentions } = require('./mencoes');
const substituir = require('./substituir');
const espacos = require('../public/js/espacos.js');
const cifra = require('../public/js/cifra.js');
const publico = require('./publico');

const MAX_DEPTH = espacos.MAX_DEPTH; // pastas + documento (o limite é o de public/js/espacos.js, o mesmo em todo o lado)
const HISTORY_EVERY = 10 * 60 * 1000; // uma versão no máximo a cada 10 minutos de edição
const HISTORY_KEEP = 50;
const MEDIA_MAX = 15 * 1024 * 1024;
const PDF_MAX = 30 * 1024 * 1024;
const MEDIA_TYPES = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', pdf: 'application/pdf' };

const { httpError } = require('./erro');
const I18N = require('../public/js/i18n.js');

function createStore(DATA_DIR, { faults = {} } = {}) {
  const TRASH_DIR = path.join(DATA_DIR, '.lixo');
  const HISTORY_DIR = path.join(DATA_DIR, '.historico');
  const MEDIA_DIR = path.join(DATA_DIR, '.media');
  const META_FILE = path.join(DATA_DIR, '.markton-meta.json');
  const SHARES_FILE = path.join(DATA_DIR, '.markton-partilhas.json');
  const CONFIG_FILE = path.join(DATA_DIR, '.markton-config.json');
  const TRASH_INDEX = path.join(TRASH_DIR, '.indice.json'); // nome no lixo -> { path, kind, deleted }

  /* ---------- Nomes e caminhos ---------- */

  // Um segmento: texto livre, sem separadores, caracteres de controlo ou ponto inicial (pastas ocultas)
  function cleanName(raw) {
    const name = String(raw || '')
      .normalize('NFC')
      .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s.]+/, '')
      .trim()
      .slice(0, 120)
      .replace(/[\s.]+$/, '')
      .trim();
    return name || null;
  }

  // "Pasta/Sub/Nome" -> segmentos limpos, ou null se inválido (ou fundo demais: `anyDepth` só para dizer porquê)
  function cleanPath(raw, { anyDepth = false } = {}) {
    const parts = String(raw || '').split('/').map((s) => s.trim()).filter(Boolean);
    if (!parts.length || parts.length > (anyDepth ? 64 : MAX_DEPTH)) return null;
    const clean = parts.map(cleanName);
    if (clean.some((s) => !s)) return null;
    return clean.join('/');
  }

  // O limite de pastas (espacos.fits): nada se cria nem se move para onde a app já não o mostra. `list` são os caminhos
  // de chegada; kind 'nota' ou 'pasta'. 400, com os caminhos, antes de se mexer em qualquer ficheiro.
  function checkDepth(list, kind = 'nota') {
    const deep = list.filter((p) => !espacos.fits(p, kind));
    if (deep.length) throw httpError(400, (t) => espacos.deepMessage(deep, t));
  }

  function inside(base, p) {
    const rel = path.relative(base, p);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  }
  function docFile(p) {
    const f = path.join(DATA_DIR, ...p.split('/')) + '.md';
    if (!inside(DATA_DIR, f)) throw httpError(400, 'erro.caminhoInvalido');
    return f;
  }
  function folderDir(p) {
    const d = path.join(DATA_DIR, ...p.split('/'));
    if (!inside(DATA_DIR, d)) throw httpError(400, 'erro.caminhoInvalido');
    return d;
  }
  // Ligações simbólicas dentro dos dados não são seguidas. Um repositório de backup adulterado, clonado para /data para
  // restaurar, podia trazer "Atalho.md -> /proc/self/environ" (ler o ambiente do processo, com as passwords) ou uma
  // pasta ligada para fora de /data (gravar fora). docFile e folderDir só olham para o caminho em texto: antes de ler
  // ou escrever, `real(f)` confirma que o próprio ficheiro não é uma ligação e que a pasta onde fica (a primeira que
  // existe, a subir) está mesmo dentro dos dados.
  let realRoot = null;
  async function real(f) {
    if (!realRoot) realRoot = await fs.realpath(DATA_DIR).catch(() => DATA_DIR);
    const st = await fs.lstat(f).catch(() => null);
    if (st && st.isSymbolicLink()) throw httpError(400, 'erro.caminhoSimbolico');
    for (let dir = path.dirname(f); ; dir = path.dirname(dir)) {
      let r;
      try { r = await fs.realpath(dir); } catch (e) {
        if (e.code === 'ENOENT' && path.dirname(dir) !== dir) continue;
        throw httpError(400, 'erro.caminhoInvalido');
      }
      if (r !== realRoot && !inside(realRoot, r)) throw httpError(400, 'erro.caminhoSimbolico');
      return f;
    }
  }
  const historyDir = (p) => path.join(HISTORY_DIR, ...p.split('/'));
  // O histórico de um item apagado vai com ele para o lixo (e é apagado com ele)
  const TRASH_HISTORY = path.join(TRASH_DIR, '.historico');
  const trashHistoryDir = (trash) => path.join(TRASH_HISTORY, trash);
  const VERSION_FILE = /^\d+\.md$/;
  const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1);
  const folderOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

  async function exists(p) {
    try { await fs.access(p); return true; } catch { return false; }
  }
  // O mesmo ficheiro com outro nome (maiúsculas diferentes num disco que não as distingue)?
  async function sameFile(a, b) {
    try {
      const [x, y] = await Promise.all([fs.stat(a, { bigint: true }), fs.stat(b, { bigint: true })]);
      return x.dev === y.dev && x.ino === y.ino && x.ino !== 0n;
    } catch { return false; }
  }
  async function writeAtomic(file, data, mode) {
    const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    await fs.writeFile(tmp, data, mode ? { mode } : undefined);
    await renameInto(tmp, file);
  }
  // Põe o ficheiro `tmp` no lugar de `file` (de uma vez: quem lê vê o antigo ou o novo, nunca meio)
  async function renameInto(tmp, file) {
    // (e não deixa o temporário para trás)
    try { await renameRetry(tmp, file); } catch (e) { await fs.rm(tmp, { force: true }).catch(() => {}); throw e; }
  }
  // No Windows, substituir um ficheiro que outro pedido (ou o antivírus) está a ler nesse instante
  // falha com EPERM/EBUSY: insiste um pouco antes de desistir
  async function renameRetry(a, b) {
    for (let i = 0; ; i++) {
      try { await fs.rename(a, b); return; } catch (e) {
        if (i >= 9 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
        await new Promise((r) => setTimeout(r, 10 * (i + 1)));
      }
    }
  }

  /* ---------- Ficheiros JSON auxiliares (escritas em série) ---------- */

  const jsonQueues = new Map();
  async function readJson(file, fallback) {
    try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; }
  }
  function updateJson(file, fallback, fn) {
    const prev = jsonQueues.get(file) || Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
      const data = await readJson(file, fallback);
      const out = (await fn(data)) ?? data;
      await writeAtomic(file, JSON.stringify(out), 0o600);
      return out;
    });
    jsonQueues.set(file, next);
    return next;
  }
  /* ---------- Uma escrita de cada vez por nota ---------- */

  // Tudo o que escreve uma nota (gravar, criar, apagar, mudar o nome, restaurar) decide a olhar para o ficheiro e
  // só escreve uns `await` depois: sem isto, duas escritas ao mesmo tempo decidiam as duas com o ficheiro antigo
  // (um autosave em texto simples a par de um «Cifrar nota» deixava texto simples na nota ou no histórico).
  // `withLock(caminho | [caminhos], fn)`: uma de cada vez por nota, por ordem de chegada. `ALL`: sozinha (pastas e
  // lixo mexem em muitas notas). Quem já tem o bloqueio volta a entrar (a API lê e grava dentro do mesmo bloqueio).
  const ALL = Symbol('tudo');
  const lockCtx = new AsyncLocalStorage();
  const lockQueue = [];
  // (sem maiúsculas nem forma Unicode: num disco que não as distingue, "Nota" e "nota" são o mesmo ficheiro)
  const lockKey = (p) => String(p).normalize('NFC').toLowerCase();
  const clash = (a, b) => a === ALL || b === ALL || [...a].some((k) => b.has(k));
  function pumpLocks() {
    for (let i = 0; i < lockQueue.length; i++) {
      const r = lockQueue[i];
      // entra quando não choca com nenhum pedido que chegou antes (a correr ou à espera)
      if (r.active || lockQueue.slice(0, i).some((o) => clash(o.keys, r.keys))) continue;
      r.active = true;
      r.start();
    }
  }
  function withLock(paths, fn) {
    const keys = paths === ALL ? ALL : new Set([].concat(paths).map(lockKey));
    const held = lockCtx.getStore();
    if (held && !held.done) {
      if (held.keys === ALL || (keys !== ALL && [...keys].every((k) => held.keys.has(k)))) return (async () => fn())();
      // (pedir mais por cima do que já se tem ficava à espera de si próprio para sempre)
      if (keys === ALL || [...keys].some((k) => held.keys.has(k))) return Promise.reject(new Error('Bloqueio encadeado: ' + [...held.keys].join(', ')));
    }
    return new Promise((resolve, reject) => {
      const r = { keys, active: false };
      r.start = () => {
        const ctx = { keys, done: false };
        const end = () => { ctx.done = true; lockQueue.splice(lockQueue.indexOf(r), 1); pumpLocks(); };
        lockCtx.run(ctx, async () => fn()).then((v) => { end(); resolve(v); }, (e) => { end(); reject(e); });
      };
      lockQueue.push(r);
      pumpLocks();
    });
  }

  const readMeta = () => readJson(META_FILE, { favoritos: [] });
  const readShares = () => readJson(SHARES_FILE, {});
  // As notas embutidas aprovadas de uma partilha (`embutidas`, os caminhos) acompanham as notas como a própria partilha:
  // mudam de caminho com elas, e saem da lista quando são apagadas (vão para o lixo) ou cifradas. Uma nota que volte do
  // lixo, ou que deixe de ser cifrada, não volta à lista: tem de ser aprovada outra vez.
  const moveEmbeds = (v, map) => { if (v && Array.isArray(v.embutidas)) v.embutidas = v.embutidas.map((x) => map.get(x) || x); };
  const dropEmbeds = (v, gone) => { if (v && Array.isArray(v.embutidas)) v.embutidas = v.embutidas.filter((x) => !gone.has(x)); };

  /* ---------- Listagem ---------- */

  async function walk() {
    const docs = [];
    const folders = [];
    async function visit(dir, prefix, depth) {
      let entries;
      try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const rel = prefix ? prefix + '/' + e.name : e.name;
        if (e.isDirectory()) {
          if (depth >= MAX_DEPTH - 1) continue;
          folders.push(rel);
          await visit(path.join(dir, e.name), rel, depth + 1);
        } else if (e.isFile() && e.name.endsWith('.md')) {
          // (uma nota que muda de sítio ou é apagada entre o readdir e o stat já não está aqui: fica de fora)
          const st = await fs.stat(path.join(dir, e.name)).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
          if (!st) continue;
          const p = rel.slice(0, -3);
          docs.push({ path: p, name: nameOf(p), folder: folderOf(p), updated: st.mtimeMs, size: st.size });
        }
      }
    }
    await visit(DATA_DIR, '', 0);
    return { docs, folders };
  }

  // t: o tradutor de quem pede (o nome por omissão do espaço principal vai na língua dele)
  async function list({ t = I18N.t } = {}) {
    const [{ docs, folders }, meta] = await Promise.all([walk(), readMeta()]);
    const favs = new Set(meta.favoritos || []);
    for (const d of docs) {
      d.fav = favs.has(d.path);
      const c = await cached(d);
      d.tags = c.tags;
      // Uma nota cifrada só mostra o nome (sem etiquetas nem propriedades: vão cifradas com o texto)
      if (c.encrypted) d.cifrada = true;
      // As propriedades (frontmatter) só vão na lista das notas que as têm
      if (Object.keys(c.props).length) d.props = c.props;
    }
    docs.sort((a, b) => b.updated - a.updated);
    folders.sort((a, b) => a.localeCompare(b, 'pt'));
    const config = await getConfig();
    const live = liveSpaces(config, folders);
    // a cor das pastas (de todos os espaços, com o caminho desde a raiz dos dados), só das pastas que existem
    const have = new Set(folders);
    const coresPastas = Object.fromEntries([...folderColorsOf(config)].filter(([f]) => have.has(f)));
    return { docs, folders, espacos: live, espacosInfo: spaceInfos(config, live, t), coresPastas };
  }

  // Os espaços: as pastas de topo marcadas que existem (uma pasta apagada fora da app deixa de contar), pela ordem
  // que o dono escolheu. O espaço principal ('') não está nesta lista: existe sempre.
  function liveSpaces(config, folders) {
    const live = new Set(folders);
    return config.espacos.filter((s) => live.has(s));
  }
  async function spaces(folders) {
    return liveSpaces(await getConfig(), folders || (await walk()).folders);
  }
  // A pasta de topo de um caminho não pode ter o nome de um espaço com outras maiúsculas ("trabalho/x", havendo o
  // espaço "Trabalho"): num disco que não as distingue (Windows, macOS) ia parar dentro desse espaço, e num que as
  // distingue ficava uma pasta à parte com quase o mesmo nome. `except`: a pasta que está a mudar de nome
  async function checkSpaceCase(p, { except = null } = {}) {
    const top = p.includes('/') ? p.slice(0, p.indexOf('/')) : p;
    const hit = (await spaces()).find((s) => s !== top && s !== except && s.toLowerCase() === top.toLowerCase());
    if (hit) throw httpError(409, 'erro.espacoMaiusculas', { nome: top, espaco: hit });
  }
  // Um espaço novo (ou o nome novo de um) não pode ser a pasta de topo do diário ou dos modelos do principal: as notas
  // do dia e os modelos do principal iam parar dentro dele
  function checkMainDirs(name, config) {
    const top = (p) => String(p || '').split('/')[0].toLowerCase();
    if ([config.diario, config.modelos].some((d) => top(d) === name.toLowerCase())) throw httpError(409, 'erro.pastaDoPrincipal', { nome: name });
  }

  // Cache de conteúdos (com as etiquetas e as propriedades) para a lista, a pesquisa e as referências (invalida por mtime).
  // As etiquetas, as propriedades e as tarefas de cada nota ficam sempre; o texto (e o texto dobrado da pesquisa) só
  // até CACHE_MAX, primeiro o das notas usadas há mais tempo. O texto que sai da cache volta a ser lido do disco
  // quando for preciso: muitas notas grandes (escritas por um agente, por exemplo) não fazem a memória crescer sem fim.
  const CACHE_MAX = 64 * 1024 * 1024; // caracteres de texto em memória (≈ bytes)
  const FOLD_KEEP_MAX = 1024 * 1024; // o texto dobrado de uma nota maior do que isto não fica na cache
  const contentCache = new Map(); // caminho -> entrada; a ordem é a do uso (a última usada no fim)
  let cacheChars = 0;
  const weight = (c) => (c.content ? c.content.length : 0) + (c.folded ? c.folded.out.length : 0);
  function forget(k) {
    const c = contentCache.get(k);
    if (c) { cacheChars -= weight(c); contentCache.delete(k); }
  }
  function trimCache() {
    for (const c of contentCache.values()) {
      if (cacheChars <= CACHE_MAX) break;
      cacheChars -= weight(c);
      c.content = null;
      c.folded = null;
    }
  }
  async function cached(d) {
    let c = contentCache.get(d.path);
    if (!c || c.updated !== d.updated) {
      forget(d.path);
      const raw = await fs.readFile(docFile(d.path), 'utf8').catch(() => '');
      // Nota cifrada: para o servidor não tem conteúdo (fica fora da pesquisa, das etiquetas, das referências,
      // das tarefas e de tudo o que lê o texto das notas). O ficheiro cifrado não fica em memória.
      const encrypted = cifra.isEncrypted(raw);
      const content = encrypted ? '' : raw;
      c = { updated: d.updated, content, encrypted, tags: extractTags(content), props: propriedades.parse(content).props };
    } else {
      contentCache.delete(d.path); // volta a entrar no fim (usada agora)
      cacheChars -= weight(c);
      if (c.content === null) {
        const raw = await fs.readFile(docFile(d.path), 'utf8').catch(() => '');
        c.content = cifra.isEncrypted(raw) ? '' : raw;
      }
    }
    contentCache.set(d.path, c);
    cacheChars += weight(c);
    const content = c.content;
    trimCache();
    return { ...c, content };
  }
  // O espaço de quem lê as notas é obrigatório ('' = o principal): quem se esquecer dele tem um erro, e nunca lê sem
  // querer as notas do principal (nem as de todos os espaços)
  function needSpace(space) {
    if (typeof space !== 'string') throw new TypeError('store: missing space (an empty string is the main space)');
    return space;
  }
  // Todas as notas com o texto. As cifradas vêm com `encrypted` e sem texto: contam como notas que existem (para
  // saber onde vai dar uma ligação [[Nome]]), mas nada do que lê ou altera o texto lhes toca.
  async function allContents() {
    const { docs } = await walk();
    const out = [];
    for (const d of docs) { const c = await cached(d); out.push({ ...d, content: c.content, encrypted: c.encrypted }); }
    const live = new Set(docs.map((d) => d.path));
    for (const k of [...contentCache.keys()]) if (!live.has(k)) forget(k);
    return out;
  }

  // As tarefas (- [ ]) de cada nota que as tem, lidas uma vez por versão da nota (ficam na mesma cache)
  async function allTasks() {
    const out = [];
    for (const d of await allContents()) {
      if (d.encrypted) continue;
      const c = contentCache.get(d.path);
      if (!c.tasks) c.tasks = parseTasks(d.content);
      if (c.tasks.length) out.push({ path: d.path, name: d.name, folder: d.folder, updated: d.updated, tasks: c.tasks });
    }
    return out;
  }

  /* ---------- Documentos ---------- */

  async function read(p) {
    const f = await real(docFile(p));
    try {
      const [content, st] = await Promise.all([fs.readFile(f, 'utf8'), fs.stat(f)]);
      // `cifrada`: o conteúdo é o ficheiro cifrado (public/js/cifra.js), que só o browser decifra
      return { path: p, name: nameOf(p), content, updated: st.mtimeMs, ...(cifra.isEncrypted(content) ? { cifrada: true } : {}) };
    } catch {
      throw httpError(404, 'erro.documentoNaoEncontrado');
    }
  }

  /* ---------- Notas cifradas ---------- */

  // O servidor nunca decifra nem sabe a frase-passe: só garante que uma nota cifrada continua cifrada.
  // Cifrado é só o que é um ficheiro cifrado válido de uma ponta à outra (cifra.isEncrypted lê o ficheiro todo):
  // um texto que só começa pela linha do cabeçalho é texto como outro qualquer, e grava-se como texto.
  const cipherError = (status, message, cifrada) => Object.assign(httpError(status, message), { data: { cifrada } });
  const isEncryptedFile = async (p) => cifra.isEncrypted(await fs.readFile(await real(docFile(p)), 'utf8').catch(() => ''));

  // Apaga as versões do histórico de um documento (ao cifrar: eram texto simples; ao mudar a frase-passe: eram da antiga)
  async function purgeHistory(p) {
    const dir = historyDir(p);
    for (const id of await listVersionIds(p)) await fs.rm(path.join(dir, id + '.md'), { force: true });
    for (let d = dir; inside(HISTORY_DIR, d); d = path.dirname(d)) {
      try { await fs.rmdir(d); } catch { break; }
    }
  }

  // Um ficheiro cifrado na versão 2 traz o caminho da nota para que foi cifrado (e só abre nesse caminho): o
  // servidor não o grava noutro. (A regra do caminho é a de public/js/cifra.js, a mesma do browser.)
  function checkCipherPath(p, content) {
    if (!cifra.isEncrypted(content)) return;
    const h = cifra.parse(content);
    if (h.version >= 2 && !cifra.samePath(h.path, p)) throw httpError(400, 'erro.cifradoDeOutraNota', { nota: h.path, caminho: p });
  }

  /* ---------- Notas cifradas que mudam de sítio ---------- */

  // Na versão 2, o caminho da nota entra no AAD do ficheiro cifrado: o ficheiro só abre nesse caminho (contra a troca
  // de ficheiros entre notas). O servidor não o consegue cifrar de novo para outro caminho, porque não tem a chave:
  // mudar o nome, mover ou restaurar noutro sítio uma nota cifrada (ou uma pasta com notas cifradas) só se faz com a
  // app, que manda os ficheiros já cifrados para os caminhos novos, em `cifradas`:
  //   { "caminho novo": { content: <ficheiro cifrado para esse caminho>, baseUpdated: <o "updated" que leu> } }
  // Sem eles (a API, um agente, um script), 409, com o que falta em `data.cifradas` ([{ de, para, content, updated }]),
  // para a app os decifrar e cifrar de novo. Uma nota da versão 1 não diz de que nota é: muda de sítio também só pela
  // app, que a passa à versão 2.
  // `moves`: [{ file, from, to }] (onde está o ficheiro agora, o caminho de onde vem e para onde vai).
  // Devolve [{ to, content }]: o que gravar nos caminhos novos (com moveWithCiphers), depois de mover.
  async function cipherMoves(moves, given, message, extra = {}) {
    const byPath = new Map();
    if (given && typeof given === 'object' && !Array.isArray(given)) {
      for (const [k, v] of Object.entries(given)) byPath.set(k.normalize('NFC'), v);
    }
    const need = [];
    const writes = [];
    for (const m of moves) {
      // (o ficheiro passa por real(): uma ligação simbólica no lugar da nota não é seguida)
      const file = await real(m.file);
      const raw = await fs.readFile(file, 'utf8').catch(() => '');
      if (!cifra.isEncrypted(raw)) continue;
      const cur = cifra.parse(raw);
      // (um ficheiro da versão 2 que já é deste caminho fica como está)
      if (cur.version >= 2 ? cifra.samePath(cur.path, m.to) : cifra.samePath(m.from, m.to)) continue;
      const st = await fs.stat(file);
      const g = byPath.get(m.to.normalize('NFC'));
      if (g !== undefined) {
        const next = g && typeof g.content === 'string' && cifra.isEncrypted(g.content) ? cifra.parse(g.content) : null;
        if (!next || next.version < 2 || !cifra.samePath(next.path, m.to)) throw httpError(400, 'erro.cifradoCaminhoErrado', { caminho: m.to });
        if (next.iterations !== cur.iterations || Buffer.compare(Buffer.from(next.salt), Buffer.from(cur.salt)) !== 0) {
          throw httpError(400, 'erro.cifradoChaveErrada', { caminho: m.to });
        }
        // feito a partir da versão que lá está (senão a app tem de o refazer com a atual)
        const fresh = typeof g.baseUpdated === 'number' && Math.abs(st.mtimeMs - g.baseUpdated) <= 1 && (cur.version < 2 || next.counter > cur.counter);
        if (fresh) { writes.push({ to: m.to, content: g.content }); continue; }
      }
      need.push({ de: m.from, para: m.to, content: raw, updated: st.mtimeMs });
    }
    if (need.length) throw Object.assign(httpError(409, message), { data: { cifrada: true, cifradas: need, ...extra } });
    return writes;
  }
  // Move `src` (nota ou pasta, ou o que está no lixo) para `dst` e põe no lugar os ficheiros cifrados de novo
  // (`writes`, de cipherMoves). Tudo ou nada se falhar a meio, e desfaz-se ao arrancar se o processo morrer antes de
  // acabar:
  // 1. os ficheiros novos ficam primeiro à parte (.cifra-<id>.tmp, ocultos, na pasta de dados: o mesmo disco);
  // 2. um diário desta operação (.cifra-diario-<id>.json; cada operação tem o seu, porque mudar o nome a notas
  //    diferentes pode correr ao mesmo tempo) diz o que se vai fazer, antes de mexer em qualquer coisa;
  // 3. move-se; cada ficheiro movido (ainda cifrado para o caminho antigo) passa a .cifra-<id>.bak e o novo entra
  //    no lugar dele;
  // 4. apaga-se o diário (é o ponto sem volta: daqui em diante, o movimento conta como feito) e depois os .bak.
  // Se algum passo falhar, desfaz-se tudo (rollbackMove) antes de responder. Se o processo morrer a meio, o diário
  // fica, e recover() desfaz ao arrancar. Os .tmp e .bak só têm ficheiros cifrados.
  const CIPHER_TEMP = /^\.cifra-[0-9a-f]{16}\.(tmp|bak)$/;
  const JOURNAL_NAME = /^\.cifra-diario-[0-9a-f]{16}\.json$/;
  // O diário de uma união de espaços (mergeSpacesLocked, finishMerge)
  const MERGE_JOURNAL = /^\.espaco-uniao-[0-9a-f]{16}\.json$/;
  async function moveWithCiphers(src, dst, writes) { return moveAll([{ src, dst }], writes); }
  // Várias mudanças de sítio de uma vez (unir espaços com as notas na raiz: uma por nota), com o mesmo diário: tudo
  // ou nada. Com uma só e sem ficheiros cifrados, é só mudar de sítio.
  async function moveAll(moves, writes) {
    if (!writes.length && moves.length === 1) {
      const [{ src, dst }] = moves;
      await fs.mkdir(path.dirname(dst), { recursive: true });
      await fs.rename(src, dst);
      return;
    }
    const journal = await real(path.join(DATA_DIR, '.cifra-diario-' + crypto.randomBytes(8).toString('hex') + '.json'));
    const plan = { moves: moves.map((m) => ({ src: m.src, dst: m.dst })), files: [] };
    try {
      for (const w of writes) {
        const id = crypto.randomBytes(8).toString('hex');
        const x = { tmp: await real(path.join(DATA_DIR, '.cifra-' + id + '.tmp')), bak: await real(path.join(DATA_DIR, '.cifra-' + id + '.bak')), file: await real(docFile(w.to)) };
        plan.files.push(x);
        // ('wx': nunca escreve através de algo que já lá esteja, nem de uma ligação simbólica)
        await fs.writeFile(x.tmp, w.content, { encoding: 'utf8', flag: 'wx' });
      }
      // (um diário cortado a meio, se o processo morrer aqui, não se consegue ler: nada se tinha movido ainda)
      await fs.writeFile(journal, JSON.stringify(plan), { encoding: 'utf8', flag: 'wx' });
    } catch (e) {
      await Promise.all(plan.files.map((x) => fs.rm(x.tmp, { force: true }).catch(() => {})));
      await fs.rm(journal, { force: true }).catch(() => {});
      throw e;
    }
    try {
      for (const m of plan.moves) {
        // (o destino tem de estar livre: nunca se move por cima de nada)
        if ((await exists(m.dst)) && !(await sameFile(m.src, m.dst))) throw httpError(409, 'erro.itemNesseSitio');
        await fs.mkdir(path.dirname(m.dst), { recursive: true });
        await renameRetry(m.src, m.dst);
      }
      for (const [i, x] of plan.files.entries()) {
        if (faults.place) await faults.place(i);
        // (já movido: o ficheiro e a pasta onde está passam outra vez por real() antes de serem trocados)
        await real(x.file);
        await renameRetry(x.file, x.bak);
        await renameRetry(x.tmp, x.file);
      }
    } catch (e) {
      await rollbackMove(plan, journal);
      throw e;
    }
    // Primeiro o diário, depois as cópias: um .bak que fique sem diário (o processo morreu entre os dois) já não é
    // preciso, e recover() deixa-o onde está
    await fs.rm(journal, { force: true });
    for (const x of plan.files) {
      if (faults.dropBak) await faults.dropBak(x.bak);
      await fs.rm(x.bak, { force: true }).catch(() => {});
    }
  }
  // As mudanças de sítio de um diário (os diários de antes tinham só uma: { src, dst })
  const movesOf = (plan) => (Array.isArray(plan.moves) ? plan.moves : [{ src: plan.src, dst: plan.dst }]);
  // Desfaz um movimento a meio: cada ficheiro volta a ser o que era (o .bak), e o que se moveu volta para onde estava
  // (pela ordem inversa). No fim apaga o diário desta operação (e só esse).
  async function rollbackMove(plan, journal) {
    for (const x of [...plan.files].reverse()) {
      if (await exists(x.bak)) await renameRetry(x.bak, x.file);
      await fs.rm(x.tmp, { force: true }).catch(() => {});
    }
    for (const m of [...movesOf(plan)].reverse()) {
      if ((await exists(m.dst)) && !(await exists(m.src))) {
        await fs.mkdir(path.dirname(m.src), { recursive: true });
        await renameRetry(m.dst, m.src);
      }
    }
    await fs.rm(journal, { force: true });
  }
  // Ao arrancar: cada movimento que ficou a meio (o seu diário ainda existe) é desfeito, e os .cifra-*.tmp que tenham
  // ficado para trás são apagados (um .tmp sem diário nunca entrou no lugar de nada). Os .cifra-*.bak sem diário
  // nunca são apagados: ficam onde estão, e o servidor avisa no log (`orfaos`). Um diário que não se consiga validar
  // também fica (`ignorados`), com o que ele refere.
  // Depois, as uniões de espaços que ficaram a meio (o diário .espaco-uniao-*.json ainda existe): se as notas já
  // tinham mudado de sítio, acaba-se a união (finishMerge: histórico, favoritos, partilhas, configuração, ligações);
  // se não (o movimento acabou de ser desfeito, ou nem começou), o diário sai e fica tudo como estava (`unioes`: as
  // que foram acabadas). Devolve { desfeito, apagados, orfaos, ignorados, unioes }.
  const recover = () => withLock(ALL, async () => {
    let undone = 0;
    const ignored = [];
    const keep = new Set();
    const ok = (p) => typeof p === 'string' && inside(DATA_DIR, p);
    const safeTemp = (p) => ok(p) && path.dirname(p) === DATA_DIR && CIPHER_TEMP.test(path.basename(p));
    // Os caminhos do diário passam por real() (nenhum é uma ligação simbólica nem fica numa pasta ligada para fora)
    const allReal = async (ps) => { try { for (const p of ps) await real(p); return true; } catch { return false; } };
    // (só ficheiros comuns: uma pasta ou outra coisa com um destes nomes é ignorada, e nunca impede o arranque)
    const entries = async () => (await fs.readdir(DATA_DIR, { withFileTypes: true }).catch(() => []));
    for (const e of await entries()) {
      const name = e.name;
      if (!JOURNAL_NAME.test(name)) continue;
      const journal = path.join(DATA_DIR, name);
      // (um diário que seja uma ligação simbólica não é lido: tira-se a ligação)
      if (e.isSymbolicLink()) { await fs.rm(journal, { force: true }).catch(() => {}); continue; }
      if (!e.isFile()) continue;
      let plan = null;
      try { plan = JSON.parse(await fs.readFile(journal, 'utf8')); } catch { /* cortado a meio: nada se tinha movido */ }
      if (plan === null) { await fs.rm(journal, { force: true }); continue; }
      const mv = plan && typeof plan === 'object' ? movesOf(plan) : [];
      if (plan && mv.length && mv.length <= 100000 && mv.every((m) => m && ok(m.src) && ok(m.dst)) && Array.isArray(plan.files)
        && plan.files.every((x) => x && safeTemp(x.tmp) && safeTemp(x.bak) && ok(x.file))
        && await allReal([...mv.flatMap((m) => [m.src, m.dst]), ...plan.files.flatMap((x) => [x.tmp, x.bak, x.file])])) {
        await rollbackMove(plan, journal);
        undone++;
      } else {
        ignored.push(name);
        for (const x of (plan && Array.isArray(plan.files) ? plan.files : [])) {
          for (const t of [x && x.tmp, x && x.bak]) if (typeof t === 'string') keep.add(path.basename(t));
        }
      }
    }
    let merged = 0;
    for (const e of await entries()) {
      if (!MERGE_JOURNAL.test(e.name)) continue;
      const journal = path.join(DATA_DIR, e.name);
      if (e.isSymbolicLink()) { await fs.rm(journal, { force: true }).catch(() => {}); continue; }
      if (!e.isFile()) continue;
      let job = null;
      // (cortado a meio: o processo morreu ao escrevê-lo, antes de mover qualquer nota)
      try { job = JSON.parse(await fs.readFile(journal, 'utf8')); } catch { /* nada se tinha movido */ }
      if (job === null) { await fs.rm(journal, { force: true }); continue; }
      const state = validMergeJob(job) ? await mergeMoved(job) : null;
      if (state === 'feito') {
        try { await finishMerge(job); } catch (err) { console.error('ERRO: união de espaços a meio:', err && err.message); ignored.push(e.name); continue; }
        await fs.rm(journal, { force: true });
        merged++;
      } else if (state === 'nada') await fs.rm(journal, { force: true });
      else ignored.push(e.name);
    }
    let removed = 0;
    const orphans = [];
    for (const e of await entries()) {
      const name = e.name;
      if (!e.isFile() || !CIPHER_TEMP.test(name) || keep.has(name)) continue;
      if (name.endsWith('.bak')) { orphans.push(name); continue; }
      await fs.rm(path.join(DATA_DIR, name), { force: true });
      removed++;
    }
    return { desfeito: undone, apagados: removed, orfaos: orphans, ignorados: ignored, unioes: merged };
  });
  // Um diário de união com a forma certa (os caminhos são caminhos de notas válidos, as versões são números)
  function validMergeJob(j) {
    const okPath = (p) => typeof p === 'string' && cleanPath(p, { anyDepth: true }) === p;
    const pair = (x) => Array.isArray(x) && x.length === 2 && x.every(okPath);
    return Boolean(j && typeof j === 'object' && okPath(j.de) && !j.de.includes('/')
      && (j.pasta === null || (j.pasta && okPath(j.pasta.from) && okPath(j.pasta.to)))
      && Array.isArray(j.mover) && j.mover.every(pair)
      && Array.isArray(j.historico) && j.historico.every((h) => Array.isArray(h) && h.length === 3 && okPath(h[0]) && okPath(h[1]) && Array.isArray(h[2]) && h[2].every((id) => Number.isSafeInteger(id) && id >= 0))
      && Array.isArray(j.favoritos) && j.favoritos.every((x) => typeof x === 'string')
      && j.partilhas && typeof j.partilhas === 'object' && !Array.isArray(j.partilhas) && Object.values(j.partilhas).every(okPath)
      && (j.embutidas === undefined || (j.embutidas && typeof j.embutidas === 'object' && !Array.isArray(j.embutidas) && Object.values(j.embutidas).every((l) => Array.isArray(l) && l.every(okPath))))
      && Array.isArray(j.ligacoes) && j.ligacoes.every((r) => r && okPath(r.path) && typeof r.content === 'string' && Number.isSafeInteger(r.count)));
  }
  // As notas de uma união já mudaram de sítio ('feito'), ainda não ('nada'), ou nem uma coisa nem outra (null: o
  // diário fica, e o servidor avisa)
  async function mergeMoved(j) {
    if (j.pasta) {
      const [a, b] = [await exists(folderDir(j.pasta.from)), await exists(folderDir(j.pasta.to))];
      return !a && b ? 'feito' : a && !b ? 'nada' : null;
    }
    if (!j.mover.length) return 'feito';
    const srcs = new Set(j.mover.map(([o]) => o.toLowerCase()));
    const dsts = new Set(j.mover.map(([, n]) => n.toLowerCase()));
    const has = async (p) => exists(docFile(p));
    let done = true;
    let none = true;
    for (const [o, n] of j.mover) {
      if (!(await has(n))) done = false;
      if (!dsts.has(o.toLowerCase()) && (await has(o))) done = false;
      if (!(await has(o))) none = false;
      if (!srcs.has(n.toLowerCase()) && (await has(n))) none = false;
    }
    return done ? 'feito' : none ? 'nada' : null;
  }
  // Os documentos (.md) dentro de uma pasta, com o caminho relativo a ela ("Nome", "Sub/Nome")
  async function docsIn(dir, prefix = '', out = []) {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const rel = prefix ? prefix + '/' + e.name : e.name;
      if (e.isDirectory()) await docsIn(path.join(dir, e.name), rel, out);
      else if (e.isFile() && e.name.endsWith('.md')) out.push({ file: path.join(dir, e.name), rel: rel.slice(0, -3) });
    }
    return out;
  }
  const CIPHER_MOVE_DOC = 'erro.cifradaMoverNota';
  const CIPHER_MOVE_FOLDER = 'erro.cifradaMoverPasta';
  const CIPHER_MERGE = 'erro.cifradaUnir';
  const CIPHER_RESTORE = 'erro.cifradaRestaurar';

  const create = (p, content) => withLock(p, () => createLocked(p, content));
  async function createLocked(p, content) {
    checkDepth([p]);
    const f = await real(docFile(p));
    // (uma nota cifrada importada de um backup entra como está; um ficheiro cifrado estragado é só texto)
    checkCipherPath(p, content);
    if (await exists(f)) throw httpError(409, 'erro.documentoJaExiste');
    await checkSpaceCase(p);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, content, { encoding: 'utf8', flag: 'wx' }).catch((e) => {
      if (e.code === 'EEXIST') throw httpError(409, 'erro.documentoJaExiste');
      throw e;
    });
    const st = await fs.stat(f);
    return { path: p, name: nameOf(p), updated: st.mtimeMs };
  }

  // Guarda uma versão do conteúdo atual antes de o substituir
  async function snapshot(p, { always = false } = {}) {
    const f = docFile(p);
    let st;
    try { st = await fs.stat(f); } catch { return; }
    const dir = historyDir(p);
    const versions = await listVersionIds(p);
    if (versions.length && versions[0] === Math.floor(st.mtimeMs)) return; // esta versão já está guardada
    if (!always && versions.length) {
      // A data do ficheiro da versão é quando foi guardada (copyFile não a preserva)
      const last = await fs.stat(path.join(dir, versions[0] + '.md')).catch(() => null);
      if (last && Date.now() - last.mtimeMs < HISTORY_EVERY) return;
    }
    await fs.mkdir(dir, { recursive: true });
    await fs.copyFile(f, path.join(dir, Math.floor(st.mtimeMs) + '.md'));
    for (const old of versions.slice(HISTORY_KEEP - 1)) await fs.rm(path.join(dir, old + '.md'), { force: true });
  }

  async function listVersionIds(p) {
    let entries = [];
    try { entries = await fs.readdir(historyDir(p), { withFileTypes: true }); } catch { return []; }
    return entries.filter((e) => e.isFile() && /^\d+\.md$/.test(e.name)).map((e) => Number(e.name.slice(0, -3))).sort((a, b) => b - a);
  }

  const sameText = (a, b) => a === b || a.replace(/\r\n?/g, '\n') === String(b).replace(/\r\n?/g, '\n');

  // `cifra`: o pedido explícito de mudar o estado de uma nota cifrada (só a app, com a frase-passe, o faz):
  //   'cifrar'   a nota passa de texto a cifrada: o histórico (texto simples) é apagado e as ligações públicas acabam
  //   'decifrar' a nota passa de cifrada a texto
  //   'frase'    a nota fica cifrada com outra frase-passe: o histórico (cifrado com a antiga) é apagado
  // Sem pedido explícito, uma nota cifrada só aceita outro ficheiro cifrado válido, e uma nota de texto só aceita
  // texto: nem um agente, nem uma substituição em todas as notas, nem um separador antigo com o texto simples
  // gravam texto por cima do cifrado.
  const write = (p, content, opts) => withLock(p, () => writeLocked(p, content, opts));
  async function writeLocked(p, content, { baseUpdated, force = false, keepVersion = false, cifra: op = null } = {}) {
    const f = await real(docFile(p));
    let st = null;
    try { st = await fs.stat(f); } catch { /* novo */ }
    if (!st) checkDepth([p]);
    const nextEnc = cifra.isEncrypted(content);
    const curText = st ? await fs.readFile(f, 'utf8').catch(() => '') : '';
    const curEnc = cifra.isEncrypted(curText);
    if (op !== null && !['cifrar', 'decifrar', 'frase'].includes(op)) throw httpError(400, 'erro.pedidoInvalido');
    if (op === 'cifrar' && (!st || curEnc || !nextEnc)) throw httpError(400, curEnc ? 'erro.jaCifrada' : 'erro.cifrarPrecisaCifrado');
    if (op === 'decifrar' && (!curEnc || nextEnc)) throw httpError(400, curEnc ? 'erro.decifrarPrecisaTexto' : 'erro.naoCifrada');
    if (op === 'frase' && !(curEnc && nextEnc)) throw httpError(400, 'erro.fraseSoCifrada');
    if (curEnc && !nextEnc && op !== 'decifrar') throw cipherError(409, 'erro.cifradaSoNaApp', true);
    if (!curEnc && nextEnc && op !== 'cifrar') throw cipherError(409, 'erro.naoCifradaConteudoCifrado', false);
    checkCipherPath(p, content);
    const curCipher = curEnc ? cifra.parse(curText) : null;
    const nextCipher = nextEnc ? cifra.parse(content) : null;
    // Uma nota na versão 2 não volta à versão 1 (que não diz de que nota é nem que versão é): seria tirar-lhe a
    // proteção contra a troca e a reposição. Quem manda a versão 1 é uma app antiga, que tem de ser recarregada.
    if (curCipher && nextCipher && curCipher.version >= 2 && nextCipher.version < 2) {
      throw cipherError(409, 'erro.cifradaVersao2', true);
    }
    if (curEnc && nextEnc && op !== 'frase') {
      // A chave (frase-passe + sal) só muda com «Mudar frase-passe»: um separador que ficou com a chave antiga não
      // volta a pôr a nota na frase-passe antiga, nem com «forçar». (O servidor compara só o cabeçalho, que é público.)
      const cur = cifra.parse(curText);
      const next = cifra.parse(content);
      if ((cur.iterations !== next.iterations || Buffer.compare(Buffer.from(cur.salt), Buffer.from(next.salt)) !== 0)) {
        throw cipherError(409, 'erro.fraseMudada', true);
      }
    }
    if (st && !force && typeof baseUpdated === 'number' && st.mtimeMs - baseUpdated > 1) {
      throw Object.assign(httpError(409, 'erro.alteradoNoutroDispositivo'), { data: { updated: st.mtimeMs } });
    }
    // O contador de uma nota cifrada só sobe: cada gravação tem um maior do que o da versão que substitui (a app
    // usa-o para dar pela reposição de uma versão antiga). Se não subir (um separador que gravou por cima com
    // «Manter a minha»), a resposta diz qual é o atual, e a app cifra de novo com o seguinte.
    if (curCipher && nextCipher && curCipher.version >= 2 && nextCipher.counter <= curCipher.counter) {
      throw Object.assign(httpError(409, 'erro.cifradaMaisRecente', { contador: String(curCipher.counter) }), { data: { cifrada: true, contador: curCipher.counter } });
    }
    if (st && !keepVersion) {
      // Sem nenhum caráter diferente (fins de linha à parte) não se grava: a data de edição não muda
      const cur = await fs.readFile(f, 'utf8').catch(() => null);
      if (cur !== null && sameText(cur, content)) return { path: p, name: nameOf(p), updated: st.mtimeMs, unchanged: true };
    }
    // Ao cifrar (e ao mudar a frase-passe) não fica nenhuma versão do que lá estava, e as que havia são apagadas
    // antes de gravar: se alguma coisa falhar a meio, perde-se histórico, nunca fica texto simples para trás
    if (op === 'cifrar' || op === 'frase') await purgeHistory(p);
    else if (st) await snapshot(p, { always: force || keepVersion });
    await fs.mkdir(path.dirname(f), { recursive: true });
    await writeAtomic(f, content);
    // (e outra vez depois de gravar: nada que tenha entrado no histórico entretanto, por fora deste bloqueio, fica)
    if (op === 'cifrar' || op === 'frase') await purgeHistory(p);
    if (op === 'cifrar') await updateJson(SHARES_FILE, {}, (s) => { for (const [id, v] of Object.entries(s)) { if (v.path === p) delete s[id]; else dropEmbeds(v, new Set([p])); } });
    const nst = await fs.stat(f);
    return { path: p, name: nameOf(p), updated: nst.mtimeMs };
  }

  const remove = (p) => withLock(p, () => removeLocked(p));
  async function removeLocked(p) {
    const f = docFile(p);
    if (!(await exists(f))) throw httpError(404, 'erro.documentoNaoEncontrado');
    await fs.mkdir(TRASH_DIR, { recursive: true });
    const trash = `${p.replace(/\//g, ' - ')} ${trashStamp()}.md`;
    await fs.rename(f, path.join(TRASH_DIR, trash));
    await moveHistoryEntries(historyDir(p), trashHistoryDir(trash), 'doc');
    await updateJson(TRASH_INDEX, {}, (ix) => { ix[trash] = { path: p, kind: 'doc', deleted: Date.now() }; });
    await updateJson(META_FILE, { favoritos: [] }, (m) => { m.favoritos = (m.favoritos || []).filter((x) => x !== p); });
    // As ligações públicas morrem com o documento (um documento novo com o mesmo nome não as herda)
    await updateJson(SHARES_FILE, {}, (s) => { for (const [id, v] of Object.entries(s)) { if (v.path === p) delete s[id]; else dropEmbeds(v, new Set([p])); } });
    return { trash };
  }

  const trashStamp = () => new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(2).toString('hex');

  function trashName(raw) {
    const name = String(raw || '');
    if (!name || name.includes('/') || name.includes('\\') || name.startsWith('.') || name.length > 400) throw httpError(400, 'erro.itemInvalido');
    const full = path.join(TRASH_DIR, name);
    if (!inside(TRASH_DIR, full)) throw httpError(400, 'erro.itemInvalido');
    return { name, full };
  }

  // Itens no lixo (os antigos, sem índice, são deduzidos do nome)
  async function trashList() {
    let entries = [];
    try { entries = await fs.readdir(TRASH_DIR, { withFileTypes: true }); } catch { return []; }
    const ix = await readJson(TRASH_INDEX, {});
    const out = [];
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const st = await fs.stat(path.join(TRASH_DIR, e.name)).catch(() => null);
      if (!st) continue;
      const meta = Object.hasOwn(ix, e.name) ? ix[e.name] : undefined;
      const kind = meta ? meta.kind : e.isDirectory() ? 'folder' : 'doc';
      const guess = e.name.replace(/\.md$/, '').replace(/ \d{4}-\d{2}-\d{2}T[\d-]+Z(-[0-9a-f]{4})?$/, '');
      out.push({
        trash: e.name, kind,
        path: meta ? meta.path : cleanPath(guess) || 'Recuperado',
        deleted: meta ? meta.deleted : st.mtimeMs,
        docs: meta && meta.docs, size: e.isDirectory() ? null : st.size,
        ...(meta && Array.isArray(meta.espacos) && meta.espacos.includes('') ? { espaco: true } : {})
      });
    }
    return out.sort((a, b) => b.deleted - a.deleted);
  }

  // Repõe um documento ou pasta do lixo; se o nome já estiver ocupado, acrescenta "(restaurado)"
  // `cifradas`: as notas cifradas do item, cifradas de novo para os caminhos onde vão ficar, quando não voltam ao
  // sítio de onde vieram (ver cipherMoves). A app manda-as com `p`, o destino que o 409 indicou.
  const restore = (trash, p, kind, opts) => withLock(ALL, () => restoreLocked(trash, p, kind, opts));
  async function restoreLocked(trash, p, kind, { cifradas } = {}) {
    const { name, full: src } = trashName(trash);
    if (!(await exists(src))) throw httpError(404, 'erro.jaNaoNoLixo');
    const ix = await readJson(TRASH_INDEX, {});
    const meta = Object.hasOwn(ix, name) ? ix[name] : undefined;
    // O tipo é o do que está mesmo no lixo (o pedido não o pode trocar)
    const k = (await fs.stat(src)).isDirectory() ? 'folder' : 'doc';
    if (kind && kind !== k) throw httpError(400, 'erro.itemInvalido');
    let origin = meta && meta.path;
    if (!origin) origin = (await trashList()).find((x) => x.trash === name)?.path || 'Recuperado';
    origin = cleanPath(origin) || 'Recuperado';
    const target = p ? cleanPath(p) : origin;
    if (!target) throw httpError(400, 'erro.caminhoInvalido');
    const destOf = (t) => (k === 'folder' ? folderDir(t) : docFile(t));
    await real(destOf(target));
    let final = target;
    for (let i = 1; await exists(destOf(final)); i++) {
      if (p) throw httpError(409, 'erro.itemComEsseNome');
      final = `${target} (restaurado${i > 1 ? ' ' + i : ''})`;
      if (i > 50) throw httpError(409, 'erro.itemComEsseNome');
    }
    const moves = k === 'doc' ? [{ file: src, from: origin, to: final }]
      : (await docsIn(src)).map((d) => ({ file: d.file, from: origin + '/' + d.rel, to: final + '/' + d.rel }));
    if (k === 'folder') checkDepth([final], 'pasta');
    checkDepth(moves.map((m) => m.to));
    await moveWithCiphers(src, destOf(final), await cipherMoves(moves, cifradas, CIPHER_RESTORE, { destino: final }));
    await moveHistoryEntries(trashHistoryDir(name), historyDir(final), k);
    await fs.rm(trashHistoryDir(name), { recursive: true, force: true });
    // Uma pasta que era um espaço volta a sê-lo
    if (k === 'folder' && meta && Array.isArray(meta.espacos) && meta.espacos.length) {
      await updateJson(CONFIG_FILE, {}, (c) => {
        const back = meta.espacos.filter((x) => typeof x === 'string').map((x) => final + x).filter((x) => !x.includes('/'));
        c.espacos = espacos.clean([...espacos.clean(c.espacos), ...back]);
        if (back.includes(final) && meta.espacoInfo && typeof meta.espacoInfo === 'object') c.espacosInfo = { ...plainObj(c.espacosInfo), [final]: cleanInfo(meta.espacoInfo) };
      });
    }
    // As cores da pasta e das subpastas voltam com ela (depois do espaço, para cada uma ir para o espaço certo)
    if (k === 'folder' && meta && meta.cores) await restoreFolderColors(final, meta.cores);
    await updateJson(TRASH_INDEX, {}, (x) => { delete x[name]; });
    return { path: final, kind: k };
  }

  async function trashDelete(trash) {
    const { name, full } = trashName(trash);
    if (!(await exists(full))) throw httpError(404, 'erro.jaNaoNoLixo');
    await fs.rm(full, { recursive: true, force: true });
    await fs.rm(trashHistoryDir(name), { recursive: true, force: true });
    await updateJson(TRASH_INDEX, {}, (x) => { delete x[name]; });
  }

  // Esvazia tudo, ou só o que foi apagado há mais de `olderThanMs`
  // `space`: só os itens desse espaço (o lixo da app é o do espaço ativo); undefined: todos
  async function trashPurge(olderThanMs = 0, { space } = {}) {
    if (!(await exists(TRASH_DIR))) return { removed: 0 };
    const now = Date.now();
    const live = space === undefined ? null : await spaces();
    let n = 0;
    for (const it of await trashList()) {
      if (olderThanMs && now - it.deleted < olderThanMs) continue;
      if (live && !espacos.inSpace(it.path, space, live)) continue;
      await fs.rm(path.join(TRASH_DIR, it.trash), { recursive: true, force: true });
      await fs.rm(trashHistoryDir(it.trash), { recursive: true, force: true });
      n++;
    }
    const left = new Set((await trashList()).map((x) => x.trash));
    await updateJson(TRASH_INDEX, {}, (x) => { for (const k of Object.keys(x)) if (!left.has(k)) delete x[k]; });
    return { removed: n };
  }

  // Muda o nome ou a pasta; leva consigo histórico, favorito e partilhas, e atualiza [[ligações]]
  // `cifradas`: os ficheiros cifrados de novo para o caminho novo (ver cipherMoves), quando a nota é cifrada
  async function rename(from, to, { updateLinks = true, cifradas } = {}) {
    let before = null;
    const done = await withLock([from, to], async () => { before = await linkState(); return renameLocked(from, to, cifradas); });
    if (!done) return { path: to, links: 0 };
    // (fora do bloqueio: reescrever as ligações grava outras notas, cada uma com o seu)
    const links = updateLinks ? await relinkMoved(before, new Map([[from, to]])) : 0;
    return { path: to, links };
  }
  async function renameLocked(from, to, cifradas) {
    const src = docFile(from);
    const dst = await real(docFile(to));
    if (!(await exists(src))) throw httpError(404, 'erro.documentoNaoEncontrado');
    if (from === to) return false;
    checkDepth([to]);
    await checkSpaceCase(to);
    // Mudar só maiúsculas/minúsculas: o destino "existe" se o disco não as distinguir, mas é o próprio ficheiro.
    // Se o disco as distinguir (Linux), é outro documento e não pode ser sobrescrito.
    if ((await exists(dst)) && !(await sameFile(src, dst))) throw httpError(409, 'erro.documentoJaExiste');
    // (a nota cifrada, já cifrada para o caminho novo, entra no lugar da que se moveu)
    await moveWithCiphers(src, dst, await cipherMoves([{ file: src, from, to }], cifradas, CIPHER_MOVE_DOC));
    await moveHistory(from, to);
    await updateJson(META_FILE, { favoritos: [] }, (m) => { m.favoritos = (m.favoritos || []).map((x) => (x === from ? to : x)); });
    await updateJson(SHARES_FILE, {}, (s) => { for (const v of Object.values(s)) { if (v.path === from) v.path = to; moveEmbeds(v, new Map([[from, to]])); } });
    return true;
  }

  // Move o histórico entre pastas: de um documento (só os ficheiros das versões) ou de uma pasta
  // (só as subpastas: as versões soltas são de um documento com o mesmo nome que a pasta)
  async function moveHistoryEntries(a, b, kind) {
    let entries;
    try { entries = await fs.readdir(a, { withFileTypes: true }); } catch { return; }
    const pick = entries.filter((e) => (kind === 'folder' ? e.isDirectory() : e.isFile() && VERSION_FILE.test(e.name)));
    if (pick.length) {
      await fs.mkdir(b, { recursive: true });
      for (const e of pick) await fs.rename(path.join(a, e.name), path.join(b, e.name)).catch(() => {});
    }
    for (let d = a; inside(HISTORY_DIR, d) || inside(TRASH_HISTORY, d); d = path.dirname(d)) {
      try { await fs.rmdir(d); } catch { break; }
    }
  }

  // Apaga o histórico de documentos que já não existem (nem estão no lixo): versões que ficaram de
  // documentos apagados antes de o histórico ir com eles para o lixo
  const historyCleanup = () => withLock(ALL, historyCleanupLocked);
  async function historyCleanupLocked() {
    const trashed = (await trashList()).map((t) => ({ kind: t.kind, path: t.path.toLowerCase() }));
    const inTrash = (p) => trashed.some((t) => (t.kind === 'doc' ? t.path === p.toLowerCase() : p.toLowerCase().startsWith(t.path + '/')));
    let removed = 0;
    async function visit(dir, rel) {
      let entries;
      try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) if (e.isDirectory()) await visit(path.join(dir, e.name), rel ? rel + '/' + e.name : e.name);
      const files = entries.filter((e) => e.isFile() && VERSION_FILE.test(e.name));
      if (rel && files.length && !inTrash(rel) && !(await exists(path.join(DATA_DIR, ...rel.split('/')) + '.md'))) {
        for (const f of files) { await fs.rm(path.join(dir, f.name), { force: true }); removed++; }
      }
      if (rel) await fs.rmdir(dir).catch(() => {});
    }
    await visit(HISTORY_DIR, '');
    return { removed };
  }

  async function moveHistory(from, to) {
    const a = historyDir(from);
    const ids = await listVersionIds(from);
    if (!ids.length) return;
    const b = historyDir(to);
    await fs.mkdir(b, { recursive: true });
    for (const id of ids) await fs.rename(path.join(a, id + '.md'), path.join(b, id + '.md')).catch(() => {});
    // Limpa pastas de histórico que ficaram vazias
    for (let d = a; inside(HISTORY_DIR, d); d = path.dirname(d)) {
      try { await fs.rmdir(d); } catch { break; }
    }
  }

  /* ---------- Pastas ---------- */

  async function createFolder(p) {
    checkDepth([p], 'pasta');
    const d = await real(folderDir(p));
    if (await exists(d)) throw httpError(409, 'erro.pastaJaExiste');
    await fs.mkdir(d, { recursive: true });
    return { path: p };
  }

  const renameFolder = (from, to, opts) => withLock(ALL, () => renameFolderLocked(from, to, opts));
  // `cifradas`: as notas cifradas da pasta, cifradas de novo para os caminhos novos (ver cipherMoves). É tudo ou nada.
  // t: o tradutor de quem pede (o nome por omissão do principal, que uma pasta que é um espaço não pode usar)
  async function renameFolderLocked(from, to, { cifradas, t = I18N.t } = {}) {
    const a = folderDir(from);
    const b = await real(folderDir(to));
    if (!(await exists(a))) throw httpError(404, 'erro.pastaNaoEncontrada');
    if (to === from || to.startsWith(from + '/')) throw httpError(400, 'erro.pastaDentroDeSi');
    if (await exists(b)) throw httpError(409, 'erro.pastaComEsseNome');
    checkDepth([to], 'pasta');
    const state0 = await linkState();
    // Uma pasta que é um espaço é sempre uma pasta de topo (para juntar um espaço a outro, há «Unir»)
    const isSpace = state0.spaces.includes(from);
    if (isSpace && to.includes('/')) throw httpError(400, 'erro.espacoPastaDeTopo');
    if (isSpace && espacos.fold(to) === espacos.fold(spaceInfos(await getConfig(), state0.spaces, t)[0].nome)) throw httpError(409, 'erro.nomeDoPrincipal', { nome: to });
    await checkSpaceCase(to, { except: from });
    if (isSpace) {
      checkMainDirs(to, await getConfig());
      // (num disco que distingue maiúsculas, também não fica ao lado de uma pasta de topo com quase o mesmo nome)
      const { folders } = await walk();
      if (folders.some((f) => !f.includes('/') && f !== from && f.toLowerCase() === to.toLowerCase())) throw httpError(409, 'erro.pastaComEsseNome');
    }
    const before = state0.docs.filter((d) => d.path.startsWith(from + '/')).map((d) => d.path);
    const moves = (await docsIn(a)).map((d) => ({ file: d.file, from: from + '/' + d.rel, to: to + '/' + d.rel }));
    // (todas as notas da pasta, também as das subpastas: nenhuma fica funda demais por ir com ela)
    checkDepth(moves.map((m) => m.to));
    await moveWithCiphers(a, b, await cipherMoves(moves, cifradas, CIPHER_MOVE_FOLDER));
    const map = new Map(before.map((p) => [p, to + p.slice(from.length)]));
    for (const [o, n] of map) await moveHistory(o, n);
    await updateJson(META_FILE, { favoritos: [] }, (m) => { m.favoritos = (m.favoritos || []).map((x) => map.get(x) || x); });
    await updateJson(SHARES_FILE, {}, (s) => { for (const v of Object.values(s)) { if (map.has(v.path)) v.path = map.get(v.path); moveEmbeds(v, map); } });
    // Uma pasta que é um espaço continua a sê-lo com o nome novo (no mesmo lugar da ordem, com o mesmo id)
    if (isSpace) {
      await updateJson(CONFIG_FILE, {}, (c) => {
        c.espacos = espacos.renamed(espacos.clean(c.espacos), from, to);
        const infos = { ...plainObj(c.espacosInfo) };
        infos[to] = { ...plainObj(infos[from]), id: (infos[from] && infos[from].id) || defaultSpaceId(from) };
        delete infos[from];
        c.espacosInfo = infos;
      });
    }
    await moveFolderColors(from, to);
    const links = await relinkMoved(state0, map);
    return { path: to, links };
  }

  // Pastas vão para o lixo com tudo o que têm (recuperável)
  // Uma pasta com conteúdo só é apagada com pedido explícito (all), para nunca apagar em cascata por engano
  const removeFolder = (p, opts) => withLock(ALL, () => removeFolderLocked(p, opts));
  async function removeFolderLocked(p, { all = false } = {}) {
    const d = folderDir(p);
    let entries;
    try { entries = await fs.readdir(d); } catch { throw httpError(404, 'erro.pastaNaoEncontrada'); }
    if (!all && entries.some((e) => !e.startsWith('.'))) throw httpError(409, 'erro.pastaNaoVazia');
    const inner = (await walk()).docs.filter((x) => x.path.startsWith(p + '/')).map((x) => x.path);
    await fs.mkdir(TRASH_DIR, { recursive: true });
    const trash = `${p.replace(/\//g, ' - ')} ${trashStamp()}`;
    await fs.rename(d, path.join(TRASH_DIR, trash));
    await moveHistoryEntries(historyDir(p), trashHistoryDir(trash), 'folder');
    // Os espaços que eram esta pasta (ou estavam dentro dela) deixam de o ser; a marcação fica com a pasta no lixo,
    // para voltar com ela se for restaurada
    let wasSpace = [];
    let spaceInfo = null;
    await updateJson(CONFIG_FILE, {}, (c) => {
      const r = espacos.removed(espacos.clean(c.espacos), p);
      wasSpace = r.gone.map((s) => s.slice(p.length));
      if (r.gone.length) {
        c.espacos = r.left;
        const infos = { ...plainObj(c.espacosInfo) };
        spaceInfo = { ...plainObj(infos[p]), id: (infos[p] && infos[p].id) || defaultSpaceId(p) };
        delete infos[p];
        c.espacosInfo = infos;
      }
    });
    const cores = await dropFolderColors(p);
    await updateJson(TRASH_INDEX, {}, (ix) => { ix[trash] = { path: p, kind: 'folder', deleted: Date.now(), docs: inner.length, ...(wasSpace.length ? { espacos: wasSpace, espacoInfo: spaceInfo } : {}), ...(Object.keys(cores).length ? { cores } : {}) }; });
    const gone = new Set(inner);
    await updateJson(META_FILE, { favoritos: [] }, (m) => { m.favoritos = (m.favoritos || []).filter((x) => !gone.has(x)); });
    await updateJson(SHARES_FILE, {}, (s) => { for (const [id, v] of Object.entries(s)) { if (gone.has(v.path)) delete s[id]; else dropEmbeds(v, gone); } });
    return { trash, docs: inner.length };
  }

  /* ---------- Favoritos ---------- */

  async function setFavorite(p, on) {
    if (!(await exists(docFile(p)))) throw httpError(404, 'erro.documentoNaoEncontrado');
    await updateJson(META_FILE, { favoritos: [] }, (m) => {
      const set = new Set(m.favoritos || []);
      if (on) set.add(p); else set.delete(p);
      m.favoritos = [...set];
    });
    return { path: p, fav: Boolean(on) };
  }

  /* ---------- Histórico ---------- */

  async function versions(p) {
    const ids = await listVersionIds(p);
    const out = [];
    for (const id of ids) {
      const st = await fs.stat(path.join(historyDir(p), id + '.md')).catch(() => null);
      if (st) out.push({ id: String(id), updated: id, size: st.size });
    }
    return out;
  }
  async function version(p, id) {
    if (!/^\d{1,16}$/.test(id)) throw httpError(400, 'erro.versaoInvalida');
    try {
      return { id, updated: Number(id), content: await fs.readFile(path.join(historyDir(p), id + '.md'), 'utf8') };
    } catch {
      throw httpError(404, 'erro.versaoNaoEncontrada');
    }
  }

  /* ---------- Pesquisa e referências ---------- */

  // Texto sem acentos e em minúsculas, carácter a carácter. Só passam pela função os caracteres que podem mudar (o
  // ASCII que não é maiúscula fica como está), e não se guarda o índice do carácter original de cada posição: numa
  // nota de 5 MB eram dezenas de MB por nota, que ficavam na cache (12 notas assim e uma pesquisa: 2 GB de memória).
  // `same`: nenhum carácter mudou de tamanho, por isso as posições são as do texto original.
  const foldMemo = new Map();
  function foldChar(ch) {
    let f = foldMemo.get(ch);
    if (f === undefined) {
      f = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      if (foldMemo.size < 10000) foldMemo.set(ch, f);
    }
    return f;
  }
  const MAY_FOLD = /[^\0-@[-\x7f]/g;
  const asIs = (ch) => ch <= '@' || (ch >= '[' && ch <= '\x7f');
  function foldInfo(text) {
    let same = true;
    const out = String(text).replace(MAY_FOLD, (ch) => { const f = foldChar(ch); if (f.length !== 1) same = false; return f; });
    return { out, same };
  }
  const fold = (t) => foldInfo(t).out;
  // A posição no texto original da posição `at` do texto dobrado (só para o excerto de um resultado)
  function unfoldIndex(text, at) {
    let n = 0;
    for (let i = 0; i < text.length; i++) {
      n += asIs(text[i]) ? 1 : foldChar(text[i]).length;
      if (n > at) return i;
    }
    return text.length;
  }

  // `space`: só nas notas desse espaço ('' = o principal: os espaços são isolados; obrigatório)
  async function search(q, { space } = {}) {
    needSpace(space);
    const terms = fold(String(q || '').normalize('NFC')).split(/\s+/).filter(Boolean).slice(0, 8);
    if (!terms.length) return [];
    const results = [];
    const live = await spaces();
    for (const d of await allContents()) {
      // (uma nota cifrada não aparece na pesquisa, nem pelo nome)
      if (d.encrypted || !espacos.inSpace(d.path, space, live)) continue;
      const c = contentCache.get(d.path);
      let folded = c.folded;
      if (!folded) {
        folded = foldInfo(d.content);
        // (o texto dobrado de uma nota grande não fica na cache, e a cache não passa de CACHE_MAX)
        if (c.content !== null && d.content.length <= FOLD_KEEP_MAX) {
          c.folded = folded;
          cacheChars += folded.out.length;
          trimCache();
        }
      }
      const body = folded.out;
      const name = fold(d.path);
      if (!terms.every((t) => name.includes(t) || body.includes(t))) continue;
      let score = 0;
      for (const t of terms) {
        if (fold(d.name).includes(t)) score += 20;
        let i = -1; let n = 0;
        while ((i = body.indexOf(t, i + 1)) !== -1 && n < 50) n++;
        score += n;
      }
      const hits = terms.map((t) => body.indexOf(t)).filter((i) => i >= 0);
      let snippet = '';
      if (hits.length) {
        const first = Math.min(...hits);
        const at = folded.same ? first : unfoldIndex(d.content, first);
        const start = Math.max(0, at - 60);
        snippet = (start ? '…' : '') + d.content.slice(start, at + 110).replace(/\s+/g, ' ').trim() + (at + 110 < d.content.length ? '…' : '');
      }
      results.push({ path: d.path, name: d.name, folder: d.folder, updated: d.updated, score, snippet });
    }
    results.sort((a, b) => b.score - a.score || b.updated - a.updated);
    return results.slice(0, 40);
  }

  // (sem "[" lá dentro, como na app: cada tentativa pára no "[" seguinte e o texto é percorrido uma só vez;
  // com "[^\]|\n]+", uma linha com muitos "[[" sem fecho levava um tempo quadrático)
  const WIKI_RE = /\[\[([^[\]|\n]+)(\|[^[\]\n]*)?\]\]/g;
  // [[Nota#Título]]: o documento é o que vem antes do #
  const splitAnchor = (t) => { const i = t.indexOf('#'); return i < 0 ? [t, ''] : [t.slice(0, i), t.slice(i)]; };

  // A ligação [[t]] escrita na nota `d` vai dar à nota `p`? (só dentro do espaço de `d`: public/js/espacos.js)
  function linksTo(ix, live, d, t, p) {
    const r = espacos.resolve(ix, t, { here: d.folder, space: espacos.spaceOf(d.path, live), spaces: live });
    return Boolean(r.doc && r.doc.path === p);
  }
  // As notas e os espaços antes de uma mudança de sítio (para saber a que nota ia dar cada ligação)
  async function linkState() {
    const { docs, folders } = await walk();
    return { docs, spaces: liveSpaces(await getConfig(), folders) };
  }
  // Depois de notas mudarem de sítio (`map`: caminho antigo -> novo): reescreve as ligações que se partiriam
  // (public/js/espacos.js, relink). Só as notas dos espaços onde houve mudanças; as cifradas ficam como estão. Devolve
  // quantas notas mudaram.
  async function relinkMoved(before, map) {
    if (!map.size) return 0;
    const live = await spaces();
    const back = new Map([...map].map(([o, n]) => [n, o]));
    const touched = new Set();
    for (const [o, n] of map) { touched.add(espacos.spaceOf(o, before.spaces)); touched.add(espacos.spaceOf(n, live)); }
    const all = await allContents();
    const notes = [];
    for (const d of all) {
      if (d.encrypted) continue;
      const was = back.get(d.path) || d.path;
      if (touched.has(espacos.spaceOf(was, before.spaces)) || touched.has(espacos.spaceOf(d.path, live))) notes.push({ path: was, content: d.content });
    }
    const out = espacos.relink({ before: before.docs, after: all, spacesBefore: before.spaces, spacesAfter: live, map, notes });
    let count = 0;
    for (const r of out) {
      // (uma nota que foi cifrada entretanto fica como está: o servidor não escreve texto por cima dela)
      try { await write(r.path, r.content); count++; } catch (e) { if (!(e.status === 409 && e.data && e.data.cifrada === true)) throw e; }
    }
    return count; // (as notas que mudaram)
  }

  // As notas do mesmo espaço com uma ligação para `p` (os espaços são isolados)
  async function backlinks(p) {
    const all = await allContents();
    const live = await spaces();
    const space = espacos.spaceOf(p, live);
    const ix = espacos.index(all);
    const out = [];
    for (const d of all) {
      if (d.path === p || d.encrypted || !espacos.inSpace(d.path, space, live)) continue;
      let hit = null;
      for (const m of d.content.matchAll(WIKI_RE)) {
        const t = splitAnchor(m[1])[0].trim();
        if (t && linksTo(ix, live, d, t, p)) { hit = m.index; break; }
      }
      if (hit === null) continue;
      const start = Math.max(0, hit - 50);
      out.push({ path: d.path, name: d.name, folder: d.folder, snippet: (start ? '…' : '') + d.content.slice(start, hit + 80).replace(/\s+/g, ' ').trim() + '…' });
    }
    return out;
  }

  // Notas do mesmo espaço que escrevem o nome desta sem [[ ]] (e que ainda não têm ligação para ela)
  async function mentions(p) {
    const all = await allContents();
    const live = await spaces();
    const space = espacos.spaceOf(p, live);
    const ix = espacos.index(all);
    const name = nameOf(p);
    const out = [];
    for (const d of all) {
      if (d.path === p || d.encrypted || !espacos.inSpace(d.path, space, live)) continue;
      const links = [...d.content.matchAll(WIKI_RE)].some((m) => { const t = splitAnchor(m[1])[0].trim(); return t && linksTo(ix, live, d, t, p); });
      if (links) continue;
      const ranges = mentionRanges(d.content, name);
      if (!ranges.length) continue;
      const [a, b] = ranges[0];
      const start = Math.max(0, a - 50);
      out.push({
        path: d.path, name: d.name, folder: d.folder, updated: d.updated, count: ranges.length,
        snippet: (start ? '…' : '') + d.content.slice(start, b + 60).replace(/\s+/g, ' ').trim() + '…'
      });
      if (out.length >= 50) break;
    }
    return out;
  }

  // Liga as menções de `p` no documento `from` ([[Nome]], ou [[Pasta/Nome]] se o nome se repetir)
  const linkMentionsIn = (p, from, opts) => withLock(from, () => linkMentionsLocked(p, from, opts));
  async function linkMentionsLocked(p, from, { baseUpdated } = {}) {
    const { docs, folders } = await walk();
    if (!docs.some((d) => d.path === p)) throw httpError(404, 'erro.documentoNaoEncontrado');
    const live = liveSpaces(await getConfig(), folders);
    // (só no mesmo espaço: os espaços são isolados)
    if (espacos.spaceOf(p, live) !== espacos.spaceOf(from, live)) throw httpError(400, 'erro.notaDeOutroEspaco');
    const name = nameOf(p);
    // Só o nome quando, escrito nessa nota, vai dar a esta; senão, o caminho dentro do espaço
    const doc = await read(from);
    if (doc.cifrada) throw cipherError(409, 'erro.cifradaSoNaAppCurta', true);
    const r = linkMentions(doc.content, name, espacos.linkText(docs, from, p, live));
    if (!r.count) return { path: from, count: 0, updated: doc.updated };
    const res = await write(from, r.text, { baseUpdated });
    return { path: from, count: r.count, updated: res.updated };
  }

  /**
   * Procurar e substituir em todas as notas. opts: { find, replace, regex, caseSensitive, wholeWord }
   * Sem `apply`: as ocorrências por nota (com pré-visualização). Com `apply`: substitui nas notas `only`,
   * cada uma só se não tiver mudado desde `bases[caminho]`; fica uma versão no histórico de cada uma.
   */
  async function replaceAll(opts, { apply = false, only = null, bases = {}, regexMs = 2000, space } = {}) {
    // `space`: só as notas desse espaço ('' = o principal), tanto a procurar como a substituir (obrigatório)
    needSpace(space);
    substituir.buildMatcher(opts); // valida já (erro 400), antes de ler as notas
    const want = only ? new Set(only) : null;
    const live = await spaces();
    const docs = (await allContents()).filter((d) => !d.encrypted && (!want || want.has(d.path)) && espacos.inSpace(d.path, space, live));
    const texts = docs.map((d) => ({ path: d.path, content: d.content }));
    // Uma expressão regular pode demorar um tempo exponencial: corre num fio à parte, com prazo, para o
    // servidor continuar a responder. Texto simples é sempre rápido e corre aqui.
    const found = opts.regex
      ? await substituir.runInWorker({ opts, docs: texts, apply: Boolean(apply) }, { ms: regexMs })
      : substituir.compute(opts, texts, Boolean(apply));
    const byPath = new Map(docs.map((d) => [d.path, d]));
    const out = [];
    if (!apply) {
      for (const f of found) {
        const d = byPath.get(f.path);
        out.push({ path: d.path, name: d.name, folder: d.folder, updated: d.updated, count: f.count, previews: f.previews });
      }
      return out;
    }
    // Só se escreve depois de todas as substituições estarem calculadas: se o prazo acabar a meio, nada fica alterado
    const conflicts = [];
    for (const r of found) {
      const d = byPath.get(r.path);
      try {
        const w = await write(d.path, r.text, { baseUpdated: typeof bases[d.path] === 'number' ? bases[d.path] : undefined, keepVersion: true });
        out.push({ path: d.path, count: r.count, updated: w.updated });
      } catch (e) {
        if (e.status !== 409) throw e;
        conflicts.push(d.path);
      }
    }
    return { changed: out, conflicts };
  }

  /* ---------- Partilhas públicas ---------- */

  // Uma partilha: { path, created, exp } e, com «Incluir notas embutidas», `embutidas`: a lista fechada das notas
  // aprovadas (os caminhos). Sem o campo, nenhuma nota embutida aparece na página pública (como antes).

  // As notas embutidas que ficam visíveis se a partilha de `p` as incluir (lib/publico.js: as mesmas regras da app), e
  // quantas não podem ir (cifradas, ou que não existem): { notas: [{ path, name }], excluidas }
  async function shareEmbeds(p, { t = I18N.t } = {}) {
    if (!(await exists(docFile(p)))) throw httpError(404, 'erro.documentoNaoEncontrado');
    const { notas, excluidas } = publico.embedCandidates({ root: p, docs: await allContents(), spaces: await spaces(), t });
    return { notas: notas.map((x) => ({ path: x, name: nameOf(x) })), excluidas };
  }
  // A lista a gravar, das notas que quem partilha viu e aprovou (`wanted`): só as que estão agora embutidas e podem ir,
  // nunca outras. null: sem notas embutidas.
  async function approvedEmbeds(p, wanted) {
    if (wanted === undefined || wanted === null || wanted === false) return null;
    if (!Array.isArray(wanted) || wanted.length > 1000 || wanted.some((x) => typeof x !== 'string')) throw httpError(400, 'erro.embutidasInvalidas');
    const want = new Set(wanted);
    return publico.embedCandidates({ root: p, docs: await allContents(), spaces: await spaces() }).notas.filter((x) => want.has(x));
  }
  const withEmbeds = (v, list) => { const n = { ...v }; delete n.embutidas; if (list) n.embutidas = list; return n; };

  const createShare = (p, days, embutidas) => withLock(p, () => createShareLocked(p, days, embutidas));
  async function createShareLocked(p, days, embutidas) {
    if (!(await exists(docFile(p)))) throw httpError(404, 'erro.documentoNaoEncontrado');
    if (await isEncryptedFile(p)) throw cipherError(409, 'erro.cifradaSemPartilha', true);
    const list = await approvedEmbeds(p, embutidas);
    const id = crypto.randomBytes(24).toString('base64url');
    const exp = days > 0 ? Date.now() + days * 86400000 : null;
    const share = withEmbeds({ path: p, created: Date.now(), exp }, list);
    await updateJson(SHARES_FILE, {}, (s) => { s[id] = share; });
    return { id, ...share };
  }
  // Liga ou desliga as notas embutidas de uma partilha, ou junta-lhe as novas: a mesma ligação (o mesmo id)
  async function updateShare(id, embutidas) {
    const all = await readShares();
    const cur = Object.hasOwn(all, id) ? all[id] : null;
    if (!cur || typeof cur.path !== 'string' || (cur.exp && cur.exp <= Date.now())) throw httpError(404, 'erro.partilhaNaoEncontrada');
    return withLock(cur.path, async () => {
      const list = await approvedEmbeds(cur.path, embutidas);
      let out = null;
      await updateJson(SHARES_FILE, {}, (s) => {
        // (revogada, ou a nota mudou de sítio, entretanto: não se grava uma lista feita para outra nota)
        if (!Object.hasOwn(s, id) || !s[id] || s[id].path !== cur.path) return;
        s[id] = withEmbeds(s[id], list);
        out = { id, ...s[id] };
      });
      if (!out) throw httpError(404, 'erro.partilhaNaoEncontrada');
      return out;
    });
  }
  async function sharesOf(p) {
    const s = await readShares();
    const now = Date.now();
    return Object.entries(s).filter(([, v]) => v.path === p && (!v.exp || v.exp > now)).map(([id, v]) => ({ id, ...v }));
  }
  // Todas as ligações públicas ativas (Definições → Partilhas), as mais recentes primeiro
  async function allShares() {
    const s = await readShares();
    const now = Date.now();
    return Object.entries(s).filter(([, v]) => !v.exp || v.exp > now).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.created - a.created);
  }
  async function revokeShare(id) {
    let found = false;
    await updateJson(SHARES_FILE, {}, (s) => { if (Object.hasOwn(s, id)) { delete s[id]; found = true; } });
    if (!found) throw httpError(404, 'erro.partilhaNaoEncontrada');
  }
  async function resolveShare(id) {
    if (!/^[A-Za-z0-9_-]{32}$/.test(String(id))) return null;
    const s = await readShares();
    const v = s[id];
    if (!v || (v.exp && v.exp <= Date.now())) return null;
    // (uma nota cifrada nunca é servida numa página pública, mesmo que tenha ficado uma ligação antiga)
    try { const doc = await read(v.path); return doc.cifrada ? null : { ...doc, exp: v.exp, embutidas: Array.isArray(v.embutidas) ? v.embutidas : [] }; } catch { return null; }
  }
  // O que a página pública de uma partilha recebe (lib/publico.js): o texto da nota e, se a partilha as incluir, as
  // notas embutidas aprovadas (lidas agora, na versão de agora). null se a ligação não existir.
  async function publicView(id, { t = I18N.t } = {}) {
    const doc = await resolveShare(id);
    if (!doc) return null;
    const base = { name: doc.name, updated: doc.updated, exp: doc.exp };
    if (!doc.embutidas.length) return { ...base, content: publico.publicBody(doc.content, t) };
    // (a nota partilhada com o texto que acabou de ser lido; as outras, da cache, que relê as que mudaram)
    const docs = (await allContents()).filter((d) => d.path !== doc.path);
    docs.push({ path: doc.path, name: doc.name, folder: folderOf(doc.path), updated: doc.updated, content: doc.content, encrypted: false });
    const r = publico.publicWithEmbeds({ root: doc.path, docs, spaces: await spaces(), approved: doc.embutidas, t });
    return Object.keys(r.embutidas).length ? { ...base, content: r.content, embutidas: r.embutidas } : { ...base, content: r.content };
  }

  /* ---------- Imagens ---------- */

  function sniffMedia(buf) {
    if (buf.length < 12) return null;
    if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
    if (buf.toString('ascii', 0, 4) === 'GIF8') return 'gif';
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
    if (buf.toString('ascii', 4, 8) === 'ftyp' && /^avi[fs]$/.test(buf.toString('ascii', 8, 12))) return 'avif';
    if (buf.toString('ascii', 0, 5) === '%PDF-') return 'pdf';
    return null;
  }
  async function saveMedia(buf) {
    const ext = sniffMedia(buf);
    if (!ext) throw httpError(415, 'erro.formatoMedia');
    if (ext === 'pdf' && buf.length > PDF_MAX) throw httpError(413, 'erro.pdfGrande');
    if (ext !== 'pdf' && buf.length > MEDIA_MAX) throw httpError(413, 'erro.imagemGrande');
    await fs.mkdir(MEDIA_DIR, { recursive: true });
    const file = crypto.randomBytes(16).toString('hex') + '.' + ext;
    await fs.writeFile(path.join(MEDIA_DIR, file), buf, { flag: 'wx' });
    return { file, url: '/media/' + file };
  }
  function mediaFile(name) {
    const m = /^([a-f0-9]{32})\.(png|jpg|gif|webp|avif|pdf)$/.exec(String(name));
    if (!m) return null;
    return { file: path.join(MEDIA_DIR, name), type: MEDIA_TYPES[m[2]] };
  }

  /* ---------- Configuração (vale em todos os dispositivos) ---------- */

  // modelos: pasta dos modelos; diario: pasta das notas do dia;
  // modeloDiario: '' = automático ("Nota do dia" ou "Diário" na pasta dos modelos), 'nenhum', ou o caminho de um modelo
  // imagens: imagens de outros sites nas notas: 'sempre' carrega, 'pedir' mostra um botão no lugar, 'nunca' não carrega.
  //   Por omissão 'pedir': uma imagem de outro site numa nota (importada, ou escrita por um agente) diria a esse site o
  //   endereço IP e a hora a que o dono abre a nota.
  // espacos: as pastas de topo que são espaços, pela ordem do dono (muda-se com as operações dos espaços, não com
  //   setConfig). espacosInfo: { pasta: { id, cor, icone, diario, modelos, modeloDiario } } de cada um (as pastas do
  //   diário e dos modelos e o modelo da nota do dia, dentro do espaço). principal: { nome, cor, icone } do espaço
  //   principal, que usa as chaves de sempre (modelos, diario, modeloDiario) para as suas pastas.
  // (as pastas por omissão são dados, que ficam nos caminhos das notas: não mudam com a língua)
  // i18n: fixo
  const CONFIG_DEFAULTS = { modelos: 'Modelos', diario: 'Diário', modeloDiario: '', imagens: 'pedir', espacos: [], espacosInfo: {}, principal: {} };
  const plainObj = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
  async function getConfig() {
    const c = await readJson(CONFIG_FILE, {});
    const out = { ...CONFIG_DEFAULTS, ...Object.fromEntries(Object.entries(c).filter(([k]) => k in CONFIG_DEFAULTS)) };
    out.espacos = espacos.clean(out.espacos);
    out.espacosInfo = Object.fromEntries(Object.entries(plainObj(out.espacosInfo)).filter(([, v]) => v && typeof v === 'object').map(([k, v]) => [k, cleanInfo(v)]));
    out.principal = cleanInfo(plainObj(out.principal));
    return out;
  }

  /* ---------- Espaços ---------- */

  // Um espaço de antes (marcado sem informação guardada) tem um id que se calcula do nome da pasta; os novos, e os de
  // antes quando mudam de nome, guardam um id aleatório. O id não muda com o nome: os tokens de API limitados a um
  // espaço guardam o id.
  const defaultSpaceId = (pasta) => 'e' + crypto.createHash('sha256').update('espaco:' + pasta).digest('hex').slice(0, 16);
  const newSpaceId = () => 'e' + crypto.randomBytes(8).toString('hex');
  const SPACE_ID = /^(principal|e[0-9a-f]{16})$/;
  // Só o que é de esperar, já limpo (o resto fica de fora)
  function cleanInfo(v) {
    const out = {};
    if (typeof v.id === 'string' && SPACE_ID.test(v.id)) out.id = v.id;
    if (typeof v.nome === 'string' && cleanName(v.nome)) out.nome = cleanName(v.nome).slice(0, 60);
    if (espacos.COLORS.includes(v.cor)) out.cor = v.cor;
    if (typeof v.icone === 'string' && cleanIcon(v.icone)) out.icone = cleanIcon(v.icone);
    for (const k of ['diario', 'modelos']) if (typeof v[k] === 'string' && cleanPath(v[k])) out[k] = cleanPath(v[k]);
    if (typeof v.modeloDiario === 'string' && (v.modeloDiario === 'nenhum' || cleanPath(v.modeloDiario))) out.modeloDiario = v.modeloDiario === 'nenhum' ? 'nenhum' : cleanPath(v.modeloDiario);
    const cores = cleanColors(v.cores);
    if (Object.keys(cores).length) out.cores = cores;
    return out;
  }

  /* ---------- Cor das pastas ---------- */

  // A cor de uma pasta (uma das cores dos espaços, espacos.COLORS) guarda-se na configuração do espaço dela:
  // espacosInfo[espaço].cores, ou principal.cores no principal, com o caminho dentro do espaço. Sem cor, a pasta não
  // aparece lá. Aqui trabalha-se com os caminhos desde a raiz dos dados: folderColorsOf lê as de todos os espaços e
  // putFolderColors põe cada uma no espaço onde a pasta está agora (uma pasta que muda de espaço leva a cor).
  const MAX_FOLDER_COLORS = 2000;
  function cleanColors(raw) {
    const out = {};
    for (const [k, v] of Object.entries(plainObj(raw)).slice(0, MAX_FOLDER_COLORS)) {
      const p = cleanPath(k);
      if (p && espacos.COLORS.includes(v)) out[p] = v;
    }
    return out;
  }
  function folderColorsOf(c) {
    const out = new Map();
    for (const [k, v] of Object.entries(cleanColors(plainObj(c.principal).cores))) out.set(k, v);
    const spaces = espacos.clean(c.espacos);
    for (const [s, info] of Object.entries(plainObj(c.espacosInfo))) {
      if (!spaces.includes(s)) continue;
      for (const [k, v] of Object.entries(cleanColors(plainObj(info).cores))) out.set(s + '/' + k, v);
    }
    return out;
  }
  function putFolderColors(c, map) {
    const spaces = espacos.clean(c.espacos);
    const per = new Map([['', {}], ...spaces.map((s) => [s, {}])]);
    for (const [p, cor] of map) {
      const s = espacos.spaceOf(p, spaces);
      per.get(s)[espacos.rel(p, s)] = cor;
    }
    const set = (o, cores) => { const n = { ...plainObj(o) }; if (Object.keys(cores).length) n.cores = cores; else delete n.cores; return n; };
    c.principal = set(c.principal, per.get(''));
    const infos = { ...plainObj(c.espacosInfo) };
    for (const s of spaces) {
      if (Object.keys(per.get(s)).length || (infos[s] && plainObj(infos[s]).cores)) infos[s] = set(infos[s], per.get(s));
    }
    c.espacosInfo = infos;
  }
  // Muda as cores dentro da configuração gravada: fn(mapa) mexe no mapa (caminho desde a raiz -> cor)
  const editFolderColors = (fn) => updateJson(CONFIG_FILE, {}, (c) => {
    const map = folderColorsOf(c);
    fn(map);
    putFolderColors(c, map);
  });
  // A pasta `from` (com as subpastas) passou a chamar-se `to`: as cores vão com ela
  const moveFolderColors = (from, to) => editFolderColors((map) => {
    for (const [k, v] of [...map]) {
      if (k !== from && !k.startsWith(from + '/')) continue;
      map.delete(k);
      map.set(to + k.slice(from.length), v);
    }
  });
  // A pasta `p` (com as subpastas) deixou de existir: as cores saem. Devolve-as com o caminho dentro de `p` ('' é a
  // própria pasta, '/Sub' uma subpasta), para irem com ela para o lixo e voltarem se for reposta
  async function dropFolderColors(p) {
    const out = {};
    await editFolderColors((map) => {
      for (const [k, v] of [...map]) if (k === p || k.startsWith(p + '/')) { out[k.slice(p.length)] = v; map.delete(k); }
    });
    return out;
  }
  // As cores de uma pasta reposta do lixo em `p` (as que dropFolderColors devolveu); não tiram a cor a uma pasta que já a tenha
  const restoreFolderColors = (p, cores) => editFolderColors((map) => {
    for (const [r, v] of Object.entries(plainObj(cores))) {
      if ((r !== '' && !r.startsWith('/')) || !espacos.COLORS.includes(v)) continue;
      const q = cleanPath(p + r);
      if (q && !map.has(q)) map.set(q, v);
    }
  });

  // Dar uma cor a uma pasta, ou tirá-la (cor '' ou null)
  const setFolderColor = (p, cor) => withLock(ALL, async () => {
    if (cor && !espacos.COLORS.includes(cor)) throw httpError(400, 'erro.corInvalida');
    if (!(await exists(folderDir(p)))) throw httpError(404, 'erro.pastaNaoEncontrada');
    await editFolderColors((map) => { if (cor) map.set(p, cor); else map.delete(p); });
    return { path: p, cor: cor || '' };
  });
  // O ícone de um espaço: um emoji ou um ou dois caracteres (sem caracteres de controlo nem espaços à volta)
  function cleanIcon(raw) {
    const t = String(raw || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
    const chars = [...t];
    return chars.length && chars.length <= 4 && t.length <= 16 ? t : '';
  }
  // A lista dos espaços com a informação de cada um, o principal primeiro. As pastas são desde a raiz dos dados
  // no principal e dentro do espaço nos outros; modeloDiario é '' (automático), 'nenhum' ou o caminho de um modelo.
  // O principal sem nome escolhido pelo dono chama-se como manda a língua de `t` (espacos.mainName: só se mostra).
  function spaceInfos(config, live, t = I18N.t) {
    const p = config.principal;
    const main = { id: espacos.MAIN_ID, pasta: '', principal: true, nome: p.nome || espacos.mainName(live, t), cor: p.cor || '', icone: p.icone || '', diario: config.diario, modelos: config.modelos, modeloDiario: config.modeloDiario };
    return [main, ...live.map((s) => {
      const i = config.espacosInfo[s] || {};
      return { id: i.id || defaultSpaceId(s), pasta: s, nome: s, cor: i.cor || '', icone: i.icone || '', diario: i.diario || espacos.DEFAULT_DIRS.diario, modelos: i.modelos || espacos.DEFAULT_DIRS.modelos, modeloDiario: i.modeloDiario || '' };
    })];
  }
  // A informação de todos os espaços, com o número de notas e o tamanho de cada um (o gestor de espaços)
  async function spacesSummary({ t = I18N.t } = {}) {
    const { docs, folders } = await walk();
    const config = await getConfig();
    const live = liveSpaces(config, folders);
    const locked = new Set();
    for (const d of docs) if ((await cached(d)).encrypted) locked.add(d.path);
    return spaceInfos(config, live, t).map((i) => {
      const mine = espacos.scope(docs, i.pasta, live);
      return { ...i, notas: mine.length, bytes: mine.reduce((n, d) => n + d.size, 0), cifradas: mine.filter((d) => locked.has(d.path)).length };
    });
  }
  // O espaço com este id (404 se não existir). { info, config, live, docs, folders }
  async function spaceById(id) {
    const { docs, folders } = await walk();
    const config = await getConfig();
    const live = liveSpaces(config, folders);
    const info = spaceInfos(config, live).find((i) => i.id === id);
    if (!info) throw httpError(404, 'erro.espacoNaoExiste');
    return { info, config, live, docs, folders };
  }
  // A pasta do espaço com este id ('' o principal), ou null se não existir (os tokens limitados a um espaço)
  async function spaceFolderOf(id) {
    try { return (await spaceById(id)).info.pasta; } catch { return null; }
  }
  // O nome de um espaço novo (ou o nome novo de um): uma pasta de topo que ainda não existe
  function spaceName(raw) {
    const n = cleanName(raw);
    if (!n) throw httpError(400, 'erro.nomeEspacoVazio');
    if (n.length > 60) throw httpError(400, 'erro.nomeEspacoLongo');
    return n;
  }
  function infoPatch(patch, cur = {}) {
    const out = { ...cur };
    if ('cor' in patch) { if (patch.cor && !espacos.COLORS.includes(patch.cor)) throw httpError(400, 'erro.corInvalida'); out.cor = patch.cor || undefined; }
    if ('icone' in patch) { const ic = cleanIcon(patch.icone); if (patch.icone && !ic) throw httpError(400, 'erro.iconeInvalido'); out.icone = ic || undefined; }
    return out;
  }

  // Criar um espaço: uma pasta de topo nova (opcional: uma nota de boas-vindas lá dentro)
  const createSpace = (opts) => withLock(ALL, () => createSpaceLocked(opts));
  // `t`: o tradutor de quem cria (a nota de boas-vindas fica na língua dele)
  async function createSpaceLocked({ nome, cor, icone, boasVindas = false, t = I18N.t } = {}) {
    const name = spaceName(nome);
    const config = await getConfig();
    if (config.espacos.length >= espacos.MAX) throw httpError(400, 'erro.maxEspacos', { max: espacos.MAX });
    if (espacos.fold(name) === espacos.fold(spaceInfos(config, [], t)[0].nome)) throw httpError(409, 'erro.nomeDoPrincipal', { nome: name });
    checkMainDirs(name, config);
    const d = await real(folderDir(name));
    if ((await walk()).folders.some((f) => !f.includes('/') && f.toLowerCase() === name.toLowerCase())) throw httpError(409, 'erro.pastaJaNoPrincipal', { nome: name });
    if (await exists(d)) throw httpError(409, 'erro.pastaJaNoPrincipal', { nome: name });
    const info = { ...infoPatch({ cor, icone }), id: newSpaceId() };
    await fs.mkdir(d, { recursive: true });
    await updateJson(CONFIG_FILE, {}, (c) => {
      c.espacos = espacos.clean([...espacos.clean(c.espacos), name]);
      c.espacosInfo = { ...plainObj(c.espacosInfo), [name]: info };
    });
    if (boasVindas) {
      await createLocked(name + '/' + t('servidor.espacoBoasVindas.nome'), t('servidor.espacoBoasVindas.texto', { nome: name }));
    }
    return { id: info.id, pasta: name };
  }

  // Usar uma pasta de topo do espaço principal como espaço (as notas ficam onde estão)
  const setSpace = (p, on, { t = I18N.t } = {}) => (on ? withLock(ALL, () => markSpaceLocked(p, t)) : unmarkSpace(p));
  async function markSpaceLocked(p, t = I18N.t) {
    if (p.includes('/')) throw httpError(400, 'erro.soPastaDeTopo');
    const { folders } = await walk();
    if (!folders.includes(p)) throw httpError(404, 'erro.pastaNaoEncontrada');
    const config = await getConfig();
    if (!config.espacos.includes(p)) {
      if (config.espacos.length >= espacos.MAX) throw httpError(400, 'erro.maxEspacos', { max: espacos.MAX });
      if (config.espacos.some((s) => s.toLowerCase() === p.toLowerCase())) throw httpError(409, 'erro.espacoOutrasMaiusculas', { nome: p });
      if (espacos.fold(p) === espacos.fold(spaceInfos(config, [], t)[0].nome)) throw httpError(409, 'erro.nomeDoPrincipalMudar', { nome: p });
      checkMainDirs(p, config);
      await updateJson(CONFIG_FILE, {}, (c) => {
        c.espacos = espacos.clean([...espacos.clean(c.espacos), p]);
        const infos = plainObj(c.espacosInfo);
        c.espacosInfo = { ...infos, [p]: { ...plainObj(infos[p]), id: newSpaceId() } };
      });
    }
    return { path: p, espaco: true, espacos: await spaces() };
  }
  // Deixar de usar como espaço: é unir o espaço ao principal, com as notas na pasta onde já estão
  async function unmarkSpace(p) {
    const config = await getConfig();
    if (!config.espacos.includes(p)) return { path: p, espaco: false, espacos: await spaces() };
    const { info } = await spaceByFolder(p);
    // (o plano é o que o próprio servidor calcula: aqui não há uma app a mostrá-lo; com o mesmo bloqueio, não muda)
    await withLock(ALL, async () => {
      const plan = await mergeSpacesLocked({ de: info.id, para: espacos.MAIN_ID, modo: 'pasta' });
      await mergeSpacesLocked({ de: info.id, para: espacos.MAIN_ID, modo: 'pasta', aplicar: true, mapa: plan.movimentos });
    });
    return { path: p, espaco: false, espacos: await spaces() };
  }
  async function spaceByFolder(p) {
    const { docs, folders } = await walk();
    const config = await getConfig();
    const live = liveSpaces(config, folders);
    const info = spaceInfos(config, live).find((i) => i.pasta === p);
    if (!info) throw httpError(404, 'erro.espacoNaoExiste');
    return { info, config, live, docs, folders };
  }

  // Editar um espaço: o nome (num espaço que não é o principal, muda o nome da pasta, com as notas cifradas cifradas
  // de novo para os caminhos novos: ver cipherMoves), a cor ou o ícone, e as pastas do diário e dos modelos
  const updateSpace = (id, patch, opts) => withLock(ALL, () => updateSpaceLocked(id, patch, opts));
  async function updateSpaceLocked(id, patch = {}, { cifradas, t = I18N.t } = {}) {
    const { info } = await spaceById(id);
    const dirs = {};
    for (const k of ['diario', 'modelos']) {
      if (!(k in patch)) continue;
      const p = cleanPath(patch[k]);
      if (!p) throw httpError(400, k === 'modelos' ? 'erro.indicaPastaModelos' : 'erro.indicaPastaDiario');
      dirs[k] = p;
    }
    if ('modeloDiario' in patch) {
      const v = String(patch.modeloDiario ?? '');
      dirs.modeloDiario = v === '' || v === 'nenhum' ? v : cleanPath(v);
      if (dirs.modeloDiario === null) throw httpError(400, 'erro.modeloInvalido');
    }
    const next = { diario: info.diario, modelos: info.modelos, ...dirs };
    if (next.modelos.toLowerCase() === next.diario.toLowerCase()) throw httpError(400, 'erro.modelosDiarioIguais');
    if (info.principal) {
      const nome = 'nome' in patch ? spaceName(patch.nome) : undefined;
      const live = await spaces();
      if (nome && live.some((x) => espacos.fold(x) === espacos.fold(nome))) throw httpError(409, 'erro.espacoJaExiste', { nome });
      // (as pastas do diário e dos modelos do principal não podem ficar dentro de outro espaço)
      for (const k of ['diario', 'modelos']) if (dirs[k] && live.some((x) => x.toLowerCase() === dirs[k].split('/')[0].toLowerCase())) throw httpError(400, k === 'diario' ? 'erro.diarioDentroDeEspaco' : 'erro.modelosDentroDeEspaco');
      if (Object.keys(dirs).length) await setConfig(dirs);
      await updateJson(CONFIG_FILE, {}, (c) => {
        const cur = plainObj(c.principal);
        c.principal = { ...infoPatch(patch, cur), ...(nome ? { nome } : {}) };
      });
      return { id, pasta: '' };
    }
    let pasta = info.pasta;
    let links = 0;
    if ('nome' in patch) {
      const nome = spaceName(patch.nome);
      if (nome.includes('/')) throw httpError(400, 'erro.nomeEspacoBarra');
      if (nome !== pasta) {
        const r = await renameFolderLocked(pasta, nome, { cifradas, t });
        pasta = nome;
        links = r.links;
      }
    }
    await updateJson(CONFIG_FILE, {}, (c) => {
      const infos = plainObj(c.espacosInfo);
      const cur = { ...plainObj(infos[pasta]), id };
      const out = { ...infoPatch(patch, cur), ...dirs };
      // ('' é o automático: não fica guardado)
      if (out.modeloDiario === '') delete out.modeloDiario;
      c.espacosInfo = { ...infos, [pasta]: out };
    });
    return { id, pasta, links };
  }

  // Eliminar um espaço: a pasta vai para o lixo, como uma pasta (e volta a ser um espaço se for restaurada)
  const deleteSpace = (id) => withLock(ALL, async () => {
    const { info } = await spaceById(id);
    if (info.principal) throw httpError(400, 'erro.principalNaoElimina');
    return { ...(await removeFolderLocked(info.pasta, { all: true })), pasta: info.pasta };
  });

  // A ordem dos espaços (o principal fica sempre em primeiro): `order` são as pastas pela ordem nova
  const reorderSpaces = (order) => withLock(ALL, async () => {
    if (!Array.isArray(order)) throw httpError(400, 'erro.ordemInvalida');
    await updateJson(CONFIG_FILE, {}, (c) => {
      const cur = espacos.clean(c.espacos);
      const want = order.filter((x) => typeof x === 'string' && cur.includes(x));
      c.espacos = espacos.clean([...want, ...cur.filter((x) => !want.includes(x))]);
    });
    return { espacos: await spaces() };
  });

  /**
   * Unir o espaço `de` ao espaço `para` (ids; 'principal' é o principal). modo 'pasta': as notas vão para uma pasta
   * com o nome do espaço; 'raiz': para a raiz, com nomes novos nas colisões (public/js/espacos.js, mergePlan). As
   * etiquetas e as propriedades vão com as notas (estão no texto); as ligações [[…]] que se partiriam passam a
   * apontar para o sítio novo; o histórico, os favoritos e as partilhas acompanham.
   * Sem `aplicar`: só a pré-visualização ({ notas, colisoes, ligacoes, notasLigacoes, cifradas, movimentos }).
   * Com `aplicar`: `mapa` ([[de, para], …], o plano que a app calculou e mostrou) tem de ser o mesmo que o servidor
   * calcula agora (senão 409: alguma coisa mudou entretanto); as notas cifradas mudam de sítio com os ficheiros
   * cifrados de novo pela app (`cifradas`, como ao mover uma pasta). É tudo ou nada.
   */
  const mergeSpaces = (opts) => withLock(ALL, () => mergeSpacesLocked(opts));
  // `t`: o tradutor de quem pede (a mensagem de bloqueio da pré-visualização vai em texto)
  async function mergeSpacesLocked({ de, para, modo = 'pasta', aplicar = false, mapa, cifradas, t = I18N.t } = {}) {
    if (!['pasta', 'raiz'].includes(modo)) throw httpError(400, 'erro.modoInvalido');
    const { info: from, live, docs, folders } = await spaceById(de);
    const { info: to } = await spaceById(para);
    if (from.principal) throw httpError(400, 'erro.principalNaoUne');
    if (from.id === to.id) throw httpError(400, 'erro.escolheOutroEspaco');
    const plan = espacos.mergePlan({ docs, folders, spaces: live, from: from.pasta, to: to.pasta, mode: modo });
    // O limite de pastas (espacos.fits): as notas que ficariam fundas demais, e as que já estão (a app não as mostra, e
    // não iam no plano). Na pré-visualização, a lista e a mensagem; ao aplicar, 400 antes de mexer em qualquer ficheiro.
    const dest = new Map(plan.moves.map((m) => [m.from, m.to]));
    const fundas = [
      ...plan.tooDeep.map((p) => ({ de: p, para: dest.get(p) })),
      ...(await docsIn(folderDir(from.pasta))).map((d) => from.pasta + '/' + d.rel).filter((p) => !espacos.fits(p)).map((p) => ({ de: p, para: null }))
    ];
    const bloqueio = fundas.length ? mergeDeepMessage(fundas, modo, t) : null;
    if (bloqueio && aplicar) throw httpError(400, (tr) => mergeDeepMessage(fundas, modo, tr));
    const map = new Map(plan.moves.filter((m) => m.from !== m.to).map((m) => [m.from, m.to]));
    const spacesAfter = live.filter((s) => s !== from.pasta);
    const after = docs.map((d) => { const p = map.get(d.path) || d.path; return { ...d, path: p, name: nameOf(p), folder: folderOf(p) }; });
    const all = await allContents();
    const touched = all.filter((d) => [from.pasta, to.pasta].includes(espacos.spaceOf(d.path, live)) && !d.encrypted);
    const relinked = espacos.relink({ before: docs, after, spacesBefore: live, spacesAfter, map: new Map(plan.moves.map((m) => [m.from, m.to])), notes: touched });
    const locked = all.filter((d) => d.encrypted && espacos.spaceOf(d.path, live) === from.pasta).length;
    if (!aplicar) {
      return {
        de: from.nome, para: to.nome, modo, notas: plan.moves.length, cifradas: locked,
        colisoes: plan.collisions.map((c) => ({ de: c.from, para: c.to })),
        ligacoes: relinked.reduce((n, r) => n + r.count, 0), notasLigacoes: relinked.map((r) => r.path),
        movimentos: plan.moves.map((m) => [m.from, m.to]), pasta: plan.folder ? plan.folder.to : null,
        fundas: fundas.slice(0, 200), bloqueio
      };
    }
    const want = JSON.stringify(plan.moves.map((m) => [m.from, m.to]));
    if (!Array.isArray(mapa) || JSON.stringify(mapa) !== want) throw httpError(409, 'erro.uniaoMudou');
    // As notas mudam de sítio pela ordem em que os destinos ficam livres: um destino que ainda é a origem de outro
    // movimento só se ocupa depois de esse sair ("T/T/X" → "T/X" espera por "T/X" → "X")
    const pending = [...map];
    const ordered = [];
    while (pending.length) {
      const sources = new Set(pending.map(([o]) => o.toLowerCase()));
      const i = pending.findIndex(([, n]) => !sources.has(n.toLowerCase()));
      ordered.push(...pending.splice(i < 0 ? 0 : i, 1));
    }
    let list = [];
    let writes;
    let b = null;
    if (plan.folder) {
      b = await real(folderDir(plan.folder.to));
      if (await exists(b)) throw httpError(409, 'erro.pastaComEsseNomeNada');
      const moves = (await docsIn(folderDir(plan.folder.from))).map((d) => ({ file: d.file, from: plan.folder.from + '/' + d.rel, to: plan.folder.to + '/' + d.rel }));
      writes = await cipherMoves(moves, cifradas, CIPHER_MERGE);
    } else {
      list = ordered.map(([o, n]) => ({ file: docFile(o), from: o, to: n }));
      for (const m of list) await real(docFile(m.to));
      writes = await cipherMoves(list, cifradas, CIPHER_MERGE);
    }
    // O diário da união (ver finishMerge): o que fica feito depois de as notas mudarem de sítio, já calculado. Se o
    // processo morrer depois de as mover, recover() acaba a união ao arrancar; se morrer antes, desfaz-se o movimento e
    // o diário sai.
    const meta = await readJson(META_FILE, { favoritos: [] });
    const shares = await readJson(SHARES_FILE, {});
    // Para onde vai cada pasta com cor do espaço que sai: com a pasta do espaço (modo pasta), ou para a raiz do destino
    // (modo raiz, com a mesma regra das notas para uma pasta com o nome de outro espaço); a raiz do espaço não é uma pasta
    const folderTo = (f) => {
      if (plan.folder) return plan.folder.to + f.slice(from.pasta.length);
      if (modo !== 'raiz') return f;
      let r = espacos.rel(f, from.pasta);
      if (r === f) return null;
      const top = r.includes('/') ? r.slice(0, r.indexOf('/')) : r;
      if (!to.pasta && live.some((s) => s !== from.pasta && s.toLowerCase() === top.toLowerCase())) r = `${top} (de ${from.pasta})` + r.slice(top.length);
      return espacos.abs(r, to.pasta);
    };
    const coresAntes = folderColorsOf(await readJson(CONFIG_FILE, {}));
    const job = {
      de: from.pasta,
      pasta: plan.folder,
      mover: plan.folder ? [] : ordered,
      historico: [],
      favoritos: Array.isArray(meta.favoritos) ? meta.favoritos.map((x) => map.get(x) || x) : [],
      partilhas: Object.fromEntries(Object.entries(plainObj(shares)).filter(([, v]) => v && map.has(v.path)).map(([id, v]) => [id, map.get(v.path)])),
      embutidas: Object.fromEntries(Object.entries(plainObj(shares)).filter(([, v]) => v && Array.isArray(v.embutidas) && v.embutidas.some((x) => map.has(x))).map(([id, v]) => [id, v.embutidas.map((x) => map.get(x) || x)])),
      ligacoes: relinked.map((r) => ({ path: r.path, content: r.content, count: r.count })),
      cores: [...coresAntes.keys()].filter((k) => k.startsWith(from.pasta + '/')).map((k) => [k, folderTo(k)]).filter(([o, n]) => o !== n)
    };
    for (const [o, n] of ordered) job.historico.push([o, n, await listVersionIds(o)]);
    const journal = await real(path.join(DATA_DIR, '.espaco-uniao-' + crypto.randomBytes(8).toString('hex') + '.json'));
    await fs.writeFile(journal, JSON.stringify(job), { encoding: 'utf8', flag: 'wx' });
    // 1. as notas mudam de sítio (as cifradas, com os ficheiros cifrados de novo para os caminhos novos): tudo ou nada
    try {
      if (plan.folder) await moveWithCiphers(folderDir(plan.folder.from), b, writes);
      else if (list.length) await moveAll(list.map((m) => ({ src: m.file, dst: docFile(m.to) })), writes);
    } catch (e) {
      await fs.rm(journal, { force: true }).catch(() => {});
      throw e;
    }
    if (faults.mergeMoved) await faults.mergeMoved();
    // 2. o histórico, os favoritos, as partilhas, o espaço que deixa de existir e as ligações
    const links = await finishMerge(job);
    await fs.rm(journal, { force: true });
    return { de: from.nome, para: to.nome, modo, notas: plan.moves.length, colisoes: plan.collisions.length, ligacoes: links, pasta: plan.folder ? plan.folder.to : (to.pasta || null) };
  }
  // A mensagem de uma união que deixaria notas fundas demais (ou com notas que já estão)
  function mergeDeepMessage(fundas, modo, t = I18N.t) {
    const already = fundas.filter((f) => !f.para).map((f) => f.de);
    const would = fundas.filter((f) => f.para).map((f) => f.para);
    const regra = t('erro.uniao.regra', { max: espacos.MAX_FOLDERS });
    const show = (l) => {
      const itens = l.slice(0, 3).map((p) => t('erro.citar', { x: p })).join(', ');
      return l.length > 3 ? t('erro.uniao.lista', { itens, n: l.length - 3 }) : itens;
    };
    const parts = [];
    if (would.length) parts.push(t('erro.uniao.ficariam', { n: would.length, regra, lista: show(would) }));
    if (already.length) parts.push(t('erro.uniao.jaEstao', { n: already.length, lista: show(already) }));
    const dica = t(would.length && modo === 'pasta' ? 'erro.uniao.dicaRaiz' : 'erro.uniao.dica');
    return t('erro.uniao.naoPossivel', { partes: parts.join(' '), dica });
  }
  // O que vem depois de as notas de uma união mudarem de sítio (`job`, o diário da união). Cada passo pode correr outra
  // vez sem mudar o resultado (recover() refá-los, se o processo morreu a meio): os favoritos e as partilhas ficam com o
  // que foi calculado antes de mover; cada versão do histórico só muda se ainda estiver no sítio antigo e não no novo;
  // tirar o espaço da configuração e reescrever as ligações (com o texto já calculado) dá sempre o mesmo.
  // Devolve quantas ligações foram reescritas.
  async function finishMerge(job) {
    for (const [o, n, ids] of job.historico) {
      for (const id of ids) {
        const a = path.join(historyDir(o), id + '.md');
        const b = path.join(historyDir(n), id + '.md');
        if (!(await exists(a)) || (await exists(b))) continue;
        await fs.mkdir(path.dirname(b), { recursive: true });
        await fs.rename(a, b);
      }
      for (let d = historyDir(o); inside(HISTORY_DIR, d); d = path.dirname(d)) {
        try { await fs.rmdir(d); } catch { break; }
      }
    }
    await updateJson(META_FILE, { favoritos: [] }, (m) => { m.favoritos = job.favoritos; });
    await updateJson(SHARES_FILE, {}, (s) => {
      for (const [id, p] of Object.entries(job.partilhas)) if (Object.hasOwn(s, id) && s[id] && typeof s[id] === 'object') s[id].path = p;
      for (const [id, l] of Object.entries(job.embutidas || {})) if (Object.hasOwn(s, id) && s[id] && typeof s[id] === 'object' && Array.isArray(s[id].embutidas)) s[id].embutidas = l;
    });
    // (as cores das pastas do espaço que sai vão para onde as pastas foram, se lá houver uma pasta sem cor; no modo
    // pasta para o principal, as pastas não mudam de sítio e ficam com a cor)
    const coresPara = [];
    for (const [o, n] of Array.isArray(job.cores) ? job.cores : []) coresPara.push([o, n && (await exists(folderDir(n))) ? n : null]);
    await updateJson(CONFIG_FILE, {}, (c) => {
      const cores = folderColorsOf(c);
      for (const [o, n] of coresPara) {
        const v = cores.get(o);
        if (!v) continue;
        cores.delete(o);
        if (n && !cores.has(n)) cores.set(n, v);
      }
      c.espacos = espacos.clean(c.espacos).filter((x) => x !== job.de);
      const infos = { ...plainObj(c.espacosInfo) };
      delete infos[job.de];
      c.espacosInfo = infos;
      putFolderColors(c, cores);
    });
    // (as pastas que ficaram vazias saem; o que não for uma nota fica onde estava)
    if (job.mover.length) await removeEmptyDirs(folderDir(job.de));
    let links = 0;
    for (const r of job.ligacoes) {
      try {
        const cur = await fs.readFile(docFile(r.path), 'utf8').catch(() => null);
        if (cur === null) continue;
        if (cur !== r.content) await write(r.path, r.content);
        links += r.count;
      } catch (e) { if (!(e.status === 409 && e.data && e.data.cifrada === true)) throw e; }
    }
    return links;
  }
  // Apaga as pastas vazias (de baixo para cima), a começar em `dir`
  async function removeEmptyDirs(dir) {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.')) await removeEmptyDirs(path.join(dir, e.name));
    await fs.rmdir(dir).catch(() => {});
  }
  async function setConfig(patch) {
    const clean = {};
    for (const k of ['modelos', 'diario']) {
      if (!(k in patch)) continue;
      const p = cleanPath(patch[k]);
      if (!p) throw httpError(400, k === 'modelos' ? 'erro.indicaPastaModelos' : 'erro.indicaPastaDiario');
      clean[k] = p;
    }
    if ('modeloDiario' in patch) {
      const v = String(patch.modeloDiario ?? '');
      if (v === '' || v === 'nenhum') clean.modeloDiario = v;
      else {
        const p = cleanPath(v);
        if (!p) throw httpError(400, 'erro.modeloInvalido');
        clean.modeloDiario = p;
      }
    }
    if ('imagens' in patch) {
      if (!['sempre', 'pedir', 'nunca'].includes(patch.imagens)) throw httpError(400, 'erro.opcaoImagens');
      clean.imagens = patch.imagens;
    }
    await updateJson(CONFIG_FILE, {}, (c) => {
      const next = { ...CONFIG_DEFAULTS, ...c, ...clean };
      if (next.modelos.toLowerCase() === next.diario.toLowerCase()) throw httpError(400, 'erro.modelosDiarioIguais');
      Object.assign(c, clean);
    });
    return getConfig();
  }

  /* ---------- Espaço usado ---------- */

  // { files, bytes } de uma pasta (com subpastas); `pick(nome)` escolhe os ficheiros que contam
  async function dirStats(dir, { pick = () => true, skipHidden = false } = {}) {
    const out = { files: 0, bytes: 0, folders: 0 };
    async function walk(d) {
      let entries;
      try { entries = await fs.readdir(d, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (skipHidden && e.name.startsWith('.')) continue;
        const full = path.join(d, e.name);
        if (e.isDirectory()) { out.folders++; await walk(full); }
        else if (e.isFile() && pick(e.name)) {
          out.files++;
          try { out.bytes += (await fs.stat(full)).size; } catch { /* apagado entretanto */ }
        }
      }
    }
    await walk(dir);
    return out;
  }

  async function stats() {
    const docs = await dirStats(DATA_DIR, { pick: (n) => n.endsWith('.md'), skipHidden: true });
    const pdfs = await dirStats(MEDIA_DIR, { pick: (n) => n.endsWith('.pdf') });
    const images = await dirStats(MEDIA_DIR, { pick: (n) => Boolean(mediaFile(n)) && !n.endsWith('.pdf') });
    const history = await dirStats(HISTORY_DIR);
    const trash = await dirStats(TRASH_DIR);
    return {
      docs: { count: docs.files, bytes: docs.bytes, folders: docs.folders },
      images: { count: images.files, bytes: images.bytes },
      pdfs: { count: pdfs.files, bytes: pdfs.bytes },
      history: { count: history.files, bytes: history.bytes },
      trash: { bytes: trash.bytes }
    };
  }

  /* ---------- Limpeza de imagens não usadas ---------- */

  // Uma imagem é mantida se for referida num documento, numa versão do histórico ou num item do lixo
  // (restaurar qualquer um deles não pode deixar imagens partidas). Imagens recentes ficam sempre (podem
  // ter sido carregadas para um documento que ainda não foi gravado).
  async function mediaCleanup({ graceMs = 24 * 3600 * 1000, dryRun = false } = {}) {
    let files = [];
    try { files = (await fs.readdir(MEDIA_DIR)).filter((f) => mediaFile(f)); } catch { return { removed: 0, kept: 0, bytes: 0 }; }
    if (!files.length) return { removed: 0, kept: 0, bytes: 0 };
    const used = new Set();
    const scan = (text) => { for (const m of text.matchAll(/\/media\/([a-f0-9]{32}\.(?:png|jpg|gif|webp|avif|pdf))/g)) used.add(m[1]); };
    async function scanDir(dir) {
      let entries;
      try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (full !== MEDIA_DIR) await scanDir(full); }
        else if (e.name.endsWith('.md')) scan(await fs.readFile(full, 'utf8').catch(() => ''));
      }
    }
    await scanDir(DATA_DIR); // documentos, .historico e .lixo
    const now = Date.now();
    let removed = 0; let bytes = 0;
    for (const f of files) {
      if (used.has(f)) continue;
      const full = path.join(MEDIA_DIR, f);
      const st = await fs.stat(full).catch(() => null);
      if (!st || now - st.mtimeMs < graceMs) continue;
      if (!dryRun) await fs.rm(full, { force: true });
      removed++; bytes += st.size;
    }
    return { removed, kept: files.length - removed, bytes };
  }

  /* ---------- Backup ---------- */

  // O backup .zip leva o conteúdo e as preferências, com os nomes de dentro da pasta de dados (lib/restauro.js repõe-no):
  //   <pastas>/                    as pastas (também as vazias, e os espaços sem notas)
  //   <pastas>/<nota>.md           as notas de todos os espaços (as cifradas tal como estão no disco: cifradas)
  //   media/<id>.<ext>             as imagens e os PDF (.media)
  //   .historico/…, .lixo/…        o histórico e o lixo (com o índice e o histórico dos itens apagados)
  //   .markton-config.json         a configuração sincronizada (espaços, pastas do diário e dos modelos, imagens, cores)
  //   .markton-meta.json           os favoritos
  //   .markton-partilhas.json      as partilhas públicas
  //   .markton-backup.json         o manifesto (no fim): formato, versão do Markton, data e a data exata de cada nota
  // Nunca leva as credenciais nem o que só vale nesta instância (.markton-secret, -password, -seguranca: 2FA e passkeys,
  // -sessoes, -dispositivos, -tokens), nem temporários e diários: é uma lista branca, como a do backup git.
  const BACKUP_JSON = [CONFIG_FILE, META_FILE, SHARES_FILE];
  // Os ficheiros comuns de uma pasta interna (sem ligações simbólicas nem temporários) e as subpastas, com o caminho
  // relativo a ela
  async function treeOf(dir, prefix = '', out = { files: [], dirs: [] }) {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const rel = prefix ? prefix + '/' + e.name : e.name;
      if (e.isDirectory()) { out.dirs.push(rel); await treeOf(path.join(dir, e.name), rel, out); }
      else if (e.isFile() && !e.name.endsWith('.tmp')) out.files.push(rel);
    }
    return out;
  }

  // As entradas do backup .zip, uma de cada vez (cada ficheiro só é lido quando chega a sua vez). `app`: a versão
  async function* backupEntries({ app = '' } = {}) {
    const datas = {};
    const { folders } = await walk();
    for (const f of folders.sort()) yield { name: f + '/', data: Buffer.alloc(0), stored: true };
    let notas = 0;
    for (const d of await allContents()) {
      const data = d.encrypted ? await fs.readFile(docFile(d.path)).catch(() => Buffer.alloc(0)) : Buffer.from(d.content, 'utf8');
      datas[d.path + '.md'] = d.updated;
      notas++;
      yield { name: d.path + '.md', data, mtime: new Date(d.updated) };
    }
    let media = [];
    try { media = await fs.readdir(MEDIA_DIR); } catch { /* sem imagens */ }
    for (const f of media.sort()) {
      if (!mediaFile(f)) continue;
      const full = path.join(MEDIA_DIR, f);
      const st = await fs.lstat(full).catch(() => null);
      if (!st || !st.isFile()) continue; // (nem ligações simbólicas)
      yield { name: 'media/' + f, data: await fs.readFile(full), mtime: st.mtime, stored: true };
    }
    for (const [dir, prefix, withDirs] of [[HISTORY_DIR, '.historico/', false], [TRASH_DIR, '.lixo/', true]]) {
      const tree = await treeOf(dir);
      // (no lixo, as pastas também: uma pasta vazia apagada continua a aparecer no lixo)
      if (withDirs) for (const d of tree.dirs) yield { name: prefix + d + '/', data: Buffer.alloc(0), stored: true };
      for (const rel of tree.files) {
        const full = path.join(dir, ...rel.split('/'));
        const st = await fs.lstat(full).catch(() => null);
        if (!st || !st.isFile()) continue;
        yield { name: prefix + rel, data: await fs.readFile(full), mtime: st.mtime };
      }
    }
    for (const file of BACKUP_JSON) {
      const st = await fs.lstat(file).catch(() => null);
      if (!st || !st.isFile()) continue;
      yield { name: path.basename(file), data: await fs.readFile(file), mtime: st.mtime };
    }
    const config = await getConfig();
    const manifest = { formato: 'markton-backup', versao: 2, app, criado: new Date().toISOString(), notas, espacos: liveSpaces(config, folders), pastas: folders, datas };
    yield { name: '.markton-backup.json', data: Buffer.from(JSON.stringify(manifest), 'utf8') };
  }
  // O manifesto do backup git (o mesmo do .zip): o git não guarda as datas dos ficheiros nem as pastas vazias
  async function backupManifest({ app = '' } = {}) {
    const { docs, folders } = await walk();
    const datas = Object.fromEntries(docs.map((d) => [d.path + '.md', d.updated]));
    return { formato: 'markton-backup', versao: 2, app, criado: new Date().toISOString(), notas: docs.length, espacos: liveSpaces(await getConfig(), folders), pastas: [...folders].sort(), datas };
  }

  // Esquece o que está em memória sobre as notas (depois de repor um backup, os ficheiros mudaram todos por fora)
  function resetCache() {
    contentCache.clear();
    cacheChars = 0;
  }

  return {
    cleanName, cleanPath, folderOf, list, read, create, write, remove, restore, rename,
    trashList, trashDelete, trashPurge, mediaCleanup, historyCleanup,
    createFolder, renameFolder, removeFolder, setFolderColor, setFavorite, versions, version, search, allTasks, backlinks, mentions, linkMentionsIn, replaceAll,
    createShare, updateShare, shareEmbeds, sharesOf, allShares, revokeShare, resolveShare, publicView, getConfig, setConfig, setSpace, spaces, saveMedia, mediaFile, backupEntries, backupManifest,
    spacesSummary, spaceFolderOf, createSpace, updateSpace, deleteSpace, reorderSpaces, mergeSpaces,
    withLock, lockAll: (fn) => withLock(ALL, fn), resetCache, sniffMedia, httpError, MEDIA_MAX, PDF_MAX, stats, recover, cacheSize: () => cacheChars
  };
}

module.exports = { createStore };
