import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx } from './cx';

export function Card({ title, action, children, className }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc p-4', className)}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 mb-3">
          {title && <h2 className="text-ofc-section font-semibold text-ofc-text">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

/** Número de resumo. Cor só quando o número pede ação (warning/danger). */
export function Stat({ label, value, hint, icon: Icon, tone }: {
  label: string; value: string; hint?: string; icon?: LucideIcon; tone?: 'warning' | 'danger';
}) {
  return (
    <div className="bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc p-4 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <p className="text-ofc-body font-medium text-ofc-text-2 truncate">{label}</p>
        {Icon && <Icon className="w-4 h-4 shrink-0 text-ofc-text-3" aria-hidden />}
      </div>
      <p className={cx('mt-2 text-ofc-number font-bold tabular-nums', tone === 'danger' ? 'text-ofc-danger' : tone === 'warning' ? 'text-ofc-warning' : 'text-ofc-text')}>{value}</p>
      {hint && <p className="text-ofc-caption text-ofc-text-3 mt-0.5">{hint}</p>}
    </div>
  );
}
