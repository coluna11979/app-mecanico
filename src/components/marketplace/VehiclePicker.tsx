import { useEffect, useRef, useState } from 'react';
import { joinVehicle, recentModels, rememberModel, searchModels, splitVehicle } from '@/lib/carModels';
import { carFromPlate, type PlateCarData } from '@/lib/plateToCar';
import { lookupPlate, PLATE_RE } from '@/lib/techCatalog';
import { supabase } from '@/lib/supabase';
import { IconCheck, IconSearch } from '@/components/mecanico/icons';

const plateNorm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);

/**
 * Veículo da Nova demanda: a placa (opcional) descobre o carro; ou Carro (busca o modelo, sem marca) + Ano.
 * Carro de cliente da oficina é grátis para todas; com a consulta de placa liberada, busca também no serviço
 * de placas, e a consulta paga só acontece quando a pessoa pede.
 * Devolve o mesmo texto de sempre para o mecânico: "Gol prata 2015 · ABC1D23".
 */
export default function VehiclePicker({ value, onChange, icon, workshopId, canLookup }: {
  value: string; onChange: (v: string) => void; icon?: React.ReactNode;
  workshopId?: string | null;
  /** Oficina com a consulta de placa liberada no plano */
  canLookup?: boolean;
}) {
  const [v, setV] = useState(() => splitVehicle(value));
  const [focus, setFocus] = useState(false);
  const yearRef = useRef<HTMLInputElement>(null);
  const [recent, setRecent] = useState<string[]>(recentModels);

  // Sempre parte do último valor (dois campos mudando antes de redesenhar não se atropelam)
  const latest = useRef(v);
  latest.current = v;

  // O texto mudou por fora (rascunho, cliente, editar): relê
  useEffect(() => {
    if (value !== joinVehicle(latest.current)) setV(splitVehicle(value));
  }, [value]);
  const update = (patch: Partial<typeof v>) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setV(next);
    onChange(joinVehicle(next));
  };
  const typed = v.model.trim().length > 0;
  // Campo vazio: os últimos carros usados (como os endereços recentes do Uber); digitando: a busca
  const suggestions = focus ? (typed ? searchModels(v.model, recent) : recent.slice(0, 6)) : [];

  /* ── Placa → carro ── */
  const [plateState, setPlateState] = useState<{ kind: 'busy' | 'found' | 'ask' | 'miss'; text: string } | null>(null);
  const looked = useRef('');
  const plate = plateNorm(v.plate);

  function applyCar(p: string, car: PlateCarData) {
    if (looked.current !== p) return; // a placa mudou enquanto buscava
    const c = carFromPlate(car);
    if (!c.model) { setPlateState({ kind: 'miss', text: 'Não achei o carro dessa placa. Escolha abaixo.' }); return; }
    update({ model: c.model, year: c.year || latest.current.year });
    rememberModel(c.model);
    setPlateState({ kind: 'found', text: [c.make, c.model, c.year].filter(Boolean).join(' ') });
  }
  async function query(p: string, paid: boolean) {
    if (!workshopId) return;
    setPlateState({ kind: 'busy', text: 'Buscando o carro…' });
    const r = await lookupPlate(workshopId, p, { freeOnly: !paid });
    if (looked.current !== p) return;
    if (r.status === 'found') { applyCar(p, r.car); return; }
    if (r.status === 'paid_needed') { setPlateState({ kind: 'ask', text: '' }); return; }
    setPlateState({ kind: 'miss', text: r.status === 'limit' ? 'Limite de consultas de hoje atingido. Escolha o carro abaixo.' : 'Não achei essa placa. Escolha o carro abaixo.' });
  }
  /** Só roda quando a pessoa digita (rascunho e edição não refazem a busca) */
  async function typePlate(raw: string) {
    const p = plateNorm(raw);
    update({ plate: p });
    if (!PLATE_RE.test(p) || !workshopId) { looked.current = ''; setPlateState(null); return; }
    if (looked.current === p) return;
    looked.current = p;
    setPlateState({ kind: 'busy', text: 'Buscando o carro…' });
    const { data } = await supabase.from('vehicles').select('make, model, year')
      .eq('workshop_id', workshopId).eq('plate', p).limit(1).maybeSingle();
    if (looked.current !== p) return;
    const own = data as { make: string | null; model: string | null; year: number | null } | null;
    if (own?.model) { applyCar(p, { ...own, version: null, fuel: null, engine_cc: null }); return; }
    if (canLookup) await query(p, false); else setPlateState(null);
  }

  function pick(model: string) {
    update({ model });
    rememberModel(model);
    setFocus(false);
    yearRef.current?.focus();
  }

  return (
    <div className="space-y-2">
      {/* Placa no formato Mercosul */}
      <div className="flex items-stretch gap-2 flex-wrap">
        <div className="w-[190px] shrink-0 rounded-ofc border-2 border-ofc-navy bg-ofc-surface overflow-hidden focus-within:border-ofc-primary/40 focus-within:ring-2 focus-within:ring-brand-500/25 transition">
          <div className="bg-[#1D3F94] text-white text-[10px] font-bold text-center leading-[16px]" aria-hidden>BRASIL</div>
          <input className="w-full h-11 px-2 bg-transparent text-center font-display text-xl font-bold uppercase text-ofc-text outline-none placeholder:text-ofc-text-3"
            placeholder="ABC1D23" autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-label="Placa (opcional)"
            value={v.plate} onChange={e => typePlate(e.target.value)} />
        </div>
        <div className="flex-1 min-w-[130px] flex items-center text-[13px] leading-snug" aria-live="polite">
          {plateState?.kind === 'ask' ? (
            <button type="button" onClick={() => query(plate, true)}
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-ofc border border-ofc-primary/40 bg-ofc-surface text-ofc-info text-sm font-bold hover:bg-ofc-primary-soft active:scale-[0.98] transition">
              <IconSearch className="w-4 h-4" />Buscar carro
            </button>
          ) : plateState?.kind === 'found' ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-ofc-success animate-rise"><IconCheck className="w-4 h-4 shrink-0" />{plateState.text}</span>
          ) : plateState ? (
            <span className={plateState.kind === 'miss' ? 'text-ofc-warning' : 'text-ofc-text-2 animate-pulse'}>{plateState.text}</span>
          ) : (
            <span className="text-ofc-text-3">{canLookup ? 'Digite a placa e o carro aparece sozinho.' : 'Opcional. Se o carro já é de um cliente seu, ele aparece sozinho.'}</span>
          )}
        </div>
      </div>
      <div className="grid grid-cols-[1fr_96px] gap-2">
        <div className="relative">
          {icon}
          <input id="job-vehicle" className={`input ${icon ? '!pl-11' : ''}`} placeholder="Carro (ex.: Gol)" autoComplete="off"
            value={v.model} onChange={e => update({ model: e.target.value })}
            onFocus={() => { setRecent(recentModels()); setFocus(true); }} onBlur={() => { setTimeout(() => setFocus(false), 150); if (v.model.trim()) rememberModel(v.model); }} />
          {/* Abre para baixo, por cima do resto do formulário */}
          {suggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-ofc border border-ofc-line bg-ofc-surface shadow-ofc-pop overflow-hidden">
              {!typed && <div className="px-4 pt-2.5 pb-1 text-[11px] font-bold uppercase tracking-widest text-ofc-text-3">Recentes</div>}
              {suggestions.map(m => (
                // onMouseDown: escolhe antes do blur do campo esconder a lista
                <button key={m} type="button" onMouseDown={e => { e.preventDefault(); pick(m); }}
                  className="w-full min-h-[48px] px-4 flex items-center gap-3 text-left border-t first:border-t-0 border-ofc-line hover:bg-ofc-muted/60 active:bg-ofc-primary-soft">
                  <span className="h-8 w-8 shrink-0 rounded-full bg-ofc-muted text-ofc-text-3 grid place-items-center" aria-hidden>
                    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 17h14M6 17l1.5-6h9L18 17M7 17v2M17 17v2"/></svg>
                  </span>
                  <span className="text-sm font-semibold text-ofc-text truncate">{m}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <input ref={yearRef} className="input text-center" placeholder="Ano" inputMode="numeric" maxLength={4} autoComplete="off"
          aria-label="Ano do carro" value={v.year} onChange={e => update({ year: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
      </div>
    </div>
  );
}
