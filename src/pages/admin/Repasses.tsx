import { PageHeader } from '@/components/oficina-ui';
import { useEffect, useState } from 'react';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';
import { FEE_REPASSE_SINCE, PLATFORM_FEE, jobGross, jobHours, mechanicNet } from '@/lib/payment';

interface RepasseRow {
  job_id: string;
  job_title: string;
  completed_at: string | null;
  workshop_confirmed_at: string | null;
  repasse_pago_at: string | null;
  repasse_valor: number | null;
  actual_hours: number | null;
  max_hours: number | null;
  price_per_hour: number;
  price: number;
  platform_fee_pct: number;
  mechanic_amount: number;
  mechanic_name: string;
  mechanic_pix_key: string | null;
  mechanic_phone: string | null;
  workshop_name: string;
  stripe_payment_intent_id: string | null;
}

const FEE = PLATFORM_FEE;

/** Multa de cancelamento: 80% vão para o mecânico; se foi perdoada, a plataforma absorve */
interface FeeRow {
  job_id: string;
  job_title: string;
  cancelled_at: string | null;
  fee_paid_at: string | null;
  fee_waived_at: string | null;
  fee: number;
  mechanic_amount: number;
  repasse_pago_at: string | null;
  repasse_valor: number | null;
  mechanic_name: string;
  mechanic_pix_key: string | null;
  workshop_name: string;
}

