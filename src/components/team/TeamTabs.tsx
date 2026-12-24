import { Link, useLocation } from 'react-router-dom';
import { useTeamAccess } from '@/lib/teamAccess';

const TABS = [
  { to: '/oficina/equipe',     label: 'Painel' },
  { to: '/oficina/desempenho', label: 'Desempenho' },
  { to: '/oficina/comissoes',  label: 'Comissões' },
  { to: '/oficina/folha',      label: 'Folha' },
  { to: '/oficina/acessos',    label: 'Acessos' },
];

/** Navegação da área Equipe: só as abas que a pessoa pode abrir */
export default function TeamTabs() {
  const { pathname } = useLocation();
  const { route } = useTeamAccess();
  const tabs = TABS.filter(t => route(t.to));
  if (tabs.length < 2) return null;
  return (
    <nav className="flex gap-1 overflow-x-auto overflow-y-hidden no-scrollbar border-b border-ofc-line mb-4" aria-label="Equipe">
      {tabs.map(t => {
        const on = pathname === t.to || (t.to === '/oficina/equipe' && pathname.startsWith('/oficina/equipe/'));
        return (
          <Link key={t.to} to={t.to} aria-current={on ? 'page' : undefined}
            className={`shrink-0 px-3 py-2.5 sm:py-2 text-sm font-semibold border-b-2 -mb-px transition ${
              on ? 'border-ofc-navy text-ofc-text' : 'border-transparent text-ofc-text-3 hover:text-ofc-text'}`}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
