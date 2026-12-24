/** Pedido de avaliação no Google: mesmo texto na tela Avaliações, na conversa e na fila de aprovações */
const TEXT = `Oi, {nome}! Aqui é da {oficina} 😊
Obrigado por confiar no nosso serviço no seu {carro}. Sua opinião ajuda muito a gente! Pode nos avaliar no Google? Leva 30 segundos:
{link}

Se algo não saiu como esperado, é só responder essa mensagem que a gente resolve.`;

export function reviewText(v: { nome?: string | null; oficina?: string | null; carro?: string | null; link: string }) {
  return TEXT
    .replace('{nome}', () => v.nome || 'tudo bem')
    .replace('{oficina}', () => v.oficina || 'nossa oficina')
    .replace('{carro}', () => v.carro || 'veículo')
    .replace('{link}', () => v.link);
}
