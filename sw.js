// Cache only this dashboard's static assets. Customer storage is untouched.
const CACHE='dashboard-mobile-20261227-invoice-v15-removal-name';
const ASSETS=['./absence-owner.js','./absence-member.js','./','./index.html','./dashboard.html','./entry.js','./style.css','./member.html','./member.js','./member.css','./bill-pdf.js','./member.webmanifest','./member-v7-512.png','./backup-config.js','./drive-sync.js','./attendance.js','./portal-config.js','./owner-portal.js','./management-v7-192.png','./management-v7-512.png','./manifest.webmanifest'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE&&k.indexOf('dashboard-mobile-')===0).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('message',event=>{if(event.data==='SKIP_WAITING'||event.data?.type==='SKIP_WAITING')self.skipWaiting()});
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url),base=new URL(self.registration.scope);
 if(event.request.method!=='GET'||url.origin!==base.origin||url.search||!ASSETS.some(asset=>new URL(asset,base).pathname===url.pathname))return;
 event.respondWith(fetch(new Request(event.request,{cache:'no-cache'})).then(response=>{
  if(response.ok){const copy=response.clone();event.waitUntil(caches.open(CACHE).then(cache=>cache.put(event.request,copy)))}return response;
 }).catch(async()=>{
  const saved=await caches.match(event.request,{cacheName:CACHE});
  if(saved)return saved;
  if(event.request.mode==='navigate'){
   const page=await caches.match(new URL('index.html',base).href,{cacheName:CACHE});
   if(page)return page;
  }
  return new Response('Dashboard asset unavailable offline. Reconnect and reload.',{status:503,headers:{'Content-Type':'text/plain'}});
 }));
});
