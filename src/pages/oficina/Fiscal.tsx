import { Lock as LcLock } from 'lucide-react';
import { PageHeader } from '@/components/oficina-ui/PageHeader';
import { useCallback, useEffect, useMemo, useState } from 'react';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/Toast';
import { useOperator } from '@/lib/operators';
import { lookupCep } from '@/lib/cep';
import { fmtBRL } from '@/components/os/osHelpers';
import { fetchAll } from '@/lib/fetchAll';
import {
  callFiscal, downloadFiscalFile, notaFileBase, digits, fmtNcm, CRT_LABEL, NFE_STATUS,
  type FiscalConfig, type NfeEmission,
} from '@/lib/fiscal';

import { EmitModal } from '@/components/os/NfeCard';

type Tab = 'loja' | 'dia' | 'pecas' | 'notas' | 'exportar';
type Part = { id: string; name: string; code: string | null; ncm: string | null; cfop: string | null; csosn: string | null };

export default function Fiscal() {
  const { balcao, session } = useOperator();
  const allowed = !balcao || session?.role === 'gestor';
  const [tab, setTab] = useState<Tab>('loja');

  if (!allowed) {
    return (
      <WorkshopLayout>
        <div className="ofc-os max-w-xl mx-auto card text-center py-12">
          <LcLock className="w-8 h-8 mx-auto mb-2 text-ofc-text-3" aria-hidden />
          <h2 className="text-lg font-bold">Só o gestor mexe na parte fiscal</h2>
        </div>
      </WorkshopLayout>
    );
  }

  return (
    <WorkshopLayout>
      <div className="ofc-os max-w-6xl mx-auto space-y-4">
        <PageHeader title="Nota fiscal (NF-e)" subtitle="Emite a NF-e das peças da OS pela Focus NFe. Serviços entram numa próxima fase." />
        <div className="flex gap-1 border-b border-ofc-line">
          {([['loja', 'Dados da loja'], ['dia', 'Notas do dia'], ['pecas', 'Peças (NCM)'], ['notas', 'Notas emitidas'], ['exportar', 'Exportar XML']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)}
              className={`px-4 py-2 text-sm font-semibold -mb-px border-b-2 ${tab === k ? 'border-ofc-navy text-ofc-text' : 'border-transparent text-ofc-text-3 hover:text-ofc-text'}`}>{l}</button>
          ))}
        </div>
        {tab === 'loja' && <ShopTab />}
        {tab === 'dia' && <DayTab />}
        {tab === 'pecas' && <PartsTab />}
        {tab === 'notas' && <NotesTab />}
        {tab === 'exportar' && <ExportTab />}
      </div>
    </WorkshopLayout>
  );
}

/* ── Dados da loja + token ───────────────────────────────────────────────── */

type Form = {
  razao_social: string; nome_fantasia: string; cnpj: string; inscricao_estadual: string; inscricao_municipal: string;
  crt: string; cep: string; logradouro: string; numero: string; complemento: string; bairro: string;
  municipio: string; uf: string; codigo_municipio: string; telefone: string;
  ambiente: 'homologacao' | 'producao'; nfe_serie: string; nfce_serie: string; email_contador: string; natureza_operacao: string; cfop_padrao: string; csosn_padrao: string;
};
const EMPTY: Form = {
  razao_social: '', nome_fantasia: '', cnpj: '', inscricao_estadual: '', inscricao_municipal: '', crt: '1', cep: '', logradouro: '',
  numero: '', complemento: '', bairro: '', municipio: '', uf: '', codigo_municipio: '', telefone: '', ambiente: 'homologacao',
  nfe_serie: '1', nfce_serie: '1', email_contador: '', natureza_operacao: 'Venda de mercadorias', cfop_padrao: '5102', csosn_padrao: '102',
};

