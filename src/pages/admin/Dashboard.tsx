import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, Banknote, Check, ChevronRight, CircleCheck, Flame, HandCoins, UserPlus, Zap, type LucideIcon } from 'lucide-react';
import { PageHeader, Card, Skeleton, buttonClass } from '@/components/oficina-ui';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';
import { useAdminBadges } from '@/hooks/useAdminBadges';
import { MetasAtivasWidget } from '@/components/admin/MetasAtivasWidget';

interface KPIs {
  volumeHoje:   number;
  volumeOntem:  number;
  volumeMes:    number;
  volumeMesAnt: number;
  gmv:          number;
  receitaMes:   number;
  jobsMes:      number;
  totalMechanics: number;
  totalWorkshops: number;
  feePercent:   number;
}

interface SparkPoint { label: string; v: number; }

interface Activity {
  ts: Date;
  kind: 'cadastro' | 'lead_quente' | 'job_aceito' | 'job_concluido' | 'repasse';
  text: string;
  href?: string;
}

export default function AdminDashboard() {
  const [kpis, setKpis]       = useState<KPIs | null>(null);
  const [spark, setSpark]     = useState<SparkPoint[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const { badges } = useAdminBadges();

  useEffect(() => { load(); }, []);

  async function load() {
    const now = new Date();
    const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
    const todayStart   = startOfDay(now);
    const yesterdayDt  = new Date(now); yesterdayDt.setDate(yesterdayDt.getDate() - 1);
    const yStart       = startOfDay(yesterdayDt);
    const monthStart   = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const monthAntDt   = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const monthAntStart= monthAntDt.toISOString();
    const monthAntEnd  = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const d30Ago       = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const d1Ago        = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

    const [
      { count: mech },
      { count: shop },
      { data: all },
      { data: hoje },
      { data: ontem },
      { data: mes },
      { data: mesAnt },
      { data: mes30 },
      { data: feeRow },
      { data: cadastros24h },
      { data: leadsQuentes },
      { data: jobsConcluidos },
      { data: jobsAceitos },
    ] = await Promise.all([
      supabase.from('mechanics').select('id', { count: 'exact', head: true }),
      supabase.from('workshops').select('*', { count: 'exact', head: true }),
      supabase.from('jobs').select('price').eq('status', 'completed'),
      supabase.from('jobs').select('price').eq('status', 'completed').gte('completed_at', todayStart),
      supabase.from('jobs').select('price').eq('status', 'completed').gte('completed_at', yStart).lt('completed_at', todayStart),
      supabase.from('jobs').select('price').eq('status', 'completed').gte('completed_at', monthStart),
      supabase.from('jobs').select('price').eq('status', 'completed').gte('completed_at', monthAntStart).lt('completed_at', monthAntEnd),
      supabase.from('jobs').select('price,completed_at').eq('status', 'completed').gte('completed_at', d30Ago),
      supabase.from('app_settings').select('value').eq('key', 'platform_fee_percent').single(),
      // atividade: últimos cadastros
      supabase.from('profiles').select('id, full_name, role, created_at').gte('created_at', d1Ago).neq('role', 'admin').order('created_at', { ascending: false }).limit(5),
      // leads quentes recentes
      supabase.from('leads').select('id, name, status, last_contact_at, created_at').in('status', ['interessado', 'cadastro_iniciado']).order('last_contact_at', { ascending: false, nullsFirst: false }).limit(5),
      // jobs concluídos e aceitos (a tabela jobs não tem updated_at)
      supabase.from('jobs').select('id, status, price, completed_at').eq('status', 'completed').gte('completed_at', d1Ago).order('completed_at', { ascending: false }).limit(8),
      supabase.from('jobs').select('id, status, price, accepted_at').eq('status', 'assigned').gte('accepted_at', d1Ago).order('accepted_at', { ascending: false }).limit(8),
    ]);

    const feePercent = parseFloat((feeRow as any)?.value ?? '15') / 100;
    const volumeHoje   = sum(hoje);
    const volumeOntem  = sum(ontem);
    const volumeMes    = sum(mes);
    const volumeMesAnt = sum(mesAnt);

    setKpis({
      volumeHoje, volumeOntem, volumeMes, volumeMesAnt,
      gmv: sum(all),
      receitaMes: volumeMes * feePercent,
      jobsMes: mes?.length ?? 0,
      totalMechanics: mech ?? 0,
      totalWorkshops: shop ?? 0,
      feePercent,
    });

    // Sparkline — últimos 30 dias
    const buckets: Record<string, number> = {};
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now); d.setDate(d.getDate() - i);
      const k = `${d.getDate()}/${d.getMonth() + 1}`;
      buckets[k] = 0;
    }
    (mes30 ?? []).forEach(j => {
      const d = new Date((j as any).completed_at);
      const k = `${d.getDate()}/${d.getMonth() + 1}`;
      if (buckets[k] !== undefined) buckets[k] += (j as any).price ?? 0;
    });
    setSpark(Object.entries(buckets).map(([label, v]) => ({ label, v })));

    // Atividade — merge últimas 24h
    const acts: Activity[] = [];
    (cadastros24h ?? []).forEach((p: any) => {
      acts.push({
        ts: new Date(p.created_at),
        kind: 'cadastro',
        text: `${p.full_name} se cadastrou como ${p.role === 'mechanic' ? 'mecânico' : 'oficina'}`,
        href: `/admin/usuario/${p.id}`,
      });
    });
    (leadsQuentes ?? []).forEach((l: any) => {
      const ts = l.last_contact_at ? new Date(l.last_contact_at) : new Date(l.created_at);
      if (ts > new Date(d1Ago)) {
        acts.push({
          ts, kind: 'lead_quente',
          text: `Lead quente: ${l.name} ${l.status === 'cadastro_iniciado' ? 'iniciou o cadastro' : 'demonstrou interesse'}`,
          href: '/admin/leads',
        });
      }
    });
    [...(jobsConcluidos ?? []), ...(jobsAceitos ?? [])].forEach((j: any) => {
      const kind = j.status === 'completed' ? 'job_concluido' : j.status === 'assigned' ? 'job_aceito' : null;
      if (!kind) return;
      acts.push({
        ts: new Date(j.completed_at ?? j.accepted_at), kind,
        text: kind === 'job_concluido'
          ? `Job #${String(j.id).slice(0, 6)} concluído — R$ ${fmt(j.price)}`
          : `Job #${String(j.id).slice(0, 6)} foi aceito`,
        href: `/admin/jobs`,
      });
    });
    acts.sort((a, b) => b.ts.getTime() - a.ts.getTime());
    setActivity(acts.slice(0, 10));
  }

  const diffHojeOntem = kpis ? pct(kpis.volumeHoje, kpis.volumeOntem) : null;
  const diffMes       = kpis ? pct(kpis.volumeMes, kpis.volumeMesAnt) : null;

  // O que espera uma ação sua (mesmas contagens do menu)
  const queue = [
    { to: '/admin/aprovacoes', icon: CircleCheck, count: badges.aprovacoesPendentes, label: 'Cadastros para aprovar', attention: true },
    { to: '/admin/repasses',   icon: HandCoins,   count: badges.repassesPendentes,   label: 'Repasses para pagar',    attention: true },
    { to: '/admin/jobs',       icon: Zap,         count: badges.jobsAtivos,          label: 'Jobs em andamento',      attention: false },
  ];

  return (
    <AdminLayout>
      <div className="space-y-5">
        <PageHeader
          title="Hoje"
          subtitle={<span className="first-letter:uppercase inline-block">{formatDate(new Date())}</span>}
          actions={<>
            <Link to="/admin/repasses" className={buttonClass('secondary')}>Repasses</Link>
            <Link to="/admin/leads" className={buttonClass('secondary')}>Pipeline</Link>
            <Link to="/admin/aprovacoes" className={buttonClass('primary')}>Aprovações</Link>
          </>}
        />

        <section aria-label="O que pede sua ação" className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {queue.map(q => {
            const hot = q.attention && q.count > 0;
            return (
              <Link key={q.to} to={q.to} className="flex items-center gap-3 p-4 bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc hover:border-ofc-line-strong">
                <span className={`grid place-items-center w-10 h-10 rounded-full shrink-0 ${hot ? 'bg-ofc-warning-soft text-ofc-warning' : 'bg-ofc-muted text-ofc-text-2'}`}>
                  <q.icon className="w-5 h-5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-ofc-number font-bold tabular-nums text-ofc-text">{q.count}</span>
                  <span className="block text-ofc-body text-ofc-text-3 leading-snug">{q.label}</span>
                </span>
                <ChevronRight className="w-4 h-4 shrink-0 text-ofc-text-3" aria-hidden />
              </Link>
            );
          })}
        </section>

        <section className="bg-ofc-surface border border-ofc-line rounded-ofc-card shadow-ofc grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-ofc-line">
          <Money label="Volume hoje" value={kpis?.volumeHoje}>
            {diffHojeOntem !== null && <><Delta value={diffHojeOntem} /> <span>contra ontem (R$ {fmt(kpis!.volumeOntem)})</span></>}
          </Money>
          <Money label="Volume do mês" value={kpis?.volumeMes}>
            {diffMes !== null && <><Delta value={diffMes} /> <span>contra o mês anterior (R$ {fmt(kpis!.volumeMesAnt)})</span></>}
          </Money>
          <Money label="Receita da plataforma no mês" value={kpis?.receitaMes}>
            {kpis && <span>{(kpis.feePercent * 100).toFixed(0)}% do volume · {kpis.jobsMes} jobs no mês</span>}
          </Money>
        </section>

        <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Total label="Mecânicos" value={kpis?.totalMechanics ?? '—'} to="/admin/mecanicos" />
          <Total label="Oficinas" value={kpis?.totalWorkshops ?? '—'} to="/admin/oficinas" />
          <Total label="Leads em pipeline" value={badges.leadsEmPipeline} to="/admin/leads" />
          <Total label="GMV acumulado" value={kpis ? `R$ ${fmt(kpis.gmv)}` : '—'} />
        </dl>

        {/* Widget de metas (aparece só se tiver metas ativas) */}
        <MetasAtivasWidget />

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card title="Volume nos últimos 30 dias" action={<span className="text-ofc-caption text-ofc-text-3">R$ por dia</span>} className="lg:col-span-2">
            <Bars data={spark} />
          </Card>
          <Card title="Últimas 24 horas">
            {activity.length === 0 ? (
              <p className="text-ofc-body text-ofc-text-3 py-4">Nada nas últimas 24 horas.</p>
            ) : (
              <ul className="divide-y divide-ofc-line -my-2">
                {activity.map((a, i) => <li key={i}><ActivityRow a={a} /></li>)}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </AdminLayout>
  );
}

/* ─────────────── Partes ─────────────── */

function Money({ label, value, children }: { label: string; value?: number; children?: React.ReactNode }) {
  return (
    <div className="p-4 min-w-0">
      <p className="text-ofc-body font-medium text-ofc-text-2">{label}</p>
      <div className="mt-1 text-ofc-number font-bold tabular-nums text-ofc-text">
        {value === undefined ? <Skeleton className="h-8 w-32" /> : `R$ ${fmt(value)}`}
      </div>
      <div className="mt-1 text-ofc-caption text-ofc-text-3">{children}</div>
    </div>
  );
}

function Total({ label, value, to }: { label: string; value: string | number; to?: string }) {
  const inner = (
    <>
      <dt className="text-ofc-caption text-ofc-text-3">{label}</dt>
      <dd className="text-ofc-section font-bold tabular-nums text-ofc-text">{value}</dd>
    </>
  );
  const cls = 'block px-4 py-2.5 bg-ofc-surface border border-ofc-line rounded-ofc-card';
  return to ? <Link to={to} className={`${cls} hover:border-ofc-line-strong`}>{inner}</Link> : <div className={cls}>{inner}</div>;
}

function Delta({ value }: { value: number }) {
  const up = value >= 0;
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <span className={`inline-flex items-center gap-0.5 font-bold tabular-nums ${up ? 'text-ofc-success' : 'text-ofc-danger'}`}>
      <Icon className="w-3 h-3" aria-label={up ? 'subiu' : 'caiu'} />{Math.abs(value).toFixed(0)}%
    </span>
  );
}

