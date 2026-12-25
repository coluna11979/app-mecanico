import { X as LcX } from 'lucide-react';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { toast } from '@/components/ui/Toast';
import type { Workshop, WorkshopMechanic } from '@/types/database';

/**
 * Ações da ficha do colaborador: transferir para outra loja e excluir.
 *
 * - Excluir só vale para quem NÃO tem histórico (OS, comissões fechadas, folha…): apagar a linha de quem
 *   já trabalhou mudaria comissão e relatórios de meses passados. Com histórico, a saída é desligar.
 * - Transferir cria a pessoa na loja de destino (ficha, dados pessoais, certificações e acesso) e desliga
 *   o registro daqui, que mantém todo o histórico desta loja. As regras são do banco (migration 0232).
 */

const HISTORY_LABELS: Record<string, string> = {
  itens: 'itens de OS', os: 'OS', relogio: 'registros de tempo', fechamentos: 'fechamentos de comissão', folha: 'itens de folha',
  contas: 'contas a pagar', caixa: 'lançamentos de caixa', checkups: 'check-ups', ajustes: 'ajustes de comissão',
};

type History = Record<string, number>;

const TRANSFER_ERRORS: Record<string, string> = {
  duplicate: 'Já existe alguém com esse nome ativo na loja de destino.',
  terminated: 'Colaborador desligado não pode ser transferido. Reative antes, se for o caso.',
  same: 'Escolha uma loja diferente da atual.',
  owner: 'Este é o acesso do dono da loja e não pode ser transferido.',
  not_found: 'Colaborador não encontrado (talvez já tenha sido removido).',
};

const errorText = (e: { message?: string; code?: string } | null) =>
  e?.code === '42501' ? 'Só o dono das lojas pode fazer isso.' : e?.message ?? 'erro';

