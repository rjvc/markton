'use strict';
// Erros com estado HTTP e a mensagem por chave (public/i18n): o texto escolhe-se na língua de quem pediu, ao
// responder (server.js, a API e o MCP). A mensagem do Error fica em inglês, para os registos e para quem não
// tem língua (scripts). `chave` pode ser também uma função (t) => texto, para mensagens montadas noutro sítio
// (ex.: public/js/espacos.js).
const I18N = require('../public/js/i18n.js');

const texto = (chave, params, t) => (typeof chave === 'function' ? chave(t) : t(chave, params));

function httpError(status, chave, params = {}) {
  return Object.assign(new Error(texto(chave, params, I18N.t)), { status, chave, params });
}
// A mensagem de um erro numa língua: `t` é o tradutor de quem pediu (I18N.criar(lingua).t)
const mensagem = (err, t) => (err && err.chave ? texto(err.chave, err.params, t) : err && err.message);

module.exports = { httpError, mensagem };
