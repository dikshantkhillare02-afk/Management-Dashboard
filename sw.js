// Cache only this dashboard's static assets. Customer storage is untouched.
const CACHE='dashboard-mobile-20261217-v32-attendance-mode-filter';
const ASSETS=['./','./index.html','./backup-config.js','./attendance.js','./icon-192.png','./icon-512.png','./manifest.webmanifest'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE&&k.indexOf('dashboard-mobile-')===0).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('message',event=>{if(event.data==='SKIP_WAITING'||event.data?.type==='SKIP_WAITING')self.skipWaiting()});
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url),base=new URL(self.registration.scope);
 if(event.request.method!=='GET'||url.origin!==base.origin||url.search||!ASSETS.some(asset=>new URL(asset,base).pathname===url.pathname))return;
 event.respondWith(fetch(new Request(event.request,{cache:'no-cache'})).then(response=>{
  if(response.ok){const copy=response.clone();event.waitUntil(caches.open(CACHE).then(cache=>cache.put(event.request,copy)))}return response;
 }).catch(()=>caches.match(event.request,{cacheName:CACHE})));
});
