-- App Ronda Certa: registro fica no servidor só 1 dia. O arquivo permanente é a pasta do dono.
-- Rode depois do 014_dono_motorista.sql, uma vez só, e depois de enviar os arquivos novos do site.
--   * Só apaga depois que o app do dono confirma que salvou na pasta.
--   * Se o dono não abrir o app, espera até 7 dias e então apaga mesmo assim.
--   * Contas, clientes, setores, motoristas e mensalidades não são apagados.
begin;

alter table public.empresas add column guarda_dias int not null default 1 check (guarda_dias between 1 and 3650), add column registros_ate timestamptz;
alter table public.rotas add column fechada_em timestamptz;
update public.rotas set fechada_em = fim where fim is not null;
create function public.rota_fechada() returns trigger language plpgsql set search_path = '' as $$
begin if new.fim is not null and new.fechada_em is null then new.fechada_em := now(); end if; return new; end $$;
create trigger rota_fechada before insert or update of fim on public.rotas for each row execute function public.rota_fechada();

-- Só a contagem por dia fica, para o resumo do Caixa Fácil.
create table public.rondas_por_dia (
  empresa_id uuid not null references public.empresas(id),
  dia date not null,
  total int not null,
  ultima timestamptz not null,
  primary key (empresa_id, dia)
);
alter table public.rondas_por_dia enable row level security;
revoke all on public.rondas_por_dia from public, anon, authenticated;

-- Continua proibido editar ou apagar ronda. A única exceção é a limpeza abaixo.
create or replace function public.ronda_imutavel() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and current_setting('ronda.limpeza', true) = 'on' then return old; end if;
  raise exception 'Registros de ronda não podem ser alterados';
end $$;

create function public._limpar_registros(e uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare corte timestamptz; teto timestamptz; ate timestamptz; ids uuid[]; begin
  select now() - guarda_dias * interval '1 day', now() - greatest(7, guarda_dias) * interval '1 day', coalesce(registros_ate, '-infinity')
    into corte, teto, ate from public.empresas where id = e;
  -- Rotas encerradas e já salvas na pasta (ou velhas demais).
  ids := array(select r.id from public.rotas r where r.empresa_id = e and r.fim < corte and (r.fim < teto or (r.fechada_em < ate
      and not exists (select 1 from public.rondas y where y.rota_id = r.id and y.recebida_em >= ate)
      and not exists (select 1 from public.ocorrencias o join public.clientes c on c.id = o.cliente_id
                       where o.rota_id = r.id and (o.recebida_em >= ate or (o.vista_em is null and c.user_id is not null))))) order by r.fim limit 300);
  perform set_config('ronda.limpeza', 'on', true);
  with sai as (
    delete from public.rondas y using public.rotas r where r.id = y.rota_id and y.empresa_id = e
       and (y.rota_id = any(ids)
         -- Rota que nunca é encerrada: fica só a última passada em cada casa.
         or (r.fim is null and y.feita_em < corte and (y.recebida_em < ate or y.feita_em < teto)
             and exists (select 1 from public.rondas n where n.rota_id = y.rota_id and n.cliente_id = y.cliente_id and n.feita_em > y.feita_em)))
    returning y.feita_em)
  insert into public.rondas_por_dia as d (empresa_id, dia, total, ultima)
  select e, (feita_em at time zone 'America/Sao_Paulo')::date, count(*), max(feita_em) from sai group by 2
  on conflict (empresa_id, dia) do update set total = d.total + excluded.total, ultima = greatest(d.ultima, excluded.ultima);
  perform set_config('ronda.limpeza', 'off', true);
  delete from public.ocorrencias where rota_id = any(ids);
  delete from public.voltas where rota_id = any(ids);
  delete from public.pausas where rota_id = any(ids);
  delete from public.posicoes where rota_id = any(ids);
  delete from public.rotas where id = any(ids);

  ids := array(select id from public.alertas where empresa_id = e and criado_em < corte
      and ((coalesce(encerrado_em, criado_em + interval '12 hours') < corte and criado_em < ate) or criado_em < teto));
  delete from public.alerta_respostas where alerta_id = any(ids);
  delete from public.alertas where id = any(ids);

  -- Excluídos que só estavam aqui por causa do histórico.
  delete from public.motoristas m where m.empresa_id = e and m.status = 'excluido'
     and not exists (select 1 from public.rotas where motorista_id = m.id) and not exists (select 1 from public.alertas where motorista_id = m.id);
  delete from public.clientes c where c.empresa_id = e and c.status = 'excluido' and not exists (select 1 from public.rondas where cliente_id = c.id)
     and not exists (select 1 from public.ocorrencias where cliente_id = c.id) and not exists (select 1 from public.cobrancas where cliente_id = c.id);
end $$;

-- O app marca a hora, baixa, salva na pasta e só então confirma.
create function public.dono_registros_marca() returns timestamptz
language plpgsql stable security definer set search_path = '' as $$
begin perform public._empresa_do_dono(); return now() - interval '2 minutes'; end $$;
create function public.dono_registros_guardados(p_ate timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); begin
  update public.empresas set registros_ate = greatest(coalesce(registros_ate, '-infinity'), least(p_ate, now())) where id = e;
  perform public._limpar_registros(e);
end $$;
-- Mesmo sem o dono abrir o app, cada rota nova aproveita para limpar o que passou de 7 dias.
create function public.limpar_ao_iniciar() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform public._limpar_registros(new.empresa_id); return null; end $$;
create trigger limpar_ao_iniciar after insert on public.rotas for each row execute function public.limpar_ao_iniciar();

create or replace function public.srv_resumo_empresas() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.nome, 'contato', u.email, 'criada_em', e.criada_em, 'suspensa', e.suspensa_em is not null,
    'casas', (select count(*) from public.clientes where empresa_id = e.id and status = 'ativo'),
    'motoristas', (select count(*) from public.motoristas where empresa_id = e.id and status = 'ativo'),
    'rondas_30d', (select count(*) from public.rondas where empresa_id = e.id and feita_em > now() - interval '30 days')
                + (select coalesce(sum(total), 0) from public.rondas_por_dia where empresa_id = e.id and dia > (now() - interval '30 days')::date),
    'ultima_ronda', greatest((select max(feita_em) from public.rondas where empresa_id = e.id), (select max(ultima) from public.rondas_por_dia where empresa_id = e.id))) order by e.nome), '[]'::jsonb)
  from public.empresas e join auth.users u on u.id = e.dono
$$;

-- A empresa de demonstração não perde os registros de exemplo.
update public.empresas set guarda_dias = 3650 where lower(trim(nome)) = 'ronda modelo';

revoke all on function public.rota_fechada(), public._limpar_registros(uuid), public.dono_registros_marca(), public.dono_registros_guardados(timestamptz), public.limpar_ao_iniciar() from public, anon, authenticated;
grant execute on function public.dono_registros_marca(), public.dono_registros_guardados(timestamptz) to authenticated;

commit;
