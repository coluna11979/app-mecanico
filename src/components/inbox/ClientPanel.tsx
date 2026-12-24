import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/ui/Toast';
import LicensePlate from '@/components/os/LicensePlate';
import CustomerForm from '@/components/customers/CustomerForm';
import { fmtBRL, fmtPhone, osNumber, osStatusColor, osStatusLabel, statusChange } from '@/components/os/osHelpers';
import { onlyDigits, timeAgo } from '@/lib/customers';
import { SEGMENTS, customerInsight, fmtMonthYear, serviceDueDays, type InsOs, type InsRec } from '@/lib/customerInsights';
import { chatTitle, followUpDue, followUpLabel, useComposeInject, type WaChat } from '@/lib/inbox';
import type { Customer, Vehicle } from '@/types/database';
import { Icon } from '@/components/home/ui';
import { fmtWhen, type Deal } from '@/lib/inboxDeals';
import ChatAvatar from './ChatAvatar';
import ChatNotes from './ChatNotes';
import FollowUp from './FollowUp';
import LeadBox from './LeadBox';
import { useModuleAllows } from '@/lib/modules';

type PanelOs = InsOs & {
  number: number | null; title: string; started_at: string | null;
};

const OPEN = ['open', 'awaiting_approval', 'approved', 'in_progress'];
/** OS em andamento mostradas antes do "ver mais" */
const OPEN_SHOWN = 3;
export type PanelTab = 'cliente' | 'notas' | 'retorno';

