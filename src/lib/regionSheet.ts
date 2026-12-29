// Lista de contatos por região em planilha do Excel (abre também no Google Planilhas).
import type { RegionKind, RegionRow } from '@/components/admin/RegionBreakdown';
import { fmtPhone, waNumber } from '@/components/os/osHelpers';
import { normPlace, regionOf, REGION_LABEL } from './regions';
import { vehicleTypeInfo } from './vehicleTypes';
import { buildXlsx, type Cell, type Column } from './xlsx';

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

export function regionSheet(rows: RegionRow[], kind: RegionKind, statusLabel: (s: string) => string,
  /** Só oficina: qualificação da estrutura, pelo id da loja */
  structureOf?: (id: string) => string): Promise<Uint8Array> {
  const shop = kind === 'workshop';
  const columns: Column[] = [
    ...(shop ? ['Oficina', 'Responsável'] : ['Nome']),
    'Telefone', 'WhatsApp', 'Situação', ...(structureOf ? ['Estrutura'] : []), 'Região', 'Área', 'Bairro', 'Cidade', 'UF', 'CEP', 'Veículos', 'Cadastro em',
  ].map(title => ({ title }));

  const lines = rows
    .map(r => ({ r, place: regionOf(r) }))
    .sort((a, b) =>
      REGION_LABEL[a.place.region].localeCompare(REGION_LABEL[b.place.region], 'pt-BR')
      || a.place.area.localeCompare(b.place.area, 'pt-BR')
      || clean(a.r.neighborhood).localeCompare(clean(b.r.neighborhood), 'pt-BR')
      || a.r.name.localeCompare(b.r.name, 'pt-BR'))
    .map(({ r, place }): Cell[] => {
      const wa = waNumber(r.phone);
      const cep = (r.cep ?? '').replace(/\D/g, '');
      return [
        ...(shop ? [clean(r.name), clean(r.ownerName)] : [clean(r.name)]),
        fmtPhone(r.phone), wa ? { text: 'Abrir conversa', url: `https://wa.me/${wa}` } : '', statusLabel(r.status),
        ...(structureOf ? [structureOf(r.id)] : []),
        REGION_LABEL[place.region], place.area, clean(r.neighborhood), clean(r.city), clean(r.state),
        cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : cep,
        r.vehicleTypes.map(t => vehicleTypeInfo(t)?.short ?? t).join(', '), new Date(r.createdAt),
      ];
    });
  return buildXlsx(shop ? 'Oficinas' : 'Mecânicos', columns, lines);
}

/** "mecanicos-sao-paulo-zona-sul-2026-12-28.xlsx" */
export function regionSheetName(kind: RegionKind, label: string, now = new Date()): string {
  const slug = normPlace(label).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  return `${kind === 'workshop' ? 'oficinas' : 'mecanicos'}-${slug}-${day}.xlsx`;
}

export function downloadXlsx(name: string, data: Uint8Array) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
