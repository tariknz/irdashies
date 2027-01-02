import type { Session, Telemetry } from '@irdashies/types';
import { getCurrentBridge, getIsMockSource, onBridgeChanged } from './setup';

// A tape can attach after the lifecycle entry, so guard the storage boundary
// as well as the recorders. A real sim showing a .rpy still reads its archive.
export const isLiveHistorySource = () =>
  !getIsMockSource() &&
  !process.env.IRDASHIES_TELEMETRY_REPLAY &&
  !process.env.IRDASHIES_LMU_REPLAY &&
  process.env.IRDASHIES_IRSDK_REPLAY !== '1';

export function followTelemetrySource(
  onSession: (session: Session) => void,
  onFrame: (telemetry: Telemetry) => void,
  onSourceChanged?: () => void
): () => void {
  let unsubscribeSession: (() => void) | undefined;
  let unsubscribeTelemetry: (() => void) | undefined;

  const unsubscribeSource = () => {
    unsubscribeSession?.();
    unsubscribeTelemetry?.();
    unsubscribeSession = undefined;
    unsubscribeTelemetry = undefined;
  };
  const bindSource = () => {
    unsubscribeSource();
    onSourceChanged?.();
    const bridge = getCurrentBridge();
    unsubscribeSession = bridge?.onSessionData(onSession);
    unsubscribeTelemetry = bridge?.onTelemetry(onFrame);
  };

  bindSource();
  const unsubscribeBridgeChanged = onBridgeChanged(bindSource);
  return () => {
    unsubscribeBridgeChanged();
    unsubscribeSource();
  };
}
