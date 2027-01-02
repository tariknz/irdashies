import log from '../logger';
import type { PerformanceSections } from '../perfMetrics';
import type { ReplayContextRuntime } from '../processors/replayContextRuntime';
import { onCommunityPitMarkersChanged } from '../storage/pitTimingCatalogue';
import { flushPitLaneDataOnShutdown } from '../storage/pitLaneData';
import type { ChannelBus } from './channelBus';
import {
  getIsMockSource,
  getSessionLifecycle,
  onMockSourceChanged,
} from './iracingSdk/setup';
import {
  followTelemetrySource,
  isLiveHistorySource,
} from './iracingSdk/telemetrySource';
import { setupPitLaneBridge } from './pitLaneBridge';

const CHANNEL = 'pit-lane.reset';

/** Share one live calibration observer across overlays and browser clients. */
export function setupPitLaneRuntime(
  overlayManager: Parameters<typeof setupPitLaneBridge>[0],
  bus: ChannelBus,
  replay: Pick<ReplayContextRuntime, 'isReplayFile'>,
  metrics: PerformanceSections
) {
  const bridge = setupPitLaneBridge(overlayManager, bus, getIsMockSource);
  let liveSession = false;
  let hasDemand = bus.registeredSubscriberCount(CHANNEL) > 0;

  const stopCommunity = onCommunityPitMarkersChanged((id) => {
    void bridge
      .refreshCommunity(id)
      .catch((error) =>
        log.error('[PitLane] Failed to refresh community markers:', error)
      );
  });
  const stopMock = onMockSourceChanged(() => {
    liveSession = false;
    bridge
      .refreshCalibrations()
      .catch((err) =>
        log.error('[PitLane] Failed to refresh calibrations:', err)
      );
  });
  const stopDemand = bus.onSubscriberCountChanged((channel, _, registered) => {
    if (channel !== CHANNEL) return;
    hasDemand = registered > 0;
    if (!hasDemand) bridge.resetLearning();
  });
  const stopDisconnect = getSessionLifecycle().onDisconnect(() => {
    liveSession = false;
    bridge.resetLearning();
  });
  const stopSource = followTelemetrySource(
    (session) => {
      liveSession = isLiveHistorySource() && !replay.isReplayFile();
      if (liveSession) bridge.onSession(session);
      else bridge.resetLearning();
    },
    (frame) => {
      if (!liveSession || !hasDemand) return;
      metrics.markStart('pitLaneLearning');
      try {
        bridge.onFrame(frame);
      } finally {
        metrics.markEnd('pitLaneLearning');
      }
    }
  );

  return {
    bridge,
    dispose() {
      stopSource();
      stopDemand();
      stopDisconnect();
      stopMock();
      stopCommunity();
    },
    async flush() {
      // A queued confirmation can schedule a debounced write.
      await bridge.drain();
      await flushPitLaneDataOnShutdown();
    },
  };
}
