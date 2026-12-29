-- App de ronda de rua: etapa 1
-- Cole tudo no SQL Editor do Supabase e clique em Run (uma vez só).
-- As tabelas ficam fechadas; o app só acessa os dados pelas funções abaixo,
-- que conferem quem está logado.
begin;

create table public.empresas (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (length(trim(nome)) between 2 and 80),
  dono uuid not null unique references auth.users(id),
  codigo_cliente text not null unique default substr(replace(gen_random_uuid()::text,'-',''),1,12),
  codigo_motorista text not null unique default substr(replace(gen_random_uuid()::text,'-',''),1,12),
  raio_m int not null default 40 check (raio_m between 15 and 150),
  limite_pausa_min int not null default 40 check (limite_pausa_min between 5 and 240),
  criada_em timestamptz not null default now()
);
create table public.motoristas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id),
  user_id uuid not null unique references auth.users(id),
  nome text not null check (length(trim(nome)) between 2 and 80),
  telefone text not null default '' check (length(telefone) <= 30),
  status text not null default 'pendente' check (status in ('pendente','ativo','bloqueado')),
  criado_em timestamptz not null default now(),
  unique (empresa_id, id)
);
create table public.setores (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id),
  nome text not null check (length(trim(nome)) between 1 and 60),
  motorista_id uuid,
  unique (empresa_id, id),
  foreign key (empresa_id, motorista_id) references public.motoristas(empresa_id, id)
);
create table public.clientes (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id),
  user_id uuid unique references auth.users(id),
  setor_id uuid,
  nome text not null check (length(trim(nome)) between 2 and 80),
  telefone text not null default '' check (length(telefone) <= 30),
  endereco text not null check (length(trim(endereco)) between 3 and 160),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  status text not null default 'pendente' check (status in ('pendente','ativo','inativo')),
  codigo text unique default substr(replace(gen_random_uuid()::text,'-',''),1,12),
  criado_em timestamptz not null default now(),
  unique (empresa_id, id),
  foreign key (empresa_id, setor_id) references public.setores(empresa_id, id)
);
create index on public.clientes (empresa_id, setor_id);

create table public.rotas (
  id uuid primary key,
  empresa_id uuid not null,
  motorista_id uuid not null,
  setor_id uuid not null,
  inicio timestamptz not null,
  fim timestamptz,
  unique (empresa_id, id),
  foreign key (empresa_id, motorista_id) references public.motoristas(empresa_id, id),
  foreign key (empresa_id, setor_id) references public.setores(empresa_id, id)
);
create unique index rota_aberta_unica on public.rotas (motorista_id) where fim is null;
create index on public.rotas (empresa_id, inicio desc);

create table public.pausas (
  id uuid primary key,
  rota_id uuid not null references public.rotas(id),
  motivo text not null check (length(motivo) between 1 and 40),
  inicio timestamptz not null,
  fim timestamptz
);
create unique index pausa_aberta_unica on public.pausas (rota_id) where fim is null;

create table public.rondas (
  id uuid primary key,
  empresa_id uuid not null,
  rota_id uuid not null,
  cliente_id uuid not null,
  modo text not null check (modo in ('gps','manual')),
  feita_em timestamptz not null,
  recebida_em timestamptz not null default now(),
  lat double precision,
  lng double precision,
  distancia_m int,
  foreign key (empresa_id, rota_id) references public.rotas(empresa_id, id),
  foreign key (empresa_id, cliente_id) references public.clientes(empresa_id, id)
);
create index on public.rondas (cliente_id, feita_em desc);
create index on public.rondas (empresa_id, feita_em desc);
create index on public.rondas (rota_id);

-- Registros de ronda não podem ser editados nem apagados.
create function public.ronda_imutavel() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'Registros de ronda não podem ser alterados'; end $$;
create trigger ronda_imutavel before update or delete on public.rondas
  for each row execute function public.ronda_imutavel();
create trigger ronda_sem_truncate before truncate on public.rondas
  for each statement execute function public.ronda_imutavel();

