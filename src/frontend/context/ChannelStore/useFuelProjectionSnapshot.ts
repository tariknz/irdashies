import type { ChannelBridge } from '@irdashies/types';
import { useChannelSnapshot } from './useChannelSnapshot';

export const useFuelProjectionSnapshot = (
  bridge?: ChannelBridge,
  enabled = true
) => useChannelSnapshot('fuel.projection', undefined, bridge, enabled);
