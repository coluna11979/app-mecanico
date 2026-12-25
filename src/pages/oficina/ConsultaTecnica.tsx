import { PageHeader } from '@/components/oficina-ui/PageHeader';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/Toast';
import { searchModels } from '@/lib/carModels';
import { vehicleYears } from '@/lib/vehicleCatalog';
import { DEFAULT_MARGIN, fmtQty, loadAllParts, loadMargins, salePriceOf, type Margins, type WorkshopPart } from '@/lib/parts';
import QuickPartModal from '@/components/parts/QuickPartModal';
import {
  filterLabel, fmtInterval, fmtLiters, loadSheet, loadTechMakes, logLookup, lookupPlate, matchTechVehicles, partsForFilter, partsForFluid,
  plateCarName, searchTechVehicles, systemLabel, vehicleDetail, vehicleName, FILTER_KINDS, PLATE_RE,
  type FilterRef, type FluidSpec, type TechVehicle,
} from '@/lib/techCatalog';
import { plateNorm } from '@/lib/customers';
import { useFeature } from '@/lib/modules';

type StockPart = Pick<WorkshopPart, 'id' | 'name' | 'code' | 'brand' | 'cost' | 'margin_percent' | 'sale_price' | 'stock_qty' | 'category' | 'unit'>;
const PART_COLS = 'id, name, code, brand, cost, margin_percent, sale_price, stock_qty, category, unit';
type Car = { id: string; plate: string; make: string; model: string; year: number | null; tech_vehicle_id: string | null };

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function ConsultaTecnica() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const [params, setParams] = useSearchParams();
  /** Consulta de placa liberada no plano da oficina */
  const canPlate = useFeature()('consulta.placa');
  const carId = params.get('carro');
  const sheetId = params.get('ficha');

  const [model, setModel] = useState('');
  const [make, setMake] = useState('');
  const [makes, setMakes] = useState<string[]>([]);
  useEffect(() => { loadTechMakes().then(setMakes); }, []);
  const [year, setYear] = useState('');
  const [results, setResults] = useState<TechVehicle[] | null>(null);
  const [searched, setSearched] = useState('');
  const [searching, setSearching] = useState(false);
  const [showHints, setShowHints] = useState(false);
  const [car, setCar] = useState<Car | null>(null);
  const [plate, setPlate] = useState('');
  const [plateBusy, setPlateBusy] = useState(false);
  /** Carro que a placa identificou (nome para mostrar) ou o motivo de não ter identificado */
  const [plateInfo, setPlateInfo] = useState<{ name?: string; plate?: string; msg?: string } | null>(null);
  const years = useMemo(() => vehicleYears(1980), []);
  const hints = showHints ? searchModels(model) : [];

  async function run(m: string, y: string) {
    if (!wid || (!m.trim() && !make)) return;
    setSearching(true);
    setShowHints(false);
    const yr = y ? Number(y) : null;
    const rows = await searchTechVehicles(m, yr, make || null);
    setResults(rows);
    setSearched([make, m.trim()].filter(Boolean).join(' '));
    setSearching(false);
    if (rows.length === 0) logLookup(wid, [make, m].filter(Boolean).join(' '), yr, null);
    if (rows.length === 1) open(rows[0], m, yr);
  }

  /** `raw`: placa vinda da Busca rápida (o estado `plate` ainda não foi atualizado) */
  async function runPlate(e?: FormEvent, raw?: string) {
    e?.preventDefault();
    const p = plateNorm(raw ?? plate);
    if (!wid) return;
    if (!PLATE_RE.test(p)) { setPlateInfo({ msg: 'Placa inválida. Confira as 7 letras e números (ex.: ABC1D23).' }); return; }
    // Sem a consulta de placa no plano: só carro de cliente já cadastrado na loja
    if (!canPlate) {
      const { data } = await supabase.from('vehicles').select('id').eq('workshop_id', wid).eq('plate', p).limit(1).maybeSingle();
      if (data) setParams(new URLSearchParams({ carro: (data as { id: string }).id }));
      else setPlateInfo({ msg: 'Essa placa não é de um cliente cadastrado. Busque pelo modelo do carro.' });
      return;
    }
    setPlateBusy(true);
    setPlateInfo(null); setResults(null); setCar(null);
    const r = await lookupPlate(wid, p);
    setPlateBusy(false);
    if (r.status !== 'found') {
      setPlateInfo({ msg: {
        invalid: 'Placa inválida. Confira as 7 letras e números (ex.: ABC1D23).',
        not_found: 'Não encontramos essa placa. Busque pelo modelo do carro logo abaixo.',
        not_configured: 'A busca por placa ainda não está ativada para carros que não são de clientes cadastrados. Busque pelo modelo logo abaixo.',
        limit: 'Sua oficina atingiu o limite de consultas por placa de hoje. Busque pelo modelo logo abaixo.',
        unavailable: 'A consulta de placa está fora do ar agora. Tente de novo em instantes ou busque pelo modelo.',
        paid_needed: 'Não encontramos essa placa. Busque pelo modelo do carro logo abaixo.',
      }[r.status] });
      return;
    }
    const name = plateCarName(r.car);
    setPlateInfo({ name, plate: r.plate });
    setModel(r.car.model ?? ''); setYear(r.car.year ? String(r.car.year) : '');
    // Carro de cliente: guarda para gravar a versão escolhida nele
    const own = r.vehicle_id
      ? { id: r.vehicle_id, plate: r.plate, make: r.car.make ?? '', model: r.car.model ?? '', year: r.car.year, tech_vehicle_id: r.tech_vehicle_id ?? null }
      : null;
    if (own?.tech_vehicle_id) {
      logLookup(wid, own.model, own.year, own.tech_vehicle_id);
      const next = new URLSearchParams(params);
      next.set('ficha', own.tech_vehicle_id);
      setParams(next);
      return;
    }
    const rows = await matchTechVehicles(r.car);
    setResults(rows);
    setSearched(name);
    if (rows.length === 0) logLookup(wid, r.car.model ?? name, r.car.year, null);
    if (rows.length === 1) open(rows[0], r.car.model ?? '', r.car.year, own);
    else setCar(own);
  }

  function open(v: TechVehicle, m = model, yr: number | null = year ? Number(year) : null, forCar: Car | null = car) {
    if (wid) logLookup(wid, m || v.model, yr, v.id);
    const next = new URLSearchParams(params);
    next.set('ficha', v.id);
    setParams(next);
    // A versão escolhida fica no carro do cliente: da próxima vez abre direto
    if (forCar && forCar.tech_vehicle_id !== v.id) {
      supabase.from('vehicles').update({ tech_vehicle_id: v.id }).eq('id', forCar.id).then(() => setCar({ ...forCar, tech_vehicle_id: v.id }));
    }
  }

  function back() {
    const next = new URLSearchParams(params);
    next.delete('ficha');
    setParams(next);
  }

  // Veio da Busca rápida (?busca=texto): placa busca pela placa; o resto é modelo (e ano, se vier no fim)
  useEffect(() => {
    const text = params.get('busca')?.trim();
    if (!text || !wid) return;
    const next = new URLSearchParams(params);
    next.delete('busca');
    setParams(next, { replace: true });
    const asPlate = plateNorm(text);
    if (PLATE_RE.test(asPlate)) { setPlate(asPlate); runPlate(undefined, asPlate); return; }
    const m = text.match(/^(.*?)\s+((?:19|20)\d{2})$/);
    const mdl = m ? m[1] : text, yr = m ? m[2] : '';
    setModel(mdl); setYear(yr);
    run(mdl, yr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.get('busca'), wid]);

  // Veio de um carro do cliente (?carro=id): já sabe modelo e ano; se a versão foi escolhida antes, abre a ficha
  useEffect(() => {
    if (!carId || !wid) return;
    let alive = true;
    supabase.from('vehicles').select('id, plate, make, model, year, tech_vehicle_id').eq('id', carId).eq('workshop_id', wid).maybeSingle()
      .then(({ data }) => {
        if (!alive || !data) return;
        const c = data as Car;
        setCar(c);
        setModel(c.model);
        setYear(c.year ? String(c.year) : '');
        if (c.tech_vehicle_id && !sheetId) {
          const next = new URLSearchParams(params);
          next.set('ficha', c.tech_vehicle_id);
          setParams(next, { replace: true });
        } else if (!sheetId) run(c.model, c.year ? String(c.year) : '');
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carId, wid]);

  function submit(e: FormEvent) {
    e.preventDefault();
    setPlateInfo(null);
    run(model, year);
  }

  return (
    <WorkshopLayout>
      <div className="ofc-os ofc-narrow max-w-6xl mx-auto space-y-4">
        <PageHeader title="Consulta de óleo e filtros"
          subtitle={`${canPlate ? 'Digite a placa' : 'Escolha o modelo'} e veja qual óleo, quantos litros e quais filtros o carro usa.`} />

        {plateInfo?.name ? (
          <div className="rounded-ofc bg-ofc-success-soft border border-ofc-success/30 px-3 py-2 text-sm">
            Placa <strong className="font-mono">{plateInfo.plate}</strong>: <strong>{plateInfo.name}</strong>
          </div>
        ) : car && (
          <div className="rounded-ofc bg-ofc-muted/60 border border-ofc-line px-3 py-2 text-sm">
            Carro do cliente: <strong>{car.make} {car.model}{car.year ? ` ${car.year}` : ''}</strong> · {car.plate}
          </div>
        )}

        {sheetId && wid ? (
          <Sheet key={sheetId} wid={wid} vehicleId={sheetId} onBack={back} />
        ) : (
          <>
            {canPlate && <form onSubmit={runPlate} className="card space-y-3">
              <label className="label" htmlFor="ct-plate">Placa do carro</label>
              <div className="flex gap-2">
                <input id="ct-plate" className="input uppercase font-mono text-lg tracking-widest flex-1 min-w-0" autoComplete="off" autoCapitalize="characters"
                  placeholder="ABC1D23" maxLength={8} value={plate} onChange={e => setPlate(e.target.value.toUpperCase())} />
                <button className="btn-primary min-h-[44px] shrink-0" disabled={plateBusy || plateNorm(plate).length < 7}>
                  {plateBusy ? 'Buscando…' : 'Consultar'}
                </button>
              </div>
              {plateInfo?.msg && <p className="text-sm text-ofc-warning">{plateInfo.msg}</p>}
            </form>}

            <form onSubmit={submit} className="card space-y-3">
              <div className="text-sm font-semibold text-ofc-text-2">{canPlate ? 'Ou busque pelo modelo' : 'Busque pelo modelo'}</div>
              {!canPlate && plateInfo?.msg && <p className="text-sm text-ofc-warning">{plateInfo.msg}</p>}
              <div className="grid grid-cols-1 sm:grid-cols-[10rem_1fr_9rem] gap-3">
                <div>
                  <label className="label" htmlFor="ct-make">Marca</label>
                  <select id="ct-make" className="input" value={make} onChange={e => { setMake(e.target.value); setResults(null); }}>
                    <option value="">Todas as marcas</option>
                    {makes.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
                <div className="relative">
                  <label className="label" htmlFor="ct-model">Modelo do carro</label>
                  <input id="ct-model" className="input" autoComplete="off" placeholder="Ex.: Onix, Gol, HB20"
                    value={model} onChange={e => { setModel(e.target.value); setShowHints(true); }} onFocus={() => setShowHints(true)} />
                  {hints.length > 0 && (
                    <div className="absolute z-10 left-0 right-0 mt-1 bg-ofc-surface border border-ofc-line rounded-ofc shadow-ofc-pop divide-y divide-ofc-line overflow-hidden">
                      {hints.map(h => (
                        <button key={h} type="button" className="w-full text-left px-3 py-3 text-sm hover:bg-ofc-muted/60"
                          onClick={() => { setModel(h); run(h, year); }}>{h}</button>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <label className="label" htmlFor="ct-year">Ano</label>
                  <select id="ct-year" className="input" value={year} onChange={e => setYear(e.target.value)}>
                    <option value="">Qualquer ano</option>
                    {years.map(y => <option key={y} value={y}>{y}</option>)}
                  </select>
                </div>
              </div>
              <button className="btn-ghost border border-ofc-line w-full sm:w-auto min-h-[44px]" disabled={searching || (!model.trim() && !make)}>
                {searching ? 'Buscando…' : make && !model.trim() ? `Ver modelos ${make}` : 'Buscar pelo modelo'}
              </button>
            </form>

            {results && results.length === 0 && (
              <div className="card">
                <div className="font-semibold">Ainda não temos a ficha de “{searched}”{year && !plateInfo?.name ? ` ${year}` : ''}.</div>
                <p className="text-sm text-ofc-text-3 mt-1">
                  Sua busca ficou registrada e esse modelo entrou na nossa fila de cadastro. Enquanto isso, confira o manual do proprietário.
                </p>
              </div>
            )}

            {results && results.length > 1 && (
              <div className="space-y-2">
                <div className="text-sm font-semibold text-ofc-text-2">Qual é a versão?</div>
                {results.map(v => (
                  <button key={v.id} onClick={() => open(v)}
                    className="card w-full text-left min-h-[56px] hover:border-ofc-primary/40 transition flex items-center justify-between gap-3">
                    <span className="min-w-0">
                      <strong className="block">{vehicleName(v)}</strong>
                      <span className="block text-sm text-ofc-text-3">{vehicleDetail(v) || 'Todas as versões'}</span>
                    </span>
                    <span className="text-ofc-info font-semibold text-sm shrink-0">Abrir</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </WorkshopLayout>
  );
}

type FilterTab = 'f_oleo' | 'f_ar' | 'f_cabine' | 'f_combustivel';
type TabKey = 'motor' | 'cambio' | FilterTab | 'outros';
/** Ordem das abas de filtro e o tipo que cada uma mostra */
const FILTER_TABS: { key: FilterTab; kind: FilterRef['kind']; label: string }[] = [
  { key: 'f_oleo',        kind: 'oleo',        label: 'Filtro óleo' },
  { key: 'f_ar',          kind: 'ar',          label: 'Filtro de ar' },
  { key: 'f_cabine',      kind: 'cabine',      label: 'Filtro cabine' },
  { key: 'f_combustivel', kind: 'combustivel', label: 'Filtro combustível' },
];
const TAB_ORDER: TabKey[] = ['motor', 'cambio', 'f_oleo', 'f_ar', 'f_cabine', 'f_combustivel', 'outros'];

function Sheet({ wid, vehicleId, onBack }: { wid: string; vehicleId: string; onBack: () => void }) {
  const [vehicle, setVehicle] = useState<TechVehicle | null>(null);
  const [fluids, setFluids] = useState<FluidSpec[]>([]);
  const [filters, setFilters] = useState<FilterRef[]>([]);
  const [parts, setParts] = useState<StockPart[]>([]);
  const [margins, setMargins] = useState<Margins>({ base: DEFAULT_MARGIN, byCategory: {} });
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<TabKey>('motor');
  const [quick, setQuick] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);

  const reloadParts = () => loadAllParts<StockPart>(wid, PART_COLS).then(setParts);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([loadSheet(vehicleId), loadAllParts<StockPart>(wid, PART_COLS), loadMargins(wid)]).then(([s, p, m]) => {
      if (!alive) return;
      setVehicle(s.vehicle); setFluids(s.fluids); setFilters(s.filters); setParts(p); setMargins(m);
      const has = (k: TabKey) => {
        const ft = FILTER_TABS.find(t => t.key === k);
        if (ft) return s.filters.some(f => f.kind === ft.kind);
        return k === 'outros' ? s.fluids.some(f => f.system !== 'motor' && f.system !== 'cambio')
          : s.fluids.some(f => f.system === k);
      };
      setTab(TAB_ORDER.find(has) ?? 'motor');
      setLoading(false);
    });
    return () => { alive = false; };
  }, [vehicleId, wid]);

  const draftCount = [...fluids, ...filters].filter(x => x.status !== 'verificado').length;
  async function approve() {
    setApproving(true);
    const { error } = await supabase.rpc('tech_verify_vehicle', { p_workshop: wid, p_vehicle: vehicleId });
    setApproving(false);
    if (error) { toast.error('Não foi possível aprovar: ' + error.message); return; }
    setFluids(xs => xs.map(x => ({ ...x, status: 'verificado' })));
    setFilters(xs => xs.map(x => ({ ...x, status: 'verificado' })));
    toast.success('Ficha aprovada. Obrigado por conferir!');
  }

  if (loading) return <div className="card h-40 animate-pulse" />;
  if (!vehicle) {
    return (
      <div className="card">
        <div className="font-semibold">Ficha não encontrada.</div>
        <button onClick={onBack} className="btn-ghost mt-3 border border-ofc-line min-h-[44px]">Fazer outra consulta</button>
      </div>
    );
  }

  const motor = fluids.find(f => f.system === 'motor');
  const fluidTab = (k: 'motor' | 'cambio' | 'outros') =>
    fluids.filter(f => k === 'outros' ? f.system !== 'motor' && f.system !== 'cambio' : f.system === k);
  const tabs = ([
    ['motor', 'Óleo do motor', fluidTab('motor').length], ['cambio', 'Câmbio', fluidTab('cambio').length],
    ...FILTER_TABS.map(t => [t.key, t.label, filters.filter(f => f.kind === t.kind).length] as [TabKey, string, number]),
    ['outros', 'Outros fluidos', fluidTab('outros').length],
  ] as [TabKey, string, number][]).filter(t => t[2] > 0);
  const filterTab = FILTER_TABS.find(t => t.key === tab) ?? null;

  return (
    <div className="space-y-4">
      <button onClick={onBack} className="text-sm font-semibold text-ofc-info min-h-[44px]">← Outra consulta</button>

      <div className="card">
        <div className="text-xs font-bold uppercase tracking-widest text-ofc-text-3">{vehicleDetail(vehicle) || 'Todas as versões'}</div>
        <h2 className="text-xl font-bold mt-0.5">{vehicleName(vehicle)}</h2>
        {motor && (
          <p className="text-lg mt-3 leading-snug">
            Óleo do motor: <strong className="text-ofc-info">{[motor.viscosity, motor.spec].filter(Boolean).join(' · ')}</strong>
            {motor.capacity_liters != null && <> — <strong className="text-ofc-info">{fmtLiters(motor.capacity_liters)}</strong></>}
          </p>
        )}
        {vehicle.notes && <p className="text-sm text-ofc-text-2 mt-2">{vehicle.notes}</p>}
        <p className="text-xs text-ofc-text-3 mt-3">Confira sempre o manual do proprietário: a recomendação da montadora vem primeiro.</p>
        {draftCount > 0 ? (
          <div className="mt-3 rounded-ofc bg-ofc-warning-soft border border-ofc-warning/30 px-3 py-2 space-y-2">
            <p className="text-sm text-ofc-warning"><strong>Ficha em rascunho</strong> ({draftCount} {draftCount === 1 ? 'linha' : 'linhas'} ainda sem conferência). Confira óleo, litros e filtros com o manual do carro e aprove.</p>
            <button onClick={approve} disabled={approving} className="btn-primary text-sm min-h-[44px] !bg-ofc-success">{approving ? 'Aprovando…' : 'Conferi, aprovar ficha'}</button>
          </div>
        ) : (fluids.length + filters.length) > 0 && <p className="mt-3 text-xs font-semibold text-ofc-success">Ficha verificada</p>}
      </div>

      {tabs.length === 0 ? (
        <div className="card text-sm text-ofc-text-3">Esta ficha ainda está sendo conferida.</div>
      ) : (
        <>
          <div role="tablist" className="flex gap-5 border-b border-ofc-line overflow-x-auto">
            {tabs.map(([k, l]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={`text-sm font-bold uppercase tracking-wide whitespace-nowrap min-h-[44px] border-b-2 -mb-px transition ${tab === k ? 'border-ofc-primary/40 text-ofc-info' : 'border-transparent text-ofc-text-2 hover:text-ofc-text'}`}>
                {l}
              </button>
            ))}
          </div>

          {!filterTab && fluidTab(tab === 'cambio' || tab === 'outros' ? tab : 'motor').map(s => (
            <div key={s.id} className="card space-y-3">
              <div>
                <div className="text-xs font-bold uppercase tracking-widest text-ofc-text-3">{systemLabel(s.system)}</div>
                <div className="text-lg font-bold">{[s.viscosity, s.spec].filter(Boolean).join(' · ') || '—'}</div>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                {s.capacity_liters != null && <Fact label="Capacidade" value={fmtLiters(s.capacity_liters)} />}
                {fmtInterval(s) && <Fact label="Troca a cada" value={fmtInterval(s)} />}
              </dl>
              {s.notes && <p className="text-sm text-ofc-text-2">{s.notes}</p>}
              <Source url={s.source_url} />
              <Stock matches={partsForFluid(parts, s)} margins={margins}
                onRegister={() => setQuick(`Óleo ${[s.viscosity, s.spec].filter(Boolean).join(' ')}`.trim())} />
            </div>
          ))}

          {filterTab && [filterTab].map(ft => {
            const k = { value: ft.kind };
            const rows = filters.filter(f => f.kind === ft.kind);
            const matches = [...new Map(rows.flatMap(f => partsForFilter(parts, f)).map(p => [p.id, p])).values()];
            return (
              <div key={k.value} className="card space-y-3">
                <div className="text-lg font-bold">{filterLabel(k.value)}</div>
                <ul className="divide-y divide-ofc-line">
                  {rows.map(f => (
                    <li key={f.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                      <span className="text-ofc-text-2">{f.brand}{f.notes ? ` · ${f.notes}` : ''}</span>
                      <strong className="font-mono">{f.code}</strong>
                    </li>
                  ))}
                </ul>
                <Source url={rows.find(f => f.source_url)?.source_url ?? null} />
                <Stock matches={matches} margins={margins}
                  onRegister={() => setQuick(`${filterLabel(k.value)} ${rows[0].brand} ${rows[0].code}`)} />
              </div>
            );
          })}
        </>
      )}

      <Feedback wid={wid} vehicleId={vehicle.id} />

      {quick !== null && (
        <QuickPartModal wid={wid} osLabel="" registerOnly initialName={quick} quantity={1} defaultMargin={margins.base}
          onClose={() => setQuick(null)}
          onSaved={() => { setQuick(null); reloadParts(); }} />
      )}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-ofc-text-3">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}

function Source({ url }: { url: string | null }) {
  if (!url) return null;
  let host = url;
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* texto livre */ }
  return /^https?:\/\//.test(url)
    ? <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs text-ofc-info underline">Fonte: {host}</a>
    : <span className="text-xs text-ofc-text-3">Fonte: {url}</span>;
}

/** O que a oficina tem no estoque que serve aqui, com o preço de venda */
function Stock({ matches, margins, onRegister }: { matches: StockPart[]; margins: Margins; onRegister: () => void }) {
  return (
    <div className="rounded-ofc bg-ofc-muted/60 border border-ofc-line p-3">
      <div className="text-xs font-bold uppercase tracking-widest text-ofc-text-3 mb-1.5">No seu estoque</div>
      {matches.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-ofc-text-2">Nenhuma peça cadastrada que sirva aqui.</span>
          <button onClick={onRegister} className="btn-ghost border border-ofc-line text-sm min-h-[44px]">Cadastrar peça</button>
        </div>
      ) : (
        <ul className="divide-y divide-ofc-line">
          {matches.slice(0, 6).map(p => (
            <li key={p.id} className="py-2 flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="block truncate font-medium">{p.name}</span>
                <span className={`block text-xs ${Number(p.stock_qty) > 0 ? 'text-ofc-success' : 'text-ofc-danger'}`}>
                  {Number(p.stock_qty) > 0 ? `${fmtQty(p.stock_qty)} ${p.unit} em estoque` : 'Sem estoque'}
                </span>
              </span>
              <strong className="shrink-0">{brl(salePriceOf(p, margins))}</strong>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Feedback({ wid, vehicleId }: { wid: string; vehicleId: string }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const [sending, setSending] = useState(false);

  async function send() {
    if (!msg.trim()) return;
    setSending(true);
    const { error } = await supabase.from('tech_feedback')
      .insert({ workshop_id: wid, vehicle_id: vehicleId, message: msg.trim(), created_by: user?.id ?? null });
    setSending(false);
    if (error) { toast.error('Não foi possível enviar: ' + error.message); return; }
    toast.success('Recebemos seu aviso. Vamos conferir.');
    setMsg(''); setOpen(false);
  }

  if (!open) {
    return <button onClick={() => setOpen(true)} className="text-sm text-ofc-text-3 underline min-h-[44px]">Achou alguma informação errada?</button>;
  }
  return (
    <div className="card space-y-2">
      <label className="label" htmlFor="ct-fb">O que está errado nesta ficha?</label>
      <textarea id="ct-fb" className="input" rows={3} value={msg} onChange={e => setMsg(e.target.value)}
        placeholder="Ex.: o manual desse carro pede 0W20" />
      <div className="flex gap-2">
        <button onClick={send} disabled={sending || !msg.trim()} className="btn-primary min-h-[44px]">{sending ? 'Enviando…' : 'Enviar aviso'}</button>
        <button onClick={() => setOpen(false)} className="btn-ghost min-h-[44px]">Cancelar</button>
      </div>
    </div>
  );
}
