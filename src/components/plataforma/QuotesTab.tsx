import { Package as LcPackage, Wrench as LcWrench } from 'lucide-react';
import { Receipt as LcReceipt, X as LcX } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/ui/Toast';
import { brl, moneyStr, parseMoney } from '@/lib/cash';
import { jobDraftKey, jobDraftOriginKey, markPlatformItems } from '@/lib/callMechanic';
import { catalogLabel, loadCatalog, type CatalogItem } from './CatalogTab';

/**
 * 🧾 Orçamentos (Meus cadastros do módulo Plataforma).
 * Um orçamento é uma OS em "aguardando aprovação" (o mesmo formato do módulo OS): ligar o módulo OS
 * depois mostra esses orçamentos lá. Parado ou aprovado não mexe em estoque, caixa nem comissão
 * (isso só acontece quando uma OS é concluída e paga). Aprovado → "Chamar mecânico" vira demanda.
 */
export type QuoteCustomer = {
  id: string; full_name: string; phone: string | null;
  vehicles: { id: string; make: string; model: string; year: number | null; plate: string; color: string | null }[];
};
type QuoteItem = {
  id: string; kind: 'labor' | 'part'; description: string; quantity: number; unit_price: number;
  stacked_at: string | null; platform_job_id: string | null; position?: number;
};
type Quote = {
  id: string; number: number | null; title: string; status: string; quote_status: string | null; price: number; created_at: string;
  customer_id: string | null; vehicle_id: string | null; items: QuoteItem[];
};
/** Linha do orçamento sendo montado. itemId = item já salvo (editar); locked = já foi para uma demanda */
type Line = {
  key: string; kind: 'labor' | 'part'; description: string; qty: string; price: string; partId?: string; cost?: number;
  itemId?: string; locked?: boolean;
};

const QUOTE_STATUSES = ['awaiting_approval', 'approved', 'cancelled'];
const num = (n: number | null, id: string) => (n != null ? String(n).padStart(4, '0') : id.slice(0, 6));
const onlyDigits = (s: string) => s.replace(/\D/g, '');
const carText = (v: QuoteCustomer['vehicles'][number]) => [[v.make, v.model, v.year].filter(Boolean).join(' '), v.plate].filter(Boolean).join(' · ');

function statusOf(q: Quote): { label: string; cls: string } {
  if (q.quote_status === 'declined') return { label: 'Não aprovado', cls: 'bg-ofc-muted text-ofc-text-2' };
  if (q.status === 'approved') return { label: 'Aprovado', cls: 'bg-ofc-success-soft text-ofc-success' };
  if (q.status === 'awaiting_approval') return { label: 'Aguardando cliente', cls: 'bg-ofc-warning-soft text-ofc-warning' };
  return { label: 'Encerrado', cls: 'bg-ofc-muted text-ofc-text-2' };
}

