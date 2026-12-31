import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import AdminLayout from '@/components/layout/AdminLayout';
import { DownloadList, RegionBreakdown, type RegionKind, type RegionRow } from '@/components/admin/RegionBreakdown';
import { RegionMatch } from '@/components/admin/RegionMatch';
import { googleMapsLink } from '@/lib/googleLink';
import { DateFilter } from '@/components/admin/DateFilter';
import { MultiSelectFilter } from '@/components/admin/ListFilters';
import { FIELD, Tabs } from '@/components/admin/ui';
import { Button, PageHeader, ListSkeleton, EmptyState } from '@/components/oficina-ui';
import { ANY_DATE, dateRangeOf, inDateRange, type DateFilterValue } from '@/lib/dateRange';
import { MATCH_KM, servedBy } from '@/lib/regionMatch';
import { normPlace } from '@/lib/regions';
import { STRUCTURE_RATINGS, useStructureRatings } from '@/lib/structureRating';
import { useLocatedRows } from '@/lib/useLocatedRows';
import { parseReferences } from '@/lib/workReference';
import { fetchAll } from '@/lib/fetchAll';
import { supabase } from '@/lib/supabase';

type DbRow = {
  id: string; profile_id: string; business_name?: string; work_reference?: string | null;
  address?: string | null; number?: string | null; google_review_url?: string | null;
  vehicle_types: string[] | null; lat?: number | null; lng?: number | null;
  cep: string | null; neighborhood: string | null; city: string | null; state: string | null;
  profile: { full_name: string; phone: string | null; status: string; created_at: string };
};

const FILTERS = [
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
      ? supabase.from('mechanics_private').select(`work_reference, ${base}`).eq('profile.role', 'mechanic').order('id').range(from, to)
      : supabase.from('workshops').select(`business_name, address, number, google_review_url, lat, lng, ${base}`).order('id').range(from, to)
  ) as unknown as PromiseLike<{ data: DbRow[] | null; error: unknown }>);
  return {
    error,
    rows: data.map(r => ({
      id: r.id, profileId: r.profile_id, name: r.business_name ?? r.profile.full_name, status: r.profile.status,
      createdAt: r.profile.created_at, phone: r.profile.phone, ownerName: r.profile.full_name,
      googleUrl: r.business_name ? googleMapsLink({ ...r, business_name: r.business_name }) : null,
      refs: parseReferences(r.work_reference, r.profile.phone),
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
  const [status, setStatus] = useState<string[]>([]); // vazio = todas
  const [search, setSearch] = useState('');
  const [structureFilter, setStructureFilter] = useState<string[]>([]); // vazio = todas
  const { ratings, failed: ratingsFailed, rate } = useStructureRatings();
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

  // Data e busca valem para as contagens também; o cruzamento usa sempre todos os cadastros
  const range = dateRangeOf(dateFilter);
  const q = normPlace(search);
  const searching = q.length >= 2;
  const dated = (k: RegionKind) => data[k].filter(r => inDateRange(r.createdAt, range)
    && (!searching || [r.name, r.ownerName, r.neighborhood, r.city].some(v => normPlace(v).includes(q))));
  const rows = dated(kind);
  const otherKind: RegionKind = kind === 'mechanic' ? 'workshop' : 'mechanic';
  const inOther = searching ? dated(otherKind).length : 0;
  const goTo = (v: View) => { const p = VIEWS.find(x => x.key === v)!.param; setParams(p ? { tipo: p } : {}, { replace: true }); };
  const byStatus = status.length === 0 ? rows : rows.filter(r => status.includes(r.status));
  const inStructure = (key: string) => byStatus.filter(r => (ratings?.[r.id] ?? 'none') === key);
  const structureOptions = [...STRUCTURE_RATINGS.map(r => ({ key: r.key as string, label: r.label })), { key: 'none', label: 'Sem qualificação' }]
    .map(o => ({ ...o, count: inStructure(o.key).length }));
  const filterLabel = structureFilter.length === 0 ? undefined
    : structureOptions.filter(o => structureFilter.includes(o.key)).map(o => o.label).join(', ');
  const shown = kind === 'workshop' && ratings && structureFilter.length > 0
    ? byStatus.filter(r => structureFilter.includes(ratings[r.id] ?? 'none')) : byStatus;
  const applyLabel = `Mostrar ${shown.length} ${kind === 'workshop' ? 'oficina' : 'mecânico'}${shown.length === 1 ? '' : 's'}`;

  return (
    <AdminLayout>
      <div className="space-y-4 mb-4">
        <PageHeader
          title="Cadastros por região"
          subtitle={view === 'match'
            ? 'Quais mecânicos podem atender cada oficina, por distância e tipo de veículo.'
            : 'Escolha a região para ver os bairros e os nomes. A zona vem do CEP.'}
          actions={view !== 'match' && !loading && !failed && shown.length > 0
            ? <DownloadList rows={shown} kind={kind} label="todas as regiões" text={`Baixar todas (${shown.length})`}
                ratings={kind === 'workshop' && ratings ? ratings : undefined} suffix={kind === 'workshop' ? filterLabel : undefined} />
            : undefined}
        />

        <Tabs value={view}
          onChange={goTo}
          tabs={VIEWS.map(k => ({ key: k.key, label: k.label, count: k.key === 'match' || loading ? undefined : (view === 'match' ? data[k.key] : dated(k.key)).length }))} />

        {view !== 'match' && (
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
            <label className="relative block sm:w-72">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ofc-text-3" aria-hidden />
              <input type="search" aria-label="Buscar por nome, bairro ou cidade" className={`${FIELD} w-full pl-9 pr-3`}
                placeholder="Buscar por nome, bairro ou cidade" value={search} onChange={e => setSearch(e.target.value)} />
            </label>
            <MultiSelectFilter label="Situação" selected={status} onChange={setStatus} applyLabel={applyLabel}
              options={FILTERS.map(f => ({ ...f, count: rows.filter(r => r.status === f.key).length }))} />
            {kind === 'workshop' && ratings && (
              <MultiSelectFilter label="Estrutura" options={structureOptions} selected={structureFilter} onChange={setStructureFilter}
                applyLabel={applyLabel} />
            )}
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
              {ratingsFailed && <span className="text-ofc-danger"> A qualificação da estrutura não carregou. Atualize a página.</span>}
              {cepsFailed > 0 && <span className="text-ofc-danger"> {cepsFailed} CEPs não foram localizados agora. Atualize a página para tentar de novo.</span>}
            </p>
          )}
          {inOther > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-ofc-body text-ofc-text-2">
              <span>
                {otherKind === 'workshop'
                  ? `${inOther} ${inOther === 1 ? 'oficina encontrada' : 'oficinas encontradas'} com essa busca`
                  : `${inOther} ${inOther === 1 ? 'mecânico encontrado' : 'mecânicos encontrados'} com essa busca`}
              </span>
              <Button size="sm" onClick={() => { setStatus([]); setStructureFilter([]); goTo(otherKind); }}>{otherKind === 'workshop' ? 'Ver oficinas' : 'Ver mecânicos'}</Button>
            </div>
          )}
          <RegionBreakdown key={kind} rows={shown} kind={kind} expandAll={searching} served={kind === 'workshop' ? served : undefined}
            structure={kind === 'workshop' && ratings ? { ratings, rate, filterLabel } : undefined} />
        </>
      )}
    </AdminLayout>
  );
}
