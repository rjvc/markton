'use strict';
// Notas cifradas: o formato do ficheiro e a cifra (public/js/cifra.js, o mesmo ficheiro que o browser usa).
// Os vetores são feitos e conferidos com node:crypto, uma implementação independente da WebCrypto que a Folha usa.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const C = require('../../public/js/cifra.js');
const I18N = require('../../public/js/i18n.js');
// A mensagem de um erro da cifra em português (o erro leva a chave e os parâmetros; a mensagem vem na língua da app,
// que no node é o inglês)
const pt = (e) => I18N.criar('pt-PT').t(e.chave, e.params);
const tPt = I18N.criar('pt-PT').t;

const MAGIC = 'Nota cifrada pelo Markton, versão 2';
const MAGIC_V1 = 'Nota cifrada pelo Markton, versão 1';
// Os cabeçalhos de quando a app se chamava Folha: os ficheiros desse tempo continuam a abrir
const FOLHA = 'Nota cifrada pela Folha, versão 2';
const FOLHA_V1 = 'Nota cifrada pela Folha, versão 1';
const AVISO_FOLHA = 'Só se abre na Folha, com a frase-passe. Não alteres este ficheiro: qualquer mudança impede que se abra.';
const FRASE = 'correta bateria cavalo agrafo';
const TEXTO = '---\nestado: secreto\n---\n# Cofre\n\nO código do cofre é 4721. Açúcar, pão e maçãs.\n- [ ] mudar o código\n';
const AVISO = 'Só se abre no Markton, com a frase-passe. Não alteres este ficheiro: qualquer mudança impede que se abra.';

// Vetor da versão 2 (feito com node:crypto: PBKDF2-HMAC-SHA256, 600 000 iterações; AES-256-GCM com o cabeçalho, menos
// o aviso, como AAD: a primeira linha e os sete campos, por ordem, separados por "\n")
const NOTA = 'Pessoal/Cofre de São João';
const VETOR = {
  frase: FRASE,
  sal: '000102030405060708090a0b0c0d0e0f',
  iv: 'b0b1b2b3b4b5b6b7b8b9babb',
  chave: 'f84a97c22b4b11ca5c56462497184d6b80cb83a165aac3ad295a3c27a3bcb7b7',
  texto: TEXTO,
  aad: [
    MAGIC,
    'cifra: AES-256-GCM',
    'chave: PBKDF2-HMAC-SHA256',
    'iteracoes: 600000',
    'sal: AAECAwQFBgcICQoLDA0ODw==',
    'iv: sLGys7S1tre4ubq7',
    'nota: "Pessoal/Cofre de São João"',
    'contador: 7'
  ].join('\n'),
  ficheiro: [
    MAGIC,
    AVISO,
    'cifra: AES-256-GCM',
    'chave: PBKDF2-HMAC-SHA256',
    'iteracoes: 600000',
    'sal: AAECAwQFBgcICQoLDA0ODw==',
    'iv: sLGys7S1tre4ubq7',
    'nota: "Pessoal/Cofre de São João"',
    'contador: 7',
    '',
    'e0JmMyn1HKGXH/vHgJjcl/Zy1q+lNG3GvxTbSX5ikK33veKMfUPDL8BHpvTPz3C/YzfraJaueEFV',
    '33H/ztcWIgfaVV7bjkKbImJwkU6R5zloXAIdprScP2StuH3bZ2VXXs31cDaCu2QPvgtYaP5M4aU+',
    '0F3e4RLKI/mIf4Y=',
    ''
  ].join('\n')
};

// O mesmo vetor, num ficheiro escrito pela Folha (antes de a app se chamar Markton): o cabeçalho é outro, e entra no
// AAD tal como está no ficheiro
const VETOR_FOLHA = {
  frase: FRASE,
  sal: '000102030405060708090a0b0c0d0e0f',
  iv: 'b0b1b2b3b4b5b6b7b8b9babb',
  chave: 'f84a97c22b4b11ca5c56462497184d6b80cb83a165aac3ad295a3c27a3bcb7b7',
  texto: TEXTO,
  aad: [
    FOLHA,
    'cifra: AES-256-GCM',
    'chave: PBKDF2-HMAC-SHA256',
    'iteracoes: 600000',
    'sal: AAECAwQFBgcICQoLDA0ODw==',
    'iv: sLGys7S1tre4ubq7',
    'nota: "Pessoal/Cofre de São João"',
    'contador: 7'
  ].join('\n'),
  ficheiro: [
    FOLHA,
    AVISO_FOLHA,
    'cifra: AES-256-GCM',
    'chave: PBKDF2-HMAC-SHA256',
    'iteracoes: 600000',
    'sal: AAECAwQFBgcICQoLDA0ODw==',
    'iv: sLGys7S1tre4ubq7',
    'nota: "Pessoal/Cofre de São João"',
    'contador: 7',
    '',
    'e0JmMyn1HKGXH/vHgJjcl/Zy1q+lNG3GvxTbSX5ikK33veKMfUPDL8BHpvTPz3C/YzfraJaueEFV',
    '33H/ztcWIgfaVV7bjkKbImJwkU6R5zloXAIdprScP2StuH3bZ2VXXs31cDaCu2QPvgtYaDQQ5Vib',
    'YUDVvKiZDdJu3SI=',
    ''
  ].join('\n')
};

