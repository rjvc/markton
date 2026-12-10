'use strict';
// lib/persistencia.js: a pasta de dados está num volume que sobrevive a um novo deploy? As linhas de mountinfo são
// as que o Docker (Docker Desktop, Linux) dá dentro de um contentor alpine.
const test = require('node:test');
const assert = require('node:assert/strict');
const { lerMountinfo, verificarPersistencia } = require('../../lib/persistencia');

const RAIZ = '1696 1024 0:86 / / rw,relatime - overlay overlay rw,lowerdir=/var/lib/docker/overlay2/l/ABC:/var/lib/docker/overlay2/l/DEF,upperdir=/var/lib/docker/overlay2/123/diff,workdir=/var/lib/docker/overlay2/123/work';
const BASE = [
  RAIZ,
  '1698 1696 0:194 / /proc rw,nosuid,nodev,noexec,relatime - proc proc rw',
  '1699 1696 0:195 / /dev rw,nosuid - tmpfs tmpfs rw,size=65536k,mode=755',
  '1702 1701 0:25 / /sys/fs/cgroup ro,nosuid,nodev,noexec,relatime - cgroup2 cgroup rw,nsdelegate',
  '1704 1699 0:198 / /dev/shm rw,nosuid,nodev,noexec,relatime - tmpfs shm rw,size=65536k'
];
const NOMEADO = '1705 1696 8:64 /var/lib/docker/volumes/markton_data/_data /data rw,relatime master:402 - ext4 /dev/sde rw';
const ANONIMO = '1705 1696 8:64 /var/lib/docker/volumes/0007e715f23e13a47dccf6c53a850e7d3cd4df15aafaf137e22af503c9f35a3c/_data /data rw,relatime master:402 - ext4 /dev/sde rw';
const PASTA = '1705 1696 8:1 /srv/markton /data rw,relatime - ext4 /dev/sda1 rw';
const TMPFS = '1705 1696 0:199 / /data rw,nosuid,nodev,noexec,relatime - tmpfs tmpfs rw';

