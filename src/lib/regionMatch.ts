// Cruza oficinas e mecânicos por distância (linha reta) e tipo de veículo.
import { distKm } from './geo';
import type { Point } from './cepGeo';

export type Located = { id: string; status: string; vehicleTypes: string[]; point: Point | null };
export type Match<M> = { mechanic: M; km: number };

/** Distância padrão para dizer que um mecânico atende a oficina */
export const MATCH_KM = 10;

/** Sem tipo informado de um dos lados não elimina ninguém */
export function sameVehicles(a: string[], b: string[]): boolean {
  return a.length === 0 || b.length === 0 || a.some(x => b.includes(x));
}

export function matchWorkshop<W extends Located, M extends Located>(w: W, mechanics: M[], radiusKm: number): Match<M>[] {
  if (!w.point) return [];
  const from = w.point;
  return mechanics
    .flatMap(m => m.point && sameVehicles(w.vehicleTypes, m.vehicleTypes)
      ? [{ mechanic: m, km: distKm(from.lat, from.lng, m.point.lat, m.point.lng) }] : [])
    .filter(x => x.km <= radiusKm)
    .sort((a, b) => a.km - b.km);
}

/** Oficina → mecânicos que podem atender, do mais perto ao mais longe. Oficina sem ponto no mapa fica de fora. */
export function servedBy<W extends Located, M extends Located>(workshops: W[], mechanics: M[], radiusKm = MATCH_KM): Map<string, { workshop: W; matches: Match<M>[] }> {
  return new Map(workshops.filter(w => w.point)
    .map(w => [w.id, { workshop: w, matches: matchWorkshop(w, mechanics, radiusKm) }]));
}

/** Mecânicos que atendem pelo menos uma das oficinas, cada um contado uma vez. null = nenhuma localizada */
export function countServing(ids: string[], served: Map<string, { matches: Match<Located>[] }>): { total: number; approved: number } | null {
  const known = ids.filter(id => served.has(id));
  if (known.length === 0) return null;
  const unique = new Map(known.flatMap(id => served.get(id)!.matches.map(({ mechanic: m }) => [m.id, m] as const)));
  return { total: unique.size, approved: [...unique.values()].filter(m => m.status === 'approved').length };
}
