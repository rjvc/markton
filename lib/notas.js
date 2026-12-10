'use strict';
// Operações sobre as notas para os agentes. A API REST (/api/v1) e o servidor MCP (/mcp) expõem exatamente
// estas: cada uma tem nome, descrição, esquema dos argumentos e diz se escreve (as de escrita só existem
// para tokens com permissão de escrita). Uma funcionalidade nova entra aqui uma vez e fica nas duas.
// As escritas passam pelo armazenamento da app (lib/store.js): mesmas regras de nomes, histórico e conflitos.
const { extractTags } = require('../public/js/etiquetas.js');
const tarefas = require('../public/js/tarefas.js');
const propriedades = require('../public/js/propriedades.js');
const vistas = require('../public/js/vistas.js');
const espacos = require('../public/js/espacos.js');
const cifra = require('../public/js/cifra.js');
const I18N = require('../public/js/i18n.js');

const MAX_BYTES = 5 * 1024 * 1024; // o mesmo limite de um documento na app
// Os nomes do modelo automático da nota do dia, nas duas línguas (são nomes de notas, dados: não se traduzem)
// i18n: fixo
const DAILY_TEMPLATES = ['nota do dia', 'diário', 'diario', 'daily note', 'journal'];
const DEFAULT_DAILY = '# {{dia}}\n\n{{cursor}}';

