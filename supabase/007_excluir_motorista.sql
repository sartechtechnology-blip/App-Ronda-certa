-- App Ronda Certa: excluir motorista, tela que se atualiza sozinha e menos internet.
-- Rode depois do 006_suspender_empresa.sql, uma vez só.
begin;

-- ═════════ excluir motorista ═════════
-- Quem já fez ronda ou SOS sai do app, perde telefone e CPF, e só o nome fica nos registros
-- (a ronda é a prova do serviço para o cliente). Quem nunca trabalhou some por completo.
alter table public.motoristas alter column user_id drop not null;
alter table public.motoristas drop constraint motoristas_status_check;
alter table public.motoristas add constraint motoristas_status_check check (status in ('pendente','ativo','bloqueado','excluido'));

create function public.dono_excluir_motorista(p_id uuid) returns void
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
  delete from public.aparelhos where user_id = m.user_id;
  if exists (select 1 from public.rotas where motorista_id = p_id) or exists (select 1 from public.alertas where motorista_id = p_id) then
    update public.motoristas set status = 'excluido', user_id = null, telefone = '', documento = null where id = p_id;
  else
    delete from public.motoristas where id = p_id;
  end if;
end $$;

-- Igual à anterior, mas não mexe em quem já foi excluído.
create or replace function public.dono_motorista(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  if p_status not in ('ativo','bloqueado') then raise exception 'Situação inválida'; end if;
  update public.motoristas set status = p_status where id = p_id and empresa_id = e and status <> 'excluido';
  if not found then raise exception 'Motorista não encontrado'; end if;
  if p_status = 'bloqueado' then
    update public.setores set motorista_id = null where empresa_id = e and motorista_id = p_id;
    update public.pausas p set fim = now() from public.rotas r where r.id = p.rota_id and r.motorista_id = p_id and p.fim is null;
    update public.rotas set fim = now() where motorista_id = p_id and fim is null;
  end if;
end $$;

-- ═════════ sinal ═════════
-- Resposta bem pequena que diz se algo mudou. O app só baixa os dados quando o sinal muda.
create function public.sinal() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare st text; d text; a jsonb; v text; begin
  select status into st from public.motoristas where user_id = auth.uid();
  if st is null then
    if exists (select 1 from public.empresas where dono = auth.uid()) then st := 'dono';
    else select status into st from public.clientes where user_id = auth.uid() limit 1; return jsonb_build_object('p', st); end if;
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

revoke all on function public.dono_excluir_motorista(uuid), public.sinal() from public, anon, authenticated;
grant execute on function public.dono_excluir_motorista(uuid), public.sinal() to authenticated;

commit;
