// Põe oficinas e mecânicos no mapa (pelo CEP) para as contas de quem pode atender quem.
import { useEffect, useMemo, useState } from 'react';
import { cleanCep, geocodeCeps, pointOfCep, type Point } from './cepGeo';
import type { RegionRow } from '@/components/admin/RegionBreakdown';

export type LocatedRow = RegionRow & { point: Point | null; approx: boolean };
export type LocatedRows = { workshops: LocatedRow[]; mechanics: LocatedRow[] };

/** null enquanto localiza. Rejeitados ficam de fora. Só consulta os CEPs quando `enabled`. */
export function useLocatedRows(workshops: RegionRow[], mechanics: RegionRow[], enabled: boolean) {
  const [points, setPoints] = useState<Record<string, Point | null> | null>(null);
  const [failed, setFailed] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    geocodeCeps([...workshops, ...mechanics].map(r => cleanCep(r.cep))).then(r => {
      if (alive) { setPoints(r.points); setFailed(r.failed); }
    });
    return () => { alive = false; };
  }, [workshops, mechanics, enabled]);

  const located = useMemo<LocatedRows | null>(() => points && {
    workshops: locateRows(workshops, points), mechanics: locateRows(mechanics, points),
  }, [points, workshops, mechanics]);

  return { located, failed };
}

export function locateRows(rows: RegionRow[], points: Record<string, Point | null>): LocatedRow[] {
  return rows.filter(r => r.status !== 'rejected').map(r => ({
    ...r,
    ...(r.lat != null && r.lng != null
      ? { point: { lat: r.lat, lng: r.lng }, approx: false }
      : pointOfCep(cleanCep(r.cep), points)),
  }));
}
