'use strict';

const DISABLE_OFFLINE = false;
const PREFIX = 'slothtale-shell-';

async function removeOld(keep) {
  const names = await caches.keys();
  await Promise.all(names.filter(name => name.startsWith(PREFIX) && name !== keep)
    .map(name => caches.delete(name)));
}

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  if (DISABLE_OFFLINE) {
    await removeOld();
    await self.registration.unregister();
  } else {
    await self.clients.claim();
  }
})()));

// CacheStorage lists caches in creation order. The page is the last entry
// written, so an interrupted download never becomes the active shell.
async function currentShell() {
  for (const name of (await caches.keys()).reverse()) {
    if (!name.startsWith(PREFIX)) continue;
    const page = await caches.match('/', {cacheName: name});
    if (page) return {name, page};
  }
}

async function download(path) {
  const response = await fetch(path, {cache: 'no-cache', redirect: 'error'});
  if (response.status !== 200 || response.redirected) throw Error('Invalid shell response');
  return response;
}

async function hash(response) {
  const digest = await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer());
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

async function checked(path, expected) {
  const response = await download(path);
  return await hash(response) === expected ? response : null;
}

async function checkVersion() {
  const version = await download('/version.json');
  const name = PREFIX + await hash(version);
  const previous = (await currentShell())?.name;
  if (name === previous) return;
  const info = await version.json();
  // Cloudflare may redirect /index.html to /. Request the canonical URL directly.
  const entries = [['/', info.hash]];
  for (const [file, digest] of Object.entries(info.plugins)) {
    if (!/^[\w.-]+\.(js|json)$/.test(file)) throw Error('Invalid plugin path');
    entries.push(['/plugins/' + file, digest]);
  }
  const responses = await Promise.all(entries.map(([path, digest]) => checked(path, digest)));
  // Persistent edge rewrites would otherwise pin clients to the previous shell.
  if (responses.includes(null)) return removeOld();
  const [page, ...plugins] = responses;
  const cache = await caches.open(name);
  try {
    await Promise.all(plugins.map((response, i) => cache.put(entries[i + 1][0], response)));
    await cache.put('/', page);
  } catch (error) {
    await caches.delete(name);
    throw error;
  }
  await removeOld(name);
  if (previous) {
    for (const client of await self.clients.matchAll({type: 'window'})) {
      client.postMessage('slothtale-update-ready');
    }
  }
}

if (!DISABLE_OFFLINE) {
  let pending = Promise.resolve();
  self.addEventListener('message', event => {
    if (event.data !== 'slothtale-check-version') return;
    // Serialize opens from different tabs. Offline or incomplete releases leave the old shell live.
    pending = pending.then(checkVersion).catch(() => {});
    event.waitUntil(pending);
  });

  self.addEventListener('fetch', event => {
    const request = event.request;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin ||
        url.pathname.startsWith('/sandbox-v026')) return;
    const page = request.mode === 'navigate' && ['/', '/index.html'].includes(url.pathname);
    if (!page && !/^\/plugins\/[\w.-]+\.(js|json)$/.test(url.pathname)) return;
    event.respondWith((async () => {
      const shell = await currentShell();
      const cached = shell && (page ? shell.page : await caches.match(url.pathname, {cacheName: shell.name}));
      return cached || fetch(request);
    })());
  });
}
