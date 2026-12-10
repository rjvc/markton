'use strict';
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { httpError } = require('./erro');
// Procurar e substituir em todas as notas: o padrão (texto ou expressão regular) e a substituição.

const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bad = (chave, params) => httpError(400, chave, params);
const MAX_RESULTS = 300; // notas mostradas na pré-visualização
const MAX_DOC = 5 * 1024 * 1024; // uma nota maior do que isto já não se conseguia gravar no editor
const tooBig = (p) => bad('erro.substituir.grande', { nota: p });

/**
 * { find, regex, caseSensitive, wholeWord } -> RegExp global (lança erro 400 se for inválida)
 */
function buildMatcher({ find, regex = false, caseSensitive = false, wholeWord = false }) {
  const f = String(find || '');
  if (!f) throw bad('erro.substituir.vazio');
  if (f.length > 500) throw bad('erro.substituir.longo');
  let src = regex ? f : escRe(f);
  if (wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
  let re;
  try {
    re = new RegExp(src, 'gu' + (caseSensitive ? '' : 'i'));
  } catch (e) {
    throw bad('erro.substituir.regex', { motivo: String(e.message).replace(/^Invalid regular expression: /, '') });
  }
  // Uma expressão que aceita texto vazio inseria a substituição entre todas as letras
  if (re.test('')) throw bad('erro.substituir.vazia');
  re.lastIndex = 0;
  return re;
}

// O texto que substitui uma ocorrência ($1, $& … só com expressão regular)
function replacer(re, replacement, regex) {
  const rep = String(replacement ?? '');
  if (!regex) return () => rep;
  const one = new RegExp(re.source, re.flags.replace('g', ''));
  return (m) => m.replace(one, rep);
}

function replaceIn(text, re, replacement, regex) {
  const to = replacer(re, replacement, regex);
  let count = 0;
  const out = text.replace(re, (m) => { count++; return to(m); });
  return { text: out, count };
}

// Até `max` ocorrências, com o bocado da linha à volta: { line, before, match, to, after }
function previews(text, re, replacement, regex, max = 3) {
  const to = replacer(re, replacement, regex);
  const out = [];
  for (const m of text.matchAll(re)) {
    if (out.length >= max) break;
    const a = m.index;
    const b = a + m[0].length;
    const ls = text.lastIndexOf('\n', a - 1) + 1;
    let le = text.indexOf('\n', b);
    if (le < 0) le = text.length;
    const from = Math.max(ls, a - 50);
    const until = Math.min(le, b + 50);
    out.push({
      line: text.slice(0, a).split('\n').length,
      before: (from > ls ? '…' : '') + text.slice(from, a),
      match: m[0],
      to: to(m[0]),
      after: text.slice(b, until) + (until < le ? '…' : '')
    });
  }
  return out;
}

const countIn = (text, re) => [...text.matchAll(re)].length;

/**
 * O trabalho todo de um pedido, sem tocar no disco. docs: [{ path, content }]
 * Devolve só as notas com ocorrências: { path, count, previews } ou, com `apply`, { path, count, text }.
 */
function compute(opts, docs, apply) {
  const re = buildMatcher(opts);
  const out = [];
  for (const d of docs) {
    const count = countIn(d.content, re);
    if (!count) continue;
    if (apply) {
      // cada ocorrência tem pelo menos um carácter: com texto simples sabe-se o tamanho máximo antes de substituir
      if (!opts.regex && d.content.length + count * (String(opts.replace ?? '').length - 1) > MAX_DOC) throw tooBig(d.path);
      let text;
      try { text = replaceIn(d.content, re, opts.replace, opts.regex).text; } catch (e) { throw e instanceof RangeError ? tooBig(d.path) : e; }
      if (Buffer.byteLength(text) > MAX_DOC) throw tooBig(d.path);
      out.push({ path: d.path, count, text });
    } else {
      out.push({ path: d.path, count, previews: previews(d.content, re, opts.replace, opts.regex) });
      if (out.length >= MAX_RESULTS) break;
    }
  }
  return out;
}

// Uma expressão regular escrita por quem usa a app pode demorar um tempo exponencial ("(a+)+$"). O servidor só
// tem um fio de execução: se a corresse nele, ninguém era atendido entretanto. Por isso corre num fio à parte,
// com um prazo: passado o prazo o fio é terminado (o V8 consegue parar uma expressão a meio) e o pedido dá
// erro 400. Corre uma de cada vez; as seguintes esperam, e a partir de MAX_WAITING são recusadas.
const WORKER = path.join(__dirname, 'substituir-worker.js');
const MAX_WAITING = 4;
let running = false;
const waiting = [];

function runInWorker(job, { ms = 2000, memoryMb = 256 } = {}) {
  return new Promise((resolve, reject) => {
    const start = () => {
      running = true;
      let settled = false;
      const worker = new Worker(WORKER, { workerData: job, resourceLimits: { maxOldGenerationSizeMb: memoryMb } });
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        worker.terminate();
        running = false;
        const next = waiting.shift();
        if (next) next();
        fn(value);
      };
      const timer = setTimeout(() => finish(reject, bad('erro.substituir.lenta')), ms);
      worker.once('message', (m) => (m.error ? finish(reject, httpError(m.error.status, m.error.chave, m.error.params)) : finish(resolve, m.result)));
      worker.once('error', (e) => finish(reject, e && e.code === 'ERR_WORKER_OUT_OF_MEMORY'
        ? bad('erro.substituir.memoria')
        : e));
      worker.once('exit', () => finish(reject, httpError(500, 'erro.substituir.parou')));
    };
    if (!running) start();
    else if (waiting.length < MAX_WAITING) waiting.push(start);
    else reject(httpError(429, 'erro.substituir.espera'));
  });
}

module.exports = { buildMatcher, replaceIn, previews, countIn, compute, runInWorker };
