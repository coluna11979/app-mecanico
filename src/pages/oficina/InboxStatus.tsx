import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useOperator } from '@/lib/operators';
import { toast } from '@/components/ui/Toast';
import { useMediaUrl } from '@/lib/inbox';
import MaterialsLibrary, { saveMaterial, type Material } from '@/components/inbox/MaterialsLibrary';

type Kind = 'text' | 'image' | 'video';
type PostStatus = 'scheduled' | 'sending' | 'posted' | 'failed' | 'cancelled';
type Post = {
  id: string; kind: Kind; text: string | null; background_color: number | null; font: number | null;
  media_path: string | null; mimetype: string | null; scheduled_at: string; status: PostStatus;
  posted_at: string | null; error: string | null; created_by_name: string | null;
  audience: { audience_recipient_count?: number; status_privacy_type?: string } | null;
};

/** As 19 cores de fundo do status em texto (índice da UAZAPI → cor aproximada para a prévia) */
const COLORS: Record<number, { hex: string; dark?: boolean }> = {
  1: { hex: '#c3c46e', dark: true }, 2: { hex: '#f2e394', dark: true }, 3: { hex: '#f5a623' }, 4: { hex: '#25d366' },
  5: { hex: '#5c7a3e' }, 6: { hex: '#8fd19e', dark: true }, 7: { hex: '#26b8cf' }, 8: { hex: '#1e5bd8' },
  9: { hex: '#8fa9bf' }, 10: { hex: '#c7b3e6', dark: true }, 11: { hex: '#b56ad8' }, 12: { hex: '#5b4bc4' },
  13: { hex: '#a1146e' }, 14: { hex: '#f4b6c2', dark: true }, 15: { hex: '#f08a7e' }, 16: { hex: '#b08968' },
  17: { hex: '#b9c6d2', dark: true }, 18: { hex: '#7d8590' }, 19: { hex: '#36454f' },
};
/** Fontes aceitas pelo WhatsApp (índice → nome e um jeito parecido de mostrar na prévia) */
const FONTS: { id: number; label: string; css: React.CSSProperties }[] = [
  { id: 0, label: 'Padrão', css: { fontFamily: 'system-ui, sans-serif' } },
  { id: 1, label: 'Serifa', css: { fontFamily: 'Georgia, serif' } },
  { id: 2, label: 'Máquina', css: { fontFamily: 'ui-monospace, monospace' } },
  { id: 6, label: 'Manuscrita', css: { fontFamily: '"Segoe Script", "Brush Script MT", cursive' } },
  { id: 7, label: 'Negrito', css: { fontFamily: 'system-ui, sans-serif', fontWeight: 800 } },
  { id: 8, label: 'Condensada', css: { fontFamily: '"Arial Narrow", sans-serif', letterSpacing: '-0.02em' } },
  { id: 9, label: 'Arredondada', css: { fontFamily: '"Trebuchet MS", sans-serif' } },
  { id: 10, label: 'Elegante', css: { fontFamily: '"Palatino Linotype", serif', fontStyle: 'italic' } },
];
const fontCss = (id: number | null) => FONTS.find(f => f.id === id)?.css ?? FONTS[0].css;

const MAX_TEXT = 656;
const MAX_IMAGE_MB = 5;
const MAX_VIDEO_MB = 16;

