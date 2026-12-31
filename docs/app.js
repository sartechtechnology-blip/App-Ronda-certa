{
const $=s=>document.querySelector(s),tela=$('#tela'),nav=$('#nav'),folha=$('#folha');
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uuid=()=>crypto.randomUUID?crypto.randomUUID():'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(+c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>+c/4).toString(16));
const hora=d=>new Date(d).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
const dia=d=>{const x=new Date(d),h=new Date(),o=new Date();o.setDate(o.getDate()-1);return x.toDateString()===h.toDateString()?'Hoje':x.toDateString()===o.toDateString()?'Ontem':x.toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})};
const min=d=>Math.max(0,Math.floor((Date.now()-new Date(d))/6e4)),dura=m=>m<60?`${m} min`:`${Math.floor(m/60)}h ${m%60}min`;
const dist=(a,b)=>{const r=Math.PI/180,x=Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lng-a.lng)*r/2)**2;return 12742000*Math.asin(Math.sqrt(x))};
const guarda={ler(k,p=null){try{return JSON.parse(localStorage.getItem('ronda:'+k))??p}catch{return p}},por(k,v){try{v==null?localStorage.removeItem('ronda:'+k):localStorage.setItem('ronda:'+k,JSON.stringify(v));return true}catch{return false}}};
let relogio;const avisar=t=>{$('#aviso').textContent=t;clearTimeout(relogio);relogio=setTimeout(()=>$('#aviso').textContent='',5000)};
const demo=!(window.CONFIG?.url&&window.CONFIG?.chave);
let sb,usuario=null,mapa=null,aba='vivo',ciclo=null;

// ───────── servidor ─────────
class SemRede extends Error{}
const falaErro=m=>/permission|JWT/i.test(m)?'Sua sessão terminou. Entre de novo.':/violates|constraint/i.test(m)?'Confira os dados preenchidos.':m;
async function rpc(nome,args={}){
 if(demo)return Demo.rpc(nome,args);
 let r;try{r=await sb.rpc(nome,args)}catch{throw new SemRede('Sem internet')}
 if(r.error){if(!r.status||r.status>=500||/fetch|network/i.test(r.error.message))throw new SemRede('Sem conexão com o servidor. Tente de novo.');throw Error(falaErro(r.error.message))}
 return r.data;
}
// Funções do servidor (Mercado Pago).
async function servidor(nome,corpo={}){
 if(demo)return Demo.servidor(nome,corpo);
 const r=await sb.functions.invoke(nome,{body:corpo});if(!r.error)return r.data;
 let m;try{m=(await r.error.context.json()).erro}catch{}
 throw m?Error(m):r.error.context?.status===404?Error('O pagamento automático ainda não foi ligado no servidor.'):new SemRede('Sem conexão com o servidor. Tente de novo.');
}
const tentar=async(fn,bt)=>{if(bt)bt.disabled=true;try{return await fn()}catch(e){avisar(/schema cache/i.test(e.message)?'O app está sendo atualizado. Falta rodar o SQL novo no Supabase.':e.message||'Algo deu errado')}finally{if(bt)bt.disabled=false}};

// ───────── dinheiro e Pix ─────────
const reais=c=>(c/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}),emCampo=c=>c==null?'':(c/100).toFixed(2).replace('.',',');
// "60", "60,00", "1.234,56" viram centavos. Vazio vira null.
function centavos(t){t=String(t).replace(/[R$\s]/g,'');if(!t)return null;if(t.includes(','))t=t.replace(/\./g,'').replace(',','.');else if(/^\d{1,3}(\.\d{3})+$/.test(t))t=t.replace(/\./g,'');
 if(!/^\d+(\.\d{1,2})?$/.test(t))throw Error('Confira o valor. Exemplo: 60,00');return Math.round(parseFloat(t)*100)}
const dataBr=d=>d.slice(8,10)+'/'+d.slice(5,7),mesBr=d=>{const m=['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'][+d.slice(5,7)-1];return+d.slice(0,4)===new Date().getFullYear()?m:`${m} de ${d.slice(0,4)}`};
const semAcento=t=>String(t).normalize('NFD').replace(/[^\x20-\x7e]/g,'').trim();
// Código "Pix copia e cola" no padrão do Banco Central (BR Code), com o valor já preenchido.
function codigoPix(p,valor){
 const c=(i,v)=>i+String(v.length).padStart(2,'0')+v;
 const t=c('00','01')+c('26',c('00','br.gov.bcb.pix')+c('01',p.chave))+c('52','0000')+c('53','986')+(valor?c('54',(valor/100).toFixed(2)):'')+c('58','BR')+c('59',semAcento(p.nome).slice(0,25))+c('60',semAcento(p.cidade).slice(0,15))+c('62',c('05','***'))+'6304';
 let r=0xFFFF;for(const x of t){r^=x.charCodeAt(0)<<8;for(let i=0;i<8;i++)r=r&0x8000?(r<<1^0x1021)&0xFFFF:r<<1&0xFFFF}
 return t+r.toString(16).toUpperCase().padStart(4,'0');
}
function chavePix(tipo,t){t=t.trim();const n=t.replace(/\D/g,'');
 const v={cpf:n,cnpj:t.replace(/[^0-9a-z]/gi,'').toUpperCase(),telefone:'+55'+(n.length>11&&n.startsWith('55')?n.slice(2):n),email:t.toLowerCase(),aleatoria:t.toLowerCase()}[tipo];
 const ok={cpf:/^\d{11}$/,cnpj:/^[0-9A-Z]{12}\d{2}$/,telefone:/^\+55\d{10,11}$/,email:/^[^@\s]+@[^@\s]+\.[^@\s]+$/,aleatoria:/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/}[tipo];
 if(!ok.test(v))throw Error('Confira a chave Pix: ela não combina com o tipo escolhido');return v}
// CPF ou CNPJ (inclusive o CNPJ novo, com letras): confere os dígitos e devolve só os caracteres.
function documento(t){const d=String(t).replace(/[^0-9a-z]/gi,'').toUpperCase(),v=x=>x.charCodeAt(0)-48;
 const somas=(n,peso)=>[...d.slice(0,n)].reduce((s,x,i)=>s+v(x)*peso(n,i),0);
 if(/^\d{11}$/.test(d)&&!/^(\d)\1+$/.test(d)){if([9,10].every(n=>somas(n,(n,i)=>n+1-i)*10%11%10===v(d[n])))return d;throw Error('CPF inválido. Confira os números.')}
 if(/^[0-9A-Z]{12}\d{2}$/.test(d)&&!/^(\d)\1+$/.test(d)){if([12,13].every(n=>{const r=somas(n,(n,i)=>2+(n-1-i)%8)%11;return(r<2?0:11-r)===v(d[n])}))return d;throw Error('CNPJ inválido. Confira os números.')}
 throw Error('Informe um CPF ou CNPJ válido')}
const verDoc=d=>!d?'':d.length===11?d.replace(/(.{3})(.{3})(.{3})(.{2})/,'$1.$2.$3-$4'):d.replace(/(.{2})(.{3})(.{3})(.{4})(.{2})/,'$1.$2.$3/$4-$5');
const campoDoc=(v='',nota='')=>`<label>CPF ou CNPJ<input name="doc" value="${esc(verDoc(v))}" maxlength="18" autocomplete="off" required></label>${nota?`<p class="suave"><small>${nota}</small></p>`:''}`;
// Situação da mensalidade: [texto, cor]
const sitCob=(k,hoje)=>k.status==='paga'?['Paga','ok']:k.status==='dispensada'?['Dispensada','']:k.status==='informada'?['Em conferência','av']:k.vence<hoje?['Atrasada','mal']:k.vence===hoje?['Vence hoje','av']:['A vencer','av'];
// Recursos que dependem de um SQL mais novo: sem ele, o resto do app continua funcionando.
const opcional=(n,a)=>rpc(n,a).catch(e=>{if(/schema cache|does not exist|não existe/i.test(e.message))return null;throw e});
const faltaSql='<section class="cartao"><h2>Falta um passo no Supabase</h2><p>Rode o arquivo <b>003_mensalidades.sql</b> no SQL Editor para liberar as mensalidades.</p></section>';
const itensMenu=(l,atual,acao)=>nav.innerHTML=l.map(x=>`<button data-a="${acao}" data-v="${x[0]}" class="${atual===x[0]?'on':''}" ${atual===x[0]?'aria-current="page"':''}><span>${x[1]}${x[3]||''}${x[2]?` <i class="n" aria-label="${x[2]} para ver">${x[2]}</i>`:''}</span></button>`).join('');

