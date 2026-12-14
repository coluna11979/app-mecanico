// /cadastro/documentos sem login (link que o robô do WhatsApp manda): quem já fez o pré-cadastro
// só digita o e-mail do cadastro e envia os documentos — sem senha, sem "Acesso equipe",
// sem "Criar conta". No fim, o próximo passo é o WhatsApp.
import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '@/components/Logo';
import { DocumentChecklist } from '@/components/signup/DocumentChecklist';
import { WhatsAppHelp } from '@/components/signup/WhatsAppHelp';
import { UploadProblem } from '@/lib/approvalAttachments';
import { checkGuestDocs, uploadGuestDoc, type GuestDocState, type GuestReason } from '@/lib/guestDocs';
import {
  docSlotsFor, docsSummary, joinLabels, type DocSlot, type SignupRole,
} from '@/lib/signupDocuments';
import type { DocType } from '@/types/database';

type Step = 'email' | 'docs' | 'done';

const UPLOAD_PROBLEM: Partial<Record<GuestReason, string>> = {
  too_big: 'Arquivo muito grande (máx 10 MB).',
  bad_type: 'Formato não aceito. Use foto (JPG, PNG, HEIC) ou PDF.',
  limit: 'Muitos envios seguidos. Espere um pouco e tente de novo.',
  approved: 'Seu cadastro já foi aprovado. Entre na sua conta para continuar.',
  login: 'Entre na sua conta para continuar.',
};

