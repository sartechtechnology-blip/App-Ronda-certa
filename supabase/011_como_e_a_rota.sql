-- App Ronda Certa: o dono escolhe como a rota funciona.
--   Início: um setor por vez, ou todos os setores do motorista juntos.
--   Fim da volta: recomeça pela primeira casa, ou volta pelo mesmo caminho (última, penúltima, ...).
-- Rode depois do 010_excluir_cliente.sql, uma vez só.
begin;

alter table public.empresas add column rota_junta boolean not null default true, add column rota_vaivem boolean not null default false;
create function public.dono_rota(p_junta boolean, p_vaivem boolean) returns void
language sql security definer set search_path = '' as $$
  update public.empresas set rota_junta = p_junta, rota_vaivem = p_vaivem where id = public._empresa_do_dono()
$$;

alter table public.rotas add column todos boolean not null default false, add column setores uuid[] not null default '{}';
update public.rotas set setores = array[setor_id];
-- Em qual setor a casa estava na hora da ronda.
alter table public.rondas add column setor_id uuid;
alter table public.ocorrencias add column setor_id uuid;

-- Rota única acompanha os setores que o motorista tem agora.
create function public._setores_da_rota(r public.rotas) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select case when r.todos then coalesce((select array_agg(id order by nome) from public.setores where motorista_id = r.motorista_id), r.setores) else r.setores end
$$;
-- Setor entregue no meio da rota entra nela; o que saiu ainda aceita as rondas feitas sem internet.
create function public.setor_entra_na_rota() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.motorista_id is not null then
    update public.rotas set setores = setores || new.id where motorista_id = new.motorista_id and fim is null and todos and new.id <> all(setores);
  end if;
  return null;
end $$;
create trigger setor_entra_na_rota after insert or update of motorista_id on public.setores for each row execute function public.setor_entra_na_rota();

