import { useEffect, useMemo, useState } from 'react';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';
import { fetchAll } from '@/lib/fetchAll';
import { toast } from '@/components/ui/Toast';

type Log = {
  feature: string; input_tokens: number | null; output_tokens: number | null; ok: boolean;
  workshop_id: string | null; created_by: string | null;
  workshop: { business_name: string } | null;
  profile: { full_name: string | null } | null;
};
type Group = { key: string; label: string; uses: number; input: number; output: number; errors: number };
type By = 'oficina' | 'usuario' | 'ferramenta';
type Plate = { found: boolean; workshop_id: string | null; workshop: { business_name: string } | null };
type Count = { key: string; label: string; n: number };

/** Conta por chave e ordena do maior para o menor */
const countBy = <T,>(rows: T[], keyOf: (r: T) => [string, string]): Count[] => {
  const map = new Map<string, Count>();
  for (const r of rows) {
    const [key, label] = keyOf(r);
    const c = map.get(key) ?? { key, label, n: 0 };
    c.n += 1; map.set(key, c);
  }
  return [...map.values()].sort((a, b) => b.n - a.n);
};

/** Nome amigável de cada ferramenta que grava em ai_usage_log */
const FEATURE_LABEL: Record<string, string> = {
  ai_invoice:        'Leitura de nota de compra',
  agent_orcamento:   'Orçamentista',
  agent_socio:       'Sócio',
  agent_admin:       'Agente do admin',
  agent_recepcao:    'Recepção (WhatsApp)',
  agent_diagnostico: 'Diagnóstico',
  agent_playground:  'Teste de agente',
  agent_tts:         'Voz (áudio)',
  agent_tts_script:  'Voz (roteiro)',
  sales_assistant:   'Assistente de vendas',
};

const PERIODS: [number, string][] = [[7, '7 dias'], [30, '30 dias'], [90, '90 dias'], [3650, 'Tudo']];
const fmt = (n: number) => n.toLocaleString('pt-BR');

