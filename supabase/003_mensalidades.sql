-- App Ronda Certa: mensalidades, Pix do dono e CPF ou CNPJ obrigatório.
-- Rode depois do 002_ao_vivo.sql, uma vez só.
begin;

alter table public.empresas
  add column mensalidade_centavos int check (mensalidade_centavos between 0 and 10000000),
  add column vencimento_dia int not null default 10 check (vencimento_dia between 1 and 28),
  add column pix_tipo text check (pix_tipo in ('cpf','cnpj','telefone','email','aleatoria')),
  add column pix_chave text check (length(pix_chave) between 5 and 77),
  add column pix_nome text check (length(pix_nome) between 2 and 25),
  add column pix_cidade text check (length(pix_cidade) between 2 and 15);

-- Vazio = usa o valor da empresa. Zero = isento.
alter table public.clientes
  add column mensalidade_centavos int check (mensalidade_centavos between 0 and 10000000),
  add column vencimento_dia int check (vencimento_dia between 1 and 28),
  add column cobrar_desde date;

create table public.cobrancas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null,
  cliente_id uuid not null,
  mes date not null,
  valor_centavos int not null check (valor_centavos > 0),
  vence_em date not null,
  status text not null default 'aberta' check (status in ('aberta','informada','paga','dispensada')),
  informada_em timestamptz,
  paga_em timestamptz,
  forma text check (forma in ('pix','dinheiro','outro')),
  unique (cliente_id, mes),
  foreign key (empresa_id, cliente_id) references public.clientes(empresa_id, id)
);
create index on public.cobrancas (empresa_id, status, vence_em);
alter table public.cobrancas enable row level security;
revoke all on public.cobrancas from public, anon, authenticated;

-- Cliente que deixa de ser ativo para de gerar cobrança; se voltar, recomeça da data da volta.
create function public.parar_cobranca() returns trigger language plpgsql set search_path = '' as $$
begin new.cobrar_desde := null; return new; end $$;
create trigger parar_cobranca before update of status on public.clientes
  for each row when (new.status <> 'ativo') execute function public.parar_cobranca();

