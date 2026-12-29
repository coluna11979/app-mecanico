// Endereço da oficina → ponto no mapa, para o mecânico chegar no lugar certo.
// Regra: só é "sure" quando o CEP bate com a rua, o Mapbox achou o número da casa e uma
// segunda fonte (ponto do CEP ou OpenStreetMap) cai a até 300 m. Qualquer dúvida volta como
// "doubt", com o motivo, e uma pessoa confere. Só o endereço sai daqui.
import { supabase } from './supabase';
import { getSetting } from './settings';
import { cleanCep, type Point } from './cepGeo';
import { distKm } from './geo';

export interface AddressInput {
  address: string | null; number: string | null; cep: string | null;
  city: string | null; state: string | null;
}

export type LocateResult =
  | { status: 'sure'; point: Point }
  | { status: 'doubt'; reason: string; guess: Point | null };

/** Distância máxima entre as duas fontes, em km */
export const MAX_GAP_KM = 0.3;

const plain = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const TYPES = /^(rua|r|avenida|av|alameda|al|estrada|estr|est|travessa|tv|trav|praca|pca|rodovia|rod|viela|largo)\s+/;
const TITLES: Record<string, string> = {
  dr: 'doutor', dra: 'doutora', prof: 'professor', profa: 'professora', sen: 'senador', eng: 'engenheiro',
  cel: 'coronel', cap: 'capitao', gal: 'general', gen: 'general', pres: 'presidente', pe: 'padre', sta: 'santa', sto: 'santo',
};
const streetName = (s: string) =>
  plain(s).replace(TYPES, '').split(' ').map(w => TITLES[w] ?? w).join(' ');

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Mesma rua, aceitando erro de digitação pequeno. Número no nome (Rua 26) tem que ser igual. */
export function sameStreet(a: string, b: string): boolean {
  const x = streetName(a), y = streetName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.replace(/\D/g, '') !== y.replace(/\D/g, '')) return false;
  return editDistance(x, y) <= Math.floor(Math.max(x.length, y.length) * 0.15);
}

/** Separa rua e número; aceita o número escrito dentro do endereço ("Rua X 105", "Rua X, 105 - Bairro") */
export function splitAddress(address: string | null, number: string | null): { street: string; number: string } {
  const text = (address ?? '').trim();
  const first = text.split(/,|\s[-–]\s/)[0].trim();
  const own = (number ?? '').match(/\d+/)?.[0];
  if (own) return { street: first.replace(new RegExp(`\\s+(n[º°o.]*\\s*)?${own}$`, 'i'), ''), number: own };
  const inside = first.match(/^(.*[a-zà-ú]{3}.*?)\s+(?:n[º°o.]*\s*)?(\d+)$/i);
  if (inside && streetName(`${inside[1]} `).length > 3 && !/^(rua|avenida|alameda|estrada|travessa|rodovia)$/i.test(inside[1].trim())) {
    return { street: inside[1].trim(), number: inside[2] };
  }
  const after = text.slice(first.length).match(/^\s*,\s*(?:n[º°o.]*\s*)?(\d+)\b/i);
  return { street: first, number: after?.[1] ?? '' };
}

/** Muda só quando o lugar muda (acento, maiúscula e pontuação não contam) */
export function addressKey(a: AddressInput): string {
  const { street, number } = splitAddress(a.address, a.number);
  return [streetName(street), number, cleanCep(a.cep), plain(a.city ?? ''), plain(a.state ?? '')].join('|');
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return await r.json() as T;
}
const orNull = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

interface ViaCep { erro?: boolean | string; logradouro?: string; localidade?: string; uf?: string }
interface MapboxFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    feature_type?: string;
    coordinates?: { accuracy?: string };
    match_code?: { confidence?: string };
    context?: { address?: { address_number?: string; street_name?: string }; street?: { name?: string } };
  };
}
interface OsmPlace { lat: string; lon: string; address?: { road?: string } }

const near = (a: Point, b: Point | null) => !!b && distKm(a.lat, a.lng, b.lat, b.lng) <= MAX_GAP_KM;

