import {
  type ChannelBridge,
  type ChannelName,
  type ChannelPayloads,
  type IrSdkSourceBridge,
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
  dispose: () => void;
}

const noopMetrics = {
  markStart: () => undefined,
  markEnd: () => undefined,
};

export function createPreviewChannelRuntime(
  source: IrSdkSourceBridge
): PreviewChannelRuntime {
  let disposed = false;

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
      subscriptions.deliver(
        channel,
        structuredClone(payload) as ChannelPayloads[ChannelName]
      );
    },
  };

  const runtime = createWidgetPreviewRuntime(
    target,
    noopMetrics,
    (message, error) => logger.error(message, error),
    { source }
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
    dispose: () => {
      if (disposed) return;
      disposed = true;
      runtime.dispose();
      subscriptions.clear();
    },
  };
}
