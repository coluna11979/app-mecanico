import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import AdminLayout from '@/components/layout/AdminLayout';
import { RegionBreakdown, type RegionKind, type RegionRow } from '@/components/admin/RegionBreakdown';
import { RegionMatch } from '@/components/admin/RegionMatch';
import { googleMapsLink } from '@/lib/googleLink';
import { DateFilter } from '@/components/admin/DateFilter';
import { Tabs } from '@/components/admin/ui';
import { PageHeader, ListSkeleton, EmptyState } from '@/components/oficina-ui';
import { ANY_DATE, dateRangeOf, inDateRange, type DateFilterValue } from '@/lib/dateRange';
import { MATCH_KM, servedBy } from '@/lib/regionMatch';
import { useLocatedRows } from '@/lib/useLocatedRows';
import { fetchAll } from '@/lib/fetchAll';
import { supabase } from '@/lib/supabase';

type DbRow = {
  id: string; profile_id: string; business_name?: string;
  address?: string | null; number?: string | null; google_review_url?: string | null;
  vehicle_types: string[] | null; lat?: number | null; lng?: number | null;
  cep: string | null; neighborhood: string | null; city: string | null; state: string | null;
  profile: { full_name: string; phone: string | null; status: string; created_at: string };
};

const FILTERS = [
  { key: 'all',             label: 'Todos' },
  { key: 'approved',        label: 'Aprovados' },
  { key: 'pending',         label: 'Novos' },
  { key: 'under_review',    label: 'Em análise' },
  { key: 'awaiting_region', label: 'Aguardando região' },
  { key: 'rejected',        label: 'Rejeitados' },
];

type View = RegionKind | 'match';
const VIEWS: { key: View; label: string; param: string | null }[] = [
  { key: 'mechanic', label: 'Mecânicos',  param: null },
  { key: 'workshop', label: 'Oficinas',   param: 'oficinas' },
  { key: 'match',    label: 'Cruzamento', param: 'cruzamento' },
];

async function loadRows(kind: RegionKind): Promise<{ rows: RegionRow[]; error: unknown }> {
  const base = 'id, profile_id, vehicle_types, cep, neighborhood, city, state, profile:profiles!inner(full_name, phone, status, created_at)';
  const { data, error } = await fetchAll<DbRow>((from, to) => (
    kind === 'mechanic'
      ? supabase.from('mechanics').select(base).eq('profile.role', 'mechanic').order('id').range(from, to)
      : supabase.from('workshops').select(`business_name, address, number, google_review_url, lat, lng, ${base}`).order('id').range(from, to)
  ) as unknown as PromiseLike<{ data: DbRow[] | null; error: unknown }>);
  return {
    error,
    rows: data.map(r => ({
      id: r.id, profileId: r.profile_id, name: r.business_name ?? r.profile.full_name, status: r.profile.status,
      createdAt: r.profile.created_at, phone: r.profile.phone, ownerName: r.profile.full_name,
      googleUrl: r.business_name ? googleMapsLink({ ...r, business_name: r.business_name }) : null,
      cep: r.cep, neighborhood: r.neighborhood, city: r.city, state: r.state,
      vehicleTypes: r.vehicle_types ?? [], lat: r.lat ?? null, lng: r.lng ?? null,
    })),
  };
}

export default function AdminRegioes() {
  const [data, setData] = useState<Record<RegionKind, RegionRow[]>>({ mechanic: [], workshop: [] });
  const [params, setParams] = useSearchParams();
  const view: View = VIEWS.find(v => v.param === params.get('tipo'))?.key ?? 'mechanic';
  const kind: RegionKind = view === 'workshop' ? 'workshop' : 'mechanic';
  const [status, setStatus] = useState('all');
  const [dateFilter, setDateFilter] = useState<DateFilterValue>(ANY_DATE);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    Promise.all([loadRows('mechanic'), loadRows('workshop')]).then(([m, w]) => {
      setFailed(!!m.error || !!w.error);
      setData({ mechanic: m.rows, workshop: w.rows });
      setLoading(false);
    });
  }, []);

  const { located, failed: cepsFailed } = useLocatedRows(data.workshop, data.mechanic, !loading && view !== 'mechanic');
  const served = useMemo(() => located && servedBy(located.workshops, located.mechanics), [located]);

  // A data vale para as contagens também; o cruzamento usa sempre todos os cadastros
  const range = dateRangeOf(dateFilter);
  const dated = (k: RegionKind) => data[k].filter(r => inDateRange(r.createdAt, range));
  const rows = dated(kind);
  const shown = status === 'all' ? rows : rows.filter(r => r.status === status);

  return (
    <AdminLayout>
      <div className="space-y-4 mb-4">
        <PageHeader
          title="Cadastros por região"
          subtitle={view === 'match'
            ? 'Quais mecânicos podem atender cada oficina, por distância e tipo de veículo.'
            : 'Toque na região para ver os bairros, e no bairro para ver os nomes. A zona vem do CEP.'}
        />

        <Tabs value={view}
          onChange={v => { const p = VIEWS.find(x => x.key === v)!.param; setParams(p ? { tipo: p } : {}, { replace: true }); }}
          tabs={VIEWS.map(k => ({ key: k.key, label: k.label, count: k.key === 'match' || loading ? undefined : (view === 'match' ? data[k.key] : dated(k.key)).length }))} />

        {view !== 'match' && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <select aria-label="Situação" value={status} onChange={e => setStatus(e.target.value)}
              className="h-11 sm:h-9 rounded-ofc border border-ofc-line-strong bg-ofc-surface pl-3 pr-8 text-base sm:text-ofc-body text-ofc-text">
              {FILTERS.map(f => <option key={f.key} value={f.key}>{f.label} ({f.key === 'all' ? rows.length : rows.filter(r => r.status === f.key).length})</option>)}
            </select>
            <DateFilter value={dateFilter} onChange={setDateFilter} />
          </div>
        )}
      </div>

      {loading ? (
        <ListSkeleton />
      ) : failed ? (
        <EmptyState title="Não foi possível carregar os cadastros" description="Atualize a página." />
      ) : view === 'match' ? (
        <RegionMatch located={located} failed={cepsFailed} />
      ) : (
        <>
          {kind === 'workshop' && (
            <p className="text-xs text-ofc-text-3 mb-3">
              Pode atender = mecânico a até {MATCH_KM} km (linha reta) de pelo menos uma oficina dali, com o mesmo tipo de veículo.
              Cada mecânico conta uma vez; rejeitados ficam de fora.
              {cepsFailed > 0 && <span className="text-ofc-danger"> {cepsFailed} CEPs não foram localizados agora. Atualize a página para tentar de novo.</span>}
            </p>
          )}
          <RegionBreakdown key={kind} rows={shown} kind={kind} served={kind === 'workshop' ? served : undefined} />
        </>
      )}
    </AdminLayout>
  );
}
