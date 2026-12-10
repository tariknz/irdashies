import { useEffect } from 'react';
import { useSectorDeltas, useSectorTimingStore } from '@irdashies/context';
import type { SectorDeltaConfig } from '@irdashies/types';
import { getSectorDeltaThresholdFractions } from '@irdashies/domain/sectors/sectorColorUtils';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import type { SectorDeltaData } from '../SectorDeltaDisplay';

export interface SectorDeltaView {
  data: SectorDeltaData;
  sample: boolean;
}

const useLiveSectorDeltaData = (config: SectorDeltaConfig): SectorDeltaView => {
  const data = useSectorDeltas();
  const setThresholds = useSectorTimingStore((s) => s.setThresholds);
  const setTrackIncidentSectors = useSectorTimingStore(
    (s) => s.setTrackIncidentSectors
  );
  const { thresholds, trackIncidentSectors = true } = config;
  useEffect(() => {
    const { green, yellow } = getSectorDeltaThresholdFractions(thresholds);
    setThresholds(green, yellow);
  }, [thresholds, setThresholds]);
  useEffect(() => {
    setTrackIncidentSectors(trackIncidentSectors);
  }, [trackIncidentSectors, setTrackIncidentSectors]);
  return { data, sample: false };
};

export const useSectorDeltaData = demoable(useLiveSectorDeltaData);
