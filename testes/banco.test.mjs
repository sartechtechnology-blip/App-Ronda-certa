import { criarBanco, rpc, comoUsuario } from './banco.mjs';
import assert from 'assert/strict'; import { randomUUID as u } from 'crypto';
const db=await criarBanco(); let n=0;
const ok=(t)=>{n++;console.log('ok',t)}; const falha=async(p,re,t)=>{await assert.rejects(p,re,t);ok(t)};
const user=async()=>(await db.query('insert into auth.users default values returning id')).rows[0].id;
const [dono,dono2,mot,mot2,cli,cli2,casa]=await Promise.all(Array.from({length:7},user));
const R=(q,f,a)=>rpc(db,q,f,a);
await R(dono,'criar_empresa',{p_nome:'Ronda A'}); await R(dono2,'criar_empresa',{p_nome:'Ronda B'});
let A=await R(dono,'dono_dados'), B=await R(dono2,'dono_dados');
await falha(R(dono,'criar_empresa',{p_nome:'Outra'}),/já tem/,'uma conta, um cadastro');
assert.equal((await R(null,'convite_info',{p_codigo:A.empresa.codigo_motorista})).tipo,'motorista'); ok('convite sem login');
await falha(R(null,'meu_perfil'),/permission denied/,'visitante não usa outras funções');
await R(mot,'entrar_motorista',{p_codigo:A.empresa.codigo_motorista,p_nome:'Carlos',p_telefone:''});
await R(mot2,'entrar_motorista',{p_codigo:B.empresa.codigo_motorista,p_nome:'Outro',p_telefone:''});
await falha(R(cli,'entrar_cliente',{p_codigo:A.empresa.codigo_motorista,p_nome:'Marina',p_telefone:'',p_endereco:'Rua A, 1',p_lat:-23.5,p_lng:-46.6}),/inválido/,'convite errado recusado');
await R(cli,'entrar_cliente',{p_codigo:A.empresa.codigo_cliente,p_nome:'Marina',p_telefone:'',p_endereco:'Rua A, 1',p_lat:-23.5,p_lng:-46.6});
await R(cli2,'entrar_cliente',{p_codigo:B.empresa.codigo_cliente,p_nome:'Beto',p_telefone:'',p_endereco:'Rua B, 1',p_lat:-23.5,p_lng:-46.6});
await falha(R(mot,'minha_rota'),/sem acesso/,'motorista pendente não vê casas');
A=await R(dono,'dono_dados'); B=await R(dono2,'dono_dados');
const m=A.motoristas[0], s=A.setores[0], c=A.clientes[0], cB=B.clientes[0];
await falha(R(dono,'dono_motorista',{p_id:B.motoristas[0].id,p_status:'ativo'}),/não encontrado/,'dono não mexe em outra empresa');
await falha(R(mot,'dono_dados'),/só para o dono/,'motorista não vira dono');
await falha(R(cli,'dono_registros',{p_dias:7,p_motorista:null,p_setor:null}),/só para o dono/,'morador não vê registros gerais');
await R(dono,'dono_motorista',{p_id:m.id,p_status:'ativo'}); await R(dono2,'dono_motorista',{p_id:B.motoristas[0].id,p_status:'ativo'});
await falha(R(dono,'dono_setor',{p_id:s.id,p_nome:'X',p_motorista:B.motoristas[0].id}),/não está ativo/,'motorista de outra empresa recusado');
await R(dono,'dono_setor',{p_id:s.id,p_nome:'Jardim Norte',p_motorista:m.id});
const cl=(x,o)=>({p_id:x.id,p_nome:x.nome,p_telefone:'',p_endereco:x.endereco,p_lat:x.lat,p_lng:x.lng,p_setor:s.id,p_status:'ativo',...o});
await falha(R(dono,'dono_cliente',cl(c,{p_setor:B.setores[0].id})),/foreign key/,'setor de outra empresa recusado');
await R(dono,'dono_cliente',cl(c)); await R(dono,'dono_cliente',{...cl(c),p_id:null,p_nome:'Sônia',p_endereco:'Rua A, 9',p_lng:-46.602});
A=await R(dono,'dono_dados'); const son=A.clientes.find(x=>x.nome==='Sônia');
await R(casa,'entrar_casa',{p_codigo:son.codigo}); assert.equal((await R(casa,'minha_casa')).endereco,'Rua A, 9');
await falha(R(await user(),'entrar_casa',{p_codigo:son.codigo}),/inválido/,'convite da casa só vale uma vez');
let mr=await R(mot,'minha_rota'); assert.equal(mr.casas.length,2); assert.equal(mr.rota,null); ok('motorista vê as casas do setor');
const rota=u(), pausa=u(), r1=u(), h=x=>new Date(Date.now()-x*60000).toISOString();
const fila=[{id:rota,tipo:'iniciar',setor_id:s.id,em:h(60)},
 {id:r1,tipo:'ronda',rota_id:rota,cliente_id:c.id,modo:'gps',lat:-23.5001,lng:-46.6,em:h(50)},
 {id:u(),tipo:'ronda',rota_id:rota,cliente_id:son.id,modo:'gps',lat:-23.52,lng:-46.6,em:h(45)},
 {id:pausa,tipo:'pausar',rota_id:rota,motivo:'Jantar',em:h(40)},
 {id:u(),tipo:'retomar',rota_id:rota,pausa_id:pausa,em:h(20)},
 {id:u(),tipo:'ronda',rota_id:rota,cliente_id:cB.id,modo:'manual',em:h(10)}];
