-- App Ronda Certa: motoristas ao vivo no mapa do dono distância da ronda manual e voltas.
-- Rode depois do 001_inicio.sql, uma vez só.
-- Guarda apenas a última posição de cada motorista, só com a rota andando.
-- Na pausa e no fim da rota, a posição é apagada.
begin;

create table public.posicoes (
  motorista_id uuid primary key references public.motoristas(id),
  rota_id uuid not null references public.rotas(id),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  precisao_m int,
  em timestamptz not null default now()
);
alter table public.posicoes enable row level security;
revoke all on public.posicoes from public, anon, authenticated;

-- O motorista envia onde está. Fora de rota ou em pausa, nada é gravado.
create function public.minha_posicao(p_rota uuid, p_lat float8, p_lng float8, p_precisao int) returns void
language plpgsql security definer set search_path = '' as $$
declare m uuid; begin
  select id into m from public.motoristas where user_id = auth.uid() and status = 'ativo';
  if m is null then raise exception 'Motorista sem acesso ativo'; end if;
  if not exists (select 1 from public.rotas where id = p_rota and motorista_id = m and fim is null)
  or exists (select 1 from public.pausas where rota_id = p_rota and fim is null) then return; end if;
  insert into public.posicoes (motorista_id, rota_id, lat, lng, precisao_m, em) values (m, p_rota, p_lat, p_lng, p_precisao, now())
  on conflict (motorista_id) do update set rota_id = excluded.rota_id, lat = excluded.lat, lng = excluded.lng, precisao_m = excluded.precisao_m, em = excluded.em;
end $$;

-- Encerrou a rota: a posição é apagada.
create function public.limpar_posicao() returns trigger language plpgsql security definer set search_path = '' as $$
begin delete from public.posicoes where rota_id = new.id; return null; end $$;
create trigger limpar_posicao after update of fim on public.rotas
  for each row when (new.fim is not null) execute function public.limpar_posicao();

create function public.limpar_posicao_pausa() returns trigger language plpgsql security definer set search_path = '' as $$
begin delete from public.posicoes where rota_id = new.rota_id; return null; end $$;
create trigger limpar_posicao_pausa after insert on public.pausas
  for each row when (new.fim is null) execute function public.limpar_posicao_pausa();

-- ───────── voltas: acabou o setor, começa de novo ─────────
create table public.voltas (
  id uuid primary key,
  rota_id uuid not null references public.rotas(id),
  fim timestamptz not null,
  casas int not null,
  total int not null
);
create index on public.voltas (rota_id, fim);
alter table public.voltas enable row level security;
revoke all on public.voltas from public, anon, authenticated;

create function public.dono_ao_vivo() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  return coalesce((select jsonb_agg(jsonb_build_object('motorista_id',r.motorista_id,'setor_id',r.setor_id,'inicio',r.inicio,
      'volta', 1 + (select count(*) from public.voltas where rota_id = r.id),
      'casas', (select count(distinct cliente_id) from public.rondas where rota_id = r.id
                 and feita_em > coalesce((select max(fim) from public.voltas where rota_id = r.id), '-infinity')),
      'pausa', (select jsonb_build_object('motivo',p.motivo,'inicio',p.inicio) from public.pausas p where p.rota_id = r.id and p.fim is null),
      'posicao', (select jsonb_build_object('lat',x.lat,'lng',x.lng,'ha_s',greatest(0, extract(epoch from now() - x.em))::int) from public.posicoes x where x.rota_id = r.id),
      'ultima', (select jsonb_build_object('em',x.feita_em,'lat',coalesce(x.lat,c.lat),'lng',coalesce(x.lng,c.lng),'endereco',c.endereco)
                 from public.rondas x join public.clientes c on c.id = x.cliente_id where x.rota_id = r.id order by x.feita_em desc limit 1)) order by r.inicio)
    from public.rotas r where r.empresa_id = e and r.fim is null), '[]'::jsonb);
end $$;

-- ───────── ronda manual só perto da casa ─────────
alter table public.empresas add column raio_manual_m int not null default 150 check (raio_manual_m between 30 and 500);

create function public.dono_raio_manual(p_metros int) returns void
language plpgsql security definer set search_path = '' as $$
begin update public.empresas set raio_manual_m = p_metros where id = public._empresa_do_dono(); end $$;

-- Se o celular informou a posição e ela está longe, a ronda manual é recusada.
create function public.ronda_manual_perto() returns trigger language plpgsql security definer set search_path = '' as $$
declare lim int; begin
  select raio_manual_m into lim from public.empresas where id = new.empresa_id;
  if new.distancia_m > lim + 50 then raise exception 'Casa longe demais para confirmar'; end if;
  return new;
