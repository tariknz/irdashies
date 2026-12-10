import { useEffect, useMemo } from 'react';
import { resolveSessionFilter } from '@irdashies/types';
import { filterIncidents, useRaceControlStore } from '@irdashies/context';
import { useDemoFrame } from '@irdashies/frontend/widgetDemo/demoFrame';
import {
  everySeconds,
  steppedDemoFrame,
} from '@irdashies/frontend/widgetDemo/demoFrame';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import {
  DEMO_INCIDENT_SESSION_NUM,
  getDemoIncidents,
} from './components/GantryIncidents/incidentsDemo';
import {
  useIncidentFeed,
  type IncidentFeed,
} from './components/GantryIncidents/useIncidentFeed';
import { samplePitStopData } from './components/GantryPitStops/pitStopsSample';
import {
  usePitStopData,
  type PitStopData,
} from './components/GantryPitStops/usePitStopData';

const DEMO_CYCLE_S = 16;
const DEMO_IN_PROGRESS_S = 10;

export const demoPitStopPhaseStart = (elapsedSec: number) => {
  const cycleStart = Math.floor(elapsedSec / DEMO_CYCLE_S) * DEMO_CYCLE_S;
  return elapsedSec - cycleStart < DEMO_IN_PROGRESS_S
    ? cycleStart
    : cycleStart + DEMO_IN_PROGRESS_S;
};

export const demoPitStopFrame = (
  elapsedSec: number,
  now: number
): PitStopData => {
  const phaseStart = demoPitStopPhaseStart(elapsedSec);
  const inProgress = phaseStart % DEMO_CYCLE_S === 0;
  return {
    ...samplePitStopData({ inProgress }),
    receivedAt: now - (elapsedSec - phaseStart) * 1000,
  };
};

const getDemoPitStopFrame = steppedDemoFrame(
  demoPitStopPhaseStart,
  (elapsedSec): PitStopData => demoPitStopFrame(elapsedSec, performance.now())
);

const getDemoIncidentsFrame = steppedDemoFrame(
  everySeconds(1),
  getDemoIncidents
);

const useDemoPitStopData = (): PitStopData =>
  useDemoFrame(true, getDemoPitStopFrame) ?? getDemoPitStopFrame();

const useDemoIncidentFeed = (): IncidentFeed => {
  const allIncidents =
    useDemoFrame(true, getDemoIncidentsFrame) ?? getDemoIncidentsFrame();
  const activeTypeFilters = useRaceControlStore((s) => s.activeTypeFilters);
  const driverFilter = useRaceControlStore((s) => s.driverFilter);
  const sessionFilter = useRaceControlStore((s) => s.sessionFilter);
  const setDriverFilter = useRaceControlStore((s) => s.setDriverFilter);
  useEffect(() => {
    setDriverFilter(null);
    return () => setDriverFilter(null);
  }, [setDriverFilter]);
  const incidents = useMemo(
    () =>
      filterIncidents(
        allIncidents,
        { activeTypeFilters, driverFilter },
        resolveSessionFilter(sessionFilter, DEMO_INCIDENT_SESSION_NUM)
      ),
    [allIncidents, activeTypeFilters, driverFilter, sessionFilter]
  );
  return {
    allIncidents,
    currentSessionNum: DEMO_INCIDENT_SESSION_NUM,
    incidents,
  };
};

export default defineWidgetDemo('gantry', [
  demoValue(usePitStopData, useDemoPitStopData),
  demoValue(useIncidentFeed, useDemoIncidentFeed),
]);