/** Superadmin: quanto de IA cada oficina, usuário e ferramenta consumiu (tokens), a partir de ai_usage_log */
export default function AdminConsumoIA() {
  const [days, setDays] = useState(30);
  const [by, setBy] = useState<By>('oficina');
  const [allLogs, setLogs] = useState<Log[] | null>(null);
  const [plates, setPlates] = useState<Plate[] | null>(null);

  useEffect(() => {
    setLogs(null);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    fetchAll<Log>((a, b) => supabase.from('ai_usage_log')
      .select('feature, input_tokens, output_tokens, ok, workshop_id, created_by, workshop:workshops(business_name), profile:profiles(full_name)')
      .gte('created_at', since).order('created_at', { ascending: false }).order('id').range(a, b) as never)
      .then(({ data, error }) => {
        if (error) toast.error('Erro ao carregar o consumo');
        setLogs(data);
      });
    // Consultas pagas na Simples API: cada placa nova que foi ao serviço pago vira uma linha do cache
    setPlates(null);
    fetchAll<Plate>((a, b) => supabase.from('tech_plate_cache')
      .select('found, workshop_id, workshop:workshops(business_name)')
      .gte('created_at', since).order('created_at', { ascending: false }).order('plate').range(a, b) as never)
      .then(({ data, error }) => {
        if (error) toast.error('Erro ao carregar as consultas de placa');
        setPlates(data);
      });
  }, [days]);

  // Placa (Simples API) não gasta token: sai das contas de IA e ganha seção própria
  const logs = useMemo(() => allLogs?.filter(l => l.feature !== 'placa_simples') ?? null, [allLogs]);
  const plateByWorkshop = useMemo(() => countBy(plates ?? [], p =>
    [p.workshop_id ?? '-', p.workshop?.business_name?.trim() ?? 'Sem oficina']), [plates]);
  const plateByUser = useMemo(() => countBy((allLogs ?? []).filter(l => l.feature === 'placa_simples'), l =>
    [l.created_by ?? '-', l.profile?.full_name?.trim() ?? 'Sem usuário']), [allLogs]);
  const plateNotFound = (plates ?? []).filter(p => !p.found).length;

  const total = useMemo(() => (logs ?? []).reduce((t, l) => ({
    uses: t.uses + 1, input: t.input + (l.input_tokens ?? 0), output: t.output + (l.output_tokens ?? 0),
  }), { uses: 0, input: 0, output: 0 }), [logs]);

  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const l of logs ?? []) {
      const [key, label] =
        by === 'oficina' ? [l.workshop_id ?? '-', l.workshop?.business_name?.trim() ?? 'Plataforma (sem oficina)']
        : by === 'usuario' ? [l.created_by ?? '-', l.profile?.full_name?.trim() ?? (l.feature === 'agent_recepcao' ? 'Cliente no WhatsApp' : 'Sem usuário')]
        : [l.feature, FEATURE_LABEL[l.feature] ?? l.feature];
      const g = map.get(key) ?? { key, label, uses: 0, input: 0, output: 0, errors: 0 };
      g.uses += 1; g.input += l.input_tokens ?? 0; g.output += l.output_tokens ?? 0; if (!l.ok) g.errors += 1;
      map.set(key, g);
    }
    return [...map.values()].sort((a, b) => (b.input + b.output) - (a.input + a.output));
  }, [logs, by]);

  const maxTok = Math.max(1, ...groups.map(g => g.input + g.output));

  return (
    <AdminLayout>
      <div className="max-w-4xl space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">📊 Consumo de IA e APIs</h1>
            <p className="text-sm text-steel-500 mt-1">Tokens dos agentes de IA e consultas pagas de placa.</p>
          </div>
          <div className="flex gap-1">
            {PERIODS.map(([d, l]) => (
              <button key={d} onClick={() => setDays(d)}
                className={`text-sm font-semibold px-3 py-1.5 rounded-full border transition ${
                  days === d ? 'bg-steel-900 text-white border-steel-900' : 'bg-white text-steel-600 border-steel-200'}`}>
                {l}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Kpi label="Usos" value={fmt(total.uses)} />
          <Kpi label="Tokens de entrada" value={fmt(total.input)} />
          <Kpi label="Tokens de saída" value={fmt(total.output)} />
        </div>

        <div className="card space-y-3">
          <div className="flex gap-1 border-b border-steel-200">
            {([['oficina', 'Por oficina'], ['usuario', 'Por usuário'], ['ferramenta', 'Por ferramenta']] as [By, string][]).map(([k, l]) => (
              <button key={k} onClick={() => setBy(k)}
                className={`px-4 py-2 text-sm font-semibold border-b-2 -mb-px transition ${
                  by === k ? 'border-brand-500 text-steel-900' : 'border-transparent text-steel-500 hover:text-steel-800'}`}>
                {l}
              </button>
            ))}
          </div>

          {logs === null ? <div className="text-sm text-steel-500 py-6 text-center">Carregando…</div>
          : groups.length === 0 ? <div className="text-sm text-steel-500 py-6 text-center">Nenhum uso no período.</div>
          : (
            <div className="divide-y divide-steel-100">
              {groups.map(g => (
                <div key={g.key} className="py-2.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-semibold text-sm truncate">{g.label}</span>
                    <span className="text-sm tabular-nums shrink-0">{fmt(g.input + g.output)} tokens</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-steel-100 mt-1.5 overflow-hidden">
                    <div className="h-full bg-brand-500 rounded-full" style={{ width: `${((g.input + g.output) / maxTok) * 100}%` }} />
                  </div>
                  <div className="text-xs text-steel-500 mt-1 tabular-nums">
                    {fmt(g.uses)} {g.uses === 1 ? 'uso' : 'usos'} · {fmt(g.input)} entrada · {fmt(g.output)} saída
                    {g.errors > 0 && <span className="text-alert-600"> · {g.errors} com erro</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card space-y-4">
          <div>
            <h2 className="font-bold">🔎 Consulta de placa (Simples API)</h2>
            <p className="text-xs text-steel-500 mt-0.5">
              Só as consultas pagas. Placa de cliente da oficina ou já consultada antes sai do cache, de graça, e não entra aqui.
            </p>
          </div>
          {plates === null ? <div className="text-sm text-steel-500 py-4 text-center">Carregando…</div> : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Kpi label="Consultas pagas" value={fmt(plates.length)} />
                <Kpi label="Placa não encontrada" value={fmt(plateNotFound)} />
              </div>
              <CountList title="Por oficina" rows={plateByWorkshop} empty="Nenhuma consulta paga no período." />
              <CountList title="Por usuário" rows={plateByUser}
                empty="Ainda sem registro por usuário: passa a contar a partir de agora." />
            </>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="card !p-4">
      <div className="text-xs text-steel-500">{label}</div>
      <div className="text-xl font-bold tabular-nums mt-0.5">{value}</div>
    </div>
  );
}

function CountList({ title, rows, empty }: { title: string; rows: Count[]; empty: string }) {
  const max = Math.max(1, ...rows.map(r => r.n));
  return (
    <div>
      <div className="text-xs font-semibold text-steel-500 uppercase tracking-wide mb-1">{title}</div>
      {rows.length === 0 ? <div className="text-sm text-steel-500 py-2">{empty}</div> : (
        <div className="divide-y divide-steel-100">
          {rows.map(r => (
            <div key={r.key} className="py-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-semibold text-sm truncate">{r.label}</span>
                <span className="text-sm tabular-nums shrink-0">{fmt(r.n)} {r.n === 1 ? 'consulta' : 'consultas'}</span>
              </div>
              <div className="h-1.5 rounded-full bg-steel-100 mt-1.5 overflow-hidden">
                <div className="h-full bg-brand-500 rounded-full" style={{ width: `${(r.n / max) * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
