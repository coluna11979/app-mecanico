import { Ban, CircleCheck, CircleDashed, CircleX, Clock, MessageCircle, ThumbsUp, TriangleAlert, UserX, Wrench, type LucideIcon } from 'lucide-react';

export type Tone = 'neutral' | 'info' | 'progress' | 'success' | 'warning' | 'danger';
export type StatusDef = { label: string; tone: Tone; icon: LucideIcon };

/** Fonte única: o mesmo status tem a mesma cor e o mesmo ícone em todo o CRM */
export const STATUS = {
  open:              { label: 'Aberta',                 tone: 'neutral',  icon: CircleDashed },
  awaiting_approval: { label: 'Aguardando aprovação',   tone: 'warning',  icon: Clock },
  approved:          { label: 'Aprovada',               tone: 'info',     icon: ThumbsUp },
  in_progress:       { label: 'Em andamento',           tone: 'progress', icon: Wrench },
  completed:         { label: 'Concluída',              tone: 'success',  icon: CircleCheck },
  cancelled:         { label: 'Cancelada',              tone: 'neutral',  icon: Ban },
  declined:          { label: 'Orçamento não aprovado', tone: 'warning',  icon: CircleX },
  paid:              { label: 'Pago',                   tone: 'success',  icon: CircleCheck },
  pending:           { label: 'A receber',              tone: 'warning',  icon: Clock },
  overdue:           { label: 'Atrasado',               tone: 'danger',   icon: TriangleAlert },
  /* agenda: confirmação do horário */
  confirmed:         { label: 'Confirmado',             tone: 'success',  icon: CircleCheck },
  to_confirm:        { label: 'A confirmar',            tone: 'warning',  icon: Clock },
  awaiting_reply:    { label: 'Aguardando resposta',    tone: 'warning',  icon: MessageCircle },
  no_show:           { label: 'Não veio',               tone: 'danger',   icon: UserX },
} satisfies Record<string, StatusDef>;

export type StatusKey = keyof typeof STATUS;
