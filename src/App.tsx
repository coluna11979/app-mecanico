import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { ProtectedRoute } from './components/ProtectedRoute';
import { UpdatePrompt } from './components/UpdatePrompt';
import { Toaster } from './components/ui/Toast';
import { useAuth } from './contexts/AuthContext';
import { loadCommissionRule, onCommissionRuleChange, setCommissionRule, RULE } from './lib/commission';
import { pixelPageView } from './lib/metaPixel';

import Landing from './pages/public/Landing';
import { isStandalone } from './lib/push';
import LandingMecanico from './pages/public/LandingMecanico';
import LandingOficina from './pages/public/LandingOficina';
import Login from './pages/public/Login';
import TeamLogin from './pages/public/TeamLogin';
import SignupMechanic from './pages/public/SignupMechanic';
import SignupWorkshop from './pages/public/SignupWorkshop';
import SignupChooser from './pages/public/SignupChooser';
import PendingApproval from './pages/public/PendingApproval';
import SignupDocuments from './pages/public/SignupDocuments';
import EmailLogin from './pages/public/EmailLogin';
import Terms from './pages/public/Terms';
import Privacy from './pages/public/Privacy';
import ForgotPassword from './pages/public/ForgotPassword';
import ResetPassword from './pages/public/ResetPassword';
import CheckupReport from './pages/public/CheckupReport';
import CheckupFunnelDemo from './pages/public/CheckupFunnelDemo';
import MechanicCheckup from './pages/public/MechanicCheckup';

import MechanicDashboard from './pages/mecanico/Dashboard';
import MechanicJob from './pages/mecanico/JobDetail';
import MechanicProfile from './pages/mecanico/Profile';
import MechanicGanhos from './pages/mecanico/Ganhos';
import MechanicAgenda from './pages/mecanico/Agenda';
import MechanicAvisos from './pages/mecanico/Avisos';
import MechanicEmbaixador from './pages/mecanico/Embaixador';

// Lazy: páginas com Mapbox (~3.7MB) — carregadas sob demanda
const MechanicTracking = lazy(() => import('./pages/mecanico/Tracking'));
const MechanicMapa = lazy(() => import('./pages/mecanico/Mapa'));
const WorkshopTracking = lazy(() => import('./pages/oficina/Tracking'));

import WorkshopDashboard from './pages/oficina/Dashboard';
import WorkshopSearch from './pages/oficina/Search';
import WorkshopProfile from './pages/oficina/Profile';
import WorkshopServiceOrders from './pages/oficina/ServiceOrders';
import WorkshopCustomers from './pages/oficina/Customers';
import WorkshopMensagens from './pages/oficina/Mensagens';
import WorkshopNovaOficina from './pages/oficina/NovaOficina';
import WorkshopAvisos from './pages/oficina/Avisos';
import WorkshopCarteira from './pages/oficina/Carteira';
import WorkshopOsDetail from './pages/oficina/OsDetail';
import WorkshopPainel from './pages/oficina/Painel';
import WorkshopInicio from './pages/oficina/Inicio';
import WorkshopResultado from './pages/oficina/Resultado';
import WorkshopCurvaAbc from './pages/oficina/CurvaAbc';
import WorkshopEquipe from './pages/oficina/Equipe';
import WorkshopEquipeFicha from './pages/oficina/EquipeFicha';
import WorkshopTarefas from './pages/oficina/Tarefas';
import WorkshopAcessos from './pages/oficina/Acessos';
import WorkshopCaixa from './pages/oficina/Caixa';
import WorkshopFinanceiro from './pages/oficina/Financeiro';
import WorkshopPecas from './pages/oficina/Pecas';
import WorkshopConsultaTecnica from './pages/oficina/ConsultaTecnica';
import AdminCatalogoTecnico from './pages/admin/CatalogoTecnico';
import WorkshopEstoquePainel from './pages/oficina/EstoquePainel';
import WorkshopEstoqueContagem from './pages/oficina/EstoqueContagem';
import WorkshopTransferencias from './pages/oficina/TransferenciasEstoque';
import WorkshopServicos from './pages/oficina/Servicos';
import WorkshopAgenda from './pages/oficina/Agenda';
import WorkshopComercial from './pages/oficina/Comercial';
import WorkshopInbox from './pages/oficina/Inbox';
import WorkshopInboxDashboard from './pages/oficina/InboxDashboard';
import WorkshopInboxSettings from './pages/oficina/InboxSettings';
import WorkshopInboxStatus from './pages/oficina/InboxStatus';
import WorkshopInboxApprovals from './pages/oficina/InboxApprovals';
import WorkshopInboxBots from './pages/oficina/InboxBots';
import WorkshopInboxBotFlow from './pages/oficina/InboxBotFlow';
import Agentes from './pages/oficina/Agentes';
import Avaliacoes from './pages/oficina/Avaliacoes';
import WorkshopFornecedores from './pages/oficina/Fornecedores';
import WorkshopFiscal from './pages/oficina/Fiscal';
import WorkshopCompras from './pages/oficina/Compras';
import WorkshopCompraNova from './pages/oficina/CompraNova';
import WorkshopComprasImportar from './pages/oficina/ComprasImportar';
import WorkshopContasPagar from './pages/oficina/ContasPagar';
import WorkshopFolha from './pages/oficina/Folha';
import WorkshopComissoes from './pages/oficina/Comissoes';
import WorkshopDesempenho from './pages/oficina/Desempenho';
import WorkshopPlanoVip from './pages/oficina/PlanoVip';
import WorkshopCheckups from './pages/oficina/Checkups';
import WorkshopCheckupRun from './pages/oficina/CheckupRun';
import WorkshopClienteFicha from './pages/oficina/ClienteFicha';
import AdminVip from './pages/admin/Vip';
const WorkshopOsPrint = lazy(() => import('./pages/oficina/OsPrint'));
const WorkshopImportar = lazy(() => import('./pages/oficina/ImportarOrcamentos'));
const WorkshopPlataformaPainel = lazy(() => import('./pages/oficina/PlataformaPainel'));
const WorkshopPlataformaClientes = lazy(() => import('./pages/oficina/PlataformaClientes'));

