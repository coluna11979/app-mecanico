import { useEffect, useRef, useState } from 'react';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { ApprovalMessageItem } from '@/components/ApprovalMessageItem';
import { googleMapsLink } from '@/lib/googleLink';
import { dateTimeBR } from '@/lib/relativeTime';
import { ANY_DATE, dateRangeOf, type DateFilterValue } from '@/lib/dateRange';
import { DateFilter } from '@/components/admin/DateFilter';
import { VehicleTypePicker } from '@/components/VehicleTypePicker';
import { VEHICLE_TYPES, vehicleTypeInfo, type VehicleType } from '@/lib/vehicleTypes';
import { NewUserModal } from '@/components/admin/NewUserModal';
import { MechanicVerification } from '@/components/admin/MechanicVerification';
import { sendApprovalEmail } from '@/lib/approvalEmail';
import { getApprovalAttachmentUrl } from '@/lib/approvalAttachments';
import {
  docSlotsFor, docStates, docsSummary, summarizeDocs, type DocSlot, type DocsSummary,
} from '@/lib/signupDocuments';
import type { Profile, Mechanic, Workshop, ApprovalMessage, ProfileStatus, DocType } from '@/types/database';

type Row = Profile & { mechanic?: Mechanic; workshop?: Workshop; docs?: DocsSummary };

/** Texto padrão quando o admin pede de novo UM documento da lista */
const redoTemplate = (label: string) => `Olá! 👋

O documento "${label}" não ficou legível (ou não é o documento certo). Pode enviar de novo pela tela do seu cadastro? Pelo celular dá para tirar a foto na hora.

— Equipe Mecânico App`;

/** Texto padrão quando o admin pede um item opcional que ainda não foi enviado */
const firstRequestTemplate = (label: string) => `Olá! 👋

Para concluir a análise do seu cadastro, pode enviar "${label}" pela tela do seu cadastro? Pelo celular dá para tirar a foto na hora.

— Equipe Mecânico App`;
type TabKey = 'pending' | 'under_review' | 'complete' | 'approved' | 'rejected' | 'awaiting_region';
/** Abas que olham os cadastros ainda em análise (pending/under_review), separados por documentos */
const REVIEW_TABS: TabKey[] = ['pending', 'under_review', 'complete'];
type RoleFilter = 'all' | 'mechanic' | 'workshop';
type NicheFilter = 'all' | VehicleType;

const vehicleTypesOf = (r: Row): string[] => r.mechanic?.vehicle_types ?? r.workshop?.vehicle_types ?? [];

const TABS: { key: TabKey; label: string; emoji: string; color: string }[] = [
  { key: 'pending',         label: 'Novos',             emoji: '🆕', color: 'text-brand-600 bg-brand-50' },
  { key: 'under_review',    label: 'Em análise',        emoji: '🔍', color: 'text-pending-600 bg-pending-500/10' },
  { key: 'complete',        label: 'Concluídos',        emoji: '📎', color: 'text-signal-600 bg-signal-500/10' },
  { key: 'approved',        label: 'Aprovados',         emoji: '✅', color: 'text-signal-600 bg-signal-500/10' },
  { key: 'awaiting_region', label: 'Aguardando região', emoji: '📍', color: 'text-steel-600 bg-steel-100' },
  { key: 'rejected',        label: 'Rejeitados',        emoji: '❌', color: 'text-alert-600 bg-alert-500/10' },
];

/** Texto padrão da solicitação de docs — o admin pode editar antes de enviar. */
const REQUEST_DOCS_TEMPLATE = `Olá! 👋

Pra darmos continuidade ao seu cadastro, por favor envie as fotos de:

📄 CNH OU RG (frente e verso — qualquer um dos dois serve)
🏠 Comprovante de endereço atual (conta de luz, água, internet ou gás dos últimos 90 dias)

É só anexar os arquivos aqui mesmo nesta tela. Assim que recebermos, voltamos a te avisar por aqui.

— Equipe Mecânico App`;

/** Texto padrão da solicitação de docs para OFICINAS — o admin pode editar antes de enviar. */
const REQUEST_DOCS_TEMPLATE_WORKSHOP = `Olá! 👋

Pra darmos continuidade ao cadastro da sua oficina, por favor envie as fotos dos documentos abaixo:

✅ CNH ou RG do responsável (frente e verso, qualquer um dos dois serve)
✅ Cartão CNPJ da oficina
✅ Comprovante de endereço atual (conta de luz, água ou internet dos últimos 90 dias)

É só anexar os arquivos aqui mesmo nesta tela. Assim que recebermos, voltamos a te avisar por aqui.

— Equipe Mecânico App`;

/** Texto padrão de recusa por região — o admin pode editar antes de enviar. */
const REGION_REJECTION_TEMPLATE = `Olá!

Agradecemos muito seu interesse em fazer parte do Mecânico App.

No momento, ainda não estamos atendendo a sua região. Estamos expandindo pra novas cidades aos poucos — assim que chegarmos aí, nós mesmos entramos em contato pra reabrir seu cadastro.

Seus dados ficam salvos no sistema. Obrigado pela compreensão!

— Equipe Mecânico App`;