export function GuestDocuments() {
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<GuestReason | null>(null);
  const [role, setRole] = useState<SignupRole>('mechanic');
  const [docs, setDocs] = useState<Record<DocType, GuestDocState> | null>(null);
  const [nudge, setNudge] = useState<DocType[]>([]);

  const roleLabel = role === 'workshop' ? 'oficina' : 'mecânico';
  const slots = docSlotsFor(role);
  const states = docs ?? ({} as Record<DocType, GuestDocState>);
  const summary = docsSummary(slots, states);
  const stillMissing = nudge.filter(t => states[t]?.status !== 'sent');

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setChecking(true);
    setProblem(null);
    const r = await checkGuestDocs(email);
    setChecking(false);
    if (!r.ok) { setProblem(r.reason); return; }
    setRole(r.role);
    setDocs(r.docs);
    setNudge([]);
    setStep('docs');
  }

  async function upload(slot: DocSlot, file: File) {
    const r = await uploadGuestDoc(email, slot.type, file);
    if (!r.ok) {
      const msg = UPLOAD_PROBLEM[r.reason];
      if (msg) throw new UploadProblem(msg);
      throw new Error(r.reason);
    }
    setDocs(r.docs);
  }

  function finish() {
    if (summary.complete) { setStep('done'); return; }
    const missing = summary.pending.map(s => s.type);
    setNudge(missing);
    document.getElementById(`doc-${missing[0]}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function changeEmail() {
    setStep('email');
    setDocs(null);
    setProblem(null);
  }

  return (
    <div className="min-h-screen bg-steel-50 px-4 py-8 sm:py-10">
      <div className="mx-auto max-w-xl">
        <div className="mb-6 flex justify-center sm:justify-start"><Logo /></div>

        <div className="card">
          {step === 'email' && (
            <>
              <h1 className="text-2xl font-bold">Envie seus documentos</h1>
              <p className="mt-1 text-sm leading-relaxed text-steel-600">
                Digite o e-mail que você usou no cadastro.
              </p>

              <form onSubmit={onSubmit} className="mt-6 space-y-4">
                <div>
                  <label className="label" htmlFor="guest-email">E-mail</label>
                  <input
                    id="guest-email"
                    className="input"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    required
                    value={email}
                    onChange={e => { setEmail(e.target.value); setProblem(null); }}
                    placeholder="voce@email.com"
                  />
                </div>
                {problem && <EmailProblem reason={problem} />}
                {/* Conta que entra pelo login: o caminho é o "Entrar" do aviso */}
                {problem !== 'approved' && problem !== 'login' && (
                  <button className="btn-primary btn-lg w-full" disabled={checking}>
                    {checking ? 'Procurando…' : 'Continuar'}
                  </button>
                )}
              </form>
            </>
          )}

          {step === 'docs' && (
            <>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 text-sm text-steel-500">
                  <div>Cadastro de {roleLabel}</div>
                  <div className="font-semibold text-steel-700 [overflow-wrap:anywhere]">{email.trim()}</div>
                </div>
                <button
                  type="button"
                  onClick={changeEmail}
                  className="-mr-2 shrink-0 rounded-lg px-2 py-2 text-xs font-semibold text-steel-600 underline underline-offset-2 hover:text-steel-900"
                >
                  Trocar e-mail
                </button>
              </div>

              <h1 className="mt-2 text-2xl font-bold">
                {summary.complete ? 'Tudo enviado' : 'Envie seus documentos'}
              </h1>
              <p className="mt-1 text-sm leading-relaxed text-steel-600">
                {summary.complete
                  ? 'Recebemos seus documentos. Toque em "Concluir" para ver o próximo passo.'
                  : 'Tire a foto ou escolha o arquivo de cada documento. Cada um fica salvo assim que sobe.'}
              </p>

              <div className="mt-5">
                <DocumentChecklist
                  uploadFile={upload}
                  slots={slots}
                  states={states}
                  onUploaded={() => {}}
                  highlight={stillMissing}
                />
              </div>

              {stillMissing.length > 0 && (
                <p className="mt-3 text-sm font-semibold text-brand-700" role="status">
                  Falta enviar {joinLabels(slots.filter(s => stillMissing.includes(s.type)).map(s => s.label))}.
                </p>
              )}

              <button type="button" onClick={finish} className="btn-primary btn-lg mt-5 w-full">
                {summary.complete ? 'Concluir' : `Enviar documentos (${summary.done} de ${summary.total})`}
              </button>

              {/* Com tudo enviado, o WhatsApp vem no "Concluir" */}
              {!summary.complete && (
                <WhatsAppHelp
                  message={`Olá! Acabei de me cadastrar como ${roleLabel} no MecânicoApp`}
                  className="mt-4"
                />
              )}
            </>
          )}

          {step === 'done' && (
            <div className="text-center">
              <div className="text-5xl" aria-hidden>✅</div>
              <h1 className="mt-3 text-2xl font-bold">Documentos enviados</h1>
              <p className="mt-1 text-sm leading-relaxed text-steel-600">
                Obrigado! O próximo passo do seu cadastro é pelo WhatsApp: toque no botão abaixo para continuar.
              </p>
              <WhatsAppHelp
                variant="solid"
                label="Continuar no WhatsApp"
                message={`Olá! Acabei de enviar meus documentos como ${roleLabel} no MecânicoApp`}
                className="mt-5"
              />
            </div>
          )}

          <p className="mt-5 text-center text-[11px] text-steel-400">
            🔒 Seus documentos ficam protegidos. Só a equipe de análise vê.
          </p>
        </div>
      </div>
    </div>
  );
}

function EmailProblem({ reason }: { reason: GuestReason }) {
  const box = 'rounded-lg bg-alert-500/10 px-3 py-2 text-sm text-alert-700';
  if (reason === 'invalid_email') return <div className={box}>Confira o e-mail: parece que falta alguma parte.</div>;
  if (reason === 'not_found') {
    return (
      <div className="space-y-3">
        <div className={box}>Não achamos cadastro com esse e-mail. Confira se é o mesmo que você usou no cadastro.</div>
        <WhatsAppHelp message="Olá! Não achei meu cadastro no MecânicoApp" />
      </div>
    );
  }
  if (reason === 'approved' || reason === 'login') {
    return (
      <div className="rounded-lg bg-steel-100 px-3 py-3 text-sm text-steel-700">
        {reason === 'approved'
          ? 'Seu cadastro já foi aprovado. Entre com seu e-mail e senha.'
          : 'Entre na sua conta para ver como está seu cadastro.'}
        <Link
          to={reason === 'approved' ? '/login' : '/login?next=/aguardando-aprovacao'}
          className="mt-2 flex min-h-[44px] items-center justify-center rounded-xl bg-steel-900 px-4 text-sm font-semibold text-white"
        >
          Entrar
        </Link>
      </div>
    );
  }
  return <div className={box}>Não deu para buscar agora. Confira a internet e tente de novo.</div>;
}
