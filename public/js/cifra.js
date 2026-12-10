/* Markton: notas cifradas com frase-passe. O formato do ficheiro e a cifra estão aqui e só aqui: o browser cifra e
 * decifra (window.MarktonCifra, com WebCrypto), o servidor usa este ficheiro só para reconhecer e validar o formato
 * (nunca vê a frase-passe nem o texto), e os testes usam-no tal como está.
 *
 * Formato, versão 2 (documentado no README, «Notas cifradas»; o modelo de ameaças está no SECURITY.md). O ficheiro
 * continua a ser .md, em texto:
 *
 *   Nota cifrada pelo Markton, versão 2
 *   Só se abre no Markton, com a frase-passe. Não alteres este ficheiro: qualquer mudança impede que se abra.
 *   cifra: AES-256-GCM
 *   chave: PBKDF2-HMAC-SHA256
 *   iteracoes: 600000
 *   sal: <16 bytes em base64>
 *   iv: <12 bytes em base64>
 *   nota: <o caminho da nota, em JSON: "Pasta/Nome">
 *   contador: <inteiro de 1 a 9007199254740991 (MAX_COUNTER), sobe a cada gravação>
 *   <linha vazia>
 *   <texto cifrado seguido da etiqueta GCM de 16 bytes, em base64, em linhas de 76 caracteres>
 *
 * - A chave (256 bits) sai da frase-passe (em UTF-8, normalizada em NFC) por PBKDF2-HMAC-SHA256 com o sal e as
 *   iterações do cabeçalho.
 * - O texto da nota (UTF-8, com as propriedades) é cifrado com AES-256-GCM, com o IV do cabeçalho e, como dados
 *   autenticados (AAD), o cabeçalho todo menos a linha do aviso: a primeira linha e os sete campos, por esta ordem,
 *   separados por "\n" (ver aadOf). Ao abrir, o caminho que entra no AAD é o da nota que se está a abrir, e não o
 *   que o ficheiro diz: um ficheiro só abre no caminho para que foi cifrado (contra a troca de ficheiros entre
 *   notas com a mesma frase-passe), e o contador não se muda sem a chave (contra a reposição de versões antigas,
 *   que a app deteta comparando com o maior contador que o dispositivo já viu).
 * - O caminho segue uma regra única, no servidor e no browser (notePath): o caminho da nota como o Markton o mostra
 *   ("Pasta/Nome", sem ".md"), em Unicode NFC. Maiúsculas e minúsculas contam.
 * - Cada gravação usa um IV novo (aleatório, 96 bits) e o contador seguinte. O sal fica o mesmo enquanto a
 *   frase-passe não mudar, para a chave derivada (que só existe na memória do separador) servir para gravar sem
 *   voltar a pedir a frase-passe.
 * - Uma nota é cifrada só se o ficheiro inteiro for deste formato (isEncrypted lê-o todo). Um texto que apenas
 *   começa pela primeira linha é uma nota normal: grava-se, lê-se e pesquisa-se como texto.
 *
 * Versão 1 (de antes): sem os campos "nota" e "contador", e o AAD é só a primeira linha. Continua a abrir-se, em
 * qualquer caminho, e passa à versão 2 na primeira gravação.
 *
 * Antes de se chamar Markton, a app chamava-se Folha, e os ficheiros que cifrou começam por «Nota cifrada pela Folha,
 * versão 1» ou «… versão 2» (e o aviso diz «Só se abre na Folha»). Continuam a abrir-se: a primeira linha entra no
 * AAD tal como está no ficheiro (LEGACY_PREFIXES). Gravar uma nota dessas (ou cifrá-la de novo) escreve o cabeçalho
 * do Markton.
 */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./i18n.js') : root.MarktonI18n);
  if (node) module.exports = api;
  else root.MarktonCifra = api;
})(typeof self !== 'undefined' ? self : this, (I18N) => {
  'use strict';

  const VERSION = 2; // a versão que se escreve
  const VERSIONS = [1, 2]; // as que se leem
  // O cabeçalho do ficheiro não se traduz: é o formato, igual em todas as línguas (e entra no AAD)
  const PREFIX = 'Nota cifrada pelo Markton, versão '; // i18n: fixo
  const MAGIC = PREFIX + VERSION;
  const MAGIC_V1 = PREFIX + 1;
  // i18n: fixo
  const NOTICE = 'Só se abre no Markton, com a frase-passe. Não alteres este ficheiro: qualquer mudança impede que se abra.';
  // Os cabeçalhos de quando a app se chamava Folha (só se leem; ver no topo), com o aviso que levavam
  // i18n: fixo
  const LEGACY = { 'Nota cifrada pela Folha, versão ': 'Só se abre na Folha, com a frase-passe. Não alteres este ficheiro: qualquer mudança impede que se abra.' };
  const LEGACY_PREFIXES = Object.keys(LEGACY);
  const PREFIXES = [PREFIX, ...LEGACY_PREFIXES];
  const CIPHER = 'AES-256-GCM';
  const KDF = 'PBKDF2-HMAC-SHA256';
  const ITERATIONS = 600000; // o mínimo aceite, e o que se usa ao cifrar
  const MAX_ITERATIONS = 10000000; // um ficheiro adulterado não põe o browser a calcular durante horas
  const SALT_BYTES = 16;
  const IV_BYTES = 12;
  const TAG_BYTES = 16;
  // Um ficheiro cifrado pode ir para um backup ou para um repositório git: quem o tiver pode tentar frases-passe à
  // vontade, sem passar pelo servidor. Por isso o mínimo é 12 caracteres, e a app sugere quatro palavras ao acaso.
  const MIN_PASSPHRASE = 12;
  const FIELDS_V1 = ['cifra', 'chave', 'iteracoes', 'sal', 'iv'];
  const FIELDS = [...FIELDS_V1, 'nota', 'contador']; // versão 2, e a ordem em que entram no AAD
  const MAX_COUNTER = Number.MAX_SAFE_INTEGER; // 9007199254740991: o maior inteiro exato em JavaScript
  const MAX_PATH = 1000; // caracteres do caminho de uma nota (o Markton usa muito menos)

  // code: 'formato' (o ficheiro não é uma nota cifrada válida), 'frase' (frase-passe errada ou ficheiro adulterado),
  // 'chave' (a nota foi cifrada com outra frase-passe), 'caminho' (o ficheiro é de outra nota: foi trocado ou movido
  // fora do Markton), 'indisponivel' (sem WebCrypto) ou 'frase-fraca'
  // A mensagem vem de public/i18n (chave cifra.*), na língua da app; `chave` e `params` ficam no erro para o
  // servidor a poder dar na língua de quem pediu (lib/erro.js, mensagem)
  class CifraError extends Error {
    constructor(code, chave, params = {}) {
      super(I18N.t(chave, params));
      Object.assign(this, { name: 'CifraError', code, chave, params });
    }
  }
  // Ficheiro que não é uma nota cifrada válida: `motivo` é o fim da chave cifra.invalida.*
  const bad = (motivo, params) => new CifraError('formato', 'cifra.invalida.' + motivo, params);

  const subtle = () => {
    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (!c || !c.subtle || typeof c.getRandomValues !== 'function') throw new CifraError('indisponivel', 'cifra.indisponivel');
    return c;
  };
  const available = () => { try { subtle(); return true; } catch { return false; } };

  /* ---------- base64 (estrito: só o alfabeto normal, com o enchimento certo) ---------- */

  const B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
  function fromB64(s) {
    if (typeof s !== 'string' || !B64.test(s)) return null;
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    // (a forma canónica: "QQ==" e não "QR==", que o atob também aceitava)
    return toB64(out) === s ? out : null;
  }
  function toB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  const wrap = (s) => s.replace(/(.{76})/g, '$1\n').replace(/\n$/, '');
  const utf8 = (s) => new TextEncoder().encode(s);

  /* ---------- Formato ---------- */

  // O texto começa como uma nota cifrada? (não diz que o é: uma nota normal pode começar por esta linha)
  const looksEncrypted = (text) => typeof text === 'string' && PREFIXES.some((p) => text.startsWith(p));
  // A primeira linha de um ficheiro da versão `version`: a que o ficheiro tem (`magic`), se for uma das conhecidas, ou a
  // do Markton (ao cifrar)
  const magicOf = ({ version, magic }) => {
    const v = version === 1 ? 1 : VERSION;
    return typeof magic === 'string' && PREFIXES.some((p) => magic === p + v) ? magic : PREFIX + v;
  };

  // O caminho de uma nota, tal como entra no ficheiro cifrado e no AAD: a regra é a mesma no servidor e no browser.
  // É o caminho que o Markton mostra ("Pasta/Nome", sem ".md"), em Unicode NFC (um disco que devolve os nomes
  // decompostos, como o do macOS, dá o mesmo caminho). Maiúsculas e minúsculas contam.
  function notePath(p) {
    if (typeof p !== 'string' || !p) throw new CifraError('caminho', 'cifra.semCaminho');
    const n = p.normalize('NFC');
    if (n.length > MAX_PATH || n.startsWith('/') || n.endsWith('/') || /[\u0000-\u001f\u007f]/.test(n)) throw new CifraError('caminho', 'cifra.caminhoInvalido');
    return n;
  }
  const samePath = (a, b) => typeof a === 'string' && typeof b === 'string' && a.normalize('NFC') === b.normalize('NFC');

  // Lê o ficheiro: { version, iterations, salt, iv, data } (bytes) e, na versão 2, { path, counter }. Estrito: um
  // ficheiro que não seja exatamente deste formato é recusado (CifraError 'formato'), para nunca se tomar texto
  // simples por uma nota cifrada.
  function parse(text) {
    if (!looksEncrypted(text)) throw bad('semCabecalho');
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const v = lines[0].slice(PREFIXES.find((p) => lines[0].startsWith(p)).length);
    const version = v === String(VERSION) ? VERSION : v === '1' ? 1 : 0;
    if (!version) throw bad(/^\d+$/.test(v) ? 'versao' : 'cabecalhoAlterado', { versao: v });
    const magic = lines[0]; // (a da Folha, num ficheiro de antes: entra assim no AAD)
    const names = version === 1 ? FIELDS_V1 : FIELDS;
    const blank = lines.indexOf('');
    if (blank < 0) throw bad('semCorpo');
    const fields = {};
    for (const line of lines.slice(1, blank)) {
      const m = /^([a-z]+): (\S.*)$/.exec(line);
      if (!m) continue; // texto para quem abre o ficheiro (o aviso)
      if (!names.includes(m[1])) throw bad('campoDesconhecido', { campo: m[1] });
      if (m[1] in fields) throw bad('campoRepetido', { campo: m[1] });
      fields[m[1]] = m[2];
    }
    for (const f of names) if (!(f in fields)) throw bad('faltaCampo', { campo: f });
    if (fields.cifra !== CIPHER) throw bad('cifraDesconhecida');
    if (fields.chave !== KDF) throw bad('derivacao');
    if (!/^[1-9]\d{5,7}$/.test(fields.iteracoes)) throw bad('iteracoes');
    const iterations = Number(fields.iteracoes);
    if (iterations < ITERATIONS || iterations > MAX_ITERATIONS) throw bad('iteracoesLimites');
    const salt = fromB64(fields.sal);
    if (!salt || salt.length !== SALT_BYTES) throw bad('sal');
    const iv = fromB64(fields.iv);
    if (!iv || iv.length !== IV_BYTES) throw bad('iv');
    const extra = {};
    if (version >= 2) {
      // o caminho vai em JSON (aspas e escapes: nenhum caráter o confunde com outro campo), na forma canónica
      let p = null;
      try { p = JSON.parse(fields.nota); } catch { p = null; }
      if (typeof p !== 'string' || !p || JSON.stringify(p) !== fields.nota) throw bad('caminho');
      try { if (notePath(p) !== p) throw new Error(); } catch { throw bad('caminho'); }
      if (!/^[1-9]\d{0,15}$/.test(fields.contador) || Number(fields.contador) > MAX_COUNTER) throw bad('contador');
      Object.assign(extra, { path: p, counter: Number(fields.contador) });
    }
    const body = lines.slice(blank + 1);
    while (body.length && body[body.length - 1] === '') body.pop();
    if (!body.length || body.some((l) => !/^[A-Za-z0-9+/=]{1,76}$/.test(l))) throw bad('corpo');
    const data = fromB64(body.join(''));
    if (!data || data.length < TAG_BYTES) throw bad('corpo');
    return { version, magic, iterations, salt, iv, data, ...extra };
  }
  function valid(text) {
    try { parse(text); return true; } catch { return false; }
  }
  // É uma nota cifrada? Só se o ficheiro todo for deste formato: é a única regra, no servidor e no browser. Assim
  // não há meio-termo: um texto que começa pelo cabeçalho mas não é um ficheiro cifrado é texto, e trata-se como tal.
  const isEncrypted = (text) => looksEncrypted(text) && valid(text);

  // As linhas do cabeçalho com os campos (sem o aviso), por ordem: são também, na versão 2, o AAD. A primeira é a do
  // ficheiro (`magic`, ao abrir um da Folha) ou a do Markton
  function headerLines({ version = VERSION, magic, iterations, salt, iv, path, counter }) {
    const lines = [
      magicOf({ version, magic }),
      'cifra: ' + CIPHER,
      'chave: ' + KDF,
      'iteracoes: ' + iterations,
      'sal: ' + toB64(salt),
      'iv: ' + toB64(iv)
    ];
    if (version !== 1) lines.push('nota: ' + JSON.stringify(notePath(path)), 'contador: ' + counter);
    return lines;
  }
  // Os dados autenticados (AAD). Versão 2: o cabeçalho sem o aviso, com o caminho da nota e o contador. Versão 1:
  // só a primeira linha. (A primeira linha é sempre a do ficheiro: a da Folha, num ficheiro de antes.)
  const aadOf = (h) => utf8(h.version === 1 ? magicOf(h) : headerLines(h).join('\n'));

  // (com `magic` da Folha, o ficheiro sai como a Folha o escrevia, com o aviso dela: só os testes o fazem)
  function format(h) {
    const lines = headerLines(h);
    const legacy = LEGACY_PREFIXES.find((p) => lines[0].startsWith(p));
    return [lines[0], legacy ? LEGACY[legacy] : NOTICE, ...lines.slice(1), '', wrap(toB64(h.data)), ''].join('\n');
  }

  /* ---------- Cifra (WebCrypto) ---------- */

  const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

  // A frase-passe de uma nota nova (ou a nova, ao mudar): o que a app exige
  function checkPassphrase(passphrase) {
    if (typeof passphrase !== 'string' || [...passphrase.normalize('NFC')].length < MIN_PASSPHRASE) {
      throw new CifraError('frase-fraca', 'cifra.minimo', { n: MIN_PASSPHRASE });
    }
  }

  // Um aviso simples sobre a força de uma frase-passe, para mostrar enquanto se escreve (não é uma medida exata:
  // só apanha o que é obviamente fraco e aponta para o que é fácil de acertar, quatro palavras ao acaso).
  // { level: 'vazia' | 'curta' | 'fraca' | 'razoavel' | 'forte', text }
  // `t`: o tradutor (por omissão, o da língua da app)
  function strength(passphrase, t = I18N.t) {
    const SUGGEST = t('cifra.sugestao');
    const chars = typeof passphrase === 'string' ? [...passphrase.normalize('NFC')] : [];
    const n = chars.length;
    if (!n) return { level: 'vazia', text: SUGGEST };
    if (n < MIN_PASSPHRASE) {
      const left = MIN_PASSPHRASE - n;
      return { level: 'curta', text: t('cifra.curta', { n: left, sugestao: SUGGEST }) };
    }
    const lower = chars.join('').toLowerCase();
    const codes = [...lower].map((c) => c.codePointAt(0));
    const tokens = lower.split(/[\s\-_.,;:/]+/).filter((w) => [...w].length >= 3);
    const words = new Set(tokens).size; // palavras diferentes
    const classes = [/\p{Ll}/u, /\p{Lu}/u, /\p{N}/u, /[^\p{L}\p{N}\s]/u].filter((re) => re.test(passphrase)).length;
    // o que se adivinha logo: "aaaaaaaaaaaa", "123456789012", "abcabcabcabc", só algarismos, a mesma palavra repetida
    let runs = 0;
    for (let i = 1; i < codes.length; i++) if (Math.abs(codes[i] - codes[i - 1]) <= 1) runs++;
    const obvious = new Set(codes).size < 6 || runs >= (codes.length - 1) * 0.6 || /^\d+$/.test(lower) || /^(.{1,6})\1+$/u.test(lower) || (tokens.length > 1 && words === 1);
    if (obvious) return { level: 'fraca', text: t('cifra.obvia', { sugestao: SUGGEST }) };
    if (words >= 4 || (n >= 16 && classes === 4) || (n >= 20 && (words >= 3 || classes >= 3))) return { level: 'forte', text: t('cifra.forte') };
    if (words === 3 || classes >= 3 || n >= 20) return { level: 'razoavel', text: t('cifra.razoavel') };
    return { level: 'fraca', text: t('cifra.fraca', { sugestao: SUGGEST }) };
  }

  // A chave de uma frase-passe: fica na memória (não se pode exportar) e serve para gravar sem a voltar a pedir
  async function deriveKey(passphrase, salt, iterations = ITERATIONS) {
    const c = subtle();
    if (typeof passphrase !== 'string' || !passphrase) throw new CifraError('frase', 'cifra.escreveFrase');
    const material = await c.subtle.importKey('raw', utf8(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    const key = await c.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    return { key, salt: new Uint8Array(salt), iterations };
  }

  // O contador de uma gravação: inteiro de 1 a MAX_COUNTER
  function checkCounter(n) {
    if (!Number.isSafeInteger(n) || n < 1 || n > MAX_COUNTER) throw new CifraError('formato', 'cifra.contadorInvalido');
    return n;
  }

  // Cifra com uma chave já derivada: IV novo de cada vez, para o caminho `path` da nota e com o contador `counter`
  // (o seguinte ao da última versão). Devolve o ficheiro (texto), sempre na versão 2.
  async function encryptWith(k, plaintext, { path, counter } = {}) {
    const c = subtle();
    if (!k || !k.key) throw new CifraError('chave', 'cifra.semChave');
    if (typeof plaintext !== 'string') throw new CifraError('formato', 'cifra.naoETexto');
    const h = { version: VERSION, iterations: k.iterations, salt: k.salt, path: notePath(path), counter: checkCounter(counter) };
    h.iv = c.getRandomValues(new Uint8Array(IV_BYTES));
    h.data = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv: h.iv, additionalData: aadOf(h), tagLength: TAG_BYTES * 8 }, k.key, utf8(plaintext)));
    return format(h);
  }

  // Cifra com uma frase-passe: sal novo (é assim ao cifrar uma nota e ao mudar a frase-passe). { file, key }
  // `check: false`: a frase-passe é a de uma nota que já existe (ao duplicar), e não se lhe aplica o mínimo de agora
  async function encrypt(plaintext, passphrase, { check = true, path, counter = 1 } = {}) {
    const c = subtle();
    if (check) checkPassphrase(passphrase);
    notePath(path);
    checkCounter(counter);
    const key = await deriveKey(passphrase, c.getRandomValues(new Uint8Array(SALT_BYTES)), ITERATIONS);
    return { file: await encryptWith(key, plaintext, { path, counter }), key };
  }

  // O ficheiro é desta nota? Na versão 2, só se foi cifrado para o caminho `path` (a versão 1 não diz de que nota é)
  function checkPath(parsed, path) {
    if (parsed.version === 1) return;
    const want = notePath(path);
    if (!samePath(parsed.path, want)) {
      throw new CifraError('caminho', 'cifra.outraNota', { caminho: parsed.path });
    }
  }

  async function open(k, parsed, path) {
    let plain;
    // (o caminho que entra no AAD é o da nota que se abre, e não o que o ficheiro diz)
    const aad = aadOf(parsed.version === 1 ? parsed : { ...parsed, path });
    try {
      plain = await subtle().subtle.decrypt({ name: 'AES-GCM', iv: parsed.iv, additionalData: aad, tagLength: TAG_BYTES * 8 }, k.key, parsed.data);
    } catch {
      // O GCM não distingue: a chave não é esta, ou o ficheiro foi alterado
      throw new CifraError('frase', 'cifra.fraseErrada');
    }
    try { return new TextDecoder('utf-8', { fatal: true }).decode(plain); } catch { throw bad('utf8'); }
  }

  // A chave `k` é a deste ficheiro? (o mesmo sal e as mesmas iterações: a mesma frase-passe)
  const sameKey = (k, parsed) => Boolean(k && parsed) && k.iterations === parsed.iterations && sameBytes(k.salt, parsed.salt);

  // Decifra com uma chave já derivada (a nota aberta neste separador), para a nota do caminho `path`.
  // 'caminho' se o ficheiro for de outra nota; 'chave' se a nota já for de outra frase-passe.
  async function decryptWith(k, text, { path } = {}) {
    const parsed = parse(text);
    checkPath(parsed, path);
    if (!sameKey(k, parsed)) throw new CifraError('chave', 'cifra.outraFrase');
    return open(k, parsed, path);
  }

  // Decifra com a frase-passe, para a nota do caminho `path`. { text, key } (a chave serve depois para gravar)
  async function decrypt(text, passphrase, { path } = {}) {
    const parsed = parse(text);
    checkPath(parsed, path); // (antes de derivar a chave: um ficheiro de outra nota nem se tenta)
    const key = await deriveKey(passphrase, parsed.salt, parsed.iterations);
    return { text: await open(key, parsed, path), key };
  }

  // O que o cabeçalho diz (sem decifrar nada): { version, path, counter } (path e counter só na versão 2)
  function info(text) {
    const p = parse(text);
    return { version: p.version, path: p.path ?? null, counter: p.counter ?? 0 };
  }

  return {
    VERSION, VERSIONS, MAGIC, MAGIC_V1, PREFIX, LEGACY_PREFIXES, CIPHER, KDF, ITERATIONS, SALT_BYTES, IV_BYTES, TAG_BYTES, MIN_PASSPHRASE, FIELDS, MAX_COUNTER,
    CifraError, available, isEncrypted, looksEncrypted, parse, valid, format, aadOf, info, notePath, samePath, checkPassphrase, strength,
    encrypt, encryptWith, decrypt, decryptWith, sameKey
  };
});
