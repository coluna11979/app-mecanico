import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { Logo } from '@/components/Logo';
import { supabase } from '@/lib/supabase';
import { attachAutoUnlock, playJobAlert } from '@/lib/alertSound';
import { useUnreadNotifications } from '@/hooks/useUnreadNotifications';
import { toast } from '@/components/ui/Toast';
import type { Job, Workshop } from '@/types/database';
import { formatBRL } from '@/lib/payment';
import PriceLookupModal from '@/components/parts/PriceLookupModal';
import { ROLES, ROLE_ORDER, canDo, permsForRole, sessionAllows, useOperator, type OperatorRole, type OperatorPerm } from '@/lib/operators';
import OperatorLock from '@/components/operator/OperatorLock';
import { isMarketplaceOnly, isPlatformOnly, moduleAllows, moduleEntry, useWorkshopModules } from '@/lib/modules';
import { useInboxAlerts } from '@/hooks/useInboxAlerts';
import { useWallet } from '@/lib/wallet';
import WalletChip from '@/components/wallet/WalletChip';
import { Bell, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Lock, LogOut, Moon, PanelLeft, Plus, Search, Store, Sun, X, Check, House, Percent, Bot, Stethoscope, Car, LayoutGrid, type LucideIcon } from 'lucide-react';
import { GROUP_ICON, ROUTE_ICON } from '@/components/oficina-ui/navIcons';
import '@/styles/oficina.css';
import { useApprovals } from '@/lib/approvals';

type ArrivalAlert = { jobId: string; title: string };
type FinishedAlert = { jobId: string; title: string; price: number; completedAt: string | null };
type EnRouteAlert = { jobId: string; title: string };

interface NavItem  { to: string; label: string }
/** Submenu: agrupa telas irmãs sob um item que só abre/fecha (não tem rota própria) */
interface NavSub   { label: string; children: NavItem[] }
type NavEntry = NavItem | NavSub;
interface NavGroup { key: string; title: string; items: NavEntry[] }

const isSub = (e: NavEntry): e is NavSub => 'children' in e;
const leaves = (entries: NavEntry[]): NavItem[] => entries.flatMap(e => (isSub(e) ? e.children : [e]));
const onRoute = (path: string, to: string) => path === to || path.startsWith(`${to}/`);

/** Itens soltos no topo do menu */
const TOP_ITEMS: NavItem[] = [
  { to: '/oficina/inicio', label: 'Início' },
];

/**
 * Menu por fluxo de trabalho. Só muda a organização e os nomes: as rotas (e com elas as permissões
 * do modo balcão e os módulos do superadmin) são as mesmas.
 */
const APPROVALS = '/oficina/inbox/aprovacoes';
const SECTIONS: NavGroup[] = [
  { key: 'atendimento', title: 'Atendimento', items: [
    { to: '/oficina/os',         label: 'Ordens de serviço'    },
    { to: '/oficina/agenda',     label: 'Agenda'               },
    { to: '/oficina/clientes',   label: 'Clientes'             },
    { to: '/oficina/comercial',  label: 'Comercial'            },
  ] },
  // Check-up é módulo próprio: é o que mais gera serviço para a oficina
  { key: 'checkup', title: 'Check-up', items: [
    { to: '/oficina/checkup',           label: 'Painel'          },
    { to: '/oficina/checkup/funil',     label: 'Funil de vendas' },
    { to: '/oficina/checkup/inspecoes', label: 'Inspeções'       },
    { to: '/oficina/checkup/historico', label: 'Histórico'       },
    { to: '/oficina/checkup/modelos',   label: 'Modelos'         },
  ] },
  { key: 'comunicacao', title: 'Comunicação', items: [
    { to: '/oficina/inbox',      label: 'WhatsApp' },
    { to: '/oficina/inbox/aprovacoes', label: 'Aprovações' },
    { to: '/oficina/inbox/painel', label: 'Painel do WhatsApp' },
    { to: '/oficina/inbox/status', label: 'Status do WhatsApp' },
    { to: '/oficina/avaliacoes', label: 'Avaliações Google'    },
    { to: '/oficina/agentes',    label: 'Agentes de IA'        },
  ] },
  { key: 'financeiro', title: 'Financeiro', items: [
    { to: '/oficina/caixa',      label: 'Caixa'                },
    { to: '/oficina/contas-a-pagar', label: 'Contas a pagar'   },
    { to: '/oficina/financeiro', label: 'Visão financeira'     },
  ] },
  { key: 'estoque', title: 'Estoque e compras', items: [
    { to: '/oficina/pecas/painel', label: 'Painel do estoque' },
    { to: '/oficina/pecas',      label: 'Peças'                },
    { to: '/oficina/consulta',   label: 'Consulta de óleo e filtros' },
    { to: '/oficina/compras',    label: 'Compras'              },
    { to: '/oficina/fornecedores', label: 'Fornecedores'       },
  ] },
  { key: 'equipe', title: 'Equipe', items: [
    { to: '/oficina/equipe',     label: 'Painel da equipe'     },
    { to: '/oficina/tarefas',    label: 'Tarefas'              },
    { to: '/oficina/desempenho', label: 'Desempenho'           },
    { to: '/oficina/comissoes',  label: 'Comissões'            },
    { to: '/oficina/folha',      label: 'Folha'                },
  ] },
  { key: 'relatorios', title: 'Relatórios', items: [
    { to: '/oficina/resultado',  label: 'Resultado'            },
    { to: '/oficina/painel',     label: 'Painel de vendas'     },
    { to: '/oficina/relatorios/curva-abc', label: 'Curva ABC' },
  ] },
  { key: 'plataforma', title: 'MecânicoApp', items: [
    { to: '/oficina/dashboard',  label: 'Demandas'             },
    { to: '/oficina/carteira',   label: 'Carteira'             },
    { to: '/oficina/plataforma/painel', label: 'Painel da plataforma' },
    { to: '/oficina/plataforma/clientes', label: 'Clientes e orçamentos' },
    { to: '/oficina/buscar',     label: 'Buscar profissionais' },
    { to: '/oficina/mensagens',  label: 'Mensagens da plataforma' },
  ] },
  { key: 'config', title: 'Configurações', items: [
    { to: '/oficina/perfil',     label: 'Perfil e vitrine'     },
    { to: '/oficina/servicos',   label: 'Tabela de serviços'   },
    { to: '/oficina/acessos',    label: 'Acessos e funções'    },
    { to: '/oficina/importar',   label: 'Importar notas antigas' },
    { to: '/oficina/fiscal',     label: 'Nota fiscal (NF-e)'   },
    { to: '/oficina/inbox/configuracoes', label: 'WhatsApp (horário e mensagens)' },
    { to: '/oficina/inbox/bots', label: 'Bots de anúncio' },
    { to: '/oficina/vip',       label: 'Plano VIP'            },
  ] },
];

/** Pacote "Só mecânicos": sem Configurações à parte, o perfil da oficina fica junto da Plataforma */
const PLATFORM_SECTIONS: NavGroup[] = SECTIONS.filter(sec => sec.key !== 'config').map(sec => (sec.key === 'plataforma'
  ? { ...sec, items: [...sec.items, { to: '/oficina/perfil', label: 'Perfil da oficina' }] }
  : sec))
  // O produto principal fica em primeiro, mesmo com pacotes extras (ex.: Atendimento) ligados
  .sort((a, b) => Number(b.key === 'plataforma') - Number(a.key === 'plataforma'));

/** Grupo de uma rota (para abrir sozinho o grupo da tela atual) */
function groupOf(path: string, sections = SECTIONS): string | null {
  for (const sec of sections) if (leaves(sec.items).some(i => onRoute(path, i.to))) return sec.key;
  return null;
}

/** Telas do Check-up que são do gestor (o mecânico vê só a fila dele em /oficina/checkup) */
const CHECKUP_MANAGER_ONLY = ['/oficina/checkup/funil', '/oficina/checkup/inspecoes', '/oficina/checkup/historico', '/oficina/checkup/modelos'];

/* ── Tema do menu (claro/escuro) e menu recolhido: preferências deste aparelho ── */
type SideTheme = 'dark' | 'light';
const LS_THEME = 'oficina_menu_tema';
const LS_RAIL = 'oficina_menu_recolhido';
const readLS = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const writeLS = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* sem storage */ } };

/** Cores do menu em cada tema: o laranja fica só no que está ativo */
const SIDE: Record<SideTheme, {
  aside: string; line: string; title: string; item: string; itemActive: string; bar: string;
  group: string; groupOpen: string; icon: string; iconActive: string; tool: string; kbd: string;
  guide: string; avatar: string; muted: string; strong: string;
}> = {
  dark: {
    aside: 'bg-ofc-navy text-slate-300',
    line: 'border-white/[0.08]',
    title: 'text-slate-400',
    item: 'text-slate-300 hover:text-white hover:bg-white/[0.06]',
    itemActive: 'text-white bg-white/10 font-semibold',
    bar: 'bg-ofc-primary',
    group: 'text-slate-200 hover:text-white hover:bg-white/[0.06]',
    groupOpen: 'text-white hover:bg-white/[0.06]',
    icon: 'text-slate-400',
    iconActive: 'text-ofc-primary',
    tool: 'text-slate-300 hover:text-white hover:bg-white/[0.08]',
    kbd: 'bg-white/[0.08] text-slate-300 ring-1 ring-white/10',
    guide: 'border-white/10',
    avatar: 'bg-white/10 text-white',
    muted: 'text-slate-400',
    strong: 'text-white',
  },
  light: {
    aside: 'bg-ofc-surface text-ofc-text border-r border-ofc-line',
    line: 'border-ofc-line',
    title: 'text-ofc-text-3',
    item: 'text-ofc-text-2 hover:text-ofc-text hover:bg-ofc-muted',
    itemActive: 'text-ofc-text bg-ofc-primary-soft font-semibold',
    bar: 'bg-ofc-primary',
    group: 'text-ofc-text hover:bg-ofc-muted',
    groupOpen: 'text-ofc-text hover:bg-ofc-muted',
    icon: 'text-ofc-text-3',
    iconActive: 'text-ofc-primary',
    tool: 'text-ofc-text-3 hover:text-ofc-text hover:bg-ofc-muted',
    kbd: 'bg-ofc-muted text-ofc-text-3 ring-1 ring-ofc-line',
    guide: 'border-ofc-line',
    avatar: 'bg-ofc-navy text-white',
    muted: 'text-ofc-text-3',
    strong: 'text-ofc-text',
  },
};

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Barra inferior (celular) por função; o resto fica no "Mais". Sem modo balcão = gestor.
 * Gestor no celular acompanha resultado (não opera): Resultado, pendências do dia, Plataforma (emergência) e equipe.
 */
