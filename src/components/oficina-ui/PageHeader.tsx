import type { ReactNode } from 'react';

/**
 * Cabeçalho de toda tela da oficina: título, subtítulo curto e ações à direita (a principal por último).
 * Botões e links nas ações ganham o visual padrão pela classe .ofc-actions.
 */
export function PageHeader({ title, subtitle, eyebrow, actions }: {
  title: ReactNode; subtitle?: ReactNode; eyebrow?: ReactNode; actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col sm:flex-row sm:flex-wrap sm:items-end justify-between gap-3">
      <div className="min-w-0 sm:flex-1 sm:basis-72">
        {eyebrow && <div className="text-ofc-caption text-ofc-text-3">{eyebrow}</div>}
        <h1 className="text-ofc-title font-bold text-ofc-text">{title}</h1>
        {subtitle && <div className="text-ofc-body text-ofc-text-3 mt-0.5 max-w-3xl">{subtitle}</div>}
      </div>
      {actions && <div className="ofc-actions flex flex-wrap items-end gap-2 sm:ml-auto sm:justify-end">{actions}</div>}
    </header>
  );
}
