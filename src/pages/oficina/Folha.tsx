import { HardHat as LcHardHat } from 'lucide-react';
import { PageHeader } from '@/components/oficina-ui/PageHeader';
import { Plus as PlusIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/Toast';
import { canDo, useOperator } from '@/lib/operators';
import { fmtBRL, moneyInput, parseMoney } from '@/components/os/osHelpers';
import { addMonthsISO, fmtDate, todayISO } from '@/lib/purchasing';
import { addMonthsCompetence, fmtCompetence } from '@/lib/payableForms';
import { breakdown, calcNet, loadPayroll, type PayrollRow } from '@/lib/payroll';
import { Restricted } from './Fornecedores';
import TeamTabs from '@/components/team/TeamTabs';
import BankValeModal from '@/components/team/BankValeModal';
import ValesModal from '@/components/team/ValesModal';

type Edit = { days: string; other: string; include: boolean };

const num = (s: string) => { const n = parseMoney(s || '0'); return Number.isFinite(n) && n > 0 ? n : 0; };

export default function Folha() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const { balcao, session } = useOperator();
  const allowed = canDo(session, balcao, 'folha');

  // ?competencia=2026-09 abre direto num mês (vem dos alertas do Painel da equipe)
  const [params] = useSearchParams();
  const [competence, setCompetence] = useState(() => {
    const c = params.get('competencia') ?? '';
    return /^\d{4}-\d{2}$/.test(c) ? c : todayISO().slice(0, 7);
  });
  // Vencimento padrão: dia 5 do mês seguinte à competência
  const [due, setDue] = useState(`${addMonthsCompetence(todayISO().slice(0, 7), 1)}-05`);
  const [rows, setRows] = useState<PayrollRow[] | null>(null);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [busy, setBusy] = useState(false);
  const [valeOpen, setValeOpen] = useState(false);
  /** Colaborador cujos vales do mês estão abertos para ver/corrigir */
  const [valesOf, setValesOf] = useState<{ id: string; name: string; locked: boolean } | null>(null);
  /** Situação das contas de salário geradas */
  const [paid, setPaid] = useState<Record<string, { paid_at: string | null; due_date: string | null }>>({});
  /** Mês anterior com salário sem fechar */
  const [prevOpen, setPrevOpen] = useState<{ competence: string; count: number } | null>(null);

  useEffect(() => { setDue(`${addMonthsCompetence(competence, 1)}-05`); }, [competence]);

  const load = useCallback(async () => {
    if (!wid) return;
    setRows(null);
    const data = await loadPayroll(wid, competence);
    setRows(data);
    setEdits(Object.fromEntries(data.map(r => [r.mechanicId, { days: '', other: '', include: !r.closed && !r.manual && (r.base > 0 || r.commission > 0) }])));
  }, [wid, competence]);

  useEffect(() => { if (allowed) load(); }, [load, allowed]);

  const calc = useMemo(() => Object.fromEntries((rows ?? []).map(r => {
    const e = edits[r.mechanicId] ?? { days: '', other: '', include: false };
    return [r.mechanicId, calcNet({ base: r.base, commission: r.commission, absenceDays: num(e.days), other: num(e.other), vales: r.vales, carryIn: r.carryIn })];
  })), [rows, edits]);

  const toClose = (rows ?? []).filter(r => !r.closed && !r.manual && edits[r.mechanicId]?.include);

  useEffect(() => {
    const ids = (rows ?? []).map(r => r.closed?.payable_id).filter(Boolean) as string[];
    if (!ids.length) { setPaid({}); return; }
    supabase.from('payables').select('id, paid_at, due_date').in('id', ids).then(({ data }) =>
      setPaid(Object.fromEntries(((data ?? []) as { id: string; paid_at: string | null; due_date: string | null }[]).map(p => [p.id, p]))));
  }, [rows]);

  useEffect(() => {
    if (!wid || !allowed) return;
    const prev = addMonthsCompetence(todayISO().slice(0, 7), -1);
    loadPayroll(wid, prev).then(list => {
      const open = list.filter(r => r.active && !r.closed && !r.manual && r.base > 0);
      setPrevOpen(open.length ? { competence: prev, count: open.length } : null);
    });
  }, [wid, allowed, rows]);

  // Resumo do mês: só quem tem salário (ou já foi fechado)
  const summary = useMemo(() => {
    const out = { total: 0, paid: 0, toPay: 0, open: 0, openCount: 0, overdue: 0 };
    for (const r of rows ?? []) {
      if (r.closed) {
        const v = Number(r.closed.net);
        out.total += v;
        const p = r.closed.payable_id ? paid[r.closed.payable_id] : null;
        if (p?.paid_at) out.paid += v;
        else if (r.closed.payable_id) { out.toPay += v; if (p?.due_date && p.due_date < todayISO()) out.overdue += v; }
      } else if (!r.manual && r.base > 0 && r.active) {
        const v = calc[r.mechanicId]?.net ?? 0;
        out.total += v; out.open += v; out.openCount += 1;
      }
    }
    return out;
  }, [rows, paid, calc]);
  const monthOver = competence < todayISO().slice(0, 7);
  const status = !rows ? '' : summary.openCount === 0 ? 'Fechada' : monthOver ? 'Atrasada' : 'Aberta';
  const totalNet = toClose.reduce((a, r) => a + calc[r.mechanicId].net, 0);

  function setEdit(id: string, patch: Partial<Edit>) {
    setEdits(x => ({ ...x, [id]: { ...x[id], ...patch } }));
  }

  async function generate() {
    if (!wid || !toClose.length) return;
    setBusy(true);
    let done = 0;
    try {
      for (const r of toClose) {
        const e = edits[r.mechanicId];
        const c = calc[r.mechanicId];
        const days = num(e.days), other = num(e.other);
        const notes = breakdown({ base: r.base, commission: r.commission, commissionPct: r.commissionPct, commissionRule: r.commissionRule, absenceDays: days, absence: c.absence, other, vales: r.vales, carryIn: r.carryIn, net: c.net, carryOut: c.carryOut });
        let payableId: string | null = null;
        if (c.net > 0) {
          const { data, error } = await supabase.from('payables').insert({
            workshop_id: wid, category: 'Salários', mechanic_id: r.mechanicId, competence,
            description: `Salário · ${r.name} · ${fmtCompetence(competence)}`,
            amount: c.net, due_date: due, notes,
          }).select('id').single();
          if (error) throw error;
          payableId = (data as { id: string }).id;
        }
        const { error: e2 } = await supabase.from('payroll_items').insert({
          workshop_id: wid, mechanic_id: r.mechanicId, competence,
          base_salary: r.base, commission: r.commission, absence_days: days, absence_discount: c.absence,
          other_discount: other, vales: r.vales, carry_in: r.carryIn, net: c.net, carry_out: c.carryOut,
          payable_id: payableId, notes,
        });
        if (e2) throw e2;
        done++;
      }
      toast.success(`Folha de ${fmtCompetence(competence)} fechada: ${done} colaborador${done === 1 ? '' : 'es'} Salários em Contas a pagar.`);
    } catch (err: unknown) {
      toast.error(`Parou no ${done + 1}º colaborador: ${(err as { message?: string })?.message ?? 'erro'}`);
    } finally {
      setBusy(false);
      load();
    }
  }

  async function reopen(r: PayrollRow) {
    if (!r.closed) return;
    if (!confirm(`Reabrir a folha de ${r.name} (${fmtCompetence(competence)})? A conta do salário será excluída.`)) return;
    if (r.closed.payable_id) {
      const { data: p } = await supabase.from('payables').select('paid_at').eq('id', r.closed.payable_id).maybeSingle();
      if ((p as { paid_at: string | null } | null)?.paid_at) return toast.error('Esse salário já foi pago. Desfaça o pagamento em Contas a pagar antes de reabrir.');
      const { error } = await supabase.from('payables').update({ cancelled_at: new Date().toISOString() }).eq('id', r.closed.payable_id);
      if (error) return toast.error(error.message);
    }
    const { error } = await supabase.from('payroll_items').delete().eq('id', r.closed.id);
    if (error) return toast.error(error.message);
    toast.success('Folha reaberta');
    load();
  }

  if (!allowed) return <Restricted />;

  const missingSalary = (rows ?? []).filter(r => !r.closed && r.base <= 0);

  return (
    <WorkshopLayout>
      <div className="ofc-os max-w-6xl mx-auto space-y-5">
        <PageHeader title="Folha"
          subtitle={<>Salário − faltas − vales. A comissão é paga à parte, nos dias 15 e 30: <Link to="/oficina/comissoes" className="font-semibold text-ofc-text underline underline-offset-2">Fechar comissões</Link></>}
          actions={<>
            <button className="btn-secondary" onClick={() => setValeOpen(true)} disabled={!rows?.length}><PlusIcon className="w-4 h-4" aria-hidden />Registrar vale</button>
            <div>
              <label className="label">Competência</label>
              <input type="month" className="input !w-auto" value={competence} onChange={e => setCompetence(e.target.value || todayISO().slice(0, 7))} />
            </div>
            <div>
              <label className="label">Pagar em</label>
              <input type="date" className="input !w-auto" value={due} onChange={e => setDue(e.target.value || todayISO())} />
            </div>
          </>} />
        <TeamTabs />

        {prevOpen && prevOpen.competence !== competence && (
          <div className="card !py-3 border-l-4 border-l-pending-500 flex flex-wrap items-center justify-between gap-3 text-sm">
            <span>A folha de <strong>{fmtCompetence(prevOpen.competence)}</strong> ainda não foi fechada ({prevOpen.count} colaborador{prevOpen.count === 1 ? '' : 'es'} com salário).</span>
            <button className="text-xs font-semibold px-3 py-1.5 rounded-full border border-ofc-line bg-ofc-surface hover:border-ofc-primary/40"
              onClick={() => setCompetence(prevOpen.competence)}>Ir para esse mês →</button>
          </div>
        )}

        {rows && rows.length > 0 && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <SumCard label={`Folha de ${fmtCompetence(competence)}`} value={status}
              tone={status === 'Atrasada' ? 'text-ofc-danger' : status === 'Fechada' ? 'text-ofc-success' : 'text-ofc-warning'}
              sub={summary.openCount ? `${summary.openCount} sem fechar` : 'todos fechados'} />
            <SumCard label="Líquido do mês" value={fmtBRL(summary.total)} sub="salário − faltas − vales" />
            <SumCard label="Pago" value={fmtBRL(summary.paid)} tone="text-ofc-success" />
            <SumCard label="A pagar" value={fmtBRL(summary.toPay)} sub={summary.overdue > 0 ? `${fmtBRL(summary.overdue)} vencido` : 'contas já geradas'}
              tone={summary.overdue > 0 ? 'text-ofc-danger' : undefined} />
          </div>
        )}

        {missingSalary.length > 0 && (
          <div className="card !py-3 text-sm text-ofc-warning bg-ofc-warning-soft border border-ofc-warning/30">
            Sem salário no cadastro: {missingSalary.map((r, i) => (
              <span key={r.mechanicId}>{i > 0 && ', '}<Link to={`/oficina/equipe/${r.mechanicId}`} className="font-semibold underline">{r.name}</Link></span>
            ))}. Preencha na ficha do colaborador (aba Contratação).
          </div>
        )}

        {rows === null ? (
          <div className="space-y-2">{[1, 2, 3].map(i => <div key={i} className="h-20 bg-ofc-surface rounded-ofc-card animate-pulse" />)}</div>
        ) : rows.length === 0 ? (
          <div className="card text-center py-12">
            <LcHardHat className="w-8 h-8 mx-auto mb-2 text-ofc-text-3" aria-hidden />
            <h2 className="text-lg font-bold">Nenhum colaborador cadastrado</h2>
            <Link to="/oficina/equipe" className="btn-primary mt-4 inline-flex">Cadastrar equipe</Link>
          </div>
        ) : (
          <div className="card !p-0 overflow-hidden">
            <div className="hidden lg:grid grid-cols-[28px_1.6fr_1fr_1fr_1fr_0.8fr_1fr_1fr_1.1fr] gap-3 px-5 py-2 bg-ofc-muted/60 border-b border-ofc-line text-[10px] font-bold text-ofc-text-3 uppercase tracking-wider items-center">
              <span />
              <span>Colaborador</span>
              <span className="text-right">Salário</span>
              <span className="text-right">Comissão</span>
              <span className="text-right">Vales</span>
              <span className="text-right">Faltas (dias)</span>
              <span className="text-right">Outros desc.</span>
              <span className="text-right">Descontos</span>
              <span className="text-right">Líquido</span>
            </div>
            <ul className="divide-y divide-ofc-line">
              {rows.map(r => {
                const e = edits[r.mechanicId];
                const c = calc[r.mechanicId];
                const closed = r.closed;
                const locked = !!closed || !!r.manual;
                const vales = closed ? Number(closed.vales) + Number(closed.carry_in) : r.vales + r.carryIn;
                return (
                  <li key={r.mechanicId} className={`px-5 py-3 grid grid-cols-2 lg:grid-cols-[28px_1.6fr_1fr_1fr_1fr_0.8fr_1fr_1fr_1.1fr] gap-x-3 gap-y-2 items-center ${locked ? 'bg-ofc-muted/60' : ''}`}>
                    <span className="hidden lg:block">
                      {!locked && <input type="checkbox" checked={!!e?.include} onChange={ev => setEdit(r.mechanicId, { include: ev.target.checked })} />}
                    </span>
                    <div className="col-span-2 lg:col-span-1 min-w-0">
                      <div className="font-semibold truncate flex items-center gap-2">
                        {!locked && <input type="checkbox" className="lg:hidden" checked={!!e?.include} onChange={ev => setEdit(r.mechanicId, { include: ev.target.checked })} />}
                        {r.name}
                      </div>
                      <div className="text-[11px] mt-0.5">
                        {closed ? (
                          (() => {
                            const p = closed.payable_id ? paid[closed.payable_id] : null;
                            if (p?.paid_at) return <span className="text-ofc-success">Paga em {fmtDate(p.paid_at.slice(0, 10))}</span>;
                            return (
                              <span className={p?.due_date && p.due_date < todayISO() ? 'text-ofc-danger font-semibold' : 'text-ofc-success'}>
                                Fechada{closed.payable_id ? ` · a pagar${p?.due_date ? ` em ${fmtDate(p.due_date)}` : ''}` : ' · nada a pagar'} · <button className="underline text-ofc-text-3 font-normal" onClick={() => reopen(r)}>reabrir</button>
                              </span>
                            );
                          })()
                        ) : r.manual ? (
                          <span className="text-ofc-text-3">Salário já lançado à mão em Contas a pagar ({fmtBRL(r.manual.amount)})</span>
                        ) : r.commissionRule ? (
                          <span className="text-ofc-text-3">comissão {r.commissionRule}</span>
                        ) : <span className="text-ofc-text-3">sem comissão</span>}
                      </div>
                    </div>
                    <Cell label="Salário" value={fmtBRL(closed ? closed.base_salary : r.base)} muted={!closed && r.base <= 0} />
                    {closed && Number(closed.commission) > 0
                      ? <Cell label="Comissão" value={`+ ${fmtBRL(closed.commission)}`} tone="text-ofc-success" />
                      : <Cell label="Comissão" value="quinzenal" sub="dias 15 e 30" muted />}
                    <button type="button" className="text-right rounded-lg hover:bg-ofc-primary-soft transition px-1 -mx-1"
                      onClick={() => setValesOf({ id: r.mechanicId, name: r.name, locked: !!closed })} title="Ver, corrigir ou excluir os vales do mês">
                      <Cell label="Vales" value={`− ${fmtBRL(vales)}`} sub={!closed && r.carryIn > 0 ? `inclui ${fmtBRL(r.carryIn)} do mês anterior` : undefined} tone="text-ofc-danger" />
                      <span className="block text-[10px] font-semibold text-ofc-info underline">ver / corrigir</span>
                    </button>
                    <div className="text-right">
                      <span className="lg:hidden text-[10px] text-ofc-text-3 uppercase block">Faltas (dias)</span>
                      {locked ? <span className="text-sm">{closed ? Number(closed.absence_days) : '—'}</span> : (
                        <input className="input !py-1 !w-16 text-sm text-right ml-auto" inputMode="decimal" placeholder="0" value={e?.days ?? ''}
                          onChange={ev => setEdit(r.mechanicId, { days: ev.target.value })} />
                      )}
                    </div>
                    <div className="text-right">
                      <span className="lg:hidden text-[10px] text-ofc-text-3 uppercase block">Outros desc.</span>
                      {locked ? <span className="text-sm">{closed ? fmtBRL(closed.other_discount) : '—'}</span> : (
                        <input className="input !py-1 !w-24 text-sm text-right ml-auto" inputMode="decimal" placeholder="0,00" value={e?.other ?? ''}
                          onChange={ev => setEdit(r.mechanicId, { other: ev.target.value })}
                          onBlur={ev => { const v = parseMoney(ev.target.value); if (Number.isFinite(v) && v > 0) setEdit(r.mechanicId, { other: moneyInput(v) }); }} />
                      )}
                    </div>
                    <Cell label="Descontos" value={`− ${fmtBRL(closed
                      ? Number(closed.absence_discount) + Number(closed.other_discount) + Number(closed.vales) + Number(closed.carry_in)
                      : c.deductions)}`} sub={!closed && c.absence > 0 ? `faltas ${fmtBRL(c.absence)}` : undefined} />
                    <div className="text-right">
                      <span className="lg:hidden text-[10px] text-ofc-text-3 uppercase block">Líquido</span>
                      <div className="text-base font-bold">{fmtBRL(closed ? closed.net : c.net)}</div>
                      {(closed ? Number(closed.carry_out) : c.carryOut) > 0 && (
                        <div className="text-[10px] text-ofc-warning">sobra {fmtBRL(closed ? closed.carry_out : c.carryOut)} p/ próximo mês</div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="px-5 py-4 bg-ofc-muted/60 border-t border-ofc-line flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-ofc-text-2">
                {toClose.length ? (
                  <><strong className="text-ofc-text">{toClose.length}</strong> colaborador{toClose.length === 1 ? '' : 'es'} · líquido total <strong className="text-ofc-text">{fmtBRL(totalNet)}</strong> · pagar em {fmtDate(due)}</>
                ) : 'Marque quem entra no fechamento.'}
              </div>
              <button className="btn-primary" disabled={busy || !toClose.length} onClick={generate}>
                {busy ? 'Gerando…' : `Gerar contas a pagar${toClose.length ? ` (${toClose.length})` : ''}`}
              </button>
            </div>
          </div>
        )}

        <p className="text-xs text-ofc-text-3 leading-relaxed">
          Comissão: fechada à parte, por quinzena, em Fechar comissões. Faltas: salário ÷ 30 × dias.
          Vales: tirados no Caixa no mês. Se os descontos passam do que há para receber, a diferença é descontada no mês seguinte.
          Mês anterior: <button className="underline" onClick={() => setCompetence(addMonthsISO(`${competence}-01`, -1).slice(0, 7))}>{fmtCompetence(addMonthsISO(`${competence}-01`, -1).slice(0, 7))}</button>
        </p>
      </div>
      {valesOf && wid && (
        <ValesModal wid={wid} competence={competence} mechanic={valesOf} locked={valesOf.locked}
          team={(rows ?? []).filter(r => r.active).map(r => ({ id: r.mechanicId, name: r.name }))}
          onClose={() => setValesOf(null)} onChanged={load} />
      )}
      {valeOpen && wid && (
        <BankValeModal wid={wid} team={(rows ?? []).filter(r => r.active).map(r => ({ id: r.mechanicId, name: r.name }))}
          onClose={() => setValeOpen(false)} onDone={() => { setValeOpen(false); load(); }} />
      )}
    </WorkshopLayout>
  );
}

function SumCard({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="card !p-4">
      <div className="text-[11px] text-ofc-text-3">{label}</div>
      <div className={`text-xl font-bold mt-0.5 ${tone ?? 'text-ofc-text'}`}>{value}</div>
      {sub && <div className="text-[11px] text-ofc-text-3 mt-0.5">{sub}</div>}
    </div>
  );
}

function Cell({ label, value, sub, tone = '', muted }: { label: string; value: string; sub?: string; tone?: string; muted?: boolean }) {
  return (
    <div className="text-right">
      <span className="lg:hidden text-[10px] text-ofc-text-3 uppercase block">{label}</span>
      <div className={`text-sm ${muted ? 'text-ofc-text-3' : tone}`}>{value}</div>
      {sub && <div className="text-[10px] text-ofc-text-3">{sub}</div>}
    </div>
  );
}
