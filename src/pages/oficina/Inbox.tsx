import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/Toast';
import { fmtPhone } from '@/components/os/osHelpers';
import { onlyDigits } from '@/lib/customers';
import {
  chatTitle, selectChats, followUpDue, inboxCall, isAwaiting,
  sectorVisible, useInboxStatus, useSectors, type InstanceStatus, type WaChat, type WaInstance,
} from '@/lib/inbox';
import { useOperator } from '@/lib/operators';
import SectorsModal from '@/components/inbox/SectorsModal';
import ChatRow from '@/components/inbox/ChatRow';
import InboxIcon from '@/components/inbox/InboxIcon';
import QueueSummary from '@/components/inbox/QueueSummary';
import { Icon } from '@/components/home/ui';
import { useModuleAllows } from '@/lib/modules';
import { useApprovals } from '@/lib/approvals';
import { dealOf, useDeals } from '@/lib/inboxDeals';
import ChatView, { type TransferOpts } from '@/components/inbox/ChatView';
import { fillTemplate, firstName, useWhatsappSettings } from '@/lib/whatsappSettings';
import ClientPanel, { type PanelTab } from '@/components/inbox/ClientPanel';
import ConnectWhatsApp from '@/components/inbox/ConnectWhatsApp';
import { useInboxMute } from '@/hooks/useInboxAlerts';

type Filter = 'abertas' | 'nao_lidas' | 'aguardando' | 'hoje' | 'orcamento' | 'agendados' | 'finalizados' | 'todas' | 'retornar' | 'arquivadas';
const LABEL: Record<Filter, string> = {
  abertas: 'Abertas', nao_lidas: 'Não lidas', aguardando: 'Aguardando', hoje: 'Conversas de hoje', orcamento: 'Orçamento enviado',
  agendados: 'Agendados', finalizados: 'Finalizados', todas: 'Todas', retornar: 'Retornos do dia', arquivadas: 'Arquivadas',
};
const MAIN_FILTERS: Filter[] = ['abertas', 'nao_lidas', 'aguardando'];
const MORE_FILTERS: Filter[] = ['todas', 'orcamento', 'agendados', 'finalizados', 'retornar', 'arquivadas'];

/** Tela larga o bastante para as três colunas lado a lado */
const WIDE = '(min-width: 1440px)';
const LS_PANEL = 'inbox_client_panel';
const panelDefault = () => {
  if (!window.matchMedia(WIDE).matches) return false;
  try { return localStorage.getItem(LS_PANEL) !== '0'; } catch { return true; }
};

