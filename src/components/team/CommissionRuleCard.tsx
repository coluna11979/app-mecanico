import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/ui/Toast';
import { parseMoney } from '@/components/os/osHelpers';
import { DEFAULT_RULE, RULE, loadCommissionRule, setCommissionRule } from '@/lib/commission';

/**
 * Fechar comissões → "Regra da loja": quanto cada loja paga sobre serviço + peças e sobre mão de obra (sem peça).
 * Cada loja tem a sua (padrão 4% / 10%); vale para o trabalho finalizado daqui para frente nas telas e cálculos.
 */
export default function CommissionRuleCard({ wid }: { wid: string }) {
  const [svc, setSvc] = useState(String(RULE.service));
  const [lab, setLab] = useState(String(RULE.labor));
  const [saved, setSaved] = useState<{ service: number; labor: number } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    loadCommissionRule(wid).then(r => {
      if (!alive) return;
      setSaved(r); setSvc(String(r.service).replace('.', ',')); setLab(String(r.labor).replace('.', ','));
    });
    return () => { alive = false; };
  }, [wid]);

  const s = parseMoney(svc), l = parseMoney(lab);
  const valid = [s, l].every(n => Number.isFinite(n) && n >= 0 && n <= 100);
  const dirty = !!saved && valid && (s !== saved.service || l !== saved.labor);

  async function save() {
    if (!valid) return toast.error('Informe percentuais entre 0 e 100');
    setBusy(true);
    const { error } = await supabase.from('workshop_commission_rule')
      .upsert({ workshop_id: wid, service_percent: s, labor_percent: l, updated_at: new Date().toISOString() });
    setBusy(false);
    if (error) return toast.error('Não foi possível salvar a regra: ' + error.message);
    toast.success('Regra de comissão da loja salva');
    setSaved({ service: s, labor: l });
    setCommissionRule({ service: s, labor: l });   // refaz as telas com a regra nova
  }

  const field = (label: string, hint: string, value: string, set: (v: string) => void) => (
    <label className="block">
      <span className="text-sm font-semibold text-ofc-text">{label}</span>
      <span className="block text-xs text-ofc-text-3 mb-1.5">{hint}</span>
      <div className="relative w-32">
        <input className="input !pr-8 text-right" inputMode="decimal" value={value} onChange={e => set(e.target.value)} />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ofc-text-3 text-sm">%</span>
      </div>
    </label>
  );

  return (
    <div className="card">
      <div className="text-sm font-semibold">Regra de comissão desta loja</div>
      <p className="text-xs text-ofc-text-3 mt-0.5 mb-4">
        Cada loja tem a sua. Vale para quem fez o serviço (padrão {DEFAULT_RULE.service}% e {DEFAULT_RULE.labor}%). As regras por item, abaixo, também são por loja.
      </p>
      <div className="flex flex-wrap gap-6">
        {field('Serviço + peças', 'sobre o serviço e as peças dele', svc, setSvc)}
        {field('Mão de obra', 'serviço sem peça da loja', lab, setLab)}
      </div>
      {dirty && (
        <div className="mt-4 flex items-center justify-end gap-3">
          <span className="text-[11px] text-ofc-text-3">Vale para o trabalho finalizado daqui para frente nas telas; contas já geradas não mudam.</span>
          <button className="btn-primary !py-2 text-sm" onClick={save} disabled={busy}>{busy ? 'Salvando…' : 'Salvar regra'}</button>
        </div>
      )}
    </div>
  );
}
