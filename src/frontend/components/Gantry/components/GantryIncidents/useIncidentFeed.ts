import type { Incident, TrackStateSnapshot } from '@irdashies/types';
import {
  useFilteredIncidents,
  useRaceControlStore,
  useTrackStateSelector,
} from '@irdashies/context';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';

export interface IncidentFeed {
  allIncidents: readonly Incident[];
  currentSessionNum: number | null;
  incidents: readonly Incident[];
}

const selectSessionNum = (snapshot: TrackStateSnapshot) => snapshot.sessionNum;

const useLiveIncidentFeed = (): IncidentFeed => {
  const allIncidents = useRaceControlStore((s) => s.incidents);
  const currentSessionNum = useTrackStateSelector(selectSessionNum) ?? null;
  const incidents = useFilteredIncidents(currentSessionNum);
  return { allIncidents, currentSessionNum, incidents };
};

export const useIncidentFeed = demoable(useLiveIncidentFeed);
