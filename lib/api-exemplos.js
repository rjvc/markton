'use strict';
// Exemplos para a documentação da API e do servidor MCP (lib/openapi.js), nas duas línguas da app: por cada operação
// de lib/notas.js, uma chamada ("args") e o que ela devolve ("result"), e os exemplos próprios de algumas rotas
// (ROTAS, pelo id da rota de lib/api-rotas.js). Os resultados são os que as operações dão sobre o caderno SEED (com
// as pastas de SPACES marcadas como espaço) e o relógio em NOW: um teste corre cada exemplo, nas duas línguas, e
// falha se a resposta real deixar de ter esta forma, ou se uma operação do registo não tiver exemplo. Só os
// "updated" (a data do ficheiro) e o nome no lixo variam.
//
// O caderno de cada língua são notas de exemplo (dados, não interface): estão em lib/api-exemplos.json, e não no
// dicionário. A pasta do diário é a de omissão da app, que não muda com a língua.
const { DEFAULT_DIRS } = require('../public/js/espacos.js');
const DIARIO = DEFAULT_DIRS.diario;

// 7 de dezembro de 2026, 10:30 (hora do servidor)
const NOW = () => new Date(2026, 11, 7, 10, 30);

function caderno({ seed, spaces, main, plano, fornecedores, rascunho, cliente, tarefa, tag, projeto, prop, procurar, nova, acrescentar, tokenNome, replace, daily, snippets }) {
  const PLANO = { path: plano.path, name: plano.path, folder: '' };
  const workSpace = plano.space;
  const clientsSpace = spaces.find((s) => s !== workSpace);
  const EXAMPLES = {
    search_notes: {
      args: { query: procurar, space: workSpace, limit: 5 },
      result: {
        results: [
          { ...PLANO, updated: 1796639400123.5, snippet: snippets.plano },
          { path: fornecedores, name: fornecedores, folder: '', updated: 1796632200456.75, snippet: snippets.fornecedores }
        ]
      }
    },
    list_notes: {
      args: { space: clientsSpace, properties: prop.filtro },
      result: {
        space: clientsSpace,
        total: 1,
        notes: [
          { path: cliente.name, name: cliente.name, folder: '', updated: 1796628600987.5, size: cliente.size, tags: [], properties: prop.todas }
        ]
      }
    },
    read_note: {
      args: { space: workSpace, path: plano.path },
      result: { ...PLANO, updated: 1796639400123.5, tags: [tag, projeto], properties: {}, content: seed[workSpace + '/' + plano.path] }
    },
    create_note: {
      args: { space: workSpace, path: nova.path, content: nova.content },
      result: { path: nova.path, name: nova.path, updated: 1796643000789.25 }
    },
    update_note: {
      args: { space: workSpace, path: plano.path, mode: 'append', content: acrescentar },
      result: { path: plano.path, name: plano.path, updated: 1796643000789.25 }
    },
    list_tags: {
      args: { space: workSpace },
      result: { tags: [{ tag: projeto, count: 2 }, { tag, count: 1 }] }
    },
    list_spaces: {
      args: {},
      result: { spaces: [{ name: main, notes: 1, main: true }, ...spaces.map((s) => ({ name: s, notes: Object.keys(seed).filter((p) => p.startsWith(s + '/')).length }))] }
    },
    backlinks: {
      args: { space: workSpace, path: fornecedores },
      result: { path: fornecedores, backlinks: [{ ...PLANO, snippet: snippets.backlink }] }
    },
    daily_note: {
      args: { date: '2026-12-07' },
      result: { path: DIARIO + '/2026-12-07', name: '2026-12-07', folder: DIARIO, updated: 1796635800654.5, tags: [], properties: {}, content: seed[DIARIO + '/2026-12-07'], date: '2026-12-07', created: false }
    },
    list_tasks: {
      args: { space: workSpace, to: '2026-12-10' },
      result: { space: workSpace, today: '2026-12-07', total: 1, tasks: [{ ...PLANO, line: 3, text: tarefa, done: false, due: '2026-12-10', tags: [tag], overdue: false }] }
    },
    complete_task: {
      args: { space: workSpace, path: plano.path, line: 3, text: tarefa },
      result: { path: plano.path, line: 3, text: tarefa, done: true, updated: 1796643000789.25 }
    },
    move_to_trash: {
      args: { space: workSpace, path: rascunho },
      result: { path: rascunho, trash: `${workSpace} - ${rascunho} 2026-12-07T10-30-00-000Z-5a35.md` }
    }
  };
  // Os exemplos próprios de algumas rotas (lib/api-rotas.js), pelo id da rota
  const ROTAS = {
    check_token: { result: { name: 'Markton', api: 1, token: { name: tokenNome, scope: 'write' } } },
    replace_note: {
      args: { space: workSpace, path: plano.path, mode: 'replace', baseUpdated: 1796639400123.5, content: replace },
      result: { path: plano.path, name: plano.path, updated: 1796643000789.25 }
    },
    create_daily_note: {
      args: { date: '2026-12-08', create: true },
      result: { path: DIARIO + '/2026-12-08', name: '2026-12-08', folder: DIARIO, updated: 1796643000789.25, tags: [], properties: {}, content: daily, date: '2026-12-08', created: true }
    }
  };
  return { EXAMPLES, ROTAS, SEED: seed, SPACES: spaces, NOW };
}

const DADOS = require('./api-exemplos.json');
const PT = caderno(DADOS['pt-PT']);
const EN = caderno(DADOS.en);

const POR_LINGUA = { 'pt-PT': PT, en: EN };
// Os exemplos de uma língua da app ('en' ou 'pt-PT'; outra qualquer dá os ingleses)
const exemplos = (lingua) => POR_LINGUA[lingua] || EN;

// (os de sempre: os portugueses)
module.exports = { exemplos, EXAMPLES: PT.EXAMPLES, SEED: PT.SEED, SPACES: PT.SPACES, NOW };
