-- App Ronda Certa: o dono também pode ser motorista, no mesmo login.
-- Rode depois do 013_enderecos_e_casas.sql, uma vez só.
begin;

create function public.dono_tambem_motorista(p_nome text, p_telefone text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  update public.motoristas set status = 'ativo', nome = trim(p_nome), telefone = trim(coalesce(p_telefone, '')) where user_id = auth.uid() and empresa_id = e;
  if not found then
    insert into public.motoristas (empresa_id, user_id, nome, telefone, documento, status)
    select e, auth.uid(), trim(p_nome), trim(coalesce(p_telefone, '')), documento, 'ativo' from public.empresas where id = e;
  end if;
end $$;

-- Iguais às anteriores, agora para quem é dono e motorista ao mesmo tempo.
create or replace function public.meu_perfil() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('papel','dono','nome',nome,'status','ativo','falta_documento',documento is null,
        'tambem',(select jsonb_build_object('id',m.id,'status',m.status) from public.motoristas m where m.user_id = auth.uid())) from public.empresas where dono = auth.uid()),
    (select jsonb_build_object('papel','motorista','nome',nome,'status',status,'falta_documento',documento is null) from public.motoristas where user_id = auth.uid()),
    (select jsonb_build_object('papel','cliente','nome',nome,'status',status,'falta_documento',documento is null) from public.clientes where user_id = auth.uid() order by status = 'ativo' desc, status = 'pendente' desc, criado_em limit 1),
    jsonb_build_object('papel',null))
$$;

drop function public.sinal();
create or replace function public.sinal(p_como text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare st text; d text; a jsonb; v text; begin
  -- Dono que também faz ronda: o app diz em qual dos dois modos está.
  if coalesce(p_como, 'dono') <> 'motorista' and exists (select 1 from public.empresas where dono = auth.uid()) then st := 'dono';
  else select status into st from public.motoristas where user_id = auth.uid(); end if;
  if st is null then
    select status into st from public.clientes where user_id = auth.uid() order by status = 'ativo' desc, status = 'pendente' desc limit 1; 
      return jsonb_build_object('p', st, 'c', (select left(md5(string_agg(id::text || status || endereco, ',' order by id)), 10) from public.clientes where user_id = auth.uid()), 'o', (select left(md5(string_agg(o.id::text || (o.vista_em is null)::text, ',' order by o.em)), 10)
        from public.ocorrencias o join public.clientes c on c.id = o.cliente_id where c.user_id = auth.uid() and o.em > now() - interval '30 days'));
  end if;
  if st = 'dono' then
    d := (public.dono_dados() - 'ao_vivo')::text;
    -- Bolinha do Ao vivo: basta um motorista online para ser verde.
    select case when bool_or(not x.pausado and x.online) then 'verde' when bool_or(x.pausado) then 'amarelo' else 'vermelho' end into v from (
      select exists (select 1 from public.pausas p where p.rota_id = r.id and p.fim is null) as pausado,
             exists (select 1 from public.posicoes o where o.rota_id = r.id and o.em > now() - interval '60 seconds') as online
        from public.rotas r join public.empresas e on e.id = r.empresa_id where e.dono = auth.uid() and r.fim is null) x;
  elsif st = 'ativo' then d := (public.minha_rota() - 'rota')::text || public.empresa_suspensa()::text;
  else return jsonb_build_object('p', st); end if;
  a := public.alertas_abertos();
  return jsonb_build_object('p', st, 'v', v, 'd', left(md5(d), 10), 's', case when a <> '[]'::jsonb then left(md5(a::text), 10) end);
end $$;

create or replace function public.alertas_abertos() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'nome',m.nome,'telefone',m.telefone,'mensagem',a.mensagem,'lat',a.lat,'lng',a.lng,'em',a.criado_em,
      'meu', a.motorista_id is not distinct from q.motorista_id, 'pode_encerrar', q.dono or a.motorista_id is not distinct from q.motorista_id,
      'respondi', exists (select 1 from public.alerta_respostas where alerta_id = a.id and user_id = auth.uid()),
      'indo', coalesce((select jsonb_agg(r.nome order by r.em) from public.alerta_respostas r where r.alerta_id = a.id), '[]'::jsonb)) order by a.criado_em), '[]'::jsonb)
    from (select empresa_id, bool_or(motorista_id is null) as dono, max(motorista_id::text)::uuid as motorista_id from public._equipe() group by empresa_id) q join public.alertas a on a.empresa_id = q.empresa_id join public.motoristas m on m.id = a.motorista_id
   where a.encerrado_em is null and a.criado_em > now() - interval '12 hours'
$$;

create or replace function public.dono_excluir_motorista(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); m public.motoristas; begin
  select * into m from public.motoristas where id = p_id and empresa_id = e and status <> 'excluido' for update;
  if m.id is null then raise exception 'Motorista não encontrado'; end if;
  if exists (select 1 from public.alertas where motorista_id = p_id and encerrado_em is null and criado_em > now() - interval '12 hours')
    then raise exception 'Este motorista está com SOS aberto. Encerre o SOS antes de excluir.'; end if;
  update public.setores set motorista_id = null where empresa_id = e and motorista_id = p_id;
  update public.pausas p set fim = now() from public.rotas r where r.id = p.rota_id and r.motorista_id = p_id and p.fim is null;
  update public.rotas set fim = now() where motorista_id = p_id and fim is null;
  delete from public.posicoes where motorista_id = p_id;
  delete from public.aparelhos where user_id = m.user_id and user_id <> auth.uid();
  if exists (select 1 from public.rotas where motorista_id = p_id) or exists (select 1 from public.alertas where motorista_id = p_id) then
    update public.motoristas set status = 'excluido', user_id = null, telefone = '', documento = null where id = p_id;
  else
    delete from public.motoristas where id = p_id;
  end if;
end $$;

revoke all on function public.dono_tambem_motorista(text, text), public.sinal(text) from public, anon, authenticated;
grant execute on function public.dono_tambem_motorista(text, text), public.sinal(text) to authenticated;

commit;
