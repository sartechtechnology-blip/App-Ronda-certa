-- App Ronda Certa: ocorrência na casa. O motorista registra e o alerta vai só para o morador.
-- O dono vê em Registros. Rode depois do 008_registros_no_aparelho.sql, uma vez só.
begin;

create table public.ocorrencias (
  id uuid primary key,
  empresa_id uuid not null references public.empresas(id),
  motorista_id uuid not null,
  rota_id uuid not null references public.rotas(id),
  cliente_id uuid not null references public.clientes(id),
  tipo text not null check (tipo in ('portao','porta','cachorro','muro','suspeito','alarme','outro')),
  obs text not null default '' check (length(obs) <= 200),
  em timestamptz not null,
  recebida_em timestamptz not null default now(),
  avisada_em timestamptz,
  vista_em timestamptz,
  check (tipo <> 'outro' or length(obs) >= 3),
  foreign key (empresa_id, motorista_id) references public.motoristas(empresa_id, id)
);
create index on public.ocorrencias (cliente_id, em desc);
create index on public.ocorrencias (empresa_id, em);
alter table public.ocorrencias enable row level security;
revoke all on public.ocorrencias from public, anon, authenticated;

create function public._ocorrencia(p text) returns text language sql immutable set search_path = '' as $$
  select case p when 'portao' then 'Portão aberto' when 'porta' then 'Porta ou janela aberta' when 'cachorro' then 'Cachorro do lado de fora'
    when 'muro' then 'Pessoa pulou o muro' when 'suspeito' then 'Pessoa ou veículo suspeito' when 'alarme' then 'Barulho ou alarme tocando' else 'Ocorrência' end
$$;

-- Morador: vê só as da casa dele e marca como vista.
create function public.minhas_ocorrencias() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'tipo',x.tipo,'nome',public._ocorrencia(x.tipo),'obs',x.obs,'em',x.em,'vista',x.vista_em is not null,'endereco',x.endereco) order by x.em desc), '[]'::jsonb)
    from (select o.*, c.endereco from public.ocorrencias o join public.clientes c on c.id = o.cliente_id
           where c.user_id = auth.uid() and c.status = 'ativo' and o.em > now() - interval '30 days' order by o.em desc limit 50) x
$$;
create function public.ocorrencia_vista(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.ocorrencias o set vista_em = now() from public.clientes c
   where o.id = p_id and c.id = o.cliente_id and c.user_id = auth.uid() and o.vista_em is null
$$;

-- Servidor: devolve só os aparelhos do morador daquela casa, uma vez por ocorrência.
create function public.srv_ocorrencia_avisar(p_user uuid, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.ocorrencias; begin
  update public.ocorrencias x set avisada_em = now() from public.motoristas y
   where x.id = p_id and y.id = x.motorista_id and y.user_id = p_user and x.avisada_em is null and x.em > now() - interval '12 hours' returning x.* into o;
  if o.id is null then return null; end if;
  return (select jsonb_build_object('titulo', public._ocorrencia(o.tipo), 'corpo', case when o.obs <> '' then o.obs || '. ' else '' end || c.endereco,
      'aparelhos', coalesce((select jsonb_agg(jsonb_build_object('endereco', p.endereco, 'p256dh', p.p256dh, 'auth', p.auth)) from public.aparelhos p where p.user_id = c.user_id), '[]'::jsonb))
    from public.clientes c where c.id = o.cliente_id and c.status = 'ativo');
end $$;

-- O morador também pode receber notificação. O SOS continua indo só para o dono e os motoristas.
create or replace function public.salvar_aparelho(p_endereco text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public._equipe()) and not exists (select 1 from public.clientes where user_id = auth.uid() and status = 'ativo')
    then raise exception 'Seu acesso ainda não recebe alertas'; end if;
  insert into public.aparelhos (endereco, user_id, p256dh, auth) values (p_endereco, auth.uid(), p_p256dh, p_auth)
  on conflict (endereco) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, criado_em = now();
end $$;

-- Iguais às anteriores, com a ocorrência incluída.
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
        elsif ev->>'tipo' = 'ocorrencia' then
          if r.fim is not null and quando > r.fim then raise exception 'Rota já encerrada'; end if;
          select * into c from public.clientes where id = (ev->>'cliente_id')::uuid and empresa_id = m.empresa_id;
          if c.id is null or c.setor_id is distinct from r.setor_id then raise exception 'Casa fora do setor da rota'; end if;
          v_lat := (ev->>'lat')::float8; v_lng := (ev->>'lng')::float8;
          d := public._distancia(v_lat, v_lng, c.lat, c.lng);
          if d is null or d > emp.raio_manual_m + 30 then raise exception 'Chegue mais perto da casa para registrar a ocorrência'; end if;
          insert into public.ocorrencias (id, empresa_id, motorista_id, rota_id, cliente_id, tipo, obs, em)
          values ((ev->>'id')::uuid, m.empresa_id, m.id, r.id, c.id, ev->>'ocorrencia', coalesce(trim(ev->>'obs'), ''), quando)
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

create or replace function public.minha_rota() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.motoristas; r public.rotas; begin
  select * into m from public.motoristas where user_id = auth.uid() and status = 'ativo';
  if m.id is null then raise exception 'Motorista sem acesso ativo'; end if;
  select * into r from public.rotas where motorista_id = m.id and fim is null;
  return (select jsonb_build_object('nome',m.nome,'empresa',e.nome,'raio',e.raio_m,'raio_manual',e.raio_manual_m,'limite_pausa',e.limite_pausa_min,
    'setores', coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'nome',s.nome) order by s.nome)
       from public.setores s where s.empresa_id = m.empresa_id and (s.motorista_id = m.id or s.id = r.setor_id)), '[]'::jsonb),
    'casas', coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'setor_id',c.setor_id,'endereco',c.endereco,'lat',c.lat,'lng',c.lng,'app',c.user_id is not null) order by c.endereco)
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

