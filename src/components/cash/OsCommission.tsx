import { Check, X } from 'lucide-react';
import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { toast } from '@/components/ui/Toast';
import { supabase } from '@/lib/supabase';
import { brl, moneyStr, parseMoney } from '@/lib/cash';
import { RULE } from '@/lib/commission';
import { isExcluded, itemExtra, loadItemRules, serviceCommission, type ItemRule } from '@/lib/commissionRules';
import { PLATFORM } from '@/components/cash/ResponsiblePicker';
import { useReceiveAssignments, type ReceiveOs } from '@/components/cash/ReceiveAssignments';
import type { WorkshopMechanic } from '@/types/database';

/**
 * "Comissões a pagar nesta OS" — no Caixa, antes de fechar.
 * Mostra quanto cada um ganha pela regra (10% mão de obra · 4% serviço + peças), calculado
 * com os responsáveis escolhidos na tela. "Alterar" troca por valores digitados: eles SUBSTITUEM
 * a regra só nesta OS (set_os_commissions). A % do gerente sobre o faturamento fica por fora.
 */

type Assign = ReturnType<typeof useReceiveAssignments>;
type Team = (Pick<WorkshopMechanic, 'id' | 'name'> & { no_commission?: boolean | null; commission_revenue_only?: boolean | null; commission_revenue_percent?: number | null })[];
/** Como a comissão da pessoa é calculada: pela regra (item a item, recalcula sozinha), % sobre os itens dela ou valor fechado */
type Mode = 'regra' | 'p10' | 'p4' | 'fixo';
const MODES: { key: Mode; label: string; pct: number | null }[] = [
  { key: 'regra', label: 'Regra', pct: null },
  { key: 'p10', label: `${RULE.labor}%`, pct: RULE.labor },
  { key: 'p4', label: `${RULE.service}%`, pct: RULE.service },
  { key: 'fixo', label: 'Valor fechado', pct: null },
];
type Row = { key: number; mechanic_id: string; mode: Mode; amount: string };

let seq = 0;
const r2 = (n: number) => Math.round(n * 100) / 100;
const amt = (i: { quantity: number; unit_price: number }) => r2(Number(i.quantity) * Number(i.unit_price));
/** Valor salvo bate com uma % padrão do total? Senão é valor fechado */
const modeOf = (value: number, total: number): Mode =>
  total > 0 && Math.abs(value - r2(total * RULE.labor / 100)) < 0.01 ? 'p10'
    : total > 0 && Math.abs(value - r2(total * RULE.service / 100)) < 0.01 ? 'p4' : 'fixo';

