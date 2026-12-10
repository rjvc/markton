'use strict';
// README screenshots (npm run screenshots): starts the real server with the demo data from
// scripts/screenshots/demo.js, opens the app in English in Playwright's Chromium and writes the images to
// .github/assets/ (WebP, one GIF, the animated demo.webp and the 1280 × 640 social-preview.png). The dates are fixed
// (the browser clock and the file dates), so two runs on the same machine give the same images. Before the first run: npx playwright install chromium.
// Needs port 4317 free: the server address shows in the screenshots.
//
//   npm run screenshots              every image
//   npm run screenshots -- tasks gif only the images with these names (no extension)

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const demo = require('./screenshots/demo');
const { encodeGif } = require('./screenshots/gif');
const { encodeAnimatedWebp } = require('./screenshots/webp');
const cifra = require('../public/js/cifra.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.github', 'assets');
const USER = 'demo';
const PASS = 'demo-password-for-screenshots';
const QUALITY = 0.86; // WebP com perdas: o texto continua nítido e cada imagem fica bem abaixo dos 300 KB
const only = new Set(process.argv.slice(2));

/* ---------- Dados ---------- */

async function seed(dir) {
  const file = (p) => path.join(dir, ...p.split('/')) + '.md';
  const put = (f, content, time) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content);
    const t = new Date(time);
    fs.utimesSync(f, t, t);
  };
  for (const [p, n] of Object.entries(demo.notes)) put(file(p), n.content, demo.NOW - n.age);
  // Histórico: .historico/<caminho>/<data em ms>.md
  for (const [p, versions] of Object.entries(demo.history)) {
    for (const v of versions) {
      const t = demo.NOW - v.age;
      put(path.join(dir, '.historico', ...p.split('/'), t + '.md'), v.content, t);
    }
  }
  // A nota cifrada: cifrada aqui, como a app a cifra no browser (o texto nunca chega ao disco)
  const { file: cipherText } = await cifra.encrypt(demo.encrypted.text, demo.PASSPHRASE, { path: demo.encrypted.path, counter: 1 });
  put(file(demo.encrypted.path), cipherText, demo.NOW - demo.encrypted.age);
  fs.writeFileSync(path.join(dir, '.markton-config.json'), JSON.stringify(demo.config));
  fs.writeFileSync(path.join(dir, '.markton-meta.json'), JSON.stringify({ favoritos: demo.favorites }));
  fs.writeFileSync(path.join(dir, '.markton-partilhas.json'), JSON.stringify(demo.shares));
}

/* ---------- Servidor ---------- */

// Uma porta fixa: o endereço do servidor aparece nas capturas (a página da API mostra-o nos comandos)
const PORT = 4317;
function checkPort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', () => reject(new Error(`Port ${PORT} is in use: the screenshots need it free (the address shows in them).`)));
    s.listen(PORT, '127.0.0.1', () => s.close(resolve));
  });
}

async function startServer(dir) {
  await checkPort();
  const port = PORT;
  const child = spawn(process.execPath, ['--require', path.join(__dirname, 'screenshots', 'clock.js'), path.join(ROOT, 'server.js')], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dir, AUTH_USER: USER, AUTH_PASS: PASS, TZ: 'UTC', MARKTON_DEMO_NOW: String(demo.NOW), BACKUP_GIT_REPO: '', BACKUP_GIT_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  const base = `http://localhost:${port}`;
  const started = Date.now();
  for (;;) {
    if (child.exitCode !== null) throw new Error('The server stopped while starting:\n' + log);
    try { if ((await fetch(base + '/healthz')).ok) break; } catch { /* ainda não */ }
    if (Date.now() - started > 20000) { child.kill(); throw new Error('The server did not start:\n' + log); }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { base, stop: () => new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill(); }) };
}

/* ---------- Browser ---------- */

// Preferências da app guardadas no dispositivo (localStorage), antes de a app arrancar
function prefs(extra = {}) {
  return {
    'markton:lingua': 'en',
    'markton:vista': JSON.stringify('read'),
    'markton:texto-formatado': 'true',
    'markton:pastas-abertas': JSON.stringify([]),
    'markton:dica-duplo-toque': JSON.stringify('fechada'),
    'markton:copia-offline': '0',
    ...extra
  };
}

// O que está à vista quando a app acabou de abrir: a página de início, uma nota (ou o pedido da frase-passe de uma
// nota cifrada), as Tarefas ou a documentação da API
const READY = ['#startPage:not([hidden]) .start-head', '.workspace .cm-content:visible', '#lockPane:visible', '#tasksPage:visible', '#helpPage:visible'].join(', ');

// Um browser novo (contexto), com sessão iniciada, aberto no endereço da app `hash` (o que vem depois do #)
async function newPage(browser, server, { hash = '', width = 1440, height = 900, scale = 1, dark = false, mobile = false, storage = {} } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: scale,
    isMobile: mobile,
    hasTouch: mobile,
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: dark ? 'dark' : 'light',
    reducedMotion: 'reduce',
    serviceWorkers: 'block'
  });
  const page = await context.newPage();
  await page.clock.install({ time: demo.NOW });
  await page.clock.resume();
  // Só na primeira página do contexto: o login já deixa o cookie
  await page.goto(server.base + '/login');
  await page.evaluate((entries) => { for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v); },
    prefs({ 'markton:tema': dark ? 'dark' : 'light', ...storage }));
  await page.fill('#user', USER);
  await page.fill('#pass', PASS);
  await page.click('#submit');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  await page.locator('#startPage:not([hidden]) .start-head, .workspace .cm-content:visible').first().waitFor();
  if (hash) {
    await page.goto(server.base + '/#' + hash);
    await page.locator(READY).first().waitFor();
  }
  await settle(page);
  return page;
}

