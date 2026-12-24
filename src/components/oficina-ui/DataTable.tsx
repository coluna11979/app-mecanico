import type { ReactNode } from 'react';
import { cx, FOCUS } from './cx';

export type Column<T> = {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** 'right' para dinheiro e quantidades (dígitos alinhados) */
  align?: 'left' | 'right';
};

/** Tabela no computador, cartões no celular. A 1ª coluna é o título do cartão. */
export function DataTable<T>({ columns, rows, rowKey, onRowClick }: {
  columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; onRowClick?: (row: T) => void;
}) {
  const click = (row: T) => onRowClick && {
    onClick: () => onRowClick(row),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(row); },
    tabIndex: 0,
  };
  const [first, ...rest] = columns;
  return (
    <div className="bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc overflow-hidden">
      <table className="hidden md:table w-full text-ofc-body">
        <thead className="bg-ofc-muted/60 border-b border-ofc-line">
          <tr>
            {columns.map(c => (
              <th key={c.key} scope="col" className={cx('px-4 py-2.5 text-ofc-label font-semibold uppercase text-ofc-text-3', c.align === 'right' ? 'text-right' : 'text-left')}>{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-ofc-line">
          {rows.map(row => (
            <tr key={rowKey(row)} {...click(row)} className={cx('hover:bg-ofc-muted/50', onRowClick && cx('cursor-pointer', FOCUS))}>
              {columns.map(c => (
                <td key={c.key} className={cx('px-4 py-3 text-ofc-text', c.align === 'right' && 'text-right tabular-nums font-medium')}>{c.render(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="md:hidden divide-y divide-ofc-line">
        {rows.map(row => (
          <li key={rowKey(row)} {...click(row)} className={cx('p-4', onRowClick && cx('cursor-pointer active:bg-ofc-muted', FOCUS))}>
            <div className="text-ofc-body font-semibold text-ofc-text">{first.render(row)}</div>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-ofc-body">
              {rest.map(c => (
                <div key={c.key} className="contents">
                  <dt className="text-ofc-text-3">{c.header}</dt>
                  <dd className={cx('justify-self-end text-right text-ofc-text', c.align === 'right' && 'tabular-nums font-medium')}>{c.render(row)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
