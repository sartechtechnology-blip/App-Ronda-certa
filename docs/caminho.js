// Caminho pelas ruas, calculado no próprio celular. As ruas do setor (OpenStreetMap) são baixadas
// uma vez e guardadas; depois disso funciona sem internet. Respeita rua de mão única.
const Caminho=(()=>{
 const G=Math.PI/180,LAT=111195;
 const metros=(a,b)=>Math.hypot((b[0]-a[0])*LAT,(b[1]-a[1])*LAT*Math.cos(a[0]*G));
 // vias: [[mão, [lat,lng], [lat,lng], ...]]. mão: 0 = duas mãos, 1 = na ordem dos pontos, -1 = ao contrário.
 function montar(vias){
  const id=new Map(),nos=[],viz=[],arestas=[];
  const no=p=>{const k=p[0].toFixed(6)+','+p[1].toFixed(6);let i=id.get(k);if(i==null){i=nos.length;id.set(k,i);nos.push(p);viz.push([])}return i};
  for(const [mao,...ps] of vias)for(let i=1;i<ps.length;i++){const a=no(ps[i-1]),b=no(ps[i]),d=metros(ps[i-1],ps[i]);if(a===b)continue;
   if(mao>=0)viz[a].push([b,d]);if(mao<=0)viz[b].push([a,d]);arestas.push([a,b,d,mao])}
  return{nos,viz,arestas};
 }
 // Ponto da rua mais perto de p.
 function encostar(g,p){
  let m=null;const cx=LAT*Math.cos(p.lat*G);
  g.arestas.forEach((e,i)=>{const A=g.nos[e[0]],B=g.nos[e[1]],ax=(A[1]-p.lng)*cx,ay=(A[0]-p.lat)*LAT,bx=(B[1]-p.lng)*cx-ax,by=(B[0]-p.lat)*LAT-ay;
   const t=Math.max(0,Math.min(1,-(ax*bx+ay*by)/(bx*bx+by*by||1))),d=Math.hypot(ax+t*bx,ay+t*by);
   if(!m||d<m.d)m={i,t,d,p:[A[0]+(B[0]-A[0])*t,A[1]+(B[1]-A[1])*t]}});
  return m;
 }
 // Distâncias da posição até todos os pontos (Dijkstra com fila de prioridade).
 function espalhar(g,o){
  const n=g.nos.length,dist=new Float64Array(n).fill(Infinity),ant=new Int32Array(n).fill(-1),h=[];
  const por=(d,i)=>{let k=h.push([d,i])-1;while(k){const p=k-1>>1;if(h[p][0]<=h[k][0])break;[h[p],h[k]]=[h[k],h[p]];k=p}};
  const tirar=()=>{const r=h[0],u=h.pop();if(h.length){h[0]=u;let k=0;for(;;){let c=2*k+1;if(c>=h.length)break;if(c+1<h.length&&h[c+1][0]<h[c][0])c++;if(h[k][0]<=h[c][0])break;[h[k],h[c]]=[h[c],h[k]];k=c}}return r};
  const[a,b,d,mao]=g.arestas[o.i];
  if(mao>=0){dist[b]=(1-o.t)*d;por(dist[b],b)}if(mao<=0){const x=o.t*d;if(x<dist[a]){dist[a]=x;por(x,a)}}
  while(h.length){const[x,i]=tirar();if(x>dist[i])continue;for(const[j,w]of g.viz[i])if(x+w<dist[j]){dist[j]=x+w;ant[j]=i;por(x+w,j)}}
  return{dist,ant,o};
 }
 // Chegada em um ponto da rua: a distância e o último cruzamento antes dele.
 function chegada(g,s,q){
  const[a,b,d,mao]=g.arestas[q.i];let m={d:Infinity,no:-1};
  if(mao>=0&&s.dist[a]+q.t*d<m.d)m={d:s.dist[a]+q.t*d,no:a};
  if(mao<=0&&s.dist[b]+(1-q.t)*d<m.d)m={d:s.dist[b]+(1-q.t)*d,no:b};
  if(s.o.i===q.i&&(mao===0||(q.t-s.o.t)*mao>=0)){const x=Math.abs(q.t-s.o.t)*d;if(x<=m.d)m={d:x,no:-1}}
  return m;
 }
 function linha(g,s,q,c){const l=[q.p];for(let i=c.no;i>=0;i=s.ant[i])l.push(g.nos[i]);l.push(s.o.p);return l.reverse()}

 // ── baixar e guardar as ruas ──
 const SITE='https://overpass.private.coffee/api/interpreter',CX='ronda-ruas',TIPOS='motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|track|road';
 function caixa(cs){
  const m=l=>l.sort((a,b)=>a-b)[l.length>>1],la=m(cs.map(c=>c.lat)),ln=m(cs.map(c=>c.lng));
  // Casa marcada muito longe por engano não faz o celular baixar a cidade inteira.
  const ok=cs.filter(c=>Math.abs(c.lat-la)<.05&&Math.abs(c.lng-ln)<.05),f=(x,s)=>+(s*Math.ceil(s*x*200)/200).toFixed(3);
  return[f(Math.min(...ok.map(c=>c.lat))-.004,-1),f(Math.min(...ok.map(c=>c.lng))-.004,-1),f(Math.max(...ok.map(c=>c.lat))+.004,1),f(Math.max(...ok.map(c=>c.lng))+.004,1)];
 }
 const ler=r=>(r.elements||[]).filter(w=>w.geometry?.length>1).map(w=>{const t=w.tags||{},u=t['oneway:motorcycle']||t.oneway;
  return[u==='-1'?-1:/^(yes|true|1)$/.test(u||'')||(!u&&/^(roundabout|circular)$/.test(t.junction||''))||(!u&&/^motorway/.test(t.highway||''))?1:0,...w.geometry.map(p=>[+p.lat.toFixed(6),+p.lon.toFixed(6)])]});
 async function ruas(cs){
  const b=caixa(cs),url='https://ruas.local/'+b.join('_'),c=await caches.open(CX),tem=await c.match(url),velho=tem&&await tem.json();
  if(velho&&(Date.now()-velho.em<60*864e5||!navigator.onLine))return velho.vias;
  try{
   const k=new AbortController(),t=setTimeout(()=>k.abort(),40000);
   const r=await fetch(SITE,{method:'POST',signal:k.signal,body:new URLSearchParams({data:`[out:json][timeout:30];way[highway~"^(${TIPOS})(_link)?$"][access!=no](${b.join(',')});out tags geom qt;`})}).finally(()=>clearTimeout(t));
   if(!r.ok)throw Error(r.status);const vias=ler(await r.json());if(!vias.length)throw Error('vazio');
   for(const x of(await c.keys()).slice(0,-12))await c.delete(x);
   await c.put(url,new Response(JSON.stringify({em:Date.now(),vias})));return vias;
  }catch(e){if(velho)return velho.vias;throw e}
 }
 return{montar,encostar,espalhar,chegada,linha,ruas,ler,caixa,metros};
})();
if(typeof module!=='undefined')module.exports=Caminho;
