import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useActiveSimulator, useDashboard } from '@irdashies/context';
import type {
  ChannelName,
  DashboardLayout,
  WidgetPreviewMessage,
  WidgetPreviewStatus,
} from '@irdashies/types';
import { widgetPreviewDemoFor } from '@irdashies/types';
import { parsePreviewRequest } from '@irdashies/domain/widgetPreview/protocol';
import { resolvePreviewWidget } from '@irdashies/domain/widgetPreview/presentation';
import logger from '@irdashies/utils/logger';

/**
 * Owns the disposable frame and connection, including every failure path.
 *
 * Pausing stops the preview: the frame goes, and with it the demo, which
 * main disposes on disconnect. Play starts a new frame and demo. The preview
 * is paused by the Pause button, while the page is hidden, and by main's
 * status: while the window is minimised or in the tray, and while the player
 * is in the car, where Play still starts it until they get out.
 */
export function useWidgetPreviewSession(
  widgetId: string,
  dashboard: DashboardLayout | null | undefined
) {
  const { bridge: dashboardBridge } = useDashboard();
  const simulator = useActiveSimulator();
  const bridge = window.widgetPreviewBridge;
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
  const [userPaused, setUserPaused] = useState(false);
  const [visible, setVisible] = useState(
    () => document.visibilityState !== 'hidden'
  );
  /** Main's status; null until it has answered the subscription. */
  const [status, setStatus] = useState<WidgetPreviewStatus | null>(null);
  // Play pressed in the car. Kept by this widget's preview only, so another
  // widget arrives paused, and dropped when the player gets out, so the next
  // time in pauses again.
  const [playInCar, setPlayInCar] = useState(false);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  /** The translation key of what went wrong; empty while nothing did. */
  const [error, setError] = useState('');
  const heldInCar = !!status?.driving && !playInCar;
  const playing = !userPaused && visible && !status?.windowHidden && !heldInCar;
  // Not before main has said whether the preview is held: a demo started
  // only to be stopped a moment later would be work for nothing.
  const renderFrame = playing && status !== null && !!bridge && !error;
  const latest = useRef({ widgetId, dashboard, dashboardBridge, simulator });
  useLayoutEffect(() => {
    latest.current = { widgetId, dashboard, dashboardBridge, simulator };
  }, [widgetId, dashboard, dashboardBridge, simulator]);
  const ref = useCallback((element: HTMLIFrameElement | null) => {
    setLoaded(false);
    setReady(false);
    setFrame(element);
  }, []);

  useEffect(() => {
    const onVisibility = () =>
      setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(
    () =>
      bridge?.onStatus((next) => {
        setStatus(next);
        if (!next.driving) setPlayInCar(false);
      }),
    [bridge]
  );

  useEffect(() => {
    if (!renderFrame || !frame || !bridge) return;
    let disposed = false;
    let connecting = false;
    let connected = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let telemetryTimer: ReturnType<typeof setInterval> | undefined;
    const subscriptions = new Map<
      ChannelName,
      { unsubscribe(): void; rate?: number }
    >();
    const send = (message: WidgetPreviewMessage) => {
      if (!disposed) frame.contentWindow?.postMessage(message, '*');
    };
    const stopSubscriptions = () => {
      if (telemetryTimer) clearInterval(telemetryTimer);
      for (const subscription of subscriptions.values())
        subscription.unsubscribe();
      subscriptions.clear();
    };
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(timeout);
      stopSubscriptions();
      window.removeEventListener('message', receive);
      void bridge
        .disconnect()
        .catch((reason: unknown) =>
          logger.warn('Could not stop widget preview', reason)
        );
    };
    const fail = (message: string) => {
      if (disposed) return;
      setError(message);
      dispose();
    };
    const startTimeout = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => fail('preview.loadError'), 15000);
    };
    const receive = (event: MessageEvent<unknown>) => {
      if (event.source !== frame.contentWindow) return;
      const request = parsePreviewRequest(event.data);
      if (!request) return;
      if (request.type === 'preview:ready') {
        if (connecting) return;
        connecting = true;
        connected = false;
        setReady(false);
        stopSubscriptions();
        startTimeout();
        const previewed =
          latest.current.dashboard &&
          resolvePreviewWidget(
            latest.current.dashboard,
            latest.current.widgetId
          );
        void bridge
          .connect(widgetPreviewDemoFor(previewed?.type))
          .then((session) => {
            if (disposed || !latest.current.dashboard) return;
            connected = true;
            connecting = false;
            clearTimeout(timeout);
            const config = {
              widgetId: latest.current.widgetId,
              dashboard: latest.current.dashboard,
              simulator: latest.current.simulator,
            };
            send({ type: 'preview:init', session, config });
            const selected = resolvePreviewWidget(
              config.dashboard,
              config.widgetId
            );
            if (selected?.type === 'telemetryinspector') {
              const poll = () => {
                void bridge
                  .getTelemetry()
                  .then((telemetry) => {
                    if (telemetry)
                      send({ type: 'preview:telemetry', telemetry });
                  })
                  .catch((reason: unknown) =>
                    logger.warn(
                      'Could not read demo inspector telemetry',
                      reason
                    )
                  );
              };
              poll();
              telemetryTimer = setInterval(poll, 1000);
            }
            setReady(true);
          })
          .catch((reason: unknown) => {
            if (disposed) return;
            logger.error('Could not start widget preview', reason);
            fail('preview.startError');
          });
      } else if (request.type === 'preview:asset') {
        if (!connected) return;
        const config =
          latest.current.dashboard &&
          resolvePreviewWidget(
            latest.current.dashboard,
            latest.current.widgetId
          )?.config;
        const playerIcon = config?.playerIcon as
          { fileName?: unknown } | undefined;
        const steer = config?.steer as
          | { config?: { style?: unknown; customImageFilename?: unknown } }
          | undefined;
        const assets = latest.current.dashboardBridge;
        const sources = {
          garageCover: [
            config?.imageFilename,
            assets?.getGarageCoverImageAsDataUrl,
          ],
          playerIcon: [
            playerIcon?.fileName,
            assets?.getPlayerIconImageAsDataUrl,
          ],
          steeringWheel: [
            steer?.config?.style === 'custom'
              ? steer.config.customImageFilename
              : undefined,
            assets?.getWheelImageAsDataUrl,
          ],
        } as const;
        const [expected, read] = sources[request.kind];
        void (
          expected === request.filename && read
            ? read(request.filename)
            : Promise.resolve(null)
        )
          .catch(() => null)
          .then((dataUrl) =>
            send({
              type: 'preview:asset',
              requestId: request.requestId,
              dataUrl,
            })
          );
      } else if (connected) {
        const previous = subscriptions.get(request.channel);
        if (request.type === 'preview:unsubscribe') {
          previous?.unsubscribe();
          subscriptions.delete(request.channel);
        } else if (!previous || previous.rate !== request.rate) {
          const unsubscribe = bridge.subscribe(
            request.channel,
            (payload) =>
              send({
                type: 'preview:snapshot',
                channel: request.channel,
                payload,
              }),
            request.rate
          );
          previous?.unsubscribe();
          subscriptions.set(request.channel, {
            unsubscribe,
            rate: request.rate,
          });
        }
      }
    };
    startTimeout();
    window.addEventListener('message', receive);
    return dispose;
  }, [renderFrame, frame, bridge]);

  useEffect(() => {
    if (!ready || !dashboard) return;
    const message: WidgetPreviewMessage = {
      type: 'preview:config',
      config: { widgetId, dashboard, simulator },
    };
    frame?.contentWindow?.postMessage(message, '*');
  }, [dashboard, widgetId, simulator, ready, frame]);

  return {
    ref,
    loaded,
    loading: renderFrame && (!ready || !loaded),
    renderFrame,
    available: !!bridge,
    playing,
    /** Stopped by a pause, rather than by an error or a missing app. */
    paused: !!bridge && !error && !playing,
    error,
    onLoad: () => setLoaded(true),
    togglePlaying: () => {
      if (playing) {
        setUserPaused(true);
        return;
      }
      setUserPaused(false);
      if (status?.driving) setPlayInCar(true);
    },
    retry: () => setError(''),
  };
}
