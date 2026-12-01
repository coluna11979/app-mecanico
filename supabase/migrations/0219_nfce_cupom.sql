-- NFC-e (cupom sem CPF) na mesma estrutura da NF-e: série e numeração próprias do modelo 65,
-- e a nota registra de qual modelo é.

alter table public.fiscal_config
  add column if not exists nfce_serie integer not null default 1,
  add column if not exists nfce_ultimo_numero integer not null default 0;

alter table public.nfe_emissions
  add column if not exists modelo text not null default 'nfe';

alter table public.nfe_emissions drop constraint if exists nfe_emissions_modelo_check;
alter table public.nfe_emissions add constraint nfe_emissions_modelo_check check (modelo in ('nfe', 'nfce'));

-- O número da NFC-e só anda pelo servidor, como o da NF-e
create or replace function public.fiscal_config_guard()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if auth.role() = 'service_role' then return new; end if;
  if tg_op = 'INSERT' then
    new.token_set := false;
    new.nfe_ultimo_numero := 0;
    new.nfce_ultimo_numero := 0;
  else
    new.token_set := old.token_set;
    new.nfe_ultimo_numero := old.nfe_ultimo_numero;
    new.nfce_ultimo_numero := old.nfce_ultimo_numero;
  end if;
  new.updated_at := now();
  return new;
end;
$function$;

create or replace function public.nfce_next_number(_workshop_id uuid)
returns table(serie integer, numero integer)
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  return query
    update public.fiscal_config
       set nfce_ultimo_numero = nfce_ultimo_numero + 1, updated_at = now()
     where workshop_id = _workshop_id
    returning nfce_serie, nfce_ultimo_numero;
end;
$function$;

revoke all on function public.nfce_next_number(uuid) from public, anon, authenticated;
grant execute on function public.nfce_next_number(uuid) to service_role;
