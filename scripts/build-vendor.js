'use strict';
// Builds the two files in public/vendor that no package ships ready-made: the editor (CodeMirror 6, several
// packages bundled into one file) and the QR generator (minified). The versions are pinned in package.json and
// package-lock.json, so everyone gets exactly the same files.
//
//   node scripts/build-vendor.js          writes the files (npm run vendor)
//   node scripts/build-vendor.js --check  only compares: fails if the repository differs from what the build makes (npm run vendor:check)
//
// The other files in public/vendor are copies of the files each project publishes.
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const VENDOR = path.join(ROOT, 'public', 'vendor');
const version = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', name, 'package.json'), 'utf8')).version;

// O que a app usa de cada pacote (public/js/editor.js e public/js/livepreview.js leem de window.CM)
const CODEMIRROR = {
  '@codemirror/state': ['Compartment', 'EditorSelection', 'EditorState', 'Prec', 'StateField'],
  '@codemirror/view': ['Decoration', 'EditorView', 'WidgetType', 'dropCursor', 'highlightActiveLine', 'highlightActiveLineGutter',
    'highlightSpecialChars', 'keymap', 'lineNumbers', 'placeholder'],
  '@codemirror/commands': ['defaultKeymap', 'history', 'historyKeymap', 'indentWithTab', 'redo', 'undo'],
  '@codemirror/language': ['HighlightStyle', 'indentOnInput', 'syntaxHighlighting', 'syntaxTree'],
  '@codemirror/lang-markdown': ['markdown', 'markdownKeymap', 'markdownLanguage'],
  '@codemirror/search': ['highlightSelectionMatches', 'openSearchPanel', 'search', 'searchKeymap'],
  '@codemirror/autocomplete': ['autocompletion', 'completionKeymap', 'startCompletion'],
  '@lezer/highlight': ['tags']
};

async function codemirror() {
  const entry = Object.entries(CODEMIRROR).map(([pkg, names]) => `export { ${names.join(', ')} } from '${pkg}';`).join('\n');
  const versions = Object.keys(CODEMIRROR).map((p) => `${p} ${version(p)}`).join(', ');
  const out = await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, sourcefile: 'codemirror-entry.js' },
    bundle: true,
    format: 'iife',
    globalName: 'CM',
    minify: true,
    target: 'es2020',
    legalComments: 'none',
    write: false,
    banner: { js: `/* CodeMirror 6 (${versions}) e as suas dependências. Licença MIT, (c) Marijn Haverbeke e outros: https://codemirror.net. Gerado por scripts/build-vendor.js */` }
  });
  return out.outputFiles[0].text;
}

async function qrcode() {
  // Não é um módulo: define a função global "qrcode". Só se minifica, sem juntar nada.
  const src = fs.readFileSync(path.join(ROOT, 'node_modules', 'qrcode-generator', 'dist', 'qrcode.js'), 'utf8');
  const out = await esbuild.transform(src, { minify: true, target: 'es2020', legalComments: 'none' });
  return `/* qrcode-generator ${version('qrcode-generator')}. Licença MIT, (c) Kazuhiko Arase: https://github.com/kazuhikoarase/qrcode-generator. Gerado por scripts/build-vendor.js */\n${out.code}`;
}

(async () => {
  const check = process.argv.includes('--check');
  const files = { 'codemirror.min.js': await codemirror(), 'qrcode.min.js': await qrcode() };
  let different = 0;
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(VENDOR, name);
    // (um checkout com fins de linha do Windows não conta como diferença)
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : null;
    if (current === text) { console.log(`${name}: unchanged (${text.length} characters)`); continue; }
    different++;
    if (check) console.error(`${name}: DIFFERENT from what the build makes. Run "npm run vendor" and review the change.`);
    else { fs.writeFileSync(file, text); console.log(`${name}: written (${text.length} characters)`); }
  }
  if (check && different) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
