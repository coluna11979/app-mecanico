import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';
import { ApprovalMessageItem } from '@/components/ApprovalMessageItem';
import { sendApprovalEmail } from '@/lib/approvalEmail';
import type { Point } from '@/lib/cepGeo';
import {
  addressKey, fillMissingLocations, locateWorkshop, pendingLocationText, pointToSave, type LocateResult,
} from '@/lib/locateWorkshop';
import { ArrowLeft, Building2, Check, CircleAlert, MapPin, Trash2, UserX, Wrench } from 'lucide-react';
import { Button, EmptyState, ListSkeleton, buttonClass } from '@/components/oficina-ui';
import { StatusTag } from '@/components/admin/ui';
import { loadQueue, MOVE_NOTE, type QueueStatus } from '@/lib/approvalQueue';
import type { Profile, Mechanic, Workshop, ApprovalMessage, ProfileStatus } from '@/types/database';

const PointMap = lazy(() => import('@/components/admin/PointMap'));

export default function AdminUserDetail() {
  const { id } = useParams();
  // Loja aberta (?oficina=): o mesmo login pode ter mais de uma, e recarregar não pode voltar para a primeira
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const [profile, setProfile]   = useState<Profile | null>(null);
  const [queue, setQueue] = useState<QueueStatus | null>(null);
  const [mechanic, setMechanic] = useState<Mechanic | null>(null);
  const [workshop, setWorkshop] = useState<Workshop | null>(null);
  // Alguns admins/donos tem MAIS DE UMA oficina (ex.: JC Pneus + Jota Car no
  // mesmo login). Guardamos todas e deixamos selecionar qual editar.
  const [workshops, setWorkshops] = useState<Workshop[]>([]);
  const [messages, setMessages] = useState<ApprovalMessage[]>([]);
  const [loading, setLoading]   = useState(true);
  const [busy, setBusy]         = useState(false);
  const [saved, setSaved]       = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteErr, setDeleteErr] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string>('');
  const [emailDraft, setEmailDraft] = useState('');
  const [emailEditing, setEmailEditing] = useState(false);
  const [emailMsg, setEmailMsg]   = useState<{ text: string; ok: boolean } | null>(null);
  const [ambBusy, setAmbBusy]     = useState(false);
  const [copied, setCopied]       = useState(false);

  // Form state
  const [edit, setEdit] = useState({
    full_name: '', phone: '',
    cpf: '', cnh: '', experience_years: 0, hourly_rate: 0, pix_key: '',
    // Localização do mecânico + referência opcional
    mech_cep: '', mech_neighborhood: '', mech_city: '', mech_state: '', mech_work_reference: '',
    mech_address: '', mech_address_number: '', mech_address_complement: '',
    mech_birth_date: '', mech_mother_name: '',
    business_name: '', cnpj: '',
    address: '', number: '', neighborhood: '', cep: '',
    city: '', state: '', description: '',
    lat: null as number | null, lng: null as number | null,
    admin_notes: '',
  });

  const [geoLoading, setGeoLoading] = useState(false);
  const [geoState, setGeoState] = useState<{ key: string; result: LocateResult } | null>(null);
  // Endereço a que o ponto do formulário se refere: se o endereço mudar depois, o ponto não vale mais
  const pointFor = useRef('');
  const editRef = useRef(edit);
  editRef.current = edit;
  // Resultado de um endereço que já foi editado não aparece nem pode ser aceito
  const geo = geoState?.key === addressKey(edit) ? geoState.result : null;

  useEffect(() => { if (id) load(); }, [id]);

  // Oficina sem localização: procura sozinho ao abrir. Só grava quando o admin salva ou aprova.
  useEffect(() => {
    setGeoState(null);
    if (!workshop) return;
    pointFor.current = addressKey(workshop);
    if (workshop.lat == null || workshop.lng == null) void findPoint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workshop]);

  async function load() {
    if (!id) return;
    setLoading(true);

    const { data: p } = await supabase.from('profiles').select('*').eq('id', id).maybeSingle();
    if (!p) { setLoading(false); return; }
    setQueue((await loadQueue([p as Profile])).queue[p.id]);
    setProfile(p as Profile);

    // Busca email via RPC admin
    const { data: emailData } = await supabase.rpc('admin_get_user_email', { target_profile_id: id });
    if (emailData) {
      setUserEmail(emailData as string);
      setEmailDraft(emailData as string);
    }

    if (p.role === 'mechanic') {
      const { data: m } = await supabase.from('mechanics_private').select('*').eq('profile_id', id).maybeSingle();
      setMechanic(m as Mechanic);
      setEdit(e => ({
        ...e,
        full_name: p.full_name, phone: p.phone ?? '',
        cpf: m?.cpf ?? '', cnh: m?.cnh ?? '',
        experience_years: m?.experience_years ?? 0,
        hourly_rate: m?.hourly_rate ?? 0,
        pix_key: (m as any)?.pix_key ?? '',
        mech_cep: m?.cep ?? '',
        mech_address: m?.address ?? '',
        mech_address_number: m?.address_number ?? '',
        mech_address_complement: m?.address_complement ?? '',
        mech_birth_date: m?.birth_date ?? '',
        mech_mother_name: m?.mother_name ?? '',
        mech_neighborhood: m?.neighborhood ?? '',
        mech_city: m?.city ?? '',
        mech_state: m?.state ?? '',
        mech_work_reference: m?.work_reference ?? '',
        admin_notes: p.admin_notes ?? '',
      }));
    } else if (p.role === 'workshop') {
      // Pega TODAS as oficinas vinculadas a esse profile (pode ter várias)
      const { data: list } = await supabase
        .from('workshops')
        .select('*')
        .eq('profile_id', id)
        .order('created_at', { ascending: true });
      const all = (list as Workshop[]) ?? [];
      setWorkshops(all);
      const w = all.find(x => x.id === params.get('oficina')) ?? all[0] ?? null;
      setWorkshop(w);
      setEdit(e => ({
        ...e,
        full_name: p.full_name, phone: p.phone ?? '',
        business_name: w?.business_name ?? '', cnpj: w?.cnpj ?? '',
        address: w?.address ?? '',
        number: w?.number ?? '',
        neighborhood: w?.neighborhood ?? '',
        cep: w?.cep ?? '',
        city: w?.city ?? '', state: w?.state ?? '',
        description: w?.description ?? '',
        lat: w?.lat ?? null, lng: w?.lng ?? null,
        admin_notes: p.admin_notes ?? '',
      }));
    }

    const { data: msgs } = await supabase
      .from('approval_messages')
      .select('*')
      .eq('profile_id', id)
      .order('created_at', { ascending: true });
    setMessages((msgs as ApprovalMessage[]) ?? []);

    setLoading(false);
  }

  /** Troca a oficina sendo editada (quando o perfil tem múltiplas) */
  function selectWorkshop(wid: string) {
    const w = workshops.find(x => x.id === wid);
    if (!w) return;
    setParams({ oficina: w.id }, { replace: true });
    setWorkshop(w);
    setEdit(e => ({
      ...e,
      business_name: w.business_name ?? '', cnpj: w.cnpj ?? '',
      address: w.address ?? '',
      number: w.number ?? '',
      neighborhood: w.neighborhood ?? '',
      cep: w.cep ?? '',
      city: w.city ?? '', state: w.state ?? '',
      description: w.description ?? '',
      lat: w.lat ?? null, lng: w.lng ?? null,
    }));
  }

  async function save() {
    if (!profile) return;
    setBusy(true);

    await supabase.from('profiles').update({
      full_name: edit.full_name.trim(),
      phone:     edit.phone.trim() || null,
      admin_notes: edit.admin_notes.trim() || null,
    }).eq('id', profile.id);

    if (profile.role === 'mechanic' && mechanic) {
      await supabase.from('mechanics').update({
        cpf: edit.cpf.trim(),
        cnh: edit.cnh.trim() || null,
        experience_years: Number(edit.experience_years) || 0,
        hourly_rate: Number(edit.hourly_rate) || 0,
        pix_key: edit.pix_key.trim() || null,
        cep: edit.mech_cep.trim() || null,
        address: edit.mech_address.trim() || null,
        address_number: edit.mech_address_number.trim() || null,
        address_complement: edit.mech_address_complement.trim() || null,
        birth_date: edit.mech_birth_date || null,
        mother_name: edit.mech_mother_name.trim() || null,
        neighborhood: edit.mech_neighborhood.trim() || null,
        city: edit.mech_city.trim() || null,
        state: edit.mech_state.trim().toUpperCase() || null,
        work_reference: edit.mech_work_reference.trim() || null,
      }).eq('id', mechanic.id);
    }

    if (profile.role === 'workshop' && workshop) {
      const current = edit.lat != null && edit.lng != null ? { lat: edit.lat, lng: edit.lng } : null;
      const point = await pointToSave(edit, current, pointFor.current);
      const { error } = await supabase.from('workshops').update({
        business_name: edit.business_name.trim(),
        cnpj:    edit.cnpj.trim(),
        address: edit.address.trim(),
        number:  edit.number.trim() || null,
        neighborhood: edit.neighborhood.trim() || null,
        cep:     edit.cep.trim() || null,
        city:    edit.city.trim(),
        state:   edit.state.trim().toUpperCase(),
        description: edit.description.trim() || null,
        lat:     point?.lat ?? null,
        lng:     point?.lng ?? null,
      }).eq('id', workshop.id);
      if (error) { setBusy(false); alert('Não foi possível salvar a oficina: ' + error.message); return; }
    }

    setBusy(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
    load();
  }

  /** Procura o ponto do endereço que está no formulário; só preenche quando duas fontes confirmam */
  async function findPoint() {
    const key = addressKey(editRef.current);
    setGeoLoading(true);
    const r = await locateWorkshop(editRef.current);
    setGeoLoading(false);
    if (addressKey(editRef.current) !== key) return; // trocou de oficina ou de endereço no meio
    setGeoState({ key, result: r });
    if (r.status === 'sure') {
      pointFor.current = key;
      setEdit(e => ({ ...e, lat: r.point.lat, lng: r.point.lng }));
    }
  }

  /** Ponto escolhido pelo admin (arrastou o pino, colou ou aceitou a sugestão) */
  function pickPoint(p: Point) {
    pointFor.current = addressKey(editRef.current);
    setGeoState(null);
    setEdit(e => ({ ...e, lat: p.lat, lng: p.lng }));
  }

  /** Aceita colar "-23.55, -46.63", como o Google Maps copia */
  function typePoint(axis: 'lat' | 'lng', text: string) {
    const pair = text.match(/^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/);
    if (pair) { pickPoint({ lat: Number(pair[1]), lng: Number(pair[2]) }); return; }
    const n = text.trim() ? Number(text) : null;
    if (n !== null && !Number.isFinite(n)) return;
    pointFor.current = addressKey(editRef.current);
    setGeoState(null);
    setEdit(e => ({ ...e, [axis]: n }));
  }

  async function saveEmail() {
    if (!profile || !emailDraft.trim()) return;
    setBusy(true);
    setEmailMsg(null);
    const { data, error } = await supabase.functions.invoke('admin-update-user-email', {
      body: { profile_id: profile.id, new_email: emailDraft.trim() },
    });
    setBusy(false);
    if (error || data?.error) {
      setEmailMsg({ text: data?.error ?? error?.message ?? 'Erro ao alterar email', ok: false });
      return;
    }
    setUserEmail(emailDraft.trim());
    setEmailEditing(false);
    setEmailMsg({ text: 'Email alterado com sucesso', ok: true });
    setTimeout(() => setEmailMsg(null), 4000);
  }

  async function changeStatus(status: ProfileStatus) {
    if (!profile) return;
    const previous = profile.status;
    setBusy(true);
    await supabase.from('profiles').update({ status }).eq('id', profile.id);

    // Decisão final: registra no histórico e avisa por email, igual à tela de Aprovações
    if ((status === 'approved' || status === 'rejected') && status !== previous) {
      const { data: { user } } = await supabase.auth.getUser();
      const content = status === 'approved' ? 'cadastro aprovado' : 'cadastro rejeitado';
      await supabase.from('approval_messages').insert({
        profile_id: profile.id, sender_id: user?.id, sender_role: 'admin', kind: 'status_change', content,
      });
      void sendApprovalEmail(profile.id, content, 'status_change', status);
    }

    // Movimento interno da fila: fica no histórico (é o que define a aba em Aprovações), sem avisar a pessoa
    if (status === 'under_review') {
      const { data: { user } } = await supabase.auth.getUser();
      await supabase.from('approval_messages').insert({
        profile_id: profile.id, sender_id: user?.id, sender_role: 'admin', kind: 'note', content: MOVE_NOTE.under_review,
      });
    }

    if (status === 'approved' && profile.role === 'workshop') {
      const pending = await fillMissingLocations(profile.id);
      if (pending.length) alert(pendingLocationText(pending));
    }

    setBusy(false);
    load();
  }

  async function tornarEmbaixador() {
    if (!mechanic) return;
    setAmbBusy(true);
    const { error } = await supabase.rpc('tornar_embaixador', { p_mechanic_id: mechanic.id });
    setAmbBusy(false);
    if (error) { alert('Erro ao tornar embaixador: ' + error.message); return; }
    load();
  }

  async function revogarEmbaixador() {
    if (!mechanic) return;
    if (!confirm('Revogar o status de embaixador? Comissões já registradas continuam valendo.')) return;
    setAmbBusy(true);
    const { error } = await supabase.rpc('revogar_embaixador', { p_mechanic_id: mechanic.id });
    setAmbBusy(false);
    if (error) { alert('Erro: ' + error.message); return; }
    load();
  }

  async function copiarLink() {
    if (!(mechanic as any)?.codigo_indicacao) return;
    const url = `${window.location.origin}/cadastro/mecanico?ref=${(mechanic as any).codigo_indicacao}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      prompt('Copie o link:', url);
    }
  }

  async function deleteUser() {
    if (!profile) return;
    setBusy(true);
    setDeleteErr(null);
    const { data, error } = await supabase.functions.invoke('admin-delete-user', {
      body: { profile_id: profile.id },
    });
    setBusy(false);
    if (error || data?.error) {
      let msg: string = data?.error ?? error?.message ?? 'Erro ao excluir cadastro';
      // Erro da função: o motivo vem no corpo da resposta — o supabase-js só diz "non-2xx"
      const ctx = (error as { context?: Response } | null)?.context;
      if (ctx && typeof ctx.json === 'function') {
        try { const body = await ctx.json(); if (body?.error) msg = body.error; } catch { /* fica a genérica */ }
      }
      setDeleteErr(msg);
      return;
    }
    // Volta pra listagem — o cadastro deixou de existir
    nav('/admin/aprovacoes', { replace: true });
  }

  if (loading) {
    return (
      <AdminLayout>
        <ListSkeleton />
      </AdminLayout>
    );
  }

  if (!profile) {
    return (
      <AdminLayout>
        <EmptyState icon={UserX} title="Cadastro não encontrado"
          action={<Link to="/admin/aprovacoes" className={buttonClass('primary')}>Voltar</Link>} />
      </AdminLayout>
    );
  }

  const isMechanic = profile.role === 'mechanic';

  return (
    <AdminLayout>
      <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => nav(-1)} className="-ml-3 mb-2">Voltar</Button>

      {/* Cabeçalho */}
      <div className="flex items-start justify-between gap-3 mb-5 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="inline-flex items-center gap-1.5 text-ofc-caption text-ofc-text-2">
              {isMechanic ? <Wrench className="w-3.5 h-3.5" aria-hidden /> : <Building2 className="w-3.5 h-3.5" aria-hidden />}
              {isMechanic ? 'Mecânico' : 'Oficina'}
            </span>
            <StatusTag status={queue ?? profile.status} />
          </div>
          <h1 className="text-ofc-title font-bold break-words">
            {workshop?.business_name ?? profile.full_name}
          </h1>
          <div className="text-ofc-body text-ofc-text-3">Cadastrado em {new Date(profile.created_at).toLocaleDateString('pt-BR')}</div>
        </div>

        {/* Mudança rápida de situação */}
        <div className="flex gap-2 flex-wrap">
          <Button variant="danger" disabled={busy || profile.status === 'rejected'} onClick={() => changeStatus('rejected')}>Rejeitar</Button>
          <Button disabled={busy || (queue ?? profile.status) === 'under_review'} onClick={() => changeStatus('under_review')}>Em análise</Button>
          <Button variant="primary" icon={Check} disabled={busy || profile.status === 'approved'} onClick={() => changeStatus('approved')}>Aprovar</Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 [&>*]:min-w-0">
        {/* ── Coluna 1: dados editáveis ── */}
        <div className="space-y-5">
          <div className="card space-y-4">
            <h3 className="text-sm font-bold text-ofc-text-2 uppercase tracking-wider">Dados pessoais</h3>
            <Field label="Nome completo">
              <input className="input" value={edit.full_name} onChange={e => setEdit(s => ({ ...s, full_name: e.target.value }))} />
            </Field>
            <Field label="Telefone / WhatsApp">
              <input className="input" value={edit.phone} onChange={e => setEdit(s => ({ ...s, phone: e.target.value }))} />
            </Field>

            {/* Email — usa edge function pra atualizar */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-ofc-text-3 uppercase tracking-wider">
                  E-mail (login e notificações)
                </label>
                {!emailEditing && userEmail && (
                  <button
                    onClick={() => { setEmailEditing(true); setEmailMsg(null); }}
                    className="text-xs text-ofc-info hover:underline font-semibold"
                  >
                    Alterar
                  </button>
                )}
              </div>
              {!emailEditing ? (
                <div className="bg-ofc-muted/60 border border-ofc-line rounded-ofc px-3 py-2.5 text-sm font-mono text-ofc-text-2 break-all">
                  {userEmail || '— (carregando)'}
                </div>
              ) : (
                <div className="space-y-2">
                  <input
                    className="input text-sm"
                    type="email"
                    value={emailDraft}
                    onChange={e => setEmailDraft(e.target.value)}
                    placeholder="email@dominio.com"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={() => { setEmailEditing(false); setEmailDraft(userEmail); setEmailMsg(null); }}
                      className="btn-ghost flex-1 text-sm py-2"
                    >Cancelar</button>
                    <button
                      onClick={saveEmail}
                      disabled={busy || !emailDraft.trim() || emailDraft === userEmail}
                      className="btn-primary flex-1 text-sm py-2 disabled:opacity-50"
                    >{busy ? 'Salvando…' : 'Salvar email'}</button>
                  </div>
                  <p className="text-[11px] text-ofc-text-3">
                    Mudar o email vai trocar o login do usuário também. Próximos emails de notificação serão enviados pra esse novo endereço.
                  </p>
                </div>
              )}
              {emailMsg && (
                <p className={`text-xs mt-1.5 font-semibold ${emailMsg.ok ? 'text-ofc-success' : 'text-ofc-danger'}`}>
                  {emailMsg.text}
                </p>
              )}
            </div>
          </div>

          {isMechanic && (
            <div className="card space-y-4">
              <h3 className="text-sm font-bold text-ofc-text-2 uppercase tracking-wider">Dados profissionais</h3>
              <div className="grid grid-cols-2 gap-3">
                <Field label="CPF">
                  <input className="input" value={edit.cpf} onChange={e => setEdit(s => ({ ...s, cpf: e.target.value }))} />
                </Field>
                <Field label="Data de nascimento">
                  <input className="input" type="date" value={edit.mech_birth_date}
                    onChange={e => setEdit(s => ({ ...s, mech_birth_date: e.target.value }))} />
                </Field>
                <div className="col-span-2">
                  <Field label="Nome da mãe">
                    <input className="input" value={edit.mech_mother_name}
                      onChange={e => setEdit(s => ({ ...s, mech_mother_name: e.target.value }))} />
                  </Field>
                </div>
                <Field label="CNH (opcional)">
                  <input className="input" value={edit.cnh} onChange={e => setEdit(s => ({ ...s, cnh: e.target.value }))} />
                </Field>
                <Field label="Anos de experiência">
                  <input className="input" type="number" min={0} max={50}
                    value={edit.experience_years}
                    onChange={e => setEdit(s => ({ ...s, experience_years: Number(e.target.value) }))} />
                </Field>
                <Field label="Valor/hora (R$)">
                  <input className="input" type="number" min={0}
                    value={edit.hourly_rate}
                    onChange={e => setEdit(s => ({ ...s, hourly_rate: Number(e.target.value) }))} />
                </Field>
              </div>
              <Field label="Chave PIX">
                <input className="input" value={edit.pix_key}
                  placeholder="CPF, e-mail, telefone ou chave aleatória"
                  onChange={e => setEdit(s => ({ ...s, pix_key: e.target.value }))} />
              </Field>
              {mechanic?.skills && mechanic.skills.length > 0 && (
                <Field label="Habilidades">
                  <div className="flex flex-wrap gap-1.5 mt-1">
                    {mechanic.skills.map(s => (
                      <span key={s} className="badge bg-ofc-muted text-ofc-text-2">{s}</span>
                    ))}
                  </div>
                </Field>
              )}
              <div className="text-xs text-ofc-text-3 pt-2 border-t border-ofc-line">
                Nota {mechanic?.rating.toFixed(1) ?? '—'} · {mechanic?.total_jobs ?? 0} jobs concluídos
                {mechanic?.id && <LateCancelCount mechanicId={mechanic.id} />}
              </div>
            </div>
          )}

          {isMechanic && (
            <div className="card space-y-4">
              <h3 className="text-sm font-bold text-ofc-text-2 uppercase tracking-wider">Localização e referência</h3>
              <Field label="CEP">
                <input className="input" value={edit.mech_cep}
                  placeholder="00000-000"
                  onChange={e => setEdit(s => ({ ...s, mech_cep: e.target.value }))} />
              </Field>
              <Field label="Rua">
                <input className="input" value={edit.mech_address}
                  onChange={e => setEdit(s => ({ ...s, mech_address: e.target.value }))} />
              </Field>
              <div className="grid grid-cols-[120px_1fr] gap-3">
                <Field label="Número">
                  <input className="input" value={edit.mech_address_number}
                    onChange={e => setEdit(s => ({ ...s, mech_address_number: e.target.value }))} />
                </Field>
                <Field label="Complemento">
                  <input className="input" value={edit.mech_address_complement}
                    onChange={e => setEdit(s => ({ ...s, mech_address_complement: e.target.value }))} />
                </Field>
              </div>
              <Field label="Bairro">
                <input className="input" value={edit.mech_neighborhood}
                  onChange={e => setEdit(s => ({ ...s, mech_neighborhood: e.target.value }))} />
              </Field>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <Field label="Cidade">
                    <input className="input" value={edit.mech_city}
                      onChange={e => setEdit(s => ({ ...s, mech_city: e.target.value }))} />
                  </Field>
                </div>
                <Field label="UF">
                  <input className="input uppercase" maxLength={2} value={edit.mech_state}
                    onChange={e => setEdit(s => ({ ...s, mech_state: e.target.value.toUpperCase() }))} />
                </Field>
              </div>
              <Field label="Referência de trabalho (opcional)">
                <textarea className="input" rows={3} value={edit.mech_work_reference}
                  placeholder="Ex.: Oficina do Zé (11) 99999-9999 · trabalhei 3 anos com injeção eletrônica"
                  onChange={e => setEdit(s => ({ ...s, mech_work_reference: e.target.value }))} />
              </Field>
            </div>
          )}

          {isMechanic && mechanic && (
            <EmbaixadorCard
              mechanic={mechanic as any}
              busy={ambBusy}
              copied={copied}
              onTornar={tornarEmbaixador}
              onRevogar={revogarEmbaixador}
              onCopiar={copiarLink}
            />
          )}

          {!isMechanic && workshops.length > 1 && (
            <div className="card space-y-2">
              <h3 className="text-sm font-bold text-ofc-text-2 uppercase tracking-wider">
                Este cadastro tem {workshops.length} oficinas
              </h3>
              <p className="text-xs text-ofc-text-2">
                Escolha qual oficina quer editar. As alterações só valem pra selecionada.
              </p>
              <select
                className="input"
                value={workshop?.id ?? ''}
                onChange={e => selectWorkshop(e.target.value)}
              >
                {workshops.map(w => (
                  <option key={w.id} value={w.id}>
                    {w.business_name || '(sem nome)'} — {w.cnpj || 'sem CNPJ'}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!isMechanic && (
            <div className="card space-y-4">
              <h3 className="text-sm font-bold text-ofc-text-2 uppercase tracking-wider">Dados da oficina</h3>
              <Field label="Razão social">
                <input className="input" value={edit.business_name} onChange={e => setEdit(s => ({ ...s, business_name: e.target.value }))} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="CNPJ">
                  <input className="input" value={edit.cnpj} onChange={e => setEdit(s => ({ ...s, cnpj: e.target.value }))} />
                </Field>
                <Field label="CEP">
                  <input className="input" value={edit.cep}
                    placeholder="00000-000"
                    onChange={e => setEdit(s => ({ ...s, cep: e.target.value }))} />
                </Field>
              </div>
              <div className="grid grid-cols-[1fr_120px] gap-3">
                <Field label="Rua / Avenida">
                  <input className="input" value={edit.address} onChange={e => setEdit(s => ({ ...s, address: e.target.value }))} />
                </Field>
                <Field label="Número">
                  <input className="input" value={edit.number} onChange={e => setEdit(s => ({ ...s, number: e.target.value }))} />
                </Field>
              </div>
              <Field label="Bairro">
                <input className="input" value={edit.neighborhood} onChange={e => setEdit(s => ({ ...s, neighborhood: e.target.value }))} />
              </Field>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <Field label="Cidade">
                    <input className="input" value={edit.city} onChange={e => setEdit(s => ({ ...s, city: e.target.value }))} />
                  </Field>
                </div>
                <Field label="UF">
                  <input className="input uppercase" maxLength={2} value={edit.state} onChange={e => setEdit(s => ({ ...s, state: e.target.value.toUpperCase() }))} />
                </Field>
              </div>
              <Field label="Sobre">
                <textarea className="input" rows={3} value={edit.description} onChange={e => setEdit(s => ({ ...s, description: e.target.value }))} />
              </Field>
              <div className="text-xs text-ofc-text-3 pt-2 border-t border-ofc-line">
                Nota {workshop?.rating.toFixed(1) ?? '—'} · {workshop?.total_jobs ?? 0} jobs concluídos
              </div>
            </div>
          )}

          {/* Localização no mapa — só pra oficinas */}
          {!isMechanic && (
            <div className="card space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-ofc-text-2 uppercase tracking-wider">Localização no mapa</h3>
                <button
                  type="button"
                  onClick={() => void findPoint()}
                  disabled={geoLoading || !edit.address}
                  className="btn-primary !py-1.5 !px-3 text-xs disabled:opacity-60 flex items-center gap-1.5"
                >
                  {geoLoading
                    ? <><div className="h-3 w-3 rounded-full border border-white border-t-transparent animate-spin" /> Localizando…</>
                    : <><MapPin className="w-3.5 h-3.5" aria-hidden /> Localizar endereço</>
                  }
                </button>
              </div>

              <p className="text-xs text-ofc-text-3 leading-relaxed">
                É o ponto que o mecânico usa para chegar na oficina. O sistema procura sozinho e só preenche
                quando duas fontes confirmam o mesmo lugar.
              </p>

              {(() => {
                const point = edit.lat != null && edit.lng != null ? { lat: edit.lat, lng: edit.lng } : null;
                const guess = !point && geo?.status === 'doubt' ? geo.guess : null;
                const stale = !!point && pointFor.current !== addressKey(edit);
                const unsaved = !!point && (point.lat !== workshop?.lat || point.lng !== workshop?.lng);
                const shown = point ?? guess;
                const [tone, Icon, text] =
                  geoLoading ? ['text-ofc-text-2', MapPin, 'Procurando o endereço no mapa…'] as const
                  : geo?.status === 'doubt' ? ['text-ofc-warning', CircleAlert, `Confira o local: ${geo.reason}`] as const
                  : stale ? ['text-ofc-warning', CircleAlert, 'O endereço mudou. Ao salvar, o sistema procura o ponto de novo.'] as const
                  : point && unsaved ? ['text-ofc-success', Check, geo?.status === 'sure'
                      ? 'Local confirmado em duas fontes. Clique em Salvar para gravar.'
                      : 'Ponto escolhido por você. Clique em Salvar para gravar.'] as const
                  : point ? ['text-ofc-success', Check, 'Localização gravada. Aparece no mapa dos mecânicos.'] as const
                  : ['text-ofc-warning', CircleAlert, 'Sem localização. A oficina não aparece no mapa dos mecânicos.'] as const;
                return (
                  <>
                    <div className={`flex items-start gap-1.5 text-xs font-semibold ${tone}`} role="status">
                      <Icon className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden />
                      <span>{text}</span>
                    </div>
                    {shown && (
                      <Suspense fallback={<div className="h-56 rounded-xl bg-ofc-line/40 animate-pulse" />}>
                        <PointMap key={workshop?.id} point={shown} onMove={pickPoint} />
                      </Suspense>
                    )}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                      {guess && (
                        <Button size="sm" onClick={() => pickPoint(guess)}>O ponto está certo, usar</Button>
                      )}
                      {shown && <span className="text-ofc-text-3">Se estiver fora do lugar, arraste o pino.</span>}
                      <a
                        className="font-semibold text-ofc-text-2 underline underline-offset-2"
                        target="_blank" rel="noreferrer"
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                          [edit.address, edit.number, edit.neighborhood, edit.city, edit.state, edit.cep].filter(Boolean).join(', '))}`}
                      >
                        Ver o endereço no Google Maps
                      </a>
                    </div>
                  </>
                );
              })()}

              <div className="grid grid-cols-2 gap-3">
                <Field label="Latitude">
                  <input className="input font-mono text-sm" inputMode="text" placeholder="-23.5505"
                    key={`lat${edit.lat ?? ''}`} defaultValue={edit.lat ?? ''}
                    onBlur={e => { if (e.target.value !== String(edit.lat ?? '')) typePoint('lat', e.target.value); }} />
                </Field>
                <Field label="Longitude">
                  <input className="input font-mono text-sm" inputMode="text" placeholder="-46.6333"
                    key={`lng${edit.lng ?? ''}`} defaultValue={edit.lng ?? ''}
                    onBlur={e => { if (e.target.value !== String(edit.lng ?? '')) typePoint('lng', e.target.value); }} />
                </Field>
              </div>
            </div>
          )}

          <div className="card space-y-2">
            <h3 className="text-sm font-bold text-ofc-text-2 uppercase tracking-wider">Notas internas</h3>
            <textarea
              className="input text-sm resize-none"
              rows={3}
              placeholder="Anotações privadas sobre o cadastro…"
              value={edit.admin_notes}
              onChange={e => setEdit(s => ({ ...s, admin_notes: e.target.value }))}
            />
            <p className="text-[11px] text-ofc-text-3">Somente o admin vê estas notas.</p>
          </div>

          <button onClick={save} disabled={busy} className="btn-primary w-full btn-lg">
            {busy ? 'Salvando…' : 'Salvar alterações'}
          </button>
          {saved && (
            <p className="text-center text-ofc-success text-sm font-semibold">Alterações salvas com sucesso</p>
          )}

          {/* Zona de perigo */}
          <div className="card space-y-3 mt-6">
            <div>
              <h3 className="text-sm font-bold text-ofc-danger uppercase tracking-wider">Zona de perigo</h3>
              <p className="text-xs text-ofc-text-3 mt-1">
                Excluir apaga o cadastro para sempre — sem opção de restaurar.
                Só use se for realmente pra sumir com essa conta.
              </p>
            </div>
            <button
              type="button"
              onClick={() => { setDeleteOpen(true); setDeleteConfirm(''); setDeleteErr(null); }}
              disabled={busy}
              className="btn-ghost w-full border border-ofc-danger/30 text-ofc-danger hover:bg-ofc-danger/10 disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" aria-hidden /> Excluir cadastro definitivamente
            </button>
          </div>
        </div>

        {/* ── Coluna 2: histórico ── */}
        <div className="space-y-5">
          <div className="card">
            <h3 className="text-sm font-bold text-ofc-text-2 uppercase tracking-wider mb-3">
              Histórico ({messages.length})
            </h3>
            {messages.length === 0 ? (
              <p className="text-sm text-ofc-text-3 text-center py-6">Nenhuma mensagem ainda.</p>
            ) : (
              <div className="space-y-2 max-h-[600px] overflow-y-auto">
                {messages.map(m => {
                  const reqStates: Record<string, boolean> = {};
                  if (m.kind === 'request_documents') {
                    const reqTime = new Date(m.created_at).getTime();
                    reqStates[m.id] = messages.some(r =>
                      r.kind === 'reply' && r.sender_role === 'user' &&
                      new Date(r.created_at).getTime() > reqTime
                    );
                  }
                  return (
                    <ApprovalMessageItem
                      key={m.id}
                      message={m}
                      resolved={m.kind === 'request_documents' ? reqStates[m.id] : undefined}
                    />
                  );
                })}
              </div>
            )}
            <div className="mt-4 pt-3 border-t border-ofc-line">
              <Link to="/admin/aprovacoes" className="btn-secondary w-full text-sm text-center block">
                Gerenciar aprovações (mensagens, docs, etc)
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Modal de confirmação de exclusão */}
      {deleteOpen && profile && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setDeleteOpen(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-ofc-surface rounded-ofc-card max-w-md w-full p-6 space-y-4">
            <div>
              <h3 className="text-lg font-bold text-ofc-danger">Excluir cadastro definitivamente</h3>
              <p className="text-sm text-ofc-text-2 mt-2 leading-relaxed">
                Você vai apagar o cadastro de <strong>{profile.full_name}</strong> pra sempre.
                Isso remove login, dados, histórico de mensagens e tudo o mais.
                <strong className="text-ofc-danger"> Não tem como restaurar depois.</strong>
              </p>
            </div>
            <div>
              <label className="label">Pra confirmar, digite <span className="font-mono bg-ofc-danger/10 text-ofc-danger px-1.5 py-0.5 rounded">EXCLUIR</span> abaixo:</label>
              <input
                className="input"
                value={deleteConfirm}
                onChange={e => setDeleteConfirm(e.target.value)}
                placeholder="EXCLUIR"
                autoFocus
              />
            </div>
            {deleteErr && <div className="text-sm text-ofc-danger bg-ofc-danger/10 px-3 py-2 rounded-lg">{deleteErr}</div>}
            <div className="flex gap-2">
              <button onClick={() => setDeleteOpen(false)} disabled={busy} className="btn-ghost flex-1">
                Cancelar
              </button>
              <button
                onClick={deleteUser}
                disabled={busy || deleteConfirm !== 'EXCLUIR'}
                className="btn-ghost flex-1 border border-ofc-danger/30 text-ofc-danger hover:bg-ofc-danger/10 disabled:opacity-40"
              >
                {busy ? 'Excluindo…' : 'Excluir pra sempre'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}

/** Cancelamentos por atraso do mecânico (passou do prazo de chegada) */
function LateCancelCount({ mechanicId }: { mechanicId: string }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    supabase.from('jobs').select('id', { count: 'exact', head: true })
      .eq('mechanic_id', mechanicId).eq('mechanic_late_cancel', true)
      .then(({ count: c }) => setCount(c ?? 0));
  }, [mechanicId]);
  return <> · <span className={count > 0 ? 'font-bold text-ofc-danger' : ''}>{count} cancelamento{count === 1 ? '' : 's'} por atraso</span></>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-xs font-semibold text-ofc-text-3 uppercase tracking-wider mb-1 block">{label}</label>
      {children}
    </div>
  );
}

