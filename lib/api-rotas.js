'use strict';
// As rotas da API REST (/api/v1). Cada uma liga um método e um caminho a uma operação do registo de lib/notas.js
// e diz de onde vem cada argumento. O servidor encaminha os pedidos por esta tabela, e a documentação (a página
// «API e MCP» da app e /api/v1/openapi.json, em lib/openapi.js) é gerada a partir dela: uma rota nova entra aqui
// uma vez e fica nos três sítios. Um teste falha se uma operação do registo não tiver rota.
//
//   method, path   o pedido; o caminho vem depois de /api/v1. {path} é o caminho de uma nota num só segmento,
//                  codificado ("Trabalho/Plano" → "Trabalho%2FPlano")
//   op             a operação de lib/notas.js que a rota chama
//   query          argumentos que vêm do endereço: ['folder'] ou { q: 'query' } (nome no endereço → argumento).
//                  Um argumento que é um objeto vem em pares «chave:valor», um por cada vez que o parâmetro
//                  aparece: ?property=estado:ativo&property=pago:true → properties: { estado: 'ativo', pago: 'true' }
//   body           argumentos que vêm do corpo, em JSON
//   fixed          argumentos fixos desta rota (ex.: { mode: 'replace' })
//   defaults       valor de um argumento quando não vem no pedido
//   required       argumentos obrigatórios nesta rota (por omissão, os obrigatórios da operação)
//   status         código da resposta (200 por omissão); uma função recebe o resultado
//   statuses       os códigos possíveis, quando `status` é uma função (para a documentação)
//   maxBody        limite do corpo em bytes (por omissão, o de uma nota)
//   id             identificador único (operationId no OpenAPI); por omissão, o nome da operação
//   summary, description   chaves do dicionário (public/i18n); por omissão, o título e a descrição da operação
//   errors         erros próprios desta rota, além dos comuns: { 409: 'chave do dicionário' }
//   (o exemplo de uma rota, quando o da operação não serve, está em lib/api-exemplos.js, ROTAS, pelo id da rota)
//   special        rotas que não são operações sobre as notas: 'info' (confirma o token) e 'openapi'

const ROUTES = [
  { id: 'check_token', method: 'GET', path: '/', special: 'info', summary: 'api.rota.checkToken.resumo', description: 'api.rota.checkToken.desc' },
  { id: 'openapi', method: 'GET', path: '/openapi.json', special: 'openapi', summary: 'api.rota.openapi.resumo', description: 'api.rota.openapi.desc' },
  { method: 'GET', path: '/search', op: 'search_notes', query: { q: 'query', space: 'space', limit: 'limit' }, defaults: { query: '' }, required: ['query'] },
  { method: 'GET', path: '/notes', op: 'list_notes', query: { space: 'space', folder: 'folder', tag: 'tag', property: 'properties', limit: 'limit', offset: 'offset' } },
  { method: 'POST', path: '/notes', op: 'create_note', query: ['space'], body: ['path', 'content'], status: 201, errors: { 409: 'api.rota.createNote.erro409' } },
  { method: 'GET', path: '/notes/{path}', op: 'read_note', query: ['space'] },
  {
    id: 'replace_note', method: 'PUT', path: '/notes/{path}', op: 'update_note', query: ['space'], body: ['content', 'baseUpdated'], fixed: { mode: 'replace' },
    required: ['content', 'baseUpdated'], summary: 'api.rota.replaceNote.resumo', description: 'api.rota.replaceNote.desc', errors: { 409: 'api.rota.replaceNote.erro409' }
  },
  {
    id: 'append_note', method: 'POST', path: '/notes/{path}/append', op: 'update_note', query: ['space'], body: ['content', 'baseUpdated'], fixed: { mode: 'append' },
    summary: 'api.rota.appendNote.resumo', description: 'api.rota.appendNote.desc', errors: { 409: 'api.rota.appendNote.erro409' }
  },
  { method: 'DELETE', path: '/notes/{path}', op: 'move_to_trash', query: ['space'] },
  { method: 'GET', path: '/notes/{path}/backlinks', op: 'backlinks', query: ['space'] },
  { method: 'GET', path: '/tags', op: 'list_tags', query: ['space'] },
  { method: 'GET', path: '/spaces', op: 'list_spaces' },
  { method: 'GET', path: '/tasks', op: 'list_tasks', query: ['space', 'status', 'tag', 'folder', 'from', 'to', 'limit', 'offset'] },
  {
    method: 'POST', path: '/tasks/complete', op: 'complete_task', query: ['space'], body: ['path', 'line', 'text', 'done'], maxBody: 64 * 1024,
    errors: { 404: 'api.rota.completeTask.erro404', 409: 'api.rota.completeTask.erro409' }
  },
  {
    id: 'read_daily_note', method: 'GET', path: '/daily', op: 'daily_note', query: ['space', 'date'],
    summary: 'api.rota.readDaily.resumo', description: 'api.rota.readDaily.desc', errors: { 404: 'api.rota.readDaily.erro404' }
  },
  {
    id: 'create_daily_note', method: 'POST', path: '/daily', op: 'daily_note', query: ['space'], body: ['date'], fixed: { create: true },
    status: (r) => (r.created ? 201 : 200), statuses: [200, 201], summary: 'api.rota.createDaily.resumo', description: 'api.rota.createDaily.desc'
  }
];

