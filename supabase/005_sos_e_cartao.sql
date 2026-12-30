-- App Ronda Certa: SOS do motorista e pagamento com cartão dentro do app.
-- Rode depois do 004_mercado_pago.sql, uma vez só.
begin;

-- ═════════ cartão ═════════
-- Chave pública da conta de cada empresa: serve só para montar os campos do cartão na tela.
alter table public.contas_mp add column chave_publica text;
create function public.srv_mp_publica(p_empresa uuid, p_chave text) returns void
language sql security definer set search_path = '' as $$ update public.contas_mp set chave_publica = p_chave where empresa_id = p_empresa $$;

-- ═════════ SOS ═════════
create table public.alertas (
  id uuid primary key,
  empresa_id uuid not null,
  motorista_id uuid not null,
  mensagem text not null check (length(trim(mensagem)) between 1 and 300),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  criado_em timestamptz not null default now(),
  avisado_em timestamptz,
  encerrado_em timestamptz,
  foreign key (empresa_id, motorista_id) references public.motoristas(empresa_id, id)
);
create index on public.alertas (empresa_id, criado_em desc);
create table public.alerta_respostas (
  alerta_id uuid not null references public.alertas(id),
  user_id uuid not null references auth.users(id),
  nome text not null,
  em timestamptz not null default now(),
  primary key (alerta_id, user_id)
);
-- Celulares que aceitaram receber notificação.
create table public.aparelhos (
  endereco text primary key check (length(endereco) <= 1000 and endereco ~ '^https://([a-z0-9-]+\.)*(googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)/'),
  user_id uuid not null references auth.users(id),
  p256dh text not null check (length(p256dh) between 80 and 100),
  auth text not null check (length(auth) between 16 and 40),
  criado_em timestamptz not null default now()
);
create index on public.aparelhos (user_id);
-- Par de chaves das notificações. O servidor cria sozinho na primeira vez.
create table public.push_chaves (id int primary key default 1 check (id = 1), chaves jsonb not null);

do $$ declare t text; begin
  foreach t in array array['alertas','alerta_respostas','aparelhos','push_chaves'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- Quem participa dos alertas: o dono e os motoristas ativos.
create function public._equipe() returns table (empresa_id uuid, nome text, motorista_id uuid)
language sql stable security definer set search_path = '' as $$
  select e.id, 'Dono'::text, null::uuid from public.empresas e where e.dono = auth.uid()
  union all select m.empresa_id, m.nome, m.id from public.motoristas m where m.user_id = auth.uid() and m.status = 'ativo'
$$;

create function public.enviar_sos(p_id uuid, p_mensagem text, p_lat float8, p_lng float8) returns void
language plpgsql security definer set search_path = '' as $$
declare q record; begin
  select * into q from public._equipe() where motorista_id is not null;
  if q.motorista_id is null then raise exception 'Motorista sem acesso ativo'; end if;
  insert into public.alertas (id, empresa_id, motorista_id, mensagem, lat, lng)
  values (p_id, q.empresa_id, q.motorista_id, trim(p_mensagem), p_lat, p_lng) on conflict (id) do nothing;
end $$;

create function public.alertas_abertos() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'nome',m.nome,'telefone',m.telefone,'mensagem',a.mensagem,'lat',a.lat,'lng',a.lng,'em',a.criado_em,
      'meu', a.motorista_id is not distinct from q.motorista_id, 'pode_encerrar', q.motorista_id is null or a.motorista_id = q.motorista_id,
      'respondi', exists (select 1 from public.alerta_respostas where alerta_id = a.id and user_id = auth.uid()),
      'indo', coalesce((select jsonb_agg(r.nome order by r.em) from public.alerta_respostas r where r.alerta_id = a.id), '[]'::jsonb)) order by a.criado_em), '[]'::jsonb)
    from public._equipe() q join public.alertas a on a.empresa_id = q.empresa_id join public.motoristas m on m.id = a.motorista_id
   where a.encerrado_em is null and a.criado_em > now() - interval '12 hours'