let res=await R(mot,'enviar_eventos',{p_eventos:fila});
assert.deepEqual(res.map(x=>x.ok),[true,true,true,true,true,false]); ok('fila sem internet aceita; casa de outra empresa recusada');
res=await R(mot,'enviar_eventos',{p_eventos:fila.slice(0,5)}); assert(res.every(x=>x.ok));
assert.equal((await db.query('select count(*)::int n from rondas')).rows[0].n,2); assert.equal((await db.query('select count(*)::int n from pausas')).rows[0].n,1); ok('reenvio não duplica');
const mc=await R(cli,'minha_casa'); assert.equal(mc.rondas.length,1); assert.equal(mc.rondas[0].modo,'gps'); assert.deepEqual(Object.keys(mc.rondas[0]).sort(),['em','modo']); ok('morador vê só a casa dele, sem posição');
assert.equal((await R(casa,'minha_casa')).rondas[0].modo,'manual'); ok('GPS longe da casa vira manual');
res=await R(mot2,'enviar_eventos',{p_eventos:[{id:u(),tipo:'encerrar',rota_id:rota,em:h(0)}]}); assert.equal(res[0].ok,false); ok('outro motorista não mexe na rota');
A=await R(dono,'dono_dados'); assert.equal(A.ao_vivo[0].casas,2); assert.equal(A.ao_vivo[0].pausa,null); ok('painel ao vivo');
res=await R(mot,'enviar_eventos',{p_eventos:[{id:u(),tipo:'encerrar',rota_id:rota,em:h(5)},{id:u(),tipo:'ronda',rota_id:rota,cliente_id:c.id,modo:'manual',em:h(1)}]});
assert.deepEqual(res.map(x=>x.ok),[true,false]); ok('sem ronda depois de encerrar');
const reg=await R(dono,'dono_registros',{p_dias:7,p_motorista:null,p_setor:null}); assert.deepEqual(reg.map(x=>x.tipo),['fim','retorno','pausa','manual','gps','inicio']);
assert.equal((await R(dono2,'dono_registros',{p_dias:7,p_motorista:null,p_setor:null})).length,0); ok('registros separados por empresa');
for(const t of ['empresas','motoristas','setores','clientes','rotas','pausas','rondas']) await assert.rejects(comoUsuario(db,dono,tx=>tx.query(`select * from public.${t}`)),/permission denied/);
ok('tabelas fechadas para acesso direto');
await falha(db.query('update rondas set modo=$1',['gps']),/não podem/,'ronda não pode ser editada'); await falha(db.query('delete from rondas'),/não podem/,'ronda não pode ser apagada');
await R(dono,'dono_motorista',{p_id:m.id,p_status:'bloqueado'}); await falha(R(mot,'minha_rota'),/sem acesso/,'motorista bloqueado perde acesso');
console.log(n,'testes do banco passaram');
