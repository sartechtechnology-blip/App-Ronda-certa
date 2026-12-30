-- App Ronda Certa: excluir cliente e cor de cada setor.
-- Rode depois do 009_ocorrencias.sql. Se já rodou a primeira versão deste arquivo, pode rodar de novo.
-- Quem já teve ronda, ocorrência ou mensalidade paga perde o acesso, o telefone e o CPF; o nome e o endereço
-- ficam só no histórico. Quem nunca teve nada some por completo.
begin;

alter table public.clientes drop constraint if exists clientes_status_check;
alter table public.clientes add constraint clientes_status_check check (status in ('pendente','ativo','inativo','excluido'));

create or replace function public.dono_excluir_cliente(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); c public.clientes; begin
  select * into c from public.clientes where id = p_id and empresa_id = e and status <> 'excluido' for update;
  if c.id is null then raise exception 'Cliente não encontrado'; end if;
  if exists (select 1 from public.cobrancas where cliente_id = p_id and status = 'informada')
    then raise exception 'Este cliente avisou que pagou. Confira o pagamento antes de excluir.'; end if;
  delete from public.aparelhos where user_id = c.user_id;
  if exists (select 1 from public.rondas where cliente_id = p_id) or exists (select 1 from public.ocorrencias where cliente_id = p_id)
     or exists (select 1 from public.cobrancas k where k.cliente_id = p_id and (k.status <> 'aberta' or k.mp_ordem is not null)) then
    update public.cobrancas set status = 'dispensada' where cliente_id = p_id and status = 'aberta';
    update public.clientes set status = 'excluido', user_id = null, telefone = '', documento = null, codigo = null where id = p_id;
  else
    delete from public.cobrancas where cliente_id = p_id;
    delete from public.clientes where id = p_id;
  end if;
end $$;

-- Igual à anterior, mas não mexe em quem já foi excluído.
create or replace function public.dono_cliente(p_id uuid, p_nome text, p_telefone text, p_endereco text, p_lat float8, p_lng float8, p_setor uuid, p_status text, p_documento text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  if p_status not in ('pendente','ativo','inativo') then raise exception 'Situação inválida'; end if;
  if p_status = 'ativo' and p_setor is null then raise exception 'Escolha o setor do cliente'; end if;
  if p_id is null then
    if p_documento is null then raise exception 'Informe o CPF ou CNPJ do cliente'; end if;
    insert into public.clientes (empresa_id, nome, telefone, endereco, lat, lng, setor_id, status, documento)
    values (e, trim(p_nome), trim(p_telefone), trim(p_endereco), p_lat, p_lng, p_setor, p_status, public._documento(p_documento));
  else
    update public.clientes set nome = trim(p_nome), telefone = trim(p_telefone), endereco = trim(p_endereco),
      lat = p_lat, lng = p_lng, setor_id = p_setor, status = p_status,
      documento = case when p_documento is null then documento else public._documento(p_documento) end where id = p_id and empresa_id = e and status <> 'excluido';
    if not found then raise exception 'Cliente não encontrado'; end if;
  end if;
end $$;

-- ═════════ cor do setor ═════════
alter table public.setores add column if not exists cor text check (cor ~ '^#[0-9a-f]{6}$');
create or replace function public._cores() returns text[] language sql immutable set search_path = '' as $$
  select array['#1f6fd6','#e07b00','#1f9d55','#c2255c','#7b3fc4','#0c9aa8','#d6b600','#8a4b20','#e0483e','#5c6b73'] $$;
with n as (select id, row_number() over (partition by empresa_id order by nome, id) i from public.setores)
update public.setores s set cor = (public._cores())[1 + (n.i - 1) % 10] from n where n.id = s.id and s.cor is null;
-- Setor novo sem cor escolhida pega a primeira que a empresa ainda não usa.
create or replace function public.setor_com_cor() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.cor := coalesce(new.cor, (select k from unnest(public._cores()) with ordinality t(k, i)
    where not exists (select 1 from public.setores where empresa_id = new.empresa_id and cor = k) order by i limit 1), '#5c6b73');
  return new;
end $$;
drop trigger if exists setor_com_cor on public.setores;
create trigger setor_com_cor before insert on public.setores for each row execute function public.setor_com_cor();

drop function if exists public.dono_setor(uuid, text, uuid);
create or replace function public.dono_setor(p_id uuid, p_nome text, p_motorista uuid, p_cor text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  if p_motorista is not null and not exists (select 1 from public.motoristas where id = p_motorista and empresa_id = e and status = 'ativo')
    then raise exception 'Motorista não está ativo'; end if;
  if p_cor !~ '^#[0-9a-f]{6}$' then raise exception 'Escolha uma cor da lista'; end if;
  if p_id is null then
    insert into public.setores (empresa_id, nome, motorista_id, cor) values (e, trim(p_nome), p_motorista, p_cor);
  else
    update public.setores set nome = trim(p_nome), motorista_id = p_motorista, cor = coalesce(p_cor, cor) where id = p_id and empresa_id = e;
    if not found then raise exception 'Setor não encontrado'; end if;
  end if;
end $$;

-- Igual à anterior, com a cor do setor.
create or replace function public.dono_dados() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  return jsonb_build_object(
    'empresa', (select to_jsonb(x) - 'dono' from public.empresas x where id = e),
    'setores', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nome',nome,'motorista_id',motorista_id,'cor',cor) order by nome) from public.setores where empresa_id = e), '[]'::jsonb),
    'motoristas', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nome',nome,'telefone',telefone,'status',status,'documento',documento) order by nome) from public.motoristas where empresa_id = e), '[]'::jsonb),
    'clientes', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nome',nome,'telefone',telefone,'endereco',endereco,'lat',lat,'lng',lng,'setor_id',setor_id,'status',status,'codigo',codigo,'documento',documento) order by nome) from public.clientes where empresa_id = e), '[]'::jsonb),
    'ao_vivo', coalesce((select jsonb_agg(jsonb_build_object('motorista_id',r.motorista_id,'setor_id',r.setor_id,'inicio',r.inicio,
        'casas', (select count(distinct cliente_id) from public.rondas where rota_id = r.id),
        'pausa', (select jsonb_build_object('motivo',p.motivo,'inicio',p.inicio) from public.pausas p where p.rota_id = r.id and p.fim is null),
        'ultima', (select jsonb_build_object('em',x.feita_em,'recebida',x.recebida_em,'lat',coalesce(x.lat,c.lat),'lng',coalesce(x.lng,c.lng),'endereco',c.endereco)
                   from public.rondas x join public.clientes c on c.id = x.cliente_id where x.rota_id = r.id order by x.feita_em desc limit 1)) order by r.inicio)
      from public.rotas r where r.empresa_id = e and r.fim is null), '[]'::jsonb));
end $$;

revoke all on function public._cores(), public.setor_com_cor(), public.dono_setor(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.dono_setor(uuid, text, uuid, text) to authenticated;
revoke all on function public.dono_excluir_cliente(uuid) from public, anon, authenticated;
grant execute on function public.dono_excluir_cliente(uuid) to authenticated;

commit;