const TAB = {
  resultado: { to: '/oficina/resultado', label: 'Resultado' },
  hoje:      { to: '/oficina/inicio',    label: 'Hoje'      },
  plataforma:{ to: '/oficina/dashboard', label: 'Plataforma' },
  demandas:  { to: '/oficina/dashboard', label: 'Demandas'  },
  inicioPlataforma: { to: '/oficina/dashboard', label: 'Início' },
  /** Abre a Nova demanda (a tela de Demandas lê o ?nova=1) */
  chamar:    { to: '/oficina/dashboard?nova=1', label: 'Chamar' },
  buscar:    { to: '/oficina/buscar',    label: 'Buscar'    },
  mensagens: { to: '/oficina/mensagens', label: 'Mensagens' },
  equipe:    { to: '/oficina/desempenho', label: 'Equipe'   },
  painel:    { to: '/oficina/painel',    label: 'Vendas'    },
  os:        { to: '/oficina/os',        label: 'OS'        },
  caixa:     { to: '/oficina/caixa',     label: 'Caixa'     },
  agenda:    { to: '/oficina/agenda',    label: 'Agenda'    },
  clientes:  { to: '/oficina/clientes',  label: 'Clientes'  },
  checkup:   { to: '/oficina/checkup',   label: 'Check-up'  },
  comercial: { to: '/oficina/comercial', label: 'Comercial' },
} satisfies Record<string, NavItem>;

const BOTTOM_TABS: Record<OperatorRole, NavItem[]> = {
  gestor:    [TAB.resultado, TAB.hoje, TAB.plataforma, TAB.equipe],
  caixa:     [TAB.caixa, TAB.os, TAB.agenda, TAB.clientes],
  atendente: [TAB.os, TAB.agenda, TAB.clientes, TAB.checkup],
  vendedor:  [TAB.comercial, TAB.clientes, TAB.agenda, TAB.os],
  mecanico:  [TAB.os, TAB.agenda, TAB.checkup],
};
/** Pacote "Só mecânicos": a barra é só a Plataforma */
const PLATFORM_TABS: NavItem[] = [TAB.inicioPlataforma, TAB.chamar, TAB.mensagens];
const HOME = '/oficina/inicio';
/** Para onde o login e os redirecionamentos mandam a oficina sem ela ter escolhido (Login.destino, ProtectedRoute) */
const LANDING_PATHS = [HOME, '/oficina/painel', '/oficina/resultado'];

const LS_KEY = 'oficina_msgs_last_seen';

