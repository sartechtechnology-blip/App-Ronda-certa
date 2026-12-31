// Modo demonstração: imita o servidor com dados inventados, só na memória.
window.Demo=(()=>{
 const id=()=>crypto.randomUUID?crypto.randomUUID():'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(+c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>+c/4).toString(16));
 const ha=m=>new Date(Date.now()-m*6e4).toISOString(),c0=[-23.55,-46.63],ruas=[];
 for(let i=0;i<6;i++){ruas.push([[c0[0]+i*.001,c0[1]],[c0[0]+i*.001,c0[1]+.0072]]);ruas.push([[c0[0],c0[1]+i*.00144],[c0[0]+.005,c0[1]+i*.00144]])}
 const m=[['Carlos','ativo'],['Renato','ativo'],['Diego','pendente']].map(x=>({id:id(),nome:x[0],status:x[1],telefone:'(11) 90000-0000',documento:'52998224725'}));
 const s=[['Jardim Norte',0],['Centro',1]].map(x=>({id:id(),nome:x[0],motorista_id:m[x[1]].id,cor:['#1f6fd6','#e07b00'][x[1]]}));
 const nomes=['Marina Alves','João Prado','Sônia Reis','Paulo Lima','Rita Melo','Caio Nunes','Bia Rocha','Hugo Dias','Lúcia Paz','Nilo Costa','Vera Luz','Ivo Santos','Ana Braga','Téo Ramos','Eva Pinto','Rui Mota'],vias=['Rua das Acácias','Rua dos Ipês','Rua das Palmeiras','Rua do Mercado'];
 const cl=nomes.map((nome,i)=>({id:id(),nome,documento:'52998224725',telefone:'(11) 90000-0000',endereco:`${vias[i>>2]}, ${20+(i%4)*34}`,lat:c0[0]+.00012+(3-(i>>2))*.001+.001,lng:c0[1]+.0006+(i%4)*.0017,setor_id:s[i<12?0:1].id,status:i===15?'pendente':'ativo',codigo:id().slice(0,12)}));
 cl[15].setor_id=null;
 const emp={nome:'Ronda Exemplo',documento:'11222333000181',raio_m:40,raio_manual_m:150,rota_junta:true,rota_vaivem:false,limite_pausa_min:40,codigo_cliente:'demo-cliente',codigo_motorista:'demo-motorista'};
 const ocs=[{id:id(),c:cl[0].id,tipo:'portao',nome:'Portão aberto',obs:'Portão da garagem',em:ha(190),vista:true,endereco:cl[0].endereco}];
 const deles=r=>{const l=s.filter(x=>x.motorista_id===r.m).map(x=>x.id);return l.length?l:[r.s]};
 const rotas=[{id:id(),m:m[1].id,s:s[1].id,inicio:ha(95),fim:null,pausa:null}];
 const rondas=[[12,60,'gps'],[13,41,'gps']].map(x=>({id:id(),rota:rotas[0].id,c:cl[x[0]].id,em:ha(x[1]),modo:x[2]}));
 const velha={id:id(),m:m[0].id,s:s[0].id,inicio:ha(1500),fim:ha(1200),pausa:null};rotas.push(velha);
 cl.slice(0,8).forEach((c,i)=>rondas.push({id:id(),rota:velha.id,c:c.id,em:ha(1480-i*14),modo:i%5===3?'manual':'gps'}));
 const log=[];const reg=(r,tipo,em,detalhe='')=>log.push({rota:r.id,em,tipo,detalhe});
 reg(rotas[0],'pausa',ha(38),'Jantar');reg(rotas[0],'retorno',ha(16),'Jantar');
 rotas.forEach(r=>{reg(r,'inicio',r.inicio);if(r.fim)reg(r,'fim',r.fim);if(r.pausa)reg(r,'pausa',r.pausa.inicio,r.pausa.motivo)});
 const acha=(l,i)=>l.find(x=>x.id===i);
 // mensalidades
 const hojeD=()=>{const h=new Date();return new Date(h-h.getTimezoneOffset()*6e4).toISOString().slice(0,10)},mesMais=(n,di)=>{const h=new Date(),x=new Date(Date.UTC(h.getFullYear(),h.getMonth()+n,di));return x.toISOString().slice(0,10)};
 const fin={valor:6000,dia:10,pix:{tipo:'email',chave:'pix@exemplo.com',nome:'RONDA EXEMPLO',cidade:'SAO PAULO'}},proprio={[cl[4].id]:{valor:9000,dia:null},[cl[7].id]:{valor:0,dia:null}},cob=[];
 const vale=c=>proprio[c.id]?.valor??fin.valor,diaDe=c=>proprio[c.id]?.dia??fin.dia,prox=c=>mesMais(new Date().getDate()>diaDe(c)?1:0,diaDe(c));
 const emDia=()=>cl.forEach(c=>{const v=prox(c),k=cob.find(k=>k.c===c.id&&k.status==='aberta'&&k.vence>=hojeD());if(c.status!=='ativo'||!vale(c)){if(k)cob.splice(cob.indexOf(k),1);return}
  if(k){k.valor=vale(c);k.vence=v;k.mes=v.slice(0,8)+'01'}else if(!cob.some(k=>k.c===c.id&&k.mes.slice(0,7)===v.slice(0,7)))cob.push({id:id(),c:c.id,mes:v.slice(0,8)+'01',valor:vale(c),vence:v,status:'aberta'})});
 emDia();cl.filter(c=>c.status==='ativo'&&vale(c)).forEach((c,i)=>[1,2].forEach(n=>{const p=prox(c),x=new Date(p+'T12:00Z');x.setUTCMonth(x.getUTCMonth()-n);const v=x.toISOString().slice(0,10),paga=!(n===1&&(i===2||i===5));cob.push({id:id(),c:c.id,mes:v.slice(0,8)+'01',valor:vale(c),vence:v,status:n===1&&i===5?'informada':paga?'paga':'aberta',paga_em:paga?v+'T15:00:00Z':null,forma:paga?'pix':null})}));
 const verCob=k=>({id:k.id,cliente_id:k.c,mes:k.mes,valor:k.valor,vence:k.vence,status:k.status,paga_em:k.paga_em||null,forma:k.forma||null}),porVenc=(a,b)=>a.vence<b.vence?-1:1;
 const sos=[];let minha=null,mpLigado=false,pixEm={};const onde=r=>{if(r.m===m[0].id)return minha&&minha.rota===r.id?{lat:minha.lat,lng:minha.lng,ha_s:Math.floor((Date.now()-minha.t)/1000)}:null;const t=Date.now()/60000%2,k=t<1?t:2-t;return{lat:c0[0]+.001,lng:c0[1]+.0006+k*.005,ha_s:2}};
 const f={
  dono_financeiro(){emDia();return{...fin,hoje:hojeD(),recebido_mes:cob.filter(k=>k.status==='paga'&&k.paga_em.slice(0,7)===hojeD().slice(0,7)).reduce((t,k)=>t+k.valor,0),clientes:Object.fromEntries(cl.map(c=>[c.id,proprio[c.id]||{valor:null,dia:null}])),cobrancas:cob.map(verCob).sort(porVenc)}},
  dono_mensalidade_geral(a){fin.valor=a.p_valor;fin.dia=a.p_dia;if(a.p_todos)Object.keys(proprio).forEach(k=>delete proprio[k]);emDia()},
  dono_cliente_mensalidade(a){proprio[a.p_cliente]={valor:a.p_valor,dia:a.p_dia};emDia()},
  dono_pix(a){fin.pix={tipo:a.p_tipo,chave:a.p_chave,nome:a.p_nome,cidade:a.p_cidade}},
  dono_cobranca(a){const k=acha(cob,a.p_id);k.status={pagar:'paga',reabrir:'aberta',dispensar:'dispensada'}[a.p_acao];k.paga_em=a.p_acao==='pagar'?new Date().toISOString():null;k.forma=a.p_forma},
  minha_conta(){emDia();return{empresa:emp.nome,valor:vale(cl[0]),dia:diaDe(cl[0]),hoje:hojeD(),pix:fin.pix,cobrancas:cob.filter(k=>k.c===cl[0].id).map(verCob).sort(porVenc)}},
  informar_pagamento(a){acha(cob,a.p_id).status='informada'},
  enviar_sos(a){sos.push({id:a.p_id,quem:0,mensagem:a.p_mensagem,lat:a.p_lat,lng:a.p_lng,em:new Date().toISOString(),indo:[]});log.push({rota:velha.id,em:sos.at(-1).em,tipo:'sos',detalhe:a.p_mensagem});setTimeout(()=>{const x=acha(sos,a.p_id);if(x&&!x.indo.includes('Renato'))x.indo.push('Renato')},5000)},
  alertas_abertos(){const dono=document.querySelector('#demo .on')?.dataset.v==='dono';return sos.map(a=>({...a,nome:'Carlos',telefone:'',meu:!dono,pode_encerrar:true,respondi:a.indo.includes('Dono')}))},
  responder_sos(a){acha(sos,a.p_id).indo.push('Dono')},encerrar_sos(a){sos.splice(sos.findIndex(x=>x.id===a.p_id),1)},
  empresa_suspensa:()=>false,
  minhas_casas:()=>[],
  dono_rota(a){emp.rota_junta=a.p_junta;emp.rota_vaivem=a.p_vaivem},
  dono_excluir_cliente(a){acha(cl,a.p_id).status='excluido'},
  minhas_ocorrencias:()=>ocs.filter(o=>o.c===cl[0].id),
  ocorrencia_vista(a){acha(ocs,a.p_id).vista=true},
  sinal:()=>null,
  dono_excluir_motorista(a){f.dono_motorista({p_id:a.p_id,p_status:'bloqueado'});acha(m,a.p_id).status='excluido'},
  mp_situacao:()=>({conectado:mpLigado,desde:new Date().toISOString(),repetidos:[]}),dono_mp_desconectar(){mpLigado=false},
  dono_raio_manual(a){emp.raio_manual_m=a.p_metros},
  minha_posicao(a){minha={rota:a.p_rota,lat:a.p_lat,lng:a.p_lng,t:Date.now()}},
  dono_ao_vivo:()=>f.dono_dados().ao_vivo.map(v=>({...v,posicao:v.pausa?null:onde(rotas.find(r=>r.m===v.motorista_id&&!r.fim))})),
  minha_casa:()=>({nome:cl[0].nome,endereco:cl[0].endereco,status:'ativo',empresa:emp.nome,rondas:rondas.filter(r=>r.c===cl[0].id).map(r=>({em:r.em,modo:r.modo})).sort((a,b)=>b.em<a.em?-1:1)}),
  minha_rota(){const r=rotas.find(r=>r.m===m[0].id&&!r.fim),ss=s.filter(x=>x.motorista_id===m[0].id),fe={};if(r)rondas.filter(x=>x.rota===r.id).forEach(x=>{if(!fe[x.c]||fe[x.c]<x.em)fe[x.c]=x.em});
   return{nome:m[0].nome,empresa:emp.nome,raio:emp.raio_m,raio_manual:emp.raio_manual_m,limite_pausa:emp.limite_pausa_min,junta:emp.rota_junta,vaivem:emp.rota_vaivem,setores:ss,casas:cl.filter(c=>c.status==='ativo'&&ss.some(x=>x.id===c.setor_id)).map(c=>({...c,app:true})),rota:r?{id:r.id,setor_id:r.s,setores:deles(r),inicio:r.inicio,pausa:r.pausa,feitas:fe,volta:r.volta||1,volta_desde:r.desde||null}:null}},
  enviar_eventos:({p_eventos})=>p_eventos.map(e=>{const r=acha(rotas,e.rota_id);
   if(e.tipo==='iniciar'){const n={id:e.id,m:m[0].id,s:e.setor_id,inicio:e.em,fim:null,pausa:null};rotas.push(n);reg(n,'inicio',e.em)}
   if(e.tipo==='volta'){const de=r.desde||'',k=new Set(rondas.filter(x=>x.rota===r.id&&x.em>de).map(x=>x.c)).size;reg(r,'volta',e.em,`${k} de ${cl.filter(c=>deles(r).includes(c.setor_id)&&c.status==='ativo').length} casas`);r.volta=(r.volta||1)+1;r.desde=e.em}
   if(e.tipo==='pausar'){r.pausa={id:e.id,motivo:e.motivo,inicio:e.em};reg(r,'pausa',e.em,e.motivo)}
   if(e.tipo==='retomar'){reg(r,'retorno',e.em,r.pausa&&r.pausa.motivo);r.pausa=null}
   if(e.tipo==='encerrar'){r.fim=e.em;r.pausa=null;reg(r,'fim',e.em)}
   if(e.tipo==='ocorrencia'){const c=acha(cl,e.cliente_id),n={portao:'Portão aberto',porta:'Porta ou janela aberta',cachorro:'Cachorro do lado de fora',muro:'Pessoa pulou o muro',suspeito:'Pessoa ou veículo suspeito',alarme:'Barulho ou alarme tocando',outro:'Ocorrência'}[e.ocorrencia];ocs.unshift({id:e.id,c:c.id,tipo:e.ocorrencia,nome:n,obs:e.obs,em:e.em,vista:false,endereco:c.endereco});reg(r,'ocorrencia',e.em,n+(e.obs?': '+e.obs:'')+'. '+c.endereco)}
   if(e.tipo==='ronda')rondas.push({id:e.id,rota:r.id,c:e.cliente_id,em:e.em,modo:e.modo});return{id:e.id,ok:true}}),
  dono_dados:()=>({empresa:emp,setores:s,motoristas:m,clientes:cl,ao_vivo:rotas.filter(r=>!r.fim).map(r=>{const x=rondas.filter(x=>x.rota===r.id&&x.em>(r.desde||'')).sort((a,b)=>b.em<a.em?-1:1),u=x[0],c=u&&acha(cl,u.c);return{motorista_id:r.m,setor_id:r.s,setores:deles(r),inicio:r.inicio,volta:r.volta||1,casas:new Set(x.map(y=>y.c)).size,pausa:r.pausa,ultima:u?{em:u.em,lat:c.lat,lng:c.lng,endereco:c.endereco}:null}})}),
  dono_empresa(a){Object.assign(emp,{nome:a.p_nome,raio_m:a.p_raio,limite_pausa_min:a.p_limite})},
  dono_setor(a){const n={nome:a.p_nome,motorista_id:a.p_motorista,cor:a.p_cor};a.p_id?Object.assign(acha(s,a.p_id),n):s.push({id:id(),...n})},
  dono_motorista(a){acha(m,a.p_id).status=a.p_status;if(a.p_status==='bloqueado'){s.forEach(x=>{if(x.motorista_id===a.p_id)x.motorista_id=null});rotas.forEach(r=>{if(r.m===a.p_id&&!r.fim){r.fim=ha(0);r.pausa=null}})}},
  dono_cliente(a){if(a.p_status==='ativo'&&!a.p_setor)throw Error('Escolha o setor do cliente');const lim=t=>t.normalize('NFD').replace(/[^\w\s]/g,'').toLowerCase().trim(),dup=cl.find(c=>c.id!==a.p_id&&c.status!=='excluido'&&lim(c.endereco)===lim(a.p_endereco));if(dup)throw Error('Este endereço já está cadastrado para '+dup.nome+'.');const n={nome:a.p_nome,telefone:a.p_telefone,endereco:a.p_endereco,lat:a.p_lat,lng:a.p_lng,setor_id:a.p_setor,status:a.p_status};if(a.p_documento)n.documento=a.p_documento;a.p_id?Object.assign(acha(cl,a.p_id),n):cl.push({id:id(),codigo:id().slice(0,12),...n})},
  dono_registros(a){const l=[...log,...rondas.map(x=>({rota:x.rota,em:x.em,tipo:x.modo,detalhe:acha(cl,x.c).endereco}))],de=ha(a.p_dias*1440);
   return l.map(x=>({...x,r:acha(rotas,x.rota)})).filter(x=>x.em>=de&&(!a.p_motorista||x.r.m===a.p_motorista)&&(!a.p_setor||x.r.s===a.p_setor)).map(x=>({em:x.em,tipo:x.tipo,detalhe:x.detalhe,motorista:acha(m,x.r.m).nome,setor:acha(s,x.r.s).nome})).sort((a,b)=>b.em<a.em?-1:1)}
 };
 const servidor=async(n,a)=>{if(n==='sos')return{};if(n==='mp-conectar'){mpLigado=true;return{}}const k=acha(cob,a.cobranca_id);if(k.status==='paga')return{pago:true};if(n==='mp-cartao')return{};pixEm[k.id]??=Date.now();if(Date.now()-pixEm[k.id]>6000){k.status='paga';k.paga_em=new Date().toISOString();k.forma='mercadopago';return{pago:true}}return{codigo:'CODIGO-PIX-DE-DEMONSTRACAO',valor:k.valor}};
 // As mesmas ruas, cortadas nos cruzamentos, para o cálculo do caminho.
 const malha=[];for(let i=0;i<6;i++){const h=[0],v=[0];for(let j=0;j<6;j++){h.push([+(c0[0]+i*.001).toFixed(6),+(c0[1]+j*.00144).toFixed(6)]);v.push([+(c0[0]+j*.001).toFixed(6),+(c0[1]+i*.00144).toFixed(6)])}malha.push(h,v)}
 return{servidor,ruas,malha,centro:c0,rpc:async(n,a={})=>JSON.parse(JSON.stringify(f[n](a)??null))};
})();