// ───────── mapa ─────────
function abrirMapa(el,centro){
 mapa?.remove();mapa=L.map(el,{zoomAnimation:false,fadeAnimation:false,inertia:false}).setView(centro||[-23.55,-46.63],16);
 if(demo)Demo.ruas.forEach(r=>L.polyline(r,{color:document.body.classList.contains('noite')?'#3b4f59':'#fff',weight:12}).addTo(mapa));
 else L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,keepBuffer:1,updateWhenIdle:true,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(mapa);
 return mapa;
}
const ponto=(p,cor,r=8)=>L.circleMarker([p.lat,p.lng],{radius:r,color:'#fff',weight:2,fillColor:cor,fillOpacity:1});
function enquadrar(ps){if(ps.length)mapa.fitBounds(ps.map(p=>[p.lat,p.lng]),{padding:[36,36],maxZoom:17})}
const recado=t=>{const e=$('#msgMapa');if(e)e.textContent=t};
function escolherPonto(el,ini){
 const m=abrirMapa(el,ini?[ini.lat,ini.lng]:demo?[Demo.centro[0]+.0025,Demo.centro[1]+.0036]:[-14.2,-51.9]);if(!ini&&!demo)m.setZoom(4);
 let p=ini,mk,fonte=ini?'salvo':'';
 const por=(q,f)=>{p={lat:q.lat,lng:q.lng};fonte=f;if(mk)return mk.setLatLng(q);
  mk=L.marker(q,{draggable:true,autoPan:true,keyboard:false,icon:L.divIcon({className:'',iconSize:[40,50],iconAnchor:[20,48],html:'<svg width="40" height="50" viewBox="0 0 40 50"><path d="M20 48C8 32 3 26 3 18a17 17 0 0 1 34 0c0 8-5 14-17 30z" fill="#c8322b" stroke="#fff" stroke-width="3"/><circle cx="20" cy="18" r="6" fill="#fff"/></svg>'})}).addTo(m);
  mk.on('dragend',()=>{por(mk.getLatLng(),'toque');recado('Ponto ajustado.')})};if(ini)por(ini,'salvo');
 m.on('click',e=>{por(e.latlng,'toque');recado('Ponto ajustado.')});setTimeout(()=>{if(mapa===m)m.invalidateSize()},50);
 return{get:()=>p,fonte:()=>fonte,
  // Pede a localização. Se não der, manda a pessoa para o CEP.
  aqui(){const semGps=()=>{recado('Sem a sua localização. Digite o CEP para achar a rua, ou toque no mapa.');if(!p)$('[name=cep]')?.focus({preventScroll:true})};
   if(!navigator.geolocation)return semGps();recado('Procurando sua localização…');
   navigator.geolocation.getCurrentPosition(x=>{if(!el||!$('#'+el)||fonte==='toque')return;const q={lat:x.coords.latitude,lng:x.coords.longitude};m.setView(q,18);
    if(x.coords.accuracy>60)return recado('Achei só a região. Toque no mapa em frente ao portão.');
    por(q,'gps');recado('Marquei onde você está agora. Arraste o alfinete até o seu portão. Se não estiver em casa, digite o CEP.')},semGps,{enableHighAccuracy:true,timeout:12000,maximumAge:0})},
  // CEP e número chegam perto da casa; o ajuste fino é da pessoa.
  perto(q){if(p&&fonte!=='cep'&&(fonte==='toque'||fonte==='salvo'||dist(p,q)<=300))return recado('Endereço preenchido. Confira se o alfinete está no seu portão.');
   if(q.nivel==='cidade'){if(mk){mk.remove();mk=null}p=null;fonte='';m.setView(q,14);return recado('Só achei a cidade no mapa. Aproxime até a sua rua e toque em frente ao portão.')}
   por(q,'cep');m.setView(q,q.nivel==='rua'?18:16);recado(q.nivel==='rua'?'Coloquei o alfinete perto da casa. Arraste até o portão.':'Não achei a rua, só o bairro. Arraste o alfinete até o seu portão.')}};
}
// CEP: o ViaCEP dá o endereço. A posição vem da primeira fonte que responder:
// 1) AwesomeAPI (ponto do próprio CEP)  2) OpenStreetMap/Nominatim (rua)  3) Photon (rua)
// 4) Nominatim (bairro)  5) BrasilAPI (só o centro da cidade).
// São serviços gratuitos com limite. O Nominatim aceita 1 busca por segundo somando todos os usuários:
// https://operations.osmfoundation.org/policies/nominatim/  Troque por um serviço pago antes de crescer.
const pegar=async u=>{const c=new AbortController(),t=setTimeout(()=>c.abort(),6000);try{const r=await fetch(u,{signal:c.signal});return r.ok?await r.json():null}catch{return null}finally{clearTimeout(t)}};
const igual=(a,b)=>{const n=x=>String(x||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();return n(a)===n(b)};
const noBrasil=q=>q&&q.lat>-34&&q.lat<6&&q.lng>-74.5&&q.lng<-28?q:null;
let ultimaOsm=0;
async function osm(o){const falta=ultimaOsm+1200-Date.now();if(falta>0)await new Promise(r=>setTimeout(r,falta));ultimaOsm=Date.now();
 const x=(await pegar('https://nominatim.openstreetmap.org/search?'+new URLSearchParams({format:'jsonv2',limit:1,countrycodes:'br',...o})))?.[0];return x?noBrasil({lat:+x.lat,lng:+x.lon}):null}
async function buscarCep(cep){
 if(demo)return{rua:'Rua das Acácias',bairro:'Jardim Norte',cidade:'Cidade Exemplo',uf:'SP',nivel:'rua',lat:Demo.centro[0]+.004,lng:Demo.centro[1]+.003};
 const salvo=guarda.ler('cep2:'+cep);if(salvo)return salvo;
 const v=await pegar(`https://viacep.com.br/ws/${cep}/json/`);if(v?.erro)throw Error('CEP não encontrado. Confira os números.');
 const w=await pegar(`https://cep.awesomeapi.com.br/json/${cep}`),b=v?null:await pegar(`https://brasilapi.com.br/api/cep/v2/${cep}`);
 const e=v?{rua:v.logradouro||'',bairro:v.bairro||'',cidade:v.localidade,uf:v.uf}:w?.city?{rua:w.address||'',bairro:w.district||'',cidade:w.city,uf:w.state}:b?.city?{rua:b.street||'',bairro:b.neighborhood||'',cidade:b.city,uf:b.state}:null;
 if(!e)throw Error('Não consegui buscar o CEP agora. Digite o endereço e toque no mapa.');
 const por=(q,nivel)=>{if(q&&!e.lat)Object.assign(e,q,{nivel})};
 if(w?.lat)por(noBrasil({lat:+w.lat,lng:+w.lng}),e.rua?'rua':'cidade');
 if(!e.lat&&e.rua){por(await osm({street:e.rua,city:e.cidade,state:e.uf}),'rua');
  if(!e.lat){const f=(await pegar('https://photon.komoot.io/api/?'+new URLSearchParams({limit:5,q:`${e.rua}, ${e.cidade}, ${e.uf}, Brasil`})))?.features?.find(f=>f.properties.countrycode==='BR'&&f.properties.osm_key==='highway'&&igual(f.properties.city,e.cidade));if(f)por(noBrasil({lat:f.geometry.coordinates[1],lng:f.geometry.coordinates[0]}),'rua')}
  if(!e.lat&&e.bairro)por(await osm({q:`${e.bairro}, ${e.cidade}, ${e.uf}, Brasil`}),'bairro')}
 if(!e.lat){const x=(b||await pegar(`https://brasilapi.com.br/api/cep/v2/${cep}`))?.location?.coordinates;if(x?.latitude)por(noBrasil({lat:+x.latitude,lng:+x.longitude}),'cidade')}
 if(e.nivel==='rua')guarda.por('cep2:'+cep,e);return e;
}
const campoMapa=(end='',novo=false)=>`<div class="dupla"><label>CEP<input name="cep" inputmode="numeric" maxlength="9" autocomplete="postal-code" placeholder="00000-000"></label><label>Número<input name="num" maxlength="10" ${novo?'required':''}></label></div>
 <label>Endereço<input name="end" value="${esc(end)}" minlength="3" maxlength="160" required></label>
 <div><b>Onde fica a casa</b><p class="suave" id="msgMapa" role="status">Digite o CEP ou toque no mapa em frente ao portão.</p></div><div class="mapa" id="mapaPonto"></div><button type="button" data-a="aqui">Usar minha localização</button>`;
function ligarCep(f){
 let achado=null,vez=0;const cep=()=>f.cep.value.replace(/\D/g,'').slice(0,8),num=()=>f.num.value.trim();
 const montar=()=>{if(achado?.rua)f.end.value=`${achado.rua}${num()?', '+num():''} - ${[achado.bairro,achado.cidade].filter(Boolean).join(', ')}`.slice(0,160)};
 const buscar=()=>{const n=++vez,c=cep();if(c.length<8)return;recado('Buscando o endereço…');
  buscarCep(c).then(e=>{if(n!==vez||!f.isConnected)return;achado=e;montar();
   if(e.lat)seletor.perto(e);else recado('Não achei a rua no mapa. Aproxime o mapa e toque em frente ao portão.');
   if(!e.rua){f.end.focus({preventScroll:true});recado('Este CEP vale para a cidade toda. Digite a rua e toque no mapa em frente ao portão.')}},e=>{if(n===vez)recado(e.message)})};
 f.cep.oninput=()=>{const c=cep();f.cep.value=c.length>5?c.slice(0,5)+'-'+c.slice(5):c;buscar()};
 f.num.oninput=montar;f.end.oninput=()=>achado=null;
}
const enderecoDe=f=>{const n=f.num.value.trim(),e=f.end.value.trim();return n&&!e.split(/[^\w/]+/).includes(n)?`${e}, ${n}`.slice(0,160):e};
let seletor;

// ───────── entrada e cadastro ─────────
const convite=()=>guarda.ler('convite');
async function telaLogin(novo=!!convite()){
 limpar();const c=convite();let info=null;if(c)try{info=await rpc('convite_info',{p_codigo:c})}catch{}
 tela.innerHTML=`<h1>Ronda Certa</h1><p class="suave">${info?`Convite de <b>${esc(info.empresa)}</b>. ${novo?'Crie sua conta para continuar.':'Entre na sua conta para continuar.'}`:novo?'Crie sua conta para cadastrar sua empresa de ronda.':'Entre na sua conta.'}</p>
 <form class="cartao" id="login"><label>E-mail<input name="email" type="email" autocomplete="email" required></label><label>Senha<input name="senha" type="password" minlength="8" autocomplete="${novo?'new-password':'current-password'}" required></label>
 <button class="ouro grande">${novo?'Criar conta':'Entrar'}</button></form><button data-a="trocaLogin" data-v="${novo?'':'1'}">${novo?'Já tenho conta':'Criar conta'}</button>${novo?'':'<button data-a="esqueci">Esqueci a senha</button>'}`;
 $('#login').onsubmit=e=>{e.preventDefault();const f=e.target;tentar(async()=>{
  const d={email:f.email.value.trim(),password:f.senha.value};
  const r=novo?await sb.auth.signUp({...d,options:{emailRedirectTo:location.origin+location.pathname}}):await sb.auth.signInWithPassword(d);
  if(r.error)throw Error(/invalid login/i.test(r.error.message)?'E-mail ou senha incorretos':/not confirmed/i.test(r.error.message)?'Confirme seu e-mail antes de entrar':/already/i.test(r.error.message)?'Este e-mail já tem conta':/fetch/i.test(r.error.message)?'Sem internet':r.error.message);
  if(!r.data.session){tela.innerHTML='<h1>Confirme seu e-mail</h1><p>Se o e-mail estiver certo, você vai receber uma mensagem. Abra o link dela neste aparelho e depois entre no app.</p><button data-a="trocaLogin">Voltar</button>';return}
  usuario=r.data.session.user;await iniciar();
 },f.querySelector('.ouro'))};
}
function pontoDaCasa(f){const p=seletor.get();if(!p)throw Error('Toque no mapa em frente ao portão da sua casa');if(seletor.fonte()==='cep'&&!f.dataset.certo){f.dataset.certo=1;f.querySelector('.ouro').textContent='O ponto está certo, enviar';throw Error('O alfinete está no seu portão? Se não, arraste antes de enviar.')}return p}
async function telaCadastro(){
 limpar();const c=convite(),info=c?await rpc('convite_info',{p_codigo:c}):null,sair='<button data-a="sair">Sair</button>';
 if(c&&!info){guarda.por('convite',null);tela.innerHTML='<h1>Convite inválido</h1><p>Peça um link novo para a empresa de ronda.</p>'+sair;return}
 const NOTA='Só a empresa de ronda vê esse número, para identificar seu cadastro.';
 const pessoais='<label>Seu nome<input name="nome" minlength="2" maxlength="80" autocomplete="name" required></label><label>Telefone<input name="tel" type="tel" maxlength="30" autocomplete="tel" required></label>';
 const t=info?.tipo;
 tela.innerHTML=!info?`<h1>Sua empresa de ronda</h1><p class="suave">Morador ou motorista? Abra o link de convite que a empresa mandou.</p><form class="cartao" id="cad"><label>Nome da empresa<input name="nome" minlength="2" maxlength="80" required></label>${campoDoc('','Use o CNPJ da empresa. Se ainda não tiver, use seu CPF.')}<button class="ouro grande">Criar empresa</button></form>${sair}`
 :t==='casa'?`<h1>${esc(info.empresa)}</h1><p>Sua casa já está cadastrada. Confirme para ver as rondas.</p><form class="cartao" id="cad">${campoDoc('',NOTA)}<button class="ouro grande">Confirmar</button></form>${sair}`
 :`<h1>${esc(info.empresa)}</h1><p class="suave">${t==='motorista'?'Cadastro de motorista':'Cadastro de morador'}. A empresa vai aprovar seus dados.</p><form class="cartao" id="cad">${pessoais}${campoDoc('',NOTA)}${t==='cliente'?`${campoMapa('',true)}`:''}<button class="ouro grande">Enviar cadastro</button></form>${sair}`;
 if(t==='cliente'){seletor=escolherPonto('mapaPonto');ligarCep($('#cad'));seletor.aqui()}
 $('#cad').onsubmit=e=>{e.preventDefault();const f=e.target;tentar(async()=>{
  const doc=documento(f.doc.value);
  if(!info)await rpc('criar_empresa',{p_nome:f.nome.value,p_documento:doc});
  else if(t==='casa')await rpc('entrar_casa',{p_codigo:c,p_documento:doc});
  else if(t==='motorista')await rpc('entrar_motorista',{p_codigo:c,p_nome:f.nome.value,p_telefone:f.tel.value,p_documento:doc});
  else{const p=pontoDaCasa(f);await rpc('entrar_cliente',{p_codigo:c,p_nome:f.nome.value,p_telefone:f.tel.value,p_endereco:enderecoDe(f),p_lat:p.lat,p_lng:p.lng,p_documento:doc})}
  guarda.por('convite',null);await iniciar();
 },f.querySelector('.ouro'))};
}

// ───────── morador ─────────
const avisoSuspensa='<section class="cartao vermelho"><h2>Empresa suspensa</h2><p>Não dá para iniciar rota nem aprovar cadastros. O SOS continua funcionando e nada foi apagado. Fale com o suporte do Ronda Certa para voltar.</p></section>';
let suspensa=false;
let abaM='inicio',conta=null,mpM=false;
// ── ocorrências na casa do morador ──
let ocs=[],sinalOc,sinalCasas,cicloMor=null;
function desligarMorador(){clearInterval(cicloMor);cicloMor=null;ocs=[];sinalOc=sinalCasas=undefined}
async function verOcorrencias(){
 let l;try{l=await opcional('minhas_ocorrencias')}catch{return false}if(!l)return false;const n=l.find(o=>!o.vista&&!ocs.some(x=>x.id===o.id));ocs=l;pintarOcs();
 if(n&&!campoCartao&&!folha.innerHTML){tocar();abrirOc(n)}return true;
}
async function sinalMorador(){if(document.hidden||!cicloMor)return;try{const x=await opcional('sinal');if(!x||!cicloMor)return;if(x.p!=='ativo')return void await partir();if((x.o||'')!==sinalOc&&await verOcorrencias())sinalOc=x.o||'';if(x.c!==sinalCasas){const antes=sinalCasas;if(antes!==undefined){if(folha.innerHTML||campoCartao)return;await telaMorador()}sinalCasas=x.c}}catch{}}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)sinalMorador()});
function ligarMorador(){if(demo||cicloMor)return;sinalOc=undefined;cicloMor=setInterval(sinalMorador,30000);sinalMorador();conferirPush()}
const GRAVE=['muro','suspeito'];
function pintarOcs(){const e=$('#ocs');if(!e)return;e.innerHTML=ocs.length?`<section class="cartao lista"><h2>Avisos da sua casa</h2>${ocs.map(o=>`<button class="item linha" data-a="verOc" data-id="${o.id}"><div><b>${esc(o.nome)}</b><small>${dia(o.em)}, ${hora(o.em)}${o.obs?'. '+esc(o.obs):''}${casasM.length>1?'<br>'+esc(o.endereco):''}</small></div>${o.vista?'':'<span class="et mal">Novo</span>'}</button>`).join('')}</section>`:''}
function abrirOc(o){abrir(`<h2>${esc(o.nome)}</h2><p>O motorista registrou ${dia(o.em).toLowerCase()}, às ${hora(o.em)}, em ${esc(o.endereco)}.</p>${o.obs?`<p><b>${esc(o.obs)}</b></p>`:''}${GRAVE.includes(o.tipo)?'<p>Se houver perigo, não saia de casa e ligue para a polícia.</p><a class="bt perigo grande" href="tel:190">Ligar 190</a>':''}<button class="ouro grande" data-a="ocVista" data-id="${o.id}">Entendi</button>`)}
// Casas do mesmo login. casaM é a que está na tela; em banco antigo a lista vem vazia e vale a única casa.
let casasM=[],casaM=null,conviteM=null;
const qualCasa=()=>casaM?{p_cliente:casaM}:undefined;
async function verConvite(){const c=convite();if(!c)return;guarda.por('convite',null);if(!casasM.length)return;const i=await rpc('convite_info',{p_codigo:c}).catch(()=>null);conviteM=i&&['casa','cliente'].includes(i.tipo)?{...i,c}:null}
const fichasCasas=()=>casasM.length<2?'':`<div class="fichas" role="group" aria-label="Suas casas">${casasM.map(c=>`<button data-a="casaM" data-id="${c.id}" class="${c.id===casaM?'on':''}">${esc(c.endereco.split(',').slice(0,2).join(','))}${c.status==='pendente'?' (aguardando)':c.vencidas?' (pagamento vencido)':''}</button>`).join('')}</div>`;
function telaOutraCasa(c=null,empresa=''){
 limpar();tela.innerHTML=`<h1>Outra casa</h1><p class="suave">${empresa?esc(empresa)+'. ':''}Usamos o seu nome, telefone e documento. A empresa vai aprovar.</p><form class="cartao" id="cad">${campoMapa('',true)}<button class="ouro grande">Enviar cadastro</button></form><button data-a="tentarDeNovo">Voltar</button>`;
 seletor=escolherPonto('mapaPonto');ligarCep($('#cad'));seletor.aqui();
 $('#cad').onsubmit=e=>{e.preventDefault();const f=e.target;tentar(async()=>{const p=pontoDaCasa(f);await rpc('nova_casa',{p_codigo:c,p_endereco:enderecoDe(f),p_lat:p.lat,p_lng:p.lng});conviteM=null;avisar('Enviado. A empresa vai aprovar.');await iniciar()},f.querySelector('.ouro'))};
}
let casaC=null,pedidoM=0;
async function buscarMorador(){
 const n=++pedidoM;
 casasM=await opcional('minhas_casas')||[];if(!casasM.some(c=>c.id===casaM))casaM=casasM[0]?.id||null;await verConvite();
 const espera=casasM.find(c=>c.id===casaM)?.status==='pendente';
 const[ct,mp]=await Promise.all([espera?null:opcional('minha_conta',qualCasa()),opcional('mp_situacao',qualCasa())]);if(n!==pedidoM)return false;conta=ct;mpM=!!mp?.conectado;
 if(abaM!=='pagar'){const id=casaM,c=await rpc('minha_casa',qualCasa());if(n!==pedidoM)return false;casaC={id,c}}return true;
}
const fotoMorador=()=>JSON.stringify([casasM,conta,mpM,conviteM,casaC]);
async function telaMorador(){if(await buscarMorador())await mostrarMorador()}
// Igual ao dono: abre na hora com o que já tem e só redesenha se mudou.
async function trocarMorador(){
 if(casaC?.id!==casaM)return telaMorador();const antes=fotoMorador(),p=mostrarMorador();
 buscarMorador().then(async ok=>{if(ok&&fotoMorador()!==antes){await p.catch(()=>{});if(usuario||demo)await mostrarMorador()}}).catch(e=>avisar(e instanceof SemRede?'Sem conexão. Mostrando os últimos dados.':e.message));await p;
}
async function mostrarMorador(){
 itensMenu([['inicio','Início'],['pagar','Pagamentos',conta?.cobrancas.filter(k=>k.status==='aberta'&&k.vence<conta.hoje).length]],abaM,'abaM');
 await(abaM==='pagar'?moradorPagar():moradorInicio());ligarMorador();
}
async function moradorInicio(){
 if(casaC?.id!==casaM)return telaMorador();const c=casaC.c,noite=c.rondas.filter(r=>Date.now()-new Date(r.em)<12*36e5),u=c.rondas[0],k=conta?.cobrancas.find(k=>k.status==='aberta');
 tela.innerHTML=`<div><h1>Olá, ${esc(c.nome.split(' ')[0])}</h1><p class="suave">${esc(c.endereco)}</p></div>${fichasCasas()}${conviteM?`<section class="cartao"><h2>${conviteM.tipo==='casa'?'Outra casa sua':'Convite'}</h2><p>${conviteM.tipo==='casa'?`${esc(conviteM.empresa)} mandou o link de mais uma casa para você.`:`Quer cadastrar outra casa em ${esc(conviteM.empresa)}?`}</p><button class="ouro" data-a="aceitarCasa">Adicionar casa</button></section>`:''}${c.status==='pendente'?`<section class="cartao"><h2>Aguardando aprovação</h2><p>${esc(c.empresa)} precisa aprovar esta casa. Ela abre aqui sozinha.</p></section>`:''}<div id="ocs"></div><div id="push"></div>
 <section class="cartao destaque"><span class="suave">Última ronda na sua casa</span><b>${u?hora(u.em):'Nenhuma'}</b><span>${u?`${dia(u.em)}. ${noite.length} ${noite.length===1?'ronda':'rondas'} nas últimas 12 horas`:'Ela aparece aqui quando o motorista passar.'}</span></section>
 ${k?`<section class="cartao linha"><div><h2>Mensalidade de ${mesBr(k.mes).toLowerCase()}</h2><p class="suave">${reais(k.valor)}, ${k.vence<conta.hoje?'venceu':'vence'} dia ${dataBr(k.vence)}</p></div><button class="ouro" data-a="abaM" data-v="pagar">Pagar</button></section>`:''}
 <section class="cartao lista"><h2>Rondas recentes</h2>${c.rondas.map(r=>`<div class="linha"><span>${dia(r.em)}, ${hora(r.em)}</span>${etiqueta(r.modo)}</div>`).join('')||'<p class="vazio">Nenhuma ronda ainda.</p>'}</section>
 <p class="suave"><small>GPS: o app marcou a passagem sozinho. Manual: o motorista confirmou no botão.</small></p>${demo?'':`${casasM.length?'<button data-a="outraCasa">Adicionar outra casa</button>':''}<button data-a="novaSenha">Trocar senha</button><button data-a="sair">Sair</button>`}`;
 if(demo)await verOcorrencias();else pintarOcs();pintarPush();
}
function moradorPagar(){
 if(!conta){tela.innerHTML=`<h1>Pagamentos</h1>${fichasCasas()}<p class="vazio">${casasM.find(c=>c.id===casaM)?.status==='pendente'?'Os pagamentos desta casa aparecem depois da aprovação.':'Os pagamentos ainda não foram liberados pela empresa.'}</p>`;return}
 const ab=conta.cobrancas.filter(k=>k.status==='aberta'||k.status==='informada'),fe=conta.cobrancas.filter(k=>k.status==='paga'||k.status==='dispensada').reverse(),px=conta.pix;
 tela.innerHTML=`<div><h1>Pagamentos</h1>${casasM.length>1?`<p><b>${esc(casasM.find(c=>c.id===casaM)?.endereco||'')}</b></p>`:''}<p class="suave">${conta.valor==null?'A empresa ainda não definiu o valor da mensalidade.':conta.valor===0?'Você está isento da mensalidade.':`Mensalidade de ${reais(conta.valor)}, todo dia ${conta.dia}`}</p></div>${fichasCasas()}
 ${ab.map(k=>{const e=sitCob(k,conta.hoje);return`<section class="cartao"><div class="linha"><div><h2>${mesBr(k.mes)}</h2><p class="suave">${k.vence<conta.hoje?'Venceu':'Vence'} dia ${dataBr(k.vence)}</p></div><span class="et ${e[1]}">${e[0]}</span></div><b class="valor">${reais(k.valor)}</b>
 ${k.status==='informada'?'<p>Você avisou que pagou. A empresa vai conferir e dar baixa.</p>':`${mpM?`<button class="ouro grande" data-a="pagarMp" data-id="${k.id}">Pagar com Pix</button><button class="forte grande" data-a="pagarCartao" data-id="${k.id}">Pagar com cartão de crédito</button>`:px?`<button class="ouro grande" data-a="copiarPix" data-id="${k.id}">Copiar código Pix</button>`:`<p>Combine o pagamento direto com ${esc(conta.empresa)}.</p>`}${mpM?'<p class="suave"><small>Pagamento pelo Mercado Pago, com baixa automática. Pagou em dinheiro? Peça para a empresa registrar.</small></p>':`<button data-a="jaPaguei" data-id="${k.id}">Já paguei</button>`}`}</section>`}).join('')||(conta.valor?'<section class="cartao"><h2>Tudo em dia</h2><p class="suave">Nenhuma mensalidade em aberto.</p></section>':'')}
 ${px&&!mpM&&ab.some(k=>k.status==='aberta')?`<p class="suave"><small>No app do banco, escolha Pix copia e cola. Confira se o recebedor é <b>${esc(px.nome)}</b> antes de pagar. Chave: ${esc(px.chave)}</small></p>`:''}
 ${fe.length?`<section class="cartao lista"><h2>Histórico</h2>${fe.map(k=>`<div class="linha"><div><b>${mesBr(k.mes)}</b><small>${reais(k.valor)}${k.paga_em?`, pago em ${new Date(k.paga_em).toLocaleDateString('pt-BR')}`:''}</small></div><span class="et ${sitCob(k,conta.hoje)[1]}">${sitCob(k,conta.hoje)[0]}</span></div>`).join('')}</section>`:''}`;
}
const etiqueta=m=>`<span class="et ${m==='gps'?'ok':'av'}">${m==='gps'?'GPS':'Manual'}</span>`;

