'use strict';
// Verifica a estrutura de um documento OpenAPI 3.1 (https://spec.openapis.org/oas/v3.1.0), sem dependências:
// campos obrigatórios e permitidos de cada objeto, referências que resolvem, parâmetros do caminho declarados,
// operationId únicos, esquemas JSON bem formados e exemplos que cabem no esquema que os acompanha.
// `check(doc)` devolve a lista dos problemas (vazia se estiver tudo bem).

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const TYPES = ['null', 'boolean', 'object', 'array', 'number', 'string', 'integer'];
const FIELDS = {
  root: ['openapi', 'info', 'jsonSchemaDialect', 'servers', 'paths', 'webhooks', 'components', 'security', 'tags', 'externalDocs'],
  info: ['title', 'summary', 'description', 'termsOfService', 'contact', 'license', 'version'],
  server: ['url', 'description', 'variables'],
  pathItem: ['$ref', 'summary', 'description', 'servers', 'parameters', ...METHODS],
  operation: ['tags', 'summary', 'description', 'externalDocs', 'operationId', 'parameters', 'requestBody', 'responses', 'callbacks', 'deprecated', 'security', 'servers'],
  parameter: ['name', 'in', 'description', 'required', 'deprecated', 'allowEmptyValue', 'style', 'explode', 'allowReserved', 'schema', 'example', 'examples', 'content'],
  requestBody: ['description', 'content', 'required'],
  mediaType: ['schema', 'example', 'examples', 'encoding'],
  response: ['description', 'headers', 'content', 'links'],
  reference: ['$ref', 'summary', 'description'],
  components: ['schemas', 'responses', 'parameters', 'examples', 'requestBodies', 'headers', 'securitySchemes', 'links', 'callbacks', 'pathItems'],
  securityScheme: ['type', 'description', 'name', 'in', 'scheme', 'bearerFormat', 'flows', 'openIdConnectUrl'],
  tag: ['name', 'description', 'externalDocs'],
  externalDocs: ['description', 'url']
};

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);

// Um valor contra um esquema JSON (o subconjunto que a API usa): devolve os problemas
function validate(schema, value, at = 'valor') {
  const out = [];
  if (!isObject(schema)) return out;
  const types = schema.type === undefined ? null : [].concat(schema.type);
  const t = typeOf(value);
  if (types && !types.includes(t) && !(t === 'integer' && types.includes('number'))) return [`${at}: é ${t}, o esquema pede ${types.join(' ou ')}`];
  if (schema.enum && !schema.enum.some((x) => JSON.stringify(x) === JSON.stringify(value))) out.push(`${at}: não é um dos valores de enum`);
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) out.push(`${at}: abaixo do mínimo`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) out.push(`${at}: acima do máximo`);
  }
  if (t === 'object') {
    for (const k of schema.required || []) if (!(k in value)) out.push(`${at}: falta "${k}"`);
    for (const [k, v] of Object.entries(value)) {
      const prop = (schema.properties || {})[k];
      if (prop) out.push(...validate(prop, v, `${at}.${k}`));
      else if (schema.additionalProperties === false) out.push(`${at}: "${k}" não está no esquema`);
    }
  }
  if (t === 'array' && isObject(schema.items)) value.forEach((v, i) => out.push(...validate(schema.items, v, `${at}[${i}]`)));
  return out;
}

