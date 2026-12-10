'use strict';
// Servidor MCP (Model Context Protocol) do Markton, em /mcp: transporte "Streamable HTTP", mensagens JSON-RPC 2.0.
// Sem dependências: cada POST leva uma mensagem (ou um lote) e recebe a resposta em JSON. Não há sessões nem
// fluxos SSE (o servidor nunca toma a iniciativa de falar com o cliente), por isso GET e DELETE dão 405.
// As ferramentas são as operações de lib/notas.js, as mesmas da API REST.

// Versões do protocolo que este servidor fala (a mais recente primeiro)
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

// As instruções para os agentes estão no dicionário (mcp.instrucoes), como os textos das ferramentas (lib/notas.js):
// vão na língua de quem pede (ctx.t; sem Accept-Language, em inglês)
const I18N = require('../public/js/i18n.js');
const { mensagem } = require('./erro');

function createMcp({ notas, version = '1', log = console }) {
  const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const fail = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  const ok = (id, result) => ({ jsonrpc: '2.0', id, result });

  async function callTool(params, ctx) {
    const t = ctx.t || I18N.t;
    const name = params.name;
    if (typeof name !== 'string' || !notas.has(name)) return { rpcError: [INVALID_PARAMS, t('mcp.ferramentaDesconhecida', { nome: String(name).slice(0, 80) })] };
    const args = params.arguments ?? {};
    if (!isObject(args)) return { rpcError: [INVALID_PARAMS, t('mcp.argumentosObjeto')] };
    try {
      const result = await notas.call(name, args, ctx);
      return { content: notas.blocks(name, result).map((text) => ({ type: 'text', text })), isError: false };
    } catch (e) {
      // Um erro da operação (não existe, conflito, só leitura…) vai no resultado, para o modelo o ler e corrigir
      if (!e.status) log.error(e);
      const text = e.status ? mensagem(e, t) + (e.data ? ' ' + JSON.stringify(e.data) : '') : t('erro.interno');
      return { content: [{ type: 'text', text }], isError: true };
    }
  }

  // Uma mensagem: devolve a resposta, ou null se não houver nada a responder (notificações)
  // ctx.t: o tradutor de quem pede (as mensagens de erro, as instruções e as ferramentas vão nessa língua)
  async function handleMessage(msg, ctx = {}) {
    const t = ctx.t || I18N.t;
    if (!isObject(msg) || msg.jsonrpc !== '2.0') return fail(isObject(msg) ? msg.id : null, INVALID_REQUEST, t('erro.pedidoInvalido'));
    // Respostas do cliente a pedidos do servidor: este servidor não faz pedidos, por isso ignora-as
    if (msg.method === undefined && ('result' in msg || 'error' in msg)) return null;
    if (typeof msg.method !== 'string') return fail(msg.id, INVALID_REQUEST, t('erro.pedidoInvalido'));
    if (!('id' in msg)) return null; // notificação (ex.: notifications/initialized)
    const { id, method } = msg;
    if (typeof id !== 'string' && typeof id !== 'number') return fail(null, INVALID_REQUEST, t('erro.pedidoInvalido'));
    const params = msg.params ?? {};
    if (!isObject(params)) return fail(id, INVALID_PARAMS, t('mcp.parametrosInvalidos'));

    if (method === 'initialize') {
      const asked = params.protocolVersion;
      return ok(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'markton', title: 'Markton', version: String(typeof version === 'function' ? version() : version) },
        instructions: t('mcp.instrucoes')
      });
    }
    if (method === 'ping') return ok(id, {});
    if (method === 'tools/list') return ok(id, { tools: notas.tools({ canWrite: ctx.canWrite, t }) });
    if (method === 'tools/call') {
      const r = await callTool(params, ctx);
      return r.rpcError ? fail(id, ...r.rpcError) : ok(id, r);
    }
    return fail(id, METHOD_NOT_FOUND, t('mcp.metodoDesconhecido', { metodo: method.slice(0, 80) }));
  }

  // O corpo de um POST já lido: { status, body } (body undefined = sem corpo)
  async function handle(body, ctx = {}) {
    if (Array.isArray(body)) {
      if (!body.length || body.length > 50) return { status: 400, body: fail(null, INVALID_REQUEST, (ctx.t || I18N.t)('mcp.loteInvalido')) };
      const out = [];
      for (const m of body) { const r = await handleMessage(m, ctx); if (r) out.push(r); }
      return out.length ? { status: 200, body: out } : { status: 202 };
    }
    const r = await handleMessage(body, ctx);
    if (!r) return { status: 202 };
    return { status: r.error && r.error.code === INVALID_REQUEST ? 400 : 200, body: r };
  }

  const parseError = (t = I18N.t) => ({ status: 400, body: fail(null, PARSE_ERROR, t('erro.jsonInvalido')) });

  return { handle, handleMessage, parseError, PROTOCOL_VERSIONS };
}

module.exports = { createMcp, PROTOCOL_VERSIONS };