import AdminDashboard from './pages/admin/Dashboard';
import AdminApprovals from './pages/admin/Approvals';
import AdminMechanics from './pages/admin/Mechanics';
import AdminRegioes from './pages/admin/Regioes';
import AdminWorkshops from './pages/admin/Workshops';
import AdminJobs from './pages/admin/Jobs';
import AdminSettings from './pages/admin/Settings';
import AdminRepasses from './pages/admin/Repasses';
import AdminCarteiras from './pages/admin/Carteiras';
import AdminInvestidores from './pages/admin/Investidores';
import InvestorPanel from './pages/investor/Investidor';
import InvestorInterest from './pages/public/InvestorInterest';
import AdminUserDetail from './pages/admin/UserDetail';
import AdminFinancial from './pages/admin/Financial';
import AdminLeads from './pages/admin/Leads';
import AdminLeadsImport from './pages/admin/LeadsImport';
import AdminLeadsMetrics from './pages/admin/LeadsMetrics';
import AdminLeadsImportCsv from './pages/admin/LeadsImportCsv';
import CrescimentoRadar from './pages/admin/CrescimentoRadar';
import CrescimentoMetas from './pages/admin/CrescimentoMetas';
import CrescimentoFunis from './pages/admin/CrescimentoFunis';
import AdminAvisos from './pages/admin/Avisos';
import AdminEmbaixadores from './pages/admin/Embaixadores';
import AdminModulos from './pages/admin/Modulos';
import AdminAgentes from './pages/admin/Agentes';
import AdminConsumoIA from './pages/admin/ConsumoIA';
import AdminMarketing from './pages/admin/Marketing';
import AdminKitMarca from './pages/admin/KitMarca';
import AdminMaterialGrafico from './pages/admin/MaterialGrafico';
import AdminTreinamentos from './pages/admin/Treinamentos';
import AdminMelhorias from './pages/admin/Melhorias';
import AdminConteudo from './pages/admin/Conteudo';
import AdminVendas from './pages/admin/Vendas';
// Salas de vídeo (LiveKit) carregam só quando abertas
const AdminTreinamentoSala = lazy(() => import('./pages/admin/TreinamentoSala'));
const TreinamentoEntrar = lazy(() => import('./pages/public/TreinamentoEntrar'));
const WebinarPage = lazy(() => import('./pages/public/Webinar'));
import ParaVoce, { ParaVoceArtigo } from './pages/shared/ParaVoce';
import Blog, { BlogPost } from './pages/public/Blog';
import CampaignLink from './pages/public/CampaignLink';
import Unsubscribe from './pages/public/Unsubscribe';

