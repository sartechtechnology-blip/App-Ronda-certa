-- App Ronda Certa: endereço não repete na mesma empresa, e um cliente pode ter várias casas no mesmo login.
-- Rode depois do 011_como_e_a_rota.sql, uma vez só. Não existe 012.
begin;

-- ═════════ endereço repetido ═════════
-- Compara sem ligar para maiúscula, acento, pontuação e abreviação: "R. das Flôres, nº 90" = "rua das flores 90".
create function public._endereco(t text) returns text language plpgsql immutable set search_path = '' as $$
declare x text := lower(translate(coalesce(t, ''), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ', 'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn')); begin
  x := trim(regexp_replace(x, '[^a-z0-9]+', ' ', 'g'));
  x := regexp_replace(x, '\mn(o|r|um|umero)? (?=[0-9])|\mnumero (?=[0-9])', '', 'g');
  x := regexp_replace(x, '^r ', 'rua ');
  x := regexp_replace(x, '^(av|aven) ', 'avenida ');
  x := regexp_replace(x, '^(tv|trav) ', 'travessa ');
  x := regexp_replace(x, '^al ', 'alameda ');
  x := regexp_replace(x, '^(pc|pca) ', 'praca ');
  x := regexp_replace(x, '^(est|estr) ', 'estrada ');
  x := regexp_replace(x, '^rod ', 'rodovia ');
  x := regexp_replace(x, '\m(ap|apt|apartamento) (?=[0-9])', 'apto ', 'g');
  x := regexp_replace(x, '\m(jd|jardim) ', 'jardim ', 'g');
  return x;
end $$;

create function public.endereco_unico() returns trigger language plpgsql security definer set search_path = '' as $$
declare v text := public._endereco(new.endereco); o public.clientes; begin
  if new.status = 'excluido' then return new; end if;
  -- Quem já estava repetido antes continua podendo ser editado.
  if tg_op = 'UPDATE' and public._endereco(old.endereco) = v then return new; end if;
  perform pg_advisory_xact_lock(hashtext(new.empresa_id::text));
  select * into o from public.clientes where empresa_id = new.empresa_id and id <> new.id and status <> 'excluido' and public._endereco(endereco) = v limit 1;
  if o.id is null then return new; end if;
  if exists (select 1 from public.empresas where id = new.empresa_id and dono = auth.uid()) then
    raise exception 'Este endereço já está cadastrado para %. Se for outra casa no mesmo número, acrescente o complemento, como fundos, casa 2 ou apto 12.',
      o.nome || case o.status when 'inativo' then ' (desativado)' when 'pendente' then ' (aguardando aprovação)' else '' end;
  end if;
  raise exception 'Este endereço já está cadastrado. Se a casa é sua, peça o link dela para a empresa. Se for outra casa no mesmo número, acrescente o complemento, como fundos, casa 2 ou apto 12.';
end $$;
create trigger endereco_unico before insert or update of endereco, status on public.clientes for each row execute function public.endereco_unico();

-- ═════════ várias casas no mesmo login ═════════
alter table public.clientes drop constraint clientes_user_id_key;
create index clientes_user on public.clientes (user_id);

create function public._so_cliente() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Entre na sua conta primeiro'; end if;
  if exists (select 1 from public.empresas where dono = auth.uid()) or exists (select 1 from public.motoristas where user_id = auth.uid())
    then raise exception 'Esta conta já é de um dono ou motorista. Use outro e-mail para o cliente.'; end if;
  if (select count(*) from public.clientes where user_id = auth.uid()) >= 20 then raise exception 'Limite de 20 casas por conta'; end if;
end $$;

create function public.minhas_casas() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.clientes; begin
  for c in select * from public.clientes where user_id = auth.uid() and status = 'ativo' loop perform public._cobrancas_em_dia(c.empresa_id, c.id); end loop;
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'endereco',x.endereco,'status',x.status,'empresa',e.nome,
      'vencidas',(select count(*) from public.cobrancas k where k.cliente_id = x.id and k.status = 'aberta' and k.vence_em < (now() at time zone 'America/Sao_Paulo')::date)) order by x.status, x.criado_em)
    from public.clientes x join public.empresas e on e.id = x.empresa_id where x.user_id = auth.uid() and x.status in ('ativo','pendente')), '[]'::jsonb);
end $$;

