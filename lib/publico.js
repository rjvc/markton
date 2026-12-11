'use strict';
// O texto de uma nota para a página pública (ligação partilhada): só o que quem lê vê desenhado. O Markdown ia cru
// para o browser, e quem tinha a ligação lia no JSON o que a página não mostra:
//  - as propriedades (frontmatter): saem, como já saíam;
//  - os comentários HTML (<!-- … -->): saem (um sem fecho esconde o resto da nota, como ao desenhar);
//  - as ligações e as notas embutidas ([[Pasta/Nota|texto]], ![[Nota]]): ficam só com o texto que a página mostra
//    (o texto da ligação, ou só o nome da nota, sem as pastas);
//  - as consultas dos blocos ```vista (nomes de pastas e de propriedades): ficam só com um aviso.
// O código (blocos ``` e `em linha`) fica como está: é mostrado tal como foi escrito.
//
// Notas embutidas aprovadas: quem partilha pode incluir as notas embutidas (![[Nota]], ![[Nota#Título]], também as
// embutidas dentro delas). Fica gravada na partilha a lista fechada das notas aprovadas (os caminhos; acompanham as
// mudanças de nome e de pasta, como a própria partilha: lib/store.js). Só essas vêm, na versão de agora e com as mesmas
// regras da nota partilhada; uma cifrada, apagada, no lixo ou que não esteja na lista fica como hoje: só o texto.
const crypto = require('node:crypto');
const propriedades = require('../public/js/propriedades.js');
const seccoes = require('../public/js/seccoes.js');
const espacos = require('../public/js/espacos.js');
const I18N = require('../public/js/i18n.js');

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
// Código em linha (fica como está) ou uma ligação a outra nota (passa a texto)
const INLINE = /(`+)[^`\n]*?\1|!?\[\[([^[\]\n]+)\]\]/g;

function linkText(inner) {
  const bar = inner.indexOf('|');
  if (bar >= 0 && inner.slice(bar + 1).trim()) return inner.slice(bar + 1).trim();
  const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
  const hash = target.indexOf('#');
  const doc = hash < 0 ? target : target.slice(0, hash).trim();
  const anchor = hash < 0 ? '' : target.slice(hash + 1).trim();
  const name = doc.slice(doc.lastIndexOf('/') + 1).trim();
  return name && anchor ? `${name} › ${anchor}` : name || anchor;
}
// embed(inner): o alvo que fica num ![[…]] (uma nota embutida aprovada), ou null (fica só o texto, como as outras)
const plainLinks = (line, embed) => line.replace(INLINE, (m, ticks, inner, at, whole) => {
  if (ticks) return m;
  // (um ![[…]] com mais de 300 caracteres, ou com o ! escapado, não é uma nota embutida: js/markdown.js)
  if (embed && m[0] === '!' && whole[at - 1] !== '\\' && inner.length <= 300) {
    const k = embed(inner);
    if (k) return `![[${k}]]`;
  }
  return linkText(inner);
});

// t: o tradutor de quem lê (o aviso das vistas vai na língua dele)
// opts.embed(inner): ver plainLinks (sem isto, todas as notas embutidas ficam só com o texto)
function publicBody(text, t = I18N.t, { embed = null } = {}) {
  const out = [];
  let fence = null; // { mark, vista }
  let comment = false;
  for (const line of propriedades.body(String(text)).split('\n')) {
    if (fence) {
      const c = FENCE_CLOSE.exec(line);
      if (c && c[1][0] === fence.mark[0] && c[1].length >= fence.mark.length) { fence = null; out.push(line); } else if (!fence.vista) out.push(line);
      continue;
    }
    let rest = line;
    if (comment) {
      const end = rest.indexOf('-->');
      if (end < 0) continue;
      rest = rest.slice(end + 3);
      comment = false;
    } else {
      const m = FENCE_OPEN.exec(line);
      if (m) {
        fence = { mark: m[1], vista: m[2].toLowerCase() === 'vista' };
        out.push(line);
        if (fence.vista) out.push(t('servidor.vistaPublica'));
        continue;
      }
    }
    let kept = '';
    for (;;) {
      const start = rest.indexOf('<!--');
      if (start < 0) { kept += rest; break; }
      kept += rest.slice(0, start);
      const end = rest.indexOf('-->', start + 4);
      if (end < 0) { comment = true; break; }
      rest = rest.slice(end + 3);
    }
    out.push(plainLinks(kept, embed));
  }
  return out.join('\n');
}

