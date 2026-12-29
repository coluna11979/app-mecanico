// Link do Google Maps de uma oficina, sem chave de API: busca por nome + endereço.
// Se ela tiver perfil no Google, a busca abre o perfil; se não, mostra só o endereço.
export type GoogleLinkInput = {
  business_name: string;
  address?: string | null; number?: string | null; neighborhood?: string | null;
  city?: string | null; state?: string | null;
  google_review_url?: string | null;
};

export function googleMapsLink(w: GoogleLinkInput): string {
  // Alguns cadastros colam texto do cartão CNPJ no nome
  const name = w.business_name.replace(/\s*data de constitui.*$/i, '').trim();
  const street = [w.address, w.number].map(s => s?.trim()).filter(Boolean).join(', ');
  const query = [name, street, w.neighborhood?.trim(), w.city?.trim(), w.state?.trim()].filter(Boolean).join(', ');
  const url = new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api', '1');
  url.searchParams.set('query', query);
  // Link de avaliação já cadastrado tem o código exato do perfil
  const placeId = /[?&]placeid=([\w-]+)/i.exec(w.google_review_url ?? '')?.[1];
  if (placeId) url.searchParams.set('query_place_id', placeId);
  return url.toString();
}
