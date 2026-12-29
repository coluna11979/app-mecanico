import { Upload as LcUpload } from 'lucide-react';
import { PageHeader } from '@/components/oficina-ui';
import { ChangeEvent, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';
import { mapHeaders, normalizeIntent, parseCsv } from '@/lib/csvParser';
import { LeadsTabs } from '@/components/admin/LeadsTabs';

type DefaultIntent = 'mechanic' | 'workshop';

interface PreviewRow {
  idx:    number;
  name:   string;
  email:  string;
  phone:  string;
  intent: DefaultIntent;
  cidade: string | null;
  estado: string | null;
  notas:  string | null;
  valido: boolean;
  erro:   string | null;
  duplicado: boolean;
}

const SAMPLE = `nome,telefone,email,cidade,uf,tipo
Oficina do João,11987654321,joao@oficina.com,São Paulo,SP,oficina
Carlos Mecânico,11999887766,carlos@gmail.com,Guarulhos,SP,mecanico
Auto Center Alpha,11955443322,contato@alpha.com,Osasco,SP,oficina`;

export default function AdminLeadsImportCsv() {
  const nav = useNavigate();
  const [raw, setRaw] = useState('');
  const [defaultIntent, setDefaultIntent] = useState<DefaultIntent>('workshop');
  const [importing, setImporting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [importedCount, setImportedCount] = useState<number | null>(null);
  const [existingPhones, setExistingPhones] = useState<Set<string>>(new Set());
  const [checkingDupes, setCheckingDupes] = useState(false);

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setRaw(String(reader.result ?? ''));
    reader.readAsText(file, 'utf-8');
    setImportedCount(null); setErr(null);
  }

  const parsed = useMemo(() => raw.trim() ? parseCsv(raw) : null, [raw]);
  const mapping = useMemo(() => parsed ? mapHeaders(parsed.headers) : null, [parsed]);

  const preview: PreviewRow[] = useMemo(() => {
    if (!parsed || !mapping) return [];
    return parsed.rows.map((r, idx): PreviewRow => {
      const nome    = (mapping.name   !== null ? r[mapping.name]   : '').trim();
      const email   = (mapping.email  !== null ? r[mapping.email]  : '').trim();
      const phone   = (mapping.phone  !== null ? r[mapping.phone]  : '').trim();
      const cidade  =  mapping.cidade !== null ? r[mapping.cidade].trim() : '';
      const estado  = (mapping.estado !== null ? r[mapping.estado] : '').trim().toUpperCase().slice(0, 2);
      const intent  = normalizeIntent(mapping.intent !== null ? r[mapping.intent] : undefined, defaultIntent);
      const notas   =  mapping.notas  !== null ? r[mapping.notas].trim() : '';

      let valido = true; let erro: string | null = null;
      if (!nome) { valido = false; erro = 'Falta nome'; }
      else if (!email && !phone) { valido = false; erro = 'Falta e-mail ou telefone'; }

      const digits = phone.replace(/\D/g, '');
      const duplicado = !!digits && existingPhones.has(digits);

      return { idx, name: nome, email, phone, intent, cidade: cidade || null, estado: estado || null, notas: notas || null, valido, erro, duplicado };
    });
  }, [parsed, mapping, defaultIntent, existingPhones]);

  async function verificarDuplicados() {
    const phones = preview.map(p => p.phone.replace(/\D/g, '')).filter(Boolean);
    if (!phones.length) return;
    setCheckingDupes(true);
    const { data } = await supabase.from('leads').select('phone').in('phone', phones);
    const set = new Set((data ?? []).map((r: { phone: string }) => (r.phone ?? '').replace(/\D/g, '')));
    setExistingPhones(set);
    setCheckingDupes(false);
  }

  const importaveis = preview.filter(p => p.valido && !p.duplicado);
  const invalidos   = preview.filter(p => !p.valido);
  const duplicados  = preview.filter(p => p.duplicado && p.valido);

  async function importar() {
    if (!importaveis.length) return;
    setImporting(true); setErr(null);

    const payload = importaveis.map(p => ({
      name: p.name,
      email: p.email || `csv-${Date.now()}-${p.idx}@mecanicoapp.lead`,
      phone: p.phone || '—',
      intent: p.intent,
      consent: true,
      origem: 'importado_csv' as const,
      status: 'lead_novo' as const,
      cidade: p.cidade,
      estado: p.estado,
      notas: p.notas,
      tags: ['csv_import'],
    }));

    const { data, error } = await supabase.from('leads').insert(payload).select('id');
    if (error) {
      setErr(error.message);
      setImporting(false);
      return;
    }
    setImportedCount(data?.length ?? payload.length);
    setImporting(false);
    setRaw(''); // limpa pra evitar reimportar sem querer
    setExistingPhones(new Set());
  }

  return (
    <AdminLayout>
      <div className="mb-4">
        <PageHeader title="Leads"
          subtitle="Pipeline, importação e métricas de captação." />
      </div>

      <LeadsTabs />
      <div className="mb-4">
        <h2 className="admin-h2">Importar leads por CSV</h2>
        <p className="text-xs text-ofc-text-3 mt-0.5">Cole uma lista ou envie um arquivo. Nós fazemos o mapeamento das colunas automaticamente.</p>
      </div>

      {importedCount !== null && (
        <div className="bg-ofc-success/10 border border-ofc-success/30 rounded-ofc px-4 py-3 text-sm text-ofc-success mb-4 flex items-center justify-between">
          <span><b>{importedCount}</b> lead{importedCount === 1 ? '' : 's'} importado{importedCount === 1 ? '' : 's'} com sucesso.</span>
          <button onClick={() => nav('/admin/leads')} className="font-bold text-ofc-success hover:text-ofc-success underline">
            Ver no pipeline →
          </button>
        </div>
      )}

      <div className="bg-ofc-surface border border-ofc-line rounded-ofc-card p-5 mb-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div>
            <h3 className="font-bold text-ofc-text mb-2">1. Envie seu CSV</h3>
            <div className="flex items-center gap-3 mb-2">
              <label className="cursor-pointer bg-ofc-primary hover:bg-ofc-primary text-ofc-on-primary font-bold text-sm px-4 py-2 rounded-ofc inline-block">
                Escolher arquivo
                <input type="file" accept=".csv,text/csv,text/plain" onChange={onFile} className="hidden" />
              </label>
              <span className="text-xs text-ofc-text-3">ou cole o conteúdo direto abaixo</span>
            </div>
            <textarea
              value={raw}
              onChange={e => { setRaw(e.target.value); setImportedCount(null); setErr(null); }}
              rows={8}
              placeholder={SAMPLE}
              className="w-full px-3 py-2 border border-ofc-line rounded-lg text-xs font-mono resize-none focus:outline-none focus:border-ofc-primary/40"
            />
          </div>
          <div>
            <h3 className="font-bold text-ofc-text mb-2">2. Configuração</h3>
            <label className="flex flex-col gap-1 mb-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ofc-text-3">Tipo padrão (se o CSV não tiver coluna "tipo")</span>
              <select value={defaultIntent} onChange={e => setDefaultIntent(e.target.value as DefaultIntent)}
                className="px-3 py-2 border border-ofc-line rounded-lg text-sm bg-ofc-surface">
                <option value="workshop">Oficina</option>
                <option value="mechanic">Mecânico</option>
              </select>
            </label>
            <div className="bg-ofc-muted/60 border border-ofc-line rounded-ofc p-3 text-xs text-ofc-text-2">
              <div className="font-bold text-ofc-text mb-1.5">Colunas reconhecidas:</div>
              <div className="space-y-0.5">
                <div><code className="bg-ofc-surface px-1 rounded">nome</code> / name / razaosocial / empresa <span className="text-ofc-danger">*</span></div>
                <div><code className="bg-ofc-surface px-1 rounded">telefone</code> / phone / celular / whatsapp / fone</div>
                <div><code className="bg-ofc-surface px-1 rounded">email</code> / mail</div>
                <div><code className="bg-ofc-surface px-1 rounded">cidade</code> / city / municipio</div>
                <div><code className="bg-ofc-surface px-1 rounded">uf</code> / estado / state</div>
                <div><code className="bg-ofc-surface px-1 rounded">tipo</code> → "mecanico" ou "oficina"</div>
                <div><code className="bg-ofc-surface px-1 rounded">notas</code> / obs / observacao</div>
              </div>
              <div className="mt-2 text-[11px] text-ofc-text-3"><span className="text-ofc-danger font-bold">*</span> nome é obrigatório · precisa de telefone <b>ou</b> e-mail</div>
            </div>
          </div>
        </div>
      </div>

      {parsed && parsed.errors.length > 0 && (
        <div className="bg-ofc-warning/10 border border-ofc-warning/30 rounded-ofc px-4 py-3 text-xs text-ofc-warning mb-4">
          <b>Avisos ao ler o arquivo:</b>
          <ul className="list-disc pl-5 mt-1 space-y-0.5">
            {parsed.errors.slice(0, 5).map((e, i) => <li key={i}>{e}</li>)}
            {parsed.errors.length > 5 && <li>…e mais {parsed.errors.length - 5}</li>}
          </ul>
        </div>
      )}

      {err && (
        <div className="bg-ofc-danger-soft border border-ofc-danger/30 rounded-ofc px-4 py-3 text-sm text-ofc-danger mb-4">{err}</div>
      )}

      {parsed && mapping && (
        <>
          <div className="bg-ofc-surface border border-ofc-line rounded-ofc-card overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-ofc-line bg-ofc-muted/60 flex-wrap gap-2">
              <div className="text-sm">
                <b>{preview.length}</b> linhas · <b className="text-ofc-success">{importaveis.length}</b> prontas ·
                {duplicados.length > 0 && <> <b className="text-ofc-warning">{duplicados.length}</b> duplicadas · </>}
                {invalidos.length > 0 && <> <b className="text-ofc-danger">{invalidos.length}</b> inválidas</>}
              </div>
              <div className="flex gap-2">
                <button onClick={verificarDuplicados} disabled={checkingDupes || !preview.length}
                  className="text-xs font-semibold text-ofc-text-2 border border-ofc-line-strong hover:bg-ofc-muted px-3 py-1.5 rounded-lg disabled:opacity-50">
                  {checkingDupes ? 'Verificando…' : 'Verificar duplicados'}
                </button>
                <button onClick={importar} disabled={!importaveis.length || importing}
                  className="bg-ofc-primary hover:bg-ofc-primary disabled:opacity-50 text-ofc-on-primary font-bold text-sm rounded-lg px-4 py-1.5">
                  {importing ? 'Importando…' : `Importar ${importaveis.length} lead${importaveis.length === 1 ? '' : 's'}`}
                </button>
              </div>
            </div>

            {mapping.name === null && (
              <div className="bg-ofc-danger-soft border-b border-ofc-danger/30 px-4 py-2 text-xs text-ofc-danger">
                Nenhuma coluna de "nome" reconhecida. Ajuste o cabeçalho do CSV para incluir uma coluna chamada "nome" ou "name".
              </div>
            )}

            <div className="overflow-x-auto max-h-[500px]">
              <table className="w-full text-sm">
                <thead className="bg-ofc-muted/60 text-ofc-text-2 text-xs uppercase tracking-wider sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 w-10">#</th>
                    <th className="text-left px-3 py-2">Nome</th>
                    <th className="text-left px-3 py-2">Tipo</th>
                    <th className="text-left px-3 py-2">Telefone</th>
                    <th className="text-left px-3 py-2">E-mail</th>
                    <th className="text-left px-3 py-2">Cidade/UF</th>
                    <th className="text-left px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ofc-line">
                  {preview.map(p => {
                    const bg = !p.valido ? 'bg-ofc-danger-soft' : p.duplicado ? 'bg-ofc-warning/5' : '';
                    return (
                      <tr key={p.idx} className={bg}>
                        <td className="px-3 py-2 text-ofc-text-3 text-xs">{p.idx + 2}</td>
                        <td className="px-3 py-2 font-semibold text-ofc-text truncate max-w-[180px]">{p.name || <span className="text-ofc-text-3 italic">—</span>}</td>
                        <td className="px-3 py-2 text-xs">{p.intent === 'mechanic' ? 'Mec.' : 'Oficina'}</td>
                        <td className="px-3 py-2 text-xs text-ofc-text-2">{p.phone || '—'}</td>
                        <td className="px-3 py-2 text-xs text-ofc-text-2 truncate max-w-[200px]">{p.email || '—'}</td>
                        <td className="px-3 py-2 text-xs text-ofc-text-2">{p.cidade ?? ''}{p.estado ? `/${p.estado}` : ''}</td>
                        <td className="px-3 py-2 text-xs">
                          {!p.valido
                            ? <span className="text-ofc-danger font-bold">{p.erro}</span>
                            : p.duplicado
                              ? <span className="text-ofc-warning font-bold">Já existe</span>
                              : <span className="text-ofc-success font-bold">Pronto</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {!parsed && !raw && (
        <div className="bg-ofc-muted/60 border border-ofc-line rounded-ofc-card p-10 text-center">
          <LcUpload className="w-8 h-8 mx-auto mb-2 text-ofc-text-3" aria-hidden />
          <p className="text-ofc-text-2 text-sm">Escolha um arquivo CSV ou cole o conteúdo acima.</p>
          <details className="mt-4 inline-block text-left">
            <summary className="text-xs text-ofc-info cursor-pointer font-semibold">Ver exemplo de formato</summary>
            <pre className="mt-2 text-[11px] bg-ofc-surface p-3 rounded-lg border border-ofc-line text-ofc-text-2 font-mono">{SAMPLE}</pre>
          </details>
        </div>
      )}
    </AdminLayout>
  );
}
