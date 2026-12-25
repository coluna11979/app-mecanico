import { X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/ui/Toast';
import { lookupCep } from '@/lib/cep';
import { fmtBRL } from '@/components/os/osHelpers';
import { callFiscal, digits, NFE_STATUS, type NfeEmission } from '@/lib/fiscal';

type Cust = {
  id: string; full_name: string; cpf: string | null; cnpj: string | null; email: string | null;
  cep: string | null; address: string | null; address_number: string | null; neighborhood: string | null;
  city: string | null; state: string | null; city_ibge: string | null;
};

/** Card da OS: emite a NF-e das peças e mostra as notas já emitidas. Some se a loja não tem dados fiscais. */
export default function NfeCard({ osId, workshopId, customerId }: { osId: string; workshopId: string; customerId: string | null }) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [ambiente, setAmbiente] = useState<'homologacao' | 'producao'>('homologacao');
  const [notes, setNotes] = useState<NfeEmission[]>([]);
  const [open, setOpen] = useState<'nfe' | 'nfce' | null>(null);

  const load = useCallback(async () => {
    const [c, n] = await Promise.all([
      supabase.from('fiscal_config').select('ambiente, token_set').eq('workshop_id', workshopId).maybeSingle(),
      supabase.from('nfe_emissions').select('*').eq('service_order_id', osId).order('created_at', { ascending: false }),
    ]);
    setConfigured(!!c.data?.token_set);
    if (c.data?.ambiente) setAmbiente(c.data.ambiente as 'homologacao' | 'producao');
    setNotes((n.data as NfeEmission[]) ?? []);
  }, [osId, workshopId]);
  useEffect(() => { load(); }, [load]);

  if (configured === null) return null;
  const active = notes.find(n => n.status === 'autorizado' || n.status === 'processando_autorizacao');

  return (
    <div className="card">
      <div className="text-[10px] font-bold text-ofc-text-3 uppercase tracking-widest mb-2">Nota fiscal (peças)</div>
      {!configured ? (
        <p className="text-sm text-ofc-text-3">Falta configurar a Focus NFe. <Link to="/oficina/fiscal" className="text-ofc-info hover:underline">Abrir configurações</Link></p>
      ) : (
        <div className="space-y-2">
          {notes.map(n => (
            <div key={n.id} className="text-sm flex flex-wrap items-center gap-2">
              <span className="font-semibold">{n.modelo === 'nfce' ? 'NFC-e' : 'NF-e'} {n.numero}</span>
              <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${NFE_STATUS[n.status].cls}`}>{NFE_STATUS[n.status].label}</span>
              {n.ambiente === 'homologacao' && <span className="text-[10px] font-bold text-ofc-warning">TESTE</span>}
              <span className="text-ofc-text-3">{fmtBRL(n.valor_total)}</span>
              {n.danfe_url && <a href={n.danfe_url} target="_blank" rel="noopener noreferrer" className="text-ofc-info hover:underline">{n.modelo === 'nfce' ? 'Cupom' : 'DANFE'}</a>}
              {n.mensagem && n.status !== 'autorizado' && <div className="w-full text-xs text-ofc-danger">{n.mensagem}</div>}
            </div>
          ))}
          {!active && (
            <>
              <button className="btn-primary w-full text-sm !py-2" onClick={() => setOpen('nfce')}>
                Emitir cupom das peças (sem CPF){ambiente === 'homologacao' ? ' · teste' : ''}
              </button>
              <button className="btn-ghost border border-ofc-line w-full text-sm !py-2" onClick={() => setOpen('nfe')} disabled={!customerId}>
                Emitir NF-e com CPF (DANFE)
              </button>
            </>
          )}
          {!customerId && !active && <p className="text-xs text-ofc-text-3">A NF-e com CPF precisa de um cliente na OS. O cupom não.</p>}
          {active?.status === 'processando_autorizacao' && <Link to="/oficina/fiscal" className="text-xs text-ofc-info hover:underline">Acompanhar em Notas emitidas</Link>}
        </div>
      )}
      {open && (open === 'nfce' || customerId) && (
        <EmitModal osId={osId} customerId={customerId} ambiente={ambiente} modelo={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load(); }} />
      )}
    </div>
  );
}

type Line = { id: string; description: string; quantity: number; osPrice: number; price: string; ncm: string | null; partId: string | null; ncmNew: string; totalStr: string };

// "1.234,5" → número; número → "1234,50" (a vírgula é o que o usuário digita)
const toNum = (s: string) => Number(String(s).replace(/\./g, '').replace(',', '.'));
const toStr2 = (n: number) => (n > 0 ? n.toFixed(2).replace('.', ',') : '');
// valor unitário com até 4 casas (total ÷ quantidade nem sempre fecha em centavos), sem zeros sobrando
const toStrUnit = (n: number) => (n > 0 ? String(Math.round(n * 10000) / 10000).replace('.', ',') : '');

const PAGAMENTOS = [['01', 'Dinheiro'], ['17', 'PIX'], ['04', 'Débito'], ['03', 'Crédito'], ['99', 'Outros']] as const;

export function EmitModal({ osId, customerId, ambiente, modelo = 'nfe', onClose, onDone }: {
  osId: string; customerId: string | null; ambiente: string; modelo?: 'nfe' | 'nfce'; onClose: () => void; onDone: () => void;
}) {
  const cupom = modelo === 'nfce';
  const [c, setC] = useState<Cust | null>(null);
  const [doc, setDoc] = useState('');
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<Line[] | null>(null);
  const [pg, setPg] = useState('01');
  const [osTotal, setOsTotal] = useState<number | null>(null);

  // Total da OS (serviço + peças − desconto): serve só de conferência, a nota não muda a OS
  useEffect(() => {
    (async () => {
      const [{ data: os }, { data: its }] = await Promise.all([
        supabase.from('service_orders').select('discount').eq('id', osId).maybeSingle(),
        supabase.from('service_order_items').select('quantity, unit_price').eq('service_order_id', osId),
      ]);
      const sum = (its ?? []).reduce((s: number, i: any) => s + Number(i.quantity) * Number(i.unit_price ?? 0), 0);
      setOsTotal(Math.max(0, sum - Number((os as any)?.discount ?? 0)));
    })();
  }, [osId]);

  // Peças da OS com o valor que vai na nota: valor da OS, ou o preço de balcão quando a OS não traz valor na peça
  useEffect(() => {
    (async () => {
      const { data: its } = await supabase.from('service_order_items')
        .select('id, description, quantity, unit_price, part_id').eq('service_order_id', osId).eq('kind', 'part').order('position');
      const ids = [...new Set((its ?? []).map((i: any) => i.part_id).filter(Boolean))] as string[];
      const { data: cat } = ids.length ? await supabase.from('workshop_parts').select('id, sale_price, ncm').in('id', ids) : { data: [] as any[] };
      const byId = new Map((cat ?? []).map((p: any) => [p.id, p]));
      setLines((its ?? []).map((i: any) => {
        const p: any = byId.get(i.part_id);
        const osPrice = Number(i.unit_price ?? 0);
        const v = osPrice > 0 ? osPrice : Number(p?.sale_price ?? 0);
        return { id: i.id, description: i.description, quantity: Number(i.quantity), osPrice, price: toStr2(v), ncm: p?.ncm ?? null, partId: i.part_id ?? null, ncmNew: '', totalStr: toStr2(v * Number(i.quantity)) };
      }));
    })();
  }, [osId]);
  const num = toNum;
  const total = (lines ?? []).reduce((s, l) => s + Math.round(l.quantity * (num(l.price) || 0) * 100) / 100, 0);
  // Digita o valor de UMA unidade → o total da linha acompanha
  const setPrice = (id: string, v: string) => setLines(ls => (ls ?? []).map(l => (l.id === id ? { ...l, price: v, totalStr: toStr2(l.quantity * (num(v) || 0)) } : l)));
  // Ou digita o total da linha (ex.: 2 pneus por 800) → o valor unitário é calculado
  const setLineTotal = (id: string, v: string) => setLines(ls => (ls ?? []).map(l => (l.id === id ? { ...l, totalStr: v, price: l.quantity > 0 ? toStrUnit((num(v) || 0) / l.quantity) : l.price } : l)));
  const setNcmNew = (id: string, v: string) => setLines(ls => (ls ?? []).map(l => (l.id === id ? { ...l, ncmNew: v.replace(/\D/g, '').slice(0, 8) } : l)));

  useEffect(() => {
    if (cupom || !customerId) return;
    supabase.from('customers').select('id, full_name, cpf, cnpj, email, cep, address, address_number, neighborhood, city, state, city_ibge')
      .eq('id', customerId).single().then(({ data }) => {
        const x = data as Cust | null;
        setC(x); setDoc(x?.cnpj || x?.cpf || '');
      });
  }, [customerId, cupom]);

  const set = (k: keyof Cust) => (e: React.ChangeEvent<HTMLInputElement>) => setC(p => (p ? { ...p, [k]: e.target.value } : p));

  async function fillCep() {
    if (!c) return;
    try {
      const a = await lookupCep(c.cep ?? '');
      if (!a) return toast.error('CEP não encontrado');
      setC({ ...c, address: a.street || c.address, neighborhood: a.neighborhood || c.neighborhood, city: a.city, state: a.state, city_ibge: a.ibge });
    } catch { toast.error('Não consegui buscar o CEP agora'); }
  }

  async function emit() {
    if (!cupom && !c) return;
    const d = digits(doc);
    if (!cupom && d.length !== 11 && d.length !== 14) return toast.error('CPF ou CNPJ inválido');
    const prices: Record<string, number> = {};
    for (const l of lines ?? []) {
      const v = num(l.price);
      if (!(v > 0)) return toast.error(`Informe o valor da peça: ${l.description}`);
      prices[l.id] = Math.round(v * 10000) / 10000;
      if (!l.ncm) {
        if (l.ncmNew.length !== 8) return toast.error(`Informe o NCM (8 dígitos) da peça: ${l.description}`);
        if (!l.partId) return toast.error(`"${l.description}" não está no cadastro de peças. Cadastre a peça para emitir.`);
      }
    }
    setBusy(true);
    // NCM informado na hora fica gravado no cadastro da peça, para as próximas notas
    for (const l of lines ?? []) {
      if (l.ncm || !l.partId) continue;
      const { error } = await supabase.from('workshop_parts').update({ ncm: l.ncmNew }).eq('id', l.partId);
      if (error) { setBusy(false); return toast.error('Não salvei o NCM: ' + error.message); }
    }
    if (!cupom && c) {
      const { error } = await supabase.from('customers').update({
        cpf: d.length === 11 ? d : null, cnpj: d.length === 14 ? d : null, cep: digits(c.cep) || null,
        address: c.address, address_number: c.address_number, neighborhood: c.neighborhood,
        city: c.city, state: c.state?.toUpperCase() || null, city_ibge: c.city_ibge,
      }).eq('id', c.id);
      if (error) { setBusy(false); return toast.error('Não salvei o cliente: ' + error.message); }
    }
    const nome = cupom ? 'Cupom' : 'NF-e';
    try {
      const r = await callFiscal<{ emission: NfeEmission }>({ action: 'emit', service_order_id: osId, prices, ...(cupom ? { modelo: 'nfce', forma_pagamento: pg } : {}) });
      const st = r.emission?.status;
      if (st === 'autorizado') toast.success(`${nome} autorizado`);
      else if (st === 'processando_autorizacao') toast.info(`${nome} enviado. Ainda processando, acompanhe em Notas emitidas.`);
      else toast.error(r.emission?.mensagem ?? 'A nota foi recusada');
      onDone();
    } catch (e) { toast.error((e as Error).message, 8000); }
    setBusy(false);
  }

  return (
    <div className="fixed inset-0 bg-ofc-navy/60 z-50 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="bg-ofc-surface w-full sm:max-w-lg rounded-t-3xl sm:rounded-ofc-card max-h-[94vh] flex flex-col shadow-ofc-pop">
        <div className="px-6 pt-5 pb-3 border-b border-ofc-line flex items-center justify-between">
          <h2 className="text-lg font-bold">{cupom ? 'Emitir cupom das peças (sem CPF)' : 'Emitir NF-e das peças'}</h2>
          <button onClick={onClose} className="h-8 w-8 rounded-lg grid place-items-center text-ofc-text-3 hover:bg-ofc-muted"><X className="w-4 h-4" aria-hidden /></button>
        </div>
        {!cupom && !c ? <div className="p-6"><div className="h-24 bg-ofc-muted/60 rounded-ofc animate-pulse" /></div> : (
          <div className="px-6 py-4 space-y-3 overflow-y-auto">
            {cupom
              ? <p className="text-sm text-ofc-text-2">Cupom (NFC-e) para <b>consumidor não identificado</b>. Entram só as peças; a OS não muda.</p>
              : c && <p className="text-sm text-ofc-text-2">Confira o destinatário: <b>{c.full_name}</b>. A nota precisa do endereço completo.</p>}
            {ambiente === 'homologacao' && <p className="text-xs rounded-lg bg-ofc-warning-soft text-ofc-warning px-3 py-2">Ambiente de teste: a nota não tem valor fiscal.</p>}
            {cupom && (
              <div><label className="label">Forma de pagamento</label>
                <select className="input" value={pg} onChange={e => setPg(e.target.value)}>
                  {PAGAMENTOS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
            )}
            {!cupom && c && <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2"><label className="label">CPF ou CNPJ *</label><input className="input" inputMode="numeric" value={doc} onChange={e => setDoc(e.target.value)} /></div>
              <div><label className="label">CEP *</label><input className="input" inputMode="numeric" value={c.cep ?? ''} onChange={set('cep')} onBlur={fillCep} /></div>
              <div><label className="label">Número *</label><input className="input" value={c.address_number ?? ''} onChange={set('address_number')} /></div>
              <div className="col-span-2"><label className="label">Rua *</label><input className="input" value={c.address ?? ''} onChange={set('address')} /></div>
              <div><label className="label">Bairro *</label><input className="input" value={c.neighborhood ?? ''} onChange={set('neighborhood')} /></div>
              <div><label className="label">Cidade *</label><input className="input" value={c.city ?? ''} onChange={set('city')} /></div>
              <div><label className="label">UF *</label><input className="input" maxLength={2} value={c.state ?? ''} onChange={set('state')} /></div>
              <div><label className="label">Código IBGE</label><input className="input" value={c.city_ibge ?? ''} onChange={set('city_ibge')} /></div>
            </div>}
            <div>
              <div className="label">Valor de cada peça na nota</div>
              {!lines ? <div className="h-12 bg-ofc-muted/60 rounded-ofc animate-pulse" /> : (
                <div className="space-y-2">
                  {lines.map(l => (
                    <div key={l.id} className="rounded-ofc border border-ofc-line p-3 space-y-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold">{l.description}</div>
                        <div className="text-xs text-ofc-text-3">{l.quantity} un.{l.ncm ? ` · NCM ${l.ncm}` : ' · sem NCM'}{l.osPrice <= 0 ? ' · valor sugerido: preço de balcão' : ''}</div>
                        {!l.ncm && (
                          <input className="input !py-1 !text-xs mt-1 !w-44" inputMode="numeric" placeholder="NCM (8 dígitos) *" value={l.ncmNew} onChange={e => setNcmNew(l.id, e.target.value)} />
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[11px] text-ofc-text-3">Valor de 1 unidade (R$)</label>
                          <input className="input text-right" inputMode="decimal" value={l.price} onChange={e => setPrice(l.id, e.target.value)} />
                        </div>
                        <div>
                          <label className="text-[11px] text-ofc-text-3">Total das {l.quantity} un. (R$)</label>
                          <input className="input text-right" inputMode="decimal" value={l.totalStr} onChange={e => setLineTotal(l.id, e.target.value)} />
                        </div>
                      </div>
                    </div>
                  ))}
                  <div className="flex justify-between text-sm font-bold pt-1 border-t border-ofc-line"><span>Total da nota</span><span>{fmtBRL(total)}</span></div>
                  {osTotal !== null && osTotal > 0 && (
                    <div className={`text-xs rounded-lg px-3 py-2 ${total > osTotal + 0.005 ? 'bg-ofc-danger-soft text-ofc-danger font-semibold' : 'bg-ofc-muted/60 text-ofc-text-2'}`}>
                      Peças na nota: {fmtBRL(total)} · Total da OS: {fmtBRL(osTotal)}
                      {total > osTotal + 0.005 && ' — as peças passam do total da OS. Confira os valores.'}
                    </div>
                  )}
                </div>
              )}
            </div>
            <p className="text-xs text-ofc-text-3">Entram só as peças da OS (serviços ficam de fora). O valor digitado vale só para esta nota: não muda a OS nem o estoque.</p>
          </div>
        )}
        <div className="px-6 py-4 border-t border-ofc-line flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>Voltar</button>
          <button className="btn-primary" disabled={busy || (!cupom && !c)} onClick={emit}>{busy ? 'Enviando… (até 30 s)' : 'Emitir nota'}</button>
        </div>
      </div>
    </div>
  );
}
