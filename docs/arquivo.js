// Registros guardados no aparelho do dono: uma cópia no navegador, para abrir rápido e sem internet,
// e uma planilha por dia na pasta que ele escolheu. Só baixa do servidor o que ainda não tem.
const Arquivo=(()=>{
 const pode='showDirectoryPicker'in window;let bd=null,rodando=null;
 const abrirBd=()=>bd??=new Promise((ok,no)=>{const q=indexedDB.open('ronda-registros',1);q.onupgradeneeded=()=>q.result.createObjectStore('x');q.onsuccess=()=>ok(q.result);q.onerror=()=>{bd=null;no(q.error)}});
 const faz=async(modo,f)=>{const b=await abrirBd();return new Promise((ok,no)=>{const t=b.transaction('x',modo),q=f(t.objectStore('x'));t.oncomplete=()=>ok(q?.result);t.onerror=t.onabort=()=>no(t.error)})};
 const ler=k=>faz('readonly',s=>s.get(k)),por=(k,v)=>faz('readwrite',s=>s.put(v,k)),tirar=k=>faz('readwrite',s=>s.delete(k)),chaves=u=>faz('readonly',s=>s.getAllKeys(IDBKeyRange.bound(u+':dia:',u+':dia:~')));
 async function estado(u){if(!pode)return'nao';const p=await ler(u+':pasta');if(!p)return'sem';try{return await p.queryPermission({mode:'readwrite'})==='granted'?'ok':'pedir'}catch{return'sem'}}
 async function escolher(u){let p;try{p=await window.showDirectoryPicker({id:'ronda',mode:'readwrite',startIn:'downloads'})}catch(e){if(e.name==='AbortError')throw Error('Escolha uma pasta para continuar');throw Error('Não consegui usar essa pasta. Crie uma pasta nova dentro de Downloads e escolha ela.')}
  await por(u+':pasta',p);for(const k of await chaves(u)){const d=await ler(k);if(d.salvo!=null)await por(k,{...d,salvo:null})}}
 async function liberar(u){const p=await ler(u+':pasta');if(!p||await p.requestPermission({mode:'readwrite'})!=='granted')throw Error('Toque em permitir para salvar os registros na pasta')}
 const nome=async u=>(await ler(u+':pasta'))?.name||'';
 const T={gps:'Ronda pelo GPS',manual:'Ronda manual',inicio:'Iniciou a rota',fim:'Encerrou a rota',pausa:'Pausou',retorno:'Voltou da pausa',volta:'Terminou uma volta',sos:'Pediu SOS',ocorrencia:'Ocorrência'};
 // Aspas, e apóstrofo em texto que a planilha poderia ler como fórmula.
 const cel=v=>{v=String(v??'').replace(/\s+/g,' ');if(/^[=+\-@]/.test(v))v="'"+v;return'"'+v.replace(/"/g,'""')+'"'};
 const dh=(d,o)=>d?new Date(d).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',...o}):'';
 const planilha=l=>'\ufeff'+['Data;Hora;Registro;Endereço ou detalhe;Motorista;Setor;Recebido em',...l.map(x=>[dh(x.em,{dateStyle:'short'}),dh(x.em,{timeStyle:'medium'}),T[x.tipo]||x.tipo,x.detalhe,x.motorista,x.setor,x.recebida?dh(x.recebida,{dateStyle:'short',timeStyle:'medium'}):''].map(cel).join(';'))].join('\r\n');
 async function gravar(p,dia,l){const a=await p.getFileHandle(`registros-${dia}.csv`,{create:true}),w=await a.createWritable();await w.write(planilha(l));await w.close()}
 async function rodar(u,rpc){
  const ult=await ler(u+':em'),dias=ult?Math.min(31,Math.max(8,Math.ceil((Date.now()-ult)/864e5)+8)):31,res=await rpc('dono_registros_resumo',{p_dias:dias});
  for(const dia of Object.keys(res).sort()){
   const t=await ler(u+':dia:'+dia);if(t?.l.length===res[dia])continue;let l=null;
   if(t?.l.length&&t.l.length<res[dia]){const ms=new Date(t.l.at(-1).em).getTime(),n=await rpc('dono_registros_dia',{p_dia:dia,p_desde:new Date(ms).toISOString()}),c=[...t.l.filter(x=>new Date(x.em).getTime()<ms),...n];if(c.length>=res[dia])l=c}
   l??=await rpc('dono_registros_dia',{p_dia:dia,p_desde:null});await por(u+':dia:'+dia,{l,salvo:null});
  }
  await por(u+':em',Date.now());
 }
 async function salvar(u){
  if(await estado(u)!=='ok')return;const p=await ler(u+':pasta');
  try{for(const k of await chaves(u)){const d=await ler(k);if(d.salvo===d.l.length)continue;await gravar(p,k.slice(-10),d.l);await por(k,{...d,salvo:d.l.length})}}
  catch(e){if(e.name==='NotFoundError'){await tirar(u+':pasta');throw Error('A pasta dos registros não existe mais. Escolha outra.')}throw Error('Não consegui salvar na pasta. Feche a planilha se ela estiver aberta e tente de novo.')}
 }
 const sincronizar=(u,rpc)=>rodando??=(async()=>{try{await rodar(u,rpc)}finally{rodando=null}})();
 async function lista(u,dias){const de=Date.now()-dias*864e5,l=[];for(const k of(await chaves(u)).reverse()){if(new Date(k.slice(-10)+'T23:59:59-03:00').getTime()<de)break;l.push(...(await ler(k)).l.filter(x=>new Date(x.em).getTime()>=de).reverse())}return l}
 // Ao sair da conta, a cópia do navegador é apagada. As planilhas da pasta ficam.
 async function limpar(u){for(const k of await chaves(u))await tirar(k);await tirar(u+':em');await tirar(u+':pasta')}
 return{pode,estado,escolher,liberar,nome,sincronizar,salvar,lista,limpar,planilha};
})();
