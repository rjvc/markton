'use strict';
// Antes de se chamar Markton, a app chamava-se Folha, e os ficheiros internos da pasta de dados chamavam-se .folha-*
// (.folha-secret, .folha-password.json, .folha-seguranca.json, .folha-sessoes.json, .folha-dispositivos.json,
// .folha-tokens.json, .folha-config.json, .folha-meta.json, .folha-partilhas.json e os que uma versão antiga deixou).
// Ao arrancar, antes de qualquer outra coisa ler a pasta, cada um passa a .markton-* com o mesmo conteúdo.
//
// Cada ficheiro muda de nome com um único rename, que é atómico: em qualquer momento, o ficheiro tem o nome antigo ou
// o novo, nunca os dois nem nenhum. Se o processo morrer a meio, os que já mudaram ficam com o nome novo e os outros
// com o antigo, e o arranque seguinte acaba o trabalho (é por isso que nada mais lê a pasta antes disto). O conteúdo
// não muda: a chave das sessões, a password, o 2FA e as passkeys, as sessões, os dispositivos lembrados, os tokens de
// API, os espaços, os favoritos e as partilhas continuam a valer como estavam.
//
// Se já existir o ficheiro com o nome novo, o antigo fica onde está (não se apaga nem se escreve por cima de nada) e
// o log avisa: vale o novo. Só acontece se alguém voltou a correr uma versão da Folha depois de passar ao Markton
// (ou se a Folha ainda estava a correr quando o Markton arrancou sobre a mesma pasta). Se o antigo for mais recente do
// que o novo, o aviso diz isso: foi escrito pela Folha depois da mudança e não entra no Markton sem alguém o decidir.
const fs = require('node:fs/promises');
const path = require('node:path');

const ANTIGO = '.folha-';
const NOVO = '.markton-';

// `depoisDeMudar(n)`: chamado depois de cada ficheiro mudar de nome (n = quantos já mudaram); só os testes o usam,
// para matar o processo a meio. Devolve { mudados: [nomes antigos], ficaram: [nomes antigos que já tinham o novo],
// maisRecentes: [os de `ficaram` com o antigo mais recente do que o novo] }.
async function migrarDados(dataDir, { depoisDeMudar } = {}) {
  let nomes;
  try { nomes = await fs.readdir(dataDir); } catch (e) { if (e.code === 'ENOENT') return { mudados: [], ficaram: [], maisRecentes: [] }; throw e; }
  const mudados = [];
  const ficaram = [];
  const maisRecentes = [];
  for (const nome of nomes.filter((n) => n.startsWith(ANTIGO)).sort()) {
    const de = path.join(dataDir, nome);
    const para = path.join(dataDir, NOVO + nome.slice(ANTIGO.length));
    // (lstat: uma ligação simbólica também conta como «já existe», e nunca se segue)
    const novo = await fs.lstat(para).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
    if (novo) {
      ficaram.push(nome);
      if ((await fs.lstat(de)).mtimeMs > novo.mtimeMs) maisRecentes.push(nome);
      continue;
    }
    try {
      await fs.rename(de, para);
    } catch (e) {
      // (ex.: EBUSY, um ficheiro montado à parte no contentor, como -v ./segredo:/data/.folha-secret)
      throw new Error(`Não foi possível mudar ${nome} para ${path.basename(para)} (${e.code || e.message}). Se o ficheiro está montado à parte, monta-o com o nome novo.`, { cause: e }); // i18n: fixo (registo do arranque)
    }
    mudados.push(nome);
    if (depoisDeMudar) await depoisDeMudar(mudados.length);
  }
  // Os nomes novos ficam no disco antes de alguém escrever nos ficheiros (no Windows não se abre uma pasta para isto:
  // lá o rename já é escrito assim)
  if (mudados.length) {
    let dir = null;
    try { dir = await fs.open(dataDir, 'r'); await dir.sync(); } catch { /* sem suporte */ } finally { await dir?.close().catch(() => {}); }
  }
  return { mudados, ficaram, maisRecentes };
}

module.exports = { migrarDados, ANTIGO, NOVO };