// ───────── motorista ─────────
// Tudo que o motorista faz entra numa fila no celular e só sai dela quando o servidor confirma.
let R=null,rotaVelha=false,fila=[],pos=null,vigia=null,trava=null,enviando=false,simula=null,camadas=null;
const chave=()=>demo?null:'fila:'+usuario.id,salvarFila=()=>{if(demo)return;if(!guarda.por(chave(),fila)||!guarda.por('rota:'+usuario.id,R))avisar('O celular está sem espaço. Libere memória para não perder registros.')};
const setoresRota=()=>R.rota?R.rota.setores||[R.rota.setor_id]:[],casasRota=()=>{const s=setoresRota();return R.casas.filter(c=>s.includes(c.setor_id))};
const eOutros=l=>l.length>1?l.slice(0,-1).join(', ')+' e '+l.at(-1):l[0]||'';
async function telaMotorista(){
 document.body.classList.add('noite');
 if(!demo)fila=guarda.ler(chave(),[]);
 await enviar();
 rotaVelha=!!fila.length;
 // O sinal vem antes dos dados: se algo mudar no meio, o próximo sinal avisa.
 if(!fila.length)try{const g=await opcional('sinal',comoSinal());R=await rpc('minha_rota');sinalD=g?.d;salvarFila()}catch(e){if(!(e instanceof SemRede))throw e;rotaVelha=true;R=guarda.ler('rota:'+usuario.id)}
 else R=guarda.ler('rota:'+usuario.id)||R;
 suspensa=!!await opcional('empresa_suspensa').catch(()=>false);
 if(!R)throw new SemRede('Conecte à internet para carregar suas casas pela primeira vez.');
 desenharMotorista();if(R.rota&&!R.rota.pausa)ligarGps();
 clearInterval(ciclo);ciclo=setInterval(()=>{enviar();baterGps();if(R&&!folha.innerHTML)atualizarMotorista()},15000);
}
function desenharMotorista(){
 const r=R.rota,nomes=eOutros(R.setores.filter(s=>setoresRota().includes(s.id)).map(s=>s.nome));
 if(!r){mapa?.remove();mapa=null;tela.innerHTML=`<div><h1>Olá, ${esc(R.nome.split(' ')[0])}</h1><p class="suave">${esc(R.empresa)}</p></div><p id="rede"></p><button class="perigo grande" data-a="sos">SOS</button><div id="push"></div><p class="suave" id="ruas"></p>${suspensa?avisoSuspensa:''}${R.setores.length?`<section class="cartao"><h2>${R.setores.length===1?'Seu setor':'Seus setores'}</h2>${R.setores.map(s=>{const n=R.casas.filter(c=>c.setor_id===s.id).length;return`<div ${faixa(s.id)}><b>${esc(s.nome)}</b><p class="suave">${n} ${n===1?'casa':'casas'}</p></div>${R.junta?'':`<button class="ouro grande" data-a="iniciar" data-id="${s.id}" ${n&&!suspensa?'':'disabled'}>Iniciar rota</button>`}`}).join('')}${R.junta?`<button class="ouro grande" data-a="iniciar" ${R.casas.length&&!suspensa?'':'disabled'}>Iniciar rota</button>`:''}</section>`:'<p class="vazio">Nenhum setor está com você. Fale com o dono da empresa.</p>'}${demo?'':'<button data-a="recarregar">Atualizar casas</button><button data-a="novaSenha">Trocar senha</button><button data-a="sair">Sair</button>'}`;rede();pintarPush();prepararRuas();return}
 tela.innerHTML=`<div class="linha"><div><h1>${esc(nomes||'Rota')}</h1><p class="suave" id="tempo"></p></div><span class="et" id="gps"></span></div><p id="rede"></p><button class="perigo grande" data-a="sos">SOS</button><div class="mapa" id="mapaRota"></div>
 <div><div class="linha"><b id="cont"></b><span class="suave" id="pct"></span></div><div class="barra"><i id="prog"></i></div></div><section class="cartao" id="prox"></section>
 ${r.pausa?'<button class="ouro grande" data-a="retomar">Retomar rota</button>':`${demo?'<button class="ouro grande" data-a="simular">Simular a moto andando</button>':''}<button class="grande ${demo?'forte':'ouro'}" data-a="manual">Confirmar ronda manual</button><button class="grande forte" data-a="ocorrencia" id="ocorr" hidden>Registrar ocorrência</button><button class="grande forte" data-a="pausar">Pausar rota</button>`}<button data-a="pular" id="pular" hidden>Não dá para passar nas que faltam</button><button data-a="encerrar">Encerrar rota</button>`;
 abrirMapa('mapaRota');desenharRuas();camadas=L.layerGroup().addTo(mapa);mostrado='';tocouMapa=0;$('#mapaRota').addEventListener('pointerdown',()=>tocouMapa=Date.now());enquadrar(casasRota());atualizarMotorista();
}
// ── caminho pelas ruas até a próxima casa ──
let malha=null,malhaDe='',destino=null,trilha=null,tocouMapa=0,mostrado='';
const encostos=new WeakMap();
async function carregarRuas(){
 const cs=casasRota();if(!cs.length)return;if(demo){malha??=Caminho.montar(Demo.malha);return}
 const k=setoresRota().join()+Caminho.caixa(cs);if(k===malhaDe)return;malhaDe=k;malha=null;
 try{const g=Caminho.montar(await Caminho.ruas(cs));if(malhaDe===k){malha=g;trilha=null;desenharRuas();atualizarMotorista()}}
 catch{setTimeout(()=>{if(malhaDe===k){malhaDe='';if(R?.rota)carregarRuas()}},3e5)}
}
// Ruas guardadas no celular, por baixo do mapa: aparecem onde a imagem não carregou.
function desenharRuas(){
 if(demo||!malha||!mapa||!$('#mapaRota'))return;if(!mapa.getPane('ruas')){mapa.createPane('ruas').style.zIndex=150}
 mapa.ruas?.remove();mapa.ruas=L.polyline(malha.arestas.map(a=>[malha.nos[a[0]],malha.nos[a[1]]]),{pane:'ruas',renderer:L.canvas({pane:'ruas'}),color:'#5d7480',weight:5,interactive:false,smoothFactor:0}).addTo(mapa);
}
// Antes de sair: deixa as ruas de todos os setores no celular.
async function prepararRuas(){
 const e=()=>$('#ruas'),cs=R.casas.filter(c=>R.setores.some(s=>s.id===c.setor_id));if(demo||!cs.length||!e())return;
 const g=R.junta?[cs]:R.setores.map(s=>cs.filter(c=>c.setor_id===s.id)).filter(l=>l.length);
 try{for(const l of g)await Caminho.ruas(l);if(e())e().textContent='Mapa das ruas guardado: a rota funciona sem internet.'}
 catch{if(e())e().textContent='O mapa das ruas ainda não foi guardado. Abra o app com internet antes da rota.'}
}
// Ponto da rua em frente à casa: calculado uma vez para cada mapa de ruas.
function frente(c){let m=encostos.get(malha);if(!m)encostos.set(malha,m=new Map());const k=c.id+c.lat+c.lng;if(!m.has(k))m.set(k,Caminho.encostar(malha,c));return m.get(k)}
// Escolhe a próxima casa e guarda o caminho. Na 1ª volta é a mais perto pelas ruas; nas outras, a ordem da 1ª.
function tracar(){
 // Sem GPS, o caminho sai da última casa registrada.
 const pos=R.rota.pausa?null:referencia(),l=proximas();if(!l.length||!pos){trilha=null;destino=null;return l[0]||null}
 const mesma=trilha&&l.find(c=>c.id===trilha.id);if(mesma&&dist(trilha.de,pos)<12&&trilha.g===malha)return{...mesma,d:trilha.d,rua:trilha.rua};
 const o=malha&&Caminho.encostar(malha,pos),cand=(R.rota.volta||1)>1?l.slice(0,1):l;let op=[];
 if(o&&o.d<150){const s=Caminho.espalhar(malha,o);op=cand.map(c=>{const q=frente(c),h=q.d<150?Caminho.chegada(malha,s,q):{d:Infinity};return{c,d:h.d,q,h,s}}).filter(x=>x.d<Infinity).sort((a,b)=>a.d-b.d)}
 // Não fica trocando de casa a cada esquina: só muda se a outra for bem mais perto.
 let m=op[0];const atual=op.find(x=>x.c.id===destino);if(atual&&atual.d<m.d+60)m=atual;
 const c=m?m.c:cand[0],d=m?m.d:dist(pos,c),pts=m?Caminho.linha(malha,m.s,m.q,m.h):[[pos.lat,pos.lng],[c.lat,c.lng]];
 destino=c.id;trilha={id:c.id,d,pts,rua:!!m,de:{lat:pos.lat,lng:pos.lng},g:malha};return{...c,d,rua:!!m};
}
function atualizarMotorista(){
 const r=R?.rota;rede();if(!r||!$('#cont'))return;const cs=casasRota(),f=cs.filter(feita),pz=r.pausa;if(!pz)carregarRuas();const pr=tracar();
 $('#tempo').textContent=pz?`Pausa: ${pz.motivo}, ${dura(min(pz.inicio))}`:`Em rota há ${dura(min(r.inicio))}`;
 const g=$('#gps'),vivo=pos&&Date.now()-pos.em<45000;g.textContent=pz?'Pausado':vivo?'GPS ativo':'Sem GPS';g.className='et '+(pz?'av':vivo?'ok':'mal');
 if($('#ocorr'))$('#ocorr').hidden=!casasOcorrencia().length;
 $('#cont').textContent=`Volta ${r.volta||1}: ${f.length} de ${cs.length} casas`;$('#pular').hidden=!f.length||!!pz||Date.now()-Math.max(...cs.map(c=>ms(r.feitas[c.id])))<6e5;const p=cs.length?Math.round(f.length/cs.length*100):0;$('#pct').textContent=p+'%';$('#prog').style.width=p+'%';
 $('#prox').innerHTML=pz&&min(pz.inicio)>=R.limite_pausa?`<b>A pausa passou de ${R.limite_pausa} min.</b>`:pr?`<span class="suave">${vaivem()?(r.volta||1)%2?'Próxima casa':'Voltando, próxima casa':(r.volta||1)>1&&!f.length?'De volta à primeira casa':'Próxima casa'}${pr.d!=null?`, a ${pr.d<1000?Math.round(pr.d)+' m':(pr.d/1000).toFixed(1).replace('.',',')+' km'}${pr.rua?' pelas ruas':''}${fresca()?'':' da última casa'}`:''}</span><div ${faixa(pr.setor_id)}><b style="font-size:20px">${esc(pr.endereco)}</b>${setoresRota().length>1?`<p class="suave">${esc(R.setores.find(s=>s.id===pr.setor_id)?.nome||'')}</p>`:''}</div>`:'<b>Sua rota está sem casas.</b>';
 camadas.clearLayers();if(trilha){const o={className:'cam',interactive:false,dashArray:trilha.rua?null:'2 12'};L.polyline(trilha.pts,{...o,color:'#0d1a21',weight:11,opacity:trilha.rua?.7:0}).addTo(camadas);L.polyline(trilha.pts,{...o,color:'#35a7ff',weight:6}).addTo(camadas)}
 cs.forEach(c=>ponto(c,feita(c)?'#f4ae3d':'#6b7e87',7).addTo(camadas));if(trilha&&pr)ponto(pr,'#e5484d',11).addTo(camadas);
 // Enquadra o caminho quando muda a casa ou a moto sai da tela, sem brigar com quem está mexendo no mapa.
 if(trilha&&Date.now()-tocouMapa>20000){const k=trilha.id+trilha.rua;const de=[trilha.de.lat,trilha.de.lng];if(k!==mostrado||fresca()&&!mapa.getBounds().pad(-.05).contains([pos.lat,pos.lng])){mostrado=k;mapa.fitBounds([fresca()?[pos.lat,pos.lng]:de,...trilha.pts],{padding:[34,34],maxZoom:17})}}
if(pos)ponto(pos,fresca()?'#2b8fd6':'#8a9a9f',11).addTo(camadas);
}
function rede(){const e=$('#rede');if(!e)return;const n=fila.length,off=!demo&&!navigator.onLine;e.innerHTML=n||off?`<span class="et av">${off?'Sem internet. ':''}${n?`${n} ${n===1?'registro guardado':'registros guardados'} no celular`:'O app continua registrando.'}</span>`:''}
// Volta: cada passada completa pelo setor. A casa volta a ficar pendente quando a volta seguinte começa.
const ms=d=>d?new Date(d).getTime():0,
 // Indo e voltando, a casa onde ele virou já conta na volta nova: a próxima é a anterior a ela.
 vaivem=()=>!!R.vaivem&&casasRota().length>1,feita=c=>{const f=ms(R.rota.feitas[c.id]),d=ms(R.rota.volta_desde);return!!f&&(f>d||f===d&&vaivem())};
// 1ª volta: a casa mais próxima. Da 2ª em diante: na mesma ordem, pela primeira visitada, ou ao contrário, se for indo e voltando.
const proximas=(ref=referencia())=>casasRota().filter(c=>!feita(c)).map(c=>({...c,d:ref?dist(ref,c):null})).sort((a,b)=>(R.rota.volta||1)>1?(ms(R.rota.feitas[a.id])-ms(R.rota.feitas[b.id]))*(vaivem()?-1:1):a.d-b.d);
function novaVolta(em){const r=R.rota,n=r.volta||1;r.volta=n+1;r.volta_desde=em;registrar({tipo:'volta',rota_id:r.id,em});return n}
// Casas para confirmar à mão: só as que estão dentro da distância definida pelo dono.
// Sem GPS, a referência é o que for mais recente: a última posição ou a última casa registrada.
function referencia(){
 const f=Object.entries(R.rota.feitas).sort((a,b)=>a[1]<b[1]?1:-1)[0],c=f&&R.casas.find(x=>x.id===f[0]);
 return fresca()||(pos&&(!c||pos.em>=new Date(f[1])))?pos:c||null;
}
function perto(){
 const ref=referencia();if(!ref)return null;
 return casasRota().filter(x=>!feita(x)).map(x=>({...x,d:dist(ref,x)})).filter(x=>x.d<=(R.raio_manual??150)).sort((a,b)=>a.d-b.d);
}
// Ocorrência: qualquer casa do setor dentro da mesma distância da ronda manual, com GPS de agora.
const casasOcorrencia=()=>!fresca()||R.rota?.pausa?[]:casasRota().filter(c=>c.app!==undefined).map(c=>({...c,d:dist(pos,c)})).filter(c=>c.d<=(R.raio_manual??150)).sort((a,b)=>a.d-b.d);
const OCS={portao:'Portão aberto',porta:'Porta ou janela aberta',cachorro:'Cachorro do lado de fora',muro:'Pessoa pulou o muro',suspeito:'Pessoa ou veículo suspeito',alarme:'Barulho ou alarme tocando',outro:'Outra coisa'};
// Posição para o SOS: a atual, se houver; senão pergunta ao celular por até 6 segundos.
const onde=()=>fresca()?Promise.resolve({lat:pos.lat,lng:pos.lng}):demo||!navigator.geolocation?Promise.resolve(demo?{lat:Demo.centro[0]+.002,lng:Demo.centro[1]+.003}:null):new Promise(ok=>{const t=setTimeout(()=>ok(null),6500);navigator.geolocation.getCurrentPosition(x=>{clearTimeout(t);ok({lat:x.coords.latitude,lng:x.coords.longitude})},()=>{clearTimeout(t);ok(null)},{enableHighAccuracy:true,maximumAge:60000,timeout:6000})});
function registrar(ev){fila.push({id:uuid(),em:new Date().toISOString(),...ev});salvarFila();enviar()}
async function enviar(){
 if(enviando||!fila.length||(!demo&&!navigator.onLine))return;enviando=true;let recusou=false;
 try{while(fila.length){const lote=fila.slice(0,100),res=await rpc('enviar_eventos',{p_eventos:lote}),ids=new Set(lote.map(x=>x.id));
  const ruim=res.filter(x=>!x.ok);if(ruim.length){recusou=true;avisar('Um registro foi recusado: '+ruim[0].erro);guarda.por('recusados',[...guarda.ler('recusados',[]),...ruim].slice(-100))}
  const foi=new Set(res.filter(x=>x.ok).map(x=>x.id));lote.filter(x=>x.tipo==='ocorrencia'&&foi.has(x.id)).forEach(x=>servidor('sos',{acao:'ocorrencia',ocorrencia_id:x.id}).catch(()=>{}));
  fila=fila.filter(x=>!ids.has(x.id));salvarFila()}
  if(recusou){const n=await rpc('minha_rota');if(!fila.length){R=n;salvarFila();if($('#cont')||$('#rede')){desligarGps();desenharMotorista();if(R.rota&&!R.rota.pausa)ligarGps()}}}}
 catch(e){if(!(e instanceof SemRede))avisar(e.message)}finally{enviando=false;rede()}
}
function marcar(c,modo){const em=new Date().toISOString();R.rota.feitas[c.id]=em;registrar({em,tipo:'ronda',rota_id:R.rota.id,cliente_id:c.id,modo,lat:fresca()?pos.lat:null,lng:fresca()?pos.lng:null});dentro.add(c.id);
 if(casasRota().every(feita)){const n=novaVolta(em);avisar(`Volta ${n} completa. Começando a volta ${n+1}.`)}}
const fresca=()=>pos&&Date.now()-pos.em<60000;
// Casas onde a moto ainda está parada em frente: só marca de novo depois de sair e voltar.
const dentro=new Set();
function novaPosicao(p){
 pos={...p,em:Date.now()};const r=R?.rota;if(!r||r.pausa)return;
 // Precisão ruim não marca sozinha: melhor deixar para o aceite manual. Repete a casa só depois de 30 min.
 if(p.precisao<=50)casasRota().forEach(c=>{const d=dist(pos,c);if(d>R.raio*1.5)dentro.delete(c.id);if(d>R.raio||dentro.has(c.id))return;
  if(!r.feitas[c.id]||min(r.feitas[c.id])>=(feita(c)?30:demo?0:1))marcar(c,'gps')});
 atualizarMotorista();mandarPosicao();
}
// Posição ao vivo para o dono: só com a rota andando, a cada 10 s, sem guardar histórico.
let ultimaPos=0,ondeFoi=null;
function mandarPosicao(){const r=R?.rota;if(!pos||!r||r.pausa||Date.now()-ultimaPos<(demo?0:ondeFoi&&dist(ondeFoi,pos)<15?25000:10000)||(!demo&&!navigator.onLine)||fila.some(x=>x.tipo==='iniciar'))return;
 ultimaPos=Date.now();ondeFoi={lat:pos.lat,lng:pos.lng};rpc('minha_posicao',{p_rota:r.id,p_lat:pos.lat,p_lng:pos.lng,p_precisao:Math.round(pos.precisao||0)}).catch(()=>{})}
