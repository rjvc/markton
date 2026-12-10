'use strict';
// Primeiro arranque sem conta: o código de configuração que o servidor escreve nos registos.
//
// Quem chega primeiro a uma instância acabada de publicar não fica com ela: para criar a conta é preciso o código,
// e o código só aparece nos registos do servidor (docker compose logs, o separador de logs no Coolify), que só o
// dono vê. O código:
//  - tem 12 caracteres (3 grupos de 4) de um alfabeto de 32 sem ambiguidades (sem 0, O, 1 nem I): 60 bits,
//    tirados de crypto.randomBytes;
//  - vale 1 hora e serve uma vez: trocado pelo browser que o escreveu por um bilhete (num cookie HttpOnly), que é o
//    que deixa criar a conta;
//  - aguenta no máximo `maxFails` tentativas erradas, venham de onde vierem (o limite global; o limite por rede é o
//    do login, no servidor). Esgotadas, ou passada a hora, sai um código novo nos registos e o antigo deixa de valer;
//  - compara-se em tempo constante (os hashes SHA-256 dos dois, com timingSafeEqual).
// Um bilhete que expire sem a conta criada também dá um código novo (quem o tinha desistiu).
const crypto = require('node:crypto');
const fs = require('node:fs/promises');

const ALFABETO = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 32 símbolos: cada byte & 31 escolhe um, sem enviesamento
const GRUPOS = 3;
const POR_GRUPO = 4;
const TAMANHO = GRUPOS * POR_GRUPO;

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest();
const igual = (a, b) => crypto.timingSafeEqual(sha256(a), sha256(b));

// O código como se escreve: maiúsculas, sem espaços nem hífenes (ABCD-EFGH-JKLM, abcd efgh jklm…)
const normalizar = (s) => String(s ?? '').toUpperCase().replace(/[\s-]/g, '').slice(0, 64);
const agrupar = (s) => s.match(new RegExp(`.{${POR_GRUPO}}`, 'g')).join('-');

function gerarCodigo(random = crypto.randomBytes) {
  return Array.from(random(TAMANHO), (b) => ALFABETO[b & 31]).join('');
}

