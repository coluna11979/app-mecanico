import { Check as LcCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { normText } from '@/lib/commissionRules';
import { fmtBRL, moneyInput, parseMoney } from '@/components/os/osHelpers';

type Mode = 'padrao' | 'sem' | 'pct' | 'fixo';

/**
 * Comissão de um item da loja (serviço ou peça), guardada como regra de comissão com o nome do item
 * (commission_item_rules, mesma conta do fechamento): padrão, sem comissão, % do valor ou valor fixo por unidade,
 * para quem fizer ou só para as pessoas escolhidas.
 */
export function useItemCommission(wid: string, originalName: string | null, kind: 'servico' | 'peca') {
  const [comm, setComm]         = useState<Mode>('padrao');
  const [commVal, setCommVal]   = useState('');
  /** Regras deste item (palavra = nome dele): a geral e/ou as por pessoa */
  const [ruleIds, setRuleIds]   = useState<string[]>([]);
  /** Só estas pessoas (vazio com onlySome = ninguém escolhido ainda) */
  const [who, setWho]           = useState<string[]>([]);
  const [onlySome, setOnlySome] = useState(false);
  const [team, setTeam]         = useState<{ id: string; name: string }[]>([]);
  /** Outras regras da loja que já pegam este item (palavra contida no nome / por pessoa) */
  const [otherRules, setOtherRules] = useState<string[]>([]);

  useEffect(() => {
    supabase.from('workshop_mechanics').select('id, name').eq('workshop_id', wid).neq('status', 'terminated').order('name')
      .then(({ data }) => setTeam((data ?? []) as { id: string; name: string }[]));
  }, [wid]);

  useEffect(() => {
    if (!originalName) return;
    supabase.from('commission_item_rules').select('id, keyword, mechanic_id, amount, percent, active, mechanic:workshop_mechanics(name)')
      .eq('workshop_id', wid).eq('active', true).then(({ data }) => {
        type R = { id: string; keyword: string; mechanic_id: string | null; amount: number; percent: number; mechanic: { name: string } | null };
        const n = normText(originalName).trim();
        const rules = (data ?? []) as unknown as R[];
        const mine = rules.filter(r => normText(r.keyword).trim() === n);
        const general = mine.find(r => !r.mechanic_id);
        const persons = mine.filter(r => r.mechanic_id);
        // Com regras por pessoa, a geral "sem comissão" é só a exclusão: vale o que está nas pessoas
        const ref = general && !(persons.length && Number(general.percent) === 0 && Number(general.amount) === 0) ? general : persons[0] ?? general;
        if (ref) {
          setRuleIds(mine.map(r => r.id));
          if (Number(ref.percent) > 0) { setComm('pct'); setCommVal(String(Number(ref.percent)).replace('.', ',')); }
          else if (Number(ref.amount) > 0) { setComm('fixo'); setCommVal(moneyInput(Number(ref.amount))); }
          else setComm('sem');
          if (ref.mechanic_id) { setOnlySome(true); setWho(persons.map(r => r.mechanic_id!)); }
        }
        setOtherRules(rules.filter(r => !mine.some(m => m.id === r.id) && n.includes(normText(r.keyword))).map(r =>
          `${r.mechanic?.name ? `${r.mechanic.name}: ` : ''}“${r.keyword}” → ${Number(r.percent) > 0 ? `${String(Number(r.percent)).replace('.', ',')}%` : Number(r.amount) > 0 ? fmtBRL(Number(r.amount)) : 'sem comissão'}`));
      });
  }, [originalName, wid]);

  const cv = parseMoney(commVal || '0');
  /** Erro para mostrar antes de salvar (null = ok) */
  function validate(): string | null {
    if ((comm === 'pct' || comm === 'fixo') && !(cv > 0)) return comm === 'pct' ? 'Informe a % da comissão' : 'Informe o valor da comissão';
    if (comm === 'pct' && cv > 100) return 'A % da comissão passa de 100';
    if ((comm === 'pct' || comm === 'fixo') && onlySome && !who.length) return 'Escolha quem ganha a comissão (ou "Quem fizer")';
    return null;
  }

  /** Troca as regras próprias do item pelas da tela. Devolve a mensagem de erro, ou null */
  async function save(name: string): Promise<string | null> {
    if (ruleIds.length) {
      const { error } = await supabase.from('commission_item_rules').delete().in('id', ruleIds);
      if (error) return error.message;
    }
    if (comm === 'padrao') return null;
    const base = { workshop_id: wid, keyword: name.trim(), active: true, per_units: 1,
      amount: comm === 'fixo' ? cv : 0, percent: comm === 'pct' ? cv : 0 };
    // Só estas pessoas: uma regra para cada (quem não está na lista não ganha por este item)
    const rows = comm !== 'sem' && onlySome ? who.map(id => ({ ...base, mechanic_id: id })) : [{ ...base, mechanic_id: null }];
    const { error } = await supabase.from('commission_item_rules').insert(rows);
    return error?.message ?? null;
  }

  const names = team.filter(t => who.includes(t.id)).map(t => t.name);
  const ui = (
    <div>
      <label className="label">Comissão {kind === 'servico' ? 'deste serviço' : 'desta peça'}</label>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {([['padrao', 'Padrão da loja'], ['sem', 'Sem comissão'], ['pct', '% do valor'], ['fixo', 'Valor fixo']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setComm(k)}
            className={`min-h-[44px] px-2 rounded-ofc border text-sm font-semibold ${comm === k ? 'border-ofc-primary/40 bg-ofc-primary-soft text-ofc-info' : 'border-ofc-line text-ofc-text-2'}`}>{l}</button>
        ))}
      </div>
      {(comm === 'pct' || comm === 'fixo') && (
        <div className="relative mt-2 w-40">
          {comm === 'fixo' && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ofc-text-3 text-sm">R$</span>}
          <input className={`input text-right ${comm === 'fixo' ? '!pl-9' : '!pr-8'}`} inputMode="decimal" placeholder={comm === 'pct' ? '10' : '0,00'}
            value={commVal} onChange={e => setCommVal(e.target.value)} aria-label={comm === 'pct' ? 'Porcentagem' : 'Valor'} />
          {comm === 'pct' && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-ofc-text-3 text-sm">%</span>}
        </div>
      )}
      {(comm === 'pct' || comm === 'fixo') && (
        <div className="mt-3">
          <div className="text-xs font-semibold text-ofc-text-2 mb-1.5">Quem ganha</div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setOnlySome(false)}
              className={`min-h-[40px] rounded-ofc border text-sm font-semibold ${!onlySome ? 'border-ofc-primary/40 bg-ofc-primary-soft text-ofc-info' : 'border-ofc-line text-ofc-text-2'}`}>Quem fizer</button>
            <button type="button" onClick={() => setOnlySome(true)}
              className={`min-h-[40px] rounded-ofc border text-sm font-semibold ${onlySome ? 'border-ofc-primary/40 bg-ofc-primary-soft text-ofc-info' : 'border-ofc-line text-ofc-text-2'}`}>Só estas pessoas</button>
          </div>
          {onlySome && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {team.map(t => {
                const on = who.includes(t.id);
                return (
                  <button key={t.id} type="button" aria-pressed={on}
                    onClick={() => setWho(w => (on ? w.filter(x => x !== t.id) : [...w, t.id]))}
                    className={`min-h-[36px] px-3 rounded-full border text-sm font-semibold ${on ? 'bg-ofc-primary text-ofc-on-primary border-ofc-primary/40' : 'bg-ofc-surface text-ofc-text-2 border-ofc-line-strong'}`}>
                    {on && <LcCheck className="w-3.5 h-3.5 inline mr-1" aria-hidden />}{t.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
      <p className="text-[11px] text-ofc-text-3 mt-1">
        {comm === 'padrao' ? (kind === 'servico'
            ? 'Segue a regra geral: 4% com peça (sobre serviço + peças) e 10% quando é só mão de obra.'
            : 'Segue a regra geral: entra nos 4% do serviço onde a peça for usada.')
          : comm === 'sem' ? (kind === 'servico' ? 'Ninguém ganha comissão por este serviço.' : 'A peça sai da conta dos 4% do serviço: ninguém ganha comissão por ela.')
          : onlySome ? `Só ${names.length ? names.join(', ') : 'as pessoas marcadas'} ganha${names.length > 1 ? 'm' : ''} ${comm === 'pct' ? 'essa % do valor cobrado' : 'esse valor por unidade'} quando ${kind === 'servico' ? 'fizer o serviço' : 'a peça for lançada no serviço dele'}. Quem não está marcado não ganha por ${kind === 'servico' ? 'ele' : 'ela'}. Vale também para salário fixo.`
          : comm === 'pct' ? `Quem fizer ganha essa % do valor cobrado (no lugar dos 4%/10%). Não vale para salário fixo.`
          : `Quem fizer ganha esse valor por unidade lançada (no lugar dos 4%/10%). Não vale para salário fixo.`}
      </p>
      {kind === 'peca' && comm === 'pct' && (
        <p className="text-[11px] text-ofc-warning mt-1">Peça usada dentro de um serviço entra só com o custo (valor R$ 0 na OS), então a % não rende nada nela. Para peça dentro do serviço, use “Valor fixo”.</p>
      )}
      {otherRules.length > 0 && (
        <p className="text-[11px] text-ofc-warning mt-1">Já valem para est{kind === 'servico' ? 'e serviço' : 'a peça'}: {otherRules.join(' · ')} (em Comissões).</p>
      )}
    </div>
  );

  return { ui, validate, save };
}