const lido=x=>novaPosicao({lat:x.coords.latitude,lng:x.coords.longitude,precisao:x.coords.accuracy});
// Moto parada: alguns celulares param de avisar. Pergunta de novo para continuar online.
function baterGps(){if(vigia!=null&&pos&&Date.now()-pos.em<180000)mandarPosicao();if(vigia!=null&&(!pos||Date.now()-pos.em>12000))navigator.geolocation.getCurrentPosition(lido,()=>{},{enableHighAccuracy:true,maximumAge:5000,timeout:8000})}
let gpsDesde=0;
async function ligarGps(){
 if(demo||vigia!=null)return;gpsDesde=Date.now();if(!navigator.geolocation)return avisar('Este celular não informa a localização');
 vigia=navigator.geolocation.watchPosition(lido,e=>{if(e.code===1)avisar('Permita a localização para o app marcar as casas')},{enableHighAccuracy:true,maximumAge:3000,timeout:20000});
 telaAcesa();
}
async function telaAcesa(){try{trava=await navigator.wakeLock?.request('screen')}catch{}}
function desligarGps(){if(vigia!=null)navigator.geolocation.clearWatch(vigia);vigia=null;trava?.release?.();trava=null;clearInterval(simula);simula=null;pos=null}

// ───────── SOS da equipe ─────────
// O motorista escreve o que houve; o dono e os outros motoristas recebem o alerta.
// Com o app aberto, toca e abre na tela. Com o app fechado, chega como notificação do celular.
let alertas=[],vistos=new Set(),sosPendente=null,cicloSos=null,som=null,papelSos=null,pushLigado=null;
const barraSos=()=>{let e=$('#sos');if(!e){e=document.createElement('div');e.id='sos';document.body.insertBefore(e,tela)}return e};
function tocar(){
 try{navigator.vibrate?.([500,200,500,200,500])}catch{}
 try{som??=new(window.AudioContext||window.webkitAudioContext)();som.resume();for(let i=0;i<8;i++){const o=som.createOscillator(),g=som.createGain(),t=som.currentTime+i*.35;o.type='square';o.frequency.value=i%2?660:990;g.gain.setValueAtTime(.35,t);g.gain.exponentialRampToValueAtTime(.001,t+.3);o.connect(g).connect(som.destination);o.start(t);o.stop(t+.32)}}catch{}
}
// O navegador só deixa tocar som depois do primeiro toque na tela.
document.addEventListener('pointerdown',()=>{try{som??=new(window.AudioContext||window.webkitAudioContext)();som.resume()}catch{}},{once:true});
function ligarSos(papel){
 papelSos=papel;sinalSos=sinalD=undefined;clearInterval(cicloSos);if(!demo){sosPendente=guarda.ler('sos:'+usuario.id);conferirPush()}
 verSos();cicloSos=setInterval(()=>{if(sosPendente)mandarSos();else if(!document.hidden)verSinal()},demo?3000:8000);
}
function desligarSos(){clearInterval(cicloSos);cicloSos=null;papelSos=null;alertas=[];sosPendente=null;pintarSos()}
// Uma pergunta curta ao servidor: mudou alguma coisa? Só baixa os dados quando a resposta muda.
let sinalD,sinalSos,vendo=false;
async function verSinal(){
 if(!papelSos||vendo)return;vendo=true;
 try{const x=await opcional('sinal',comoSinal());if(!papelSos)return;if(!x)return void await verSos();
  if(x.p!=='dono'&&x.p!=='ativo'){desligarGps();return void await partir()}
  if(papelSos==='dono'){acender(x.v);arquivarSozinho()}
  if((x.s||null)!==(sinalSos||null)&&await verSos())sinalSos=x.s;
  if(x.d===sinalD)return;
  if(papelSos==='dono'){if(sinalD!==undefined){const n=await rpc('dono_dados');if(!D||papelSos!=='dono')return;D=n;menuDono()}sinalD=x.d}
  else if(sinalD===undefined&&!rotaVelha)sinalD=x.d;
  else if(!folha.innerHTML&&!fila.length&&!enviando&&$('#rede')){const n=await rpc('minha_rota'),sp=!!await opcional('empresa_suspensa');if(fila.length||folha.innerHTML||papelSos!=='motorista')return;
   R=n;suspensa=sp;rotaVelha=false;salvarFila();desligarGps();desenharMotorista();if(R.rota&&!R.rota.pausa)ligarGps();sinalD=x.d;avisar('Seus setores e casas foram atualizados')}
 }catch{}finally{vendo=false}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&papelSos&&!sosPendente)verSinal()});
