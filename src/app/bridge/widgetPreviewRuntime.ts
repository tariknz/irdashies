import type { IrSdkSourceBridge, Session, Telemetry } from '@irdashies/types';
import { ChannelBus, type RendererTarget } from './channelBus';
import { generateMockData } from './iracingSdk/mock-data/generateMockData';
import { createDefaultProcessorHost } from '../processors/processorRegistry';
import type { ProcessorMetrics } from '../processors/ProcessorHost';

export function createWidgetPreviewRuntime(
  target: RendererTarget,
  metrics: ProcessorMetrics,
  logError: (message: string, error: unknown) => void,
  source: Pick<
    IrSdkSourceBridge,
    'onSessionData' | 'onTelemetry'
  > = generateMockData()
) {
  const bus = new ChannelBus();
  const host = createDefaultProcessorHost({
    bus,
    metrics,
    logError,
    referenceLapPersistence: { load: () => null, save: () => undefined },
  });
  host.enterSession(false);
  bus.publish('session.lifecycle', { type: 'enter', replay: false });
  let session: Session | undefined;
  let telemetry: Telemetry | null = null;
  const unsubscribeSession = source.onSessionData((value) => {
    session = value;
    host.onSession(value);
  });
  const unsubscribeTelemetry = source.onTelemetry((frame) => {
    metrics.markStart('widgetPreviewProcessing');
    host.onFrame(frame);
    telemetry = frame;
    metrics.markEnd('widgetPreviewProcessing');
  });

  return {
    getTelemetry: () => telemetry,
    getSession: () => {
      if (!session) throw new Error('Demo session is unavailable');
      return session;
    },
    subscribe: (channel: string, rate?: number) =>
      bus.subscribe(target, channel, rate),
    unsubscribe: (channel: string) => bus.unsubscribe(target.id, channel),
    show: () => bus.rendererBecameVisible(target.id),
    hide: () => bus.rendererBecameHidden(target.id),
    dispose: () => {
      unsubscribeTelemetry?.();
      unsubscribeSession?.();
      host.dispose();
      bus.dispose();
    },
  };
}
