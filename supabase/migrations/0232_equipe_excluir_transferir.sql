-- Equipe: excluir colaborador e transferir de loja.
--
-- EXCLUIR só vale para quem NÃO tem histórico. Apagar a linha de quem já trabalhou levaria junto os
-- fechamentos de comissão e a folha (cascade) e faria as OS perderem "quem fez" (set null), mudando
-- comissão e relatórios de meses passados. Quem tem histórico deve ser DESLIGADO (já existe na ficha).
--
-- TRANSFERIR não move a linha (o histórico ficaria preso à loja errada): cria a pessoa na loja de
-- destino com os mesmos dados (ficha, salário/dados pessoais, certificações), leva junto o acesso
-- (login, PIN e funções) e desliga o registro antigo, que mantém todo o histórico da loja de origem.
--
-- As três funções só rodam para o dono da oficina (ou admin); a tela só mostra os botões para o gestor.

-- ── Histórico de um colaborador (o que impede a exclusão) ────────────────────
create or replace function public.workshop_mechanic_history(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  ws uuid;
  v_itens int; v_os int; v_relogio int; v_fech int; v_folha int; v_contas int; v_caixa int; v_checkups int; v_ajustes int;
begin
  select workshop_id into ws from workshop_mechanics where id = p_id;
  if ws is null then return jsonb_build_object('total', 0); end if;
  if not (is_workshop_owner(ws, auth.uid()) or is_admin(auth.uid())) then
    raise exception 'Só o dono da oficina pode fazer isso' using errcode = '42501';
  end if;

  select count(*) into v_itens    from service_order_items       where workshop_mechanic_id = p_id;
  select count(*) into v_os       from service_orders            where workshop_mechanic_id = p_id or rework_mechanic_id = p_id;
  select count(*) into v_relogio  from service_order_work_logs   where workshop_mechanic_id = p_id;
  select count(*) into v_fech     from commission_closings       where mechanic_id = p_id;
  select count(*) into v_folha    from payroll_items             where mechanic_id = p_id;
  select count(*) into v_contas   from payables                  where mechanic_id = p_id;
  select count(*) into v_caixa    from cash_entries              where mechanic_id = p_id;
  select count(*) into v_checkups from vehicle_checkups          where workshop_mechanic_id = p_id;
  select count(*) into v_ajustes  from os_commission_overrides   where mechanic_id = p_id;

  return jsonb_build_object(
    'itens', v_itens, 'os', v_os, 'relogio', v_relogio, 'fechamentos', v_fech, 'folha', v_folha,
    'contas', v_contas, 'caixa', v_caixa, 'checkups', v_checkups, 'ajustes', v_ajustes,
    'total', v_itens + v_os + v_relogio + v_fech + v_folha + v_contas + v_caixa + v_checkups + v_ajustes
  );
end;
$$;

-- ── Excluir (só sem histórico) ───────────────────────────────────────────────
create or replace function public.delete_workshop_mechanic(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  m workshop_mechanics;
  h jsonb;
  files text[];
begin
  select * into m from workshop_mechanics where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not (is_workshop_owner(m.workshop_id, auth.uid()) or is_admin(auth.uid())) then
    raise exception 'Só o dono da oficina pode excluir colaborador' using errcode = '42501';
  end if;
  if exists (select 1 from workshop_operators where mechanic_id = p_id and coalesce(is_owner, false)) then
    return jsonb_build_object('ok', false, 'error', 'owner');
  end if;

  h := workshop_mechanic_history(p_id);
  if (h->>'total')::int > 0 then
    return jsonb_build_object('ok', false, 'error', 'history', 'history', h);
  end if;

  -- Arquivos (foto e documentos) para a tela apagar do armazenamento depois
  select array_remove(
           array[m.photo_url] || coalesce((select array_agg(file_path) from workshop_mechanic_documents where mechanic_id = p_id), '{}'),
           null)
    into files;

  -- Acesso: desativa antes (tira o vínculo com a oficina e derruba o login), depois apaga
  update workshop_operators set active = false where mechanic_id = p_id and not coalesce(is_owner, false);
  delete from workshop_mechanics where id = p_id;

  return jsonb_build_object('ok', true, 'files', to_jsonb(coalesce(files, '{}')));
end;
$$;

-- ── Transferir para outra loja do mesmo dono ─────────────────────────────────
create or replace function public.transfer_workshop_mechanic(p_id uuid, p_to uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  m workshop_mechanics;
  new_id uuid;
  from_name text; to_name text;
  today_br text := to_char((now() at time zone 'America/Sao_Paulo')::date, 'DD/MM/YYYY');
  op workshop_operators;
  moved_access boolean := false;
begin
  select * into m from workshop_mechanics where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if m.workshop_id = p_to then return jsonb_build_object('ok', false, 'error', 'same'); end if;
  if not ((is_workshop_owner(m.workshop_id, auth.uid()) and is_workshop_owner(p_to, auth.uid())) or is_admin(auth.uid())) then
    raise exception 'Você precisa ser dono das duas lojas para transferir' using errcode = '42501';
  end if;
  if coalesce(m.status, 'active') = 'terminated' then return jsonb_build_object('ok', false, 'error', 'terminated'); end if;
  if exists (select 1 from workshop_operators where mechanic_id = p_id and coalesce(is_owner, false)) then
    return jsonb_build_object('ok', false, 'error', 'owner');
  end if;
  if exists (select 1 from workshop_mechanics x
              where x.workshop_id = p_to and coalesce(x.status, 'active') <> 'terminated'
                and lower(trim(x.name)) = lower(trim(m.name))) then
    return jsonb_build_object('ok', false, 'error', 'duplicate');
  end if;

  select business_name into from_name from workshops where id = m.workshop_id;
  select business_name into to_name   from workshops where id = p_to;

  -- Pessoa na loja nova (mantém data de admissão, função, jornada e regras de comissão da ficha)
  insert into workshop_mechanics (
    workshop_id, name, specialty, active, skills, commission_percent, phone, role_title, employment_type, hired_at,
    work_schedule, status, cnh_category, cnh_expires_at, notes, commission_parts_percent, commission_revenue_percent,
    commission_own_parts_percent, no_commission, commission_revenue_only
  ) values (
    p_to, m.name, m.specialty, true, m.skills, m.commission_percent, m.phone, m.role_title, m.employment_type, m.hired_at,
    m.work_schedule, 'active', m.cnh_category, m.cnh_expires_at,
    concat_ws(E'\n', nullif(m.notes, ''), 'Transferido de ' || coalesce(from_name, 'outra loja') || ' em ' || today_br || '.'),
    m.commission_parts_percent, m.commission_revenue_percent, m.commission_own_parts_percent, m.no_commission, m.commission_revenue_only
  ) returning id into new_id;

  insert into workshop_mechanic_private (mechanic_id, workshop_id, cpf, rg, birth_date, email, address, emergency_name, emergency_phone, salary, pix_key, bank_name, bank_agency, bank_account)
  select new_id, p_to, cpf, rg, birth_date, email, address, emergency_name, emergency_phone, salary, pix_key, bank_name, bank_agency, bank_account
    from workshop_mechanic_private where mechanic_id = p_id;

  insert into workshop_mechanic_certifications (mechanic_id, workshop_id, name, issued_at, expires_at)
  select new_id, p_to, name, issued_at, expires_at from workshop_mechanic_certifications where mechanic_id = p_id;

  -- Acesso (login, PIN, funções) vai junto: o operador passa para a loja nova. O vínculo com a oficina
  -- (workshop_members) é trocado à mão, porque o gatilho só acompanha active/roles/profile_id.
  select * into op from workshop_operators where mechanic_id = p_id and not coalesce(is_owner, false);
  if found then
    update workshop_operators set workshop_id = p_to, mechanic_id = new_id where id = op.id;
    if op.profile_id is not null then
      delete from workshop_members where workshop_id = m.workshop_id and profile_id = op.profile_id and role <> 'owner';
      if op.active and coalesce(cardinality(op.roles), 0) > 0 then
        insert into workshop_members (workshop_id, profile_id, role) values (p_to, op.profile_id, 'staff')
        on conflict (workshop_id, profile_id) do nothing;
      end if;
    end if;
    moved_access := true;
  end if;

  -- Registro antigo: desligado, com o histórico todo da loja de origem
  update workshop_mechanics
     set status = 'terminated', active = false,
         terminated_at = (now() at time zone 'America/Sao_Paulo')::date,
         notes = concat_ws(E'\n', nullif(notes, ''), 'Transferido para ' || coalesce(to_name, 'outra loja') || ' em ' || today_br || '.')
   where id = p_id;

  return jsonb_build_object('ok', true, 'new_id', new_id, 'to_name', to_name, 'moved_access', moved_access);
end;
$$;

revoke all on function public.workshop_mechanic_history(uuid) from public, anon;
revoke all on function public.delete_workshop_mechanic(uuid) from public, anon;
revoke all on function public.transfer_workshop_mechanic(uuid, uuid) from public, anon;
grant execute on function public.workshop_mechanic_history(uuid) to authenticated;
grant execute on function public.delete_workshop_mechanic(uuid) to authenticated;
grant execute on function public.transfer_workshop_mechanic(uuid, uuid) to authenticated;
