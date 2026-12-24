import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { Icon, type IconName } from '@/components/home/ui';
import { toast } from '@/components/ui/Toast';
import { useAuth } from '@/contexts/AuthContext';
import { useOperator } from '@/lib/operators';
import { useModuleAllows } from '@/lib/modules';
import { useInboxSender } from '@/lib/inbox';
import { fmtPhone } from '@/components/os/osHelpers';
import { approve, dismiss, useApprovals, type Approval, type ApprovalKind } from '@/lib/approvals';

const KIND: Record<ApprovalKind, { label: string; icon: IconName; skip: string }> = {
  retorno:   { label: 'Retorno marcado',      icon: 'bell',    skip: 'Já retornei' },
  orcamento: { label: 'Orçamento parado',     icon: 'receipt', skip: 'Lembrar em 7 dias' },
  avaliacao: { label: 'Avaliação no Google',  icon: 'star',    skip: 'Dispensar' },
};

/** "Aguardando sua aprovação": mensagens preparadas pelo sistema; só saem no clique de Aprovar */
export default function InboxApprovals() {
  const { currentWorkshop } = useAuth();
  const op = useOperator();
  const role = op.balcao ? op.session?.role ?? null : null;
  const isManager = !role || role === 'gestor';
  const allows = useModuleAllows();
  const { ready } = useInboxSender();
  const { items, error, load, remove } = useApprovals();
  const [kind, setKind] = useState<ApprovalKind | 'todas'>('todas');

  const hasReviews = allows('/oficina/avaliacoes');
  const noLink = hasReviews && !currentWorkshop?.google_review_url?.trim();
  const scope = useMemo(() => currentWorkshop && {
    workshopId: currentWorkshop.id, shop: currentWorkshop.business_name, reviewLink: currentWorkshop.google_review_url?.trim() || null,
    hasOs: allows('/oficina/os'), hasReviews,
  }, [currentWorkshop, hasReviews]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (scope && isManager) load(scope, true); }, [scope, isManager, load]);

  if (!isManager) {
    return <WorkshopLayout><div className="card max-w-md mx-auto text-center py-10 text-steel-600">As aprovações são do gestor.</div></WorkshopLayout>;
  }
  const count = (k: ApprovalKind) => items?.filter(i => i.kind === k).length ?? 0;
  const list = (items ?? []).filter(i => kind === 'todas' || i.kind === kind);

  return (
    <WorkshopLayout>
      <div className="max-w-3xl mx-auto space-y-4">
        <div>
          <h1 className="text-2xl font-bold text-steel-900">Aguardando sua aprovação</h1>
          <p className="text-sm text-steel-600 mt-1">O sistema deixou estas mensagens prontas. Elas só são enviadas quando você aprova.</p>
        </div>

        {!ready && items && items.length > 0 && (
          <p className="rounded-xl border border-pending-300 bg-pending-50 px-4 py-3 text-sm text-pending-800">
            O WhatsApp da oficina não está conectado. <Link to="/oficina/inbox" className="font-semibold underline">Conecte o número</Link> para aprovar e enviar.
          </p>
        )}
        {noLink && (
          <p className="rounded-xl border border-steel-200 bg-white px-4 py-3 text-sm text-steel-700">
            Os pedidos de avaliação aparecem aqui depois que você <Link to="/oficina/avaliacoes" className="font-semibold text-brand-700 underline">cadastrar o link do Google</Link>.
          </p>
        )}

        {items && items.length > 0 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar">
            {(['todas', 'retorno', 'orcamento', 'avaliacao'] as const).filter(k => k === 'todas' || count(k)).map(k => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
                className={`h-10 sm:h-9 px-3 rounded-lg text-sm font-semibold border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${kind === k ? 'bg-steel-900 border-steel-900 text-white' : 'bg-white border-steel-200 text-steel-700'}`}>
                {k === 'todas' ? 'Todas' : KIND[k].label} {k === 'todas' ? items.length : count(k)}
              </button>
            ))}
          </div>
        )}

        {error ? (
          <div className="card text-center py-10">
            <p className="font-semibold text-steel-900">Não consegui carregar a fila</p>
            <p className="text-sm text-steel-500 mt-1">Confira a internet e tente de novo.</p>
            <button type="button" className="btn-primary mt-4" onClick={() => scope && load(scope, true)}>Tentar de novo</button>
          </div>
        ) : !items ? (
          <div className="space-y-3" aria-label="Carregando">{[1, 2, 3].map(i => <div key={i} className="card h-40 animate-pulse" />)}</div>
        ) : list.length === 0 ? (
          <div className="card text-center py-12">
            <span className="inline-grid place-items-center h-12 w-12 rounded-full bg-emerald-50 text-emerald-700"><Icon name="check" size={24} /></span>
            <p className="font-semibold text-steel-900 mt-3">Nada esperando aprovação</p>
            <p className="text-sm text-steel-500 mt-1 max-w-sm mx-auto">Retornos marcados, orçamentos sem resposta há 2 dias e pedidos de avaliação aparecem aqui.</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {list.map(a => <Card key={a.key} a={a} ready={ready} workshopId={currentWorkshop!.id} onDone={() => remove(a.key)} />)}
          </ul>
        )}
      </div>
    </WorkshopLayout>
  );
}

