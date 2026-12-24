import type { ReactNode } from 'react';
import { CircleAlert, Inbox, RotateCw, type LucideIcon } from 'lucide-react';
import { Button } from './Button';
import { cx } from './cx';

function Box({ icon: Icon, iconClass, title, description, children, role }: {
  icon: LucideIcon; iconClass: string; title: string; description?: string; children?: ReactNode; role?: 'alert';
}) {
  return (
    <div role={role} className="bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc px-6 py-10 flex flex-col items-center text-center">
      <span className={cx('grid place-items-center w-11 h-11 rounded-full', iconClass)}><Icon className="w-5 h-5" aria-hidden /></span>
      <p className="mt-3 text-ofc-section font-semibold text-ofc-text">{title}</p>
      {description && <p className="mt-1 max-w-sm text-ofc-body text-ofc-text-3">{description}</p>}
      {children && <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

export function EmptyState({ icon = Inbox, title, description, action }: { icon?: LucideIcon; title: string; description?: string; action?: ReactNode }) {
  return <Box icon={icon} iconClass="bg-ofc-muted text-ofc-text-2" title={title} description={description}>{action}</Box>;
}

export function ErrorState({ title = 'Não foi possível carregar', description = 'Verifique a internet e tente de novo.', onRetry }: {
  title?: string; description?: string; onRetry: () => void;
}) {
  return (
    <Box role="alert" icon={CircleAlert} iconClass="bg-ofc-danger-soft text-ofc-danger" title={title} description={description}>
      <Button icon={RotateCw} onClick={onRetry}>Tentar de novo</Button>
    </Box>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('ofc-skeleton rounded-ofc', className)} />;
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Carregando" className="bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc divide-y divide-ofc-line">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 py-3.5">
          <Skeleton className="h-8 w-20 shrink-0" />
          <div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-2/5" /><Skeleton className="h-3 w-1/4" /></div>
          <Skeleton className="h-4 w-20 shrink-0" />
        </div>
      ))}
    </div>
  );
}
