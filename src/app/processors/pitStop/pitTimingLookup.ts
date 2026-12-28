import type { PitTimingCatalogue } from '../../../shared/pitTimingCatalogue';
import { ruleFamilyFromTag } from './pitServiceRules';

export const timingKey = (
  track: number,
  carClass: number,
  kph: number,
  car?: number
) =>
  [track, carClass === 0 ? 'car-' + car : carClass, Math.round(kph * 10)].join(
    ':'
  );

// iRacing car IDs grouped by the classes used in the lane catalogue. A
// single-class AI grid can report class 0 for every car. Only infer a class
// for a seed lookup, never for race order, driver votes or observations.
const aiClasses = new Map<number, number>();
for (const [classId, cars] of [
  [100, [92, 93, 102, 109, 127]], // GTE
  [2523, [128]], // Dallara P217
  [2708, [132, 156, 169, 173, 176, 184, 185, 188, 194, 206, 220]], // GT3
  [3188, [148]], // FIA F4
  [4012, [160]], // GR86
  [4018, [165]], // Ligier JS P320
  [4029, [159, 168, 170, 174, 196, 212]], // GTP
] as const) {
  for (const car of cars) aiClasses.set(car, classId);
}

// Keys use tenths of a km/h. A whole-number session limit can differ from
// a converted catalogue limit by up to half a km/h. Bound the lookup to
// eleven keys and decline an ambiguous nearest match.
function laneSeed(table: PitTimingCatalogue, prefix: string, kph: number) {
  const speed = Math.round(kph * 10);
  const exact = table[prefix + speed];
  if (exact?.source === 'baseline') return exact;
  let closest: PitTimingCatalogue[string] | undefined;
  let distance = Infinity;
  for (let offset = -5; offset <= 5; offset++) {
    if (!offset) continue;
    const candidate = table[prefix + (speed + offset)];
    if (candidate?.source !== 'baseline') continue;
    const delta = Math.abs(kph * 10 - (speed + offset));
    if (delta > 5 || delta > distance) continue;
    closest = delta === distance ? undefined : candidate;
    distance = delta;
  }
  return closest;
}

export function catalogueLane(
  table: PitTimingCatalogue,
  track: number,
  carClass: number,
  kph: number,
  car: number,
  aiRuleSet?: string
) {
  const key = timingKey(track, carClass, kph, car);
  const exact = table[key];
  let baseline = exact?.source === 'baseline' ? exact : undefined;
  if (!exact && kph > 0 && Number.isFinite(kph)) {
    const group =
      carClass === 0 && aiRuleSet !== undefined ? aiClasses.get(car) : carClass;
    // IMSA GT3 excludes the Audi R8 EVO II (176). Prefer its series-specific
    // estimate for eligible cars, then the general GT3 class.
    if (carClass === 0 && group === 2708 && car !== 176 && aiRuleSet === 'imsa')
      baseline = laneSeed(table, track + ':4011:', kph);
    if (group) baseline ??= laneSeed(table, track + ':' + group + ':', kph);
    baseline ??= laneSeed(table, 'layout:' + track + ':', kph);
  }
  return {
    catalogue:
      exact && !exact.source
        ? {
            ...exact,
            approachSeconds: table['approach:' + key]?.seconds,
            mergeSeconds: table['merge:' + key]?.seconds,
          }
        : undefined,
    catalogueObserved: table['observed:' + key],
    baseline,
  };
}

// Never send a free-form asset tag or assume every unknown tag is default.
export function serviceKey(car: number, tag: string) {
  const family = ruleFamilyFromTag(tag);
  if (tag !== family) return null;
  return family + ':' + car;
}

export function catalogueService(
  table: PitTimingCatalogue,
  car: number,
  tag: string
) {
  const key = serviceKey(car, tag);
  if (!key) return;
  const fuel = table['fuel10:' + key];
  const tyres = table['tyres4:' + key];
  return {
    tenLitreSeconds: fuel?.seconds,
    fuelBaselineSpread: fuel?.source === 'baseline' ? fuel.spread : undefined,
    overheadSeconds: table['overhead:' + key]?.seconds,
    fourTyreStopSeconds: tyres?.seconds,
    tyreBaselineSpread: tyres?.source === 'baseline' ? tyres.spread : undefined,
  };
}
