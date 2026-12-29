import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';
import { Search } from 'lucide-react';
import { PageHeader, DataTable, EmptyState, type Column } from '@/components/oficina-ui';
import { FIELD, LastSeen, LocationCell, StatusTag, Tabs } from '@/components/admin/ui';
import type { Workshop, Profile } from '@/types/database';

type Row = Workshop & { profile: Profile };

type StatusFilter = 'all' | 'approved' | 'pending' | 'under_review' | 'awaiting_region' | 'rejected';
const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'all',             label: 'Todas' },
  { key: 'approved',        label: 'Aprovados' },
  { key: 'pending',         label: 'Novos' },
  { key: 'under_review',    label: 'Em análise' },
  { key: 'awaiting_region', label: 'Aguardando região' },
  { key: 'rejected',        label: 'Rejeitados' },
];

export default function AdminWorkshops() {
  const nav = useNavigate();
  const [rows, setRows] = useState<Row[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  useEffect(() => {
    supabase
      .from('workshops')
      .select('*, profile:profiles!inner(*)')
      .order('created_at', { ascending: false })
      .then(({ data }) => setRows((data as unknown as Row[]) ?? []));
  }, []);

  const filtered = rows.filter(r => {
    if (statusFilter !== 'all' && r.profile.status !== statusFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const hay = [
      r.business_name, r.cnpj,
      r.city, r.neighborhood, r.cep, r.state,
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  });

  const statusCounts = STATUS_FILTERS.reduce((acc, f) => {
    acc[f.key] = f.key === 'all' ? rows.length : rows.filter(r => r.profile.status === f.key).length;
    return acc;
  }, {} as Record<StatusFilter, number>);

  return (
    <AdminLayout>
      <div className="space-y-4">
        <PageHeader title="Oficinas" subtitle={`${rows.length} cadastradas`} />

        <Tabs value={statusFilter} onChange={setStatusFilter}
          tabs={STATUS_FILTERS.map(f => ({ ...f, count: statusCounts[f.key] }))} />

        <label className="relative block max-w-xl">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ofc-text-3" aria-hidden />
          <input type="search" aria-label="Buscar oficina" className={`${FIELD} w-full pl-9 pr-3`}
            placeholder="Buscar por nome, CNPJ, cidade, bairro ou CEP" value={search} onChange={e => setSearch(e.target.value)} />
        </label>

        {filtered.length === 0
          ? <EmptyState title="Nenhuma oficina encontrada" />
          : <div className="adm-table"><DataTable columns={COLUMNS} rows={filtered} rowKey={r => r.id} onRowClick={r => nav(`/admin/usuario/${r.profile_id}?oficina=${r.id}`)} /></div>}
      </div>
    </AdminLayout>
  );
}

const COLUMNS: Column<Row>[] = [
  { key: 'name', header: 'Nome', render: r => (
    <span className="block min-w-0">
      <Link to={`/admin/usuario/${r.profile_id}?oficina=${r.id}`} onClick={e => e.stopPropagation()} className="block font-semibold break-words hover:underline">{r.business_name}</Link>
      <span className="block text-ofc-caption font-normal text-ofc-text-3 tabular-nums">{r.cnpj}</span>
    </span>
  ) },
  { key: 'place',  header: 'Localização',   render: r => <span className="text-ofc-text-2"><LocationCell cep={r.cep} neighborhood={r.neighborhood} city={r.city} state={r.state} /></span> },
  { key: 'jobs',   header: 'Jobs',          align: 'right', render: r => r.total_jobs },
  { key: 'seen',   header: 'Último acesso', render: r => <LastSeen iso={r.profile.last_seen_at} /> },
  { key: 'status', header: 'Situação',      render: r => <StatusTag status={r.profile.status} /> },
];