export default function AdminRepasses() {
  const [rows, setRows]       = useState<RepasseRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [feeRows, setFeeRows] = useState<FeeRow[]>([]);
  const [tab, setTab]         = useState<'pendente' | 'pago' | 'multa'>('pendente');
  const [marking, setMarking] = useState<string | null>(null);
  const [copied, setCopied]   = useState<string | null>(null);

  useEffect(() => { load(); }, []);

  async function load() {
    setLoading(true);
    const { data: fees } = await supabase
      .from('jobs')
      .select(`
        id, title, cancelled_at, cancellation_fee, cancellation_fee_paid_at, cancellation_fee_waived_at,
        fee_repasse_pago_at, fee_repasse_valor,
        mechanic:mechanics_private!jobs_mechanic_id_fkey!inner(
          pix_key,
          profile:profiles!inner(full_name)
        ),
        workshop:workshops!inner(business_name)
      `)
      .eq('status', 'cancelled')
      .eq('cancelled_by', 'workshop')
      .gt('cancellation_fee', 0)
      .gte('cancelled_at', FEE_REPASSE_SINCE)
      .or('cancellation_fee_paid_at.not.is.null,cancellation_fee_waived_at.not.is.null')
      .order('cancelled_at', { ascending: false })
      .limit(200);
    setFeeRows((fees ?? []).map((j: any) => ({
      job_id:           j.id,
      job_title:        j.title,
      cancelled_at:     j.cancelled_at,
      fee_paid_at:      j.cancellation_fee_paid_at,
      fee_waived_at:    j.cancellation_fee_waived_at,
      fee:              Number(j.cancellation_fee),
      mechanic_amount:  parseFloat(mechanicNet(Number(j.cancellation_fee)).toFixed(2)),
      repasse_pago_at:  j.fee_repasse_pago_at,
      repasse_valor:    j.fee_repasse_valor,
      mechanic_name:    j.mechanic?.profile?.full_name ?? '—',
      mechanic_pix_key: j.mechanic?.pix_key ?? null,
      workshop_name:    j.workshop?.business_name ?? '—',
    })));

    const { data } = await supabase
      .from('jobs')
      .select(`
        id,
        title,
        completed_at,
        workshop_confirmed_at,
        repasse_pago_at,
        repasse_valor,
        actual_hours,
        max_hours,
        estimated_hours,
        pricing,
        price_per_hour,
        price,
        stripe_payment_intent_id,
        mechanic:mechanics_private!jobs_mechanic_id_fkey!inner(
          pix_key,
          profile:profiles!inner(full_name, phone)
        ),
        workshop:workshops!inner(business_name)
      `)
      .eq('status', 'completed')
      .not('workshop_confirmed_at', 'is', null)
      .order('workshop_confirmed_at', { ascending: false });

    if (data) {
      setRows(data.map((j: any) => {
        // Valor fechado = o que a oficina pagou (price_per_hour × max_hours)
        const total = jobGross(j);
        const mechAmount = parseFloat((total * (1 - FEE)).toFixed(2));
        return {
          job_id:                  j.id,
          job_title:               j.title,
          completed_at:            j.completed_at,
          workshop_confirmed_at:   j.workshop_confirmed_at,
          repasse_pago_at:         j.repasse_pago_at,
          repasse_valor:           j.repasse_valor,
          actual_hours:            j.actual_hours,
          max_hours:               jobHours(j), // demanda pelo serviço: tempo previsto informado
          price_per_hour:          j.price_per_hour,
          price:                   total,
          platform_fee_pct:        FEE * 100,
          mechanic_amount:         mechAmount,
          mechanic_name:           j.mechanic?.profile?.full_name ?? '—',
          mechanic_pix_key:        j.mechanic?.pix_key ?? null,
          mechanic_phone:          j.mechanic?.profile?.phone ?? null,
          workshop_name:           j.workshop?.business_name ?? '—',
          stripe_payment_intent_id: j.stripe_payment_intent_id,
        };
      }));
    }
    setLoading(false);
  }

  async function markAsPaid(jobId: string, valor: number) {
    setMarking(jobId);
    await supabase.from('jobs').update({
      repasse_pago_at: new Date().toISOString(),
      repasse_valor: valor,
    }).eq('id', jobId);
    await load();
    setMarking(null);
  }

  async function markFeeAsPaid(jobId: string, valor: number) {
    setMarking(jobId);
    await supabase.from('jobs').update({
      fee_repasse_pago_at: new Date().toISOString(),
      fee_repasse_valor: valor,
    }).eq('id', jobId);
    await load();
    setMarking(null);
  }

  function copyPix(key: string, jobId: string) {
    navigator.clipboard.writeText(key);
    setCopied(jobId);
    setTimeout(() => setCopied(null), 2000);
  }

  function fmt(v: number) {
    return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
  function fmtDate(s: string | null) {
    if (!s) return '—';
    return new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  const pendentes = rows.filter(r => !r.repasse_pago_at);
  const pagos     = rows.filter(r =>  r.repasse_pago_at);
  const shown     = tab === 'pendente' ? pendentes : pagos;
  const feesAFazer = feeRows.filter(r => !r.repasse_pago_at);
  const feesShown  = [...feesAFazer, ...feeRows.filter(r => r.repasse_pago_at)];

  const totalPendente = pendentes.reduce((s, r) => s + r.mechanic_amount, 0);
  const totalPago     = pagos.reduce((s, r) => s + (r.repasse_valor ?? r.mechanic_amount), 0);

  return (
    <AdminLayout>
      <div className="mb-4">
        <PageHeader title="Repasses"
          subtitle="Controle de pagamentos aos mecânicos após confirmação da oficina." />
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        <div className="card text-center">
          <div className="text-2xl font-bold text-ofc-warning">{pendentes.length}</div>
          <div className="text-xs text-ofc-text-3 mt-0.5">A pagar</div>
        </div>
        <div className="card text-center">
          <div className="text-2xl font-bold text-ofc-warning">{fmt(totalPendente)}</div>
          <div className="text-xs text-ofc-text-3 mt-0.5">Total pendente</div>
        </div>
        <div className="card text-center">
          <div className="text-2xl font-bold text-ofc-success">{pagos.length}</div>
          <div className="text-xs text-ofc-text-3 mt-0.5">Pagos</div>
        </div>
        <div className="card text-center">
          <div className="text-2xl font-bold text-ofc-success">{fmt(totalPago)}</div>
          <div className="text-xs text-ofc-text-3 mt-0.5">Total repassado</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 bg-ofc-muted rounded-ofc-card p-1 mb-6 w-fit">
        {(['pendente', 'pago', 'multa'] as const).map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-5 py-2 rounded-ofc text-sm font-semibold transition ${
              tab === t ? 'bg-ofc-surface shadow text-ofc-text' : 'text-ofc-text-3 hover:text-ofc-text-2'
            }`}
          >
            {t === 'pendente'
              ? `A fazer (${pendentes.length})`
              : t === 'pago'
                ? `Feitos (${pagos.length})`
                : `Multas (${feesAFazer.length})`}
          </button>
        ))}
      </div>

      {!loading && tab === 'multa' ? (
        feesShown.length === 0 ? (
          <div className="card text-center py-16 text-ofc-text-3">Nenhuma multa para repassar</div>
        ) : (
          <div className="space-y-4">
            {feesShown.map(r => (
              <div key={r.job_id} className={`card border-l-4 ${r.repasse_pago_at ? 'border-ofc-success/30' : 'border-ofc-danger/30'}`}>
                <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="font-bold text-ofc-text truncate">{r.job_title}</div>
                    <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
                      <div>
                        <span className="text-ofc-text-3">Mecânico</span>
                        <div className="font-semibold">{r.mechanic_name}</div>
                      </div>
                      <div>
                        <span className="text-ofc-text-3">Oficina</span>
                        <div className="font-semibold">{r.workshop_name}</div>
                      </div>
                      <div>
                        <span className="text-ofc-text-3">{r.fee_waived_at ? 'Multa perdoada em' : 'Oficina pagou a multa em'}</span>
                        <div className="font-semibold">{fmtDate(r.fee_waived_at ?? r.fee_paid_at)}</div>
                      </div>
                      {r.repasse_pago_at && (
                        <div>
                          <span className="text-ofc-text-3">Pago ao mecânico em</span>
                          <div className="font-semibold">{fmtDate(r.repasse_pago_at)}</div>
                        </div>
                      )}
                    </div>
                    <div className="bg-ofc-muted/60 rounded-ofc px-3 py-2 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs text-ofc-text-3 uppercase tracking-wider font-bold">Chave PIX do mecânico</div>
                        <div className="font-mono text-sm text-ofc-text-2 mt-0.5 break-all">
                          {r.mechanic_pix_key ?? <span className="text-ofc-danger italic">Não cadastrada</span>}
                        </div>
                      </div>
                      {r.mechanic_pix_key && (
                        <button onClick={() => copyPix(r.mechanic_pix_key!, r.job_id)}
                          className="shrink-0 text-xs bg-ofc-line hover:bg-ofc-primary-soft text-ofc-text-2 hover:text-ofc-info font-semibold px-3 py-1.5 rounded-lg transition">
                          {copied === r.job_id ? 'Copiado' : 'Copiar'}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-row sm:flex-col items-center sm:items-end gap-3 sm:gap-2 shrink-0">
                    <div className="text-right space-y-1">
                      <div className="text-xs text-ofc-text-3">{r.fee_waived_at ? 'Multa perdoada' : 'Multa paga'} <span className="font-mono">{fmt(r.fee)}</span></div>
                      {r.fee_waived_at
                        ? <div className="text-xs text-ofc-warning">A plataforma absorve este valor</div>
                        : <div className="text-xs text-ofc-text-3">Plataforma ({FEE * 100}%) <span className="font-mono text-ofc-info">−{fmt(r.fee - r.mechanic_amount)}</span></div>}
                      <div className="text-xl font-bold text-ofc-text">{fmt(r.repasse_valor ?? r.mechanic_amount)}</div>
                      <div className="text-xs text-ofc-text-3">{r.repasse_pago_at ? 'repassado' : 'a repassar'}</div>
                    </div>
                    {!r.repasse_pago_at && (
                      <button onClick={() => markFeeAsPaid(r.job_id, r.mechanic_amount)} disabled={marking === r.job_id}
                        className="btn-primary text-sm whitespace-nowrap disabled:opacity-60">
                        {marking === r.job_id ? '…' : 'Marcar como pago'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : loading ? (
        <div className="flex justify-center py-16">
          <div className="h-10 w-10 rounded-full border-4 border-ofc-primary/40 border-t-transparent animate-spin" />
        </div>
      ) : shown.length === 0 ? (
        <div className="card text-center py-16 text-ofc-text-3">
          {tab === 'pendente' ? 'Nenhum repasse pendente' : 'Nenhum repasse registrado ainda'}
        </div>
      ) : (
        <div className="space-y-4">
          {shown.map(r => (
            <div key={r.job_id} className={`card border-l-4 ${r.repasse_pago_at ? 'border-ofc-success/30' : 'border-ofc-danger/30'}`}>
              <div className="flex flex-col sm:flex-row sm:items-start gap-4">

                {/* Info principal */}
                <div className="flex-1 space-y-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                      r.repasse_pago_at
                        ? 'bg-ofc-success-soft text-ofc-success'
                        : 'bg-ofc-danger-soft text-ofc-danger'
                    }`}>
                      {r.repasse_pago_at ? 'Pago' : 'Pendente'}
                    </span>
                    <span className="font-bold text-ofc-text truncate">{r.job_title}</span>
                  </div>

                  <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
                    <div>
                      <span className="text-ofc-text-3">Mecânico</span>
                      <div className="font-semibold">{r.mechanic_name}</div>
                    </div>
                    <div>
                      <span className="text-ofc-text-3">Oficina</span>
                      <div className="font-semibold">{r.workshop_name}</div>
                    </div>
                    <div>
                      <span className="text-ofc-text-3">Concluído</span>
                      <div className="font-semibold">{fmtDate(r.workshop_confirmed_at)}</div>
                    </div>
                    {r.max_hours != null && (
                      <div>
                        <span className="text-ofc-text-3">Tempo</span>
                        <div className="font-semibold">
                          {r.max_hours}h previstas
                          {r.actual_hours != null && (() => {
                            const diff = r.actual_hours - r.max_hours;
                            const tag = diff < -0.1 ? 'bg-ofc-success' : diff > 0.1 ? 'bg-ofc-danger' : 'bg-ofc-warning';
                            return (
                              <span className="ml-1.5 text-xs font-normal text-ofc-text-3">
                                · {r.actual_hours}h reais <span className={`inline-block h-1.5 w-1.5 rounded-full align-middle ${tag}`} />
                              </span>
                            );
                          })()}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Chave PIX */}
                  <div className="bg-ofc-muted/60 rounded-ofc px-3 py-2 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs text-ofc-text-3 uppercase tracking-wider font-bold">Chave PIX do mecânico</div>
                      <div className="font-mono text-sm text-ofc-text-2 mt-0.5">
                        {r.mechanic_pix_key ?? (
                          <span className="text-ofc-danger italic">Não cadastrada</span>
                        )}
                      </div>
                    </div>
                    {r.mechanic_pix_key && (
                      <button
                        onClick={() => copyPix(r.mechanic_pix_key!, r.job_id)}
                        className="shrink-0 text-xs bg-ofc-line hover:bg-ofc-primary-soft text-ofc-text-2 hover:text-ofc-info font-semibold px-3 py-1.5 rounded-lg transition"
                      >
                        {copied === r.job_id ? 'Copiado' : 'Copiar'}
                      </button>
                    )}
                  </div>

                  {r.repasse_pago_at && (
                    <div className="text-xs text-ofc-text-3">
                      Pago em {fmtDate(r.repasse_pago_at)}
                      {r.repasse_valor && ` · ${fmt(r.repasse_valor)}`}
                    </div>
                  )}
                </div>

                {/* Valores + ação */}
                <div className="flex flex-row sm:flex-col items-center sm:items-end gap-3 sm:gap-2 shrink-0">
                  {/* Breakdown */}
                  <div className="text-right space-y-1">
                    <div className="text-xs text-ofc-text-3">
                      Total pago <span className="font-mono">{fmt(r.price)}</span>
                    </div>
                    <div className="text-xs text-ofc-text-3">
                      Taxa ({r.platform_fee_pct}%) <span className="font-mono text-ofc-info">−{fmt(r.price * FEE)}</span>
                    </div>
                    <div className="text-xl font-bold text-ofc-text">
                      {fmt(r.mechanic_amount)}
                    </div>
                    <div className="text-xs text-ofc-text-3">a repassar</div>
                  </div>

                  {!r.repasse_pago_at && (
                    <button
                      onClick={() => markAsPaid(r.job_id, r.mechanic_amount)}
                      disabled={marking === r.job_id}
                      className="btn-primary text-sm whitespace-nowrap disabled:opacity-60"
                    >
                      {marking === r.job_id ? '…' : 'Marcar como pago'}
                    </button>
                  )}
                </div>

              </div>
            </div>
          ))}
        </div>
      )}
    </AdminLayout>
  );
}