export default function WorkshopLayout({ children }: { children: ReactNode }) {
  const { signOut, profile, user, workshops, currentWorkshop, setCurrentWorkshop } = useAuth();
  const nav      = useNavigate();
  const location = useLocation();
  const [open, setOpen]         = useState(false);
  const [sheetGroup, setSheetGroup] = useState<string | null>(null);   // bloco aberto na gaveta "Mais"
  const [unread, setUnread]     = useState(0);
  const unreadNotif = useUnreadNotifications();
  // Sanfona: um grupo aberto por vez; abre sozinho o grupo da tela atual
  const [openGroup, setOpenGroup] = useState<string | null>(() => groupOf(location.pathname));
  const platformOnlyNow = useWorkshopModules(s => isPlatformOnly(s.disabled));
  useEffect(() => {
    const g = groupOf(location.pathname, platformOnlyNow ? PLATFORM_SECTIONS : SECTIONS);
    if (g) setOpenGroup(g);
  }, [location.pathname, platformOnlyNow]);
  // Tema do menu e menu recolhido: preferência deste aparelho
  const [sideTheme, setSideTheme] = useState<SideTheme>(() => (readLS(LS_THEME) === 'light' ? 'light' : 'dark'));
  const toggleTheme = () => setSideTheme(t => { const n: SideTheme = t === 'dark' ? 'light' : 'dark'; writeLS(LS_THEME, n); return n; });
  const [rail, setRail] = useState(() => readLS(LS_RAIL) === '1');
  const [flyout, setFlyout] = useState<{ key: string; top: number } | null>(null);
  const flyRef = useRef<HTMLDivElement>(null);
  const toggleRail = (v: boolean) => { setRail(v); writeLS(LS_RAIL, v ? '1' : '0'); setFlyout(null); };
  useEffect(() => { setFlyout(null); }, [location.pathname]);
  useEffect(() => {
    if (!flyout) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (flyRef.current?.contains(t) || t.closest?.('[data-rail]')) return;
      setFlyout(null);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [flyout]);
  // Busca rápida: Ctrl+K / ⌘K em qualquer tela
  const [palette, setPalette] = useState(false);
  /** Consultar preço (Ctrl+J): peça ou serviço, sem sair da tela */
  const [priceLookup, setPriceLookup] = useState(false);
  /** Texto digitado na Busca rápida que segue para o Consultar preço */
  const [priceQuery, setPriceQuery] = useState('');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(p => !p); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); setPriceQuery(''); setPriceLookup(p => !p); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const shopId = currentWorkshop?.id ?? null;
  // Carteira (saldo pré-pago): item do menu e saldo no topo só com ela ligada em Configurações
  const wallet = useWallet(shopId);

  const firstName = profile?.full_name?.split(' ')[0] ?? 'Oficina';
  const initials  = (profile?.full_name ?? 'O')
    .split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();

  /* ── Alerta global: chegada de mecânico ── */
  const [arrivalAlert, setArrivalAlert] = useState<ArrivalAlert | null>(null);
  const arrivedRef = useRef<Set<string>>(new Set());

  /* ── Alerta global: mecânico finalizou — precisa confirmar ── */
  const [finishedAlert, setFinishedAlert] = useState<FinishedAlert | null>(null);
  const [confirming, setConfirming] = useState(false);
  const finishedRef = useRef<Set<string>>(new Set());

  /* ── Alerta global: mecânico saiu pro agendamento (en_route_at setado) ── */
  const [enRouteAlert, setEnRouteAlert] = useState<EnRouteAlert | null>(null);
  const enRouteRef = useRef<Set<string>>(new Set());

  /* Destrava áudio na primeira interação */
  useEffect(() => { attachAutoUnlock(); }, []);

  /* Popula o set inicial com jobs já chegados (não toca som retroativo) */
  useEffect(() => {
    if (!shopId) return;
    supabase
      .from('jobs')
      .select('id, arrived_at, pix_paid_at, status')
      .eq('workshop_id', shopId)
      .in('status', ['assigned', 'in_progress'])
      .then(({ data }) => {
        (data ?? []).forEach((j: any) => {
          if (j.arrived_at) arrivedRef.current.add(j.id);
        });
      });
  }, [shopId]);

  /* Popula o set inicial com jobs já finalizados (evita toast retroativo no load) */
  useEffect(() => {
    if (!shopId) return;
    supabase
      .from('jobs')
      .select('id, status, workshop_confirmed_at')
      .eq('workshop_id', shopId)
      .eq('status', 'completed')
      .is('workshop_confirmed_at', null)
      .then(({ data }) => {
        (data ?? []).forEach((j: any) => finishedRef.current.add(j.id));
      });
  }, [shopId]);

  /* Popula set inicial de jobs já a caminho (não alerta retroativo) */
  useEffect(() => {
    if (!shopId) return;
    supabase
      .from('jobs')
      .select('id, en_route_at')
      .eq('workshop_id', shopId)
      .not('en_route_at', 'is', null)
      .then(({ data }) => {
        (data ?? []).forEach((j: any) => enRouteRef.current.add(j.id));
      });
  }, [shopId]);

  /* Realtime — alerta quando o mecânico SAI para o agendamento (en_route_at setado) */
  useEffect(() => {
    if (!shopId) return;
    const ch = supabase.channel(`layout:enroute:${shopId}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'jobs',
        filter: `workshop_id=eq.${shopId}`,
      }, (payload) => {
        const newRow = payload.new as Job;
        const oldRow = payload.old as Job | undefined;
        // Só na transição en_route_at null → setado, e ainda não chegou
        if (!newRow.en_route_at) return;
        if (oldRow?.en_route_at) return;
        if (newRow.arrived_at) return;
        if (enRouteRef.current.has(newRow.id)) return;
        // Só faz sentido alertar pra agendamento (job que tinha data marcada)
        if (!newRow.scheduled_at) { enRouteRef.current.add(newRow.id); return; }

        if (window.location.pathname === `/oficina/job/${newRow.id}/tracking`) {
          enRouteRef.current.add(newRow.id);
          return;
        }
        enRouteRef.current.add(newRow.id);
        playJobAlert();
        setEnRouteAlert({ jobId: newRow.id, title: newRow.title });
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [shopId]);

  /* Realtime — alerta quando arrived_at é setado pela primeira vez */
  useEffect(() => {
    if (!shopId) return;
    const ch = supabase.channel(`layout:arrivals:${shopId}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'jobs',
        filter: `workshop_id=eq.${shopId}`,
      }, (payload) => {
        const newRow = payload.new as Job;
        const oldRow = payload.old as Job | undefined;

        // Só alerta na transição: arrived_at era null e agora foi setado, e ainda não pago
        if (!newRow.arrived_at) return;
        if (oldRow?.arrived_at) return;
        if (newRow.pix_paid_at) return;
        if (arrivedRef.current.has(newRow.id)) return;

        // Não dispara se já está na página de tracking deste job (já viu lá)
        if (window.location.pathname === `/oficina/job/${newRow.id}/tracking`) {
          arrivedRef.current.add(newRow.id);
          return;
        }

        arrivedRef.current.add(newRow.id);
        playJobAlert();
        setArrivalAlert({ jobId: newRow.id, title: newRow.title });
      })
      .subscribe();

    // Mecânico que já chegou antes de a oficina abrir a tela continua esperando: o aviso volta
    // (sem som) até pagar. Não aparece na própria tela de pagamento daquela demanda.
    supabase.from('jobs').select('id, title')
      .eq('workshop_id', shopId).eq('status', 'assigned')
      .not('arrived_at', 'is', null).is('pix_paid_at', null)
      .order('arrived_at', { ascending: false }).limit(1)
      .then(({ data }) => {
        const j = data?.[0];
        if (!j || arrivedRef.current.has(j.id)) return;
        arrivedRef.current.add(j.id);
        if (window.location.pathname === `/oficina/job/${j.id}/tracking`) return;
        setArrivalAlert({ jobId: j.id, title: j.title });
      });
    return () => { supabase.removeChannel(ch); };
  }, [shopId]);

  /* Realtime — alerta quando mecânico finaliza (status → completed, ainda não confirmado) */
  useEffect(() => {
    if (!shopId) return;
    const ch = supabase.channel(`layout:completions:${shopId}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'jobs',
        filter: `workshop_id=eq.${shopId}`,
      }, (payload) => {
        const newRow = payload.new as Job;
        const oldRow = payload.old as Job | undefined;

        // Só dispara na transição para 'completed' sem confirmação prévia
        if (newRow.status !== 'completed') return;
        if (newRow.workshop_confirmed_at) return;
        if (oldRow?.status === 'completed') return;
        if (finishedRef.current.has(newRow.id)) return;

        finishedRef.current.add(newRow.id);
        playJobAlert();
        setFinishedAlert({
          jobId: newRow.id,
          title: newRow.title,
          price: (newRow.price_per_hour ?? 0) * (newRow.max_hours ?? 1),
          completedAt: newRow.completed_at ?? new Date().toISOString(),
        });
      })
      .subscribe();

    // Serviço finalizado antes de a oficina abrir a tela: o mecânico continua esperando, o aviso volta
    supabase.from('jobs').select('id, title, price_per_hour, max_hours, completed_at')
      .eq('workshop_id', shopId).eq('status', 'completed').is('workshop_confirmed_at', null)
      .order('completed_at', { ascending: false }).limit(1)
      .then(({ data }) => {
        const j = data?.[0];
        if (!j || finishedRef.current.has(j.id)) return;
        finishedRef.current.add(j.id);
        setFinishedAlert({
          jobId: j.id, title: j.title,
          price: (j.price_per_hour ?? 0) * (j.max_hours ?? 1),
          completedAt: j.completed_at,
        });
      });
    return () => { supabase.removeChannel(ch); };
  }, [shopId]);

  async function confirmFinished() {
    if (!finishedAlert) return;
    setConfirming(true);
    const { error } = await supabase.from('jobs')
      .update({ workshop_confirmed_at: new Date().toISOString() })
      .eq('id', finishedAlert.jobId);
    setConfirming(false);
    if (error) {
      console.error('[confirmFinished] erro:', error);
      toast.error('Não foi possível confirmar: ' + error.message);
      return; // mantém o alerta aberto para tentar de novo
    }
    toast.success('Serviço confirmado — pagamento liberado ✓');
    setFinishedAlert(null);
  }

  /* ── Conta mensagens não lidas ── */
  useEffect(() => {
    if (!shopId || !user) return;

    const lastSeen = localStorage.getItem(LS_KEY) ?? new Date(0).toISOString();

    async function countUnread() {
      // Busca jobs ativos desta oficina
      const { data: jobs } = await supabase
        .from('jobs')
        .select('id')
        .eq('workshop_id', shopId!)
        .in('status', ['open', 'assigned', 'in_progress']);

      if (!jobs?.length) { setUnread(0); return; }
      const jobIds = jobs.map(j => j.id);

      // Mensagens novas de outros (mecânicos), após lastSeen
      const { count } = await supabase
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .in('job_id', jobIds)
        .neq('sender_id', user!.id)
        .gt('created_at', lastSeen);

      setUnread(count ?? 0);
    }

    countUnread();

    // Realtime: quando nova mensagem chega, incrementa badge
    const ch = supabase.channel('layout:new_msgs')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' },
        payload => {
          const msg = payload.new as { sender_id: string; job_id: string };
          if (msg.sender_id === user!.id) return; // minha própria mensagem
          // Não estamos na página de mensagens → incrementa
          if (!window.location.pathname.startsWith('/oficina/mensagens')) {
            setUnread(n => n + 1);
          }
        })
      .subscribe();

    return () => { supabase.removeChannel(ch); };
  }, [shopId, user]);

  /* ── Gaveta "Mais": fecha ao trocar de tela ou no Esc; trava a rolagem do fundo enquanto aberta ── */
  useEffect(() => { setOpen(false); }, [location.pathname]);
  useEffect(() => { if (!open) setSheetGroup(null); }, [open]);
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [open]);

  /* ── Zera badge ao entrar em /oficina/mensagens ── */
  useEffect(() => {
    if (location.pathname.startsWith('/oficina/mensagens')) {
      setUnread(0);
      localStorage.setItem(LS_KEY, new Date().toISOString());
    }
  }, [location.pathname]);

  /* ── Modo balcão: quem está operando e em qual função ── */
  const op = useOperator();
  useEffect(() => { op.bind(shopId); }, [shopId]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Acesso equipe (login remoto): se este usuário é um operador, trava o painel
   *    na função dele automaticamente — sem PIN, sem ver o painel do gestor. ── */
  const [remoteChecked, setRemoteChecked] = useState(false);
  useEffect(() => {
    if (!shopId) return;
    if (op.remote) { setRemoteChecked(true); return; } // reload: trava já veio do storage
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase.rpc('operator_self');
        if (cancelled) return;
        const self = data as null | {
          operator_id: string; workshop_id: string; name: string;
          roles: OperatorRole[]; permissions: OperatorPerm[];
          perm_roles: Parameters<typeof permsForRole>[1];
        };
        let entered = false;
        if (self && self.workshop_id === shopId) {
          const role = ROLE_ORDER.find(r => self.roles.includes(r)) ?? self.roles[0];
          if (role) {
            const { data: sess } = await supabase.rpc('operator_remote_session_start', { p_role: role });
            const r = sess as { ok: boolean; session_id?: string } | null;
            if (!cancelled && r?.ok && r.session_id) {
              op.enterRemote({
                session_id: r.session_id, operator_id: self.operator_id, name: self.name,
                role, permissions: permsForRole(self.permissions ?? [], self.perm_roles, role),
              });
              entered = true;
            }
          }
        }
        // Falha fechada: quem NÃO é dono da oficina e não entrou como operador (acesso desativado,
        // sem função, erro ao abrir a sessão) nunca pode cair no painel do gestor.
        if (!entered && !cancelled && user) {
          const { data: mem } = await supabase.from('workshop_members')
            .select('role').eq('workshop_id', shopId).eq('profile_id', user.id).maybeSingle();
          if (mem && mem.role !== 'owner') {
            toast.error('Seu acesso à equipe está desativado ou sem função. Fale com o gestor.');
            op.clear(); await signOut(); nav('/equipe', { replace: true });
            return;
          }
        }
      } catch { /* sem conexão: segue como dono/visitante normal */ }
      if (!cancelled) setRemoteChecked(true);
    })();
    return () => { cancelled = true; };
  }, [shopId, op.remote]); // eslint-disable-line react-hooks/exhaustive-deps
  // Conta de colaborador (criada pelo Acesso equipe) que ficou sem oficina — acesso removido ou
  // desativado pelo gestor: não existe painel para ela. Sai e volta para a tela de equipe.
  const isTeamAccount = !!user?.user_metadata?.is_team_operator;
  useEffect(() => {
    if (!user || !isTeamAccount || shopId || workshops.length > 0) return;
    let cancelled = false;
    // As oficinas carregam um instante depois do perfil: confirma no banco antes de tirar a pessoa
    const t = setTimeout(async () => {
      const { data, error } = await supabase.from('workshop_members').select('workshop_id').eq('profile_id', user.id).limit(1);
      if (cancelled || error || (data?.length ?? 0) > 0) return;
      toast.error('Seu acesso à equipe foi desativado. Fale com o gestor.');
      op.clear(); signOut().finally(() => nav('/equipe', { replace: true }));
    }, 1500);
    return () => { cancelled = true; clearTimeout(t); };
  }, [user?.id, isTeamAccount, shopId, workshops.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const role = op.balcao ? op.session?.role ?? null : null;
  const isMechanicSession = role === 'mecanico';
  // Módulos liberados para a oficina (superadmin) valem para todos, inclusive o gestor
  const mods = useWorkshopModules();
  useEffect(() => { mods.load(shopId); }, [shopId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sem OS (pacote "Só mecânicos") o Início, que é todo de OS, some e a entrada vira as Demandas
  const platformOnly = isPlatformOnly(mods.disabled);
  const allowed = (to: string) => !(platformOnly && to === HOME)
    // Meus cadastros é o básico de quem não tem o módulo Clientes: com ele ligado, usa o completo
    && !(to === '/oficina/plataforma/clientes' && !mods.disabled.includes('clientes'))
    && !(to === '/oficina/carteira' && !wallet.enabled)
    && !(to === APPROVALS && !!role && role !== 'gestor')
    && moduleAllows(mods.disabled, to) && (!role || sessionAllows(op.session!, to));
  // WhatsApp: conversas não lidas no menu + som de mensagem nova (só para quem pode abrir o Inbox)
  const inboxUnread = useInboxAlerts(shopId, allowed('/oficina/inbox'), role);
  // Mensagens prontas esperando o gestor aprovar (contador no menu e no Inbox)
  const canApprove = allowed(APPROVALS);
  const loadApprovals = useApprovals(s => s.load);
  const approvals = useApprovals(s => (canApprove && s.workshopId === shopId ? s.items?.length ?? 0 : 0));
  const hasOsMod = moduleAllows(mods.disabled, '/oficina/os');
  const hasReviewMod = moduleAllows(mods.disabled, '/oficina/avaliacoes');
  useEffect(() => {
    if (!shopId || !mods.loaded || !canApprove) return;
    const run = () => loadApprovals({
      workshopId: shopId, shop: currentWorkshop?.business_name ?? 'a oficina',
      reviewLink: currentWorkshop?.google_review_url?.trim() || null, hasOs: hasOsMod, hasReviews: hasReviewMod,
    });
    run();
    const t = setInterval(run, 5 * 60000);
    return () => clearInterval(t);
  }, [shopId, mods.loaded, canApprove, hasOsMod, hasReviewMod, currentWorkshop?.google_review_url]); // eslint-disable-line react-hooks/exhaustive-deps
  const badgeOf = (to: string) => (to === '/oficina/mensagens' ? unread : to === '/oficina/inbox' ? inboxUnread : to === APPROVALS ? approvals : 0);
  // Tela de entrada desligada (ex.: Painel do check-up) → o item leva pra primeira ferramenta liberada do módulo
  const fix = <T extends NavItem>(i: T): T => ({ ...i, to: moduleEntry(mods.disabled, i.to) ?? i.to });
  // Permissões alteradas pelo gestor valem sem precisar digitar o PIN de novo
  useEffect(() => {
    if (!op.session) return;
    op.refresh();
    const onFocus = () => op.refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [op.session?.session_id, location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  // No modo balcão só o gestor troca de loja (e a outra loja abre travada, na tela de PIN)
  const canSwitchStore = !op.balcao || role === 'gestor';
  // Busca rápida (telas, preço, óleo): dono (login normal), função Gestor, ou quem o dono liberou em Acessos (permissão Busca rápida)
  // No Gratuito (só o painel do MecânicoApp) não aparece: o menu cabe na tela e não há preço nem óleo para consultar
  const canQuickSearch = mods.loaded && !isMarketplaceOnly(mods.disabled)
    && (!op.balcao || role === 'gestor' || !!op.session?.permissions.includes('consultas'));
  // Preço vem da Tabela de serviços e do catálogo de Peças: sem os dois, não há o que consultar
  const canLookupPrice = mods.loaded && !(mods.disabled.includes('servicos') && mods.disabled.includes('pecas'));
  // Acesso equipe (login remoto): sair encerra a conta do colaborador e volta pra tela de equipe
  const exitRemote = async () => { op.clear(); await signOut(); nav('/equipe'); };

  /* Tela fora da função → volta pra tela inicial da função */
  useEffect(() => {
    if (role && !sessionAllows(op.session!, location.pathname)) nav(homePath(), { replace: true });
  }, [role, location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Tela inicial que a função e os módulos da oficina deixam abrir (evita ficar pulando entre telas bloqueadas) */
  function homePath() {
    const candidates = role
      ? [ROLES[role].home, HOME, ...(ROLES[role].routes ?? [])]
      : [HOME];
    return [...candidates, '/oficina/dashboard'].find(allowed) ?? '/oficina/avisos';
  }

  /* Módulo/ferramenta desligado pra esta oficina → outra ferramenta do módulo ou a tela inicial */
  useEffect(() => {
    if (mods.loaded && mods.workshopId === shopId && platformOnly && location.pathname === HOME) {
      nav(homePath(), { replace: true });
      return;
    }
    if (mods.loaded && mods.workshopId === shopId && !moduleAllows(mods.disabled, location.pathname)) {
      const alt = moduleEntry(mods.disabled, location.pathname);
      if (alt && allowed(alt)) { nav(alt, { replace: true }); return; }
      // Tela de entrada padrão (login cai no Painel/Resultado): vai pra tela certa sem aviso
      if (LANDING_PATHS.includes(location.pathname)) { nav(homePath(), { replace: true }); return; }
      const onlyDesktop = mods.isMobile && moduleAllows(mods.off, location.pathname);
      toast.warning(onlyDesktop
        ? 'Esse módulo está liberado só no computador.'
        : 'Esse módulo não está liberado para esta oficina.');
      nav(homePath(), { replace: true });
    }
  }, [mods.loaded, mods.disabled, shopId, location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // Modo balcão só faz sentido com o módulo "Acessos e modo balcão" (é lá que se cadastram os PINs)
  const balcaoOk = !mods.off.includes('acessos');

  async function enterBalcao() {
    if (!shopId) return;
    const { count } = await supabase.from('workshop_operators')
      .select('id', { count: 'exact', head: true })
      .eq('workshop_id', shopId).eq('active', true).eq('has_pin', true).contains('roles', ['gestor']);
    if (!count) {
      toast.warning('Antes, cadastre o seu PIN de gestor em Configurações → Acessos e funções.');
      nav('/oficina/acessos');
      setOpen(false);
      return;
    }
    op.enterBalcao();
    setOpen(false);
  }

  // Loja acabou de mudar e o modo balcão ainda não carregou a trava dela: não mostra nada
  if (shopId && op.wid !== shopId) return null;
  // Colaborador sem oficina: nunca desenha o menu do gestor (a saída acontece no efeito acima)
  if (isTeamAccount && !shopId) return null;
  // Ainda verificando se é um operador (login remoto): evita o flash do painel do gestor
  if (shopId && !op.remote && !remoteChecked) {
    return (
      <div className="ofc min-h-screen grid place-items-center">
        <div className="h-3 w-3 rounded-full bg-ofc-primary animate-pulse-soft" />
      </div>
    );
  }
  if (op.balcao && !op.session) return <OperatorLock />;

  const bottomTabs = (platformOnly ? PLATFORM_TABS : BOTTOM_TABS[role ?? 'gestor']).map(fix).filter(t => allowed(t.to));
  // No celular, o "Mais" abre este mesmo menu sem repetir o que já está na barra inferior
  const inBottom = (to: string) => bottomTabs.some(t => t.to === to);
  const path = location.pathname;
  const showMsgs = allowed('/oficina/mensagens');
  // Mensagens da plataforma: o contador vai na aba Plataforma quando ela está na barra; senão, no "Mais"
  const msgsTab = inBottom('/oficina/mensagens') ? '/oficina/mensagens' : inBottom('/oficina/dashboard') ? '/oficina/dashboard' : null;

  /** Grupos do menu com só o que a função pode abrir (submenu sem filho liberado some) */
  const navSections = (platformOnly ? PLATFORM_SECTIONS : SECTIONS).flatMap(sec => {
    const entries = sec.items
      .map(e => (isSub(e) ? {
        ...e,
        // Mecânico: no Check-up só a fila dele
        children: e.children.map(fix).filter(c => allowed(c.to) && !(isMechanicSession && CHECKUP_MANAGER_ONLY.includes(c.to))),
      } : fix(e)))
      .filter(e => (isSub(e) ? e.children.length > 0 : allowed(e.to)))
      // Submenu com uma tela só vira item direto (com o nome do submenu)
      .map(e => (isSub(e) && e.children.length === 1 ? { ...e.children[0], label: e.label } : e));
    return entries.length ? [{ ...sec, entries }] : [];
  });
  // Gaveta "Mais" (celular): grupos em atalhos, sem repetir o que já está na barra
  const sheetGroups = [
    { key: 'top', title: 'Painéis', items: TOP_ITEMS.map(fix).filter(i => allowed(i.to) && !inBottom(i.to)) },
    ...navSections.map(sec => ({ key: sec.key, title: sec.title, items: leaves(sec.entries).filter(i => !inBottom(i.to)) })),
  ].filter(g => g.items.length > 0);
  const moreActive = open || !bottomTabs.some(t => onRoute(path, t.to));
  const T = SIDE[sideTheme];

  return (
    <div className="ofc min-h-screen flex">

      {/* 🚗 Modal global: mecânico SAIU pro agendamento */}
      {enRouteAlert && (
        <div className="fixed inset-0 z-[100] bg-steel-900/70 backdrop-blur grid place-items-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl border-4 border-pending-500 shadow-2xl max-w-md w-full p-6 sm:p-8 text-center space-y-4">
            <div className="text-6xl animate-bounce">🚗</div>
            <h2 className="text-2xl font-bold text-steel-900">Mecânico a caminho!</h2>
            <p className="text-steel-600">
              O mecânico saiu para o serviço agendado. Acompanhe a chegada pelo mapa.
            </p>
            <div className="bg-steel-50 rounded-xl px-4 py-3 text-sm font-semibold text-steel-700 truncate">
              📋 {enRouteAlert.title}
            </div>
            <div className="flex gap-2">
              <button onClick={() => setEnRouteAlert(null)} className="btn-ghost flex-1">Depois</button>
              <button
                onClick={() => {
                  const target = `/oficina/job/${enRouteAlert.jobId}/tracking`;
                  setEnRouteAlert(null);
                  nav(target);
                }}
                className="btn-primary flex-[2] btn-lg"
              >
                Ver no mapa
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ✅ Modal global: mecânico FINALIZOU — confirme p/ liberar pagamento */}
      {finishedAlert && (
        <div className="fixed inset-0 z-[100] bg-steel-900/80 backdrop-blur grid place-items-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl border-4 border-signal-500 shadow-2xl max-w-md w-full p-6 sm:p-8 text-center space-y-4">
            <div className="text-6xl animate-bounce">✅</div>
            <h2 className="text-2xl font-bold text-steel-900">Mecânico finalizou o serviço!</h2>
            <p className="text-steel-600">
              Faça a vistoria do serviço e confirme para liberar o mecânico. Ele está esperando para ir embora.
            </p>
            <WaitTimer since={finishedAlert.completedAt} />
            <div className="bg-steel-50 rounded-xl px-4 py-3 text-sm space-y-1">
              <div className="font-semibold text-steel-700 truncate">📋 {finishedAlert.title}</div>
              <div className="text-xl font-bold text-signal-600 font-display">R$ {formatBRL(finishedAlert.price)}</div>
            </div>
            {/* Sem "depois": o mecânico só vai embora com a confirmação */}
            <button
              onClick={confirmFinished}
              disabled={confirming}
              className="btn-primary w-full btn-lg !bg-signal-500 disabled:opacity-50"
            >
              {confirming ? 'Liberando…' : '✅ Vistoriei, confirmar e liberar'}
            </button>
          </div>
        </div>
      )}

      {/* 🔔 Modal global: mecânico chegou — alerta sonoro + visual */}
      {arrivalAlert && (
        <div className="fixed inset-0 z-[100] bg-steel-900/70 backdrop-blur grid place-items-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl border-4 border-brand-500 shadow-2xl max-w-md w-full p-6 sm:p-8 text-center space-y-4">
            <div className="text-6xl animate-bounce">🔔</div>
            <h2 className="text-2xl font-bold text-steel-900">Mecânico chegou!</h2>
            <p className="text-steel-600">
              O mecânico está na sua oficina aguardando o pagamento para iniciar.
            </p>
            <div className="bg-steel-50 rounded-xl px-4 py-3 text-sm font-semibold text-steel-700 truncate">
              📋 {arrivalAlert.title}
            </div>
            {/* Sem "depois": o mecânico só começa depois do pagamento. Cancelar (com multa) fica na tela do serviço */}
            <button
              onClick={() => {
                const target = `/oficina/job/${arrivalAlert.jobId}/tracking`;
                setArrivalAlert(null);
                nav(target);
              }}
              className="btn-primary w-full btn-lg"
            >
              💳 Pagar agora
            </button>
            <button
              onClick={() => {
                const target = `/oficina/job/${arrivalAlert.jobId}/tracking`;
                setArrivalAlert(null);
                nav(target, { state: { openCancel: true } }); // abre direto o cancelamento, não a tela de pagar
              }}
              className="w-full min-h-[44px] text-xs font-semibold text-steel-500 underline underline-offset-2 hover:text-alert-600"
            >
              Não vai seguir? Cancelar com multa
            </button>
          </div>
        </div>
      )}

      {/* ── Menu lateral (computador; no celular o menu é a gaveta do "Mais") ── */}
      <aside className={`hidden lg:flex flex-col sticky top-0 h-screen shrink-0 transition-[width] duration-200 ease-out ${T.aside} ${rail ? 'w-[68px]' : 'w-[264px]'}`}>

        {/* Logo + avisos */}
        <div className={`h-14 shrink-0 flex items-center border-b ${T.line} ${rail ? 'justify-center px-2' : 'justify-between pl-5 pr-3'}`}>
          {rail ? <Logo size={28} withText={false} /> : <Logo light={sideTheme === 'dark'} />}
          {!rail && (
            <button onClick={() => nav('/oficina/avisos')} aria-label="Avisos" title="Avisos"
              className={`relative h-9 w-9 grid place-items-center rounded-lg transition ${onRoute(path, '/oficina/avisos') ? `${T.itemActive}` : T.tool}`}>
              <Bell className="w-[18px] h-[18px]" aria-hidden />
              {unreadNotif > 0 && <Badge n={unreadNotif} />}
            </button>
          )}
        </div>

        {/* Loja + busca rápida */}
        <div className={`shrink-0 pt-3 space-y-2 ${rail ? 'px-2.5' : 'px-3'}`}>
          {currentWorkshop && canSwitchStore && (rail ? (
            <button onClick={() => toggleRail(false)} title={`${currentWorkshop.business_name} — abrir o menu para trocar de loja`}
              className={`w-full h-10 grid place-items-center rounded-lg transition ${T.tool}`}>
              <Store className="w-[18px] h-[18px]" aria-hidden />
            </button>
          ) : (
            <WorkshopSwitcher workshops={workshops} current={currentWorkshop} light={sideTheme === 'light'}
              onSelect={(w) => setCurrentWorkshop(w)} onAddNew={() => nav('/oficina/nova')} />
          ))}
          {!rail && wallet.balance && allowed('/oficina/carteira') && (
            <WalletChip total={wallet.balance.total} light={sideTheme === 'light'} />
          )}
          {/* Busca rápida: telas, preço e óleo/filtros num campo só (Ctrl+K) */}
          {canQuickSearch && <button onClick={() => setPalette(true)} title="Busca rápida: telas, preço e óleo (Ctrl+K)"
            className={`w-full flex items-center rounded-lg transition ${T.tool} ${rail ? 'h-10 justify-center' : 'h-9 gap-2.5 px-3'}`}>
            <Search className="w-4 h-4" aria-hidden />
            {!rail && (
              <>
                <span className="flex-1 text-left text-[13px]">Busca rápida…</span>
                <kbd className={`font-mono text-[10px] leading-none rounded px-1.5 py-1 ${T.kbd}`}>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
              </>
            )}
          </button>}
        </div>

        {/* Navegação */}
        <nav className={`ofc-scroll flex-1 overflow-y-auto overflow-x-hidden py-2 ${rail ? 'px-2.5 space-y-1' : 'pl-3 pr-1 space-y-px'}`}>
          {TOP_ITEMS.map(fix).filter(i => allowed(i.to)).map(i => (rail ? (
            <RailButton key={i.to} T={T} icon={ROUTE_ICON[i.to]} label={i.label} active={onRoute(path, i.to)} onClick={() => nav(i.to)} />
          ) : (
            <NavLink key={i.to} to={i.to}
              className={({ isActive }) => `relative flex items-center gap-3 h-8 px-3 rounded-ofc text-[13.5px] font-medium transition ${isActive ? T.itemActive : T.group}`}>
              {({ isActive }) => (
                <>
                  {isActive && <span className={`absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full ${T.bar}`} />}
                  <House className={`w-[17px] h-[17px] ${isActive ? T.iconActive : T.icon}`} aria-hidden />
                  {i.label}
                </>
              )}
            </NavLink>
          )))}

          {!rail && <div className={`!my-1.5 border-t ${T.line}`} />}

          {navSections.map(({ entries, ...sec }) => {
            const items = leaves(entries);
            const hasActive = items.some(i => onRoute(path, i.to));
            const isOpen = openGroup === sec.key;
            const groupBadge = items.reduce((n, i) => n + badgeOf(i.to), 0);
            const GroupIcon = GROUP_ICON[sec.key] ?? GROUP_ICON.atendimento;

            if (rail) return (
              <RailButton key={sec.key} T={T} icon={GroupIcon} label={sec.title} active={hasActive} dot={groupBadge > 0}
                pressed={flyout?.key === sec.key}
                onClick={e => {
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setFlyout(f => (f?.key === sec.key ? null : { key: sec.key, top: r.top }));
                }} />
            );

            return (
              <div key={sec.key}
                // depois de abrir (fim da animação), traz o grupo inteiro para a vista
                onTransitionEnd={e => { if (isOpen && e.propertyName === 'grid-template-rows') e.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }}>
                <button type="button" onClick={() => setOpenGroup(g => (g === sec.key ? null : sec.key))} aria-expanded={isOpen}
                  className={`w-full flex items-center gap-3 h-8 px-3 rounded-ofc text-[13.5px] font-medium transition ${isOpen || hasActive ? T.groupOpen : T.group}`}>
                  <GroupIcon className={`w-[17px] h-[17px] shrink-0 ${hasActive ? T.iconActive : T.icon}`} aria-hidden />
                  <span className="flex-1 text-left">{sec.title}</span>
                  {!isOpen && groupBadge > 0 && <Badge n={groupBadge} inline />}
                  <ChevronDown className={`w-3.5 h-3.5 ${T.muted} transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} aria-hidden />
                </button>
                {/* Sanfona: só um grupo aberto por vez */}
                <div className={`grid transition-[grid-template-rows] duration-200 ease-out ${isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
                  <div className="overflow-hidden">
                    <div className={`ml-[20px] pl-2.5 border-l ${T.guide} py-0.5 space-y-px`}>
                      {entries.map(e => isSub(e) ? (
                        <SideSub key={e.label} T={T} {...e} path={path} badgeOf={badgeOf} />
                      ) : (
                        <SideItem key={e.to} T={T} {...e} badge={badgeOf(e.to)} />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </nav>

        {/* Rodapé: quem está usando, modo balcão e preferências do menu */}
        <div className={`shrink-0 border-t ${T.line} ${rail ? 'p-2.5 space-y-1' : 'p-2.5 space-y-1.5'}`}>
          {!rail && (op.balcao && op.session ? (
            <div className="flex items-center gap-2.5 px-1">
              <div className={`h-8 w-8 rounded-full grid place-items-center text-xs font-bold shrink-0 ${T.avatar}`}>{op.session.name.charAt(0).toUpperCase()}</div>
              <div className="flex-1 min-w-0">
                <div className={`text-[13px] font-semibold truncate ${T.strong}`}>{op.session.name}</div>
                <div className={`text-[11px] truncate ${T.muted}`}>{ROLES[op.session.role].label}</div>
              </div>
              {op.remote ? (
                <button onClick={exitRemote} title="Sair do acesso equipe"
                  className={`h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold transition ${T.tool}`}>
                  <LogOut className="w-3.5 h-3.5" aria-hidden />Sair
                </button>
              ) : (
                <button onClick={() => op.switchUser()} title="Trocar operador ou função"
                  className={`h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold transition ${T.tool}`}>
                  <Lock className="w-3.5 h-3.5" aria-hidden />Trocar
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2.5 px-1">
              <div className={`h-8 w-8 rounded-full grid place-items-center text-xs font-bold shrink-0 ${T.avatar}`}>{initials}</div>
              <div className="flex-1 min-w-0">
                <div className={`text-[13px] font-semibold truncate ${T.strong}`}>{firstName}</div>
                <div className={`text-[11px] truncate ${T.muted}`}>Oficina</div>
              </div>
              <button onClick={() => { signOut(); nav('/login'); }} title="Sair" aria-label="Sair"
                className={`h-8 w-8 grid place-items-center rounded-lg transition ${T.tool}`}>
                <LogOut className="w-4 h-4" aria-hidden />
              </button>
            </div>
          ))}

          {/* Ações do rodapé: modo balcão, tema e recolher */}
          <div className={rail ? 'space-y-1' : 'flex items-center gap-1'}>
            {op.balcao && op.session?.role === 'gestor' ? (
              rail ? <RailButton T={T} icon={Lock} label="Trocar operador" onClick={() => op.switchUser()} /> : (
                <button onClick={() => op.exitBalcao()} className={`flex-1 h-8 px-2 rounded-lg text-[11px] font-medium text-left transition ${T.tool}`}>
                  Desligar modo balcão
                </button>
              )
            ) : !op.balcao ? (
              !balcaoOk ? (rail ? null : <span className="flex-1" />)
              : rail ? <RailButton T={T} icon={Lock} label="Ativar modo balcão" onClick={enterBalcao} /> : (
                <button onClick={enterBalcao} title="Cada colaborador entra com o próprio PIN e vê só as telas da função dele"
                  className={`flex-1 h-8 px-2 inline-flex items-center gap-2 rounded-lg text-xs font-semibold transition ${T.tool}`}>
                  <Lock className="w-3.5 h-3.5" aria-hidden />Modo balcão
                </button>
              )
            ) : op.remote ? <span className="flex-1" /> : rail ? <RailButton T={T} icon={Lock} label="Trocar operador" onClick={() => op.switchUser()} /> : <span className="flex-1" />}
            {rail ? (
              <>
                <RailButton T={T} icon={sideTheme === 'dark' ? Sun : Moon} label={sideTheme === 'dark' ? 'Menu claro' : 'Menu escuro'} onClick={toggleTheme} />
                <RailButton T={T} icon={PanelLeft} label="Expandir menu" onClick={() => toggleRail(false)} />
              </>
            ) : (
              <>
                <button onClick={toggleTheme} title={sideTheme === 'dark' ? 'Deixar o menu claro' : 'Deixar o menu escuro'}
                  aria-label={sideTheme === 'dark' ? 'Menu claro' : 'Menu escuro'}
                  className={`h-8 w-8 grid place-items-center rounded-lg transition ${T.tool}`}>
                  {sideTheme === 'dark' ? <Sun className="w-4 h-4" aria-hidden /> : <Moon className="w-4 h-4" aria-hidden />}
                </button>
                <button onClick={() => toggleRail(true)} title="Recolher o menu" aria-label="Recolher o menu"
                  className={`h-8 w-8 grid place-items-center rounded-lg transition ${T.tool}`}>
                  <PanelLeft className="w-4 h-4" aria-hidden />
                </button>
              </>
            )}
          </div>
        </div>
      </aside>

      {/* Menu recolhido: itens do grupo num painel ao lado do ícone */}
      {rail && flyout && (() => {
        const sec = navSections.find(s => s.key === flyout.key);
        if (!sec) return null;
        return (
          <div ref={flyRef} className="hidden lg:block fixed z-50 left-[76px] w-60 rounded-xl bg-white shadow-2xl ring-1 ring-steel-200 py-2 animate-fade-in"
            style={{ top: Math.min(flyout.top - 8, window.innerHeight - 40 - leaves(sec.entries).length * 36) }}>
            <div className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-steel-400">{sec.title}</div>
            {leaves(sec.entries).map(i => (
              <NavLink key={i.to} to={i.to} end={i.to === '/oficina/pecas' || i.to === '/oficina/checkup'} onClick={() => setFlyout(null)}
                className={({ isActive }) => `relative flex items-center gap-2 mx-1.5 px-2.5 h-9 rounded-lg text-[13.5px] transition ${
                  isActive ? 'bg-ofc-primary-soft text-ofc-text font-semibold' : 'text-ofc-text-2 hover:bg-ofc-muted hover:text-ofc-text'}`}>
                <span className="flex-1">{i.label}</span>
                {badgeOf(i.to) > 0 && <Badge n={badgeOf(i.to)} inline />}
              </NavLink>
            ))}
          </div>
        );
      })()}

      {priceLookup && shopId && canLookupPrice && (
        <PriceLookupModal wid={shopId} initialQuery={priceQuery} showCost={canDo(op.session, op.balcao, 'pecas_estoque')} onClose={() => setPriceLookup(false)} />
      )}

      {/* Busca rápida (Ctrl+K / ⌘K): vai direto para qualquer tela liberada */}
      {palette && canQuickSearch && (
        <CommandPalette onClose={() => setPalette(false)} onGo={to => { setPalette(false); nav(to); }}
          actions={[
            ...(shopId && canLookupPrice ? [{
              key: 'preco', icon: Percent, kbd: isMac ? '⌘J' : 'Ctrl J',
              label: (q: string) => q ? `Consultar preço de “${q}”` : 'Consultar preço',
              hint: 'Peça ou serviço, sem sair da tela',
              run: (q: string) => { setPalette(false); setPriceQuery(q); setPriceLookup(true); },
            }] : []),
            // Agentes de IA: só quem abre a tela Agentes (gestor/dono; as outras funções não têm essa rota) e conforme os módulos
            ...(allowed('/oficina/agentes') ? [
              ...(!mods.disabled.includes('os') ? [{
                key: 'ag-orc', icon: Bot,
                label: () => 'Orçamentista (agente)', hint: 'Abre OS, lança itens, cancela e organiza peças',
                run: () => { setPalette(false); nav('/oficina/agentes?agente=orcamento'); },
              }] : []),
              {
                key: 'ag-diag', icon: Stethoscope,
                label: () => 'Diagnosticador (agente)', hint: 'Do sintoma à causa raiz do defeito',
                run: () => { setPalette(false); nav('/oficina/agentes?agente=diagnostico'); },
              },
              ...(!mods.disabled.includes('caixa') && !mods.disabled.includes('agentes.socio') ? [{
                key: 'ag-socio', icon: Bot,
                label: () => 'Sócio operacional (agente)', hint: 'Converse sobre os números da oficina',
                run: () => { setPalette(false); nav('/oficina/agentes?agente=socio'); },
              }] : []),
            ] : []),
            ...(allowed('/oficina/consulta') ? [{
              key: 'oleo', icon: Car,
              label: (q: string) => q ? `Consultar óleo e filtros de “${q}”` : 'Consulta de óleo e filtros',
              hint: 'Pelo modelo do carro ou pela placa',
              run: (q: string) => { setPalette(false); nav(q ? `/oficina/consulta?busca=${encodeURIComponent(q)}` : '/oficina/consulta'); },
            }] : []),
          ]}
          items={[
            ...TOP_ITEMS.map(fix).filter(i => allowed(i.to)).map(i => ({ to: i.to, label: i.label, group: '', icon: House })),
            ...navSections.flatMap(s => leaves(s.entries).map(i => ({ to: i.to, label: i.label, group: s.title, icon: ROUTE_ICON[i.to] ?? House }))),
            ...(allowed('/oficina/avisos') ? [{ to: '/oficina/avisos', label: 'Avisos', group: '', icon: Bell }] : []),
          ]} />
      )}

      {/* ── Main content ── */}
      <div className="flex-1 flex flex-col min-w-0">

        {/* Topbar mobile (o menu completo abre pelo "Mais" da barra inferior) */}
        <header className="lg:hidden sticky top-0 z-20 bg-ofc-surface border-b border-ofc-line flex items-center gap-2 px-3 h-14 shrink-0">
          {/* Switcher mobile (ocupa o espaço central) */}
          {currentWorkshop && canSwitchStore ? (
            <div className="flex-1 min-w-0">
              <WorkshopSwitcher
                workshops={workshops}
                current={currentWorkshop}
                onSelect={(w) => setCurrentWorkshop(w)}
                onAddNew={() => nav('/oficina/nova')}
                compact
              />
            </div>
          ) : (
            <div className="flex-1"><Logo /></div>
          )}

          {wallet.balance && allowed('/oficina/carteira') && <WalletChip total={wallet.balance.total} compact />}

          {/* Busca rápida (mobile): só dono e gerente */}
          {canQuickSearch && (
            <button onClick={() => setPalette(true)} aria-label="Busca rápida"
              className="shrink-0 h-11 w-11 grid place-items-center rounded-ofc text-ofc-text-2 hover:bg-ofc-muted transition">
              <Search className="w-5 h-5" aria-hidden />
            </button>
          )}

          {/* Sino de avisos (mobile) */}
          <button onClick={() => nav('/oficina/avisos')} aria-label="Avisos"
            className="relative shrink-0 h-11 w-11 grid place-items-center rounded-ofc text-ofc-text-2 hover:bg-ofc-muted transition">
            <Bell className="w-5 h-5" aria-hidden />
            {unreadNotif > 0 && <Badge n={unreadNotif} />}
          </button>
        </header>

        {/* Page content */}
        {/* WhatsApp tem visual próprio: fica fora dos ajustes do tema */}
        <main className={`flex-1 min-w-0 overflow-x-clip p-4 lg:p-8 pb-[calc(84px+env(safe-area-inset-bottom,0px))] lg:pb-8 ${
          location.pathname.startsWith('/oficina/inbox') ? 'ofc-wa' : ''}`}>
          {children}
        </main>
      </div>

      {/* ── Barra inferior (celular) ── */}
      <nav className="fixed bottom-0 inset-x-0 z-30 lg:hidden bg-ofc-surface border-t border-ofc-line safe-area-inset-bottom">
        <div className="grid h-[60px] px-1" style={{ gridTemplateColumns: `repeat(${bottomTabs.length + 1}, minmax(0, 1fr))` }}>
          {bottomTabs.map(tab => {
            const badge = tab.to === msgsTab && showMsgs ? unread : 0;
            const TabIcon = ROUTE_ICON[tab.to] ?? House;
            const cta = tab.to.includes('?');
            return (
              <NavLink key={tab.to} to={tab.to} onClick={() => setOpen(false)}
                className={({ isActive }) => `group flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
                  cta || (isActive && !open) ? 'text-ofc-text' : 'text-ofc-text-3'}`}>
                {({ isActive }) => (
                  <>
                    <span className={`relative grid place-items-center h-7 w-12 rounded-full transition ${
                      cta ? 'bg-ofc-primary text-ofc-on-primary' : isActive && !open ? 'bg-ofc-primary-soft text-ofc-primary' : ''}`}>
                      <TabIcon className="w-5 h-5" aria-hidden />
                      {badge > 0 && <Badge n={badge} />}
                    </span>
                    <span className="truncate max-w-full px-0.5">{tab.label}</span>
                  </>
                )}
              </NavLink>
            );
          })}

          {/* Mais: abre a gaveta com o resto do menu */}
          <button type="button" onClick={() => setOpen(o => !o)} aria-label="Mais opções" aria-expanded={open}
            className={`group flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
              moreActive ? 'text-ofc-text' : 'text-ofc-text-3'}`}>
            <span className={`relative grid place-items-center h-7 w-12 rounded-full transition ${moreActive ? 'bg-ofc-primary-soft text-ofc-primary' : ''}`}>
              {open ? <X className="w-5 h-5" aria-hidden /> : <Ellipsis className="w-5 h-5" aria-hidden />}
              {!msgsTab && showMsgs && unread > 0 && <Badge n={unread} />}
            </span>
            <span>Mais</span>
          </button>
        </div>
      </nav>

      {/* ── Gaveta "Mais" (celular): tudo que não está na barra, em atalhos ── */}
      {open && (
        <div className="lg:hidden fixed inset-0 z-[25]" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-steel-900/50 backdrop-blur-[2px] animate-fade-in" onClick={() => setOpen(false)} />
          <div className="absolute inset-x-0 bottom-0 max-h-[85vh] flex flex-col rounded-t-2xl bg-ofc-bg shadow-2xl animate-sheet-up pb-[calc(60px+env(safe-area-inset-bottom,0px))]">
            <div className="pt-2.5 pb-1 grid place-items-center shrink-0"><span className="h-1 w-10 rounded-full bg-steel-300" /></div>

            {/* Quem está usando */}
            <div className="px-4 pt-1 pb-3 flex items-center gap-3 shrink-0">
              <div className="h-10 w-10 rounded-full bg-steel-900 text-white grid place-items-center font-bold text-sm shrink-0">
                {op.balcao && op.session ? op.session.name.charAt(0).toUpperCase() : initials}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-bold text-steel-900 truncate">{op.balcao && op.session ? op.session.name : firstName}</div>
                <div className="text-xs text-steel-500 truncate">
                  {op.balcao && op.session ? ROLES[op.session.role].label : currentWorkshop?.business_name ?? 'Oficina'}
                </div>
              </div>
              {op.remote ? (
                <button onClick={() => { setOpen(false); exitRemote(); }}
                  className="h-9 px-3 rounded-lg bg-white ring-1 ring-steel-200 text-xs font-semibold text-steel-700 active:bg-steel-100">Sair</button>
              ) : op.balcao && op.session ? (
                <button onClick={() => { op.switchUser(); setOpen(false); }}
                  className="h-9 px-3 rounded-lg bg-white ring-1 ring-steel-200 text-xs font-semibold text-steel-700 active:bg-steel-100">Trocar</button>
              ) : (
                <button onClick={() => { signOut(); nav('/login'); }}
                  className="h-9 px-3 rounded-lg bg-white ring-1 ring-steel-200 text-xs font-semibold text-steel-700 active:bg-steel-100">Sair</button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-4 space-y-4">
              {(() => {
                const g = sheetGroups.find(x => x.key === sheetGroup);
                if (g) return (
                  <section key={g.key} className="animate-fade-in">
                    <button type="button" onClick={() => setSheetGroup(null)}
                      className="flex items-center gap-1 h-11 -ml-1 pr-3 text-sm font-semibold text-ofc-text-2">
                      <ChevronLeft className="w-4 h-4" aria-hidden /> Voltar
                    </button>
                    <h3 className="px-1 mb-3 text-ofc-section font-bold text-ofc-text">{g.title}</h3>
                    <ul className="rounded-ofc-card bg-ofc-surface border border-ofc-line divide-y divide-ofc-line overflow-hidden">
                      {g.items.map(i => {
                        const ItemIcon = ROUTE_ICON[i.to] ?? House;
                        return (
                          <li key={i.to}>
                            <NavLink to={i.to} end={i.to === '/oficina/pecas' || i.to === '/oficina/checkup'} onClick={() => setOpen(false)}
                              className={({ isActive }) => `flex items-center gap-3 px-4 min-h-[52px] py-2 transition ${isActive ? 'bg-ofc-primary-soft' : 'active:bg-ofc-muted'}`}>
                              {({ isActive }) => (
                                <>
                                  <ItemIcon className={`w-5 h-5 shrink-0 ${isActive ? 'text-ofc-primary' : 'text-ofc-text-3'}`} aria-hidden />
                                  <span className="flex-1 min-w-0 text-[15px] font-semibold text-ofc-text leading-snug">{i.label}</span>
                                  {i.to === '/oficina/mensagens' && unread > 0 && <Badge n={unread} inline />}
                                  <ChevronRight className="w-4 h-4 text-ofc-line-strong" aria-hidden />
                                </>
                              )}
                            </NavLink>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
                return (
                  <div className="grid grid-cols-2 gap-2.5">
                    {sheetGroups.map(x => {
                      const here = x.items.some(i => onRoute(path, i.to));
                      const badge = x.items.some(i => i.to === '/oficina/mensagens') ? unread : 0;
                      const BlockIcon = GROUP_ICON[x.key] ?? House;
                      return (
                        <button key={x.key} type="button"
                          // Bloco com uma tela só já abre a tela
                          onClick={() => (x.items.length === 1 ? nav(x.items[0].to) : setSheetGroup(x.key))}
                          className={`relative flex flex-col items-start text-left gap-2 min-h-[96px] p-3.5 rounded-ofc-card bg-ofc-surface border transition active:bg-ofc-muted ${
                            here ? 'border-ofc-primary' : 'border-ofc-line'}`}>
                          <BlockIcon className={`w-5 h-5 ${here ? 'text-ofc-primary' : 'text-ofc-text-2'}`} aria-hidden />
                          <span className="min-w-0 w-full">
                            <span className="block text-[15px] font-bold text-ofc-text">{x.title}</span>
                            <span className="block text-ofc-caption text-ofc-text-3">
                              {x.items.map(i => i.label).join(' · ')}
                            </span>
                          </span>
                          {badge > 0 && <span className="absolute top-2.5 right-2.5"><Badge n={badge} inline /></span>}
                        </button>
                      );
                    })}
                  </div>
                );
              })()}

              {!sheetGroup && !op.balcao && balcaoOk && (
                <button onClick={enterBalcao}
                  className="w-full flex items-center gap-3 rounded-2xl bg-white ring-1 ring-steel-200/70 px-4 py-3 text-left active:bg-steel-100">
                  <Lock className="w-5 h-5 text-ofc-text-2" aria-hidden />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold text-steel-900">Ativar modo balcão</span>
                    <span className="block text-xs text-steel-500">Cada colaborador entra com o próprio PIN</span>
                  </span>
                </button>
              )}
              {op.balcao && op.session?.role === 'gestor' && (
                <button onClick={() => { op.exitBalcao(); setOpen(false); }} className="w-full text-xs text-steel-500 py-2">
                  Desligar o modo balcão neste aparelho
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Contagem discreta */
function Badge({ n, inline = false }: { n: number; inline?: boolean }) {
  return (
    <span className={`${inline ? '' : 'absolute -top-1 right-0.5 ring-2 ring-white'} h-[18px] min-w-[18px] px-1 rounded-full bg-ofc-primary text-ofc-on-primary text-[10px] font-bold grid place-items-center tabular-nums`}>
      {n > 9 ? '9+' : n}
    </span>
  );
}

/* ── Seletor de oficina (dropdown) ── */
function WorkshopSwitcher({
  workshops, current, onSelect, onAddNew, compact = false, light = false,
}: {
  workshops: Workshop[];
  current: Workshop;
  onSelect: (w: Workshop) => void;
  onAddNew: () => void;
  compact?: boolean;
  /** Menu lateral no tema claro */
  light?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // fecha ao clicar fora
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const triggerCls = compact
    ? 'w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-steel-100 hover:bg-steel-200 transition'
    : light
      ? 'w-full flex items-center gap-2.5 px-3 py-2 rounded-lg bg-steel-50 hover:bg-steel-100 ring-1 ring-steel-200 transition'
      : 'w-full flex items-center gap-2.5 px-3 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.07] ring-1 ring-white/[0.08] transition';
  const labelCls = compact ? 'text-xs font-bold text-steel-800' : light ? 'text-[13px] font-semibold text-steel-900' : 'text-[13px] font-semibold text-white';
  const subCls   = compact ? 'text-[9px] text-steel-500' : light ? 'text-[10.5px] text-steel-500' : 'text-[10.5px] text-steel-400';
  const iconCls  = compact || light ? 'text-steel-500' : 'text-steel-400';

  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen(o => !o)} className={triggerCls}>
        <Store className={`w-4 h-4 shrink-0 ${iconCls}`} aria-hidden />
        <div className="flex-1 min-w-0 text-left">
          <div className={`${labelCls} truncate leading-tight`}>{current.business_name}</div>
          {workshops.length > 1 && (
            <div className={`${subCls} truncate leading-tight`}>{current.city}/{current.state}</div>
          )}
        </div>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 ${iconCls} transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white rounded-xl shadow-2xl border border-steel-200 overflow-hidden max-h-80 overflow-y-auto">
          <div className="px-3 py-2 text-[10px] font-bold text-steel-500 uppercase tracking-widest border-b border-steel-100">
            Suas oficinas ({workshops.length})
          </div>
          {workshops.map(w => {
            const isActive = w.id === current.id;
            return (
              <button
                key={w.id}
                onClick={() => { onSelect(w); setOpen(false); }}
                className={`w-full flex items-center gap-2 px-3 py-2.5 hover:bg-steel-50 transition text-left ${isActive ? 'bg-brand-50' : ''}`}
              >
                {isActive ? <Check className="w-4 h-4 shrink-0 text-ofc-primary" aria-hidden /> : <Store className="w-4 h-4 shrink-0 text-ofc-text-3" aria-hidden />}
                <div className="flex-1 min-w-0">
                  <div className={`text-sm font-semibold truncate ${isActive ? 'text-brand-600' : 'text-steel-800'}`}>
                    {w.business_name}
                  </div>
                  <div className="text-[10px] text-steel-500 truncate">{w.city}/{w.state}</div>
                </div>
              </button>
            );
          })}
          <button
            onClick={() => { onAddNew(); setOpen(false); }}
            className="w-full flex items-center gap-2 px-3 py-2.5 hover:bg-brand-50 transition text-left border-t border-steel-100"
          >
            <Plus className="w-4 h-4 shrink-0 text-ofc-primary" aria-hidden />
            <span className="text-sm font-semibold text-brand-600">Adicionar nova oficina</span>
          </button>
        </div>
      )}
    </div>
  );
}

type SideTokens = (typeof SIDE)[SideTheme];

/** Item do grupo: texto sobre a linha-guia; o ativo ganha o filete laranja em cima da linha */
function SideItem({ T, to, label, badge }: { T: SideTokens; to: string; label: string; badge: number }) {
  return (
    <NavLink to={to}
      // Peças e Check-up têm sub-rotas com item próprio no menu
      end={to === '/oficina/pecas' || to === '/oficina/checkup' || to === '/oficina/inbox'}
      className={({ isActive }) => `relative flex items-center gap-2 min-h-[30px] py-1 px-2.5 rounded-ofc text-[13px] leading-snug transition ${
        isActive ? T.itemActive : T.item}`}>
      {({ isActive }) => (
        <>
          {isActive && <span className={`absolute -left-[12px] top-1 bottom-1 w-[3px] rounded-full ${T.bar}`} />}
          <span className="flex-1">{label}</span>
          {badge > 0 && <Badge n={badge} inline />}
        </>
      )}
    </NavLink>
  );
}

/* ── Submenu (ex.: Check-up → painel / inspeções / histórico / modelos) — abre sozinho quando a tela atual é um dos filhos ── */
function SideSub({ T, label, children, path, badgeOf }: NavSub & {
  T: SideTokens; path: string; badgeOf: (to: string) => number;
}) {
  const hasActive = children.some(c => onRoute(path, c.to));
  const [open, setOpen] = useState(hasActive);
  useEffect(() => { if (hasActive) setOpen(true); }, [hasActive]);
  const isOpen = open || hasActive;
  return (
    <div>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={isOpen}
        className={`w-full flex items-center gap-2 min-h-[30px] px-2.5 rounded-ofc text-[13px] transition ${hasActive ? T.groupOpen : T.item}`}>
        <span className="flex-1 text-left">{label}</span>
        <ChevronDown className={`w-3 h-3 ${T.muted} transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {isOpen && (
        <div className={`ml-2.5 pl-3 border-l ${T.guide} space-y-px`}>
          {children.map(c => <SideItem key={c.to} T={T} to={c.to} label={c.label} badge={badgeOf(c.to)} />)}
        </div>
      )}
    </div>
  );
}

