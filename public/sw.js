/* Markton: service worker. A versão é injetada pelo servidor a cada deploy. */
'use strict';
const VERSION = '__VERSION__';
const SHELL = 'markton-app-' + VERSION;
const VENDOR = 'markton-vendor-' + VERSION;
const API = 'markton-api'; // conteúdo dos documentos para leitura offline; apagado no logout
const MEDIA = 'markton-media'; // imagens dos documentos; apagadas no logout
// As caches de quando a app se chamava Folha: a cópia offline das notas e das imagens passa para as novas (ver
// activate); as outras (a app e as bibliotecas da versão antiga) apagam-se
const LEGACY = { 'folha-api': API, 'folha-media': MEDIA };

const SHELL_FILES = ['/', '/app.js', '/js/i18n.js', '/i18n/en.js', '/i18n/pt-PT.js', '/js/propriedades.js', '/js/etiquetas.js', '/js/cifra.js', '/js/tarefas.js', '/js/vistas.js', '/js/espacos.js', '/js/definicoes.js', '/js/inserir.js', '/js/calendario.js', '/js/callouts.js', '/js/seccoes.js', '/js/markdown.js', '/js/livepreview.js', '/js/editor.js', '/js/ajuda-api.js', '/style.css', '/ajuda-api.css', '/theme.js', '/icon.svg', '/favicon.ico', '/login', '/login.js', '/manifest.webmanifest'];
const VENDOR_FILES = [
  '/vendor/markdown-it.min.js', '/vendor/markdown-it-task-lists.min.js', '/vendor/katex/katex.min.js',
  '/vendor/katex/katex.min.css', '/vendor/highlight.min.js', '/vendor/purify.min.js', '/vendor/mermaid.min.js',
  '/vendor/hl-light.css', '/vendor/hl-dark.css', '/vendor/codemirror.min.js', '/vendor/qrcode.min.js'
];

// Só guarda respostas próprias, completas e que não sejam redirecionamentos (ex.: para o login)
const cacheable = (res) => res && res.ok && res.status === 200 && res.type === 'basic' && !res.redirected;

async function precache(name, urls) {
  const cache = await caches.open(name);
  await Promise.all(urls.map(async (u) => {
    try {
      // (pedido com a versão no endereço, como as páginas os pedem: um proxy ou CDN à frente pode ter guardado o da
      // versão anterior no endereço sem ela. Guarda-se sem ela: a cache procura sem olhar para o ?v=)
      const res = await fetch(u + '?v=' + VERSION, { credentials: 'same-origin', cache: 'no-cache', redirect: 'follow' });
      if (cacheable(res)) await cache.put(u, res);
    } catch { /* fica para a próxima */ }
  }));
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    await precache(SHELL, SHELL_FILES);
    await precache(VENDOR, VENDOR_FILES);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, VENDOR, API, MEDIA]);
    for (const k of await caches.keys()) {
      if (LEGACY[k]) {
        // (o que já estiver na nova é mais recente e fica)
        const from = await caches.open(k);
        const to = await caches.open(LEGACY[k]);
        for (const req of await from.keys()) {
          if (await to.match(req)) continue;
          const res = await from.match(req);
          if (res) await to.put(req, res);
        }
      }
      if ((k.startsWith('markton-') || k.startsWith('folha-')) && !keep.has(k)) await caches.delete(k);
    }
    if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
    // A lista de documentos fica logo disponível offline (a página que registou o SW ainda não passava por ele)
    try {
      const res = await fetch('/api/docs', { credentials: 'same-origin', cache: 'no-store' });
      if (cacheable(res)) await (await caches.open(API)).put('/api/docs', res);
    } catch { /* sem rede */ }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.origin && event.origin !== self.location.origin) return;
  if (event.data && event.data.type === 'limpar-dados') {
    event.waitUntil(Promise.all([caches.delete(API), caches.delete(MEDIA)]));
  }
});

// store: false = usa a rede e, sem ela, a cópia em cache, mas não guarda a resposta
async function networkFirst(event, cacheName, fallbackKey, store = true) {
  const req = event.request;
  try {
    const res = (event.preloadResponse && await event.preloadResponse) || await fetch(req);
    if (store && cacheable(res)) {
      const copy = res.clone();
      event.waitUntil(caches.open(cacheName).then((c) => c.put(fallbackKey || req, copy)));
    } else if (res.status === 401 && cacheName === API) {
      event.waitUntil(Promise.all([caches.delete(API), caches.delete(MEDIA)]));
    }
    return res;
  } catch (err) {
    const cached = await caches.match(fallbackKey || req, { ignoreSearch: Boolean(fallbackKey) });
    if (!cached) throw err;
    if (cacheName !== API) return cached;
    // Marca a resposta como vinda da cache, para a app saber que está offline
    const headers = new Headers(cached.headers);
    headers.set('X-Markton-Offline', '1');
    return new Response(await cached.blob(), { status: cached.status, statusText: cached.statusText, headers });
  }
}

async function staleWhileRevalidate(event, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(event.request, { ignoreSearch: true });
  const update = fetch(event.request).then((res) => {
    if (cacheable(res)) return cache.put(event.request, res.clone()).then(() => res);
    return res;
  }).catch(() => null);
  if (cached) { event.waitUntil(update); return cached; }
  const res = await update;
  return res || Response.error();
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;

  if (p === '/healthz' || p === '/api/session' || p === '/sw.js') return;
  // Páginas públicas e backups nunca passam pela cache
  if (p.startsWith('/p/') || p.startsWith('/api/publico/') || p === '/api/backup') return;

  // Imagens e PDF: nomes aleatórios e imutáveis, por isso cache primeiro (também ao abrir um PDF ou
  // uma imagem num separador: não é uma página da app e não pode ficar na cache no lugar dela)
  if (p.startsWith('/media/')) {
    event.respondWith((async () => {
      const cache = await caches.open(MEDIA);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (cacheable(res)) event.waitUntil(cache.put(req, res.clone()));
      return res;
    })());
    return;
  }

  // Páginas: rede primeiro; offline, a app (ou o login) que estiver em cache
  if (req.mode === 'navigate') {
    // Abrir um endereço da API num separador não é uma página da app: vai direto à rede
    if (p.startsWith('/api/')) return;
    const login = p === '/login' || p === '/login.html';
    // Só a própria app e o login ficam guardados como página (qualquer outra resposta ficaria no lugar da app)
    const page = login || p === '/' || p === '/index.html';
    event.respondWith(networkFirst(event, SHELL, login ? '/login' : '/', page));
    return;
  }
  // Documentos: rede primeiro, cópia para leitura offline
  // Só a lista e o conteúdo dos documentos (não histórico, referências nem partilhas)
  if (p === '/api/docs' || /^\/api\/docs\/[^/]+$/.test(p)) {
    event.respondWith(networkFirst(event, API));
    return;
  }
  if (p.startsWith('/api/')) return;
  if (p.startsWith('/vendor/')) {
    event.respondWith(staleWhileRevalidate(event, VENDOR));
    return;
  }
  event.respondWith(staleWhileRevalidate(event, SHELL));
});