function ShopTab() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const [f, setF] = useState<Form>(EMPTY);
  const [cfg, setCfg] = useState<FiscalConfig | null | undefined>(undefined);
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(p => ({ ...p, [k]: e.target.value }));

  const load = useCallback(async () => {
    if (!wid) return;
    const { data } = await supabase.from('fiscal_config').select('*').eq('workshop_id', wid).maybeSingle();
    const c = data as FiscalConfig | null;
    setCfg(c);
    if (c) setF({
      razao_social: c.razao_social, nome_fantasia: c.nome_fantasia ?? '', cnpj: c.cnpj, inscricao_estadual: c.inscricao_estadual ?? '',
      inscricao_municipal: c.inscricao_municipal ?? '', crt: String(c.crt), cep: c.cep ?? '', logradouro: c.logradouro ?? '',
      numero: c.numero ?? '', complemento: c.complemento ?? '', bairro: c.bairro ?? '', municipio: c.municipio ?? '', uf: c.uf ?? '',
      codigo_municipio: c.codigo_municipio ?? '', telefone: c.telefone ?? '', ambiente: c.ambiente, nfe_serie: String(c.nfe_serie), nfce_serie: String(c.nfce_serie ?? 1), email_contador: c.email_contador ?? '',
      natureza_operacao: c.natureza_operacao, cfop_padrao: c.cfop_padrao, csosn_padrao: c.csosn_padrao,
    });
  }, [wid]);
  useEffect(() => { load(); }, [load]);

  async function fillCep() {
    try {
      const a = await lookupCep(f.cep);
      if (!a) return toast.error('CEP não encontrado');
      setF(p => ({ ...p, logradouro: a.street || p.logradouro, bairro: a.neighborhood || p.bairro, municipio: a.city, uf: a.state, codigo_municipio: a.ibge }));
    } catch { toast.error('Não consegui buscar o CEP agora'); }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!wid) return;
    if (!f.razao_social.trim()) return toast.error('Informe a razão social');
    if (digits(f.cnpj).length !== 14) return toast.error('CNPJ precisa ter 14 dígitos');
    if (!digits(f.codigo_municipio) || digits(f.codigo_municipio).length !== 7) return toast.error('Busque o CEP para preencher o código IBGE do município');
    if (f.ambiente === 'producao' && !confirm('Produção emite nota com valor fiscal de verdade. Confirma?')) return;
    const row = {
      workshop_id: wid, razao_social: f.razao_social.trim(), nome_fantasia: f.nome_fantasia.trim() || null, cnpj: digits(f.cnpj),
      inscricao_estadual: f.inscricao_estadual.trim() || null, inscricao_municipal: f.inscricao_municipal.trim() || null, crt: Number(f.crt),
      cep: digits(f.cep) || null, logradouro: f.logradouro.trim() || null, numero: f.numero.trim() || null, complemento: f.complemento.trim() || null,
      bairro: f.bairro.trim() || null, municipio: f.municipio.trim() || null, uf: f.uf.trim().toUpperCase() || null,
      codigo_municipio: digits(f.codigo_municipio), telefone: digits(f.telefone) || null, ambiente: f.ambiente,
      nfe_serie: Math.max(1, Number(f.nfe_serie) || 1), nfce_serie: Math.max(1, Number(f.nfce_serie) || 1), email_contador: f.email_contador.trim().toLowerCase() || null, natureza_operacao: f.natureza_operacao.trim() || 'Venda de mercadorias',
      cfop_padrao: digits(f.cfop_padrao) || '5102', csosn_padrao: digits(f.csosn_padrao) || '102',
    };
    setSaving(true);
    const { error } = await supabase.from('fiscal_config').upsert(row);
    if (!error && token.trim()) {
      try { await callFiscal({ action: 'save_token', workshop_id: wid, token: token.trim() }); setToken(''); }
      catch (err) { setSaving(false); return toast.error('Dados salvos, mas o token não: ' + (err as Error).message); }
    }
    setSaving(false);
    if (error) return toast.error('Não foi possível salvar: ' + error.message);
    toast.success('Dados fiscais salvos');
    load();
  }

  if (cfg === undefined) return <div className="h-40 bg-ofc-surface rounded-ofc-card animate-pulse" />;

  return (
    <form onSubmit={save} autoComplete="off" className="space-y-4">
      <div className="card space-y-3">
        <h2 className="font-bold">Quem emite a nota</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Razão social *"><input className="input" value={f.razao_social} onChange={set('razao_social')} /></Field>
          <Field label="Nome fantasia"><input className="input" value={f.nome_fantasia} onChange={set('nome_fantasia')} /></Field>
          <Field label="CNPJ *"><input className="input" inputMode="numeric" value={f.cnpj} onChange={set('cnpj')} /></Field>
          <Field label="Inscrição estadual"><input className="input" value={f.inscricao_estadual} onChange={set('inscricao_estadual')} /></Field>
          <Field label="Inscrição municipal"><input className="input" value={f.inscricao_municipal} onChange={set('inscricao_municipal')} /></Field>
          <Field label="Regime tributário">
            <select className="input" value={f.crt} onChange={set('crt')}>
              {[1, 2, 3].map(n => <option key={n} value={n}>{CRT_LABEL[n]}</option>)}
            </select>
          </Field>
        </div>
      </div>

      <div className="card space-y-3">
        <h2 className="font-bold">Endereço</h2>
        <div className="grid sm:grid-cols-3 gap-3">
          <Field label="CEP *">
            <input className="input" inputMode="numeric" value={f.cep} onChange={set('cep')} onBlur={fillCep} />
          </Field>
          <Field label="Rua"><input className="input sm:col-span-2" value={f.logradouro} onChange={set('logradouro')} /></Field>
          <Field label="Número"><input className="input" value={f.numero} onChange={set('numero')} /></Field>
          <Field label="Complemento"><input className="input" value={f.complemento} onChange={set('complemento')} /></Field>
          <Field label="Bairro"><input className="input" value={f.bairro} onChange={set('bairro')} /></Field>
          <Field label="Cidade"><input className="input" value={f.municipio} onChange={set('municipio')} /></Field>
          <Field label="UF"><input className="input" maxLength={2} value={f.uf} onChange={set('uf')} /></Field>
          <Field label="Código IBGE"><input className="input" value={f.codigo_municipio} onChange={set('codigo_municipio')} /></Field>
          <Field label="Telefone"><input className="input" inputMode="tel" name="fiscal-telefone" autoComplete="off" value={f.telefone} onChange={set('telefone')} /></Field>
        </div>
      </div>

      <div className="card space-y-3">
        <h2 className="font-bold">Focus NFe e padrões da nota</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Ambiente">
            <select className="input" value={f.ambiente} onChange={set('ambiente')}>
              <option value="homologacao">Homologação (teste, sem valor fiscal)</option>
              <option value="producao">Produção (valor fiscal de verdade)</option>
            </select>
          </Field>
          <Field label={cfg?.token_set ? 'Token da Focus (guardado — preencha só para trocar)' : 'Token da Focus *'}>
            <input className="input" type="password" name="focus-token-nao-e-senha" autoComplete="new-password" data-lpignore="true" data-1p-ignore placeholder={cfg?.token_set ? '••••••••••' : 'Cole o token do ambiente escolhido'}
              value={token} onChange={e => setToken(e.target.value)} />
          </Field>
          <Field label="Série da NF-e (com CPF)"><input className="input" inputMode="numeric" value={f.nfe_serie} onChange={set('nfe_serie')} /></Field>
          <Field label="Série da NFC-e (cupom sem CPF)"><input className="input" inputMode="numeric" value={f.nfce_serie} onChange={set('nfce_serie')} /></Field>
          <Field label="Natureza da operação"><input className="input" value={f.natureza_operacao} onChange={set('natureza_operacao')} /></Field>
          <Field label="CFOP padrão das peças"><input className="input" inputMode="numeric" value={f.cfop_padrao} onChange={set('cfop_padrao')} /></Field>
          <Field label="CSOSN padrão (Simples)"><input className="input" inputMode="numeric" value={f.csosn_padrao} onChange={set('csosn_padrao')} /></Field>
        </div>
        <p className="text-xs text-ofc-text-3">
          O token fica guardado só no servidor e nunca volta para esta tela. Cada ambiente tem o seu token na Focus.
          CFOP, CSOSN e o PIS/COFINS que o sistema envia devem ser confirmados com o contador antes de ir para produção.
          {cfg ? ` Última numeração usada: NF-e ${cfg.nfe_ultimo_numero} · NFC-e ${cfg.nfce_ultimo_numero ?? 0}.` : ''}
        </p>
      </div>

      <div className="flex justify-end">
        <button className="btn-primary" disabled={saving}>{saving ? 'Salvando…' : 'Salvar dados fiscais'}</button>
      </div>
    </form>
  );
}

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div><label className="label">{label}</label>{children}</div>
);

