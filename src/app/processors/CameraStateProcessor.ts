import type {
  CameraStateSnapshot,
  Session,
  SessionLifecycleEvent,
  Telemetry,
} from '@irdashies/types';
import type { TelemetryProcessor } from './TelemetryProcessor';

const numberOrNull = (
  variable: { value?: readonly unknown[] } | undefined
): number | null => {
  const current = variable?.value?.[0];
  return typeof current === 'number' ? current : null;
};

export class CameraStateProcessor implements TelemetryProcessor<CameraStateSnapshot> {
  readonly channel = 'camera.state';
  readonly tickRateHz = 10;

  private readonly latest: CameraStateSnapshot = {
    carIdx: null,
    groupNum: null,
    cameraNum: null,
    version: 0,
  };

  init(session: Session): void {
    void session;
  }

  onFrame(frame: Telemetry): void {
    const carIdx = numberOrNull(frame.CamCarIdx);
    const groupNum = numberOrNull(frame.CamGroupNumber);
    const cameraNum = numberOrNull(frame.CamCameraNumber);
    const latest = this.latest;
    if (
      latest.carIdx === carIdx &&
      latest.groupNum === groupNum &&
      latest.cameraNum === cameraNum
    )
      return;
    latest.carIdx = carIdx;
    latest.groupNum = groupNum;
    latest.cameraNum = cameraNum;
    latest.version += 1;
  }

  onLifecycle(event: SessionLifecycleEvent): void {
    if (event.type === 'enter') return;
    const latest = this.latest;
    if (
      latest.carIdx === null &&
      latest.groupNum === null &&
      latest.cameraNum === null
    )
      return;
    latest.carIdx = null;
    latest.groupNum = null;
    latest.cameraNum = null;
    latest.version += 1;
  }

  snapshot(): CameraStateSnapshot {
    return this.latest;
  }
}