const { httpError } = require('./erro');

const segments = (p) => p.split('/').filter(Boolean);
const isParam = (s) => s.startsWith('{') && s.endsWith('}');
const entries = (map) => (Array.isArray(map) ? map.map((k) => [k, k]) : Object.entries(map || {}));
// ['estado:ativo', 'pago:true'] -> { estado: 'ativo', pago: 'true' } (um pedido mal escrito é um erro 400)
function pairs(name, items) {
  const out = {};
  for (const item of items) {
    const i = item.indexOf(':');
    const key = i < 0 ? '' : item.slice(0, i).trim();
    if (!key) throw httpError(400, 'erro.parChaveValor', { nome: name });
    // (defineProperty: uma chave "__proto__" é uma chave como as outras)
    Object.defineProperty(out, key, { value: item.slice(i + 1).trim(), enumerable: true, configurable: true, writable: true });
  }
  return out;
}

// As rotas prontas a usar: `notas` é o registo de operações (lib/notas.js), que dá o tipo de cada argumento
function createRoutes(notas, routes = ROUTES) {
  const schemas = new Map(notas.tools({ canWrite: true }).map((t) => [t.name, t.inputSchema]));
  const list = routes.map((r) => {
    const segs = segments(r.path);
    return {
      ...r,
      id: r.id || r.op,
      segs,
      params: segs.filter(isParam).map((s) => s.slice(1, -1)),
      query: entries(r.query).map(([name, arg]) => ({ name, arg })),
      body: entries(r.body).map(([name, arg]) => ({ name, arg })),
      hasBody: Boolean(r.body)
    };
  });

  // O que serve um pedido: { route, params } | { allow } (o caminho existe, o método não) | null.
  // `parts` são os segmentos depois de /api/v1, ainda codificados. Um segmento fixo ganha a um {parâmetro}.
  function match(method, parts) {
    let best = null;
    const allow = new Set();
    for (const r of list) {
      if (r.segs.length !== parts.length) continue;
      const params = {};
      let fixed = 0;
      const ok = r.segs.every((s, i) => {
        if (isParam(s)) { params[s.slice(1, -1)] = parts[i]; return true; }
        fixed++;
        return s === parts[i];
      });
      if (!ok) continue;
      allow.add(r.method);
      if (r.method === method && (!best || fixed > best.fixed)) best = { route: r, params, fixed };
    }
    if (best) return { route: best.route, params: best.params };
    return allow.size ? { allow: [...allow] } : null;
  }

  // Os argumentos da operação: do corpo, do endereço (com os números e os sim/não convertidos, pelo esquema),
  // do caminho e os fixos da rota. O que não vier fica por indicar, e a operação decide.
  function args(route, { params = {}, query = new URLSearchParams(), body = {} } = {}) {
    const props = (schemas.get(route.op) || {}).properties || {};
    const out = { ...(route.defaults || {}) };
    for (const { name, arg } of route.body) if (body[name] !== undefined) out[arg] = body[name];
    for (const { name, arg } of route.query) {
      if (!query.has(name)) continue;
      const v = query.get(name);
      const type = (props[arg] || {}).type;
      if (type === 'object') { out[arg] = pairs(name, query.getAll(name)); continue; }
      out[arg] = type === 'integer' || type === 'number' ? Number(v) : type === 'boolean' && (v === 'true' || v === 'false') ? v === 'true' : v;
    }
    return { ...out, ...params, ...(route.fixed || {}) };
  }

  const status = (route, result) => (typeof route.status === 'function' ? route.status(result) : route.status || 200);

  return { list, match, args, status };
}

module.exports = { createRoutes, ROUTES };