end $$;
create trigger ronda_manual_perto before insert on public.rondas
  for each row when (new.modo = 'manual') execute function public.ronda_manual_perto();

create or replace function public.minha_rota() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.motoristas; r public.rotas; begin
  select * into m from public.motoristas where user_id = auth.uid() and status = 'ativo';
  if m.id is null then raise exception 'Motorista sem acesso ativo'; end if;
  select * into r from public.rotas where motorista_id = m.id and fim is null;
  return (select jsonb_build_object('nome',m.nome,'empresa',e.nome,'raio',e.raio_m,'raio_manual',e.raio_manual_m,'limite_pausa',e.limite_pausa_min,
    'setores', coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'nome',s.nome) order by s.nome)
       from public.setores s where s.empresa_id = m.empresa_id and (s.motorista_id = m.id or s.id = r.setor_id)), '[]'::jsonb),
    'casas', coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'setor_id',c.setor_id,'endereco',c.endereco,'lat',c.lat,'lng',c.lng) order by c.endereco)
       from public.clientes c join public.setores s on s.id = c.setor_id
       where c.empresa_id = m.empresa_id and c.status = 'ativo' and (s.motorista_id = m.id or s.id = r.setor_id)), '[]'::jsonb),
    'rota', case when r.id is null then null else jsonb_build_object('id',r.id,'setor_id',r.setor_id,'inicio',r.inicio,
       'volta', 1 + (select count(*) from public.voltas where rota_id = r.id),
       'volta_desde', (select max(fim) from public.voltas where rota_id = r.id),
       'pausa', (select jsonb_build_object('id',p.id,'motivo',p.motivo,'inicio',p.inicio) from public.pausas p where p.rota_id = r.id and p.fim is null),
       'feitas', coalesce((select jsonb_object_agg(x.cliente_id, x.em) from
          (select cliente_id, max(feita_em) em from public.rondas where rota_id = r.id group by 1) x), '{}'::jsonb)) end)
    from public.empresas e where e.id = m.empresa_id);
end $$;