export default function AdminApprovals() {
  const { user } = useAuth();
  const [rows, setRows] = useState<Row[]>([]);
  const [counts, setCounts] = useState<Record<TabKey, number>>({ pending: 0, under_review: 0, complete: 0, approved: 0, rejected: 0, awaiting_region: 0 });
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [search, setSearch] = useState('');
  const [nicheFilter, setNicheFilter] = useState<NicheFilter>('all');
  const [dateFilter, setDateFilter] = useState<DateFilterValue>(ANY_DATE);
  const [tab, setTab] = useState<TabKey>('pending');
  const [loading, setLoading] = useState(true);
  const [opened, setOpened] = useState<Row | null>(null);
  const [newUserOpen, setNewUserOpen] = useState(false);

  const range = dateRangeOf(dateFilter);
  useEffect(() => { load(); }, [tab, roleFilter, range.start, range.end]);

  // Só a busca mais recente vale (trocar o filtro rápido não deixa resultado antigo na tela)
  const loadId = useRef(0);

  async function load() {
    const myId = ++loadId.current;
    setLoading(true);

    // Lista de profile_ids que realmente são DONOS de oficina.
    // Funcionários cadastrados via "Acesso Equipe" (fluxo workshop_members)
    // tambem nascem com role='workshop' mas NAO tem workshop propria — eles
    // nao sao cadastros de oficina pro admin aprovar, entao filtra fora.
    const { data: ownerRows } = await supabase.from('workshops').select('profile_id');
    const workshopOwnerIds = (ownerRows ?? []).map(r => r.profile_id as string);
    // Limite do PostgREST pra IN(): usamos o array como filtro; pra 1000+ ids
    // teria que paginar, mas por enquanto a plataforma tem poucas oficinas.
    const hasOwners = workshopOwnerIds.length > 0;

    // Perfis de um ou mais status, respeitando o filtro de tipo (sem funcionários de oficina)
    async function fetchProfiles(statuses: string[]): Promise<Profile[]> {
      let q = supabase
        .from('profiles')
        .select('*')
        .in('status', statuses)
        .neq('role', 'admin')
        .order('created_at', { ascending: false });
      if (range.start) q = q.gte('created_at', range.start);
      if (range.end) q = q.lt('created_at', range.end);
      if (roleFilter === 'mechanic') {
        q = q.eq('role', 'mechanic');
      } else if (roleFilter === 'workshop') {
        q = hasOwners
          ? q.eq('role', 'workshop').in('id', workshopOwnerIds)
          : q.eq('id', '00000000-0000-0000-0000-000000000000'); // nunca bate
      }
      const { data } = await q;
      return ((data ?? []) as Profile[]).filter(p =>
        p.role === 'mechanic' ||
        (p.role === 'workshop' && workshopOwnerIds.includes(p.id))
      );
    }

    // Documentos da lista "Finalize seu cadastro" de cada perfil
    async function docsFor(ps: Profile[]): Promise<Record<string, DocsSummary>> {
      const out: Record<string, DocsSummary> = {};
      if (ps.length === 0) return out;
      const { data: docMsgs } = await supabase
        .from('approval_messages')
        .select('id, profile_id, doc_type, sender_role, kind, content, attachment_path, created_at')
        .in('profile_id', ps.map(p => p.id))
        .not('doc_type', 'is', null);
      const byProfile: Record<string, ApprovalMessage[]> = {};
      for (const m of (docMsgs ?? []) as ApprovalMessage[]) (byProfile[m.profile_id] ??= []).push(m);
      for (const p of ps) {
        out[p.id] = summarizeDocs(p.role === 'workshop' ? 'workshop' : 'mechanic', byProfile[p.id] ?? []);
      }
      return out;
    }

    // Cadastros em análise: quem já mandou todos os documentos vai para "Concluídos";
    // o resto fica em "Novos" ou "Em análise" conforme o status.
    const reviewProfiles = await fetchProfiles(['pending', 'under_review']);
    const reviewDocs = await docsFor(reviewProfiles);
    const reviewTabOf = (p: Profile): TabKey =>
      reviewDocs[p.id]?.complete ? 'complete' : (p.status as TabKey);

    // Contagens das outras abas (respeitando os filtros de tipo e data, pra bater com a lista)
    const countByRole = (status: TabKey, role: 'mechanic' | 'workshop') => {
      let q = supabase.from('profiles').select('id', { count: 'exact', head: true })
        .eq('status', status).eq('role', role);
      if (range.start) q = q.gte('created_at', range.start);
      if (range.end) q = q.lt('created_at', range.end);
      return q;
    };
    const countsPromises = TABS.filter(t => !REVIEW_TABS.includes(t.key)).map(async (t) => {
      let total = 0;

      if (roleFilter === 'all' || roleFilter === 'mechanic') {
        const { count } = await countByRole(t.key, 'mechanic');
        total += count ?? 0;
      }
      if ((roleFilter === 'all' || roleFilter === 'workshop') && hasOwners) {
        const { count } = await countByRole(t.key, 'workshop').in('id', workshopOwnerIds);
        total += count ?? 0;
      }

      return [t.key, total] as const;
    });
    const allCounts = Object.fromEntries(await Promise.all(countsPromises)) as Record<TabKey, number>;
    for (const k of REVIEW_TABS) allCounts[k] = reviewProfiles.filter(p => reviewTabOf(p) === k).length;
    if (myId !== loadId.current) return;
    setCounts(allCounts);

    // Linhas da aba selecionada
    let tabProfiles: Profile[];
    let tabDocs: Record<string, DocsSummary>;
    if (REVIEW_TABS.includes(tab)) {
      tabProfiles = reviewProfiles.filter(p => reviewTabOf(p) === tab);
      tabDocs = reviewDocs;
    } else {
      tabProfiles = await fetchProfiles([tab]);
      tabDocs = await docsFor(tabProfiles);
    }

    const result: Row[] = [];
    for (const p of tabProfiles) {
      const row: Row = { ...p, docs: tabDocs[p.id] };
      if (p.role === 'mechanic') {
        const { data } = await supabase.from('mechanics').select('*').eq('profile_id', p.id).maybeSingle();
        row.mechanic = data as Mechanic;
      } else if (p.role === 'workshop') {
        const { data } = await supabase.from('workshops').select('*').eq('profile_id', p.id).maybeSingle();
        row.workshop = data as Workshop;
      }
      result.push(row);
    }

    if (myId !== loadId.current) return;
    setRows(result);
    setLoading(false);
  }

  return (
    <AdminLayout>
      <div className="flex items-start justify-between gap-3 mb-2">
        <h1 className="text-2xl lg:text-3xl font-bold tracking-tight">Cadastros</h1>
        <button onClick={() => setNewUserOpen(true)} className="btn-primary text-sm whitespace-nowrap">
          ➕ Novo cadastro
        </button>
      </div>
      <p className="text-steel-500 text-sm mb-6">Analise, solicite documentos e aprove os cadastros de mecânicos e oficinas.</p>

      {/* Tabs */}
      <div className="flex gap-1 bg-steel-100 rounded-2xl p-1 mb-4 overflow-x-auto">
        {TABS.map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`flex-1 min-w-fit px-4 py-2.5 rounded-xl text-sm font-bold transition flex items-center justify-center gap-2 whitespace-nowrap ${
              tab === t.key
                ? 'bg-white shadow text-steel-900'
                : 'text-steel-500 hover:text-steel-700'
            }`}
          >
            <span>{t.emoji}</span>
            <span>{t.label}</span>
            {counts[t.key] > 0 && (
              <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${t.color}`}>
                {counts[t.key]}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Filtros: tipo + busca */}
      <div className="flex flex-col sm:flex-row gap-2 mb-6">
        <div className="flex gap-1 bg-steel-100 rounded-xl p-1">
          {(['all','mechanic','workshop'] as RoleFilter[]).map(r => (
            <button
              key={r}
              onClick={() => setRoleFilter(r)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                roleFilter === r
                  ? 'bg-white shadow text-steel-900'
                  : 'text-steel-500 hover:text-steel-700'
              }`}
            >
              {r === 'all' ? 'Todos' : r === 'mechanic' ? '🔧 Mecânicos' : '🏪 Oficinas'}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Buscar por nome, cidade, bairro, CEP ou CPF…"
          className="input text-sm flex-1"
        />
      </div>

      {/* Filtro por nicho de veículo (vale para a aba aberta) */}
      <div className="flex gap-1 flex-wrap mb-6 -mt-3">
        {(['all', ...VEHICLE_TYPES.map(v => v.key)] as NicheFilter[]).map(k => {
          const info = k === 'all' ? null : vehicleTypeInfo(k);
          return (
            <button
              key={k}
              onClick={() => setNicheFilter(k)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap border ${
                nicheFilter === k
                  ? 'bg-steel-900 text-white border-steel-900'
                  : 'bg-white text-steel-600 border-steel-200 hover:border-steel-400'
              }`}
            >
              {info ? `${info.emoji} ${info.short}` : 'Todos os veículos'}
            </button>
          );
        })}
      </div>

      <DateFilter value={dateFilter} onChange={setDateFilter} className="mb-6 -mt-3" />

      {(() => {
        const q = search.trim().toLowerCase();
        const byNiche = nicheFilter === 'all' ? rows : rows.filter(r => vehicleTypesOf(r).includes(nicheFilter));
        const filtered = !q ? byNiche : byNiche.filter(r => {
          const hay = [
            r.full_name,
            r.mechanic?.city, r.mechanic?.neighborhood, r.mechanic?.cep, r.mechanic?.state, r.mechanic?.cpf,
            r.workshop?.city, r.workshop?.neighborhood, r.workshop?.cep, r.workshop?.state,
            r.workshop?.business_name, r.workshop?.cnpj,
          ].filter(Boolean).join(' ').toLowerCase();
          return hay.includes(q);
        });

        if (loading) {
          return (
            <div className="space-y-3">
              {[1,2,3].map(i => <div key={i} className="card h-28 animate-pulse bg-steel-100" />)}
            </div>
          );
        }
        if (filtered.length === 0) {
          const emptyLabel = q
            ? `Nenhum resultado pra "${search}"`
            : `Nenhum cadastro ${TABS.find(t => t.key === tab)?.label.toLowerCase()}${range.start || range.end ? ' na data escolhida' : ''}`;
          return (
            <div className="card text-center py-16 text-steel-500">
              <div className="text-4xl mb-3">{TABS.find(t => t.key === tab)?.emoji}</div>
              <div className="font-semibold">{emptyLabel}</div>
            </div>
          );
        }
        return (
          <div className="space-y-3">
            {filtered.map(r => (
              <RowCard key={r.id} row={r} onOpen={() => setOpened(r)} />
            ))}
          </div>
        );
      })()}

      {/* Drawer de detalhes / ações */}
      {opened && user && (
        <ApprovalDrawer
          row={opened}
          adminId={user.id}
          onClose={() => setOpened(null)}
          onChanged={() => { setOpened(null); load(); }}
        />
      )}

      {/* Modal de novo cadastro (trabalho de campo) */}
      {newUserOpen && (
        <NewUserModal
          onClose={() => setNewUserOpen(false)}
          onCreated={() => { setNewUserOpen(false); load(); }}
        />
      )}
    </AdminLayout>
  );
}

/* ──────────────── RowCard ──────────────── */

function RowCard({ row, onOpen }: { row: Row; onOpen: () => void }) {
  const statusLabel: Record<ProfileStatus, string> = {
    pending: '🆕 Novo',
    under_review: '🔍 Em análise',
    approved: '✅ Aprovado',
    rejected: '❌ Rejeitado',
    awaiting_region: '📍 Aguardando região',
  };
  const statusColor: Record<ProfileStatus, string> = {
    pending: 'bg-brand-50 text-brand-700',
    under_review: 'bg-pending-500/10 text-pending-700',
    approved: 'bg-signal-500/10 text-signal-700',
    rejected: 'bg-alert-500/10 text-alert-700',
    awaiting_region: 'bg-steel-100 text-steel-700',
  };

  return (
    <button
      onClick={onOpen}
      className="card w-full text-left hover:shadow-md transition active:scale-[0.99]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1.5 flex-wrap">
            <span className={`badge text-xs ${row.role === 'mechanic' ? 'badge-brand' : 'bg-steel-200 text-steel-700'}`}>
              {row.role === 'mechanic' ? '🔧 Mecânico' : '🏪 Oficina'}
            </span>
            <span className={`text-xs font-bold rounded-full px-2.5 py-0.5 ${statusColor[row.status]}`}>
              {statusLabel[row.status]}
            </span>
            {row.docs && (row.status === 'pending' || row.status === 'under_review') && <DocsBadge docs={row.docs} />}
            {/* Nicho: carro é o padrão, então só destaca os outros */}
            {vehicleTypesOf(row).filter(k => k !== 'carros').map(k => {
              const info = vehicleTypeInfo(k);
              return info && (
                <span key={k} className="text-xs font-bold rounded-full px-2.5 py-0.5 bg-steel-900 text-white">
                  {info.emoji} {info.short}
                </span>
              );
            })}
          </div>
          <h3 className="font-bold text-steel-900 truncate">
            {row.workshop?.business_name ?? row.full_name}
          </h3>
          <div className="text-sm text-steel-500 mt-0.5 truncate">
            {row.role === 'workshop' && row.workshop?.cnpj && `CNPJ ${row.workshop.cnpj} · `}
            {row.role === 'mechanic' && row.mechanic?.cpf && `CPF ${row.mechanic.cpf} · `}
            {row.phone}
          </div>
          <div className="text-xs text-steel-400 mt-0.5">
            Cadastrado em {dateTimeBR(row.created_at)}
          </div>
        </div>
        <span className="text-steel-400 text-xl shrink-0">→</span>
      </div>
    </button>
  );
}

function DocsBadge({ docs }: { docs: DocsSummary }) {
  const [cls, text] =
    docs.complete       ? ['bg-signal-500/10 text-signal-700', '📎 Documentos completos'] :
    docs.rejected > 0   ? ['bg-alert-500/10 text-alert-700', `📎 ${docs.rejected} para reenviar`] :
    docs.done > 0       ? ['bg-pending-500/10 text-pending-700', `📎 ${docs.done} de ${docs.total} documentos`] :
                          ['bg-steel-100 text-steel-500', '📎 Sem documentos'];
  return <span className={`text-xs font-bold rounded-full px-2.5 py-0.5 ${cls}`}>{text}</span>;
}

/* ──────────────── Drawer de detalhes + ações ──────────────── */

function ApprovalDrawer({
  row, adminId, onClose, onChanged,
}: {
  row: Row;
  adminId: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [messages, setMessages] = useState<ApprovalMessage[]>([]);
  const [adminNotes, setAdminNotes] = useState(row.admin_notes ?? '');
  const [userEmail, setUserEmail] = useState<string>('');
  const [busy, setBusy] = useState<string | null>(null);

  // Nicho de veículos — o admin corrige aqui (salva na hora)
  const [vehicleTypes, setVehicleTypes] = useState<VehicleType[]>(vehicleTypesOf(row) as VehicleType[]);
  async function saveVehicleTypes(v: VehicleType[]) {
    const prev = vehicleTypes;
    setVehicleTypes(v);
    const table = row.role === 'mechanic' ? 'mechanics' : 'workshops';
    const { error } = await supabase.from(table).update({ vehicle_types: v }).eq('profile_id', row.id);
    if (error) { setVehicleTypes(prev); alert('Não foi possível salvar os veículos: ' + error.message); return; }
    if (row.mechanic) row.mechanic.vehicle_types = v;
    if (row.workshop) row.workshop.vehicle_types = v;
  }

  // Modal de solicitação de documentos ('' = pedido geral; um tipo = pede de novo só aquele)
  const [reqOpen, setReqOpen] = useState(false);
  const [reqText, setReqText] = useState('');
  const [reqDocType, setReqDocType] = useState<DocType | ''>('');

  // Modal de rejeição
  const [rejOpen, setRejOpen] = useState(false);
  const [rejText, setRejText] = useState('');

  // Modal: fora da região atendida
  const [regionOpen, setRegionOpen] = useState(false);
  const [regionText, setRegionText] = useState('');

  useEffect(() => { loadMessages(); loadEmail(); }, [row.id]);

  async function loadMessages() {
    const { data } = await supabase
      .from('approval_messages')
      .select('*')
      .eq('profile_id', row.id)
      .order('created_at', { ascending: true });
    setMessages((data as ApprovalMessage[]) ?? []);
  }

  async function loadEmail() {
    const { data } = await supabase.rpc('admin_get_user_email', { target_profile_id: row.id });
    setUserEmail((data as string) ?? '');
  }

  async function changeStatus(status: ProfileStatus, message?: string) {
    setBusy(status);
    await supabase.from('profiles').update({ status }).eq('id', row.id);

    // Registra no histórico
    const labels: Record<ProfileStatus, string> = {
      pending:         'cadastro reaberto como pendente',
      under_review:    'cadastro marcado como em análise',
      approved:        'cadastro aprovado',
      rejected:        'cadastro rejeitado',
      awaiting_region: 'cadastro em espera — região ainda não atendida',
    };
    const content = message
      ? `${labels[status]} — ${message}`
      : labels[status];

    const isFinalDecision = status === 'rejected' || status === 'approved' || status === 'awaiting_region';
    const kind = isFinalDecision ? 'status_change' : 'note';

    await supabase.from('approval_messages').insert({
      profile_id: row.id,
      sender_id: adminId,
      sender_role: 'admin',
      kind,
      content,
    });

    // Notifica o cadastrado quando a decisão exige resposta/retorno dele —
    // aprovado, rejeitado ou em espera por região. "Em análise" e "reaberto"
    // sao movimentos internos da fila do admin e nao viram email.
    // O template HTML especifico so existe pra approved/rejected; awaiting_region
    // usa o template generico (conteudo amigavel ja vem no proprio content).
    if (isFinalDecision) {
      const template = status === 'approved' || status === 'rejected' ? status : undefined;
      void sendApprovalEmail(row.id, content, kind, template);
    }

    setBusy(null);
    onChanged();
  }

  async function rejectByRegion() {
    if (!regionText.trim()) return;
    // Marca como awaiting_region (fila separada de rejeitados): grava histórico
    // e manda email amigável avisando que entraremos em contato quando a região abrir.
    await changeStatus('awaiting_region', regionText.trim());
    setRegionOpen(false);
    setRegionText('');
  }

  async function requestDocuments() {
    if (!reqText.trim()) return;
    setBusy('req_docs');
    const content = reqText.trim();
    // Marca como em análise + manda mensagem
    await supabase.from('profiles').update({ status: 'under_review' }).eq('id', row.id);
    await supabase.from('approval_messages').insert({
      profile_id: row.id,
      sender_id: adminId,
      sender_role: 'admin',
      kind: 'request_documents',
      content,
      // Documento específico: ele volta como "precisa enviar de novo" na lista do cadastrado
      doc_type: reqDocType || null,
    });
    // Dispara email
    void sendApprovalEmail(row.id, content, 'request_documents');
    setBusy(null);
    setReqOpen(false);
    setReqText('');
    setReqDocType('');
    onChanged();
  }

  /* Documentos da lista "Finalize seu cadastro" */
  const docSlots = docSlotsFor(row.role === 'workshop' ? 'workshop' : 'mechanic');
  const docState = docStates(docSlots, messages);
  const docs = docsSummary(docSlots, docState);
  // Arquivos que chegaram fora da lista (resposta livre ou resposta por e-mail)
  const otherFiles = messages.filter(m => m.sender_role === 'user' && m.attachment_path && !m.doc_type).length;
  const generalTemplate = row.role === 'workshop' ? REQUEST_DOCS_TEMPLATE_WORKSHOP : REQUEST_DOCS_TEMPLATE;
  const isUntouchedTemplate = (t: string) =>
    t === generalTemplate || docSlots.some(s => t === redoTemplate(s.label) || t === firstRequestTemplate(s.label));

  function openRequest(slot?: DocSlot) {
    setReqDocType(slot?.type ?? '');
    setReqText(slot ? redoTemplate(slot.label) : generalTemplate);
    setReqOpen(true);
  }

  /** Item opcional que nunca foi enviado: o texto é um pedido, não um "envie de novo" */
  function openOptional(slot: DocSlot) {
    setReqDocType(slot.type);
    setReqText(firstRequestTemplate(slot.label));
    setReqOpen(true);
  }

  function pickRequestDoc(value: DocType | '') {
    setReqDocType(value);
    // Troca o texto só se o admin ainda não editou a mensagem padrão
    if (isUntouchedTemplate(reqText)) {
      const slot = docSlots.find(s => s.type === value);
      setReqText(!slot ? generalTemplate
        : slot.optional && docState[slot.type].status === 'missing' ? firstRequestTemplate(slot.label)
        : redoTemplate(slot.label));
    }
  }

  function openFile(path: string) {
    // Abre a aba já no clique (senão o navegador bloqueia) e coloca o link assinado depois
    const tab = window.open('', '_blank');
    void getApprovalAttachmentUrl(path).then(url => {
      if (url && tab) tab.location.href = url;
      else tab?.close();
    });
  }

  async function reject() {
    if (!rejText.trim()) return;
    await changeStatus('rejected', rejText.trim());
    setRejOpen(false);
    setRejText('');
  }

  async function saveNotes() {
    setBusy('notes');
    await supabase.from('profiles').update({ admin_notes: adminNotes.trim() || null }).eq('id', row.id);
    setBusy(null);
  }

  /* Calcula quais request_documents foram resolvidas */
  const requestStates: Record<string, boolean> = {};
  for (const m of messages) {
    if (m.kind !== 'request_documents') continue;
    const reqTime = new Date(m.created_at).getTime();
    requestStates[m.id] = messages.some(r =>
      r.kind === 'reply' &&
      r.sender_role === 'user' &&
      // pedido de um documento específico só fecha quando chega aquele documento
      (!m.doc_type || r.doc_type === m.doc_type) &&
      new Date(r.created_at).getTime() > reqTime
    );
  }

  const pendingRequests = Object.entries(requestStates).filter(([_, v]) => !v).length;

  return (
    <div className="fixed inset-0 z-50 bg-steel-900/70 backdrop-blur flex justify-end">
      <div className="bg-white w-full max-w-2xl h-full overflow-y-auto shadow-2xl flex flex-col">
        {/* Header */}
        <div className="sticky top-0 bg-white border-b border-steel-200 px-6 py-4 flex items-center justify-between gap-3 z-10">
          <div className="min-w-0">
            <span className={`badge text-xs ${row.role === 'mechanic' ? 'badge-brand' : 'bg-steel-200 text-steel-700'}`}>
              {row.role === 'mechanic' ? '🔧 Mecânico' : '🏪 Oficina'}
            </span>
            <h2 className="text-xl font-bold mt-1 truncate">
              {row.workshop?.business_name ?? row.full_name}
            </h2>
          </div>
          <button onClick={onClose} className="text-steel-400 hover:text-steel-700 text-2xl shrink-0">✕</button>
        </div>

        <div className="flex-1 px-6 py-5 space-y-6">

          {/* Dados de cadastro */}
          <Section title="Dados pessoais">
            <Field label="Nome">{row.full_name}</Field>
            <Field label="Telefone / WhatsApp">{row.phone || '—'}</Field>
            <Field label="📧 Email">
              {userEmail ? (
                <span className="font-mono text-xs">{userEmail}</span>
              ) : (
                <span className="text-steel-400 italic text-xs">carregando…</span>
              )}
            </Field>
            <Field label="Cadastrado em">
              {new Date(row.created_at).toLocaleString('pt-BR')}
            </Field>
            <p className="text-[11px] text-steel-400 italic pt-1">
              Pra editar email, abra a página completa do cadastro.
            </p>
          </Section>

          <Section title="🚘 Veículos que atende">
            <VehicleTypePicker
              value={vehicleTypes}
              onChange={v => { void saveVehicleTypes(v); }}
            />
            {vehicleTypes.length === 0 && (
              <p className="text-xs text-alert-600 mt-1">Nenhum marcado.</p>
            )}
          </Section>

          {row.mechanic && (
            <Section title="Dados profissionais">
              <Field label="CPF">{row.mechanic.cpf}</Field>
              <Field label="Nascimento">
                {row.mechanic.birth_date
                  ? new Date(row.mechanic.birth_date + 'T12:00:00').toLocaleDateString('pt-BR')
                  : '—'}
              </Field>
              <Field label="Nome da mãe">{row.mechanic.mother_name || '—'}</Field>
              <Field label="CNH">{row.mechanic.cnh || '—'}</Field>
              <Field label="Anos de experiência">{row.mechanic.experience_years} anos</Field>
              <Field label="Valor/hora">R$ {row.mechanic.hourly_rate}/h</Field>
              <Field label="Chave PIX">{(row.mechanic as any).pix_key || '— (não cadastrada)'}</Field>
              {row.mechanic.skills?.length > 0 && (
                <Field label="Habilidades">
                  <div className="flex flex-wrap gap-1.5 mt-1">
                    {row.mechanic.skills.map(s => (
                      <span key={s} className="badge bg-steel-100 text-steel-700 text-xs">{s}</span>
                    ))}
                  </div>
                </Field>
              )}
            </Section>
          )}

          {row.mechanic && (row.mechanic.city || row.mechanic.neighborhood || row.mechanic.cep) && (
            <Section title="📍 Localização (decide se atendemos a região)">
              <Field label="CEP">{row.mechanic.cep || '—'}</Field>
              <Field label="Rua / número">
                {[row.mechanic.address, row.mechanic.address_number].filter(Boolean).join(', ') || '—'}
                {row.mechanic.address_complement ? ` · ${row.mechanic.address_complement}` : ''}
              </Field>
              <Field label="Bairro">{row.mechanic.neighborhood || '—'}</Field>
              <Field label="Cidade / UF">
                {row.mechanic.city || '—'}{row.mechanic.state ? ` / ${row.mechanic.state}` : ''}
              </Field>
            </Section>
          )}

          {row.mechanic && (
            <Section title="🛡️ Verificação de cadastro">
              <MechanicVerification mechanicId={row.mechanic.id} />
            </Section>
          )}

          {row.mechanic?.work_reference && (
            <Section title="Referência de trabalho">
              <p className="text-sm text-steel-700 whitespace-pre-wrap">{row.mechanic.work_reference}</p>
            </Section>
          )}

          {row.workshop && (
            <Section title="Dados da oficina">
              <Field label="Razão social">{row.workshop.business_name}</Field>
              <Field label="CNPJ">{row.workshop.cnpj}</Field>
              <Field label="Sobre">{row.workshop.description || '—'}</Field>
              <Field label="Google">
                <a href={googleMapsLink(row.workshop)} target="_blank" rel="noopener noreferrer"
                  className="font-bold text-brand-700 underline">Ver no Google Maps</a>
              </Field>
            </Section>
          )}

          {row.workshop && (
            <Section title="📍 Endereço da oficina (decide se atendemos a região)">
              <Field label="CEP">{row.workshop.cep || '—'}</Field>
              <Field label="Rua / Nº">
                {row.workshop.address}{row.workshop.number ? `, ${row.workshop.number}` : ''}
              </Field>
              <Field label="Bairro">{row.workshop.neighborhood || '—'}</Field>
              <Field label="Cidade / UF">{row.workshop.city} / {row.workshop.state}</Field>
            </Section>
          )}

          {/* Documentos da lista */}
          <Section title={`📎 Documentos (${docs.done} de ${docs.total})`}>
            <div className="space-y-2">
              {docSlots.map(s => {
                const st = docState[s.type];
                const upload = st.status === 'missing' ? undefined : st.upload;
                return (
                  <div key={s.type} className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${
                    st.status === 'sent' ? 'border-signal-300 bg-signal-500/5'
                      : st.status === 'rejected' ? 'border-alert-300 bg-alert-500/5'
                      : 'border-steel-200'
                  }`}>
                    <span className="shrink-0 text-lg" aria-hidden>
                      {st.status === 'sent' ? '✅' : st.status === 'rejected' ? '🔁' : s.optional ? s.icon : '⏳'}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-steel-800">{s.label}</div>
                      <div className="truncate text-xs text-steel-500">
                        {st.status === 'sent'
                          ? `${st.upload.attachment_name ?? 'arquivo'} · ${new Date(st.upload.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
                          : st.status === 'rejected' ? (upload ? 'Pedido de novo, aguardando o reenvio' : 'Pedido, aguardando o envio')
                          : s.optional ? 'Opcional, ainda não enviada' : 'Ainda não enviado'}
                      </div>
                    </div>
                    {upload?.attachment_path && (
                      <button type="button" onClick={() => openFile(upload.attachment_path!)}
                        className="shrink-0 rounded-lg px-2 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50">
                        Abrir
                      </button>
                    )}
                    {st.status === 'sent' && (
                      <button type="button" onClick={() => openRequest(s)} disabled={busy !== null}
                        className="shrink-0 rounded-lg px-2 py-1.5 text-xs font-semibold text-alert-600 hover:bg-alert-500/10 disabled:opacity-50">
                        Pedir de novo
                      </button>
                    )}
                    {s.optional && st.status === 'missing' && (
                      <button type="button" onClick={() => openOptional(s)} disabled={busy !== null}
                        className="shrink-0 rounded-lg px-2 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50 disabled:opacity-50">
                        Pedir
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {otherFiles > 0 && (
              <p className="pt-1 text-xs text-steel-500">
                + {otherFiles} arquivo{otherFiles > 1 ? 's' : ''} enviado{otherFiles > 1 ? 's' : ''} fora da lista (resposta ou e-mail). Veja no histórico abaixo.
              </p>
            )}
          </Section>

          {/* Notas internas */}
          <Section title="Notas internas (privadas)">
            <textarea
              className="input text-sm resize-none"
              rows={3}
              placeholder="Anotações privadas sobre o cadastro… (não compartilhadas com o usuário)"
              value={adminNotes}
              onChange={e => setAdminNotes(e.target.value)}
              onBlur={saveNotes}
            />
            {busy === 'notes' && (
              <p className="text-xs text-steel-400">Salvando…</p>
            )}
          </Section>

          {/* Banner de pendências */}
          {pendingRequests > 0 && (
            <div className="bg-pending-500/10 border border-pending-300 rounded-2xl p-4 flex items-start gap-3">
              <span className="text-2xl shrink-0">⏳</span>
              <div className="flex-1">
                <div className="font-bold text-pending-700">
                  {pendingRequests === 1
                    ? '1 solicitação aguardando resposta'
                    : `${pendingRequests} solicitações aguardando resposta`}
                </div>
                <p className="text-xs text-steel-600 mt-0.5">
                  O usuário recebeu por email (se Resend estiver configurado) e também verá ao abrir o app. Vai poder anexar documentos pela tela direto.
                </p>
              </div>
            </div>
          )}

          {/* Histórico de mensagens */}
          {messages.length > 0 && (
            <Section title={`Histórico (${messages.length})`}>
              <div className="space-y-2">
                {messages.map(m => (
                  <ApprovalMessageItem
                    key={m.id}
                    message={m}
                    resolved={m.kind === 'request_documents' ? requestStates[m.id] : undefined}
                  />
                ))}
              </div>
            </Section>
          )}
        </div>

        {/* Footer: ações */}
        <div className="sticky bottom-0 bg-white border-t border-steel-200 px-6 py-4 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => changeStatus('under_review')}
              disabled={busy !== null || row.status === 'under_review'}
              className="btn-ghost text-sm py-2.5 border border-pending-300 text-pending-700 disabled:opacity-50"
            >
              🔍 Em análise
            </button>
            <button
              onClick={() => openRequest()}
              disabled={busy !== null}
              className="btn-ghost text-sm py-2.5 border border-steel-300 disabled:opacity-50"
            >
              📋 Solicitar docs
            </button>
            <button
              onClick={() => setRejOpen(true)}
              disabled={busy !== null || row.status === 'rejected'}
              className="btn-ghost text-sm py-2.5 border border-alert-300 text-alert-700 disabled:opacity-50"
            >
              ❌ Rejeitar
            </button>
            <button
              onClick={() => changeStatus('approved')}
              disabled={busy !== null || row.status === 'approved'}
              className="btn-primary text-sm py-2.5 disabled:opacity-50"
            >
              {busy === 'approved' ? '…' : '✅ Aprovar'}
            </button>
          </div>
          <button
            onClick={() => { setRegionText(REGION_REJECTION_TEMPLATE); setRegionOpen(true); }}
            disabled={busy !== null || row.status === 'awaiting_region'}
            className="w-full text-xs py-2 border border-steel-200 rounded-lg text-steel-600 hover:bg-steel-50 disabled:opacity-50"
          >
            📍 Ainda não atendemos essa região
          </button>
        </div>
      </div>

      {/* Modal: solicitar documentos */}
      {reqOpen && (
        <div className="fixed inset-0 z-[60] bg-steel-900/70 grid place-items-center p-4" onClick={() => setReqOpen(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <div>
              <h3 className="text-lg font-bold">📋 Solicitar documentação</h3>
              <p className="text-sm text-steel-500 mt-1">
                Mensagem padrão já preenchida — edite se precisar antes de enviar. O cadastro será marcado como "Em análise".
              </p>
            </div>
            <div>
              <label className="label" htmlFor="req-doc">Qual documento?</label>
              <select
                id="req-doc"
                className="input text-sm"
                value={reqDocType}
                onChange={e => pickRequestDoc(e.target.value as DocType | '')}
              >
                <option value="">Pedido geral (mensagem livre)</option>
                {docSlots.map(s => <option key={s.type} value={s.type}>{s.optional && docState[s.type].status === 'missing' ? 'Pedir' : 'Pedir de novo'}: {s.label}</option>)}
              </select>
              {reqDocType && (
                <p className="mt-1 text-xs text-steel-500">
                  Esse item aparece como pendente na tela do cadastrado até ele enviar.
                </p>
              )}
            </div>
            <textarea
              className="input text-sm resize-none"
              rows={5}
              placeholder="Ex.: Por favor envie foto do RG (frente e verso) e comprovante de residência atualizado."
              value={reqText}
              onChange={e => setReqText(e.target.value)}
              autoFocus
            />
            <div className="flex gap-2">
              <button onClick={() => setReqOpen(false)} className="btn-ghost flex-1">Cancelar</button>
              <button
                onClick={requestDocuments}
                disabled={busy !== null || !reqText.trim()}
                className="btn-primary flex-1 disabled:opacity-50"
              >
                {busy === 'req_docs' ? '…' : 'Enviar e marcar em análise'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: rejeitar */}
      {rejOpen && (
        <div className="fixed inset-0 z-[60] bg-steel-900/70 grid place-items-center p-4" onClick={() => setRejOpen(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <div>
              <h3 className="text-lg font-bold text-alert-700">❌ Rejeitar cadastro</h3>
              <p className="text-sm text-steel-500 mt-1">
                Informe o motivo. Será registrado no histórico e ficará visível pro usuário.
              </p>
            </div>
            <textarea
              className="input text-sm resize-none"
              rows={4}
              placeholder="Motivo da rejeição…"
              value={rejText}
              onChange={e => setRejText(e.target.value)}
              autoFocus
            />
            <div className="flex gap-2">
              <button onClick={() => setRejOpen(false)} className="btn-ghost flex-1">Cancelar</button>
              <button
                onClick={reject}
                disabled={busy !== null || !rejText.trim()}
                className="btn-ghost border border-alert-500 text-alert-700 flex-1 disabled:opacity-50"
              >
                {busy === 'rejected' ? '…' : 'Rejeitar cadastro'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: fora da região */}
      {regionOpen && (
        <div className="fixed inset-0 z-[60] bg-steel-900/70 grid place-items-center p-4" onClick={() => setRegionOpen(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <div>
              <h3 className="text-lg font-bold">📍 Ainda não atendemos essa região</h3>
              <p className="text-sm text-steel-500 mt-1">
                Mensagem padrão já preenchida — edite se precisar (ex.: citar a cidade). O cadastro vai pra aba "Aguardando região" (não é rejeição) pra você conseguir acompanhar demanda por área.
              </p>
            </div>
            <textarea
              className="input text-sm resize-none"
              rows={9}
              placeholder="Mensagem pro cadastrado…"
              value={regionText}
              onChange={e => setRegionText(e.target.value)}
              autoFocus
            />
            <div className="flex gap-2">
              <button onClick={() => setRegionOpen(false)} className="btn-ghost flex-1">Cancelar</button>
              <button
                onClick={rejectByRegion}
                disabled={busy !== null || !regionText.trim()}
                className="btn-primary flex-1 disabled:opacity-50"
              >
                {busy === 'awaiting_region' ? '…' : 'Enviar e marcar como aguardando região'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ──────────────── Helpers ──────────────── */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-[10px] text-steel-400 uppercase tracking-widest font-bold mb-2">{title}</h3>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="text-sm flex justify-between gap-3">
      <span className="text-steel-500 shrink-0">{label}</span>
      <span className="text-steel-900 font-medium text-right">{children}</span>
    </div>
  );
}
