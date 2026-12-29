import { ReactNode, useState } from 'react';
import {
  BarChart3, Blocks, Building2, CircleCheck, Cpu, Filter, Flag, Gem, GraduationCap, HandCoins, Home, KanbanSquare,
  LayoutGrid, LogOut, Megaphone, Menu, Newspaper, Palette, Printer, Radar, Settings, Sparkles, Target, TrendingUp,
  Users, Wallet, Wrench, Zap, MapPinned, Bot, BookOpen,
} from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { Logo } from '@/components/Logo';
import { useAdminBadges, AdminBadges } from '@/hooks/useAdminBadges';
import '@/styles/oficina.css';
import '@/styles/admin.css';

type NavItem = {
  to: string;
  label: string;
  icon: typeof Home;
  badge?: (b: AdminBadges) => number;
  /** 'attention' = há decisão esperando */
  badgeTone?: 'attention' | 'neutral';
};

type NavGroup = { label?: string; items: NavItem[] };

const NAV_GROUPS: NavGroup[] = [
  { items: [
    { to: '/admin/dashboard', label: 'Dashboard', icon: Home },
  ]},
  { label: 'Captação', items: [
    { to: '/admin/leads', label: 'Leads', icon: Target,
      badge: b => b.leadsEmPipeline, badgeTone: 'neutral' },
    { to: '/admin/vendas', label: 'Assistente de vendas', icon: Sparkles },
     { to: '/admin/marketing', label: 'Marketing',     icon: Megaphone },
    { to: '/admin/conteudo',  label: 'Central de conteúdo', icon: Newspaper },
    { to: '/admin/material-grafico', label: 'Material gráfico', icon: Printer },
    { to: '/admin/kit-marca', label: 'Kit da marca', icon: Palette },
  ]},
  { label: 'Crescimento', items: [
    { to: '/admin/crescimento/radar', label: 'Radar',  icon: Radar },
    { to: '/admin/crescimento/metas', label: 'Metas',  icon: Flag  },
    { to: '/admin/crescimento/funis', label: 'Funis',  icon: Filter },
  ]},
  { label: 'Operação', items: [
    { to: '/admin/aprovacoes', label: 'Aprovações', icon: CircleCheck,
      badge: b => b.aprovacoesPendentes, badgeTone: 'attention' },
    { to: '/admin/jobs', label: 'Jobs', icon: Zap,
      badge: b => b.jobsAtivos, badgeTone: 'neutral' },
  ]},
  { label: 'Cadastros', items: [
    { to: '/admin/mecanicos', label: 'Mecânicos', icon: Wrench },
    { to: '/admin/regioes',   label: 'Por região', icon: MapPinned },
    { to: '/admin/oficinas',  label: 'Oficinas',  icon: Building2 },
  ]},
  { label: 'Financeiro', items: [
    { to: '/admin/repasses',   label: 'Repasses',   icon: HandCoins,
      badge: b => b.repassesPendentes, badgeTone: 'attention' },
    { to: '/admin/carteiras',  label: 'Carteiras',  icon: Wallet },
    { to: '/admin/financeiro', label: 'Financeiro', icon: TrendingUp },
    { to: '/admin/investidores', label: 'Investidores', icon: Gem },
  ]},
  { label: 'Sistema', items: [
    { to: '/admin/agentes',       label: 'Agentes',       icon: Bot },
    { to: '/admin/consumo-ia',    label: 'Consumo de IA', icon: Cpu },
    { to: '/admin/modulos',       label: 'Módulos',       icon: Blocks },
    { to: '/admin/catalogo-tecnico', label: 'Catálogo técnico', icon: BookOpen },
    { to: '/admin/avisos',        label: 'Avisos',        icon: Megaphone },
    { to: '/admin/embaixadores',  label: 'Embaixadores',  icon: Users },
    { to: '/admin/treinamentos',  label: 'Treinamentos',  icon: GraduationCap },
    { to: '/admin/melhorias',     label: 'Quadro de melhorias', icon: KanbanSquare },
    { to: '/admin/configuracoes', label: 'Configurações', icon: Settings },
  ]},
];