/* ---------- Notas embutidas ---------- */

// As mesmas regras de js/markdown.js (fillEmbeds): até 3 notas embutidas umas nas outras, e uma nota que já está na
// cadeia não se repete
const EMBED_DEPTH = 3;
const MAX_VISITS = 2000; // (uma nota com muitas embutidas, em vários níveis: o trabalho fica limitado)
const MAX_NOTES = 200;

// O alvo de um ![[alvo|texto]]
const targetOf = (inner) => { const bar = inner.indexOf('|'); return (bar >= 0 ? inner.slice(0, bar) : inner).trim(); };

// As notas, para resolver as ligações como a app: todas (as cifradas também, para uma ligação ir dar ao mesmo sítio),
// pela ordem da lista da app (as alteradas há menos tempo primeiro)
function linkContext(root, docs, spaces) {
  const sorted = [...docs].sort((a, b) => b.updated - a.updated);
  return { ix: espacos.index(sorted), opts: { here: folderOf(root), space: espacos.spaceOf(root, spaces), spaces } };
}
const folderOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1);

// Para onde vai ![[alvo]] (como resolveTarget, em public/app.js): { doc, anchor }, ou { doc: null } se não existir.
// (Na app, as embutidas dentro de embutidas resolvem-se a partir da nota aberta: aqui, a partilhada.)
function resolveEmbed(ctx, target) {
  const whole = espacos.resolve(ctx.ix, target, ctx.opts).doc;
  if (whole) return { doc: whole, anchor: '' };
  const [base, anchor] = seccoes.splitAnchor(target);
  if (!anchor || !base) return { doc: null, anchor }; // (![[#Título]] é desta mesma nota: não é outra)
  return { doc: espacos.resolve(ctx.ix, base, ctx.opts).doc, anchor };
}

// O texto que a página pública mostra de uma nota (ou só da secção), com cada nota embutida passada a embed(inner):
// só as que ficam no texto mostrado (as de fora da secção não contam). null se não houver esse título.
function visibleText(content, anchor, t, embed) {
  // (primeiro sai o que não é público, depois corta-se a secção: um comentário que acabe dentro dela não aparece. As
  // notas embutidas ficam marcadas com um número que só esta chamada conhece, e resolvem-se depois de cortar)
  const found = [];
  const nonce = crypto.randomBytes(6).toString('hex');
  const text = publicBody(content, t, { embed: (inner) => { found.push(inner); return `@@${nonce}-${found.length - 1}`; } });
  const part = anchor ? seccoes.sectionOf(text, anchor) : text;
  if (part === null) return null;
  const mark = new RegExp(`!\\[\\[@@${nonce}-(\\d+)\\]\\]`, 'g');
  return part.replace(mark, (m, i) => {
    const inner = found[Number(i)];
    const k = embed(inner);
    return k ? `![[${k}]]` : linkText(inner);
  });
}

/**
 * As notas que ficam visíveis se a partilha de `root` incluir as notas embutidas: as que a nota embute, e as que essas
 * embutem, com as mesmas regras da app (profundidade e ciclos). docs: [{ path, name, folder, updated, content,
 * encrypted }] (todas, de lib/store.js allContents), spaces: os espaços.
 * Devolve { notas: [caminho], excluidas: quantas notas embutidas não podem ir (cifradas, ou que não existem: apagadas,
 * no lixo) }. Nunca diz quais nem o que têm.
 */
