'use strict';
// Contraste das cores da interface (public/style.css), nos temas claro e escuro: o texto tem de chegar ao WCAG AA
// (4,5:1) contra os fundos onde aparece; os ícones e as marcas de cor (pastas, espaços) a 3:1 (WCAG 1.4.11).
// As cores lêem-se do próprio style.css, para o teste acompanhar qualquer mudança de tom.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CSS = fs.readFileSync(path.join(__dirname, '../../public/style.css'), 'utf8');

// As variáveis de um seletor exato (todos os blocos com esse seletor, pela ordem do ficheiro)
function vars(selector) {
  const out = {};
  const re = new RegExp('(?:^|\\n)' + selector.replace(/[[\]().*+?^$|\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'g');
  for (const m of CSS.matchAll(re)) for (const d of m[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  return out;
}
const LIGHT = vars(':root');
const DARK = { ...LIGHT, ...vars(':root[data-theme="dark"]') };
// A cor de uma regra simples (ex.: [data-cor="azul"] { --sp: #2B50E0; })
const ruleVar = (selector, name) => {
  const m = new RegExp(selector.replace(/[[\]().*+?^$|\\"]/g, '\\$&') + '\\s*\\{\\s*' + name + ':\\s*(#[0-9A-Fa-f]{6})').exec(CSS);
  assert.ok(m, `${selector} ${name} não encontrado`);
  return m[1];
};

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (hex) => {
  const [r, g, b] = rgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// color-mix(in srgb, a p%, b)
const mix = (a, p, b) => '#' + rgb(a).map((v, i) => Math.round(v * p / 100 + rgb(b)[i] * (1 - p / 100)).toString(16).padStart(2, '0')).join('');
const hexOf = (theme, name) => {
  const v = theme[name];
  assert.match(v || '', /^#[0-9A-Fa-f]{6}$/, `${name}: ${v}`);
  return v;
};

const THEMES = { claro: LIGHT, escuro: DARK };
const SOFT = { claro: 12, escuro: 16 }; // --nib-soft: color-mix(in srgb, var(--nib) N%, var(--sheet))

for (const [nome, T] of Object.entries(THEMES)) {
  const c = (n) => hexOf(T, n);
  const sheet = c('--sheet');

  test(`${nome}: texto principal e secundário em AA nos fundos da app`, () => {
    for (const bg of ['--sheet', '--desk', '--wash', '--code-bg']) {
      assert.ok(ratio(c('--ink'), c(bg)) >= 7, `--ink / ${bg}`);
      assert.ok(ratio(c('--graphite'), c(bg)) >= 4.5, `--graphite / ${bg}: ${ratio(c('--graphite'), c(bg)).toFixed(2)}`);
    }
    for (const n of ['--cm-mark', '--gutter-ink', '--cm-url', '--cm-code']) assert.ok(ratio(c(n), sheet) >= 4.5, `${n} / --sheet: ${ratio(c(n), sheet).toFixed(2)}`);
    assert.ok(ratio(c('--danger'), sheet) >= 4.5, '--danger / --sheet');
    assert.ok(ratio(c('--danger'), c('--danger-soft')) >= 4.5, '--danger / --danger-soft');
  });

  test(`${nome}: a cor de destaque (cada uma) em AA no fundo e no fundo suave dela, e o texto por cima dela`, () => {
    const accents = { verde: c('--nib') };
    for (const a of ['azul', 'vermelho', 'ambar', 'violeta', 'grafite']) {
      accents[a] = nome === 'claro' ? ruleVar(`[data-accent="${a}"]`, '--nib') : ruleVar(`[data-theme="dark"] [data-accent="${a}"]`, '--nib');
    }
    for (const [a, nib] of Object.entries(accents)) {
      assert.ok(ratio(nib, sheet) >= 4.5, `${a} / --sheet: ${ratio(nib, sheet).toFixed(2)}`);
      const soft = mix(nib, SOFT[nome], sheet);
      assert.ok(ratio(nib, soft) >= 4.5, `${a} / --nib-soft: ${ratio(nib, soft).toFixed(2)}`);
      assert.ok(ratio(c('--graphite'), soft) >= 4.5, `--graphite / --nib-soft (${a}): ${ratio(c('--graphite'), soft).toFixed(2)}`);
    }
    assert.ok(ratio(c('--on-nib'), c('--nib')) >= 4.5, '--on-nib / --nib');
  });

  test(`${nome}: o título de cada callout em AA no fundo do callout`, () => {
    const pct = Number(String(T['--co-mix']).replace('%', ''));
    assert.ok(pct > 0 && pct <= 20, `--co-mix: ${T['--co-mix']}`);
    for (const k of ['note', 'tip', 'warning', 'danger', 'success', 'quote']) {
      const co = c('--co-' + k);
      const bg = mix(co, pct, sheet);
      assert.ok(ratio(co, bg) >= 4.5, `--co-${k}: ${ratio(co, bg).toFixed(2)}`);
      assert.ok(ratio(c('--ink'), bg) >= 7, `--ink no callout ${k}`);
    }
  });

  test(`${nome}: as cores das pastas (e dos espaços) a 3:1 na lista, também por baixo do rato`, () => {
    for (const cor of ['verde', 'azul', 'vermelho', 'ambar', 'violeta', 'grafite', 'rosa', 'ciano']) {
      const sp = nome === 'claro' ? ruleVar(`[data-cor="${cor}"]`, '--sp') : ruleVar(`[data-theme="dark"] [data-cor="${cor}"]`, '--sp');
      for (const bg of ['--desk', '--wash', '--sheet']) assert.ok(ratio(sp, c(bg)) >= 3, `${cor} / ${bg}: ${ratio(sp, c(bg)).toFixed(2)}`);
    }
  });
}
