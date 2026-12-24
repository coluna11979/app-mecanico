import { Link } from 'react-router-dom';
import { Check, MessageCircle, Plus, X } from 'lucide-react';
import { Button, buttonClass } from '@/components/oficina-ui/Button';
import { fmtBRL } from '@/components/os/osHelpers';
import { daysToRemind, type ClientRecs, type RecFollow } from '@/lib/recsFollowUp';

const dm = (d: Date) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

/** Nova OS já com o cliente, o veículo (se for um só) e todos os serviços lembrados */
export const newOsForClient = (g: ClientRecs) => {
  const p = new URLSearchParams({ nova: '1' });
  if (g.customer_id) p.set('cliente', g.customer_id);
  const vehicles = [...new Set(g.items.map(i => i.vehicle_id).filter(Boolean))] as string[];
  if (vehicles.length === 1) p.set('veiculo', vehicles[0]);
  for (const i of g.items) p.append('servico', i.name);
  return `/oficina/os?${p.toString()}`;
};

/** Selo da data de lembrar: vencida (vermelho), até 7 dias (âmbar), depois (cinza) */
function RemindBadge({ remind }: { remind: Date | null }) {
  const d = daysToRemind({ remind });
  if (d == null || !remind) return <span className="text-[10px] text-steel-400">sem data</span>;
  const cls = d < 0 ? 'bg-ofc-danger-soft text-ofc-danger' : d <= 7 ? 'bg-ofc-warning-soft text-ofc-warning' : 'bg-ofc-muted text-ofc-text-2';
  const label = d < 0 ? `venceu ${dm(remind)}` : d === 0 ? 'lembrar hoje' : d === 1 ? 'lembrar amanhã' : `lembrar ${dm(remind)}`;
  return <span className={`shrink-0 inline-block text-ofc-label font-semibold rounded-md px-1.5 py-0.5 ${cls}`}>{label}</span>;
}

export type RecHandlers = {
  canOpenOs: boolean;
  onWa: (g: ClientRecs) => void;
  onDone: (r: RecFollow) => void;
  onDismiss: (r: RecFollow) => void;
};

/** Serviços do cliente, cada um com valor, data e ✓ / ✕ */
function Items({ g, h }: { g: ClientRecs; h: RecHandlers }) {
  return (
    <ul className="space-y-1.5">
      {g.items.map(r => (
        <li key={r.id} className="flex items-start gap-2 text-sm">
          <div className="flex-1 min-w-0">
            <div className="text-steel-800 leading-snug">{r.name}</div>
            <div className="text-[11px] text-steel-400 flex flex-wrap items-center gap-x-2">
              <span>{r.price ? fmtBRL(r.price) : 'sem valor orçado'}</span>
              {g.items.length > 1 && r.remind && <span>· {dm(r.remind)}</span>}
            </div>
          </div>
          <button type="button" onClick={() => h.onDone(r)} title="Marcar como feito" aria-label={`Marcar ${r.name} como feito`}
            className="h-8 w-8 shrink-0 rounded-lg grid place-items-center text-ofc-success hover:bg-ofc-success-soft"><Check className="w-4 h-4" aria-hidden /></button>
          <button type="button" onClick={() => h.onDismiss(r)} title="Descartar" aria-label={`Descartar ${r.name}`}
            className="h-8 w-8 shrink-0 rounded-lg grid place-items-center text-ofc-text-3 hover:text-ofc-danger hover:bg-ofc-danger-soft"><X className="w-4 h-4" aria-hidden /></button>
        </li>
      ))}
    </ul>
  );
}

/** Card da coluna "Lembrar depois": um por cliente */
export function ClientCard({ g, h }: { g: ClientRecs; h: RecHandlers }) {
  return (
    <div className="bg-ofc-surface rounded-ofc border border-ofc-line shadow-ofc p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-steel-900 truncate">{g.customer?.full_name ?? 'Cliente avulso'}</div>
          <div className="text-xs text-steel-500 truncate">{g.cars.join(' · ') || 'Veículo não informado'}</div>
        </div>
        <RemindBadge remind={g.nextRemind} />
      </div>
      <div className="mt-2.5"><Items g={g} h={h} /></div>
      <div className="mt-2.5 pt-2 border-t border-steel-100 flex items-baseline justify-between gap-2">
        <span className="text-[11px] text-steel-500">{g.items.length} {g.items.length === 1 ? 'serviço' : 'serviços'}</span>
        <span className="text-[15px] font-bold text-steel-900 tabular-nums">
          {g.total > 0 ? fmtBRL(g.total) : <span className="text-xs font-semibold text-steel-400">sem valor</span>}
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
        {g.customer?.phone && (
          <button type="button" onClick={() => h.onWa(g)} className="inline-flex items-center gap-1 text-ofc-caption font-semibold text-ofc-text hover:underline min-h-[32px]"><MessageCircle className="w-3.5 h-3.5" aria-hidden />WhatsApp</button>
        )}
        {h.canOpenOs && <Link to={newOsForClient(g)} className="inline-flex items-center gap-1 text-ofc-caption font-semibold text-ofc-text hover:underline min-h-[32px]"><Plus className="w-3.5 h-3.5" aria-hidden />Nova OS com tudo</Link>}
      </div>
    </div>
  );
}

/** Linha da lista (etapa "Lembrar depois"): um cliente por linha */
export function ClientRow({ g, h }: { g: ClientRecs; h: RecHandlers }) {
  return (
    <li className="px-4 py-3 flex flex-col lg:flex-row lg:items-start gap-3 lg:gap-6">
      <div className="lg:w-64 shrink-0 space-y-1">
        <div className="text-sm font-semibold truncate">{g.customer?.full_name ?? 'Cliente avulso'}</div>
        <div className="text-[11px] text-steel-400 truncate">{g.cars.join(' · ') || 'Veículo não informado'}</div>
        <RemindBadge remind={g.nextRemind} />
      </div>
      <div className="flex-1 min-w-0"><Items g={g} h={h} /></div>
      <div className="lg:text-right shrink-0">
        <div className="text-sm font-bold">{g.total > 0 ? fmtBRL(g.total) : <span className="text-xs text-steel-400">sem valor</span>}</div>
        <div className="mt-2 flex flex-wrap lg:justify-end gap-2">
          {g.customer?.phone && <Button size="sm" icon={MessageCircle} onClick={() => h.onWa(g)}>WhatsApp</Button>}
          {h.canOpenOs && <Link to={newOsForClient(g)} className={buttonClass('primary', 'sm')}>Nova OS com tudo</Link>}
        </div>
      </div>
    </li>
  );
}
