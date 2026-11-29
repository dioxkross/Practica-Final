const CACHE_STATIC = 'ruta-segura-v12';
const CACHE_MAP_TILES = 'ruta-segura-tiles-v12';

const APP_SHELL = [
    './',
    './index.html',
    './styles.css',
    './app.js',
    './manifest.json',
    './img/icono.png', // 🔥 Ruta corregida
    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];

self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_STATIC).then(cache => cache.addAll(APP_SHELL))
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then(keys => Promise.all(
            keys.filter(k => k !== CACHE_STATIC && k !== CACHE_MAP_TILES).map(k => caches.delete(k))
        ))
    );
    self.clients.claim();
});

self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') return;
    const url = new URL(event.request.url);

    // Guardar mapa offline
    if (url.hostname.includes('tile.openstreetmap.org')) {
        event.respondWith(
            caches.match(event.request).then(cached => {
                if (cached) return cached;
                return fetch(event.request).then(net => {
                    if (!net || net.status !== 200) return new Response('', { status: 404 });
                    return caches.open(CACHE_MAP_TILES).then(cache => {
                        cache.put(event.request, net.clone());
                        return net;
                    });
                }).catch(() => new Response('', { status: 404 }));
            })
        );
        return;
    }

    // Red primero, caché de respaldo
    event.respondWith(
        fetch(event.request)
            .then(net => {
                return caches.open(CACHE_STATIC).then(cache => {
                    cache.put(event.request, net.clone());
                    return net;
                });
            })
            .catch(() => caches.match(event.request))
    );
});