function embedCandidates({ root, docs, spaces, t = I18N.t }) {
  const ctx = linkContext(root, docs, spaces);
  const byPath = new Map(docs.map((d) => [d.path, d]));
  const notas = [];
  const seen = new Set();
  const excluded = new Set();
  let visits = 0;
  function visit(path, anchor, chain) {
    if (++visits > MAX_VISITS) return;
    const d = byPath.get(path);
    const children = [];
    visibleText(d.content, anchor, t, (inner) => { children.push({ target: targetOf(inner), ...resolveEmbed(ctx, targetOf(inner)) }); return null; });
    // (fundo demais: a página já não as mostra, nem se diz nada delas)
    if (chain.length > EMBED_DEPTH) return;
    for (const r of children) {
      // a que não existe (apagada, no lixo, ou um nome errado): só conta. ![[#Título]] é desta mesma nota
      if (!r.doc) { if (seccoes.splitAnchor(r.target)[0]) excluded.add('?' + r.target.toLowerCase()); continue; }
      const p = r.doc.path;
      if (chain.includes(p)) continue;
      if (r.doc.encrypted) { excluded.add(p); continue; }
      if (!seen.has(p) && seen.size < MAX_NOTES) { seen.add(p); notas.push(p); }
      if (seen.has(p)) visit(p, r.anchor, [...chain, p]);
    }
  }
  if (byPath.has(root) && !byPath.get(root).encrypted) visit(root, '', [root]);
  return { notas, excluidas: excluded.size };
}

/**
 * O que a página pública recebe de uma partilha com as notas embutidas aprovadas (`approved`: os caminhos).
 * Devolve { content, embutidas }: `content` é o texto da nota partilhada (publicBody), onde cada nota embutida aprovada
 * fica como ![[@N]]; `embutidas` tem, para cada N, o nome da nota, o título (com ![[Nota#Título]]) e o texto que a
 * página mostra (o da secção, com as embutidas dele também em ![[@N]]). O texto só vem das que a página chega a
 * mostrar (as mesmas regras de profundidade e ciclos de js/markdown.js): as outras vêm só com o nome e o título.
 * Uma nota cifrada, que não exista ou que não esteja na lista nunca vem: fica só o texto, como hoje.
 */
function publicWithEmbeds({ root, docs, spaces, approved, t = I18N.t }) {
  const ctx = linkContext(root, docs, spaces);
  const byPath = new Map(docs.map((d) => [d.path, d]));
  const ok = new Set(approved);
  const entries = new Map(); // caminho + '#' + título -> { id, nota, path, anchor, name, content, children }
  const list = [];
  const notes = new Map(); // caminho -> número da nota (a página não repete uma nota dentro dela própria)
  // A nota (ou a secção) de cada nota embutida aprovada: o texto com as embutidas dela, e as que lá estão
  function entryOf(doc, anchor) {
    const key = doc.path + '#' + seccoes.foldTitle(anchor);
    let e = entries.get(key);
    if (!e) {
      if (!notes.has(doc.path)) notes.set(doc.path, notes.size + 1);
      e = { id: String(list.length + 1), nota: notes.get(doc.path), path: doc.path, anchor, name: nameOf(doc.path), content: undefined, children: null };
      entries.set(key, e);
      list.push(e);
    }
    return e;
  }
  const embedOf = (children) => (inner) => {
    const r = resolveEmbed(ctx, targetOf(inner));
    if (!r.doc || r.doc.path === root || r.doc.encrypted || !ok.has(r.doc.path)) return null;
    if (list.length >= MAX_NOTES && !entries.has(r.doc.path + '#' + seccoes.foldTitle(r.anchor))) return null;
    const e = entryOf(r.doc, r.anchor);
    children.push(e);
    return '@' + e.id;
  };
  function fill(e) {
    if (e.content !== undefined) return;
    e.children = [];
    e.content = visibleText(byPath.get(e.path).content, e.anchor, t, embedOf(e.children));
  }
  let visits = 0;
  function visit(children, chain) {
    for (const e of new Set(children)) {
      if (++visits > MAX_VISITS) return;
      if (chain.includes(e.path) || chain.length > EMBED_DEPTH) continue;
      fill(e);
      if (e.content !== null) visit(e.children, [...chain, e.path]);
    }
  }
  const rootChildren = [];
  const content = visibleText(byPath.get(root).content, '', t, embedOf(rootChildren));
  visit(rootChildren, [root]);
  const embutidas = {};
  for (const e of list) {
    const out = { nota: e.nota, nome: e.name };
    if (e.anchor) out.titulo = e.anchor;
    // (string: o texto; null: não há esse título na nota; sem o campo: a página não chega a mostrar o texto)
    if (e.content !== undefined) out.content = e.content;
    embutidas[e.id] = out;
  }
  return { content, embutidas };
}

module.exports = { publicBody, embedCandidates, publicWithEmbeds, EMBED_DEPTH };
