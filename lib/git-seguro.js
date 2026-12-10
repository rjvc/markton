'use strict';
// O git a falar com um repositório remoto (o backup: push e fetch, lib/backup.js; repor: clone, lib/restauro-git.js;
// «Testar ligação»: ls-remote), sempre com as mesmas proteções:
// - só https (http só para endereços privados com BACKUP_GIT_ALLOW_PRIVATE, ou com BACKUP_GIT_HTTP no repositório do
//   ambiente); file://, ssh://, git:// e o resto são recusados também pelo próprio git (protocol.allow=never);
// - nada da rede interna (SSRF): o nome é resolvido aqui, todos os endereços têm de ser públicos, e o git liga-se a
//   esses mesmos endereços (http.curloptResolve: nada de DNS rebinding); sem redirecionamentos;
// - sem hooks, sem submódulos, sem a configuração do sistema nem do utilizador, sem guardar credenciais, sem perguntar;
// - o token vai num cabeçalho (http.extraHeader) passado pelo ambiente desse comando, nunca na linha de comandos (que
//   qualquer processo pode ler) nem na configuração do repositório.
//
// BACKUP_GIT_ALLOW_PRIVATE=true (só no ambiente do servidor; a app e a API nunca o ligam): aceita endereços privados e
// localhost, por https ou http, para quem tem o Gitea ou o Forgejo na rede local. Com ele ligado, quem configura o
// backup na app consegue chegar a máquinas da rede interna.
const net = require('node:net');
const dns = require('node:dns').promises;
const { httpError } = require('./erro');

// Endereços que não são da Internet pública: rede local, loopback, link-local, CGNAT, multicast, reservados
const BLOCKED = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) {
  BLOCKED.addSubnet(a, n, 'ipv4');
}
// (::ffff:a.b.c.d não precisa de regra: o BlockList verifica-o pelas regras do IPv4; uma regra ::ffff:0:0/96 apanhava
// todos os endereços IPv4, também os públicos. ::/96 apanha o :: e os antigos IPv4-compatíveis)
for (const [a, n] of [['::', 96], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) {
  BLOCKED.addSubnet(a, n, 'ipv6');
}
function isPublic(addr) {
  const type = net.isIP(addr);
  if (!type) return false;
  return !BLOCKED.check(addr, type === 4 ? 'ipv4' : 'ipv6');
}

const defaultLookup = (h) => dns.lookup(h, { all: true, verbatim: true });

// O URL de um repositório: { url (sem credenciais), host, port, resolve (para http.curloptResolve, ou null com um IP) }.
// allowPrivate: BACKUP_GIT_ALLOW_PRIVATE (endereços privados e localhost, por https ou http). allowHttp: http:// também
// para endereços públicos (BACKUP_GIT_HTTP, só para o repositório do ambiente). lookup: para os testes.
async function checkUrl(raw, { allowPrivate = false, allowHttp = false, lookup = defaultLookup } = {}) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw httpError(400, 'erro.restauroGit.url'); }
  const http = u.protocol === 'http:';
  if (u.protocol !== 'https:' && !(http && (allowPrivate || allowHttp))) throw httpError(400, 'erro.restauroGit.soHttps');
  if (u.username || u.password) throw httpError(400, 'erro.restauroGit.credenciaisNoUrl');
  if (!u.hostname || u.hash || u.search) throw httpError(400, 'erro.restauroGit.url');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const port = Number(u.port) || (http ? 80 : 443);
  if (!allowPrivate && /^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw httpError(400, 'erro.restauroGit.redeInterna', { host });
  let addrs;
  if (net.isIP(host)) addrs = [host];
  else {
    try { addrs = (await lookup(host)).map((a) => a.address); } catch { throw httpError(400, 'erro.restauroGit.nome', { host }); }
  }
  if (!addrs.length) throw httpError(400, 'erro.restauroGit.nome', { host });
  if (!allowPrivate && !addrs.every(isPublic)) throw httpError(400, 'erro.restauroGit.redeInterna', { host });
  // (com BACKUP_GIT_ALLOW_PRIVATE sozinho, o http:// é só para a rede local: para a Internet continua a ser https)
  if (http && !allowHttp && addrs.some(isPublic)) throw httpError(400, 'erro.restauroGit.soHttps');
  // (o git liga-se aos endereços que acabaram de ser verificados, e não aos que o DNS der daqui a um instante)
  const pinned = addrs.map((a) => (net.isIP(a) === 6 ? `[${a}]` : a)).join(',');
  return { url: u.href, host, port, resolve: net.isIP(host) ? null : `${host}:${port}:${pinned}` };
}

// basic: o valor do cabeçalho Authorization: Basic (já em base64), ou '' sem autenticação
const basicOf = (token) => (token ? Buffer.from('x-access-token:' + token).toString('base64') : '');

// Os -c de cada comando. hooks: uma pasta vazia (core.hooksPath); resolve: o http.curloptResolve de checkUrl.
function safeArgs({ hooks, resolve = null, allowHttp = false }) {
  return [
    'core.hooksPath=' + hooks, 'protocol.allow=never', 'protocol.https.allow=always', ...(allowHttp ? ['protocol.http.allow=always'] : []),
    'http.followRedirects=false', 'core.symlinks=false', 'submodule.recurse=false', 'core.fsmonitor=false', 'credential.helper=',
    'core.askPass=', 'safe.directory=*', ...(resolve ? ['http.curloptResolve=' + resolve] : [])
  ].flatMap((c) => ['-c', c]);
}

// O ambiente de cada comando: sem perguntar nada, sem a configuração do sistema nem do utilizador (globalFile: um
// ficheiro vazio), e o cabeçalho de autenticação só aqui
function safeEnv({ basic = '', globalFile, allowHttp = false }) {
  return {
    ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: globalFile,
    LC_ALL: 'C', GIT_PROTOCOL_FROM_USER: '0', GIT_ALLOW_PROTOCOL: allowHttp ? 'https:http' : 'https',
    ...(basic ? { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: 'Authorization: Basic ' + basic } : { GIT_CONFIG_COUNT: '0' })
  };
}

module.exports = { checkUrl, isPublic, basicOf, safeArgs, safeEnv };