async function verSos(){
 if(!papelSos)return;let l;try{l=await opcional('alertas_abertos')}catch{return false}if(!l||!papelSos)return false;
 const novos=l.filter(a=>!a.meu&&!a.respondi&&!vistos.has(a.id));alertas=l;novos.forEach(a=>vistos.add(a.id));pintarSos();
 if(novos.length){tocar();if(!$('#mapaPonto')&&!campoCartao)abrirSos(novos.at(-1).id)}
 return true;
}
function pintarSos(){
 const e=barraSos();e.innerHTML=(sosPendente?'<div class="faixa"><b>SOS ainda não enviado</b><span>Sem conexão. Tentando de novo. Se for urgente, ligue.</span></div>':'')+alertas.map(a=>`<button class="faixa" data-a="verSos" data-id="${a.id}"><b>${a.meu?'Seu SOS está ativo':`SOS: ${esc(a.nome)}`}</b><span>${esc(a.mensagem)}${a.indo.length?`. Indo: ${esc(a.indo.join(', '))}`:''}</span></button>`).join('');
}
function abrirSos(id){
 const a=alertas.find(a=>a.id===id);if(!a)return avisar('Este SOS já foi encerrado');const tel=(a.telefone||'').replace(/[^\d+]/g,'');
 abrir(`<h2>${a.meu?'Seu SOS':`SOS: ${esc(a.nome)}`}</h2><p class="recado">${esc(a.mensagem)}</p><p class="suave">${dia(a.em)}, ${hora(a.em)}. ${a.indo.length?`Indo ajudar: ${esc(a.indo.join(', '))}`:'Ninguém respondeu ainda.'}</p>
 ${a.meu?'':a.respondi?'<p><b>Você avisou que está indo.</b></p>':`<button class="ouro grande" data-a="irSos" data-id="${a.id}">Estou indo</button>`}
 ${!a.meu&&a.lat!=null?`<a class="bt forte" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${+a.lat},${+a.lng}">Ver caminho no mapa</a>`:''}${!a.meu&&a.lat==null?'<p class="suave">O celular dele não informou a posição.</p>':''}
 ${!a.meu&&tel.length>=8?`<a class="bt" href="tel:${esc(tel)}">Ligar para ${esc(a.nome.split(' ')[0])}</a>`:''}${a.pode_encerrar?`<button class="vermelho" data-a="fimSos" data-id="${a.id}">Encerrar SOS</button>`:''}`);
}
async function mandarSos(){
 const x=sosPendente;if(!x||x.indo)return;x.indo=true;
 try{await rpc('enviar_sos',{p_id:x.id,p_mensagem:x.mensagem,p_lat:x.lat,p_lng:x.lng});sosPendente=null;if(!demo)guarda.por('sos:'+usuario.id,null);
  servidor('sos',{acao:'avisar',alerta_id:x.id}).catch(()=>{});avisar('SOS enviado para o dono e os motoristas');await verSos()}
 catch(e){x.indo=false;if(!(e instanceof SemRede)){sosPendente=null;if(!demo)guarda.por('sos:'+usuario.id,null);avisar(/schema cache/i.test(e.message)?'O SOS ainda não foi liberado. Ligue para a equipe.':'SOS não enviado: '+e.message)}pintarSos()}
}
// Notificação do celular (funciona com o app fechado).
const temPush=()=>'serviceWorker'in navigator&&'PushManager'in window&&'Notification'in window;
async function conferirPush(){
 try{if(!temPush()){pushLigado=false;return pintarPush()}
  const s=await(await navigator.serviceWorker.ready).pushManager.getSubscription();pushLigado=!!s&&Notification.permission==='granted';
  if(pushLigado)await guardarPush(s)}catch{pushLigado=false}pintarPush();
}
const guardarPush=s=>{const j=s.toJSON();return rpc('salvar_aparelho',{p_endereco:j.endpoint,p_p256dh:j.keys.p256dh,p_auth:j.keys.auth})};
function pintarPush(){const e=$('#push');if(!e)return;const ios=/iPhone|iPad/.test(navigator.userAgent);
 e.innerHTML=demo||pushLigado!==false?'':`<section class="cartao"><h2>${papelSos?'Receber SOS com o app fechado':'Receber avisos da sua casa'}</h2><p class="suave">${temPush()?Notification.permission==='denied'?'As notificações estão bloqueadas. Libere nas configurações do navegador para este site.':papelSos?'Ative para o celular avisar quando um motorista pedir ajuda.':'Ative para o celular avisar se o motorista vir algo na sua casa, como portão aberto.':ios?'No iPhone: toque em Compartilhar, depois em Adicionar à Tela de Início, e abra o app por lá.':'Este navegador não recebe notificações. Use o Chrome.'}</p>${temPush()&&Notification.permission!=='denied'?'<button class="ouro" data-a="ativarPush">Ativar alertas</button>':''}</section>`}

// ───────── dono ─────────
let registrosVistos=[];
let MP=null,F=null,filtroCob='abertas',D=null,filtroSetor='',fReg={dias:1,m:'',s:''};
// Cor do setor: uma faixa em pé à esquerda do endereço. Sem setor, fica sem faixa.
const CORES={'#1f6fd6':'Azul','#e07b00':'Laranja','#1f9d55':'Verde','#c2255c':'Rosa','#7b3fc4':'Roxo','#0c9aa8':'Turquesa','#d6b600':'Amarelo','#8a4b20':'Marrom','#e0483e':'Vermelho','#5c6b73':'Cinza'};
const corSetor=i=>{const c=(D||R)?.setores.find(s=>s.id===i)?.cor;return/^#[0-9a-f]{6}$/.test(c||'')?c:null},faixa=i=>{const c=corSetor(i);return c?`class="fx" style="--cor:${c}"`:'class="fx"'};
const setorNome=i=>D.setores.find(s=>s.id===i)?.nome||'Sem setor',motNome=i=>D.motoristas.find(s=>s.id===i)?.nome||'Sem motorista';
let ultVivo={em:0,v:null};
const aoVivo=async()=>{const v=await rpc('dono_ao_vivo').catch(e=>{if(/dono_ao_vivo|schema cache|function/i.test(e.message))return D.ao_vivo;throw e});ultVivo={em:Date.now(),v};return v};
// Bolinha do Ao vivo. Verde: alguém online em rota. Amarela: ninguém online, mas alguém em pausa. Vermelha: nenhum dos dois.
let luz='vermelho';
const TL={verde:'motorista em rota',amarelo:'motorista em pausa',vermelho:'nenhum motorista online'};
const bolinha=()=>`<i class="bola ${luz}" role="img" aria-label="${TL[luz]}" title="${TL[luz]}"></i>`;
function acender(c){if(!TL[c]||c===luz)return;luz=c;document.querySelectorAll('.bola').forEach(e=>e.outerHTML=bolinha())}
function menuDono(){
 const pend=D.clientes.filter(c=>c.status==='pendente').length,pm=D.motoristas.filter(c=>c.status==='pendente').length;
 itensMenu([['vivo','Ao vivo',0,bolinha()],['clientes','Clientes',pend],['pagamentos','Pagamentos',F?.cobrancas.filter(k=>k.status==='informada').length],['registros','Registros',semSalvar()?'!':0],['ajustes','Ajustes',pm]],aba,'aba');
}
// A pasta já foi escolhida, mas o navegador quer confirmar o acesso: pede no primeiro toque, uma vez por visita.
let pedirPasta=false,jaPediu=false;
document.addEventListener('click',e=>{
 if(!pedirPasta||jaPediu||!usuario||['pasta','liberarPasta','backup','sair'].includes(e.target.closest('[data-a]')?.dataset.a))return;jaPediu=true;
 Arquivo.liberar(usuario.id).then(async()=>{pedirPasta=false;if(aba==='registros'&&$('nav')&&!folha.innerHTML)await donoRegistros();else{await arquivar();await cartaoBackup()}}).catch(()=>{});
},true);
// Só o último pedido vale: resposta atrasada não passa por cima de dado mais novo.
let pedidoD=0,sujo=false;
tela.addEventListener('input',e=>{if(e.target.closest('form'))sujo=true});
async function buscarDono(){
 const n=++pedidoD,[g,d,f,m]=await Promise.all([opcional('sinal'),rpc('dono_dados'),opcional('dono_financeiro'),opcional('mp_situacao')]);
 if(n!==pedidoD||!usuario&&!demo)return false;D=d;F=f;MP=m;sinalD=g?.d;acender(g?.v);return true;
}
const fotoDono=()=>JSON.stringify([{...D,ao_vivo:0,empresa:{...D.empresa,registros_ate:0}},F,MP]);
// Troca de aba: mostra na hora o que já está no aparelho, busca por trás e só redesenha se algo mudou.
async function trocarDono(){
 const antes=fotoDono(),p=mostrarDono();
 buscarDono().then(async ok=>{if(!ok||modoMot)return;menuDono();if(fotoDono()===antes)return;await p.catch(()=>{});if(!modoMot&&D&&!folha.innerHTML&&!sujo)await mostrarDono(true)})
  .catch(e=>avisar(e instanceof SemRede?'Sem conexão. Mostrando os últimos dados.':e.message));
 await p;
}
async function telaDono(){
 clearInterval(ciclo);ciclo=null;if(!await buscarDono())return;
 const pastaAgora=demo||!Arquivo.pode?'nao':await Arquivo.estado(usuario.id).catch(()=>'nao');pedirPasta=pastaAgora==='pedir';
 // Empresa que nunca salvou nada: a pasta faz parte do cadastro.
 if(pastaAgora==='sem'&&D.empresa.registros_ate===null){mapa?.remove();mapa=null;itensMenu([],aba,'aba');tela.innerHTML='<h1>Falta só a pasta</h1><section class="cartao"><h2>Escolha onde guardar o backup</h2><p>Os registros, clientes e pagamentos da empresa ficam guardados nesta pasta do seu aparelho. É obrigatório escolher para continuar.</p><p class="suave">Dentro de Downloads, crie uma pasta chamada Ronda Certa e escolha ela. Você escolhe uma vez só e pode trocar depois em Ajustes.</p><button class="ouro grande" data-a="pasta" data-v="cadastro">Escolher pasta</button></section><button data-a="sair">Sair</button>';return}
 await mostrarDono();
}
const porSuspensa=()=>{if(D?.empresa.suspensa_em&&!modoMot&&tela.firstElementChild&&!$('#suspensa'))tela.firstElementChild.insertAdjacentHTML('afterend',`<div id="suspensa">${avisoSuspensa}</div>`)};
async function mostrarDono(leve){
 clearInterval(ciclo);ciclo=null;sujo=false;menuDono();
 mapa?.remove();mapa=null;const qual=aba,p=({vivo:donoVivo,clientes:donoClientes,pagamentos:donoPagamentos,registros:()=>donoRegistros(!leve),ajustes:donoAjustes})[aba]();
 if(qual!=='registros')porSuspensa();await p;if(aba===qual)porSuspensa();
 if(qual!=='vivo'||aba!=='vivo'||modoMot)return;
 clearInterval(ciclo);ciclo=setInterval(async()=>{if(folha.innerHTML||document.hidden)return;
  try{const v=await aoVivo();if(aba==='vivo'&&$('#listaVivo'))pintarVivo(v)}catch(e){const x=$('#subVivo');if(x)x.textContent='Sem conexão. Tentando de novo…'}},demo?2000:8000);
}
let motos=null;
async function donoVivo(){
 let v=Date.now()-ultVivo.em<15e3?ultVivo.v:null;motos=null;const cedo=v||[];
 tela.innerHTML=`<div><h1>Ao vivo ${bolinha()}</h1><p class="suave" id="subVivo"></p></div>${D.clientes.some(c=>c.status!=='excluido')||(v||D.ao_vivo||[]).length?'<div class="mapa" id="mapaVivo"></div>':'<section class="cartao"><h2>Comece por aqui</h2><p>1. Convide os motoristas em Ajustes.<br>2. Coloque um motorista em cada setor.<br>3. Convide ou cadastre os clientes.</p></section>'}
 <div id="push"></div><section class="cartao lista" id="listaVivo"></section><p class="suave"><small>A posição aparece com a rota andando e o app aberto no celular do motorista. Na pausa, ela não é compartilhada: o mapa mostra em amarelo a última casa em que ele passou.</small></p>`;
 if($('#mapaVivo')){abrirMapa('mapaVivo');const cs=D.clientes.filter(c=>c.status==='ativo');casasNoMapa(cs,()=>'#8a9a9f',6);motos=new Map();var enq=l=>enquadrar([...(cs.length?cs:D.clientes.filter(c=>c.status!=='excluido')),...l.map(r=>r.posicao).filter(Boolean)]);enq(cedo)}
 pintarPush();if(v)pintarVivo(v);else $('#subVivo').textContent='Atualizando…';
 const alvo=$('#listaVivo'),n=await aoVivo();if(aba!=='vivo'||$('#listaVivo')!==alvo)return;pintarVivo(n);if(!v&&n.some(r=>r.posicao))enq?.(n);
}
// Situação do motorista: [texto, cor da etiqueta, cor no mapa]
function situacao(r){
 if(r.pausa)return[`${r.pausa.motivo}, ${dura(min(r.pausa.inicio))}`,min(r.pausa.inicio)>=D.empresa.limite_pausa_min?'mal':'av','#b87400'];
 const h=r.posicao?.ha_s;if(h==null)return['Sem posição','mal','#c8322b'];
 return h<=60?['Online','ok','#1f7a55']:[`Sem sinal há ${h<60?h+' s':dura(Math.floor(h/60))}`,'mal','#c8322b'];
}
function pintarVivo(v){
 acender(v.some(r=>situacao(r)[0]==='Online')?'verde':v.some(r=>r.pausa)?'amarelo':'vermelho');
 const on=v.filter(r=>situacao(r)[0]==='Online').length,fora=D.motoristas.filter(m=>m.status==='ativo'&&!v.some(r=>r.motorista_id===m.id));
 $('#subVivo').textContent=v.length?`${v.length} em rota, ${on} online`:'Nenhum motorista em rota agora';
 $('#listaVivo').innerHTML=v.map(r=>{const ss=r.setores||[r.setor_id],t=D.clientes.filter(c=>ss.includes(c.setor_id)&&c.status==='ativo').length,u=r.ultima,e=situacao(r);
  return`<button class="item linha" data-a="verMoto" data-id="${r.motorista_id}"><div ${faixa(ss.length===1?ss[0]:null)}><b>${esc(motNome(r.motorista_id))}</b><small>${esc(eOutros(ss.map(setorNome)))}, ${r.volta?`volta ${r.volta}, `:''}${r.casas} de ${t} casas</small><small>${u?`Última: ${esc(u.endereco)}, ${hora(u.em)}`:`Começou às ${hora(r.inicio)}`}</small></div><span class="et ${e[1]}">${esc(e[0])}</span></button>`}).join('')
  +fora.map(m=>`<div class="linha"><div><b>${esc(m.nome)}</b></div><span class="et">Fora de rota</span></div>`).join('')||'<p class="vazio">Nenhum motorista ativo ainda.</p>';
 if(!motos)return;const vistos=new Set();
 v.forEach(r=>{const q=r.pausa?r.ultima:r.posicao||r.ultima; /* na pausa: última casa da ronda, nunca onde ele está */if(!q)return;vistos.add(r.motorista_id);const cor=situacao(r)[2],mk=motos.get(r.motorista_id);
  if(mk){mk.setLatLng([q.lat,q.lng]);mk.setStyle({fillColor:cor})}
  else motos.set(r.motorista_id,ponto(q,cor,11).bindTooltip(esc(motNome(r.motorista_id)),{permanent:true,direction:'right',offset:[10,0],className:'nome'}).addTo(mapa))});
 motos.forEach((mk,i)=>{if(!vistos.has(i)){mk.remove();motos.delete(i)}});
}
let buscaCli='';
const paraBusca=t=>semAcento(t??'').toLowerCase();
// Todas as palavras digitadas precisam aparecer em nome, endereço, setor, telefone ou documento.
function clientesVisiveis(){
 const ps=paraBusca(buscaCli).split(/\s+/).filter(Boolean);
 return D.clientes.filter(c=>{if(c.status==='excluido'||filtroSetor&&c.setor_id!==filtroSetor)return false;if(!ps.length)return true;
  const t=paraBusca([c.nome,c.endereco,c.setor_id?setorNome(c.setor_id):'',c.telefone,(c.telefone||'').replace(/\D/g,''),c.documento].join(' '));return ps.every(p=>t.includes(p)||/^[\d.\/()-]+$/.test(p)&&p.replace(/\D/g,'').length>2&&t.includes(p.replace(/\D/g,'')))})
  .sort((a,b)=>(b.status==='pendente')-(a.status==='pendente'));
}
const etCli=c=>`<span class="et ${c.status==='ativo'?atrasado(c)?'mal':'ok':c.status==='pendente'?'av':''}">${{ativo:atrasado(c)?'Atrasado':'Ativo',pendente:'Aprovar',inativo:'Fora da rota'}[c.status]}</span>`;
const btRota=c=>c.status==='ativo'?`<button class="vermelho curto" data-a="desativar" data-id="${c.id}" aria-label="Desativar ${esc(c.nome)}">Desativar</button>`:c.status==='inativo'?`<button class="ouro curto" data-a="reativar" data-id="${c.id}" aria-label="Ativar ${esc(c.nome)}">Ativar</button>`:'';
// Bolinha da casa no mapa: tocar abre a prévia. A área de toque é maior que o desenho.
function casasNoMapa(l,cor,r){
 const g=L.layerGroup().addTo(mapa),abre=c=>()=>L.popup({maxWidth:270,minWidth:210,className:'previa'}).setLatLng([c.lat,c.lng]).setContent(previaCli(D.clientes.find(x=>x.id===c.id)||c)).openOn(mapa);
 l.forEach(c=>L.circleMarker([c.lat,c.lng],{radius:16,stroke:false,fillOpacity:0}).on('click',abre(c)).addTo(g));l.forEach(c=>ponto(c,cor(c),r).on('click',abre(c)).addTo(g));return g;
}
function previaCli(c){const tel=(c.telefone||'').replace(/\D/g,'');
 return`<div class="corpo"><b>${esc(c.nome)}</b><span>${esc(c.endereco)}</span><span>${esc(setorNome(c.setor_id))}${F&&c.status==='ativo'?`, ${textoValor(c)}`:''}</span>${tel.length>=8?`<a href="tel:${tel}">${esc(c.telefone)}</a>`:''}<div>${etCli(c)}</div><div class="acoes"><button class="curto" data-a="cliente" data-id="${c.id}">Cadastro</button>${btRota(c)}</div></div>`}
function pintarClientes(mover=true){
 const l=clientesVisiveis();
 $('#listaCli').innerHTML=l.map(c=>`<div class="linha cli"><button class="item" data-a="cliente" data-id="${c.id}"><div ${faixa(c.setor_id)}><b>${esc(c.nome)}</b><small>${esc(c.endereco)}</small><small>${esc(setorNome(c.setor_id))}${F&&c.status==='ativo'?`, ${textoValor(c)}`:''}</small></div></button><div class="lado">${c.status==='pendente'?`<button class="ouro curto" data-a="cliente" data-id="${c.id}">Aprovar</button>`:etCli(c)+btRota(c)}</div></div>`).join('')||`<p class="vazio">${buscaCli.trim()?'Nenhum cliente encontrado.':'Nenhum cliente aqui ainda.'}</p>`;
 if(!mapa)return;mapa.closePopup();camadaCli?.remove();camadaCli=casasNoMapa(l,c=>c.status==='ativo'?corSetor(c.setor_id)||'#1f7a55':'#8a9a9f');if(mover)enquadrar(l);
}
let camadaCli=null;
function donoClientes(){
 const foco=document.activeElement?.id==='buscaCli',tem=D.clientes.some(c=>c.status!=='excluido');
 tela.innerHTML=`<div class="linha"><div><h1>Clientes</h1><p class="suave">${D.clientes.filter(c=>c.status==='ativo').length} casas ativas</p></div><button class="ouro" data-a="convidar" data-v="cliente">Convidar</button></div>
 ${tem?`<input type="search" id="buscaCli" value="${esc(buscaCli)}" placeholder="Buscar nome, endereço ou telefone" aria-label="Buscar cliente" autocomplete="off" enterkeyhint="search">`:''}
 <div class="fichas"><button data-a="filtro" data-v="" class="${filtroSetor?'':'on'}">Todos</button>${D.setores.map(s=>`<button data-a="filtro" data-v="${s.id}" class="${filtroSetor===s.id?'on':''}">${corSetor(s.id)?`<span class="pinta" style="--cor:${corSetor(s.id)}">${esc(s.nome)}</span>`:esc(s.nome)}</button>`).join('')}</div>
 ${tem?'<div class="mapa" id="mapaCli"></div>':''}<section class="cartao lista" id="listaCli"></section><button class="forte" data-a="cliente">Cadastrar casa</button>`;
 camadaCli=null;if(tem)abrirMapa('mapaCli');pintarClientes();
 const b=$('#buscaCli');if(!b)return;b.oninput=()=>{buscaCli=b.value;pintarClientes()};if(foco){b.focus();b.setSelectionRange(b.value.length,b.value.length)}
}
// ───────── dono: mensalidades ─────────
const valorDe=c=>F.clientes[c.id]?.valor??F.valor,textoValor=c=>{const v=valorDe(c);return v==null?'sem mensalidade':v===0?'isento':reais(v)};
const atrasado=c=>!!F?.cobrancas.some(k=>k.cliente_id===c.id&&k.status==='aberta'&&k.vence<F.hoje);
function donoPagamentos(){
 if(!F){tela.innerHTML='<h1>Pagamentos</h1>'+faltaSql;return}
 const soma=l=>reais(l.reduce((t,k)=>t+k.valor,0)),ab=F.cobrancas.filter(k=>k.status==='aberta'||k.status==='informada'),atr=ab.filter(k=>k.status==='aberta'&&k.vence<F.hoje),conf=ab.filter(k=>k.status==='informada');
 const l=filtroCob==='pagas'?F.cobrancas.filter(k=>k.status==='paga'||k.status==='dispensada').reverse():filtroCob==='atrasadas'?atr:filtroCob==='confirmar'?conf:ab.filter(k=>k.status==='aberta');
 tela.innerHTML=`<div class="linha"><div><h1>Pagamentos</h1><p class="suave">${F.valor==null?'Defina o valor da mensalidade para começar':`${reais(F.valor)} para todos, vence dia ${F.dia}`}</p></div><button class="ouro" data-a="valorGeral">${F.valor==null?'Definir valor':'Mudar valor'}</button></div>
 ${conf.length&&filtroCob!=='confirmar'?`<section class="cartao linha alerta"><div><h2>${conf.length===1?'1 pagamento para confirmar':conf.length+' pagamentos para confirmar'}</h2><p>${conf.length===1?'O cliente avisou':'Os clientes avisaram'} que ${conf.length===1?'pagou':'pagaram'}. Veja se o dinheiro caiu.</p></div><button class="forte" data-a="filtroCob" data-v="confirmar">Conferir recebimento</button></section>`:''}
 <section class="cartao tres"><div><span class="suave">Recebido</span><b>${reais(F.recebido_mes)}</b></div><div><span class="suave">A receber</span><b>${soma(ab.filter(k=>!atr.includes(k)))}</b></div><div><span class="suave">Atrasado</span><b class="${atr.length?'txmal':''}">${soma(atr)}</b></div></section>
 ${MP?`<section class="cartao linha"><div><h2>Mercado Pago</h2><p class="suave">${MP.conectado?`Conectado desde ${new Date(MP.desde).toLocaleDateString('pt-BR')}. O cliente paga por Pix ou cartão e a baixa é automática.`:'Conecte sua conta para a baixa ser automática. O Mercado Pago cobra a taxa dele por pagamento.'}</p></div><button class="${MP.conectado?'':'ouro'}" data-a="${MP.conectado?'mpSair':'mpConectar'}">${MP.conectado?'Desconectar':'Conectar'}</button></section>`:''}
 <section class="cartao linha"><div><h2>${MP?.conectado?'Chave Pix reserva':'Pix para receber'}</h2><p class="suave">${F.pix.chave?`${esc(F.pix.nome)}, chave ${esc(F.pix.chave)}`:'Cadastre sua chave para o cliente pagar pelo app.'}</p></div><button class="${F.pix.chave?'':'ouro'}" data-a="pix">${F.pix.chave?'Editar':'Cadastrar'}</button></section>
 <div class="fichas">${[['confirmar',`Para confirmar (${conf.length})`],['abertas',`Em aberto (${ab.length-conf.length})`],['atrasadas',`Atrasadas (${atr.length})`],['pagas','Pagas']].map(x=>`<button data-a="filtroCob" data-v="${x[0]}" class="${filtroCob===x[0]?'on':''}">${x[1]}</button>`).join('')}</div>
 <section class="cartao lista">${l.slice(0,300).map(k=>{const c=D.clientes.find(c=>c.id===k.cliente_id),e=MP?.repetidos?.includes(k.id)?['Pago 2 vezes','mal']:k.status==='informada'?['Conferir recebimento','conf']:sitCob(k,F.hoje);return`<button class="item linha ${k.status==='informada'?'azul':k.status==='aberta'&&k.vence>=F.hoje?'amarela':k.status==='aberta'?'vencida':''}" data-a="cob" data-id="${k.id}"><div ${faixa(c?.setor_id)}><b>${esc(c?.nome)}</b><small>${mesBr(k.mes)}, ${reais(k.valor)}</small><small>${k.status==='paga'?`Pago em ${new Date(k.paga_em).toLocaleDateString('pt-BR')}${k.forma?`, ${{pix:'Pix',dinheiro:'dinheiro',outro:'outro',mercadopago:'Mercado Pago'}[k.forma]}`:''}`:`Vence dia ${dataBr(k.vence)}`}</small></div><span class="et ${e[1]}">${e[0]}</span></button>`}).join('')||`<p class="vazio">${filtroCob==='confirmar'?'Nenhum pagamento para confirmar.':'Nada por aqui.'}</p>`}</section>`;
}
// Copia para o aparelho o que ainda falta. Devolve false enquanto o banco não tem a atualização 008.
let semArquivo=false,ultimoArquivo=0;
// Há mais de 2 dias sem salvar na pasta: avisa no menu.
const semSalvar=()=>!demo&&Arquivo.pode&&D?.empresa.guarda_dias===1&&Date.now()-new Date(D.empresa.registros_ate||D.empresa.criada_em)>1728e5;
async function arquivar(){
 if(demo||semArquivo)return false;
 let ate=null;
 try{ate=await opcional('dono_registros_marca');await Arquivo.sincronizar(usuario.id,rpc);ultimoArquivo=Date.now()}catch(e){if(/schema cache|does not exist/i.test(e.message)){semArquivo=true;return false}if(!(e instanceof SemRede))throw e}
 // O servidor só apaga o que a pasta já tem: a confirmação vem depois de salvar.
 if(D&&await Arquivo.salvar(usuario.id,{id:D.empresa.id,nome:D.empresa.nome,backup:await pegarBackup()})&&ate)await opcional('dono_registros_guardados',{p_ate:ate}).catch(()=>{});return true;
}
// Só baixa o backup de novo quando algum cadastro ou pagamento mudou.
async function pegarBackup(){const v=await Arquivo.situacao(usuario.id),x=await opcional('dono_backup',{p_hash:v?.hash||null}).catch(e=>{if(e instanceof SemRede)return null;throw e});return x&&{hash:x.hash,dados:x.dados||v.dados}}
let bkAberto=null;
async function cartaoBackup(){
 const c=$('#bk');if(!c)return;const m=await Arquivo.estado(usuario.id).catch(()=>'nao'),v=await Arquivo.situacao(usuario.id).catch(()=>null),p=m==='ok'?await Arquivo.nome(usuario.id):'';
 c.innerHTML=`<div class="linha topo"><h2>Backup geral</h2></div><div class="corpobk"><p>Clientes, setores, motoristas, mensalidades e registros, tudo junto na sua pasta${p?' <b>'+esc(p)+'</b>':''}.</p><p class="suave">${m==='nao'?'Este navegador não salva em pasta. Baixe o arquivo e guarde.':m==='ok'?(v?.em?`Último backup: ${dia(v.em)}, ${hora(v.em)}. `:'Nenhum backup ainda. ')+'Com o app aberto, ele se atualiza sozinho.':m==='pedir'?'O navegador precisa da sua permissão para salvar na pasta.':'Escolha a pasta para começar.'}</p><button class="ouro" data-a="backup" data-v="${m}">${{ok:'Fazer backup agora',nao:'Baixar backup',pedir:'Liberar pasta',sem:'Escolher pasta'}[m]}</button><button data-a="restaurar">Restaurar backup</button>${m==='ok'||m==='pedir'?'<button data-a="pasta" data-v="ajustes">Trocar pasta</button>':''}</div>`;
}
async function arquivarSozinho(){if(demo||document.hidden||Date.now()-ultimoArquivo<18e5)return;ultimoArquivo=Date.now();try{if(await Arquivo.estado(usuario.id)==='ok')await arquivar()}catch{}}
let pedidoReg=0;
// Primeiro a lista que já está no aparelho; depois busca as novidades, salva na pasta e completa.
async function donoRegistros(buscar=true){
 let l,pasta='',modo='',erroPasta='';const n=++pedidoReg,saiu=()=>n!==pedidoReg||aba!=='registros'||modoMot,
  local=async()=>(await Arquivo.lista(usuario.id,+fReg.dias)).filter(x=>(!fReg.m||x.motorista_id===fReg.m)&&(!fReg.s||(x.setores||[x.setor_id]).includes(fReg.s)));
 if(!demo&&!semArquivo){
  modo=await Arquivo.estado(usuario.id).catch(()=>'nao');if(saiu())return;
  if(modo==='sem'||modo==='pedir'){tela.innerHTML=`<h1>Registros</h1><section class="cartao"><h2>${modo==='sem'?'Escolha onde guardar os registros':'Libere a pasta dos registros'}</h2><p>${modo==='sem'?'O servidor guarda os registros só por 1 dia. O arquivo de verdade fica na sua pasta, junto com o backup de clientes, setores, motoristas e mensalidades. É obrigatório escolher a pasta para continuar.':`O navegador precisa da sua permissão para continuar salvando na pasta <b>${esc(await Arquivo.nome(usuario.id))}</b>.`}</p>${modo==='sem'?'<p class="suave">Dentro de Downloads, crie uma pasta chamada Ronda Certa e escolha ela. O navegador não aceita a pasta Downloads inteira.</p>':''}<button class="ouro grande" data-a="${modo==='sem'?'pasta':'liberarPasta'}">${modo==='sem'?'Escolher pasta':'Liberar pasta'}</button>${modo==='pedir'?'<button data-a="pasta">Escolher outra pasta</button>':''}</section>`;return}
  pasta=modo==='ok'?await Arquivo.nome(usuario.id):'';
  if(buscar){const antes=await local();if(saiu())return;pintarRegistros(antes,pasta,'',true);porSuspensa();
   try{await arquivar()}catch(e){erroPasta=e.message}if(saiu())return;
   if(!semArquivo&&!erroPasta){const l2=await local();if(saiu())return;if(l2.length&&JSON.stringify(l2)===JSON.stringify(antes))return void $('#buscaReg')?.remove()}}
  if(!semArquivo){l=await local();pasta=modo==='ok'?await Arquivo.nome(usuario.id):''}
 }
 l??=await rpc('dono_registros',{p_dias:+fReg.dias,p_motorista:fReg.m||null,p_setor:fReg.s||null});if(saiu())return;pintarRegistros(l,pasta,erroPasta);
}
function pintarRegistros(l,pasta,erroPasta,buscando){
 registrosVistos=l;const total=l.length;l=l.slice(0,500);const op=(a,v)=>a.map(x=>`<option value="${x.id}" ${x.id===v?'selected':''}>${esc(x.nome)}</option>`).join('');
 const T={inicio:'Iniciou a rota',fim:'Encerrou a rota',pausa:'Pausou',retorno:'Voltou da pausa',volta:'Terminou uma volta',sos:'Pediu SOS',ocorrencia:'Ocorrência'};
 tela.innerHTML=`<div><h1>Registros</h1><p class="suave">${D?.empresa.guarda_dias===1?'O servidor guarda só 1 dia. O arquivo permanente é a sua pasta.':'As rondas não podem ser editadas.'}</p></div>${demo||semArquivo?'':`<section class="cartao linha"><div>${erroPasta?`<b class="txmal">${esc(erroPasta)}</b>`:pasta?`<b>Salvos na pasta ${esc(pasta)}</b><p class="suave">Uma planilha por dia, atualizada sozinha com o app aberto.</p>`:'<b>Guardados neste aparelho</b><p class="suave">Este navegador não salva em pasta. O servidor apaga depois de 7 dias, e sair da conta apaga daqui: baixe a planilha.</p>'}</div>${Arquivo.pode?'<button data-a="pasta">Trocar pasta</button>':'<button class="ouro" data-a="baixarReg">Baixar</button>'}</section>`}<div class="fichas">${[[1,'24 horas'],[7,'7 dias'],[30,'30 dias']].map(x=>`<button data-a="dias" data-v="${x[0]}" class="${+fReg.dias===x[0]?'on':''}">${x[1]}</button>`).join('')}</div>
 <div class="dupla"><label>Motorista<select id="fm"><option value="">Todos</option>${op(D.motoristas.map(m=>m.status==='excluido'?{...m,nome:m.nome+' (excluído)'}:m),fReg.m)}</select></label><label>Setor<select id="fs"><option value="">Todos</option>${op(D.setores,fReg.s)}</select></label></div>
 <section class="cartao lista">${l.map(x=>`<div class="linha"><div ${faixa(x.setor_id)}><b>${T[x.tipo]||esc(x.detalhe)}</b><small>${dia(x.em)}, ${hora(x.em)}. ${esc(x.motorista)}, ${esc(x.setor)}${T[x.tipo]&&x.detalhe?'. '+esc(x.detalhe):''}${x.recebida&&new Date(x.recebida)-new Date(x.em)>3e5?'. Enviado depois, sem internet':''}</small></div>${T[x.tipo]?'':etiqueta(x.tipo)}</div>`).join('')||(buscando?'':'<p class="vazio">Nenhum registro neste período.</p>')}</section>${buscando?'<p class="suave" id="buscaReg">Buscando novidades…</p>':''}${total>=500?'<p class="suave">Mostrando os 500 mais recentes. Use os filtros para ver outros.</p>':''}`;
 $('#fm').onchange=e=>{fReg.m=e.target.value;tentar(()=>donoRegistros(demo||semArquivo))};$('#fs').onchange=e=>{fReg.s=e.target.value;tentar(()=>donoRegistros(demo||semArquivo))};
}
const opcao=(n,v,t,d,on)=>`<label><input type="radio" name="${n}" value="${v}" ${on?'checked':''}><span><b>${t}</b><small>${d}</small></span></label>`;
function donoAjustes(){
 const e=D.empresa;
 tela.innerHTML=`<h1>Ajustes</h1><section class="cartao grupo"><div class="linha topo"><h2>Motoristas</h2><button class="ouro" data-a="convidar" data-v="motorista">Convidar</button></div>${demo||eu===undefined||eu?'':'<div class="linha tambem"><p class="suave">Você também faz ronda? Use o app nos dois modos, com este mesmo login.</p><button class="forte" data-a="tambem">Também sou motorista</button></div>'}
 <div class="lista">${D.motoristas.filter(m=>m.status!=='excluido').map(m=>`<div class="linha"><div><b>${esc(m.nome)}${m.id===eu?.id?' (você)':''}</b><small>${esc(m.telefone)}</small>${m.documento?`<small>${m.documento.length===11?'CPF':'CNPJ'} ${esc(verDoc(m.documento))}</small>`:''}<small>${{ativo:'Ativo',pendente:'Aguardando aprovação',bloqueado:'Bloqueado'}[m.status]}</small></div><button data-a="motorista" data-id="${m.id}" data-v="${m.status==='ativo'?'bloqueado':'ativo'}" class="${m.status==='ativo'?'vermelho':'ouro'}">${{ativo:'Bloquear',pendente:'Aprovar',bloqueado:'Liberar'}[m.status]}</button><button data-a="excluirMot" data-id="${m.id}" aria-label="Excluir ${esc(m.nome)}">Excluir</button></div>`).join('')||'<p class="vazio">Nenhum motorista ainda.</p>'}</div></section>
 <section class="cartao grupo"><div class="linha topo"><h2>Setores</h2><button class="ouro" data-a="setor">Novo setor</button></div><div class="lista">${D.setores.map(s=>`<button class="item linha" data-a="setor" data-id="${s.id}"><div ${faixa(s.id)}><b>${esc(s.nome)}</b><small>${esc(motNome(s.motorista_id))}</small></div><span class="et">Editar</span></button>`).join('')}</div></section>
 ${e.rota_junta===undefined?'':`<section class="cartao grupo"><div class="linha topo"><h2>Rota</h2></div><form id="frota"><fieldset class="opcoes"><legend>Quando o motorista tem mais de um setor</legend>${opcao('junta','1','Tudo junto','Um botão só. O app vai para a casa mais perto, de qualquer setor dele.',e.rota_junta)}${opcao('junta','','Um setor por vez','O motorista escolhe o setor antes de iniciar.',!e.rota_junta)}</fieldset><fieldset class="opcoes"><legend>Quando termina a última casa</legend>${opcao('vaivem','','Volta para a primeira','Repete na mesma ordem: 1, 2, 3 e depois 1, 2, 3.',!e.rota_vaivem)}${opcao('vaivem','1','Vai e volta','Retorna pela casa anterior: 1, 2, 3 e depois 2, 1.',e.rota_vaivem)}</fieldset><button class="ouro">Salvar</button></form></section>`}
 <section class="cartao grupo g3"><div class="linha topo"><h2>Empresa</h2></div><form id="femp"><label>Nome<input name="nome" value="${esc(e.nome)}" minlength="2" maxlength="80" required></label>${e.documento?`<p class="suave">${e.documento.length===11?'CPF':'CNPJ'} ${esc(verDoc(e.documento))}</p>`:''}<label>Distância para marcar a casa por GPS (metros)<input name="raio" type="number" min="15" max="150" value="${e.raio_m}" required></label><label>Distância para a ronda manual (metros)<input name="man" type="number" min="30" max="500" value="${e.raio_manual_m??150}" required></label><label>Limite de pausa (minutos)<input name="lim" type="number" min="5" max="240" value="${e.limite_pausa_min}" required></label><button class="ouro">Salvar</button></form></section>${demo?'':'<section class="cartao grupo" id="bk"></section><button data-a="novaSenha">Trocar senha</button><button data-a="sair">Sair</button>'}`;
 if(!demo)cartaoBackup();
 if($('#frota'))$('#frota').onsubmit=ev=>{ev.preventDefault();const f=ev.target;tentar(async()=>{await rpc('dono_rota',{p_junta:!!f.junta.value,p_vaivem:!!f.vaivem.value});avisar('Salvo. Os motoristas recebem a mudança sozinhos.');await telaDono()},f.querySelector('.ouro'))};
 $('#femp').onsubmit=ev=>{ev.preventDefault();const f=ev.target;tentar(async()=>{await rpc('dono_empresa',{p_nome:f.nome.value,p_raio:+f.raio.value,p_limite:+f.lim.value});if(+f.man.value!==(e.raio_manual_m??150))await rpc('dono_raio_manual',{p_metros:+f.man.value});avisar('Salvo');await telaDono()},f.querySelector('.ouro'))};
}

// ───────── janelas e botões ─────────
const dias=v=>Array.from({length:28},(_,i)=>`<option ${i+1===v?'selected':''}>${i+1}</option>`).join('');
const abrir=h=>{folha.innerHTML=`<div role="dialog" aria-modal="true">${h}<button data-a="fechar">Fechar</button></div>`;folha.querySelector('h2')?.setAttribute('tabindex','-1');folha.querySelector('h2')?.focus()};
let campoCartao=null;
const emAnalise=()=>abrir('<h2>Pagamento em análise</h2><p>O Mercado Pago está conferindo seu cartão. Não pague de novo: a confirmação aparece aqui quando sair.</p>');
const carregarMp=()=>window.MercadoPago?Promise.resolve():new Promise((ok,no)=>{const x=document.createElement('script');x.src='https://sdk.mercadopago.com/js/v2';x.onload=ok;x.onerror=()=>{x.remove();no(Error('Não consegui abrir o Mercado Pago. Confira a internet.'))};document.head.append(x)});
const fechar=()=>{if(campoCartao){try{campoCartao.unmount()}catch{}campoCartao=null}if($('#mapaPonto')&&folha.contains($('#mapaPonto'))){mapa?.remove();mapa=null}folha.innerHTML=''};
const linkConvite=c=>location.origin+location.pathname+'?convite='+c;
const A={
 fechar(){const m=!mapa||folha.contains($('#mapaPonto'));fechar();if(m&&D)return trocarDono()},
 trocaLogin:b=>telaLogin(!!b.dataset.v),
 async esqueci(){const e=$('#login').email;if(!e.reportValidity())return;const r=await sb.auth.resetPasswordForEmail(e.value.trim(),{redirectTo:location.origin+location.pathname});if(r.error)throw Error('Não consegui enviar agora. Tente mais tarde.');avisar('Se houver uma conta, o link chega no e-mail.')},
 async sair(){if(fila.length){await enviar();if(fila.length)throw Error('Há registros guardados no celular. Conecte à internet antes de sair.')}desligarGps();desligarSos();try{const s=temPush()&&await(await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();if(s){await rpc('remover_aparelho',{p_endereco:s.endpoint});await s.unsubscribe()}}catch{}await Arquivo.limpar(usuario.id).catch(()=>{});eu=undefined;modoMot=false;clearInterval(cicloRota);barraModos();await sb.auth.signOut({scope:'local'});guarda.por('rota:'+usuario.id,null);guarda.por('perfil:'+usuario.id,null);guarda.por('usuario',null);usuario=null;R=D=null;pedidoD++;ultVivo.em=0;casaC=null;telaLogin(false)},
 aqui:()=>seletor.aqui(),
 async recarregar(){await telaMotorista();avisar('Casas atualizadas')},
 iniciar(b){const um=b.dataset.id,ss=um?[um]:R.setores.map(s=>s.id);R.rota={id:uuid(),setor_id:ss[0],setores:ss,inicio:new Date().toISOString(),pausa:null,feitas:{},volta:1,volta_desde:null};dentro.clear();registrar({id:R.rota.id,tipo:'iniciar',setor_id:ss[0],...(um?{}:{todos:true}),em:R.rota.inicio});desenharMotorista();ligarGps()},
 pausar(){abrir(`<h2>Motivo da pausa</h2>${['Banheiro','Jantar','Abastecer','Problema na moto'].map(m=>`<button class="grande" data-a="pausa" data-v="${m}">${m}</button>`).join('')}`)},
 pausa(b){fechar();const p={id:uuid(),motivo:b.dataset.v,inicio:new Date().toISOString()};R.rota.pausa=p;registrar({id:p.id,tipo:'pausar',rota_id:R.rota.id,motivo:p.motivo,em:p.inicio});desligarGps();desenharMotorista()},
 retomar(){const p=R.rota.pausa;R.rota.pausa=null;registrar({tipo:'retomar',rota_id:R.rota.id,pausa_id:p.id});desenharMotorista();ligarGps()},
 encerrar(){const f=proximas().length;abrir(`<h2>Encerrar a rota?</h2><p>${f?`Nesta volta, ${f===1?'falta 1 casa':`faltam ${f} casas`}.`:'Seu turno termina aqui.'}</p><button class="grande ouro" data-a="encerra">Encerrar rota</button>`)},
 pular(){const f=proximas().length;abrir(`<h2>Começar outra volta?</h2><p>${f===1?'Falta 1 casa':`Faltam ${f} casas`} nesta volta. O dono verá que a volta ficou incompleta.</p><button class="grande ouro" data-a="pula">Começar outra volta</button>`)},
 pula(){fechar();const n=novaVolta(new Date().toISOString());atualizarMotorista();avisar(`Começando a volta ${n+1}.`)},
 encerra(){fechar();const id=R.rota.id;R.rota=null;registrar({tipo:'encerrar',rota_id:id});desligarGps();desenharMotorista()},
 manual(){const l=perto(),m=R.raio_manual??150,px=!fresca()&&Date.now()-Math.max(pos?.em||0,gpsDesde)>60000&&proximas()[0];
  // Sem GPS, além das que estão por perto, vale a próxima casa do caminho. O dono vê que foi sem GPS.
  if(px)return abrir(`<h2>Sem GPS</h2><p>Você está em qual casa?</p>${[px,...(l||[]).filter(c=>c.id!==px.id)].slice(0,12).map(c=>`<button class="grande" data-a="aceite" data-id="${c.id}">${esc(c.endereco)}</button>`).join('')}<p class="suave">Só confirme se estiver em frente à casa. O dono vê que esta ronda foi feita sem GPS.</p>`);
  abrir(!l?'<h2>Ainda não sei onde você está</h2><p>Espere o GPS achar sua posição e tente de novo.</p>':l.length?`<h2>Em qual casa você está?</h2><p class="suave">Casas a até ${m} m. Fica marcado como manual para o dono.</p>${l.slice(0,12).map(c=>`<button class="grande" data-a="aceite" data-id="${c.id}">${esc(c.endereco)} (${Math.round(c.d)} m)</button>`).join('')}`:`<h2>Nenhuma casa por perto</h2><p>Não há casa sem ronda a até ${m} m de você. Chegue mais perto e tente de novo.</p>`)},
 aceite(b){const c=R.casas.find(c=>c.id===b.dataset.id);fechar();if(fresca()&&dist(pos,c)>(R.raio_manual??150))return avisar(`O GPS voltou e mostra você a ${Math.round(dist(pos,c))} m desta casa. Chegue mais perto.`);marcar(c,'manual');atualizarMotorista();avisar('Ronda manual registrada')},
 ocorrencia(){const l=casasOcorrencia();if(!l.length)return avisar('Chegue mais perto da casa');
  abrir(`<h2>O que aconteceu?</h2><form id="foc"><label>Casa<select name="casa">${l.slice(0,12).map(c=>`<option value="${c.id}">${esc(c.endereco)} (${Math.round(c.d)} m)</option>`).join('')}</select></label><label>Ocorrência<select name="tipo" required><option value="">Escolha</option>${Object.entries(OCS).map(x=>`<option value="${x[0]}">${x[1]}</option>`).join('')}</select></label><label>Detalhe (opcional)<input name="obs" maxlength="200" placeholder="Ex.: portão da garagem"></label><p class="suave" id="avOc"></p><button class="ouro grande">Avisar o cliente</button></form>`);
  const f=$('#foc'),ver=()=>{const c=l.find(c=>c.id===f.casa.value);f.obs.required=f.tipo.value==='outro';f.obs.minLength=f.tipo.value==='outro'?3:0;$('#avOc').textContent=(GRAVE.includes(f.tipo.value)?'Se houver perigo, não entre: ligue 190 e use o SOS. ':'')+(c.app?'O aviso vai só para o cliente. O dono vê nos registros.':'Este cliente ainda não usa o app e não será avisado. Fica nos registros do dono: se for urgente, ligue para a equipe.')};f.onchange=ver;ver();
  f.onsubmit=e=>{e.preventDefault();tentar(async()=>{if(!fresca())throw Error('Espere o GPS achar sua posição e tente de novo');const c=l.find(c=>c.id===f.casa.value);registrar({tipo:'ocorrencia',rota_id:R.rota.id,cliente_id:c.id,ocorrencia:f.tipo.value,obs:f.obs.value.trim(),lat:pos.lat,lng:pos.lng});fechar();avisar(!demo&&!navigator.onLine?'Sem internet: o aviso sai quando a conexão voltar':c.app?'Ocorrência enviada para o cliente':'Ocorrência guardada nos registros')})}},
 async casaM(b){casaM=b.dataset.id;scrollTo(0,0);await telaMorador()},
 outraCasa(){telaOutraCasa()},
 async aceitarCasa(){const v=conviteM;if(v.tipo==='cliente')return telaOutraCasa(v.c,v.empresa);await rpc('entrar_casa',{p_codigo:v.c,p_documento:null});conviteM=null;const tinha=casasM.map(c=>c.id);casasM=await opcional('minhas_casas')||[];casaM=casasM.find(c=>!tinha.includes(c.id))?.id||casaM;avisar('Casa adicionada');await telaMorador()},
 verOc(b){abrirOc(ocs.find(o=>o.id===b.dataset.id))},
 async ocVista(b){await rpc('ocorrencia_vista',{p_id:b.dataset.id});fechar();const o=ocs.find(x=>x.id===b.dataset.id);if(o)o.vista=true;pintarOcs();const n=ocs.find(x=>!x.vista);if(n)abrirOc(n)},
 simular(b){b.disabled=true;b.textContent='Moto andando';const alvo=()=>{const l=proximas();return l.find(c=>c.id===destino)||l[0]};let p=pos||{lat:Demo.centro[0]+.004,lng:Demo.centro[1]};clearInterval(simula);
  simula=setInterval(()=>{const a=alvo();if(!a||R.rota?.pausa){clearInterval(simula);simula=null;return}const v=trilha?.id===a.id&&trilha.pts.find((q,i)=>i>0&&dist(p,{lat:q[0],lng:q[1]})>3),b=v?{lat:v[0],lng:v[1]}:a,d=dist(p,b),k=d?Math.min(1,28/d):1;p={lat:p.lat+(b.lat-p.lat)*k,lng:p.lng+(b.lng-p.lng)*k};novaPosicao({...p,precisao:8})},450)},
 verMoto(b){const k=motos?.get(b.dataset.id);if(!k)return avisar('Posição não disponível: motorista em pausa ou sem sinal');mapa.setView(k.getLatLng(),18);$('#mapaVivo').scrollIntoView({block:'nearest'})},
 aba(b){if(b.dataset.v!==aba)buscaCli='';aba=b.dataset.v;scrollTo(0,0);return trocarDono()},
 filtro(b){filtroSetor=b.dataset.v;donoClientes()},dias(b){fReg.dias=b.dataset.v;return donoRegistros(demo||semArquivo)},
 convidar(b){const t=b.dataset.v,l=linkConvite(D.empresa['codigo_'+t]);mostrarLink(t==='motorista'?'Convidar motorista':'Convidar clientes',t==='motorista'?'Quem abrir o link pede acesso, e você aprova.':'Mande no grupo dos moradores. Cada cadastro passa pela sua aprovação.',l)},
 async copiar(b){try{await navigator.clipboard.writeText(b.dataset.v);avisar('Copiado')}catch{avisar('Segure o texto para copiar')}},
 abaM(b){abaM=b.dataset.v;scrollTo(0,0);return trocarMorador()},
 async copiarPix(b){const k=conta.cobrancas.find(k=>k.id===b.dataset.id),t=codigoPix(conta.pix,k.valor);try{await navigator.clipboard.writeText(t);avisar('Código copiado. Cole no app do seu banco.')}catch{abrir(`<h2>Código Pix</h2><p>Segure o texto para copiar.</p><p class="link">${esc(t)}</p>`)}},
 async pagarCartao(b){
  const id=b.dataset.id,r=await servidor('mp-cartao',{cobranca_id:id,acao:'preparar'});
  if(r.pago){avisar('Esta mensalidade já está paga');return telaMorador()}if(r.analise)return emAnalise();
  if(demo)return avisar('Na demonstração, o cartão não abre');
  await carregarMp();
  abrir(`<h2>Pagar ${reais(r.valor)} no cartão</h2><p class="suave"><small>À vista, em campos seguros do Mercado Pago. O app não vê nem guarda o número do cartão.</small></p><div id="cartaoMp"><p class="vazio">Abrindo…</p></div><p class="txmal" id="erroCartao" role="alert"></p>`);
  const erro=t=>{const e=$('#erroCartao');if(e){e.textContent=t;e.scrollIntoView({block:'nearest'})}};
  campoCartao=await new MercadoPago(r.chave,{locale:'pt-BR'}).bricks().create('cardPayment','cartaoMp',{
   initialization:{amount:r.valor/100,payer:{email:r.email}},
   customization:{paymentMethods:{types:{excluded:['debit_card']},minInstallments:1,maxInstallments:1},visual:{hideFormTitle:true}},
   callbacks:{onReady(){$('#cartaoMp .vazio')?.remove()},onError(e){if(e?.type==='critical')erro('Não consegui abrir os campos do cartão. Tente de novo ou pague por Pix.')},
    async onSubmit(f){erro('');try{
      const x=await servidor('mp-cartao',{cobranca_id:id,acao:'pagar',dados:{token:f.token,bandeira:f.payment_method_id,documento:f.payer?.identification}});
      fechar();if(x.pago)avisar('Pagamento confirmado. Obrigado!');else emAnalise();await telaMorador();
     }catch(e){erro(e instanceof SemRede?'A internet caiu durante o pagamento. Volte em Pagamentos e confira antes de tentar de novo.':e.message);throw e}}}});},
 async pagarMp(b){
  const id=b.dataset.id,r=await servidor('mp-pix',{cobranca_id:id});if(r.analise)return emAnalise();if(r.pago){avisar('Esta mensalidade já está paga');return telaMorador()}
  abrir(`<h2>Pagar ${reais(r.valor)} por Pix</h2><p>1. Copie o código.<br>2. No app do banco, escolha Pix copia e cola.<br>3. Volte aqui: a confirmação aparece sozinha.</p><button class="ouro grande" data-a="copiar" data-v="${esc(r.codigo)}">Copiar código Pix</button><p class="link">${esc(r.codigo)}</p><p class="suave" id="esperaPix" role="status">Aguardando o pagamento…</p>`);
  const fim=Date.now()+20*6e4;let ocupado=false;
  const ver=async()=>{if(!$('#esperaPix')||Date.now()>fim)return parar();if(ocupado||document.hidden)return;ocupado=true;
   try{const x=await servidor('mp-pix',{cobranca_id:id});if(x.pago&&$('#esperaPix')){parar();fechar();avisar('Pagamento confirmado. Obrigado!');await telaMorador()}}catch{}finally{ocupado=false}};
  const t=setInterval(ver,demo?1500:5000),parar=()=>{clearInterval(t);document.removeEventListener('visibilitychange',ver)};document.addEventListener('visibilitychange',ver)},
 async mpConectar(){const r=await servidor('mp-conectar');if(demo){avisar('Conectado (demonstração)');return telaDono()}if(!String(r.url).startsWith('https://auth.mercadopago.com/'))throw Error('Endereço inesperado do Mercado Pago');location.href=r.url},
 mpSair(){abrir('<h2>Desconectar o Mercado Pago?</h2><p>Os próximos pagamentos voltam para a sua chave Pix, com baixa manual. Quem já copiou um código ainda pode pagar, e aí você dá baixa.</p><button class="grande vermelho" data-a="mpSairJa">Desconectar</button>')},
 async mpSairJa(){await rpc('dono_mp_desconectar');fechar();avisar('Mercado Pago desconectado');await telaDono()},
 jaPaguei(b){const k=conta.cobrancas.find(k=>k.id===b.dataset.id);abrir(`<h2>Já pagou ${reais(k.valor)}?</h2><p>A empresa vai receber seu aviso e conferir o pagamento no banco.</p><button class="ouro grande" data-a="paguei" data-id="${k.id}">Sim, já paguei</button>`)},
 async paguei(b){await rpc('informar_pagamento',{p_id:b.dataset.id});fechar();avisar('Aviso enviado');await telaMorador()},
 filtroCob(b){filtroCob=b.dataset.v;donoPagamentos();porSuspensa();$('.fichas .on')?.scrollIntoView({block:'nearest',inline:'nearest'})},
 valorGeral(){const n=Object.entries(F.clientes).filter(([,v])=>v.valor!=null||v.dia!=null).length;abrir(`<h2>Mensalidade para todos</h2><form id="fval"><label>Valor (R$)<input name="valor" inputmode="decimal" value="${emCampo(F.valor)}" placeholder="60,00" required></label><label>Dia do vencimento<select name="dia">${dias(F.dia)}</select></label>${n?`<label class="marca"><input type="checkbox" name="todos"><span>Trocar também ${n===1?'o cliente que tem':`os ${n} clientes que têm`} valor ou dia próprio</span></label>`:''}<p class="suave"><small>Vale para as mensalidades que ainda não venceram. As pagas e as atrasadas não mudam.</small></p><button class="ouro grande">Salvar para todos</button></form>`);
  $('#fval').onsubmit=e=>{e.preventDefault();const f=e.target;tentar(async()=>{await rpc('dono_mensalidade_geral',{p_valor:centavos(f.valor.value),p_dia:+f.dia.value,p_todos:!!f.todos?.checked});fechar();avisar('Mensalidade salva');await telaDono()},f.querySelector('.ouro'))}},
 pix(){const p=F.pix,T=[['cpf','CPF'],['cnpj','CNPJ'],['telefone','Celular'],['email','E-mail'],['aleatoria','Chave aleatória']];abrir(`<h2>Pix para receber</h2><form id="fpix"><label>Tipo da chave<select name="tipo">${T.map(x=>`<option value="${x[0]}" ${x[0]===p.tipo?'selected':''}>${x[1]}</option>`).join('')}</select></label><label>Chave Pix<input name="chave" value="${esc(p.chave)}" maxlength="77" required></label><label>Nome de quem recebe<input name="nome" value="${esc(p.nome)}" minlength="2" maxlength="25" required></label><label>Cidade<input name="cidade" value="${esc(p.cidade)}" minlength="2" maxlength="15" required></label><p class="suave"><small>Os clientes veem essa chave e o nome. Depois de salvar, faça um Pix de teste pelo código e confira se cai na sua conta.</small></p><button class="ouro grande">Salvar</button></form>`);
  $('#fpix').onsubmit=e=>{e.preventDefault();const f=e.target;tentar(async()=>{await rpc('dono_pix',{p_tipo:f.tipo.value,p_chave:chavePix(f.tipo.value,f.chave.value),p_nome:semAcento(f.nome.value),p_cidade:semAcento(f.cidade.value)});fechar();avisar('Pix salvo');await telaDono()},f.querySelector('.ouro'))}},
 cob(b){const k=F.cobrancas.find(k=>k.id===b.dataset.id),c=D.clientes.find(c=>c.id===k.cliente_id),ab=k.status==='aberta'||k.status==='informada',tel=(c.telefone||'').replace(/\D/g,''),bt=(v,t,cl='',f='')=>`<button class="grande ${cl}" data-a="baixa" data-id="${k.id}" data-v="${v}" data-f="${f}">${t}</button>`;
  abrir(`<h2>${k.status==='informada'?'Conferir recebimento':esc(c.nome)}</h2>${k.status==='informada'?`<p>${esc(c.nome)}</p>`:''}<p>${mesBr(k.mes)}: <b>${reais(k.valor)}</b>, vence dia ${dataBr(k.vence)}</p>${k.status==='informada'?'<p>O cliente avisou que pagou. Confira no seu banco antes de dar baixa.</p>':''}${ab?bt('pagar','Recebi por Pix','ouro','pix')+bt('pagar','Recebi em dinheiro','forte','dinheiro')+(k.status==='informada'?bt('reabrir','Não recebi','vermelho'):'')+(tel.length>=10?`<a class="bt" target="_blank" rel="noopener" href="https://wa.me/${tel.length<=11?'55'+tel:tel}?text=${encodeURIComponent(`Olá, ${c.nome.split(' ')[0]}! A mensalidade de ${mesBr(k.mes).toLowerCase()} da ${D.empresa.nome}, no valor de ${reais(k.valor)}, ${k.vence<F.hoje?'venceu':'vence'} dia ${dataBr(k.vence)}. Você pode pagar pelo app, na aba Pagamentos.`)}">Lembrar no WhatsApp</a>`:'')+bt('dispensar','Dispensar este mês'):bt('reabrir',k.status==='paga'?'Desfazer baixa':'Cobrar de novo')}`)},
 async baixa(b){await rpc('dono_cobranca',{p_id:b.dataset.id,p_acao:b.dataset.v,p_forma:b.dataset.f||null});fechar();avisar({pagar:'Pagamento registrado',reabrir:'Mensalidade em aberto',dispensar:'Mensalidade dispensada'}[b.dataset.v]);await telaDono()},
 linkCasa(b){const c=D.clientes.find(x=>x.id===b.dataset.id);fechar();mostrarLink('Link de '+c.nome,'Envie só para este morador. O link vale uma vez e abre os dados desta casa.',linkConvite(c.codigo))},
 cliente(b){const c=D.clientes.find(x=>x.id===b.dataset.id),n=c||{nome:'',telefone:'',endereco:'',setor_id:filtroSetor||D.setores[0]?.id,status:'ativo'};
  mapa?.remove();mapa=null;abrir(`<h2>${c?c.status==='pendente'?'Aprovar cliente':'Editar cliente':'Cadastrar casa'}</h2><form id="fcli"><label>Nome<input name="nome" value="${esc(n.nome)}" minlength="2" maxlength="80" required></label><label>Telefone<input name="tel" type="tel" maxlength="30" value="${esc(n.telefone)}"></label>${campoDoc(n.documento)}<label>Setor<select name="setor" required><option value="">Escolha</option>${D.setores.map(s=>`<option value="${s.id}" ${s.id===n.setor_id?'selected':''}>${esc(s.nome)}</option>`).join('')}</select></label>${F?`<div class="dupla"><label>Mensalidade (R$)<input name="valor" inputmode="decimal" value="${emCampo(F.clientes[c?.id]?.valor)}" placeholder="${F.valor==null?'Ex.: 60,00':'Padrão: '+emCampo(F.valor)}"></label><label>Dia do vencimento<select name="dia"><option value="">Padrão: dia ${F.dia}</option>${dias(F.clientes[c?.id]?.dia)}</select></label></div><p class="suave"><small>Deixe vazio para usar o valor de todos. Use 0 para isento.</small></p>`:''}${campoMapa(n.endereco)}<button class="ouro grande">${c?.status==='pendente'?'Aprovar':c?.status==='inativo'?'Salvar e reativar':'Salvar'}</button></form>${c?.codigo&&c.status==='ativo'?`<button data-a="linkCasa" data-id="${c.id}">Link para o morador</button>`:''}${c&&c.status!=='inativo'?`<button class="vermelho" data-a="desativar" data-id="${c.id}">${c.status==='pendente'?'Recusar':'Desativar cliente'}</button>`:''}${c?`<button class="vermelho" data-a="excluirCli" data-id="${c.id}">Excluir cliente</button>`:''}`);
  seletor=escolherPonto('mapaPonto',c&&{lat:c.lat,lng:c.lng});ligarCep($('#fcli'));
  $('#fcli').onsubmit=e=>{e.preventDefault();const f=e.target,p=seletor.get();tentar(async()=>{if(!p)throw Error('Marque a casa no mapa');const doc=documento(f.doc.value);const valor=F?centavos(f.valor.value):null,dv=F&&f.dia.value?+f.dia.value:null,antes=new Set(D.clientes.map(x=>x.id));await rpc('dono_cliente',{p_id:c?.id||null,p_nome:f.nome.value,p_telefone:f.tel.value,p_endereco:enderecoDe(f),p_lat:p.lat,p_lng:p.lng,p_setor:f.setor.value||null,p_status:'ativo',p_documento:doc});
   if(F){const velho=F.clientes[c?.id]||{valor:null,dia:null};if(valor!==velho.valor||dv!==velho.dia){const id=c?.id||(await rpc('dono_dados')).clientes.find(x=>!antes.has(x.id))?.id;if(id)await rpc('dono_cliente_mensalidade',{p_cliente:id,p_valor:valor,p_dia:dv})}}
   fechar();avisar(c?.status==='pendente'?'Cliente aprovado':'Salvo');await telaDono()},f.querySelector('.ouro'))}},
 excluirCli(b){const c=D.clientes.find(x=>x.id===b.dataset.id),ab=(F?.cobrancas||[]).filter(k=>k.cliente_id===c.id&&k.status==='aberta');mapa?.remove();mapa=null;
  abrir(`<h2>Excluir ${esc(c.nome)}?</h2><p>Ele perde o acesso ao app e a casa sai da rota. Telefone e CPF são apagados.</p>${ab.length?`<p><b>${ab.length===1?'1 mensalidade em aberto será dispensada':`${ab.length} mensalidades em aberto serão dispensadas`} (${reais(ab.reduce((s,k)=>s+k.valor,0))}).</b></p>`:''}<p class="suave">As rondas e os pagamentos já feitos continuam no histórico, com o nome e o endereço. Se ele puder voltar, use Desativar.</p><div class="dupla"><button data-a="fechaCli">Cancelar</button><button class="vermelho" data-a="excluirCli2" data-id="${c.id}">Continuar</button></div>`)},
 excluirCli2(b){const c=D.clientes.find(x=>x.id===b.dataset.id);abrir(`<h2>Tem certeza?</h2><p>Excluir <b>${esc(c.nome)}</b> tira tudo dele do app. Para voltar, só pelo backup da pasta ou com um cadastro novo.</p><button class="vermelho grande" data-a="excluirCli3" data-id="${c.id}">Sim, excluir de vez</button><button class="grande" data-a="fechaCli">Não excluir</button>`)},
 async excluirCli3(b){await rpc('dono_excluir_cliente',{p_id:b.dataset.id});fechar();avisar('Cliente excluído');await telaDono()},
 async fechaCli(){fechar();await trocarDono()},
 async desativar(b){if(!b.dataset.certo){b.dataset.certo=1;b.dataset.t=b.textContent;b.textContent=b.classList.contains('curto')?'Confirmar':'Toque de novo para confirmar';setTimeout(()=>{delete b.dataset.certo;b.textContent=b.dataset.t},4000);return}const c=D.clientes.find(x=>x.id===b.dataset.id);await rpc('dono_cliente',{p_id:c.id,p_nome:c.nome,p_telefone:c.telefone,p_endereco:c.endereco,p_lat:c.lat,p_lng:c.lng,p_setor:c.setor_id,p_status:'inativo',p_documento:null});fechar();avisar(c.status==='ativo'?'Cliente desativado e fora da rota. O histórico continua guardado.':'Cadastro recusado');await telaDono()},
 async reativar(b){const c=D.clientes.find(x=>x.id===b.dataset.id);if(!c.setor_id)return A.cliente(b);await rpc('dono_cliente',{p_id:c.id,p_nome:c.nome,p_telefone:c.telefone,p_endereco:c.endereco,p_lat:c.lat,p_lng:c.lng,p_setor:c.setor_id,p_status:'ativo',p_documento:null});avisar('Cliente ativo e de volta à rota');await telaDono()},
 async motorista(b){if(b.dataset.v==='bloqueado'&&!b.dataset.certo){b.dataset.certo=1;b.textContent='Confirmar';return avisar('Bloquear encerra a rota aberta e tira o motorista dos setores.')}await rpc('dono_motorista',{p_id:b.dataset.id,p_status:b.dataset.v});await(b.dataset.id===eu?.id?iniciar():telaDono())},
 sos(){const at=alertas.find(a=>a.meu);if(at)return abrirSos(at.id);abrir(`<h2>Pedir ajuda à equipe</h2><p class="suave">O dono e todos os motoristas recebem sua mensagem e sua localização, mesmo se você estiver em pausa.</p><form id="fsos"><label>O que aconteceu?<textarea name="msg" rows="3" maxlength="300" required placeholder="Ex.: furou o pneu"></textarea></label><div class="fichas">${['Furou o pneu','Moto quebrou','Acidente','Preciso de apoio'].map(m=>`<button type="button" data-a="fraseSos" data-v="${m}">${m}</button>`).join('')}</div><button class="perigo grande">Enviar SOS</button></form><p class="suave"><small>Em emergência com risco de vida, ligue 190 (polícia), 192 (SAMU) ou 193 (bombeiros).</small></p>`);
  $('#fsos').onsubmit=e=>{e.preventDefault();const m=e.target.msg.value.trim();if(!m)return;e.target.querySelector('.perigo').disabled=true;onde().then(q=>{sosPendente={id:uuid(),mensagem:m,lat:q?.lat??null,lng:q?.lng??null};if(!demo)guarda.por('sos:'+usuario.id,sosPendente);fechar();return mandarSos()})}},
 fraseSos(b){const t=$('#fsos').msg;t.value=b.dataset.v;t.focus()},verSos:b=>abrirSos(b.dataset.id),
 async modo(b){const v=b.dataset.v;if((v==='motorista')===modoMot)return;guarda.por('modo:'+usuario.id,v);scrollTo(0,0);await iniciar()},
 tambem(){abrir('<h2>Também sou motorista</h2><form id="ftam"><label>Seu nome<input name="nome" minlength="2" maxlength="80" autocomplete="name" required></label><label>Telefone<input name="tel" type="tel" maxlength="30" autocomplete="tel" required></label><p class="suave">Depois, escolha em Setores quais são os seus. Os outros motoristas veem seu nome e telefone se você pedir SOS.</p><button class="ouro grande">Ativar</button></form>');
  $('#ftam').onsubmit=e=>{e.preventDefault();const f=e.target;tentar(async()=>{await rpc('dono_tambem_motorista',{p_nome:f.nome.value,p_telefone:f.tel.value});fechar();avisar('Pronto. Agora escolha seus setores e troque de modo no topo.');await iniciar()},f.querySelector('.ouro'))}},
 excluirMot(b){const m=D.motoristas.find(x=>x.id===b.dataset.id);abrir(`<h2>Excluir ${esc(m.nome)}?</h2><p>Ele perde o acesso ao app, sai dos setores e a rota aberta é encerrada. Telefone e CPF são apagados.</p><p class="suave">As rondas já feitas continuam nos registros, com o nome dele. Se for só por um tempo, use Bloquear.</p><div class="dupla"><button data-a="fechar">Cancelar</button><button class="vermelho" data-a="excluirMot2" data-id="${m.id}">Continuar</button></div>`)},
 excluirMot2(b){const m=D.motoristas.find(x=>x.id===b.dataset.id);abrir(`<h2>Tem certeza?</h2><p>Excluir <b>${esc(m.nome)}</b> não tem como desfazer. Para voltar, ele precisa de um convite novo.</p><button class="vermelho grande" data-a="excluirMot3" data-id="${m.id}">Sim, excluir de vez</button><button class="grande" data-a="fechar">Não excluir</button>`)},
 async excluirMot3(b){const meu=b.dataset.id===eu?.id;await rpc('dono_excluir_motorista',{p_id:b.dataset.id});fechar();avisar('Motorista excluído');await(meu?iniciar():telaDono())},
 async pasta(b){const v=b.dataset.v;await Arquivo.escolher(usuario.id);if(v==='cadastro'){await arquivar();return telaDono()}if(v==='ajustes'){await arquivar();avisar('Pasta trocada. O backup já está nela.');return cartaoBackup()}await donoRegistros()},
 async backup(b){const v=b.dataset.v;
  if(v==='nao'){const x=await rpc('dono_backup',{p_hash:null}),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(x.dados)],{type:'application/json'}));a.download=`backup-ronda-certa-${new Date().toLocaleDateString('en-CA')}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);return}
  if(v==='sem')await Arquivo.escolher(usuario.id);if(v==='pedir')await Arquivo.liberar(usuario.id);
  if(await opcional('dono_backup',{p_hash:null})===null)throw Error('Falta rodar o SQL novo no Supabase');await arquivar();avisar('Backup salvo na pasta');await cartaoBackup()},
 async restaurar(){const l=await Arquivo.copias(usuario.id,D.empresa).catch(()=>[]);
  abrir(`<h2>Restaurar backup</h2><p>Traz de volta clientes, setores e mensalidades que faltam. Nada do que está no app é apagado ou trocado.</p>${l.length?`<label>Cópias na pasta<select id="bkc">${l.map(n=>`<option value="${esc(n)}">${n.slice(7,17).split('-').reverse().join('/')}${n.includes('antes')?`, antes das ${n.slice(24,26)}:${n.slice(26,28)}`:''}</option>`).join('')}</select></label><button class="ouro" data-a="verCopia">Ver o que volta</button>`:''}<label>${l.length?'Ou escolha um arquivo':'Escolha o arquivo do backup'}<input type="file" id="bkf" accept=".json,application/json"></label>`);
  $('#bkf').onchange=ev=>tentar(async()=>{let x;try{x=JSON.parse(await ev.target.files[0].text())}catch{throw Error('Este arquivo não é um backup do Ronda Certa')}await A.previa(x)})},
 async verCopia(){await A.previa(await Arquivo.abrirCopia(usuario.id,D.empresa,$('#bkc').value))},
 async previa(x){const r=await rpc('dono_restaurar',{p_dados:x,p_ver:true}),q=(n,a,b)=>`<li>${n} ${n===1?a:b}</li>`;bkAberto=x;
  abrir(r.clientes+r.setores?`<h2>Restaurar agora?</h2><p>Vai voltar para o app:</p><ul>${q(r.clientes,'cliente','clientes')}${q(r.setores,'setor','setores')}${q(r.mensalidades,'mensalidade','mensalidades')}</ul><p class="suave">Motorista excluído não volta sozinho: ele precisa de um convite novo. Morador que tinha login entra de novo pelo link da casa.</p><button class="ouro" data-a="restaurarJa">Restaurar</button>`:'<h2>Nada para restaurar</h2><p>Tudo o que está nessa cópia já está no app.</p>')},
 async restaurarJa(){const r=await rpc('dono_restaurar',{p_dados:bkAberto,p_ver:false});bkAberto=null;fechar();avisar(`Voltaram ${r.clientes} clientes e ${r.setores} setores`);await telaDono()},
 async liberarPasta(){await Arquivo.liberar(usuario.id);await donoRegistros()},
 baixarReg(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([Arquivo.planilha([...registrosVistos].reverse())],{type:'text/csv'}));a.download=`registros-ronda-${fReg.dias}-dias.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)},
 async irSos(b){await rpc('responder_sos',{p_id:b.dataset.id});await verSos();avisar('A equipe sabe que você está indo');abrirSos(b.dataset.id)},
 async fimSos(b){await rpc('encerrar_sos',{p_id:b.dataset.id});fechar();avisar('SOS encerrado');await verSos()},
 async ativarPush(){if(await Notification.requestPermission()!=='granted'){pintarPush();throw Error('Sem a permissão, o alerta só aparece com o app aberto')}
  const{chave}=await servidor('sos',{acao:'chave'}),k=Uint8Array.from(atob(chave.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0)),g=(await navigator.serviceWorker.ready).pushManager;
  await(await g.getSubscription())?.unsubscribe();await guardarPush(await g.subscribe({userVisibleOnly:true,applicationServerKey:k}));pushLigado=true;pintarPush();avisar('Alertas ativados neste aparelho')},
 setor(b){const s=D.setores.find(x=>x.id===b.dataset.id),comCor=D.setores.some(x=>x.cor)||!D.setores.length,cor=s?corSetor(s.id):Object.keys(CORES).find(k=>!D.setores.some(x=>x.cor===k))||'#5c6b73';abrir(`<h2>${s?'Editar setor':'Novo setor'}</h2><form id="fset"><label>Nome do setor<input name="nome" value="${esc(s?.nome)}" placeholder="Bairro ou nome do motorista" maxlength="60" required></label><label>Motorista responsável<select name="mot"><option value="">Nenhum</option>${D.motoristas.filter(m=>m.status==='ativo').map(m=>`<option value="${m.id}" ${m.id===s?.motorista_id?'selected':''}>${esc(m.nome)}</option>`).join('')}</select></label>${comCor?`<fieldset class="cores"><legend>Cor do setor</legend>${Object.entries(cor&&!CORES[cor]?{[cor]:'Atual',...CORES}:CORES).map(([k,n])=>`<label style="--cor:${k}"><input type="radio" name="cor" value="${k}" ${k===cor?'checked':''} required><span>${n}</span></label>`).join('')}</fieldset>`:''}<button class="ouro grande">Salvar</button></form>`);
  $('#fset').onsubmit=e=>{e.preventDefault();const f=e.target;tentar(async()=>{await rpc('dono_setor',{p_id:s?.id||null,p_nome:f.nome.value,p_motorista:f.mot.value||null,...(comCor?{p_cor:f.cor.value}:{})});fechar();await telaDono()},f.querySelector('.ouro'))}},
 papel(b){papel=b.dataset.v;return iniciar()}
};
function mostrarLink(t,d,l){abrir(`<h2>${esc(t)}</h2><p class="suave">${d}</p><p class="link">${esc(l)}</p><div class="dupla"><button class="ouro" data-a="copiar" data-v="${esc(l)}">Copiar link</button><a class="bt forte" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(l)}">WhatsApp</a></div>${demo?'<p class="suave"><small>Na demonstração este link não funciona.</small></p>':''}`)}
document.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(b)tentar(async()=>A[b.dataset.a](b))});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&folha.innerHTML)tentar(async()=>A.fechar())});
addEventListener('online',()=>enviar());addEventListener('offline',rede);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&vigia!=null)telaAcesa()});