/** Painel da direita: quem é o contato na oficina (cliente, carros, OS), notas da equipe e retorno */
export default function ClientPanel({ chat, workshopId, deal, openTab, version, onOsChanged, onLinked, onClose }: {
  chat: WaChat; workshopId: string; deal: Deal;
  /** Aba pedida por um atalho da conversa (n muda a cada clique) */
  openTab?: { tab: PanelTab; n: number } | null;
  /** Muda quando alguma OS mudou: recarrega o painel */
  version: number; onOsChanged: () => void; onLinked: (customerId: string | null) => void; onClose?: () => void;
}) {
  const [customer, setCustomer] = useState<Customer | null>(null);
  // Sem OS (ex.: pacote Atendimento): visitas, gasto, recomendações e OS ficariam sempre vazios
  const hasOs = useModuleAllows()('/oficina/os');
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [os, setOs] = useState<PanelOs[]>([]);
  const [recs, setRecs] = useState<InsRec[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const loadedFor = useRef<string | null>(null);
  const [allOpen, setAllOpen] = useState(false);
  const [tab, setTab] = useState<PanelTab>('cliente');
  const pushCompose = useComposeInject(s => s.push);

  // Trocou de conversa: volta para a aba do cliente (ou para o retorno, se ele vence hoje)
  useEffect(() => { setTab(followUpDue(chat) ? 'retorno' : 'cliente'); }, [chat.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (openTab) setTab(openTab.tab); }, [openTab]);

  useEffect(() => {
    if (!chat.customer_id) { setCustomer(null); setVehicles([]); setOs([]); setRecs([]); return; }
    let alive = true;
    // Atualização em segundo plano (mesmo cliente) não pisca a tela
    if (loadedFor.current !== chat.customer_id) setLoading(true);
    Promise.all([
      supabase.from('customers').select('*').eq('id', chat.customer_id).maybeSingle(),
      supabase.from('vehicles').select('*').eq('customer_id', chat.customer_id).order('created_at'),
      supabase.from('service_orders')
        .select('id, number, title, category, customer_id, vehicle_id, status, quote_status, price, created_at, completed_at, rework_of_id, started_at')
        .eq('customer_id', chat.customer_id).order('created_at', { ascending: false }).limit(300),
      supabase.from('service_recommendations').select('id, customer_id, vehicle_id, description, recommended_at')
        .eq('customer_id', chat.customer_id).eq('status', 'pending').order('recommended_at', { ascending: false }),
    ]).then(([c, v, o, r]) => {
      if (!alive) return;
      setCustomer((c.data as Customer) ?? null);
      setVehicles((v.data as Vehicle[]) ?? []);
      setOs((o.data as PanelOs[]) ?? []);
      setRecs((r.data as InsRec[]) ?? []);
      loadedFor.current = chat.customer_id;
      setLoading(false);
    });
    return () => { alive = false; };
  }, [chat.customer_id, version]);

  // Perfil do cliente (mesma conta da ficha). VIP precisa da base inteira, então aqui fica de fora.
  const ins = useMemo(() => {
    if (!chat.customer_id || !os.length) return null;
    const rows = os.map(o => ({ ...o, price: Number(o.price ?? 0) }));
    return customerInsight(rows, recs, { shopTicket: 0, oilTicket: 0, vipThreshold: Infinity });
  }, [os, recs, chat.customer_id]);

  /** Cliente respondeu na conversa: aprova (pelo WhatsApp) ou marca que não aprovou, sem sair do Inbox */
  async function decide(o: PanelOs, approved: boolean) {
    if (!approved && !confirm(`O cliente não aprovou o orçamento da OS ${osNumber(o)}?`)) return;
    const { patch, message } = approved
      ? statusChange(o, 'approved', { channel: 'whatsapp' })
      : statusChange(o, 'cancelled', { declined: true });
    const { error } = await supabase.from('service_orders').update(patch).eq('id', o.id);
    if (error) { toast.error('Não salvou: ' + error.message); return; }
    toast.success(message);
    onOsChanged();
  }

  async function link(customerId: string | null) {
    const { error } = await supabase.from('whatsapp_chats').update({ customer_id: customerId }).eq('id', chat.id);
    if (error) { toast.error('Não salvou: ' + error.message); return; }
    onLinked(customerId);
  }

  /** Recomendação pendente → mensagem pronta na caixa de texto */
  function remind(r: InsRec) {
    const first = (customer?.full_name ?? chatTitle(chat)).trim().split(/\s+/)[0];
    const car = vehicles.find(v => v.id === r.vehicle_id);
    const when = new Date(r.recommended_at).toLocaleDateString('pt-BR', { month: 'long' });
    pushCompose(
      `Olá${first ? `, ${first}` : ''}! Na visita de ${when}${car ? ` com o ${car.model}` : ''} a gente recomendou: *${r.description}*. ` +
      'Quer aproveitar e agendar? Tenho horários essa semana.',
    );
  }

  function copyPhone() {
    let d = onlyDigits(chat.phone);
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    navigator.clipboard?.writeText(d).then(() => toast.success('Telefone copiado'), () => toast.error('Não copiou'));
  }

  const open = os.filter(o => OPEN.includes(o.status));
  const seg = ins ? SEGMENTS[ins.segment] : null;
  const dueDays = ins ? serviceDueDays(ins) : null;
  const tel = onlyDigits(chat.phone);
  const newOsLink = `/oficina/os?nova=1&cliente=${customer?.id ?? ''}${vehicles.length === 1 ? `&veiculo=${vehicles[0].id}` : ''}`;
  const missing = [
    vehicles.length === 0 ? 'veículo' : vehicles.some(v => !v.plate?.trim()) ? 'placa' : null,
    customer && !customer.cpf ? 'CPF' : null,
    customer && !customer.email ? 'e-mail' : null,
  ].filter(Boolean) as string[];

  return (
    <div className="h-full flex flex-col bg-white">
      {/* Cabeçalho: quem é, selo do cliente e telefone */}
      <div className="px-4 pt-4 pb-3 border-b border-steel-100">
        <div className="flex items-center gap-3">
          <ChatAvatar chat={chat} size={44} />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-steel-900 truncate">{chatTitle(chat)}</p>
            <div className="flex flex-wrap gap-1 mt-0.5">
              {!chat.customer_id ? (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-steel-100 text-steel-500">Sem cadastro</span>
              ) : seg && (
                <span title={seg.hint} className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${seg.cls}`}>{seg.icon} {seg.label}</span>
              )}
              {chat.source === 'site' && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-brand-50 text-brand-700" title="Começou pelo site da oficina">Veio do site</span>}
              {chat.source === 'anuncio' && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-steel-100 text-steel-700" title="Recepcionado por um bot de anúncio">Anúncio: {chat.source_label ?? '—'}</span>}
              {customer?.contact_opt_out && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-pending-100 text-pending-800" title="Pediu para não receber mensagens de marketing">🚫 sem marketing</span>}
            </div>
            {chat.name && customer && chat.name !== customer.full_name && (
              <p className="text-[11px] text-steel-400 truncate mt-0.5">No WhatsApp: {chat.name}</p>
            )}
          </div>
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Fechar dados do cliente"
              className="self-start h-9 w-9 -mr-2 -mt-1 shrink-0 grid place-items-center rounded-lg text-steel-500 hover:bg-steel-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><Icon name="close" size={16} /></button>
          )}
        </div>
        <div className="flex items-center gap-3 mt-3 text-sm">
          <span className="text-steel-700 flex-1 truncate">{fmtPhone(chat.phone)}</span>
          <a href={`tel:+${tel.startsWith('55') ? tel : `55${tel}`}`} className="text-xs font-semibold text-brand-600 hover:underline">Ligar</a>
          <button type="button" onClick={copyPhone} className="text-xs font-semibold text-steel-500 hover:text-steel-800">Copiar</button>
        </div>
      </div>

      {/* Abas */}
      <div className="flex border-b border-steel-100 px-2">
        {([
          ['cliente', 'Cliente'],
          ['notas', 'Notas'],
          ['retorno', chat.follow_up_at ? `Retorno ${followUpLabel(chat.follow_up_at)}` : 'Retorno'],
        ] as [PanelTab, string][]).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setTab(k)}
            className={`flex-1 h-10 text-[13px] font-semibold border-b-2 -mb-px truncate ${tab === k ? 'border-brand-500 text-steel-900'
              : k === 'retorno' && followUpDue(chat) ? 'border-transparent text-pending-700' : 'border-transparent text-steel-500 hover:text-steel-800'}`}>
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {tab === 'notas' ? (
          <ChatNotes chatId={chat.id} workshopId={workshopId} />
        ) : tab === 'retorno' ? (
          <FollowUp chat={chat} />
        ) : !chat.customer_id ? (
          <>
            <LeadBox chat={chat} />
            <NotLinked chat={chat} workshopId={workshopId} onPick={id => link(id)} onCreate={() => setCreating(true)} />
          </>
        ) : loading || !customer ? (
          <p className="text-sm text-steel-500">Carregando…</p>
        ) : (
          <>
            {/* O que está em jogo agora: orçamento aberto e próximo horário */}
            {hasOs && (deal.quote || deal.next) && (
              <div className="rounded-xl border border-steel-200 divide-y divide-steel-100">
                {deal.quote && (
                  <Link to={`/oficina/os/${deal.quote.id}`} className="block px-3 py-2.5 hover:bg-steel-50 rounded-t-xl">
                    <span className="flex items-center justify-between gap-2 text-xs"><span className="font-semibold text-brand-700">Orçamento enviado</span><span className="text-steel-500">OS {osNumber(deal.quote)}</span></span>
                    <span className="block text-xl font-bold text-steel-900 tabular-nums mt-0.5">{fmtBRL(deal.quote.price)}</span>
                    <span className="block text-[13px] text-steel-600 truncate">{deal.quote.title}</span>
                  </Link>
                )}
                {deal.next?.scheduled_at && (
                  <Link to={`/oficina/os/${deal.next.id}`} className="flex items-center gap-2 px-3 py-2.5 hover:bg-steel-50 rounded-b-xl">
                    <Icon name="calendar" size={17} className="text-steel-600" />
                    <span className="text-sm text-steel-800"><b>{fmtWhen(deal.next.scheduled_at)}</b><span className="block text-[13px] text-steel-600">{deal.next.title}</span></span>
                  </Link>
                )}
              </div>
            )}

            <div className="space-y-2">
              {hasOs && (open[0]
                ? <Link to={`/oficina/os/${(deal.quote ?? deal.active ?? open[0]).id}`} className="btn-primary w-full !py-0 h-11 !shadow-none">Abrir OS</Link>
                : <Link to={newOsLink} className="btn-primary w-full !py-0 h-11 !shadow-none">Abrir OS nova</Link>)}
              <div className="grid grid-cols-2 gap-2">
                <Link to={`/oficina/clientes/${customer.id}`} className={SEC_BTN}>Ver histórico</Link>
                <button type="button" onClick={() => setTab('retorno')} className={SEC_BTN}>Criar retorno</button>
              </div>
              {hasOs && open[0] && <Link to={newOsLink} className="block text-center text-[13px] font-semibold text-steel-600 hover:text-steel-900 underline underline-offset-2">Abrir outra OS</Link>}
            </div>

            {missing.length > 0 && (
              <p className="rounded-lg bg-steel-50 px-3 py-2 text-[13px] text-steel-700">
                Falta no cadastro: <b>{missing.join(', ')}</b>. <Link to={`/oficina/clientes/${customer.id}`} className="font-semibold text-brand-700 underline underline-offset-2">Completar</Link>
              </p>
            )}

            <LeadBox chat={chat} />

            {/* Situação: última visita e próxima revisão/visita */}
            {hasOs && ins && ins.visits > 0 && (
              <div className="rounded-2xl border border-steel-200 p-3 space-y-1.5">
                <Line label="Última visita" value={timeAgo(ins.lastVisit)} />
                {dueDays != null && (
                  <Line label="Troca de óleo" tone={dueDays < 0 ? 'warn' : dueDays <= 30 ? 'soon' : undefined}
                    value={dueDays < 0 ? `vencida há ${-dueDays} dias` : dueDays <= 30 ? `vence em ${dueDays} dias` : `em ~${Math.round(dueDays / 30)} meses`} />
                )}
                {ins.nextExpected && (
                  <Line label="Próxima visita" tone={ins.overdueDays > 30 ? 'warn' : undefined}
                    value={ins.overdueDays > 0 ? `atrasada ${ins.overdueDays} dias` : fmtMonthYear(ins.nextExpected)} />
                )}
              </div>
            )}

            {hasOs && (
              <div className="grid grid-cols-2 gap-2">
                <Stat label="Gasto total" value={fmtBRL(ins?.spent ?? 0)} />
                <Stat label="Visitas" value={String(ins?.visits ?? 0)} />
              </div>
            )}

            {hasOs && recs.length > 0 && (
              <Section title="Recomendado na última visita" count={recs.length}>
                <div className="space-y-1.5">
                  {recs.slice(0, 4).map(r => (
                    <div key={r.id} className="rounded-xl border border-brand-200 bg-brand-50/40 px-2.5 py-2">
                      <p className="text-sm font-semibold text-steel-800">{r.description}</p>
                      <div className="flex items-center justify-between mt-0.5">
                        <span className="text-[11px] text-steel-500">{timeAgo(r.recommended_at)}</span>
                        <button type="button" onClick={() => remind(r)} className="text-[11px] font-bold text-brand-600 hover:underline">Lembrar o cliente ›</button>
                      </div>
                    </div>
                  ))}
                </div>
              </Section>
            )}

            <Section title="Veículos">
              {vehicles.length === 0 ? <Empty>Nenhum carro cadastrado</Empty> : vehicles.map(v => (
                <div key={v.id} className="flex items-center gap-2 py-1.5">
                  <LicensePlate plate={v.plate} size="sm" />
                  <span className="text-sm text-steel-700 truncate">{v.make} {v.model}{v.year ? ` ${v.year}` : ''}</span>
                </div>
              ))}
            </Section>

            {hasOs && <Section title="OS em andamento" count={open.length}>
              {open.length === 0 ? <Empty>Nenhuma OS aberta</Empty> : (
                <>
                  {/* Aguardando aprovação primeiro (é onde se aprova pela conversa) */}
                  {[...open].sort((a, b) => Number(b.status === 'awaiting_approval') - Number(a.status === 'awaiting_approval'))
                    .slice(0, allOpen ? undefined : OPEN_SHOWN)
                    .map(o => <OsRow key={o.id} o={o} onDecide={ok => decide(o, ok)} />)}
                  {open.length > OPEN_SHOWN && (
                    <button type="button" onClick={() => setAllOpen(v => !v)} className="text-xs font-semibold text-brand-600 hover:underline">
                      {allOpen ? 'Mostrar menos' : `Ver mais ${open.length - OPEN_SHOWN}`}
                    </button>
                  )}
                </>
              )}
            </Section>}

            {hasOs && os.length > open.length && (
              <Section title="Últimas OS" count={os.length - open.length} collapsible storageKey="inbox_panel_last_os">
                {os.filter(o => !open.includes(o)).slice(0, 5).map(o => <OsLine key={o.id} o={o} />)}
                <Link to={`/oficina/clientes/${customer.id}`} className="block text-xs font-semibold text-brand-600 hover:underline mt-1.5">
                  Ver todas na ficha →
                </Link>
              </Section>
            )}

            {customer.notes && (
              <Section title="Observações do cadastro">
                <p className="text-sm text-steel-700 whitespace-pre-wrap">{customer.notes}</p>
              </Section>
            )}

            <button type="button" onClick={() => link(null)} className="text-xs text-steel-400 hover:text-alert-600 underline">
              Não é este cliente? Desvincular
            </button>
          </>
        )}
      </div>

      {creating && (
        <CustomerForm
          workshopId={workshopId}
          initial={{ full_name: chat.name ?? '', phone: chat.phone }}
          source={chat.source === 'site' ? 'site' : undefined}
          onClose={() => setCreating(false)}
          onSaved={id => { setCreating(false); link(id); }}
        />
      )}
    </div>
  );
}

function Line({ label, value, tone }: { label: string; value: string; tone?: 'warn' | 'soon' }) {
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="text-steel-500">{label}</span>
      <span className={`font-semibold ${tone === 'warn' ? 'text-alert-600' : tone === 'soon' ? 'text-pending-700' : 'text-steel-800'}`}>{value}</span>
    </div>
  );
}

/** Contato sem cadastro: procurar cliente existente ou cadastrar */
function NotLinked({ chat, workshopId, onPick, onCreate }: {
  chat: WaChat; workshopId: string; onPick: (id: string) => void; onCreate: () => void;
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ id: string; full_name: string; phone: string | null }[]>([]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setResults([]); return; }
    const t = setTimeout(async () => {
      const digits = onlyDigits(term);
      let query = supabase.from('customers').select('id, full_name, phone').eq('workshop_id', workshopId).limit(8);
      query = digits.length >= 4 ? query.ilike('phone', `%${digits.slice(-8)}%`) : query.ilike('full_name', `%${term}%`);
      const { data } = await query;
      setResults(data ?? []);
    }, 250);
    return () => clearTimeout(t);
  }, [q, workshopId]);

  return (
    <div className="space-y-3">
      <div className="rounded-xl bg-pending-500/10 px-3 py-2.5">
        <p className="text-sm font-semibold text-pending-700">Contato ainda não está no cadastro</p>
        <p className="text-xs text-steel-600 mt-0.5">Cadastre ou ligue a um cliente para ver carros e OS aqui.</p>
      </div>
      <button type="button" onClick={onCreate} className="btn-primary w-full text-sm">+ Cadastrar cliente</button>
      <div>
        <label className="label">Ou ligar a um cliente existente</label>
        <input className="input text-sm" value={q} onChange={e => setQ(e.target.value)} placeholder="Nome ou telefone…" />
        {results.length > 0 && (
          <div className="mt-2 rounded-xl border border-steel-200 divide-y divide-steel-100 overflow-hidden">
            {results.map(r => (
              <button key={r.id} type="button" onClick={() => onPick(r.id)} className="w-full text-left px-3 py-2 hover:bg-steel-50">
                <span className="block text-sm font-semibold text-steel-800 truncate">{r.full_name}</span>
                <span className="block text-xs text-steel-500">{fmtPhone(r.phone) || 'sem telefone'}</span>
              </button>
            ))}
          </div>
        )}
        {q.trim().length >= 2 && results.length === 0 && <p className="text-xs text-steel-400 mt-2">Nenhum cliente encontrado para “{q.trim()}”.</p>}
      </div>
      <p className="text-[11px] text-steel-400">WhatsApp: {chat.name || 'sem nome'} · {fmtPhone(chat.phone)}</p>
    </div>
  );
}

function OsRow({ o, onDecide }: { o: PanelOs; onDecide?: (approved: boolean) => void }) {
  const waiting = o.status === 'awaiting_approval' && !!onDecide;
  return (
    <div className={`rounded-xl border mb-1.5 overflow-hidden ${waiting ? 'border-pending-300' : 'border-steel-200'}`}>
      <Link to={`/oficina/os/${o.id}`} className="block px-3 py-2 hover:bg-steel-50">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-steel-500">{osNumber(o)}</span>
          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${osStatusColor(o)}`}>{osStatusLabel(o)}</span>
        </div>
        <p className="text-sm font-semibold text-steel-800 truncate">{o.title}</p>
        <p className="text-xs text-steel-500">{fmtBRL(o.price)} · {new Date(o.created_at).toLocaleDateString('pt-BR')}</p>
      </Link>
      {waiting && (
        <div className="flex border-t border-pending-200">
          <button type="button" onClick={() => onDecide!(true)}
            className="flex-1 py-1.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800">Cliente aprovou</button>
          <button type="button" onClick={() => onDecide!(false)}
            className="px-3 py-1.5 text-xs font-semibold text-alert-600 bg-white hover:bg-alert-500/5">Não aprovou</button>
        </div>
      )}
    </div>
  );
}

/** Linha compacta do histórico: nº · serviço · situação · valor */
function OsLine({ o }: { o: PanelOs }) {
  return (
    <Link to={`/oficina/os/${o.id}`} className="flex items-center gap-2 py-1.5 border-b border-steel-100 last:border-0 hover:bg-steel-50 -mx-1 px-1 rounded">
      <span className="text-[11px] font-bold text-steel-400 shrink-0">{osNumber(o)}</span>
      <span className="text-sm text-steel-700 truncate flex-1">{o.title}</span>
      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${osStatusColor(o)}`}>{osStatusLabel(o)}</span>
      <span className="text-xs text-steel-500 tabular-nums shrink-0">{fmtBRL(o.price)}</span>
    </Link>
  );
}

const SEC_BTN = 'h-10 grid place-items-center rounded-lg border border-steel-200 text-[13px] font-semibold text-steel-800 hover:bg-steel-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-steel-200 px-3 py-2 text-steel-900">
      <p className="text-xs text-steel-600">{label}</p>
      <p className="text-lg font-bold">{value}</p>
    </div>
  );
}

function Section({ title, count, collapsible, storageKey, children }: {
  title: string; count?: number; collapsible?: boolean; storageKey?: string; children: React.ReactNode;
}) {
  // Recolhível começa fechado; lembra a escolha neste aparelho
  const [open, setOpen] = useState(() => {
    if (!collapsible) return true;
    try { return storageKey ? localStorage.getItem(storageKey) === '1' : false; } catch { return false; }
  });
  function toggle() {
    setOpen(v => {
      try { if (storageKey) localStorage.setItem(storageKey, v ? '0' : '1'); } catch { /* sem localStorage */ }
      return !v;
    });
  }
  const label = <>{title}{count != null && count > 0 && <span className="ml-1 text-steel-400">({count})</span>}</>;
  return (
    <div>
      {collapsible ? (
        <button type="button" onClick={toggle} aria-expanded={open}
          className="w-full flex items-center justify-between text-[13px] font-bold text-steel-900 mb-1.5">
          <span>{label}</span>
          <span className={`text-[10px] transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
        </button>
      ) : (
        <p className="text-[13px] font-bold text-steel-900 mb-1.5">{label}</p>
      )}
      {open && children}
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-steel-400 italic">{children}</p>;
