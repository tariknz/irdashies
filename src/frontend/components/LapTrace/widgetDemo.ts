import { useEffect } from 'react';
import { useLapTraceStore } from '@irdashies/context';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { makeSyntheticLapTrace } from './fixtures/syntheticLap';
import { useReferenceLap } from './hooks/useReferenceLap';

const SEED_INTERVAL_MS = 400;

const seedDemoReference = () => {
  const state = useLapTraceStore.getState();
  if (state.referenceLap) return;
  state.showDemoReference(
    makeSyntheticLapTrace({
      trackLengthM: state.trackLengthM > 0 ? state.trackLengthM : 5220,
      trackId: state.trackId ?? 465,
      carPath: state.carPath || 'bmwm4gt4',
    })
  );
};

const useDemoReferenceLap = () => {
  useEffect(() => {
    seedDemoReference();
    const timer = setInterval(seedDemoReference, SEED_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      useLapTraceStore.getState().hideDemoReference();
    };
  }, []);
  return useLapTraceStore((s) => s.referenceLap);
};

export default defineWidgetDemo('laptrace', [
  demoValue(useReferenceLap, useDemoReferenceLap),
]);
