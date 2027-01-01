/** Peças comuns das listas do admin: mesmo nome e mesma cor de status em todas as telas. */
import type { QueueStatus } from '@/lib/approvalQueue';
import { timeAgo, isRecent } from '@/lib/relativeTime';

export const CHIP = 'inline-flex items-center gap-1 h-6 px-2 rounded-ofc text-ofc-caption font-semibold whitespace-nowrap';
export const FIELD = 'h-11 sm:h-9 rounded-ofc border border-ofc-line-strong bg-ofc-surface text-base sm:text-ofc-body text-ofc-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ofc-primary';

export const PROFILE_STATUS: Record<QueueStatus, { label: string; cls: string }> = {
  pending:         { label: 'Novo',              cls: 'bg-ofc-warning-soft text-ofc-warning' },
  under_review:    { label: 'Em análise',        cls: 'bg-ofc-info-soft text-ofc-info' },
  awaiting_docs:   { label: 'Aguardando documentação', cls: 'bg-ofc-warning-soft text-ofc-warning' },
  complete:        { label: 'Aguardando aprovação', cls: 'bg-ofc-success-soft text-ofc-success' },
  approved:        { label: 'Aprovado',          cls: 'bg-ofc-success-soft text-ofc-success' },
  rejected:        { label: 'Rejeitado',         cls: 'bg-ofc-danger-soft text-ofc-danger' },
  awaiting_region: { label: 'Aguardando região', cls: 'bg-ofc-muted text-ofc-text-2' },
};

export function StatusTag({ status }: { status: QueueStatus }) {
  const s = PROFILE_STATUS[status];
  return <span className={`${CHIP} ${s?.cls ?? 'bg-ofc-muted text-ofc-text-2'}`}>{s?.label ?? status}</span>;
}

/** Abas de situação numa fileira só (rola na horizontal) */
export function Tabs<K extends string>({ tabs, value, onChange }: {
  tabs: { key: K; label: string; count?: number; attention?: boolean }[];
  value: K; onChange: (k: K) => void;
}) {
  return (
    <div role="tablist" className="ofc-scroll flex gap-5 overflow-x-auto overflow-y-hidden border-b border-ofc-line">
      {tabs.map(t => (
        <button key={t.key} type="button" role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={`flex items-center gap-2 h-11 shrink-0 whitespace-nowrap border-b-2 -mb-px text-ofc-body font-semibold ${
            value === t.key ? 'border-ofc-navy text-ofc-text' : 'border-transparent text-ofc-text-3 hover:text-ofc-text'
          }`}>
          {t.label}
          {!!t.count && (
            <span className={`rounded-full px-1.5 min-w-[20px] text-center text-ofc-label font-bold tabular-nums ${
              t.attention ? 'bg-ofc-warning-soft text-ofc-warning' : 'bg-ofc-muted text-ofc-text-2'
            }`}>{t.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function LocationCell({ cep, neighborhood, city, state }: {
  cep: string | null; neighborhood: string | null; city: string | null; state: string | null;
}) {
  const parts: string[] = [];
  if (neighborhood) parts.push(neighborhood);
  if (city) parts.push(state ? `${city}/${state}` : city);
  const main = parts.join(' · ');
  if (!main && !cep) return <span className="text-ofc-text-3">—</span>;
  return (
    <span className="inline-flex flex-col">
      {main && <span>{main}</span>}
      {cep && <span className="text-ofc-caption text-ofc-text-3 tabular-nums">{cep}</span>}
    </span>
  );
}

export function LastSeen({ iso }: { iso: string | null }) {
  const recent = isRecent(iso);
  return (
    <span className={`inline-flex items-center gap-1.5 text-ofc-caption whitespace-nowrap ${recent ? 'text-ofc-success font-semibold' : 'text-ofc-text-3'}`}>
      {recent && <span className="h-1.5 w-1.5 rounded-full bg-ofc-success" />}
      {timeAgo(iso)}
    </span>
  );
}