function Bars({ data }: { data: SparkPoint[] }) {
  if (!data.length) return <Skeleton className="h-44 w-full" />;
  const max = Math.max(0, ...data.map(d => d.v));
  if (!max) return <p className="h-44 grid place-items-center text-ofc-body text-ofc-text-3">Nenhum job concluído nos últimos 30 dias.</p>;
  return (
    <div>
      <p className="text-ofc-caption text-ofc-text-3 tabular-nums mb-1">Maior dia: R$ {fmt(max)}</p>
      <div className="h-36 flex items-end gap-[3px] border-b border-ofc-line">
        {data.map(d => (
          <div key={d.label} title={`${d.label}: R$ ${fmt(d.v)}`} className="flex-1 min-w-0 h-full flex items-end">
            <div className={`w-full rounded-t-sm ${d.v ? 'bg-ofc-navy' : 'bg-ofc-line'}`} style={{ height: d.v ? `${Math.max(3, (d.v / max) * 100)}%` : '2px' }} />
          </div>
        ))}
      </div>
      <div className="flex justify-between mt-1 text-ofc-label text-ofc-text-3 tabular-nums">
        <span>{data[0]?.label}</span>
        <span>{data[Math.floor(data.length / 2)]?.label}</span>
        <span>{data[data.length - 1]?.label}</span>
      </div>
    </div>
  );
}

