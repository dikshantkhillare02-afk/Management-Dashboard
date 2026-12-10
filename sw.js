// Cache app assets only; never cache customer data or API responses.
const CACHE='dashboard-rebuild-v1';
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(['./','./index.html','./backup-config.js','./icon-192.png','./icon-512.png','./manifest.webmanifest']))));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('message',e=>{if(e.data && (e.data.type==='SKIP_WAITING'||e.data==='SKIP_WAITING'))self.skipWaiting()});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==self.location.origin||u.search||!['/','index.html','backup-config.js','icon-192.png','icon-512.png','manifest.webmanifest'].some(p=>u.pathname.endsWith(p)))return;e.respondWith(fetch(e.request).then(r=>{if(r.ok){const copy=r.clone();caches.open(CACHE).then(c=>c.put(e.request,copy))}return r}).catch(()=>caches.match(e.request))) });