export function useOsCommission(osId: string, a: Assign, team: Team = []) {
  /** Salário fixo não entra na comissão */
  const fixed = useMemo(() => new Set(team.filter(t => t.no_commission || t.commission_revenue_only).map(t => t.id)), [team]);
  /** Salário fixo (sem 4%/10%): ainda ganha as regras por item cadastradas para ele */
  const salaryOnly = useMemo(() => new Set(team.filter(t => t.no_commission).map(t => t.id)), [team]);
  const [loaded, setLoaded]   = useState(false);
  const [wasManual, setWasManual] = useState(false);
  const [brought, setBrought] = useState(false);
  /** Total da OS — base das opções de % */
  const [osTotal, setOsTotal] = useState(0);
  /** Regras por item da loja (ex.: alinhamento sem comissão) */
  const [itemRules, setItemRules] = useState<ItemRule[]>([]);
  const [editing, setEditing] = useState(false);
  const [rows, setRows]       = useState<Row[]>([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [o, ov] = await Promise.all([
          supabase.from('service_orders').select('commission_manual, customer_brought_parts, price, workshop_id').eq('id', osId).maybeSingle(),
          supabase.from('os_commission_overrides').select('mechanic_id, amount').eq('service_order_id', osId),
        ]);
        if (!alive) return;
        const os = o.data as { commission_manual?: boolean; customer_brought_parts?: boolean; price?: number; workshop_id?: string } | null;
        setOsTotal(Number(os?.price ?? 0));
        if (os?.workshop_id) loadItemRules(os.workshop_id).then(r => { if (alive) setItemRules(r); });
        const manual = !!os?.commission_manual;
        setWasManual(manual);
        setBrought(!!os?.customer_brought_parts);
        if (manual) {
          setEditing(true);
          setRows(((ov.data as { mechanic_id: string; amount: number }[]) ?? [])
            .map(x => ({ key: ++seq, mechanic_id: x.mechanic_id, mode: modeOf(Number(x.amount), Number(os?.price ?? 0)), amount: moneyStr(Number(x.amount)) })));
        }
      } catch (e) {
        console.warn('[OsCommission] não carregou a comissão da OS:', e);
      } finally {
        if (alive) setLoaded(true);
      }
    })();
    return () => { alive = false; };
  }, [osId]);

  /** Pela regra, com os responsáveis da tela */
  const auto = useMemo(() => {
    const by = new Map<string, { value: number; base: string[] }>();
    for (const l of a.assignables) {
      const w = a.who[l.id];
      if (!w || w === PLATFORM) continue;
      const parts = a.partsOf.get(l.id) ?? [];
      // Salário fixo: só as regras por item dele; só % do faturamento: nada por item
      if (fixed.has(w)) {
        if (!salaryOnly.has(w)) continue;
        const e = by.get(w) ?? { value: 0, base: [] };
        for (const it of [l, ...parts]) {
          // só regra com o nome dele (regra "para quem fizer" não paga salário fixo)
          const fx = itemExtra(it.description, w, Number(it.quantity), amt(it), itemRules.filter(x => x.mechanic_id));
          if (fx.value > 0) { e.value += fx.value; e.base.push(`${fx.label} (${it.description})`); }
        }
        if (e.value > 0) by.set(w, e);
        continue;
      }
      const type = l.kind === 'part' ? 'servico' : l.service_type ?? (parts.length ? 'servico' : 'mao_de_obra');
      const e = by.get(w) ?? { value: 0, base: [] };
      // Comissão digitada no serviço (na OS) substitui a regra desse serviço e das peças dele
      if (l.commission_amount != null) {
        e.value += Number(l.commission_amount);
        e.base.push(`${brl(Number(l.commission_amount))} definido em “${l.description}”`);
        by.set(w, e);
        continue;
      }
      // Regra: 4% serviço + peças · 10% mão de obra · regras por item da loja
      const c = serviceCommission({
        service: l, parts, type: type === 'mao_de_obra' ? 'mao_de_obra' : 'servico', who: w, brought, rules: itemRules, pct: RULE,
      });
      e.value += c.value;
      if (c.base) e.base.push(c.base);
      if (e.value > 0 || e.base.length) by.set(w, e);
    }
    return [...by.entries()].filter(([, e]) => e.value > 0)
      .map(([id, e]) => ({ mechanic_id: id, value: r2(e.value), base: e.base.join(' + ') }));
  }, [a.assignables, a.who, a.partsOf, brought, fixed, itemRules]);

  /** Base das %: o que a pessoa faz (serviços dela + peças desses serviços). Sem divisão de serviços, o total da OS */
  // Item com regra da loja "sem comissão" (ex.: pneu, alinhamento) não entra na base das %
  const keep = (desc: string) => !isExcluded(desc, itemRules);
  const baseFor = (id: string) => {
    if (!a.assignables.length) return osTotal;
    return r2(a.assignables.filter(l => a.who[l.id] === id && keep(l.description))
      .reduce((s, l) => s + amt(l) + (a.partsOf.get(l.id) ?? []).filter(p => keep(p.description)).reduce((x, p) => x + amt(p), 0), 0));
  };
  const baseOf = (r: Row) => baseFor(r.mechanic_id);
  /** Pela regra, com os itens marcados agora para a pessoa (recalcula quando os itens mudam) */
  const ruleOf = (r: Row) => auto.find(x => x.mechanic_id === r.mechanic_id) ?? { mechanic_id: r.mechanic_id, value: 0, base: '' };
  /** Regra por pessoa da loja (ex.: alinhamento = 10% para quem fez): vale mesmo o item estando fora dos 4% / 10% gerais */
  const extraOf = (r: Row): { value: number; labels: string[] } => {
    let value = 0; const labels: string[] = [];
    for (const l of a.assignables.filter(x => a.who[x.id] === r.mechanic_id)) {
      for (const it of [l, ...(a.partsOf.get(l.id) ?? [])]) {
        const fx = itemExtra(it.description, r.mechanic_id, Number(it.quantity), amt(it), itemRules);
        if (fx.value > 0) { value += fx.value; labels.push(`${it.description}: ${fx.label}`); }
      }
    }
    return { value: r2(value), labels };
  };
  /** Itens da pessoa que não geram comissão nenhuma (fora da conta geral e sem regra por pessoa) */
  const excludedOf = (r: Row) => a.assignables
    .filter(l => a.who[l.id] === r.mechanic_id && !keep(l.description)
      && itemExtra(l.description, r.mechanic_id, Number(l.quantity), amt(l), itemRules).value <= 0)
    .map(l => l.description);

  // OS com comissão manual já salva: assim que os serviços carregam, acerta o modo (%) de cada pessoa
  // e recoloca o mecânico da plataforma (ele não tem valor salvo, só serviço atribuído)
  const [seeded, setSeeded] = useState(false);
  useEffect(() => {
    if (seeded || !loaded || a.items === null) return;
    setSeeded(true);
    if (!wasManual) return;
    setRows(rs => {
      const next = rs.map(r => {
        const v = r2(parseMoney(r.amount));
        if (Math.abs(v - (auto.find(x => x.mechanic_id === r.mechanic_id)?.value ?? -1)) < 0.01) return { ...r, mode: 'regra' as Mode, amount: '' };
        // Valor salvo diferente da regra: fica como valor fechado (10%/4% sobre tudo não existe mais em OS com itens)
        return { ...r, mode: 'fixo' as Mode };
      });
      if (a.labor.some(l => a.who[l.id] === PLATFORM) && !next.some(r => r.mechanic_id === PLATFORM)) {
        next.push({ key: ++seq, mechanic_id: PLATFORM, mode: 'fixo', amount: '' });
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, a.items]);

  function startEdit() {
    const base: Row[] = auto.map(x => ({ key: ++seq, mechanic_id: x.mechanic_id, mode: 'regra' as Mode, amount: '' }));
    // Serviço já entregue ao mecânico da plataforma aparece como pessoa (sem comissão da equipe)
    if (a.assignables.some(l => a.who[l.id] === PLATFORM)) base.push({ key: ++seq, mechanic_id: PLATFORM, mode: 'fixo', amount: '' });
    setRows(base.length ? base : [{ key: ++seq, mechanic_id: '', mode: 'regra', amount: '' }]);
    setEditing(true);
  }
  const backToRule = () => { setEditing(false); setRows([]); };

  /** Valor da pessoa: % padrão sobre o total da OS, ou o valor fechado digitado */
  /** Mecânico da plataforma e salário fixo não recebem comissão da equipe */
  const noComm = (r: Row) => r.mechanic_id === PLATFORM || (fixed.has(r.mechanic_id) && !salaryOnly.has(r.mechanic_id));
  const valueOf = (r: Row) => {
    if (noComm(r)) return 0;
    // Salário fixo: sempre a regra por item atual (valor salvo antes de uma regra nova não fica para trás)
    if (r.mode === 'regra' || salaryOnly.has(r.mechanic_id)) return ruleOf(r).value;
    const pct = MODES.find(m => m.key === r.mode)?.pct;
    return pct != null ? r2(baseOf(r) * pct / 100 + extraOf(r).value) : r2(parseMoney(r.amount));
  };

  // Linha em "Valor fechado" ainda vazia: passa a seguir a regra (recalcula com os itens da pessoa)
  useEffect(() => {
    if (!editing) return;
    setRows(rs => rs.some(r => r.mode === 'fixo' && !r.amount.trim() && r.mechanic_id && !noComm(r))
      ? rs.map(r => (r.mode === 'fixo' && !r.amount.trim() && r.mechanic_id && !noComm(r) ? { ...r, mode: 'regra' as Mode } : r))
      : rs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, rows]);

  const valid = !editing || rows.every(r => r.mechanic_id && valueOf(r) >= 0);
  const total = editing ? r2(rows.reduce((s, r) => s + valueOf(r), 0)) : r2(auto.reduce((s, x) => s + x.value, 0));

  async function save(wid: string, sid: string | null): Promise<{ error: { message: string } | null }> {
    if (!loaded || (!editing && !wasManual)) return { error: null };
    const { error } = await supabase.rpc('set_os_commissions', {
      p_workshop: wid, p_session: sid, p_os: osId, p_manual: editing,
      p_rows: editing ? rows.filter(r => r.mechanic_id && !noComm(r)).map(r => ({ mechanic_id: r.mechanic_id, amount: valueOf(r) })) : [],
    });
    return { error };
  }

  return { loaded, editing, wasManual, rows, setRows, auto, startEdit, backToRule, valid, total, save, osTotal, valueOf, baseOf, excludedOf, extraOf, ruleOf, hasRule: true };
}

/** O que o quadro precisa (serve para a OS salva e para a conferência de nota, antes de a OS existir) */
type CommissionCtl = Pick<ReturnType<typeof useOsCommission>,
  'loaded' | 'editing' | 'rows' | 'setRows' | 'auto' | 'startEdit' | 'backToRule' | 'total' | 'osTotal' | 'valueOf' | 'baseOf' | 'excludedOf' | 'extraOf'>
  & { ruleOf?: (r: Row) => AutoCommission; hasRule?: boolean };

export type AutoCommission = { mechanic_id: string; value: number; base: string };

/**
 * Comissão de uma OS que ainda vai ser criada (conferência de nota importada): mostra a regra,
 * permite alterar e só grava em save(), depois que a OS existir.
 */
export function useDraftCommission(auto: AutoCommission[], osTotal: number, defaultMechanic = '') {
  const [editing, setEditing] = useState(false);
  const [rows, setRows]       = useState<Row[]>([]);
  function startEdit() {
    setRows(auto.length ? auto.map(x => ({ key: ++seq, mechanic_id: x.mechanic_id, mode: modeOf(x.value, osTotal), amount: moneyStr(x.value) }))
      : [{ key: ++seq, mechanic_id: defaultMechanic, mode: 'fixo', amount: '' }]);
    setEditing(true);
  }
  const backToRule = () => { setEditing(false); setRows([]); };
  const valueOf = (r: Row) => {
    const pct = MODES.find(m => m.key === r.mode)?.pct;
    return pct != null ? r2(osTotal * pct / 100) : r2(parseMoney(r.amount));
  };
  const valid = !editing || rows.every(r => r.mechanic_id && valueOf(r) >= 0);
  const total = editing ? r2(rows.reduce((s, r) => s + valueOf(r), 0)) : r2(auto.reduce((s, x) => s + x.value, 0));
  async function save(wid: string, sid: string | null, osId: string): Promise<{ error: { message: string } | null }> {
    if (!editing) return { error: null };
    const { error } = await supabase.rpc('set_os_commissions', {
      p_workshop: wid, p_session: sid, p_os: osId, p_manual: true,
      p_rows: rows.filter(r => r.mechanic_id).map(r => ({ mechanic_id: r.mechanic_id, amount: valueOf(r) })),
    });
    return { error };
  }
  return { loaded: true, editing, rows, setRows, auto, startEdit, backToRule, valid, total, save, osTotal, valueOf, baseOf: () => osTotal, excludedOf: () => [] as string[], extraOf: () => ({ value: 0, labels: [] as string[] }) };
}

/** Serviços da OS e quem faz cada um (liga o quadro às atribuições dos itens) */
export type AssignCtl = {
  labor: { id: string; description: string; quantity: number; unit_price: number }[];
  who: Record<string, string>;
  setWho: Dispatch<SetStateAction<Record<string, string>>>;
};

export function OsCommission({ c, team, assign, className = 'mt-4 rounded-ofc-card border border-ofc-line px-4 py-3', children }: {
  c: CommissionCtl; team: Team; assign?: AssignCtl; className?: string; children?: React.ReactNode;
}) {
  if (!c.loaded) return null;
  const name = (id: string) => team.find(t => t.id === id)?.name ?? 'Colaborador';
  const setRow = (key: number, patch: Partial<Row>) => c.setRows(rs => rs.map(r => r.key === key ? { ...r, ...patch } : r));
  const isFixed = (id: string) => { const t = team.find(x => x.id === id); return !!(t?.no_commission || t?.commission_revenue_only); };
  /** Troca a pessoa da linha: os serviços dela vão junto */
  function changePerson(r: Row, to: string) {
    if (assign && r.mechanic_id) assign.setWho(w => Object.fromEntries(Object.entries(w).map(([k, v]) => [k, v === r.mechanic_id ? to : v])));
    // Escolheu a pessoa: os itens ainda sem ninguém ficam com ela (antes era preciso tocar em cada item e a comissão saía zerada)
    else if (assign && to) assign.setWho(w => ({ ...w, ...Object.fromEntries(assign.labor.filter(l => !w[l.id]).map(l => [l.id, to])) }));
    setRow(r.key, { mechanic_id: to });
  }
  /** Marca/desmarca um serviço para a pessoa da linha (marcar tira do outro) */
  function toggleService(r: Row, id: string) {
    if (!assign || !r.mechanic_id) return;
    assign.setWho(w => ({ ...w, [id]: w[id] === r.mechanic_id ? '' : r.mechanic_id }));
  }

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <div className="label !mb-0">Comissões a pagar nesta OS</div>
        {c.editing
          ? <button type="button" onClick={c.backToRule} className="text-xs font-semibold text-ofc-text-3 hover:text-ofc-text">Voltar para a regra</button>
          : <button type="button" onClick={c.startEdit} className="text-xs font-semibold text-ofc-text">Alterar ou digitar valor</button>}
      </div>

      {!c.editing ? (
        <div className="mt-2 space-y-1 text-sm">
          {c.auto.length === 0 && (
            <p className="text-xs text-ofc-text-3">
              Ninguém ganha comissão pela regra nesta OS.{' '}
              <button type="button" onClick={c.startEdit} className="font-semibold text-ofc-text">Digitar o valor da comissão →</button>
            </p>
          )}
          {c.auto.map(x => (
            <div key={x.mechanic_id} className="flex justify-between gap-3">
              <span className="min-w-0 truncate">{name(x.mechanic_id)} <span className="text-[11px] text-ofc-text-3">· {x.base}</span></span>
              <strong className="shrink-0">{brl(x.value)}</strong>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-2 space-y-2">
          {c.rows.map(r => (
            <div key={r.key} className="rounded-ofc bg-ofc-muted p-2 space-y-2">
              <div className="flex gap-2 items-center">
                <select className={`input !py-1.5 text-sm flex-1 min-w-0 ${r.mechanic_id ? '' : '!border-ofc-warning/30'}`} value={r.mechanic_id}
                  onChange={e => changePerson(r, e.target.value)}>
                  <option value="">{assign ? 'Quem faz…' : 'Quem recebe…'}</option>
                  {team.filter(t => assign || !(t.no_commission || t.commission_revenue_only) || t.id === r.mechanic_id)
                    .map(t => <option key={t.id} value={t.id}>{t.name}{assign && isFixed(t.id) ? ' (salário fixo)' : ''}</option>)}
                  {assign && <option value={PLATFORM}>Mecânico da plataforma</option>}
                </select>
                <button type="button" onClick={() => {
                    // tirar a pessoa devolve os serviços dela para "sem responsável"
                    if (assign && r.mechanic_id) assign.setWho(w => Object.fromEntries(Object.entries(w).map(([k, v]) => [k, v === r.mechanic_id ? '' : v])));
                    c.setRows(rs => rs.filter(x => x.key !== r.key));
                  }}
                  className="text-ofc-text-3 hover:text-ofc-danger px-1" aria-label="Remover"><X className="w-4 h-4" aria-hidden /></button>
              </div>
              {assign && assign.labor.length > 0 && r.mechanic_id && (
                <div>
                  <div className="text-ofc-body font-semibold text-ofc-text mb-1.5">Itens que faz</div>
                  <div className="flex flex-wrap gap-1.5">
                    {assign.labor.map(l => {
                      const on = assign.who[l.id] === r.mechanic_id;
                      const other = !on && !!assign.who[l.id];
                      return (
                        <button key={l.id} type="button" onClick={() => toggleService(r, l.id)} aria-pressed={on}
                          className={`min-h-[36px] text-xs font-semibold px-3 rounded-ofc border transition ${
                            on ? 'bg-ofc-navy text-white border-ofc-line-strong' : other ? 'bg-ofc-surface text-ofc-text-3 border-ofc-line' : 'bg-ofc-surface text-ofc-text border-ofc-line-strong'}`}>
                          {on && <Check className="inline w-3.5 h-3.5 mr-1" aria-hidden />}{l.description} · {brl(amt(l))}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {r.mechanic_id && (r.mechanic_id === PLATFORM || isFixed(r.mechanic_id)) ? (
                <div className="text-[11px] text-ofc-text-3">
                  {r.mechanic_id === PLATFORM ? 'Mecânico da plataforma — sem comissão da equipe (o pagamento é feito pela plataforma).'
                    : c.valueOf(r) > 0 ? `Salário fixo — só a regra por item com o nome dele: ${brl(c.valueOf(r))}${c.ruleOf ? ` (${c.ruleOf(r).base})` : ''}.`
                    : 'Salário fixo — sem comissão por OS.'}
                </div>
              ) : (
              <div className="flex flex-wrap gap-1.5 items-center">
                {MODES.filter(m => (c.hasRule ? m.key === 'regra' || m.key === 'fixo' : m.key !== 'regra')).map(m => (
                  <button key={m.key} type="button"
                    onClick={() => setRow(r.key, { mode: m.key, amount: m.key === 'fixo' ? moneyStr(c.valueOf(r)) : r.amount })}
                    className={`text-xs font-semibold px-2.5 py-1.5 rounded-ofc border transition ${
                      r.mode === m.key ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface text-ofc-text-2 border-ofc-line'}`}>
                    {m.label}
                  </button>
                ))}
                {r.mode === 'fixo' ? (
                  <input className="input !py-1.5 text-sm !w-28 ml-auto text-right" inputMode="decimal" placeholder="0,00" value={r.amount} autoFocus
                    onChange={e => setRow(r.key, { amount: e.target.value })} />
                ) : (
                  <span className="ml-auto text-sm font-bold">{brl(c.valueOf(r))}</span>
                )}
              </div>
              )}
              {r.mode === 'regra' && c.ruleOf && !(r.mechanic_id === PLATFORM || isFixed(r.mechanic_id)) && (
                <div className="text-[11px] text-ofc-text-3">{c.ruleOf(r).base || 'Marque os itens que a pessoa fez'}</div>
              )}
              {(r.mode === 'p10' || r.mode === 'p4') && !(r.mechanic_id === PLATFORM || isFixed(r.mechanic_id)) && <div className="text-[11px] text-ofc-text-3">{MODES.find(m => m.key === r.mode)?.label} sobre {brl(c.baseOf(r))} ({c.baseOf(r) === c.osTotal ? 'total da OS' : 'os serviços dele'})</div>}
              {(r.mode === 'p10' || r.mode === 'p4') && c.extraOf(r).value > 0 && !(r.mechanic_id === PLATFORM || isFixed(r.mechanic_id)) && (
                <div className="text-[11px] text-ofc-success">+ regra da loja: {c.extraOf(r).labels.join(' · ')}</div>
              )}
              {c.excludedOf(r).length > 0 && !(r.mechanic_id === PLATFORM || isFixed(r.mechanic_id)) && (
                <div className="text-[11px] text-ofc-text-3">Sem comissão pela regra da loja: {c.excludedOf(r).join(', ')}</div>
              )}
            </div>
          ))}
          {c.rows.length === 0 && (
            <p className="text-xs text-ofc-warning">Ninguém vai receber comissão nesta OS. Toque em “+ Incluir pessoa” para digitar um valor.</p>
          )}
          <button type="button" onClick={() => c.setRows(rs => [...rs, { key: ++seq, mechanic_id: '', mode: assign ? 'regra' : 'fixo', amount: '' }])}
            className="text-sm font-semibold text-ofc-text">+ Incluir pessoa</button>
          <p className="text-[11px] text-ofc-text-3">Regra = {RULE.service}% em serviço com peças e {RULE.labor}% em só mão de obra, item a item, nos itens marcados da pessoa. Valor fechado = o valor que você digitar (substitui a regra só nesta OS).</p>
        </div>
      )}

      <div className="flex justify-between text-sm pt-2 mt-2 border-t border-ofc-line">
        <span className="text-ofc-text-3">Total de comissões</span><strong>{brl(c.total)}</strong>
      </div>
      {/* Quem ganha % do faturamento (ex.: gerente): só informação — entra sozinho no fechamento */}
      {team.filter(t => !t.no_commission && Number(t.commission_revenue_percent ?? 0) > 0).map(t => {
        const pct = Number(t.commission_revenue_percent);
        return (
          <div key={t.id} className="flex justify-between gap-3 text-xs text-ofc-text-3 mt-1.5">
            <span className="min-w-0"><strong className="text-ofc-text">{t.name}</strong> · {String(pct).replace('.', ',')}% do faturamento desta OS (entra sozinho no fechamento)</span>
            <span className="shrink-0 font-semibold text-ofc-text">{brl(Math.round(c.osTotal * pct) / 100)}</span>
          </div>
        );
      })}
      <p className="text-[11px] text-ofc-text-3 mt-1">A % do gerente é sobre o faturamento total da loja no período: não soma no total acima.</p>
      {children}
    </div>
  );
}

/**
 * Mesmo quadro na página da OS (inclusive OS já paga ou importada), com botão de salvar.
 * Usa os responsáveis já salvos nos itens; trocou "Quem fez" → a página remonta o quadro (key).
 */
export function OsCommissionCard({ os, team, wid, sid, onSaved }: {
  os: ReceiveOs; team: Team; wid: string; sid: string | null;
  /** callPlatform = algum serviço passou para o mecânico da plataforma (falta publicar a demanda) */
  onSaved?: (callPlatform: boolean) => void;
}) {
  const [ver, setVer] = useState(0);
  return <CardInner key={ver} os={os} team={team} wid={wid} sid={sid} onSaved={(call) => { setVer(v => v + 1); onSaved?.(call); }} />;
}

function CardInner({ os, team, wid, sid, onSaved }: { os: ReceiveOs; team: Team; wid: string; sid: string | null; onSaved: (callPlatform: boolean) => void }) {
  const a = useReceiveAssignments(os, team);
  const c = useOsCommission(os.id, a, team);
  const [busy, setBusy] = useState(false);
  const pending = c.editing || c.wasManual;

  async function save() {
    if (!c.valid) return toast.error('Escolha quem recebe cada comissão');
    // Há serviço para o mecânico da plataforma (salvo agora ou antes)?
    const hasPlatform = c.editing && a.labor.some(l => a.who[l.id] === PLATFORM);
    setBusy(true);
    // Primeiro quem faz cada serviço (itens da OS), depois as comissões
    const r1 = c.editing && !a.noItems ? await a.save() : { error: null };
    const { error } = r1.error ? r1 : await c.save(wid, sid);
    setBusy(false);
    if (error) return toast.error('Não consegui salvar as comissões: ' + error.message);
    toast.success(c.editing ? 'Comissões desta OS salvas' : 'Comissão voltou para a regra');
    // Falta publicar a demanda? Só abre se ainda não existe demanda ativa para esta OS
    let callPlatform = false;
    if (hasPlatform) {
      const { data } = await supabase.from('jobs').select('id').eq('service_order_id', os.id).neq('status', 'cancelled').limit(1);
      callPlatform = !(data && data.length);
      if (!callPlatform) toast.info('Este serviço já tem demanda publicada para a plataforma');
    }
    onSaved(callPlatform);
  }

  if (a.items === null || !c.loaded) return null;
  return (
    <OsCommission c={c} team={team} assign={a.noItems ? undefined : { labor: a.assignables, who: a.who, setWho: a.setWho }} className="card">
      {pending && (
        <div className="flex justify-end mt-3">
          <button onClick={save} disabled={busy || !c.valid} className="btn-primary text-sm">
            {busy ? 'Salvando…' : c.editing ? 'Salvar comissões' : 'Confirmar volta para a regra'}
          </button>
        </div>
      )}
    </OsCommission>
  );
}
