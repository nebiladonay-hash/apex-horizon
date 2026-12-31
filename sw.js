/* APEX HORIZON — offline service worker (cache-first app shell, network fallback) */
const VERSION = 'apex-horizon-v1.1.0';
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './css/fonts.css',
  './src/main.js',
  './src/core/utils.js',
  './src/core/save.js',
  './src/core/input.js',
  './src/core/audio.js',
  './src/data/vehicles.js',
  './src/data/parts.js',
  './src/data/biomes.js',
  './src/data/rivals.js',
  './src/data/strings.js',
  './src/render/csm.js',
  './src/render/reflections.js',
  './src/render/textures.js',
  './src/render/materials.js',
  './src/render/renderer.js',
  './src/render/particles.js',
  './src/vehicles/carModel.js',
  './src/world/world.js',
  './src/game/physics.js',
  './src/game/camera.js',
  './src/game/traffic.js',
  './src/game/cockpit.js',
  './src/game/race.js',
  './src/game/hud.js',
  './src/game/garage.js',
  './vendor/three/three.module.js',
  './vendor/three/addons/postprocessing/EffectComposer.js',
  './vendor/three/addons/postprocessing/MaskPass.js',
  './vendor/three/addons/postprocessing/OutputPass.js',
  './vendor/three/addons/postprocessing/Pass.js',
  './vendor/three/addons/postprocessing/RenderPass.js',
  './vendor/three/addons/postprocessing/ShaderPass.js',
  './vendor/three/addons/postprocessing/UnrealBloomPass.js',
  './vendor/three/addons/shaders/CopyShader.js',
  './vendor/three/addons/shaders/LuminosityHighPassShader.js',
  './vendor/three/addons/shaders/OutputShader.js',
  './vendor/three/addons/utils/BufferGeometryUtils.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './fonts/Inter-400.woff2',
  './fonts/Inter-500.woff2',
  './fonts/Inter-600.woff2',
  './fonts/Inter-700.woff2',
  './fonts/Inter-800.woff2',
  './fonts/BarlowCondensed-500.woff2',
  './fonts/BarlowCondensed-500i.woff2',
  './fonts/BarlowCondensed-600.woff2',
  './fonts/BarlowCondensed-600i.woff2',
  './fonts/BarlowCondensed-700.woff2',
  './fonts/BarlowCondensed-700i.woff2',
  './fonts/BarlowCondensed-800i.woff2',
  './fonts/Rajdhani-500.woff2',
  './fonts/Rajdhani-600.woff2',
  './fonts/Rajdhani-700.woff2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(CORE.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) {
        // refresh in background (stale-while-revalidate)
        event.waitUntil(
          fetch(req).then((res) => {
            if (res && res.ok) return caches.open(VERSION).then((c) => c.put(req, res.clone()));
          }).catch(() => {})
        );
        return cached;
      }
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(VERSION).then((c) => c.put(req, clone)).catch(() => {});
        }
        return res;
      }).catch(() => {
        if (req.mode === 'navigate') return caches.match('./index.html');
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      });
    })
  );
});