// Espera que a app acabe de desenhar (pedidos, fontes, diagramas) e que nada se mexa
async function settle(page, ms = 600) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(ms);
}

// Abre um endereço da app (o que vem depois do #) e espera que a nota ou a página apareça
async function go(page, hash) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await settle(page);
}

/* ---------- Imagens ---------- */

// A captura de uma página, sem animações nem transições a meio (o fim de cada uma) e sem o cursor do texto
const snap = (page) => page.screenshot({ animations: 'disabled', caret: 'hide' });

let converter; // uma página em branco onde o Chromium converte PNG em WebP e lê os píxeis dos fotogramas do GIF

async function toWebp(png) {
  return Buffer.from(await converter.evaluate(async ({ b64, q }) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    return c.toDataURL('image/webp', q).split(',')[1];
  }, { b64: png.toString('base64'), q: QUALITY }), 'base64');
}

// Um retângulo de uma captura, em WebP
async function webpCrop(png, { x, y, w, h }, q) {
  return Buffer.from(await converter.evaluate(async ({ b64, x, y, w, h, q }) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, x, y, w, h, 0, 0, w, h);
    return c.toDataURL('image/webp', q).split(',')[1];
  }, { b64: png.toString('base64'), x, y, w, h, q }), 'base64');
}

// Um WebP animado a partir de capturas: frames [{ png, duration (ms) }]. O primeiro fotograma vai inteiro; cada um
// dos outros leva só o retângulo que mudou (os fotogramas iguais ao anterior somam-se a ele)
async function animatedWebp(frames, q) {
  const out = [];
  let prev = null, width = 0, height = 0;
  for (const f of frames) {
    const px = await pixels(f.png);
    let r;
    if (!prev) {
      ({ width, height } = px);
      r = { x: 0, y: 0, w: width, h: height };
    } else {
      let x0 = width, y0 = height, x1 = -1, y1 = -1;
      const a = prev.data, b = px.data;
      for (let y = 0; y < height; y++) {
        for (let x = 0, i = y * width * 4; x < width; x++, i += 4) {
          if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) {
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
        }
      }
      if (x1 < 0) { out[out.length - 1].duration += f.duration; continue; }
      x0 -= x0 % 2; y0 -= y0 % 2; // o WebP só aceita posições pares
      r = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    }
    out.push({ webp: await webpCrop(f.png, r, q), x: r.x, y: r.y, duration: f.duration });
    prev = px;
  }
  return { webp: encodeAnimatedWebp(out, width, height), frames: out.length };
}

async function pixels(png) {
  const { w, h, b64 } = await converter.evaluate(async (data) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    let s = '';
    for (let i = 0; i < px.length; i += 0x8000) s += String.fromCharCode.apply(null, px.subarray(i, i + 0x8000));
    return { w: c.width, h: c.height, b64: btoa(s) };
  }, png.toString('base64'));
  return { width: w, height: h, data: Buffer.from(b64, 'base64') };
}

// Junta várias capturas lado a lado, sobre um fundo, com uma margem (as capturas do telemóvel)
async function sideBySide(pngs, { gap = 48, pad = 48, background = '#e9ebe6' } = {}) {
  return Buffer.from(await converter.evaluate(async ({ list, gap, pad, background }) => {
    const imgs = await Promise.all(list.map(async (b64) => { const i = new Image(); i.src = 'data:image/png;base64,' + b64; await i.decode(); return i; }));
    const h = Math.max(...imgs.map((i) => i.naturalHeight));
    const c = document.createElement('canvas');
    c.width = imgs.reduce((n, i) => n + i.naturalWidth, 0) + gap * (imgs.length - 1) + pad * 2;
    c.height = h + pad * 2;
    const g = c.getContext('2d');
    g.fillStyle = background;
    g.fillRect(0, 0, c.width, c.height);
    let x = pad;
    for (const i of imgs) {
      const r = 36;
      g.save();
      g.beginPath();
      g.roundRect(x, pad, i.naturalWidth, i.naturalHeight, r);
      g.clip();
      g.drawImage(i, x, pad);
      g.restore();
      x += i.naturalWidth + gap;
    }
    return c.toDataURL('image/png').split(',')[1];
  }, { list: pngs.map((p) => p.toString('base64')), gap, pad, background }), 'base64');
}

const written = [];
async function save(name, png) {
  const buf = await toWebp(png);
  fs.writeFileSync(path.join(OUT, name + '.webp'), buf);
  written.push([name + '.webp', buf.length]);
  console.log(`${name}.webp  ${(buf.length / 1024).toFixed(0)} KB`);
}

/* ---------- As capturas ---------- */

const shots = {};

module.exports = { shots };

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markton-screenshots-'));
  await seed(dir);
  const server = await startServer(dir);
  // Texto com suavização em tons de cinzento (sem as franjas de cor do ClearType): imagens mais limpas e mais pequenas.
  // Sem rasterização parcial: com ela, os cantos arredondados saíam às vezes com um píxel diferente de uma vez para a outra
  const browser = await chromium.launch({ args: ['--disable-lcd-text', '--disable-partial-raster'] });
  try {
    converter = await (await browser.newContext()).newPage();
    for (const [name, run] of Object.entries(shots)) {
      if (only.size && !only.has(name)) continue;
      await run({ browser, server });
    }
  } finally {
    await browser.close();
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const sums = written.map(([n, size]) => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(OUT, n))).digest('hex').slice(0, 12)}  ${String(size).padStart(7)}  ${n}`);
  console.log('\n' + sums.join('\n'));
}

// As capturas, pela ordem em que aparecem no README
Object.assign(shots, require('./screenshots/shots')({ newPage, go, settle, snap, save, sideBySide, pixels, encodeGif, animatedWebp, demo, OUT, written }));

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
