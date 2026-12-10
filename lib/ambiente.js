'use strict';
// As variáveis de ambiente que tinham nomes em português passaram a ter nomes em inglês. Os nomes antigos continuam
// a funcionar: ao arrancar, o valor do antigo passa para o novo (se o novo não estiver definido) e o log avisa que o
// nome está obsoleto. Com os dois definidos, vale o novo. O resto do servidor só lê os nomes novos.
//
// Uma destas variáveis vazia conta como não definida (tal como `${X:-30}` no Compose): o docker-compose.yaml (o do Coolify)
// passa os dois nomes vazios quando ninguém os definiu, e um TRASH_DAYS vazio não pode esconder o LIXO_DIAS que uma
// instalação antiga tem nas Environment Variables do Coolify (nem valer 0, «nunca apagar»: vale o valor por omissão).
const RENOMEADAS = {
  LIXO_DIAS: 'TRASH_DAYS',
  LEMBRAR_DIAS: 'REMEMBER_DAYS',
  SESSAO_INATIVA_DIAS: 'SESSION_IDLE_DAYS',
  API_PEDIDOS_MIN: 'API_REQUESTS_PER_MIN',
  API_MB_MIN: 'API_MB_PER_MIN',
  DISCO_MIN_MB: 'DISK_MIN_MB',
  HSTS_SUBDOMINIOS: 'HSTS_SUBDOMAINS',
  BACKUP_INTERVALO_MIN: 'BACKUP_INTERVAL_MIN'
};

// Muda `env` (process.env) e devolve os avisos para o log
function aplicarNomesAntigos(env) {
  const avisos = [];
  for (const [antigo, novo] of Object.entries(RENOMEADAS)) {
    for (const k of [antigo, novo]) if (env[k] === '') delete env[k];
    if (env[antigo] === undefined) continue;
    if (env[novo] === undefined) {
      env[novo] = env[antigo];
      avisos.push(`AVISO: a variável ${antigo} está obsoleta: usa ${novo} (por agora, ${antigo} continua a valer).`); // i18n: fixo (registo do arranque)
    } else {
      avisos.push(`AVISO: a variável ${antigo} está obsoleta e foi ignorada: vale ${novo}. Tira ${antigo} do ambiente.`); // i18n: fixo (registo do arranque)
    }
  }
  return avisos;
}

module.exports = { RENOMEADAS, aplicarNomesAntigos };