create or replace function public.enviar_eventos(p_eventos jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m public.motoristas; emp public.empresas; ev jsonb; r public.rotas; c public.clientes;
  quando timestamptz; d float8; v_modo text; saida jsonb := '[]'::jsonb; v_lat float8; v_lng float8;
begin
  select * into m from public.motoristas where user_id = auth.uid() and status = 'ativo' for update;
  if m.id is null then raise exception 'Motorista sem acesso ativo'; end if;
  if jsonb_typeof(p_eventos) is distinct from 'array' or jsonb_array_length(p_eventos) > 200 then
    raise exception 'Envie no máximo 200 registros por vez'; end if;
  select * into emp from public.empresas where id = m.empresa_id;

  for ev in select value from jsonb_array_elements(p_eventos) loop
    begin
      quando := least((ev->>'em')::timestamptz, now());
      if quando is null or quando < now() - interval '7 days' then raise exception 'Registro com data inválida'; end if;

      if ev->>'tipo' = 'iniciar' then
        if not exists (select 1 from public.rotas where id = (ev->>'id')::uuid and motorista_id = m.id) then
          if not exists (select 1 from public.setores where id = (ev->>'setor_id')::uuid and empresa_id = m.empresa_id and motorista_id = m.id)
            then raise exception 'Setor não é deste motorista'; end if;
          if exists (select 1 from public.rotas where motorista_id = m.id and fim is null)
            then raise exception 'Já existe uma rota aberta'; end if;
          insert into public.rotas (id, empresa_id, motorista_id, setor_id, inicio)
          values ((ev->>'id')::uuid, m.empresa_id, m.id, (ev->>'setor_id')::uuid, quando);
        end if;
      else
        select * into r from public.rotas where id = (ev->>'rota_id')::uuid and motorista_id = m.id;
        if r.id is null then raise exception 'Rota não encontrada'; end if;
        quando := greatest(quando, r.inicio);

        if ev->>'tipo' = 'pausar' then
          if not exists (select 1 from public.pausas where id = (ev->>'id')::uuid and rota_id = r.id) then
            if r.fim is not null then raise exception 'Rota já encerrada'; end if;
            insert into public.pausas (id, rota_id, motivo, inicio)
            values ((ev->>'id')::uuid, r.id, ev->>'motivo', quando);
          end if;
        elsif ev->>'tipo' = 'retomar' then
          update public.pausas set fim = greatest(quando, inicio)
           where rota_id = r.id and id = (ev->>'pausa_id')::uuid and fim is null;
        elsif ev->>'tipo' = 'encerrar' then
          update public.pausas set fim = greatest(quando, inicio) where rota_id = r.id and fim is null;
          update public.rotas set fim = quando where id = r.id and fim is null;
        elsif ev->>'tipo' = 'volta' then
          -- Terminou (ou pulou) as casas: guarda quantas foram feitas e começa a volta seguinte.
          if r.fim is not null then raise exception 'Rota já encerrada'; end if;
          insert into public.voltas (id, rota_id, fim, casas, total)
          select (ev->>'id')::uuid, r.id, quando,
            (select count(distinct cliente_id) from public.rondas where rota_id = r.id
              and feita_em > coalesce((select max(fim) from public.voltas where rota_id = r.id), '-infinity')),
            (select count(*) from public.clientes where setor_id = r.setor_id and status = 'ativo')
          on conflict (id) do nothing;
        elsif ev->>'tipo' = 'ronda' then
          if r.fim is not null and quando > r.fim then raise exception 'Rota já encerrada'; end if;
          select * into c from public.clientes where id = (ev->>'cliente_id')::uuid and empresa_id = m.empresa_id;
          if c.id is null or c.setor_id is distinct from r.setor_id then raise exception 'Casa fora do setor da rota'; end if;
          v_lat := (ev->>'lat')::float8; v_lng := (ev->>'lng')::float8;
          d := public._distancia(v_lat, v_lng, c.lat, c.lng);
          -- Só vale como GPS se a posição estiver mesmo perto da casa.
          v_modo := case when ev->>'modo' = 'gps' and d <= emp.raio_m + 30 then 'gps' else 'manual' end;
          insert into public.rondas (id, empresa_id, rota_id, cliente_id, modo, feita_em, lat, lng, distancia_m)
          values ((ev->>'id')::uuid, m.empresa_id, r.id, c.id, v_modo, quando, v_lat, v_lng, round(d)::int)
          on conflict (id) do nothing;
        else raise exception 'Tipo de registro desconhecido'; end if;
      end if;
      saida := saida || jsonb_build_object('id', ev->>'id', 'ok', true);
    exception when others then
      saida := saida || jsonb_build_object('id', ev->>'id', 'ok', false, 'erro', sqlerrm);
    end;
  end loop;
  return saida;
end $$;

create or replace function public.dono_registros(p_dias int, p_motorista uuid, p_setor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); desde timestamptz := now() - make_interval(days => least(greatest(p_dias,1),90)); begin
  return (select coalesce(jsonb_agg(to_jsonb(y) order by y.em desc), '[]'::jsonb) from (
    select x.em, x.tipo, x.detalhe, x.recebida, m.nome motorista, s.nome setor from (
      select id rota, inicio em, 'inicio' tipo, '' detalhe, null::timestamptz recebida from public.rotas where empresa_id = e
      union all select id, fim, 'fim', '', null from public.rotas where empresa_id = e and fim is not null
      union all select p.rota_id, p.inicio, 'pausa', p.motivo, null from public.pausas p join public.rotas r on r.id = p.rota_id where r.empresa_id = e
      union all select p.rota_id, p.fim, 'retorno', p.motivo, null from public.pausas p join public.rotas r on r.id = p.rota_id where r.empresa_id = e and p.fim is not null
      union all select v.rota_id, v.fim, 'volta', v.casas || ' de ' || v.total || ' casas', null from public.voltas v join public.rotas r on r.id = v.rota_id where r.empresa_id = e
      union all select x.rota_id, x.feita_em, x.modo, c.endereco, x.recebida_em from public.rondas x join public.clientes c on c.id = x.cliente_id where x.empresa_id = e
    ) x join public.rotas r on r.id = x.rota join public.motoristas m on m.id = r.motorista_id join public.setores s on s.id = r.setor_id
    where x.em >= desde and (p_motorista is null or m.id = p_motorista) and (p_setor is null or s.id = p_setor)
    order by x.em desc limit 500) y);
end $$;

revoke all on function public.dono_raio_manual(int), public.ronda_manual_perto(), public.limpar_posicao_pausa() from public, anon, authenticated;
grant execute on function public.dono_raio_manual(int) to authenticated;
revoke all on function public.minha_posicao(uuid,float8,float8,int), public.dono_ao_vivo(), public.limpar_posicao() from public, anon, authenticated;
grant execute on function public.minha_posicao(uuid,float8,float8,int), public.dono_ao_vivo() to authenticated;

commit;
