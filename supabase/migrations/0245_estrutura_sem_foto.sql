-- Oficina analisada, mas sem foto para avaliar a estrutura (diferente de "ainda não analisada" = sem linha).
alter table public.workshop_structure_ratings drop constraint if exists workshop_structure_ratings_rating_check;
alter table public.workshop_structure_ratings add constraint workshop_structure_ratings_rating_check
  check (rating in ('boa', 'media', 'ruim', 'pessima', 'sem_foto'));
