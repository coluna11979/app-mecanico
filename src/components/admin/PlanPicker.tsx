import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/Toast';
import { isVipActive, planLabel, type WorkshopPlan } from '@/lib/plan';
import { FEATURES, MODULES, MODULE_KEYS, PLANS, activeModules, isOptIn, planOf, type ModuleKey, type PlanTier } from '@/lib/modules';

type Config = { off: string[]; mobileOff: string[]; on: string[] };
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const names = (keys: string[]) => keys.map(k => MODULES[k as ModuleKey]?.label ?? FEAT_LABEL[k] ?? k).join(', ');
const FEAT_LABEL: Record<string, string> = Object.fromEntries(Object.values(FEATURES).flat().map(f => [f!.key, f!.label]));
/** "1.249,90", "249,90" ou "249.90" → número; vazio = null; texto inválido = NaN */
const parsePrice = (v: string) => {
  const t = v.trim();
  return t ? Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t) : null;
};

/** Configuração da oficina com exatamente os módulos do plano (a página do VIP fica como estava) */
function configFor(tier: PlanTier, c: Config): Config {
  const p = PLANS.find(x => x.key === tier)!;
  const cut = p.offFeatures ?? [];
  const included = new Set<string>([...p.keys, ...p.keys.flatMap(k => (FEATURES[k] ?? []).map(f => f.key))]);
  return {
    off: [...MODULE_KEYS.filter(k => !isOptIn(k) && !p.keys.includes(k)), ...cut],
    on: [...p.keys.filter(isOptIn), ...c.on.filter(k => k === 'vip')],
    mobileOff: c.mobileOff.filter(k => !included.has(k)),
  };
}

