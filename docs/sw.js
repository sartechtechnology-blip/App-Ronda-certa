// Guarda o app no celular para abrir sem internet. Sempre tenta a versão nova primeiro.
const C='ronda-v2',A=['./','index.html','estilo.css','config.js','app.js','demo.js','manifest.webmanifest','icone.svg','lib/leaflet.js','lib/leaflet.css','lib/supabase.js','lib/barlow-latin-400-normal.woff2','lib/barlow-latin-600-normal.woff2','lib/barlow-latin-700-normal.woff2'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(A)).then(()=>skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>clients.claim())));
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==location.origin)return;
 e.respondWith(fetch(r).then(x=>{if(x.ok){const y=x.clone();caches.open(C).then(c=>c.put(r,y))}return x}).catch(()=>caches.match(r,{ignoreSearch:true}).then(x=>x||(r.mode==='navigate'?caches.match('index.html'):Response.error()))))});