-- Deixa as cobranças em dia: cria as que faltam até o próximo vencimento e corrige as futuras em aberto.
create function public._cobrancas_em_dia(p_empresa uuid, p_cliente uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date; begin
  update public.clientes c set cobrar_desde = case when coalesce(c.mensalidade_centavos, e.mensalidade_centavos, 0) > 0 then hoje end
    from public.empresas e
   where e.id = p_empresa and c.empresa_id = e.id and (p_cliente is null or c.id = p_cliente) and c.status = 'ativo'
     and (c.cobrar_desde is null) = (coalesce(c.mensalidade_centavos, e.mensalidade_centavos, 0) > 0);

  delete from public.cobrancas k using public.clientes c
   where c.id = k.cliente_id and k.empresa_id = p_empresa and (p_cliente is null or c.id = p_cliente)
     and k.status = 'aberta' and k.vence_em >= hoje and c.cobrar_desde is null;

  update public.cobrancas k set valor_centavos = coalesce(c.mensalidade_centavos, e.mensalidade_centavos),
         vence_em = greatest(hoje, k.mes + coalesce(c.vencimento_dia, e.vencimento_dia) - 1)
    from public.clientes c, public.empresas e
   where c.id = k.cliente_id and e.id = k.empresa_id and k.empresa_id = p_empresa and (p_cliente is null or c.id = p_cliente)
     and k.status = 'aberta' and k.vence_em >= hoje and c.cobrar_desde is not null
     and (k.valor_centavos, k.vence_em) is distinct from
         (coalesce(c.mensalidade_centavos, e.mensalidade_centavos), greatest(hoje, k.mes + coalesce(c.vencimento_dia, e.vencimento_dia) - 1));

  insert into public.cobrancas (empresa_id, cliente_id, mes, valor_centavos, vence_em)
  select c.empresa_id, c.id, m::date, coalesce(c.mensalidade_centavos, e.mensalidade_centavos), m::date + d.dia - 1
    from public.clientes c join public.empresas e on e.id = c.empresa_id
    cross join lateral (select coalesce(c.vencimento_dia, e.vencimento_dia) dia) d
    cross join lateral generate_series(date_trunc('month', c.cobrar_desde::timestamp),
      date_trunc('month', hoje::timestamp) + case when extract(day from hoje) > d.dia then interval '1 month' else interval '0' end, interval '1 month') m
   where c.empresa_id = p_empresa and (p_cliente is null or c.id = p_cliente) and c.status = 'ativo'
     and c.cobrar_desde is not null and m::date + d.dia - 1 >= c.cobrar_desde
  on conflict (cliente_id, mes) do nothing;
end $$;

-- ───────── dono ─────────
create function public.dono_mensalidade_geral(p_valor int, p_dia int, p_todos boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  update public.empresas set mensalidade_centavos = p_valor, vencimento_dia = p_dia where id = e;
  if p_todos then update public.clientes set mensalidade_centavos = null, vencimento_dia = null where empresa_id = e; end if;
  perform public._cobrancas_em_dia(e, null);
end $$;

create function public.dono_pix(p_tipo text, p_chave text, p_nome text, p_cidade text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); certa boolean; begin
  certa := case p_tipo
    when 'cpf' then p_chave ~ '^\d{11}$' when 'cnpj' then p_chave ~ '^[0-9A-Z]{12}\d{2}$'
    when 'telefone' then p_chave ~ '^\+55\d{10,11}$' when 'email' then p_chave ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    when 'aleatoria' then p_chave ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' else false end;
  if p_chave is not null and certa is not true then raise exception 'Chave Pix inválida para o tipo escolhido'; end if;
  update public.empresas set pix_tipo = case when p_chave is not null then p_tipo end, pix_chave = p_chave,
    pix_nome = p_nome, pix_cidade = p_cidade where id = e;
end $$;

create function public.dono_cliente_mensalidade(p_cliente uuid, p_valor int, p_dia int) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  update public.clientes set mensalidade_centavos = p_valor, vencimento_dia = p_dia where id = p_cliente and empresa_id = e;
  if not found then raise exception 'Cliente não encontrado'; end if;
  perform public._cobrancas_em_dia(e, p_cliente);
end $$;

create function public.dono_financeiro() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); hoje date := (now() at time zone 'America/Sao_Paulo')::date; begin
  perform public._cobrancas_em_dia(e, null);
  return (select jsonb_build_object('valor',x.mensalidade_centavos,'dia',x.vencimento_dia,'hoje',hoje,
      'pix', jsonb_build_object('tipo',x.pix_tipo,'chave',x.pix_chave,'nome',x.pix_nome,'cidade',x.pix_cidade),
      'recebido_mes', coalesce((select sum(valor_centavos) from public.cobrancas where empresa_id = e and status = 'paga'
          and date_trunc('month', paga_em at time zone 'America/Sao_Paulo') = date_trunc('month', hoje::timestamp)), 0),
      'clientes', coalesce((select jsonb_object_agg(id, jsonb_build_object('valor',mensalidade_centavos,'dia',vencimento_dia)) from public.clientes where empresa_id = e), '{}'::jsonb),
      'cobrancas', coalesce((select jsonb_agg(jsonb_build_object('id',id,'cliente_id',cliente_id,'mes',mes,'valor',valor_centavos,'vence',vence_em,'status',status,'paga_em',paga_em,'forma',forma) order by vence_em)
          from public.cobrancas where empresa_id = e and (status in ('aberta','informada') or vence_em > hoje - 190)), '[]'::jsonb))
    from public.empresas x where x.id = e);
end $$;

create function public.dono_cobranca(p_id uuid, p_acao text, p_forma text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  if p_acao not in ('pagar','reabrir','dispensar') then raise exception 'Ação inválida'; end if;
  update public.cobrancas set
    status = case p_acao when 'pagar' then 'paga' when 'reabrir' then 'aberta' else 'dispensada' end,
    paga_em = case when p_acao = 'pagar' then coalesce(paga_em, now()) end,
    forma = case when p_acao = 'pagar' then p_forma end,
    informada_em = case when p_acao = 'pagar' then informada_em end
   where id = p_id and empresa_id = e;
  if not found then raise exception 'Mensalidade não encontrada'; end if;
end $$;

-- ───────── morador ─────────
create function public.minha_conta() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.clientes; begin
  select * into c from public.clientes where user_id = auth.uid() and status = 'ativo';
  if c.id is null then raise exception 'Cadastro sem acesso ativo'; end if;
  perform public._cobrancas_em_dia(c.empresa_id, c.id);
  return (select jsonb_build_object('empresa',e.nome,'valor',coalesce(c.mensalidade_centavos,e.mensalidade_centavos),'dia',coalesce(c.vencimento_dia,e.vencimento_dia),
      'hoje', (now() at time zone 'America/Sao_Paulo')::date,
      'pix', case when e.pix_chave is not null then jsonb_build_object('chave',e.pix_chave,'nome',e.pix_nome,'cidade',e.pix_cidade) end,
      'cobrancas', coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'mes',k.mes,'valor',k.valor_centavos,'vence',k.vence_em,'status',k.status,'paga_em',k.paga_em) order by k.vence_em)
          from (select * from public.cobrancas where cliente_id = c.id order by vence_em desc limit 36) k), '[]'::jsonb))
    from public.empresas e where e.id = c.empresa_id);