create or replace function public._registros(p_empresa uuid, p_de timestamptz, p_ate timestamptz)
returns table (em timestamptz, tipo text, detalhe text, recebida timestamptz, motorista_id uuid, motorista text, setor_id uuid, setor text)
language sql stable security definer set search_path = '' as $$
  select x.em, x.tipo, x.detalhe, x.recebida, m.id, m.nome, s.id, s.nome from (
    select r.id rota, r.inicio em, 'inicio' tipo, '' detalhe, null::timestamptz recebida from public.rotas r where r.empresa_id = p_empresa
    union all select r.id, r.fim, 'fim', '', null from public.rotas r where r.empresa_id = p_empresa and r.fim is not null
    union all select p.rota_id, p.inicio, 'pausa', p.motivo, null from public.pausas p join public.rotas r on r.id = p.rota_id where r.empresa_id = p_empresa
    union all select p.rota_id, p.fim, 'retorno', p.motivo, null from public.pausas p join public.rotas r on r.id = p.rota_id where r.empresa_id = p_empresa and p.fim is not null
    union all select v.rota_id, v.fim, 'volta', v.casas || ' de ' || v.total || ' casas', null from public.voltas v join public.rotas r on r.id = v.rota_id where r.empresa_id = p_empresa
    union all select y.rota_id, y.feita_em, y.modo, c.endereco, y.recebida_em from public.rondas y join public.clientes c on c.id = y.cliente_id
       where y.empresa_id = p_empresa and y.feita_em >= p_de and y.feita_em < p_ate
    union all select o.rota_id, o.em, 'ocorrencia', public._ocorrencia(o.tipo) || case when o.obs <> '' then ': ' || o.obs else '' end || '. ' || c.endereco, o.recebida_em
       from public.ocorrencias o join public.clientes c on c.id = o.cliente_id where o.empresa_id = p_empresa
  ) x join public.rotas r on r.id = x.rota join public.motoristas m on m.id = r.motorista_id join public.setores s on s.id = r.setor_id
  where x.em >= p_de and x.em < p_ate
  union all select a.criado_em, 'sos', a.mensagem, null, m.id, m.nome, (select s.id from public.setores s where s.motorista_id = m.id order by s.nome limit 1),
      coalesce((select string_agg(s.nome, ', ' order by s.nome) from public.setores s where s.motorista_id = m.id), 'Sem setor')
    from public.alertas a join public.motoristas m on m.id = a.motorista_id where a.empresa_id = p_empresa and a.criado_em >= p_de and a.criado_em < p_ate
$$;

create or replace function public.sinal() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare st text; d text; a jsonb; v text; begin
  select status into st from public.motoristas where user_id = auth.uid();
  if st is null then
    if exists (select 1 from public.empresas where dono = auth.uid()) then st := 'dono';
    else select status into st from public.clientes where user_id = auth.uid() limit 1; 
      return jsonb_build_object('p', st, 'o', (select left(md5(string_agg(o.id::text || (o.vista_em is null)::text, ',' order by o.em)), 10)
        from public.ocorrencias o join public.clientes c on c.id = o.cliente_id where c.user_id = auth.uid() and o.em > now() - interval '30 days')); end if;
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

revoke all on function public._ocorrencia(text), public.minhas_ocorrencias(), public.ocorrencia_vista(uuid), public.srv_ocorrencia_avisar(uuid, uuid) from public, anon, authenticated;
grant execute on function public.minhas_ocorrencias(), public.ocorrencia_vista(uuid) to authenticated;
grant execute on function public.srv_ocorrencia_avisar(uuid, uuid) to service_role;

commit;
