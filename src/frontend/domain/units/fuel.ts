const GALLONS_PER_LITER = 0.264172;
const LITERS_PER_GALLON = 3.78541;

export function litersToGallons(liters: number): number {
  return liters * GALLONS_PER_LITER;
}

export function gallonsToLiters(gallons: number): number {
  return gallons * LITERS_PER_GALLON;
}

export function fuelDisplayValue(liters: number, units: 'L' | 'gal'): number {
  return units === 'gal' ? litersToGallons(liters) : liters;
}

export function formatFuel(
  liters: number,
  units: 'L' | 'gal',
  decimals = 2
): string {
  const value = fuelDisplayValue(liters, units);
  return `${value.toFixed(decimals)} ${units}`;
}