-- Outra casa do mesmo cliente: aproveita nome, telefone e documento. O dono aprova como qualquer cadastro.
create function public.nova_casa(p_codigo text, p_endereco text, p_lat float8, p_lng float8) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.clientes; e uuid; begin
  perform public._so_cliente();
  select * into c from public.clientes where user_id = auth.uid() order by status = 'ativo' desc, criado_em limit 1;
  if c.id is null then raise exception 'Faça primeiro o seu cadastro'; end if;
  if p_codigo is null then e := c.empresa_id; else select id into e from public.empresas where codigo_cliente = p_codigo; end if;
  if e is null then raise exception 'Convite inválido'; end if;
  insert into public.clientes (empresa_id, user_id, nome, telefone, endereco, lat, lng, codigo, documento)
  values (e, auth.uid(), c.nome, c.telefone, trim(p_endereco), p_lat, p_lng, null, c.documento);
end $$;

-- Iguais às anteriores, agora para mais de uma casa.
create or replace function public.entrar_cliente(p_codigo text, p_nome text, p_telefone text, p_endereco text, p_lat float8, p_lng float8, p_documento text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid; begin
  perform public._so_cliente();
  select id into e from public.empresas where codigo_cliente = p_codigo;
  if e is null then raise exception 'Convite inválido'; end if;
  insert into public.clientes (empresa_id, user_id, nome, telefone, endereco, lat, lng, codigo, documento)
  values (e, auth.uid(), trim(p_nome), trim(p_telefone), trim(p_endereco), p_lat, p_lng, null, public._documento(p_documento));
end $$;

create or replace function public.entrar_casa(p_codigo text, p_documento text) returns void
language plpgsql security definer set search_path = '' as $$
declare d text; begin
  perform public._so_cliente();
  if p_documento is not null then d := public._documento(p_documento);
  else select documento into d from public.clientes where user_id = auth.uid() and documento is not null limit 1; end if;
  update public.clientes set user_id = auth.uid(), codigo = null, documento = coalesce(d, documento)
   where codigo = p_codigo and user_id is null and coalesce(d, documento) is not null;
  if not found then raise exception 'Convite inválido ou já usado'; end if;
end $$;

create or replace function public.meu_perfil() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('papel','dono','nome',nome,'status','ativo','falta_documento',documento is null) from public.empresas where dono = auth.uid()),
    (select jsonb_build_object('papel','motorista','nome',nome,'status',status,'falta_documento',documento is null) from public.motoristas where user_id = auth.uid()),
    (select jsonb_build_object('papel','cliente','nome',nome,'status',status,'falta_documento',documento is null) from public.clientes where user_id = auth.uid() order by status = 'ativo' desc, status = 'pendente' desc, criado_em limit 1),
    jsonb_build_object('papel',null))
$$;

drop function public.minha_casa(); drop function public.minha_conta(); drop function public.mp_situacao();
create or replace function public.minha_casa(p_cliente uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('nome',c.nome,'endereco',c.endereco,'status',c.status,'empresa',e.nome,
    'rondas', coalesce((select jsonb_agg(jsonb_build_object('em',r.feita_em,'modo',r.modo) order by r.feita_em desc)
      from (select feita_em, modo from public.rondas where cliente_id = c.id
            order by feita_em desc limit 60) r), '[]'::jsonb))
  from public.clientes c join public.empresas e on e.id = c.empresa_id
  where c.user_id = auth.uid() and (p_cliente is null or c.id = p_cliente)
  order by c.status = 'ativo' desc, c.criado_em limit 1
$$;

create or replace function public.minha_conta(p_cliente uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.clientes; begin
  select * into c from public.clientes where user_id = auth.uid() and status = 'ativo' and (p_cliente is null or id = p_cliente) order by criado_em limit 1;
  if c.id is null then raise exception 'Cadastro sem acesso ativo'; end if;
  perform public._cobrancas_em_dia(c.empresa_id, c.id);
  return (select jsonb_build_object('empresa',e.nome,'valor',coalesce(c.mensalidade_centavos,e.mensalidade_centavos),'dia',coalesce(c.vencimento_dia,e.vencimento_dia),
      'hoje', (now() at time zone 'America/Sao_Paulo')::date,
      'pix', case when e.pix_chave is not null then jsonb_build_object('chave',e.pix_chave,'nome',e.pix_nome,'cidade',e.pix_cidade) end,
      'cobrancas', coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'mes',k.mes,'valor',k.valor_centavos,'vence',k.vence_em,'status',k.status,'paga_em',k.paga_em) order by k.vence_em)
          from (select * from public.cobrancas where cliente_id = c.id order by vence_em desc limit 36) k), '[]'::jsonb))
    from public.empresas e where e.id = c.empresa_id);
