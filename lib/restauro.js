'use strict';
// Repor um backup .zip feito pelo Markton (Definições › Dados e backup › «Repor backup»).
//
// Em dois passos. `prepare` recebe o .zip, lê-o e valida tudo (nomes, tipos, JSON, espaços, limites) e descomprime-o
// para uma pasta temporária dentro da pasta de dados (.restauro-tmp-<id>/dados, com os nomes de lá dentro); devolve o
// resumo que a app mostra antes de repor. Nada do que existe muda neste passo. `apply` repõe, num de dois modos:
//   'substituir' fica exatamente com o estado do backup. O que havia (as notas e as pastas, .media, .historico, .lixo,
//                a configuração, os favoritos e as partilhas) vai inteiro para .restauro-<data>, na pasta de dados.
//   'juntar'     acrescenta o que não existe e não substitui nada (uma nota que já existe com outro texto entra com
//                outro nome, «Nome (2)», como no importar pasta). É o único modo dos .zip antigos, que só têm notas.
// As credenciais (password, 2FA, passkeys, sessões, dispositivos, tokens, a chave do servidor) nunca vêm no backup e
// nunca são tocadas: quem repõe continua com a sessão aberta.
//
// A troca é atómica: o plano (uma lista de rename, todos no mesmo disco) fica escrito em .restauro-diario.json antes
// de mexer em qualquer coisa. Se um passo falhar, os passos feitos são desfeitos pela ordem inversa; se o processo
// morrer a meio, o arranque seguinte (recover) desfaz o que o diário diz. Ou fica tudo reposto, ou fica tudo como estava.
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const unzip = require('./unzip');
const espacos = require('../public/js/espacos.js');
const cifra = require('../public/js/cifra.js');
const { httpError } = require('./erro');

const FORMATO = 'markton-backup';
const VERSAO = 2;
const MANIFESTO = '.markton-backup.json';
const CONFIG = '.markton-config.json';
const META = '.markton-meta.json';
const PARTILHAS = '.markton-partilhas.json';
const JSONS = [CONFIG, META, PARTILHAS];
// O conteúdo da pasta de dados (além das notas e pastas, que não começam por "."): o que «Substituir tudo» troca
const CONTEUDO = ['.media', '.historico', '.lixo', ...JSONS];
const DIARIO = '.restauro-diario.json';
const TEMP = /^\.restauro-tmp-([0-9a-f]{16})$/;
const MB = 1024 * 1024;
const LIMITES = {
  maxFiles: 100000, // entradas no .zip
  maxBytes: 2048 * MB, // total descomprimido (contado ao descomprimir, nunca o que o .zip declara)
  maxUpload: 2048 * MB, // o .zip enviado
  maxJson: 32 * MB // cada JSON interno
};
const EXPIRA = 60 * 60 * 1000; // um .zip preparado e não reposto vai-se ao fim de uma hora

const isObj = (o) => Boolean(o) && typeof o === 'object' && !Array.isArray(o);
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const mb = (n) => Math.round(n / MB);

