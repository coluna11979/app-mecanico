import { FormEvent, useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/ui/Toast';
import type { ServiceRecommendation } from '@/types/database';

/**
 * Serviços recomendados para o futuro deste cliente (pendentes).
 * Base da reativação: é o serviço que o cliente já sabe que precisa fazer.
 */
export default function Recommendations({ workshopId, customerId, vehicleId, osId, refreshKey, onAddToOs }: {
  workshopId: string;
  customerId: string;
  vehicleId: string | null;
  /** OS de onde veio a recomendação (null quando anotada direto na ficha do cliente) */
  osId?: string | null;
  /** Muda de valor para recarregar a lista (ex.: uma recomendação virou item da OS) */
  refreshKey?: number;
  /** Quando informado, cada recomendação ganha "Incluir na OS" (vira item desta OS) */
  onAddToOs?: (r: ServiceRecommendation) => void;
}) {
  const [list, setList]     = useState<ServiceRecommendation[]>([]);
  const [adding, setAdding] = useState(false);
  const [text, setText]     = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase.from('service_recommendations').select('*')
      .eq('customer_id', customerId).eq('status', 'pending')
      .order('recommended_at', { ascending: false });
    setList((data as ServiceRecommendation[]) ?? []);
  }, [customerId]);

  useEffect(() => { load(); }, [load, refreshKey]);

  async function setStatus(r: ServiceRecommendation, status: 'done' | 'dismissed') {
    const { error } = await supabase.from('service_recommendations').update({ status }).eq('id', r.id);
    if (error) { toast.error('Erro: ' + error.message); return; }
    setList(l => l.filter(x => x.id !== r.id));
    toast.success(status === 'done' ? 'Marcada como feita' : 'Recomendação descartada');
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    const description = text.trim();
    if (!description) return;
    setSaving(true);
    const { error } = await supabase.from('service_recommendations').insert({
      workshop_id: workshopId, customer_id: customerId, vehicle_id: vehicleId,
      service_order_id: osId ?? null, description, source: 'app',
    });
    setSaving(false);
    if (error) { toast.error('Erro: ' + error.message); return; }
    setText(''); setAdding(false);
    load();
  }

  return (
    <div className="card">
      <div className="flex items-center justify-between mb-2">
        <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest">Recomendado para o futuro</div>
        {!adding && (
          <button onClick={() => setAdding(true)} className="text-xs text-ofc-info font-semibold hover:underline">+ Adicionar</button>
        )}
      </div>

      {list.length === 0 && !adding && (
        <p className="text-sm text-ofc-text-3">Nenhuma recomendação pendente.</p>
      )}

      <ul className="space-y-2">
        {list.map(r => (
          <li key={r.id} className="bg-ofc-warning-soft border border-ofc-warning/30 rounded-ofc px-3 py-2">
            <div className="text-sm font-medium text-ofc-text">{r.description}</div>
            <div className="flex items-center justify-between mt-1">
              <span className="text-[11px] text-ofc-text-3">
                desde {new Date(r.recommended_at).toLocaleDateString('pt-BR')}
                {r.vehicle_id && vehicleId && r.vehicle_id !== vehicleId && ' · outro veículo'}
              </span>
              <span className="flex flex-wrap justify-end gap-x-3 gap-y-1">
                {onAddToOs && (
                  <button onClick={() => onAddToOs(r)} className="text-[11px] font-bold text-ofc-info hover:underline min-h-[28px]">Incluir na OS</button>
                )}
                <button onClick={() => setStatus(r, 'done')} className="text-[11px] font-semibold text-ofc-success hover:underline">Feito</button>
                <button onClick={() => setStatus(r, 'dismissed')} className="text-[11px] text-ofc-text-3 hover:text-ofc-danger">Descartar</button>
              </span>
            </div>
          </li>
        ))}
      </ul>

      {adding && (
        <form onSubmit={add} className="mt-2 space-y-2">
          <input className="input !py-2 text-sm" autoFocus placeholder="Ex.: Trocar pastilhas em 5.000 km"
            value={text} onChange={e => setText(e.target.value)} />
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={() => { setAdding(false); setText(''); }} className="btn-ghost text-xs !py-1.5">Cancelar</button>
            <button className="btn-primary text-xs !py-1.5" disabled={saving || !text.trim()}>{saving ? '…' : 'Salvar'}</button>
          </div>
        </form>
      )}
    </div>
  );
}