async function lookup(a: AddressInput): Promise<LocateResult> {
  const doubt = (reason: string, guess: Point | null = null): LocateResult => ({ status: 'doubt', reason, guess });
  const { street: typed, number } = splitAddress(a.address, a.number);
  const cep = cleanCep(a.cep);
  if (!streetName(typed)) return doubt('Falta o endereço.');
  if (!number) return doubt('Falta o número do endereço.');
  if (!cep) return doubt('Falta o CEP. Sem ele o sistema pode confundir ruas com o mesmo nome.');

  const via = await getJson<ViaCep>(`https://viacep.com.br/ws/${cep}/json/`);
  if (via.erro || !via.localidade) return doubt('Esse CEP não existe. Confira o CEP.');
  if (via.logradouro && !sameStreet(via.logradouro, typed)) {
    return doubt(`O CEP é da ${via.logradouro}, mas o endereço diz ${typed}. Corrija o que estiver errado.`);
  }
  if (a.state && via.uf && plain(a.state) !== plain(via.uf)) return doubt(`O CEP é de ${via.localidade}/${via.uf}. Confira a cidade.`);

  // Nome oficial da rua, quando o CEP traz
  const street = via.logradouro || typed;
  const city = via.localidade, uf = via.uf ?? a.state ?? '';
  const token = await getSetting('mapbox_token', '');
  if (!token) return doubt('O mapa não está configurado.');

  const q = (o: Record<string, string>) => new URLSearchParams(o).toString();
  const [mb, osm, cepPoint] = await Promise.all([
    getJson<{ features?: MapboxFeature[] }>(`https://api.mapbox.com/search/geocode/v6/forward?${q({
      address_line1: `${street} ${number}`, place: city, region: uf, postcode: `${cep.slice(0, 5)}-${cep.slice(5)}`,
      country: 'br', limit: '1', permanent: 'true', access_token: token,
    })}`),
    orNull(getJson<OsmPlace[]>(`https://nominatim.openstreetmap.org/search?${q({
      street: `${number} ${street}`, city, state: uf, country: 'Brasil', format: 'jsonv2', addressdetails: '1', limit: '20', dedupe: '0',
    })}`)),
    // CEP geral da cidade aponta para o centro: não serve para conferir a rua
    via.logradouro
      ? orNull(getJson<{ lat?: string; lng?: string }>(`https://cep.awesomeapi.com.br/json/${cep}`))
      : Promise.resolve(null),
  ]);

  const f = mb.features?.[0];
  if (!f) return doubt('Endereço não encontrado no mapa.');
  const [lng, lat] = f.geometry.coordinates;
  const point: Point = { lat, lng };
  const p = f.properties, addr = p.context?.address;
  const foundStreet = addr?.street_name ?? p.context?.street?.name ?? '';
  if (p.feature_type !== 'address' || !sameStreet(foundStreet, street)) return doubt('O mapa não achou essa rua com esse número.');

  const exactHouse = ['rooftop', 'parcel', 'point'].includes(p.coordinates?.accuracy ?? '')
    && addr?.address_number === number
    && ['exact', 'high'].includes(p.match_code?.confidence ?? '');
  if (!exactHouse) return doubt('O mapa achou a rua, mas não tem certeza do número.', point);

  // O OpenStreetMap divide a rua em trechos: basta um trecho da mesma rua passar perto do número
  const osmNear = (osm ?? []).some(o =>
    sameStreet(o.address?.road ?? '', street) && near(point, { lat: Number(o.lat), lng: Number(o.lon) }));
  const cPoint = cepPoint?.lat && cepPoint.lng ? { lat: Number(cepPoint.lat), lng: Number(cepPoint.lng) } : null;
  // Só com o OpenStreetMap, o Mapbox precisa ter batido também o CEP ("exact"): evita rua de mesmo nome
  if (near(point, cPoint) || (osmNear && p.match_code?.confidence === 'exact')) return { status: 'sure', point };
  // Uma fonte fora do ar não é divergência: avisa e deixa tentar de novo (não fica guardado)
  if (!osm || (via.logradouro && !cepPoint)) return doubt(NO_ANSWER, point);
  return doubt('As fontes não apontam para o mesmo lugar.', point);
}

const NO_ANSWER = 'Uma das fontes não respondeu. Clique em Localizar endereço para tentar de novo.';

const done = new Map<string, LocateResult>();

export async function locateWorkshop(a: AddressInput): Promise<LocateResult> {
  const key = addressKey(a);
  const hit = done.get(key);
  if (hit) return hit;
  try {
    const r = await lookup(a);
    if (r.status === 'sure' || r.reason !== NO_ANSWER) done.set(key, r);
    return r;
  } catch {
    return { status: 'doubt', reason: NO_ANSWER, guess: null };
  }
}

/**
 * Ponto que vai junto no Salvar. O ponto atual só vale para o endereço a que se refere (pointKey):
 * se o endereço mudou, procura de novo e, na dúvida, o ponto do endereço antigo não fica.
 */
export async function pointToSave(
  address: AddressInput, point: Point | null, pointKey: string, locate = locateWorkshop,
): Promise<Point | null> {
  if (point && pointKey === addressKey(address)) return point;
  const found = await locate(address);
  if (found.status === 'sure') return found.point;
  return point && found.guess && distKm(point.lat, point.lng, found.guess.lat, found.guess.lng) <= MAX_GAP_KM ? point : null;
}

/**
 * Na aprovação: preenche as oficinas do perfil que estão sem localização. Nunca troca uma que já existe.
 * Devolve as que ficaram sem, com o motivo.
 */
export async function fillMissingLocations(profileId: string): Promise<{ name: string; reason: string }[]> {
  const { data, error } = await supabase.from('workshops')
    .select('id, business_name, address, number, cep, city, state, lat, lng').eq('profile_id', profileId);
  if (error) return [{ name: 'Oficina', reason: 'Não foi possível ler o endereço.' }];
  const pending: { name: string; reason: string }[] = [];
  for (const w of data ?? []) {
    if (w.lat != null && w.lng != null) continue;
    const r = await locateWorkshop(w);
    if (r.status === 'doubt') { pending.push({ name: w.business_name, reason: r.reason }); continue; }
    const { data: ok, error: e } = await supabase.from('workshops')
      .update({ lat: r.point.lat, lng: r.point.lng }).eq('id', w.id).or('lat.is.null,lng.is.null').select('id');
    if (e || !ok?.length) pending.push({ name: w.business_name, reason: 'Não foi possível gravar a localização.' });
  }
  return pending;
}

export const pendingLocationText = (list: { name: string; reason: string }[]) =>
  `Cadastro aprovado, mas falta confirmar a localização no mapa:\n\n${list.map(p => `${p.name}: ${p.reason}`).join('\n')}\n\nAbra a página do usuário, em "Localização no mapa", e confira o ponto.`;
