// CEP → coordenada aproximada (ponto da rua). Só o CEP sai daqui, nenhum dado da pessoa.
// Guarda no navegador para não consultar o mesmo CEP duas vezes.
import { distKm } from './geo';

export type Point = { lat: number; lng: number };

const KEY = 'cepGeo:v1';
type Cache = Record<string, Point | null>;

function readCache(): Cache {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Cache; } catch { return {}; }
}

/** null = CEP não existe na base; lança erro se o serviço falhar (aí não vai para o cache) */
async function fetchCep(cep: string): Promise<Point | null> {
  const r = await fetch(`https://cep.awesomeapi.com.br/json/${cep}`);
  if (r.status === 404 || r.status === 400) return null;
  if (!r.ok) throw new Error(`CEP ${r.status}`);
  const d = await r.json() as { lat?: string; lng?: string };
  const lat = Number(d.lat), lng = Number(d.lng);
  return d.lat && d.lng && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

export const cleanCep = (cep: string | null | undefined) => {
  const d = (cep ?? '').replace(/\D/g, '');
  return d.length === 8 ? d : '';
};

export async function geocodeCeps(ceps: string[]): Promise<{ points: Cache; failed: number }> {
  const cache = readCache();
  const todo = [...new Set(ceps.filter(Boolean))].filter(c => !(c in cache));
  let failed = 0;
  async function worker() {
    for (let cep = todo.shift(); cep; cep = todo.shift()) {
      try { cache[cep] = await fetchCep(cep); } catch { failed++; }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* sem espaço: segue sem cache */ }
  return { points: cache, failed };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b), i = s.length >> 1;
  return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2;
};

/** Ponto do meio dos outros CEPs com o começo mais parecido (no mínimo 3 dígitos iguais) */
function neighborCenter(cep: string, points: Cache, min: number): Point | null {
  for (const len of [5, 4, 3]) {
    const near = Object.entries(points)
      .flatMap(([c, p]) => (p && c !== cep && c.slice(0, len) === cep.slice(0, len) ? [p] : []));
    if (near.length >= min) return { lat: median(near.map(p => p.lat)), lng: median(near.map(p => p.lng)) };
  }
  return null;
}

/**
 * Ponto do CEP conferido com os vizinhos. A base pública às vezes não tem o CEP ou aponta
 * para uma rua de mesmo nome em outro bairro (mais de 10 km fora): aí vale o centro dos vizinhos.
 */
export function pointOfCep(cep: string, points: Cache): { point: Point | null; approx: boolean } {
  const p = points[cep] ?? null;
  if (!cep) return { point: null, approx: false };
  if (!p) return { point: neighborCenter(cep, points, 2), approx: true };
  const center = neighborCenter(cep, points, 3);
  if (center && distKm(p.lat, p.lng, center.lat, center.lng) > 10) return { point: center, approx: true };
  return { point: p, approx: false };
}
