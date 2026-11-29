import { ChannelSubscriptions } from '../../../shared/channelSubscriptions';
import {
  channelRegistry,
  type ChannelBridge,
  type ChannelName,
  type ChannelPayloads,
} from '@irdashies/types';
import type { WidgetPreviewRequest } from '@irdashies/types';

/** Lives only inside the iframe, including its snapshot cache and listeners. */
export function createPreviewFrameBridge(
  send: (request: WidgetPreviewRequest) => void
) {
  const subscriptions = new ChannelSubscriptions(
    (channel, rate) => send({ type: 'preview:subscribe', channel, rate }),
    (channel) => send({ type: 'preview:unsubscribe', channel })
  );
  const snapshots = new Map<ChannelName, ChannelPayloads[ChannelName]>();
  const bridge: ChannelBridge = {
    subscribe: (channel, callback, rate) => {
      const unsubscribe = subscriptions.subscribe(channel, callback, rate);
      const cached = snapshots.get(channel);
      if (cached !== undefined)
        callback(cached as ChannelPayloads[typeof channel]);
      return unsubscribe;
    },
  };
  return {
    bridge,
    receive: <K extends ChannelName>(
      channel: K,
      payload: ChannelPayloads[K]
    ) => {
      if (channelRegistry[channel].kind === 'snapshot')
        snapshots.set(channel, payload);
      subscriptions.deliver(channel, payload);
    },
  };
}
