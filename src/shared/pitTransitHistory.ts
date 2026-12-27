import type { PitStopModelFile, PitTransitSample } from '@irdashies/types';

export const MAX_SAMPLES_PER_KEY = 12;
export const MAX_OBSERVATIONS_PER_KEY = 96;

export const emptyPitStopModel = (): PitStopModelFile => ({
  version: 1,
  transit: {},
  service: {},
  overrides: {},
  order: [],
});

export const capServiceSamples = <T>(samples: readonly T[]): T[] =>
  samples.slice(-MAX_SAMPLES_PER_KEY);

// A popular car can fill the ordinary history within one pit cycle.
// Give official observations their own budget, separate from the driver.
export function capTransitSamples(
  samples: readonly PitTransitSample[],
  extended = true
) {
  const counts = { player: 0, opponent: 0, observed: 0 };
  const kept: PitTransitSample[] = [];
  for (let i = samples.length - 1; i >= 0; i--) {
    const sample = samples[i];
    const source = extended && sample.observation ? 'observed' : sample.source;
    const limit =
      source === 'observed' ? MAX_OBSERVATIONS_PER_KEY : MAX_SAMPLES_PER_KEY;
    if (counts[source]++ < limit) kept.push(sample);
  }
  return kept.reverse();
}
