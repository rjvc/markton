'use strict';
// Limite de tentativas de login falhadas.
//  - por rede: o IP (em IPv6 o prefixo /64, porque quem ataca tem um /64 inteiro para trocar de endereço);
//  - global: muitas falhas vindas de redes diferentes fecham o login a quem não é conhecido
//    (um dispositivo lembrado ou uma rede com sessão aberta continuam a poder entrar);
//  - códigos do segundo fator: quem chega a este passo já sabe a password, por isso os códigos errados
//    contam para a conta inteira, com bloqueios cada vez mais longos (6 dígitos adivinham-se com tentativas suficientes).
const net = require('node:net');

function expand6(addr) {
  let s = addr;
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (v4) s = s.slice(0, v4.index) + ((Number(v4[1]) << 8) | Number(v4[2])).toString(16) + ':' + ((Number(v4[3]) << 8) | Number(v4[4])).toString(16);
  const parts = s.split('::');
  const head = parts[0] ? parts[0].split(':') : [];
  const tail = parts.length > 1 && parts[1] ? parts[1].split(':') : [];
  const fill = parts.length > 1 ? new Array(Math.max(0, 8 - head.length - tail.length)).fill('0') : [];
  return [...head, ...fill, ...tail].map((h) => parseInt(h, 16) || 0);
}

// A chave de um endereço para o limite: IPv4 inteiro, IPv6 só o /64
function ipKey(ip) {
  let a = String(ip || '').trim().replace(/^\[|\]$/g, '');
  const zone = a.indexOf('%');
  if (zone >= 0) a = a.slice(0, zone);
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a);
  if (mapped) return mapped[1];
  if (!net.isIPv6(a)) return a.toLowerCase();
  return expand6(a).slice(0, 4).map((n) => n.toString(16)).join(':') + '::/64';
}

function createLimiter({
  window = 15 * 60 * 1000,
  perIp = 5,
  global = 50,
  codeMax = 10,
  codeAgain = 5,
  codeLock = 15 * 60 * 1000,
  codeLockMax = 24 * 3600 * 1000,
  now = Date.now
} = {}) {
  const byIp = new Map(); // chave -> { count, first }
  let all = { count: 0, first: 0 };
  // level: quantos bloqueios seguidos já houve (cada um dura o dobro do anterior)
  let code = { count: 0, first: 0, level: 0, until: 0, last: 0 };

  const left = (f, max) => {
    if (!f || f.count < max) return 0;
    const ms = f.first + window - now();
    return ms > 0 ? ms : 0;
  };
  const bump = (f) => {
    const t = now();
    if (!f || t - f.first > window) f = { count: 0, first: t };
    f.count += 1;
    return f;
  };

  // Milissegundos que faltam para poder tentar (0 = pode). known: dispositivo lembrado ou rede com sessão aberta
  function blocked(ip, { known = false } = {}) {
    const own = left(byIp.get(ipKey(ip)), perIp);
    return Math.max(own, known ? 0 : left(all, global));
  }
  // global: false para falhas de quem já tem sessão (confirmar a password nas definições)
  function fail(ip, { global: countGlobal = true } = {}) {
    const k = ipKey(ip);
    byIp.set(k, bump(byIp.get(k)));
    if (countGlobal) all = bump(all);
  }
  function success(ip) { byIp.delete(ipKey(ip)); }
  function remaining(ip) {
    const f = byIp.get(ipKey(ip));
    return Math.max(0, perIp - (f && now() - f.first <= window ? f.count : 0));
  }

  function codeBlocked() {
    const ms = code.until - now();
    return ms > 0 ? ms : 0;
  }
  // Devolve true se esta falha fechou o passo dos códigos
  function codeFail() {
    const t = now();
    if (code.last && t - code.last > codeLockMax) code = { count: 0, first: t, level: 0, until: 0, last: 0 };
    if (t - code.first > window && !code.level) { code.count = 0; code.first = t; }
    code.count += 1;
    code.last = t;
    if (code.count < (code.level ? codeAgain : codeMax)) return false;
    code.until = t + Math.min(codeLock * 2 ** code.level, codeLockMax);
    code.level += 1;
    code.count = 0;
    code.first = t;
    return true;
  }
  function codeSuccess() { code = { count: 0, first: 0, level: 0, until: 0, last: 0 }; }

  function sweep() {
    const t = now();
    for (const [k, f] of byIp) if (t - f.first > window) byIp.delete(k);
  }

  return { blocked, fail, success, remaining, codeBlocked, codeFail, codeSuccess, sweep, size: () => byIp.size };
}

// Limite de taxa: no máximo `max` pedidos por janela, por chave (a API conta por token).
function createRate({ max = 120, window = 60 * 1000, now = Date.now } = {}) {
  const hits = new Map(); // chave -> { count, start }

  // 0 = pode (e conta `n`: um pedido, as mensagens de um lote, os bytes de um corpo); senão, os milissegundos que
  // faltam para poder (nada é contado)
  function take(key, n = 1) {
    const t = now();
    let h = hits.get(key);
    if (!h || t - h.start >= window) { h = { count: 0, start: t }; hits.set(key, h); }
    if (h.count + n > max) return h.start + window - t;
    h.count += n;
    return 0;
  }
  function sweep() {
    const t = now();
    for (const [k, h] of hits) if (t - h.start >= window) hits.delete(k);
  }

  return { take, sweep, max, window, size: () => hits.size };
}

module.exports = { createLimiter, createRate, ipKey };