/** Plano mensal da oficina: escolhe o pacote, mostra o que entra e o que sai, e guarda valor e validade */
export default function PlanPicker({ workshopId, off, on, mobileOff, onApply }: Config & {
  workshopId: string; onApply: (next: Config) => Promise<boolean>;
}) {
  const { user } = useAuth();
  const [plan, setPlan] = useState<WorkshopPlan | null>(null);
  const [pick, setPick] = useState<PlanTier | null>(null);
  const [price, setPrice] = useState('');
  const [setup, setSetup] = useState('');
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    supabase.from('workshop_plans').select('*').eq('workshop_id', workshopId).maybeSingle().then(({ data, error }) => {
      if (!alive) return;
      if (error) { toast.error('Erro ao carregar o plano: ' + error.message); return; }
      setPlan((data as WorkshopPlan) ?? null);
    });
    return () => { alive = false; };
  }, [workshopId]);

  const active = isVipActive(plan);
  const matches = planOf(off, on);
  // Sem plano pago e só com o painel do MecânicoApp ligado = Gratuito (é como a oficina nova nasce)
  const sold = active ? plan?.tier ?? null : plan?.tier === 'gratuito' || matches === 'gratuito' ? 'gratuito' : null;
  const now = activeModules(off, on);
  const target = PLANS.find(p => p.key === pick) ?? null;
  // Ferramentas de módulos que continuam ligados: as que voltam e as que o plano não tem
  const cut = target?.offFeatures ?? [];
  const kept = target ? now.filter(k => target.keys.includes(k)) : [];
  const inKept = (f: string) => kept.includes(f.split('.')[0] as ModuleKey);
  const enters: string[] = target ? [...target.keys.filter(k => !now.includes(k)), ...off.filter(f => f.includes('.') && inKept(f) && !cut.includes(f))] : [];
  const leaves: string[] = target ? [...now.filter(k => !target.keys.includes(k) && k !== 'vip'), ...cut.filter(f => inKept(f) && !off.includes(f))] : [];

  function choose(t: PlanTier) {
    if (pick === t) { setPick(null); return; }
    setPick(t);
    // Mesmo plano: o que foi combinado. Plano novo: o preço de tabela (no VIP fica vazio até o diagnóstico)
    const list = PLANS.find(p => p.key === t)!.price;
    const month = plan?.tier === t && plan.price_month != null ? Number(plan.price_month) : list;
    setPrice(month != null ? month.toFixed(2).replace('.', ',') : '');
    setSetup(plan?.setup_fee != null ? Number(plan.setup_fee).toFixed(2).replace('.', ',') : '');
    setUntil(plan?.vip_until ? new Date(plan.vip_until).toLocaleDateString('sv-SE') : '');
  }

  async function apply() {
    if (!target) return;
    const free = target.key === 'gratuito';
    const value = free ? 0 : parsePrice(price);
    const fee = free ? null : parsePrice(setup);
    if (value !== null && !(value >= 0)) { toast.error('Valor mensal inválido.'); return; }
    if (fee !== null && !(fee >= 0)) { toast.error('Taxa de implantação inválida.'); return; }
    setBusy(true);
    // Primeiro o plano: se ele não salvar, os módulos da oficina ficam como estavam
    const { data, error } = await supabase.from('workshop_plans').upsert({
      workshop_id: workshopId, plan: free ? 'free' : 'vip', tier: target.key, price_month: value, setup_fee: fee,
      vip_since: free ? null : active && plan?.vip_since ? plan.vip_since : new Date().toISOString(),
      vip_until: !free && until ? new Date(`${until}T23:59:59`).toISOString() : null,
      activated_by: user?.id ?? null,
    }, { onConflict: 'workshop_id' }).select().single();
    if (error) { setBusy(false); toast.error('Não salvou o plano: ' + error.message); return; }
    setPlan(data as WorkshopPlan);
    const ok = await onApply(configFor(target.key, { off, on, mobileOff }));
    setBusy(false);
    if (!ok) { toast.error('O plano foi salvo, mas os módulos não mudaram. Aplique de novo.'); return; }
    toast.success(`Plano ${target.label} aplicado`);
    setPick(null);
  }

  return (
    <div className="mb-6 rounded-ofc border border-ofc-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <p className="text-[11px] font-bold uppercase tracking-widest text-ofc-text-3">Plano mensal</p>
        <span className="text-xs font-semibold text-ofc-text-2">
          {sold
            ? `${planLabel(sold)}${sold !== 'gratuito' && plan?.price_month != null ? ` · ${brl(Number(plan.price_month))}/mês` : ''}${sold !== 'gratuito' && plan?.setup_fee != null ? ` · implantação ${brl(Number(plan.setup_fee))}` : ''}${sold !== 'gratuito' && plan?.vip_until ? ` · até ${new Date(plan.vip_until).toLocaleDateString('pt-BR')}` : ''}`
            : active ? 'VIP sem plano definido' : plan?.tier && plan.plan === 'vip' ? `${planLabel(plan.tier)} vencido` : 'Nenhum plano vendido'}
        </span>
      </div>

      <div className="grid sm:grid-cols-3 gap-2">
        {PLANS.map(p => {
          const isSold = sold === p.key;
          return (
            <button key={p.key} type="button" onClick={() => choose(p.key)} aria-pressed={pick === p.key}
              className={`flex flex-col justify-start text-left rounded-lg border px-3 py-2.5 transition ${pick === p.key ? 'border-ofc-primary/40 bg-ofc-primary-soft ring-1 ring-brand-300'
                : isSold ? 'border-ofc-success/30 bg-ofc-success-soft' : 'border-ofc-line hover:bg-ofc-muted/60'}`}>
              <span className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{p.icon} {p.label}</span>
                {isSold && <span className="text-[10px] font-bold uppercase text-ofc-success">atual</span>}
              </span>
              <span className="block text-[11px] text-ofc-text-2 leading-snug mt-1">{p.desc}</span>
              <span className="block text-xs font-bold text-ofc-text mt-1.5">{p.priceLabel}</span>
              <span className="block text-[11px] font-semibold text-ofc-text-3">{p.keys.length === 1 ? '1 módulo' : `${p.keys.length} módulos`}</span>
            </button>
          );
        })}
      </div>

      {sold && matches !== sold && !pick && (
        <p className="mt-2 text-[11px] font-semibold text-ofc-warning">
          Os módulos ligados foram ajustados à mão e não são exatamente os do plano {planLabel(sold)}.
        </p>
      )}

      {target && (
        <div className="mt-3 rounded-lg bg-ofc-muted/60 p-3 space-y-3">
          <div className="text-xs space-y-1">
            {enters.length > 0 && <p className="text-ofc-success"><strong>Entra:</strong> {names(enters)}</p>}
            {leaves.length > 0 && <p className="text-ofc-danger"><strong>Sai do menu:</strong> {names(leaves)}. Os dados ficam guardados.</p>}
            {!enters.length && !leaves.length && <p className="text-ofc-text-2">Os módulos ligados já são os deste plano.</p>}
          </div>
          {target.key !== 'gratuito' && <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="label" htmlFor="plan-price">Valor mensal (R$)</label>
              <input id="plan-price" className="input" inputMode="decimal" placeholder={target.price === null ? 'Após o diagnóstico' : 'Ex.: 299,00'} value={price} onChange={e => setPrice(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="plan-setup">Taxa de implantação (R$)</label>
              <input id="plan-setup" className="input" inputMode="decimal" placeholder="Paga uma vez" value={setup} onChange={e => setSetup(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="plan-until">Válido até (vazio = sem prazo)</label>
              <input id="plan-until" type="date" className="input" value={until} onChange={e => setUntil(e.target.value)} />
            </div>
          </div>}
          <div className="flex gap-2">
            <button type="button" className="btn-primary text-sm !py-2" disabled={busy} onClick={apply}>
              {busy ? 'Aplicando…' : `Aplicar plano ${target.label}`}
            </button>
            <button type="button" className="btn-ghost text-sm !py-2" disabled={busy} onClick={() => setPick(null)}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
}
