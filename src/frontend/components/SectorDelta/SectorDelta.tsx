import type { SectorDeltaConfig } from '@irdashies/types';
import { SectorDeltaDisplay } from './SectorDeltaDisplay';
import { useSectorDeltaData } from './hooks/useSectorDeltaData';

export const SectorDelta = (config: SectorDeltaConfig) => {
  const { data, sample } = useSectorDeltaData(config);
  return <SectorDeltaDisplay {...config} data={data} sample={sample} />;
};
