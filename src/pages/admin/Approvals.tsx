import { useEffect, useRef, useState } from 'react';
import AdminLayout from '@/components/layout/AdminLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import {
  Building2, Check, ChevronRight, Clock, ExternalLink, FileText, Hourglass, MapPinOff, Paperclip, RotateCcw,
  Search, UserPlus, Wrench, X,
} from 'lucide-react';
import { PageHeader, Button, DataTable, EmptyState, ListSkeleton, type Column } from '@/components/oficina-ui';
import { ApprovalMessageItem } from '@/components/ApprovalMessageItem';
import { googleMapsLink } from '@/lib/googleLink';
import { dddOf, hasDdd, matchesNumber } from '@/lib/numberSearch';
import { dateTimeBR } from '@/lib/relativeTime';
import { regionOf, REGION_LABEL } from '@/lib/regions';
import { ANY_DATE, dateRangeOf, type DateFilterValue } from '@/lib/dateRange';
import { DateFilter } from '@/components/admin/DateFilter';
import { CHIP, FIELD, PROFILE_STATUS, StatusTag, Tabs } from '@/components/admin/ui';
import { VehicleTypePicker } from '@/components/VehicleTypePicker';
import { VEHICLE_TYPES, vehicleTypeInfo, type VehicleType } from '@/lib/vehicleTypes';
import { NewUserModal } from '@/components/admin/NewUserModal';
import { MechanicVerification } from '@/components/admin/MechanicVerification';
import { toast } from '@/components/ui/Toast';
import { sendApprovalEmail } from '@/lib/approvalEmail';
import { fillMissingLocations, pendingLocationText } from '@/lib/locateWorkshop';
import { getApprovalAttachmentUrl } from '@/lib/approvalAttachments';
import {
  docSlotsFor, docStates, docsSummary, summarizeDocs, type DocSlot, type DocsSummary,
} from '@/lib/signupDocuments';
import type { Profile, Mechanic, Workshop, ApprovalMessage, ProfileStatus, DocType } from '@/types/database';

type Row = Profile & { mechanic?: Mechanic; workshop?: Workshop; docs?: DocsSummary; tab?: TabKey };

/** Texto padrão quando o admin pede de novo UM documento da lista */
const redoTemplate = (label: string) => `Olá! 👋

O documento "${label}" não ficou legível (ou não é o documento certo). Pode enviar de novo pela tela do seu cadastro? Pelo celular dá para tirar a foto na hora.

— Equipe Mecânico App`;

/** Texto padrão quando o admin pede um item opcional que ainda não foi enviado */
const firstRequestTemplate = (label: string) => `Olá! 👋

Para concluir a análise do seu cadastro, pode enviar "${label}" pela tela do seu cadastro? Pelo celular dá para tirar a foto na hora.

— Equipe Mecânico App`;
type TabKey = 'pending' | 'under_review' | 'awaiting_docs' | 'complete' | 'approved' | 'rejected' | 'awaiting_region';
/** Abas que olham os cadastros ainda em análise (pending/under_review), separados por documentos */
const REVIEW_TABS: TabKey[] = ['pending', 'under_review', 'awaiting_docs', 'complete'];
type RoleFilter = 'all' | 'mechanic' | 'workshop';
type NicheFilter = 'all' | VehicleType;

const vehicleTypesOf = (r: Row): string[] => r.mechanic?.vehicle_types ?? r.workshop?.vehicle_types ?? [];

const TABS: { key: TabKey; label: string }[] = [
  { key: 'pending',         label: 'Novos' },
  { key: 'under_review',    label: 'Em análise' },
  { key: 'awaiting_docs',   label: 'Aguardando documentação' },
  { key: 'complete',        label: 'Aguardando aprovação' },
  { key: 'approved',        label: 'Aprovados' },
  { key: 'awaiting_region', label: 'Aguardando região' },
  { key: 'rejected',        label: 'Rejeitados' },
];

