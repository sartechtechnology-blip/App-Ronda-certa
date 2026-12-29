// Sobe um Postgres de verdade em memória, com um "auth" mínimo igual ao do Supabase.
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
export async function criarBanco(){
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated;
    create schema auth; create table auth.users(id uuid primary key default gen_random_uuid(), email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
    grant usage on schema auth, public to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`);
  await db.exec(fs.readFileSync(new URL('../supabase/001_inicio.sql', import.meta.url),'utf8'));
  return db;
}
export async function comoUsuario(db, uid, fn){
  return db.transaction(async tx=>{
    await tx.query(`select set_config('app.uid',$1,true)`,[uid||'']);
    await tx.exec(`set local role ${uid?'authenticated':'anon'}`);
    return fn(tx);
  });
}
export async function rpc(db, uid, nome, args={}){
  const k=Object.keys(args), v=k.map(x=>args[x]!==null&&typeof args[x]==='object'?JSON.stringify(args[x]):args[x]);
  return comoUsuario(db,uid,async tx=>(await tx.query(`select public.${nome}(${k.map((x,i)=>`${x} => $${i+1}`).join(',')}) r`,v)).rows[0].r);
}
