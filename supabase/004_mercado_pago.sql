-- App Ronda Certa: Mercado Pago de cada empresa e ligação com o Caixa Fácil.
-- Rode depois do 003_mensalidades.sql, uma vez só.
-- As chaves do Mercado Pago ficam em tabelas que o app não consegue ler: só o servidor usa.
begin;

create table public.contas_mp (
  empresa_id uuid primary key references public.empresas(id),
  mp_user_id text not null,
  access_token text not null,
  refresh_token text,
  expira_em timestamptz,
  conectado_em timestamptz not null default now()
);
create index on public.contas_mp (mp_user_id);
create table public.mp_estados (
  estado uuid primary key,
  empresa_id uuid not null references public.empresas(id),
  verifier text not null,
  criado_em timestamptz not null default now()
);
-- Todo pagamento confirmado fica aqui, mesmo se a mensalidade já estava paga por outro meio.
create table public.mp_pagamentos (
  ordem text primary key,
  cobranca_id uuid not null references public.cobrancas(id),
  valor_centavos int not null,
  repetido boolean not null default false,
  confirmado_em timestamptz not null default now()
);
do $$ declare t text; begin
  foreach t in array array['contas_mp','mp_estados','mp_pagamentos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

alter table public.cobrancas add column mp_ordem text, add column mp_codigo text, add column mp_expira_em timestamptz, add column mp_valor int;
alter table public.cobrancas drop constraint cobrancas_forma_check;
alter table public.cobrancas add constraint cobrancas_forma_check check (forma in ('pix','dinheiro','outro','mercadopago'));

-- Dono desfez uma baixa: o Pix antigo já foi usado, então o próximo pagamento gera um código novo.
create function public.esquecer_pix() returns trigger language plpgsql set search_path = '' as $$
begin new.mp_ordem := null; new.mp_codigo := null; new.mp_expira_em := null; new.mp_valor := null; return new; end $$;
create trigger esquecer_pix before update of status on public.cobrancas
  for each row when (old.status = 'paga' and new.status = 'aberta') execute function public.esquecer_pix();
revoke all on function public.esquecer_pix() from public, anon, authenticated;

-- ───────── app ─────────
create function public.mp_situacao() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e uuid; begin
  select id into e from public.empresas where dono = auth.uid();
  if e is not null then
    return jsonb_build_object('conectado', exists (select 1 from public.contas_mp where empresa_id = e),
      'desde', (select conectado_em from public.contas_mp where empresa_id = e),
      'repetidos', coalesce((select jsonb_agg(p.cobranca_id) from public.mp_pagamentos p join public.cobrancas k on k.id = p.cobranca_id where k.empresa_id = e and p.repetido), '[]'::jsonb));
  end if;
  select empresa_id into e from public.clientes where user_id = auth.uid() and status = 'ativo';
  return jsonb_build_object('conectado', exists (select 1 from public.contas_mp where empresa_id = e));
end $$;

create function public.dono_mp_desconectar() returns void
language plpgsql security definer set search_path = '' as $$
begin delete from public.contas_mp where empresa_id = public._empresa_do_dono(); end $$;

-- ───────── só para o servidor (service_role) ─────────
create function public.srv_mp_estado(p_user uuid, p_estado uuid, p_verifier text) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid; begin
  select id into e from public.empresas where dono = p_user;
  if e is null then raise exception 'Só o dono da empresa pode conectar o Mercado Pago'; end if;
  delete from public.mp_estados where criado_em < now() - interval '1 hour';
  insert into public.mp_estados (estado, empresa_id, verifier) values (p_estado, e, p_verifier);
end $$;

create function public.srv_mp_usar_estado(p_estado uuid) returns jsonb
language sql security definer set search_path = '' as $$
  with x as (delete from public.mp_estados where estado = p_estado and criado_em > now() - interval '1 hour' returning empresa_id, verifier)
  select jsonb_build_object('empresa_id', empresa_id, 'verifier', verifier) from x
$$;

create function public.srv_mp_salvar(p_empresa uuid, p_mp_user text, p_access text, p_refresh text, p_expira timestamptz) returns void
language sql security definer set search_path = '' as $$
  insert into public.contas_mp (empresa_id, mp_user_id, access_token, refresh_token, expira_em) values (p_empresa, p_mp_user, p_access, p_refresh, p_expira)
  on conflict (empresa_id) do update set mp_user_id = excluded.mp_user_id, access_token = excluded.access_token,
    refresh_token = coalesce(excluded.refresh_token, public.contas_mp.refresh_token), expira_em = excluded.expira_em
$$;

create function public.srv_mp_conta(p_empresa uuid, p_mp_user text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(c) from public.contas_mp c where (p_empresa is not null and c.empresa_id = p_empresa) or (p_empresa is null and c.mp_user_id = p_mp_user)
  order by c.expira_em desc nulls last limit 1
$$;

create function public.srv_cobranca(p_user uuid, p_cobranca uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(k) || jsonb_build_object('empresa', e.nome) from public.cobrancas k
    join public.clientes c on c.id = k.cliente_id join public.empresas e on e.id = k.empresa_id
   where k.id = p_cobranca and c.user_id = p_user and c.status = 'ativo'
$$;

create function public.srv_cobranca_pix(p_cobranca uuid, p_ordem text, p_codigo text, p_expira timestamptz, p_valor int) returns void
language sql security definer set search_path = '' as $$
  update public.cobrancas set mp_ordem = p_ordem, mp_codigo = p_codigo, mp_expira_em = p_expira, mp_valor = p_valor where id = p_cobranca
$$;

-- Dá baixa sozinho. Só aceita se a conta que recebeu for a da empresa dona da mensalidade.
create function public.srv_cobranca_paga(p_mp_user text, p_cobranca uuid, p_ordem text, p_valor int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare k public.cobrancas; nova boolean; begin
  select k1.* into k from public.cobrancas k1 join public.contas_mp m on m.empresa_id = k1.empresa_id and m.mp_user_id = p_mp_user
   where k1.id = p_cobranca for update of k1;
  if k.id is null then return false; end if;
  if exists (select 1 from public.mp_pagamentos where ordem = p_ordem) then return true; end if;
  -- Um Pix feito como "order" também gera um aviso de "payment": não conta duas vezes.
  if p_ordem like 'pay\_%' and coalesce(k.mp_ordem, '') not like 'pay\_%' then return false; end if;
  nova := k.status <> 'paga';
  insert into public.mp_pagamentos (ordem, cobranca_id, valor_centavos, repetido) values (p_ordem, k.id, p_valor, not nova);
  if nova then
    update public.cobrancas set status = 'paga', paga_em = now(), forma = 'mercadopago', valor_centavos = p_valor where id = k.id;
  end if;
  return true;
end $$;

-- Resumo para o painel do Caixa Fácil: nada de moradores, endereços ou documentos.
create function public.srv_resumo_empresas() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.nome, 'contato', u.email, 'criada_em', e.criada_em,
    'casas', (select count(*) from public.clientes where empresa_id = e.id and status = 'ativo'),
    'motoristas', (select count(*) from public.motoristas where empresa_id = e.id and status = 'ativo'),
    'ultima_ronda', (select max(feita_em) from public.rondas where empresa_id = e.id)) order by e.nome), '[]'::jsonb)
  from public.empresas e join auth.users u on u.id = e.dono
$$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as assinatura, p.proname from pg_proc p
    where p.pronamespace = 'public'::regnamespace and (p.proname like 'srv\_%' or p.proname in ('mp_situacao','dono_mp_desconectar'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.assinatura);
    execute format('grant execute on function %s to %I', f.assinatura, case when f.proname like 'srv\_%' then 'service_role' else 'authenticated' end);
  end loop;
end $$;

commit;
