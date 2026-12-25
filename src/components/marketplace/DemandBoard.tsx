import { useState } from 'react';
import { useStoredOpen } from '@/hooks/useStoredOpen';
import { Link } from 'react-router-dom';
import { Logo } from '@/components/Logo';
import { TourHelpButton } from '@/components/marketplace/PanelTour';
import type { HomeMechanic } from '@/components/marketplace/PlatformHome';
import { SERVICE_SHORTCUTS, type ServiceShortcut } from '@/components/marketplace/QuickCall';
import { IconArrowRight, IconCalendar, IconCheck, IconChevronDown, IconClipboardCheck, IconPlus, IconRepeat, IconStar } from '@/components/mecanico/icons';
import type { Job } from '@/types/database';

const firstLast = (name: string) => { const p = name.trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1]}` : p[0]; };
/** Iniciais do nome mostrado (primeiro e último) */
const initials = (name: string) => firstLast(name).split(' ').map(p => p[0]?.toUpperCase() ?? '').join('');
const nota = (n: number) => n.toFixed(1).replace('.', ',');

/**
 * Topo da tela: a pergunta, quem está disponível e os serviços mais pedidos à vista.
 * Um toque no serviço já abre a demanda escrita; "Marcar vários" junta serviços para um mecânico só.
 */
export function DemandHero({ available, onCall, onShortcut, disabled, locked, onHelp }: {
  available: number;
  onCall: () => void;
  onShortcut: (list: ServiceShortcut[]) => void;
  disabled?: boolean;
  /** Multa pendente: não dá para publicar */
  locked?: boolean;
  onHelp?: () => void;
}) {
  const [multi, setMulti] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const list = picked.map(l => SERVICE_SHORTCUTS.find(s => s.label === l)!).filter(Boolean);
  const stopMulti = () => { setMulti(false); setPicked([]); };

  function tap(s: ServiceShortcut) {
    if (!multi) { onShortcut([s]); return; }
    setPicked(p => (p.includes(s.label) ? p.filter(x => x !== s.label) : [...p, s.label]));
  }

  return (
    <header data-tour="hero" className="mb-4 rounded-ofc-card bg-ofc-surface border border-ofc-line shadow-ofc p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 min-h-[32px]">
        <div className="flex items-center gap-2 text-[13px] sm:text-sm font-medium text-ofc-text-2 min-w-0">
          <span className="lg:hidden shrink-0"><Logo size={24} withText={false} /></span>
          <span className={`h-2 w-2 rounded-full shrink-0 ${available > 0 ? 'bg-ofc-success animate-pulse-soft' : 'bg-ofc-line'}`} aria-hidden />
          <span className="leading-snug">{available > 0
            ? `${available} ${available === 1 ? 'mecânico disponível' : 'mecânicos disponíveis'} agora`
            : 'Publique e avisamos os mecânicos'}</span>
        </div>
        {onHelp && <span className="shrink-0 [&_button]:min-h-[44px] [&_button]:text-ofc-text-3 [&_button:hover]:bg-ofc-muted [&_button:hover]:text-ofc-text"><TourHelpButton onClick={onHelp} /></span>}
      </div>

      <div className="mt-2 sm:flex sm:items-end sm:justify-between sm:gap-6 lg:block xl:flex">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-[22px] font-bold leading-tight tracking-tight text-ofc-text">Qual serviço está parado hoje?</h1>
          <p className="mt-1 text-sm text-ofc-text-2">
            {multi ? 'Marque os serviços: um mecânico faz todos.' : 'Toque no serviço: a descrição já vem pronta e você define o valor.'}
          </p>
        </div>
        <button type="button" onClick={onCall} disabled={disabled}
          className="hidden sm:inline-flex lg:mt-4 xl:mt-0 shrink-0 items-center justify-center gap-2 h-11 px-4 rounded-ofc bg-ofc-primary text-ofc-on-primary text-sm font-bold active:scale-[0.99] hover:bg-ofc-primary transition disabled:opacity-60">
          {locked ? 'Quite a multa para publicar' : <><IconPlus className="w-5 h-5" />Nova demanda</>}
        </button>
      </div>

      <div data-tour="atalhos" className="mt-4 grid grid-cols-4 gap-2">
        {SERVICE_SHORTCUTS.map(s => {
          const on = picked.includes(s.label);
          return (
            <button key={s.label} type="button" disabled={disabled} onClick={() => tap(s)} aria-pressed={multi ? on : undefined}
              className={`relative min-w-0 min-h-[64px] flex flex-col items-center justify-center gap-1.5 rounded-ofc border px-1 py-2 text-center transition active:scale-[0.97] disabled:opacity-50 ${
                on ? 'bg-ofc-primary border-ofc-primary text-ofc-on-primary' : 'bg-ofc-surface border-ofc-line text-ofc-text hover:bg-ofc-muted'}`}>
              {on && <span className="absolute top-1.5 right-1.5" aria-hidden><IconCheck className="w-3.5 h-3.5" /></span>}
              <s.icon className={`w-5 h-5 ${on ? 'text-ofc-on-primary' : 'text-ofc-text-2'}`} />
              <span className="text-[11.5px] sm:text-[13px] lg:text-xs xl:text-[13px] font-semibold leading-tight">{s.label}</span>
            </button>
          );
        })}
      </div>

      {multi ? (
        <div className="mt-3 flex items-center gap-2">
          <button type="button" onClick={stopMulti} className="h-12 px-4 rounded-ofc text-sm font-semibold text-ofc-text-2 hover:bg-ofc-muted transition">Cancelar</button>
          <button type="button" disabled={disabled || !list.length} onClick={() => { onShortcut(list); stopMulti(); }}
            className="flex-1 sm:flex-none h-12 px-5 inline-flex items-center justify-center gap-1.5 rounded-ofc bg-ofc-primary text-ofc-on-primary text-sm font-bold active:scale-[0.98] hover:bg-ofc-primary transition disabled:opacity-50">
            {list.length ? `Continuar com ${list.length} ${list.length === 1 ? 'serviço' : 'serviços'}` : 'Marque os serviços'}<IconArrowRight className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <>
          <button type="button" onClick={onCall} disabled={disabled}
            className="sm:hidden mt-3 w-full inline-flex items-center justify-center gap-2 h-12 px-5 rounded-ofc bg-ofc-primary text-ofc-on-primary text-[15px] font-bold active:scale-[0.99] transition disabled:opacity-60">
            {locked ? 'Quite a multa para publicar' : <><IconPlus className="w-5 h-5" />Nova demanda</>}
          </button>
          {!locked && (
            <button type="button" onClick={() => setMulti(true)} disabled={disabled}
              className="mt-1 -mb-2 sm:-ml-2 w-full sm:w-auto h-11 px-2 text-[13px] font-semibold text-ofc-text-2 hover:text-ofc-text transition disabled:opacity-50">
              Juntar vários serviços numa demanda só
            </button>
          )}
        </>
      )}
    </header>
  );
}

/** Mecânicos disponíveis agora, com rosto, nota e "Chamar" (convite direto). Carrossel no celular; `list` = coluna lateral */
export function AvailableMechanics({ mechanics, favorites, onCall, onSchedule, disabled, list }: {
  mechanics: HomeMechanic[];
  favorites: Set<string>;
  onCall: (mechanicId: string) => void;
  /** Ninguém disponível: abre a demanda já marcada para amanhã */
  onSchedule: () => void;
  disabled?: boolean;
  list?: boolean;
}) {
  // Preferidos primeiro; dentro de cada grupo fica a ordem por nota
  const sorted = [...mechanics].sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)));

  if (!sorted.length) {
    return (
      <section className={`${list ? '' : 'mb-6'} rounded-ofc-card bg-ofc-surface border border-ofc-line p-4`}>
        <h2 className="font-bold text-ofc-text">Precisa para amanhã?</h2>
        <p className="mt-1 text-sm text-ofc-text-2">Nenhum mecânico está disponível neste momento. Agende agora e a demanda fica aberta até alguém aceitar.</p>
        <button type="button" onClick={onSchedule} disabled={disabled}
          className="mt-3 w-full h-11 px-4 inline-flex items-center justify-center gap-2 rounded-ofc border border-ofc-primary/40 bg-ofc-surface text-ofc-info text-sm font-bold active:scale-[0.98] hover:bg-ofc-primary-soft transition disabled:opacity-50">
          <IconCalendar className="w-4 h-4" />Agendar para amanhã
        </button>
      </section>
    );
  }

  const face = (m: HomeMechanic, size: string) => (
    <span className="relative shrink-0">
      {m.avatar
        ? <img src={m.avatar} alt="" loading="lazy" className={`${size} rounded-full object-cover bg-ofc-muted`} />
        : <span className={`${size} rounded-full bg-ofc-primary-soft grid place-items-center text-base font-bold text-ofc-info`}>{initials(m.name)}</span>}
      <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full bg-ofc-success ring-2 ring-white" aria-hidden />
    </span>
  );
  const about = (m: HomeMechanic) => (
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-1 text-[15px] font-semibold text-ofc-text leading-tight">
        <span className="truncate">{firstLast(m.name)}</span>
        {favorites.has(m.id) && <IconStar filled className="w-3.5 h-3.5 shrink-0 text-ofc-info" />}
      </span>
      <span className="mt-0.5 flex items-center gap-1 text-xs text-ofc-text-2">
        {m.rating > 0
          ? <><IconStar filled className="w-3 h-3 text-ofc-warning" /><strong className="text-ofc-text">{nota(m.rating)}</strong>{m.total_jobs > 0 && <span>· {m.total_jobs} {m.total_jobs === 1 ? 'serviço' : 'serviços'}</span>}</>
          : 'Novo na plataforma'}
      </span>
    </span>
  );
  const skills = (m: HomeMechanic, n: number) => (m.skills ?? []).filter(Boolean).slice(0, n).join(' · ') || 'Mecânica geral';
  const call = (m: HomeMechanic, cls: string) => (
    <button type="button" disabled={disabled} onClick={() => onCall(m.id)} aria-label={`Chamar ${firstLast(m.name)}`}
      className={`${cls} h-11 rounded-ofc border border-ofc-primary/40 bg-ofc-surface text-ofc-info text-sm font-bold active:scale-[0.97] hover:bg-ofc-primary hover:text-ofc-on-primary hover:border-ofc-primary/40 transition disabled:opacity-50`}>
      Chamar
    </button>
  );
  const head = (
    <div className="flex items-center justify-between gap-2">
      <h2 className={`font-bold text-ofc-text ${list ? 'text-[15px]' : 'text-lg'}`}>Disponíveis agora</h2>
      <Link to="/oficina/buscar" className="min-h-[44px] inline-flex items-center text-sm font-semibold text-ofc-info hover:underline">Ver todos</Link>
    </div>
  );

  if (list) {
    return (
      <section className="rounded-ofc-card bg-ofc-surface border border-ofc-line p-4">
        {head}
        <ul className="divide-y divide-ofc-line">
          {sorted.slice(0, 5).map(m => (
            <li key={m.id} className="py-3 last:pb-0">
              <div className="flex items-center gap-3">{face(m, 'h-12 w-12')}{about(m)}{call(m, 'shrink-0 px-3')}</div>
              <p className="mt-2 text-xs text-ofc-text-2 truncate">{skills(m, 3)}</p>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  return (
    <section className="mb-6">
      {head}
      <ul className="mt-2 -mx-4 px-4 flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-px-4 pb-1 [scrollbar-width:none]">
        {sorted.slice(0, 10).map(m => (
          <li key={m.id} className={`snap-start shrink-0 ${sorted.length === 1 ? 'w-full' : 'w-[248px]'} flex flex-col rounded-ofc-card bg-ofc-surface border border-ofc-line p-4`}>
            <div className="flex items-center gap-3">{face(m, 'h-14 w-14')}{about(m)}</div>
            <p className="mt-3 mb-3 text-xs text-ofc-text-2 leading-snug line-clamp-2">{skills(m, 3)}</p>
            {call(m, 'mt-auto w-full')}
          </li>
        ))}
      </ul>
    </section>
  );
}

const STAGES = ['Publicada', 'Aceita', 'A caminho', 'Na oficina', 'Em serviço'];
/** Em que ponto a demanda está (0 a 4) */
export function stageOfJob(j: Pick<Job, 'status' | 'mechanic_id' | 'en_route_at' | 'arrived_at'>): number {
  if (j.status === 'in_progress') return 4;
  if (j.arrived_at) return 3;
  if (!j.mechanic_id) return 0;
  return j.en_route_at ? 2 : 1;
}

/** A demanda andando: publicada, aceita, a caminho, na oficina, em serviço */
export function JobProgress({ job }: { job: Job }) {
  const at = stageOfJob(job);
  return (
    <ol className="mt-3 grid grid-cols-5 gap-1" aria-label={`Etapa atual: ${STAGES[at]}`}>
      {STAGES.map((s, i) => (
        <li key={s} className="min-w-0">
          <span className={`block h-1.5 rounded-full transition-colors duration-500 ${i <= at ? 'bg-ofc-primary' : 'bg-ofc-line'} ${i === at ? 'animate-pulse-soft' : ''}`} />
          <span className={`mt-1.5 block text-[11px] leading-tight ${i === at ? 'font-bold text-ofc-text' : 'text-ofc-text-3'}`}>{s}</span>
        </li>
      ))}
    </ol>
  );
}

/** Últimos serviços diferentes já concluídos: repete com um toque, no geral ou com quem fez */
export function CallAgain({ history, names, onRepeat }: {
  history: Job[]; names: Record<string, string>; onRepeat: (j: Job, sameMechanic?: boolean) => void;
}) {
  const [open, toggle] = useStoredOpen('oficina_chamar_de_novo_open');
  const seen = new Set<string>();
  const done = history.filter(j => {
    const key = j.title.trim().toLowerCase();
    if (j.status !== 'completed' || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 3);
  if (!done.length) return null;
  return (
    <section data-tour="repetir" className="mb-3 rounded-ofc bg-ofc-surface border border-ofc-line overflow-hidden">
      <button type="button" onClick={toggle} aria-expanded={open}
        className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-ofc-muted/60 transition">
        <IconRepeat className="w-5 h-5 shrink-0 text-ofc-text-3" />
        <span className="flex-1 min-w-0">
          <span className="block font-semibold text-ofc-text">Chamar de novo · {done.length}</span>
          <span className="block text-xs text-ofc-text-3 mt-0.5 truncate">Repetir um serviço que você já fez</span>
        </span>
        <IconChevronDown className={`w-4 h-4 text-ofc-text-3 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <ul className="border-t border-ofc-line divide-y divide-ofc-line">
        {done.map(j => {
          const name = j.mechanic_id ? names[j.mechanic_id] : undefined;
          return (
            <li key={j.id} className="p-4 sm:flex sm:items-center sm:gap-4">
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-ofc-text leading-snug line-clamp-2 break-words">{j.title}</div>
                {name && <div className="mt-0.5 text-[13px] text-ofc-text-2">Feito por {firstLast(name)}</div>}
              </div>
              <div className="mt-3 sm:mt-0 flex gap-2 shrink-0">
                <button type="button" onClick={() => onRepeat(j)}
                  className="flex-1 sm:flex-none h-11 px-4 inline-flex items-center justify-center gap-1.5 rounded-ofc border border-ofc-line text-ofc-text text-sm font-semibold active:scale-[0.98] hover:bg-ofc-muted/60 transition">
                  <IconRepeat className="w-4 h-4" />Repetir
                </button>
                {name && (
                  <button type="button" onClick={() => onRepeat(j, true)}
                    className="flex-1 sm:flex-none min-w-0 h-11 px-4 rounded-ofc border border-ofc-primary/40 text-ofc-info text-sm font-bold active:scale-[0.98] hover:bg-ofc-primary-soft transition truncate">
                    Chamar {name.trim().split(/\s+/)[0]}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>}
    </section>
  );
}

/** Oficina que nunca contratou: como funciona, em 3 passos */
export function HowItWorks() {
  const steps = [
    { t: 'Publique o serviço', d: 'Você diz o carro, o serviço e o valor.' },
    { t: 'Um mecânico aceita', d: 'Você vê quem é, a nota e a chegada no mapa.' },
    { t: 'Serviço feito', d: 'Você confere, confirma e avalia o mecânico.' },
  ];
  return (
    <section className="rounded-ofc-card bg-ofc-surface border border-ofc-line p-5">
      <h2 className="flex items-center gap-2 text-lg font-bold text-ofc-text"><IconClipboardCheck className="w-5 h-5 text-ofc-info" />Como funciona</h2>
      <ol className="mt-4 grid sm:grid-cols-3 gap-4">
        {steps.map((s, i) => (
          <li key={s.t} className="flex gap-3">
            <span className="h-8 w-8 shrink-0 rounded-full bg-ofc-primary-soft text-ofc-info grid place-items-center text-sm font-bold">{i + 1}</span>
            <span className="min-w-0">
              <span className="block font-semibold text-ofc-text leading-tight">{s.t}</span>
              <span className="mt-1 block text-sm text-ofc-text-2 leading-snug">{s.d}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