/** Inbox do WhatsApp da oficina: conversas com os clientes pelo número da oficina */
export default function WorkshopInbox() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;

  const [instance, setInstance] = useState<WaInstance | null>(null);
  const [instanceLoaded, setInstanceLoaded] = useState(false);
  const [chats, setChats] = useState<WaChat[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('abertas');
  const [search, setSearch] = useState('');
  const [showClient, setShowClientState] = useState(panelDefault);
  const [panelTab, setPanelTab] = useState<{ tab: PanelTab; n: number } | null>(null);
  const [loadError, setLoadError] = useState(false);
  /** Painel do cliente: em tela larga a escolha fica guardada; nas outras ele abre por cima da conversa */
  const setShowClient = useCallback((open: boolean) => {
    setShowClientState(open);
    if (window.matchMedia(WIDE).matches) { try { localStorage.setItem(LS_PANEL, open ? '1' : '0'); } catch { /* sem localStorage */ } }
  }, []);
  const openPanel = (tab: PanelTab) => { setPanelTab(t => ({ tab, n: (t?.n ?? 0) + 1 })); setShowClient(true); };
  const pick = useCallback((id: string) => { setSelectedId(id); setPanelTab(null); setShowClientState(panelDefault()); }, []);
  const [connectOpen, setConnectOpen] = useState(false);
  const [newOpen, setNewOpen] = useState<false | { id: string | null; name: string; phone: string }>(false);
  const [params, setParams] = useSearchParams();
  const [now, setNow] = useState(Date.now());
  const mute = useInboxMute();

  /* ── Setores: cada função do balcão vê os setores dela; o Gestor vê tudo ── */
  const sectors = useSectors(wid);
  const { settings: waSettings } = useWhatsappSettings(wid);
  const op = useOperator();
  const role = op.balcao ? op.session?.role ?? null : null;
  const isManager = !role || role === 'gestor';
  const usingSectors = sectors.active.length > 0;
  const mySectors = useMemo(() => sectors.active.filter(s => sectorVisible(s, role)), [sectors.active, role]);
  const [sectorFilter, setSectorFilter] = useState<string>('all');
  const [sectorsOpen, setSectorsOpen] = useState(false);
  // Quem só tem um setor já abre nele
  useEffect(() => {
    if (!isManager && mySectors.length === 1) setSectorFilter(mySectors[0].id);
  }, [isManager, mySectors]);

  // Relógio dos "aguardando há…"
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);

  /* ── Número conectado ── */
  const loadInstance = useCallback(async () => {
    if (!wid) return;
    const { data } = await supabase.from('whatsapp_instances')
      .select('workshop_id, status, phone_number, profile_name, last_connected_at').eq('workshop_id', wid).maybeSingle();
    setInstance((data as WaInstance) ?? null);
    setInstanceLoaded(true);
    // Mantém o "dá para mandar pelo Inbox" das outras telas em dia
    useInboxStatus.setState({ workshopId: wid, connected: data?.status === 'connected' });
  }, [wid]);

  useEffect(() => {
    if (!wid) return;
    loadInstance();
    // Confere o status de verdade na UAZAPI ao abrir (o webhook mantém atualizado depois)
    inboxCall('whatsapp-instance', { action: 'status', workshop_id: wid }).then(loadInstance).catch(() => {});
  }, [wid, loadInstance]);

  /* ── Conversas (tempo real) ── */
  const loadChats = useCallback(async () => {
    if (!wid) return;
    const { data, error } = await selectChats(cols => supabase.from('whatsapp_chats').select(cols)
      .eq('workshop_id', wid).order('last_message_at', { ascending: false, nullsFirst: false }).limit(500));
    // Falhou: não apaga o que já está na tela (nem finge que não há conversas)
    setLoadError(!!error);
    if (!error) setChats((data ?? []) as unknown as WaChat[]);
    setLoading(false);
  }, [wid]);

  useEffect(() => {
    if (!wid) return;
    setLoading(true);
    setChats([]);
    loadChats();
    const ch = supabase.channel(`wa-inbox-${wid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_chats', filter: `workshop_id=eq.${wid}` }, async p => {
        if (p.eventType === 'DELETE') { setChats(prev => prev.filter(c => c.id !== (p.old as WaChat).id)); return; }
        // Linha do realtime não traz o cliente (join): busca a conversa completa
        const { data } = await selectChats(cols => supabase.from('whatsapp_chats').select(cols).eq('id', (p.new as WaChat).id).maybeSingle());
        if (!data) return;
        const row = data as unknown as WaChat;
        setChats(prev => [row, ...prev.filter(c => c.id !== row.id)]
          .sort((a, b) => (b.last_message_at ?? '').localeCompare(a.last_message_at ?? '')));
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'whatsapp_instances', filter: `workshop_id=eq.${wid}` }, () => loadInstance())
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'whatsapp_instances', filter: `workshop_id=eq.${wid}` }, () => loadInstance())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [wid, loadChats, loadInstance]);

  /* ── Vindo de outra tela: ?conversa=<id> ou ?tel=<telefone>&cliente=<id>&nome=… ── */
  useEffect(() => {
    if (loading) return;
    const conversa = params.get('conversa');
    const tel = onlyDigits(params.get('tel'));
    if (!conversa && !tel) return;
    const cliente = params.get('cliente');
    if (conversa) setSelectedId(conversa);
    else {
      const found = chats.find(c => (cliente && c.customer_id === cliente) || (tel.length >= 8 && c.phone.endsWith(tel.slice(-8))));
      if (found) setSelectedId(found.id);
      else setNewOpen({ id: cliente, name: params.get('nome') ?? '', phone: tel });
    }
    setParams({}, { replace: true });
  }, [loading, params]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Etapa do funil (das OS do cliente) e fila de aprovações ── */
  const allows = useModuleAllows();
  const hasOs = allows('/oficina/os');
  const { deals, reload: reloadDeals, version: dealsVersion } = useDeals(wid, hasOs, chats);
  const approvals = useApprovals(s => (s.workshopId === wid ? s.items : null));

  const status: InstanceStatus = instance?.status ?? 'none';
  const connected = status === 'connected';

  /** Conversas que quem está usando pode ver (setores dele; Gestor também vê as sem setor) */
  const activeIds = useMemo(() => new Set(sectors.active.map(s => s.id)), [sectors.active]);
  const myIds = useMemo(() => new Set(mySectors.map(s => s.id)), [mySectors]);
  // Arquivadas (propaganda, fornecedor…) só aparecem no filtro "Arquivadas" e não contam nos números
  const liveChats = useMemo(() => chats.filter(c => !c.archived_at), [chats]);
  const archivedChats = useMemo(() => chats.filter(c => !!c.archived_at), [chats]);
  const allowedChats = useMemo(() => !usingSectors ? liveChats
    : liveChats.filter(c => (c.sector_id && myIds.has(c.sector_id)) || (isManager && (!c.sector_id || !activeIds.has(c.sector_id)))),
  [liveChats, usingSectors, myIds, activeIds, isManager]);
  const scoped = useMemo(() => !usingSectors || sectorFilter === 'all' ? allowedChats
    : sectorFilter === 'none' ? allowedChats.filter(c => !c.sector_id || !activeIds.has(c.sector_id))
    : allowedChats.filter(c => c.sector_id === sectorFilter),
  [allowedChats, usingSectors, sectorFilter, activeIds]);
  const sectorOf = (c: WaChat) => (c.sector_id ? sectors.active.find(s => s.id === c.sector_id) ?? null : null);
  const openIn = (pred: (c: WaChat) => boolean) => allowedChats.filter(c => c.status === 'open' && pred(c));

  async function transfer(chat: WaChat, sectorId: string, opts: TransferOpts) {
    const target = sectors.active.find(s => s.id === sectorId);
    const from = sectorOf(chat);
    // Aviso ao cliente sai antes (se o WhatsApp falhar, a transferência não acontece pela metade)
    if (opts.notify) {
      try { await inboxCall('whatsapp-send', { workshop_id: chat.workshop_id, chat_id: chat.id, text: opts.notify, ...(opts.auto ? { auto_kind: 'transferencia' } : {}) }); }
      catch (e) { toast.error('Não avisou o cliente: ' + (e instanceof Error ? e.message : '')); return; }
    }
    // Chega como não lida e com "↪ Veio do…" para o setor de destino
    const { error } = await supabase.from('whatsapp_chats').update({
      sector_id: sectorId, transferred_at: new Date().toISOString(), transferred_from: from?.name ?? 'sem setor',
      transfer_note: opts.note || null, unread_count: Math.max(1, chat.unread_count),
    }).eq('id', chat.id);
    if (error) { toast.error('Não transferiu: ' + error.message); return; }
    const who = (op.balcao ? op.session?.name : null) ?? null;
    await supabase.from('whatsapp_chat_notes').insert({
      workshop_id: chat.workshop_id, chat_id: chat.id,
      body: `↪ Transferido de ${from?.name ?? 'sem setor'} para ${target ? `${target.icon} ${target.name}` : 'sem setor'}${opts.note ? `\nRecado: ${opts.note}` : ''}`,
      author_name: who,
    });
    toast.success(`Transferido para ${target?.name ?? 'sem setor'}`);
    // Saiu dos setores de quem transferiu: fecha a conversa na tela
    if (!myIds.has(sectorId) && !isManager) setSelectedId(null);
  }

  /* ── Números do topo (cada um também filtra a lista) ── */
  const waitingList = useMemo(() => scoped.filter(isAwaiting).sort((a, b) => (a.awaiting_since ?? '').localeCompare(b.awaiting_since ?? '')), [scoped]);
  const metrics = useMemo(() => {
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    const n = (f: (c: WaChat) => boolean) => scoped.filter(f).length;
    return {
      hoje: n(c => !!c.last_message_at && new Date(c.last_message_at) >= today),
      nao_lidas: n(c => c.unread_count > 0),
      aguardando: waitingList.length,
      orcamento: n(c => !!deals.get(c.id)?.quote),
      agendados: n(c => !!deals.get(c.id)?.next),
      resolvedToday: n(c => c.status === 'resolved' && !!c.resolved_at && new Date(c.resolved_at) >= today),
      followUps: n(c => followUpDue(c, now)),
    };
  }, [scoped, waitingList, deals, now]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = onlyDigits(q);
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    return (filter === 'arquivadas' ? archivedChats : scoped)
      .filter(c => {
        switch (filter) {
          case 'abertas': return c.status === 'open';
          case 'aguardando': return isAwaiting(c);
          case 'retornar': return followUpDue(c, now);
          case 'nao_lidas': return c.unread_count > 0;
          case 'hoje': return !!c.last_message_at && new Date(c.last_message_at) >= today;
          case 'orcamento': return !!deals.get(c.id)?.quote;
          case 'agendados': return !!deals.get(c.id)?.next;
          case 'finalizados': return c.status === 'resolved';
          default: return true;
        }
      })
      .filter(c => !q || chatTitle(c).toLowerCase().includes(q) || (c.name ?? '').toLowerCase().includes(q)
        || (digits.length >= 3 && c.phone.includes(digits)) || (q.length >= 3 && !!deals.get(c.id)?.searchText.includes(q)))
      // Aguardando: quem espera há mais tempo primeiro
      .sort((a, b) => filter === 'aguardando'
        ? (a.awaiting_since ?? '').localeCompare(b.awaiting_since ?? '')
        : filter === 'retornar'
          ? (a.follow_up_at ?? '').localeCompare(b.follow_up_at ?? '')
          : filter === 'agendados'
            ? (deals.get(a.id)?.next?.scheduled_at ?? '').localeCompare(deals.get(b.id)?.next?.scheduled_at ?? '')
            : (b.last_message_at ?? '').localeCompare(a.last_message_at ?? ''));
  }, [scoped, archivedChats, filter, search, now, deals]);
  // Separadores por dia só quando a lista está em ordem de data
  const byDate = !['aguardando', 'retornar', 'agendados'].includes(filter);

  const selected = allowedChats.find(c => c.id === selectedId) ?? archivedChats.find(c => c.id === selectedId) ?? null;

  async function archive(chat: WaChat, mode: 'reply' | 'always' | null) {
    const who = (op.balcao ? op.session?.name : null) ?? null;
    const { error } = await supabase.from('whatsapp_chats').update(mode
      ? { archived_at: new Date().toISOString(), archived_mode: mode, archived_by: who, unread_count: 0 }
      : { archived_at: null, archived_mode: null, archived_by: null }).eq('id', chat.id);
    if (error) { toast.error('Não salvou: ' + error.message); return; }
    if (mode) {
      toast.success(mode === 'always' ? 'Arquivada — não é cliente 🗄️' : 'Arquivada até a pessoa escrever de novo 🗄️');
      setSelectedId(null);
    } else toast.success('Conversa de volta para a lista');
  }

  async function resolve(chat: WaChat, resolved: boolean) {
    const patch = resolved
      ? { status: 'resolved' as const, resolved_at: new Date().toISOString(), unread_count: 0 }
      : { status: 'open' as const, resolved_at: null };
    setChats(prev => prev.map(c => (c.id === chat.id ? { ...c, ...patch } : c)));
    const { error } = await supabase.from('whatsapp_chats').update(patch).eq('id', chat.id);
    if (error) { toast.error('Não salvou: ' + error.message); loadChats(); return; }
    if (resolved) {
      toast.success('Conversa concluída ✓');
      // Mensagem de despedida (Configurações do WhatsApp)
      if (waSettings?.farewell_enabled && waSettings.farewell_message.trim() && connected && !chat.archived_at) {
        const text = fillTemplate(waSettings.farewell_message, { nome: firstName(chatTitle(chat)), oficina: currentWorkshop?.business_name });
        inboxCall('whatsapp-send', { workshop_id: chat.workshop_id, chat_id: chat.id, text, auto_kind: 'despedida' })
          .catch(e => toast.error('Não enviou a despedida: ' + (e instanceof Error ? e.message : '')));
      }
      // Vai para a próxima que está esperando
      const next = visible.find(c => c.id !== chat.id && isAwaiting(c));
      setSelectedId(next?.id ?? null);
    }
  }

  async function disconnect() {
    if (!wid || !confirm('Desconectar o WhatsApp da oficina? As mensagens param de chegar aqui até conectar de novo.')) return;
    try {
      await inboxCall('whatsapp-instance', { action: 'disconnect', workshop_id: wid });
      toast.success('WhatsApp desconectado');
      loadInstance();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível desconectar');
    }
  }

  if (!wid) return <WorkshopLayout><p className="text-steel-500">Selecione uma oficina.</p></WorkshopLayout>;

  const selectedDeal = selected ? deals.get(selected.id) ?? dealOf(selected) : null;
  const toggle = (f: Filter) => setFilter(cur => (cur === f ? 'abertas' : f));

  return (
    <WorkshopLayout>
      <div
        className="flex flex-col h-[calc(100dvh-56px-16px-84px-env(safe-area-inset-bottom,0px))] lg:h-[calc(100dvh-64px)] rounded-2xl overflow-hidden border border-steel-200 bg-white shadow-card"
      >
        {/* ── Barra do topo: título, indicadores e ações (no celular some com a conversa aberta) ── */}
        <header className={`${selected ? 'hidden lg:flex' : 'flex'} flex-wrap items-center gap-x-4 gap-y-2 px-3 lg:px-4 py-2 border-b border-steel-200 shrink-0`}>
          <div className="min-w-0 flex-1 xl:flex-none">
            <h1 className="text-lg font-bold text-steel-900 leading-tight">WhatsApp</h1>
            <StatusChip status={status} phone={instance?.phone_number ?? null} loaded={instanceLoaded} />
          </div>
          <div className={`order-last xl:order-none w-full xl:w-auto xl:flex-1 grid ${hasOs ? 'grid-cols-5' : 'grid-cols-3'} gap-1 xl:max-w-2xl xl:mx-auto`}>
            <Metric label="Hoje" title="Conversas com mensagem hoje" value={metrics.hoje} active={filter === 'hoje'} onClick={() => toggle('hoje')} />
            <Metric label="Não lidas" value={metrics.nao_lidas} active={filter === 'nao_lidas'} onClick={() => toggle('nao_lidas')} />
            <Metric label="Aguardando" title="Clientes esperando a nossa resposta" value={metrics.aguardando} hot active={filter === 'aguardando'} onClick={() => toggle('aguardando')} />
            {hasOs && <Metric label="Orçamentos" title="Orçamentos enviados, esperando o cliente" value={metrics.orcamento} active={filter === 'orcamento'} onClick={() => toggle('orcamento')} />}
            {hasOs && <Metric label="Agendados" title="Clientes com horário marcado de hoje em diante" value={metrics.agendados} active={filter === 'agendados'} onClick={() => toggle('agendados')} />}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {isManager && (
              <Link to="/oficina/inbox/aprovacoes" aria-label={`Aguardando sua aprovação: ${approvals?.length ?? 0}`} title="Aguardando sua aprovação"
                className={`inline-flex items-center gap-1.5 h-10 px-3 rounded-lg border border-steel-200 text-sm font-semibold text-steel-800 hover:bg-steel-50 ${RING}`}>
                <Icon name="clipboard" size={17} /><span className="hidden sm:inline">Aprovações</span>
                {!!approvals?.length && <span className="min-w-5 h-5 px-1.5 rounded-full bg-brand-600 text-white text-[11px] font-bold grid place-items-center">{approvals.length}</span>}
              </Link>
            )}
            {connected && (
              <button type="button" onClick={() => setNewOpen({ id: null, name: '', phone: '' })} className="btn-primary h-10 !py-0 !px-3.5 !gap-1.5 !shadow-none"><Icon name="plus" size={16} />Nova</button>
            )}
            <MoreMenu items={[
              ...(isManager ? [
                { label: 'Setores', icon: 'users' as const, onClick: () => setSectorsOpen(true) },
                { label: 'Status do WhatsApp', icon: 'megaphone' as const, to: '/oficina/inbox/status' },
                { label: 'Configurações', icon: 'gear' as const, to: '/oficina/inbox/configuracoes' },
              ] : []),
              { label: mute.muted ? 'Ligar o som' : 'Silenciar o som', icon: 'bell' as const, onClick: mute.toggle },
              ...(instance && status !== 'none' ? [connected
                ? { label: 'Desconectar número', icon: 'logout' as const, onClick: disconnect, danger: true }
                : { label: 'Conectar número', icon: 'zap' as const, onClick: () => setConnectOpen(true) }] : []),
            ]} />
          </div>
        </header>

        <div className="relative flex-1 min-h-0 flex">
          {/* ── Lista de conversas ── */}
          <aside className={`w-full lg:w-[330px] shrink-0 border-r border-steel-200 flex-col ${selected ? 'hidden lg:flex' : 'flex'}`}>
            <div className="px-3 pt-2.5 pb-2 border-b border-steel-200 space-y-2">
              <div className="flex gap-2">
                <div className="relative flex-1 min-w-0">
                  <Icon name="search" size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-steel-500 pointer-events-none" />
                  <input type="search" aria-label="Buscar conversa" className="input h-10 !py-0 !pl-9 !pr-2 !rounded-lg placeholder:text-steel-500"
                    title={hasOs ? 'Nome, telefone, placa, carro ou número da OS' : 'Nome ou telefone'}
                    placeholder={hasOs ? 'Nome ou placa' : 'Buscar nome'} value={search} onChange={e => setSearch(e.target.value)} />
                </div>
                {usingSectors && (isManager || mySectors.length > 1) && (
                  <select aria-label="Setor" value={sectorFilter} onChange={e => setSectorFilter(e.target.value)}
                    className={`h-10 w-[122px] rounded-lg border border-steel-200 bg-white px-2 text-[13px] font-semibold text-steel-700 ${RING}`}>
                    <option value="all">Setores ({openIn(() => true).length})</option>
                    {mySectors.map(s => <option key={s.id} value={s.id}>{s.name} ({openIn(c => c.sector_id === s.id).length})</option>)}
                    {isManager && <option value="none">Sem setor ({openIn(c => !c.sector_id || !activeIds.has(c.sector_id)).length})</option>}
                  </select>
                )}
              </div>
              <div className="flex items-center gap-1" role="group" aria-label="Filtrar conversas">
                {MAIN_FILTERS.map(f => (
                  <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
                    className={`h-10 lg:h-8 px-2.5 lg:px-2 whitespace-nowrap shrink-0 rounded-lg text-[13px] font-semibold ${RING} ${filter === f ? 'bg-steel-900 text-white' : 'text-steel-600 hover:bg-steel-100'}`}>
                    {LABEL[f]}
                  </button>
                ))}
                <select aria-label="Mais filtros" value={MAIN_FILTERS.includes(filter) ? '' : filter} onChange={e => setFilter((e.target.value || 'abertas') as Filter)}
                  className={`ml-auto h-10 lg:h-8 min-w-0 w-[76px] ${MAIN_FILTERS.includes(filter) ? '' : '!w-auto flex-1 !bg-steel-900 !text-white'} rounded-lg bg-transparent px-1.5 text-[13px] font-semibold text-steel-600 hover:bg-steel-100 ${RING}`}>
                  <option value="">{MAIN_FILTERS.includes(filter) ? 'Mais' : 'Voltar para Abertas'}</option>
                  {filter === 'hoje' && <option value="hoje">{LABEL.hoje}</option>}
                  {MORE_FILTERS.filter(f => hasOs || (f !== 'orcamento' && f !== 'agendados')).map(f => (
                    <option key={f} value={f}>{LABEL[f]}{f === 'retornar' && metrics.followUps ? ` (${metrics.followUps})` : f === 'arquivadas' && archivedChats.length ? ` (${archivedChats.length})` : ''}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Aviso de desconectado */}
            {instanceLoaded && !connected && (
              <div className="mx-3 mt-3 rounded-xl border border-alert-500/30 bg-alert-500/5 p-3">
                <p className="text-sm font-bold text-alert-600">
                  {status === 'none' ? 'Conecte o WhatsApp da oficina' : status === 'banned' ? 'Número bloqueado pelo WhatsApp' : 'WhatsApp desconectado'}
                </p>
                <p className="text-xs text-steel-600 mt-0.5">
                  {status === 'none'
                    ? 'Leia o QR code com o celular da oficina para receber e responder os clientes aqui.'
                    : 'As mensagens não estão sendo enviadas nem recebidas.'}
                </p>
                <button type="button" onClick={() => setConnectOpen(true)} className="btn-primary text-sm w-full mt-2">
                  {status === 'none' ? 'Conectar pelo QR code' : 'Reconectar'}
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto">
              {loading ? (
                <div aria-label="Carregando conversas">
                  {Array.from({ length: 7 }, (_, i) => (
                    <div key={i} className="flex gap-3 px-3 py-3 border-b border-steel-100 animate-pulse">
                      <div className="h-10 w-10 rounded-full bg-steel-100" /><div className="flex-1 space-y-2 pt-1"><div className="h-3 w-1/2 rounded bg-steel-100" /><div className="h-3 w-4/5 rounded bg-steel-100" /></div>
                    </div>
                  ))}
                </div>
              ) : loadError && chats.length === 0 ? (
                <div className="text-center px-6 py-12">
                  <p className="font-semibold text-steel-900">Não consegui carregar as conversas</p>
                  <p className="text-sm text-steel-500 mt-1">Confira a internet e tente de novo.</p>
                  <button type="button" onClick={() => { setLoading(true); loadChats(); }} className="btn-primary mt-4">Tentar de novo</button>
                </div>
              ) : visible.length === 0 ? (
                <div className="text-center px-6 py-12">
                  <Icon name="chat" size={32} className="mx-auto text-steel-300" />
                  <p className="font-semibold text-steel-800 mt-2">
                    {chats.length === 0 ? 'Nenhuma conversa ainda' : search ? `Nada encontrado para “${search.trim()}”` : 'Nenhuma conversa aqui'}
                  </p>
                  {chats.length === 0 ? connected && (
                    <p className="text-sm text-steel-500 mt-1">Quando um cliente mandar mensagem para a oficina, ela aparece aqui.</p>
                  ) : (
                    <button type="button" onClick={() => { setSearch(''); setFilter('abertas'); }} className="mt-2 text-sm font-semibold text-brand-700 underline underline-offset-2">Ver conversas abertas</button>
                  )}
                </div>
              ) : (
                visible.map((c, i) => {
                  const day = byDate ? dayGroup(c.last_message_at, now) : '';
                  return (
                    <div key={c.id}>
                      {byDate && day !== (i ? dayGroup(visible[i - 1].last_message_at, now) : '') && (
                        <p className="px-3 py-1 bg-steel-50 border-b border-steel-100 text-[11px] font-semibold text-steel-500">{day}</p>
                      )}
                      <ChatRow c={c} now={now} active={c.id === selectedId} stage={deals.get(c.id)?.stage ?? null}
                        sector={usingSectors && sectorFilter === 'all' ? sectorOf(c) : null} onPick={pick} />
                    </div>
                  );
                })
              )}
            </div>
            {visible.length > 0 && (
              <p className="text-[11px] text-steel-500 text-center py-1 border-t border-steel-100">
                {visible.length} conversa{visible.length === 1 ? '' : 's'}{search ? ' · busca ativa' : filter !== 'abertas' ? ` · ${LABEL[filter].toLowerCase()}` : ''}
              </p>
            )}
          </aside>

          {/* ── Conversa aberta ── */}
          {selected ? (
            <>
              <section className="flex-1 min-w-0 flex">
                <ChatView
                  chat={selected}
                  workshopId={wid}
                  connected={connected}
                  onBack={() => setSelectedId(null)}
                  onToggleClient={() => { setPanelTab(null); setShowClient(!showClient); }}
                  deal={selectedDeal!}
                  hasOs={hasOs}
                  onStageChanged={reloadDeals}
                  onOpenPanel={openPanel}
                  clientOpen={showClient}
                  onResolve={r => resolve(selected, r)}
                  onConnect={() => setConnectOpen(true)}
                  sectors={usingSectors ? sectors.active : undefined}
                  onTransfer={(sectorId, opts) => transfer(selected, sectorId, opts)}
                  onArchive={mode => archive(selected, mode)}
                  transferText={waSettings?.transfer_enabled && waSettings.transfer_message.trim()
                    ? s => fillTemplate(waSettings.transfer_message, { nome: firstName(chatTitle(selected)), oficina: currentWorkshop?.business_name, setor: s.name.toLowerCase() })
                    : null}
                />
              </section>
              {/* Painel do cliente: coluna fixa em tela larga; nas outras abre por cima da conversa */}
              {showClient && (
                <aside className="absolute inset-y-0 right-0 z-20 w-full md:w-[320px] min-[1440px]:static min-[1440px]:w-[310px] shrink-0 border-l border-steel-200 shadow-xl min-[1440px]:shadow-none">
                  <ClientPanel
                    chat={selected}
                    workshopId={wid}
                    deal={selectedDeal!}
                    openTab={panelTab}
                    version={dealsVersion}
                    onOsChanged={reloadDeals}
                    onClose={() => setShowClient(false)}
                    onLinked={() => loadChats()}
                  />
                </aside>
              )}
            </>
          ) : (
            <QueueSummary waiting={waitingList} followUps={metrics.followUps} resolvedToday={metrics.resolvedToday}
              approvals={isManager ? approvals?.length ?? 0 : null} now={now} connected={connected}
              onOpen={pick} onNew={() => setNewOpen({ id: null, name: '', phone: '' })} onFollowUps={() => setFilter('retornar')}
              links={([
                { to: '/oficina/agenda', label: 'Agenda', icon: 'calendar' },
                { to: '/oficina/comercial', label: 'Comercial', icon: 'trend' },
                { to: '/oficina/inbox/painel', label: 'Painel do WhatsApp', icon: 'bars' },
              ] as const).filter(l => allows(l.to) && (isManager || l.to !== '/oficina/inbox/painel'))} />
          )}
        </div>
      </div>

      {connectOpen && (
        <ConnectWhatsApp workshopId={wid} onClose={() => { setConnectOpen(false); loadInstance(); }}
          onConnected={() => { setConnectOpen(false); loadInstance(); }} />
      )}
      {sectorsOpen && (
        <SectorsModal workshopId={wid} sectors={sectors.list} reload={sectors.reload} onClose={() => setSectorsOpen(false)} />
      )}
      {newOpen && (
        <NewChat workshopId={wid} initial={newOpen.phone ? newOpen : null} onClose={() => setNewOpen(false)}
          onStarted={id => { setNewOpen(false); loadChats().then(() => setSelectedId(id)); }} />
      )}
    </WorkshopLayout>
  );
}

function StatusChip({ status, phone, loaded }: { status: InstanceStatus; phone: string | null; loaded: boolean }) {
  if (!loaded) return <p className="text-xs text-steel-400">…</p>;
  const map: Record<InstanceStatus, { dot: string; label: string }> = {
    connected:    { dot: 'bg-emerald-500', label: 'Conectado' },
    connecting:   { dot: 'bg-pending-500', label: 'Conectando…' },
    disconnected: { dot: 'bg-alert-500', label: 'Desconectado' },
    banned:       { dot: 'bg-alert-500', label: 'Número bloqueado' },
    none:         { dot: 'bg-steel-300', label: 'Não conectado' },
  };
  const s = map[status];
  return (
    <p className="text-[11px] text-steel-500 flex items-center gap-1.5 whitespace-nowrap" title={phone ? `${s.label}: ${fmtPhone(phone)}` : s.label}>
      <span className={`h-2 w-2 rounded-full shrink-0 ${s.dot}`} />{s.label}
      {status === 'connected' && phone && <span className="hidden sm:inline">· {fmtPhone(phone)}</span>}
    </p>
  );
}

const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';

/** Hoje · Ontem · Esta semana · Mais antigas */
function dayGroup(iso: string | null, now: number) {
  if (!iso) return 'Sem mensagens';
  const d = new Date(iso); d.setHours(0, 0, 0, 0);
  const t = new Date(now); t.setHours(0, 0, 0, 0);
  const diff = Math.round((t.getTime() - d.getTime()) / 86400000);
  return diff <= 0 ? 'Hoje' : diff === 1 ? 'Ontem' : diff < 7 ? 'Últimos 7 dias' : 'Mais antigas';
}

function Metric({ label, title, value, hot, active, onClick }: {
  label: string; title?: string; value: number; hot?: boolean; active: boolean; onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} title={title ?? label}
      className={`min-h-[44px] rounded-lg px-0 lg:px-3 py-1 text-center xl:text-left border ${RING} ${active ? 'border-steel-900 bg-steel-50' : 'border-steel-200 hover:bg-steel-50'}`}>
      <span className={`block text-base font-bold leading-tight tabular-nums ${hot && value ? 'text-brand-600' : 'text-steel-900'}`}>{value}</span>
      <span className="block text-[11px] tracking-tight lg:tracking-normal leading-tight text-steel-600 truncate">{label}</span>
    </button>
  );
}

type MenuItem = { label: string; icon: 'users' | 'megaphone' | 'gear' | 'bell' | 'logout' | 'zap'; to?: string; onClick?: () => void; danger?: boolean };
/** Ações do dia a dia ficam à vista; o resto aqui, com nome */
function MoreMenu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', down); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', esc); };
  }, [open]);
  const cls = (d?: boolean) => `w-full flex items-center gap-2.5 h-11 lg:h-10 px-3 rounded-lg text-sm font-medium hover:bg-steel-50 ${RING} ${d ? 'text-alert-600' : 'text-steel-800'}`;
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen(v => !v)} aria-label="Mais opções" aria-haspopup="menu" aria-expanded={open}
        className={`h-10 w-10 grid place-items-center rounded-lg text-steel-700 hover:bg-steel-100 ${RING}`}><InboxIcon name="dots" /></button>
      {open && (
        <div role="menu" className="absolute right-0 top-full mt-1 w-56 rounded-xl border border-steel-200 bg-white shadow-xl z-40 p-1.5">
          {items.map(i => i.to
            ? <Link key={i.label} role="menuitem" to={i.to} className={cls()}><Icon name={i.icon} size={17} />{i.label}</Link>
            : <button key={i.label} role="menuitem" type="button" className={cls(i.danger)} onClick={() => { setOpen(false); i.onClick?.(); }}><Icon name={i.icon} size={17} />{i.label}</button>)}
        </div>
      )}
    </div>
  );
}

/** Começar conversa: escolhe um cliente (ou digita o número) e manda a primeira mensagem */
function NewChat({ workshopId, initial, onClose, onStarted }: {
  workshopId: string; initial: { id: string | null; name: string; phone: string } | null;
  onClose: () => void; onStarted: (chatId: string) => void;
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ id: string; full_name: string; phone: string | null }[]>([]);
  const [picked, setPicked] = useState<{ id: string | null; name: string; phone: string } | null>(initial);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2 || picked) { setResults([]); return; }
    const t = setTimeout(async () => {
      const digits = onlyDigits(term);
      let query = supabase.from('customers').select('id, full_name, phone').eq('workshop_id', workshopId).not('phone', 'is', null).limit(8);
      query = digits.length >= 4 ? query.ilike('phone', `%${digits.slice(-8)}%`) : query.ilike('full_name', `%${term}%`);
      const { data } = await query;
      setResults(data ?? []);
    }, 250);
    return () => clearTimeout(t);
  }, [q, workshopId, picked]);

  const typedDigits = onlyDigits(q);
  const canUseTyped = !picked && typedDigits.length >= 10 && typedDigits.length <= 13;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const target = picked ?? (canUseTyped ? { id: null, name: '', phone: typedDigits } : null);
    if (!target) { toast.error('Escolha um cliente ou digite o número com DDD'); return; }
    if (!text.trim()) { toast.error('Escreva a mensagem'); return; }
    setSending(true);
    try {
      const r = await inboxCall<{ chat_id: string }>('whatsapp-send', {
        workshop_id: workshopId, phone: target.phone, name: target.name || null, customer_id: target.id, text,
      });
      toast.success('Mensagem enviada ✓');
      onStarted(r.chat_id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível enviar');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-steel-900/60 grid place-items-center p-4" onClick={onClose}>
      <form onSubmit={submit} onClick={e => e.stopPropagation()} className="card max-w-md w-full space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Nova conversa</h2>
          <button type="button" onClick={onClose} className="text-steel-400 hover:text-steel-700 text-xl">✕</button>
        </div>

        <div>
          <label className="label">Para</label>
          {picked ? (
            <div className="flex items-center gap-2 rounded-xl border border-steel-200 px-3 py-2">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate">{picked.name || fmtPhone(picked.phone)}</p>
                {picked.name && <p className="text-xs text-steel-500">{fmtPhone(picked.phone)}</p>}
              </div>
              <button type="button" onClick={() => { setPicked(null); setQ(''); }} className="text-steel-400 hover:text-steel-700">✕</button>
            </div>
          ) : (
            <>
              <input className="input" autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Nome do cliente ou número com DDD" />
              {results.length > 0 && (
                <div className="mt-2 rounded-xl border border-steel-200 divide-y divide-steel-100 overflow-hidden max-h-56 overflow-y-auto">
                  {results.map(r => (
                    <button key={r.id} type="button" onClick={() => setPicked({ id: r.id, name: r.full_name, phone: r.phone ?? '' })}
                      className="w-full text-left px-3 py-2 hover:bg-steel-50">
                      <span className="block text-sm font-semibold truncate">{r.full_name}</span>
                      <span className="block text-xs text-steel-500">{fmtPhone(r.phone)}</span>
                    </button>
                  ))}
                </div>
              )}
              {canUseTyped && results.length === 0 && (
                <p className="text-xs text-steel-500 mt-1.5">Enviar para {fmtPhone(typedDigits)}</p>
              )}
            </>
          )}
        </div>

        <div>
          <label className="label">Mensagem</label>
          <textarea className="input min-h-[96px]" value={text} onChange={e => setText(e.target.value)} placeholder="Olá! Aqui é da oficina…" />
        </div>

        <button type="submit" disabled={sending} className="btn-primary w-full">{sending ? 'Enviando…' : 'Enviar pelo WhatsApp'}</button>
      </form>
    </div>
  );
}
