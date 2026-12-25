import { Ban as LcBan } from 'lucide-react';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { Job } from '@/types/database';
import { formatBRL } from '@/lib/payment';
import { toast } from '@/components/ui/Toast';
import { splitJobVehicle } from '@/lib/jobDescription';
import { notifyPendingFeesChanged } from '@/components/PendingFeesGate';
import { arrivalDeadline, formatDeadline, freeCancelUntil, isAdvanceScheduled, isArrivalLate } from '@/lib/arrivalDeadline';

interface Props {
  job: Job;
  onCancelled?: () => void;
  /** "Ninguém aceitou? Aumente o valor": abre a edição da demanda em vez de cancelar */
  onEdit?: () => void;
  /** Estilo do botão: 'link' (texto pequeno), 'button' (botão completo) */
  variant?: 'link' | 'button';
  className?: string;
}

const FEE_PCT = 0.30;

interface Cancellation {
  scenario: 'open' | 'tolerance' | 'late_arrival' | 'after_tolerance' | 'arrived_unpaid' | 'blocked';
  title: string;
  message: string;
  fee: number;
  refund: number;
}

function analyseJob(job: Job): Cancellation | null {
  if (job.status === 'completed' || job.status === 'cancelled') {
    return { scenario: 'blocked', title: '', message: '', fee: 0, refund: 0 };
  }
  if (job.status === 'in_progress') {
    return null; // Em andamento → sem opção (vira disputa)
  }
  if (job.pix_paid_at) {
    return null; // Pagou: o mecânico inicia. Problema depois disso é com o suporte
  }
  const cap = (job.price_per_hour ?? 0) * (job.max_hours ?? 1);
  const fee = Number((cap * FEE_PCT).toFixed(2));

  if (!job.mechanic_id || job.status === 'open') {
    return { scenario: 'open', title: 'Cancelar anúncio',
      message: 'Nenhum mecânico aceitou ainda. Cancelar o anúncio não tem custo.',
      fee: 0, refund: 0 };
  }
  if (job.status === 'assigned' && !job.arrived_at) {
    const freeUntil = freeCancelUntil(job);
    if (Date.now() <= freeUntil.getTime()) {
      return { scenario: 'tolerance', title: 'Cancelar sem multa',
        message: isAdvanceScheduled(job)
          ? `Demanda agendada: cancelando até ${formatDeadline(freeUntil)} (2h antes do horário) não há multa.`
          : 'Mecânico aceitou há menos de 5 minutos — cancelamento sem multa.',
        fee: 0, refund: 0 };
    }
    if (isArrivalLate(job)) {
      return { scenario: 'late_arrival', title: 'Cancelar sem multa — mecânico atrasado',
        message: `O mecânico não chegou até ${formatDeadline(arrivalDeadline(job)!)}, o prazo de chegada. Você pode cancelar sem multa.`,
        fee: 0, refund: 0 };
    }
    const deadline = arrivalDeadline(job);
    return { scenario: 'after_tolerance', title: `Cancelar com multa de R$ ${formatBRL(fee)}`,
      message: `${isAdvanceScheduled(job) ? 'Falta menos de 2h para o horário marcado.' : 'Mecânico aceitou há mais de 5 min.'} Multa de 30% (R$ ${formatBRL(fee)}) ficará registrada como pendente.`
        + (deadline ? ` Se ele não chegar até ${formatDeadline(deadline)}, você poderá cancelar sem multa.` : ''),
      fee, refund: 0 };
  }
  if (job.arrived_at && !job.pix_paid_at) {
    return { scenario: 'arrived_unpaid', title: `Cancelar com multa de R$ ${formatBRL(fee)}`,
      message: `Mecânico já chegou. Multa de 30% (R$ ${formatBRL(fee)}) ficará registrada como pendente.`,
      fee, refund: 0 };
  }
  return null;
}

/** Motivos rápidos (um toque) conforme a etapa; o campo de texto fica sempre aberto para outro motivo */
function reasonsFor(scenario: Cancellation['scenario']): string[] {
  if (scenario === 'open') return ['Ninguém aceitou', 'Demorou demais', 'Cliente desistiu', 'Vou fazer com a equipe', 'Publiquei errado'];
  // Mecânico já chegou: cancelar é sempre com multa
  if (scenario === 'arrived_unpaid') return ['Cliente desistiu', 'Vou fazer com a equipe', 'Publiquei errado', 'Problema com o mecânico'];
  return ['Mecânico atrasou', 'Cliente desistiu', 'Vou fazer com a equipe', 'Publiquei errado'];
}
type Linked = { osNumbers: string[]; osItems: number; free: number };

