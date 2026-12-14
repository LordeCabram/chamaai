'use strict';
/* ChamaAí — service worker: notificações 🔔 + aplicativo instalável 📲
   Serve para mostrar notificação do sistema (principalmente no
   Android, onde só o service worker pode mostrar) e para trazer o
   app pra frente quando a pessoa toca na notificação.
   NÃO guarda cache de páginas: a atualização automática do ChamaAí
   continua pegando sempre a versão nova do servidor.
   Preparado para push de verdade no futuro (evento "push"): hoje o
   site avisa com o app aberto ou em segundo plano; com o navegador
   totalmente fechado, o aviso vem depois, com servidor push/APK. */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Apaga qualquer cache antigo (nunca mexe em login/dados:
    // localStorage/IndexedDB ficam intactos).
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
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

// Instalável (PWA): o fetch passa direto pra rede, SEM cache —
// requisito de instalação em navegadores mais antigos e a
// atualização automática continua pegando sempre a versão nova.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  let url = null;
  try { url = new URL(req.url); } catch { /* segue direto */ }
  const isFrontend = req.method === 'GET' && url && url.origin === self.location.origin
    && (req.mode === 'navigate' || /\.(?:html|js|css|webmanifest)$/.test(url.pathname));
  // Frontend sempre da rede, sem cache HTTP: atualização automática
  // de verdade (a Cloudflare troca o no-store do CSS por max-age).
  event.respondWith(isFrontend ? fetch(req, { cache: 'no-store' }) : fetch(req));
});