export default function MechanicActions({ mech, wid, workshops, dirty, onDone }: {
  mech: Pick<WorkshopMechanic, 'id' | 'name' | 'status' | 'active'>;
  wid: string;
  workshops: Pick<Workshop, 'id' | 'business_name'>[];
  /** Há alterações não salvas na ficha */
  dirty: boolean;
  /** Terminou (excluído, desligado ou transferido): a pessoa saiu desta loja */
  onDone: () => void;
}) {
  const [modal, setModal] = useState<'transfer' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [to, setTo] = useState('');
  const [hist, setHist] = useState<History | null>(null);

  const others = workshops.filter(w => w.id !== wid);
  const terminated = (mech.status ?? (mech.active ? 'active' : 'terminated')) === 'terminated';

  function open(kind: 'transfer' | 'delete') {
    if (dirty) return toast.info('Salve as alterações da ficha antes.');
    setTo(others[0]?.id ?? '');
    setHist(null);
    setModal(kind);
    if (kind === 'delete') {
      supabase.rpc('workshop_mechanic_history', { p_id: mech.id }).then(({ data, error }) => {
        if (error) { toast.error('Não consegui conferir o histórico: ' + errorText(error)); setModal(null); return; }
        setHist((data ?? { total: 0 }) as History);
      });
    }
  }

  async function transfer() {
    if (!to) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('transfer_workshop_mechanic', { p_id: mech.id, p_to: to });
    setBusy(false);
    if (error) return toast.error('Não foi possível transferir: ' + errorText(error));
    const r = data as { ok: boolean; error?: string; to_name?: string; moved_access?: boolean };
    if (!r.ok) return toast.error(TRANSFER_ERRORS[r.error ?? ''] ?? 'Não foi possível transferir.');
    toast.success(`${mech.name} foi para ${r.to_name ?? 'a outra loja'}${r.moved_access ? ', com o acesso dele' : ''}`);
    setModal(null);
    onDone();
  }

  async function remove() {
    setBusy(true);
    const { data, error } = await supabase.rpc('delete_workshop_mechanic', { p_id: mech.id });
    setBusy(false);
    if (error) return toast.error('Não foi possível excluir: ' + errorText(error));
    const r = data as { ok: boolean; error?: string; files?: string[]; history?: History };
    if (!r.ok) {
      if (r.error === 'history' && r.history) { setHist(r.history); return; }
      return toast.error(r.error === 'owner' ? 'Este é o acesso do dono da loja e não pode ser excluído.' : 'Não foi possível excluir.');
    }
    // Foto e documentos: apaga do armazenamento (se falhar, só sobra arquivo solto)
    if (r.files?.length) await supabase.storage.from('os-attachments').remove(r.files).catch(() => undefined);
    toast.success(`${mech.name} foi excluído`);
    setModal(null);
    onDone();
  }

  /** Com histórico: desliga (some das listas e das novas OS) e tira o acesso */
  async function terminate() {
    setBusy(true);
    const today = new Date().toISOString().slice(0, 10);
    const { error } = await supabase.from('workshop_mechanics').update({ status: 'terminated', active: false, terminated_at: today }).eq('id', mech.id);
    if (error) { setBusy(false); return toast.error('Não foi possível desligar: ' + errorText(error)); }
    // Acesso ao sistema (login/PIN): sem isso o ex-colaborador continuaria entrando
    await supabase.from('workshop_operators').update({ active: false }).eq('mechanic_id', mech.id).eq('is_owner', false);
    setBusy(false);
    toast.success(`${mech.name} foi desligado e o acesso foi tirado`);
    setModal(null);
    onDone();
  }

  const histItems = hist ? Object.entries(HISTORY_LABELS).filter(([k]) => Number(hist[k]) > 0).map(([k, label]) => `${hist[k]} ${label}`) : [];
  const hasHistory = !!hist && Number(hist.total) > 0;

  return (
    <>
      <div className="card flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-bold text-ofc-text">Ações</div>
          <div className="text-xs text-ofc-text-3">Mudou de loja ou saiu da equipe? O histórico de OS e comissões fica sempre guardado.</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {others.length > 0 && !terminated && (
            <button type="button" onClick={() => open('transfer')}
              className="text-sm font-semibold px-4 py-2 rounded-ofc border border-ofc-line bg-ofc-surface text-ofc-text-2 hover:border-ofc-primary/40">
              Transferir para outra loja
            </button>
          )}
          <button type="button" onClick={() => open('delete')}
            className="text-sm font-semibold px-4 py-2 rounded-ofc border border-ofc-danger/30 bg-ofc-surface text-ofc-danger hover:bg-ofc-danger-soft">
            Excluir
          </button>
        </div>
      </div>

      {modal && (
        <div className="fixed inset-0 bg-ofc-navy/60 z-50 flex items-end sm:items-center justify-center sm:p-4" onClick={() => !busy && setModal(null)}>
          <div onClick={e => e.stopPropagation()} className="bg-ofc-surface w-full sm:max-w-md rounded-t-3xl sm:rounded-ofc-card shadow-ofc-pop max-h-[92vh] overflow-y-auto">
            {modal === 'transfer' ? (
              <>
                <div className="px-6 pt-5 pb-3 border-b border-ofc-line flex items-center justify-between">
                  <h2 className="text-lg font-bold">Transferir {mech.name}</h2>
                  <button type="button" onClick={() => setModal(null)} disabled={busy} className="h-8 w-8 rounded-lg grid place-items-center text-ofc-text-3 hover:bg-ofc-muted" aria-label="Fechar"><LcX className="w-4 h-4" aria-hidden /></button>
                </div>
                <div className="px-6 py-4 space-y-3 text-sm text-ofc-text-2">
                  <label className="block">
                    <span className="label">Para qual loja?</span>
                    <select className="input" value={to} onChange={e => setTo(e.target.value)}>
                      {others.map(w => <option key={w.id} value={w.id}>{w.business_name}</option>)}
                    </select>
                  </label>
                  <ul className="list-disc pl-5 space-y-1 text-[13px] text-ofc-text-2">
                    <li>A ficha, o salário e os dados pessoais são copiados para a loja nova.</li>
                    <li>O acesso dele (login, PIN e funções) passa para a loja nova.</li>
                    <li>Aqui ele fica como <strong>Desligado</strong>, com todo o histórico de OS e comissões desta loja.</li>
                    <li>Não vão junto: foto, documentos, afastamentos e as regras por item da comissão. Confira a ficha na loja nova.</li>
                  </ul>
                </div>
                <div className="px-6 py-4 border-t border-ofc-line flex justify-end gap-2">
                  <button type="button" className="btn-ghost" onClick={() => setModal(null)} disabled={busy}>Cancelar</button>
                  <button type="button" className="btn-primary" onClick={transfer} disabled={busy || !to}>{busy ? 'Transferindo…' : 'Transferir'}</button>
                </div>
              </>
            ) : (
              <>
                <div className="px-6 pt-5 pb-3 border-b border-ofc-line flex items-center justify-between">
                  <h2 className="text-lg font-bold">Excluir {mech.name}</h2>
                  <button type="button" onClick={() => setModal(null)} disabled={busy} className="h-8 w-8 rounded-lg grid place-items-center text-ofc-text-3 hover:bg-ofc-muted" aria-label="Fechar"><LcX className="w-4 h-4" aria-hidden /></button>
                </div>
                <div className="px-6 py-4 text-sm text-ofc-text-2 space-y-3">
                  {hist === null ? (
                    <p className="text-ofc-text-3">Conferindo o histórico…</p>
                  ) : hasHistory ? (
                    <>
                      <p>
                        <strong>{mech.name}</strong> tem histórico nesta loja: {histItems.join(', ')}.
                      </p>
                      <p className="text-[13px] text-ofc-text-2">
                        Excluir apagaria fechamentos de comissão e folha e tiraria o nome dele das OS antigas, mudando comissões e relatórios de meses passados.
                        Por isso o sistema não exclui.
                      </p>
                      {!terminated && (
                        <p className="text-[13px] text-ofc-text-2">
                          O que você pode fazer é <strong>desligar</strong>: ele some das listas e das novas OS, perde o acesso ao sistema e o histórico continua guardado.
                        </p>
                      )}
                    </>
                  ) : (
                    <p>
                      <strong>{mech.name}</strong> não tem nenhuma OS, comissão ou pagamento registrado. Excluir apaga a ficha, os dados pessoais, os documentos e o acesso dele
                      <strong> de forma definitiva</strong>.
                    </p>
                  )}
                </div>
                <div className="px-6 py-4 border-t border-ofc-line flex justify-end gap-2">
                  <button type="button" className="btn-ghost" onClick={() => setModal(null)} disabled={busy}>{hasHistory ? 'Fechar' : 'Cancelar'}</button>
                  {hasHistory && !terminated && (
                    <button type="button" className="btn-primary" onClick={terminate} disabled={busy}>{busy ? 'Desligando…' : 'Desligar em vez de excluir'}</button>
                  )}
                  {hist !== null && !hasHistory && (
                    <button type="button" onClick={remove} disabled={busy}
                      className="px-5 py-2.5 rounded-ofc text-sm font-semibold bg-ofc-danger hover:bg-ofc-danger text-white disabled:opacity-60">
                      {busy ? 'Excluindo…' : 'Excluir definitivamente'}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
