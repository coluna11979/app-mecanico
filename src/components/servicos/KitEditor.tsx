import { X as LcX } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/ui/Toast';
import { fmtBRL, parseMoney } from '@/components/os/osHelpers';
import { codeHit, matchesAll, searchHay, searchWords } from '@/lib/partSearch';
import { VEHICLE_CATALOG, VEHICLE_MAKES } from '@/lib/vehicleCatalog';
import { DEFAULT_MARGIN, loadMargins, subOf, type Margins } from '@/lib/parts';
import QuickPartModal, { type QuickPartResult } from '@/components/parts/QuickPartModal';
import { lookupPlate } from '@/lib/techCatalog';
import { useFeature } from '@/lib/modules';
import { ENGINE_OPTIONS, carFromPlate, catalogMake, catalogModel, engineHint } from '@/lib/plateToCar';

/** Peça do cadastro, para escolher no kit */
export type KitCatPart = {
  id: string; name: string; code: string | null; cost: number | null; stock_qty: number | null;
  category: string | null; subcategory?: string | null;
};
/** Tipo da peça (categoria + subcategoria), para sugerir as do mesmo tipo */
export type PartKind = { category: string; sub: string | null };

const n0 = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const kindOfPart = (p: KitCatPart): PartKind | null =>
  p.category ? { category: p.category, sub: subOf(p.category, { category: p.category, name: p.name, subcategory: p.subcategory }) } : null;

/** Tipo de uma peça do kit: pela peça vinculada ou, se for só texto, pela peça do cadastro mais parecida */
export function kindOf(parts: KitCatPart[], description: string, partId: string | null): PartKind | null {
  const linked = partId ? parts.find(p => p.id === partId) : undefined;
  if (linked) return kindOfPart(linked);
  const ws = searchWords(description);
  for (const words of [ws, ws.slice(0, 2), ws.slice(0, 1)]) {
    if (!words.length) continue;
    const hit = parts.find(p => p.category && matchesAll(searchHay(p.name, p.code), words));
    if (hit) return kindOfPart(hit);
  }
  return null;
}

const sameKind = (p: KitCatPart, k: PartKind | null) => {
  if (!k || p.category !== k.category) return false;
  if (!k.sub || k.sub === 'outros') return true;
  return kindOfPart(p)?.sub === k.sub;
};

/**
 * Busca de peça do cadastro (nome ou código). Com `like`, já abre mostrando as peças do mesmo tipo
 * (trocar um óleo → todos os óleos). Escolher vincula a peça (custo e estoque);
 * Enter sem escolher usa o texto digitado (peça sem cadastro), quando `onText` existe.
 */