end $$;

create function public.informar_pagamento(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.cobrancas k set status = 'informada', informada_em = now()
    from public.clientes c where k.id = p_id and c.id = k.cliente_id and c.user_id = auth.uid() and c.status = 'ativo' and k.status = 'aberta';
  if not found then raise exception 'Mensalidade não encontrada ou já informada'; end if;
end $$;


-- ═════════ CPF ou CNPJ obrigatório ═════════
-- Só o dono da empresa vê os documentos dos clientes e motoristas dele.
alter table public.empresas add column documento text;
alter table public.motoristas add column documento text;
alter table public.clientes add column documento text;

-- Limpa a pontuação e confere os dígitos. Aceita também o CNPJ novo, com letras.
create function public._documento(p text) returns text language plpgsql immutable set search_path = '' as $$
declare d text := upper(regexp_replace(coalesce(p,''), '[^0-9A-Za-z]', '', 'g')); n int; soma int; peso int; dv int; begin
  if d ~ '^\d{11}$' and d !~ '^(\d)\1{10}$' then
    for n in 9..10 loop
      soma := 0; for i in 1..n loop soma := soma + substr(d,i,1)::int * (n + 2 - i); end loop;
      dv := (soma * 10) % 11 % 10; if dv <> substr(d,n+1,1)::int then raise exception 'CPF inválido. Confira os números.'; end if;
    end loop; return d;
  elsif d ~ '^[0-9A-Z]{12}\d{2}$' and d !~ '^(\d)\1{13}$' then
    for n in 12..13 loop
      soma := 0; for i in 1..n loop peso := 2 + (n - i) % 8; soma := soma + (ascii(substr(d,i,1)) - 48) * peso; end loop;
      dv := case when soma % 11 < 2 then 0 else 11 - soma % 11 end; if dv <> substr(d,n+1,1)::int then raise exception 'CNPJ inválido. Confira os números.'; end if;
    end loop; return d;
  end if;
  raise exception 'Informe um CPF ou CNPJ válido';
end $$;

-- As versões antigas, sem documento, deixam de existir.
drop function public.criar_empresa(text);
drop function public.entrar_motorista(text,text,text);
drop function public.entrar_cliente(text,text,text,text,float8,float8);
drop function public.entrar_casa(text);
drop function public.dono_cliente(uuid,text,text,text,float8,float8,uuid,text);

create function public.criar_empresa(p_nome text, p_documento text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid; begin
  perform public._sem_cadastro();
  insert into public.empresas (nome, dono, documento) values (trim(p_nome), auth.uid(), public._documento(p_documento)) returning id into e;
  insert into public.setores (empresa_id, nome) values (e, 'Setor 1');
end $$;

create function public.entrar_motorista(p_codigo text, p_nome text, p_telefone text, p_documento text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid; begin
  perform public._sem_cadastro();
  select id into e from public.empresas where codigo_motorista = p_codigo;
  if e is null then raise exception 'Convite inválido'; end if;
  insert into public.motoristas (empresa_id, user_id, nome, telefone, documento)
  values (e, auth.uid(), trim(p_nome), trim(p_telefone), public._documento(p_documento));
end $$;

create function public.entrar_cliente(p_codigo text, p_nome text, p_telefone text, p_endereco text, p_lat float8, p_lng float8, p_documento text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid; begin
  perform public._sem_cadastro();
  select id into e from public.empresas where codigo_cliente = p_codigo;
  if e is null then raise exception 'Convite inválido'; end if;
  insert into public.clientes (empresa_id, user_id, nome, telefone, endereco, lat, lng, codigo, documento)
  values (e, auth.uid(), trim(p_nome), trim(p_telefone), trim(p_endereco), p_lat, p_lng, null, public._documento(p_documento));
end $$;

create function public.entrar_casa(p_codigo text, p_documento text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public._sem_cadastro();
  update public.clientes set user_id = auth.uid(), codigo = null, documento = public._documento(p_documento)
   where codigo = p_codigo and user_id is null;
  if not found then raise exception 'Convite inválido ou já usado'; end if;
end $$;

create function public.dono_cliente(p_id uuid, p_nome text, p_telefone text, p_endereco text, p_lat float8, p_lng float8, p_setor uuid, p_status text, p_documento text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  if p_status = 'ativo' and p_setor is null then raise exception 'Escolha o setor do cliente'; end if;
  if p_id is null then
    if p_documento is null then raise exception 'Informe o CPF ou CNPJ do cliente'; end if;
    insert into public.clientes (empresa_id, nome, telefone, endereco, lat, lng, setor_id, status, documento)
    values (e, trim(p_nome), trim(p_telefone), trim(p_endereco), p_lat, p_lng, p_setor, p_status, public._documento(p_documento));
  else
    update public.clientes set nome = trim(p_nome), telefone = trim(p_telefone), endereco = trim(p_endereco),
      lat = p_lat, lng = p_lng, setor_id = p_setor, status = p_status,
      documento = case when p_documento is null then documento else public._documento(p_documento) end where id = p_id and empresa_id = e;
    if not found then raise exception 'Cliente não encontrado'; end if;
  end if;
end $$;

create or replace function public.dono_dados() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  return jsonb_build_object(
    'empresa', (select to_jsonb(x) - 'dono' from public.empresas x where id = e),
    'setores', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nome',nome,'motorista_id',motorista_id) order by nome) from public.setores where empresa_id = e), '[]'::jsonb),
    'motoristas', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nome',nome,'telefone',telefone,'status',status,'documento',documento) order by nome) from public.motoristas where empresa_id = e), '[]'::jsonb),
    'clientes', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nome',nome,'telefone',telefone,'endereco',endereco,'lat',lat,'lng',lng,'setor_id',setor_id,'status',status,'codigo',codigo,'documento',documento) order by nome) from public.clientes where empresa_id = e), '[]'::jsonb),
    'ao_vivo', coalesce((select jsonb_agg(jsonb_build_object('motorista_id',r.motorista_id,'setor_id',r.setor_id,'inicio',r.inicio,
        'casas', (select count(distinct cliente_id) from public.rondas where rota_id = r.id),
        'pausa', (select jsonb_build_object('motivo',p.motivo,'inicio',p.inicio) from public.pausas p where p.rota_id = r.id and p.fim is null),
        'ultima', (select jsonb_build_object('em',x.feita_em,'recebida',x.recebida_em,'lat',coalesce(x.lat,c.lat),'lng',coalesce(x.lng,c.lng),'endereco',c.endereco)
                   from public.rondas x join public.clientes c on c.id = x.cliente_id where x.rota_id = r.id order by x.feita_em desc limit 1)) order by r.inicio)
      from public.rotas r where r.empresa_id = e and r.fim is null), '[]'::jsonb));
end $$;

create or replace function public.meu_perfil() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('papel','dono','nome',nome,'status','ativo','falta_documento',documento is null) from public.empresas where dono = auth.uid()),
    (select jsonb_build_object('papel','motorista','nome',nome,'status',status,'falta_documento',documento is null) from public.motoristas where user_id = auth.uid()),
    (select jsonb_build_object('papel','cliente','nome',nome,'status',status,'falta_documento',documento is null) from public.clientes where user_id = auth.uid()),
    jsonb_build_object('papel',null))
$$;

-- Quem se cadastrou antes desta regra completa o documento ao entrar.
create function public.completar_documento(p_documento text) returns void
language plpgsql security definer set search_path = '' as $$
declare d text := public._documento(p_documento); begin
  update public.empresas set documento = d where dono = auth.uid() and documento is null;
  update public.motoristas set documento = d where user_id = auth.uid() and documento is null;
  update public.clientes set documento = d where user_id = auth.uid() and documento is null;
end $$;

-- ───────── permissões ─────────
do $$ declare f record; begin
  for f in select p.oid::regprocedure as assinatura, p.proname from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = any (array['parar_cobranca','_cobrancas_em_dia','dono_mensalidade_geral',
      'dono_pix','dono_cliente_mensalidade','dono_financeiro','dono_cobranca','minha_conta','informar_pagamento',
      '_documento','criar_empresa','entrar_motorista','entrar_cliente','entrar_casa','dono_cliente','completar_documento'])
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.assinatura);
    if f.proname not in ('parar_cobranca','_cobrancas_em_dia','_documento') then execute format('grant execute on function %s to authenticated', f.assinatura); end if;
  end loop;
end $$;

commit;
