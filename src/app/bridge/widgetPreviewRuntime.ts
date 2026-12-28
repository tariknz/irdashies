import type { FuelProjectionSeed } from '../processors/FuelProjectionProcessor';
import type { IrSdkSourceBridge, Session, Telemetry } from '@irdashies/types';
import type { WidgetPreviewDemo } from '../../types/widgetPreview';
import { ChannelBus, type RendererTarget } from './channelBus';
import { generateMockData } from '../demo/generateMockData';
import { createDemoTimeline } from '../demo/demoScenario';
import { createPreviewTyres } from '../demo/previewTyres';
import { createDefaultProcessorHost } from '../processors/processorRegistry';
import { IncidentProcessor } from '../processors/IncidentProcessor';
import { PitStopProcessor } from '../processors/PitStopProcessor';
import type { ProcessorMetrics } from '../processors/ProcessorHost';

type PreviewSource = Pick<IrSdkSourceBridge, 'onSessionData' | 'onTelemetry'>;

export interface WidgetPreviewRuntimeOptions {
  /** Which demo to run when no source is given. */
  demo?: WidgetPreviewDemo;
  /** The frames to run on, in place of the demo. */
  source?: PreviewSource;
  initialFuel?: FuelProjectionSeed;
}

export function createWidgetPreviewRuntime(
  target: RendererTarget,
  metrics: ProcessorMetrics,
  logError: (message: string, error: unknown) => void,
  {
    demo = 'full',
    source: suppliedSource,
    initialFuel,
  }: WidgetPreviewRuntimeOptions = {}
) {
  const previewTyres =
    !suppliedSource && demo === 'tyres' ? createPreviewTyres() : undefined;
  const source =
    suppliedSource ??
    generateMockData(undefined, {
      timeline: createDemoTimeline({ steadyPlayer: demo === 'steadyPlayer' }),
      previewTyres,
    });
  const bus = new ChannelBus();
  const host = createDefaultProcessorHost({
    bus,
    metrics,
    logError,
    initialFuel,
    referenceLapPersistence: { load: () => null, save: () => undefined },
  });
  const pitStops = new PitStopProcessor();
  // Latest only releases the subscription. Seed every new reader immediately.
  const unsubscribeHistory = bus.onSubscriberCountChanged((channel, count) => {
    if (channel === 'tyre-history.snapshot' && count > 0)
      bus.publish(channel, {
        cars: previewTyres?.history ?? pitStops.tyreHistory(),
        countsAvailable: true,
      });
  });
  const incidents = new IncidentProcessor();
  let pitStopsVersion = -1;
  host.enterSession(false);
  bus.publish('session.lifecycle', { type: 'enter', replay: false });
  let session: Session | undefined;
  let telemetry: Telemetry | null = null;
  const unsubscribeSession = source.onSessionData((value) => {
    session = value;
    host.onSession(value);
    pitStops.init(value);
    incidents.init(value);
  });
  const unsubscribeTelemetry = source.onTelemetry((frame) => {
    metrics.markStart('widgetPreviewProcessing');
    host.onFrame(frame);
    pitStops.onFrame(frame);
    const stops = pitStops.snapshot();
    if (stops.version !== pitStopsVersion) {
      pitStopsVersion = stops.version;
      bus.publish('pit-stops.snapshot', stops);
      if (!previewTyres)
        bus.publish('tyre-history.snapshot', {
          cars: pitStops.tyreHistory(),
          countsAvailable: true,
        });
    }
    incidents.onFrame(frame);
    for (const incident of incidents.snapshot()) {
      bus.publish('raceControl.incidents', incident);
    }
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
      unsubscribeHistory();
      unsubscribeTelemetry?.();
      unsubscribeSession?.();
      host.dispose();
      bus.dispose();
    },
  };
}
