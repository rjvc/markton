'use strict';
// A documentação da API dos agentes, gerada do que o servidor realmente serve: o registo de operações
// (lib/notas.js: nome, descrição e esquema de cada uma), a tabela das rotas REST (lib/api-rotas.js) e os
// exemplos (lib/api-exemplos.js). Daqui sai /api/v1/openapi.json (OpenAPI 3.1), que é também o que a página
// «API e MCP» da app lê para mostrar a referência: as ferramentas MCP vão na extensão "x-markton".
// Uma operação ou uma rota nova aparece nos dois sítios sem mais nada.
// Os textos (resumos, descrições, erros) estão no dicionário (public/i18n) e os exemplos nas duas línguas
// (lib/api-exemplos.js): o documento sai na língua de quem o pede (sem Accept-Language, em inglês).
const I18N = require('../public/js/i18n.js');
const { exemplos } = require('./api-exemplos');

const TOKEN_VAR = '$MARKTON_TOKEN'; // nos exemplos curl, o token vem de uma variável do terminal

// Os erros da API: o que querem dizer e o que fazer (api.erro.<código>.titulo, .significa e .resolver no dicionário).
// `text` é um exemplo da mensagem que vem em "error": [chave, parâmetros].
const ERRORS = [
  { status: 400, key: 'PedidoInvalido', text: ['erro.falta', { campo: 'content' }] },
  { status: 401, key: 'SemToken', text: ['erro.tokenInvalido'] },
  { status: 403, key: 'SoLeitura', text: ['erro.tokenSoLeitura'] },
  { status: 404, key: 'NaoExiste', text: ['erro.documentoNaoEncontrado'] },
  { status: 405, key: 'MetodoErrado', text: ['erro.metodoNaoPermitido'] },
  { status: 409, key: 'Conflito', text: ['erro.notaMudou'], extra: { updated: 1796643000789.25 } },
  { status: 413, key: 'DemasiadoGrande', text: ['erro.documentoGrande'] },
  { status: 415, key: 'TipoErrado', text: ['erro.tipoNaoSuportado'] },
  { status: 429, key: 'DemasiadosPedidos', text: ['erro.demasiadosPedidosToken', { max: 120, segundos: (t) => t('erro.segundos', { n: 12 }) }] }
];
const ERROR_BY_STATUS = new Map(ERRORS.map((e) => [e.status, e]));
// Um erro com os textos numa língua
function errorIn(e, t) {
  const [chave, params = {}] = e.text;
  const p = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === 'function' ? v(t) : v]));
  return { ...e, title: t(`api.erro.${e.status}.titulo`), meaning: t(`api.erro.${e.status}.significa`), fix: t(`api.erro.${e.status}.resolver`), message: t(chave, p) };
}

// Os grupos das rotas (pelo primeiro segmento do caminho): a chave do nome no dicionário (e .desc, a descrição)
const GROUPS = { '': 'api.grupo.ligacao', notes: 'api.grupo.notas', search: 'api.grupo.pesquisa', tags: 'api.grupo.etiquetas', tasks: 'api.grupo.tarefas', daily: 'api.grupo.diario', spaces: 'api.grupo.espacos' };
const groupOf = (route, t) => {
  const first = route.special ? '' : route.segs[0] || '';
  const k = GROUPS[first];
  return k ? [t(k), t(k + '.desc')] : [first.charAt(0).toUpperCase() + first.slice(1), ''];
};

// O esquema de um argumento sem a descrição (que no OpenAPI vai ao lado)
const bare = (prop = {}) => { const { description, ...rest } = prop; return rest; };
const shellQuote = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

// O que o registo diz de cada operação. As de escrita e os argumentos de escrita saem da diferença entre o que
// um token só de leitura vê e o que vê um de leitura e escrita (o registo não precisa de mais nada para isto).
function describeTools(notas, tr = I18N.t) {
  const read = new Map(notas.tools({ canWrite: false, t: tr }).map((t) => [t.name, t]));
  return notas.tools({ canWrite: true, t: tr }).map((t) => {
    const r = read.get(t.name);
    const props = Object.keys(t.inputSchema.properties || {});
    return {
      name: t.name,
      title: t.title,
      description: t.description,
      write: !r,
      writeArgs: r ? props.filter((k) => !(k in (r.inputSchema.properties || {}))) : [],
      destructive: Boolean(t.annotations && t.annotations.destructiveHint),
      inputSchema: t.inputSchema
    };
  });
}