/** Botão do menu recolhido (só ícone; o nome aparece ao passar o mouse) */
function RailButton({ T, icon: RailIcon, label, active = false, pressed = false, dot = false, onClick }: {
  T: SideTokens; icon: LucideIcon; label: string; active?: boolean; pressed?: boolean; dot?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button type="button" data-rail onClick={onClick} title={label} aria-label={label}
      className={`relative w-full h-10 grid place-items-center rounded-lg transition ${active || pressed ? T.itemActive : T.tool}`}>
      {active && <span className={`absolute left-0 top-2.5 bottom-2.5 w-[2px] rounded-full ${T.bar}`} />}
      <RailIcon className={`w-[18px] h-[18px] ${active ? T.iconActive : ''}`} aria-hidden />
      {dot && <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-alert-500" />}
    </button>
  );
}

type PaletteItem = { to: string; label: string; group: string; icon: LucideIcon };
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Busca rápida: digite parte do nome da tela; ↑ ↓ para escolher, Enter para abrir */
type PaletteAction = {
  key: string; icon: LucideIcon; hint: string; kbd?: string;
  /** Rótulo com o texto digitado (ex.: Consultar preço de "pastilha") */
  label: (q: string) => string;
  run: (q: string) => void;
};

/**
 * Busca rápida: abre só com as opções (Buscar tela, Consultar preço, Consulta de óleo e filtros e, para o gestor, os Agentes de IA).
 * A lista de telas aparece só depois de escolher "Buscar tela"; o texto digitado segue junto.
 */
function CommandPalette({ items, actions, onGo, onClose }: {
  items: PaletteItem[]; actions: PaletteAction[]; onGo: (to: string) => void; onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const [mode, setMode] = useState<'menu' | 'telas'>('menu');
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const text = q.trim();
  const screens = useMemo(() => {
    const n = norm(text);
    if (!n) return items;
    return items
      .filter(i => norm(`${i.label} ${i.group}`).includes(n))
      .sort((a, b) => Number(!norm(a.label).startsWith(n)) - Number(!norm(b.label).startsWith(n)));
  }, [text, items]);
  const menu: PaletteAction[] = [
    { key: 'telas', icon: LayoutGrid, kbd: undefined, hint: 'Ir para qualquer tela do sistema',
      label: t => t ? `Buscar tela “${t}”` : 'Buscar tela', run: () => { setMode('telas'); setIdx(0); input.current?.focus(); } },
    ...actions,
  ];
  const total = mode === 'menu' ? menu.length : screens.length;
  useEffect(() => { setIdx(0); }, [q, mode]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${idx}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [idx]);

  function pick(n: number) {
    if (mode === 'menu') menu[n]?.run(text);
    else if (screens[n]) onGo(screens[n].to);
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx(i => Math.min(i + 1, total - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx(i => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(idx); }
    else if (e.key === 'Escape') { e.preventDefault(); if (mode === 'telas') setMode('menu'); else onClose(); }
    else if (e.key === 'Backspace' && !q && mode === 'telas') { e.preventDefault(); setMode('menu'); }
  }

  const row = (n: number, RowIcon: LucideIcon, label: string, right: ReactNode, sub?: string) => (
    <button key={n} data-idx={n} onMouseEnter={() => setIdx(n)} onClick={() => pick(n)}
      className={`w-full flex items-center gap-3 px-3 mx-0 min-h-[44px] py-1.5 text-left transition ${n === idx ? 'bg-steel-50' : ''}`}>
      <span className={`ml-1 h-7 w-7 rounded-md grid place-items-center shrink-0 ${n === idx ? 'bg-brand-50 text-brand-600' : 'bg-steel-100 text-steel-500'}`}>
        <RowIcon className="w-4 h-4" aria-hidden />
      </span>
      <span className="flex-1 min-w-0">
        <span className="block truncate text-sm font-medium text-steel-900">{label}</span>
        {sub && <span className="block truncate text-xs text-steel-500">{sub}</span>}
      </span>
      {right}
      <span className={`font-mono text-[11px] w-4 text-steel-400 shrink-0 ${n === idx ? '' : 'invisible'}`}>↵</span>
    </button>
  );

  return (
    <div className="fixed inset-0 z-[90] px-4" role="dialog" aria-modal="true" aria-label="Busca rápida">
      <div className="absolute inset-0 bg-steel-900/40 backdrop-blur-[2px] animate-fade-in" onClick={onClose} />
      <div className="relative mx-auto mt-[8vh] sm:mt-[12vh] max-w-lg rounded-2xl bg-white shadow-2xl ring-1 ring-steel-200 overflow-hidden animate-fade-in">
        <div className="flex items-center gap-3 px-4 h-14 border-b border-steel-100">
          {mode === 'telas' ? (
            <button type="button" onClick={() => { setMode('menu'); input.current?.focus(); }} aria-label="Voltar às opções"
              className="h-8 w-8 -ml-1 rounded-md grid place-items-center text-steel-500 hover:bg-steel-100 shrink-0">
              <Chev className="rotate-90" />
            </button>
          ) : <Search className="w-[18px] h-[18px] text-steel-400 shrink-0" aria-hidden />}
          <input ref={input} autoFocus value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey}
            placeholder={mode === 'telas' ? 'Qual tela?' : 'Peça, serviço, carro, placa ou tela…'}
            className="flex-1 min-w-0 bg-transparent text-[15px] text-steel-900 placeholder:text-steel-400 outline-none" />
          <button type="button" onClick={onClose} className="sm:hidden text-xs font-semibold text-steel-500 px-2 h-8">Fechar</button>
          <kbd className="hidden sm:block font-mono text-[10px] text-steel-500 bg-steel-100 ring-1 ring-steel-200 rounded px-1.5 py-1">Esc</kbd>
        </div>
        <div ref={listRef} className="max-h-[55vh] overflow-y-auto py-1.5">
          {mode === 'menu'
            ? menu.map((a, n) => row(n, a.icon, a.label(text),
                a.kbd ? <kbd className="font-mono text-[10px] text-steel-400 shrink-0">{a.kbd}</kbd> : null, a.hint))
            : screens.length === 0
              ? <div className="px-4 py-6 text-center text-sm text-steel-500">Nenhuma tela com “{text}”.</div>
              : screens.map((i, n) => row(n, i.icon, i.label,
                  i.group ? <span className="text-xs text-steel-400 shrink-0">{i.group}</span> : null))}
        </div>
        <div className="hidden sm:flex items-center gap-4 px-4 h-9 border-t border-steel-100 bg-steel-50/70 font-mono text-[10.5px] text-steel-400">
          <span>↑ ↓ navegar</span><span>↵ abrir</span><span>{mode === 'telas' ? 'esc voltar' : 'esc fechar'}</span>
        </div>
      </div>
    </div>
  );
}

/** Setinha (aponta pra baixo; gire com rotate-90 / -rotate-90) */
function Chev({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`h-4 w-4 shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/** "Aguardando há 3:12" — o mesmo cronômetro que o mecânico vê enquanto espera a confirmação */
function WaitTimer({ since }: { since: string | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const secs = Math.max(0, Math.floor((now - (since ? new Date(since).getTime() : now)) / 1000));
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), sec = secs % 60;
  const label = h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  return (
    <div className="rounded-xl bg-pending-50 border border-pending-200 px-4 py-2.5">
      <div className="text-xs font-semibold text-pending-700">Mecânico aguardando sua confirmação há</div>
      <div className="font-display text-3xl font-bold tabular-nums text-pending-800">{label}</div>
    </div>
  );
}
