'use strict';
/* ChamaAí — service worker: notificações 🔔 + abertura rápida ⚡
   Cache inteligente (aprovado pelo wilton em 2026-12-20):
   - app.js/style.css/splash com ?v=<hash>: guardados no aparelho
     (a URL muda sozinha quando publica versão nova, então nunca
     fica preso na antiga — atualização automática preservada).
   - imagens sem versão (artes/figurinhas): mostra a guardada na
     hora e confere a nova atrás (stale-while-revalidate).
   - página, /api, sw.js e manifesto: sempre da rede (sem cache),
     pra atualização e dados nunca ficarem velhos. Sem internet,
     a última página guardada abre o app mesmo assim.
   Nunca mexe em login/dados: localStorage/IndexedDB intactos. */

const CACHE = 'chamaai-cache-v2';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Apaga só caches de versões antigas do SW (mantém o atual).
    try {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    } catch { /* sem Cache Storage: segue */ }
    await self.clients.claim();
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of all) client.postMessage({ type: 'chamaai:sw-updated' });
  })());
});

// Push futuro: se um dia o servidor mandar push, mostra do mesmo jeito.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* texto puro */ }
  const title = data.title || 'ChamaAí 📣';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || 'Você tem novidade no ChamaAí.',
    tag: data.tag || 'chamaai',
    data: data.data || {},
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of all) {
      if ('focus' in client) {
        await client.focus();
        client.postMessage({ type: 'chamaai:notification-click', data });
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow('/');
  })());
});

async function cachePut(req, res) {
  try {
    if (res && res.ok) {
      const cache = await caches.open(CACHE);
      await cache.put(req, res.clone());
    }
  } catch { /* quota/sem cache: segue sem guardar */ }
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  let url = null;
  try { url = new URL(req.url); } catch { /* segue direto */ }
  if (req.method !== 'GET' || !url || url.origin !== self.location.origin) return;

  // Dados e atualização: sempre rede, nunca cache.
  if (url.pathname.startsWith('/api/') || url.pathname === '/chamaai.apk'
      || url.pathname === '/sw.js' || url.pathname === '/manifest.webmanifest'
      || url.pathname.startsWith('/.well-known/')) {
    event.respondWith(fetch(req, { cache: 'no-store' }));
    return;
  }

  // Página: rede primeiro (versão nova na hora); sem internet,
  // abre a última guardada em vez de tela de erro.
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: 'no-store' });
        event.waitUntil(cachePut('/', res.clone()));
        return res;
      } catch (err) {
        const cached = await caches.match('/');
        if (cached) return cached;
        throw err;
      }
    })());
    return;
  }

  // Arquivo versionado (?v=hash): a URL é a versão — cache primeiro,
  // abertura repetida quase instantânea e sem baixar de novo.
  if (url.searchParams.has('v') && /\.(?:js|css|webp|png)$/.test(url.pathname)) {
    event.respondWith((async () => {
      const cached = await caches.match(req);
      if (cached) return cached;
      return cachePut(req, await fetch(req));
    })());
    return;
  }

  // Imagens/artes sem versão: guardada aparece na hora e a nova é
  // conferida atrás (arte trocada entra na próxima abertura).
  if (/\.(?:webp|png|jpg|jpeg|gif|svg)$/.test(url.pathname)) {
    event.respondWith((async () => {
      const cached = await caches.match(req);
      const network = fetch(req).then((res) => cachePut(req, res)).catch(() => null);
      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      const res = await network;
      if (res) return res;
      return fetch(req);
    })());
    return;
  }

  // Resto (js/css sem versão etc.): rede, sem guardar.
  event.respondWith(fetch(req));
});