const BADGE_TONES: Record<NonNullable<NavItem['badgeTone']>, string> = {
  attention: 'bg-amber-400 text-ofc-navy',
  neutral:   'bg-white/10 text-slate-300',
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  const { signOut, profile } = useAuth();
  const [open, setOpen] = useState(false);
  const { badges } = useAdminBadges();

  const initials = (profile?.full_name ?? 'A')
    .split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();

  return (
    <div className="ofc adm min-h-screen flex">
      {open && (
        <div className="fixed inset-0 bg-ofc-navy/60 z-30 lg:hidden" onClick={() => setOpen(false)} />
      )}

      {/* ── Menu ── */}
      <aside className={`
        fixed top-0 left-0 h-full w-64 bg-ofc-navy text-white z-40 flex flex-col
        transition-transform duration-200
        ${open ? 'translate-x-0' : '-translate-x-full'}
        lg:translate-x-0 lg:sticky lg:top-0 lg:h-screen lg:z-auto lg:shrink-0
      `}>
        <div className="px-4 h-16 flex items-center border-b border-white/10 shrink-0">
          <Logo light />
        </div>

        <nav className="ofc-scroll flex-1 overflow-y-auto py-3 px-2" aria-label="Menu do admin">
          {NAV_GROUPS.map((group, i) => (
            <div key={i} className={i > 0 ? 'mt-4' : ''}>
              {group.label && (
                <p className="px-3 mb-1 text-ofc-label font-semibold uppercase text-slate-400">{group.label}</p>
              )}
              <div className="space-y-0.5">
                {group.items.map(item => {
                  const count = item.badge?.(badges) ?? 0;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onClick={() => setOpen(false)}
                      className={({ isActive }) => `group relative flex items-center gap-3 px-3 min-h-[44px] lg:min-h-[34px] rounded-ofc text-ofc-body font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ofc-primary ${
                        isActive
                          ? 'active bg-white/10 text-white before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-[3px] before:rounded-full before:bg-ofc-primary'
                          : 'text-slate-300 hover:text-white hover:bg-white/5'
                      }`}
                    >
                      <item.icon className="w-4 h-4 shrink-0 text-slate-400 group-[.active]:text-ofc-primary" aria-hidden />
                      <span className="flex-1 leading-snug">{item.label}</span>
                      {count > 0 && (
                        <span className={`text-ofc-label font-bold rounded-full px-1.5 min-w-[20px] text-center tabular-nums ${BADGE_TONES[item.badgeTone ?? 'neutral']}`}>
                          {count > 99 ? '99+' : count}
                        </span>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 p-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-full bg-white/10 grid place-items-center text-white font-bold text-xs shrink-0">
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-ofc-body font-semibold truncate leading-tight">{profile?.full_name ?? 'Admin'}</div>
              <div className="text-ofc-label text-slate-400">Administrador</div>
            </div>
            <button onClick={signOut} className="h-10 w-10 grid place-items-center rounded-ofc text-slate-400 hover:text-white hover:bg-white/10" title="Sair" aria-label="Sair">
              <LogOut className="w-4 h-4" aria-hidden />
            </button>
          </div>
        </div>
      </aside>

      {/* ── Conteúdo ── */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="lg:hidden sticky top-0 z-20 bg-ofc-surface border-b border-ofc-line flex items-center justify-between px-3 h-14 shrink-0">
          <button onClick={() => setOpen(true)} className="h-11 w-11 rounded-ofc grid place-items-center hover:bg-ofc-muted" aria-label="Abrir menu">
            <Menu className="w-5 h-5" aria-hidden />
          </button>
          <Logo />
          <div className="w-11" />
        </header>

        <main className="flex-1 p-4 lg:p-6 overflow-auto">
          <div className="mx-auto w-full max-w-[1600px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
