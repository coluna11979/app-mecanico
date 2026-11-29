import { useState } from 'react';
import type { ServiceExecuted } from '@/lib/serviceCatalog';
import { fmtBRL } from '@/components/os/osHelpers';

/** Linha "Outros serviços (n)": clica e abre a lista dos serviços que ela junta */
export default function OthersServices({ row, total }: { row: ServiceExecuted; total: number }) {
  const [open, setOpen] = useState(false);
  const pct = (v: number) => Math.round(total ? (v / total) * 100 : 0);
  return (
    <div className="mb-3.5">
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open}
        className="w-full text-left rounded-lg -mx-2 px-2 py-1 hover:bg-steel-50">
        <div className="flex items-start justify-between gap-3">
          <span className="text-sm text-steel-700 leading-snug min-w-0">
            <span className={`inline-block text-steel-400 text-xs mr-1.5 transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
            {row.name} <span className="text-[11px] font-semibold text-brand-600">{open ? 'ocultar' : 'ver todos'}</span>
          </span>
          <span className="text-sm font-bold shrink-0 tabular-nums">{fmtBRL(row.revenue)}</span>
        </div>
        <div className="flex items-center gap-2 mt-1.5">
          <div className="h-2 rounded-full bg-steel-100 overflow-hidden flex-1">
            <div className="h-full rounded-full bg-brand-500" style={{ width: `${pct(row.revenue)}%` }} />
          </div>
          <span className="text-[11px] font-semibold text-steel-500 w-9 text-right tabular-nums">{pct(row.revenue)}%</span>
        </div>
      </button>
      {open && (
        <div className="mt-2 ml-1 pl-3 border-l-2 border-steel-100">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-steel-500 text-left">
                <th className="font-bold py-1.5">Serviço</th>
                <th className="font-bold py-1.5 text-right">Qtd.</th>
                <th className="font-bold py-1.5 text-right">Valor</th>
                <th className="font-bold py-1.5 text-right w-10">%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-steel-100">
              {(row.children ?? []).map(c => (
                <tr key={c.name}>
                  <td className="py-1.5 pr-2 text-steel-700 break-words">{c.name}</td>
                  <td className="py-1.5 text-right tabular-nums text-steel-500">{c.orders}</td>
                  <td className="py-1.5 text-right tabular-nums font-semibold">{fmtBRL(c.revenue)}</td>
                  <td className="py-1.5 text-right tabular-nums text-steel-500">{pct(c.revenue)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
