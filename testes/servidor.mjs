// Imita o Supabase (login + funções) usando o banco de verdade, para testar o app inteiro.
import http from 'http'; import fs from 'fs'; import path from 'path'; import { criarBanco, rpc } from './banco.mjs';
const db=await criarBanco(),raiz=new URL('../docs/',import.meta.url).pathname,senhas={};
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const sessao=u=>({access_token:`${b64({alg:'HS256',typ:'JWT'})}.${b64({sub:u.id,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'})}.x`,token_type:'bearer',expires_in:3600,refresh_token:'r',user:{id:u.id,email:u.email,aud:'authenticated',app_metadata:{},user_metadata:{}}});
const tipos={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',woff2:'font/woff2',webmanifest:'application/json'};
http.createServer(async(q,s)=>{
 const u=new URL(q.url,'http://x');s.setHeader('access-control-allow-origin','*');s.setHeader('access-control-allow-headers','*');if(q.method==='OPTIONS')return s.end();
 let corpo='';for await(const c of q)corpo+=c;const j=(c,o)=>{s.writeHead(c,{'content-type':'application/json'});s.end(JSON.stringify(o))};
 try{
  if(u.pathname==='/auth/v1/signup'){const b=JSON.parse(corpo),x=(await db.query('insert into auth.users(email) values($1) returning *',[b.email])).rows[0];senhas[b.email]={...x,p:b.password};return j(200,sessao(x))}
  if(u.pathname==='/auth/v1/token'){const b=JSON.parse(corpo),x=senhas[b.email];return x&&x.p===b.password?j(200,sessao(x)):j(400,{error_code:'invalid_credentials',msg:'Invalid login credentials'})}
  if(u.pathname==='/auth/v1/logout')return j(204,{});
  if(u.pathname.startsWith('/rest/v1/rpc/')){const t=(q.headers.authorization||'').split('.')[1];let id=null;try{id=JSON.parse(Buffer.from(t,'base64url')).sub}catch{}
   try{return j(200,await rpc(db,id,u.pathname.slice(13).replace(/\W/g,''),corpo?JSON.parse(corpo):{}))}catch(e){return j(400,{message:e.message,code:e.code})}}
  if(u.pathname==='/config.js'){s.setHeader('content-type','text/javascript');return s.end("window.CONFIG={url:'http://localhost:8099',chave:'teste'}")}
  const f=path.join(raiz,u.pathname==='/'?'index.html':u.pathname);if(!f.startsWith(raiz)||!fs.existsSync(f))return j(404,{});
  s.setHeader('content-type',tipos[f.split('.').pop()]||'text/plain');s.end(fs.readFileSync(f));
 }catch(e){j(500,{message:e.message})}
}).listen(8099,()=>console.log('pronto'));
