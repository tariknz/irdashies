import type { DeltaSpeedConfig } from '@irdashies/types';
import { DeltaSpeedDisplay } from './DeltaSpeedDisplay';
import { useDeltaSpeed } from './hooks/useDeltaSpeed';

export const DeltaSpeed = (config: DeltaSpeedConfig) => {
  const deltaKph = useDeltaSpeed();
  return <DeltaSpeedDisplay {...config} deltaKph={deltaKph} />;
};
