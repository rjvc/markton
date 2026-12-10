'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readZip, createZip } = require('../helpers/zip');

test('cria ZIP válido com nomes UTF-8, deflate e ficheiros guardados sem compressão', () => {
  const zip = createZip([
    { name: 'Pasta/Olá mundo.md', data: Buffer.from('# Olá\n'.repeat(100)), mtime: new Date('2026-01-02T03:04:05') },
    { name: 'media/x.png', data: Buffer.from([1, 2, 3, 4]), stored: true }
  ]);
  const files = readZip(zip);
  assert.deepEqual(Object.keys(files), ['Pasta/Olá mundo.md', 'media/x.png']);
  assert.equal(files['Pasta/Olá mundo.md'].plain.toString(), '# Olá\n'.repeat(100));
  assert.equal(files['Pasta/Olá mundo.md'].method, 8);
  assert.ok(files['Pasta/Olá mundo.md'].utf8);
  assert.equal(files['media/x.png'].method, 0);
});

test('ZIP vazio é válido', () => {
  assert.deepEqual(readZip(createZip([])), {});
});