// ───────── início ─────────
let papel='dono';
function limpar(){desligarSos();desligarMorador();clearInterval(ciclo);ciclo=null;clearInterval(cicloRota);cicloRota=null;if(!emDobro())desligarGps();mapa?.remove();mapa=null;nav.innerHTML='';fechar();document.body.classList.remove('noite')}
// ── dono que também faz ronda: um login, dois modos ──
let eu,modoMot=false,cicloRota=null;
const emDobro=()=>eu?.status==='ativo'&&!!R?.rota&&!R.rota.pausa,comoSinal=()=>modoMot?{p_como:'motorista'}:undefined;
function barraModos(){$('#demo').innerHTML=eu?.status==='ativo'?`<div class="fichas" role="group" aria-label="Modo do app"><button data-a="modo" data-v="dono" class="${modoMot?'':'on'}">Painel do dono</button><button data-a="modo" data-v="motorista" class="${modoMot?'on':''}">Motorista${!modoMot&&emDobro()?' (rota andando)':''}</button></div>`:''}
// No painel, a rota aberta continua marcando as casas.
function rotaPorTras(){
 clearInterval(cicloRota);cicloRota=null;if(modoMot||eu?.status!=='ativo')return;
 if(!R){R=guarda.ler('rota:'+usuario.id);fila=guarda.ler(chave(),[])}if(!emDobro())return;
 ligarGps();cicloRota=setInterval(()=>{if(!emDobro())return clearInterval(cicloRota);enviar();baterGps()},15000);
}
async function iniciar(){
 limpar();D=null;
 if(demo){$('#demo').innerHTML=`<p style="max-width:608px;margin:0 auto 4px"><small>Demonstração com dados inventados. Ver como:</small></p><div class="fichas">${[['dono','Dono'],['motorista','Motorista'],['cliente','Morador']].map(x=>`<button data-a="papel" data-v="${x[0]}" class="${papel===x[0]?'on':''}">${x[1]}</button>`).join('')}</div>`;await({dono:telaDono,motorista:telaMotorista,cliente:telaMorador})[papel]();if(papel!=='cliente')ligarSos(papel);return}
 if(!usuario){eu=undefined;modoMot=false;barraModos();return telaLogin()}
 let p;try{p=await rpc('meu_perfil');guarda.por('perfil:'+usuario.id,p)}catch(e){p=e instanceof SemRede&&guarda.ler('perfil:'+usuario.id);if(!p)throw e}
 if(!p.papel){if(guarda.ler('fila:'+usuario.id)){fila=[];guarda.por('fila:'+usuario.id,null);guarda.por('rota:'+usuario.id,null)}return telaCadastro()}if(p.papel!=='cliente'||p.status!=='ativo')guarda.por('convite',null);
 if(p.falta_documento&&navigator.onLine)return telaDocumento(p);
 if(p.papel!=='dono'&&p.status!=='ativo'){tela.innerHTML=`<h1>${p.status==='pendente'?'Cadastro enviado':'Acesso desativado'}</h1><p>${p.status==='pendente'?'A empresa de ronda precisa aprovar seu cadastro.':'Fale com a empresa de ronda.'}</p><button class="ouro" data-a="tentarDeNovo">Verificar de novo</button><button data-a="sair">Sair</button>`;
  ciclo=setInterval(async()=>{if(document.hidden)return;const x=await opcional('sinal').catch(()=>null);if(x&&x.p!==p.status)partir()},15000);return}
 eu=p.papel==='dono'?p.tambem:undefined;modoMot=eu?.status==='ativo'&&guarda.ler('modo:'+usuario.id)==='motorista';
 if(p.papel==='dono'&&eu?.status!=='ativo'&&(R||fila.length)){desligarGps();R=null;fila=[];guarda.por('fila:'+usuario.id,null);guarda.por('rota:'+usuario.id,null)}
 if(modoMot){barraModos();ligarSos('motorista');return telaMotorista()}
 rotaPorTras();barraModos();
 if(p.papel!=='cliente')ligarSos(p.papel);
 return({dono:telaDono,motorista:telaMotorista,cliente:telaMorador})[p.papel]();
}
A.tentarDeNovo=()=>partir();
function telaDocumento(p){tela.innerHTML=`<h1>Complete seu cadastro</h1><p class="suave">Agora o CPF ou CNPJ é obrigatório. É só uma vez.</p><form class="cartao" id="fdoc">${campoDoc('',p.papel==='dono'?'Use o CNPJ da empresa. Se ainda não tiver, use seu CPF.':'Só a empresa de ronda vê esse número.')}<button class="ouro grande">Salvar</button></form><button data-a="sair">Sair</button>`;
 $('#fdoc').onsubmit=e=>{e.preventDefault();const f=e.target;tentar(async()=>{await rpc('completar_documento',{p_documento:documento(f.doc.value)});await iniciar()},f.querySelector('.ouro'))}}
