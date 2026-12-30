-- App Ronda Certa: o administrador pode suspender e reativar uma empresa pelo Caixa Fácil.
-- Rode depois do 005_sos_e_cartao.sql, uma vez só.
-- Suspensa: não inicia rota nova nem aceita cadastros. O que já está em andamento termina,
-- o SOS continua funcionando e nenhum dado é apagado.
begin;

alter table public.empresas add column suspensa_em timestamptz;

create function public.exigir_empresa_ativa() returns trigger language plpgsql security definer set search_path = '' as $$
declare s timestamptz; begin
  select suspensa_em into s from public.empresas where id = new.empresa_id;
  if s is null then return new; end if;
  -- Rota iniciada antes da suspensão, sem internet, ainda é aceita.
  if tg_table_name = 'rotas' and (to_jsonb(new)->>'inicio')::timestamptz < s then return new; end if;
  raise exception 'Empresa suspensa. Fale com o suporte do Ronda Certa.';
end $$;
create trigger empresa_ativa before insert on public.rotas for each row execute function public.exigir_empresa_ativa();
create trigger empresa_ativa before insert on public.setores for each row execute function public.exigir_empresa_ativa();
create trigger empresa_ativa before insert on public.clientes for each row execute function public.exigir_empresa_ativa();
create trigger empresa_ativa before insert on public.motoristas for each row execute function public.exigir_empresa_ativa();
create trigger empresa_ativa_status before update of status on public.clientes
  for each row when (new.status = 'ativo' and old.status <> 'ativo') execute function public.exigir_empresa_ativa();
create trigger empresa_ativa_status before update of status on public.motoristas
  for each row when (new.status = 'ativo' and old.status <> 'ativo') execute function public.exigir_empresa_ativa();

create function public.empresa_suspensa() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public._equipe() q join public.empresas e on e.id = q.empresa_id where e.suspensa_em is not null)
$$;

create function public.srv_empresa_situacao(p_id uuid, p_suspensa boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.empresas set suspensa_em = case when p_suspensa then coalesce(suspensa_em, now()) end where id = p_id;
  return found;
end $$;

create or replace function public.srv_resumo_empresas() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.nome, 'contato', u.email, 'criada_em', e.criada_em, 'suspensa', e.suspensa_em is not null,
    'casas', (select count(*) from public.clientes where empresa_id = e.id and status = 'ativo'),
    'motoristas', (select count(*) from public.motoristas where empresa_id = e.id and status = 'ativo'),
    'rondas_30d', (select count(*) from public.rondas where empresa_id = e.id and feita_em > now() - interval '30 days'),
    'ultima_ronda', (select max(feita_em) from public.rondas where empresa_id = e.id)) order by e.nome), '[]'::jsonb)
  from public.empresas e join auth.users u on u.id = e.dono
$$;

revoke all on function public.exigir_empresa_ativa(), public.empresa_suspensa(), public.srv_empresa_situacao(uuid, boolean) from public, anon, authenticated;
grant execute on function public.empresa_suspensa() to authenticated;
grant execute on function public.srv_empresa_situacao(uuid, boolean) to service_role;

commit;
