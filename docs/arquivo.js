// Registros guardados no aparelho do dono: uma cópia no navegador, para abrir rápido e sem internet,
// e uma planilha por dia na pasta que ele escolheu. O servidor só guarda 1 dia: a pasta é o arquivo permanente.
const Arquivo=(()=>{
 const pode='showDirectoryPicker'in window;let bd=null,rodando=null;
 const abrirBd=()=>bd??=new Promise((ok,no)=>{const q=indexedDB.open('ronda-registros',1);q.onupgradeneeded=()=>q.result.createObjectStore('x');q.onsuccess=()=>ok(q.result);q.onerror=()=>{bd=null;no(q.error)}});
 const faz=async(modo,f)=>{const b=await abrirBd();return new Promise((ok,no)=>{const t=b.transaction('x',modo),q=f(t.objectStore('x'));t.oncomplete=()=>ok(q?.result);t.onerror=t.onabort=()=>no(t.error)})};
 const ler=k=>faz('readonly',s=>s.get(k)),por=(k,v)=>faz('readwrite',s=>s.put(v,k)),tirar=k=>faz('readwrite',s=>s.delete(k)),chaves=u=>faz('readonly',s=>s.getAllKeys(IDBKeyRange.bound(u+':dia:',u+':dia:~')));
 async function estado(u){if(!pode)return'nao';const p=await ler(u+':pasta');if(!p)return'sem';try{return await p.queryPermission({mode:'readwrite'})==='granted'?'ok':'pedir'}catch{return'sem'}}
 async function escolher(u){let p;try{p=await window.showDirectoryPicker({id:'ronda',mode:'readwrite',startIn:'downloads'})}catch(e){if(e.name==='AbortError')throw Error('Escolha uma pasta para continuar');throw Error('Não consegui usar essa pasta. Crie uma pasta nova dentro de Downloads e escolha ela.')}
  await por(u+':pasta',p);for(const k of await chaves(u)){const d=await ler(k);await por(k,{...d,salvo:null,aqui:null})}}
 async function liberar(u){const p=await ler(u+':pasta');if(!p||await p.requestPermission({mode:'readwrite'})!=='granted')throw Error('Toque em permitir para salvar os registros na pasta')}
 const nome=async u=>(await ler(u+':pasta'))?.name||'';
 const T={gps:'Ronda pelo GPS',manual:'Ronda manual',inicio:'Iniciou a rota',fim:'Encerrou a rota',pausa:'Pausou',retorno:'Voltou da pausa',volta:'Terminou uma volta',sos:'Pediu SOS',ocorrencia:'Ocorrência'};
 // Aspas, e apóstrofo em texto que a planilha poderia ler como fórmula.
 const cel=v=>{v=String(v??'').replace(/\s+/g,' ');if(/^[=+\-@]/.test(v))v="'"+v;return'"'+v.replace(/"/g,'""')+'"'};
 const dh=(d,o)=>d?new Date(d).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',...o}):'';
 const planilha=l=>'\ufeff'+['Data;Hora;Registro;Endereço ou detalhe;Motorista;Setor;Recebido em',...l.map(x=>[dh(x.em,{dateStyle:'short'}),dh(x.em,{timeStyle:'medium'}),T[x.tipo]||x.tipo,x.detalhe,x.motorista,x.setor,x.recebida?dh(x.recebida,{dateStyle:'short',timeStyle:'medium'}):''].map(cel).join(';'))].join('\r\n');
 // Junta duas listas do mesmo dia sem perder nem repetir registro.
 function unir(a,b){
  const soma=l=>{const n=new Map(),m=new Map();for(const x of l){const c=new Date(x.em).getTime()+'|'+x.tipo+'|'+x.motorista_id,k=(n.get(c)||0)+1;n.set(c,k);m.set(c+'|'+k,x)}return m};
  return[...new Map([...soma(a),...soma(b)]).values()].sort((x,y)=>new Date(x.em)-new Date(y.em));
 }
 async function gravar(p,nome,t){const a=await p.getFileHandle(nome,{create:true}),w=await a.createWritable();await w.write(t);await w.close()}
 const nomes=async p=>{const s=new Set();for await(const k of p.keys())s.add(k);return s};
 async function rodar(u,rpc){
  const ult=await ler(u+':em'),dias=ult?Math.min(31,Math.max(8,Math.ceil((Date.now()-ult)/864e5)+8)):31,res=await rpc('dono_registros_resumo',{p_dias:dias});
  // srv = quantos havia no servidor da última vez. O servidor apaga o que já foi salvo: aqui nunca diminui.
  for(const dia of Object.keys(res).sort()){
   const k=u+':dia:'+dia,t=await ler(k),srv=t?.srv??t?.l.length;if(t&&srv===res[dia]){if(t.srv==null)await por(k,{...t,srv});continue}let l=null;
   if(t?.l.length&&srv<res[dia]){const n=await rpc('dono_registros_dia',{p_dia:dia,p_desde:new Date(new Date(t.l.at(-1).em).getTime()).toISOString()}),c=unir(t.l,n);if(c.length-t.l.length===res[dia]-srv)l=c}
   l??=unir(t?.l||[],await rpc('dono_registros_dia',{p_dia:dia,p_desde:null}));await por(k,{l,srv:res[dia],salvo:t?.salvo===l.length?t.salvo:null,aqui:t?.aqui});
  }
  await por(u+':em',Date.now());
 }
 // Uma pasta por empresa: planilhas para abrir no Excel e, em "dados", a cópia que o app sabe ler de volta.
 async function abrirPastas(u,e){
  const p=await ler(u+':pasta'),fim=`(${e.id.slice(0,4)})`;let n=[...await nomes(p)].find(x=>x.endsWith(fim));
  n??=(e.nome.replace(/[^\p{L}\d _-]/gu,' ').replace(/\s+/g,' ').trim().slice(0,40)||'Empresa')+' '+fim;
  const c=await p.getDirectoryHandle(n,{create:true});return{c,d:await c.getDirectoryHandle('dados',{create:true})};
 }
 // Devolve true só quando tudo está mesmo na pasta.
 let salvando=null;
 const salvar=(u,e)=>salvando??=(async()=>{try{return await salvarJa(u,e)}finally{salvando=null}})();
 async function salvarJa(u,e){
  if(await estado(u)!=='ok')return false;
  try{
   const{c,d}=await abrirPastas(u,e),cs=await nomes(c),ds=await nomes(d),csv=x=>`registros-${x}.csv`,json=x=>`registros-${x}.json`;
   const local=new Set();for(const k of await chaves(u)){const dia=k.slice(-10),t=await ler(k);
    // Já tinha sido salvo aqui e o dono apagou a planilha: some do programa também.
    if(t.aqui===c.name&&!cs.has(csv(dia))){await tirar(k);if(ds.has(json(dia))){await d.removeEntry(json(dia));ds.delete(json(dia))}continue}
    local.add(dia);if(t.aqui===c.name&&t.salvo===t.l.length&&ds.has(json(dia)))continue;
    let l=t.l;if(ds.has(json(dia)))l=unir(await lerJson(d,json(dia)),l);
    await gravar(d,json(dia),JSON.stringify(l));await gravar(c,csv(dia),planilha(l));await por(k,{...t,l,srv:t.srv??t.l.length,salvo:l.length,aqui:c.name});
   }
   // Dias que só existem na pasta (computador novo ou conta que saiu e voltou).
   for(const n of ds){const dia=n.match(/^registros-(\d{4}-\d\d-\d\d)\.json$/)?.[1];if(!dia||local.has(dia)||!cs.has(csv(dia)))continue;const l=await lerJson(d,n);if(l.length)await por(u+':dia:'+dia,{l,srv:-1,salvo:l.length,aqui:c.name})}
   if(e.backup)await copiar(u,c,d,cs,ds,e.backup);
   return true;
  }catch(x){if(x.name==='NotFoundError'){await tirar(u+':pasta');throw Error('A pasta dos registros não existe mais. Escolha outra.')}throw Error('Não consegui salvar na pasta. Feche a planilha se ela estiver aberta e tente de novo.')}
 }
 // Backup geral: planilhas para ler e uma cópia por dia em "dados", para restaurar. Guarda as 60 mais novas.
 const ehBk=n=>/^backup-\d{4}-\d\d-\d\d.*\.json$/.test(n),hoje=()=>new Date().toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'});
 async function copiar(u,c,d,cs,ds,b){
  const pl=planilhasBackup(b.dados),nb=`backup-${hoje()}.json`,sit=await ler(u+':bk'),mudou=sit?.hash!==b.hash||sit?.aqui!==c.name;
  for(const[n,t]of Object.entries(pl))if(mudou||!cs.has(n))await gravar(c,n,t);
  if(mudou||!ds.has(nb)){
   // Sumiu cliente ou setor desde a última cópia de hoje: guarda a anterior também.
   if(ds.has(nb)){const v=await lerBackup(d,nb),q=x=>x.clientes.filter(k=>k.status!=='excluido').length+x.setores.length;if(v&&q(v)>q(b.dados)){const n=`backup-${hoje()}-antes-${new Date().toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo'}).replace(/:/g,'')}.json`;await gravar(d,n,JSON.stringify(v));ds.add(n)}}
   await gravar(d,nb,JSON.stringify(b.dados));ds.add(nb);
   for(const n of[...ds].filter(ehBk).sort().reverse().slice(60))await d.removeEntry(n);
  }
  await por(u+':bk',{...b,aqui:c.name,em:Date.now()});
 }
 async function lerBackup(d,n){try{const x=JSON.parse(await(await(await d.getFileHandle(n)).getFile()).text());return x?.app==='ronda-certa'&&Array.isArray(x.clientes)&&Array.isArray(x.setores)?x:null}catch{return null}}
 const situacao=u=>ler(u+':bk');
 async function copias(u,e){if(await estado(u)!=='ok')return[];const{d}=await abrirPastas(u,e);return[...await nomes(d)].filter(ehBk).sort().reverse()}
 async function abrirCopia(u,e,n){const x=await lerBackup((await abrirPastas(u,e)).d,n);if(!x)throw Error('Esta cópia está danificada. Escolha outra.');return x}
 const doc=d=>d.length===11?d.replace(/(.{3})(.{3})(.{3})(.{2})/,'$1.$2.$3-$4'):d.replace(/(.{2})(.{3})(.{3})(.{4})(.{2})/,'$1.$2.$3/$4-$5');
 function planilhasBackup(b){
  const di=v=>(v/100).toFixed(2).replace('.',','),dt=v=>v?v.slice(0,10).split('-').reverse().join('/'):'',set=Object.fromEntries(b.setores.map(s=>[s.id,s.nome])),mot=Object.fromEntries(b.motoristas.map(m=>[m.id,m.nome])),cli=Object.fromEntries(b.clientes.map(c=>[c.id,c]));
  return{
   'clientes.csv':tabela([['Nome','Telefone','CPF ou CNPJ','Endereço','Setor','Situação','Mensalidade','Dia do vencimento','Latitude','Longitude'],...b.clientes.filter(c=>c.status!=='excluido').map(c=>[c.nome,c.telefone,c.documento?doc(c.documento):'',c.endereco,set[c.setor_id],{ativo:'Ativo',pendente:'Aguardando',inativo:'Desativado'}[c.status],di(c.valor??b.empresa.mensalidade_centavos??0),c.dia??b.empresa.vencimento_dia,String(c.lat).replace('.',','),String(c.lng).replace('.',',')])]),
   'setores.csv':tabela([['Setor','Motorista','Casas'],...b.setores.map(s=>[s.nome,mot[s.motorista_id],b.clientes.filter(c=>c.setor_id===s.id&&c.status==='ativo').length])]),
   'motoristas.csv':tabela([['Nome','Telefone','CPF ou CNPJ','Situação'],...b.motoristas.map(m=>[m.nome,m.telefone,m.documento?doc(m.documento):'',{ativo:'Ativo',pendente:'Aguardando',bloqueado:'Bloqueado',excluido:'Excluído'}[m.status]])]),
   'mensalidades.csv':tabela([['Mês','Cliente','Endereço','Valor','Vencimento','Situação','Pago em','Forma'],...b.mensalidades.map(k=>[dt(k.mes).slice(3),cli[k.cliente_id]?.nome,cli[k.cliente_id]?.endereco,di(k.valor),dt(k.vence),{aberta:'Em aberto',informada:'Cliente avisou que pagou',paga:'Paga',dispensada:'Dispensada'}[k.status],dh(k.paga_em,{dateStyle:'short'}),{pix:'Pix',dinheiro:'Dinheiro',outro:'Outro',mercadopago:'Mercado Pago'}[k.forma]])])};
 }
 async function lerJson(d,n){try{const l=JSON.parse(await(await(await d.getFileHandle(n)).getFile()).text());return Array.isArray(l)?l.filter(x=>x&&x.em&&x.tipo):[]}catch{return[]}}
 const tabela=l=>'\ufeff'+l.map(x=>x.map(cel).join(';')).join('\r\n');
 const sincronizar=(u,rpc)=>rodando??=(async()=>{try{await rodar(u,rpc)}finally{rodando=null}})();
 async function lista(u,dias){const de=Date.now()-dias*864e5,l=[];for(const k of(await chaves(u)).reverse()){if(new Date(k.slice(-10)+'T23:59:59-03:00').getTime()<de)break;l.push(...(await ler(k)).l.filter(x=>new Date(x.em).getTime()>=de).reverse())}return l}
 // Ao sair da conta, a cópia do navegador é apagada. As planilhas e a escolha da pasta ficam: ela só muda em Ajustes.
 async function limpar(u){for(const k of await chaves(u))await tirar(k);for(const x of[':em',':cli',':bk'])await tirar(u+x)}
 return{pode,estado,escolher,liberar,nome,sincronizar,salvar,lista,limpar,planilha,tabela,unir,situacao,copias,abrirCopia};
})();
