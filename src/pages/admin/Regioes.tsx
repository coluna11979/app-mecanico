import { useEffect, useState } from 'react';
import AdminLayout from '@/components/layout/AdminLayout';
import { RegionBreakdown, type RegionRow } from '@/components/admin/RegionBreakdown';
import { fetchAll } from '@/lib/fetchAll';
import { supabase } from '@/lib/supabase';

type DbRow = {
  profile_id: string; cep: string | null; neighborhood: string | null; city: string | null; state: string | null;
  profile: { full_name: string; status: string };
};

const FILTERS = [
  { key: 'all',             label: 'Todos' },
  { key: 'approved',        label: 'Aprovados' },
  { key: 'pending',         label: 'Novos' },
  { key: 'under_review',    label: 'Em análise' },
  { key: 'awaiting_region', label: 'Aguardando região' },
  { key: 'rejected',        label: 'Rejeitados' },
];

export default function AdminRegioes() {
  const [rows, setRows] = useState<RegionRow[]>([]);
  const [status, setStatus] = useState('all');
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetchAll<DbRow>((from, to) => supabase
      .from('mechanics')
      .select('profile_id, cep, neighborhood, city, state, profile:profiles!inner(full_name, status)')
      .eq('profile.role', 'mechanic')
      .order('id')
      .range(from, to) as unknown as PromiseLike<{ data: DbRow[] | null; error: unknown }>,
    ).then(({ data, error }) => {
      setFailed(!!error);
      setRows(data.map(({ profile, profile_id, ...addr }) => ({
        ...addr, id: profile_id, name: profile.full_name, status: profile.status,
      })));
      setLoading(false);
    });
  }, []);

  const shown = status === 'all' ? rows : rows.filter(r => r.status === status);

  return (
    <AdminLayout>
      <h1 className="text-2xl lg:text-3xl font-bold tracking-tight mb-1">Mecânicos por região</h1>
      <p className="text-steel-500 text-sm mb-4">
        Toque na região para ver os bairros, e no bairro para ver os mecânicos. A zona vem do CEP.
      </p>

      <div className="flex gap-1 bg-steel-100 rounded-xl p-1 mb-4 overflow-x-auto">
        {FILTERS.map(f => (
          <button key={f.key} type="button" onClick={() => setStatus(f.key)} aria-pressed={status === f.key}
            className={`px-3 min-h-[40px] rounded-lg text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
              status === f.key ? 'bg-white shadow text-steel-900' : 'text-steel-500 hover:text-steel-700'
            }`}>
            <span>{f.label}</span>
            <span className="tabular-nums">{f.key === 'all' ? rows.length : rows.filter(r => r.status === f.key).length}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3">{[1, 2, 3].map(i => <div key={i} className="card h-20 animate-pulse bg-steel-100" />)}</div>
      ) : failed ? (
        <div className="card p-8 text-center text-steel-600">Não foi possível carregar os mecânicos. Atualize a página.</div>
      ) : (
        <RegionBreakdown rows={shown} />
      )}
    </AdminLayout>
  );
}