/* ── Peças: NCM, CFOP e CSOSN ────────────────────────────────────────────── */

function PartsTab() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const [parts, setParts] = useState<Part[] | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'sem' | 'com' | 'todas'>('sem');

  useEffect(() => {
    if (!wid) return;
    fetchAll((a, b) => supabase.from('workshop_parts').select('id, name, code, ncm, cfop, csosn').eq('workshop_id', wid).eq('active', true).order('id').range(a, b))
      .then(r => setParts(([...(r.data ?? [])] as Part[]).sort((x, y) => x.name.localeCompare(y.name))));
  }, [wid]);

  const missing = useMemo(() => (parts ?? []).filter(p => !p.ncm).length, [parts]);
  // A busca acha por nome (todas as palavras, em qualquer ordem), código da peça ou NCM (com ou sem pontos)
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (parts ?? []).filter(p => {
      if (filter === 'sem' && p.ncm) return false;
      if (filter === 'com' && !p.ncm) return false;
      if (!words.length) return true;
      const hay = `${p.name} ${p.code ?? ''} ${p.ncm ?? ''} ${fmtNcm(p.ncm)}`.toLowerCase();
      return words.every(w => hay.includes(w));
    }).slice(0, 100);
  }, [parts, q, filter]);

  async function saveField(p: Part, field: 'ncm' | 'cfop' | 'csosn', raw: string) {
    const size = field === 'ncm' ? 8 : field === 'cfop' ? 4 : 3;
    const v = digits(raw);
    if (v && v.length !== size) return toast.error(`${field.toUpperCase()} precisa ter ${size} dígitos`);
    if ((p[field] ?? '') === v) return;
    const { error } = await supabase.from('workshop_parts').update({ [field]: v || null }).eq('id', p.id);
    if (error) return toast.error('Não salvou: ' + error.message);
    setParts(list => (list ?? []).map(x => (x.id === p.id ? { ...x, [field]: v || null } : x)));
  }

  if (!parts) return <div className="h-40 bg-ofc-surface rounded-ofc-card animate-pulse" />;

  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-center gap-3">
        <input className="input !w-auto flex-1 min-w-[12rem]" placeholder="Buscar por nome, código ou NCM" value={q} onChange={e => setQ(e.target.value)} />
        <select className="input !w-auto" value={filter} onChange={e => setFilter(e.target.value as 'sem' | 'com' | 'todas')}>
          <option value="sem">Só sem NCM</option>
          <option value="com">Só com NCM</option>
          <option value="todas">Todas as peças</option>
        </select>
        <span className="text-sm text-ofc-text-3">{missing} de {parts.length} peças sem NCM</span>
      </div>
      <p className="text-xs text-ofc-text-3">O NCM é obrigatório para emitir. CFOP e CSOSN em branco usam o padrão da loja. Salva ao sair do campo.</p>
      <div className="card !p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-ofc-text-3 border-b border-ofc-line">
            <th className="p-3">Peça</th><th className="p-3 w-32">NCM (8)</th><th className="p-3 w-24">CFOP</th><th className="p-3 w-24">CSOSN</th>
          </tr></thead>
          <tbody>
            {shown.map(p => (
              <tr key={p.id} className="border-b border-steel-50">
                <td className="p-3"><div className="font-medium">{p.name}</div>{p.code && <div className="text-xs text-ofc-text-3">{p.code}</div>}</td>
                <td className="p-2"><Cell value={fmtNcm(p.ncm)} onSave={v => saveField(p, 'ncm', v)} /></td>
                <td className="p-2"><Cell value={p.cfop ?? ''} onSave={v => saveField(p, 'cfop', v)} /></td>
                <td className="p-2"><Cell value={p.csosn ?? ''} onSave={v => saveField(p, 'csosn', v)} /></td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-ofc-text-3">Nenhuma peça nesta lista.</td></tr>}
          </tbody>
        </table>
      </div>
      {shown.length === 100 && <p className="text-xs text-ofc-text-3">Mostrando as 100 primeiras. Use a busca para achar as outras.</p>}
    </div>
  );
}

function Cell({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <input className="input !py-1.5" inputMode="numeric" value={v} onChange={e => setV(e.target.value)} onBlur={() => onSave(v)} />;
}

/* ── Notas do dia (fechamento) ───────────────────────────────────────────── */

type DayOs = { id: string; number: number; customer_id: string | null; customer: string; pecas: number; semNcm: number; nota: NfeEmission | null };

function DayTab() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const [day, setDay] = useState(today);
  const [rows, setRows] = useState<DayOs[] | null>(null);
  const [ambiente, setAmbiente] = useState<'homologacao' | 'producao'>('homologacao');
  const [emit, setEmit] = useState<{ os: DayOs; modelo: 'nfe' | 'nfce' } | null>(null);

  const load = useCallback(async () => {
    if (!wid) return;
    setRows(null);
    const from = new Date(`${day}T00:00:00`).toISOString();
    const to = new Date(new Date(`${day}T00:00:00`).getTime() + 86400000).toISOString();
    const [{ data: cfg }, { data: a }, { data: b }] = await Promise.all([
      supabase.from('fiscal_config').select('ambiente').eq('workshop_id', wid).maybeSingle(),
      supabase.from('service_orders').select('id, number, customer_id').eq('workshop_id', wid).gte('completed_at', from).lt('completed_at', to),
      supabase.from('service_orders').select('id, number, customer_id').eq('workshop_id', wid).gte('paid_at', from).lt('paid_at', to),
    ]);
    if (cfg?.ambiente) setAmbiente(cfg.ambiente as 'homologacao' | 'producao');
    const map = new Map<string, { id: string; number: number; customer_id: string | null }>();
    for (const o of [...(a ?? []), ...(b ?? [])] as any[]) map.set(o.id, o);
    const orders = [...map.values()].sort((x, y) => x.number - y.number);
    const ids = orders.map(o => o.id);
    if (!ids.length) return setRows([]);
    const custIds = [...new Set(orders.map(o => o.customer_id).filter(Boolean))] as string[];
    const [{ data: its }, { data: custs }, { data: notes }] = await Promise.all([
      supabase.from('service_order_items').select('service_order_id, part_id').eq('kind', 'part').in('service_order_id', ids),
      custIds.length ? supabase.from('customers').select('id, full_name').in('id', custIds) : Promise.resolve({ data: [] as any[] }),
      supabase.from('nfe_emissions').select('*').in('service_order_id', ids).in('status', ['processando_autorizacao', 'autorizado']),
    ]);
    const partIds = [...new Set((its ?? []).map((i: any) => i.part_id).filter(Boolean))] as string[];
    const { data: cat } = partIds.length ? await supabase.from('workshop_parts').select('id, ncm').in('id', partIds) : { data: [] as any[] };
    const hasNcm = new Set((cat ?? []).filter((p: any) => p.ncm).map((p: any) => p.id));
    const names = new Map((custs ?? []).map((c: any) => [c.id, c.full_name]));
    setRows(orders.map(o => {
      const mine = (its ?? []).filter((i: any) => i.service_order_id === o.id);
      return {
        id: o.id, number: o.number, customer_id: o.customer_id, customer: names.get(o.customer_id ?? '') ?? 'Sem cliente',
        pecas: mine.length, semNcm: mine.filter((i: any) => !i.part_id || !hasNcm.has(i.part_id)).length,
        nota: ((notes ?? []) as NfeEmission[]).find(n => n.service_order_id === o.id) ?? null,
      };
    }));
  }, [wid, day]);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-center gap-3">
        <div>
          <label className="label">Dia do fechamento</label>
          <input type="date" className="input" value={day} max={today} onChange={e => e.target.value && setDay(e.target.value)} />
        </div>
        <p className="text-sm text-ofc-text-3 flex-1 min-w-[220px]">OS concluídas ou pagas neste dia. Escolha quais viram nota: você confere e ajusta o valor de cada peça antes de emitir.</p>
      </div>
      {!rows ? <div className="h-32 bg-ofc-surface rounded-ofc-card animate-pulse" /> : !rows.length ? (
        <div className="card text-center py-10 text-ofc-text-3">Nenhuma OS concluída ou paga neste dia.</div>
      ) : rows.map(o => (
        <div key={o.id} className="card flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="font-semibold">OS nº {o.number} · {o.customer}</div>
            <div className="text-sm text-ofc-text-3">
              {o.pecas ? `${o.pecas} peça${o.pecas > 1 ? 's' : ''}` : 'Sem peças'}
              {o.semNcm > 0 && <span className="text-ofc-warning"> · {o.semNcm} sem NCM (informe ao emitir)</span>}
            </div>
          </div>
          {o.nota ? (
            <span className={`text-xs font-bold rounded-full px-2.5 py-1 ${NFE_STATUS[o.nota.status].cls}`}>{o.nota.modelo === 'nfce' ? 'Cupom' : 'NF-e'} {o.nota.numero} · {NFE_STATUS[o.nota.status].label}</span>
          ) : (
            <div className="flex gap-2">
              <button className="btn-primary !py-1.5 text-sm" disabled={!o.pecas} onClick={() => setEmit({ os: o, modelo: 'nfce' })}
                title={!o.pecas ? 'A OS não tem peças' : 'Cupom sem CPF'}>Cupom sem CPF</button>
              <button className="btn-ghost border border-ofc-line !py-1.5 text-sm" disabled={!o.pecas || !o.customer_id} onClick={() => setEmit({ os: o, modelo: 'nfe' })}
                title={!o.customer_id ? 'A OS não tem cliente' : 'NF-e com CPF (DANFE)'}>NF-e com CPF</button>
            </div>
          )}
        </div>
      ))}
      {emit && (
        <EmitModal osId={emit.os.id} customerId={emit.os.customer_id} ambiente={ambiente} modelo={emit.modelo} onClose={() => setEmit(null)} onDone={() => { setEmit(null); load(); }} />
      )}
    </div>
  );
}

