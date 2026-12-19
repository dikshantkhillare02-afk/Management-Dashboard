// Cache only the versioned static app shell. Customer records and license requests are never cached here.
const CACHE='dashboard-mobile-20261219-v42-attendance-performance';
const RELEASE='2026-12-19-attendance-performance-34';
const ASSETS=['./','./index.html','./backup-config.js','./attendance.js','./icon-192.png','./icon-512.png','./manifest.webmanifest'];
self.addEventListener('install',event=>event.waitUntil(
 (async()=>{
  const cache=await caches.open(CACHE),base=self.registration.scope;
  try{
   await cache.addAll(ASSETS.map(path=>new Request(new URL(path,base),{cache:'reload'})));
   const html=await cache.match(new URL('index.html',base).href),att=await cache.match(new URL('attendance.js',base).href);
   if(!html||!att||!(await html.text()).includes('const APP_VERSION="'+RELEASE+'";')||!(await att.text()).includes('Build: '+RELEASE))throw Error('Release files are not yet deployed together.');
   await self.skipWaiting();
  }catch(e){await caches.delete(CACHE);throw e}
 })()
));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE&&k.indexOf('dashboard-mobile-')===0).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('message',event=>{if(event.data==='SKIP_WAITING'||event.data?.type==='SKIP_WAITING')self.skipWaiting()});
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url),base=new URL(self.registration.scope);
 if(event.request.method!=='GET'||url.origin!==base.origin||url.search||!ASSETS.some(asset=>new URL(asset,base).pathname===url.pathname))return;
 // Serve a consistent precached release immediately, not network-first. The version check
 // and service-worker update continue independently. Cache-busted checks bypass this handler.
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  const cached=await cache.match(event.request.mode==='navigate'?new URL('index.html',base).href:event.request);
  if(cached)return cached;
  try{return await fetch(event.request)}catch(e){return new Response('Dashboard asset unavailable offline. Reconnect and reload.',{status:503,headers:{'Content-Type':'text/plain'}})}
 })());
});
