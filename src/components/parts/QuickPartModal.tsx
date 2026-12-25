import { X as LcX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/ui/Toast';
import { useOperator } from '@/lib/operators';
import { fmtBRL, moneyInput, parseMoney } from '@/components/os/osHelpers';
import { UNITS, categoryMargin, priceFromMargin, type Margins } from '@/lib/parts';
import CategorySelects from './CategorySelects';
import { makeOfModel } from '@/lib/vehicleCatalog';
import { savePartVehicles } from '@/lib/partVehicles';
import { addDaysISO, todayISO, type Supplier } from '@/lib/purchasing';
import SupplierPicker from './SupplierPicker';

export type QuickPartResult = { part_id: string; name: string; cost: number; price: number; unit: string; quantity: number;
  category: string | null; universal: boolean; vehicle: { brand: string; model: string } | null };

const n0 = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Categoria pelo nome da peça (a primeira regra que bater) */
const GUESS: [RegExp, string][] = [
  [/embreag|cambio|homocinet|semi.?eixo|trizeta|plato|atuador/, 'transmissao'],
  [/\b(pneus?|camaras? de ar)\b|^rodas?\b|\b\d{3}\/\d{2} ?z?r ?\d{2}/, 'rodas'],
  [/oleo|filtro/, 'oleos_filtros'],
  [/freio|pastilha|disco|lona|tambor|pinca|sapata|cilindro de roda/, 'freios'],
  [/\bcubos?\b/, 'cubo'],
  [/rolamento(?!.*(embreag|colar))/, 'rolamento'],
  [/amortec|bandeja|bieleta|pivo|terminal|barra|bucha|coxim|mola|batente|caixa de direc|axial|coifa/, 'suspensao'],
  [/vela|bobina|bico|sonda|tbi|injec/, 'ignicao_injecao'],
  [/radiador|bomba d.?agua|termost|mangueira|reservatorio|aditivo|ventoinha/, 'arrefecimento'],
  [/escap|silencios|catalis|abafador|ponteira/, 'escapamento'],
  [/compressor|condensador|evaporador|ar.condicionado/, 'ar_condicionado'],
  [/bateria|lampada|farol|lanterna|alternador|motor de partida|fusivel|rele|sensor|chicote/, 'eletrica'],
  [/correia|junta|retentor|tensor|polia|cabecote|pistao|bronzina|valvula/, 'motor'],
  [/para.?choque|retrovisor|macaneta|vidro|paralama|capo|grade/, 'carroceria'],
];
const guessCategory = (name: string) => GUESS.find(([re]) => re.test(n0(name)))?.[1] ?? null;

/**
 * Cadastrar uma peça sem sair da OS. Com "Comprei agora para esta OS" (o caso da
 * autopeças de pronta entrega): lança a compra — a peça entra no estoque (e sai
 * quando a OS for concluída) — e a conta: paga na hora ou para pagar depois.
 * "Estoque antigo": peça que a loja já tinha e não sabe de quem comprou — entra no estoque
 * sem nota, sem fornecedor e sem conta a pagar.
 */
export default function QuickPartModal({ wid, osLabel, initialName, quantity, defaultMargin, margins, vehicle, defaultCategory, registerOnly, onClose, onSaved }: {
  wid: string; osLabel: string; initialName: string; quantity: number; defaultMargin: number;
  /** Margem por categoria da oficina (a margem acompanha a categoria escolhida) */
  margins?: Margins;
  /** Carro da OS: a peça já sai marcada como "serve neste carro" */
  vehicle?: { make?: string | null; model?: string | null } | null;
  /** Categoria sugerida pelo serviço onde a peça vai entrar */
  defaultCategory?: string | null;
  /** Só cadastra a peça (sem lançar compra): usado fora da OS, como no kit do serviço */
  registerOnly?: boolean;
  onClose: () => void; onSaved: (r: QuickPartResult) => void;
}) {
  const { balcao, session } = useOperator();
  const sid = balcao ? session?.session_id ?? null : null;

  const [name, setName]         = useState(initialName);
  const [category, setCategory] = useState<string | null>(() => guessCategory(initialName) ?? defaultCategory ?? null);
  /** Escolhida à mão: o nome deixa de mudar a categoria */
  const [catTouched, setCatTouched] = useState(false);
  /** Tipo escolhido na lista ('' = pelo nome) */
  const [sub, setSub] = useState('');
  const hasCar = !!vehicle?.model?.trim();
  const [fit, setFit] = useState<'car' | 'universal' | 'none'>(hasCar ? 'car' : 'none');
  // Carro da OS só com o modelo (Cruze): a marca vem do catálogo (Chevrolet)
  const [brand, setBrand] = useState((vehicle?.make ?? '').trim() || makeOfModel(vehicle?.model) || '');
  const [brandTouched, setBrandTouched] = useState(false);
  const [model, setModel] = useState((vehicle?.model ?? '').trim());
  const [marginTouched, setMarginTouched] = useState(false);
  const [code, setCode]         = useState('');
  const [unit, setUnit]         = useState('un');
  const [cost, setCost]         = useState('');
  /** custo = preço sai do custo + margem · venda = só o preço de venda (custo depois, em Peças e estoque) */
  const [mode, setMode]         = useState<'custo' | 'venda'>('custo');
  const [salePrice, setSalePrice] = useState('');
  const [marginStr, setMarginStr] = useState(String(margins ? categoryMargin(margins, guessCategory(initialName) ?? defaultCategory ?? null) : defaultMargin));
  const [supplier, setSupplier] = useState<Supplier | null>(null);
  const [bought, setBought]     = useState(!registerOnly);
  /** Estoque antigo: sem fornecedor, sem nota e sem conta a pagar */
  const [oldStock, setOldStock] = useState(false);
  const [qty, setQty]           = useState(String(quantity || 1).replace('.', ','));
  const [payNow, setPayNow]     = useState(true);
  const [from, setFrom]         = useState<'banco' | 'caixa'>('banco');
  const [due, setDue]           = useState(addDaysISO(todayISO(), 30));
  const [hasRegister, setHasRegister] = useState(false);
  const [saving, setSaving]     = useState(false);

  useEffect(() => {
    supabase.from('cash_registers').select('id').eq('workshop_id', wid).eq('status', 'open').maybeSingle()
      .then(({ data }) => setHasRegister(!!data));
  }, [wid]);
  // Nome digitado sugere a categoria (até a pessoa escolher uma); a margem segue a da categoria
  useEffect(() => { if (!catTouched) { const g = guessCategory(name); if (g) setCategory(g); } }, [name, catTouched]);
  const baseMargin = margins ? categoryMargin(margins, category) : defaultMargin;
  useEffect(() => { if (!marginTouched) setMarginStr(String(baseMargin)); }, [baseMargin, marginTouched]);
  // Prazo do fornecedor sugere o vencimento
  useEffect(() => { if (supplier) setDue(addDaysISO(todayISO(), supplier.payment_days || 30)); }, [supplier]);

  const c = Number.isFinite(parseMoney(cost)) ? parseMoney(cost) : 0;
  const q = Number.isFinite(parseMoney(qty)) ? parseMoney(qty) : 0;
  const m = parseMoney(marginStr);
  const marginOk = Number.isFinite(m) && m >= 0 && m <= 1000;
  const sp = Number.isFinite(parseMoney(salePrice)) ? parseMoney(salePrice) : 0;
  const price = mode === 'venda' ? sp : priceFromMargin(c, marginOk ? m : baseMargin);
  const total = Math.round(c * q * 100) / 100;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return toast.error('Informe o nome da peça');
    if (!category) return toast.error('Escolha a categoria da peça');
    if (fit === 'car' && (!brand.trim() || !model.trim())) return toast.error('Informe a marca e o modelo do carro (ou escolha "Qualquer carro")');
    if (mode === 'custo') {
      if (!(c > 0)) return toast.error('Informe o custo da peça (ou escolha "Só preço de venda")');
      if (!marginOk) return toast.error('Margem inválida');
    } else if (!(sp > 0)) return toast.error('Informe o preço de venda');
    if (bought && !oldStock && !(c > 0)) return toast.error('Para lançar a compra, informe o custo — ou desmarque "Comprei agora"');
    if (bought) {
      if (!oldStock && !supplier) return toast.error('Escolha ou cadastre a autopeças / fornecedor — ou use "Estoque antigo"');
      if (!(q > 0)) return toast.error('Quantidade inválida');
      if (!oldStock && payNow && from === 'caixa' && !hasRegister) return toast.error('Abra o caixa para pagar com o dinheiro dele');
    }
    setSaving(true);
    try {
      const { data: part, error } = await supabase.from('workshop_parts')
        .insert(mode === 'venda'
          // Só preço de venda: preço fixo; custo fica 0 até alguém informar em Peças e estoque
          ? { workshop_id: wid, name: name.trim(), code: code.trim() || null, unit, cost: c > 0 ? c : 0, supplier_id: oldStock ? null : supplier?.id ?? null,
              sale_price: sp, margin_percent: null, universal: fit === 'universal', ...(category ? { category, subcategory: sub || null } : {}) }
          : { workshop_id: wid, name: name.trim(), code: code.trim() || null, unit, cost: c, supplier_id: oldStock ? null : supplier?.id ?? null,
              margin_percent: Math.abs(m - baseMargin) > 0.001 ? m : null, universal: fit === 'universal', ...(category ? { category, subcategory: sub || null } : {}) })
        .select('id').single();
      if (error) throw error;
      const partId = (part as { id: string }).id;
      if (fit === 'car') {
        const ve = await savePartVehicles(wid, partId, [{ brand: brand.trim(), model: model.trim(), year_from: null, year_to: null }]);
        if (ve) toast.warning('Peça cadastrada, mas o carro não foi vinculado: ' + ve.message);
      }

      if (bought && oldStock) {
        // Estoque antigo: só a quantidade entra no estoque (fica no histórico como ajuste), sem nota nem conta
        const { error: e0 } = await supabase.rpc('stock_adjust', { p_part: partId, p_counted: q, p_note: `Estoque antigo (sem nota de compra) · ${osLabel}` });
        if (e0) toast.warning('Peça cadastrada, mas o estoque não foi lançado: ' + e0.message + '. Ajuste em Peças e estoque.');
      } else if (bought && supplier) {
        const { data: inv, error: e2 } = await supabase.rpc('purchase_post', {
          p_workshop: wid, p_supplier: supplier.id, p_number: null, p_issue_date: todayISO(),
          p_freight: 0, p_discount: 0,
          p_items: [{ part_id: partId, quantity: q, unit_cost: c }],
          p_installments: [{ due_date: payNow ? todayISO() : due, amount: total }],
          p_notes: `Compra para a ${osLabel}`,
        });
        if (e2) throw e2;
        if (payNow) {
          const { data: pay } = await supabase.from('payables').select('id').eq('invoice_id', inv as string).limit(1).maybeSingle();
          if (pay) {
            const { error: e3 } = await supabase.rpc('payable_pay', { p_payable: (pay as { id: string }).id, p_from: from, p_paid_at: todayISO(), p_session: sid });
            if (e3) toast.warning('Peça e compra lançadas, mas o pagamento não: ' + e3.message + '. Pague em Contas a pagar.');
          }
        }
      }
      toast.success(bought ? (oldStock ? 'Peça cadastrada e estoque lançado' : 'Peça cadastrada e compra lançada') : 'Peça cadastrada');
      onSaved({ part_id: partId, name: name.trim(), cost: c, price, unit, quantity: bought ? q : 1, category,
        universal: fit === 'universal', vehicle: fit === 'car' ? { brand: brand.trim(), model: model.trim() } : null });
    } catch (err: unknown) {
      toast.error('Não foi possível salvar: ' + ((err as { message?: string })?.message ?? 'erro'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-ofc-navy/60 z-50 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <form onSubmit={save} onClick={e => e.stopPropagation()}
        className="bg-ofc-surface w-full sm:max-w-lg rounded-t-3xl sm:rounded-ofc-card max-h-[94vh] flex flex-col shadow-ofc-pop">
        <div className="px-6 pt-5 pb-3 border-b border-ofc-line flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold">Cadastrar peça</h2>
            <p className="text-xs text-ofc-text-3">Fica no cadastro para as próximas OS.</p>
          </div>
          <button type="button" onClick={onClose} className="h-11 w-11 rounded-lg grid place-items-center text-ofc-text-3 hover:bg-ofc-muted"><LcX className="w-4 h-4" aria-hidden /></button>
        </div>

        <div className="px-6 py-4 space-y-4 overflow-y-auto">
          <div>
            <label className="label">Nome da peça *</label>
            <input className="input" value={name} onChange={e => setName(e.target.value)} autoFocus={!initialName} placeholder="Ex.: Amortecedor dianteiro Cofap" />
          </div>
          <CategorySelects name={name} category={category ?? ''} sub={sub} onSub={setSub}
            onCategory={c => { setCategory(c || null); setCatTouched(true); }}
            hint={category ? 'É pela categoria e pelo tipo que a peça aparece na OS.' : undefined} />
          {!category && <p className="text-[11px] text-ofc-warning -mt-2">Escolha a categoria para a peça aparecer no serviço certo.</p>}
          <div>
            <label className="label">Serve em</label>
            <div className="grid grid-cols-3 gap-2">
              {([['car', hasCar ? 'Este carro' : 'Um carro'], ['universal', 'Qualquer carro'], ['none', 'Não sei']] as const).map(([v, l]) => (
                <button key={v} type="button" onClick={() => setFit(v)}
                  className={`min-h-[44px] px-2 rounded-ofc border text-sm font-semibold ${fit === v ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface border-ofc-line text-ofc-text-2'}`}>{l}</button>
              ))}
            </div>
            {fit === 'car' && (
              <div className="grid grid-cols-2 gap-2 mt-2">
                <input className="input" placeholder="Marca (ex.: Chevrolet)" value={brand} onChange={e => { setBrand(e.target.value); setBrandTouched(true); }} aria-label="Marca" />
                <input className="input" placeholder="Modelo (ex.: Cruze)" value={model} onChange={e => { setModel(e.target.value); if (!brandTouched) { const mk = makeOfModel(e.target.value); if (mk) setBrand(mk); } }} aria-label="Modelo" />
              </div>
            )}
            <p className="text-[11px] text-ofc-text-3 mt-1">
              {fit === 'car' ? 'Aparece nas OS desse modelo. Outros carros você inclui depois em Peças e estoque.'
                : fit === 'universal' ? 'Aparece em todas as OS (ex.: pneu, óleo, lâmpada).' : 'A peça pode não aparecer na busca da OS até informar o carro.'}
            </p>
          </div>
          <div>
            <label className="label">Fornecedor / autopeças {bought && !oldStock && '*'}</label>
            {oldStock ? (
              <div className="flex items-center justify-between gap-2 rounded-ofc border border-ofc-line bg-ofc-muted/60 px-3 py-2.5 text-sm">
                <span><strong>Estoque antigo</strong> <span className="text-ofc-text-3">· sem fornecedor</span></span>
                <button type="button" className="text-xs font-semibold text-ofc-info hover:underline" onClick={() => setOldStock(false)}>trocar</button>
              </div>
            ) : (
              <>
                <SupplierPicker wid={wid} value={supplier?.id ?? null} onChange={setSupplier} />
                {!registerOnly && (
                  <button type="button" onClick={() => { setOldStock(true); setSupplier(null); setBought(true); }}
                    className="mt-1.5 text-xs font-semibold text-ofc-info hover:underline">Estoque antigo: não sei de quem comprei</button>
                )}
              </>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setMode('custo')}
              className={`px-3 py-2 rounded-ofc border text-sm font-semibold ${mode === 'custo' ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface border-ofc-line text-ofc-text-2'}`}>
              Tenho o custo
              <span className={`block text-[10px] font-normal ${mode === 'custo' ? 'text-ofc-text-3' : 'text-ofc-text-3'}`}>venda = custo + margem</span>
            </button>
            <button type="button" onClick={() => { setMode('venda'); if (!oldStock) setBought(false); }}
              className={`px-3 py-2 rounded-ofc border text-sm font-semibold ${mode === 'venda' ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface border-ofc-line text-ofc-text-2'}`}>
              Só preço de venda
              <span className={`block text-[10px] font-normal ${mode === 'venda' ? 'text-ofc-text-3' : 'text-ofc-text-3'}`}>custo depois</span>
            </button>
          </div>

          {mode === 'venda' && (
            <div>
              <label className="label">Preço de venda *</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ofc-text-3 text-sm">R$</span>
                <input className="input !pl-9 text-right text-lg font-bold" inputMode="decimal" placeholder="0,00" value={salePrice} autoFocus
                  onChange={e => setSalePrice(e.target.value)}
                  onBlur={e => { const v = parseMoney(e.target.value); if (Number.isFinite(v)) setSalePrice(moneyInput(v)); }} />
              </div>
              <p className="text-[11px] text-ofc-text-3 mt-1">Sem custo, o lucro dessa peça não aparece nos relatórios até alguém informar o custo em <strong>Peças e estoque</strong>.</p>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-1">
              <label className="label">Custo unit. {mode === 'custo' ? '*' : <span className="font-normal text-ofc-text-3">(opcional)</span>}</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ofc-text-3 text-sm">R$</span>
                <input className="input !pl-9 text-right" inputMode="decimal" placeholder="0,00" value={cost} autoFocus={!!initialName}
                  onChange={e => setCost(e.target.value)}
                  onBlur={e => { const v = parseMoney(e.target.value); if (Number.isFinite(v)) setCost(moneyInput(v)); }} />
              </div>
            </div>
            <div>
              <label className="label">Código</label>
              <input className="input" placeholder="Opcional" value={code} onChange={e => setCode(e.target.value)} />
            </div>
            <div>
              <label className="label">Unidade</label>
              <select className="input" value={unit} onChange={e => setUnit(e.target.value)}>
                {UNITS.map(u => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          </div>

          {mode === 'custo' && <div className="grid grid-cols-3 gap-2 bg-ofc-muted/60 rounded-ofc p-3 text-center">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-ofc-text-3">Venda</div>
              <div className="text-lg font-bold font-display">{fmtBRL(price)}</div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-ofc-text-3">Lucro</div>
              <div className="text-lg font-bold font-display text-ofc-success">{fmtBRL(price - c)}</div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest text-ofc-text-3">Margem</div>
              <div className="relative mx-auto w-24 mt-0.5">
                <input className="input !py-1 !pr-6 text-right font-bold" inputMode="decimal" value={marginStr} onChange={e => { setMarginStr(e.target.value); setMarginTouched(true); }} />
                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-ofc-text-3 text-xs">%</span>
              </div>
              <div className="text-[10px] text-ofc-text-3 mt-0.5">{Math.abs((marginOk ? m : baseMargin) - baseMargin) < 0.001 ? 'padrão' : `padrão é ${baseMargin}%`}</div>
            </div>
          </div>}

          {!registerOnly && <label className="flex items-start gap-2 rounded-ofc border border-ofc-line p-3 cursor-pointer">
            <input type="checkbox" className="mt-1" checked={bought} onChange={e => setBought(e.target.checked)} />
            <span>
              <span className="text-sm font-semibold">{oldStock ? 'Lançar no estoque para esta OS' : 'Comprei agora para esta OS'}</span>
              <span className="block text-xs text-ofc-text-3">{oldStock
                ? 'A peça entra no estoque sem nota e sem conta a pagar, e sai quando a OS for concluída.'
                : 'Lança a compra: entra no estoque, sai quando a OS for concluída, e a conta vai para o financeiro.'}</span>
            </span>
          </label>}

          {bought && (
            <div className="rounded-ofc-card border border-ofc-line p-4 space-y-3">
              <div className="flex items-end gap-3">
                <div className="w-24">
                  <label className="label">Quantidade</label>
                  <input className="input text-right" inputMode="decimal" value={qty} onChange={e => setQty(e.target.value)} />
                </div>
                {!oldStock && <div className="text-sm text-ofc-text-2 pb-2.5">Total da compra: <strong>{fmtBRL(total)}</strong></div>}
              </div>
              {oldStock && <p className="text-xs text-ofc-text-3">Peça que a loja já tinha: não gera conta a pagar nem mexe no caixa. Fica no histórico da peça como “Estoque antigo”.</p>}
              {!oldStock && <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setPayNow(true)}
                  className={`px-3 py-2 rounded-ofc border text-sm font-semibold ${payNow ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface border-ofc-line text-ofc-text-2'}`}>
                  Paguei na hora
                </button>
                <button type="button" onClick={() => setPayNow(false)}
                  className={`px-3 py-2 rounded-ofc border text-sm font-semibold ${!payNow ? 'bg-ofc-navy text-white border-ofc-navy' : 'bg-ofc-surface border-ofc-line text-ofc-text-2'}`}>
                  Vou pagar depois
                </button>
              </div>}
              {!oldStock && (payNow ? (
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setFrom('banco')}
                    className={`px-3 py-2 rounded-ofc border text-xs font-semibold ${from === 'banco' ? 'bg-ofc-primary-soft border-ofc-primary/40 text-ofc-info' : 'bg-ofc-surface border-ofc-line text-ofc-text-2'}`}>
                    PIX / cartão / banco
                  </button>
                  <button type="button" onClick={() => setFrom('caixa')} disabled={!hasRegister}
                    className={`px-3 py-2 rounded-ofc border text-xs font-semibold disabled:opacity-40 ${from === 'caixa' ? 'bg-ofc-primary-soft border-ofc-primary/40 text-ofc-info' : 'bg-ofc-surface border-ofc-line text-ofc-text-2'}`}>
                    Dinheiro do caixa
                  </button>
                </div>
              ) : (
                <div>
                  <label className="label">Vencimento (conta na autopeças)</label>
                  <input type="date" className="input" value={due} onChange={e => setDue(e.target.value || todayISO())} />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-ofc-line flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Salvando…' : bought ? (oldStock ? 'Cadastrar e lançar estoque' : 'Cadastrar e lançar compra') : 'Cadastrar peça'}</button>
        </div>
      </form>
    </div>
  );
}
