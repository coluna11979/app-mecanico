import { Link, useLocation } from 'react-router-dom';

const TABS: { to: string; label: string }[] = [
  { to: '/admin/crescimento/radar',  label: 'Radar'   },
  { to: '/admin/crescimento/metas',  label: 'Metas'   },
  { to: '/admin/crescimento/funis',  label: 'Funis'   },
];

export function CrescimentoTabs() {
  const { pathname } = useLocation();
  return (
    <div className="ofc-scroll flex items-center gap-1 mb-5 border-b border-ofc-line -mt-1 overflow-x-auto overflow-y-hidden">
      {TABS.map(t => {
        const active = pathname === t.to || (t.to === '/admin/crescimento/radar' && pathname === '/admin/crescimento');
        return (
          <Link key={t.to} to={t.to}
            className={`relative px-3 py-2 text-sm font-semibold transition inline-block whitespace-nowrap ${
              active ? 'text-ofc-text' : 'text-ofc-text-3 hover:text-ofc-text-2'
            }`}>
            {t.label}
            {active && <span className="absolute left-3 right-3 -bottom-px h-0.5 bg-ofc-navy rounded-t" />}
          </Link>
        );
      })}
    </div>
  );
}