function createRestore({ dataDir, store, limits = {}, faults = {} }) {
  const L = { ...LIMITES, ...limits };
  const abs = (rel) => path.join(dataDir, ...rel.split('/'));
  const relOf = (full) => path.relative(dataDir, full).split(path.sep).join('/');
  let busy = false;

  /* ---------- Validação ---------- */

  const notePath = (p) => typeof p === 'string' && store.cleanPath(p) === p && espacos.fits(p);
  const folderPath = (p) => typeof p === 'string' && store.cleanPath(p) === p && espacos.fits(p, 'pasta');
  const anyPath = (p) => typeof p === 'string' && store.cleanPath(p, { anyDepth: true }) === p;
  const spaceName = (s) => typeof s === 'string' && !s.includes('/') && store.cleanName(s) === s;
  // Um nome de item do lixo (como o lixo os escreve: sem barras, sem ponto inicial)
  const trashItem = (n) => typeof n === 'string' && n.length <= 400 && !/[/\\\u0000-\u001f\u007f]/.test(n) && !n.startsWith('.');
  const bad = (nome) => httpError(400, 'erro.restauro.formato', { nome });

  function parseJson(buf, nome) {
    try { return JSON.parse(buf.toString('utf8')); } catch { throw httpError(400, 'erro.restauro.json', { nome }); }
  }
  function checkManifest(m) {
    if (!isObj(m) || m.formato !== FORMATO || !Number.isSafeInteger(m.versao) || m.versao < 2) throw bad(MANIFESTO);
    if (m.versao > VERSAO) throw httpError(400, 'erro.restauro.versaoNova', { versao: typeof m.app === 'string' ? m.app.slice(0, 40) : '?' });
    if (typeof m.app !== 'string' || m.app.length > 64 || typeof m.criado !== 'string' || Number.isNaN(Date.parse(m.criado))) throw bad(MANIFESTO);
    if (m.datas !== undefined && (!isObj(m.datas) || !Object.values(m.datas).every(isNum))) throw bad(MANIFESTO);
    if (m.espacos !== undefined && (!Array.isArray(m.espacos) || !m.espacos.every(spaceName))) throw bad(MANIFESTO);
    // (as pastas: o git não guarda as vazias, e um espaço sem notas é uma pasta vazia)
    if (m.pastas !== undefined && (!Array.isArray(m.pastas) || m.pastas.length > L.maxFiles || !m.pastas.every(folderPath))) throw bad(MANIFESTO);
    return { versao: m.versao, app: m.app, criado: m.criado, datas: m.datas || {}, pastas: m.pastas || [] };
  }
  function checkConfig(c) {
    if (!isObj(c)) throw bad(CONFIG);
    for (const k of ['modelos', 'diario', 'modeloDiario', 'imagens']) if (k in c && typeof c[k] !== 'string') throw bad(CONFIG);
    if ('espacos' in c) {
      if (!Array.isArray(c.espacos) || c.espacos.length > espacos.MAX) throw bad(CONFIG);
      const wrong = c.espacos.find((s) => !spaceName(s));
      if (wrong !== undefined) throw httpError(400, 'erro.restauro.espaco', { nome: String(wrong).slice(0, 80) });
      if (new Set(c.espacos.map((s) => s.toLowerCase())).size !== c.espacos.length) throw bad(CONFIG);
    }
    if ('espacosInfo' in c) {
      if (!isObj(c.espacosInfo)) throw bad(CONFIG);
      for (const [k, v] of Object.entries(c.espacosInfo)) {
        if (!spaceName(k)) throw httpError(400, 'erro.restauro.espaco', { nome: k.slice(0, 80) });
        if (!isObj(v)) throw bad(CONFIG);
      }
    }
    if ('principal' in c && !isObj(c.principal)) throw bad(CONFIG);
    return c;
  }
  function checkMeta(m) {
    if (!isObj(m) || ('favoritos' in m && (!Array.isArray(m.favoritos) || !m.favoritos.every(anyPath)))) throw bad(META);
    return m;
  }
  function checkShares(s) {
    if (!isObj(s)) throw bad(PARTILHAS);
    for (const [id, v] of Object.entries(s)) {
      if (!/^[A-Za-z0-9_-]{32}$/.test(id) || !isObj(v) || !anyPath(v.path) || !isNum(v.created) || !(v.exp === null || v.exp === undefined || isNum(v.exp))) throw bad(PARTILHAS);
    }
    return s;
  }
  function checkTrashIndex(ix) {
    if (!isObj(ix)) throw bad('.lixo/.indice.json');
    for (const [k, v] of Object.entries(ix)) {
      if (!trashItem(k) || !isObj(v) || typeof v.path !== 'string' || !['doc', 'folder'].includes(v.kind) || !isNum(v.deleted)) throw bad('.lixo/.indice.json');
    }
    return ix;
  }

  /* ---------- Passo 1: receber, validar e descomprimir ---------- */

  async function saveUpload(source, file) {
    let n = 0;
    const counter = new Transform({
      transform(chunk, _e, done) {
        n += chunk.length;
        if (n > L.maxUpload) return done(httpError(413, 'erro.restauro.zipGrande', { max: mb(L.maxUpload) }));
        done(null, chunk);
      }
    });
    await pipeline(source, counter, fsSync.createWriteStream(file, { flags: 'wx', mode: 0o600 }));
    if (!n) throw httpError(400, 'erro.zip.invalido');
  }

  async function freeBytes() {
    try { const s = await fs.statfs(dataDir); return Number(s.bavail) * Number(s.bsize); } catch { return Infinity; }
  }

  // O que é cada entrada do .zip: { kind, rel (onde fica, dentro da pasta de dados), ... } ou null (ignorada).
  // v2: um backup do Markton (com manifesto): tem de estar tudo certo, senão nada entra. v1: um .zip antigo ou de
  // outra app: só as notas (.md) e as imagens de media/, com os nomes limpos como no importar pasta.
  function classify(e, v2) {
    const { segs } = e;
    const hidden = segs.some((s) => s.startsWith('.'));
    if (!hidden) {
      if (segs.length === 2 && segs[0] === 'media' && store.mediaFile(segs[1]) && !e.dir) return { kind: 'media', rel: '.media/' + segs[1], name: segs[1] };
      if (e.dir) {
        if (!v2) return null; // (num .zip antigo, as pastas são as das notas)
        const p = segs.join('/');
        if (v2 && !folderPath(p)) throw httpError(400, 'erro.restauro.caminho', { nome: e.name.slice(0, 200) });
        return p ? { kind: 'pasta', rel: p, p } : null;
      }
      const m = v2 ? /\.md$/.exec(segs[segs.length - 1]) : /\.(md|markdown|txt)$/i.exec(segs[segs.length - 1]);
      if (!m) return null;
      const raw = [...segs.slice(0, -1), segs[segs.length - 1].slice(0, -m[0].length)];
      const p = v2 ? raw.join('/') : cleanSegs(raw, 'nota');
      if (v2 && !notePath(p)) throw httpError(400, 'erro.restauro.caminho', { nome: e.name.slice(0, 200) });
      return p ? { kind: 'nota', rel: p + '.md', p } : null;
    }
    if (segs.length === 2 && segs[0] === '.media' && store.mediaFile(segs[1]) && !e.dir) return { kind: 'media', rel: '.media/' + segs[1], name: segs[1] };
    if (!v2) return null; // (num backup antigo, além das notas só entram as imagens: nada de .markton-*, .historico, .lixo, .git…)
    if (segs.length === 1 && JSONS.includes(segs[0]) && !e.dir) return { kind: 'json', rel: segs[0], nome: segs[0] };
    if (segs[0] === '.historico' && segs.slice(1).every((s) => !s.startsWith('.'))) {
      if (e.dir) return null;
      const p = segs.slice(1, -1).join('/');
      if (segs.length < 3 || !/^\d{1,16}\.md$/.test(segs[segs.length - 1]) || !anyPath(p)) throw httpError(400, 'erro.restauro.caminho', { nome: e.name.slice(0, 200) });
      return { kind: 'versao', rel: segs.join('/'), p, file: segs[segs.length - 1] };
    }
    if (segs[0] === '.lixo' && segs.length >= 2) {
      if (segs.length === 2 && segs[1] === '.indice.json' && !e.dir) return { kind: 'json', rel: '.lixo/.indice.json', nome: '.lixo/.indice.json' };
      const rest = segs[1] === '.historico' ? segs.slice(2) : segs.slice(1);
      if (!rest.length) return null;
      if (!rest.every((s) => !s.startsWith('.')) || !trashItem(rest[0])) throw httpError(400, 'erro.restauro.caminho', { nome: e.name.slice(0, 200) });
      return { kind: segs[1] === '.historico' ? 'lixoHistorico' : 'lixo', rel: segs.join('/'), item: rest[0], dir: e.dir };
    }
    return null; // credenciais (que um backup do Markton nunca tem), temporários, diários e o resto
  }
  // Os segmentos de um .zip antigo, limpos como no importar pasta (as pastas a mais juntam-se na última)
  function cleanSegs(raw, kind) {
    const clean = raw.map((s) => store.cleanName(s));
    if (clean.some((s) => !s)) return null;
    let folders = kind === 'pasta' ? clean : clean.slice(0, -1);
    if (folders.length > espacos.MAX_FOLDERS) {
      const last = store.cleanName(folders.slice(espacos.MAX_FOLDERS - 1).join(' - '));
      if (!last) return null;
      folders = folders.slice(0, espacos.MAX_FOLDERS - 1).concat(last);
    }
    const p = (kind === 'pasta' ? folders : folders.concat(clean[clean.length - 1])).join('/');
    return store.cleanPath(p) === p ? p : null;
  }

  // A origem dos ficheiros (o motor não depende dela): { entries: [{ name, segs, dir, mtime }], declared,
  // read(entrada, budget, máximo) -> Buffer, extractTo(entrada, destino, budget) }. Aqui, um .zip; também pode ser uma
  // pasta com a mesma forma (ex.: um repositório de backup).
  function zipSource(zipFile, opened) {
    return {
      entries: opened.entries,
      declared: opened.declared,
      read: (e, budget, cap) => unzip.readEntry(zipFile, e, budget, cap),
      extractTo: (e, dest, budget) => unzip.extractToFile(zipFile, e, dest, budget)
    };
  }

  async function stage(source, out) {
    const { entries, declared } = source;
    if (entries.length > L.maxFiles) throw httpError(400, 'erro.zip.demasiadosFicheiros', { max: L.maxFiles });
    if (declared > L.maxBytes) throw httpError(413, 'erro.zip.grandeDemais', { max: mb(L.maxBytes) });
    if (declared > (await freeBytes())) throw httpError(507, 'erro.restauro.semEspaco');
    const budget = { left: L.maxBytes, max: L.maxBytes };
    const man = entries.find((e) => !e.dir && e.name === MANIFESTO);
    const manifest = man ? checkManifest(parseJson(await source.read(man, budget, L.maxJson), MANIFESTO)) : null;
    const v2 = Boolean(manifest);
    const plan = {
      versao: v2 ? manifest.versao : 1, app: v2 ? manifest.app : null, criado: v2 ? manifest.criado : null,
      notas: [], pastas: [], media: [], versoes: [], lixo: [], lixoHistorico: [], json: [], ignorados: 0, cifradas: 0
    };
    const json = {};
    const planned = new Map(); // rel (sem maiúsculas) -> nome no .zip: duas entradas no mesmo sítio, depois de limpas
    // 1) Tudo classificado e validado antes de escrever o que quer que seja
    const work = [];
    for (const e of entries) {
      if (e === man) continue;
      const c = classify(e, v2);
      if (!c) { if (!e.dir) plan.ignorados++; continue; }
      if (!e.dir || c.kind !== 'pasta') {
        const key = c.rel.normalize('NFC').toLowerCase() + (e.dir ? '/' : '');
        if (planned.has(key)) {
          if (v2) throw httpError(400, 'erro.zip.repetido', { nome: e.name.slice(0, 200) });
          plan.ignorados++;
          continue;
        }
        planned.set(key, e.name);
      }
      work.push([e, c]);
    }
    for (const [e, c] of work.filter(([, x]) => x.kind === 'json')) {
      const data = parseJson(await source.read(e, budget, L.maxJson), c.nome);
      json[c.nome] = { [CONFIG]: checkConfig, [META]: checkMeta, [PARTILHAS]: checkShares, '.lixo/.indice.json': checkTrashIndex }[c.nome](data);
    }
    // 2) Descomprimir para a pasta temporária
    await fs.mkdir(out, { recursive: true });
    const made = new Set();
    const mkdirp = async (dir) => { if (!made.has(dir)) { await fs.mkdir(dir, { recursive: true }); made.add(dir); } };
    for (const [e, c] of work) {
      if (c.kind === 'json') continue;
      const dest = path.join(out, ...c.rel.split('/'));
      if (e.dir) {
        await mkdirp(dest);
        if (c.kind === 'pasta') plan.pastas.push(c.p);
        else if (c.kind === 'lixo') plan.lixo.push(c.item);
        continue;
      }
      await mkdirp(path.dirname(dest));
      try {
        await source.extractTo(e, dest, budget);
      } catch (err) {
        if (err.code === 'EEXIST') throw httpError(400, 'erro.zip.repetido', { nome: e.name.slice(0, 200) });
        throw err;
      }
      // (a data exata da nota, do manifesto: a app usa o milissegundo, Math.floor(mtimeMs). Em segundos com vírgula, um
      // milissegundo certo pode voltar como x,999 e passar ao anterior; a meio do milissegundo, nunca)
      const ms = c.kind === 'nota' && isNum(v2 && manifest.datas[e.name]) ? manifest.datas[e.name] : e.mtime ? e.mtime.getTime() : null;
      if (ms !== null) { const sec = (Math.floor(ms) + 0.5) / 1000; await fs.utimes(dest, sec, sec).catch(() => {}); }
      if (c.kind === 'nota') {
        const text = await fs.readFile(dest, 'utf8');
        let cifraV2 = false;
        if (cifra.isEncrypted(text)) {
          const h = cifra.parse(text);
          // (uma nota cifrada na versão 2 só abre no caminho para que foi cifrada: noutro, não entra)
          if (h.version >= 2 && !cifra.samePath(h.path, c.p)) { await fs.rm(dest, { force: true }); plan.ignorados++; continue; }
          cifraV2 = h.version >= 2;
          plan.cifradas++;
        }
        plan.notas.push({ p: c.p, cifraV2 });
      } else if (c.kind === 'media') {
        const fh = await fs.open(dest, 'r');
        const head = Buffer.alloc(16);
        try { await fh.read(head, 0, 16, 0); } finally { await fh.close(); }
        // (o conteúdo tem de ser o que o nome diz: uma imagem ou um PDF, como no carregar)
        if (store.sniffMedia(head) !== c.name.split('.').pop()) { await fs.rm(dest, { force: true }); plan.ignorados++; continue; }
        plan.media.push(c.name);
      } else if (c.kind === 'versao') plan.versoes.push({ p: c.p, file: c.file });
      else if (c.kind === 'lixo') plan.lixo.push(c.item);
    }
    // O histórico de cada item do lixo é uma pasta (.lixo/.historico/<item>/…)
    plan.lixoHistorico = [...new Set(work.filter(([, c]) => c.kind === 'lixoHistorico').map(([, c]) => c.item))];
    plan.lixo = [...new Set(plan.lixo)];
    // As pastas do manifesto (as vazias não vêm de um repositório git) e as das notas (um .zip sem entradas de pasta)
    for (const f of v2 ? manifest.pastas : []) { await mkdirp(path.join(out, ...f.split('/'))); plan.pastas.push(f); }
    for (const n of plan.notas) for (let f = n.p.slice(0, Math.max(0, n.p.lastIndexOf('/'))); f; f = f.slice(0, Math.max(0, f.lastIndexOf('/')))) plan.pastas.push(f);
    plan.pastas = [...new Set(plan.pastas)].sort();
    // Os JSON validados ficam na pasta temporária, com os nomes da pasta de dados
    for (const [nome, data] of Object.entries(json)) {
      const dest = path.join(out, ...nome.split('/'));
      await mkdirp(path.dirname(dest));
      await fs.writeFile(dest, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
      plan.json.push(nome);
    }
    const config = json[CONFIG] || {};
    const tops = new Set(plan.pastas.map((f) => f.split('/')[0]));
    plan.espacos = espacos.clean(config.espacos).filter((s) => tops.has(s));
    plan.favoritos = json[META] && Array.isArray(json[META].favoritos) ? json[META].favoritos.length : 0;
    plan.partilhas = json[PARTILHAS] ? Object.keys(json[PARTILHAS]).length : 0;
    return plan;
  }

  function summary(plan, id) {
    const pdfs = plan.media.filter((m) => m.endsWith('.pdf')).length;
    return {
      id, versao: plan.versao, antigo: plan.versao < 2, app: plan.app, criado: plan.criado,
      notas: plan.notas.length, pastas: plan.pastas.length, espacos: plan.espacos, imagens: plan.media.length - pdfs, pdfs,
      versoes: plan.versoes.length, lixo: plan.lixo.length, favoritos: plan.favoritos, partilhas: plan.partilhas,
      cifradas: plan.cifradas, ignorados: plan.ignorados
    };
  }

  // Os .zip preparados e não repostos (só fica um de cada vez; e nenhum, se estiver a meio de uma reposição)
  async function dropTemps({ except = null } = {}) {
    let n = 0;
    for (const e of await fs.readdir(dataDir, { withFileTypes: true }).catch(() => [])) {
      if (!TEMP.test(e.name) || e.name === except) continue;
      if (e.isSymbolicLink()) await fs.rm(path.join(dataDir, e.name), { force: true });
      else if (e.isDirectory()) await fs.rm(path.join(dataDir, e.name), { recursive: true, force: true });
      n++;
    }
    return n;
  }

  // Prepara a partir de uma origem qualquer: `open(dir)` recebe a pasta temporária (nova e vazia) e devolve
  // { source, info, cleanup }: a origem (ver zipSource), o que juntar ao resumo (ex.: o commit) e o que apagar depois.
  // Seja como for que acabe, a pasta temporária só fica com os dados validados (ou vai-se, se falhar).
  async function prepareWith(open) {
    if (busy) throw httpError(409, 'erro.restauro.ocupado');
    busy = true;
    const id = crypto.randomBytes(8).toString('hex');
    const dir = path.join(dataDir, '.restauro-tmp-' + id);
    let opened = null;
    try {
      if (await exists(path.join(dataDir, DIARIO))) throw httpError(409, 'erro.restauro.ocupado');
      await dropTemps();
      await fs.mkdir(dir, { mode: 0o700 });
      opened = await open(dir);
      const plan = await stage(opened.source, path.join(dir, 'dados'));
      Object.assign(plan, opened.info || {});
      plan.criadoEm = Date.now();
      await fs.writeFile(path.join(dir, 'plano.json'), JSON.stringify(plan), { mode: 0o600 });
      return { ...summary(plan, id), ...(opened.info || {}) };
    } catch (e) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      throw e;
    } finally {
      if (opened && opened.cleanup) await opened.cleanup().catch(() => {});
      busy = false;
    }
  }

  // Um .zip enviado (o corpo do pedido)
  function prepare(upload) {
    return prepareWith(async (dir) => {
      const zipFile = path.join(dir, 'envio.zip');
      await saveUpload(upload, zipFile);
      return { source: zipSource(zipFile, await unzip.openZip(zipFile, { maxFiles: L.maxFiles })), cleanup: () => fs.rm(zipFile, { force: true }) };
    });
  }

  async function loadPlan(id) {
    if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id)) throw httpError(404, 'erro.restauro.expirou');
    const dir = path.join(dataDir, '.restauro-tmp-' + id);
    let plan = null;
    try { plan = JSON.parse(await fs.readFile(path.join(dir, 'plano.json'), 'utf8')); } catch { /* não existe */ }
    if (!plan || Date.now() - plan.criadoEm > EXPIRA) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      throw httpError(410, 'erro.restauro.expirou');
    }
    return { dir, plan };
  }

  async function cancel(id) {
    if (busy) throw httpError(409, 'erro.restauro.ocupado');
    if (typeof id === 'string' && /^[0-9a-f]{16}$/.test(id)) await fs.rm(path.join(dataDir, '.restauro-tmp-' + id), { recursive: true, force: true });
  }

  /* ---------- Passo 2: repor ---------- */

  async function exists(p) {
    try { await fs.lstat(p); return true; } catch { return false; }
  }
  async function renameRetry(a, b) {
    for (let i = 0; ; i++) {
      try { return await fs.rename(a, b); } catch (e) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || i >= 8) throw e;
        await new Promise((r) => setTimeout(r, 50 * (i + 1)));
      }
    }
  }
  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

  // Substituir tudo: o que há vai para .restauro-<data>; o que vem do backup entra no lugar
  async function planReplace(dir, plan) {
    const copy = '.restauro-' + stamp();
    const ops = [{ mkdir: copy }];
    for (const name of (await fs.readdir(dataDir)).sort()) {
      if (!name.startsWith('.') || CONTEUDO.includes(name)) ops.push({ mv: [name, copy + '/' + name] });
    }
    const staged = relOf(path.join(dir, 'dados'));
    for (const name of (await fs.readdir(path.join(dir, 'dados'))).sort()) ops.push({ mv: [staged + '/' + name, name] });
    const result = {
      modo: 'substituir', copia: copy, notas: plan.notas.length, pastas: plan.pastas.length, espacos: plan.espacos.length,
      imagens: plan.media.length, versoes: plan.versoes.length, lixo: plan.lixo.length, ignorados: plan.ignorados
    };
    return { ops, result };
  }

  // Juntar: só o que não existe; nada é substituído
  async function planMerge(dir, plan) {
    const staged = relOf(path.join(dir, 'dados'));
    const ops = [];
    const made = new Set(); // o que vai passar a existir (sem maiúsculas)
    const has = async (rel) => made.has(rel.normalize('NFC').toLowerCase()) || exists(abs(rel));
    const mark = (rel) => made.add(rel.normalize('NFC').toLowerCase());
    async function mkdirs(rel) {
      let cur = '';
      for (const s of rel.split('/')) {
        cur = cur ? cur + '/' + s : s;
        if (await has(cur)) continue;
        mark(cur);
        ops.push({ mkdir: cur });
      }
    }
    const result = { modo: 'juntar', notas: 0, renomeadas: 0, iguais: 0, pastas: 0, imagens: 0, versoes: 0, lixo: 0, espacos: 0, ignorados: plan.ignorados };
    // Uma pasta de topo com o nome de um espaço que já existe, com outras maiúsculas, entra nesse espaço
    const live = await store.spaces();
    const top = (p) => {
      const t = p.split('/')[0];
      const hit = live.find((s) => s !== t && s.toLowerCase() === t.toLowerCase());
      return hit ? hit + p.slice(t.length) : p;
    };
    for (const f of plan.pastas) {
      if (!(await has(top(f)))) result.pastas++;
      await mkdirs(top(f));
    }
    const map = new Map(); // caminho no backup -> caminho onde ficou
    for (const n of plan.notas) {
      const src = staged + '/' + n.p + '.md';
      const want = top(n.p);
      let target = want;
      if (await has(want + '.md')) {
        if (!made.has((want + '.md').normalize('NFC').toLowerCase()) && await sameFile(abs(src), abs(want + '.md'))) {
          result.iguais++;
          map.set(n.p, want);
          continue;
        }
        target = null;
        for (let i = 2; i <= 50 && !target; i++) {
          const c = `${want} (${i})`;
          if (store.cleanPath(c) === c && !(await has(c + '.md'))) target = c;
        }
      }
      // (uma nota cifrada na versão 2 só abre no caminho para que foi cifrada: não pode entrar com outro nome)
      if (!target || (n.cifraV2 && !cifra.samePath(target, n.p))) { result.ignorados++; continue; }
      if (target !== want) result.renomeadas++;
      if (target.includes('/')) await mkdirs(target.slice(0, target.lastIndexOf('/')));
      mark(target + '.md');
      ops.push({ mv: [src, target + '.md'] });
      map.set(n.p, target);
      result.notas++;
    }
    for (const m of plan.media) {
      if (await has('.media/' + m)) continue;
      await mkdirs('.media');
      mark('.media/' + m);
      ops.push({ mv: [staged + '/.media/' + m, '.media/' + m] });
      result.imagens++;
    }
    for (const v of plan.versoes) {
      if (!map.has(v.p)) continue;
      const to = '.historico/' + map.get(v.p) + '/' + v.file;
      if (await has(to)) continue;
      await mkdirs(to.slice(0, to.lastIndexOf('/')));
      mark(to);
      ops.push({ mv: [staged + '/.historico/' + v.p + '/' + v.file, to] });
      result.versoes++;
    }
    const trashAdded = [];
    for (const item of plan.lixo) {
      if (await has('.lixo/' + item)) continue;
      await mkdirs('.lixo');
      mark('.lixo/' + item);
      ops.push({ mv: [staged + '/.lixo/' + item, '.lixo/' + item] });
      trashAdded.push(item);
      if (plan.lixoHistorico.includes(item) && !(await has('.lixo/.historico/' + item))) {
        await mkdirs('.lixo/.historico');
        ops.push({ mv: [staged + '/.lixo/.historico/' + item, '.lixo/.historico/' + item] });
      }
    }
    result.lixo = trashAdded.length;
    // Os JSON: o atual com o que falta acrescentado (o novo fica na pasta temporária e entra por rename)
    const readCur = async (rel, fallback) => { try { return JSON.parse(await fs.readFile(abs(rel), 'utf8')); } catch { return fallback; } };
    const readNew = async (rel) => { try { return JSON.parse(await fs.readFile(path.join(dir, 'dados', ...rel.split('/')), 'utf8')); } catch { return null; } };
    const writes = [];
    const finalHas = async (p) => has(p + '.md');
    const bk = { config: await readNew(CONFIG), meta: await readNew(META), shares: await readNew(PARTILHAS), ix: await readNew('.lixo/.indice.json') };
    if (bk.config && Array.isArray(bk.config.espacos)) {
      const cur = await readCur(CONFIG, {});
      const curSpaces = espacos.clean(cur.espacos);
      const infos = isObj(cur.espacosInfo) ? { ...cur.espacosInfo } : {};
      const ids = new Set(Object.values(infos).map((v) => v && v.id).filter(Boolean));
      const added = [];
      for (const s of espacos.clean(bk.config.espacos)) {
        const t = top(s);
        if (curSpaces.concat(added).some((x) => x.toLowerCase() === t.toLowerCase())) continue;
        if (curSpaces.length + added.length >= espacos.MAX || !(await has(t))) continue;
        const info = isObj(bk.config.espacosInfo) && isObj(bk.config.espacosInfo[s]) ? { ...bk.config.espacosInfo[s] } : {};
        if (info.id && ids.has(info.id)) delete info.id;
        if (info.id) ids.add(info.id);
        infos[t] = info;
        added.push(t);
      }
      if (added.length) { writes.push([CONFIG, { ...cur, espacos: curSpaces.concat(added), espacosInfo: infos }]); result.espacos = added.length; }
    }
    if (bk.meta && Array.isArray(bk.meta.favoritos)) {
      const cur = await readCur(META, { favoritos: [] });
      const favs = Array.isArray(cur.favoritos) ? cur.favoritos : [];
      const add = bk.meta.favoritos.filter((f) => map.has(f)).map((f) => map.get(f)).filter((f) => !favs.includes(f));
      if (add.length) writes.push([META, { ...cur, favoritos: favs.concat([...new Set(add)]) }]);
    }
    if (bk.shares) {
      const cur = await readCur(PARTILHAS, {});
      const out = { ...(isObj(cur) ? cur : {}) };
      let n = 0;
      for (const [id, v] of Object.entries(bk.shares)) {
        if (Object.hasOwn(out, id) || !map.has(v.path) || (v.exp && v.exp <= Date.now()) || !(await finalHas(map.get(v.path)))) continue;
        out[id] = { ...v, path: map.get(v.path) };
        n++;
      }
      if (n) writes.push([PARTILHAS, out]);
    }
    if (bk.ix && trashAdded.length) {
      const cur = await readCur('.lixo/.indice.json', {});
      const out = { ...(isObj(cur) ? cur : {}) };
      for (const item of trashAdded) if (Object.hasOwn(bk.ix, item) && !Object.hasOwn(out, item)) out[item] = bk.ix[item];
      writes.push(['.lixo/.indice.json', out]);
    }
    const novo = path.join(dir, 'novo');
    const antes = path.join(dir, 'antes');
    await fs.mkdir(novo, { recursive: true });
    await fs.mkdir(antes, { recursive: true });
    for (const [rel, data] of writes) {
      const name = rel.replace(/\//g, '_');
      await fs.writeFile(path.join(novo, name), JSON.stringify(data), { mode: 0o600 });
      if (await exists(abs(rel))) ops.push({ mv: [rel, relOf(path.join(antes, name))] });
      ops.push({ mv: [relOf(path.join(novo, name)), rel] });
    }
    return { ops, result };
  }

  async function sameFile(a, b) {
    try {
      const [x, y] = await Promise.all([fs.readFile(a), fs.readFile(b)]);
      return x.equals(y) || x.toString('utf8').replace(/\r\n?/g, '\n') === y.toString('utf8').replace(/\r\n?/g, '\n');
    } catch { return false; }
  }

  async function doOp(op) {
    if (op.mkdir) await fs.mkdir(abs(op.mkdir));
    else await renameRetry(abs(op.mv[0]), abs(op.mv[1]));
  }
  // Desfaz pela ordem inversa. Um rename só se desfaz se estiver feito (o destino existe e a origem não): o mesmo
  // código serve a falha a meio, aqui, e o processo que morreu a meio, no arranque.
  async function rollback(ops) {
    for (const op of [...ops].reverse()) {
      if (op.mkdir) { await fs.rmdir(abs(op.mkdir)).catch(() => {}); continue; }
      const [from, to] = op.mv.map(abs);
      if ((await exists(to)) && !(await exists(from))) await renameRetry(to, from);
    }
  }
  async function writeJournal(job) {
    const file = path.join(dataDir, DIARIO);
    const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(job), { mode: 0o600 });
    await renameRetry(tmp, file);
  }

  async function run(ops) {
    // Antes de mexer: nenhum caminho sai da pasta de dados, nem pelo texto nem por uma pasta que seja uma ligação
    // simbólica (uma pasta "Casa -> /etc" na pasta de dados levava o «Juntar» a escrever lá fora)
    const checked = new Map();
    async function noLinks(rel) {
      const segs = rel.split('/');
      for (let i = 1; i < segs.length; i++) {
        const dir = segs.slice(0, i).join('/');
        if (!checked.has(dir)) checked.set(dir, await fs.lstat(abs(dir)).then((st) => st.isSymbolicLink(), () => false));
        if (checked.get(dir)) return false;
      }
      return true;
    }
    for (const op of ops) {
      for (const rel of op.mkdir ? [op.mkdir] : op.mv) {
        if (!safeRel(rel)) throw httpError(400, 'erro.restauro.caminho', { nome: rel.slice(0, 200) });
        if (!(await noLinks(rel))) throw httpError(400, 'erro.caminhoSimbolico');
      }
    }
    await writeJournal({ ops });
    let i = 0;
    try {
      for (; i < ops.length; i++) {
        if (faults.step) await faults.step(i, ops[i]);
        await doOp(ops[i]);
      }
    } catch (e) {
      await rollback(ops.slice(0, i).concat(ops[i] && ops[i].mv ? [ops[i]] : []));
      await fs.rm(path.join(dataDir, DIARIO), { force: true });
      throw e;
    }
    await fs.rm(path.join(dataDir, DIARIO), { force: true });
  }
  // Um caminho relativo dentro da pasta de dados (sem "..", sem barras invertidas, sem ser absoluto)
  function safeRel(rel) {
    if (typeof rel !== 'string' || !unzip.safeName(rel)) return false;
    const full = abs(rel);
    const r = path.relative(dataDir, full);
    return Boolean(r) && !r.startsWith('..') && !path.isAbsolute(r);
  }

  async function apply(id, modo) {
    if (!['substituir', 'juntar'].includes(modo)) throw httpError(400, 'erro.restauro.modo');
    if (busy) throw httpError(409, 'erro.restauro.ocupado');
    busy = true;
    let keep = false;
    let dir = null;
    try {
      const loaded = await loadPlan(id);
      dir = loaded.dir;
      const { plan } = loaded;
      if (modo === 'substituir' && plan.versao < 2) throw httpError(400, 'erro.restauro.antigoSoJuntar');
      return await store.lockAll(async () => {
        const { ops, result } = modo === 'substituir' ? await planReplace(dir, plan) : await planMerge(dir, plan);
        try { await run(ops); } catch (e) {
          // (se o diário ficou, o desfazer não acabou: a pasta temporária fica, para o arranque seguinte o acabar)
          keep = await exists(path.join(dataDir, DIARIO));
          throw e;
        }
        store.resetCache();
        return result;
      });
    } finally {
      busy = false;
      if (dir && !keep) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  // Ao arrancar: uma reposição que ficou a meio (o diário existe) é desfeita, e as pastas temporárias vão-se.
  // Devolve { desfeito, apagadas, ignorado } (ignorado: um diário que não se consegue validar; fica, e as pastas
  // temporárias também, com o que ele refere)
  async function recover() {
    const out = { desfeito: false, apagadas: 0, ignorado: false };
    const file = path.join(dataDir, DIARIO);
    const st = await fs.lstat(file).catch(() => null);
    if (st && st.isSymbolicLink()) await fs.rm(file, { force: true });
    else if (st && st.isFile()) {
      let job = null;
      try { job = JSON.parse(await fs.readFile(file, 'utf8')); } catch { /* escrito de uma vez: não fica cortado */ }
      const okOp = (op) => isObj(op) && (op.mkdir !== undefined ? safeRel(op.mkdir) : Array.isArray(op.mv) && op.mv.length === 2 && op.mv.every(safeRel));
      if (isObj(job) && Array.isArray(job.ops) && job.ops.every(okOp)) {
        await store.lockAll(() => rollback(job.ops));
        await fs.rm(file, { force: true });
        out.desfeito = true;
      } else {
        out.ignorado = true;
        return out;
      }
    }
    out.apagadas = await dropTemps();
    return out;
  }

  return { prepare, prepareWith, apply, cancel, recover, LIMITES: L };
}

module.exports = { createRestore, LIMITES, FORMATO, VERSAO };