/** Mudanças internas da fila: não avisam a pessoa. O texto fica no histórico e diz em que aba o cadastro está. */
type QueueMove = 'pending' | 'under_review' | 'awaiting_docs' | 'complete';
const MOVE_NOTE: Record<QueueMove, string> = {
  pending:       'cadastro reaberto como pendente',
  under_review:  'cadastro marcado como em análise',
  awaiting_docs: 'cadastro marcado como aguardando documentação',
  complete:      'cadastro marcado como aguardando aprovação',
};
const MOVE_LABEL: Record<QueueMove, string> = { pending: 'Novo', under_review: 'Em análise', awaiting_docs: 'Aguardando documentação', complete: 'Aguardando aprovação' };
/** Decisões que mandam e-mail: a lista só abre a ficha, quem confirma é o admin */
type Decision = 'approved' | 'awaiting_region' | 'rejected';

const ROW_ACTION = 'shrink-0 h-11 sm:h-8 rounded-ofc px-2 text-ofc-caption font-semibold disabled:opacity-50';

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

✅ CNH ou RG do responsável (qualquer um dos dois serve, com foto e CPF aparecendo)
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
  const [counts, setCounts] = useState<Record<TabKey, number>>({ pending: 0, under_review: 0, awaiting_docs: 0, complete: 0, approved: 0, rejected: 0, awaiting_region: 0 });
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [search, setSearch] = useState('');
  const [nicheFilter, setNicheFilter] = useState<NicheFilter>('all');
  const [dateFilter, setDateFilter] = useState<DateFilterValue>(ANY_DATE);
  const [tab, setTab] = useState<TabKey>('pending');
  const [loading, setLoading] = useState(true);
  const [opened, setOpened] = useState<Row | null>(null);
  const [openFor, setOpenFor] = useState<Decision | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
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

    // Cadastros em análise: quem já mandou todos os documentos vai para "Aguardando aprovação";
    // em análise com documento já pedido e ainda faltando vai para "Aguardando documentação";
    // o resto fica em "Novos" ou "Em análise" conforme o status.
    const reviewProfiles = await fetchProfiles(['pending', 'under_review']);
    const inReview = reviewProfiles.filter(p => p.status === 'under_review').map(p => p.id);
    const [reviewDocs, { data: docRequests }] = await Promise.all([
      docsFor(reviewProfiles),
      inReview.length
        ? supabase.from('approval_messages').select('profile_id, kind, content')
            .eq('sender_role', 'admin').in('kind', ['request_documents', 'note']).in('profile_id', inReview).order('created_at')
        : Promise.resolve({ data: [] as { profile_id: string; kind: string; content: string }[] }),
    ]);
    // Vale o último movimento: pedir documento ou marcar na lista; "em análise" tira da espera
    const lastMove = new Map<string, TabKey>();
    for (const m of docRequests ?? []) {
      if (m.kind === 'request_documents' || m.content === MOVE_NOTE.awaiting_docs) lastMove.set(m.profile_id, 'awaiting_docs');
      else if (m.content === MOVE_NOTE.complete) lastMove.set(m.profile_id, 'complete');
      else if (m.content === MOVE_NOTE.under_review || m.content === MOVE_NOTE.pending) lastMove.delete(m.profile_id);
    }
    const reviewTabOf = (p: Profile): TabKey =>
      reviewDocs[p.id]?.complete ? 'complete' : lastMove.get(p.id) ?? (p.status as TabKey);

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
      const row: Row = { ...p, docs: tabDocs[p.id], tab };
      if (p.role === 'mechanic') {
        const { data } = await supabase.from('mechanics_private').select('*').eq('profile_id', p.id).maybeSingle();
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

  async function moveTo(row: Row, to: QueueMove) {
    if (!user || moving) return;
    const name = row.workshop?.business_name ?? row.full_name;
    if (row.status === 'approved' && !confirm(`${name} já está aprovado. Tirar a aprovação e voltar para "${MOVE_LABEL[to]}"? Ele perde o acesso ao painel.`)) return;
    setMoving(row.id);
    const { error } = await supabase.from('profiles').update({ status: to === 'pending' ? 'pending' : 'under_review' }).eq('id', row.id);
    const { error: noteError } = error ? { error } : await supabase.from('approval_messages').insert({
      profile_id: row.id, sender_id: user.id, sender_role: 'admin', kind: 'note', content: MOVE_NOTE[to],
    });
    setMoving(null);
    if (error || noteError) toast.error('Não foi possível mudar a situação: ' + (error ?? noteError)!.message);
    else toast.success(`${name}: ${row.docs?.complete ? 'os documentos estão completos, então fica em Aguardando aprovação' : `foi para ${MOVE_LABEL[to]}`}.`);
    load();
  }

  const columns = COLUMNS.map(c => c.key !== 'status' ? c : {
    ...c, render: (row: Row) => (
      <StatusPicker row={row} disabled={moving !== null}
        onMove={to => moveTo(row, to)} onDecide={d => { setOpenFor(d); setOpened(row); }} />
    ),
  });

  const q = search.trim().toLowerCase();
  const byNiche = nicheFilter === 'all' ? rows : rows.filter(r => vehicleTypesOf(r).includes(nicheFilter));
  const ddd = dddOf(search); // só 2 números = todos os telefones daquele DDD
  const filtered = !q ? byNiche : byNiche.filter(r => {
    if (ddd) return hasDdd(r.phone, ddd);
    const hay = [
      r.full_name,
      r.mechanic?.city, r.mechanic?.neighborhood, r.mechanic?.cep, r.mechanic?.state, r.mechanic?.cpf,
      r.workshop?.city, r.workshop?.neighborhood, r.workshop?.cep, r.workshop?.state,
      r.workshop?.business_name, r.workshop?.cnpj,
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q) || matchesNumber(search, [r.phone, r.mechanic?.cpf, r.workshop?.cnpj]);
  });
  const emptyLabel = q
    ? (ddd ? `Nenhum telefone com DDD ${ddd}` : `Nenhum resultado para "${search}"`)
    : `Nenhum cadastro em "${TABS.find(t => t.key === tab)?.label}"${range.start || range.end ? ' na data escolhida' : ''}`;

  return (
    <AdminLayout>
      <div className="space-y-4">
        <PageHeader
          title="Aprovações"
          subtitle="Analise, peça documentos e aprove cadastros de mecânicos e oficinas."
          actions={<Button variant="primary" icon={UserPlus} onClick={() => setNewUserOpen(true)}>Novo cadastro</Button>}
        />

        {/* Fila por situação */}
        <Tabs value={tab} onChange={setTab}
          tabs={TABS.map(t => ({ ...t, count: counts[t.key], attention: REVIEW_TABS.includes(t.key) }))} />

        {/* Filtros numa fileira (no celular: busca em cima, filtros rolando embaixo) */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-2">
          <label className="relative lg:flex-1 lg:min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ofc-text-3" aria-hidden />
            <input type="search" value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Buscar por nome, telefone, bairro, CEP, CPF ou CNPJ" aria-label="Buscar cadastro"
              className={`${FIELD} w-full pl-9 pr-3`} />
          </label>
          <div className="ofc-scroll flex items-center gap-2 overflow-x-auto p-1 -m-1">
            <div className="flex shrink-0 rounded-ofc border border-ofc-line-strong bg-ofc-surface p-0.5">
              {(['all','mechanic','workshop'] as RoleFilter[]).map(r => (
                <button key={r} type="button" aria-pressed={roleFilter === r} onClick={() => setRoleFilter(r)}
                  className={`h-10 sm:h-7 px-3 rounded-md text-ofc-body font-medium whitespace-nowrap ${
                    roleFilter === r ? 'bg-ofc-navy text-white' : 'text-ofc-text-2 hover:bg-ofc-muted'
                  }`}>
                  {r === 'all' ? 'Todos' : r === 'mechanic' ? 'Mecânicos' : 'Oficinas'}
                </button>
              ))}
            </div>
            <select aria-label="Veículo" value={nicheFilter} onChange={e => setNicheFilter(e.target.value as NicheFilter)}
              className={`${FIELD} shrink-0 pl-3 pr-8`}>
              <option value="all">Todos os veículos</option>
              {VEHICLE_TYPES.map(v => <option key={v.key} value={v.key}>{v.short}</option>)}
            </select>
            <DateFilter value={dateFilter} onChange={setDateFilter} />
          </div>
        </div>

        {loading ? <ListSkeleton />
          : filtered.length === 0 ? <EmptyState title={emptyLabel} />
          : <DataTable columns={columns} rows={filtered} rowKey={r => r.id} onRowClick={r => { setOpenFor(null); setOpened(r); }} />}
      </div>

      {/* Drawer de detalhes / ações */}
      {opened && user && (
        <ApprovalDrawer
          row={opened}
          start={openFor}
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

/* ──────────────── Colunas da fila ──────────────── */

function RoleTag({ role }: { role: Row['role'] }) {
  const Icon = role === 'mechanic' ? Wrench : Building2;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ofc-text-2">
      <Icon className="w-3.5 h-3.5" aria-hidden />{role === 'mechanic' ? 'Mecânico' : 'Oficina'}
    </span>
  );
}

/** Região do cadastro (pelo CEP) + bairro e cidade. Fora de SP, a cidade / UF já é a região. */
function RegionCell({ row }: { row: Row }) {
  const a = row.workshop ?? row.mechanic;
  const place = { cep: a?.cep ?? null, neighborhood: a?.neighborhood ?? null, city: a?.city ?? null, state: a?.state ?? null };
  const { region, area } = regionOf(place);
  const other = region === 'outros';
  const detail = [place.neighborhood?.trim(), !other && !region.startsWith('sp_') && place.city?.trim()].filter(Boolean).join(', ');
  return (
    <span className="block">
      <span className={`block ${region === 'sem_endereco' ? 'text-ofc-text-3' : 'text-ofc-text'}`}>{other ? area : REGION_LABEL[region]}</span>
      {detail && <span className="block text-ofc-caption font-normal text-ofc-text-3 break-words">{detail}</span>}
    </span>
  );
}

const COLUMNS: Column<Row>[] = [
  { key: 'name', header: 'Cadastro', render: row => (
    <span className="flex items-center justify-between gap-3">
      <span className="block min-w-0">
        <span className="block font-semibold text-ofc-text break-words">{row.workshop?.business_name ?? row.full_name}</span>
        <span className="block text-ofc-caption font-normal text-ofc-text-3 tabular-nums">
          {row.role === 'workshop' && row.workshop?.cnpj && `CNPJ ${row.workshop.cnpj} · `}
          {row.role === 'mechanic' && row.mechanic?.cpf && `CPF ${row.mechanic.cpf} · `}
          {row.phone}
        </span>
        {/* Nicho: carro é o padrão, então só destaca os outros */}
        {vehicleTypesOf(row).filter(k => k !== 'carros').map(k => {
          const info = vehicleTypeInfo(k);
          return info && <span key={k} className={`${CHIP} mr-1 mt-1 border border-ofc-line-strong text-ofc-text-2`}>{info.short}</span>;
        })}
      </span>
      <ChevronRight className="md:hidden w-4 h-4 shrink-0 text-ofc-text-3" aria-hidden />
    </span>
  ) },
  { key: 'role', header: 'Tipo', render: row => <RoleTag role={row.role} /> },
  { key: 'region', header: 'Região', render: row => <RegionCell row={row} /> },
  { key: 'status', header: 'Situação', render: row => <StatusTag status={row.status} /> },
  { key: 'docs', header: 'Documentos', render: row => row.docs ? <DocsBadge docs={row.docs} /> : '—' },
  { key: 'date', header: 'Cadastrado em', align: 'right', render: row => <span className="whitespace-nowrap font-normal text-ofc-text-2">{dateTimeBR(row.created_at)}</span> },
];

/** Situação na lista, com troca direta. Parar o clique aqui evita abrir a ficha junto. */
function StatusPicker({ row, disabled, onMove, onDecide }: {
  row: Row; disabled: boolean; onMove: (to: QueueMove) => void; onDecide: (d: Decision) => void;
}) {
  const current: TabKey = row.tab ?? row.status;
  const cls = current === 'awaiting_docs' ? PROFILE_STATUS.pending.cls
    : current === 'complete' ? PROFILE_STATUS.approved.cls : PROFILE_STATUS[current].cls;
  const moves: QueueMove[] = ['pending', 'under_review', 'awaiting_docs', 'complete'];
  const docsDone = current === 'complete' && !!row.docs?.complete;
  const decisions: [Decision, string][] = [['approved', 'Aprovar…'], ['awaiting_region', 'Aguardando região…'], ['rejected', 'Rejeitar…']];
  return (
    <span className="inline-block" onClick={e => e.stopPropagation()}>
      <select aria-label={`Situação de ${row.workshop?.business_name ?? row.full_name}`} title="Mudar a situação" value={current} disabled={disabled}
        onChange={e => {
          const v = e.target.value as QueueMove | Decision;
          if (moves.includes(v as QueueMove)) onMove(v as QueueMove); else onDecide(v as Decision);
        }}
        className={`h-11 md:h-7 max-w-full rounded-ofc border border-transparent pl-2 pr-7 text-base md:text-ofc-caption font-semibold cursor-pointer hover:border-ofc-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ofc-primary disabled:opacity-60 ${cls}`}>
        {(docsDone || !moves.includes(current as QueueMove)) && (
          <option value={current}>{docsDone ? MOVE_LABEL.complete : PROFILE_STATUS[current as ProfileStatus].label}</option>
        )}
        {/* Documentos completos: a aba é automática, só sai daqui com uma decisão */}
        {!docsDone && (
          <optgroup label="Muda na hora, sem avisar a pessoa">
            {moves.map(m => <option key={m} value={m}>{MOVE_LABEL[m]}</option>)}
          </optgroup>
        )}
        <optgroup label="Abre a ficha para confirmar">
          {decisions.filter(([d]) => d !== current).map(([d, label]) => <option key={d} value={d}>{label}</option>)}
        </optgroup>
      </select>
    </span>
  );
}

function DocsBadge({ docs }: { docs: DocsSummary }) {
  const [cls, text] =
    docs.complete       ? ['bg-ofc-success-soft text-ofc-success', 'Completos'] :
    docs.rejected > 0   ? ['bg-ofc-warning-soft text-ofc-warning', `${docs.rejected} para reenviar`] :
    docs.done > 0       ? ['bg-ofc-muted text-ofc-text-2', `${docs.done} de ${docs.total}`] :
                          ['bg-ofc-muted text-ofc-text-3', 'Sem documentos'];
  return <span className={`${CHIP} ${cls}`}><Paperclip className="w-3 h-3" aria-hidden />{text}</span>;
}

/* ──────────────── Drawer de detalhes + ações ──────────────── */

function ApprovalDrawer({
  row, start, adminId, onClose, onChanged,
}: {
  row: Row;
  /** Decisão escolhida na lista: já abre a janela de confirmação */
  start: Decision | null;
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
  const [rejOpen, setRejOpen] = useState(start === 'rejected');
  const [rejText, setRejText] = useState('');

  // Modal: fora da região atendida
  const [regionOpen, setRegionOpen] = useState(start === 'awaiting_region');
  const [regionText, setRegionText] = useState(start === 'awaiting_region' ? REGION_REJECTION_TEMPLATE : '');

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

    // Oficina aprovada sem localização: preenche se o endereço for confirmado; na dúvida, avisa
    if (status === 'approved' && row.role === 'workshop') {
      const pending = await fillMissingLocations(row.id);
      if (pending.length) alert(pendingLocationText(pending));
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
  const otherFiles = messages.filter(m => m.sender_role === 'user' && m.attachment_path && !docSlots.some(s => s.type === m.doc_type)).length;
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
    <div className="fixed inset-0 z-50 bg-ofc-navy/60 flex justify-end">
      <div className="bg-ofc-surface w-full max-w-2xl h-full overflow-y-auto shadow-2xl flex flex-col">
        {/* Header */}
        <div className="sticky top-0 bg-ofc-surface border-b border-ofc-line px-4 sm:px-6 py-4 flex items-center justify-between gap-3 z-10">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-ofc-caption"><RoleTag role={row.role} /><StatusTag status={row.status} /></div>
            <h2 className="text-xl font-bold mt-1 truncate">
              {row.workshop?.business_name ?? row.full_name}
            </h2>
          </div>
          <button onClick={onClose} aria-label="Fechar" className="h-11 w-11 grid place-items-center rounded-ofc text-ofc-text-3 hover:bg-ofc-muted hover:text-ofc-text shrink-0"><X className="w-5 h-5" aria-hidden /></button>
        </div>

        <div className="flex-1 px-4 sm:px-6 py-5 space-y-6">

          {/* Dados de cadastro */}
          <Section title="Dados pessoais">
            <Field label="Nome">{row.full_name}</Field>
            <Field label="Telefone / WhatsApp">{row.phone || '—'}</Field>
            <Field label="E-mail">
              {userEmail ? (
                <span className="font-mono text-xs">{userEmail}</span>
              ) : (
                <span className="text-ofc-text-3 italic text-xs">carregando…</span>
              )}
            </Field>
            <Field label="Cadastrado em">
              {new Date(row.created_at).toLocaleString('pt-BR')}
            </Field>
            <p className="text-[11px] text-ofc-text-3 italic pt-1">
              Pra editar email, abra a página completa do cadastro.
            </p>
          </Section>

          <Section title="Veículos que atende">
            <VehicleTypePicker
              plain
              value={vehicleTypes}
              onChange={v => { void saveVehicleTypes(v); }}
            />
            {vehicleTypes.length === 0 && (
              <p className="text-xs text-ofc-danger mt-1">Nenhum marcado.</p>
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
                      <span key={s} className="badge bg-ofc-muted text-ofc-text-2 text-xs">{s}</span>
                    ))}
                  </div>
                </Field>
              )}
            </Section>
          )}

          {row.mechanic && (row.mechanic.city || row.mechanic.neighborhood || row.mechanic.cep) && (
            <Section title="Localização (decide se atendemos a região)">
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
            <Section title="Verificação de cadastro">
              <MechanicVerification mechanicId={row.mechanic.id} />
            </Section>
          )}

          {row.mechanic?.work_reference && (
            <Section title="Referência de trabalho">
              <p className="text-sm text-ofc-text-2 whitespace-pre-wrap">{row.mechanic.work_reference}</p>
            </Section>
          )}

          {row.workshop && (
            <Section title="Dados da oficina">
              <Field label="Razão social">{row.workshop.business_name}</Field>
              <Field label="CNPJ">{row.workshop.cnpj}</Field>
              <Field label="Sobre">{row.workshop.description || '—'}</Field>
              <Field label="Google">
                <a href={googleMapsLink(row.workshop)} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-ofc-info underline">Ver no Google Maps<ExternalLink className="w-3.5 h-3.5" aria-hidden /></a>
              </Field>
            </Section>
          )}

          {row.workshop && (
            <Section title="Endereço da oficina (decide se atendemos a região)">
              <Field label="CEP">{row.workshop.cep || '—'}</Field>
              <Field label="Rua / Nº">
                {row.workshop.address}{row.workshop.number ? `, ${row.workshop.number}` : ''}
              </Field>
              <Field label="Bairro">{row.workshop.neighborhood || '—'}</Field>
              <Field label="Cidade / UF">{row.workshop.city} / {row.workshop.state}</Field>
            </Section>
          )}

          {/* Documentos da lista */}
          <Section title={`Documentos (${docs.done} de ${docs.total})`}>
            <div className="space-y-2">
              {docSlots.map(s => {
                const st = docState[s.type];
                const upload = st.status === 'missing' ? undefined : st.upload;
                return (
                  <div key={s.type} className="flex items-center gap-3 rounded-ofc border border-ofc-line px-3 py-2.5">
                    <span aria-hidden className={`grid place-items-center w-8 h-8 shrink-0 rounded-full ${
                      st.status === 'sent' ? 'bg-ofc-success-soft text-ofc-success' : st.status === 'rejected' ? 'bg-ofc-warning-soft text-ofc-warning' : 'bg-ofc-muted text-ofc-text-3'
                    }`}>
                      {st.status === 'sent' ? <Check className="w-4 h-4" /> : st.status === 'rejected' ? <RotateCcw className="w-4 h-4" /> : s.optional ? <FileText className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-ofc-text">{s.label}</div>
                      <div className="truncate text-xs text-ofc-text-3">
                        {st.status === 'sent'
                          ? `${st.upload.attachment_name ?? 'arquivo'} · ${new Date(st.upload.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
                          : st.status === 'rejected' ? (upload ? 'Pedido de novo, aguardando o reenvio' : 'Pedido, aguardando o envio')
                          : s.optional ? 'Opcional, ainda não enviada' : 'Ainda não enviado'}
                      </div>
                    </div>
                    {upload?.attachment_path && (
                      <button type="button" onClick={() => openFile(upload.attachment_path!)}
                        className={`${ROW_ACTION} text-ofc-info hover:bg-ofc-info-soft`}>
                        Abrir
                      </button>
                    )}
                    {st.status === 'sent' && (
                      <button type="button" onClick={() => openRequest(s)} disabled={busy !== null}
                        className={`${ROW_ACTION} text-ofc-text-2 hover:bg-ofc-muted`}>
                        Pedir de novo
                      </button>
                    )}
                    {s.optional && st.status === 'missing' && (
                      <button type="button" onClick={() => openOptional(s)} disabled={busy !== null}
                        className={`${ROW_ACTION} text-ofc-info hover:bg-ofc-info-soft`}>
                        Pedir
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {otherFiles > 0 && (
              <p className="pt-1 text-xs text-ofc-text-3">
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
              <p className="text-xs text-ofc-text-3">Salvando…</p>
            )}
          </Section>

          {/* Banner de pendências */}
          {pendingRequests > 0 && (
            <div className="bg-ofc-warning-soft border border-ofc-warning/30 rounded-ofc-card p-4 flex items-start gap-3">
              <Hourglass className="w-5 h-5 shrink-0 text-ofc-warning" aria-hidden />
              <div className="flex-1">
                <div className="font-bold text-ofc-warning">
                  {pendingRequests === 1
                    ? '1 solicitação aguardando resposta'
                    : `${pendingRequests} solicitações aguardando resposta`}
                </div>
                <p className="text-xs text-ofc-text-2 mt-0.5">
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
        <div className="sticky bottom-0 bg-ofc-surface border-t border-ofc-line px-4 sm:px-6 py-3 space-y-2">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Button variant="danger" onClick={() => setRejOpen(true)} disabled={busy !== null || row.status === 'rejected'}>Rejeitar</Button>
            <Button onClick={() => changeStatus('under_review')} disabled={busy !== null || (row.status === 'under_review' && row.tab === 'under_review')}>Em análise</Button>
            <Button onClick={() => openRequest()} disabled={busy !== null}>Solicitar docs</Button>
            <Button variant="primary" icon={Check} onClick={() => changeStatus('approved')} disabled={busy !== null || row.status === 'approved'}>
              {busy === 'approved' ? '…' : 'Aprovar'}
            </Button>
          </div>
          <Button variant="ghost" size="sm" icon={MapPinOff} className="w-full"
            onClick={() => { setRegionText(REGION_REJECTION_TEMPLATE); setRegionOpen(true); }}
            disabled={busy !== null || row.status === 'awaiting_region'}>
            Ainda não atendemos essa região
          </Button>
        </div>
      </div>

      {/* Modal: solicitar documentos */}
      {reqOpen && (
        <div className="fixed inset-0 z-[60] bg-ofc-navy/60 grid place-items-center p-4" onClick={() => setReqOpen(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-ofc-surface rounded-ofc-card max-w-md w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div>
              <h3 className="text-lg font-bold">Solicitar documentação</h3>
              <p className="text-sm text-ofc-text-3 mt-1">
                Mensagem padrão já preenchida — edite se precisar antes de enviar. O cadastro vai para "Aguardando documentação".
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
                <p className="mt-1 text-xs text-ofc-text-3">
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
        <div className="fixed inset-0 z-[60] bg-ofc-navy/60 grid place-items-center p-4" onClick={() => setRejOpen(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-ofc-surface rounded-ofc-card max-w-md w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div>
              <h3 className="text-lg font-bold text-ofc-danger">Rejeitar cadastro</h3>
              <p className="text-sm text-ofc-text-3 mt-1">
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
                className="btn-ghost border border-ofc-danger/30 text-ofc-danger flex-1 disabled:opacity-50"
              >
                {busy === 'rejected' ? '…' : 'Rejeitar cadastro'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: fora da região */}
      {regionOpen && (
        <div className="fixed inset-0 z-[60] bg-ofc-navy/60 grid place-items-center p-4" onClick={() => setRegionOpen(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-ofc-surface rounded-ofc-card max-w-md w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div>
              <h3 className="text-lg font-bold">Ainda não atendemos essa região</h3>
              <p className="text-sm text-ofc-text-3 mt-1">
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
      <h3 className="text-ofc-label text-ofc-text-3 uppercase font-bold mb-2">{title}</h3>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="text-sm flex justify-between gap-3">
      <span className="text-ofc-text-3 shrink-0">{label}</span>
      <span className="text-ofc-text font-medium text-right">{children}</span>
    </div>
  );
}
