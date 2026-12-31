-- App Ronda Certa: backup geral na pasta do dono, e restauração.
-- Rode depois do 015_servidor_leve.sql, uma vez só.
--   * dono_backup: clientes, setores, motoristas, mensalidades e ajustes. Só baixa de novo quando algo mudou.
--   * dono_restaurar: traz de volta o que falta. Nunca apaga nem troca o que já está no app.
begin;

create function public.dono_backup(p_hash text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); d jsonb; h text; begin
  d := jsonb_build_object('app', 'ronda-certa', 'versao', 1,
    'empresa', (select jsonb_build_object('nome',nome,'documento',documento,'raio_m',raio_m,'raio_manual_m',raio_manual_m,'limite_pausa_min',limite_pausa_min,
        'rota_junta',rota_junta,'rota_vaivem',rota_vaivem,'mensalidade_centavos',mensalidade_centavos,'vencimento_dia',vencimento_dia) from public.empresas where id = e),
    'setores', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nome',nome,'cor',cor,'motorista_id',motorista_id) order by nome, id) from public.setores where empresa_id = e), '[]'::jsonb),
    'motoristas', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nome',nome,'telefone',telefone,'documento',documento,'status',status) order by nome, id) from public.motoristas where empresa_id = e), '[]'::jsonb),
    'clientes', coalesce((select jsonb_agg(jsonb_build_object('id',id,'nome',nome,'telefone',telefone,'documento',documento,'endereco',endereco,'lat',lat,'lng',lng,'setor_id',setor_id,
        'status',status,'valor',mensalidade_centavos,'dia',vencimento_dia,'cobra',cobrar_desde is not null) order by nome, id) from public.clientes where empresa_id = e), '[]'::jsonb),
    'mensalidades', coalesce((select jsonb_agg(jsonb_build_object('cliente_id',cliente_id,'mes',mes,'valor',valor_centavos,'vence',vence_em,'status',status,'paga_em',paga_em,'informada_em',informada_em,'forma',forma) order by mes, cliente_id)
        from public.cobrancas where empresa_id = e), '[]'::jsonb));
  h := md5(d::text);
  return jsonb_build_object('hash', h, 'dados', case when h is distinct from p_hash then d end);
end $$;

