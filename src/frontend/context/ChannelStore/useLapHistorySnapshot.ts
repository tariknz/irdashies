import { useMemo } from 'react';
import type { ChannelBridge } from '@irdashies/types';
import { useChannelSnapshot } from './useChannelSnapshot';
import { leagueLapHistory, useLeagueView } from '../SessionStore/leagueView';

export const useLapHistorySnapshot = (
  enabled = true,
  bridge?: ChannelBridge
) => {
  const snapshot = useChannelSnapshot(
    'lap-history.snapshot',
    undefined,
    bridge,
    enabled
  );
  const view = useLeagueView();
  return useMemo(
    () => (snapshot && view ? leagueLapHistory(snapshot, view) : snapshot),
    [snapshot, view]
  );
};