-- Tabelas fechadas: nenhum acesso direto pelo app.
do $$ declare t text; begin
  foreach t in array array['empresas','motoristas','setores','clientes','rotas','pausas','rondas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ───────── ajudantes internos ─────────
create function public._distancia(a_lat float8, a_lng float8, b_lat float8, b_lng float8)
returns float8 language sql immutable set search_path = '' as $$
  select 12742000 * asin(sqrt(least(1,
    power(sin(radians(b_lat - a_lat) / 2), 2) +
    cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2))))
$$;

create function public._empresa_do_dono() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare e uuid; begin
  select id into e from public.empresas where dono = auth.uid();
  if e is null then raise exception 'Acesso só para o dono da empresa'; end if;
  return e;
end $$;

create function public._sem_cadastro() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Entre na sua conta primeiro'; end if;
  if exists (select 1 from public.empresas where dono = auth.uid())
  or exists (select 1 from public.motoristas where user_id = auth.uid())
  or exists (select 1 from public.clientes where user_id = auth.uid())
  then raise exception 'Esta conta já tem um cadastro'; end if;
end $$;

-- ───────── cadastro ─────────
create function public.meu_perfil() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('papel','dono','nome',nome,'status','ativo') from public.empresas where dono = auth.uid()),
    (select jsonb_build_object('papel','motorista','nome',nome,'status',status) from public.motoristas where user_id = auth.uid()),
    (select jsonb_build_object('papel','cliente','nome',nome,'status',status) from public.clientes where user_id = auth.uid()),
    jsonb_build_object('papel',null))
$$;

create function public.criar_empresa(p_nome text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid; begin
  perform public._sem_cadastro();
  insert into public.empresas (nome, dono) values (trim(p_nome), auth.uid()) returning id into e;
  insert into public.setores (empresa_id, nome) values (e, 'Setor 1');
end $$;

create function public.convite_info(p_codigo text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('tipo','cliente','empresa',nome) from public.empresas where codigo_cliente = p_codigo),
    (select jsonb_build_object('tipo','motorista','empresa',nome) from public.empresas where codigo_motorista = p_codigo),
    (select jsonb_build_object('tipo','casa','empresa',e.nome) from public.clientes c
       join public.empresas e on e.id = c.empresa_id where c.codigo = p_codigo and c.user_id is null))
$$;

create function public.entrar_motorista(p_codigo text, p_nome text, p_telefone text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid; begin
  perform public._sem_cadastro();
  select id into e from public.empresas where codigo_motorista = p_codigo;
  if e is null then raise exception 'Convite inválido'; end if;
  insert into public.motoristas (empresa_id, user_id, nome, telefone)
  values (e, auth.uid(), trim(p_nome), trim(p_telefone));
end $$;

create function public.entrar_cliente(p_codigo text, p_nome text, p_telefone text, p_endereco text, p_lat float8, p_lng float8) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid; begin
  perform public._sem_cadastro();
  select id into e from public.empresas where codigo_cliente = p_codigo;
  if e is null then raise exception 'Convite inválido'; end if;
  insert into public.clientes (empresa_id, user_id, nome, telefone, endereco, lat, lng, codigo)
  values (e, auth.uid(), trim(p_nome), trim(p_telefone), trim(p_endereco), p_lat, p_lng, null);
end $$;

-- Casa que o dono já cadastrou: o morador só vincula a conta dele.
create function public.entrar_casa(p_codigo text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public._sem_cadastro();
  update public.clientes set user_id = auth.uid(), codigo = null
   where codigo = p_codigo and user_id is null;
  if not found then raise exception 'Convite inválido ou já usado'; end if;
end $$;

-- ───────── morador ─────────
create function public.minha_casa() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('nome',c.nome,'endereco',c.endereco,'status',c.status,'empresa',e.nome,
    'rondas', coalesce((select jsonb_agg(jsonb_build_object('em',r.feita_em,'modo',r.modo) order by r.feita_em desc)
      from (select feita_em, modo from public.rondas where cliente_id = c.id
            order by feita_em desc limit 60) r), '[]'::jsonb))
  from public.clientes c join public.empresas e on e.id = c.empresa_id
  where c.user_id = auth.uid()
$$;

-- ───────── motorista ─────────
create function public.minha_rota() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.motoristas; r public.rotas; begin
  select * into m from public.motoristas where user_id = auth.uid() and status = 'ativo';
  if m.id is null then raise exception 'Motorista sem acesso ativo'; end if;
  select * into r from public.rotas where motorista_id = m.id and fim is null;
  return (select jsonb_build_object('nome',m.nome,'empresa',e.nome,'raio',e.raio_m,'limite_pausa',e.limite_pausa_min,
    'setores', coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'nome',s.nome) order by s.nome)
       from public.setores s where s.empresa_id = m.empresa_id and (s.motorista_id = m.id or s.id = r.setor_id)), '[]'::jsonb),
    'casas', coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'setor_id',c.setor_id,'endereco',c.endereco,'lat',c.lat,'lng',c.lng) order by c.endereco)
       from public.clientes c join public.setores s on s.id = c.setor_id
       where c.empresa_id = m.empresa_id and c.status = 'ativo' and (s.motorista_id = m.id or s.id = r.setor_id)), '[]'::jsonb),
    'rota', case when r.id is null then null else jsonb_build_object('id',r.id,'setor_id',r.setor_id,'inicio',r.inicio,
       'pausa', (select jsonb_build_object('id',p.id,'motivo',p.motivo,'inicio',p.inicio) from public.pausas p where p.rota_id = r.id and p.fim is null),
       'feitas', coalesce((select jsonb_object_agg(x.cliente_id, x.em) from
          (select cliente_id, max(feita_em) em from public.rondas where rota_id = r.id group by 1) x), '{}'::jsonb)) end)
    from public.empresas e where e.id = m.empresa_id);
