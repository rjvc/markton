/* Markton: a página «API e MCP» (#/ajuda/api). Explica como ligar os agentes e mostra a referência das ferramentas
   MCP e das rotas REST, lida de /api/v1/openapi.json: o que o servidor gera do registo de operações
   (lib/notas.js) e da tabela das rotas (lib/api-rotas.js). Nada da referência está escrito aqui à mão.
   O token que se cola em «Testar ligação» vive só na memória desta página: não é guardado em lado nenhum
   e é esquecido ao sair dela. */
(() => {
  'use strict';

  const TOKEN_RE = /^(?:markton|folha)_[a-f0-9]{64}$/; // (folha_: os tokens criados quando a app se chamava Folha)
  const PLACEHOLDER = '<token>';
  // Os textos vêm da língua da app (public/js/i18n.js: ajuda.*)
  const I18N = window.MarktonI18n;
  const T = (chave, params) => I18N.t(chave, params);
  const SECTIONS = ['comecar', 'clientes', 'capacidades', 'regras', 'mcp', 'rest', 'erros', 'openapi']
    .map((id) => ({ id, get label() { return T('ajuda.seccao.' + id); } }));
  const sectionTitle = (id) => T('ajuda.seccao.' + id);
  const CLIENTS = [
    { id: 'claude-code', label: 'Claude Code' },
    { id: 'claude-desktop', label: 'Claude Desktop' },
    { id: 'cursor', label: 'Cursor' },
    { id: 'vscode', label: 'VS Code' },
    { id: 'n8n', label: 'n8n' },
    { id: 'curl', label: 'curl' },
    { id: 'claude-ai', label: 'claude.ai' }
  ];
  const METHODS = ['get', 'post', 'put', 'delete', 'patch'];
  const SCOPE = { read: 'ajuda.permissao.soLeitura', write: 'ajuda.permissao.leituraEscrita' };

  // doc: o OpenAPI do servidor; token: o token a pôr nos exemplos (só se o dono pedir); tested: o último teste
  const state = { doc: null, error: '', offline: false, token: '', tested: null, result: null, busy: false, seq: 0 };
  let ui = null; // { page, el, icon, copy, goSettings, onSection }

  const origin = () => location.origin;

  /* ---------- Peças ---------- */

  // Um elemento (o `el` da app), com os filhos em listas dentro de listas
  const E = (tag, attrs, ...children) => ui.el(tag, attrs, children.flat(Infinity));

  // Texto com `código` entre acentos graves
  function rich(text) {
    return String(text).split('`').map((part, i) => (i % 2 ? E('code', { text: part }) : part));
  }
  const p = (text, cls) => E('p', { class: cls || null }, rich(text));
  // Um texto com elementos no lugar de {nome} (els: { nome: elemento ou lista }); o resto como em rich()
  const withEls = (chave, els, params) => T(chave, params).split(/\{(\w+)\}/)
    .map((part, i) => (i % 2 ? (els[part] !== undefined ? els[part] : '{' + part + '}') : rich(part)));
  const list = (items, ordered) => E(ordered ? 'ol' : 'ul', { class: 'help-list' }, items.map((x) => E('li', {}, typeof x === 'string' ? rich(x) : x)));
  const badge = (permission) => E('span', { class: 'help-badge ' + permission, text: T(permission === 'write' ? 'ajuda.permissao.escrita' : 'ajuda.permissao.leitura') });

  // Um bloco de código com o botão de copiar. `name` identifica-o (data-code) e diz o que foi copiado.
  function code(text, name, copied = T('ajuda.copiado')) {
    return E('div', { class: 'help-code', 'data-code': name || null },
      E('pre', {}, E('code', { text })),
      E('button', { class: 'btn help-copy', type: 'button', 'aria-label': T('ajuda.copiar'), title: T('ajuda.copiar'), onclick: () => ui.copy(text, copied) }, ui.icon('i-copy'), E('span', { text: T('ajuda.copiar') })));
  }
  const json = (value) => JSON.stringify(value, null, 2);
  const table = (cls, head, rows) => E('div', { class: 'help-table-wrap' },
    E('table', { class: 'help-table ' + cls },
      E('thead', {}, E('tr', {}, head.map((h) => E('th', { scope: 'col', text: h })))),
      E('tbody', {}, rows)));
  const cell = (...children) => E('td', {}, children);
  const section = (id, ...children) => E('section', { class: 'help-section', id: 'ajuda-' + id, 'data-section': id }, E('h2', { text: sectionTitle(id) }), children);

  /* ---------- O OpenAPI lido como referência ---------- */

  const operations = (doc) => Object.entries(doc.paths).flatMap(([path, item]) => METHODS.filter((m) => item[m]).map((m) => ({ path, method: m.toUpperCase(), op: item[m] })));
  const fullPath = (path) => '/api/v1' + (path === '/' ? '' : path);
  const typeLabel = (schema = {}) => {
    const t = I18N.lista([].concat(schema.type || T('ajuda.tipo.qualquer')), 'disjunction');
    if (schema.enum) return E('span', {}, E('code', { text: t }), ': ', schema.enum.map((v, i) => [i ? ', ' : '', E('code', { text: JSON.stringify(v) })]));
    const range = schema.minimum !== undefined && schema.maximum !== undefined ? ' ' + T('ajuda.tipo.intervalo', { min: schema.minimum, max: schema.maximum })
      : schema.minimum !== undefined ? ' ' + T('ajuda.tipo.minimo', { min: schema.minimum }) : '';
    return E('span', {}, E('code', { text: t }), range);
  };
  const yesNo = (v) => T(v ? 'ajuda.sim' : 'ajuda.nao');
  // A descrição de um erro numa rota: a própria, ou a comum (que vem por referência)
  function responseText(doc, r) {
    if (r.description) return r.description;
    const name = String(r.$ref || '').split('/').pop();
    return ((doc.components.responses || {})[name] || {}).description || '';
  }

  /* ---------- Começar ---------- */

  function startSection() {
    const tools = state.doc ? state.doc['x-markton'].mcp.tools : [];
    const reads = tools.filter((t) => t.permission === 'read').length;
    const counts = tools.length ? ' ' + T('ajuda.comecar.contagem', { leitura: reads, escrita: tools.length - reads }) : '';
    return section('comecar',
      p(T('ajuda.comecar.intro')),
      E('dl', { class: 'help-doors' },
        E('dt', { text: T('ajuda.comecar.servidorMcp') }), E('dd', {}, withEls('ajuda.comecar.mcpPara', { url: E('code', { class: 'help-url', text: origin() + '/mcp' }) })),
        E('dt', { text: T('ajuda.comecar.apiRest') }), E('dd', {}, withEls('ajuda.comecar.restPara', { url: E('code', { class: 'help-url', text: origin() + '/api/v1' }) }))),
      E('ol', { class: 'help-steps' },
        E('li', { 'data-step': 'token' },
          E('h3', { text: T('ajuda.comecar.criaToken') }),
          p(T('ajuda.comecar.criaTokenTexto')),
          list([
            T('ajuda.comecar.soLeitura'),
            T('ajuda.comecar.leituraEscrita') + counts
          ]),
          p(T('ajuda.comecar.naDuvida')),
          E('div', { class: 'help-actions' },
            E('button', { class: 'btn primary', type: 'button', id: 'helpTokens', onclick: () => ui.goSettings('integracoes') }, ui.icon('i-plug'), T('ajuda.comecar.abrirIntegracoes')))),
        E('li', { 'data-step': 'cliente' },
          E('h3', { text: T('ajuda.comecar.ligaCliente') }),
          p(T('ajuda.comecar.ligaClienteTexto')),
          E('div', { class: 'help-chips' }, CLIENTS.map((c) => E('button', { class: 'tag-chip', type: 'button', 'data-client-link': c.id, onclick: () => goToClient(c.id) }, c.label)))),
        E('li', { 'data-step': 'testar' },
          E('h3', { text: T('ajuda.comecar.testa') }),
          p(T('ajuda.comecar.testaTexto')),
          testForm())));
  }

  function testForm() {
    const input = E('input', { class: 'set-input help-token', id: 'helpTokenInput', type: 'text', placeholder: 'markton_…', 'aria-label': T('ajuda.teste.tokenATestar'), autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', maxlength: '200' });
    const button = E('button', { class: 'btn primary', type: 'submit', id: 'helpTestBtn' }, ui.icon('i-sync'), T('ajuda.teste.botao'));
    const out = E('div', { class: 'help-result', id: 'helpTestResult', role: 'status', 'aria-live': 'polite' });
    const form = E('form', { class: 'help-test', id: 'helpTest', onsubmit: async (e) => {
      e.preventDefault();
      if (state.busy) return;
      state.busy = true;
      button.disabled = true;
      const raw = input.value;
      input.value = ''; // o token não fica no campo
      state.result = await testToken(raw);
      state.busy = false;
      button.disabled = false;
      if (!ui) return;
      renderResult(out);
      refreshClients();
    } }, input, button);
    renderResult(out);
    return E('div', {}, form, out);
  }

  // Pergunta ao servidor de quem é o token. O pedido não leva os cookies da sessão: é como o de um agente.
  async function testToken(raw) {
    const token = String(raw).trim().replace(/^Bearer\s+/i, '').replace(/^["']|["']$/g, '');
    state.tested = null;
    if (!token) return { kind: 'error', text: T('ajuda.teste.vazio') };
    // Um token mal copiado nem chega a ser enviado (os tokens errados contam como tentativas falhadas)
    if (!TOKEN_RE.test(token)) return { kind: 'error', text: T('ajuda.teste.naoEToken') };
    const headers = { Authorization: 'Bearer ' + token };
    let res;
    let data = null;
    try {
      res = await fetch('/api/v1', { headers, credentials: 'omit', cache: 'no-store' });
      data = await res.json().catch(() => null);
    } catch {
      return { kind: 'error', text: T('ajuda.teste.semLigacao') };
    }
    if (res.status === 401) return { kind: 'error', text: T('ajuda.teste.invalido') };
    if (!res.ok || !data || !data.token) return { kind: 'error', text: (data && data.error) || T('ajuda.servidorRespondeu', { estado: String(res.status) }) };
    // O servidor MCP com o mesmo token: quantas ferramentas vê
    let tools = null;
    try {
      const r = await fetch('/mcp', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), credentials: 'omit', cache: 'no-store' });
      tools = (await r.json()).result.tools.length;
    } catch { /* a API respondeu; o MCP fica por confirmar */ }
    state.tested = { token, name: data.token.name, scope: data.token.scope };
    return { kind: 'ok', name: data.token.name, scope: data.token.scope, tools };
  }

  function renderResult(out) {
    const r = state.result;
    out.className = 'help-result' + (r ? ' ' + r.kind : '');
    if (!r) { out.replaceChildren(); return; }
    if (r.kind !== 'ok') { out.replaceChildren(E('p', { text: r.text })); return; }
    const using = Boolean(state.token);
    out.replaceChildren(
      E('p', {}, E('strong', { text: T('ajuda.teste.bom') }), ' ',
        withEls('ajuda.teste.token', { permissao: E('strong', { 'data-scope': r.scope, text: SCOPE[r.scope] ? T(SCOPE[r.scope]) : r.scope }) }, { nome: r.name }), ' ',
        r.tools === null ? T('ajuda.teste.semMcp') : T(r.scope === 'read' ? 'ajuda.teste.ferramentasLeitura' : 'ajuda.teste.ferramentas', { n: r.tools })),
      E('div', { class: 'help-actions' },
        using
          ? E('button', { class: 'btn', type: 'button', id: 'helpForgetToken', onclick: () => { state.token = ''; renderResult(out); refreshClients(); } }, T('ajuda.teste.tirarToken'))
          : E('button', { class: 'btn', type: 'button', id: 'helpUseToken', onclick: () => { if (state.tested) state.token = state.tested.token; renderResult(out); refreshClients(); } }, T('ajuda.teste.porToken')),
        E('span', { class: 'help-note', text: T(using ? 'ajuda.teste.comToken' : 'ajuda.teste.prontos') })));
  }

  /* ---------- Ligar um cliente ---------- */

  // Sem HTTPS fora do próprio computador, o mcp-remote só liga com --allow-http
  const plainHttp = () => location.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

  // A configuração de cada cliente, com o endereço deste servidor e o token (ou <token>)
  function configs(token) {
    const mcp = origin() + '/mcp';
    const bearer = 'Bearer ' + token;
    return {
      claudeCode: `claude mcp add --transport http markton ${mcp} --header "Authorization: ${bearer}"`,
      // Sem espaços nos argumentos: o Claude Desktop no Windows (e o Cursor) partem-nos ao chamar o npx
      claudeDesktop: json({ mcpServers: { markton: { command: 'npx', args: ['-y', 'mcp-remote', mcp, '--header', 'Authorization:${AUTH_HEADER}', ...(plainHttp() ? ['--allow-http'] : [])], env: { AUTH_HEADER: bearer } } } }),
      cursor: json({ mcpServers: { markton: { url: mcp, headers: { Authorization: bearer } } } }),
      vscode: json({ mcpServers: { markton: { type: 'http', url: mcp, headers: { Authorization: bearer }, tools: ['*'] } } }),
      curlToken: `export MARKTON_TOKEN="${token}"`,
      curlRest: `curl "${origin()}/api/v1" \\\n  -H "Authorization: Bearer $MARKTON_TOKEN"`,
      curlMcp: `curl -X POST "${mcp}" \\\n  -H "Authorization: Bearer $MARKTON_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
      header: `Authorization: ${bearer}`,
      bearer
    };
  }

  function clientsBody() {
    const token = state.token || PLACEHOLDER;
    const c = configs(token);
    const client = (id, title, ...children) => E('article', { class: 'help-card help-client', id: 'ajuda-cliente-' + id, 'data-client': id }, E('h3', { text: title }), children);
    const value = (label, text, name) => E('div', { class: 'help-value' }, E('span', { class: 'help-value-label', text: label }), E('code', { text }),
      E('button', { class: 'icon-btn', type: 'button', 'aria-label': T('ajuda.copiarValor', { nome: label }), title: T('ajuda.copiar'), 'data-copy': name, onclick: () => ui.copy(text, T('ajuda.copiado')) }, ui.icon('i-copy')));
    return [
      state.token
        ? E('p', { class: 'help-callout', id: 'helpTokenNote', text: T('ajuda.clientes.notaToken') })
        : p(T('ajuda.clientes.trocaToken', { marcador: PLACEHOLDER }), 'help-note'),

      client('claude-code', 'Claude Code',
        p(T('ajuda.clientes.claudeCode.comando')),
        code(c.claudeCode, 'claude-code', T('ajuda.comandoCopiado')),
        list([
          T('ajuda.clientes.claudeCode.scope'),
          T('ajuda.clientes.claudeCode.lista'),
          T('ajuda.clientes.claudeCode.tirar')
        ])),

      client('claude-desktop', 'Claude Desktop',
        p(T('ajuda.clientes.desktop.intro')),
        code(c.claudeDesktop, 'claude-desktop', T('ajuda.configuracaoCopiada')),
        list([
          T('ajuda.clientes.desktop.outros'),
          T('ajuda.clientes.desktop.ficheiro'),
          T('ajuda.clientes.desktop.reabrir'),
          T('ajuda.clientes.desktop.semEspacos'),
          plainHttp() ? T('ajuda.clientes.desktop.http') : null
        ].filter(Boolean))),

      client('cursor', 'Cursor',
        p(T('ajuda.clientes.cursor.onde')),
        code(c.cursor, 'cursor', T('ajuda.configuracaoCopiada')),
        p(T('ajuda.clientes.cursor.depois'))),

      client('vscode', 'VS Code',
        p(T('ajuda.clientes.vscode.onde')),
        code(c.vscode, 'vscode', T('ajuda.configuracaoCopiada')),
        p(T('ajuda.clientes.vscode.antigas'))),

      client('n8n', 'n8n',
        p(T('ajuda.clientes.n8n.http')),
        value('Name', 'Authorization', 'n8n-name'),
        value('Value', c.bearer, 'n8n-value'),
        p(T('ajuda.clientes.n8n.url')),
        value('URL', origin() + '/api/v1/search?q=' + T('ajuda.clientes.n8n.pesquisa'), 'n8n-url'),
        p(T('ajuda.clientes.n8n.importar')),
        p(T('ajuda.clientes.n8n.agente')),
        value('Endpoint', origin() + '/mcp', 'n8n-mcp'),
        list([
          T('ajuda.clientes.n8n.transporte'),
          T('ajuda.clientes.n8n.auth'),
          T('ajuda.clientes.n8n.tools')
        ])),

      client('curl', 'curl',
        p(T('ajuda.clientes.curl.variavel')),
        code(c.curlToken, 'curl-token', T('ajuda.copiado')),
        p(T('ajuda.clientes.curl.rest')),
        code(c.curlRest, 'curl', T('ajuda.comandoCopiado')),
        p(T('ajuda.clientes.curl.mcp')),
        code(c.curlMcp, 'curl-mcp', T('ajuda.comandoCopiado')),
        p(T('ajuda.clientes.curl.powershell'))),

      client('claude-ai', T('ajuda.clientes.claudeAi.titulo'),
        p(T('ajuda.clientes.claudeAi.ainda')),
        p(T('ajuda.clientes.claudeAi.entretanto')))
    ];
  }

  function clientsSection() {
    return section('clientes',
      p(T('ajuda.clientes.transporte')),
      E('div', { class: 'help-clients', id: 'helpClients' }, clientsBody()));
  }
  // Os exemplos mudam quando o token entra ou sai deles
  function refreshClients() {
    const host = ui && ui.page.querySelector('#helpClients');
    if (host) host.replaceChildren(...clientsBody());
  }

  /* ---------- Capacidades ---------- */

  function capabilitiesSection() {
    const doc = state.doc;
    const rows = doc ? operations(doc).filter((o) => o.op['x-mcp-tool']).map(({ path, method, op }) => {
      const fixed = Object.entries(op['x-mcp-arguments'] || {}).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ');
      return E('tr', { 'data-capability': op.operationId },
        cell(op.summary),
        cell(fixed ? withEls('ajuda.capacidades.com', { ferramenta: E('code', { text: op['x-mcp-tool'] }), args: E('code', { text: fixed }) }) : E('code', { text: op['x-mcp-tool'] })),
        cell(E('code', { text: `${method} ${fullPath(path)}` })),
        cell(badge(op['x-permission'])));
    }) : [];
    return section('capacidades',
      p(T('ajuda.capacidades.intro')),
      doc ? table('help-capabilities', [T('ajuda.capacidades.oQueFaz'), T('ajuda.capacidades.ferramenta'), T('ajuda.capacidades.pedido'), T('ajuda.capacidades.permissao')], rows) : needsDoc(),
      E('h3', { text: T('ajuda.capacidades.nunca') }),
      p(T('ajuda.capacidades.nuncaIntro')),
      E('ul', { class: 'help-list help-never', id: 'helpNever' }, ['definicoes', 'sessoes', 'password', '2fa', 'tokens', 'partilhas', 'apagar']
        .map((x) => E('li', { text: T('ajuda.capacidades.nunca.' + x) }))),
      p(T('ajuda.capacidades.aindaNao'), 'help-note'));
  }

  /* ---------- Regras ---------- */

  function rulesSection() {
    const limits = (state.doc && state.doc['x-markton'].limits) || {};
    const rate = limits.requestsPerMinute || 120;
    const bad = limits.badTokens || 5;
    const lock = limits.lockMinutes || 15;
    const mb = limits.maxNoteBytes ? Math.round(limits.maxNoteBytes / 1024 / 1024) : 5;
    const rule = (id, title, ...children) => E('article', { class: 'help-card help-rule', 'data-rule': id }, E('h3', { text: title }), children);
    return section('regras',
      rule('caminhos', T('ajuda.regras.caminho'),
        p(T('ajuda.regras.caminhoTexto'))),
      rule('conflitos', T('ajuda.regras.conflitos'),
        p(T('ajuda.regras.conflitosTexto')),
        list(['substituir', 'acrescentar', 'criar', 'tarefa'].map((x) => T('ajuda.regras.conflitos.' + x)))),
      rule('historico', T('ajuda.regras.historico'),
        p(T('ajuda.regras.historicoTexto')),
        p(T('ajuda.regras.lixoTexto'))),
      rule('limite', T('ajuda.regras.limite'),
        p(T('ajuda.regras.limiteTexto', { max: rate }))),
      rule('bloqueio', T('ajuda.regras.bloqueio'),
        p(T('ajuda.regras.bloqueioTexto', { tentativas: bad, minutos: lock })),
        p(T('ajuda.regras.pararAvisar'))),
      rule('hoje', T('ajuda.regras.hoje'),
        p(limits.timeZone ? T('ajuda.regras.hojeFuso', { fuso: limits.timeZone }) : T('ajuda.regras.hojeTexto'))),
      rule('password', T('ajuda.regras.password'),
        p(T('ajuda.regras.passwordTexto'))),
      rule('tamanho', T('ajuda.regras.tamanho'),
        p(T('ajuda.regras.tamanhoTexto', { mb }))));
  }

  /* ---------- Referência MCP ---------- */

  const needsDoc = () => E('p', { class: 'doc-empty help-needs', text: state.offline ? T('ajuda.referencia.semLigacao') : state.error || T('ajuda.referencia.aCarregar') });
  const example = (summary, ...children) => E('details', { class: 'help-example' }, E('summary', { text: summary }), children);

  function argsTable(schema) {
    const props = Object.entries((schema && schema.properties) || {});
    if (!props.length) return E('p', { class: 'help-note', text: T('ajuda.mcp.semArgumentos') });
    const required = (schema.required || []);
    return table('help-args', [T('ajuda.mcp.argumento'), T('ajuda.mcp.tipo'), T('ajuda.mcp.obrigatorio'), T('ajuda.mcp.descricao')], props.map(([name, prop]) => E('tr', { 'data-arg': name },
      cell(E('code', { text: name })), cell(typeLabel(prop)), cell(yesNo(required.includes(name))), cell(prop.description || ''))));
  }

  function mcpSection() {
    const doc = state.doc;
    if (!doc) return section('mcp', needsDoc());
    const mcp = doc['x-markton'].mcp;
    const ops = operations(doc);
    return section('mcp',
      p(T('ajuda.mcp.endereco', { url: origin() + '/mcp', marcador: PLACEHOLDER })),
      p(T('ajuda.mcp.blocos')),
      mcp.tools.map((t) => {
        const routes = ops.filter((o) => o.op['x-mcp-tool'] === t.name);
        return E('article', { class: 'help-card help-tool', id: 'ajuda-mcp-' + t.name, 'data-tool': t.name },
          E('header', { class: 'help-ref-head' }, E('h3', {}, E('code', { text: t.name })), E('span', { class: 'help-ref-title', text: t.title }), badge(t.permission)),
          E('p', { text: t.description }),
          t.writeArguments.length ? p(T('ajuda.mcp.soLeitura', { n: t.writeArguments.length, args: t.writeArguments.map((a) => '`' + a + '`').join(', ') }), 'help-note') : null,
          argsTable(t.inputSchema),
          routes.length ? E('p', { class: 'help-note' }, withEls('ajuda.mcp.naApi', { rotas: routes.map((r, i) => [i ? ', ' : '', E('code', { text: `${r.method} ${fullPath(r.path)}` })]) })) : null,
          t.example
            ? [example(T('ajuda.exemploChamada'), code(json(t.example.request), 'mcp-call-' + t.name)), example(T('ajuda.exemploResposta'), code(json(t.example.response), 'mcp-response-' + t.name))]
            : example(T('ajuda.exemploChamada'), code(json({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: t.name, arguments: {} } }), 'mcp-call-' + t.name)));
      }));
  }

  /* ---------- Referência REST ---------- */

  function restSection() {
    const doc = state.doc;
    if (!doc) return section('rest', needsDoc());
    const groups = new Map();
    for (const o of operations(doc)) {
      const tag = (o.op.tags || [''])[0];
      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag).push(o);
    }
    const where = { path: T('ajuda.rest.onde.caminho'), query: T('ajuda.rest.onde.endereco'), body: T('ajuda.rest.onde.corpo') };
    const route = ({ path, method, op }) => {
      const body = op.requestBody ? op.requestBody.content['application/json'] : null;
      const need = (body && body.schema.required) || [];
      const params = [
        ...(op.parameters || []).map((x) => ({ name: x.name, in: x.in, schema: x.schema, required: x.required, description: x.description })),
        ...Object.entries((body && body.schema.properties) || {}).map(([name, prop]) => ({ name, in: 'body', schema: prop, required: need.includes(name), description: prop.description }))
      ];
      const ok = Object.keys(op.responses).filter((c) => Number(c) < 300);
      const errors = Object.keys(op.responses).filter((c) => Number(c) >= 400);
      const sample = ok.map((c) => op.responses[c].content['application/json'].example).find((x) => x !== undefined);
      return E('article', { class: 'help-card help-route', id: 'ajuda-rest-' + op.operationId, 'data-route': `${method} ${path}` },
        E('header', { class: 'help-ref-head' },
          E('h3', {}, E('span', { class: 'help-method ' + method.toLowerCase(), text: method }), ' ', E('code', { text: fullPath(path) })),
          E('span', { class: 'help-ref-title', text: op.summary }), badge(op['x-permission'])),
        E('p', { text: op.description }),
        op['x-mcp-tool'] ? E('p', { class: 'help-note' }, withEls(op['x-mcp-arguments'] ? 'ajuda.rest.noMcpCom' : 'ajuda.rest.noMcp', {
          ferramenta: E('code', { text: op['x-mcp-tool'] }),
          args: op['x-mcp-arguments'] ? E('code', { text: Object.entries(op['x-mcp-arguments']).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ') }) : undefined
        })) : null,
        params.length
          ? table('help-params', [T('ajuda.rest.parametro'), T('ajuda.rest.onde'), T('ajuda.mcp.tipo'), T('ajuda.mcp.obrigatorio'), T('ajuda.mcp.descricao')], params.map((x) => E('tr', { 'data-param': x.name },
            cell(E('code', { text: x.name })), cell(where[x.in] || x.in), cell(typeLabel(x.schema)), cell(yesNo(x.required)), cell(x.description || ''))))
          : E('p', { class: 'help-note', text: T('ajuda.rest.semParametros') }),
        E('p', { class: 'help-response' }, rich(T('ajuda.rest.resposta', { codigos: I18N.lista(ok.map((c) => '`' + c + '`'), 'disjunction') }))),
        code(op['x-codeSamples'][0].source, 'curl-' + op.operationId, T('ajuda.comandoCopiado')),
        sample !== undefined ? example(T('ajuda.exemploResposta'), code(json(sample), 'response-' + op.operationId)) : null,
        E('details', { class: 'help-example help-route-errors' }, E('summary', { text: T('ajuda.rest.erros', { codigos: errors.join(', ') }) }),
          E('dl', { class: 'help-errors' }, errors.flatMap((c) => [E('dt', {}, E('code', { text: c })), E('dd', { text: responseText(doc, op.responses[c]) })]))));
    };
    return section('rest',
      p(T('ajuda.rest.base', { url: origin() + '/api/v1', marcador: PLACEHOLDER })),
      p(T('ajuda.rest.caminho')),
      [...groups].map(([tag, list]) => E('div', { class: 'help-group', 'data-group': tag },
        E('h3', { class: 'help-group-title', text: tag }), list.map(route))));
  }

  /* ---------- Erros e OpenAPI ---------- */

  function errorsSection() {
    const doc = state.doc;
    return section('erros',
      p(T('ajuda.erros.intro')),
      doc ? table('help-error-table', [T('ajuda.erros.codigo'), T('ajuda.erros.significa'), T('ajuda.erros.fazer')], doc['x-markton'].errors.map((e) => E('tr', { 'data-error': String(e.status) },
        cell(E('code', { text: String(e.status) }), E('span', { class: 'help-error-title', text: e.title })), cell(e.meaning), cell(e.fix)))) : needsDoc(),
      doc ? example(T('ajuda.erros.exemplo'), code(json(doc['x-markton'].errors.find((e) => e.status === 409).example), 'error-example')) : null);
  }

  function openapiSection() {
    const url = origin() + '/api/v1/openapi.json';
    return section('openapi',
      p(T('ajuda.openapi.intro')),
      E('div', { class: 'help-actions' },
        E('a', { class: 'btn primary', id: 'helpOpenapi', href: '/api/v1/openapi.json', target: '_blank', rel: 'noopener' }, ui.icon('i-file'), T('ajuda.openapi.abrir')),
        E('a', { class: 'btn', id: 'helpOpenapiDownload', href: '/api/v1/openapi.json', download: 'markton-openapi.json' }, ui.icon('i-download'), T('ajuda.openapi.descarregar'))),
      p(T('ajuda.openapi.sessao')),
      code(`curl "${url}" \\\n  -H "Authorization: Bearer $MARKTON_TOKEN" -o markton-openapi.json`, 'curl-openapi', T('ajuda.comandoCopiado')),
      list([
        T('ajuda.openapi.postman'),
        T('ajuda.openapi.outros'),
        T('ajuda.openapi.n8n'),
        T('ajuda.openapi.geradores')
      ]),
      p(T('ajuda.openapi.xMarkton'), 'help-note'));
  }

  /* ---------- Página ---------- */

  // Salta para uma secção (ou para um cliente dentro de «Ligar um cliente»). O salto é imediato: a página é longa.
  function jump(target, id) {
    if (!ui || !target) return;
    ui.jumped = Date.now(); // o índice fica na secção pedida, mesmo que ela seja curta demais para chegar ao cimo
    target.scrollIntoView({ block: 'start', behavior: 'auto' });
    setActive(id);
    ui.onSection(id);
  }
  const goTo = (id) => jump(ui && ui.page.querySelector(`.help-section[data-section="${id}"]`), id);
  const goToClient = (id) => jump(ui && ui.page.querySelector(`[data-client="${id}"]`), 'clientes');
  function setActive(id) {
    if (!ui) return;
    ui.active = id;
    for (const b of ui.page.querySelectorAll('.help-link')) {
      const on = b.dataset.section === id;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
      // no telemóvel o índice é uma faixa que corre para os lados: a secção atual fica à vista
      if (on && b.parentElement.scrollWidth > b.parentElement.clientWidth) b.parentElement.scrollTo({ left: b.offsetLeft - 16, behavior: 'smooth' });
    }
  }
  // Ao correr a página, o índice acompanha a secção que está à vista
  function onScroll() {
    if (!ui || Date.now() - (ui.jumped || 0) < 250) return;
    const top = ui.page.getBoundingClientRect().top;
    const sections = [...ui.page.querySelectorAll('[data-section].help-section')];
    // a secção «à vista» é a última que já chegou ao sítio onde um salto a deixa (a margem do CSS), com uma folga
    const offset = (sections[0] ? parseFloat(getComputedStyle(sections[0]).scrollMarginTop) || 0 : 0) + 12;
    let current = SECTIONS[0].id;
    for (const s of sections) if (s.getBoundingClientRect().top - top <= offset) current = s.dataset.section;
    // no fim da página, a última secção (pode ser curta demais para chegar ao cimo)
    if (ui.page.scrollTop + ui.page.clientHeight >= ui.page.scrollHeight - 2) current = SECTIONS[SECTIONS.length - 1].id;
    if (current !== ui.active) { setActive(current); ui.onSection(current); }
  }

  function render() {
    const { page } = ui;
    const el = E;
    page.replaceChildren(el('div', { class: 'help-inner' },
      el('nav', { class: 'help-nav', id: 'helpNav', 'aria-label': T('ajuda.nestaPagina') },
        el('h1', { text: T('ajuda.titulo') }),
        el('div', { class: 'help-links' }, SECTIONS.map((s) => el('a', { class: 'help-link', href: '#/ajuda/api/' + s.id, 'data-section': s.id, onclick: (e) => { e.preventDefault(); goTo(s.id); } }, s.label)))),
      el('div', { class: 'help-body', id: 'helpBody' },
        el('p', { class: 'help-lead', text: T('ajuda.intro') }),
        startSection(), clientsSection(), capabilitiesSection(), rulesSection(), mcpSection(), restSection(), errorsSection(), openapiSection())));
    setActive(ui.active || SECTIONS[0].id);
  }

  async function load() {
    const seq = ++state.seq;
    state.error = '';
    state.offline = false;
    try {
      const res = await fetch('/api/v1/openapi.json', { credentials: 'same-origin', cache: 'no-store' });
      const data = await res.json();
      if (seq !== state.seq) return false;
      if (!res.ok) { state.error = (data && data.error) || T('ajuda.servidorRespondeu', { estado: String(res.status) }); return true; }
      state.doc = data;
    } catch {
      if (seq !== state.seq) return false;
      state.offline = true;
    }
    return true;
  }

  // Abre a página em `page`. ctx: { el, icon, copy(texto, aviso), goSettings(secção), onSection(id), section }
  async function open(page, ctx) {
    const first = !ui || ui.page !== page || !page.firstChild;
    const want = SECTIONS.some((s) => s.id === ctx.section) ? ctx.section : '';
    ui = { ...ctx, page, active: want || (ui && !first ? ui.active : SECTIONS[0].id) };
    if (first) {
      render();
      page.scrollTop = 0;
      page.addEventListener('scroll', onScroll, { passive: true });
    }
    if (want && state.doc) goTo(want);
    if (!state.doc || first) {
      const scroll = page.scrollTop;
      if ((await load()) && ui && ui.page === page) {
        render();
        page.scrollTop = scroll;
        if (want) goTo(want);
      }
    }
  }

  // Ao sair da página: o token e o resultado do teste são esquecidos
  function close() {
    state.token = '';
    state.tested = null;
    state.result = null;
    state.seq++;
    if (ui) {
      ui.page.removeEventListener('scroll', onScroll);
      ui.page.replaceChildren();
      ui = null;
    }
  }

  window.MarktonAjuda = { open, close, SECTIONS, CLIENTS, configs: (token) => configs(token || PLACEHOLDER) };
})();
