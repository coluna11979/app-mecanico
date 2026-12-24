import { cx } from '@/components/oficina-ui/cx';

/** Placa sóbria para listas e quadro (a placa com faixa azul continua nas outras telas) */
export default function Plate({ plate, className }: { plate?: string | null; className?: string }) {
  const clean = (plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return (
    <span className={cx('inline-flex items-center justify-center h-6 min-w-[82px] px-1.5 rounded-md border border-ofc-line-strong bg-ofc-surface font-mono text-[13px] font-bold tracking-wide text-ofc-text whitespace-nowrap', className)}>
      {clean || 'S/ PLACA'}
    </span>
  );
}
