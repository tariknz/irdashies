import { useEffect, useMemo, useState } from 'react';
import type { Sector } from '@irdashies/types';
import { useSessionStore, type SectorColor } from '@irdashies/context';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import type { SectorDeltaData } from './SectorDeltaDisplay';
import {
  useSectorDeltaData,
  type SectorDeltaView,
} from './hooks/useSectorDeltaData';

const DEMO_SECTOR_INTERVAL_MS = 3000;

export function demoSectorData(
  sectors: Sector[],
  tick: number
): SectorDeltaData {
  const best = sectors.map((_, index) => 18 + index * 1.7);
  const colors: SectorColor[] = ['purple', 'green', 'yellow', 'red'];
  const times = best.map(
    (time, index) => time + [-0.15, -0.08, 0.2, 0.5][(index + tick) % 4]
  );
  return {
    sectors,
    sectorColors: sectors.map((_, index) => colors[(index + tick) % 4]),
    currentLapSectorTimes: times,
    previousLapSectorTimes: times,
    currentLapSectorUnclean: sectors.map(() => false),
    previousLapSectorUnclean: sectors.map(() => false),
    sessionBestSectorTimes: best,
    previousSessionBestSectorTimes: best,
    currentSectorIdx: sectors.length ? tick % sectors.length : 0,
  };
}

const useDemoSectorDeltaData = (): SectorDeltaView => {
  const sectors = useSessionStore(
    (state) => state.session?.SplitTimeInfo?.Sectors
  );
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(
      () => setTick((previous) => previous + 1),
      DEMO_SECTOR_INTERVAL_MS
    );
    return () => clearInterval(timer);
  }, []);
  const data = useMemo(
    () => demoSectorData(sectors ?? [], tick),
    [sectors, tick]
  );
  return { data, sample: true };
};

export default defineWidgetDemo('sectordelta', [
  demoValue(useSectorDeltaData, useDemoSectorDeltaData),
]);