export function CancelJobButton({ job, onCancelled, onEdit, variant = 'link', className = '' }: Props) {
  const [open, setOpen]         = useState(false);
  const [reasonKey, setReasonKey] = useState<string>('');
  const [reason, setReason]     = useState('');
  const [busy, setBusy]         = useState(false);
  const [error, setError]       = useState<string | null>(null);
  /** Serviços ligados ao anúncio (da OS e empilhados avulsos) e para onde voltam */
  const [linked, setLinked]     = useState<Linked | null>(null);
  /** pilha = volta/guarda nos Empilhados · equipe = a loja faz · nada = só cancela (demanda direta) */
  const [dest, setDest]         = useState<'pilha' | 'equipe' | 'nada'>('pilha');

  const cancellation = analyseJob(job);
  if (!cancellation || cancellation.scenario === 'blocked') return null;
  const isAd = cancellation.scenario === 'open';
  // Motivo = o toque, o texto, ou os dois juntos
  const fullReason = [reasonKey, reason.trim()].filter(Boolean).join(' — ');
  const canConfirm = !!fullReason;
  const hasLinked = !!linked && (linked.osItems > 0 || linked.free > 0);
  /** Demanda criada direto (sem OS nem empilhado): pode ser guardada nos Empilhados para depois */
  const direct = isAd && !!linked && !hasLinked;

  async function loadLinked() {
    const [os, free] = await Promise.all([
      supabase.from('service_order_items').select('id, service_order_id, so:service_orders(number)').eq('platform_job_id', job.id),
      supabase.from('stacked_services').select('id').eq('job_id', job.id),
    ]);
    const rows = (os.data ?? []) as unknown as { service_order_id: string; so: { number: number | null } | null }[];
    const nums = [...new Set(rows.map(r => (r.so?.number != null ? String(r.so.number).padStart(4, '0') : null)).filter((x): x is string => !!x))];
    setLinked({ osNumbers: nums, osItems: rows.length, free: (free.data ?? []).length });
  }

  async function confirm() {
    if (!canConfirm) return;
    setBusy(true);
    setError(null);
    try {
      const { data, error } = await supabase.functions.invoke('cancel-job', {
        body: { job_id: job.id, reason: fullReason, cancelled_by: 'workshop' },
      });
      if (error || data?.error) {
        setError(data?.error ?? error?.message ?? 'Erro ao cancelar');
        setBusy(false);
        return;
      }
      // Multa registrada: avisa na hora e atualiza o aviso/bloqueio do painel
      if (Number(data?.fee) > 0) {
        toast.error(`Demanda cancelada com multa de R$ ${formatBRL(Number(data.fee))}. Quite para publicar novas demandas.`);
        notifyPendingFeesChanged();
      }
      // O banco já devolveu os serviços para a pilha; "equipe" tira da pilha e devolve para a loja
      if (dest === 'equipe') await backToTeam();
      if (direct && dest === 'pilha') await saveToStack();
      setBusy(false);
      setOpen(false);
      onCancelled?.();
    } catch (e: any) {
      setError(e?.message ?? 'Erro de conexão');
      setBusy(false);
    }
  }

  /** Serviços da OS voltam a ser da equipe da loja; avulsos saem da pilha */
  async function backToTeam() {
    const { data: items } = await supabase.from('service_order_items')
      .update({ executor: null, workshop_mechanic_id: null, stacked_at: null })
      .eq('last_platform_job_id', job.id).eq('workshop_id', job.workshop_id)
      .select('service_order_id');
    const osIds = [...new Set(((items ?? []) as { service_order_id: string }[]).map(i => i.service_order_id))];
    if (osIds.length) {
      await supabase.from('service_orders').update({ executor: null })
        .in('id', osIds).eq('workshop_id', job.workshop_id).eq('executor', 'platform');
    }
    await supabase.from('stacked_services').update({ removed_at: new Date().toISOString() })
      .eq('last_job_id', job.id).eq('workshop_id', job.workshop_id).is('job_id', null);
  }

  /** Demanda direta vira um empilhado avulso: mesmo serviço, carro e valor, sem digitar de novo */
  async function saveToStack() {
    const { title, description, vehicle } = splitJobVehicle(job.title, job.description);
    const { data: ch } = await supabase.from('job_customer_charges').select('amount').eq('job_id', job.id).maybeSingle();
    const { error } = await supabase.from('stacked_services').insert({
      workshop_id: job.workshop_id,
      title, description, vehicle,
      total: Math.round((job.price_per_hour ?? 0) * (job.max_hours ?? 1) * 100) / 100,
      hours: job.pricing === 'fixed' ? (job.estimated_hours ?? null) : (job.max_hours ?? null),
      customer_charge: ch?.amount ?? null,
      last_job_id: job.id,
    });
    if (error) toast.error('O anúncio foi cancelado, mas não deu para guardar nos Empilhados: ' + error.message);
  }

  function openModal(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setOpen(true);
    setReasonKey('');
    setReason('');
    setDest('pilha');
    setLinked(null);
    setError(null);
    loadLinked();
  }

  const feeChip = cancellation.fee > 0 ? (
    <span className="ml-1 inline-flex items-center gap-1 bg-ofc-danger/15 text-ofc-danger text-[10px] font-bold px-1.5 py-0.5 rounded-full whitespace-nowrap">
      multa R$ {formatBRL(cancellation.fee)}
    </span>
  ) : cancellation.scenario === 'late_arrival' ? (
    <span className="ml-1 inline-flex items-center gap-1 bg-ofc-success/15 text-ofc-success text-[10px] font-bold px-1.5 py-0.5 rounded-full whitespace-nowrap">
      sem multa
    </span>
  ) : null;

  const trigger = variant === 'button' ? (
    <button onClick={openModal}
      className={`btn-ghost text-xs border border-ofc-danger/30 text-ofc-danger hover:bg-ofc-danger/5 ${className}`}>
      {isAd ? 'Cancelar anúncio' : 'Cancelar demanda'}{feeChip}
    </button>
  ) : (
    <button onClick={openModal}
      className={`min-h-[44px] text-xs text-ofc-text-3 hover:text-ofc-danger underline-offset-2 hover:underline ${className}`}>
      {isAd ? 'Cancelar anúncio' : 'Cancelar demanda'}{feeChip}
    </button>
  );

  return (
    <>
      {trigger}

      {open && (
        <div
          className="fixed inset-0 bg-ofc-navy/80 grid place-items-center p-4 z-[60]"
          onClick={() => !busy && setOpen(false)}
        >
          <div onClick={e => e.stopPropagation()} className="bg-ofc-surface rounded-ofc-card max-w-md w-full p-6 space-y-4 shadow-ofc-pop max-h-[92vh] overflow-y-auto">
            <div className="flex items-start gap-3">
              <LcBan className="w-7 h-7 shrink-0 text-ofc-text-2" aria-hidden />
              <div className="flex-1 min-w-0">
                <h3 className="text-xl font-bold text-ofc-text">{cancellation.title}</h3>
                <p className="text-sm text-ofc-text-2 mt-1 leading-relaxed">{cancellation.message}</p>
                <p className="text-xs text-ofc-text-3 mt-2 truncate"><strong>Demanda:</strong> {job.title}</p>
              </div>
            </div>

            {cancellation.fee > 0 && (
              <div className="bg-ofc-warning/10 border border-ofc-warning/30 rounded-ofc px-4 py-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-ofc-text-2">Valor original</span>
                  <span className="font-semibold">R$ {formatBRL((((job.price_per_hour ?? 0) * (job.max_hours ?? 1))))}</span>
                </div>
                <div className="flex items-center justify-between text-ofc-danger font-semibold mt-1">
                  <span>Multa (30%)</span>
                  <span>− R$ {formatBRL(cancellation.fee)}</span>
                </div>
                {cancellation.refund > 0 && (
                  <div className="flex items-center justify-between text-ofc-success font-bold mt-2 pt-2 border-t border-ofc-warning/30">
                    <span>Você recebe (estorno)</span>
                    <span>R$ {formatBRL(cancellation.refund)}</span>
                  </div>
                )}
              </div>
            )}

            {/* A OS não é cancelada: só a publicação para os mecânicos */}
            {hasLinked && (
              <div className="rounded-ofc bg-ofc-success-soft border border-ofc-success/30 px-3 py-2.5 text-sm text-ofc-success">
                {linked.osNumbers.length > 0
                  ? <>{linked.osNumbers.length === 1 ? `A OS nº ${linked.osNumbers[0]} continua aberta` : `As OS nº ${linked.osNumbers.join(', ')} continuam abertas`}. Só a publicação para os mecânicos é cancelada.</>
                  : <>Os serviços não se perdem: só a publicação para os mecânicos é cancelada.</>}
              </div>
            )}

            {/* Demanda direta: guardar nos Empilhados para juntar com outros ou publicar de novo depois */}
            {direct && (
              <div>
                <div className="text-xs font-semibold text-ofc-text-3 uppercase tracking-wider mb-1.5">E o serviço?</div>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    ['pilha', 'Guardar nos Empilhados', 'publicar de novo depois'],
                    ['nada', 'Só cancelar', 'não vou precisar'],
                  ] as const).map(([k, l, d]) => (
                    <button key={k} type="button" onClick={() => setDest(k)} disabled={busy}
                      className={`min-h-[60px] rounded-ofc border-2 px-2.5 py-2 text-left transition ${dest === k ? 'border-ofc-primary/40 bg-ofc-primary-soft' : 'border-ofc-line'}`}>
                      <span className="block text-sm font-semibold text-ofc-text leading-tight">{l}</span>
                      <span className="block text-[11px] text-ofc-text-2">{d}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Ninguém aceitou? Antes de cancelar, aumentar o valor costuma resolver */}
            {isAd && onEdit && (
              <div className="flex items-center justify-between gap-3 rounded-ofc bg-ofc-primary-soft border border-ofc-primary/40 px-3 py-2.5">
                <p className="text-xs text-ofc-info leading-snug">Ninguém aceitou? Tente <strong>aumentar o valor</strong> antes de cancelar.</p>
                <button type="button" onClick={() => { setOpen(false); onEdit(); }}
                  className="shrink-0 h-9 px-3 rounded-lg bg-ofc-primary text-ofc-on-primary text-xs font-bold">Editar valor</button>
              </div>
            )}

            {/* Para onde voltam os serviços */}
            {hasLinked && (
              <div>
                <div className="text-xs font-semibold text-ofc-text-3 uppercase tracking-wider mb-1.5">E os serviços?</div>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    ['pilha', 'Voltar para Empilhados', 'publicar de novo depois'],
                    ['equipe', 'Devolver para a equipe', 'a loja faz o serviço'],
                  ] as const).map(([k, l, d]) => (
                    <button key={k} type="button" onClick={() => setDest(k)} disabled={busy}
                      className={`min-h-[60px] rounded-ofc border-2 px-2.5 py-2 text-left transition ${dest === k ? 'border-ofc-primary/40 bg-ofc-primary-soft' : 'border-ofc-line'}`}>
                      <span className="block text-sm font-semibold text-ofc-text leading-tight">{l}</span>
                      <span className="block text-[11px] text-ofc-text-2">{d}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-semibold text-ofc-text-3 uppercase tracking-wider mb-1.5 block">
                Por que está cancelando? *
              </label>
              <div className="flex flex-wrap gap-1.5">
                {reasonsFor(cancellation.scenario).map(r => (
                  <button key={r} type="button" disabled={busy} aria-pressed={reasonKey === r}
                    onClick={() => {
                      // Tocar de novo desmarca (pode ficar só o texto)
                      if (reasonKey === r) { setReasonKey(''); return; }
                      setReasonKey(r);
                      if (r === 'Vou fazer com a equipe') setDest(direct ? 'nada' : 'equipe');
                      else if (direct && r === 'Cliente desistiu') setDest('nada');
                    }}
                    className={`min-h-[36px] rounded-full border px-3 text-xs font-semibold transition ${reasonKey === r ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface text-ofc-text-2 border-ofc-line hover:border-ofc-line-strong'}`}>
                    {r}
                  </button>
                ))}
              </div>
              <textarea
                className="input text-sm resize-none mt-2"
                rows={2}
                aria-label="Descreva o motivo"
                placeholder={reasonKey ? 'Algum detalhe? (opcional)' : 'Outro motivo? Descreva aqui'}
                value={reason}
                onChange={e => setReason(e.target.value)}
                disabled={busy}
              />
              {!canConfirm && <div className="text-[11px] text-ofc-text-3 mt-1">Escolha um motivo acima ou descreva o seu.</div>}
            </div>

            {error && (
              <div className="text-sm text-ofc-danger bg-ofc-danger-soft rounded-lg px-3 py-2">{error}</div>
            )}

            <div className="flex gap-2 pt-1">
              <button onClick={() => setOpen(false)} disabled={busy} className="btn-ghost flex-1">
                Voltar
              </button>
              <button
                onClick={confirm}
                disabled={busy || !canConfirm}
                className="btn-ghost flex-1 border border-ofc-danger/30 text-ofc-danger disabled:opacity-50"
              >
                {busy ? 'Cancelando…' : isAd ? 'Cancelar anúncio' : 'Confirmar cancelamento'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