// O exemplo de uma rota: o seu, ou o da operação se servir para esta rota (os argumentos fixos têm de bater)
function routeExample(route, { EXAMPLES, ROTAS }) {
  if (ROTAS[route.id]) return ROTAS[route.id];
  const ex = EXAMPLES[route.op];
  if (!ex) return {};
  const fits = Object.entries(route.fixed || {}).every(([k, v]) => !(k in ex.args) || ex.args[k] === v);
  return fits ? ex : {};
}

// Um argumento que é um objeto vai no endereço em pares «chave:valor», um por cada vez que o parâmetro aparece
// (lib/api-rotas.js): { estado: 'ativo' } -> ['estado:ativo']
const isObjectArg = (schema) => Boolean(schema) && schema.type === 'object';
const queryValues = (schema, value) => (isObjectArg(schema) ? Object.entries(value || {}).map(([k, v]) => `${k}:${v ?? ''}`) : [value]);

// `lingua`: a língua dos textos e dos exemplos ('en' ou 'pt-PT')
function buildOpenapi({ notas, routes, origin = '', version = '', limits = {}, lingua = I18N.POR_OMISSAO }) {
  const { t } = I18N.criar(lingua);
  const ex0 = exemplos(lingua);
  const { EXAMPLES } = ex0;
  const errors = ERRORS.map((e) => errorIn(e, t));
  const base = origin + '/api/v1';
  const tools = describeTools(notas, t);
  const toolOf = new Map(tools.map((t) => [t.name, t]));
  const errorRef = (status, description) => ({ $ref: '#/components/responses/' + ERROR_BY_STATUS.get(status).key, ...(description ? { description: t(description) } : {}) });

  const paths = {};
  const groups = new Map();
  for (const route of routes.list) {
    const tool = toolOf.get(route.op);
    const props = (tool && tool.inputSchema.properties) || {};
    const required = route.required || (tool && tool.inputSchema.required) || [];
    const ex = routeExample(route, ex0);
    const exArgs = ex.args || {};
    const write = Boolean(tool) && (tool.write || tool.writeArgs.some((k) => (route.fixed || {})[k]));
    const [group, groupText] = groupOf(route, t);
    groups.set(group, groupText);

    const parameters = [
      ...route.params.map((name) => ({
        name, in: 'path', required: true,
        description: t('api.param.caminhoCodificado', { desc: (props[name] || {}).description || t('api.param.caminho') }),
        schema: { type: 'string' },
        ...(exArgs[name] !== undefined ? { example: exArgs[name] } : {})
      })),
      ...route.query.map(({ name, arg }) => (isObjectArg(props[arg]) ? {
        name, in: 'query', required: required.includes(arg), style: 'form', explode: true,
        description: t('api.param.pares', { desc: props[arg].description ? props[arg].description + ' ' : '', nome: name }),
        schema: { type: 'array', items: { type: 'string' } },
        ...(exArgs[arg] !== undefined ? { example: queryValues(props[arg], exArgs[arg]) } : {})
      } : {
        name, in: 'query', required: required.includes(arg),
        ...((props[arg] || {}).description ? { description: props[arg].description } : {}),
        schema: bare(props[arg]),
        ...(exArgs[arg] !== undefined ? { example: exArgs[arg] } : {})
      }))
    ];

    let requestBody;
    let bodyExample;
    if (route.hasBody) {
      const need = route.body.filter(({ arg }) => required.includes(arg)).map(({ name }) => name);
      const given = route.body.filter(({ arg }) => exArgs[arg] !== undefined);
      bodyExample = given.length ? Object.fromEntries(given.map(({ name, arg }) => [name, exArgs[arg]])) : undefined;
      requestBody = {
        required: need.length > 0,
        content: {
          'application/json': {
            schema: { type: 'object', properties: Object.fromEntries(route.body.map(({ name, arg }) => [name, props[arg] || {}])), ...(need.length ? { required: need } : {}) },
            ...(bodyExample ? { example: bodyExample } : {})
          }
        }
      };
    }

    // O pedido de exemplo, em curl
    let url = base + (route.path === '/' ? '' : route.path.replace(/\{(\w+)\}/g, (m, k) => encodeURIComponent(exArgs[k] ?? k)));
    const qs = route.query.filter(({ arg }) => exArgs[arg] !== undefined)
      .flatMap(({ name, arg }) => queryValues(props[arg], exArgs[arg]).map((v) => `${encodeURIComponent(name)}=${encodeURIComponent(v)}`));
    if (qs.length) url += '?' + qs.join('&');
    const curl = [`curl ${route.method === 'GET' ? '' : `-X ${route.method} `}"${url}"`, `-H "Authorization: Bearer ${TOKEN_VAR}"`];
    if (route.hasBody) curl.push('-H "Content-Type: application/json"', '-d ' + shellQuote(JSON.stringify(bodyExample || {})));

    const success = route.statuses || [typeof route.status === 'number' ? route.status : 200];
    const responses = {};
    for (const code of success) {
      responses[code] = {
        description: t(code === 201 ? 'api.resposta.criada' : 'api.resposta.feito'),
        content: { 'application/json': { schema: { type: 'object' }, ...(ex.result ? { example: ex.result } : {}) } }
      };
    }
    const own = route.errors || {};
    const codes = new Set([401, 429, ...Object.keys(own).map(Number)]);
    if (parameters.length || route.hasBody) codes.add(400);
    if (write) codes.add(403);
    if (route.params.length) codes.add(404);
    if (route.hasBody) { codes.add(413); codes.add(415); }
    for (const code of [...codes].sort((a, b) => a - b)) responses[code] = errorRef(code, own[code]);

    const key = route.path;
    paths[key] = paths[key] || {};
    paths[key][route.method.toLowerCase()] = {
      operationId: route.id,
      tags: [group],
      summary: route.summary ? t(route.summary) : (tool ? tool.title : route.id),
      description: route.description ? t(route.description) : (tool ? tool.description : ''),
      ...(parameters.length ? { parameters } : {}),
      ...(requestBody ? { requestBody } : {}),
      responses,
      'x-permission': write ? 'write' : 'read',
      ...(tool ? { 'x-mcp-tool': tool.name } : {}),
      ...(tool && route.fixed ? { 'x-mcp-arguments': route.fixed } : {}),
      'x-codeSamples': [{ lang: 'Shell', label: 'curl', source: curl.join(' \\\n  ') }]
    };
  }

  const errorBody = (e) => ({ error: e.message, ...(e.extra || {}) });
  return {
    openapi: '3.1.0',
    info: {
      title: 'Markton',
      version: '1',
      summary: t('api.info.resumo'),
      description: t('api.info.desc')
    },
    servers: [{ url: base, description: t('api.servidor') }],
    externalDocs: { description: t('api.docsExternos'), url: origin + '/#/ajuda/api' },
    tags: [...groups].map(([name, description]) => ({ name, ...(description ? { description } : {}) })),
    security: [{ token: [] }],
    paths,
    components: {
      securitySchemes: {
        token: { type: 'http', scheme: 'bearer', description: t('api.token') }
      },
      schemas: {
        Erro: {
          type: 'object',
          description: t('api.esquemaErro'),
          properties: { error: { type: 'string', description: t('api.esquemaErro.error') }, updated: { type: 'number', description: t('api.esquemaErro.updated') } },
          required: ['error']
        }
      },
      responses: Object.fromEntries(errors.map((e) => [e.key, {
        description: t('api.resposta.erro', { titulo: e.title, significa: e.meaning }),
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Erro' }, example: errorBody(e) } }
      }]))
    },
    'x-markton': {
      build: version,
      limits,
      lang: lingua,
      errors: errors.map((e) => ({ status: e.status, title: e.title, meaning: e.meaning, fix: e.fix, example: errorBody(e) })),
      mcp: {
        url: origin + '/mcp',
        transport: 'streamable-http',
        tools: tools.map((tool) => {
          const ex = EXAMPLES[tool.name];
          return {
            name: tool.name,
            title: tool.title,
            description: tool.description,
            permission: tool.write ? 'write' : 'read',
            writeArguments: tool.writeArgs,
            destructive: tool.destructive,
            inputSchema: tool.inputSchema,
            ...(ex ? {
              example: {
                request: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool.name, arguments: ex.args } },
                response: { jsonrpc: '2.0', id: 1, result: { content: notas.blocks(tool.name, ex.result).map((text) => ({ type: 'text', text })), isError: false } }
              }
            } : {})
          };
        })
      }
    }
  };
}

module.exports = { buildOpenapi, describeTools, ERRORS, TOKEN_VAR };
