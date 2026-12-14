// Botão que abre o WhatsApp do atendimento de leads (IA Contec) com uma mensagem curta
// dizendo se é mecânico ou oficina e em que ponto está — a automação vê o resto.
//  - "Quero mais informações" (discreto): tela de documentos e, no formulário, só quando dá erro
//    (nas etapas normais não, para ninguém sair do cadastro pela metade).
//  - "Continuar no WhatsApp" (verde cheio): depois que mandou os documentos — os próximos
//    passos do cadastro são tratados por lá.

/** WhatsApp do atendimento de cadastros: (11) 91549-6213 */
export const SIGNUP_HELP_WHATSAPP = '5511915496213';
const SIGNUP_HELP_LABEL = '(11) 91549-6213';

export function WhatsAppHelp({
  message, label = 'Quero mais informações', variant = 'soft', className = '',
}: {
  message: string;
  label?: string;
  variant?: 'soft' | 'solid';
  className?: string;
}) {
  const href = `https://wa.me/${SIGNUP_HELP_WHATSAPP}?text=${encodeURIComponent(message)}`;
  const look = variant === 'solid'
    // tom 700: texto branco legível (o 500 com branco fica com pouco contraste)
    ? 'border-transparent bg-signal-700 text-white shadow-md hover:bg-signal-800'
    : 'border-signal-300 bg-signal-500/5 text-signal-700 hover:bg-signal-500/10';
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${label}: abrir o WhatsApp ${SIGNUP_HELP_LABEL}`}
      className={`flex min-h-[52px] w-full items-center gap-3 rounded-xl border px-4 py-2.5 transition active:scale-[0.98] ${look} ${className}`}
    >
      <svg viewBox="0 0 24 24" className="h-6 w-6 shrink-0" fill="currentColor" aria-hidden>
        <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.39-1.47-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.08.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.19 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35zM12.05 21.5h-.01a9.43 9.43 0 01-4.8-1.32l-.35-.2-3.57.93.96-3.48-.23-.36a9.4 9.4 0 01-1.44-5.02c0-5.2 4.24-9.44 9.45-9.44a9.38 9.38 0 016.68 2.77 9.38 9.38 0 012.76 6.68c0 5.2-4.24 9.44-9.45 9.44zm8.04-17.48A11.3 11.3 0 0012.05.7C5.78.7.67 5.8.67 12.08c0 2 .52 3.96 1.52 5.69L.57 23.7l6.06-1.59a11.35 11.35 0 005.42 1.38h.01c6.27 0 11.38-5.1 11.38-11.38 0-3.04-1.18-5.9-3.35-8.06z" />
      </svg>
      <span className={`min-w-0 flex-1 text-left font-semibold ${variant === 'solid' ? 'text-base' : 'text-sm'}`}>{label}</span>
      <span className="shrink-0 text-lg" aria-hidden>→</span>
    </a>
  );
}