// Vetor da versão 1 (de antes: o AAD é só a primeira linha, e o ficheiro não diz de que nota é). Só a Folha
// escreveu ficheiros da versão 1, por isso o vetor tem o cabeçalho dela
const VETOR_V1 = {
  frase: FRASE,
  iv: 'a0a1a2a3a4a5a6a7a8a9aaab',
  texto: TEXTO,
  ficheiro: [
    FOLHA_V1,
    AVISO_FOLHA,
    'cifra: AES-256-GCM',
    'chave: PBKDF2-HMAC-SHA256',
    'iteracoes: 600000',
    'sal: AAECAwQFBgcICQoLDA0ODw==',
    'iv: oKGio6Slpqeoqaqr',
    '',
    'HtDzA765Bm/yyrpk3WVmhaQ+xuVrWPQW3ZyY7s7Df0nxRg3pbtAbLEdziKQDa0E4C0Isysp8gXFl',
    'KAey8RHVY3c45Q2Mb9WQ2J4EGmsgVybe/5y+PhZlHeoOVpzZjHW+VGAw2Ifnnl5IUTBToBVZ0xFK',
    '5wpIRsMY/N47AvQ=',
    ''
  ].join('\n')
};

// Decifra um ficheiro (versão 1 ou 2) só com node:crypto (o que o script do README faz)
function decifrarComNode(ficheiro, frase) {
  const [head, body] = ficheiro.split('\n\n');
  const linhas = head.split('\n');
  const campo = (n) => linhas.find((l) => l.startsWith(n + ': ')).slice(n.length + 2);
  const aad = linhas[0].endsWith(', versão 1') ? linhas[0] : [linhas[0], ...C.FIELDS.map((n) => n + ': ' + campo(n))].join('\n');
  const dados = Buffer.from(body.replace(/\s/g, ''), 'base64');
  const chave = crypto.pbkdf2Sync(frase.normalize('NFC'), Buffer.from(campo('sal'), 'base64'), Number(campo('iteracoes')), 32, 'sha256');
  const d = crypto.createDecipheriv('aes-256-gcm', chave, Buffer.from(campo('iv'), 'base64'));
  d.setAAD(Buffer.from(aad, 'utf8'));
  d.setAuthTag(dados.subarray(dados.length - 16));
  return Buffer.concat([d.update(dados.subarray(0, dados.length - 16)), d.final()]).toString('utf8');
}
const erro = (code) => (e) => e instanceof C.CifraError && e.code === code;
// troca um caráter do ficheiro por outro (ambos válidos em base64)
const trocar = (ficheiro, i) => ficheiro.slice(0, i) + (ficheiro[i] === 'A' ? 'B' : 'A') + ficheiro.slice(i + 1);
const P = 'Notas/Teste'; // o caminho das notas cifradas nos testes que não são sobre o caminho
const cifrar = (texto, frase, opts = {}) => C.encrypt(texto, frase, { path: P, ...opts });

test('parâmetros: versão 2 (lê também a 1); AES-256-GCM, PBKDF2-HMAC-SHA256 com pelo menos 600 000 iterações, sal de 16 bytes e IV de 96 bits', () => {
  assert.equal(C.VERSION, 2);
  assert.deepEqual(C.VERSIONS, [1, 2]);
  assert.equal(C.MAGIC, MAGIC);
  assert.equal(C.MAGIC_V1, MAGIC_V1);
  assert.deepEqual(C.FIELDS, ['cifra', 'chave', 'iteracoes', 'sal', 'iv', 'nota', 'contador']);
  assert.equal(C.CIPHER, 'AES-256-GCM');
  assert.equal(C.KDF, 'PBKDF2-HMAC-SHA256');
  assert.ok(C.ITERATIONS >= 600000);
  assert.equal(C.SALT_BYTES, 16);
  assert.equal(C.IV_BYTES, 12);
  assert.equal(C.TAG_BYTES, 16);
});

test('vetor conhecido da versão 2: o ficheiro feito com node:crypto abre-se na Folha, no caminho dele', async () => {
  // o vetor é o que node:crypto dá com estes parâmetros (o teste não depende de a Folha o ter escrito)
  const chave = crypto.pbkdf2Sync(VETOR.frase, Buffer.from(VETOR.sal, 'hex'), 600000, 32, 'sha256');
  assert.equal(chave.toString('hex'), VETOR.chave);
  const c = crypto.createCipheriv('aes-256-gcm', chave, Buffer.from(VETOR.iv, 'hex'));
  c.setAAD(Buffer.from(VETOR.aad, 'utf8'));
  const dados = Buffer.concat([c.update(VETOR.texto, 'utf8'), c.final(), c.getAuthTag()]);
  assert.equal(C.format({ iterations: 600000, salt: Buffer.from(VETOR.sal, 'hex'), iv: Buffer.from(VETOR.iv, 'hex'), data: dados, path: NOTA, counter: 7 }), VETOR.ficheiro);

  const r = await C.decrypt(VETOR.ficheiro, VETOR.frase, { path: NOTA });
  assert.equal(r.text, VETOR.texto);
  // com fins de linha do Windows (um backup que passou por outro sistema) abre-se na mesma
  assert.equal((await C.decrypt(VETOR.ficheiro.replace(/\n/g, '\r\n'), VETOR.frase, { path: NOTA })).text, VETOR.texto);
  // e com a chave já derivada (é assim que a app grava e lê sem voltar a pedir a frase-passe)
  assert.equal(await C.decryptWith(r.key, VETOR.ficheiro, { path: NOTA }), VETOR.texto);
  assert.deepEqual(C.info(VETOR.ficheiro), { version: 2, path: NOTA, counter: 7 });
  assert.equal(decifrarComNode(VETOR.ficheiro, VETOR.frase), VETOR.texto);
});

