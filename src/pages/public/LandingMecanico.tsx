import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '@/components/Logo';
import { Icon } from '@/components/home/ui';
import { MockCaption, PhoneFrame, PhoneOpportunity } from '@/components/home/mockups';
import { LaunchProof } from '@/components/home/LaunchProof';
import { mechanicNet } from '@/lib/payment';

/**
 * Landing de captura — APENAS para mecânico / profissional automotivo.
 *
 * Regras de copy (não quebrar):
 * - Serve tanto pra quem tem emprego (renda extra) quanto pra autônomo.
 *   Nada de "largue a CLT" ou discurso só pra desempregado.
 * - Ganho é SIMULAÇÃO, nunca promessa. Sem "PIX em 24h" nem "pagamento
 *   garantido" enquanto o repasse depender de processo manual.
 * - Não chamar o produto de "Uber dos mecânicos".
 * - Taxa da plataforma não aparece em %: o simulador usa mechanicNet().
 */

// Presets do simulador — pensados em rotina real de quem já trabalha.
const PRESETS = [
  { h: 8,  label: 'Só o sábado' },
  { h: 15, label: 'Sábado + 2 noites' },
  { h: 25, label: 'Meio período' },
];

export default function LandingMecanico() {
  const [hoursPerWeek, setHoursPerWeek] = useState(8);
  const [hourlyRate, setHourlyRate]     = useState(80);
  const weeklyNet  = Math.round(mechanicNet(hoursPerWeek * hourlyRate));
  const monthlyNet = weeklyNet * 4;

  return (
    <div className="min-h-screen bg-white text-steel-900 overflow-x-hidden">

      {/* ── NAV ── */}
      <header className="fixed top-0 inset-x-0 z-50 bg-white/90 backdrop-blur-xl border-b border-steel-100">
        <div className="max-w-6xl mx-auto px-5 lg:px-8 h-16 flex items-center justify-between">
          <Link to="/"><Logo /></Link>
          <div className="flex items-center gap-2">
            <Link to="/login" state={{ fresh: true }} className="text-sm font-semibold text-steel-700 hover:text-steel-900 px-3 py-2 transition">
              Entrar
            </Link>
            <Link to="/cadastro/mecanico"
              className="bg-brand-500 text-white text-sm font-bold rounded-xl px-4 py-2 hover:bg-brand-600 transition shadow-sm whitespace-nowrap">
              Cadastrar<span className="hidden sm:inline"> grátis</span>
            </Link>
          </div>
        </div>
      </header>

      {/* ── HERO ── */}
      <section className="relative pt-28 pb-16 lg:pt-40 lg:pb-24 px-5 lg:px-8 overflow-hidden">
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-1/3 right-0 w-[600px] h-[600px] rounded-full bg-brand-500/10 blur-3xl" />
          <div className="absolute bottom-0 left-0 w-96 h-96 rounded-full bg-brand-600/5 blur-3xl" />
        </div>

        <div className="relative max-w-5xl mx-auto">
          <div className="grid lg:grid-cols-2 gap-12 items-center">

            <div>
              <div className="inline-flex items-center gap-2 bg-brand-50 border border-brand-200 rounded-full px-3 py-1 text-xs font-bold text-brand-700 tracking-wider uppercase">
                Para mecânicos e profissionais automotivos
              </div>

              <h1 className="mt-6 text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.05] text-steel-900">
                Use a <span className="text-brand-500">experiência que você já tem</span> nas suas horas livres.
              </h1>

              <p className="mt-6 text-lg text-steel-600 leading-relaxed">
                Cadastre-se para atender oficinas da sua região nos horários que você escolher.
                Serve como renda extra, mesmo já tendo emprego, ou como mais uma fonte de trabalho.
                <strong className="text-steel-900"> Você escolhe o que aceita.</strong>
              </p>

              <div className="mt-8 flex flex-col sm:flex-row gap-3">
                <Link to="/cadastro/mecanico"
                  className="bg-brand-500 text-white font-bold rounded-2xl px-6 py-4 hover:bg-brand-600 transition flex items-center justify-center gap-2 shadow-xl shadow-brand-500/30">
                  Criar meu perfil grátis
                  <span>→</span>
                </Link>
                <a href="#como-funciona"
                  className="text-sm font-semibold text-steel-700 hover:text-steel-900 px-4 py-4 transition flex items-center justify-center">
                  Ver como funciona
                </a>
              </div>

              <div className="mt-6 flex items-center gap-4 text-xs text-steel-500 flex-wrap">
                <span className="flex items-center gap-1.5"><span className="text-signal-500">✓</span> Cadastro gratuito</span>
                <span className="flex items-center gap-1.5"><span className="text-signal-500">✓</span> Sem mensalidade</span>
                <span className="flex items-center gap-1.5"><span className="text-signal-500">✓</span> Sem horário mínimo</span>
              </div>
              <LaunchProof className="mt-6 max-w-md border-t border-steel-100 pt-6" />
            </div>

            <div>
              <div className="relative pb-4">
              <PhoneFrame className="mx-auto !w-[280px]"><PhoneOpportunity /></PhoneFrame>
              <div className="absolute -bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-xl bg-white px-3 py-2 shadow-xl ring-1 ring-steel-100">
                <span className="grid h-6 w-6 place-items-center rounded-full bg-signal-500 text-white"><Icon name="check" size={14} /></span>
                <span className="text-xs font-bold text-steel-900">Serviço confirmado pela oficina</span>
              </div>
              </div>
              <MockCaption />
            </div>
          </div>
        </div>
      </section>

      {/* ── SIMULADOR ── */}
      <section className="py-20 lg:py-28 px-5 lg:px-8 bg-steel-50">
        <div className="max-w-5xl mx-auto">
          <SectionHead kicker="Calcule sua renda"
            title={<>Quanto você quer <span className="text-brand-500">ganhar</span>?</>}
            sub="Defina as horas que cabem na sua semana. Sem 44h obrigatórias, sem patrão fixando o horário." />

          <div className="grid md:grid-cols-2 gap-6 items-center bg-white rounded-3xl p-6 lg:p-8 shadow-xl border border-steel-100">
            <div className="space-y-7">
              <div>
                <div className="flex items-baseline justify-between mb-2">
                  <span className="text-xs font-bold text-steel-500 uppercase tracking-wider">Horas livres por semana</span>
                  <span className="text-3xl font-bold text-brand-500 font-display">{hoursPerWeek}h</span>
                </div>
                <input type="range" min={2} max={40} step={1} value={hoursPerWeek}
                  onChange={e => setHoursPerWeek(Number(e.target.value))}
                  aria-label="Horas livres por semana"
                  className="w-full accent-brand-500 cursor-pointer" />
                <div className="mt-3 flex flex-wrap gap-2">
                  {PRESETS.map(p => (
                    <button key={p.h} type="button" onClick={() => setHoursPerWeek(p.h)}
                      className={`text-xs font-semibold rounded-full px-3 py-1.5 border transition ${hoursPerWeek === p.h
                        ? 'bg-brand-500 border-brand-500 text-white'
                        : 'bg-white border-steel-200 text-steel-600 hover:border-brand-300'}`}>
                      {p.label} · {p.h}h
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-baseline justify-between mb-2">
                  <span className="text-xs font-bold text-steel-500 uppercase tracking-wider">Valor da sua hora</span>
                  <span className="text-3xl font-bold text-brand-500 font-display">R$ {hourlyRate}</span>
                </div>
                <input type="range" min={50} max={150} step={5} value={hourlyRate}
                  onChange={e => setHourlyRate(Number(e.target.value))}
                  aria-label="Valor da sua hora"
                  className="w-full accent-brand-500 cursor-pointer" />
              </div>
            </div>

            <div className="bg-gradient-to-br from-brand-500 to-brand-600 rounded-2xl p-6 text-white shadow-xl shadow-brand-500/30">
              <div className="text-[10px] font-bold uppercase tracking-widest text-white/80">Simulação · valor líquido</div>
              <div className="mt-1 text-4xl lg:text-5xl font-bold font-display leading-none">
                R$ {weeklyNet.toLocaleString('pt-BR')}
              </div>
              <div className="text-sm text-white/80 mt-1">por semana</div>
              <div className="mt-4 pt-4 border-t border-white/20 flex items-baseline justify-between">
                <span className="text-sm text-white/80">≈ por mês</span>
                <span className="text-xl font-bold font-display">R$ {monthlyNet.toLocaleString('pt-BR')}</span>
              </div>
            </div>
          </div>

          <p className="mt-5 text-center text-xs text-steel-500 max-w-2xl mx-auto leading-relaxed">
            Simulação ilustrativa, não é promessa nem garantia de ganho. Considera que todas as horas informadas
            foram preenchidas com serviços e mostra o valor líquido. O resultado real depende da demanda
            na sua região, dos serviços que você aceitar e do valor de cada um.
          </p>
        </div>
      </section>

      {/* ── PARA QUEM É ── */}
      <section className="py-20 lg:py-24 px-5 lg:px-8">
        <div className="max-w-5xl mx-auto">
          <SectionHead kicker="Para quem é"
            title={<>Feito pra quem <span className="text-brand-500">sabe trabalhar</span>, seja qual for a sua rotina.</>} />

          <div className="grid sm:grid-cols-2 gap-4">
            <Card title="Tem emprego e quer renda extra"
              desc="Use folgas, sábados ou o contraturno. Você continua no seu trabalho e soma uma renda complementar quando der." />
            <Card title="Já trabalha por conta"
              desc="Preencha os horários vagos da semana com serviços em oficinas, sem precisar correr atrás de cliente." />
            <Card title="Tem uma especialidade forte"
              desc="Injeção, elétrica, diesel, ar-condicionado, câmbio… Seja encontrado pelo que você faz de melhor." />
            <Card title="Quer construir nome no mercado"
              desc="Cada serviço avaliado vira histórico. Seu trabalho passa a falar por você com novas oficinas." />
          </div>

          <p className="mt-6 text-center text-xs text-steel-500 max-w-2xl mx-auto leading-relaxed">
            Tem carteira assinada? Vale conferir se o seu contrato tem cláusula de exclusividade.
            Na maioria dos casos, trabalhar no tempo livre é permitido.
          </p>
        </div>
      </section>

      {/* ── COMO FUNCIONA ── */}
      <section id="como-funciona" className="py-20 lg:py-28 px-5 lg:px-8 bg-steel-50 scroll-mt-16">
        <div className="max-w-4xl mx-auto">
          <SectionHead kicker="Como funciona"
            title="Você informa sua rotina. A gente mostra o que encaixa." />

          <div className="space-y-3">
            <FlowStep n={1} title="Monte seu perfil profissional"
              desc="Especialidades, anos de experiência, região onde mora, valor da sua hora e chave PIX. Leva poucos minutos e é gratuito." />
            <FlowStep n={2} title="Nossa equipe analisa o cadastro"
              desc="Conferimos os dados pra manter a rede confiável, para você e para as oficinas. Você recebe o aviso quando for aprovado." />
            <FlowStep n={3} title="Fique disponível quando puder"
              desc="Ativou, recebe alertas. Desativou, ninguém te chama. Pode ser só no sábado, só à noite ou a semana toda." />
            <FlowStep n={4} title="Escolha o serviço"
              desc="Antes de aceitar você vê o serviço, a oficina, a distância, as horas estimadas e o valor. Quem aceita primeiro fica com o serviço. Não fez sentido? É só não aceitar, sem penalidade." />
            <FlowStep n={5} title="Execute e registre"
              desc="Faz o serviço na oficina, com a estrutura dela. A oficina confirma, o valor entra no seu histórico de ganhos e o pagamento vai para a sua chave PIX." />
          </div>
        </div>
      </section>

      {/* ── BENEFÍCIOS ── */}
      <section className="py-20 lg:py-28 px-5 lg:px-8">
        <div className="max-w-5xl mx-auto">
          <SectionHead kicker="Por que usar"
            title={<>Mais trabalho, <span className="text-brand-500">do seu jeito.</span></>} />

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Card title="Renda complementar"
              desc="Transforme horas livres em dinheiro, sem largar o que você já tem." />
            <Card title="Seus horários"
              desc="Sem jornada mínima. Disponibilidade parcial é bem-vinda: uma tarde por semana já conta." />
            <Card title="Sua região"
              desc="Você vê a distância de cada serviço e escolhe até onde vale a pena ir." />
            <Card title="Suas especialidades"
              desc="Cadastre o que você domina e receba oportunidades compatíveis com o seu conhecimento." />
            <Card title="Estrutura da oficina"
              desc="Elevador, ferramental e peças ficam por conta da oficina. Você entra com a mão de obra." />
            <Card title="Valor claro antes de aceitar"
              desc="Você vê quanto vai receber antes de dizer sim. Nada de combinar no fio do bigode." />
          </div>
        </div>
      </section>

      {/* ── REPUTAÇÃO E RELACIONAMENTO ── */}
      <section className="py-20 lg:py-28 px-5 lg:px-8 bg-steel-900 text-white">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-14 max-w-3xl mx-auto">
            <div className="text-xs font-bold text-brand-400 uppercase tracking-widest">Reputação profissional</div>
            <h2 className="mt-3 text-3xl lg:text-5xl font-bold tracking-tight leading-tight">
              Seu trabalho bem feito <span className="text-brand-400">vira histórico.</span>
            </h2>
            <p className="mt-4 text-base text-steel-300">
              Hoje a sua competência depende de indicação boca a boca. Aqui ela fica registrada e é vista por cada oficina nova.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-4">
            <DarkCard title="Avaliação a cada serviço"
              desc="A oficina avalia o seu trabalho. A sua nota e os comentários formam o seu perfil profissional." />
            <DarkCard title="Histórico que acumula"
              desc="Serviços feitos, especialidades e anos de experiência ficam no seu perfil. É o seu currículo prático." />
            <DarkCard title="Oficinas que voltam a chamar"
              desc="A oficina que gostou salva você nos preferidos e pode publicar serviços só para essa lista ou convidar você direto." />
          </div>

          <p className="mt-8 text-center text-sm text-steel-400">
            E a avaliação vale nos dois sentidos: você também avalia a oficina.
          </p>
        </div>
      </section>

      {/* ── CONFIANÇA ── */}
      <section className="py-20 lg:py-28 px-5 lg:px-8">
        <div className="max-w-5xl mx-auto">
          <SectionHead kicker="Confiança"
            title="Tudo combinado e registrado." />

          <div className="grid sm:grid-cols-2 gap-4">
            <Card title="Oficinas analisadas"
              desc="Toda oficina passa por análise da nossa equipe antes de publicar serviços." />
            <Card title="Valor definido antes de começar"
              desc="Serviço, horas estimadas e valor ficam claros na tela antes de você aceitar." />
            <Card title="Horas e confirmação registradas"
              desc="Você registra as horas trabalhadas e a oficina confirma a conclusão. Fica tudo documentado na plataforma." />
            <Card title="Recebimento via PIX, com histórico"
              desc="O pagamento vai para a chave PIX do seu cadastro. Na área Ganhos você acompanha cada serviço e cada valor." />
          </div>
        </div>
      </section>

      {/* ── FAQ ── */}
      <section className="py-20 lg:py-28 px-5 lg:px-8 bg-steel-50">
        <div className="max-w-3xl mx-auto">
          <SectionHead kicker="Dúvidas" title="Perguntas frequentes" />
          <div className="space-y-3">
            {FAQ.map(f => <FaqItem key={f.q} q={f.q} a={f.a} />)}
          </div>
        </div>
      </section>

      {/* ── CTA FINAL ── */}
      <section className="py-24 lg:py-32 px-5 lg:px-8 bg-gradient-to-b from-white to-brand-50/40">
        <div className="max-w-3xl mx-auto text-center">
          <div className="text-xs font-bold text-brand-600 uppercase tracking-widest">Comece no seu ritmo</div>
          <h2 className="mt-3 text-4xl lg:text-6xl font-bold tracking-tight leading-tight text-steel-900">
            Sua experiência,<br />
            <span className="text-brand-500">nos seus horários.</span>
          </h2>
          <p className="mt-6 text-lg text-steel-600">
            Crie seu perfil grátis, informe suas especialidades e fique pronto para quando a sua região abrir.
          </p>

          <Link to="/cadastro/mecanico"
            className="inline-flex items-center gap-2 mt-10 bg-brand-500 text-white font-bold rounded-2xl px-8 py-5 text-lg hover:bg-brand-600 transition shadow-2xl shadow-brand-500/30">
            Criar meu perfil grátis
            <span>→</span>
          </Link>

          <p className="mt-4 text-xs text-steel-500">
            Sem mensalidade · Sem horário mínimo · Sai quando quiser
          </p>
        </div>
      </section>

      {/* ── FOOTER ── */}
      <footer className="border-t border-steel-100 py-10 px-5 lg:px-8 bg-white">
        <div className="max-w-5xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4 text-sm text-steel-500">
          <Link to="/"><Logo /></Link>
          <div className="flex items-center gap-6 flex-wrap justify-center">
            <Link to="/" className="hover:text-steel-900 transition">Início</Link>
            <Link to="/termos" className="hover:text-steel-900 transition">Termos</Link>
            <Link to="/privacidade" className="hover:text-steel-900 transition">Privacidade</Link>
            <Link to="/login" state={{ fresh: true }} className="hover:text-steel-900 transition">Entrar</Link>
          </div>
          <div className="text-xs">© MecânicoApp {new Date().getFullYear()}</div>
        </div>
      </footer>
    </div>
  );
}

/* ─── FAQ ─── */

const FAQ: { q: string; a: string }[] = [
  { q: 'Posso usar mesmo tendo carteira assinada?',
    a: 'Pode. A plataforma foi pensada também pra quem quer renda extra no tempo livre: folgas, sábados, contraturno. Só vale conferir se o seu contrato tem cláusula de exclusividade.' },
  { q: 'Preciso ficar disponível um número mínimo de horas?',
    a: 'Não. Você fica disponível quando puder e desativa quando não puder. Não existe jornada mínima nem penalidade por recusar serviço.' },
  { q: 'Quanto custa?',
    a: 'O cadastro é gratuito e não tem mensalidade. O valor que aparece pra você antes de aceitar já é o que você recebe.' },
  { q: 'Quanto eu vou ganhar?',
    a: 'Depende da demanda na sua região, do valor da sua hora e de quantos serviços você aceitar. O simulador desta página dá uma ideia, mas não é uma garantia de ganho.' },
  { q: 'Como eu recebo?',
    a: 'Depois que a oficina confirma a conclusão do serviço, o valor entra no seu histórico de ganhos e o pagamento é feito na chave PIX do seu cadastro.' },
  { q: 'Preciso ter ferramenta ou oficina própria?',
    a: 'Não. O serviço é feito na oficina, com a estrutura dela: elevador, ferramental e peças. Você entra com a mão de obra e o conhecimento.' },
  { q: 'Como escolho a região e o tipo de serviço?',
    a: 'Você informa onde mora e quais são suas especialidades. Cada oportunidade mostra o serviço, a oficina e a distância, e você só aceita o que fizer sentido.' },
  { q: 'Quanto tempo leva a aprovação?',
    a: 'A nossa equipe analisa cada cadastro para manter a rede confiável. Você recebe o aviso assim que for aprovado.' },
  { q: 'Preciso de CNPJ ou MEI?',
    a: 'Para começar, não: o cadastro é feito com CPF. Se no futuro algum tipo de serviço exigir formalização, a gente avisa com antecedência.' },
  { q: 'Posso sair quando quiser?',
    a: 'Sim. Não há fidelidade nem multa. Basta parar de ficar disponível ou pedir a exclusão da conta.' },
];

/* ─── Componentes auxiliares ─── */

function SectionHead({ kicker, title, sub }: { kicker: string; title: ReactNode; sub?: string }) {
  return (
    <div className="text-center mb-12 max-w-3xl mx-auto">
      <div className="text-xs font-bold text-brand-600 uppercase tracking-widest">{kicker}</div>
      <h2 className="mt-3 text-3xl lg:text-5xl font-bold tracking-tight leading-tight text-steel-900">{title}</h2>
      {sub && <p className="mt-4 text-base text-steel-600">{sub}</p>}
    </div>
  );
}

function Card({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="relative bg-white border border-steel-200 rounded-2xl p-5 shadow-sm hover:shadow-lg hover:border-brand-300 transition">
      <div className="absolute left-0 top-5 bottom-5 w-0.5 bg-brand-500 rounded-r" />
      <h3 className="font-bold text-base leading-tight text-steel-900 pl-3">{title}</h3>
      <p className="mt-1.5 text-sm text-steel-600 leading-relaxed pl-3">{desc}</p>
    </div>
  );
}

function DarkCard({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="bg-steel-800/60 border border-steel-700 rounded-2xl p-5">
      <h3 className="font-bold text-base leading-tight text-white">{title}</h3>
      <p className="mt-1.5 text-sm text-steel-300 leading-relaxed">{desc}</p>
    </div>
  );
}

function FlowStep({ n, title, desc }: { n: number; title: string; desc: string }) {
  return (
    <div className="flex items-start gap-4 bg-white border border-steel-200 rounded-2xl p-5 shadow-sm hover:shadow-md hover:border-brand-200 transition">
      <div className="h-12 w-12 rounded-full bg-brand-500 grid place-items-center font-bold text-xl shrink-0 shadow-lg shadow-brand-500/30 text-white">
        {n}
      </div>
      <div>
        <h3 className="font-bold text-lg leading-tight text-steel-900">{title}</h3>
        <p className="mt-1 text-sm text-steel-600 leading-relaxed">{desc}</p>
      </div>
    </div>
  );
}

function FaqItem({ q, a }: { q: string; a: string }) {
  return (
    <details className="group bg-white border border-steel-200 rounded-2xl px-5 py-4 shadow-sm open:border-brand-200">
      <summary className="flex items-center justify-between gap-4 cursor-pointer list-none font-bold text-steel-900">
        {q}
        <span className="text-brand-500 text-xl leading-none transition group-open:rotate-45">+</span>
      </summary>
      <p className="mt-3 text-sm text-steel-600 leading-relaxed">{a}</p>
    </details>
  );
}
