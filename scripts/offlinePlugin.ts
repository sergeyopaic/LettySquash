import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';

export const offlineAppShell = (): Plugin => {
  let outputDirectory = '';
  return {
    name: 'letty-offline-shell',
    apply: 'build',
    configResolved(config) { outputDirectory = resolve(config.root, config.build.outDir); },
    closeBundle() {
      const collect = (directory: string): string[] => readdirSync(directory, { withFileTypes: true })
        .flatMap(entry => entry.isDirectory() ? collect(join(directory, entry.name)) : [join(directory, entry.name)]);
      const files = collect(outputDirectory).filter(file => !file.endsWith('sw.js')).sort();
      const hash = createHash('sha256');
      for (const file of files) hash.update(relative(outputDirectory, file)).update(readFileSync(file));
      const urls = files.map(file => '/' + relative(outputDirectory, file).replaceAll('\\', '/'));
      const worker = `const CACHE = ${JSON.stringify('letty-static-' + hash.digest('hex').slice(0, 16))};
const FILES = ${JSON.stringify(urls)};
const STATIC = new Set(FILES);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('letty-static-') && key !== CACHE)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'APPLY_UPDATE') self.skipWaiting();
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(caches.open(CACHE).then(cache => cache.match('/index.html'))
      .then(cached => cached || fetch(request)));
  } else if (STATIC.has(url.pathname)) {
    // Only build-listed public assets are eligible. Ignore reflected Origin variants
    // so a precache request also satisfies the page's CORS-mode module/style request.
    event.respondWith(caches.open(CACHE).then(cache => cache.match(request, {ignoreSearch: true, ignoreVary: true}))
      .then(cached => cached || fetch(request)));
  }
});
`;
      writeFileSync(join(outputDirectory, 'sw.js'), worker);
    },
  };
};