test('AAD da versão 2: a primeira linha e os sete campos, por ordem, sem o aviso; o caminho é o da nota que se abre', () => {
  const p = C.parse(VETOR.ficheiro);
  assert.equal(Buffer.from(C.aadOf(p)).toString('utf8'), VETOR.aad);
  // o caminho entra em JSON: aspas, barras e outros caracteres não se confundem com outro campo
  const outro = { ...p, path: 'A "pasta"/Nota\\com: dois pontos' };
  assert.match(Buffer.from(C.aadOf(outro)).toString('utf8'), /\nnota: "A \\"pasta\\"\/Nota\\\\com: dois pontos"\ncontador: 7$/);
  // a versão 1: só a primeira linha
  assert.equal(Buffer.from(C.aadOf(C.parse(VETOR_V1.ficheiro))).toString('utf8'), FOLHA_V1);
});

test('versão 1: continua a abrir (em qualquer caminho, porque não diz de que nota é)', async () => {
  const p = C.parse(VETOR_V1.ficheiro);
  assert.equal(p.version, 1);
  assert.equal(p.path, undefined);
  assert.deepEqual(C.info(VETOR_V1.ficheiro), { version: 1, path: null, counter: 0 });
  const r = await C.decrypt(VETOR_V1.ficheiro, VETOR_V1.frase, { path: 'Qualquer/Sítio' });
  assert.equal(r.text, VETOR_V1.texto);
  assert.equal(await C.decryptWith(r.key, VETOR_V1.ficheiro, { path: 'Outro' }), VETOR_V1.texto);
  assert.equal(C.isEncrypted(VETOR_V1.ficheiro), true);
  // ida e volta: o formato antigo continua a escrever-se igual (é o que os testes de compatibilidade usam)
  assert.equal(C.format(p), VETOR_V1.ficheiro);
  // a gravação seguinte (com a mesma chave) já sai na versão 2, com caminho e contador
  const novo = await C.encryptWith(r.key, r.text, { path: 'Notas/Velha', counter: 1 });
  assert.deepEqual(C.info(novo), { version: 2, path: 'Notas/Velha', counter: 1 });
  assert.equal(await C.decryptWith(r.key, novo, { path: 'Notas/Velha' }), VETOR_V1.texto);
  // um campo da versão 2 num ficheiro da versão 1 é um campo desconhecido
  assert.throws(() => C.parse(VETOR_V1.ficheiro.replace('iv: oKGio6Slpqeoqaqr', 'iv: oKGio6Slpqeoqaqr\ncontador: 3')), erro('formato'));
});

test('ficheiros da Folha (versão 2): abrem-se, com o cabeçalho da Folha no AAD tal como está no ficheiro', async () => {
  assert.deepEqual(C.LEGACY_PREFIXES, ['Nota cifrada pela Folha, versão ']);
  assert.equal(C.isEncrypted(VETOR_FOLHA.ficheiro), true);
  const p = C.parse(VETOR_FOLHA.ficheiro);
  assert.equal(p.version, 2);
  assert.equal(p.magic, FOLHA);
  assert.equal(Buffer.from(C.aadOf(p)).toString('utf8'), VETOR_FOLHA.aad);
  assert.deepEqual(C.info(VETOR_FOLHA.ficheiro), { version: 2, path: NOTA, counter: 7 });
  const r = await C.decrypt(VETOR_FOLHA.ficheiro, FRASE, { path: NOTA });
  assert.equal(r.text, TEXTO);
  assert.equal(await C.decryptWith(r.key, VETOR_FOLHA.ficheiro, { path: NOTA }), TEXTO);
  assert.equal((await C.decrypt(VETOR_FOLHA.ficheiro.replace(/\n/g, '\r\n'), FRASE, { path: NOTA })).text, TEXTO);
  assert.equal(decifrarComNode(VETOR_FOLHA.ficheiro, FRASE), TEXTO);
  // ida e volta: o ficheiro da Folha escreve-se igual, com o aviso dela
  assert.equal(C.format(p), VETOR_FOLHA.ficheiro);
  // o cabeçalho é autenticado: trocar a primeira linha pela do Markton (ou ao contrário) impede que abra
  await assert.rejects(C.decrypt(VETOR_FOLHA.ficheiro.replace(FOLHA, MAGIC), FRASE, { path: NOTA }), erro('frase'));
  await assert.rejects(C.decrypt(VETOR.ficheiro.replace(MAGIC, FOLHA), FRASE, { path: NOTA }), erro('frase'));
  // continua a só abrir no caminho dela
  await assert.rejects(C.decrypt(VETOR_FOLHA.ficheiro, FRASE, { path: 'Outra/Nota' }), erro('caminho'));
  // a gravação seguinte (com a mesma chave) escreve o cabeçalho do Markton, com o contador seguinte
  const novo = await C.encryptWith(r.key, TEXTO, { path: NOTA, counter: 8 });
  assert.deepEqual(novo.split('\n').slice(0, 2), [MAGIC, AVISO]);
  assert.deepEqual(C.info(novo), { version: 2, path: NOTA, counter: 8 });
  assert.equal(await C.decryptWith(r.key, novo, { path: NOTA }), TEXTO);
  // uma versão que nenhuma das duas conhece é recusada, com o cabeçalho de uma ou de outra
  assert.throws(() => C.parse(VETOR_FOLHA.ficheiro.replace(FOLHA, 'Nota cifrada pela Folha, versão 3')), (e) => erro('formato')(e) && /versão 3/.test(pt(e)) && /format version 3/.test(e.message));
  assert.throws(() => C.parse(VETOR_FOLHA.ficheiro.replace(FOLHA, FOLHA + ' ')), erro('formato'));
  assert.equal(C.isEncrypted(VETOR_FOLHA.ficheiro.replace(FOLHA, 'Nota cifrada pela folha, versão 2')), false);
});

