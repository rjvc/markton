/* Markton: espaços. Os espaços funcionam como cofres isolados uns dos outros. Cada espaço é uma pasta de topo da pasta
 * de dados; o espaço principal é o resto (a raiz, sem as pastas dos outros espaços), e é onde fica tudo o que não
 * está noutro espaço. Há sempre um espaço ativo, e a app mostra só o que é dele. As regras estão aqui, num só
 * ficheiro, que o servidor e o cliente (window.MarktonEspacos) usam:
 *   - o que está dentro de um espaço;
 *   - para onde vai uma ligação [[…]] (só dentro do espaço) e como se escreve uma ligação para uma nota;
 *   - que pastas servem de «Diário» e de «Modelos» em cada espaço;
 *   - o plano de unir um espaço a outro (que nota vai para onde, e as colisões);
 *   - as ligações que se reescrevem quando as notas mudam de sítio;
 *   - o endereço (#/e/<espaço>/…).
 * Um espaço identifica-se pela pasta ("Trabalho"); o principal pela pasta '' (vazia). */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./i18n.js') : root.MarktonI18n);
  if (node) module.exports = api;
  else root.MarktonEspacos = api;
})(typeof self !== 'undefined' ? self : this, (I18N) => {
  'use strict';

  const MAX = 50; // quantos espaços pode haver, além do principal
  // O limite de pastas, o mesmo em todo o lado (criar, mudar de sítio, restaurar e unir espaços; no servidor, na API
  // e na app): uma nota fica no máximo a MAX_DEPTH segmentos da raiz dos dados ("A/B/C/D/Nota": 4 pastas e a nota; num
  // espaço, a pasta do espaço é a primeira). Uma pasta deixa sempre lugar a uma nota dentro dela. O que passar daqui
  // não aparece na app, por isso nunca se cria nem se move nada para lá.
  const MAX_DEPTH = 5;
  const MAX_FOLDERS = MAX_DEPTH - 1;
  const depthOf = (p) => String(p).split('/').filter(Boolean).length;
  // `p` cabe no limite? kind 'nota' ou 'pasta'
  const fits = (p, kind = 'nota') => depthOf(p) <= (kind === 'pasta' ? MAX_FOLDERS : MAX_DEPTH);
  // A mensagem de quando não cabe: `list`, os caminhos que ficariam fundos demais. deepInfo dá a chave e os
  // parâmetros (para o servidor responder na língua de quem pediu: httpError(400, chave, params), lib/erro.js);
  // deepMessage, o texto, na língua da app ou na do tradutor `t`.
  function deepInfo(list, t = I18N.t) {
    const params = { n: list.length, max: MAX_FOLDERS, lista: list.slice(0, 3).map((p) => t('espacos.citar', { x: p })).join(', '), mais: list.length - 3 };
    return { chave: list.length > 3 ? 'espacos.fundoDemaisMais' : 'espacos.fundoDemais', params };
  }
  const deepMessage = (list, t = I18N.t) => { const { chave, params } = deepInfo(list, t); return t(chave, params); };
  // O nome do espaço principal por omissão, na língua da app (ou na de `t`): só se mostra, não se grava (o nome que o
  // dono escolher grava-se). mainName: o nome, ou outro se já houver um espaço (uma pasta) com esse nome.
  const MAIN_NAME = I18N.t('espacos.principal');
  const mainName = (spaces = [], t = I18N.t) => {
    const name = t('espacos.principal');
    return (spaces || []).some((x) => fold(x) === fold(name)) ? t('espacos.principalOutro') : name;
  };
  const MAIN_ID = 'principal';
  // As pastas por omissão do diário e dos modelos: são pastas no disco (e a configuração gravada aponta para elas),
  // por isso não mudam com a língua
  const DEFAULT_DIRS = { diario: 'Diário', modelos: 'Modelos' }; // i18n: fixo
  // As cores de um espaço (o nome; a cor de cada uma está em style.css, em .space-dot[data-cor])
  const COLORS = ['verde', 'azul', 'vermelho', 'ambar', 'violeta', 'grafite', 'rosa', 'ciano'];
  const fold = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const folderOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1);
  const lower = (p) => String(p).toLowerCase();

  // O espaço a que um caminho (de uma nota ou de uma pasta) pertence: a pasta de topo, se for um espaço; senão ''
  // (o principal). A própria pasta de um espaço ("Trabalho") é a raiz dele e não está no principal.
  function spaceOf(p, spaces) {
    const s = String(p);
    const top = s.includes('/') ? s.slice(0, s.indexOf('/')) : s;
    return (spaces || []).includes(top) && s.includes('/') ? top : '';
  }
  // Uma nota (ou uma pasta) está dentro do espaço? O principal ('') é o que não está em nenhum dos outros: para o
  // saber, é preciso a lista dos espaços.
  function inSpace(p, space, spaces) {
    if (space) return String(p).startsWith(space + '/');
    return spaceOf(p, spaces) === '';
  }
  // Os itens ({ path }) do espaço
  const scope = (items, space, spaces) => items.filter((x) => inSpace(x.path, space, spaces));
  // As pastas do espaço (sem a própria pasta dele; no principal, sem as pastas dos outros espaços)
  const scopeFolders = (folders, space, spaces) => folders.filter((f) => (space ? f.startsWith(space + '/') : spaceOf(f, spaces) === '' && !(spaces || []).includes(f)));
  // Caminho dentro do espaço <-> caminho desde a raiz dos dados
  const rel = (p, space) => (space && String(p).startsWith(space + '/') ? String(p).slice(space.length + 1) : String(p));
  const abs = (r, space) => (space ? space + '/' + r : String(r));

  // O espaço com este nome (sem distinguir acentos nem maiúsculas), tal como existe; null se não houver
  function find(spaces, name) {
    const want = fold(String(name || '').trim().replace(/^\/+|\/+$/g, ''));
    if (!want) return null;
    return (spaces || []).find((s) => fold(s) === want) || null;
  }

  /* ---------- Ligações ---------- */

  // As notas indexadas para resolver muitas ligações de seguida (pelo caminho e pelo nome, sem maiúsculas)
  function index(docs) {
    const byPath = new Map();
    const byName = new Map();
    for (const d of docs) {
      byPath.set(lower(d.path), d);
      const k = lower(d.name ?? nameOf(d.path));
      if (!byName.has(k)) byName.set(k, []);
      byName.get(k).push(d);
    }
    return { docs, byPath, byName };
  }
  /**
   * Para onde vai uma ligação [[alvo]] escrita numa nota. docs: [{ path, name, folder }] (todas, ou um índice de
   * index()); ctx.here: a pasta da nota onde a ligação está; ctx.space: o espaço dessa nota; ctx.spaces: os espaços.
   * Só conta o que está no mesmo espaço (os espaços são isolados):
   *   - um caminho ("Pasta/Nome") é a partir da raiz do espaço; um caminho desde a raiz dos dados que fique dentro do
   *     espaço ("Trabalho/Pasta/Nome", das ligações de antes) também serve;
   *   - só o nome: a nota da mesma pasta, depois a da raiz do espaço, depois qualquer outra do espaço.
   * Devolve { doc, sure, other }: `sure` é false quando há mais do que uma candidata igualmente boa (fica a primeira);
   * sem nenhuma no espaço, `other` é uma nota de outro espaço onde a ligação iria dar (para dizer «Existe no espaço X»).
   */
  function resolve(docs, target, { here = '', space = '', spaces = [] } = {}) {
    const ix = docs && docs.byPath ? docs : index(docs || []);
    const none = { doc: null, sure: false, other: null };
    const t = String(target || '').trim().replace(/\.md$/i, '').replace(/^\/+/, '');
    const tl = lower(t);
    if (!tl) return none;
    const mine = (d) => d && inSpace(d.path, space, spaces);
    if (tl.includes('/')) {
      const a = ix.byPath.get(lower(abs(t, space)));
      if (mine(a)) return { doc: a, sure: true, other: null };
      const b = ix.byPath.get(tl);
      if (mine(b)) return { doc: b, sure: true, other: null };
      // (noutro espaço: o caminho desde a raiz dos dados, ou o mesmo caminho dentro de outro espaço)
      return { ...none, other: b || null };
    }
    const all = ix.byName.get(tl) || [];
    const byName = all.filter(mine);
    if (!byName.length) return { ...none, other: all[0] || null };
    const near = byName.find((d) => (d.folder ?? folderOf(d.path)) === here);
    if (near) return { doc: near, sure: true, other: null };
    const top = byName.find((d) => lower(d.path) === lower(abs(t, space)));
    if (top) return { doc: top, sure: true, other: null };
    return { doc: byName[0], sure: byName.length === 1, other: null };
  }

  // O texto de uma ligação, escrita na nota `from`, para a nota `to` (do mesmo espaço): o nome, se lá for dar a ela
  // sem dúvida e se `byName` (a ligação era só o nome); senão, o caminho dentro do espaço
  function linkText(docs, from, to, spaces, { byName = true } = {}) {
    const space = spaceOf(to, spaces);
    const name = nameOf(to);
    if (byName) {
      const r = resolve(docs, name, { here: folderOf(from), space, spaces });
      if (r.sure && r.doc && r.doc.path === to) return name;
    }
    return rel(to, space);
  }

  // (sem "[" lá dentro: cada tentativa pára no "[" seguinte e o texto é percorrido uma só vez; o mesmo de lib/store.js)
  const WIKI_RE = /\[\[([^[\]|\n]+)(\|[^[\]\n]*)?\]\]/g;
  const splitAnchor = (t) => { const i = t.indexOf('#'); return i < 0 ? [t, ''] : [t.slice(0, i), t.slice(i)]; };

  /**
   * As ligações [[…]] a reescrever depois de notas mudarem de sítio (mudar o nome, mover, unir espaços).
   * before / after: as notas antes e depois ([{ path, name, folder }]); spacesBefore / spacesAfter: os espaços;
   * map: Map(caminho antigo -> caminho novo) das notas que mudaram; notes: [{ path (o de antes), content }], as notas
   * a ver (as que não estão cifradas). Uma ligação muda só se ia dar a uma nota e já não vai dar à mesma nota (no sítio
   * novo): passa a apontar para lá (pelo nome, se era só o nome e chegar; senão pelo caminho dentro do espaço). Uma
   * ligação que passaria a ir para outro espaço fica como estava (os espaços são isolados).
   * Devolve [{ path (o de depois), content, count }], só as notas que mudam.
   */
  function relink({ before, after, spacesBefore, spacesAfter = spacesBefore, map, notes }) {
    const ixB = index(before);
    const ixA = index(after);
    const moved = (p) => (map.has(p) ? map.get(p) : p);
    const out = [];
    for (const n of notes) {
      const was = n.path;
      const now = moved(was);
      const ctxB = { here: folderOf(was), space: spaceOf(was, spacesBefore), spaces: spacesBefore };
      const ctxA = { here: folderOf(now), space: spaceOf(now, spacesAfter), spaces: spacesAfter };
      let count = 0;
      const content = String(n.content).replace(WIKI_RE, (m, t, label = '') => {
        const [base, anchor] = splitAnchor(t);
        if (!base.trim()) return m; // [[#Título]]: nesta nota
        const old = resolve(ixB, base, ctxB);
        if (!old.doc) return m;
        const want = moved(old.doc.path);
        // (se o sítio novo não for do espaço desta nota, não há ligação possível: fica como estava)
        if (!inSpace(want, ctxA.space, spacesAfter)) return m;
        const cur = resolve(ixA, base, ctxA);
        if (cur.doc && cur.doc.path === want && (cur.sure || !old.sure)) return m;
        const text = linkText(ixA, now, want, spacesAfter, { byName: !base.includes('/') });
        const next = `[[${text}${anchor}${label}]]`;
        if (next === m) return m;
        count++;
        return next;
      });
      if (count) out.push({ path: now, content, count });
    }
    return out;
  }

  /* ---------- Diário e modelos ---------- */

  // A informação de um espaço ({ pasta, diario, modelos, … }), da lista que vem do servidor
  const infoOf = (infos, space) => (infos || []).find((i) => i.pasta === space) || { pasta: space, ...DEFAULT_DIRS };
  // As pastas do diário e dos modelos de um espaço, desde a raiz dos dados ("Trabalho/Diário")
  function folders(info, space = (info && info.pasta) || '') {
    return { diario: abs((info && info.diario) || DEFAULT_DIRS.diario, space), modelos: abs((info && info.modelos) || DEFAULT_DIRS.modelos, space) };
  }
  // Uma nota é um modelo se estiver na pasta dos modelos do espaço dela
  function isTemplate(p, infos, spaces) {
    const s = spaceOf(p, spaces);
    return lower(p).startsWith(lower(folders(infoOf(infos, s), s).modelos) + '/');
  }
  // As variáveis de um modelo: {{data}}, {{hora}}, {{dia}} e {{título}} (sem distinguir maiúsculas), e os mesmos
  // nomes em inglês: {{date}}, {{time}}, {{day}} e {{title}}. O {{cursor}} fica: diz onde fica o cursor na nota nova.
  // {{data}} (AAAA-MM-DD) e {{hora}} (HH:MM) são iguais em todas as línguas; {{dia}}, a data por extenso, sai na
  // língua da app (ou na de `tr`, um tradutor de I18N.criar): "Quarta-feira, 9 de dezembro de 2026",
  // "Wednesday, December 9, 2026".
  const pad2 = (n) => String(n).padStart(2, '0');
  function fillTemplate(text, { title, now = new Date(), tr = I18N }) {
    const day = tr.data(now, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const date = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    const time = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    const long = day.charAt(0).toUpperCase() + day.slice(1);
    // (os nomes das variáveis são o que se escreve nos modelos: não se traduzem)
    const vars = {
      data: date, date,
      hora: time, time,
      dia: long, day: long,
      'título': title, // i18n: fixo
      titulo: title, title
    };
    return text.replace(/\{\{\s*([\p{L}]+)\s*\}\}/gu, (m, k) => (Object.hasOwn(vars, k.toLowerCase()) ? vars[k.toLowerCase()] : m));
  }

  /* ---------- A lista de espaços (configuração do servidor) ---------- */

  // Só pastas de topo, sem repetidos, pela ordem em que estão (a ordem é a que o dono escolheu)
  function clean(list) {
    const seen = new Set();
    const out = [];
    for (const s of Array.isArray(list) ? list : []) {
      if (typeof s !== 'string' || !s || s.includes('/') || seen.has(lower(s))) continue;
      seen.add(lower(s));
      out.push(s);
    }
    return out.slice(0, MAX);
  }
  // Uma pasta de topo mudou de nome: o espaço que era ela acompanha (no mesmo lugar da ordem). Uma pasta que deixa de
  // ser de topo deixa de ser um espaço.
  function renamed(spaces, from, to) {
    return clean((spaces || []).map((s) => (s === from ? to : s)));
  }
  // Uma pasta foi apagada: { left: os espaços que ficam, gone: os que eram ela }
  function removed(spaces, p) {
    const gone = (spaces || []).filter((s) => s === p);
    return { left: (spaces || []).filter((s) => !gone.includes(s)), gone };
  }

  /* ---------- Unir um espaço a outro ---------- */

  /**
   * O plano de unir o espaço `from` ao espaço `to` ('' = o principal). docs, folders: todas as notas e pastas.
   * mode 'pasta' (por omissão): as notas de `from` vão para uma pasta com o nome dele dentro de `to` (sem colisões; se
   *   a pasta já existir, "Nome (2)"). Unir ao principal com 'pasta' não move nada: a pasta já está na raiz.
   * mode 'raiz': as notas vão para a raiz de `to`, com as subpastas; uma nota com o caminho de outra que já lá está
   *   fica com o nome "Nome (de <espaço>)" (ou "(de <espaço> 2)", …).
   * Devolve { from, to, mode, folder: { from, to } | null (a pasta inteira muda de sítio), moves: [{ from, to }],
   * collisions: [{ from, to }], tooDeep: [caminhos que passariam do limite de pastas] }.
   */
  function mergePlan({ docs, folders: allFolders = [], spaces, from, to = '', mode = 'pasta' }) {
    // (por código, e não pela ordem da língua: o servidor e o browser têm de chegar à mesma ordem)
    const mine = docs.filter((d) => d.path.startsWith(from + '/')).map((d) => d.path).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const plan = { from, to, mode, folder: null, moves: [], collisions: [], tooDeep: [] };
    if (mode === 'raiz') {
      const taken = new Set(docs.filter((d) => inSpace(d.path, to, spaces)).map((d) => lower(d.path)));
      for (const p of mine) {
        let r = rel(p, from);
        // (no principal, uma pasta com o nome de outro espaço levava as notas para esse espaço)
        const top = r.includes('/') ? r.slice(0, r.indexOf('/')) : '';
        if (!to && top && (spaces || []).some((s) => s !== from && lower(s) === lower(top))) r = `${top} (de ${from})` + r.slice(top.length);
        let dest = abs(r, to);
        if (taken.has(lower(dest))) {
          const base = abs(folderOf(r) ? folderOf(r) + '/' : '', to).replace(/\/$/, '');
          const pre = base ? base + '/' : '';
          for (let i = 1; ; i++) {
            const cand = `${pre}${nameOf(r)} (de ${from}${i > 1 ? ' ' + i : ''})`;
            if (!taken.has(lower(cand))) { dest = cand; break; }
          }
          plan.collisions.push({ from: p, to: dest });
        }
        taken.add(lower(dest));
        if (!fits(dest)) plan.tooDeep.push(p);
        plan.moves.push({ from: p, to: dest });
      }
      return plan;
    }
    // pasta: tudo junto, numa pasta com o nome do espaço
    if (!to) {
      plan.moves = mine.map((p) => ({ from: p, to: p }));
      return plan;
    }
    const taken = new Set(allFolders.map(lower));
    let base = to + '/' + from;
    for (let i = 2; taken.has(lower(base)); i++) base = `${to}/${from} (${i})`;
    plan.folder = { from, to: base };
    plan.moves = mine.map((p) => ({ from: p, to: base + p.slice(from.length) }));
    plan.tooDeep = plan.moves.filter((m) => !fits(m.to)).map((m) => m.from);
    return plan;
  }

  /* ---------- Endereço ---------- */

  // "#/e/<espaço>/<o resto>": o resto é o endereço de sempre sem o "#" ("Pasta%2FNota", "/tarefas", …). O espaço
  // principal não leva o "#/e/…" (o endereço de sempre). Devolve { space, rest } com o resto já como endereço ("#…"
  // ou ''); space é null se o endereço não tiver espaço.
  function parseHash(hash) {
    const h = String(hash || '');
    const m = /^#\/e\/([^/]*)(?:\/(.*))?$/.exec(h);
    if (!m) return { space: null, rest: h === '#' ? '' : h };
    let space = '';
    try { space = decodeURIComponent(m[1]); } catch { return { space: null, rest: '' }; }
    return { space, rest: m[2] ? '#' + m[2] : '' };
  }
  // O endereço com o espaço à frente (no principal, fica como estava)
  function formatHash(space, rest = '') {
    if (!space) return rest;
    return '#/e/' + encodeURIComponent(space) + '/' + String(rest).replace(/^#/, '');
  }

  return {
    MAX, MAX_DEPTH, MAX_FOLDERS, fits, deepInfo, deepMessage, MAIN_NAME, mainName, MAIN_ID, DEFAULT_DIRS, COLORS, fold,
    inSpace, scope, scopeFolders, spaceOf, rel, abs, find, index, resolve, linkText, relink, splitAnchor, WIKI_RE,
    infoOf, folders, isTemplate, fillTemplate, clean, renamed, removed, mergePlan, parseHash, formatHash
  };
});
