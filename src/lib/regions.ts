// Agrupa cadastros por região → área/cidade → bairro, a partir do CEP.
// O CEP manda; cidade e UF só entram quando ele falta. Bairro de divisa pode cair na zona vizinha.
export type RegionKey =
  | 'sp_sul' | 'sp_leste' | 'sp_norte' | 'sp_oeste' | 'sp_centro' | 'sp_indefinida'
  | 'grande_sp' | 'interior_sp' | 'outros' | 'sem_endereco';

export const REGION_LABEL: Record<RegionKey, string> = {
  sp_sul:        'São Paulo, Zona Sul',
  sp_leste:      'São Paulo, Zona Leste',
  sp_norte:      'São Paulo, Zona Norte',
  sp_oeste:      'São Paulo, Zona Oeste',
  sp_centro:     'São Paulo, Centro',
  sp_indefinida: 'São Paulo, sem CEP válido',
  grande_sp:     'Grande São Paulo',
  interior_sp:   'Interior e litoral de SP',
  outros:        'Outros estados',
  sem_endereco:  'Sem endereço',
};

export type Address = {
  cep: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
};

/** Sem acento, sem caixa e sem espaço sobrando: "ITAPARK " e "Itapark" são o mesmo bairro */
export const normPlace = (s: string | null | undefined) =>
  (s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

const GRANDE_SP = new Set([
  'aruja', 'barueri', 'biritiba mirim', 'biritiba-mirim', 'caieiras', 'cajamar', 'carapicuiba', 'cotia', 'diadema',
  'embu', 'embu das artes', 'embu-guacu', 'embu guacu', 'ferraz de vasconcelos', 'francisco morato',
  'franco da rocha', 'guararema', 'guarulhos', 'itapecerica da serra', 'itapevi', 'itaquaquecetuba',
  'jandira', 'juquitiba', 'mairipora', 'maua', 'mogi das cruzes', 'osasco', 'pirapora do bom jesus', 'poa',
  'ribeirao pires', 'rio grande da serra', 'salesopolis', 'santa isabel', 'santana de parnaiba',
  'santo andre', 'sao bernardo do campo', 'sao caetano do sul', 'sao lourenco da serra', 'suzano',
  'taboao da serra', 'vargem grande paulista',
]);

/** Zona Sul é a região do lançamento, então abre em áreas menores */
function southArea(n: number): string {
  if (n >= 5700) return 'Campo Limpo, Capão Redondo e Jd. São Luís';
  if (n >= 4900) return 'Jardim Ângela';
  if (n >= 4770) return 'Grajaú, Socorro e Parelheiros';
  if (n >= 4600) return 'Santo Amaro e Campo Belo';
  if (n >= 4500) return 'Moema e Itaim Bibi';
  if (n >= 4300) return 'Jabaquara e Cidade Ademar';
  return 'Ipiranga e Vila Mariana';
}

export function regionOf(a: Address): { region: RegionKey; area: string } {
  const cep = (a.cep ?? '').replace(/\D/g, '');
  const city = (a.city ?? '').trim();
  // Texto livre: "Sao Paulo, SP" e "Sp" também são a capital
  const c = normPlace(city).replace(/\s*[,/-]\s*sp$/, '').replace(/^sp$/, 'sao paulo');
  const uf = (a.state ?? '').trim().toUpperCase();

  if (cep.length === 8) {
    const p = Number(cep.slice(0, 4)); // 04402-000 → 440
    if (p >= 100 && p < 600) {
      if (p < 200) return { region: 'sp_centro', area: '' };
      if (p < 300) return { region: 'sp_norte', area: '' };
      if (p < 400) return { region: 'sp_leste', area: '' };
      if (p < 500 || p >= 570) return { region: 'sp_sul', area: southArea(Number(cep.slice(0, 5))) };
      if (p >= 510 && p < 530) return { region: 'sp_norte', area: '' }; // Pirituba, Jaraguá, Perus
      return { region: 'sp_oeste', area: '' };
    }
    if (p >= 800 && p < 850) return { region: 'sp_leste', area: '' };
    if (p >= 600 && p < 1000) return { region: 'grande_sp', area: city || 'Cidade não informada' };
    if (p >= 1100 && p < 2000) return { region: 'interior_sp', area: city || 'Cidade não informada' };
    if (p >= 2000) return { region: 'outros', area: [city, uf].filter(Boolean).join(' / ') || 'Cidade não informada' };
  }

  if (!c) return { region: 'sem_endereco', area: '' };
  if (uf && uf !== 'SP') return { region: 'outros', area: `${city} / ${uf}` };
  if (c === 'sao paulo') return { region: 'sp_indefinida', area: '' };
  return { region: GRANDE_SP.has(c) ? 'grande_sp' : 'interior_sp', area: city };
}

export type Group<T> = { key: string; label: string; rows: T[] };
export type AreaGroup<T> = Group<T> & { neighborhoods: Group<T>[] };
export type RegionGroup<T> = Group<T> & { areas: AreaGroup<T>[] };

function groupBy<T>(rows: T[], labelOf: (r: T) => string): Group<T>[] {
  const map = new Map<string, Group<T>>();
  for (const r of rows) {
    const label = labelOf(r).trim();
    const key = normPlace(label);
    const g = map.get(key);
    if (g) g.rows.push(r); else map.set(key, { key, label, rows: [r] });
  }
  return [...map.values()].sort((a, b) => b.rows.length - a.rows.length || a.label.localeCompare(b.label, 'pt-BR'));
}

/** Regiões com mais gente primeiro; "sem endereço" sempre por último */
export function groupByRegion<T extends Address>(rows: T[]): RegionGroup<T>[] {
  const map = new Map<RegionKey, T[]>();
  for (const r of rows) {
    const { region } = regionOf(r);
    map.set(region, [...(map.get(region) ?? []), r]);
  }
  return [...map.entries()]
    .map(([key, list]) => ({
      key,
      label: REGION_LABEL[key],
      rows: list,
      areas: groupBy(list, r => regionOf(r).area).map(area => ({
        ...area,
        neighborhoods: groupBy(area.rows, r => r.neighborhood?.trim() || 'Bairro não informado'),
      })),
    }))
    .sort((a, b) =>
      Number(a.key === 'sem_endereco') - Number(b.key === 'sem_endereco') || b.rows.length - a.rows.length);
}
