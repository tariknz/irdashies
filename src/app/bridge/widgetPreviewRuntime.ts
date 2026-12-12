import type { IrSdkSourceBridge, Session, Telemetry } from '@irdashies/types';
import type { WidgetPreviewDemo } from '../../types/widgetPreview';
import { ChannelBus, type RendererTarget } from './channelBus';
import { generateMockData } from '../demo/generateMockData';
import { createDemoTimeline } from '../demo/demoScenario';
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
}

export function createWidgetPreviewRuntime(
  target: RendererTarget,
  metrics: ProcessorMetrics,
  logError: (message: string, error: unknown) => void,
  {
    demo = 'full',
    source = generateMockData(undefined, {
      timeline: createDemoTimeline({ steadyPlayer: demo === 'steadyPlayer' }),
    }),
  }: WidgetPreviewRuntimeOptions = {}
) {
  const bus = new ChannelBus();
  const host = createDefaultProcessorHost({
    bus,
    metrics,
    logError,
    referenceLapPersistence: { load: () => null, save: () => undefined },
  });
  const pitStops = new PitStopProcessor();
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
      unsubscribeTelemetry?.();
      unsubscribeSession?.();
      host.dispose();
      bus.dispose();
    },
  };
}
