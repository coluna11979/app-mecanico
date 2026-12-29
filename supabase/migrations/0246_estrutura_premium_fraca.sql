-- Mais dois níveis na nota da estrutura: premium (acima de boa) e fraca (entre média e ruim).
alter table public.workshop_structure_ratings drop constraint if exists workshop_structure_ratings_rating_check;
alter table public.workshop_structure_ratings add constraint workshop_structure_ratings_rating_check
  check (rating in ('premium', 'boa', 'media', 'fraca', 'ruim', 'pessima', 'sem_foto'));
