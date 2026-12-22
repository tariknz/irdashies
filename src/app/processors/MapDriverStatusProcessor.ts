import type {
  MapDriverStatus,
  MapDriverStatusByCarIdx,
  MapDriverStatusSnapshot,
  Session,
  SessionLifecycleEvent,
  Telemetry,
} from '@irdashies/types';
import { GlobalFlags } from '../../types/irSdk/enums';
import type { TelemetryProcessor } from './TelemetryProcessor';

const visibleStatus = (flags = 0): MapDriverStatus | undefined => {
  if (flags & GlobalFlags.Repair) return 'repair';
  if (flags & GlobalFlags.Black) return 'penalty';
  if (flags & GlobalFlags.Furled) return 'slowdown';
};

const collectStatuses = (
  flags: readonly number[] = []
): MapDriverStatusByCarIdx | null => {
  let statuses: Partial<Record<number, MapDriverStatus>> | null = null;
  for (let carIdx = 0; carIdx < flags.length; carIdx++) {
    const status = visibleStatus(flags[carIdx]);
    if (status) (statuses ??= {})[carIdx] = status;
  }
  return statuses;
};

export class MapDriverStatusProcessor implements TelemetryProcessor<MapDriverStatusSnapshot> {
  readonly channel = 'map-driver-status.snapshot';
  readonly tickRateHz = 5;

  private latest: MapDriverStatusSnapshot = {
    statusByCarIdx: null,
    version: 0,
  };
  private flagCount = 0;
  private subSessionId?: number;

  init(session: Session): void {
    const subSessionId = session.WeekendInfo?.SubSessionID;
    if (this.subSessionId !== subSessionId) this.clear();
    this.subSessionId = subSessionId;
  }

  onFrame(frame: Telemetry): void {
    const flags = frame.CarIdxSessionFlags?.value;
    const count = flags?.length ?? 0;
    const previous = this.latest.statusByCarIdx;
    // Compare the visible status so unrelated bits and hidden lower-priority
    // flags do not allocate a snapshot or trigger delivery.
    const scanCount = Math.max(count, this.flagCount);
    this.flagCount = count;
    for (let carIdx = 0; carIdx < scanCount; carIdx++) {
      const status = visibleStatus(flags?.[carIdx]);
      if (status === previous?.[carIdx]) continue;
      this.setStatuses(collectStatuses(flags));
      break;
    }
  }

  onLifecycle(event: SessionLifecycleEvent): void {
    if (event.type === 'disconnect') this.subSessionId = undefined;
    this.clear();
  }

  snapshot(): MapDriverStatusSnapshot {
    return this.latest;
  }

  private clear(): void {
    this.flagCount = 0;
    if (this.latest.statusByCarIdx) this.setStatuses(null);
  }

  private setStatuses(
    statusByCarIdx: MapDriverStatusSnapshot['statusByCarIdx']
  ): void {
    this.latest = { statusByCarIdx, version: this.latest.version + 1 };
  }
}
