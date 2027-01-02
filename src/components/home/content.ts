/**
 * Conteúdo editável da home. Os números ficam aqui de propósito:
 * nada inventado vai pro ar. Enquanto um valor for `null`, a home mostra os
 * fatos verificáveis no lugar. Depoimentos entram quando houver material real.
 */

export interface Metric {
  /** Valor real, já formatado (ex.: "1.240"). `null` = ainda não temos o dado. */
  value: string | null;
  label: string;
}

/** TODO(dados reais): preencher com números do banco antes de publicar. */
export const METRICS: Metric[] = [
  { value: null, label: 'oficinas cadastradas' },
  { value: null, label: 'profissionais verificados' },
  { value: null, label: 'serviços realizados' },
  { value: null, label: 'avaliação média' },
];

/** Fatos verdadeiros hoje — aparecem enquanto METRICS não tiver dados. */
export const FACTS: { title: string; desc: string }[] = [
  { title: 'Cadastro gratuito', desc: 'Sem mensalidade para oficina nem para mecânico.' },
  { title: 'Análise de cada cadastro', desc: 'Nossa equipe revisa todo perfil antes de liberar.' },
  { title: 'Avaliação a cada serviço', desc: 'Reputação construída trabalho a trabalho.' },
  { title: 'Sem disputa por vaga', desc: 'Sem leilão de preço entre profissionais.' },
];

export const FAQ: { q: string; a: string }[] = [
  { q: 'O MecânicoApp substitui a minha equipe?',
    a: 'Não. Sua equipe continua sendo a base da oficina. O MecânicoApp entra quando você precisa de reforço: alguém faltou, o pátio encheu ou chegou um serviço fora da especialidade do time.' },
  { q: 'Como sei quem vai entrar na minha oficina?',
    a: 'Assim que um profissional aceita, você vê quem é, a nota e quantos serviços já fez na plataforma. Cada cadastro passa por análise da nossa equipe antes de ser liberado.' },
  { q: 'Os mecânicos disputam o serviço entre si?',
    a: 'Não. A oficina publica a demanda com o valor definido e o primeiro profissional que aceita fica com o serviço. Quem a oficina já salvou nos preferidos também pode receber pedidos só para ele. Não existe leilão de preço.' },
  { q: 'Quanto custa?',
    a: 'O cadastro é gratuito e não tem mensalidade. A plataforma só cobra quando um serviço é realizado, e os valores aparecem antes de qualquer confirmação.' },
  { q: 'Como funciona o pagamento?',
    a: 'O pagamento do serviço é feito pela plataforma. O mecânico recebe depois que a oficina confirma a conclusão, e tudo fica registrado no histórico dos dois lados.' },
  { q: 'Posso ser mecânico na plataforma tendo carteira assinada?',
    a: 'Pode. A plataforma também foi pensada para folgas, sábados e contraturno. Vale só conferir se o seu contrato tem cláusula de exclusividade.' },
  { q: 'Preciso ter ferramenta ou espaço próprio?',
    a: 'Não. O serviço é feito na oficina, com a estrutura dela. O mecânico entra com a mão de obra e o conhecimento.' },
  { q: 'O sistema de gestão é obrigatório?',
    a: 'Não. Você pode começar só chamando profissionais e adotar ordens de serviço, clientes, veículos e agenda no seu ritmo.' },
];