-- Iguais às anteriores, agora com vários setores na mesma rota.
create or replace function public.enviar_eventos(p_eventos jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m public.motoristas; emp public.empresas; ev jsonb; r public.rotas; c public.clientes;
  quando timestamptz; d float8; v_setores uuid[]; v_setor uuid; v_modo text; saida jsonb := '[]'::jsonb; v_lat float8; v_lng float8;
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
          -- Rota única: todos os setores do motorista. App antigo ainda manda um setor só.
          select array_agg(id order by nome) into v_setores from public.setores where empresa_id = m.empresa_id and motorista_id = m.id;
          v_setor := (ev->>'setor_id')::uuid;
          if coalesce((ev->>'todos')::boolean, false) then
            if v_setores is null then raise exception 'Nenhum setor está com este motorista'; end if;
            if v_setor is null or v_setor <> all(v_setores) then v_setor := v_setores[1]; end if;
          else
            if v_setores is null or v_setor is null or v_setor <> all(v_setores) then raise exception 'Setor não é deste motorista'; end if;
            v_setores := array[v_setor];
          end if;
          if exists (select 1 from public.rotas where motorista_id = m.id and fim is null)
            then raise exception 'Já existe uma rota aberta'; end if;
          insert into public.rotas (id, empresa_id, motorista_id, setor_id, inicio, todos, setores)
          values ((ev->>'id')::uuid, m.empresa_id, m.id, v_setor, quando, coalesce((ev->>'todos')::boolean, false), v_setores);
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
              and (feita_em > coalesce((select max(fim) from public.voltas where rota_id = r.id), '-infinity')
                -- Indo e voltando, a casa da virada vale para as duas voltas.
                or (emp.rota_vaivem and feita_em = (select max(fim) from public.voltas where rota_id = r.id)))),
            (select count(*) from public.clientes where setor_id = any(public._setores_da_rota(r)) and status = 'ativo')
          on conflict (id) do nothing;
        elsif ev->>'tipo' = 'ronda' then
          if r.fim is not null and quando > r.fim then raise exception 'Rota já encerrada'; end if;
          select * into c from public.clientes where id = (ev->>'cliente_id')::uuid and empresa_id = m.empresa_id;
          if c.id is null or c.setor_id is null or not (c.setor_id = any(r.setores) or c.setor_id = any(public._setores_da_rota(r))) then raise exception 'Casa fora do setor da rota'; end if;
          v_lat := (ev->>'lat')::float8; v_lng := (ev->>'lng')::float8;
          d := public._distancia(v_lat, v_lng, c.lat, c.lng);
          -- Só vale como GPS se a posição estiver mesmo perto da casa.
          v_modo := case when ev->>'modo' = 'gps' and d <= emp.raio_m + 30 then 'gps' else 'manual' end;
          insert into public.rondas (id, empresa_id, rota_id, cliente_id, modo, feita_em, lat, lng, distancia_m, setor_id)
          values ((ev->>'id')::uuid, m.empresa_id, r.id, c.id, v_modo, quando, v_lat, v_lng, round(d)::int, c.setor_id)
          on conflict (id) do nothing;
        elsif ev->>'tipo' = 'ocorrencia' then
          if r.fim is not null and quando > r.fim then raise exception 'Rota já encerrada'; end if;
          select * into c from public.clientes where id = (ev->>'cliente_id')::uuid and empresa_id = m.empresa_id;
          if c.id is null or c.setor_id is null or not (c.setor_id = any(r.setores) or c.setor_id = any(public._setores_da_rota(r))) then raise exception 'Casa fora do setor da rota'; end if;
          v_lat := (ev->>'lat')::float8; v_lng := (ev->>'lng')::float8;
          d := public._distancia(v_lat, v_lng, c.lat, c.lng);
          if d is null or d > emp.raio_manual_m + 30 then raise exception 'Chegue mais perto da casa para registrar a ocorrência'; end if;
          insert into public.ocorrencias (id, empresa_id, motorista_id, rota_id, cliente_id, tipo, obs, em, setor_id)
          values ((ev->>'id')::uuid, m.empresa_id, m.id, r.id, c.id, ev->>'ocorrencia', coalesce(trim(ev->>'obs'), ''), quando, c.setor_id)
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
  return (select jsonb_build_object('nome',m.nome,'empresa',e.nome,'raio',e.raio_m,'raio_manual',e.raio_manual_m,'limite_pausa',e.limite_pausa_min,'junta',e.rota_junta,'vaivem',e.rota_vaivem,
    'setores', coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'nome',s.nome,'cor',s.cor) order by s.nome)
       from public.setores s where s.empresa_id = m.empresa_id and (s.motorista_id = m.id or s.id = any(public._setores_da_rota(r)))), '[]'::jsonb),
    'casas', coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'setor_id',c.setor_id,'endereco',c.endereco,'lat',c.lat,'lng',c.lng,'app',c.user_id is not null) order by c.endereco)
       from public.clientes c join public.setores s on s.id = c.setor_id
       where c.empresa_id = m.empresa_id and c.status = 'ativo' and (s.motorista_id = m.id or s.id = any(public._setores_da_rota(r)))), '[]'::jsonb),
    'rota', case when r.id is null then null else jsonb_build_object('id',r.id,'setor_id',r.setor_id,'setores',to_jsonb(public._setores_da_rota(r)),'inicio',r.inicio,
       'volta', 1 + (select count(*) from public.voltas where rota_id = r.id),
       'volta_desde', (select max(fim) from public.voltas where rota_id = r.id),
       'pausa', (select jsonb_build_object('id',p.id,'motivo',p.motivo,'inicio',p.inicio) from public.pausas p where p.rota_id = r.id and p.fim is null),
       'feitas', coalesce((select jsonb_object_agg(x.cliente_id, x.em) from
          (select cliente_id, max(feita_em) em from public.rondas where rota_id = r.id group by 1) x), '{}'::jsonb)) end)
    from public.empresas e where e.id = m.empresa_id);
end $$;