end $$;

-- Recebe a fila do celular. Pode ser reenviada sem duplicar nada.
create function public.enviar_eventos(p_eventos jsonb) returns jsonb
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

-- ───────── dono ─────────
create function public.dono_dados() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  return jsonb_build_object(
    'empresa', (select to_jsonb(x) - 'dono' from public.empresas x where id = e),
    'setores', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nome',nome,'motorista_id',motorista_id) order by nome) from public.setores where empresa_id = e), '[]'::jsonb),
    'motoristas', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nome',nome,'telefone',telefone,'status',status) order by nome) from public.motoristas where empresa_id = e), '[]'::jsonb),
    'clientes', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nome',nome,'telefone',telefone,'endereco',endereco,'lat',lat,'lng',lng,'setor_id',setor_id,'status',status,'codigo',codigo) order by nome) from public.clientes where empresa_id = e), '[]'::jsonb),
    'ao_vivo', coalesce((select jsonb_agg(jsonb_build_object('motorista_id',r.motorista_id,'setor_id',r.setor_id,'inicio',r.inicio,
        'casas', (select count(distinct cliente_id) from public.rondas where rota_id = r.id),
        'pausa', (select jsonb_build_object('motivo',p.motivo,'inicio',p.inicio) from public.pausas p where p.rota_id = r.id and p.fim is null),
        'ultima', (select jsonb_build_object('em',x.feita_em,'recebida',x.recebida_em,'lat',coalesce(x.lat,c.lat),'lng',coalesce(x.lng,c.lng),'endereco',c.endereco)
                   from public.rondas x join public.clientes c on c.id = x.cliente_id where x.rota_id = r.id order by x.feita_em desc limit 1)) order by r.inicio)
      from public.rotas r where r.empresa_id = e and r.fim is null), '[]'::jsonb));
end $$;