test('ficheiros da Folha (versão 1): abrem-se em qualquer caminho e passam à versão 2 do Markton na gravação seguinte', async () => {
  const p = C.parse(VETOR_V1.ficheiro);
  assert.equal(p.magic, FOLHA_V1);
  assert.equal(Buffer.from(C.aadOf(p)).toString('utf8'), FOLHA_V1);
  const r = await C.decrypt(VETOR_V1.ficheiro, FRASE, { path: 'Qualquer' });
  assert.equal(r.text, TEXTO);
  // a primeira linha é o AAD: com a do Markton não abre
  await assert.rejects(C.decrypt(VETOR_V1.ficheiro.replace(FOLHA_V1, MAGIC_V1), FRASE, { path: 'Qualquer' }), erro('frase'));
  const novo = await C.encryptWith(r.key, r.text, { path: 'Notas/Velha', counter: 1 });
  assert.equal(novo.split('\n')[0], MAGIC);
});

test('caminho: o ficheiro só abre no caminho da nota para que foi cifrado (contra a troca de ficheiros)',async () => {
  const k = (await C.decrypt(VETOR.ficheiro, VETOR.frase, { path: NOTA })).key;
  // noutro caminho: erro próprio e claro (não «frase-passe errada»), antes de derivar a chave
  for (const outro of ['Pessoal/Outra', 'Pessoal/cofre de são joão', 'Cofre de São João', NOTA + ' (cópia)']) {
    await assert.rejects(C.decryptWith(k, VETOR.ficheiro, { path: outro }), (e) => erro('caminho')(e) && /não pertence a esta nota/.test(pt(e)) && /doesn't belong to this note/.test(e.message) && e.message.includes(NOTA), outro);
    await assert.rejects(C.decrypt(VETOR.ficheiro, 'nem sequer é a frase', { path: outro }), erro('caminho'));
  }
  // sem caminho não se abre uma nota da versão 2
  await assert.rejects(C.decryptWith(k, VETOR.ficheiro), erro('caminho'));
  // e mudar o caminho no cabeçalho para o da nota onde o ficheiro foi posto também não serve: o AAD não bate
  const trocado = VETOR.ficheiro.replace(JSON.stringify(NOTA), '"Pessoal/Outra"');
  await assert.rejects(C.decryptWith(k, trocado, { path: 'Pessoal/Outra' }), erro('frase'));
  await assert.rejects(C.decrypt(trocado, VETOR.frase, { path: 'Pessoal/Outra' }), erro('frase'));
  // duas notas com a mesma frase-passe e a mesma chave (o pior caso): o ficheiro de uma não abre na outra
  const a = await C.encrypt('texto A', FRASE, { path: 'Cofre/A' });
  const b = await C.encryptWith(a.key, 'texto B', { path: 'Cofre/B', counter: 1 });
  await assert.rejects(C.decryptWith(a.key, b, { path: 'Cofre/A' }), erro('caminho'));
  assert.equal(await C.decryptWith(a.key, b, { path: 'Cofre/B' }), 'texto B');
});

test('regra do caminho: o mesmo no servidor e no browser, em NFC; maiúsculas contam', async () => {
  const nfd = NOTA.normalize('NFD');
  assert.notEqual(nfd, NOTA);
  assert.equal(C.notePath(nfd), NOTA);
  assert.equal(C.notePath(NOTA), NOTA);
  assert.equal(C.samePath(nfd, NOTA), true);
  assert.equal(C.samePath('Pasta/Nota', 'pasta/nota'), false);
  assert.equal(C.samePath('Pasta/Nota', null), false);
  for (const mau of ['', null, undefined, 42, '/Nota', 'Nota/', 'Uma\nNota', 'Tab\tNota', 'x'.repeat(1001)]) assert.throws(() => C.notePath(mau), erro('caminho'), JSON.stringify(mau));
  // cifrar com o caminho decomposto (um disco que devolve os nomes assim, como o do macOS) dá o caminho em NFC,
  // e abre com qualquer das duas formas
  const { file, key } = await C.encrypt('x', FRASE, { path: nfd });
  assert.equal(C.info(file).path, NOTA);
  assert.match(file, /\nnota: "Pessoal\/Cofre de São João"\n/);
  assert.equal(await C.decryptWith(key, file, { path: nfd }), 'x');
  assert.equal(await C.decryptWith(key, file, { path: NOTA }), 'x');
  // o cabeçalho tem de trazer o caminho já em NFC, em JSON canónico
  const mau = (t) => assert.throws(() => C.parse(t), erro('formato'), t.split('\n')[7]);
  mau(file.replace('"Pessoal/Cofre de São João"', JSON.stringify(nfd)));
  mau(file.replace('"Pessoal/Cofre de São João"', '"Pessoal/Cofre de S\\u00e3o Jo\\u00e3o"'));
  mau(file.replace('"Pessoal/Cofre de São João"', 'Pessoal/Cofre de São João'));
  mau(file.replace('"Pessoal/Cofre de São João"', '""'));
  mau(file.replace('"Pessoal/Cofre de São João"', '["Pessoal"]'));
  mau(file.replace('"Pessoal/Cofre de São João"', '"/Pessoal"'));
});

test('contador: sobe a cada gravação, vai no cabeçalho e é autenticado (contra a reposição de versões antigas)', async () => {
  const { key, file } = await cifrar('v1', FRASE, { counter: 1 });
  assert.equal(C.info(file).counter, 1);
  const f2 = await C.encryptWith(key, 'v2', { path: P, counter: 2 });
  assert.equal(C.info(f2).counter, 2);
  // uma versão antiga abre (é válida): quem dá pela reposição é a app, a comparar com o maior que já viu
  assert.equal(await C.decryptWith(key, file, { path: P }), 'v1');
  // mudar o contador no cabeçalho (para a fazer passar por mais recente) estraga a autenticação
  await assert.rejects(C.decryptWith(key, file.replace('contador: 1', 'contador: 99'), { path: P }), erro('frase'));
  // contadores inválidos: no cabeçalho e ao cifrar
  for (const v of ['0', '-1', '01', '1.5', 'x', '99999999999999999']) assert.throws(() => C.parse(file.replace('contador: 1', 'contador: ' + v)), erro('formato'), v);
  for (const n of [0, -1, 1.5, NaN, '2', undefined, Number.MAX_SAFE_INTEGER + 1]) await assert.rejects(C.encryptWith(key, 'x', { path: P, counter: n }), erro('formato'), String(n));
  await assert.rejects(C.encryptWith(key, 'x', { counter: 1 }), erro('caminho'));
  // o limite é o mesmo ao cifrar e ao ler: MAX_COUNTER (2^53 − 1), e não um número de 16 noves
  assert.equal(C.MAX_COUNTER, Number.MAX_SAFE_INTEGER);
  const max = await C.encryptWith(key, 'no limite', { path: P, counter: C.MAX_COUNTER });
  assert.equal(C.info(max).counter, C.MAX_COUNTER);
  assert.equal(C.isEncrypted(max), true);
  assert.equal(await C.decryptWith(key, max, { path: P }), 'no limite');
  for (const v of [String(C.MAX_COUNTER + 1), '9999999999999999']) assert.throws(() => C.parse(max.replace('contador: ' + C.MAX_COUNTER, 'contador: ' + v)), erro('formato'), v);
});

test('cifrar: o que a Folha escreve abre-se com node:crypto, e o texto não aparece no ficheiro', async () => {
  const texto = '# Segredos\n\nPIN: 9041 — «ação» ✓\n\n' + 'linha comprida '.repeat(200);
  const { file, key } = await cifrar(texto, 'uma frase-passe comprida');
  assert.equal(decifrarComNode(file, 'uma frase-passe comprida'), texto);
  assert.equal((await C.decrypt(file, 'uma frase-passe comprida', { path: P })).text, texto);
  assert.equal(await C.decryptWith(key, file, { path: P }), texto);
  // (só pistas que o base64 do texto cifrado não pode produzir por acaso: com espaços, pontuação ou acentos)
  for (const pista of ['# Segredos', 'PIN: 9041', '«ação»', 'linha comprida ']) assert.ok(!file.includes(pista), `"${pista}" à vista no ficheiro`);
  // uma nota vazia também se cifra (fica só a etiqueta de autenticação)
  const vazia = await cifrar('', 'uma frase-passe comprida');
  assert.equal((await C.decrypt(vazia.file, 'uma frase-passe comprida', { path: P })).text, '');
});

test('formato: cabeçalho legível, corpo em base64 em linhas de 76 caracteres', async () => {
  const { file } = await cifrar('x'.repeat(500), 'uma frase-passe comprida', { counter: 12 });
  const linhas = file.split('\n');
  assert.equal(linhas[0], MAGIC);
  assert.match(linhas[1], /frase-passe/);
  assert.equal(linhas[2], 'cifra: AES-256-GCM');
  assert.equal(linhas[3], 'chave: PBKDF2-HMAC-SHA256');
  assert.equal(linhas[4], 'iteracoes: 600000');
  assert.match(linhas[5], /^sal: [A-Za-z0-9+/]{22}==$/);
  assert.match(linhas[6], /^iv: [A-Za-z0-9+/]{16}$/);
  assert.equal(linhas[7], 'nota: "Notas/Teste"');
  assert.equal(linhas[8], 'contador: 12');
  assert.equal(linhas[9], '');
  const corpo = linhas.slice(10, -1);
  assert.ok(corpo.length > 1);
  for (const l of corpo) assert.match(l, /^[A-Za-z0-9+/=]{1,76}$/);
  for (const l of corpo.slice(0, -1)) assert.equal(l.length, 76);
  assert.equal(linhas.at(-1), '', 'acaba com fim de linha');
  assert.ok(C.isEncrypted(file));
  assert.ok(C.valid(file));
  const p = C.parse(file);
  assert.deepEqual([p.version, p.iterations, p.salt.length, p.iv.length, p.data.length, p.path, p.counter], [2, 600000, 16, 12, 500 + 16, P, 12]);
  // ida e volta
  assert.equal(C.format(p), file);
  // o que não é uma nota cifrada
  for (const t of ['', '# Título', 'nota cifrada pela folha, versão 2', ' ' + file, null, undefined, 42]) assert.equal(C.isEncrypted(t), false);
});

test('formato inequívoco: cifrado é só o ficheiro válido de uma ponta à outra, não o que começa pelo cabeçalho', async () => {
  const { file } = await cifrar('texto', 'uma frase-passe comprida');
  assert.equal(C.isEncrypted(file), true);
  assert.equal(C.isEncrypted(file.replace(/\n/g, '\r\n')), true, 'com fins de linha do Windows é o mesmo ficheiro');
  const textos = [
    MAGIC, MAGIC + '\n', MAGIC + '\n\numa nota sobre o formato', MAGIC + '\n\nAAAA\n',
    C.PREFIX + '3\n\n' + file.split('\n\n')[1],
    file.replace(MAGIC, MAGIC_V1), // os campos da versão 2 não existem na 1
    file.replace('iv: ', 'iv: A'), file.replace('sal: ', 'sal: !'), file.split('\n\n')[0] + '\n\ntexto simples\n',
    file.slice(0, -30), file + 'mais uma linha de texto\n'
  ];
  for (const t of textos) {
    assert.equal(C.looksEncrypted(t), true, JSON.stringify(t.slice(0, 60)));
    assert.equal(C.isEncrypted(t), false, JSON.stringify(t.slice(0, 60)));
    assert.equal(C.valid(t), false);
  }
  // o texto de uma nota cifrada pode começar pelo cabeçalho: cifra-se e decifra-se como outro qualquer
  for (const t of textos) {
    const c = await cifrar(t, 'uma frase-passe comprida');
    assert.equal(C.isEncrypted(c.file), true);
    assert.equal(await C.decryptWith(c.key, c.file, { path: P }), t);
  }
});

test('IV sempre novo: cada gravação tem o seu; o sal só muda com a frase-passe', async () => {
  const a = await cifrar('o mesmo texto', 'uma frase-passe comprida');
  const b = await cifrar('o mesmo texto', 'uma frase-passe comprida');
  const pa = C.parse(a.file);
  const pb = C.parse(b.file);
  // cifrar de novo (ou mudar a frase-passe): sal novo, IV novo, corpo diferente
  assert.notDeepEqual(pa.salt, pb.salt);
  assert.notDeepEqual(pa.iv, pb.iv);
  assert.notDeepEqual(pa.data, pb.data);
  // gravar com a mesma chave: o mesmo sal, IV diferente de cada vez, e o mesmo texto dá corpos diferentes
  const ivs = new Set();
  const corpos = new Set();
  for (let i = 0; i < 60; i++) {
    const p = C.parse(await C.encryptWith(a.key, 'o mesmo texto', { path: P, counter: i + 2 }));
    assert.deepEqual(p.salt, pa.salt);
    ivs.add(Buffer.from(p.iv).toString('hex'));
    corpos.add(Buffer.from(p.data).toString('hex'));
  }
  assert.equal(ivs.size, 60);
  assert.equal(corpos.size, 60);
  assert.ok(!ivs.has(Buffer.from(pa.iv).toString('hex')));
});

test('frase-passe errada: erro claro, sem texto nenhum', async () => {
  for (const f of [VETOR.ficheiro, VETOR_V1.ficheiro]) {
    await assert.rejects(C.decrypt(f, 'correta bateria cavalo agrafO', { path: NOTA }), (e) => erro('frase')(e) && /Frase-passe errada/.test(pt(e)) && /Wrong passphrase/.test(e.message));
    await assert.rejects(C.decrypt(f, '', { path: NOTA }), erro('frase'));
  }
  // a chave de outra nota (outro sal) não serve, e diz-se porquê sem tentar decifrar
  const outra = await C.encrypt('outra', VETOR.frase, { path: NOTA });
  await assert.rejects(C.decryptWith(outra.key, VETOR.ficheiro, { path: NOTA }), erro('chave'));
  assert.equal(C.sameKey(outra.key, C.parse(VETOR.ficheiro)), false);
  assert.equal(C.sameKey(outra.key, C.parse(outra.file)), true);
});

test('ficheiro adulterado: qualquer mudança no corpo, no IV, no sal, nas iterações, no caminho ou no contador impede que se abra', async () => {
  for (const [f, linhaCorpo] of [[VETOR.ficheiro, 11], [VETOR_V1.ficheiro, 9]]) {
    const abrir = (t) => C.decrypt(t, FRASE, { path: NOTA });
    const corpo = f.indexOf('\n\n') + 2;
    // corpo: um caráter trocado no início, a meio e na etiqueta de autenticação
    for (const i of [corpo, corpo + 90, f.length - 6]) await assert.rejects(abrir(trocar(f, i)), erro('frase'), `caráter ${i}`);
    // corpo truncado (falta uma linha) ou com texto acrescentado
    const linhas = f.split('\n');
    await assert.rejects(abrir([...linhas.slice(0, linhaCorpo), ...linhas.slice(linhaCorpo + 1)].join('\n')), erro('frase'));
    await assert.rejects(abrir(f + 'AAAA\n'), erro('formato'));
    // IV e sal trocados
    await assert.rejects(abrir(f.replace(/iv: (\w)/, (m, c) => 'iv: ' + (c === 'A' ? 'B' : 'A'))), erro('frase'));
    await assert.rejects(abrir(f.replace('sal: AAEC', 'sal: AAED')), erro('frase'));
    // mais iterações dão outra chave; menos do que o mínimo nem se tenta (não se enfraquece uma nota pelo cabeçalho)
    await assert.rejects(abrir(f.replace('iteracoes: 600000', 'iteracoes: 600001')), erro('frase'));
    await assert.rejects(abrir(f.replace('iteracoes: 600000', 'iteracoes: 1000')), erro('formato'));
    await assert.rejects(abrir(f.replace('iteracoes: 600000', 'iteracoes: 99999999999')), erro('formato'));
    // o texto decifrado tem de ser UTF-8 válido e inteiro: nada de texto parcial
    await assert.rejects(abrir(f.slice(0, f.length - 20) + '\n'), (e) => erro('frase')(e) || erro('formato')(e));
  }
  // a primeira linha é autenticada: uma versão não se abre como se fosse outra
  await assert.rejects(C.decrypt(VETOR_V1.ficheiro.replace('versão 1', 'versão 3'), FRASE), (e) => erro('formato')(e) && /versão 3/.test(pt(e)));
  // contador e caminho (versão 2): já vistos nos testes deles; o aviso não conta (é só texto para quem abre o ficheiro)
  assert.equal((await C.decrypt(VETOR.ficheiro.replace(AVISO, 'Outro aviso qualquer.'), FRASE, { path: NOTA })).text, TEXTO);
});

test('ficheiro inválido: o que falta ou está a mais no cabeçalho dá erro de formato (para o servidor, é texto)', () => {
  const mau = (t, re) => assert.throws(() => C.parse(t), (e) => erro('formato')(e) && (!re || re.test(pt(e))), JSON.stringify(t).slice(0, 80));
  for (const f of [VETOR.ficheiro, VETOR_V1.ficheiro]) {
    const magic = f.split('\n')[0];
    const iv = f.split('\n').find((l) => l.startsWith('iv: '));
    mau('# Uma nota normal');
    mau(magic);
    mau(magic + '\n\nAAAA\n');
    mau(f.replace('cifra: AES-256-GCM', 'cifra: AES-128-CBC'));
    mau(f.replace('chave: PBKDF2-HMAC-SHA256', 'chave: MD5'));
    mau(f.replace('sal: AAECAwQFBgcICQoLDA0ODw==', 'sal: AAEC'));
    mau(f.replace(iv, iv + 'oo=='));
    mau(f.replace(iv + '\n', ''));
    mau(f.replace(iv, iv + '\n' + iv));
    mau(f.replace('cifra: AES-256-GCM', 'cifra: AES-256-GCM\nsegredo: o texto da nota'));
    mau(f.split('\n\n')[0] + '\n\n');
    mau(f.split('\n\n')[0] + '\n\nAAAA\n'); // mais curto do que a etiqueta de autenticação
    assert.equal(C.valid(f), true);
  }
  // versão 2: os dois campos novos são obrigatórios, e só uma vez
  mau(VETOR.ficheiro.replace('contador: 7\n', ''), /contador/);
  mau(VETOR.ficheiro.replace(/nota: .*\n/, ''), /nota/);
  mau(VETOR.ficheiro.replace('contador: 7', 'contador: 7\ncontador: 8'), /repetido/);
  mau(VETOR.ficheiro.replace('e0JmMyn1', 'e0 mMyn1'));
  mau(VETOR.ficheiro.replace('e0JmMyn1', '# Título'));
  assert.equal(C.valid(VETOR.ficheiro.replace('e0JmMyn1', 'texto simples')), false);
});

test('frase-passe: pelo menos 12 caracteres; acentos compostos ou decompostos são a mesma frase', async () => {
  assert.equal(C.MIN_PASSPHRASE, 12);
  await assert.rejects(cifrar('x', 'curta'), erro('frase-fraca'));
  await assert.rejects(cifrar('x', '12345678'), erro('frase-fraca'));
  await assert.rejects(cifrar('x', 'onze letras'), erro('frase-fraca'));
  assert.throws(() => C.checkPassphrase(''), erro('frase-fraca'));
  assert.throws(() => C.checkPassphrase(null), erro('frase-fraca'));
  assert.throws(() => C.checkPassphrase('ação às três'.normalize('NFD').slice(0, 13)), erro('frase-fraca'), 'contam os caracteres, não os bytes nem os acentos soltos');
  C.checkPassphrase('doze letras!');
  // uma nota que já existe com uma frase-passe mais curta (de antes deste mínimo) continua a abrir-se, e a cópia
  // dela (duplicar) cifra-se com a mesma frase-passe: o mínimo é só para frases-passe novas
  const antiga = await cifrar('x', 'oito1234', { check: false });
  assert.equal((await C.decrypt(antiga.file, 'oito1234', { path: P })).text, 'x');
  const composta = 'pão de ló às três'.normalize('NFC');
  const decomposta = composta.normalize('NFD');
  assert.notEqual(composta, decomposta);
  const { file } = await cifrar('x', composta);
  assert.equal((await C.decrypt(file, decomposta, { path: P })).text, 'x');
});

test('aviso de força: curta, fraca, razoável ou forte, e a sugestão das quatro palavras', () => {
  const nivel = (p) => C.strength(p).level;
  assert.equal(nivel(''), 'vazia');
  assert.match(C.strength('', tPt).text, /quatro palavras/);
  assert.match(C.strength('').text, /four random words/);
  assert.equal(nivel('curta'), 'curta');
  assert.match(C.strength('onze letras', tPt).text, /falta 1 caráter/);
  assert.match(C.strength('dez letras', tPt).text, /faltam 2 caracteres/);
  assert.match(C.strength('onze letras').text, /1 more character to go/);
  assert.match(C.strength('dez letras').text, /2 more characters to go/);
  for (const p of ['aaaaaaaaaaaa', '123456789012', 'abcabcabcabc', 'abcdefghijkl', 'palavra palavra palavra', 'umapalavragrande', 'qwertyuiopas']) {
    assert.equal(nivel(p), 'fraca', p);
    assert.match(C.strength(p, tPt).text, /quatro palavras/, p);
  }
  for (const p of ['Tr0ub4dor&3xyz', 'cavalo bateria agrafo'.slice(0, 19), 'frase-passe-1']) assert.equal(nivel(p), 'razoavel', p);
  for (const p of ['correta bateria cavalo agrafo', 'pão de ló às três da tarde', 'Xk9#mQ2$vL7pWz4!']) assert.equal(nivel(p), 'forte', p);
  // nunca rebenta, seja o que for que lá chegue
  for (const p of [null, undefined, 42, {}, '🙂'.repeat(12)]) assert.ok(C.strength(p).level);
  // o que é «curta» é exatamente o que cifrar recusa
  for (const p of ['', 'curta', 'onze letras', 'doze letras!', 'correta bateria cavalo agrafo']) {
    const curta = ['vazia', 'curta'].includes(nivel(p));
    if (curta) assert.throws(() => C.checkPassphrase(p), erro('frase-fraca')); else C.checkPassphrase(p);
  }
});

test('a chave que fica em memória não se consegue exportar', async () => {
  const { key } = await cifrar('x', 'uma frase-passe comprida');
  assert.equal(key.key.extractable, false);
  assert.deepEqual(key.key.usages.slice().sort(), ['decrypt', 'encrypt']);
  await assert.rejects(crypto.webcrypto.subtle.exportKey('raw', key.key));
});

test('o script do README decifra uma nota fora do Markton (versão 1 e 2, também as da Folha)', async () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', '..', 'README.md'), 'utf8');
  const depois = readme.slice(readme.indexOf('### Decrypting a note without Markton'));
  const m = /```js\n([\s\S]*?)```/.exec(depois);
  assert.ok(readme.includes('### Decrypting a note without Markton') && m, 'o README tem de ter o script');
  assert.ok(m[1].trim().split('\n').length <= 30, 'o script é curto');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folha-cifra-'));
  try {
    fs.writeFileSync(path.join(dir, 'decifrar.js'), m[1]);
    fs.writeFileSync(path.join(dir, 'vetor.md'), VETOR.ficheiro);
    fs.writeFileSync(path.join(dir, 'vetor-v1.md'), VETOR_V1.ficheiro);
    fs.writeFileSync(path.join(dir, 'vetor-folha.md'), VETOR_FOLHA.ficheiro);
    const { file } = await C.encrypt('# Feita pela Folha\n\nação ✓\n', 'outra frase-passe', { check: false, path: 'Pasta/Feita', counter: 3 });
    fs.writeFileSync(path.join(dir, 'folha.md'), file.replace(/\n/g, '\r\n'));
    const run = (f, frase) => execFileSync(process.execPath, [path.join(dir, 'decifrar.js'), path.join(dir, f)], { env: { ...process.env, PASSPHRASE: frase }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.equal(run('vetor.md', VETOR.frase), VETOR.texto);
    assert.equal(run('vetor-v1.md', VETOR_V1.frase), VETOR_V1.texto);
    assert.equal(run('vetor-folha.md', VETOR_FOLHA.frase), VETOR_FOLHA.texto);
    assert.equal(run('folha.md', 'outra frase-passe'), '# Feita pela Folha\n\nação ✓\n');
    assert.throws(() => run('vetor.md', 'frase errada'));
    // o caminho e o contador do cabeçalho são autenticados também fora da Folha
    fs.writeFileSync(path.join(dir, 'trocada.md'), VETOR.ficheiro.replace('contador: 7', 'contador: 8'));
    assert.throws(() => run('trocada.md', VETOR.frase));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
