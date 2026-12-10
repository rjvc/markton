'use strict';
// A pasta de dados sobrevive a um novo deploy? Num contentor, só se estiver num volume com nome ou numa pasta do
// servidor (bind mount). Na camada do próprio contentor (overlay), num volume anónimo (o VOLUME /data do Dockerfile,
// quando ninguém monta nada em /data) ou num tmpfs, um deploy novo cria outro contentor e a app arranca com a pasta
// vazia: sem a conta (abre-se o assistente) e sem as notas. Foi o que aconteceu no Coolify com o build pack
// Dockerfile sem Storage em /data.
//
// Como se decide (só em Linux, só dentro de um contentor):
// - Contentor: existe /.dockerenv (Docker) ou /run/.containerenv (Podman), ou /proc/1/cgroup refere docker,
//   containerd, kubepods ou libpod, ou a raiz (/) é um overlay. Fora de um contentor (o Markton a correr direto no
//   servidor, Windows, macOS) não há aviso: a pasta de dados é a do disco.
// - O ponto de montagem da pasta de dados é a linha de /proc/self/mountinfo com o caminho mais comprido que a contém
//   (a pasta pode estar dentro de um volume: /srv/markton num volume em /srv).
// - Não persistente: esse ponto é a raiz (/), a camada do contentor; é um tmpfs; é um volume anónimo (a origem é
//   .../volumes/<64 hexadecimais>/_data, o nome que o Docker e o Podman dão a um volume sem nome); ou é um emptyDir do
//   Kubernetes (.../kubernetes.io~empty-dir/...). Com o Docker dentro de um contentor (Docker-in-Docker, o Coolify
//   num contentor, sysbox), a pasta do Docker de dentro pode estar num volume do Docker de fora, e a origem traz os
//   dois: .../volumes/<de fora>/_data/volumes/<de dentro>/_data. Conta o de dentro, o último.
// - Persistente: tudo o resto, isto é, um volume com nome (.../volumes/<nome>/_data) ou uma pasta do servidor.
const fs = require('node:fs');
const path = require('node:path');

// (o mountinfo escapa espaços, tabs, \n e \ como \040, \011, \012 e \134)
const desescapar = (s) => String(s || '').replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));

// Cada linha: «36 35 98:0 /origem /ponto opções [campos opcionais] - tipo fonte opções»
function lerMountinfo(texto) {
  const out = [];
  for (const linha of String(texto || '').split('\n')) {
    const sep = linha.indexOf(' - ');
    if (sep < 0) continue;
    const c = linha.slice(0, sep).split(' ');
    const d = linha.slice(sep + 3).split(' ');
    if (c.length < 5) continue;
    out.push({ origem: desescapar(c[3]), ponto: desescapar(c[4]), tipo: d[0] || '', fonte: desescapar(d[1]) });
  }
  return out;
}

// A montagem que contém a pasta (a última com o caminho mais comprido: uma montagem por cima de outra no mesmo
// ponto esconde a de baixo)
function montagemDe(montagens, pasta) {
  let melhor = null;
  for (const m of montagens) {
    const dentro = m.ponto === '/' || pasta === m.ponto || pasta.startsWith(m.ponto.endsWith('/') ? m.ponto : m.ponto + '/');
    if (dentro && (!melhor || m.ponto.length >= melhor.ponto.length)) melhor = m;
  }
  return melhor;
}

const VOLUME = /\/volumes\/([^/]+)\/_data(?=\/|$)/g;
const ANONIMO = /^[0-9a-f]{64}$/;
// O nome do volume da origem (o último, o do Docker de dentro quando há Docker num contentor); null se não for um volume
function volumeDe(origem) {
  let nome = null;
  for (const r of origem.matchAll(VOLUME)) nome = r[1];
  return nome;
}
const EMPTY_DIR = /\/kubernetes\.io~empty-dir\//;

// O que se sabe da montagem da pasta: { persistente, motivo, ponto }. motivo: 'raiz' (a camada do contentor),
// 'tmpfs', 'anonimo', 'empty-dir', 'volume' (um volume com nome) ou 'pasta' (uma pasta do servidor)
function classificar(montagens, pasta) {
  const m = montagemDe(montagens, pasta);
  if (!m) return { persistente: false, motivo: 'raiz', ponto: '/' };
  if (m.ponto === '/') return { persistente: false, motivo: 'raiz', ponto: '/' };
  if (m.tipo === 'tmpfs' || m.tipo === 'ramfs') return { persistente: false, motivo: 'tmpfs', ponto: m.ponto };
  if (EMPTY_DIR.test(m.origem)) return { persistente: false, motivo: 'empty-dir', ponto: m.ponto };
  const volume = volumeDe(m.origem);
  if (volume !== null) return ANONIMO.test(volume)
    ? { persistente: false, motivo: 'anonimo', ponto: m.ponto }
    : { persistente: true, motivo: 'volume', ponto: m.ponto };
  return { persistente: true, motivo: 'pasta', ponto: m.ponto };
}

function emContentor({ existe, ler, montagens }) {
  if (existe('/.dockerenv') || existe('/run/.containerenv')) return true;
  let cgroup = '';
  try { cgroup = ler('/proc/1/cgroup'); } catch { /* sem /proc */ }
  if (/docker|containerd|kubepods|libpod/.test(cgroup)) return true;
  const raiz = montagens.find((m) => m.ponto === '/');
  return Boolean(raiz && raiz.tipo === 'overlay');
}

// { verificado, persistente, motivo, ponto }. verificado: false fora de Linux ou de um contentor (aí, persistente:
// true, sem aviso). As funções de leitura entram por parâmetro, para os testes.
function verificarPersistencia({ dataDir, plataforma = process.platform, ler = (f) => fs.readFileSync(f, 'utf8'), existe = fs.existsSync, real = fs.realpathSync } = {}) {
  if (plataforma !== 'linux') return { verificado: false, persistente: true, motivo: 'plataforma' };
  let texto = '';
  try { texto = ler('/proc/self/mountinfo'); } catch { return { verificado: false, persistente: true, motivo: 'sem-mountinfo' }; }
  const montagens = lerMountinfo(texto);
  if (!emContentor({ existe, ler, montagens })) return { verificado: false, persistente: true, motivo: 'fora-de-contentor' };
  let pasta = path.posix.resolve(dataDir); // (só se chega aqui em Linux; nos testes, também no Windows)
  try { pasta = real(pasta); } catch { /* ainda não existe: o caminho como está */ }
  return { verificado: true, ...classificar(montagens, pasta) };
}

module.exports = { lerMountinfo, montagemDe, classificar, verificarPersistencia };
