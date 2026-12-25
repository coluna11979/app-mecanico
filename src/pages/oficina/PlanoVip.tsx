import { Bot as LcBot, CircleCheck as LcCircleCheck, ClipboardList as LcClipboardList, MessageCircle as LcMessageCircle, Phone as LcPhone, Receipt as LcReceipt, Star as LcStar, Target as LcTarget } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import WorkshopLayout from '@/components/layout/WorkshopLayout';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/components/ui/Toast';
import { useWorkshopPlan } from '@/lib/plan';
import { fetchAll } from '@/lib/fetchAll';

/** Só o que já existe no sistema */
const BENEFITS: { icon: LucideIcon; title: string; desc: string }[] = [
  { icon: LcClipboardList, title: 'Gestão Completa incluída', desc: 'OS, agenda, clientes, check-up, caixa, contas a pagar, estoque, comissões e nota fiscal das peças.' },
  { icon: LcBot, title: 'Sócio com IA',             desc: 'Pergunte por texto ou voz como está a oficina: OS paradas, contas a vencer, comissões e estoque baixo.' },
  { icon: LcTarget, title: 'Quem está na hora de voltar', desc: 'A IA lista clientes sumidos e carros com revisão vencendo, com o telefone para você chamar.' },
  { icon: LcReceipt, title: 'Orçamentista com IA',      desc: 'Conversando com você, descobre o carro pela placa, abre a OS e lança os serviços com as peças.' },
  { icon: LcMessageCircle, title: 'Recepção no WhatsApp',     desc: 'A IA responde os clientes no número da sua oficina e reconhece quem já é da casa.' },
  { icon: LcStar, title: 'Pós-venda automático',     desc: 'Boas-vindas ao abrir a OS e, depois do serviço, agradecimento com o link de avaliação no Google.' },
];

const BEST_TIMES = ['Manhã', 'Tarde', 'Noite', 'Qualquer horário'];

/** (11) 95393-7618 enquanto digita */
function maskPhone(v: string) {
  const d = v.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '').slice(0, 11);
  if (d.length <= 2) return d ? `(${d}` : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

type Opportunity = { customers: number; sleeping: number; recs: number };

/** O que a base da oficina já mostra: clientes sumidos e recomendações em aberto */
function useOpportunity(wid: string | null) {
  const [data, setData] = useState<Opportunity | null>(null);
  useEffect(() => {
    if (!wid) return;
    let alive = true;
    (async () => {
      const [c, o, r] = await Promise.all([
        supabase.from('customers').select('id', { count: 'exact', head: true }).eq('workshop_id', wid),
        fetchAll((a, b) => supabase.from('service_orders').select('id, customer_id, completed_at')
          .eq('workshop_id', wid).eq('status', 'completed').is('quote_status', null)
          .not('customer_id', 'is', null).order('id').range(a, b)),
        supabase.from('service_recommendations').select('id', { count: 'exact', head: true })
          .eq('workshop_id', wid).eq('status', 'pending'),
      ]);
      if (!alive) return;
      const last = new Map<string, number>();
      for (const x of (o.data ?? []) as { customer_id: string; completed_at: string | null }[]) {
        if (!x.completed_at) continue;
        const t = new Date(x.completed_at).getTime();
        if (t > (last.get(x.customer_id) ?? 0)) last.set(x.customer_id, t);
      }
      const cutoff = Date.now() - 182 * 86400000;
      setData({
        customers: c.count ?? 0,
        sleeping: [...last.values()].filter(t => t < cutoff).length,
        recs: r.count ?? 0,
      });
    })();
    return () => { alive = false; };
  }, [wid]);
  return data;
}

function OppStat({ value, label, strong = false }: { value: number; label: string; strong?: boolean }) {
  return (
    <div>
      <div className={`text-2xl lg:text-3xl font-bold font-display ${strong ? 'text-ofc-info' : 'text-ofc-text'}`}>{value.toLocaleString('pt-BR')}</div>
      <div className="text-xs text-ofc-text-2 leading-tight">{label}</div>
    </div>
  );
}