create or replace function public.dono_ao_vivo() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  return coalesce((select jsonb_agg(jsonb_build_object('motorista_id',r.motorista_id,'setor_id',r.setor_id,'setores',to_jsonb(public._setores_da_rota(r)),'inicio',r.inicio,
      'volta', 1 + (select count(*) from public.voltas where rota_id = r.id),
      'casas', (select count(distinct cliente_id) from public.rondas where rota_id = r.id
                 and (feita_em > coalesce((select max(fim) from public.voltas where rota_id = r.id), '-infinity')
                -- Indo e voltando, a casa da virada vale para as duas voltas.
                or ((select rota_vaivem from public.empresas where id = e) and feita_em = (select max(fim) from public.voltas where rota_id = r.id)))),
      'pausa', (select jsonb_build_object('motivo',p.motivo,'inicio',p.inicio) from public.pausas p where p.rota_id = r.id and p.fim is null),
      'posicao', (select jsonb_build_object('lat',x.lat,'lng',x.lng,'ha_s',greatest(0, extract(epoch from now() - x.em))::int) from public.posicoes x where x.rota_id = r.id),
      'ultima', (select jsonb_build_object('em',x.feita_em,'lat',coalesce(x.lat,c.lat),'lng',coalesce(x.lng,c.lng),'endereco',c.endereco)
                 from public.rondas x join public.clientes c on c.id = x.cliente_id where x.rota_id = r.id order by x.feita_em desc limit 1)) order by r.inicio)
    from public.rotas r where r.empresa_id = e and r.fim is null), '[]'::jsonb);
end $$;

drop function public._registros(uuid, timestamptz, timestamptz);
create or replace function public._registros(p_empresa uuid, p_de timestamptz, p_ate timestamptz)
returns table (em timestamptz, tipo text, detalhe text, recebida timestamptz, motorista_id uuid, motorista text, setor_id uuid, setor text, setores uuid[])
language sql stable security definer set search_path = '' as $$
  select x.em, x.tipo, x.detalhe, x.recebida, m.id, m.nome,
    coalesce(x.setor_id, case when cardinality(r.setores) = 1 then r.setores[1] end),
    coalesce((select nome from public.setores where id = x.setor_id), (select string_agg(nome, ', ' order by nome) from public.setores where id = any(r.setores)), ''),
    case when x.setor_id is null then r.setores else array[x.setor_id] end from (
    select r.id rota, r.inicio em, 'inicio' tipo, '' detalhe, null::timestamptz recebida, null::uuid setor_id from public.rotas r where r.empresa_id = p_empresa
    union all select r.id, r.fim, 'fim', '', null, null from public.rotas r where r.empresa_id = p_empresa and r.fim is not null
    union all select p.rota_id, p.inicio, 'pausa', p.motivo, null, null from public.pausas p join public.rotas r on r.id = p.rota_id where r.empresa_id = p_empresa
    union all select p.rota_id, p.fim, 'retorno', p.motivo, null, null from public.pausas p join public.rotas r on r.id = p.rota_id where r.empresa_id = p_empresa and p.fim is not null
    union all select v.rota_id, v.fim, 'volta', v.casas || ' de ' || v.total || ' casas', null, null from public.voltas v join public.rotas r on r.id = v.rota_id where r.empresa_id = p_empresa
    union all select y.rota_id, y.feita_em, y.modo, c.endereco, y.recebida_em, coalesce(y.setor_id, t.setor_id) from public.rondas y join public.clientes c on c.id = y.cliente_id join public.rotas t on t.id = y.rota_id
       where y.empresa_id = p_empresa and y.feita_em >= p_de and y.feita_em < p_ate
    union all select o.rota_id, o.em, 'ocorrencia', public._ocorrencia(o.tipo) || case when o.obs <> '' then ': ' || o.obs else '' end || '. ' || c.endereco, o.recebida_em, coalesce(o.setor_id, c.setor_id)
       from public.ocorrencias o join public.clientes c on c.id = o.cliente_id where o.empresa_id = p_empresa
  ) x join public.rotas r on r.id = x.rota join public.motoristas m on m.id = r.motorista_id
  where x.em >= p_de and x.em < p_ate
  union all select a.criado_em, 'sos', a.mensagem, null, m.id, m.nome, (select s.id from public.setores s where s.motorista_id = m.id order by s.nome limit 1),
      coalesce((select string_agg(s.nome, ', ' order by s.nome) from public.setores s where s.motorista_id = m.id), 'Sem setor'),
      coalesce((select array_agg(s.id) from public.setores s where s.motorista_id = m.id), '{}')
    from public.alertas a join public.motoristas m on m.id = a.motorista_id where a.empresa_id = p_empresa and a.criado_em >= p_de and a.criado_em < p_ate
$$;

revoke all on function public.dono_rota(boolean, boolean), public._setores_da_rota(public.rotas), public.setor_entra_na_rota(), public._registros(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.dono_rota(boolean, boolean) to authenticated;

commit;
