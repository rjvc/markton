'use strict';
// A imagem Docker leva a licença e os avisos de terceiros, e declara a licença nos metadados OCI.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const ler = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('LICENSE é MIT e o package.json diz o mesmo', () => {
  assert.match(ler('LICENSE'), /^MIT License\n\nCopyright \(c\) \d{4} /);
  assert.equal(JSON.parse(ler('package.json')).license, 'MIT');
  assert.match(ler('THIRD_PARTY_NOTICES'), /^THIRD-PARTY NOTICES\n/);
});

test('Dockerfile: copia LICENSE e THIRD_PARTY_NOTICES e declara a licença MIT', () => {
  const docker = ler('Dockerfile');
  const copias = docker.split('\n').filter((l) => /^COPY\s/.test(l)).flatMap((l) => l.trim().split(/\s+/).slice(1, -1));
  assert.ok(copias.includes('LICENSE'), 'falta COPY LICENSE');
  assert.ok(copias.includes('THIRD_PARTY_NOTICES'), 'falta COPY THIRD_PARTY_NOTICES');
  assert.match(docker, /^LABEL\s+org\.opencontainers\.image\.licenses="MIT"\s*$/m);
});

test('.dockerignore não exclui LICENSE nem THIRD_PARTY_NOTICES', () => {
  const regras = ler('.dockerignore').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (const f of ['LICENSE', 'THIRD_PARTY_NOTICES']) {
    // o mesmo critério do Docker para estes padrões simples: a última regra que se aplica decide
    let excluido = false;
    for (const r of regras) {
      const neg = r.startsWith('!');
      const padrao = neg ? r.slice(1) : r;
      const re = new RegExp('^' + padrao.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$');
      if (re.test(f)) excluido = !neg;
    }
    assert.equal(excluido, false, f + ' está excluído pelo .dockerignore');
  }
});