export function PartSearch({ parts, model, like, placeholder, autoFocus, onPick, onNew, onCancel }: {
  parts: KitCatPart[]; model?: string | null; like?: PartKind | null; placeholder?: string; autoFocus?: boolean;
  onPick: (p: KitCatPart) => void;
  /** Peça que ainda não está no cadastro: abre o cadastro com o nome digitado */
  onNew?: (name: string) => void;
  onCancel?: () => void;
}) {
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const [focus, setFocus] = useState(!!autoFocus);
  const box = useRef<HTMLDivElement>(null);
  const ws = searchWords(q);
  const m = n0(model ?? '').trim();
  const rank = (list: KitCatPart[], extra: (p: KitCatPart) => number) =>
    list.map((p, i) => ({ p, i, k: extra(p) + (m && n0(p.name).includes(m) ? 2 : 0) + (Number(p.stock_qty) > 0 ? 1 : 0) }))
      .sort((a, b) => b.k - a.k || a.p.name.localeCompare(b.p.name, 'pt-BR') || a.i - b.i).map(x => x.p);

  // Sem nada digitado: as do mesmo tipo
  const seed = useMemo(() => (like ? rank(parts.filter(p => sameKind(p, like)), () => 0) : []), [parts, like, m]); // eslint-disable-line react-hooks/exhaustive-deps
  const results = useMemo(() => {
    if (!ws.length) return seed.slice(0, 60);
    const hits = parts.filter(p => matchesAll(searchHay(p.name, p.code), ws));
    return rank(hits, p => (codeHit(p.code, ws) ? 6 : 0) + (sameKind(p, like ?? null) ? 3 : 0)).slice(0, 30);
  }, [q, parts, seed, like, m]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setHi(0), [q]);

  const pick = (p: KitCatPart) => { onPick(p); setQ(''); };
  const show = focus && (q.trim().length > 0 || seed.length > 0);
  return (
    <div ref={box} className="relative flex-1 min-w-0">
      <input className="input !py-1.5 text-sm w-full" value={q} autoFocus={autoFocus}
        placeholder={placeholder ?? 'Buscar peça no cadastro (nome ou código)'}
        onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        onChange={e => setQ(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, results.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)); }
          else if (e.key === 'Enter') { e.preventDefault(); if (results[hi]) pick(results[hi]); }
          else if (e.key === 'Escape') onCancel?.();
        }} />
      {show && (
        <ul className="absolute z-20 left-0 right-0 mt-1 max-h-80 overflow-y-auto rounded-ofc border border-ofc-line bg-ofc-surface shadow-ofc-pop">
          {!ws.length && <li className="px-3 pt-2 pb-1 text-xs font-semibold text-ofc-text-3">Do mesmo tipo ({seed.length}) · digite para buscar outras</li>}
          {results.map((p, i) => (
            <li key={p.id}>
              <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => pick(p)}
                className={`w-full px-3 py-2 text-left text-sm flex items-center justify-between gap-3 ${i === hi ? 'bg-ofc-primary-soft' : 'hover:bg-ofc-muted/60'}`}>
                <span className="min-w-0">
                  <span className="block font-medium text-ofc-text truncate">{p.name}</span>
                  <span className="block text-xs text-ofc-text-3">{[p.code ? `cód. ${p.code}` : null, `${Number(p.stock_qty ?? 0)} em estoque`].filter(Boolean).join(' · ')}</span>
                </span>
                {p.cost != null && <span className="shrink-0 text-xs text-ofc-text-3">custo {fmtBRL(Number(p.cost))}</span>}
              </button>
            </li>
          ))}
          {ws.length > 0 && !results.length && <li className="px-3 py-2 text-sm text-ofc-text-3">Nenhuma peça no cadastro com “{q.trim()}”.</li>}
          {onNew && ws.length > 0 && (
            <li className="border-t border-ofc-line">
              <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => { onNew(q.trim()); setQ(''); }}
                className="w-full px-3 py-2.5 text-left text-sm text-ofc-info font-semibold hover:bg-ofc-primary-soft">
                + Cadastrar “{q.trim()}” como peça nova
                <span className="block text-xs font-normal text-ofc-text-3">Não achou? Cadastra com custo e categoria e já entra no kit</span>
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** Custo das peças do kit e margem sobre o valor do serviço */
export function KitMoney({ items, parts, servicePrice }: {
  items: { part_id: string | null; quantity: number }[]; parts: KitCatPart[]; servicePrice: number | null;
}) {
  let cost = 0; let missing = 0;
  for (const it of items) {
    const p = it.part_id ? parts.find(x => x.id === it.part_id) : undefined;
    if (p?.cost != null) cost += Number(p.cost) * Number(it.quantity); else missing++;
  }
  const price = Number(servicePrice ?? 0);
  const margin = price - cost;
  const pct = price > 0 ? (margin / price) * 100 : null;
  return (
    <span className="text-xs text-ofc-text-3 tabular-nums">
      custo <strong className="text-ofc-text">{fmtBRL(cost)}</strong>
      {price > 0 ? <>
        {' · '}serviço {fmtBRL(price)}{' · '}margem{' '}
        <strong className={margin < 0 ? 'text-red-600' : 'text-ofc-success'}>{fmtBRL(margin)}{pct != null ? ` (${pct.toFixed(0)}%)` : ''}</strong>
      </> : <> · <span className="text-ofc-text-3">serviço sem preço na tabela</span></>}
      {missing > 0 && <span className="text-ofc-warning"> · {missing} peça{missing === 1 ? '' : 's'} sem custo</span>}
    </span>
  );
}

type Draft = { part_id: string | null; description: string; quantity: string };
const plateNorm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const PLATE_FULL = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/;

/** Criar um kit novo: serviço + carro (pela placa ou digitado) + peças */
export function NewKitModal({ wid, parts, onClose, onSaved }: {
  wid: string; parts: KitCatPart[]; onClose: () => void; onSaved: () => void;
}) {
  const [services, setServices] = useState<{ id: string; name: string; category: string | null; price: number | null }[]>([]);
  const [svcCat, setSvcCat] = useState('');
  const [svc, setSvc] = useState('');
  /** Modelo fora da lista do catálogo: digitado */
  const [otherModel, setOtherModel] = useState(false);
  const [anyCar, setAnyCar] = useState(false);
  const [plate, setPlate] = useState('');
  const [plateMsg, setPlateMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const looked = useRef('');
  const canPlate = useFeature()('consulta.placa');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  /** Motor ("1.0"); vazio = qualquer motor */
  const [engine, setEngine] = useState('');
  const modelList = make ? VEHICLE_CATALOG[make] ?? [] : [];
  const [yFrom, setYFrom] = useState('');
  const [yTo, setYTo] = useState('');
  const [list, setList] = useState<Draft[]>([]);
  const [saving, setSaving] = useState(false);
  /** Peças cadastradas agora (entram na busca e no custo) */
  const [extra, setExtra] = useState<KitCatPart[]>([]);
  const [newName, setNewName] = useState<string | null>(null);
  const [margins, setMargins] = useState<Margins | null>(null);
  useEffect(() => { loadMargins(wid).then(setMargins).catch(() => setMargins(null)); }, [wid]);
  const allParts = useMemo(() => [...parts, ...extra], [parts, extra]);

  useEffect(() => {
    supabase.from('workshop_services').select('id, name, category, price').eq('workshop_id', wid).eq('active', true).order('name')
      .then(({ data }) => setServices((data ?? []) as { id: string; name: string; category: string | null; price: number | null }[]));
  }, [wid]);

  // Placa completa → carro: carros da loja e placas já consultadas (grátis); a consulta paga só se a pessoa pedir
  const [askPaid, setAskPaid] = useState(false);
  function applyCar(p: string, mk: string, md: string, yr: number | null, en: string) {
    if (looked.current !== p) return;
    setMake(mk); setModel(md); setEngine(ENGINE_OPTIONS.includes(en) ? en : '');
    setOtherModel(!!md && !(VEHICLE_CATALOG[mk] ?? []).some(x => x.toLowerCase() === md.toLowerCase()));
    setPlateMsg({ ok: true, text: `${[mk, md, en].filter(Boolean).join(' ')}${yr ? ` ${yr}` : ''} — anos só se a peça mudar por ano.` });
  }
  async function query(p: string, paid: boolean) {
    setPlateMsg({ ok: true, text: paid ? 'Consultando a placa…' : 'Buscando o carro da placa…' });
    const res = await lookupPlate(wid, p, { freeOnly: !paid });
    if (looked.current !== p) return;
    if (res.status === 'paid_needed') { setPlateMsg(null); setAskPaid(true); return; }
    if (res.status !== 'found') {
      const why: Record<string, string> = {
        limit: 'Limite diário de consultas atingido. Escolha o carro abaixo.',
        not_configured: 'Consulta de placa não ativada. Escolha o carro abaixo.',
      };
      setPlateMsg({ ok: false, text: why[res.status] ?? 'Não achei essa placa. Escolha o carro abaixo.' });
      return;
    }
    const c = carFromPlate(res.car);
    applyCar(p, c.make, c.model, c.year ? Number(c.year) : null, c.engine);
  }
  useEffect(() => {
    const p = plateNorm(plate);
    setAskPaid(false);
    if (!PLATE_FULL.test(p)) { looked.current = ''; setPlateMsg(null); return; }
    if (looked.current === p) return;
    looked.current = p;
    (async () => {
      const { data: v } = await supabase.from('vehicles').select('make, model, year, notes').eq('plate', p).limit(1).maybeSingle();
      if (v && (v as { model: string | null }).model) {
        const r = v as { make: string | null; model: string | null; year: number | null; notes: string | null };
        const mk = catalogMake(r.make) || (r.make ?? '');
        applyCar(p, mk, mk ? catalogModel(mk, r.model).model : (r.model ?? ''), r.year, engineHint(r.notes, r.model));
        return;
      }
      // Sem a consulta de placa no plano: só os carros já cadastrados na loja
      if (!canPlate) { setPlateMsg({ ok: false, text: 'Placa não cadastrada na loja. Escolha o carro abaixo.' }); return; }
      await query(p, false);
    })();
  }, [plate, wid]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = (d: Draft) => setList(l => l.some(x => x.part_id && x.part_id === d.part_id) ? l : [...l, d]);
  const year = (s: string) => { const n = parseInt(s, 10); return n >= 1950 && n <= 2100 ? n : null; };
  const svcPrice = services.find(s => s.id === svc)?.price ?? null;

  async function save() {
    if (!svc) return toast.error('Escolha o serviço do kit');
    if (!anyCar && !model.trim()) return toast.error('Informe o carro (placa ou modelo), ou marque "Serve em qualquer carro"');
    if (!list.length) return toast.error('Inclua pelo menos uma peça');
    const bad = list.find(l => !(parseMoney(l.quantity) > 0));
    if (bad) return toast.error(`Quantidade inválida em ${bad.description}`);
    setSaving(true);
    const { error } = await supabase.from('workshop_service_parts').insert(list.map((l, i) => ({
      workshop_id: wid, service_id: svc, description: l.description.trim(), quantity: parseMoney(l.quantity), part_id: l.part_id, position: i,
      vehicle_make: anyCar ? null : (make.trim() || null), vehicle_model: anyCar ? null : model.trim(), vehicle_engine: anyCar ? null : (engine || null),
      year_from: anyCar ? null : year(yFrom), year_to: anyCar ? null : year(yTo), tech_vehicle_id: null,
    })));
    setSaving(false);
    if (error) return toast.error('Não foi possível criar o kit: ' + error.message);
    toast.success('Kit criado');
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-50 bg-ofc-navy/50 flex items-end md:items-center justify-center md:p-6" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Novo kit"
        className="bg-ofc-surface w-full md:max-w-xl max-h-[94vh] rounded-t-2xl md:rounded-ofc-card shadow-ofc-pop flex flex-col">
        <div className="px-5 py-4 border-b border-ofc-line flex items-center justify-between">
          <div>
            <h3 className="font-bold text-lg text-ofc-text">Novo kit</h3>
            <p className="text-xs text-ofc-text-3">As peças que o serviço leva neste carro. Na OS, entram com um toque.</p>
          </div>
          <button type="button" onClick={onClose} className="h-11 w-11 rounded-ofc grid place-items-center text-ofc-text-3 hover:bg-ofc-muted" aria-label="Fechar"><LcX className="w-4 h-4" aria-hidden /></button>
        </div>

        <div className="px-5 py-4 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="kit-cat">Categoria</label>
              <select id="kit-cat" className="input" value={svcCat} onChange={e => { setSvcCat(e.target.value); setSvc(''); }}>
                <option value="">Escolha a categoria…</option>
                {[...new Set(services.map(s => s.category ?? 'Outro'))].sort((a, b) => a.localeCompare(b, 'pt-BR')).map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="kit-svc">Serviço</label>
              <select id="kit-svc" className="input disabled:bg-ofc-muted/60 disabled:text-ofc-text-3" value={svc} disabled={!svcCat} onChange={e => setSvc(e.target.value)}>
                <option value="">{svcCat ? 'Escolha o serviço…' : 'Escolha a categoria antes'}</option>
                {services.filter(s => (s.category ?? 'Outro') === svcCat).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <span className="label !mb-0">Carro</span>
              <label className="text-xs text-ofc-text-2 flex items-center gap-1.5">
                <input type="checkbox" checked={anyCar} onChange={e => setAnyCar(e.target.checked)} /> Serve em qualquer carro
              </label>
            </div>
            {!anyCar && (
              <div className="space-y-2 mt-1.5">
                <input className="input uppercase tracking-wider placeholder:normal-case placeholder:tracking-normal" placeholder="Placa (opcional) — preenche marca e modelo" value={plate}
                  maxLength={8} onChange={e => setPlate(e.target.value)} aria-label="Placa" />
                {plateMsg && <p className={`text-xs ${plateMsg.ok ? 'text-ofc-text-2' : 'text-ofc-warning'}`}>{plateMsg.text}</p>}
                {askPaid && (
                  <div className="rounded-ofc border border-ofc-warning/30 bg-ofc-warning-soft px-3 py-2.5">
                    <p className="text-sm text-ofc-text">Esta placa não está no sistema. Consultar na Simples? <span className="text-ofc-text-3">(consulta paga)</span></p>
                    <div className="flex flex-wrap gap-2 mt-2">
                      <button type="button" className="btn-primary !py-1.5 text-sm" onClick={() => { setAskPaid(false); query(plateNorm(plate), true); }}>Consultar</button>
                      <button type="button" className="btn-secondary !py-1.5 text-sm" onClick={() => { setAskPaid(false); setPlateMsg({ ok: true, text: 'Escolha a marca e o modelo abaixo.' }); }}>Digitar o carro</button>
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <select className="input" value={make} aria-label="Marca"
                    onChange={e => { setMake(e.target.value); setModel(''); setOtherModel(false); }}>
                    <option value="">Marca…</option>
                    {VEHICLE_MAKES.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                  {otherModel ? (
                    <div className="flex gap-1">
                      <input className="input flex-1 min-w-0" placeholder="Modelo" value={model} onChange={e => setModel(e.target.value)} aria-label="Modelo" autoFocus />
                      <button type="button" className="px-2 text-xs text-ofc-text-3 hover:underline" onClick={() => { setOtherModel(false); setModel(''); }}>lista</button>
                    </div>
                  ) : (
                    <select className="input disabled:bg-ofc-muted/60 disabled:text-ofc-text-3" value={model} disabled={!make} aria-label="Modelo"
                      onChange={e => { if (e.target.value === '__outro') { setOtherModel(true); setModel(''); } else setModel(e.target.value); }}>
                      <option value="">{make ? 'Modelo…' : 'Escolha a marca antes'}</option>
                      {modelList.map(m => <option key={m} value={m}>{m}</option>)}
                      {make && <option value="__outro">Outro (digitar)…</option>}
                    </select>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <select className="input" value={engine} onChange={e => setEngine(e.target.value)} aria-label="Motor">
                    <option value="">Motor: todos</option>
                    {ENGINE_OPTIONS.map(o => <option key={o} value={o}>Motor {o}</option>)}
                  </select>
                  <input className="input" placeholder="Ano de" inputMode="numeric" value={yFrom} onChange={e => setYFrom(e.target.value)} aria-label="Ano de (opcional)" />
                  <input className="input" placeholder="Ano até" inputMode="numeric" value={yTo} onChange={e => setYTo(e.target.value)} aria-label="Ano até (opcional)" />
                </div>
                <p className="text-[11px] text-ofc-text-3">Motor e anos são opcionais: use só quando as peças mudam (ex.: correia do 1.0 é diferente da do 1.6).</p>
              </div>
            )}
          </div>

          <div>
            <span className="label">Peças do kit</span>
            {list.length > 0 && (
              <div className="space-y-1.5 mb-2">
                {list.map((l, i) => {
                  const cp = l.part_id ? allParts.find(p => p.id === l.part_id) : undefined;
                  return (
                    <div key={i} className="flex items-center gap-2">
                      <input className="input !py-1.5 text-sm w-16 text-center shrink-0" value={l.quantity} aria-label="Quantidade"
                        onChange={e => setList(xs => xs.map((x, j) => j === i ? { ...x, quantity: e.target.value } : x))} />
                      <span className="flex-1 min-w-0 text-sm">
                        <span className="block truncate text-ofc-text">{l.description}</span>
                        <span className={`block text-[11px] ${l.part_id ? 'text-ofc-text-3' : 'text-ofc-warning'}`}>
                          {l.part_id ? (cp?.cost != null ? `custo ${fmtBRL(Number(cp.cost))}` : 'do cadastro') : 'sem cadastro'}
                        </span>
                      </span>
                      <button type="button" className="h-9 w-9 text-ofc-text-3 hover:text-red-600" aria-label="Tirar a peça"
                        onClick={() => setList(xs => xs.filter((_, j) => j !== i))}><LcX className="w-4 h-4" aria-hidden /></button>
                    </div>
                  );
                })}
              </div>
            )}
            <PartSearch parts={allParts} model={model} placeholder="Buscar peça no cadastro para incluir"
              onPick={p => add({ part_id: p.id, description: p.name, quantity: '1' })}
              onNew={setNewName} />
            {list.length > 0 && (
              <div className="mt-2">
                <KitMoney items={list.map(l => ({ part_id: l.part_id, quantity: parseMoney(l.quantity) || 0 }))} parts={allParts} servicePrice={svcPrice} />
              </div>
            )}
          </div>
        </div>

        {newName !== null && (
          <NewPartModal wid={wid} name={newName} vehicle={anyCar ? null : { make, model }} margins={margins}
            onClose={() => setNewName(null)}
            onSaved={p => { setExtra(x => [...x, p]); add({ part_id: p.id, description: p.name, quantity: '1' }); setNewName(null); }} />
        )}

        <div className="px-5 py-3 border-t border-ofc-line flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn-primary" disabled={saving} onClick={save}>{saving ? 'Salvando…' : 'Criar kit'}</button>
        </div>
      </div>
    </div>
  );
}

/** Cadastro de peça nova a partir do kit (o mesmo cadastro da OS, sem lançar compra) */
export function NewPartModal({ wid, name, vehicle, margins, onClose, onSaved }: {
  wid: string; name: string; vehicle: { make?: string | null; model?: string | null } | null; margins: Margins | null;
  onClose: () => void; onSaved: (p: KitCatPart) => void;
}) {
  return (
    <QuickPartModal wid={wid} osLabel="" registerOnly initialName={name} quantity={1}
      defaultMargin={margins?.base ?? DEFAULT_MARGIN} margins={margins ?? undefined} vehicle={vehicle}
      onClose={onClose}
      onSaved={(r: QuickPartResult) => onSaved({ id: r.part_id, name: r.name, code: null, cost: r.cost, stock_qty: 0, category: r.category })} />
  );
}
