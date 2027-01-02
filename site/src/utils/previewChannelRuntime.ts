import {
  createRecordedFuelProjection,
  type RecordedFuel,
} from './recordedFuel';
import {
  type ChannelBridge,
  type ChannelName,
  type ChannelPayloads,
  type IrSdkSourceBridge,
  type WidgetPreviewBridge,
  type WidgetPreviewDemo,
} from '@irdashies/types';
import logger from '@irdashies/utils/logger';
import { ChannelSubscriptions } from '../../../src/shared/channelSubscriptions';
import type { RendererTarget } from '../../../src/app/bridge/channelBus';
import { createWidgetPreviewRuntime } from '../../../src/app/bridge/widgetPreviewRuntime';

/**
 * In-browser stand-in for the app's main-process channel pipeline.
 *
 * The real app runs `ChannelBus` + `ProcessorHost` in Electron's main process
 * and reaches renderers over IPC. The site has no main process, so it runs the
 * same bus and the same processors directly in the page, fed by the mock SDK
 * source, and hands widgets a `ChannelBridge` that talks to them in-process.
 *
 * Using the real processors (rather than canned snapshots) is what keeps the
 * preview animated: gaps tick, input traces scroll, and the track map moves.
 */

export interface PreviewChannelRuntime {
  bridge: ChannelBridge;
  getSession: ReturnType<typeof createWidgetPreviewRuntime>['getSession'];
  getTelemetry: ReturnType<typeof createWidgetPreviewRuntime>['getTelemetry'];
  dispose: () => void;
}

const noopMetrics = {
  markStart: () => undefined,
  markEnd: () => undefined,
};

export function createPreviewChannelRuntime(
  source:
    | Pick<IrSdkSourceBridge, 'onSessionData' | 'onTelemetry'>
    | WidgetPreviewDemo,
  initialFuel?: RecordedFuel
): PreviewChannelRuntime {
  let disposed = false;

  const projectFuel = initialFuel && createRecordedFuelProjection(initialFuel);
  const target: RendererTarget = {
    id: 1,
    isDestroyed: () => disposed,
    // Always active. Gating this on `document.visibilityState` looks like a
    // free CPU saving but is a trap: a subscription created while the document
    // reports hidden counts as no visible demand, so ProcessorHost never
    // activates the processor and the preview stays permanently empty.
    // A document can report hidden while still painting (occluded tab,
    // automation, some embeds). The saving is redundant anyway — browsers
    // already throttle timers and pause rAF for genuinely backgrounded tabs.
    isVisible: () => true,
    send: (_ipcChannel, name, payload) => {
      const channel = name as ChannelName;
      if (!subscriptions.has(channel)) return;
      // Mirror IPC's structured clone. Processors publish `this.latest` — one
      // object mutated in place — and the frontend's change detection
      // (`Object.is` in channel selections, useSyncExternalStore, useMemo
      // deps on snapshot arrays) relies on every delivery having a fresh
      // identity, which Electron's IPC provides for free. Without this clone
      // the first delivery is reference-equal to every later one, so widgets
      // mounted at page load freeze on the processor's empty initial
      // snapshot. One clone per delivery, shared by all consumers — exactly
      // what a renderer receives from a single IPC delivery.
      // The settings iframe gets this copy from postMessage already.
      const snapshot =
        typeof source === 'string' ? payload : structuredClone(payload);
      if (channel === 'fuel.projection' && projectFuel)
        projectFuel(snapshot as ChannelPayloads['fuel.projection']);
      subscriptions.deliver(channel, snapshot as ChannelPayloads[ChannelName]);
    },
  };

  const runtime = createWidgetPreviewRuntime(
    target,
    noopMetrics,
    (message, error) => logger.error(message, error),
    typeof source === 'string' ? { demo: source } : { source }
  );

  const subscriptions = new ChannelSubscriptions(
    runtime.subscribe,
    runtime.unsubscribe
  );
  const bridge: ChannelBridge = {
    subscribe: (channel, callback, rate) => {
      if (disposed) return () => undefined;
      try {
        return subscriptions.subscribe(
          channel,
          (payload) => {
            try {
              callback(payload);
            } catch (error) {
              logger.error(
                `[preview] channel consumer failed: ${channel}`,
                error
              );
            }
          },
          rate
        );
      } catch (error) {
        logger.error(`[preview] channel subscribe failed: ${channel}`, error);
        return () => undefined;
      }
    },
  };

  return {
    bridge,
    getSession: runtime.getSession,
    getTelemetry: runtime.getTelemetry,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      runtime.dispose();
      subscriptions.clear();
    },
  };
}

/** The settings iframe owns one disposable demo, independent of the race. */
export function createSitePreviewBridge(
  container: HTMLElement
): WidgetPreviewBridge {
  let runtime: PreviewChannelRuntime | undefined;
  return {
    async connect(demo = 'full') {
      runtime?.dispose();
      runtime = createPreviewChannelRuntime(demo);
      return runtime.getSession();
    },
    async disconnect() {
      runtime?.dispose();
      runtime = undefined;
    },
    subscribe(channel, callback, rate) {
      return (
        runtime?.bridge.subscribe(channel, callback, rate) ?? (() => undefined)
      );
    },
    async getTelemetry() {
      return runtime?.getTelemetry() ?? null;
    },
    onStatus(callback) {
      if (!window.IntersectionObserver) {
        callback({ driving: false, windowHidden: false });
        return () => undefined;
      }
      const observer = new IntersectionObserver(([entry]) => {
        callback({ driving: false, windowHidden: !entry.isIntersecting });
      });
      observer.observe(container);
      return () => observer.disconnect();
    },
  };
}