function Card({ a, ready, workshopId, onDone }: { a: Approval; ready: boolean; workshopId: string; onDone: () => void }) {
  const [text, setText] = useState(a.text);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const k = KIND[a.kind];

  async function ok() {
    if (busy || !text.trim()) return;
    setBusy(true);
    try {
      const r = await approve(a, text.trim(), workshopId);
      if (r.warning) toast.info(r.warning); else toast.success(`Enviado para ${a.name}`);
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível enviar');
      setBusy(false);
    }
  }
  async function skip() {
    setBusy(true);
    const err = await dismiss(a);
    if (err) { toast.error('Não salvou: ' + err); setBusy(false); return; }
    onDone();
  }

  return (
    <li className="rounded-xl border border-steel-200 bg-white p-4">
      <div className="flex items-start gap-3">
        <span className="h-9 w-9 shrink-0 rounded-lg bg-brand-50 text-brand-700 grid place-items-center"><Icon name={k.icon} size={18} /></span>
        <div className="flex-1 min-w-0">
          <p className="font-bold text-steel-900 truncate">{a.name}</p>
          <p className="text-[13px] text-steel-600">{a.why}</p>
        </div>
        <Link to={a.chatId ? `/oficina/inbox?conversa=${a.chatId}` : `/oficina/inbox?tel=${a.phone.replace(/\D/g, '')}&cliente=${a.customerId ?? ''}&nome=${encodeURIComponent(a.name)}`}
          className="shrink-0 text-[13px] font-semibold text-steel-600 hover:text-steel-900 underline underline-offset-2">Ver conversa</Link>
      </div>
      {editing
        ? <textarea className="input mt-3 min-h-[128px] text-sm" autoFocus aria-label="Mensagem" value={text} onChange={e => setText(e.target.value)} />
        : <p className="mt-3 rounded-lg bg-steel-50 px-3 py-2.5 text-sm text-steel-800 whitespace-pre-wrap break-words">{text}</p>}
      <div className="flex flex-wrap items-center gap-2 mt-3">
        <button type="button" onClick={ok} disabled={busy || !ready || !text.trim()} className="btn-primary !py-0 h-11 sm:h-10">{busy ? 'Enviando…' : 'Aprovar e enviar'}</button>
        <button type="button" onClick={() => setEditing(e => !e)} disabled={busy} className="btn h-11 sm:h-10 !py-0 border border-steel-300 bg-white text-steel-800 hover:bg-steel-50">{editing ? 'Pronto' : 'Ajustar'}</button>
        <button type="button" onClick={skip} disabled={busy} className="btn h-11 sm:h-10 !py-0 !px-3 text-steel-600 hover:bg-steel-50">{k.skip}</button>
        <span className="text-xs text-steel-500 sm:ml-auto">{fmtPhone(a.phone)}</span>
      </div>
    </li>
  );
}
