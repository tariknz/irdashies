import { ipcRenderer } from 'electron';
import {
  type ChannelBridge,
  type ChannelName,
  type ChannelPayloads,
} from '@irdashies/types';
import { ChannelSubscriptions } from '../../shared/channelSubscriptions';
import { defineBridge } from './defineBridge';
import {
  CHANNEL_DELIVERY,
  CHANNEL_SUBSCRIBE,
  CHANNEL_UNSUBSCRIBE,
} from './channelBridge';
import {
  isRendererPerfMetricsEnabled,
  recordChannelCallback,
} from '../rendererPerfMetrics';

export const createChannelRendererBridge = (
  channels = {
    subscribe: CHANNEL_SUBSCRIBE,
    unsubscribe: CHANNEL_UNSUBSCRIBE,
    delivery: CHANNEL_DELIVERY,
  }
): ChannelBridge => {
  const subscriptions = new ChannelSubscriptions(
    (channel, rate) =>
      void ipcRenderer.invoke(channels.subscribe, channel, rate),
    (channel) => void ipcRenderer.invoke(channels.unsubscribe, channel)
  );
  ipcRenderer.on(
    channels.delivery,
    (_event, channel: ChannelName, payload: ChannelPayloads[ChannelName]) =>
      subscriptions.deliver(channel, payload)
  );

  return {
    subscribe: (channel, callback, rate) =>
      subscriptions.subscribe(
        channel,
        (payload) => {
          if (!isRendererPerfMetricsEnabled()) {
            callback(payload);
            return;
          }
          const start = performance.now();
          callback(payload);
          recordChannelCallback(performance.now() - start);
        },
        rate
      ),
  };
};

export const exposeChannelBridge = (): ChannelBridge =>
  defineBridge<ChannelBridge>('channelBridge', createChannelRendererBridge());