end $$;

create or replace function public.mp_situacao(p_cliente uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e uuid; begin
  select id into e from public.empresas where dono = auth.uid();
  if e is not null then
    return jsonb_build_object('conectado', exists (select 1 from public.contas_mp where empresa_id = e),
      'desde', (select conectado_em from public.contas_mp where empresa_id = e),
      'repetidos', coalesce((select jsonb_agg(p.cobranca_id) from public.mp_pagamentos p join public.cobrancas k on k.id = p.cobranca_id where k.empresa_id = e and p.repetido), '[]'::jsonb));
  end if;
  select empresa_id into e from public.clientes where user_id = auth.uid() and status = 'ativo' and (p_cliente is null or id = p_cliente) order by criado_em limit 1;
  return jsonb_build_object('conectado', exists (select 1 from public.contas_mp where empresa_id = e));
end $$;

create or replace function public.sinal() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare st text; d text; a jsonb; v text; begin
  select status into st from public.motoristas where user_id = auth.uid();
  if st is null then
    if exists (select 1 from public.empresas where dono = auth.uid()) then st := 'dono';
    else select status into st from public.clientes where user_id = auth.uid() order by status = 'ativo' desc, status = 'pendente' desc limit 1; 
      return jsonb_build_object('p', st, 'c', (select left(md5(string_agg(id::text || status || endereco, ',' order by id)), 10) from public.clientes where user_id = auth.uid()), 'o', (select left(md5(string_agg(o.id::text || (o.vista_em is null)::text, ',' order by o.em)), 10)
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

create or replace function public.dono_excluir_cliente(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); c public.clientes; begin
  select * into c from public.clientes where id = p_id and empresa_id = e and status <> 'excluido' for update;
  if c.id is null then raise exception 'Cliente não encontrado'; end if;
  if exists (select 1 from public.cobrancas where cliente_id = p_id and status = 'informada')
    then raise exception 'Este cliente avisou que pagou. Confira o pagamento antes de excluir.'; end if;
  -- Quem ainda tem outra casa continua recebendo os avisos dela.
  if not exists (select 1 from public.clientes where user_id = c.user_id and id <> p_id) then delete from public.aparelhos where user_id = c.user_id; end if;
  if exists (select 1 from public.rondas where cliente_id = p_id) or exists (select 1 from public.ocorrencias where cliente_id = p_id)
     or exists (select 1 from public.cobrancas k where k.cliente_id = p_id and (k.status <> 'aberta' or k.mp_ordem is not null)) then
    update public.cobrancas set status = 'dispensada' where cliente_id = p_id and status = 'aberta';
    update public.clientes set status = 'excluido', user_id = null, telefone = '', documento = null, codigo = null where id = p_id;
  else
    delete from public.cobrancas where cliente_id = p_id;
    delete from public.clientes where id = p_id;
  end if;
end $$;

-- Sem posição não há distância. Antes dava um número enorme e a ronda manual sem GPS era recusada.
alter function public._distancia(float8, float8, float8, float8) strict;

-- Ronda confirmada à mão sem GPS aparece marcada para o dono.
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
    union all select y.rota_id, y.feita_em, y.modo, c.endereco || case when y.lat is null then ' (sem GPS)' else '' end, y.recebida_em, coalesce(y.setor_id, t.setor_id) from public.rondas y join public.clientes c on c.id = y.cliente_id join public.rotas t on t.id = y.rota_id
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

revoke all on function public._endereco(text), public.endereco_unico(), public._so_cliente(), public.minhas_casas(), public.nova_casa(text, text, float8, float8),
  public.minha_casa(uuid), public.minha_conta(uuid), public.mp_situacao(uuid) from public, anon, authenticated;
grant execute on function public.minhas_casas(), public.nova_casa(text, text, float8, float8), public.minha_casa(uuid), public.minha_conta(uuid), public.mp_situacao(uuid) to authenticated;

commit;

-- Endereços que já estavam repetidos antes desta trava (o certo é não aparecer nenhum).
select min(endereco) as endereco_repetido, count(*) as vezes from public.clientes where status <> 'excluido' group by empresa_id, public._endereco(endereco) having count(*) > 1;
