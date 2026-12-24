import { CircleCheck, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { codeHit, matchesAll, searchHay, searchWords } from '@/lib/partSearch';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/ui/Toast';
import { METHODS, RECEIVE_METHODS, brl, moneyStr, parseMoney, type PayMethod } from '@/lib/cash';
import { fmtQty, DEFAULT_MARGIN, loadAllParts, loadMargins, salePriceOf, type Margins, type WorkshopPart } from '@/lib/parts';
import { Link } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import SendWhatsAppModal from '@/components/os/SendWhatsAppModal';

/**
 * Venda de peças no balcão (óleo, palheta, lâmpada…), sem serviço.
 * Vira uma OS concluída só com peças, já recebida neste caixa: entra no faturamento
 * (base da % do gerente), baixa o estoque e não gera comissão de mecânico.
 */

type CatPart = Pick<WorkshopPart, 'id' | 'name' | 'code' | 'brand' | 'category' | 'cost' | 'margin_percent' | 'sale_price' | 'stock_qty' | 'unit'>;
type Line = { key: number; part_id: string | null; description: string; quantity: string; price: string; stock: number | null };
type Pay = { method: PayMethod; amount: string; installments: number };
type NewPart = { name: string; code: string; cost: string; price: string; stock: string };

let seq = 0;
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Venda registrada (para a tela de sucesso do PDV) */
type Done = { id: string; number: number | null; due: number; change: number; text: string };

/**
 * variant "modal" (padrão): janela por cima. "page": tela cheia de caixa (PDV), estilo supermercado —
 * busca grande sempre pronta, carrinho à esquerda, total e pagamento à direita.
 */
export default function CounterSaleModal({ wid, sid, canDiscount, onClose, onDone, variant = 'modal' }: {
  wid: string; sid: string | null; canDiscount: boolean; onClose: () => void; onDone: () => void;
  variant?: 'modal' | 'page';
}) {
  const { currentWorkshop } = useAuth();
  const [done, setDone] = useState<Done | null>(null);
  const [sending, setSending] = useState(false);
  const [catalog, setCatalog] = useState<CatPart[] | null>(null);
  const [margin, setMargin]   = useState<Margins>({ base: DEFAULT_MARGIN, byCategory: {} });
  const [q, setQ]             = useState('');
  const [lines, setLines]     = useState<Line[]>([]);
  const [discount, setDiscount] = useState('');
  const [pays, setPays]       = useState<Pay[]>([{ method: 'dinheiro', amount: '', installments: 1 }]);
  const [given, setGiven]     = useState('');
  const [busy, setBusy]       = useState(false);
  /** Cadastro rápido de peça, sem sair da venda */
  const [newPart, setNewPart] = useState<NewPart | null>(null);
  const [savingPart, setSavingPart] = useState(false);

  useEffect(() => {
    (async () => {
      const [c, m] = await Promise.all([
        loadAllParts<CatPart>(wid, 'id, name, code, brand, category, cost, margin_percent, sale_price, stock_qty, unit'),
        loadMargins(wid),
      ]);
      setCatalog(c);
      setMargin(m);
    })().catch(e => { console.error('[venda] peças não carregaram:', e); setCatalog([]); toast.error('Não foi possível carregar as peças. Recarregue a página.'); });
  }, [wid]);

  // Busca por palavras, em qualquer ordem ("óleo 5w30" acha "ÓLEO LUBRAX TOP AUTO 5W30"). Quantidade e unidade
  // digitadas ("1 litro", "2 un") não entram na busca. Mais prováveis primeiro: código exato, nome começando
  // pela busca, com estoque.
  const found = useMemo(() => {
    if (!catalog) return [];
    const words = searchWords(q);
    if (!words.length) return [];
    const hits = catalog.filter(p => matchesAll(searchHay(p.name, p.code, p.brand), words));
    const score = (p: CatPart) => {
      const n = norm(p.name).replace(/\s+/g, ' ').trim();
      return (codeHit(p.code, words) ? 4 : 0) + (n.startsWith(words[0]) ? 2 : 0) + (Number(p.stock_qty) > 0 ? 1 : 0);
    };
    return hits.map((p, i) => ({ p, i, k: score(p) })).sort((a, b) => b.k - a.k || a.i - b.i).map(x => x.p).slice(0, 40);
  }, [q, catalog]);

  function addPart(p: CatPart) {
    setLines(ls => {
      const i = ls.findIndex(l => l.part_id === p.id);
      if (i >= 0) return ls.map((l, j) => j === i ? { ...l, quantity: fmtQty(parseMoney(l.quantity) + 1) } : l);
      return [...ls, { key: ++seq, part_id: p.id, description: p.name, quantity: '1', price: moneyStr(salePriceOf(p, margin)), stock: Number(p.stock_qty) }];
    });
    setQ('');
  }
  function openNewPart() {
    setNewPart({ name: q.trim(), code: '', cost: '', price: '', stock: '' });
    setQ('');
  }

  async function saveNewPart() {
    if (!newPart) return;
    const name = newPart.name.trim();
    const cost = parseMoney(newPart.cost);
    const price = parseMoney(newPart.price);
    const stock = newPart.stock.trim() ? parseMoney(newPart.stock) : 0;
    if (!name) return toast.error('Informe o nome da peça');
    if (!(price > 0)) return toast.error('Informe o preço de venda');
    if (cost < 0) return toast.error('Custo inválido');
    if (stock < 0) return toast.error('Estoque inválido');
    if (cost > 0 && price < cost && !window.confirm(`O preço de venda (${brl(price)}) está abaixo do custo (${brl(cost)}). Salvar assim mesmo?`)) return;
    setSavingPart(true);
    const { data, error } = await supabase.from('workshop_parts')
      .insert({ workshop_id: wid, name, code: newPart.code.trim() || null, cost, sale_price: price, stock_qty: stock })
      .select('id, name, code, brand, cost, margin_percent, sale_price, stock_qty, unit').single();
    setSavingPart(false);
    if (error) return toast.error('Não foi possível cadastrar: ' + error.message);
    const part = data as CatPart;
    setCatalog(c => [...(c ?? []), part].sort((a, b) => a.name.localeCompare(b.name)));
    addPart(part);
    setNewPart(null);
    toast.success('Peça cadastrada — já está na venda');
  }

  function addFree() {
    setLines(ls => [...ls, { key: ++seq, part_id: null, description: q.trim(), quantity: '1', price: '', stock: null }]);
    setQ('');
  }
  const setLine = (key: number, patch: Partial<Line>) => setLines(ls => ls.map(l => l.key === key ? { ...l, ...patch } : l));

  const lineTotal = (l: Line) => {
    const v = parseMoney(l.quantity) * parseMoney(l.price || '0');
    return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
  };
  const subtotal = Math.round(lines.reduce((a, l) => a + lineTotal(l), 0) * 100) / 100;
  const disc = canDiscount && Number.isFinite(parseMoney(discount)) ? parseMoney(discount) : 0;
  const due = Math.max(0, Math.round((subtotal - disc) * 100) / 100);
  // Uma forma só e sem valor → é o total da venda
  const payRows = pays.length === 1 && !pays[0].amount ? [{ ...pays[0], amount: moneyStr(due) }] : pays;
  const total = Math.round(payRows.reduce((a, p) => a + (parseMoney(p.amount) || 0), 0) * 100) / 100;
  const missing = Math.round((due - total) * 100) / 100;
  const cashPart = payRows.filter(p => p.method === 'dinheiro').reduce((a, p) => a + (parseMoney(p.amount) || 0), 0);
  const givenN = parseMoney(given);
  const change = given ? Math.round((givenN - cashPart) * 100) / 100 : 0;

  const setPay = (i: number, patch: Partial<Pay>) => setPays(ps => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  function addPay() {
    const used = new Set(pays.map(p => p.method));
    const next = RECEIVE_METHODS.find(m => !used.has(m)) ?? 'pix';
    setPays(ps => {
      const base = ps.length === 1 && !ps[0].amount ? [{ ...ps[0], amount: moneyStr(due) }] : ps;
      return [...base, { method: next, amount: missing > 0 ? moneyStr(missing) : '', installments: 1 }];
    });
  }

  async function confirm() {
    if (!lines.length) return toast.error('Adicione ao menos uma peça');
    for (const l of lines) {
      if (!l.description.trim()) return toast.error('Informe a descrição de cada peça');
      if (!(parseMoney(l.quantity) > 0)) return toast.error(`Quantidade inválida em ${l.description}`);
      if (!(parseMoney(l.price || '0') >= 0)) return toast.error(`Preço inválido em ${l.description}`);
    }
    if (disc > subtotal) return toast.error('Desconto maior que o total');
    if (due <= 0) return toast.error('Informe o preço das peças');
    if (Math.abs(missing) > 0.004) return toast.error(missing > 0 ? `Falta ${brl(missing)} no pagamento` : 'O pagamento passa do total');
    if (given && givenN < cashPart) return toast.error('O valor entregue é menor que a parte em dinheiro');
    const lowStock = lines.find(l => l.stock != null && parseMoney(l.quantity) > l.stock);
    if (lowStock && !window.confirm(`${lowStock.description}: o estoque marca ${fmtQty(lowStock.stock)}. Vender assim mesmo?`)) return;

    setBusy(true);
    const { data: newId, error } = await supabase.rpc('cash_counter_sale', {
      p_workshop: wid, p_session: sid,
      p_items: lines.map(l => ({ part_id: l.part_id, description: l.description.trim(), quantity: parseMoney(l.quantity), unit_price: parseMoney(l.price || '0') })),
      p_parts: payRows.map(p => ({ method: p.method, amount: parseMoney(p.amount), installments: p.installments })),
      p_discount: disc, p_cash_given: given ? givenN : null,
    });
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(change > 0 ? `Venda registrada! Troco: ${brl(change)}` : 'Venda registrada');
    if (variant === 'page') {
      const id = newId as string;
      const { data: os } = await supabase.from('service_orders').select('number').eq('id', id).maybeSingle();
      const number = (os as { number: number | null } | null)?.number ?? null;
      setDone({ id, number, due, change: Math.max(0, change), text: receiptText(number) });
    }
    onDone();
  }

  /** Comprovante para o WhatsApp */
  function receiptText(number: number | null) {
    const shop = currentWorkshop?.business_name ?? 'nossa loja';
    const out = [`Olá! Aqui é da *${shop}*.`, `Segue o comprovante da sua compra${number != null ? ` (venda nº ${String(number).padStart(4, '0')})` : ''}:`, ''];
    for (const l of lines) {
      const q = parseMoney(l.quantity);
      out.push(`• ${q !== 1 ? `${fmtQty(q)}x ` : ''}${l.description} — ${brl(lineTotal(l))}`);
    }
    if (disc > 0) out.push(`• Desconto — − ${brl(disc)}`);
    out.push('', `*Total: ${brl(due)}*`);
    out.push(`Pagamento: ${payRows.map(p => `${METHODS[p.method].label}${p.method === 'credito' && p.installments > 1 ? ` ${p.installments}x` : ''} ${brl(parseMoney(p.amount))}`).join(' + ')}`);
    out.push('', 'Obrigado pela preferência! 🙏');
    return out.join('\n');
  }

  function reset() {
    setLines([]); setDiscount(''); setPays([{ method: 'dinheiro', amount: '', installments: 1 }]); setGiven(''); setQ(''); setDone(null); setNewPart(null);
  }

  const searchBlock = (
    <div className="relative">
      <input className={`input ${variant === 'page' ? '!py-4 !text-lg' : ''}`}
        placeholder={catalog === null ? 'Carregando peças…' : variant === 'page' ? 'Digite ou leia o código da peça e tecle Enter…' : 'Buscar peça (nome, código, marca)…'} value={q}
        onChange={e => setQ(e.target.value)} autoFocus
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (found[0]) addPart(found[0]); else if (q.trim()) openNewPart(); } }} />
      {q.trim() && (
        <div className="absolute z-10 left-0 right-0 mt-1 bg-white border border-ofc-line rounded-ofc shadow-lg overflow-hidden">
          <div className="max-h-[50vh] overflow-y-auto">
          {found.length === 0 && catalog !== null && <div className="px-3 py-2 text-sm text-ofc-text-3">Nenhuma peça com “{q.trim()}”.</div>}
          {found.map(p => (
            <button key={p.id} type="button" onClick={() => addPart(p)}
              className="w-full text-left px-3 py-2 hover:bg-ofc-muted flex justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">{p.name}{p.code ? <span className="text-ofc-text-3"> · {p.code}</span> : null}</span>
              <span className="shrink-0 text-right">
                <strong>{brl(salePriceOf(p, margin))}</strong>
                <span className={`block text-[11px] ${Number(p.stock_qty) > 0 ? 'text-ofc-text-3' : 'text-ofc-danger'}`}>estoque {fmtQty(p.stock_qty)} {p.unit}</span>
              </span>
            </button>
          ))}
          </div>
          <button type="button" onClick={openNewPart} className="w-full text-left px-3 py-2 hover:bg-ofc-muted text-sm text-ofc-text font-semibold border-t border-ofc-line">
            + Cadastrar “{q.trim()}” (custo e preço)
          </button>
          <button type="button" onClick={addFree} className="w-full text-left px-3 py-2 hover:bg-ofc-muted text-xs text-ofc-text-3 border-t border-ofc-line">
            Vender “{q.trim()}” sem cadastrar
          </button>
        </div>
      )}
    </div>
  );

  const newPartBlock = newPart ? (
    <div className="mt-3 rounded-ofc-card border-2 border-ofc-line-strong bg-ofc-muted/40 p-3 space-y-2">
      <div className="flex items-center justify-between">
        <div className="font-semibold text-sm">Cadastrar peça</div>
        <button onClick={() => setNewPart(null)} className="text-ofc-text-3 hover:text-ofc-text text-sm" aria-label="Fechar"><X className="w-4 h-4" aria-hidden /></button>
      </div>
      <input className="input" placeholder="Nome da peça * (ex.: Óleo 5W30 1L)" value={newPart.name} autoFocus
        onChange={e => setNewPart(n => n && { ...n, name: e.target.value })} />
      <input className="input" placeholder="Código / referência (opcional)" value={newPart.code}
        onChange={e => setNewPart(n => n && { ...n, code: e.target.value })} />
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[11px] text-ofc-text-3">Preço de custo
          <input className="input mt-0.5" inputMode="decimal" placeholder="0,00" value={newPart.cost}
            onChange={e => setNewPart(n => n && { ...n, cost: e.target.value })} />
        </label>
        <label className="text-[11px] text-ofc-text-3">Preço de venda *
          <input className="input mt-0.5" inputMode="decimal" placeholder="0,00" value={newPart.price}
            onChange={e => setNewPart(n => n && { ...n, price: e.target.value })} />
        </label>
      </div>
      <label className="block text-[11px] text-ofc-text-3">Quantas tem no estoque hoje? (opcional)
        <input className="input mt-0.5" inputMode="decimal" placeholder="0" value={newPart.stock}
          onChange={e => setNewPart(n => n && { ...n, stock: e.target.value })} />
      </label>
      {parseMoney(newPart.cost) > 0 && parseMoney(newPart.price) > 0 && (
        <div className="text-[11px] text-ofc-text-3">
          Lucro por unidade: <strong>{brl(parseMoney(newPart.price) - parseMoney(newPart.cost))}</strong>
          {' '}({Math.round(((parseMoney(newPart.price) - parseMoney(newPart.cost)) / parseMoney(newPart.cost)) * 100)}% sobre o custo)
        </div>
      )}
      <button onClick={saveNewPart} disabled={savingPart} className="btn-primary w-full">
        {savingPart ? 'Salvando…' : 'Salvar e adicionar à venda'}
      </button>
    </div>
  ) : (
    <button type="button" onClick={openNewPart} className="mt-2 text-sm font-semibold text-ofc-text">+ Cadastrar peça nova</button>
  );

  const step = (l: Line, d: number) => setLine(l.key, { quantity: fmtQty(Math.max(1, parseMoney(l.quantity) + d)) });

  const itemsBlock = (
    <div className="mt-3 space-y-2">
      {lines.length === 0 && !newPart && (
        <p className={`text-sm text-ofc-text-3 text-center ${variant === 'page' ? 'py-16' : 'py-4'}`}>
          {catalog !== null && catalog.length === 0
            ? 'Nenhuma peça cadastrada ainda. Toque em “+ Cadastrar peça nova”.'
            : variant === 'page' ? 'Carrinho vazio — busque a peça acima.' : 'Busque e toque na peça para adicionar.'}
        </p>
      )}
      {lines.map((l, idx) => variant === 'page' ? (
        <div key={l.key} className="rounded-ofc border border-ofc-line bg-white px-3 py-2.5 flex flex-wrap items-center gap-3">
          <span className="text-xs font-bold text-ofc-text-3 w-6">{idx + 1}</span>
          <input className="input !py-1.5 text-sm flex-1 min-w-[180px]" value={l.description} disabled={!!l.part_id}
            onChange={e => setLine(l.key, { description: e.target.value })} placeholder="Descrição" />
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => step(l, -1)} className="h-8 w-8 rounded-lg bg-ofc-muted hover:bg-ofc-line font-bold" aria-label="Menos">−</button>
            <input className="input !py-1.5 !w-14 text-sm text-center" inputMode="decimal" value={l.quantity} onChange={e => setLine(l.key, { quantity: e.target.value })} />
            <button type="button" onClick={() => step(l, 1)} className="h-8 w-8 rounded-lg bg-ofc-muted hover:bg-ofc-line font-bold" aria-label="Mais">+</button>
          </div>
          <div className="relative w-28">
            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-ofc-text-3 text-xs">R$</span>
            <input className="input !py-1.5 !pl-7 text-sm text-right" inputMode="decimal" placeholder="0,00" value={l.price} onChange={e => setLine(l.key, { price: e.target.value })} />
          </div>
          <div className="w-24 text-right font-bold">{brl(lineTotal(l))}</div>
          <button onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))} className="text-ofc-text-3 hover:text-ofc-danger px-1" aria-label="Remover"><X className="w-4 h-4" aria-hidden /></button>
          {l.stock != null && parseMoney(l.quantity) > l.stock && (
            <div className="basis-full text-[11px] text-ofc-warning pl-9">Estoque marca {fmtQty(l.stock)}</div>
          )}
        </div>
      ) : (
        <div key={l.key} className="rounded-ofc border border-ofc-line p-2.5">
          <div className="flex gap-2 items-center">
            <input className="input !py-1.5 text-sm flex-1" value={l.description} disabled={!!l.part_id}
              onChange={e => setLine(l.key, { description: e.target.value })} placeholder="Descrição" />
            <button onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))} className="text-ofc-text-3 hover:text-ofc-danger px-1" aria-label="Remover"><X className="w-4 h-4" aria-hidden /></button>
          </div>
          <div className="flex gap-2 items-end mt-2">
            <label className="text-[10px] text-ofc-text-3 uppercase w-20">Qtd
              <input className="input !py-1.5 text-sm text-right mt-0.5" inputMode="decimal" value={l.quantity} onChange={e => setLine(l.key, { quantity: e.target.value })} />
            </label>
            <label className="text-[10px] text-ofc-text-3 uppercase flex-1">Preço unit.
              <input className="input !py-1.5 text-sm text-right mt-0.5" inputMode="decimal" placeholder="0,00" value={l.price} onChange={e => setLine(l.key, { price: e.target.value })} />
            </label>
            <div className="text-right flex-1 pb-1.5">
              <div className="text-[10px] text-ofc-text-3 uppercase">Total</div>
              <div className="font-bold">{brl(lineTotal(l))}</div>
            </div>
          </div>
          {l.stock != null && parseMoney(l.quantity) > l.stock && (
            <div className="text-[11px] text-ofc-warning mt-1">Estoque marca {fmtQty(l.stock)}</div>
          )}
        </div>
      ))}
    </div>
  );

  const payBlock = (
    <>
      {canDiscount && (
        <div className="mt-3">
          <div className="label mb-1">Desconto (R$)</div>
          <input className="input" inputMode="decimal" placeholder="0,00" value={discount} onChange={e => setDiscount(e.target.value)} />
        </div>
      )}

      <div className="label mt-4 mb-2">Forma de pagamento</div>
      {variant === 'page' && pays.length === 1 && (
        <div className="grid grid-cols-2 gap-2 mb-2">
          {RECEIVE_METHODS.map(m => (
            <button key={m} type="button" onClick={() => setPay(0, { method: m, installments: 1 })}
              className={`rounded-ofc border px-3 py-3 text-sm font-semibold transition ${pays[0].method === m ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-white border-ofc-line text-ofc-text hover:border-ofc-line-strong'}`}>
              {METHODS[m].label}
            </button>
          ))}
        </div>
      )}
      <div className="space-y-2">
        {payRows.map((p, i) => (variant === 'page' && pays.length === 1) ? (
          p.method === 'credito' ? (
            <select key={i} className="input" value={p.installments} onChange={e => setPay(i, { installments: Number(e.target.value) })}>
              {Array.from({ length: 12 }, (_, k) => k + 1).map(n => <option key={n} value={n}>{n === 1 ? 'Crédito à vista' : `Crédito em ${n}x`}</option>)}
            </select>
          ) : null
        ) : (
          <div key={i} className="flex gap-2 items-center">
            <select className="input flex-[1.2]" value={p.method} onChange={e => setPay(i, { method: e.target.value as PayMethod, installments: 1 })}>
              {RECEIVE_METHODS.map(m => <option key={m} value={m}>{METHODS[m].label}</option>)}
            </select>
            {p.method === 'credito' && (
              <select className="input w-20" value={p.installments} onChange={e => setPay(i, { installments: Number(e.target.value) })}>
                {Array.from({ length: 12 }, (_, k) => k + 1).map(n => <option key={n} value={n}>{n}x</option>)}
              </select>
            )}
            <input className="input flex-1" inputMode="decimal" placeholder="0,00" value={p.amount} onChange={e => setPay(i, { amount: e.target.value })} />
            {pays.length > 1 && (
              <button onClick={() => setPays(ps => ps.filter((_, j) => j !== i))} className="text-ofc-text-3 hover:text-ofc-danger px-1" aria-label="Remover"><X className="w-4 h-4" aria-hidden /></button>
            )}
          </div>
        ))}
      </div>
      <button onClick={addPay} className="text-sm font-semibold text-ofc-text mt-2">{variant === 'page' ? '+ Dividir em mais de uma forma' : '+ Adicionar outra forma'}</button>
      {(variant !== 'page' || pays.length > 1) && (
        <div className={`mt-2 text-sm font-semibold ${Math.abs(missing) < 0.005 ? 'text-ofc-success' : missing > 0 ? 'text-ofc-warning' : 'text-ofc-danger'}`}>
          {Math.abs(missing) < 0.005 ? 'Valor fechado' : missing > 0 ? `Falta ${brl(missing)}` : `Passou ${brl(-missing)} do total`}
        </div>
      )}

      {cashPart > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-3 items-end">
          <div>
            <div className="label mb-1">Cliente entregou (R$)</div>
            <input className="input" inputMode="decimal" placeholder={moneyStr(cashPart)} value={given} onChange={e => setGiven(e.target.value)} />
          </div>
          <div className="rounded-ofc bg-ofc-muted px-3 py-2.5">
            <div className="text-[11px] text-ofc-text-3">Troco</div>
            <div className={`text-lg font-bold ${change < 0 ? 'text-ofc-danger' : ''}`}>{brl(Math.max(0, change))}</div>
          </div>
        </div>
      )}
    </>
  );

  const canSell = !busy && lines.length > 0 && due > 0 && Math.abs(missing) <= 0.004;

  /* ── Tela cheia (PDV) ── */
  if (variant === 'page') {
    if (done) {
      return (
        <div className="card text-center py-10 space-y-4">
          <CircleCheck className="w-10 h-10 mx-auto text-ofc-success" aria-hidden />
          <div>
            <div className="text-2xl font-bold">Venda registrada{done.number != null ? ` · nº ${String(done.number).padStart(4, '0')}` : ''}</div>
            <div className="text-ofc-text-3 mt-1">Total {brl(done.due)}{done.change > 0 && <> · <strong className="text-ofc-text">Troco {brl(done.change)}</strong></>}</div>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            <button className="btn-primary btn-lg" onClick={reset} autoFocus>Nova venda</button>
            <Link to={`/oficina/os/${done.id}/imprimir`} className="btn-secondary">Imprimir comprovante</Link>
            <button className="btn-secondary" onClick={() => setSending(true)}>Enviar comprovante no WhatsApp</button>
            <Link to={`/oficina/os/${done.id}`} className="btn-secondary">Ver venda</Link>
          </div>
          {sending && (
            <SendWhatsAppModal phone={null} messages={[{ key: 'recibo', label: 'Comprovante', text: done.text }]} onClose={() => setSending(false)} />
          )}
        </div>
      );
    }
    return (
      <div className="grid lg:grid-cols-[1fr_380px] gap-5 items-start">
        <div className="card">
          {searchBlock}
          {newPartBlock}
          {itemsBlock}
        </div>
        <div className="card lg:sticky lg:top-4">
          <div className="text-ofc-body font-semibold text-ofc-text">Total a pagar</div>
          <div className="text-5xl font-bold mt-1">{brl(due)}</div>
          <div className="text-sm text-ofc-text-3 mt-1">
            {lines.length} item{lines.length === 1 ? '' : 's'}{disc > 0 && <> · peças {brl(subtotal)} − desconto {brl(disc)}</>}
          </div>
          {lines.length > 0 && payBlock}
          <button onClick={confirm} disabled={!canSell} className="btn-primary btn-lg w-full mt-5 !py-4 !text-lg">
            {busy ? 'Registrando…' : `Finalizar venda ${due > 0 ? brl(due) : ''}`}
          </button>
          {lines.length > 0 && (
            <button onClick={() => { if (window.confirm('Limpar o carrinho?')) reset(); }} className="btn-ghost w-full mt-2 text-sm">Limpar carrinho</button>
          )}
        </div>
      </div>
    );
  }

  /* ── Janela (modal) ── */
  return (
    <div className="ofc-os fixed inset-0 z-50 bg-ofc-navy/60 grid place-items-center p-4" onClick={onClose}>
      <div className="bg-white rounded-ofc-card w-full max-w-lg max-h-[92vh] overflow-y-auto p-6" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">Venda de peças</h2>
            <div className="text-sm text-ofc-text-3">Venda no balcão, sem serviço. Entra no faturamento e baixa o estoque.</div>
          </div>
          <button onClick={onClose} className="text-ofc-text-3 hover:text-ofc-text text-xl leading-none" aria-label="Fechar">×</button>
        </div>
        <div className="mt-4">{searchBlock}</div>
        {newPartBlock}
        {itemsBlock}
        {lines.length > 0 && (
          <>
            <div className="rounded-ofc-card bg-ofc-muted px-4 py-3 mt-4 space-y-1 text-sm">
              <div className="flex justify-between"><span className="text-ofc-text-3">Peças</span><span className="font-semibold">{brl(subtotal)}</span></div>
              {disc > 0 && <div className="flex justify-between"><span className="text-ofc-text-3">Desconto</span><span className="font-semibold">− {brl(disc)}</span></div>}
              <div className="flex justify-between pt-1 border-t border-ofc-line text-base">
                <span className="font-semibold">A receber</span><span className="font-bold">{brl(due)}</span>
              </div>
            </div>
            {payBlock}
          </>
        )}
        <div className="flex gap-2 mt-6">
          <button onClick={onClose} className="btn-ghost flex-1">Cancelar</button>
          <button onClick={confirm} disabled={!canSell} className="btn-primary flex-[2] btn-lg">
            {busy ? 'Registrando…' : `Vender ${brl(due)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
