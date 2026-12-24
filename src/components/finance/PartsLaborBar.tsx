/** Divisão geral peças × mão de obra dentro dos serviços (fecha sempre em 100%) */
export default function PartsLaborBar({ partsPct }: { partsPct: number }) {
  const labor = 100 - partsPct;
  return (
    <div className="mt-4 pt-3 border-t border-ofc-line">
      <div className="text-[11px] font-semibold text-ofc-text-3 mb-1.5">Dentro dos serviços</div>
      <div className="flex h-2.5 rounded-full overflow-hidden bg-ofc-muted">
        <div className="bg-ofc-line-strong" style={{ width: `${partsPct}%` }} />
        <div className="bg-ofc-navy" style={{ width: `${labor}%` }} />
      </div>
      <div className="flex justify-between text-xs mt-1.5 text-ofc-text-2">
        <span className="flex items-center gap-1.5"><i className="w-2 h-2 rounded-sm bg-ofc-line-strong inline-block" />Peças <strong>{partsPct}%</strong></span>
        <span className="flex items-center gap-1.5"><i className="w-2 h-2 rounded-sm bg-ofc-navy inline-block" />Mão de obra <strong>{labor}%</strong></span>
      </div>
    </div>
  );
}
