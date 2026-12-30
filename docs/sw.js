// Guarda o app no celular para abrir sem internet. As telas buscam a versão nova; mapa, letras e
// bibliotecas (a parte pesada) ficam no celular e só baixam uma vez por versão.
const C='ronda-v10',A=['./','index.html','estilo.css','config.js','app.js','caminho.js','arquivo.js','demo.js','manifest.webmanifest','icone.svg','lib/leaflet.js','lib/leaflet.css','lib/supabase.js','lib/barlow-latin-400-normal.woff2','lib/barlow-latin-600-normal.woff2','lib/barlow-latin-700-normal.woff2'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(A)).then(()=>skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C&&x!=='ronda-ruas').map(x=>caches.delete(x)))).then(()=>clients.claim())));
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==location.origin)return;
 if(/\/lib\//.test(r.url))return e.respondWith(caches.match(r).then(x=>x||fetch(r)));
 e.respondWith(fetch(r).then(x=>{if(x.ok){const y=x.clone();caches.open(C).then(c=>c.put(r,y))}return x}).catch(()=>caches.match(r,{ignoreSearch:true}).then(x=>x||(r.mode==='navigate'?caches.match('index.html'):Response.error()))))});
// SOS com o app fechado.
self.addEventListener('push',e=>{let d={};try{d=e.data.json()}catch{}e.waitUntil(self.registration.showNotification(d.titulo||'SOS da equipe',{body:d.corpo||'Um motorista pediu ajuda',tag:(d.tipo||'sos')+'-'+(d.id||''),renotify:true,requireInteraction:true,vibrate:[500,200,500,200,500]}))});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>l[0]?l[0].focus():clients.openWindow(self.registration.scope)))});