export default function PlanoVip() {
  const { currentWorkshop, profile, user } = useAuth();
  const wid = currentWorkshop?.id ?? null;
  const { plan, isVip, request, loading, refresh } = useWorkshopPlan(wid);
  const [form, setForm] = useState({ name: '', phone: '', time: 'Qualquer horário', message: '' });
  const [sending, setSending] = useState(false);
  const opp = useOpportunity(wid);

  useEffect(() => {
    setForm(f => ({ ...f, name: f.name || profile?.full_name || '', phone: f.phone || maskPhone(profile?.phone ?? '') }));
  }, [profile?.full_name, profile?.phone]);

  const open = request && (request.status === 'pending' || request.status === 'contacted');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!wid) return;
    if (form.phone.replace(/\D/g, '').length < 10) { toast.error('Informe um telefone com DDD para nosso time te ligar.'); return; }
    setSending(true);
    const { error } = await supabase.from('vip_requests').insert({
      workshop_id: wid, requested_by: user?.id ?? null,
      contact_name: form.name.trim() || null, phone: form.phone.trim(),
      best_time: form.time, message: form.message.trim() || null,
    });
    setSending(false);
    if (error) {
      toast.error(error.code === '23505' ? 'Você já tem uma solicitação em andamento.' : 'Não foi possível enviar: ' + error.message);
      refresh();
      return;
    }
    toast.success('Solicitação enviada! Nosso time vai entrar em contato');
    refresh();
  }

  return (
    <WorkshopLayout>
      <div className="ofc-os max-w-4xl mx-auto space-y-6">
        {/* Hero */}
        <div className="card !p-6 lg:!p-8">
          <div className="text-[11px] font-bold uppercase tracking-widest text-ofc-text-3">Plano VIP</div>
          <h1 className="text-2xl lg:text-3xl font-bold mt-2 max-w-2xl">
            A gestão completa da sua oficina, com agentes de IA trabalhando junto.
          </h1>
          <p className="text-ofc-text-2 mt-2 max-w-2xl text-sm">
            Eles atendem no WhatsApp, abrem OS e respondem suas perguntas usando os dados da própria oficina.
          </p>
          {isVip && (
            <div className="mt-4 inline-flex items-center gap-2 bg-ofc-success/20 border border-ofc-success/30 text-ofc-success rounded-full px-4 py-1.5 text-sm font-semibold">
              Sua oficina é VIP{plan?.vip_until ? ` até ${new Date(plan.vip_until).toLocaleDateString('pt-BR')}` : ''}
            </div>
          )}
        </div>

        {/* A oportunidade na base da própria oficina */}
        {opp && opp.customers >= 5 && (opp.sleeping > 0 || opp.recs > 0) && (
          <div className="card border-2 border-ofc-primary/40 !bg-ofc-primary-soft">
            <div className="text-[10px] font-bold uppercase tracking-widest text-ofc-info">Na sua oficina hoje</div>
            <div className="grid grid-cols-3 gap-3 mt-3">
              <OppStat value={opp.customers} label="clientes cadastrados" />
              <OppStat value={opp.sleeping} label="não voltam há mais de 6 meses" strong />
              <OppStat value={opp.recs} label="serviços recomendados ainda não feitos" strong />
            </div>
            <p className="text-sm text-ofc-text-2 mt-3">
              No VIP, a IA mostra quem são esses clientes para você chamar de volta.
            </p>
          </div>
        )}

        {/* Benefícios */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {BENEFITS.map(b => (
            <div key={b.title} className="card">
              <b.icon className="w-6 h-6 text-ofc-text-2" aria-hidden />
              <div className="font-bold mt-2">{b.title}</div>
              <p className="text-sm text-ofc-text-3 mt-1">{b.desc}</p>
            </div>
          ))}
        </div>
        <p className="text-xs text-ofc-text-3 -mt-2">
          O valor é definido depois de um diagnóstico da sua oficina, conforme as integrações e o uso da IA. A implantação, a personalização e o treinamento são cobrados uma vez.
        </p>

        {/* Ação */}
        {loading ? (
          <div className="card h-40 animate-pulse" />
        ) : isVip ? (
          <div className="card text-center py-8">
            <LcCircleCheck className="w-9 h-9 mx-auto text-ofc-success" aria-hidden />
            <h2 className="text-lg font-bold mt-2">Você já é VIP</h2>
            <p className="text-sm text-ofc-text-3 mt-1">Qualquer dúvida, fale com nosso time pelo WhatsApp de suporte.</p>
          </div>
        ) : open ? (
          <div className="card border-2 border-ofc-primary/40">
            <div className="flex items-start gap-3">
              <LcPhone className="w-7 h-7 shrink-0 text-ofc-text-2" aria-hidden />
              <div>
                <h2 className="text-lg font-bold">Recebemos sua solicitação!</h2>
                <p className="text-sm text-ofc-text-2 mt-1">
                  {request!.status === 'contacted'
                    ? 'Nosso time já está conversando com você. Assim que o combinado for fechado, liberamos o VIP na sua oficina.'
                    : `Um colaborador do MecânicoApp vai entrar em contato pelo ${request!.phone ?? 'telefone informado'}${request!.best_time && request!.best_time !== 'Qualquer horário' ? `, no período da ${request!.best_time.toLowerCase()}` : ''}.`}
                </p>
                <p className="text-xs text-ofc-text-3 mt-2">Solicitado em {new Date(request!.created_at).toLocaleDateString('pt-BR')}.</p>
              </div>
            </div>
          </div>
        ) : (
          <>
          {/* Como funciona */}
          <div className="grid sm:grid-cols-3 gap-3">
            {[
              ['1', 'Você solicita', 'Leva 30 segundos, aqui embaixo.'],
              ['2', 'Fazemos o diagnóstico', 'Entendemos sua oficina e apresentamos o valor.'],
              ['3', 'Implantamos com você', 'Configuração, personalização e treinamento.'],
            ].map(([n, t, d]) => (
              <div key={n} className="flex items-start gap-3 bg-ofc-surface rounded-ofc-card px-4 py-3 border border-ofc-line">
                <div className="h-8 w-8 rounded-full bg-ofc-primary text-ofc-on-primary font-bold grid place-items-center shrink-0">{n}</div>
                <div>
                  <div className="font-semibold text-sm">{t}</div>
                  <div className="text-xs text-ofc-text-3">{d}</div>
                </div>
              </div>
            ))}
          </div>
          <form onSubmit={submit} className="card space-y-4">
            <div>
              <h2 className="text-lg font-bold">Quero ser VIP</h2>
              <p className="text-sm text-ofc-text-3">
                Deixe seu contato: um colaborador do MecânicoApp liga para você, faz o diagnóstico e apresenta o valor.
                Sem compromisso.
              </p>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="label">Seu nome</label>
                <input className="input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label className="label">Telefone / WhatsApp *</label>
                <input className="input" inputMode="tel" placeholder="(11) 99999-9999" value={form.phone}
                  onChange={e => setForm({ ...form, phone: maskPhone(e.target.value) })} />
              </div>
            </div>
            <div>
              <label className="label">Melhor horário para falarmos</label>
              <div className="flex flex-wrap gap-1.5">
                {BEST_TIMES.map(t => (
                  <button key={t} type="button" onClick={() => setForm({ ...form, time: t })}
                    className={`text-sm px-3 py-1.5 rounded-full border transition ${form.time === t ? 'bg-ofc-primary text-ofc-on-primary border-ofc-primary/40' : 'bg-ofc-surface text-ofc-text-2 border-ofc-line hover:border-ofc-primary/40'}`}>
                    {t}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="label">Quer contar algo? (opcional)</label>
              <textarea className="input" rows={2} placeholder="Ex.: tenho 800 clientes na base e quero trazer eles de volta"
                value={form.message} onChange={e => setForm({ ...form, message: e.target.value })} />
            </div>
            {request?.status === 'declined' && (
              <p className="text-xs text-ofc-text-3">Da última vez não fechamos — sem problema, pode solicitar de novo quando quiser.</p>
            )}
            <button className="btn-primary btn-lg w-full" disabled={sending}>
              {sending ? 'Enviando…' : 'Pedir meu diagnóstico'}
            </button>
          </form>
          </>
        )}
      </div>
    </WorkshopLayout>
  );
}