-- p_ver = true só conta o que voltaria, sem mexer em nada.
create function public.dono_restaurar(p_dados jsonb, p_ver boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e uuid := public._empresa_do_dono(); x jsonb; mapa jsonb := '{}'; v uuid; st text; sai text; i int;
  n_set int := 0; n_cli int := 0; n_men int := 0; n_ja int := 0; vazia boolean; velho boolean; begin
  if p_dados->>'app' is distinct from 'ronda-certa' or jsonb_typeof(p_dados->'clientes') is distinct from 'array' or jsonb_typeof(p_dados->'setores') is distinct from 'array'
     or jsonb_typeof(p_dados->'mensalidades') is distinct from 'array' then raise exception 'Este arquivo não é um backup do Ronda Certa'; end if;
  if jsonb_array_length(p_dados->'clientes') > 5000 or jsonb_array_length(p_dados->'setores') > 500 then raise exception 'Backup grande demais. Fale com o suporte.'; end if;
  perform pg_advisory_xact_lock(hashtext(e::text));
  vazia := not exists (select 1 from public.clientes where empresa_id = e and status <> 'excluido');

  for x in select * from jsonb_array_elements(p_dados->'setores') loop
    select id into v from public.setores where empresa_id = e and (id = (x->>'id')::uuid or (lower(trim(nome)) = lower(trim(x->>'nome'))
      -- Dois setores com o mesmo nome continuam sendo dois.
      and not exists (select 1 from jsonb_each_text(mapa) j where j.value = setores.id::text)
      and not exists (select 1 from jsonb_array_elements(p_dados->'setores') j where j->>'id' = setores.id::text))) order by id = (x->>'id')::uuid desc limit 1;
    if v is null then
      n_set := n_set + 1;
      v := case when exists (select 1 from public.setores where id = (x->>'id')::uuid) then gen_random_uuid() else (x->>'id')::uuid end;
      if not p_ver then
        insert into public.setores (id, empresa_id, nome, cor, motorista_id) values (v, e, x->>'nome', x->>'cor',
          (select id from public.motoristas where id = (x->>'motorista_id')::uuid and empresa_id = e and status = 'ativo'));
      end if;
    end if;
    mapa := mapa || jsonb_build_object(x->>'id', v);
  end loop;

  for x in select * from jsonb_array_elements(p_dados->'clientes') where value->>'status' <> 'excluido' loop
    if exists (select 1 from public.clientes where empresa_id = e and status <> 'excluido' and (id = (x->>'id')::uuid or public._endereco(endereco) = public._endereco(x->>'endereco')))
      then n_ja := n_ja + 1; continue; end if;
    n_cli := n_cli + 1;
    velho := exists (select 1 from public.clientes where id = (x->>'id')::uuid and empresa_id = e);
    if p_ver then
      n_men := n_men + (select count(*) from jsonb_array_elements(p_dados->'mensalidades') k where k->>'cliente_id' = x->>'id' and k->>'status' <> 'dispensada');
      continue;
    end if;
    v := case when not velho and exists (select 1 from public.clientes where id = (x->>'id')::uuid) then gen_random_uuid() else (x->>'id')::uuid end;
    sai := mapa->>(x->>'setor_id');
    st := case when x->>'status' = 'ativo' and sai is null then 'inativo' else x->>'status' end;
    if velho then
      update public.clientes set status = st, nome = x->>'nome', telefone = coalesce(x->>'telefone', ''), documento = x->>'documento', endereco = x->>'endereco',
        lat = (x->>'lat')::float8, lng = (x->>'lng')::float8, setor_id = sai::uuid, mensalidade_centavos = (x->>'valor')::int, vencimento_dia = (x->>'dia')::int,
        codigo = substr(replace(gen_random_uuid()::text, '-', ''), 1, 12) where id = v;
    else
      insert into public.clientes (id, empresa_id, nome, telefone, documento, endereco, lat, lng, setor_id, status, mensalidade_centavos, vencimento_dia)
      values (v, e, x->>'nome', coalesce(x->>'telefone', ''), x->>'documento', x->>'endereco', (x->>'lat')::float8, (x->>'lng')::float8, sai::uuid, st, (x->>'valor')::int, (x->>'dia')::int);
    end if;
    -- Conta de hoje em diante: o tempo em que ficou fora não vira cobrança.
    update public.clientes set cobrar_desde = case when st = 'ativo' and (x->>'cobra')::boolean then (now() at time zone 'America/Sao_Paulo')::date end where id = v;
    insert into public.cobrancas as c (empresa_id, cliente_id, mes, valor_centavos, vence_em, status, paga_em, informada_em, forma)
    select e, v, (k->>'mes')::date, (k->>'valor')::int, (k->>'vence')::date, k->>'status', (k->>'paga_em')::timestamptz, (k->>'informada_em')::timestamptz, k->>'forma'
      from jsonb_array_elements(p_dados->'mensalidades') k where k->>'cliente_id' = x->>'id'
    on conflict (cliente_id, mes) do update set status = excluded.status, paga_em = excluded.paga_em, informada_em = excluded.informada_em, forma = excluded.forma where c.status = 'dispensada' and excluded.status <> 'dispensada';
    get diagnostics i = row_count; n_men := n_men + i;
  end loop;

  -- Ajustes só voltam em empresa sem nenhum cliente. Pix e Mercado Pago nunca vêm de arquivo.
  if vazia and not p_ver and jsonb_typeof(p_dados->'empresa') = 'object' then
    x := p_dados->'empresa';
    update public.empresas set raio_m = coalesce((x->>'raio_m')::int, raio_m), raio_manual_m = coalesce((x->>'raio_manual_m')::int, raio_manual_m),
      limite_pausa_min = coalesce((x->>'limite_pausa_min')::int, limite_pausa_min), rota_junta = coalesce((x->>'rota_junta')::boolean, rota_junta),
      rota_vaivem = coalesce((x->>'rota_vaivem')::boolean, rota_vaivem), mensalidade_centavos = coalesce((x->>'mensalidade_centavos')::int, mensalidade_centavos),
      vencimento_dia = coalesce((x->>'vencimento_dia')::int, vencimento_dia) where id = e;
  end if;
  return jsonb_build_object('setores', n_set, 'clientes', n_cli, 'mensalidades', n_men, 'ja', n_ja);
exception when invalid_text_representation or check_violation or not_null_violation or datetime_field_overflow or numeric_value_out_of_range or invalid_datetime_format then
  raise exception 'O arquivo de backup está danificado. Escolha outra cópia.';
end $$;

revoke all on function public.dono_backup(text), public.dono_restaurar(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.dono_backup(text), public.dono_restaurar(jsonb, boolean) to authenticated;

commit;
