-- ETAPA 2 de 2: aplicar SÓ DEPOIS que o site com mechanics_private estiver no ar.
-- Coluna nova em mechanics nasce fechada; se for pública, incluir aqui (grant select (coluna)).
revoke select on public.mechanics from public, anon, authenticated;

-- Sem login: só o necessário para as regras de outras tabelas e o nome de quem indicou no cadastro
grant select (id, profile_id) on public.mechanics to anon;

-- Logado: vitrine do mecânico + posição (busca e acompanhamento ao vivo).
-- Fechadas: cpf, cnh, pix_key, birth_date, mother_name, cep, address, address_number, address_complement,
-- work_reference, codigo_indicacao, indicado_por, embaixador_desde, embaixador_ate
grant select (
  id, profile_id, skills, vehicle_types, experience_years, hourly_rate, rating, total_jobs, is_available,
  neighborhood, city, state, current_lat, current_lng, last_location_update, created_at, is_embaixador
) on public.mechanics to authenticated;

notify pgrst, 'reload schema';
