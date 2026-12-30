-- App Ronda Certa: registros guardados no aparelho do dono, uma planilha por dia.
-- Rode depois do 007_excluir_motorista.sql, uma vez só. Nada é apagado do banco.
begin;

create index if not exists rondas_empresa_dia on public.rondas (empresa_id, feita_em);

create function public._registros(p_empresa uuid, p_de timestamptz, p_ate timestamptz)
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
  ) x join public.rotas r on r.id = x.rota join public.motoristas m on m.id = r.motorista_id join public.setores s on s.id = r.setor_id
  where x.em >= p_de and x.em < p_ate
  union all select a.criado_em, 'sos', a.mensagem, null, m.id, m.nome, (select s.id from public.setores s where s.motorista_id = m.id order by s.nome limit 1),
      coalesce((select string_agg(s.nome, ', ' order by s.nome) from public.setores s where s.motorista_id = m.id), 'Sem setor')
    from public.alertas a join public.motoristas m on m.id = a.motorista_id where a.empresa_id = p_empresa and a.criado_em >= p_de and a.criado_em < p_ate
$$;

-- Quantos registros há em cada dia: resposta pequena, para o app baixar só o que falta.
create function public.dono_registros_resumo(p_dias int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); hoje date := (now() at time zone 'America/Sao_Paulo')::date; begin
  return coalesce((select jsonb_object_agg(d, n) from (
    select ((em at time zone 'America/Sao_Paulo')::date)::text d, count(*) n
      from public._registros(e, (hoje - least(greatest(p_dias, 1), 31))::timestamp at time zone 'America/Sao_Paulo', now() + interval '1 day') group by 1) x), '{}'::jsonb);
end $$;

-- Os registros de um dia. Com p_desde, só os daquela hora em diante.
create function public.dono_registros_dia(p_dia date, p_desde timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); de timestamptz := p_dia::timestamp at time zone 'America/Sao_Paulo'; begin
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.em) from public._registros(e, greatest(de, p_desde), (p_dia + 1)::timestamp at time zone 'America/Sao_Paulo') x), '[]'::jsonb);
end $$;

revoke all on function public._registros(uuid, timestamptz, timestamptz), public.dono_registros_resumo(int), public.dono_registros_dia(date, timestamptz) from public, anon, authenticated;
grant execute on function public.dono_registros_resumo(int), public.dono_registros_dia(date, timestamptz) to authenticated;

commit;