export default function QuotesTab({ wid, customers, startWith, onStarted }: {
  wid: string; customers: QuoteCustomer[];
  /** Veio da ficha do cliente: abre um orçamento novo já com ele (e o carro) */
  startWith: { customerId: string; vehicleId: string | null } | null;
  onStarted: () => void;
}) {
  const [list, setList] = useState<Quote[] | null>(null);
  const [editor, setEditor] = useState<{ customerId: string | null; vehicleId: string | null; quote?: Quote } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  async function load() {
    const { data, error } = await supabase.from('service_orders')
      .select('id, number, title, status, quote_status, price, created_at, customer_id, vehicle_id, items:service_order_items(id, kind, description, quantity, unit_price, stacked_at, platform_job_id, position)')
      .eq('workshop_id', wid).in('status', QUOTE_STATUSES).order('created_at', { ascending: false }).limit(200);
    if (error) { toast.error('Não foi possível carregar os orçamentos: ' + error.message); return; }
    // "cancelled" só conta como orçamento quando foi recusado pelo cliente
    setList(((data ?? []) as Quote[]).filter(q => q.status !== 'cancelled' || q.quote_status === 'declined'));
  }
  useEffect(() => { load(); }, [wid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!startWith) return;
    setEditor(startWith);
    onStarted();
  }, [startWith]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = useMemo(() => new Map(customers.map(c => [c.id, c])), [customers]);
  const current = list?.find(q => q.id === openId) ?? null;

  return (
    <div className="space-y-3">
      <button type="button" onClick={() => setEditor({ customerId: null, vehicleId: null })} data-tour="acao"
        className="w-full h-12 rounded-ofc bg-ofc-primary text-ofc-on-primary text-sm font-bold active:scale-[0.99]">＋ Novo orçamento</button>

      {list != null && list.length === 0 ? (
        <div className="rounded-ofc-card bg-ofc-surface ring-1 ring-steel-200/70 text-center px-5 py-8">
          <LcReceipt className="w-7 h-7 mx-auto text-ofc-text-2" aria-hidden />
          <div className="font-semibold text-ofc-text mt-2">Nenhum orçamento ainda</div>
          <p className="text-sm text-ofc-text-2 mt-1">Monte com os serviços e peças salvos, mande pelo WhatsApp e, aprovado, chame o mecânico num toque.</p>
        </div>
      ) : (
        <ul data-tour="lista" className="rounded-ofc-card bg-ofc-surface ring-1 ring-steel-200/70 divide-y divide-ofc-line overflow-hidden">
          {(list ?? []).map(q => {
            const c = q.customer_id ? byId.get(q.customer_id) : null;
            const v = c?.vehicles.find(x => x.id === q.vehicle_id);
            const st = statusOf(q);
            return (
              <li key={q.id}>
                <button type="button" onClick={() => setOpenId(q.id)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-ofc-muted/60 min-h-[60px]">
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold text-ofc-text truncate">{c?.full_name ?? 'Sem cliente'}{v ? ` · ${v.model}` : ''}</span>
                    <span className="block text-xs text-ofc-text-2 truncate">nº {num(q.number, q.id)} · {new Date(q.created_at).toLocaleDateString('pt-BR')} · {q.title}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block font-bold text-ofc-text">{brl(Number(q.price))}</span>
                    <span className={`inline-block mt-0.5 text-[11px] font-bold px-2 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
                    {q.items.some(i => i.kind === 'labor' && i.stacked_at && !i.platform_job_id) && (
                      <span className="block text-[11px] font-semibold text-ofc-info mt-0.5">Empilhado</span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {editor && (
        <QuoteEditor wid={wid} customers={customers} initial={editor} quote={editor.quote ?? null}
          onClose={() => setEditor(null)} onSaved={id => { setEditor(null); load().then(() => setOpenId(id)); }} />
      )}
      {current && !editor && (
        <QuoteSheet wid={wid} q={current} customer={current.customer_id ? byId.get(current.customer_id) ?? null : null}
          onClose={() => setOpenId(null)} onChanged={load}
          onEdit={() => setEditor({ customerId: current.customer_id, vehicleId: current.vehicle_id, quote: current })} />
      )}
    </div>
  );
}

/** Orçamento aberto: enviar no WhatsApp, aprovado / não aprovado e chamar o mecânico */
function QuoteSheet({ wid, q, customer, onClose, onChanged, onEdit }: {
  wid: string; q: Quote; customer: QuoteCustomer | null; onClose: () => void; onChanged: () => void; onEdit: () => void;
}) {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const car = customer?.vehicles.find(v => v.id === q.vehicle_id) ?? null;
  const st = statusOf(q);
  const items = [...q.items].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'labor' ? -1 : 1));
  const labor = items.filter(i => i.kind === 'labor');
  const parts = items.filter(i => i.kind === 'part');
  const phone = onlyDigits(customer?.phone ?? '');
  /** Serviços que ainda não foram para uma demanda */
  const free = labor.filter(i => !i.platform_job_id);
  const stacked = free.length > 0 && free.every(i => i.stacked_at);

  /** Guarda os serviços nos Empilhados (Demandas): juntar com outros e chamar um mecânico só depois */
  async function stack() {
    if (!free.length) return toast.error('O orçamento não tem serviço (mão de obra) para empilhar.');
    setBusy(true);
    const { error } = await markPlatformItems(wid, [q.id], free.map(i => i.id), { stack: true });
    setBusy(false);
    if (error) return toast.error('Não foi possível empilhar: ' + error.message);
    toast.success(`${free.length === 1 ? 'Serviço empilhado' : `${free.length} serviços empilhados`} — veja em Demandas › Empilhados`);
    onChanged();
  }

  function whatsappText() {
    const first = customer?.full_name.trim().split(/\s+/)[0];
    return [
      `Olá${first ? `, ${first}` : ''}! Segue o orçamento${car ? ` do ${[car.make, car.model].filter(Boolean).join(' ')}` : ''}:`,
      '',
      ...items.map(i => `• ${Number(i.quantity) !== 1 ? `${String(Number(i.quantity)).replace('.', ',')}x ` : ''}${i.description} — ${brl(Number(i.quantity) * Number(i.unit_price))}`),
      '',
      `*Total: ${brl(Number(q.price))}*`,
      '',
      'Posso seguir com o serviço?',
    ].join('\n');
  }

  async function setStatus(approved: boolean) {
    setBusy(true);
    const patch = approved
      ? { status: 'approved', approved_at: new Date().toISOString(), approval_channel: 'whatsapp', quote_status: null }
      : { status: 'cancelled', quote_status: 'declined' };
    const { error } = await supabase.from('service_orders').update(patch).eq('id', q.id).eq('workshop_id', wid);
    setBusy(false);
    if (error) return toast.error('Não foi possível atualizar: ' + error.message);
    toast.success(approved ? 'Orçamento aprovado' : 'Marcado como não aprovado');
    onChanged();
  }

  /** Nova demanda com os serviços do orçamento (o mecânico não vê o nome do cliente) */
  function callMechanic() {
    if (!labor.length) return toast.error('O orçamento não tem serviço (mão de obra) para o mecânico fazer.');
    const model = car ? [car.make, car.model].filter(Boolean).join(' ') : '';
    const title = (labor.length === 1 ? labor[0].description : `${labor[0].description} + ${labor.length - 1} serviço(s)`) + (model ? ` — ${car!.model}` : '');
    const description = [
      'Serviços a realizar:',
      ...labor.map(i => `• ${i.description}${Number(i.quantity) > 1 ? ` (${Number(i.quantity)}x)` : ''}`),
      parts.length ? `Peças (a oficina fornece): ${parts.map(p => `${Number(p.quantity) !== 1 ? `${String(Number(p.quantity)).replace('.', ',')}x ` : ''}${p.description}`).join(', ')}` : '',
      '',
      car ? `Veículo: ${carText(car)}` : '',
      `Referência: Orçamento nº ${num(q.number, q.id)}`,
    ].filter(l => l !== '').join('\n');
    localStorage.setItem(jobDraftKey(wid), JSON.stringify({
      title: title.slice(0, 120), description, price_per_hour: '', max_hours: '', scheduled_at: '', pricing: 'fixed', total: '',
      service_order_id: q.id, service_order_item_ids: labor.map(i => i.id),
      customer_charge: moneyStr(Number(q.price)), customer_id: q.customer_id, vehicle_id: q.vehicle_id,
    }));
    localStorage.setItem(jobDraftOriginKey(wid), `Orçamento nº ${num(q.number, q.id)}`);
    nav('/oficina/dashboard?nova=os');
  }

  return (
    <div className="fixed inset-0 z-[60] bg-ofc-navy/70 flex items-end sm:items-center justify-center sm:p-4" onClick={() => !busy && onClose()}>
      <div onClick={e => e.stopPropagation()} className="w-full sm:max-w-md bg-ofc-surface rounded-t-2xl sm:rounded-ofc-card shadow-ofc-pop max-h-[92vh] overflow-y-auto p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <div className="text-xs text-ofc-text-3">Orçamento nº {num(q.number, q.id)} · {new Date(q.created_at).toLocaleDateString('pt-BR')}</div>
            <h2 className="text-lg font-bold text-ofc-text break-words">{customer?.full_name ?? 'Sem cliente'}</h2>
            {car && <div className="text-sm text-ofc-text-2">{carText(car)}</div>}
          </div>
          <div className="shrink-0 flex flex-col items-end gap-1.5">
            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
            {q.status !== 'cancelled' && (
              <button type="button" onClick={onEdit} className="h-9 px-3 rounded-lg border border-ofc-line text-xs font-bold text-ofc-text-2">Editar</button>
            )}
          </div>
        </div>

        <ul className="rounded-ofc ring-1 ring-steel-200 divide-y divide-ofc-line">
          {items.map(i => (
            <li key={i.id} className="px-3 py-2 flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="text-ofc-text-3 mr-1">{i.kind === 'labor' ? <LcWrench className="w-3.5 h-3.5 inline" aria-hidden /> : <LcPackage className="w-3.5 h-3.5 inline" aria-hidden />}</span>
                {Number(i.quantity) !== 1 && <span className="text-ofc-text-3">{String(Number(i.quantity)).replace('.', ',')}x </span>}
                <span className="text-ofc-text">{i.description}</span>
              </span>
              <span className="shrink-0 font-semibold">{brl(Number(i.quantity) * Number(i.unit_price))}</span>
            </li>
          ))}
          <li className="px-3 py-2.5 flex justify-between font-bold text-ofc-text"><span>Total</span><span>{brl(Number(q.price))}</span></li>
        </ul>

        <div className="space-y-2">
          {phone.length >= 10 ? (
            <a href={`https://wa.me/55${phone}?text=${encodeURIComponent(whatsappText())}`} target="_blank" rel="noreferrer"
              className="w-full h-12 rounded-ofc bg-ofc-success text-white text-sm font-bold grid place-items-center">Enviar no WhatsApp</a>
          ) : (
            <button type="button" onClick={() => { navigator.clipboard?.writeText(whatsappText()); toast.success('Orçamento copiado: cole na conversa'); }}
              className="w-full h-12 rounded-ofc border border-ofc-success/30 text-ofc-success text-sm font-bold">Copiar texto do orçamento</button>
          )}
          {q.status === 'awaiting_approval' && (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" disabled={busy} onClick={() => setStatus(true)} className="h-11 rounded-ofc border-2 border-ofc-success/30 text-ofc-success text-sm font-bold">Aprovado</button>
              <button type="button" disabled={busy} onClick={() => setStatus(false)} className="h-11 rounded-ofc border border-ofc-line text-ofc-text-2 text-sm font-bold">Não aprovado</button>
            </div>
          )}
          {q.status !== 'cancelled' && free.length > 0 && (
            <div className="grid grid-cols-[1fr_1.4fr] gap-2">
              <button type="button" disabled={busy || stacked} onClick={stack}
                className="h-12 rounded-ofc border-2 border-ofc-primary/40 text-ofc-info text-sm font-bold disabled:opacity-60">
                {stacked ? 'Empilhado' : 'Empilhar'}
              </button>
              <button type="button" disabled={busy} onClick={callMechanic}
                className="h-12 rounded-ofc bg-ofc-primary text-ofc-on-primary text-sm font-bold">Chamar mecânico</button>
            </div>
          )}
          {stacked && <p className="text-xs text-ofc-text-3 text-center">Está nos Empilhados (Demandas): junte com outros e chame um mecânico só.</p>}
          <button type="button" onClick={onClose} className="w-full h-10 text-sm font-semibold text-ofc-text-2">Fechar</button>
        </div>
      </div>
    </div>
  );
}

/** Montar o orçamento: cliente/carro, toque nos serviços e peças salvos (ou digite um item) e o total soma */
function QuoteEditor({ wid, customers, initial, quote, onClose, onSaved }: {
  wid: string; customers: QuoteCustomer[]; initial: { customerId: string | null; vehicleId: string | null };
  /** Editar este orçamento (null = novo) */
  quote: Quote | null;
  onClose: () => void; onSaved: (id: string) => void;
}) {
  const [customerId, setCustomerId] = useState(initial.customerId ?? '');
  const [vehicleId, setVehicleId] = useState(initial.vehicleId ?? '');
  const [services, setServices] = useState<CatalogItem[]>([]);
  const [parts, setParts] = useState<CatalogItem[]>([]);
  const [lines, setLines] = useState<Line[]>(() => (quote?.items ?? [])
    .slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map(i => ({
      key: i.id, itemId: i.id, kind: i.kind, description: i.description,
      qty: String(Number(i.quantity)).replace('.', ','), price: moneyStr(Number(i.unit_price)),
      locked: !!i.platform_job_id,
    })));
  const [pick, setPick] = useState<'labor' | 'part'>('labor');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadCatalog(wid, 'service').then(setServices);
    loadCatalog(wid, 'part').then(setParts);
  }, [wid]);

  const customer = customers.find(c => c.id === customerId) ?? null;
  useEffect(() => {
    // Trocou o cliente: um carro só já vem escolhido
    if (customer && !customer.vehicles.some(v => v.id === vehicleId)) setVehicleId(customer.vehicles.length === 1 ? customer.vehicles[0].id : '');
  }, [customerId]); // eslint-disable-line react-hooks/exhaustive-deps

  const catalog = (pick === 'labor' ? services : parts).filter(i => !q.trim() || catalogLabel(i).toLowerCase().includes(q.trim().toLowerCase()));
  const total = lines.reduce((a, l) => a + (parseMoney(l.qty || '0') * parseMoney(l.price || '0')), 0);
  const upd = (key: string, patch: Partial<Line>) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)));

  function add(i: CatalogItem | null) {
    setLines(ls => [...ls, {
      key: Math.random().toString(36).slice(2), kind: pick, description: i ? catalogLabel(i) : q.trim(),
      qty: '1', price: i && i.price > 0 ? moneyStr(i.price) : '',
      ...(pick === 'part' && i ? { partId: i.id, cost: i.cost } : {}),
    }]);
    setQ('');
  }

  async function save() {
    const valid = lines.filter(l => l.description.trim());
    if (!valid.length) return toast.error('Adicione pelo menos um serviço ou peça');
    if (valid.some(l => !(parseMoney(l.qty || '0') > 0))) return toast.error('Quantidade inválida');
    setBusy(true);
    const labor = valid.filter(l => l.kind === 'labor');
    const title = (labor[0] ?? valid[0]).description.trim() + (valid.length > 1 ? ` + ${valid.length - 1}` : '');
    if (quote) return saveEdit(valid, title);
    const { data: os, error } = await supabase.from('service_orders').insert({
      workshop_id: wid, customer_id: customerId || null, vehicle_id: vehicleId || null,
      title: title.slice(0, 120), status: 'awaiting_approval', approval_requested_at: new Date().toISOString(), price: 0,
    }).select('id').single();
    if (error || !os) { setBusy(false); return toast.error('Não foi possível salvar: ' + (error?.message ?? '')); }
    const { error: itErr } = await supabase.from('service_order_items').insert(valid.map((l, i) => ({
      service_order_id: os.id, workshop_id: wid, kind: l.kind, description: l.description.trim(),
      quantity: parseMoney(l.qty), unit_price: parseMoney(l.price || '0'), position: i,
      ...(l.partId ? { part_id: l.partId, unit_cost: l.cost ?? null } : {}),
    })));
    setBusy(false);
    if (itErr) return toast.error('Orçamento criado, mas os itens não: ' + itErr.message);
    toast.success('Orçamento salvo');
    onSaved(os.id);
  }

  /** Editar: cliente/carro/título no orçamento; itens tirados saem, os mantidos atualizam, os novos entram.
   *  Itens que já foram para uma demanda não mudam. O total o banco recalcula. */
  async function saveEdit(valid: Line[], title: string) {
    const q = quote!;
    const fail = (msg: string) => { setBusy(false); toast.error('Não foi possível salvar: ' + msg); };
    const { error } = await supabase.from('service_orders')
      .update({ customer_id: customerId || null, vehicle_id: vehicleId || null, title: title.slice(0, 120) })
      .eq('id', q.id).eq('workshop_id', wid);
    if (error) return fail(error.message);
    const keep = new Set(valid.filter(l => l.itemId).map(l => l.itemId!));
    const removed = q.items.filter(i => !i.platform_job_id && !keep.has(i.id)).map(i => i.id);
    if (removed.length) {
      const { error: delErr } = await supabase.from('service_order_items').delete().in('id', removed).eq('workshop_id', wid);
      if (delErr) return fail(delErr.message);
    }
    for (const [i, l] of valid.entries()) {
      if (l.locked) continue;
      const row = { description: l.description.trim(), quantity: parseMoney(l.qty), unit_price: parseMoney(l.price || '0'), position: i };
      const { error: e } = l.itemId
        ? await supabase.from('service_order_items').update(row).eq('id', l.itemId).eq('workshop_id', wid)
        : await supabase.from('service_order_items').insert({
          ...row, service_order_id: q.id, workshop_id: wid, kind: l.kind,
          ...(l.partId ? { part_id: l.partId, unit_cost: l.cost ?? null } : {}),
        });
      if (e) return fail(e.message);
    }
    // Estava nos Empilhados: os serviços novos entram na pilha junto
    if (q.items.some(i => i.kind === 'labor' && i.stacked_at && !i.platform_job_id)) {
      const { data: free } = await supabase.from('service_order_items').select('id')
        .eq('service_order_id', q.id).eq('workshop_id', wid).eq('kind', 'labor').is('platform_job_id', null).is('stacked_at', null);
      const ids = ((free ?? []) as { id: string }[]).map(i => i.id);
      if (ids.length) await markPlatformItems(wid, [q.id], ids, { stack: true });
    }
    setBusy(false);
    toast.success('Orçamento atualizado');
    onSaved(q.id);
  }

  return (
    <div className="fixed inset-0 z-[60] bg-ofc-navy/70 flex items-end sm:items-center justify-center sm:p-4" onClick={() => !busy && onClose()}>
      <div onClick={e => e.stopPropagation()} className="w-full sm:max-w-lg bg-ofc-surface rounded-t-2xl sm:rounded-ofc-card shadow-ofc-pop max-h-[94vh] flex flex-col">
        <div className="p-5 pb-3 space-y-3 overflow-y-auto">
          <h2 className="text-lg font-bold text-ofc-text">{quote ? `Editar orçamento nº ${num(quote.number, quote.id)}` : 'Novo orçamento'}</h2>

          <div className="grid grid-cols-2 gap-2">
            <select className="input" value={customerId} onChange={e => setCustomerId(e.target.value)}>
              <option value="">Sem cliente</option>
              {customers.map(c => <option key={c.id} value={c.id}>{c.full_name}</option>)}
            </select>
            <select className="input" value={vehicleId} onChange={e => setVehicleId(e.target.value)} disabled={!customer?.vehicles.length}>
              <option value="">{customer?.vehicles.length ? 'Escolha o carro' : 'Sem carro'}</option>
              {customer?.vehicles.map(v => <option key={v.id} value={v.id}>{[v.model, v.plate].filter(Boolean).join(' · ')}</option>)}
            </select>
          </div>

          {/* Itens do orçamento */}
          {lines.length > 0 && (
            <ul className="space-y-2">
              {lines.map(l => (
                <li key={l.key} className="rounded-ofc ring-1 ring-steel-200 p-2.5">
                  <div className="flex items-center gap-2">
                    <span className="shrink-0" aria-hidden>{l.kind === 'labor' ? <LcWrench className="w-4 h-4" aria-hidden /> : <LcPackage className="w-4 h-4" aria-hidden />}</span>
                    <input className="input !py-1.5 text-sm flex-1" value={l.description} disabled={l.locked} onChange={e => upd(l.key, { description: e.target.value })} />
                    {!l.locked && (
                      <button type="button" onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))} aria-label="Remover item"
                        className="h-9 w-9 shrink-0 rounded-lg text-ofc-text-3 hover:text-ofc-danger"><LcX className="w-4 h-4" aria-hidden /></button>
                    )}
                  </div>
                  {l.locked && <div className="mt-1 text-[11px] text-ofc-text-3">Já foi para um mecânico: não dá para mudar</div>}
                  <div className="mt-2 grid grid-cols-[70px_1fr_auto] gap-2 items-center">
                    <input className="input !py-1.5 text-sm" inputMode="decimal" value={l.qty} disabled={l.locked} onChange={e => upd(l.key, { qty: e.target.value })} aria-label="Quantidade" />
                    <input className="input !py-1.5 text-sm" inputMode="decimal" placeholder="Valor (R$)" value={l.price} disabled={l.locked} onChange={e => upd(l.key, { price: e.target.value })} aria-label="Valor unitário" />
                    <span className="text-sm font-semibold text-ofc-text min-w-[80px] text-right">{brl(parseMoney(l.qty || '0') * parseMoney(l.price || '0'))}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {/* Adicionar: serviços / peças salvos */}
          <div className="rounded-ofc bg-ofc-muted/60 p-3 space-y-2">
            <div className="grid grid-cols-2 gap-1 bg-ofc-surface rounded-lg p-1 ring-1 ring-steel-200">
              {(['labor', 'part'] as const).map(k => (
                <button key={k} type="button" onClick={() => { setPick(k); setQ(''); }}
                  className={`h-9 rounded-md text-sm font-semibold ${pick === k ? 'bg-ofc-navy text-white' : 'text-ofc-text-2'}`}>
                  {k === 'labor' ? 'Serviços' : 'Peças'}
                </button>
              ))}
            </div>
            <input className="input" type="search" placeholder={pick === 'labor' ? 'Buscar ou digitar um serviço' : 'Buscar ou digitar uma peça'} value={q} onChange={e => setQ(e.target.value)} />
            <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
              {catalog.slice(0, 30).map(i => (
                <button key={i.id} type="button" onClick={() => add(i)}
                  className="min-h-[36px] rounded-full border border-ofc-line bg-ofc-surface px-3 text-xs font-semibold text-ofc-text hover:border-ofc-primary/40">
                  ＋ {catalogLabel(i)}{i.price > 0 ? ` · ${brl(i.price)}` : ''}
                </button>
              ))}
              {q.trim() && (
                <button type="button" onClick={() => add(null)}
                  className="min-h-[36px] rounded-full border border-dashed border-ofc-primary/40 bg-ofc-surface px-3 text-xs font-semibold text-ofc-info">＋ Adicionar "{q.trim()}"</button>
              )}
              {!catalog.length && !q.trim() && (
                <span className="text-xs text-ofc-text-3">
                  {pick === 'labor' ? 'Nenhum serviço salvo: digite acima ou salve na aba Serviços.' : 'Nenhuma peça salva: digite acima ou salve na aba Peças.'}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="border-t border-ofc-line p-4 flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <div className="text-xs text-ofc-text-3">Total</div>
            <div className="text-xl font-bold text-ofc-text">{brl(total)}</div>
          </div>
          <button type="button" onClick={onClose} disabled={busy} className="btn-ghost">Cancelar</button>
          <button type="button" onClick={save} disabled={busy} className="btn-primary">{busy ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </div>
    </div>
  );
}
