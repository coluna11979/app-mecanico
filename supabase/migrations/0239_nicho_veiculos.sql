-- Nicho de veículos atendidos (carros, motos, diesel, ônibus, máquinas agrícolas/pesadas)
-- em mecânicos e oficinas. Por enquanto é só para separar os cadastros na gestão.

alter table public.mechanics add column if not exists vehicle_types text[] not null default '{}';
alter table public.workshops add column if not exists vehicle_types text[] not null default '{}';

create index if not exists mechanics_vehicle_types_idx on public.mechanics using gin (vehicle_types);
create index if not exists workshops_vehicle_types_idx on public.workshops using gin (vehicle_types);

-- Só valores conhecidos
create or replace function public.valid_vehicle_types(v text[]) returns boolean
language sql immutable as $$
  select coalesce(v <@ array['carros','motos','diesel','onibus','agricolas']::text[], true)
$$;
alter table public.mechanics drop constraint if exists mechanics_vehicle_types_check;
alter table public.mechanics add constraint mechanics_vehicle_types_check check (public.valid_vehicle_types(vehicle_types));
alter table public.workshops drop constraint if exists workshops_vehicle_types_check;
alter table public.workshops add constraint workshops_vehicle_types_check check (public.valid_vehicle_types(vehicle_types));

-- Cadastro: lê vehicle_types do metadata (array JSON) — tolerante a ausência
create or replace function public.handle_new_user()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_role text;
  v_indicado_por uuid;
  v_codigo text;
  v_vehicle_types text[];
begin
  v_role := NEW.raw_user_meta_data->>'role';

  if v_role is null or v_role not in ('mechanic', 'workshop', 'admin') then
    return NEW;
  end if;

  if jsonb_typeof((NEW.raw_user_meta_data->'vehicle_types')::jsonb) = 'array' then
    v_vehicle_types := array(
      select x from jsonb_array_elements_text((NEW.raw_user_meta_data->'vehicle_types')::jsonb) x
      where x in ('carros','motos','diesel','onibus','agricolas')
    );
  else
    v_vehicle_types := '{}';
  end if;

  insert into public.profiles (id, role, full_name, phone, status)
  values (
    NEW.id,
    v_role::user_role,
    coalesce(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.raw_user_meta_data->>'phone',
    'pending'
  );

  if v_role = 'mechanic' then
    v_codigo := NEW.raw_user_meta_data->>'indicado_por_codigo';
    if v_codigo is not null and length(trim(v_codigo)) > 0 then
      v_indicado_por := public.resolver_codigo_indicacao(v_codigo);
    end if;

    insert into public.mechanics (
      profile_id, cpf, cnh, skills, experience_years, hourly_rate, pix_key,
      cep, neighborhood, city, state, work_reference, indicado_por,
      birth_date, mother_name, address, address_number, address_complement,
      vehicle_types
    )
    values (
      NEW.id,
      coalesce(NEW.raw_user_meta_data->>'cpf', ''),
      nullif(NEW.raw_user_meta_data->>'cnh', ''),
      array(select jsonb_array_elements_text((NEW.raw_user_meta_data->'skills')::jsonb)),
      coalesce((NEW.raw_user_meta_data->>'experience_years')::int, 0),
      coalesce((NEW.raw_user_meta_data->>'hourly_rate')::numeric, 0),
      nullif(NEW.raw_user_meta_data->>'pix_key', ''),
      nullif(NEW.raw_user_meta_data->>'cep', ''),
      nullif(NEW.raw_user_meta_data->>'neighborhood', ''),
      nullif(NEW.raw_user_meta_data->>'city', ''),
      nullif(NEW.raw_user_meta_data->>'state', ''),
      nullif(NEW.raw_user_meta_data->>'work_reference', ''),
      v_indicado_por,
      nullif(NEW.raw_user_meta_data->>'birth_date', '')::date,
      nullif(trim(NEW.raw_user_meta_data->>'mother_name'), ''),
      nullif(trim(NEW.raw_user_meta_data->>'address'), ''),
      nullif(trim(NEW.raw_user_meta_data->>'address_number'), ''),
      nullif(trim(NEW.raw_user_meta_data->>'address_complement'), ''),
      v_vehicle_types
    );
  end if;

  if v_role = 'workshop' then
    insert into public.workshops (
      profile_id, business_name, cnpj, address, city, state, description,
      cep, number, neighborhood, vehicle_types
    )
    values (
      NEW.id,
      coalesce(NEW.raw_user_meta_data->>'business_name', ''),
      coalesce(NEW.raw_user_meta_data->>'cnpj', ''),
      coalesce(NEW.raw_user_meta_data->>'address', ''),
      coalesce(NEW.raw_user_meta_data->>'city', ''),
      coalesce(NEW.raw_user_meta_data->>'state', 'SP'),
      nullif(NEW.raw_user_meta_data->>'description', ''),
      nullif(NEW.raw_user_meta_data->>'cep', ''),
      nullif(NEW.raw_user_meta_data->>'number', ''),
      nullif(NEW.raw_user_meta_data->>'neighborhood', ''),
      v_vehicle_types
    );
  end if;

  return NEW;
end;
$function$;

-- Preenchimento dos cadastros antigos (só onde ainda está vazio)
-- Oficinas: pelas palavras do nome + "Sobre"; sem palavra de nicho = carros.
with t as (
  select id, lower(business_name || ' ' || coalesce(description, '')) as txt from public.workshops
  where vehicle_types = '{}'
), n as (
  select id, array_remove(array[
    case when txt ~ '\m(caminh\w*|diesel|frotas?)\M' then 'diesel' end,
    case when txt ~ '\mmotos?\M|motocicl' then 'motos' end,
    case when txt ~ '\m(ônibus|onibus|vans?)\M' then 'onibus' end,
    case when txt ~ '(m[aá]quinas?\s+(pesad|agr)|linha amarela|\mtrator|agr[ií]col)' then 'agricolas' end
  ], null) as niches
  from t
)
update public.workshops w
   set vehicle_types = case when cardinality(n.niches) = 0 then array['carros'] else n.niches end
  from n where n.id = w.id;

-- Mecânicos: todos fazem carro (especialidades são de carro); quem marcou "Diesel" ganha diesel também.
update public.mechanics
   set vehicle_types = case when 'Diesel' = any(skills) then array['carros','diesel'] else array['carros'] end
 where vehicle_types = '{}';