$$;

create function public.responder_sos(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.alerta_respostas (alerta_id, user_id, nome)
  select a.id, auth.uid(), q.nome from public._equipe() q join public.alertas a on a.empresa_id = q.empresa_id
   where a.id = p_id and a.encerrado_em is null and a.motorista_id is distinct from q.motorista_id
  on conflict do nothing;
end $$;

create function public.encerrar_sos(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.alertas a set encerrado_em = now() from public._equipe() q
   where a.id = p_id and a.empresa_id = q.empresa_id and (q.motorista_id is null or a.motorista_id = q.motorista_id) and a.encerrado_em is null;
end $$;

create function public.salvar_aparelho(p_endereco text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public._equipe()) then raise exception 'Só o dono e os motoristas recebem alertas'; end if;
  insert into public.aparelhos (endereco, user_id, p256dh, auth) values (p_endereco, auth.uid(), p_p256dh, p_auth)
  on conflict (endereco) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, criado_em = now();
end $$;
create function public.remover_aparelho(p_endereco text) returns void
language sql security definer set search_path = '' as $$ delete from public.aparelhos where endereco = p_endereco and user_id = auth.uid() $$;

-- ───────── só para o servidor ─────────
create function public.srv_push_chaves(p_novas jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_novas is not null then insert into public.push_chaves (chaves) values (p_novas) on conflict (id) do nothing; end if;
  return (select chaves from public.push_chaves);
end $$;

-- Devolve para quem avisar, uma vez só por alerta, e só se quem pede é o autor.
create function public.srv_sos_avisar(p_user uuid, p_alerta uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.alertas; m public.motoristas; begin
  update public.alertas x set avisado_em = now() from public.motoristas y
   where x.id = p_alerta and y.id = x.motorista_id and y.user_id = p_user and y.status = 'ativo' and x.avisado_em is null returning x.* into a;
  if a.id is null then return null; end if;
  select * into m from public.motoristas where id = a.motorista_id;
  return jsonb_build_object('titulo', 'SOS: ' || m.nome, 'corpo', a.mensagem, 'aparelhos', coalesce((
    select jsonb_agg(jsonb_build_object('endereco', p.endereco, 'p256dh', p.p256dh, 'auth', p.auth)) from public.aparelhos p
     where p.user_id <> p_user and (p.user_id = (select dono from public.empresas where id = a.empresa_id)
        or exists (select 1 from public.motoristas z where z.user_id = p.user_id and z.empresa_id = a.empresa_id and z.status = 'ativo'))), '[]'::jsonb));
end $$;
create function public.srv_aparelho_morto(p_endereco text) returns void
language sql security definer set search_path = '' as $$ delete from public.aparelhos where endereco = p_endereco $$;

-- O SOS também aparece nos registros do dono.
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
    union all select a.criado_em, 'sos', a.mensagem, null, m.nome, coalesce((select string_agg(s.nome, ', ' order by s.nome) from public.setores s where s.motorista_id = m.id), 'Sem setor')
      from public.alertas a join public.motoristas m on m.id = a.motorista_id
     where a.empresa_id = e and a.criado_em >= desde and (p_motorista is null or m.id = p_motorista)
       and (p_setor is null or exists (select 1 from public.setores s where s.id = p_setor and s.motorista_id = m.id))
    order by em desc limit 500) y);
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as assinatura, p.proname from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = any (array['srv_mp_publica','_equipe','enviar_sos','alertas_abertos','responder_sos','encerrar_sos',
      'salvar_aparelho','remover_aparelho','srv_push_chaves','srv_sos_avisar','srv_aparelho_morto'])
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.assinatura);
    if f.proname like 'srv\_%' then execute format('grant execute on function %s to service_role', f.assinatura);
    elsif f.proname <> '_equipe' then execute format('grant execute on function %s to authenticated', f.assinatura); end if;
  end loop;
end $$;

commit;