function check(doc) {
  const problems = [];
  const bad = (at, msg) => problems.push(`${at}: ${msg}`);
  const fields = (obj, kind, at) => {
    if (!isObject(obj)) { bad(at, 'tem de ser um objeto'); return false; }
    for (const k of Object.keys(obj)) if (!k.startsWith('x-') && !FIELDS[kind].includes(k)) bad(at, `campo "${k}" não existe num objeto ${kind}`);
    return true;
  };
  const str = (obj, key, at, { required = true } = {}) => {
    if (obj[key] === undefined) { if (required) bad(at, `falta "${key}"`); return; }
    if (typeof obj[key] !== 'string' || !obj[key]) bad(at, `"${key}" tem de ser texto`);
  };
  // Uma referência interna (#/…): devolve o que ela aponta, ou undefined
  const resolve = (ref, at) => {
    if (typeof ref !== 'string' || !ref.startsWith('#/')) { bad(at, `referência "${ref}" não é interna`); return undefined; }
    let cur = doc;
    for (const part of ref.slice(2).split('/').map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))) {
      cur = isObject(cur) ? cur[part] : undefined;
      if (cur === undefined) { bad(at, `a referência "${ref}" não aponta para nada`); return undefined; }
    }
    return cur;
  };
  // Um objeto, ou uma referência para ele (que no 3.1 pode levar summary e description próprios)
  const deref = (obj, at, section) => {
    if (!isObject(obj) || !('$ref' in obj)) return obj;
    fields(obj, 'reference', at);
    if (section && !String(obj.$ref).startsWith(`#/components/${section}/`)) bad(at, `a referência devia apontar para components.${section}`);
    return resolve(obj.$ref, at);
  };

  function schema(s, at) {
    if (typeof s === 'boolean') return;
    if (!isObject(s)) { bad(at, 'o esquema tem de ser um objeto'); return; }
    if ('$ref' in s) { resolve(s.$ref, at); return; }
    if (s.type !== undefined) {
      const types = [].concat(s.type);
      if (!types.length || types.some((t) => !TYPES.includes(t))) bad(at, `tipo inválido: ${JSON.stringify(s.type)}`);
    }
    if (s.properties !== undefined) {
      if (!isObject(s.properties)) bad(at, '"properties" tem de ser um objeto');
      else for (const [k, v] of Object.entries(s.properties)) schema(v, `${at}.properties.${k}`);
    }
    if (s.required !== undefined) {
      if (!Array.isArray(s.required) || s.required.some((k) => typeof k !== 'string') || new Set(s.required).size !== s.required.length) bad(at, '"required" tem de ser uma lista de nomes, sem repetidos');
      else if (isObject(s.properties)) for (const k of s.required) if (!(k in s.properties)) bad(at, `"${k}" é obrigatório mas não está em "properties"`);
    }
    if (s.enum !== undefined && (!Array.isArray(s.enum) || !s.enum.length)) bad(at, '"enum" tem de ser uma lista com valores');
    for (const k of ['minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems']) if (s[k] !== undefined && typeof s[k] !== 'number') bad(at, `"${k}" tem de ser um número`);
    if (s.description !== undefined && typeof s.description !== 'string') bad(at, '"description" tem de ser texto');
    if (s.items !== undefined) schema(s.items, at + '.items');
    if (s.additionalProperties !== undefined && typeof s.additionalProperties !== 'boolean') schema(s.additionalProperties, at + '.additionalProperties');
    for (const k of ['allOf', 'anyOf', 'oneOf']) if (s[k] !== undefined) { if (!Array.isArray(s[k])) bad(at, `"${k}" tem de ser uma lista`); else s[k].forEach((x, i) => schema(x, `${at}.${k}[${i}]`)); }
  }
  const realSchema = (s) => (isObject(s) && '$ref' in s ? resolve(s.$ref, 'esquema') : s);

  function content(map, at) {
    if (!isObject(map) || !Object.keys(map).length) { bad(at, '"content" tem de ter pelo menos um tipo de conteúdo'); return; }
    for (const [type, media] of Object.entries(map)) {
      const here = `${at}[${type}]`;
      if (!/^[\w.+*-]+\/[\w.+*-]+/.test(type)) bad(here, 'não é um tipo de conteúdo');
      if (!fields(media, 'mediaType', here)) continue;
      if (media.schema !== undefined) schema(media.schema, here + '.schema');
      if ('example' in media && 'examples' in media) bad(here, '"example" e "examples" não podem vir juntos');
      if ('example' in media && media.schema !== undefined) for (const p of validate(realSchema(media.schema), media.example, 'exemplo')) bad(here, p);
    }
  }

  function parameter(raw, at) {
    const p = deref(raw, at, 'parameters');
    if (!fields(p, 'parameter', at)) return null;
    str(p, 'name', at);
    if (!['query', 'header', 'path', 'cookie'].includes(p.in)) bad(at, `"in" inválido: ${p.in}`);
    if (p.in === 'path' && p.required !== true) bad(at, 'um parâmetro do caminho tem de ter "required": true');
    if (p.required !== undefined && typeof p.required !== 'boolean') bad(at, '"required" tem de ser true ou false');
    if (('schema' in p) === ('content' in p)) bad(at, 'tem de ter "schema" ou "content" (um só)');
    if ('schema' in p) schema(p.schema, at + '.schema');
    if ('content' in p) content(p.content, at + '.content');
    if ('example' in p && 'schema' in p) for (const x of validate(realSchema(p.schema), p.example, 'exemplo')) bad(at, x);
    return p;
  }

  function response(raw, at) {
    const r = deref(raw, at, 'responses');
    if (!fields(r, 'response', at)) return;
    str(r, 'description', at);
    if (r.content !== undefined) content(r.content, at + '.content');
  }

  if (!fields(doc, 'root', 'documento')) return problems;
  if (typeof doc.openapi !== 'string' || !/^3\.1\.\d+$/.test(doc.openapi)) bad('openapi', `tem de ser uma versão 3.1.x (é ${JSON.stringify(doc.openapi)})`);
  if (fields(doc.info, 'info', 'info')) { str(doc.info, 'title', 'info'); str(doc.info, 'version', 'info'); str(doc.info, 'summary', 'info', { required: false }); str(doc.info, 'description', 'info', { required: false }); }
  if (!('paths' in doc) && !('components' in doc) && !('webhooks' in doc)) bad('documento', 'tem de ter "paths", "components" ou "webhooks"');

  if (doc.servers !== undefined) {
    if (!Array.isArray(doc.servers)) bad('servers', 'tem de ser uma lista');
    else doc.servers.forEach((s, i) => { if (fields(s, 'server', `servers[${i}]`)) str(s, 'url', `servers[${i}]`); });
  }
  if (doc.externalDocs !== undefined && fields(doc.externalDocs, 'externalDocs', 'externalDocs')) str(doc.externalDocs, 'url', 'externalDocs');

  const tagNames = new Set();
  if (doc.tags !== undefined) {
    if (!Array.isArray(doc.tags)) bad('tags', 'tem de ser uma lista');
    else doc.tags.forEach((t, i) => {
      if (!fields(t, 'tag', `tags[${i}]`)) return;
      str(t, 'name', `tags[${i}]`);
      if (tagNames.has(t.name)) bad(`tags[${i}]`, `etiqueta repetida: ${t.name}`);
      tagNames.add(t.name);
    });
  }

  const comp = doc.components;
  const schemes = new Set();
  if (comp !== undefined && fields(comp, 'components', 'components')) {
    for (const [section, map] of Object.entries(comp)) {
      if (section.startsWith('x-')) continue;
      if (!isObject(map)) { bad(`components.${section}`, 'tem de ser um objeto'); continue; }
      for (const [name, value] of Object.entries(map)) {
        const at = `components.${section}.${name}`;
        if (!/^[a-zA-Z0-9._-]+$/.test(name)) bad(at, 'nome inválido (só letras, algarismos, ".", "-" e "_")');
        if (section === 'schemas') schema(value, at);
        if (section === 'responses') response(value, at);
        if (section === 'parameters') parameter(value, at);
        if (section === 'securitySchemes' && fields(value, 'securityScheme', at)) {
          schemes.add(name);
          if (!['apiKey', 'http', 'mutualTLS', 'oauth2', 'openIdConnect'].includes(value.type)) bad(at, `"type" inválido: ${value.type}`);
          if (value.type === 'http') str(value, 'scheme', at);
          if (value.type === 'apiKey') { str(value, 'name', at); if (!['query', 'header', 'cookie'].includes(value.in)) bad(at, '"in" inválido'); }
        }
      }
    }
  }
  const security = (list, at) => {
    if (!Array.isArray(list)) { bad(at, 'tem de ser uma lista'); return; }
    list.forEach((req, i) => {
      if (!isObject(req)) { bad(`${at}[${i}]`, 'tem de ser um objeto'); return; }
      for (const [name, scopes] of Object.entries(req)) {
        if (!schemes.has(name)) bad(`${at}[${i}]`, `o esquema de segurança "${name}" não está em components.securitySchemes`);
        if (!Array.isArray(scopes)) bad(`${at}[${i}]`, 'os âmbitos têm de ser uma lista');
      }
    });
  };
  if (doc.security !== undefined) security(doc.security, 'security');

  const ids = new Set();
  if (doc.paths !== undefined && isObject(doc.paths)) {
    for (const [p, item] of Object.entries(doc.paths)) {
      const at = `paths[${p}]`;
      if (!p.startsWith('/')) bad(at, 'um caminho começa por "/"');
      if (!fields(item, 'pathItem', at)) continue;
      const vars = [...p.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
      if (new Set(vars).size !== vars.length) bad(at, 'parâmetro repetido no caminho');
      const shared = (item.parameters || []).map((x, i) => parameter(x, `${at}.parameters[${i}]`)).filter(Boolean);
      for (const method of METHODS) {
        const op = item[method];
        if (op === undefined) continue;
        const here = `${at}.${method}`;
        if (!fields(op, 'operation', here)) continue;
        if (op.operationId !== undefined) {
          str(op, 'operationId', here);
          if (ids.has(op.operationId)) bad(here, `operationId repetido: ${op.operationId}`);
          ids.add(op.operationId);
        }
        str(op, 'summary', here, { required: false });
        str(op, 'description', here, { required: false });
        if (op.tags !== undefined) {
          if (!Array.isArray(op.tags) || op.tags.some((t) => typeof t !== 'string')) bad(here, '"tags" tem de ser uma lista de nomes');
          else if (tagNames.size) for (const t of op.tags) if (!tagNames.has(t)) bad(here, `a etiqueta "${t}" não está declarada em "tags"`);
        }
        const own = (op.parameters || []).map((x, i) => parameter(x, `${here}.parameters[${i}]`)).filter(Boolean);
        const keys = own.map((x) => `${x.in}:${x.name}`);
        if (new Set(keys).size !== keys.length) bad(here, 'parâmetros repetidos');
        const inPath = [...shared, ...own].filter((x) => x.in === 'path').map((x) => x.name);
        for (const v of vars) if (!inPath.includes(v)) bad(here, `o parâmetro {${v}} do caminho não está declarado`);
        for (const v of inPath) if (!vars.includes(v)) bad(here, `o parâmetro de caminho "${v}" não está no caminho`);
        if (op.requestBody !== undefined) {
          const body = deref(op.requestBody, here + '.requestBody', 'requestBodies');
          if (fields(body, 'requestBody', here + '.requestBody')) {
            content(body.content, here + '.requestBody.content');
            if (body.required !== undefined && typeof body.required !== 'boolean') bad(here + '.requestBody', '"required" tem de ser true ou false');
          }
        }
        if (!isObject(op.responses) || !Object.keys(op.responses).length) bad(here, 'tem de ter pelo menos uma resposta');
        else {
          for (const [code, r] of Object.entries(op.responses)) {
            if (code.startsWith('x-')) continue;
            if (code !== 'default' && !/^[1-5](\d\d|XX)$/.test(code)) bad(here, `código de resposta inválido: ${code}`);
            response(r, `${here}.responses.${code}`);
          }
        }
        if (op.security !== undefined) security(op.security, here + '.security');
      }
    }
  } else if (doc.paths !== undefined) bad('paths', 'tem de ser um objeto');

  return problems;
}

module.exports = { check, validate, METHODS };
