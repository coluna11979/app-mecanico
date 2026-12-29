import { useEffect, useState } from 'react';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';
import { CancellationFeesPanel } from '@/components/admin/CancellationFeesPanel';
import { PageHeader, DataTable, EmptyState, type Column } from '@/components/oficina-ui';
import { CHIP, FIELD } from '@/components/admin/ui';

const STATUS_OPTIONS = [
  { value: '',            label: 'Todos os status' },
  { value: 'open',        label: 'Abertos'         },
  { value: 'assigned',    label: 'Atribuídos'      },
  { value: 'in_progress', label: 'Em andamento'    },
  { value: 'completed',   label: 'Concluídos'      },
  { value: 'disputed',    label: 'Em disputa'      },
  { value: 'cancelled',   label: 'Cancelados'      },
];

const STATUS_LABEL: Record<string, string> = {
  open:        'Aberto',
  assigned:    'Atribuído',
  in_progress: 'Em andamento',
  completed:   'Concluído',
  disputed:    'Em disputa',
  cancelled:   'Cancelado',
};

interface JobRow {
  id: string;
  title: string;
  status: string;
  price: number;
  created_at: string;
  workshop: { business_name: string } | null;
  mechanic: { profile: { full_name: string } | null } | null;
}

export default function AdminJobs() {
  const [rows, setRows] = useState<JobRow[]>([]);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let q = supabase
      .from('jobs')
      .select('id, title, status, price, created_at, workshop:workshops(business_name), mechanic:mechanics!jobs_mechanic_id_fkey(profile:profiles(full_name))')
      .order('created_at', { ascending: false })
      .limit(200);
    if (filter) q = q.eq('status', filter);
    q.then(({ data }) => setRows((data as unknown as JobRow[]) ?? []));
  }, [filter]);

  return (
    <AdminLayout>
      <div className="space-y-4">
        <PageHeader
          title="Jobs"
          subtitle={`${rows.length} ${rows.length === 1 ? 'serviço listado' : 'serviços listados'} (os 200 mais recentes)`}
          actions={
            <select aria-label="Status do job" className={`${FIELD} pl-3 pr-8`} value={filter} onChange={e => setFilter(e.target.value)}>
              {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          }
        />

        <CancellationFeesPanel />

        {rows.length === 0
          ? <EmptyState title="Nenhum job encontrado" />
          : <div className="adm-table"><DataTable columns={COLUMNS} rows={rows} rowKey={j => j.id} /></div>}
      </div>
    </AdminLayout>
  );
}

const money = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

const COLUMNS: Column<JobRow>[] = [
  { key: 'title',    header: 'Título',    render: j => <span className="font-semibold">{j.title}</span> },
  { key: 'workshop', header: 'Oficina',   render: j => <span className="text-ofc-text-2">{j.workshop?.business_name ?? '—'}</span> },
  { key: 'mechanic', header: 'Mecânico',  render: j => <span className="text-ofc-text-2">{j.mechanic?.profile?.full_name ?? '—'}</span> },
  { key: 'status',   header: 'Status',    render: j => <StatusBadge s={j.status} /> },
  { key: 'price',    header: 'Preço',     align: 'right', render: j => <span className="whitespace-nowrap">{money(j.price)}</span> },
  { key: 'date',     header: 'Criado em', align: 'right', render: j => <span className="whitespace-nowrap font-normal text-ofc-text-2">{when(j.created_at)}</span> },
];

function StatusBadge({ s }: { s: string }) {
  const color =
    s === 'completed'   ? 'bg-ofc-success-soft text-ofc-success' :
    s === 'in_progress' ? 'bg-ofc-navy text-white'               :
    s === 'assigned'    ? 'bg-ofc-info-soft text-ofc-info'       :
    s === 'disputed'    ? 'bg-ofc-danger-soft text-ofc-danger'   :
    s === 'cancelled'   ? 'bg-ofc-muted text-ofc-text-2'         :
    'bg-ofc-warning-soft text-ofc-warning';
  return <span className={`${CHIP} ${color}`}>{STATUS_LABEL[s] ?? s}</span>;
}
