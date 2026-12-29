// Cruza oficinas e mecânicos por distância (linha reta) e tipo de veículo.
import { distKm } from './geo';
import type { Point } from './cepGeo';

export type Located = { id: string; status: string; vehicleTypes: string[]; point: Point | null };
export type Match<M> = { mechanic: M; km: number };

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