// O link do e-mail vale uma vez só. Se venceu, explica e já deixa pedir outro.
function telaLinkVencido(){limpar();tela.innerHTML=`<h1>Esse link não vale mais</h1><p>Ele venceu, já foi usado ou é de um e-mail antigo. Peça outro e abra só o e-mail mais novo, uma vez.</p><form class="cartao" id="login"><label>E-mail<input name="email" type="email" autocomplete="email" required></label><button class="ouro grande">Enviar outro link</button></form><button data-a="tentarDeNovo">Voltar ao app</button>`;$('#login').onsubmit=e=>{e.preventDefault();tentar(()=>A.esqueci(),e.target.querySelector('.ouro'))}}
A.novaSenha=()=>telaNovaSenha();
function telaNovaSenha(){limpar();tela.innerHTML='<h1>Nova senha</h1><form class="cartao" id="ns"><label>Nova senha<input name="senha" type="password" minlength="8" autocomplete="new-password" required></label><button class="ouro grande">Salvar senha</button></form><button data-a="tentarDeNovo">Voltar</button>';$('#ns').onsubmit=e=>{e.preventDefault();tentar(async()=>{const r=await sb.auth.updateUser({password:e.target.senha.value});if(r.error)throw Error('Não consegui trocar a senha. Peça outro link.');avisar('Senha trocada');await iniciar()})}}
const partir=()=>iniciar().catch(e=>{tela.innerHTML=`<h1>Não abriu</h1><p>${esc(e.message)}</p><button class="ouro" data-a="tentarDeNovo">Tentar de novo</button>${demo||!usuario?'':'<button data-a="sair">Sair</button>'}`});
(async()=>{
 if(demo)return partir();
 const q=new URLSearchParams(location.search),c=q.get('convite'),mp=q.get('mp');if(c)guarda.por('convite',c);
 if(mp){aba='pagamentos';setTimeout(()=>avisar({ok:'Mercado Pago conectado',cancelado:'Conexão cancelada',expirado:'A conexão expirou. Tente de novo.'}[mp]||'Não consegui conectar. Tente de novo.'),1200)}
 if(c||mp){history.replaceState(null,'',location.pathname+location.hash)}
 await new Promise((ok,no)=>{const s=document.createElement('script');s.src='lib/supabase.js';s.onload=ok;s.onerror=no;document.head.append(s)});
 sb=supabase.createClient(CONFIG.url,CONFIG.chave);let recuperar=/type=recovery/.test(location.hash);const vencido=/error_code=|error=/.test(location.hash);
 sb.auth.onAuthStateChange((ev,s)=>{if(s){usuario=s.user;guarda.por('usuario',{id:s.user.id})}if(ev==='PASSWORD_RECOVERY'){recuperar=true;setTimeout(telaNovaSenha)}});
 const{data,error}=await sb.auth.getSession();usuario=data.session?.user||null;
 // Sem internet e com a sessão vencida: segue com os dados guardados; a fila só sai quando o login voltar.
 if(usuario)guarda.por('usuario',{id:usuario.id});else if(!navigator.onLine||(error&&/fetch|network|retry/i.test(error.name+error.message)))usuario=guarda.ler('usuario');
 if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
 if(vencido){history.replaceState(null,'',location.pathname);return telaLinkVencido()}
 if(!recuperar)partir();
})().catch(()=>{tela.innerHTML='<h1>Não abriu</h1><p>Confira a internet e abra o app de novo.</p>'});
}
