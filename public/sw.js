const CACHE_STATIC = 'ruta-segura-v14';
const CACHE_MAP_TILES = 'ruta-segura-tiles-v14';
const MAX_TILES = 1500; // límite para no llenar el almacenamiento del celular

const APP_SHELL = [
    './',
    './index.html',
    './styles.css',
    './app.js',
    './manifest.json',
    './img/icono.png',
    './img/icono-192.png',
    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];

// Hosts externos que sí se guardan en caché (librería, fuentes)
const HOSTS_CACHEABLES = ['unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_STATIC).then(cache =>
            // Antes se usaba addAll(): si UN solo archivo fallaba (por ejemplo ./img/ con
            // mayúsculas/minúsculas distintas en el servidor), TODA la instalación fallaba.
            Promise.allSettled(APP_SHELL.map(url =>
                fetch(url).then(res => { if (res.ok) return cache.put(url, res); })
            ))
        )
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then(keys => Promise.all(
            keys.filter(k => k !== CACHE_STATIC && k !== CACHE_MAP_TILES).map(k => caches.delete(k))
        )).then(() => self.clients.claim())
    );
});

async function recortarCache(nombre, max) {
    const cache = await caches.open(nombre);
    const keys = await cache.keys();
    if (keys.length > max) {
        await Promise.all(keys.slice(0, keys.length - max).map(k => cache.delete(k)));
    }
}

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

    // 0) La API nunca se intercepta ni se guarda en caché (siempre datos frescos y privados)
    if (url.pathname.startsWith('/api/')) return;

    // 1) Mosaicos del mapa: caché primero, red de respaldo
    if (url.hostname.endsWith('tile.openstreetmap.org')) {
        event.respondWith(
            caches.match(req).then(cached => {
                if (cached) return cached;
                return fetch(req).then(net => {
                    // Antes: cualquier respuesta con status != 200 se convertía en 404,
                    // lo que podía dejar el mapa en blanco. Ahora se entrega tal cual
                    // y solo se guarda lo que sea válido.
                    if (net && net.ok) {
                        const copia = net.clone();
                        caches.open(CACHE_MAP_TILES).then(c => c.put(req, copia)).then(() => recortarCache(CACHE_MAP_TILES, MAX_TILES));
                    }
                    return net;
                }).catch(() => new Response('', { status: 404 }));
            })
        );
        return;
    }

    // 2) Otros dominios (API del clima, etc.): no se interceptan
    if (url.origin !== self.location.origin && !HOSTS_CACHEABLES.includes(url.hostname)) return;

    // 3) App y librerías: red primero, caché de respaldo
    event.respondWith(
        fetch(req)
            .then(net => {
                if (net && (net.ok || net.type === 'opaque')) {
                    const copia = net.clone();
                    caches.open(CACHE_STATIC).then(c => c.put(req, copia));
                }
                return net;
            })
            .catch(async () => {
                const cached = await caches.match(req);
                if (cached) return cached;
                // Antes se devolvía "undefined" aquí y el navegador lanzaba error
                if (req.mode === 'navigate') {
                    const index = await caches.match('./index.html');
                    if (index) return index;
                }
                return Response.error();
            })
    );
});