const KIND_ICON: Record<Activity['kind'], LucideIcon> = {
  cadastro: UserPlus, lead_quente: Flame, job_aceito: Check, job_concluido: CircleCheck, repasse: Banknote,
};

function ActivityRow({ a }: { a: Activity }) {
  const Icon = KIND_ICON[a.kind];
  const inner = (
    <div className="flex items-start gap-2.5 py-2 text-ofc-body">
      <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${a.kind === 'job_concluido' ? 'text-ofc-success' : 'text-ofc-text-3'}`} aria-hidden />
      <div className="flex-1 min-w-0">
        <div className="text-ofc-text leading-snug line-clamp-2">{a.text}</div>
        <div className="text-ofc-caption text-ofc-text-3 tabular-nums">{timeAgo(a.ts)}</div>
      </div>
    </div>
  );
  return a.href ? <Link to={a.href} className="block rounded-ofc hover:bg-ofc-muted/60">{inner}</Link> : inner;
}

/* ─────────────── Utils ─────────────── */
function sum(rows: { price?: number }[] | null) {
  return (rows ?? []).reduce((a, j) => a + ((j as any).price ?? 0), 0);
}
function fmt(v?: number) {
  return (v ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function pct(a: number, b: number): number {
  if (b === 0) return a === 0 ? 0 : 100;
  return ((a - b) / b) * 100;
}
function timeAgo(d: Date): string {
  const min = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (min < 1)  return 'agora';
  if (min < 60) return `${min} min atrás`;
  const h = Math.floor(min / 60);
  if (h < 24)  return `${h}h atrás`;
  return `${Math.floor(h / 24)}d atrás`;
}
function formatDate(d: Date): string {
  return d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
}