function LazyFallback() {
  return (
    <div className="min-h-screen grid place-items-center bg-steel-50 dark:bg-steel-900">
      <div className="flex items-center gap-3 text-steel-500">
        <div className="h-3 w-3 rounded-full bg-brand-500 animate-pulse-soft" />
        <span className="font-medium">Carregando mapa…</span>
      </div>
    </div>
  );
}

/**
 * Meta Pixel — dispara PageView em cada navegação de rota (SPA).
 * O PageView da PRIMEIRA carga já foi disparado pelo snippet no index.html,
 * então pulamos o primeiro mount pra não duplicar. Sem isso, entrar direto
 * em /cadastro contaria 2 PageViews, o que estraga a métrica.
 */
function useRoutePageView() {
  const location = useLocation();
  const skipFirst = useRef(true);
  useEffect(() => {
    if (skipFirst.current) { skipFirst.current = false; return; }
    pixelPageView();
  }, [location.pathname]);
}

export default function App() {
  useRoutePageView();
  // Trocou de loja: a tela aberta é refeita do zero com a loja nova (senão ela segue mostrando
  // os dados e o formulário da loja anterior até o usuário sair dela)
  const { currentWorkshop } = useAuth();
  // Regra de comissão da loja aberta: carrega ao entrar/trocar de loja; se for diferente do padrão (ou da
  // loja anterior), a tela é refeita com ela. Também refaz quando a loja salva uma regra nova.
  const [, setRuleTick] = useState(0);
  const shopId = currentWorkshop?.id ?? null;
  useEffect(() => onCommissionRuleChange(() => setRuleTick(t => t + 1)), []);
  useEffect(() => {
    if (!shopId) return;
    let alive = true;
    loadCommissionRule(shopId).then(r => { if (alive) setCommissionRule(r); }).catch(() => {});
    return () => { alive = false; };
  }, [shopId]);
  return (
    <>
    <UpdatePrompt />
    <Toaster />
    <Routes key={`${shopId ?? 'sem-loja'}:${RULE.service}:${RULE.labor}`}>
      {/* Público */}
      {/* App instalado não mostra a página de apresentação: vai direto ao login (o iPhone e apps
          instalados antes ignoram o start_url do manifesto, por isso o desvio também aqui) */}
      <Route path="/" element={isStandalone() ? <Navigate to="/login" replace /> : <Landing />} />
      <Route path="/mecanico" element={<LandingMecanico />} />
      <Route path="/oficina" element={<LandingOficina />} />
      <Route path="/login" element={<Login />} />
      <Route path="/equipe" element={<TeamLogin />} />
      <Route path="/cadastro" element={<SignupChooser />} />
      <Route path="/cadastro/mecanico" element={<SignupMechanic />} />
      <Route path="/cadastro/oficina" element={<SignupWorkshop />} />
      <Route path="/aguardando-aprovacao" element={<PendingApproval />} />
      <Route path="/cadastro/documentos" element={<SignupDocuments />} />
      <Route path="/entrar" element={<EmailLogin />} />
      <Route path="/termos"             element={<Terms />} />
      <Route path="/privacidade"        element={<Privacy />} />
      <Route path="/recuperar-senha"    element={<ForgotPassword />} />
      <Route path="/redefinir-senha"    element={<ResetPassword />} />
      <Route path="/checkup/:token"     element={<CheckupReport />} />
      {/* Demonstração pública do funil (dados fictícios, sem login) */}
      <Route path="/demo/funil-checkup" element={<CheckupFunnelDemo />} />
      <Route path="/blog" element={<Blog />} />
      <Route path="/blog/:slug" element={<BlogPost />} />
      <Route path="/c/:slug"            element={<CampaignLink />} />
      <Route path="/descadastrar/:token" element={<Unsubscribe />} />
      <Route path="/treinamento/:token" element={<Suspense fallback={<LazyFallback />}><TreinamentoEntrar /></Suspense>} />
      <Route path="/webinar/:slug" element={<Suspense fallback={<LazyFallback />}><WebinarPage /></Suspense>} />
      <Route path="/m/checkup/:token"   element={<MechanicCheckup />} />
      {/* Pré-visualização do check-up com dados fictícios — só em dev */}
      {import.meta.env.DEV && <Route path="/demo/checkup" element={<WorkshopCheckups />} />}
      {import.meta.env.DEV && <Route path="/demo/checkup/:id" element={<WorkshopCheckupRun />} />}

      {/* Mecânico */}
      <Route path="/mecanico/dashboard" element={<ProtectedRoute allow={['mechanic']}><MechanicDashboard /></ProtectedRoute>} />
      <Route path="/mecanico/job/:id" element={<ProtectedRoute allow={['mechanic']}><MechanicJob /></ProtectedRoute>} />
      <Route path="/mecanico/job/:id/tracking" element={<ProtectedRoute allow={['mechanic']}><Suspense fallback={<LazyFallback />}><MechanicTracking /></Suspense></ProtectedRoute>} />
      <Route path="/mecanico/perfil" element={<ProtectedRoute allow={['mechanic']}><MechanicProfile /></ProtectedRoute>} />
      <Route path="/mecanico/ganhos" element={<ProtectedRoute allow={['mechanic']}><MechanicGanhos /></ProtectedRoute>} />
      <Route path="/mecanico/agenda" element={<ProtectedRoute allow={['mechanic']}><MechanicAgenda /></ProtectedRoute>} />
      <Route path="/mecanico/avisos" element={<ProtectedRoute allow={['mechanic']}><MechanicAvisos /></ProtectedRoute>} />
      <Route path="/mecanico/mapa" element={<ProtectedRoute allow={['mechanic']}><Suspense fallback={<LazyFallback />}><MechanicMapa /></Suspense></ProtectedRoute>} />
      <Route path="/mecanico/embaixador" element={<ProtectedRoute allow={['mechanic']}><MechanicEmbaixador /></ProtectedRoute>} />

      {/* Oficina */}
      <Route path="/oficina/dashboard" element={<ProtectedRoute allow={['workshop']}><WorkshopDashboard /></ProtectedRoute>} />
      <Route path="/oficina/plataforma/painel" element={<ProtectedRoute allow={['workshop']}><Suspense fallback={<LazyFallback />}><WorkshopPlataformaPainel /></Suspense></ProtectedRoute>} />
      <Route path="/oficina/plataforma/clientes" element={<ProtectedRoute allow={['workshop']}><Suspense fallback={<LazyFallback />}><WorkshopPlataformaClientes /></Suspense></ProtectedRoute>} />
      <Route path="/oficina/inicio" element={<ProtectedRoute allow={['workshop']}><WorkshopInicio /></ProtectedRoute>} />
      <Route path="/oficina/resultado" element={<ProtectedRoute allow={['workshop']}><WorkshopResultado /></ProtectedRoute>} />
      <Route path="/oficina/relatorios/curva-abc" element={<ProtectedRoute allow={['workshop']}><WorkshopCurvaAbc /></ProtectedRoute>} />
      <Route path="/oficina/painel" element={<ProtectedRoute allow={['workshop']}><WorkshopPainel /></ProtectedRoute>} />
      <Route path="/oficina/equipe" element={<ProtectedRoute allow={['workshop']}><WorkshopEquipe /></ProtectedRoute>} />
      <Route path="/oficina/equipe/:id" element={<ProtectedRoute allow={['workshop']}><WorkshopEquipeFicha /></ProtectedRoute>} />
      <Route path="/oficina/tarefas" element={<ProtectedRoute allow={['workshop']}><WorkshopTarefas /></ProtectedRoute>} />
      <Route path="/oficina/caixa" element={<ProtectedRoute allow={['workshop']}><WorkshopCaixa /></ProtectedRoute>} />
      <Route path="/oficina/financeiro" element={<ProtectedRoute allow={['workshop']}><WorkshopFinanceiro /></ProtectedRoute>} />
      <Route path="/oficina/pecas" element={<ProtectedRoute allow={['workshop']}><WorkshopPecas /></ProtectedRoute>} />
      <Route path="/oficina/pecas/painel" element={<ProtectedRoute allow={['workshop']}><WorkshopEstoquePainel /></ProtectedRoute>} />
      <Route path="/oficina/pecas/transferencias" element={<ProtectedRoute allow={['workshop']}><WorkshopTransferencias /></ProtectedRoute>} />
      <Route path="/oficina/pecas/contagem" element={<ProtectedRoute allow={['workshop']}><WorkshopEstoqueContagem /></ProtectedRoute>} />
      <Route path="/oficina/consulta" element={<ProtectedRoute allow={['workshop']}><WorkshopConsultaTecnica /></ProtectedRoute>} />
      <Route path="/oficina/servicos" element={<ProtectedRoute allow={['workshop']}><WorkshopServicos /></ProtectedRoute>} />
      <Route path="/oficina/agenda" element={<ProtectedRoute allow={['workshop']}><WorkshopAgenda /></ProtectedRoute>} />
      <Route path="/oficina/comercial" element={<ProtectedRoute allow={['workshop']}><WorkshopComercial /></ProtectedRoute>} />
      <Route path="/oficina/inbox" element={<ProtectedRoute allow={['workshop']}><WorkshopInbox /></ProtectedRoute>} />
      <Route path="/oficina/inbox/painel" element={<ProtectedRoute allow={['workshop']}><WorkshopInboxDashboard /></ProtectedRoute>} />
      <Route path="/oficina/inbox/configuracoes" element={<ProtectedRoute allow={['workshop']}><WorkshopInboxSettings /></ProtectedRoute>} />
      <Route path="/oficina/inbox/aprovacoes" element={<ProtectedRoute allow={['workshop']}><WorkshopInboxApprovals /></ProtectedRoute>} />
      <Route path="/oficina/inbox/status" element={<ProtectedRoute allow={['workshop']}><WorkshopInboxStatus /></ProtectedRoute>} />
      <Route path="/oficina/inbox/bots" element={<ProtectedRoute allow={['workshop']}><WorkshopInboxBots /></ProtectedRoute>} />
      <Route path="/oficina/inbox/bots/:id" element={<ProtectedRoute allow={['workshop']}><WorkshopInboxBotFlow /></ProtectedRoute>} />
      <Route path="/oficina/agentes" element={<ProtectedRoute allow={['workshop']}><Agentes /></ProtectedRoute>} />
      <Route path="/oficina/avaliacoes" element={<ProtectedRoute allow={['workshop']}><Avaliacoes /></ProtectedRoute>} />
      <Route path="/oficina/fiscal" element={<ProtectedRoute allow={['workshop']}><WorkshopFiscal /></ProtectedRoute>} />
      <Route path="/oficina/fornecedores" element={<ProtectedRoute allow={['workshop']}><WorkshopFornecedores /></ProtectedRoute>} />
      <Route path="/oficina/compras" element={<ProtectedRoute allow={['workshop']}><WorkshopCompras /></ProtectedRoute>} />
      <Route path="/oficina/compras/nova" element={<ProtectedRoute allow={['workshop']}><WorkshopCompraNova /></ProtectedRoute>} />
      <Route path="/oficina/compras/importar" element={<ProtectedRoute allow={['workshop']}><WorkshopComprasImportar /></ProtectedRoute>} />
      <Route path="/oficina/contas-a-pagar" element={<ProtectedRoute allow={['workshop']}><WorkshopContasPagar /></ProtectedRoute>} />
      <Route path="/oficina/folha" element={<ProtectedRoute allow={['workshop']}><WorkshopFolha /></ProtectedRoute>} />
      <Route path="/oficina/comissoes" element={<ProtectedRoute allow={['workshop']}><WorkshopComissoes /></ProtectedRoute>} />
      <Route path="/oficina/acessos" element={<ProtectedRoute allow={['workshop']}><WorkshopAcessos /></ProtectedRoute>} />
      <Route path="/oficina/desempenho" element={<ProtectedRoute allow={['workshop']}><WorkshopDesempenho /></ProtectedRoute>} />
      <Route path="/oficina/vip" element={<ProtectedRoute allow={['workshop']}><WorkshopPlanoVip /></ProtectedRoute>} />      <Route path="/admin/vip" element={<ProtectedRoute allow={['admin']}><AdminVip /></ProtectedRoute>} />
      <Route path="/oficina/os" element={<ProtectedRoute allow={['workshop']}><WorkshopServiceOrders /></ProtectedRoute>} />
      <Route path="/oficina/checkup" element={<ProtectedRoute allow={['workshop']}><WorkshopCheckups /></ProtectedRoute>} />
      {/* Telas do módulo (rotas fixas têm prioridade sobre /:id) */}
      <Route path="/oficina/checkup/inspecoes" element={<ProtectedRoute allow={['workshop']}><WorkshopCheckups /></ProtectedRoute>} />
      <Route path="/oficina/checkup/historico" element={<ProtectedRoute allow={['workshop']}><WorkshopCheckups /></ProtectedRoute>} />
      <Route path="/oficina/checkup/funil" element={<ProtectedRoute allow={['workshop']}><WorkshopCheckups /></ProtectedRoute>} />
      <Route path="/oficina/checkup/modelos" element={<ProtectedRoute allow={['workshop']}><WorkshopCheckups /></ProtectedRoute>} />
      <Route path="/oficina/checkup/:id" element={<ProtectedRoute allow={['workshop']}><WorkshopCheckupRun /></ProtectedRoute>} />
      <Route path="/oficina/os/:id" element={<ProtectedRoute allow={['workshop']}><WorkshopOsDetail /></ProtectedRoute>} />
      <Route path="/oficina/importar" element={<ProtectedRoute allow={['workshop']}><Suspense fallback={<LazyFallback />}><WorkshopImportar /></Suspense></ProtectedRoute>} />
      <Route path="/oficina/os/:id/imprimir" element={<ProtectedRoute allow={['workshop']}><Suspense fallback={<LazyFallback />}><WorkshopOsPrint /></Suspense></ProtectedRoute>} />
      <Route path="/oficina/clientes" element={<ProtectedRoute allow={['workshop']}><WorkshopCustomers /></ProtectedRoute>} />
      <Route path="/oficina/clientes/:id" element={<ProtectedRoute allow={['workshop']}><WorkshopClienteFicha /></ProtectedRoute>} />
      <Route path="/oficina/buscar" element={<ProtectedRoute allow={['workshop']}><WorkshopSearch /></ProtectedRoute>} />
      <Route path="/oficina/job/:id/tracking" element={<ProtectedRoute allow={['workshop']}><Suspense fallback={<LazyFallback />}><WorkshopTracking /></Suspense></ProtectedRoute>} />
      <Route path="/oficina/mensagens" element={<ProtectedRoute allow={['workshop']}><WorkshopMensagens /></ProtectedRoute>} />
      <Route path="/oficina/perfil" element={<ProtectedRoute allow={['workshop']}><WorkshopProfile /></ProtectedRoute>} />
      <Route path="/oficina/nova"   element={<ProtectedRoute allow={['workshop']}><WorkshopNovaOficina /></ProtectedRoute>} />
      <Route path="/oficina/avisos" element={<ProtectedRoute allow={['workshop']}><WorkshopAvisos /></ProtectedRoute>} />
      <Route path="/oficina/carteira" element={<ProtectedRoute allow={['workshop']}><WorkshopCarteira /></ProtectedRoute>} />

      {/* Admin */}
      <Route path="/admin/dashboard" element={<ProtectedRoute allow={['admin']}><AdminDashboard /></ProtectedRoute>} />
      <Route path="/admin/leads" element={<ProtectedRoute allow={['admin']}><AdminLeads /></ProtectedRoute>} />
      <Route path="/admin/leads/importar" element={<ProtectedRoute allow={['admin']}><AdminLeadsImport /></ProtectedRoute>} />
      <Route path="/admin/leads/metricas" element={<ProtectedRoute allow={['admin']}><AdminLeadsMetrics /></ProtectedRoute>} />
      <Route path="/admin/leads/importar-csv" element={<ProtectedRoute allow={['admin']}><AdminLeadsImportCsv /></ProtectedRoute>} />
      <Route path="/admin/crescimento"        element={<Navigate to="/admin/crescimento/radar" replace />} />
      <Route path="/admin/crescimento/radar"  element={<ProtectedRoute allow={['admin']}><CrescimentoRadar /></ProtectedRoute>} />
      <Route path="/admin/crescimento/metas"  element={<ProtectedRoute allow={['admin']}><CrescimentoMetas /></ProtectedRoute>} />
      <Route path="/admin/crescimento/funis"  element={<ProtectedRoute allow={['admin']}><CrescimentoFunis /></ProtectedRoute>} />
      <Route path="/admin/aprovacoes" element={<ProtectedRoute allow={['admin']}><AdminApprovals /></ProtectedRoute>} />
      <Route path="/admin/mecanicos" element={<ProtectedRoute allow={['admin']}><AdminMechanics /></ProtectedRoute>} />
      <Route path="/admin/regioes" element={<ProtectedRoute allow={['admin']}><AdminRegioes /></ProtectedRoute>} />
      <Route path="/admin/oficinas" element={<ProtectedRoute allow={['admin']}><AdminWorkshops /></ProtectedRoute>} />
      <Route path="/admin/modulos" element={<ProtectedRoute allow={['admin']}><AdminModulos /></ProtectedRoute>} />
      <Route path="/admin/catalogo-tecnico" element={<ProtectedRoute allow={['admin']}><AdminCatalogoTecnico /></ProtectedRoute>} />
      <Route path="/admin/agentes" element={<ProtectedRoute allow={['admin']}><AdminAgentes /></ProtectedRoute>} />
      <Route path="/admin/consumo-ia" element={<ProtectedRoute allow={['admin']}><AdminConsumoIA /></ProtectedRoute>} />
      <Route path="/admin/marketing" element={<ProtectedRoute allow={['admin']}><AdminMarketing /></ProtectedRoute>} />
      <Route path="/admin/kit-marca" element={<ProtectedRoute allow={['admin']}><AdminKitMarca /></ProtectedRoute>} />
      <Route path="/para-voce" element={<ProtectedRoute allow={['mechanic', 'workshop', 'admin']}><ParaVoce /></ProtectedRoute>} />
      <Route path="/para-voce/artigo/:slug" element={<ProtectedRoute allow={['mechanic', 'workshop', 'admin']}><ParaVoceArtigo /></ProtectedRoute>} />
      <Route path="/admin/material-grafico" element={<ProtectedRoute allow={['admin']}><AdminMaterialGrafico /></ProtectedRoute>} />
      <Route path="/admin/usuario/:id"   element={<ProtectedRoute allow={['admin']}><AdminUserDetail /></ProtectedRoute>} />
      <Route path="/admin/jobs" element={<ProtectedRoute allow={['admin']}><AdminJobs /></ProtectedRoute>} />
      <Route path="/admin/repasses"      element={<ProtectedRoute allow={['admin']}><AdminRepasses /></ProtectedRoute>} />
      <Route path="/admin/carteiras"     element={<ProtectedRoute allow={['admin']}><AdminCarteiras /></ProtectedRoute>} />
      <Route path="/admin/investidores" element={<ProtectedRoute allow={['admin']}><AdminInvestidores /></ProtectedRoute>} />
      <Route path="/investidor" element={<ProtectedRoute allow={['investor', 'admin']}><InvestorPanel /></ProtectedRoute>} />
      <Route path="/investir" element={<InvestorInterest />} />
      <Route path="/admin/financeiro"    element={<ProtectedRoute allow={['admin']}><AdminFinancial /></ProtectedRoute>} />
      <Route path="/admin/avisos"        element={<ProtectedRoute allow={['admin']}><AdminAvisos /></ProtectedRoute>} />
      <Route path="/admin/embaixadores"  element={<ProtectedRoute allow={['admin']}><AdminEmbaixadores /></ProtectedRoute>} />
      <Route path="/admin/treinamentos"  element={<ProtectedRoute allow={['admin']}><AdminTreinamentos /></ProtectedRoute>} />
      <Route path="/admin/treinamentos/:id/sala" element={<ProtectedRoute allow={['admin']}><Suspense fallback={<LazyFallback />}><AdminTreinamentoSala /></Suspense></ProtectedRoute>} />
      <Route path="/admin/melhorias"     element={<ProtectedRoute allow={['admin']}><AdminMelhorias /></ProtectedRoute>} />
      <Route path="/admin/conteudo"       element={<ProtectedRoute allow={['admin']}><AdminConteudo /></ProtectedRoute>} />
      <Route path="/admin/vendas"        element={<ProtectedRoute allow={['admin']}><AdminVendas /></ProtectedRoute>} />
      <Route path="/admin/configuracoes" element={<ProtectedRoute allow={['admin']}><AdminSettings /></ProtectedRoute>} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  );
}
