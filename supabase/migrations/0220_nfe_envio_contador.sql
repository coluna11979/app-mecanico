-- Envio do XML (e do cupom/DANFE) ao e-mail do contador, direto do sistema.
alter table public.fiscal_config add column if not exists email_contador text;
alter table public.nfe_emissions add column if not exists contador_enviado_at timestamptz;
