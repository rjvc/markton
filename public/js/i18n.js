/* Markton: a tradução da interface (inglês e português de Portugal). O mesmo ficheiro serve o browser
 * (window.MarktonI18n) e o servidor (require), que traduz as páginas de login e das partilhas públicas e as mensagens
 * de erro na língua de quem pede.
 *
 * Os textos estão em public/i18n/en.js e public/i18n/pt-PT.js, um ficheiro por língua, com as mesmas chaves
 * (test/unit/i18n.test.js falha se uma chave faltar numa delas). Cada texto é uma frase ou, quando depende de um
 * número, um objeto com as formas do plural: { one, other } (e, se for preciso, zero: o texto para 0). A forma
 * escolhe-se com Intl.PluralRules pelo parâmetro n:
 *   t('lista.notas', { n: 3 })  ->  "3 notes" / "3 notas"
 * Os parâmetros entram no texto por {nome}; um número é formatado na língua (1 234 / 1,234).
 *
 * A língua: a escolhida nas Definições (Automática, English, Português; fica no localStorage e num cookie, para o
 * servidor a saber) ou, em Automática, a do browser (navigator.languages; nas páginas do servidor, Accept-Language):
 * pt-* dá pt-PT e tudo o resto dá en. Mudar de língua recarrega a app.
 *
 * O que se grava nas notas (propriedades, nomes da nota do dia, o cabeçalho das notas cifradas) nunca passa por
 * aqui: não muda com a língua. */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = node
    ? factory({ en: require('../i18n/en.js'), 'pt-PT': require('../i18n/pt-PT.js') }, null)
    : factory(root.MarktonTextos || {}, root);
  if (node) module.exports = api;
  else root.MarktonI18n = api;
})(typeof self !== 'undefined' ? self : this, (TEXTOS, browser) => {
  'use strict';

  const LINGUAS = ['en', 'pt-PT'];
  const POR_OMISSAO = 'en';
  // O nome de cada língua na própria língua (o seletor das Definições mostra-os assim nas duas)
  const NOMES = { en: 'English', 'pt-PT': 'Português' }; // i18n: fixo
  // O primeiro dia da semana (0 = domingo, 1 = segunda), como no getDay(). Em inglês segue o Intl ('en' é o inglês
  // dos EUA: domingo). Em português fica a segunda-feira, como nos calendários portugueses e como a app sempre teve
  // (os dados do CLDR dão domingo para Portugal).
  const PRIMEIRO_DIA = { en: 0, 'pt-PT': 1 };

  // 'pt', 'pt-BR', 'PT-pt'… -> 'pt-PT'; 'en-GB', 'fr'… -> 'en'; o que não for uma língua -> null
  function normalizar(tag) {
    const s = String(tag ?? '').trim().toLowerCase();
    if (!/^[a-z]{2,3}(-[a-z0-9]{1,8})*$/.test(s)) return null;
    return s === 'pt' || s.startsWith('pt-') ? 'pt-PT' : 'en';
  }
  // A língua da app a partir das línguas preferidas do browser (por ordem): conta só a primeira
  function escolher(lista) {
    for (const tag of Array.isArray(lista) ? lista : [lista]) {
      const l = normalizar(tag);
      if (l) return l;
    }
    return POR_OMISSAO;
  }
  // As línguas de um cabeçalho Accept-Language, da preferida para a menos preferida
  function doAcceptLanguage(header) {
    const itens = String(header || '').split(',').slice(0, 30).map((parte, i) => {
      const [tag, ...params] = parte.trim().split(';');
      const q = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)).find(Boolean);
      return { tag: tag.trim(), q: q ? Number(q[1]) : 1, i };
    }).filter((x) => x.tag && x.tag !== '*' && x.q > 0);
    itens.sort((a, b) => b.q - a.q || a.i - b.i);
    return escolher(itens.map((x) => x.tag));
  }
  // Uma escolha guardada ('en', 'pt-PT'); 'auto' ou outra coisa qualquer dá null
  const escolhida = (v) => (LINGUAS.includes(v) ? v : null);
  const COOKIE = 'markton-lingua';
  // A língua de um pedido ao servidor: a do cookie (escolhida nas Definições) ou a do Accept-Language
  function doPedido(headers = {}) {
    const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]*)').exec(String(headers.cookie || ''));
    let v = null;
    try { v = m && escolhida(decodeURIComponent(m[1])); } catch { v = null; }
    return v || doAcceptLanguage(headers['accept-language']);
  }

  const vazio = Object.freeze({});
  const instancias = new Map();

  // O tradutor de uma língua: t (os textos) e os formatos de datas e números dessa língua
  function criar(lingua) {
    lingua = escolhida(lingua) || POR_OMISSAO;
    if (instancias.has(lingua)) return instancias.get(lingua);
    const dic = TEXTOS[lingua] || vazio;
    const base = TEXTOS[POR_OMISSAO] || vazio;
    const regras = new Intl.PluralRules(lingua);
    const cache = new Map();
    const formato = (Tipo, opcoes) => {
      const k = Tipo.name + JSON.stringify(opcoes || {});
      if (!cache.has(k)) cache.set(k, new Tipo(lingua, opcoes));
      return cache.get(k);
    };
    const numero = (n, opcoes) => formato(Intl.NumberFormat, opcoes).format(n);

    function t(chave, p = vazio) {
      let v = Object.hasOwn(dic, chave) ? dic[chave] : Object.hasOwn(base, chave) ? base[chave] : null;
      if (v === null) return chave;
      if (typeof v === 'object') {
        const n = Number(p.n);
        v = n === 0 && v.zero != null ? v.zero : v[regras.select(Number.isFinite(n) ? n : 0)] ?? v.other;
      }
      return String(v).replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(p, k)
        ? (typeof p[k] === 'number' ? numero(p[k]) : String(p[k]))
        : m));
    }

    const tr = {
      lingua,
      t,
      // A chave existe? (nesta língua ou na de omissão)
      tem: (chave) => Object.hasOwn(dic, chave) || Object.hasOwn(base, chave),
      numero,
      // Datas e horas: `opcoes` como no Intl.DateTimeFormat
      data: (valor, opcoes) => formato(Intl.DateTimeFormat, opcoes).format(valor instanceof Date ? valor : new Date(valor)),
      // "há 5 minutos", "amanhã"…: como no Intl.RelativeTimeFormat (numeric: 'auto')
      relativo: (n, unidade) => formato(Intl.RelativeTimeFormat, { numeric: 'auto' }).format(n, unidade),
      // Lista "a, b e c"
      lista: (itens, tipo = 'conjunction') => formato(Intl.ListFormat, { type: tipo }).format(itens.map(String)),
      collator: (opcoes = { sensitivity: 'base', numeric: true }) => formato(Intl.Collator, opcoes),
      primeiroDia: PRIMEIRO_DIA[lingua] ?? 0,
      // Os nomes dos dias da semana (0 = domingo) e dos meses (0 = janeiro), no formato pedido ('long', 'short', 'narrow')
      diasDaSemana: (estilo = 'long') => Array.from({ length: 7 }, (_, i) => formato(Intl.DateTimeFormat, { weekday: estilo, timeZone: 'UTC' }).format(Date.UTC(2023, 0, 1 + i))),
      meses: (estilo = 'long') => Array.from({ length: 12 }, (_, i) => formato(Intl.DateTimeFormat, { month: estilo, timeZone: 'UTC' }).format(Date.UTC(2023, i, 15)))
    };
    instancias.set(lingua, tr);
    return tr;
  }

  // Escapa um texto para HTML
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Os atributos que se traduzem: data-i18n-title="chave" põe title="…", e assim por diante
  const ATRIBUTOS = ['title', 'aria-label', 'placeholder', 'alt', 'content'];

  // No servidor: traduz uma página HTML (login, partilha pública, a app). Muda o lang do <html>, preenche os
  // elementos vazios com data-i18n="chave" e junta os atributos de data-i18n-title="chave" e afins. No browser,
  // aplicar() faz o mesmo no DOM (e volta a fazê-lo se a língua escolhida for outra).
  function localizar(html, lingua) {
    const { t } = criar(lingua);
    return String(html)
      .replace(/<html\b([^>]*?)\slang="[^"]*"/, (m, antes) => `<html${antes} lang="${lingua}"`)
      .replace(/(<([a-z][a-z0-9]*)\b[^>]*?\sdata-i18n="([^"]+)"[^>]*>)(<\/\2>)/g, (m, abre, tag, chave, fecha) => abre + esc(t(chave)) + fecha)
      .replace(new RegExp('\\sdata-i18n-(' + ATRIBUTOS.join('|') + ')="([^"]+)"', 'g'), (m, attr, chave) => `${m} ${attr}="${esc(t(chave))}"`);
  }

  const api = { LINGUAS, POR_OMISSAO, NOMES, COOKIE, normalizar, escolher, doAcceptLanguage, doPedido, criar, localizar, esc };

  if (!browser) {
    // No servidor, o tradutor por omissão é o inglês; quem responde a um pedido usa criar(doPedido(req.headers))
    return Object.assign(api, criar(POR_OMISSAO), { criar });
  }

  /* ---------- No browser ---------- */

  const CHAVE = 'markton:lingua';
  // A escolha das Definições: 'auto', 'en' ou 'pt-PT'
  function preferencia() {
    try { return escolhida(localStorage.getItem(CHAVE)) || 'auto'; } catch {
      // sem localStorage (bloqueado): vale o cookie, para o browser e o servidor não discordarem
      const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]*)').exec(document.cookie || '');
      return (m && escolhida(m[1])) || 'auto';
    }
  }
  const doBrowser = () => escolher(navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]);
  // O cookie leva a escolha ao servidor (Automática: sem cookie, o servidor usa o Accept-Language)
  function escreverCookie(escolha) {
    try {
      document.cookie = escolhida(escolha)
        ? `${COOKIE}=${escolha}; Path=/; Max-Age=34560000; SameSite=Lax`
        : `${COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
    } catch { /* sem cookies */ }
  }
  // Guarda a escolha ('auto', 'en' ou 'pt-PT'); quem chama recarrega a página
  function guardar(escolha) {
    try {
      if (escolhida(escolha)) localStorage.setItem(CHAVE, escolha);
      else localStorage.removeItem(CHAVE);
    } catch { /* sem armazenamento */ }
    escreverCookie(escolha);
  }

  const pref = preferencia();
  // O cookie acompanha sempre a escolha guardada (ex.: depois de limpar os cookies)
  const temCookie = new RegExp('(?:^|;\\s*)' + COOKIE + '=' + (escolhida(pref) || '')).test(document.cookie || '');
  if (escolhida(pref) ? !temCookie : new RegExp('(?:^|;\\s*)' + COOKIE + '=').test(document.cookie || '')) escreverCookie(pref);
  const atual = criar(escolhida(pref) || doBrowser());
  document.documentElement.lang = atual.lingua;

  // Traduz os elementos de `raiz` com data-i18n (o texto) e data-i18n-title, -aria-label, -placeholder, -alt, -content
  function aplicar(raiz = document) {
    const { t } = atual;
    for (const n of raiz.querySelectorAll('[data-i18n]')) n.textContent = t(n.dataset.i18n);
    for (const attr of ATRIBUTOS) {
      for (const n of raiz.querySelectorAll(`[data-i18n-${attr}]`)) n.setAttribute(attr, t(n.getAttribute('data-i18n-' + attr)));
    }
  }

  return Object.assign(api, atual, { criar, preferencia, guardar, aplicar, doBrowser });
});