const { isoDate } = tarefas;
const fold = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function createNotas(store, { maxBytes = MAX_BYTES, now = () => new Date() } = {}) {
  const err = store.httpError;
  const bad = (chave, params) => err(400, chave, params);

  /* ---------- Argumentos ---------- */

  function text(args, key, { required = false, max = 0 } = {}) {
    const v = args[key];
    if (v === undefined || v === null) {
      if (required) throw bad('erro.falta', { campo: key });
      return undefined;
    }
    if (typeof v !== 'string') throw bad('erro.tipoTexto', { campo: key });
    return max ? v.slice(0, max) : v;
  }
  function int(args, key, { min, max, def }) {
    const v = args[key];
    if (v === undefined || v === null) return def;
    if (!Number.isInteger(v)) throw bad('erro.tipoInteiro', { campo: key });
    return Math.min(max, Math.max(min, v));
  }
  // "Pasta/Nome" (um .md no fim é ignorado: os caminhos das notas não o levam)
  function notePath(raw) {
    if (typeof raw !== 'string' || !raw.trim()) throw bad('erro.indicaCaminho');
    const p = store.cleanPath(raw.trim().replace(/\.md$/i, ''));
    if (!p && store.cleanPath(raw.trim().replace(/\.md$/i, ''), { anyDepth: true })) throw bad('erro.caminhoFundo', { caminho: raw.slice(0, 120), max: espacos.MAX_FOLDERS });
    if (!p) throw bad('erro.caminhoInvalido');
    return p;
  }
  function checkSize(content) {
    if (Buffer.byteLength(content, 'utf8') > maxBytes) throw err(413, 'erro.documentoGrande');
  }

  // Uma nota cifrada (com frase-passe, na app) vem só com "encrypted": true: sem conteúdo, etiquetas nem propriedades
  const noteOf = (d) => (d.cifrada
    ? { path: d.path, name: d.name, folder: store.folderOf(d.path), updated: d.updated, encrypted: true }
    : { path: d.path, name: d.name, folder: store.folderOf(d.path), updated: d.updated, tags: extractTags(d.content), properties: propriedades.parse(d.content).props, content: d.content });
  const ENCRYPTED = 'erro.cifradaApi';
  // Lê uma nota para a alterar: uma nota cifrada nunca é alterada por aqui (409), para um agente não estragar o cifrado
  async function readPlain(p) {
    const d = await store.read(p);
    if (d.cifrada) throw Object.assign(err(409, ENCRYPTED), { data: { encrypted: true } });
    return d;
  }
  function plainContent(content) {
    if (cifra.isEncrypted(content)) throw bad('erro.apiNaoCifra');
  }

  // { chave: valor } do filtro por propriedade: valores simples (texto, número, verdadeiro/falso ou null)
  function propFilter(args) {
    const f = args.properties;
    if (f === undefined || f === null) return null;
    if (typeof f !== 'object' || Array.isArray(f)) throw bad('erro.propriedadesObjeto');
    const keys = Object.keys(f);
    if (keys.length > 20) throw bad('erro.propriedadesMax');
    for (const k of keys) {
      const v = f[k];
      if (v !== null && !['string', 'number', 'boolean'].includes(typeof v)) throw bad('erro.propriedadeValor', { chave: k.slice(0, 60) });
    }
    return keys.length ? f : null;
  }

  // O espaço de um pedido. Os espaços são isolados: cada operação corre num espaço, e os caminhos ("path", "folder")
  // são dentro dele (no principal, desde a raiz dos dados). "space" é o nome de um espaço (os de list_spaces, sem
  // distinguir acentos nem maiúsculas) ou o id; sem ele, o espaço principal. Um token limitado a um espaço
  // (ctx.space: a pasta dele; null se já não existir) só chega a esse espaço, e é esse o espaço por omissão.
  // A app (ctx.app) usa os caminhos desde a raiz e limita ela própria ao espaço ativo.
  async function scopeOf(args, ctx = {}) {
    const { espacosInfo: infos, espacos: live } = await store.list({ t: ctx.t });
    if (ctx.app) return { app: true, space: '', live, infos, abs: (p) => p, rel: (p) => p };
    const denied = () => (ctx.space === null ? err(403, 'erro.tokenEspacoApagado') : err(403, 'erro.tokenSoEspaco', { nome: infos.find((i) => i.pasta === ctx.space)?.nome ?? '' }));
    if (ctx.space === null) throw denied();
    // o principal também se acha pelo nome por omissão em qualquer língua (um agente sem Accept-Language vê «Personal»,
    // mas os que já usavam «Pessoal» continuam a funcionar)
    const mainNames = (l) => I18N.LINGUAS.map((x) => fold(espacos.mainName(l, I18N.criar(x).t)));
    const raw = text(args, 'space', { max: 600 });
    let space;
    if (raw !== undefined && raw.trim()) {
      const want = raw.trim();
      const hit = infos.find((i) => i.id === want) || infos.find((i) => !i.principal && i.pasta === espacos.find(live, want)) || infos.find((i) => i.principal && (fold(i.nome) === fold(want) || mainNames(live).includes(fold(want))));
      if (!hit) throw bad('erro.espacoDesconhecido', { nome: want.slice(0, 80) });
      space = hit.pasta;
      if (ctx.space !== undefined && space !== ctx.space) throw denied();
    } else space = ctx.space !== undefined ? ctx.space : '';
    const info = infos.find((i) => i.pasta === space);
    return {
      space, live, infos, info,
      // um caminho dentro do espaço -> desde a raiz dos dados (no principal, nunca dentro de outro espaço)
      abs(p) {
        const full = espacos.abs(p, space);
        if (!espacos.fits(full)) throw bad('erro.caminhoFundoEspaco', { caminho: p.slice(0, 120), max: espacos.MAX_FOLDERS - (space ? 1 : 0) });
        // (num disco que não distingue maiúsculas, "trabalho/x" no principal era a pasta do espaço "Trabalho")
        const top = full.split('/')[0];
        if (!space && full.includes('/') && live.some((s) => s !== top && s.toLowerCase() === top.toLowerCase())) {
          if (ctx.space !== undefined) throw denied();
          throw bad('erro.nomeDeEspaco', { nome: top });
        }
        if (espacos.spaceOf(full, live) !== space) {
          if (ctx.space !== undefined) throw denied();
          throw bad('erro.caminhoDeOutroEspaco', { caminho: p.slice(0, 120), espaco: espacos.spaceOf(full, live) });
        }
        return full;
      },
      rel: (p) => espacos.rel(p, space)
    };
  }

  // Uma escrita de cada vez por nota (dois "acrescentar" ao mesmo tempo não se perdem um ao outro). O bloqueio é o
  // do armazenamento (lib/store.js), o mesmo de quem grava pela app: ler e gravar aqui dentro é um passo só, e um
  // «Cifrar nota» na app nunca se mete entre a leitura e a escrita de um agente.
  const withLock = store.withLock;
  const conflict = (e) => (e.status === 409 && e.data
    ? Object.assign(err(409, 'erro.notaMudou'), { data: e.data })
    : e);

  /* ---------- Operações ---------- */

  async function listNotes(args, sc) {
    const folder = text(args, 'folder');
    const tag = text(args, 'tag');
    const props = propFilter(args);
    const limit = int(args, 'limit', { min: 1, max: 1000, def: 200 });
    const offset = int(args, 'offset', { min: 0, max: Number.MAX_SAFE_INTEGER, def: 0 });
    let { docs } = await store.list();
    docs = espacos.scope(docs, sc.space, sc.live).map((d) => ({ ...d, path: sc.rel(d.path), folder: store.folderOf(sc.rel(d.path)) }));
    if (folder && folder.trim()) {
      const f = fold(folder.trim().replace(/^\/+|\/+$/g, ''));
      docs = docs.filter((d) => { const x = fold(d.folder); return x === f || x.startsWith(f + '/'); });
    }
    if (tag && tag.trim()) {
      const t = fold(tag.trim().replace(/^#/, '').replace(/\/+$/, ''));
      docs = docs.filter((d) => d.tags.some((x) => { const k = fold(x); return k === t || k.startsWith(t + '/'); }));
    }
    // As regras de comparação são as das vistas (public/js/vistas.js): sem acentos nem maiúsculas; nas listas basta um item
    if (props) docs = docs.filter((d) => vistas.matchProps(d.props || {}, props));
    return {
      ...(sc.app ? {} : { space: sc.info.nome }),
      total: docs.length,
      // (de uma nota cifrada vai só o que não é segredo: o nome, a pasta, a data e o tamanho do ficheiro)
      notes: docs.slice(offset, offset + limit).map((d) => (d.cifrada
        ? { path: d.path, name: d.name, folder: d.folder, updated: d.updated, size: d.size, encrypted: true }
        : { path: d.path, name: d.name, folder: d.folder, updated: d.updated, size: d.size, tags: d.tags, properties: d.props || {} }))
    };
  }

  // O resultado com o caminho dentro do espaço
  const relOut = (sc, r) => ({ ...r, path: sc.rel(r.path), ...('folder' in r ? { folder: store.folderOf(sc.rel(r.path)) } : {}) });

  async function readNote(args, sc) {
    return relOut(sc, noteOf(await store.read(sc.abs(notePath(args.path)))));
  }

  async function searchNotes(args, sc) {
    const q = text(args, 'query', { required: true, max: 200 });
    const limit = int(args, 'limit', { min: 1, max: 40, def: 20 });
    if (!q.trim()) throw bad('erro.indicaProcurar');
    const results = await store.search(q, { space: sc.space });
    return { results: results.slice(0, limit).map((r) => relOut(sc, { path: r.path, name: r.name, folder: r.folder, updated: r.updated, snippet: r.snippet })) };
  }

  async function createNote(args, sc) {
    const p = sc.abs(notePath(args.path));
    const content = text(args, 'content') ?? '';
    checkSize(content);
    plainContent(content);
    return relOut(sc, await store.create(p, content));
  }

  async function updateNote(args, sc) {
    return relOut(sc, await updateNoteAbs(args, sc.abs(notePath(args.path))));
  }
  async function updateNoteAbs(args, p) {
    const content = text(args, 'content', { required: true });
    const mode = args.mode;
    if (mode !== 'append' && mode !== 'replace') throw bad('erro.modoAppendReplace');
    const base = args.baseUpdated;
    if (base !== undefined && base !== null && !(typeof base === 'number' && Number.isFinite(base))) throw bad('erro.baseUpdatedNumero');
    const hasBase = typeof base === 'number';
    return withLock(p, async () => {
      if (mode === 'replace') {
        // Substituir apaga o que lá estava: só com a versão lida (deteta alterações entretanto), e fica
        // sempre uma versão no histórico, para o que o agente substituiu poder ser recuperado.
        if (!hasBase) throw bad('erro.substituirPedeBase');
        checkSize(content);
        await readPlain(p); // 404 se não existir (substituir não cria); 409 se for uma nota cifrada
        plainContent(content);
        try { return await store.write(p, content, { baseUpdated: base, keepVersion: true }); } catch (e) { throw conflict(e); }
      }
      // Acrescentar: lê, junta no fim (numa linha nova) e grava com a versão que leu; se a nota mudar
      // entre a leitura e a escrita, repete. Com baseUpdated, falha se a nota já não for a que o agente leu.
      for (let attempt = 0; ; attempt++) {
        const doc = await readPlain(p);
        plainContent(content);
        const next = doc.content +(doc.content && !doc.content.endsWith('\n') ? '\n' : '') + content;
        checkSize(next);
        try {
          return await store.write(p, next, { baseUpdated: hasBase ? base : doc.updated });
        } catch (e) {
          if (e.status !== 409 || hasBase || attempt >= 2) throw conflict(e);
        }
      }
    });
  }

  async function listTags(args, sc) {
    const { docs } = await store.list();
    const m = new Map();
    for (const d of espacos.scope(docs, sc.space, sc.live)) {
      for (const t of d.tags) {
        const k = t.toLowerCase();
        const e = m.get(k) || { tag: t, count: 0 };
        e.count++;
        m.set(k, e);
      }
    }
    return { tags: [...m.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'pt')) };
  }

  // Os espaços (o principal primeiro, com "main": true), com o número de notas de cada um. Um token limitado a um
  // espaço só vê esse.
  async function listSpaces(args, sc, ctx = {}) {
    const { docs, espacos: live, espacosInfo: infos } = await store.list({ t: ctx.t });
    const mine = ctx.space !== undefined && !ctx.app ? infos.filter((i) => i.pasta === ctx.space) : infos;
    return { spaces: mine.map((i) => ({ name: i.nome, notes: espacos.scope(docs, i.pasta, live).length, ...(i.principal ? { main: true } : {}) })) };
  }

  async function backlinks(args, sc) {
    const p = sc.abs(notePath(args.path));
    return { path: sc.rel(p), backlinks: (await store.backlinks(p)).map((b) => relOut(sc, b)) };
  }

  // Nota do dia: <pasta do diário>/AAAA-MM-DD, criada a partir do modelo escolhido nas Definições
  // ctx.lingua: a língua do pedido, a da data por extenso ({{dia}}) do modelo
  async function dailyNote(args, sc, ctx = {}) {
    const today = now();
    let when = today;
    const raw = text(args, 'date');
    if (raw !== undefined && raw !== '') {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
      if (m) when = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), today.getHours(), today.getMinutes());
      if (!m || isoDate(when) !== raw.trim()) throw bad('erro.dataInvalida');
    }
    const date = isoDate(when);
    // As pastas do diário e dos modelos do espaço (public/js/espacos.js)
    const dirs = espacos.folders(sc.info, sc.space);
    const p = notePath(dirs.diario + '/' + date);
    // (a nota do dia e o modelo ficam sempre dentro do espaço, mesmo que a pasta do diário tenha sido mal escolhida)
    const mine = (x) => espacos.spaceOf(x, sc.live) === sc.space && !(sc.space === '' && sc.live.some((s) => s.toLowerCase() === x.split('/')[0].toLowerCase()));
    if (!sc.app && !mine(p)) throw err(409, 'erro.diarioNoutroEspaco');
    const { docs } = await store.list();
    const done = (r) => relOut(sc, r);
    const existing = docs.find((d) => d.path.toLowerCase() === p.toLowerCase());
    if (existing) return done({ ...noteOf(await store.read(existing.path)), date, created: false });
    if (!args.create) throw err(404, 'erro.notaDoDiaNaoExiste', { data: date });
    const byPath = (a, b) => a.path.localeCompare(b.path, 'pt');
    const chosen = sc.info.modeloDiario;
    const tpl = chosen === 'nenhum' ? null
      : chosen ? docs.find((d) => d.path === (sc.info.principal ? chosen : espacos.abs(chosen, sc.space)) && (sc.app || mine(d.path)))
      : docs.filter((d) => d.path.startsWith(dirs.modelos + '/') && (sc.app || mine(d.path))).sort(byPath).find((d) => DAILY_TEMPLATES.includes(d.name.toLowerCase()));
    const tplDoc = tpl ? await store.read(tpl.path) : null;
    const model = tplDoc && !tplDoc.cifrada ? tplDoc.content : DEFAULT_DAILY; // (um modelo cifrado não serve de modelo)
    const content = espacos.fillTemplate(model, { title: date, now: when, tr: I18N.criar(ctx.lingua) }).split('{{cursor}}').join('');
    try {
      await store.create(p, content);
    } catch (e) {
      if (e.status !== 409) throw e; // criada entretanto: devolve a que existe
      return done({ ...noteOf(await store.read(p)), date, created: false });
    }
    return done({ ...noteOf(await store.read(p)), date, created: true });
  }

  async function moveToTrash(args, sc) {
    const p = sc.abs(notePath(args.path));
    return withLock(p, async () => {
      await readPlain(p);
      const r = await store.remove(p);
      return { path: sc.rel(p), trash: r.trash };
    });
  }

  /* ---------- Tarefas (- [ ] nas notas; as regras estão em public/js/tarefas.js) ---------- */

  function day(args, key) {
    const v = text(args, key);
    if (v === undefined || v.trim() === '') return undefined;
    if (!tarefas.validDate(v.trim())) throw bad('erro.campoData', { campo: key });
    return v.trim();
  }

  // As tarefas das notas do espaço (menos as dos modelos, que só servem para criar notas)
  // `opts.space`: a pasta do espaço já resolvida (a app indica o espaço ativo pela pasta, sem passar por "space"; os
  // caminhos ficam desde a raiz). O espaço é obrigatório ('' = o principal): sem ele é um erro, e não o principal
  async function listTasks(args, opts = {}) {
    if (!opts.sc && typeof opts.space !== 'string') throw new TypeError('listTasks: missing space (an empty string is the main space)');
    const sc = opts.sc || { ...(await scopeOf({}, { app: true })), space: opts.space };
    const status = args.status ?? 'open';
    if (!['open', 'done', 'all'].includes(status)) throw bad('erro.statusTarefas');
    const filter = { status, tag: text(args, 'tag'), folder: text(args, 'folder'), from: day(args, 'from'), to: day(args, 'to') };
    if (filter.from && filter.to && filter.from > filter.to) throw bad('erro.fromDepoisDeTo');
    const limit = int(args, 'limit', { min: 1, max: 5000, def: 200 });
    const offset = int(args, 'offset', { min: 0, max: Number.MAX_SAFE_INTEGER, def: 0 });
    const today = isoDate(now());
    const out = [];
    for (const d of await store.allTasks()) {
      if (espacos.isTemplate(d.path, sc.infos, sc.live) || !espacos.inSpace(d.path, sc.space, sc.live)) continue;
      const rp = sc.app ? d.path : sc.rel(d.path);
      for (const t of d.tasks) {
        const task = { path: rp, name: d.name, folder: store.folderOf(rp), line: t.line, text: t.text, done: t.done, due: t.due, tags: t.tags };
        if (tarefas.matchTask(task, filter)) out.push(task);
      }
    }
    out.sort(tarefas.byDue);
    return {
      ...(sc.app ? {} : { space: sc.info.nome }),
      today,
      total: out.length,
      tasks: out.slice(offset, offset + limit).map((t) => ({ ...t, overdue: Boolean(t.due) && !t.done && t.due < today }))
    };
  }

  // Marca uma tarefa como feita (ou por fazer). A tarefa é a que está nessa linha da nota com esse texto:
  // se a linha já for outra coisa, a nota mudou e a operação falha com um conflito, sem tocar em nada.
  async function completeTask(args, sc) {
    const p = sc.abs(notePath(args.path));
    if (!Number.isInteger(args.line) || args.line < 1) throw bad('erro.linhaTarefa');
    const line = args.line;
    const taskText = text(args, 'text', { required: true });
    if (args.done !== undefined && args.done !== null && typeof args.done !== 'boolean') throw bad('erro.doneBooleano');
    const done = args.done !== false;
    return withLock(p, async () => {
      for (let attempt = 0; ; attempt++) {
        const doc = await readPlain(p);
        const r = tarefas.setDone(doc.content, { line, text: taskText, done });
        if (!r) throw err(409, 'erro.tarefaMudou');
        const task = { path: sc.rel(p), line, text: taskText.trim(), done };
        if (!r.changed) return { ...task, updated: doc.updated, unchanged: true };
        try {
          const w = await store.write(p, r.content, { baseUpdated: doc.updated });
          return { ...task, updated: w.updated };
        } catch (e) {
          // A nota mudou entre a leitura e a escrita: volta a ler e a confirmar que a linha ainda é a tarefa
          if (e.status !== 409 || attempt >= 2) throw conflict(e);
        }
      }
    });
  }

  /* ---------- Registo (nome, descrição e esquema: é o que o MCP mostra aos agentes) ---------- */
  // O título e a descrição de cada operação estão no dicionário (notas.<nome>.titulo e .desc), como as descrições dos
  // argumentos: o MCP e a OpenAPI mostram-nos na língua de quem pede (os agentes sem Accept-Language recebem inglês).

  const PATH = (t) => ({ type: 'string', description: t('notas.arg.path') });
  const SPACE = (t) => ({ type: 'string', description: t('notas.arg.space') });
  const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
  // Uma nota inteira: os dados em JSON e, à parte, o Markdown tal como está no ficheiro
  // (uma nota cifrada não tem conteúdo: vai só o bloco dos dados, com "encrypted": true)
  const noteBlocks = (r) => { const { content, ...meta } = r; return typeof content === 'string' ? [JSON.stringify(meta, null, 2), content] : [JSON.stringify(meta, null, 2)]; };

  const ops = [
    {
      name: 'search_notes', write: false, run: searchNotes,
      schema: (canWrite, t) => obj({
        query: { type: 'string', description: t('notas.search_notes.query') },
        space: SPACE(t),
        limit: { type: 'integer', minimum: 1, maximum: 40, description: t('notas.arg.limit', { n: 20 }) }
      }, ['query'])
    },
    {
      name: 'list_notes', write: false, run: listNotes,
      schema: (canWrite, t) => obj({
        space: SPACE(t),
        folder: { type: 'string', description: t('notas.arg.folder') },
        tag: { type: 'string', description: t('notas.list_notes.tag') },
        properties: {
          type: 'object',
          description: t('notas.list_notes.properties'),
          additionalProperties: { type: ['string', 'number', 'boolean', 'null'] }
        },
        limit: { type: 'integer', minimum: 1, maximum: 1000, description: t('notas.arg.limitNotas', { n: 200 }) },
        offset: { type: 'integer', minimum: 0, description: t('notas.arg.offset') }
      })
    },
    {
      name: 'read_note', write: false, run: readNote, blocks: noteBlocks,
      schema: (canWrite, t) => obj({ space: SPACE(t), path: PATH(t) }, ['path'])
    },
    {
      name: 'create_note', write: true, run: createNote,
      schema: (canWrite, t) => obj({ space: SPACE(t), path: PATH(t), content: { type: 'string', description: t('notas.create_note.content') } }, ['path'])
    },
    {
      name: 'update_note', write: true, destructive: true, run: updateNote,
      schema: (canWrite, t) => obj({
        space: SPACE(t),
        path: PATH(t),
        content: { type: 'string', description: t('notas.update_note.content') },
        mode: { type: 'string', enum: ['append', 'replace'], description: t('notas.update_note.mode') },
        baseUpdated: { type: 'number', description: t('notas.update_note.baseUpdated') }
      }, ['path', 'content', 'mode'])
    },
    {
      name: 'list_tags', write: false, run: listTags,
      schema: (canWrite, t) => obj({ space: SPACE(t) })
    },
    {
      name: 'list_spaces', write: false, run: listSpaces,
      schema: (canWrite, t) => obj({})
    },
    {
      name: 'backlinks', write: false, run: backlinks,
      schema: (canWrite, t) => obj({ space: SPACE(t), path: PATH(t) }, ['path'])
    },
    {
      name: 'daily_note', write: false, writeArgs: ['create'], run: dailyNote, blocks: noteBlocks,
      schema: (canWrite, t) => obj({
        space: SPACE(t),
        date: { type: 'string', description: t('notas.daily_note.date') },
        ...(canWrite ? { create: { type: 'boolean', description: t('notas.daily_note.create') } } : {})
      })
    },
    {
      name: 'list_tasks', write: false, run: (args, sc) => listTasks(args, { sc }),
      schema: (canWrite, t) => obj({
        space: SPACE(t),
        status: { type: 'string', enum: ['open', 'done', 'all'], description: t('notas.list_tasks.status') },
        tag: { type: 'string', description: t('notas.list_tasks.tag') },
        folder: { type: 'string', description: t('notas.list_tasks.folder') },
        from: { type: 'string', description: t('notas.list_tasks.from') },
        to: { type: 'string', description: t('notas.list_tasks.to') },
        limit: { type: 'integer', minimum: 1, maximum: 5000, description: t('notas.arg.limitTarefas', { n: 200 }) },
        offset: { type: 'integer', minimum: 0, description: t('notas.arg.offset') }
      })
    },
    {
      name: 'complete_task', write: true, run: completeTask,
      schema: (canWrite, t) => obj({
        space: SPACE(t),
        path: PATH(t),
        line: { type: 'integer', minimum: 1, description: t('notas.complete_task.line') },
        text: { type: 'string', description: t('notas.complete_task.text') },
        done: { type: 'boolean', description: t('notas.complete_task.done') }
      }, ['path', 'line', 'text'])
    },
    {
      name: 'move_to_trash', write: true, destructive: true, run: moveToTrash,
      schema: (canWrite, t) => obj({ space: SPACE(t), path: PATH(t) }, ['path'])
    }
  ];
  const byName = new Map(ops.map((o) => [o.name, o]));

  // As ferramentas que um token vê (as de escrita só com permissão de escrita)
  // `t`: o tradutor de quem pede
  function tools({ canWrite = false, t = I18N.t } = {}) {
    return ops.filter((o) => canWrite || !o.write).map((o) => ({
      name: o.name,
      title: t(`notas.${o.name}.titulo`),
      description: t(`notas.${o.name}.desc`),
      inputSchema: o.schema(canWrite, t),
      annotations: { readOnlyHint: !o.write && !(canWrite && o.writeArgs), destructiveHint: Boolean(o.destructive), openWorldHint: false }
    }));
  }

  // beforeWrite: o que o servidor confirma antes de uma escrita de um agente (o espaço livre no disco)
  // ctx.space: a pasta do espaço a que o token está limitado (undefined: todos; null: o espaço já não existe);
  // ctx.app: o pedido vem da app (caminhos desde a raiz dos dados)
  async function call(name, args = {}, ctx = {}) {
    const { canWrite = false, beforeWrite = null } = ctx;
    const op = byName.get(name);
    if (!op) throw err(404, 'erro.operacaoDesconhecida');
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw bad('erro.argumentosInvalidos');
    const writes = op.write || (op.writeArgs || []).some((k) => args[k]);
    if (!canWrite && writes) throw err(403, 'erro.tokenSoLeitura');
    const sc = await scopeOf(args, ctx);
    if (writes && beforeWrite) await beforeWrite();
    return op.run(args, sc, ctx);
  }

  // O resultado em blocos de texto, para o MCP
  const blocks = (name, result) => { const op = byName.get(name); return op && op.blocks ? op.blocks(result) : [JSON.stringify(result, null, 2)]; };

  return { tools, call, blocks, listTasks, has: (name) => byName.has(name), names: ops.map((o) => o.name) };
}

module.exports = { createNotas };
