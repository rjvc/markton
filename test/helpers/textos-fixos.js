'use strict';
// Procura textos portugueses escritos à mão nos ficheiros da interface (o que se vê tem de vir de public/i18n).
// Usado por test/unit/i18n.test.js; também corre sozinho: node test/helpers/textos-fixos.js [ficheiros…]
//
// Nos .js olha só para as strings (fora dos comentários); nos .html, para o texto entre etiquetas e para os
// atributos que se veem (title, aria-label, placeholder, alt, content). Um texto é português se tiver letras
// acentuadas do português ou, com mais de uma palavra, palavras portuguesas comuns. Ficam de fora:
//   - as chaves das traduções ("lista.vazia") e os identificadores de uma palavra só em minúsculas ('pedir');
//   - as linhas com console.* (registos do servidor, para quem o administra);
//   - as linhas marcadas com o comentário «i18n: fixo» (dados que se gravam nas notas ou que não são interface,
//     ex.: a pasta "Diário" por omissão, o cabeçalho das notas cifradas). A marca vale para essa linha e,
//     se estiver numa linha sozinha, para a seguinte.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const ACENTOS = /[àáâãçéêíóôõúÀÁÂÃÇÉÊÍÓÔÕÚ]/;
const PALAVRAS = new Set(('nota notas documento documentos pasta pastas guardar guardado guardada apagar apagado apagada ficheiro ' +
  'ficheiros erro entrar mostrar esconder abrir fechar procurar pesquisar novo nova modelo modelos tarefa tarefas lixo hoje ' +
  'ontem agora tamanho cifrar cifrada cifradas partilhar partilha etiqueta etiquetas pedido inserir lista utilizador ' +
  'dispositivo ligar desligar carregar escrever ambos formatado seguinte anterior todas todos nenhum nenhuma depois ' +
  'antes dias semana ano ainda muito esta este isto aqui fica ficam tem para pelo pela dos das uma nem mas sem com nas nos ' +
  'ao aos de da do em que se por mudar nome tentar tenta outra outro sobre vazio vazia').split(' '));
const CHAVE = /^[A-Za-z][\w-]*(\.[\w-]+)+$/;
const IDENT = /^[a-z0-9]+(-[a-z0-9]+)+$/; // identificadores em kebab-case ('ao-abrir')
const MARCA = /i18n: fixo/;

function portugues(s) {
  const t = String(s).trim();
  if (!t || CHAVE.test(t) || IDENT.test(t)) return false;
  if (ACENTOS.test(t)) return true;
  const palavras = t.toLowerCase().match(/[a-z]+/g) || [];
  if (palavras.length < 2) return /^[A-Z][a-z]{3,}$/.test(t) && PALAVRAS.has(t.toLowerCase());
  return palavras.filter((p) => PALAVRAS.has(p)).length >= 2;
}

