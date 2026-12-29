import { PageHeader } from '@/components/oficina-ui';
import { useEffect, useState } from 'react';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';
import { BrandSignature } from '@/components/BrandSignature';

type Target = 'all' | 'mechanic' | 'workshop';
const EMOJIS = ['🔔', '🎉', '⚠️', '💡', '🛠️', '📋', '💰', '🚀', '📢', '✅'];

interface SentLog {
  broadcastId: string | null;
  title: string;
  body: string;
  icon: string | null;
  type: string;
  created_at: string;
  count: number;
}

export default function AdminAvisos() {
  const [title, setTitle]   = useState('');
  const [body, setBody]     = useState('');
  const [icon, setIcon]     = useState('🔔');
  const [link, setLink]     = useState('');
  const [target, setTarget] = useState<Target>('all');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError]   = useState<string | null>(null);
  const [recent, setRecent] = useState<SentLog[]>([]);
  const [cancelling, setCancelling] = useState<string | null>(null);

  useEffect(() => { loadRecent(); }, []);

  async function loadRecent() {
    // Agrupa por broadcast_id (cada envio é um id único)
    const { data } = await supabase
      .from('notifications')
      .select('broadcast_id, title, body, icon, type, created_at')
      .eq('type', 'broadcast')
      .order('created_at', { ascending: false })
      .limit(400);
    const map = new Map<string, SentLog>();
    (data ?? []).forEach((n: any) => {
      // fallback pra envios antigos sem broadcast_id (não deve mais existir após backfill)
      const bucket = n.broadcast_id ?? `${n.title}|${n.created_at.slice(0, 16)}`;
      const ex = map.get(bucket);
      if (ex) ex.count += 1;
      else map.set(bucket, {
        broadcastId: n.broadcast_id ?? null,
        title: n.title, body: n.body, icon: n.icon, type: n.type, created_at: n.created_at, count: 1,
      });
    });
    setRecent([...map.values()].slice(0, 10));
  }

  async function cancelAviso(r: SentLog) {
    if (!r.broadcastId) {
      setError('Esse aviso é antigo e não pode ser cancelado automaticamente.');
      return;
    }
    if (!confirm(`Cancelar o aviso "${r.title}"?\nEle será removido do mural de todos os ${r.count} usuários que receberam.`)) return;
    setCancelling(r.broadcastId);
    setError(null); setResult(null);
    const { data, error: err } = await supabase.rpc('cancel_broadcast', { p_broadcast_id: r.broadcastId });
    setCancelling(null);
    if (err) { setError(err.message); return; }
    const n = (data as number) ?? 0;
    setResult(`Aviso cancelado — removido de ${n} ${n === 1 ? 'usuário' : 'usuários'}.`);
    loadRecent();
  }

  async function send() {
    setError(null); setResult(null);
    if (title.trim().length < 3) return setError('Título muito curto.');
    if (body.trim().length < 3)  return setError('Mensagem muito curta.');

    setSending(true);
    const { data, error: err } = await supabase.rpc('broadcast_notification', {
      p_title:  title.trim(),
      p_body:   body.trim(),
      p_icon:   icon,
      p_link:   link.trim() || null,
      p_target: target,
    });
    setSending(false);
    if (err) { setError(err.message); return; }
    const n = (data as number) ?? 0;
    setResult(`Aviso enviado para ${n} ${n === 1 ? 'usuário' : 'usuários'}.`);
    setTitle(''); setBody(''); setLink('');
    loadRecent();
  }

  const targetLabel: Record<Target, string> = {
    all: 'Todos (mecânicos + oficinas)',
    mechanic: 'Só mecânicos',
    workshop: 'Só oficinas',
  };

  return (
    <AdminLayout>
      <div className="max-w-2xl space-y-6">
        <div className="mb-4">
        <PageHeader title="Enviar aviso"
          subtitle={<>
            Dispara um comunicado pro mural in-app dos usuários aprovados.</>} />
      </div>

        <div className="bg-ofc-surface border border-ofc-line rounded-ofc-card p-5 space-y-4">
          {/* Segmento */}
          <div>
            <label className="text-xs font-bold text-ofc-text-2 uppercase tracking-wider">Enviar para</label>
            <div className="grid grid-cols-3 gap-2 mt-2">
              {(['all', 'mechanic', 'workshop'] as Target[]).map(t => (
                <button key={t} type="button" onClick={() => setTarget(t)}
                  className={`rounded-ofc border-2 p-2 text-xs font-bold transition ${
                    target === t ? 'border-ofc-primary/40 bg-ofc-info-soft text-ofc-info' : 'border-ofc-line text-ofc-text-2'
                  }`}>
                  {t === 'all' ? 'Todos' : t === 'mechanic' ? 'Mecânicos' : 'Oficinas'}
                </button>
              ))}
            </div>
          </div>

          {/* Ícone */}
          <div>
            <label className="text-xs font-bold text-ofc-text-2 uppercase tracking-wider">Ícone</label>
            <div className="flex flex-wrap gap-2 mt-2">
              {EMOJIS.map(e => (
                <button key={e} type="button" onClick={() => setIcon(e)}
                  className={`h-10 w-10 rounded-ofc text-lg grid place-items-center transition ${
                    icon === e ? 'bg-ofc-primary/15 ring-2 ring-ofc-primary' : 'bg-ofc-muted hover:bg-ofc-line'
                  }`}>
                  {e}
                </button>
              ))}
            </div>
          </div>

          {/* Título */}
          <div>
            <label className="text-xs font-bold text-ofc-text-2 uppercase tracking-wider">Título *</label>
            <input className="input mt-1" maxLength={80} value={title}
              onChange={e => setTitle(e.target.value)} placeholder="Ex.: Nova função: editar demanda" />
          </div>

          {/* Mensagem */}
          <div>
            <label className="text-xs font-bold text-ofc-text-2 uppercase tracking-wider">Mensagem *</label>
            <textarea className="input mt-1 resize-none" rows={4} maxLength={500} value={body}
              onChange={e => setBody(e.target.value)} placeholder="Escreva o comunicado…" />
            <div className="flex justify-between gap-2 text-[10px] text-ofc-text-3 mt-0.5">
              <span>A assinatura da MecânicoApp (logo + slogan) entra sozinha no fim — não precisa digitar.</span>
              <span className="shrink-0">{body.length}/500</span>
            </div>
          </div>

          {/* Link opcional */}
          <div>
            <label className="text-xs font-bold text-ofc-text-2 uppercase tracking-wider">Link interno (opcional)</label>
            <input className="input mt-1" value={link}
              onChange={e => setLink(e.target.value)} placeholder="Ex.: /mecanico/ganhos" />
          </div>

          {error  && <div className="bg-ofc-danger-soft border border-ofc-danger/30 text-ofc-danger text-sm rounded-ofc px-3 py-2">{error}</div>}
          {result && <div className="bg-ofc-success-soft border border-ofc-success/30 text-ofc-success text-sm rounded-ofc px-3 py-2">{result}</div>}

          {/* Preview */}
          <div className="bg-ofc-muted/60 rounded-ofc p-3 border border-ofc-line">
            <div className="text-[10px] text-ofc-text-3 uppercase tracking-widest font-bold mb-2">Prévia · {targetLabel[target]}</div>
            <div className="bg-ofc-surface border border-ofc-line rounded-ofc p-3 flex gap-3">
              <div className="text-2xl">{icon}</div>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-sm text-ofc-text">{title || 'Título do aviso'}</div>
                <div className="text-sm text-ofc-text-2 mt-0.5 whitespace-pre-line">{body || 'Sua mensagem aparece aqui.'}</div>
                <BrandSignature />
              </div>
            </div>
          </div>

          <button onClick={send} disabled={sending}
            className="btn-primary w-full disabled:opacity-50">
            {sending ? 'Enviando…' : 'Enviar aviso'}
          </button>
        </div>

        {/* Histórico */}
        {recent.length > 0 && (
          <div>
            <h2 className="text-sm font-bold text-ofc-text-3 uppercase tracking-widest mb-3">Enviados recentemente</h2>
            <div className="space-y-2">
              {recent.map((r, i) => (
                <div key={r.broadcastId ?? i} className="bg-ofc-surface border border-ofc-line rounded-ofc p-3 flex gap-3 items-start">
                  <div className="text-xl">{r.icon || '🔔'}</div>
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-sm text-ofc-text">{r.title}</div>
                    <div className="text-xs text-ofc-text-3 truncate">{r.body}</div>
                    <div className="text-[10px] text-ofc-text-3 mt-1">
                      {r.count} {r.count === 1 ? 'destinatário' : 'destinatários'} ·{' '}
                      {new Date(r.created_at).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => cancelAviso(r)}
                    disabled={cancelling === r.broadcastId || !r.broadcastId}
                    className="shrink-0 text-xs font-semibold text-ofc-danger hover:text-ofc-danger hover:underline underline-offset-2 disabled:opacity-40 disabled:no-underline"
                    title={r.broadcastId ? 'Remover esse aviso do mural de todos' : 'Aviso antigo — não cancelável'}
                  >
                    {cancelling === r.broadcastId ? 'Cancelando…' : 'Cancelar'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
