// Nota interna da estrutura da oficina, dada pelo admin ao ver as fotos. Só o admin lê (RLS, 0244).
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export type StructureRating = 'premium' | 'boa' | 'media' | 'fraca' | 'ruim' | 'pessima' | 'sem_foto';
export const STRUCTURE_RATINGS: { key: StructureRating; label: string; cls: string }[] = [
  { key: 'premium', label: 'Premium', cls: 'bg-ofc-navy text-white border-transparent' },
  { key: 'boa',     label: 'Boa',     cls: 'bg-ofc-success-soft text-ofc-success border-transparent' },
  { key: 'media',   label: 'Média',   cls: 'bg-ofc-warning-soft text-ofc-warning border-transparent' },
  { key: 'fraca',   label: 'Fraca',   cls: 'bg-ofc-warning text-white border-transparent' },
  { key: 'ruim',    label: 'Ruim',    cls: 'bg-ofc-danger-soft text-ofc-danger border-transparent' },
  { key: 'pessima', label: 'Péssima', cls: 'bg-ofc-danger text-white border-transparent' },
  // Analisada, mas sem foto no Google nem no cadastro
  { key: 'sem_foto', label: 'Sem foto', cls: 'bg-ofc-muted text-ofc-text-2 border-transparent' },
];
export const structureLabel = (r: StructureRating | undefined) => STRUCTURE_RATINGS.find(x => x.key === r)?.label ?? 'Sem qualificação';

export type StructureRatings = Record<string, StructureRating | undefined>;

/** ratings null = não carregou (a tela segue sem o seletor) */
export function useStructureRatings() {
  const [ratings, setRatings] = useState<StructureRatings | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    supabase.from('workshop_structure_ratings').select('workshop_id, rating').then(({ data, error }) => {
      if (error) { setFailed(true); return; }
      setRatings(Object.fromEntries((data as { workshop_id: string; rating: StructureRating }[]).map(r => [r.workshop_id, r.rating])));
    });
  }, []);

  /** Grava na hora; vazio apaga a nota. Se falhar, volta ao que estava. */
  const rate = useCallback(async (workshopId: string, rating: StructureRating | undefined, previous: StructureRating | undefined) => {
    setRatings(r => ({ ...r, [workshopId]: rating }));
    const table = supabase.from('workshop_structure_ratings');
    const { error } = rating
      ? await table.upsert({ workshop_id: workshopId, rating, updated_at: new Date().toISOString() })
      : await table.delete().eq('workshop_id', workshopId);
    if (error) {
      setRatings(r => ({ ...r, [workshopId]: previous }));
      alert('Não deu para salvar a qualificação. Tente de novo.');
    }
  }, []);

  return { ratings, failed, rate };
}