create function public.dono_empresa(p_nome text, p_raio int, p_limite int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.empresas set nome = trim(p_nome), raio_m = p_raio, limite_pausa_min = p_limite where id = public._empresa_do_dono();
end $$;

create function public.dono_setor(p_id uuid, p_nome text, p_motorista uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  if p_motorista is not null and not exists (select 1 from public.motoristas where id = p_motorista and empresa_id = e and status = 'ativo')
    then raise exception 'Motorista não está ativo'; end if;
  if p_id is null then
    insert into public.setores (empresa_id, nome, motorista_id) values (e, trim(p_nome), p_motorista);
  else
    update public.setores set nome = trim(p_nome), motorista_id = p_motorista where id = p_id and empresa_id = e;
    if not found then raise exception 'Setor não encontrado'; end if;
  end if;
end $$;

create function public.dono_motorista(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  if p_status not in ('ativo','bloqueado') then raise exception 'Situação inválida'; end if;
  update public.motoristas set status = p_status where id = p_id and empresa_id = e;
  if not found then raise exception 'Motorista não encontrado'; end if;
  if p_status = 'bloqueado' then
    update public.setores set motorista_id = null where empresa_id = e and motorista_id = p_id;
    update public.pausas p set fim = now() from public.rotas r where r.id = p.rota_id and r.motorista_id = p_id and p.fim is null;
    update public.rotas set fim = now() where motorista_id = p_id and fim is null;
  end if;
end $$;

create function public.dono_cliente(p_id uuid, p_nome text, p_telefone text, p_endereco text, p_lat float8, p_lng float8, p_setor uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  if p_status = 'ativo' and p_setor is null then raise exception 'Escolha o setor do cliente'; end if;
  if p_id is null then
    insert into public.clientes (empresa_id, nome, telefone, endereco, lat, lng, setor_id, status)
    values (e, trim(p_nome), trim(p_telefone), trim(p_endereco), p_lat, p_lng, p_setor, p_status);
  else
    update public.clientes set nome = trim(p_nome), telefone = trim(p_telefone), endereco = trim(p_endereco),
      lat = p_lat, lng = p_lng, setor_id = p_setor, status = p_status where id = p_id and empresa_id = e;
    if not found then raise exception 'Cliente não encontrado'; end if;
  end if;
end $$;

create function public.dono_registros(p_dias int, p_motorista uuid, p_setor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); desde timestamptz := now() - make_interval(days => least(greatest(p_dias,1),90)); begin
  return (select coalesce(jsonb_agg(to_jsonb(y) order by y.em desc), '[]'::jsonb) from (
    select x.em, x.tipo, x.detalhe, x.recebida, m.nome motorista, s.nome setor from (
      select id rota, inicio em, 'inicio' tipo, '' detalhe, null::timestamptz recebida from public.rotas where empresa_id = e
      union all select id, fim, 'fim', '', null from public.rotas where empresa_id = e and fim is not null
      union all select p.rota_id, p.inicio, 'pausa', p.motivo, null from public.pausas p join public.rotas r on r.id = p.rota_id where r.empresa_id = e
      union all select p.rota_id, p.fim, 'retorno', p.motivo, null from public.pausas p join public.rotas r on r.id = p.rota_id where r.empresa_id = e and p.fim is not null
      union all select x.rota_id, x.feita_em, x.modo, c.endereco, x.recebida_em from public.rondas x join public.clientes c on c.id = x.cliente_id where x.empresa_id = e
    ) x join public.rotas r on r.id = x.rota join public.motoristas m on m.id = r.motorista_id join public.setores s on s.id = r.setor_id
    where x.em >= desde and (p_motorista is null or m.id = p_motorista) and (p_setor is null or s.id = p_setor)
    order by x.em desc limit 500) y);
end $$;

-- ───────── permissões das funções ─────────
do $$ declare f record; begin
  for f in select p.oid::regprocedure as assinatura, p.proname from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = any (array[
      'ronda_imutavel','_distancia','_empresa_do_dono','_sem_cadastro','meu_perfil','criar_empresa','convite_info',
      'entrar_motorista','entrar_cliente','entrar_casa','minha_casa','minha_rota','enviar_eventos',
      'dono_dados','dono_empresa','dono_setor','dono_motorista','dono_cliente','dono_registros'])
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.assinatura);
    if left(f.proname,1) <> '_' and f.proname <> 'ronda_imutavel' then
      execute format('grant execute on function %s to authenticated', f.assinatura);
    end if;
  end loop;
end $$;
grant execute on function public.convite_info(text) to anon;

commit;