// As strings de um ficheiro .js: [{ linha, texto }] (as partes fixas dos template literals contam cada uma)
function stringsDe(src) {
  const out = [];
  let i = 0;
  let linha = 1;
  const n = src.length;
  const pilha = []; // template literals abertos, com a profundidade de chavetas de cada ${}
  let chaves = 0;
  let ultimo = ''; // o último carácter significativo fora de strings e comentários (para saber se / abre uma regex)
  const avanca = (c) => { if (c === '\n') linha++; };
  function lerTemplate() {
    // estamos logo a seguir a ` ou a } que fecha um ${}
    let buf = '';
    const l0 = linha;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { buf += src[i + 1] || ''; avanca(src[i + 1]); i += 2; continue; }
      if (c === '`') { i++; out.push({ linha: l0, texto: buf }); ultimo = '`'; return; }
      if (c === '$' && src[i + 1] === '{') { i += 2; out.push({ linha: l0, texto: buf }); pilha.push(chaves); chaves = 0; ultimo = '{'; return; }
      buf += c; avanca(c); i++;
    }
  }
  while (i < n) {
    const c = src[i];
    if (c === '\n') { linha++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const fim = src.indexOf('*/', i + 2);
      const ate = fim < 0 ? n : fim + 2;
      for (let k = i; k < ate; k++) avanca(src[k]);
      i = ate; continue;
    }
    if (c === '\'' || c === '"') {
      let buf = '';
      const l0 = linha;
      i++;
      while (i < n && src[i] !== c && src[i] !== '\n') {
        if (src[i] === '\\') { buf += src[i + 1] || ''; i += 2; continue; }
        buf += src[i++];
      }
      i++;
      out.push({ linha: l0, texto: buf });
      ultimo = c; continue;
    }
    if (c === '`') { i++; lerTemplate(); continue; }
    if (c === '{') { chaves++; ultimo = c; i++; continue; }
    if (c === '}') {
      if (pilha.length && chaves === 0) { chaves = pilha.pop(); i++; lerTemplate(); continue; }
      chaves--; ultimo = c; i++; continue;
    }
    if (c === '/') {
      // regex: depois de um operador, de ( , = : [ ! & | ? { } ; ou de return/typeof…
      const antes = src.slice(Math.max(0, i - 10), i);
      if (!ultimo || '(,=:[!&|?{};+-*%<>~^'.includes(ultimo) || /\b(return|typeof|case|in|of|void|delete)\s*$/.test(antes)) {
        i++;
        let classe = false;
        while (i < n && src[i] !== '\n') {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === '[') classe = true;
          else if (src[i] === ']') classe = false;
          else if (src[i] === '/' && !classe) break;
          i++;
        }
        i++;
        while (i < n && /[a-z]/i.test(src[i])) i++;
        ultimo = 'a'; continue;
      }
    }
    ultimo = c; i++;
  }
  return out;
}

// Os textos que se veem num .html: [{ linha, texto }]
function textosHtml(src) {
  const out = [];
  const semCodigo = src.replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/g, (m) => m.replace(/[^\n]/g, ' ')).replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
  const linhaDe = (pos) => src.slice(0, pos).split('\n').length;
  for (const m of semCodigo.matchAll(/>([^<]+)</g)) if (m[1].trim()) out.push({ linha: linhaDe(m.index), texto: m[1].trim() });
  for (const m of semCodigo.matchAll(/\s(title|aria-label|placeholder|alt|content)="([^"]*)"/g)) out.push({ linha: linhaDe(m.index), texto: m[2] });
  return out;
}

// Os textos portugueses fixos de um ficheiro: [{ ficheiro, linha, texto }]
function procurar(ficheiro) {
  const src = fs.readFileSync(ficheiro, 'utf8');
  const linhas = src.split('\n');
  const marcada = (l) => MARCA.test(linhas[l - 1] || '') || (MARCA.test(linhas[l - 2] || '') && /^\s*(\/\/|<!--)/.test(linhas[l - 2]));
  const itens = ficheiro.endsWith('.html') ? textosHtml(src) : stringsDe(src);
  return itens
    .filter((x) => portugues(x.texto) && !marcada(x.linha) && !/\bconsole\.\w+\(/.test(linhas[x.linha - 1] || ''))
    .map((x) => ({ ficheiro: path.relative(ROOT, ficheiro).replace(/\\/g, '/'), linha: x.linha, texto: x.texto }));
}

// Os ficheiros da interface: a app, o login, a página pública, os módulos do browser e o que o servidor mostra
function ficheirosDaInterface() {
  const pub = path.join(ROOT, 'public');
  const js = (d) => fs.readdirSync(d).filter((f) => f.endsWith('.js')).map((f) => path.join(d, f));
  return [
    ...fs.readdirSync(pub).filter((f) => /\.(html|js)$/.test(f)).map((f) => path.join(pub, f)),
    ...js(path.join(pub, 'js')),
    path.join(ROOT, 'server.js'),
    ...js(path.join(ROOT, 'lib'))
  ];
}

module.exports = { portugues, stringsDe, textosHtml, procurar, ficheirosDaInterface };

if (require.main === module) {
  const files = process.argv.length > 2 ? process.argv.slice(2).map((f) => path.resolve(f)) : ficheirosDaInterface();
  const achados = files.flatMap(procurar);
  for (const a of achados) console.log(`${a.ficheiro}:${a.linha}  ${JSON.stringify(a.texto).slice(0, 140)}`);
  console.log(`${achados.length} textos portugueses fixos`);
}
