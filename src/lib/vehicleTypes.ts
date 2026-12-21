// Nicho de veículos que o mecânico / a oficina atende.
// Por enquanto serve para separar os cadastros (gestão); não muda quem vê cada demanda.
export type VehicleType = 'carros' | 'motos' | 'diesel' | 'onibus' | 'agricolas';

export const VEHICLE_TYPES: { key: VehicleType; label: string; short: string; emoji: string }[] = [
  { key: 'carros',    label: 'Carros e utilitários',                     short: 'Carros',    emoji: '🚗' },
  { key: 'motos',     label: 'Motos',                                     short: 'Motos',     emoji: '🏍️' },
  { key: 'diesel',    label: 'Caminhões e linha diesel (leve a pesado)',  short: 'Diesel',    emoji: '🚚' },
  { key: 'onibus',    label: 'Ônibus e vans',                             short: 'Ônibus',    emoji: '🚌' },
  { key: 'agricolas', label: 'Máquinas agrícolas e pesadas',              short: 'Máquinas',  emoji: '🚜' },
];

export function vehicleTypeInfo(key: string) {
  return VEHICLE_TYPES.find(v => v.key === key);
}