/* ── Exportar XML (ZIP do período, para o contador) ──────────────────────── */

function ExportTab() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const [de, setDe] = useState(hoje.slice(0, 8) + '01');
  const [ate, setAte] = useState(hoje);
  const [nfe, setNfe] = useState(true);
  const [nfce, setNfce] = useState(true);
  const [busy, setBusy] = useState(false);
  const [resumo, setResumo] = useState<{ nfe: number; nfce: number; canceladas: number; valor: number } | null>(null);

  // Prévia: quantas notas de produção entram no período escolhido
  useEffect(() => {
    if (!wid || !de || !ate) return;
    const inicio = new Date(`${de}T00:00:00-03:00`).toISOString();
    const fim = new Date(new Date(`${ate}T00:00:00-03:00`).getTime() + 86400000).toISOString();
    supabase.from('nfe_emissions').select('modelo, status, valor_total').eq('workshop_id', wid).eq('ambiente', 'producao')
      .in('status', ['autorizado', 'cancelado']).gte('created_at', inicio).lt('created_at', fim)
      .then(({ data }) => {
        const rows = (data ?? []) as { modelo: string; status: string; valor_total: number }[];
        setResumo({
          nfe: rows.filter(r => r.modelo !== 'nfce').length,
          nfce: rows.filter(r => r.modelo === 'nfce').length,
          canceladas: rows.filter(r => r.status === 'cancelado').length,
          valor: rows.filter(r => r.status === 'autorizado').reduce((s, r) => s + Number(r.valor_total), 0),
        });
      });
  }, [wid, de, ate]);

  const total = resumo ? (nfe ? resumo.nfe : 0) + (nfce ? resumo.nfce : 0) : 0;

  async function exportar() {
    if (!wid) return;
    if (!nfe && !nfce) return toast.error('Marque ao menos um tipo de nota');
    if (ate < de) return toast.error('A data final é antes da inicial');
    setBusy(true);
    try {
      const modelos = [nfe && 'nfe', nfce && 'nfce'].filter(Boolean);
      await downloadFiscalFile({ action: 'export_xml', workshop_id: wid, de, ate, modelos }, `XMLs-${(currentWorkshop as any)?.name ?? 'loja'}-${de}_a_${ate}.zip`.replace(/[^\w.\-]+/g, '-'));
      toast.success('ZIP gerado Anexe no e-mail para o contador.');
    } catch (e) { toast.error((e as Error).message, 8000); }
    setBusy(false);
  }

  const fmtData = (s: string) => s.split('-').reverse().join('/');

  return (
    <div className="space-y-3">
      <div className="card space-y-4">
        <div>
          <h3 className="font-bold">Exportação de XML</h3>
          <p className="text-sm text-ofc-text-3">Escolha o tipo de nota e o período. O sistema gera um arquivo ZIP com os XMLs e uma planilha resumo, pronto para enviar ao contador.</p>
        </div>
        <div className="grid sm:grid-cols-2 gap-2">
          <label className={`flex items-center gap-3 rounded-ofc border p-3 cursor-pointer ${nfce ? 'border-ofc-primary/40 bg-ofc-primary-soft' : 'border-ofc-line'}`}>
            <input type="checkbox" checked={nfce} onChange={e => setNfce(e.target.checked)} />
            <div><div className="text-sm font-semibold">NFC-e</div><div className="text-xs text-ofc-text-3">Cupom sem CPF (consumidor)</div></div>
          </label>
          <label className={`flex items-center gap-3 rounded-ofc border p-3 cursor-pointer ${nfe ? 'border-ofc-primary/40 bg-ofc-primary-soft' : 'border-ofc-line'}`}>
            <input type="checkbox" checked={nfe} onChange={e => setNfe(e.target.checked)} />
            <div><div className="text-sm font-semibold">NF-e</div><div className="text-xs text-ofc-text-3">Nota com CPF/CNPJ (DANFE)</div></div>
          </label>
          <label className="flex items-center gap-3 rounded-ofc border border-dashed border-ofc-line p-3 opacity-60">
            <input type="checkbox" disabled />
            <div><div className="text-sm font-semibold">NFS-e</div><div className="text-xs text-ofc-text-3">Nota de serviço · em breve</div></div>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3 max-w-md">
          <div><label className="label">De</label><input type="date" className="input" value={de} max={hoje} onChange={e => e.target.value && setDe(e.target.value)} /></div>
          <div><label className="label">Até</label><input type="date" className="input" value={ate} max={hoje} onChange={e => e.target.value && setAte(e.target.value)} /></div>
        </div>
        {resumo && (
          <div className="rounded-ofc bg-ofc-muted/60 px-4 py-3 text-sm text-ofc-text-2">
            <b>{fmtData(de)} a {fmtData(ate)}</b>: {total} nota{total === 1 ? '' : 's'} de produção
            {nfce && ` · ${resumo.nfce} NFC-e`}{nfe && ` · ${resumo.nfe} NF-e`}
            {resumo.canceladas > 0 && ` · ${resumo.canceladas} cancelada${resumo.canceladas > 1 ? 's' : ''} (vão no resumo)`}
            {` · ${fmtBRL(resumo.valor)} autorizados`}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary" disabled={busy || !total} onClick={exportar}>{busy ? 'Gerando ZIP…' : 'Processar exportação'}</button>
          <span className="text-xs text-ofc-text-3">Notas de teste (homologação) não entram. Pode levar alguns segundos.</span>
        </div>
      </div>
      <div className="card text-sm text-ofc-text-2 space-y-1">
        <div className="font-semibold text-ofc-text">O que vai no ZIP</div>
        <div>• Pasta <b>NFC-e</b> e pasta <b>NF-e</b>, com um arquivo XML por nota (e o XML do cancelamento, quando houver).</div>
        <div>• <b>resumo.csv</b>: abre no Excel, com número, série, data, situação, valor, chave de acesso e link do cupom.</div>
      </div>
    </div>
  );
}

/* ── Notas emitidas ──────────────────────────────────────────────────────── */

function NotesTab() {
  const { currentWorkshop } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const [rows, setRows] = useState<NfeEmission[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');

  const load = useCallback(async () => {
    if (!wid) return;
    const { data } = await supabase.from('nfe_emissions').select('*').eq('workshop_id', wid).order('created_at', { ascending: false }).limit(100);
    setRows((data as NfeEmission[]) ?? []);
  }, [wid]);
  useEffect(() => { load(); }, [load]);

  async function refresh(id: string) {
    setBusy(id);
    try { await callFiscal({ action: 'check_status', emission_id: id }); await load(); }
    catch (e) { toast.error((e as Error).message); }
    setBusy(null);
  }
  // Baixa o arquivo .xml (em vez de abrir o código no navegador)
  async function baixarXml(n: NfeEmission) {
    setBusy(`xml-${n.id}`);
    try { await downloadFiscalFile({ action: 'download_xml', emission_id: n.id }, `${notaFileBase(n)}.xml`); }
    catch (e) { toast.error((e as Error).message); }
    setBusy(null);
  }
  async function cancel() {
    if (!cancelId) return;
    if (motivo.trim().length < 15) return toast.error('O motivo precisa ter pelo menos 15 caracteres');
    setBusy(cancelId);
    try { await callFiscal({ action: 'cancel', emission_id: cancelId, motivo: motivo.trim() }); toast.success('Nota cancelada'); setCancelId(null); setMotivo(''); await load(); }
    catch (e) { toast.error((e as Error).message); }
    setBusy(null);
  }

  if (!rows) return <div className="h-40 bg-ofc-surface rounded-ofc-card animate-pulse" />;
  if (!rows.length) return <div className="card text-center py-12 text-ofc-text-3">Nenhuma nota emitida ainda. Emita pela tela da OS.</div>;

  return (
    <div className="space-y-2">
      {rows.map(n => {
        const st = NFE_STATUS[n.status];
        return (
          <div key={n.id} className="card flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{n.modelo === 'nfce' ? 'NFC-e (cupom)' : 'NF-e'} {n.numero} · série {n.serie}
                {n.ambiente === 'homologacao' && <span className="ml-2 text-[11px] font-bold text-ofc-warning bg-ofc-warning-soft rounded px-1.5 py-0.5">TESTE</span>}
              </div>
              <div className="text-sm text-ofc-text-3 truncate">{n.destinatario_nome} · {fmtBRL(n.valor_total)} · {new Date(n.created_at).toLocaleString('pt-BR')}</div>
              {n.mensagem && n.status !== 'autorizado' && <div className="text-xs text-ofc-danger mt-1">{n.mensagem}</div>}
            </div>
            <span className={`text-xs font-bold rounded-full px-2.5 py-1 ${st.cls}`}>{st.label}</span>
            <div className="flex gap-2 text-sm">
              {n.danfe_url && <a className="btn-ghost border border-ofc-line !py-1.5" href={n.danfe_url} target="_blank" rel="noopener noreferrer">{n.modelo === 'nfce' ? 'Cupom' : 'DANFE'}</a>}
              {n.xml_url && (
                <button className="btn-ghost border border-ofc-line !py-1.5" disabled={busy === `xml-${n.id}`} onClick={() => baixarXml(n)}>
                  {busy === `xml-${n.id}` ? 'Baixando…' : 'Baixar XML'}
                </button>
              )}
              {n.status === 'processando_autorizacao' && <button className="btn-ghost border border-ofc-line !py-1.5" disabled={busy === n.id} onClick={() => refresh(n.id)}>Atualizar</button>}
              {n.status === 'autorizado' && <button className="btn-ghost border border-ofc-danger/30 text-ofc-danger !py-1.5" onClick={() => setCancelId(n.id)}>Cancelar</button>}
            </div>
          </div>
        );
      })}

      {cancelId && (
        <div className="fixed inset-0 bg-ofc-navy/60 z-50 grid place-items-center p-4" onClick={() => setCancelId(null)}>
          <div className="bg-ofc-surface rounded-ofc-card p-5 w-full max-w-md space-y-3" onClick={e => e.stopPropagation()}>
            <h3 className="font-bold">Cancelar NF-e</h3>
            <p className="text-sm text-ofc-text-2">A Sefaz só aceita o cancelamento até 24 horas depois da emissão.</p>
            <textarea className="input" rows={3} placeholder="Motivo (mínimo 15 caracteres)" value={motivo} onChange={e => setMotivo(e.target.value)} />
            <div className="flex justify-end gap-2">
              <button className="btn-ghost" onClick={() => setCancelId(null)}>Voltar</button>
              <button className="btn-primary" disabled={busy === cancelId} onClick={cancel}>Cancelar nota</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
