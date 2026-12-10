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

module.exports = ({ newPage, go, settle, snap, save, sideBySide, pixels, encodeGif, OUT, written }) => {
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