// log(código, motivo): escreve o código nos registos. motivo: 'inicio' | 'expirou' | 'esgotado' | 'bilhete'
function createSetup({
  now = Date.now,
  random = crypto.randomBytes,
  ttl = 60 * 60 * 1000,
  ticketTtl = 60 * 60 * 1000,
  maxFails = 10,
  log = () => {}
} = {}) {
  let codigo = null; // { valor, criado, falhas }
  let bilhete = null; // { hash, exp }
  let usado = false; // o código atual já foi trocado por um bilhete (até expirar o bilhete)
  let fechado = false; // a conta foi criada: nada disto vale mais

  function novo(motivo) {
    codigo = { valor: gerarCodigo(random), criado: now(), falhas: 0 };
    usado = false;
    log(agrupar(codigo.valor), motivo);
  }

  // Põe em dia o estado com o relógio: o código que expirou e o bilhete que expirou dão um código novo
  function tick() {
    if (fechado) return;
    if (bilhete && bilhete.exp <= now()) { bilhete = null; novo('bilhete'); return; }
    if (codigo && !usado && now() - codigo.criado >= ttl) novo('expirou');
  }

  function start() { if (!codigo && !fechado) novo('inicio'); }

  // Troca o código por um bilhete. Devolve { ok: true, bilhete } ou { ok: false, motivo }:
  // 'errado' | 'expirado' | 'usado' | 'esgotado' | 'fechado'
  function trocar(entrada) {
    if (fechado) return { ok: false, motivo: 'fechado' };
    const expirou = Boolean(codigo && !usado && now() - codigo.criado >= ttl);
    tick(); // (o código que expirou já foi trocado por um novo, que sai nos registos)
    const dado = normalizar(entrada);
    // (compara-se sempre, mesmo sem um código que valha, para o tempo da resposta não dizer em que estado está)
    const vale = Boolean(codigo && !usado && !expirou);
    const certo = igual(dado, vale ? codigo.valor : crypto.randomBytes(16).toString('hex')) && vale;
    if (expirou) return { ok: false, motivo: 'expirado' };
    if (usado) return { ok: false, motivo: 'usado' };
    if (!codigo) return { ok: false, motivo: 'errado' };
    if (!certo) {
      codigo.falhas += 1;
      if (codigo.falhas >= maxFails) { novo('esgotado'); return { ok: false, motivo: 'esgotado' }; }
      return { ok: false, motivo: 'errado' };
    }
    usado = true;
    const valor = crypto.randomBytes(32).toString('base64url');
    bilhete = { hash: sha256(valor), exp: now() + ticketTtl };
    return { ok: true, bilhete: valor, exp: bilhete.exp };
  }

  // O bilhete do browser é o atual e ainda vale?
  function bilheteValido(valor) {
    tick();
    if (fechado || !bilhete || typeof valor !== 'string' || !valor || valor.length > 100) return false;
    return crypto.timingSafeEqual(sha256(valor), bilhete.hash);
  }

  // Gasta o bilhete (de forma síncrona: dois pedidos ao mesmo tempo não o gastam os dois). true se era válido.
  function gastar(valor) {
    if (!bilheteValido(valor)) return false;
    bilhete = null;
    return true;
  }

  // A conta foi criada (ou já existia): o código e o bilhete deixam de valer, para sempre
  function fechar() {
    fechado = true;
    codigo = null;
    bilhete = null;
  }
  // A criação da conta falhou depois de gastar o bilhete (ex.: o disco): volta um código novo, para tentar outra vez
  function reabrir() {
    if (fechado) return;
    novo('bilhete');
  }

  return {
    start, tick, trocar, bilheteValido, gastar, fechar, reabrir,
    ativo: () => !fechado,
    falhas: () => (codigo ? codigo.falhas : 0),
    maxFails, ttl
  };
}

// Depois de a conta existir, o assistente ainda tem dois passos (o segundo fator e o backup), que só a sessão que criou
// a conta faz. O estado fica num ficheiro (.markton-assistente.json), para valer também depois de reiniciar:
//  - { estado: 'aberto', sessao, desde }: a conta acabou de ser criada no assistente, na sessão `sessao` (o jti);
//  - { estado: 'concluido', em }: o último passo foi feito ou saltado.
// Sem o ficheiro (uma conta do ambiente, ou criada no assistente antes desta marca existir), ou com um que não se
// percebe, não há assistente aberto: quem chama trata a conta como concluída.
function createWizardState(file, { now = Date.now } = {}) {
  let atual = null;

  async function load() {
    let j = null;
    try { j = JSON.parse(await fs.readFile(file, 'utf8')); } catch { j = null; }
    const valido = j && ((j.estado === 'aberto' && typeof j.sessao === 'string' && j.sessao) || j.estado === 'concluido');
    atual = valido ? j : null;
  }
  async function write(rec) {
    const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    try {
      await fs.writeFile(tmp, JSON.stringify(rec), { mode: 0o600 });
      await fs.rename(tmp, file);
    } finally {
      await fs.rm(tmp, { force: true });
    }
    atual = rec;
  }

  return {
    load,
    // A conta acabou de ser criada no assistente, nesta sessão
    abrir: (sessao) => write({ estado: 'aberto', sessao: String(sessao), desde: now() }),
    // O último passo foi feito ou saltado: o assistente acabou, para sempre
    concluir: () => write({ estado: 'concluido', em: now() }),
    // O assistente continua para esta sessão (o jti de uma sessão válida)?
    aberto: (sessao) => Boolean(atual && atual.estado === 'aberto' && typeof sessao === 'string' && sessao && atual.sessao === sessao),
    estado: () => (atual ? atual.estado : null)
  };
}

module.exports = { createSetup, createWizardState, gerarCodigo, normalizar, agrupar, ALFABETO, TAMANHO };
