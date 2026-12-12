// LongDrive — the garage catalogue, straight from the shared configuration
// (js/config.js → config.generated.ts): five cars unlocked by career
// distance, ten paints unlocked by career distance.
import { GARAGE } from '../engine/config.generated';
import type { SaveData } from '../persistence/save';

export type Car = (typeof GARAGE.cars)[number];
export const CARS: readonly Car[] = GARAGE.cars;
export const PAINTS = GARAGE.paints;
export type PaintKey = keyof typeof PAINTS;
export const PAINT_ORDER = Object.keys(PAINTS) as PaintKey[];

export function carById(id: string): Car {
  return CARS.find((c) => c.id === id) ?? CARS[0];
}

/** The selected car and its paint (hex) from a save. */
export function selectedLook(d: SaveData | null): { car: Car; paint: PaintKey; hex: string } {
  const car = carById(d?.garage.selected ?? CARS[0].id);
  const paint = ((d?.garage.paint[car.id] as PaintKey) ?? car.paint) as PaintKey;
  return { car, paint, hex: PAINTS[paint]?.hex ?? PAINTS.white.hex };
}

export const km = (m: number) => (m / 1000).toFixed(1);