// O ambiente de um contentor Docker: /.dockerenv e o mountinfo dado; cgroup v2 (0::/, sem o nome do motor)
function contentor(linhas, { dockerenv = true, cgroup = '0::/\n', dataDir = '/data' } = {}) {
  const ficheiros = { '/proc/self/mountinfo': linhas.join('\n') + '\n', '/proc/1/cgroup': cgroup };
  return verificarPersistencia({
    dataDir,
    plataforma: 'linux',
    ler: (f) => { if (!(f in ficheiros)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return ficheiros[f]; },
    existe: (f) => f === '/.dockerenv' && dockerenv,
    real: (p) => p
  });
}

test('volume com nome em /data: persistente', () => {
  assert.deepEqual(contentor([...BASE, NOMEADO]), { verificado: true, persistente: true, motivo: 'volume', ponto: '/data' });
});

test('pasta do servidor (bind mount) em /data: persistente', () => {
  assert.deepEqual(contentor([...BASE, PASTA]), { verificado: true, persistente: true, motivo: 'pasta', ponto: '/data' });
  // (a do Docker Desktop no Windows: 9p, com a origem no disco do Windows)
  const nove = '1705 1696 0:121 /Users/eu/markton /data rw,noatime - 9p C:\\134 rw,aname=drvfs;path=C:\\;uid=0;gid=0';
  assert.equal(contentor([...BASE, nove]).motivo, 'pasta');
});

test('sem nada montado: a pasta está na camada do contentor (overlay), não persistente', () => {
  assert.deepEqual(contentor(BASE), { verificado: true, persistente: false, motivo: 'raiz', ponto: '/' });
});

test('volume anónimo (o VOLUME /data do Dockerfile, sem volume nem Storage): não persistente', () => {
  assert.deepEqual(contentor([...BASE, ANONIMO]), { verificado: true, persistente: false, motivo: 'anonimo', ponto: '/data' });
  // (Podman: o mesmo nome de 64 hexadecimais, noutra pasta)
  const podman = '700 600 0:50 /home/eu/.local/share/containers/storage/volumes/' + 'a'.repeat(64) + '/_data /data rw - xfs /dev/vda2 rw';
  assert.equal(contentor([...BASE, podman], { dockerenv: false, cgroup: '0::/\n' }).motivo, 'anonimo');
});

test('Docker dentro de um contentor (o Coolify em Docker-in-Docker): conta o volume de dentro, o último da origem', () => {
  // A linha que o Coolify v4.7.10 deu, num Docker-in-Docker com a pasta do Docker de dentro num volume anónimo do de fora
  const coolify = '2082 2073 8:64 /data/docker/volumes/a44503bb35c49288fa97ffb49ca5aaf8f7df505a47ccc666b5c42cb6ea9e1160/_data/volumes/zlcrletgplmgfxuzbypquktd_markton-data/_data /data rw,relatime master:304 - ext4 /dev/sde rw';
  assert.deepEqual(contentor([...BASE, coolify]), { verificado: true, persistente: true, motivo: 'volume', ponto: '/data' });
  // (ao contrário: um volume anónimo dentro de um Docker cuja pasta está num volume com nome)
  const dentro = '2082 2073 8:64 /var/lib/docker/volumes/dind_data/_data/volumes/' + 'b'.repeat(64) + '/_data /data rw - ext4 /dev/sde rw';
  assert.equal(contentor([...BASE, dentro]).motivo, 'anonimo');
});

test('tmpfs e emptyDir do Kubernetes: não persistentes', () => {
  assert.equal(contentor([...BASE, TMPFS]).motivo, 'tmpfs');
  const emptyDir = '900 800 253:0 /var/lib/kubelet/pods/9f1c/volumes/kubernetes.io~empty-dir/dados /data rw - ext4 /dev/vda1 rw';
  assert.equal(contentor([...BASE, emptyDir], { dockerenv: false, cgroup: '0::/kubepods/besteffort/pod9f1c\n' }).motivo, 'empty-dir');
  const pvc = '900 800 253:0 /var/lib/kubelet/pods/9f1c/volumes/kubernetes.io~csi/pvc-1/mount /data rw - ext4 /dev/vdb rw';
  assert.equal(contentor([...BASE, pvc], { dockerenv: false, cgroup: '0::/kubepods/besteffort/pod9f1c\n' }).persistente, true);
});

test('pasta de dados dentro de uma montagem: conta a montagem mais funda que a contém', () => {
  const srv = '1705 1696 8:64 /var/lib/docker/volumes/dados/_data /srv rw,relatime - ext4 /dev/sde rw';
  assert.deepEqual(contentor([...BASE, srv], { dataDir: '/srv/markton/notas' }), { verificado: true, persistente: true, motivo: 'volume', ponto: '/srv' });
  // /srvx não está dentro de /srv
  assert.equal(contentor([...BASE, srv], { dataDir: '/srvx' }).motivo, 'raiz');
  // um tmpfs por cima de uma pasta do volume ganha (é o que a app vê)
  const tmp = '1710 1705 0:200 / /srv/markton rw - tmpfs tmpfs rw';
  assert.equal(contentor([...BASE, srv, tmp], { dataDir: '/srv/markton' }).motivo, 'tmpfs');
});

test('fora de um contentor (o servidor direto no Linux), no Windows e no macOS: não se verifica, sem aviso', () => {
  const host = [
    '22 1 8:1 / / rw,relatime shared:1 - ext4 /dev/sda1 rw',
    '23 22 0:21 / /proc rw,nosuid,nodev,noexec,relatime shared:12 - proc proc rw',
    '25 22 0:23 / /run rw,nosuid,nodev shared:5 - tmpfs tmpfs rw,size=816028k,mode=755'
  ];
  assert.deepEqual(contentor(host, { dockerenv: false, cgroup: '0::/init.scope\n', dataDir: '/home/eu/markton/data' }),
    { verificado: false, persistente: true, motivo: 'fora-de-contentor' });
  for (const plataforma of ['win32', 'darwin']) {
    assert.deepEqual(verificarPersistencia({ dataDir: '/data', plataforma }), { verificado: false, persistente: true, motivo: 'plataforma' });
  }
});

test('contentor sem /.dockerenv: reconhecido pelo cgroup (v1) ou pela raiz em overlay', () => {
  assert.equal(contentor(BASE, { dockerenv: false, cgroup: '12:pids:/docker/abc123\n' }).verificado, true);
  assert.equal(contentor(BASE, { dockerenv: false, cgroup: '0::/\n' }).verificado, true); // (a raiz é overlay)
});

test('mountinfo: caminhos com espaços (escapados como \\040) e campos opcionais', () => {
  const [m] = lerMountinfo('40 30 8:1 /srv/as\\040minhas\\040notas /data rw shared:3 master:1 - ext4 /dev/sda1 rw\n');
  assert.deepEqual(m, { origem: '/srv/as minhas notas', ponto: '/data', tipo: 'ext4', fonte: '/dev/sda1' });
});