/* ──────────────── Card de Embaixador ──────────────── */

function EmbaixadorCard({
  mechanic, busy, copied, onTornar, onRevogar, onCopiar,
}: {
  mechanic: Mechanic & { is_embaixador?: boolean; codigo_indicacao?: string | null; embaixador_desde?: string | null; embaixador_ate?: string | null };
  busy: boolean;
  copied: boolean;
  onTornar: () => void;
  onRevogar: () => void;
  onCopiar: () => void;
}) {
  const isEmb = !!mechanic.is_embaixador;
  const link  = mechanic.codigo_indicacao
    ? `${window.location.origin}/cadastro/mecanico?ref=${mechanic.codigo_indicacao}`
    : '';

  if (!isEmb) {
    return (
      <div className="card space-y-3">
        <h3 className="text-sm font-bold text-ofc-text-2 uppercase tracking-wider">Programa de Embaixador</h3>
        <p className="text-sm text-ofc-text-2 leading-relaxed">
          Ele ganha <strong>20% da NOSSA comissão</strong> (não do valor do serviço) sobre cada job dos mecânicos que indicar.
        </p>
        <div className="bg-ofc-muted/60 border border-ofc-line rounded-ofc p-3 text-xs text-ofc-text-2 font-mono leading-relaxed">
          <div className="text-[10px] uppercase tracking-widest text-ofc-text-3 font-sans font-bold mb-1">Exemplo</div>
          Serviço <strong>R$ 500</strong> → nossa comissão (20%) <strong>R$ 100</strong> → embaixador (20% dos 100) = <strong className="text-ofc-info">R$ 20</strong>
        </div>
        <p className="text-xs text-ofc-text-3 leading-relaxed">
          Programa dura 12 meses. Ele precisa fazer ≥1 serviço a cada 30 dias pra continuar recebendo. O indicado <strong>nunca</strong> sabe que existe comissão.
        </p>
        <button
          onClick={onTornar}
          disabled={busy}
          className="btn-primary w-full disabled:opacity-50"
        >
          {busy ? 'Gerando…' : 'Tornar embaixador'}
        </button>
      </div>
    );
  }

  return (
    <div className="card space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-ofc-info uppercase tracking-wider">Embaixador ativo</h3>
        <span className="badge badge-brand text-[10px]">Programa de indicação</span>
      </div>

      <div className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <div className="text-[11px] text-ofc-text-3 uppercase tracking-wider mb-0.5">Código</div>
          <div className="font-mono font-bold text-ofc-info">{mechanic.codigo_indicacao}</div>
        </div>
        <div>
          <div className="text-[11px] text-ofc-text-3 uppercase tracking-wider mb-0.5">Programa até</div>
          <div className="font-semibold">
            {mechanic.embaixador_ate
              ? new Date(mechanic.embaixador_ate).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })
              : '—'}
          </div>
        </div>
      </div>

      <div>
        <div className="text-[11px] text-ofc-text-3 uppercase tracking-wider mb-1">Link de indicação</div>
        <div className="flex gap-2">
          <input
            className="input text-xs font-mono flex-1"
            readOnly
            value={link}
            onFocus={e => e.currentTarget.select()}
          />
          <button
            onClick={onCopiar}
            className="btn-primary text-xs !py-2 !px-3 shrink-0"
          >
            {copied ? 'Copiado' : 'Copiar'}
          </button>
        </div>
        <p className="text-[11px] text-ofc-text-3 mt-1.5">
          Mande esse link no WhatsApp dele. Todo mecânico que se cadastrar por aqui fica amarrado a ele.
        </p>
      </div>

      <div className="flex gap-2 pt-2 border-t border-ofc-primary/40">
        <Link to="/admin/embaixadores" className="btn-ghost text-xs flex-1 border border-ofc-primary/40 text-ofc-info">
          Ver painel completo
        </Link>
        <button
          onClick={onRevogar}
          disabled={busy}
          className="btn-ghost text-xs border border-ofc-danger/30 text-ofc-danger disabled:opacity-50"
        >
          Revogar
        </button>
      </div>
    </div>
  );
}
