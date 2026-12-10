'use strict';
// As capturas do README, uma função por imagem (o nome é o do ficheiro em .github/assets/). Ver scripts/screenshots.js.

const fs = require('node:fs');
const path = require('node:path');

const enc = encodeURIComponent;
const note = (p) => enc(p);                             // uma nota do espaço principal
const workNote = (p) => '/e/Work/' + enc('Work/' + p);  // uma nota do espaço Work (o caminho vai completo)
const open = (folders) => ({ 'markton:pastas-abertas': JSON.stringify(folders) });
// Separadores abertos num espaço ('' é o principal), como a app os guarda
const tabs = (space, paths) => ({ ['markton:separadores' + (space ? ':' + space : '')]: JSON.stringify({ paths, active: paths[paths.length - 1], preview: null }) });

module.exports = ({ newPage, go, settle, snap, save, sideBySide, pixels, encodeGif, animatedWebp, demo, OUT, written }) => {
  // O ecrã principal: a nota, a lista e o painel «About this note»
  async function hero(browser, server, dark) {
    const page = await newPage(browser, server, {
      dark,
      hash: workNote('Projects/Website relaunch'),
      storage: { ...open(['Work/Projects', 'Work/Meetings']), ...tabs('Work', ['Work/Projects', 'Work/Meetings/2026-11-10 Weekly sync', 'Work/Projects/Website relaunch']) }
    });
    await save(dark ? 'hero-dark' : 'hero-light', await snap(page));
    await page.context().close();
  }

  return {
    'hero-light': ({ browser, server }) => hero(browser, server, false),
    'hero-dark': ({ browser, server }) => hero(browser, server, true),

    // Markdown e a pré-visualização lado a lado (Both)
    async editor({ browser, server }) {
      const page = await newPage(browser, server, {
        hash: workNote('Projects/Website relaunch'),
        storage: { ...open(['Work/Projects']), 'markton:vista': JSON.stringify('split'), 'markton:texto-formatado': 'false', 'markton:painel-escondido': 'true' }
      });
      await save('editor', await snap(page));
      await page.context().close();
    },

    // Callouts no Markdown e já desenhados, lado a lado, com as pastas coloridas na lista
    async callouts({ browser, server }) {
      const page = await newPage(browser, server, {
        height: 1000, hash: note('Home/Kitchen renovation'),
        storage: { ...open(['Home']), 'markton:vista': JSON.stringify('split'), 'markton:texto-formatado': 'false', 'markton:painel-escondido': 'true' }
      });
      await save('callouts', await snap(page));
      await page.context().close();
    },

    // A página Tasks, por data
    async tasks({ browser, server }) {
      const page = await newPage(browser, server, { hash: '/tarefas', storage: open(['Home', 'Journal']) });
      await save('tasks', await snap(page));
      await page.context().close();
    },

    // Propriedades e vistas: a consulta no Markdown e a tabela que ela dá, lado a lado
    async views({ browser, server }) {
      const page = await newPage(browser, server, {
        hash: note('Reading list'),
        storage: { ...open(['Books']), 'markton:vista': JSON.stringify('split'), 'markton:texto-formatado': 'false', 'markton:painel-escondido': 'true' }
      });
      await save('views', await snap(page));
      await page.context().close();
    },

    // A página de início, com o calendário das notas do dia (tema escuro)
    async calendar({ browser, server }) {
      const page = await newPage(browser, server, { dark: true, storage: { ...open(['Journal']), 'markton:recentes': JSON.stringify(['Journal/2026-11-12', 'Home/Garden plan', 'Reading list']) } });
      await save('calendar-dark', await snap(page));
      await page.context().close();
    },

    // Espaços: o gestor dos espaços
    async spaces({ browser, server }) {
      const page = await newPage(browser, server, { hash: note('Home/Garden plan'), storage: open(['Home']) });
      await page.click('#spaceBtn');
      await page.locator('.popover button').last().click();
      await settle(page, 500);
      await save('spaces', await snap(page));
      await page.context().close();
    },

    // Uma nota cifrada, bloqueada
    async encrypted({ browser, server }) {
      const page = await newPage(browser, server, { hash: note('Private/Recovery codes'), storage: { ...open(['Private']), 'markton:painel-escondido': 'true' } });
      await save('encrypted', await snap(page));
      await page.context().close();
    },

    // Abrir rápido (Ctrl+P), com letras aproximadas
    async search({ browser, server }) {
      const page = await newPage(browser, server, { hash: note('Home/Garden plan'), storage: open(['Home']) });
      await page.keyboard.press('Control+p');
      await page.keyboard.type('grdn', { delay: 50 });
      await settle(page, 300);
      await save('search', await snap(page));
      await page.context().close();
    },

    // Histórico de versões, com as diferenças
    async history({ browser, server }) {
      const page = await newPage(browser, server, { hash: workNote('Projects/Website relaunch'), storage: open(['Work/Projects']) });
      await page.locator('[data-action="history"]:visible').first().click();
      await settle(page, 400);
      // a versão mais antiga: mais diferenças para mostrar
      await page.locator('.h-list > *').last().click();
      await settle(page, 400);
      await save('history', await snap(page));
      await page.context().close();
    },

    // Ligações públicas
    async share({ browser, server }) {
      const page = await newPage(browser, server, { hash: note('Recipes/Lemon pasta'), storage: open(['Recipes']) });
      await page.locator('[data-action="share"]:visible').first().click();
      await settle(page, 400);
      await save('share', await snap(page));
      await page.context().close();
    },

    // No telemóvel (390 px): uma nota e a página de início, claro e escuro
    async mobile({ browser, server }) {
      const phone = { width: 390, height: 844, scale: 2, mobile: true };
      const a = await newPage(browser, server, { ...phone, hash: note('Home/Garden plan') });
      const pa = await snap(a);
      await a.context().close();
      const b = await newPage(browser, server, { ...phone, dark: true });
      const pb = await snap(b);
      await b.context().close();
      await save('mobile', await sideBySide([pa, pb]));
    },

    // A documentação da API e do MCP, na app
    async api({ browser, server }) {
      const page = await newPage(browser, server, { hash: '/ajuda/api/clientes' });
      await save('api', await snap(page));
      await page.context().close();
    },

    // A imagem das partilhas do repositório (Settings → Social preview no GitHub): 1280 × 640 PNG, com o nome, a
    // frase do README e o ecrã principal. As letras são as da app (public/vendor/fonts), embutidas na página
    async 'social-preview'({ browser, server }) {
      const app = await newPage(browser, server, {
        hash: workNote('Projects/Website relaunch'),
        storage: { ...open(['Work/Projects', 'Work/Meetings']), ...tabs('Work', ['Work/Projects', 'Work/Meetings/2026-11-10 Weekly sync', 'Work/Projects/Website relaunch']) }
      });
      const screen = await snap(app);
      await app.context().close();
      const pub = path.join(__dirname, '..', '..', 'public');
      const font = (f) => 'data:font/woff2;base64,' + fs.readFileSync(path.join(pub, 'vendor', 'fonts', f)).toString('base64');
      const icon = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(pub, 'icon.svg')).toString('base64');
      const context = await browser.newContext({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1, colorScheme: 'light' });
      const page = await context.newPage();
      await page.setContent(`<!doctype html><meta charset="utf-8"><style>
        @font-face { font-family: Serif; font-weight: 400; src: url(${font('source-serif-4-latin-400-normal.woff2')}); }
        @font-face { font-family: Serif; font-weight: 600; src: url(${font('source-serif-4-latin-600-normal.woff2')}); }
        * { margin: 0; box-sizing: border-box; }
        body { width: 1280px; height: 640px; overflow: hidden; position: relative; background: #1F6B4A; color: #F2F4EF; font-family: Serif, Georgia, serif; }
        .text { position: absolute; left: 80px; top: 0; bottom: 0; width: 470px; display: flex; flex-direction: column; justify-content: center; }
        .name { display: flex; align-items: center; gap: 22px; font-size: 84px; font-weight: 600; letter-spacing: -1px; }
        .name img { width: 84px; height: 84px; border-radius: 20px; box-shadow: 0 0 0 2px rgba(242, 244, 239, .35); }
        .tagline { margin-top: 30px; font-size: 44px; line-height: 1.15; }
        .sub { margin-top: 22px; font-size: 24px; line-height: 1.4; color: rgba(242, 244, 239, .78); }
        .shot { position: absolute; left: 600px; top: 96px; width: 1056px; border-radius: 14px; box-shadow: 0 24px 60px rgba(0, 0, 0, .35); }
      </style>
      <div class="text">
        <div class="name"><img src="${icon}" alt="">Markton</div>
        <div class="tagline">A self-hosted<br>Markdown notes app</div>
        <div class="sub">Plain .md files on your own server, an editor in the browser, an API and MCP for your agents.</div>
      </div>
      <img class="shot" src="data:image/png;base64,${screen.toString('base64')}" alt="">`);
      await page.evaluate(() => document.fonts.ready);
      const png = await page.screenshot({ type: 'png' });
      fs.writeFileSync(path.join(OUT, 'social-preview.png'), png);
      written.push(['social-preview.png', png.length]);
      console.log(`social-preview.png  ${(png.length / 1024).toFixed(0)} KB`);
      await context.close();
    },

    // A demonstração animada do README (WebP): escrever no modo Formatado, uma [[ligação]], uma tarefa com data e um
    // callout, e depois o modo Ler, primeiro no tema claro e depois no escuro. Cria e grava uma nota: fica depois das
    // capturas paradas, que mostram a lista de notas
    async demo({ browser, server }) {
      const page = await newPage(browser, server, {
        width: 1200, height: 720, hash: note('Ideas'),
        storage: { ...open(['Home', 'Recipes']), 'markton:painel-escondido': 'true' }
      });
      // O relógio da página para, e só anda o que cada fotograma dura: o que depende do tempo (as sugestões, a
      // gravação automática, «Saved just now») acontece sempre no mesmo fotograma, por mais lenta que seja a máquina
      await page.clock.pauseAt(demo.NOW + 60 * 1000);
      let pending = 0;
      page.on('request', () => { pending++; });
      page.on('requestfinished', () => { pending--; });
      page.on('requestfailed', () => { pending--; });
      const idle = async () => { for (let i = 0; i < 100 && pending > 0; i++) await page.waitForTimeout(20); await page.waitForTimeout(60); };
      const frames = [];
      // Um fotograma que fica `ms` no ecrã. O cursor do texto desenha-se à parte, sem piscar
      const shot = async (ms) => {
        await page.clock.runFor(100);
        await idle();
        await page.evaluate(() => {
          const sel = getSelection();
          const content = document.activeElement && document.activeElement.closest && document.activeElement.closest('.cm-content');
          if (!content || !sel.rangeCount || !sel.isCollapsed) return;
          const range = sel.getRangeAt(0);
          let r = range.getClientRects()[0];
          if (!r || !r.height) {
            const node = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
            const line = node.closest('.cm-line') || node;
            const lr = line.getBoundingClientRect();
            const size = parseFloat(getComputedStyle(line).fontSize);
            r = { left: lr.left + parseFloat(getComputedStyle(line).paddingLeft), top: lr.top + (lr.height - size * 1.25) / 2, height: size * 1.25 };
          }
          const c = document.createElement('div');
          c.id = 'demo-caret';
          c.style.cssText = `position:fixed;left:${Math.round(r.left)}px;top:${Math.round(r.top)}px;width:2px;height:${Math.round(r.height)}px;background:var(--ink);z-index:9999;pointer-events:none`;
          document.body.append(c);
        });
        frames.push({ png: await snap(page), duration: ms });
        await page.evaluate(() => { const c = document.getElementById('demo-caret'); if (c) c.remove(); });
        if (ms > 100) await page.clock.runFor(ms - 100);
      };
      // Escreve `text` aos bocados de `step` letras, um fotograma por bocado; o último fica `hold` ms
      const type = async (text, { step = 2, ms = 90, hold = ms } = {}) => {
        const parts = text.match(new RegExp(`[^]{1,${step}}`, 'gu'));
        for (const [i, p] of parts.entries()) { await page.keyboard.type(p); await shot(i === parts.length - 1 ? hold : ms); }
      };
      const key = async (k, ms) => { await page.keyboard.press(k); await shot(ms); };

      await shot(900);
      // Uma nota nova, a partir do Abrir rápido
      await key('Control+p', 300);
      await type('Housewarming', { step: 3, hold: 600 });
      await key('Enter', 700);
      // Texto, com uma ligação a outra nota escolhida nas sugestões
      await type('Saturday at 7 pm. Everyone brings a dish, and I make the ', { hold: 300 });
      await type('[[Lem', { step: 1, ms: 120, hold: 1000 });
      await key('Enter', 700);
      // Uma tarefa com data, pelo menu /
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await type('/due', { step: 1, ms: 120, hold: 800 });
      await key('Enter', 700);
      await key('ArrowDown', 250);
      await key('ArrowDown', 500);
      await key('Enter', 500);
      await type('Order the drinks', { hold: 700 });
      // Um callout, pelo menu /
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await type('/callout', { step: 2, ms: 120, hold: 700 });
      await key('Enter', 700);
      await key('ArrowDown', 500);
      // (sem fotograma com o texto de exemplo selecionado: a barra que aparece sobre a seleção muda de sítio de uma
      // vez para a outra)
      await page.keyboard.press('Enter');
      await type('Free parking behind the library after 6 pm.', { hold: 900 });
      // O modo Ler
      await key('Control+Shift+L', 2200);
      // E o tema escuro, pelo menu da conta
      await page.click('#accountBtn');
      await shot(800);
      await page.locator('.popover button', { hasText: 'Dark theme' }).click();
      await page.mouse.move(800, 560); // o rato sai da lista de notas
      await shot(2600);

      const { webp, frames: n } = await animatedWebp(frames, 0.9);
      const seconds = frames.reduce((t, f) => t + f.duration, 0) / 1000;
      fs.writeFileSync(path.join(OUT, 'demo.webp'), webp);
      written.push(['demo.webp', webp.length]);
      console.log(`demo.webp  ${(webp.length / 1024).toFixed(0)} KB, ${n} frames, ${seconds.toFixed(1)} s`);
      await page.context().close();
    },

    // O menu / a inserir uma tabela e uma tarefa (GIF). Fica em último: grava a nota, e a data dela (a de agora, e não
    // a da demonstração) apareceria nas capturas seguintes
    async 'slash-menu'({ browser, server }) {
      const page = await newPage(browser, server, {
        width: 980, height: 600, hash: note('Weekend trip'),
        storage: { 'markton:lateral-escondida': 'true', 'markton:painel-escondido': 'true' }
      });
      const frames = [];
      const shot = async (delay) => { await page.waitForTimeout(250); frames.push({ ...(await pixels(await snap(page))), delay }); };
      const type = async (steps, last) => {
        for (const [i, k] of steps.entries()) { await page.keyboard.type(k, { delay: 60 }); await shot(i === steps.length - 1 ? last : 70); }
      };
      // o cursor no fim da nota, numa linha nova
      await page.locator('.cm-content:visible').first().click();
      await page.keyboard.press('Control+End');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await shot(80);
      await type(['/', 'ta', 'b'], 140);       // o menu, a filtrar
      await page.keyboard.press('Enter');      // uma tabela 3 × 3
      await page.keyboard.type('Day', { delay: 60 });
      await shot(100);
      await page.keyboard.press('Control+End');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await type(['/', 'to', 'do'], 130);      // uma tarefa
      await page.keyboard.press('Enter');
      await page.keyboard.type('Book the ferry', { delay: 40 });
      await shot(90);
      // e no modo Ler (Ctrl+Shift+L), já tudo formatado
      await page.keyboard.press('Control+Shift+L');
      await shot(350);
      const { width, height } = frames[0];
      const gif = encodeGif(frames, width, height);
      fs.writeFileSync(path.join(OUT, 'slash-menu.gif'), gif);
      written.push(['slash-menu.gif', gif.length]);
      console.log(`slash-menu.gif  ${(gif.length / 1024).toFixed(0)} KB`);
      await page.context().close();
    }
  };
};
