// Lista de contatos por região em CSV (abre direto no Excel e no Google Planilhas).
import type { RegionKind, RegionRow } from '@/components/admin/RegionBreakdown';
import { fmtPhone, waNumber } from '@/components/os/osHelpers';
import { normPlace, regionOf, REGION_LABEL } from './regions';
import { dateTimeBR } from './relativeTime';
import { vehicleTypeInfo } from './vehicleTypes';

/** Aspas escapadas; texto que começa como fórmula ganha ' para o Excel não executar */
const cell = (v: string) => {
  const s = v.replace(/\s+/g, ' ').trim();
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export function regionCsv(rows: RegionRow[], kind: RegionKind, statusLabel: (s: string) => string): string {
  const shop = kind === 'workshop';
  const head = [...(shop ? ['Oficina', 'Responsável'] : ['Nome']),
    'Telefone', 'WhatsApp', 'Situação', 'Região', 'Área', 'Bairro', 'Cidade', 'UF', 'CEP', 'Veículos', 'Cadastro em'];
  const lines = rows
    .map(r => ({ r, place: regionOf(r) }))
    .sort((a, b) =>
      REGION_LABEL[a.place.region].localeCompare(REGION_LABEL[b.place.region], 'pt-BR')
      || a.place.area.localeCompare(b.place.area, 'pt-BR')
      || (a.r.neighborhood ?? '').localeCompare(b.r.neighborhood ?? '', 'pt-BR')
      || a.r.name.localeCompare(b.r.name, 'pt-BR'))
    .map(({ r, place }) => {
      const wa = waNumber(r.phone);
      const cep = (r.cep ?? '').replace(/\D/g, '');
      return [...(shop ? [r.name, r.ownerName] : [r.name]),
        fmtPhone(r.phone), wa ? `https://wa.me/${wa}` : '', statusLabel(r.status),
        REGION_LABEL[place.region], place.area, r.neighborhood ?? '', r.city ?? '', r.state ?? '',
        cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : cep,
        r.vehicleTypes.map(t => vehicleTypeInfo(t)?.short ?? t).join(', '), dateTimeBR(r.createdAt)];
    });
  // BOM no início: sem ele o Excel erra os acentos
  return '\uFEFF' + [head, ...lines].map(l => l.map(cell).join(';')).join('\r\n');
}

/** "mecanicos-sao-paulo-zona-sul-2026-12-28.csv" */
export function regionCsvName(kind: RegionKind, label: string, now = new Date()): string {
  const slug = normPlace(label).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  return `${kind === 'workshop' ? 'oficinas' : 'mecanicos'}-${slug}-${day}.csv`;
}

export function downloadCsv(name: string, csv: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