const STATUS_LABEL: Record<PostStatus, { text: string; cls: string }> = {
  scheduled: { text: 'Agendado', cls: 'bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300' },
  sending:   { text: 'Publicando…', cls: 'bg-pending-500/15 text-pending-700' },
  posted:    { text: '✓ Publicado', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300' },
  failed:    { text: '⚠️ Não saiu', cls: 'bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300' },
  cancelled: { text: 'Cancelado', cls: 'bg-steel-100 text-steel-600 dark:bg-steel-700/60 dark:text-steel-300' },
};

const pad = (n: number) => String(n).padStart(2, '0');
/** Date → valor do <input type="datetime-local"> no horário do aparelho */
const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fmtWhen = (iso: string) => new Date(iso).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** 📣 Status do WhatsApp: programar texto, foto ou vídeo para sair no status do número da oficina */
export default function InboxStatus() {
  const { currentWorkshop, profile } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const op = useOperator();
  const role = op.balcao ? op.session?.role ?? null : null;
  const isManager = !role || role === 'gestor';

  const [posts, setPosts] = useState<Post[] | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});

  // Formulário
  const [kind, setKind] = useState<Kind>('text');
  const [text, setText] = useState('');
  const [color, setColor] = useState(19);
  const [font, setFont] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  /** Arquivo que já está na biblioteca (não sobe de novo) */
  const [material, setMaterial] = useState<Material | null>(null);
  const [keep, setKeep] = useState(false);
  const [libOpen, setLibOpen] = useState(false);
  const materialUrl = useMediaUrl(material?.media_path ?? null);
  const previewUrl = material ? materialUrl : fileUrl;
  const [when, setWhen] = useState<'now' | 'later'>('later');
  const [at, setAt] = useState(() => { const d = new Date(Date.now() + 3_600_000); d.setMinutes(0, 0, 0); return toLocalInput(d); });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!wid) return;
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const [{ data }, { data: inst }] = await Promise.all([
      supabase.from('whatsapp_status_posts')
        .select('id, kind, text, background_color, font, media_path, mimetype, scheduled_at, status, posted_at, error, created_by_name, audience')
        .eq('workshop_id', wid).or(`status.in.(scheduled,sending),scheduled_at.gte.${since}`)
        .order('scheduled_at', { ascending: true }).limit(200),
      supabase.from('whatsapp_instances').select('status').eq('workshop_id', wid).maybeSingle(),
    ]);
    setPosts((data ?? []) as Post[]);
    setConnected(inst?.status === 'connected');
  }, [wid]);

  useEffect(() => { void load(); }, [load]);

  // Atualiza sozinho quando a rotina publica (Agendado → Publicado)
  useEffect(() => {
    if (!wid) return;
    const ch = supabase.channel(`wa-status-${wid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_status_posts', filter: `workshop_id=eq.${wid}` }, () => void load())
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [wid, load]);

  // Miniaturas das fotos/vídeos da fila (links temporários)
  useEffect(() => {
    const paths = (posts ?? []).filter(p => p.media_path && thumbs[p.media_path] === undefined).map(p => p.media_path!);
    if (!paths.length) return;
    supabase.storage.from('whatsapp-media').createSignedUrls(paths, 3600).then(({ data }) => {
      if (!data) return;
      setThumbs(t => { const n = { ...t }; 
        // '' = arquivo não existe mais (não pede o link de novo sem parar)
        paths.forEach((p, i) => { n[p] = data[i]?.signedUrl ?? ''; });
        return n; });
    });
  }, [posts, thumbs]);

  useEffect(() => {
    if (!file) { setFileUrl(null); return; }
    const u = URL.createObjectURL(file);
    setFileUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  const upcoming = useMemo(() => (posts ?? []).filter(p => p.status === 'scheduled' || p.status === 'sending'), [posts]);
  const history = useMemo(() => (posts ?? []).filter(p => p.status !== 'scheduled' && p.status !== 'sending').reverse(), [posts]);

  function pickFile(f: File | null) {
    if (!f) { setFile(null); return; }
    const isVideo = f.type.startsWith('video/');
    const isImage = f.type.startsWith('image/');
    if ((kind === 'video' && !isVideo) || (kind === 'image' && !isImage)) { toast.error(kind === 'video' ? 'Escolha um vídeo (MP4)' : 'Escolha uma foto (JPG ou PNG)'); return; }
    const max = isVideo ? MAX_VIDEO_MB : MAX_IMAGE_MB;
    if (f.size > max * 1024 * 1024) { toast.error(`Arquivo grande demais: até ${max} MB`); return; }
    setFile(f); setMaterial(null);
  }

  function pickMaterial(m: Material) {
    const isVideo = m.kind === 'video';
    if (isVideo ? m.media_mime !== 'video/mp4' : !/^image\/(jpeg|png|webp)$/.test(m.media_mime)) { toast.error(isVideo ? 'O status só aceita vídeo MP4' : 'O status só aceita foto JPG, PNG ou WEBP'); return; }
    const max = isVideo ? MAX_VIDEO_MB : MAX_IMAGE_MB;
    if ((m.size_bytes ?? 0) > max * 1024 * 1024) { toast.error(`Arquivo grande demais para o status: até ${max} MB`); return; }
    setKind(isVideo ? 'video' : 'image'); setMaterial(m); setFile(null); setLibOpen(false);
  }

  function resetForm() { setText(''); setFile(null); setMaterial(null); setKeep(false); }

  async function submit() {
    if (!wid) return;
    if (kind === 'text' && !text.trim()) { toast.error('Escreva o texto do status'); return; }
    if (kind !== 'text' && !file && !material) { toast.error(kind === 'image' ? 'Escolha a foto' : 'Escolha o vídeo'); return; }
    const scheduled = when === 'now' ? new Date() : new Date(at);
    if (when === 'later') {
      if (Number.isNaN(scheduled.getTime())) { toast.error('Escolha a data e a hora'); return; }
      if (scheduled.getTime() < Date.now() - 60_000) { toast.error('Esse horário já passou'); return; }
    }
    setSaving(true);
    try {
      let media_path: string | null = null;
      let mimetype: string | null = null;
      if (material) {
        media_path = material.media_path; mimetype = material.media_mime;
      } else if (file && keep) {
        media_path = await saveMaterial(wid, file, profile?.id ?? null); mimetype = file.type || null;
      } else if (file) {
        const ext = (file.name.split('.').pop() || (kind === 'video' ? 'mp4' : 'jpg')).toLowerCase().replace(/[^a-z0-9]/g, '');
        media_path = `${wid}/status/${crypto.randomUUID()}.${ext}`;
        mimetype = file.type || null;
        const { error } = await supabase.storage.from('whatsapp-media').upload(media_path, file, { contentType: file.type || undefined });
        if (error) throw new Error('Não subiu o arquivo: ' + error.message);
      }
      const { error } = await supabase.from('whatsapp_status_posts').insert({
        workshop_id: wid, kind, text: text.trim() || null,
        background_color: kind === 'text' ? color : null, font: kind === 'text' ? font : null,
        media_path, mimetype, scheduled_at: scheduled.toISOString(),
        created_by: profile?.id ?? null, created_by_name: (op.balcao ? op.session?.name : null) ?? profile?.full_name ?? null,
      });
      if (error) throw new Error(error.message);
      toast.success(when === 'now' ? '📣 Status na fila — sai em até 1 minuto' : `📅 Agendado para ${fmtWhen(scheduled.toISOString())}`);
      resetForm();
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não agendou');
    } finally {
      setSaving(false);
    }
  }

  async function cancel(p: Post) {
    const { error } = await supabase.from('whatsapp_status_posts').update({ status: 'cancelled' }).eq('id', p.id).eq('status', 'scheduled');
    if (error) toast.error('Não cancelou: ' + error.message); else toast.success('Agendamento cancelado');
    void load();
  }

  async function reschedule(p: Post, value: string) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime()) || d.getTime() < Date.now() - 60_000) { toast.error('Escolha um horário que ainda não passou'); return; }
    const { error } = await supabase.from('whatsapp_status_posts')
      .update({ status: 'scheduled', scheduled_at: d.toISOString(), retry_at: null, error: null }).eq('id', p.id);
    if (error) toast.error('Não reagendou: ' + error.message); else toast.success(`📅 Reagendado para ${fmtWhen(d.toISOString())}`);
    void load();
  }

  async function retryNow(p: Post) {
    const { error } = await supabase.from('whatsapp_status_posts')
      .update({ status: 'scheduled', scheduled_at: new Date().toISOString(), retry_at: null, error: null, attempts: 0 }).eq('id', p.id);
    if (error) toast.error('Não tentou de novo: ' + error.message); else toast.success('Na fila de novo — sai em até 1 minuto');
    void load();
  }

  async function remove(p: Post) {
    if (!window.confirm('Apagar da lista? (não apaga do WhatsApp o que já foi publicado)')) return;
    const { error } = await supabase.from('whatsapp_status_posts').delete().eq('id', p.id);
    if (error) { toast.error('Não apagou: ' + error.message); return; }
    // Arquivo da biblioteca fica guardado: só sai o que foi enviado direto para o status
    if (p.media_path?.includes('/status/') && p.status !== 'posted') void supabase.storage.from('whatsapp-media').remove([p.media_path]);
    void load();
  }

  if (!isManager) {
    return <WorkshopLayout><div className="card max-w-md mx-auto text-center py-10 text-steel-600">O status do WhatsApp é programado pelo gestor.</div></WorkshopLayout>;
  }

  const c = COLORS[color];

  return (
    <WorkshopLayout>
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl lg:text-3xl font-bold tracking-tight">📣 Status do WhatsApp</h1>
            <p className="text-xs text-steel-500 dark:text-steel-400 mt-0.5">Programe fotos, vídeos e textos para aparecerem no status do número da oficina.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setLibOpen(true)} className="btn text-sm !py-2 border border-steel-300 bg-white text-steel-800 hover:bg-steel-50">📁 Biblioteca</button>
            <Link to="/oficina/inbox" className="btn-secondary text-sm !py-2">💬 Abrir conversas</Link>
          </div>
        </div>

        {connected === false && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            O WhatsApp da oficina está <b>desconectado</b>. Dá para agendar, mas o status só sai com ele conectado (espera até 3 h depois do horário marcado).
          </div>
        )}

        <div className="grid lg:grid-cols-[1fr_280px] gap-5">
          {/* ── Montar o status ── */}
          <div className="card space-y-5">
            <div className="grid grid-cols-3 gap-2">
              {([['text', '✍️ Texto'], ['image', '🖼️ Foto'], ['video', '🎬 Vídeo']] as [Kind, string][]).map(([k, label]) => (
                <button key={k} type="button" onClick={() => { setKind(k); if (k !== kind) { setFile(null); setMaterial(null); } }}
                  className={`min-h-[44px] rounded-xl border text-sm font-semibold transition ${kind === k ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : 'border-steel-200 dark:border-steel-700 text-steel-600 dark:text-steel-300'}`}>
                  {label}
                </button>
              ))}
            </div>

            {kind !== 'text' && (
              <div>
                <label className="label">{kind === 'image' ? 'Foto' : 'Vídeo'}</label>
                <label className="flex min-h-[64px] cursor-pointer items-center justify-center rounded-xl border-2 border-dashed border-steel-300 dark:border-steel-600 px-4 py-3 text-sm text-steel-500 hover:border-brand-400">
                  <input type="file" className="hidden" accept={kind === 'image' ? 'image/jpeg,image/png,image/webp' : 'video/mp4'}
                    onChange={e => { pickFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
                  {material ? <span className="font-semibold text-steel-800 dark:text-steel-100 truncate">📁 {material.title} · trocar</span>
                    : file ? <span className="font-semibold text-steel-800 dark:text-steel-100 truncate">{file.name} · trocar</span>
                    : <span>Toque para escolher {kind === 'image' ? `a foto (até ${MAX_IMAGE_MB} MB)` : `o vídeo MP4 (até ${MAX_VIDEO_MB} MB, ideal até 30 s)`}</span>}
                </label>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                  <button type="button" onClick={() => setLibOpen(true)} className="min-h-[44px] text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300">📁 Escolher da biblioteca</button>
                  {file && (
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-steel-600 dark:text-steel-300">
                      <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={keep} onChange={e => setKeep(e.target.checked)} />
                      Guardar na biblioteca para usar de novo
                    </label>
                  )}
                </div>
              </div>
            )}

            <div>
              <label className="label">{kind === 'text' ? 'Texto do status' : 'Legenda (opcional)'}</label>
              <textarea className="input min-h-[110px]" maxLength={MAX_TEXT} value={text} onChange={e => setText(e.target.value)}
                placeholder={kind === 'text' ? 'Ex.: Troca de óleo com filtro grátis até sábado! Chama aqui no WhatsApp 🚗' : 'Ex.: Revisão completa antes da viagem de fim de ano'} />
              <p className="text-[11px] text-steel-400 text-right tabular-nums">{text.length}/{MAX_TEXT}</p>
            </div>

            {kind === 'text' && (
              <>
                <div>
                  <label className="label">Cor de fundo</label>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(COLORS).map(([k, v]) => (
                      <button key={k} type="button" onClick={() => setColor(Number(k))} aria-label={`Cor ${k}`}
                        className={`h-9 w-9 rounded-full border-2 ${color === Number(k) ? 'border-steel-900 dark:border-white scale-110' : 'border-transparent'}`}
                        style={{ background: v.hex }} />
                    ))}
                  </div>
                </div>
                <div>
                  <label className="label">Letra</label>
                  <div className="flex flex-wrap gap-2">
                    {FONTS.map(f => (
                      <button key={f.id} type="button" onClick={() => setFont(f.id)} style={f.css}
                        className={`min-h-[40px] rounded-lg border px-3 text-sm ${font === f.id ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : 'border-steel-200 dark:border-steel-700 text-steel-600 dark:text-steel-300'}`}>
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            <div className="rounded-xl bg-steel-50 dark:bg-steel-800/40 p-3 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                {([['now', '⚡ Publicar agora'], ['later', '📅 Agendar']] as ['now' | 'later', string][]).map(([k, label]) => (
                  <button key={k} type="button" onClick={() => setWhen(k)}
                    className={`min-h-[44px] rounded-xl border text-sm font-semibold ${when === k ? 'border-brand-500 bg-white text-brand-700 dark:bg-steel-900 dark:text-brand-300' : 'border-transparent text-steel-500'}`}>
                    {label}
                  </button>
                ))}
              </div>
              {when === 'later' && (
                <input type="datetime-local" className="input" value={at} min={toLocalInput(new Date())} onChange={e => setAt(e.target.value)} />
              )}
              <button type="button" className="btn-primary w-full min-h-[48px]" disabled={saving} onClick={submit}>
                {saving ? 'Salvando…' : when === 'now' ? 'Publicar no status' : 'Agendar status'}
              </button>
            </div>
          </div>

          {/* ── Prévia ── */}
          <div className="space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-wide text-steel-400">Como aparece no celular</p>
            <div className="relative mx-auto aspect-[9/16] w-full max-w-[260px] overflow-hidden rounded-[28px] border-4 border-steel-900 bg-black shadow-lg">
              <div className="absolute inset-x-3 top-3 z-10 h-0.5 rounded bg-white/40"><div className="h-full w-1/3 rounded bg-white" /></div>
              <p className="absolute left-4 top-6 z-10 text-[11px] font-semibold text-white drop-shadow">{currentWorkshop?.business_name ?? 'Oficina'}</p>
              {kind === 'text' ? (
                <div className="flex h-full items-center justify-center p-6 text-center" style={{ background: c.hex }}>
                  <p className={`whitespace-pre-wrap break-words text-lg leading-snug ${c.dark ? 'text-steel-900' : 'text-white'}`} style={fontCss(font)}>
                    {text || 'Seu texto aparece aqui'}
                  </p>
                </div>
              ) : (
                <div className="flex h-full items-center justify-center">
                  {previewUrl ? (kind === 'image'
                    ? <img src={previewUrl} alt="" className="max-h-full w-full object-contain" />
                    : <video src={previewUrl} className="max-h-full w-full object-contain" muted playsInline autoPlay loop />)
                    : <p className="px-6 text-center text-sm text-white/60">{kind === 'image' ? 'A foto aparece aqui' : 'O vídeo aparece aqui'}</p>}
                  {text.trim() && <p className="absolute inset-x-0 bottom-0 bg-black/50 px-4 py-3 text-center text-sm text-white whitespace-pre-wrap break-words">{text}</p>}
                </div>
              )}
            </div>
            <p className="text-[11px] text-steel-500 leading-snug">
              Cores e letras são aproximadas. O status fica no ar por 24 h e só aparece para quem <b>tem o número da oficina salvo</b> no celular.
            </p>
          </div>
        </div>

        {/* ── Fila ── */}
        <div className="card">
          <h2 className="font-bold text-steel-900 dark:text-steel-100 mb-3">📅 Programados <span className="text-steel-400 font-normal">({upcoming.length})</span></h2>
          {posts == null ? <p className="text-sm text-steel-500">Carregando…</p>
            : upcoming.length === 0 ? <p className="text-sm text-steel-500">Nada programado. Monte um status acima e escolha o dia e a hora.</p>
            : <ul className="divide-y divide-steel-100 dark:divide-steel-700">{upcoming.map(p => (
                <PostRow key={p.id} p={p} thumb={p.media_path ? thumbs[p.media_path] : undefined}
                  onCancel={() => cancel(p)} onReschedule={v => reschedule(p, v)} />
              ))}</ul>}
        </div>

        {history.length > 0 && (
          <div className="card">
            <h2 className="font-bold text-steel-900 dark:text-steel-100 mb-3">🗂️ Últimos 30 dias</h2>
            <ul className="divide-y divide-steel-100 dark:divide-steel-700">{history.map(p => (
              <PostRow key={p.id} p={p} thumb={p.media_path ? thumbs[p.media_path] : undefined}
                onRetry={p.status === 'failed' || p.status === 'cancelled' ? () => retryNow(p) : undefined}
                onRemove={() => remove(p)} />
            ))}</ul>
          </div>
        )}
      </div>
      {libOpen && wid && <MaterialsLibrary workshopId={wid} onPick={pickMaterial} onClose={() => setLibOpen(false)} />}
    </WorkshopLayout>
  );
}

function PostRow({ p, thumb, onCancel, onReschedule, onRetry, onRemove }: {
  p: Post; thumb?: string; onCancel?: () => void; onReschedule?: (v: string) => void; onRetry?: () => void; onRemove?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(() => toLocalInput(new Date(p.scheduled_at)));
  const st = STATUS_LABEL[p.status];
  const c = COLORS[p.background_color ?? 19];

  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <div className="h-16 w-10 shrink-0 overflow-hidden rounded-md bg-steel-900 grid place-items-center">
        {p.kind === 'text' ? (
          <div className="h-full w-full grid place-items-center p-1" style={{ background: c.hex }}>
            <span className={`text-[7px] leading-tight line-clamp-5 text-center ${c.dark ? 'text-steel-900' : 'text-white'}`}>{p.text}</span>
          </div>
        ) : thumb ? (p.kind === 'image'
          ? <img src={thumb} alt="" className="h-full w-full object-cover" />
          : <video src={thumb} className="h-full w-full object-cover" muted preload="metadata" />)
          : <span className="text-lg">{p.kind === 'image' ? '🖼️' : '🎬'}</span>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${st.cls}`}>{st.text}</span>
          <span className="text-sm font-semibold text-steel-800 dark:text-steel-100">{fmtWhen(p.posted_at ?? p.scheduled_at)}</span>
        </div>
        <p className="text-xs text-steel-500 truncate mt-0.5">
          {p.kind === 'text' ? '✍️' : p.kind === 'image' ? '🖼️' : '🎬'} {p.text?.trim() || (p.kind === 'image' ? 'Foto sem legenda' : 'Vídeo sem legenda')}
          {p.created_by_name ? ` · por ${p.created_by_name}` : ''}
        </p>
        {p.status === 'posted' && p.audience?.audience_recipient_count != null && (
          <p className={`text-[11px] mt-0.5 ${p.audience.audience_recipient_count ? 'text-steel-500' : 'text-red-600'}`}>
            {p.audience.audience_recipient_count
              ? `👥 Enviado para ${p.audience.audience_recipient_count} contato${p.audience.audience_recipient_count > 1 ? 's' : ''}`
              : '⚠️ O WhatsApp não mandou para ninguém: confira os contatos salvos e a privacidade do status no celular'}
          </p>
        )}
        {p.error && p.status !== 'posted' && <p className="text-[11px] text-red-600 mt-0.5">{p.error}</p>}
        {editing && onReschedule && (
          <div className="mt-2 flex flex-wrap gap-2">
            <input type="datetime-local" className="input !w-auto" value={value} min={toLocalInput(new Date())} onChange={e => setValue(e.target.value)} />
            <button type="button" className="btn-primary text-sm min-h-[40px]" onClick={() => { onReschedule(value); setEditing(false); }}>Salvar</button>
            <button type="button" className="btn-ghost text-sm min-h-[40px]" onClick={() => setEditing(false)}>Voltar</button>
          </div>
        )}
      </div>
      <div className="flex gap-1">
        {p.status === 'scheduled' && onReschedule && !editing && <button type="button" className="btn-ghost text-xs min-h-[40px]" onClick={() => setEditing(true)}>Mudar horário</button>}
        {p.status === 'scheduled' && onCancel && <button type="button" className="btn-ghost text-xs min-h-[40px] text-red-600" onClick={onCancel}>Cancelar</button>}
        {onRetry && <button type="button" className="btn-ghost text-xs min-h-[40px]" onClick={onRetry}>Publicar agora</button>}
        {onRemove && <button type="button" className="btn-ghost text-xs min-h-[40px] text-steel-400" onClick={onRemove} title="Apagar da lista">🗑️</button>}
      </div>
    </li>
  );
}
