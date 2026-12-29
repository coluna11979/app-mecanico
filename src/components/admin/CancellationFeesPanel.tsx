import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

interface FeeRow {
  job_id: string;
  title: string;
  workshop_id: string | null;
  workshop_name: string | null;
  fee: number;
  cancelled_at: string | null;
  cancelled_by: string | null;
  cancellation_reason: string | null;
  paid_at: string | null;
  waived_at: string | null;
  waived_reason: string | null;
}

const fmtMoney = (v: number) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

export function CancellationFeesPanel() {
  const [rows, setRows] = useState<FeeRow[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [waiving, setWaiving] = useState<FeeRow | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    const { data, error } = await supabase.rpc('admin_cancellation_fees');
    if (error) { setErr(error.message); return; }
    setRows((data ?? []) as FeeRow[]);
  }
  useEffect(() => { load(); }, []);

  const open = rows.filter(r => !r.paid_at && !r.waived_at);
  const history = rows.filter(r => r.paid_at || r.waived_at);
  const openTotal = open.reduce((s, r) => s + Number(r.fee), 0);

  if (err) return <div className="mb-6 text-sm text-ofc-danger bg-ofc-danger-soft border border-ofc-danger/30 rounded-ofc px-4 py-3">{err}</div>;
  if (rows.length === 0) return null;

  return (
    <div className="card mb-6">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
        <div>
          <h2 className="font-bold text-ofc-text">Multas de cancelamento</h2>
          <p className="text-xs text-ofc-text-3 mt-0.5">
            {open.length > 0
              ? <>{open.length} em aberto · <b className="text-ofc-danger">R$ {fmtMoney(openTotal)}</b> — a oficina fica bloqueada de publicar demandas até pagar ou você cancelar.</>
              : 'Nenhuma multa em aberto.'}
          </p>
        </div>
        {history.length > 0 && (
          <button onClick={() => setShowHistory(v => !v)} className="text-xs font-semibold text-ofc-text-3 hover:text-ofc-text underline">
            {showHistory ? 'ocultar histórico' : `ver histórico (${history.length})`}
          </button>
        )}
      </div>

      {open.length > 0 && (
        <div className="divide-y divide-ofc-line border border-ofc-line rounded-ofc">
          {open.map(r => (
            <div key={r.job_id} className="flex items-start gap-3 px-3 py-2.5 flex-wrap sm:flex-nowrap">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-ofc-text truncate">{r.workshop_name ?? 'Oficina'} · {r.title}</div>
                <div className="text-xs text-ofc-text-3 mt-0.5">
                  Cancelado {fmtDate(r.cancelled_at)} por {r.cancelled_by === 'workshop' ? 'oficina' : r.cancelled_by === 'mechanic' ? 'mecânico' : (r.cancelled_by ?? '—')}
                  {r.cancellation_reason && <> · “{r.cancellation_reason}”</>}
                </div>
              </div>
              <div className="font-display font-bold text-ofc-danger shrink-0">R$ {fmtMoney(r.fee)}</div>
              <button onClick={() => setWaiving(r)}
                className="shrink-0 text-xs font-bold px-3 py-1.5 rounded-lg border border-ofc-line-strong text-ofc-text-2 hover:bg-ofc-muted/60">
                Cancelar multa
              </button>
            </div>
          ))}
        </div>
      )}

      {showHistory && history.length > 0 && (
        <div className="mt-3 divide-y divide-ofc-line border border-ofc-line rounded-ofc">
          {history.map(r => (
            <div key={r.job_id} className="flex items-start gap-3 px-3 py-2 text-sm">
              <div className="flex-1 min-w-0">
                <div className="text-ofc-text-2 truncate">{r.workshop_name ?? 'Oficina'} · {r.title}</div>
                {r.waived_at && r.waived_reason && <div className="text-xs text-ofc-text-3">Motivo: {r.waived_reason}</div>}
              </div>
              <div className="text-ofc-text-3 shrink-0">R$ {fmtMoney(r.fee)}</div>
              {r.waived_at
                ? <span className="badge bg-ofc-muted text-ofc-text-2 shrink-0">Cancelada {fmtDate(r.waived_at)}</span>
                : <span className="badge bg-ofc-success-soft text-ofc-success shrink-0">Paga {fmtDate(r.paid_at)}</span>}
            </div>
          ))}
        </div>
      )}

      {waiving && (
        <WaiveModal row={waiving} onClose={() => setWaiving(null)} onDone={() => { setWaiving(null); load(); }} />
      )}
    </div>
  );
}

function WaiveModal({ row, onClose, onDone }: { row: FeeRow; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function confirm() {
    if (!reason.trim()) { setErr('Informe o motivo.'); return; }
    setSaving(true); setErr(null);
    const { error } = await supabase.rpc('admin_waive_cancellation_fee', { p_job_id: row.job_id, p_reason: reason.trim() });
    if (error) { setErr(error.message); setSaving(false); return; }
    onDone();
  }

  return (
    <div className="fixed inset-0 bg-ofc-navy/60 z-50 grid place-items-center p-4" onClick={() => !saving && onClose()}>
      <div className="bg-ofc-surface rounded-ofc-card max-w-md w-full p-5 space-y-4" onClick={e => e.stopPropagation()}>
        <div>
          <h3 className="text-lg font-bold text-ofc-text">Cancelar multa de R$ {fmtMoney(row.fee)}?</h3>
          <p className="text-sm text-ofc-text-2 mt-1">
            {row.workshop_name ?? 'A oficina'} deixa de dever essa multa e volta a poder publicar demandas.
            Uma mensagem avisando fica registrada na conversa da demanda.
            O mecânico recebe os 80% da multa do mesmo jeito: a plataforma absorve esse valor (aba Multas, em Repasses).
          </p>
        </div>
        <label className="block">
          <span className="text-xs font-semibold uppercase tracking-wider text-ofc-text-3">Motivo (fica no histórico)</span>
          <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} autoFocus
            placeholder="Ex.: cancelamento combinado com o mecânico, falha no app…"
            className="mt-1 w-full px-3 py-2 border border-ofc-line rounded-lg text-sm resize-none" />
        </label>
        {err && <p className="text-sm text-ofc-danger bg-ofc-danger-soft border border-ofc-danger/30 rounded-lg px-3 py-2">{err}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={saving} className="px-4 py-2 rounded-ofc text-sm font-semibold text-ofc-text-2 hover:bg-ofc-muted">Voltar</button>
          <button onClick={confirm} disabled={saving}
            className="px-4 py-2 rounded-ofc text-sm font-bold bg-ofc-primary hover:bg-ofc-primary text-ofc-on-primary disabled:opacity-50">
            {saving ? 'Cancelando…' : 'Cancelar multa'}
          </button>
        </div>
      </div>
    </div>
  );
}
