import { useMemo } from 'react';
import type { ChannelBridge } from '@irdashies/types';
import { useChannelSnapshot } from './useChannelSnapshot';
import { leaguePitStops, useLeagueView } from '../SessionStore/leagueView';

export const usePitStopsSnapshot = (enabled = true, bridge?: ChannelBridge) => {
  const snapshot = useChannelSnapshot(
    'pit-stops.snapshot',
    undefined,
    bridge,
    enabled
  );
  const view = useLeagueView();
  return useMemo(
    () => (snapshot && view ? leaguePitStops(snapshot, view) : snapshot),
    [snapshot, view]
  );
};
