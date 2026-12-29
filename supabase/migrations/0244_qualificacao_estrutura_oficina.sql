-- Nota interna da estrutura da oficina (boa, média, ruim, péssima), dada pelo admin ao ver as fotos.
-- Fica em tabela própria, e não em workshops, porque a oficina e o mecânico leem workshops:
-- aqui só o admin lê e grava.

create table if not exists public.workshop_structure_ratings (
  workshop_id uuid primary key references public.workshops(id) on delete cascade,
  rating      text not null check (rating in ('boa', 'media', 'ruim', 'pessima')),
  rated_by    uuid default auth.uid() references public.profiles(id) on delete set null,
  updated_at  timestamptz not null default now()
);

alter table public.workshop_structure_ratings enable row level security;
drop policy if exists workshop_structure_ratings_admin on public.workshop_structure_ratings;
create policy workshop_structure_ratings_admin on public.workshop_structure_ratings for all
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

revoke all on public.workshop_structure_ratings from anon;
grant select, insert, update, delete on public.workshop_structure_ratings to authenticated;
