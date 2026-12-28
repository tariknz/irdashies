import type {
  ReplayContextSnapshot,
  ReplayMode,
  ReplayProvenance,
  Session,
  SessionLifecycleEvent,
  Telemetry,
} from '@irdashies/types';
import type { TelemetryProcessor } from './TelemetryProcessor';
import { isArchivableSubSessionId } from '../eventHistory';
import logger from '../logger';

export { isArchivableSubSessionId };

export interface ArchiveIndex {
  /** Session numbers archived on this PC for a SubSessionID. Empty when none. */
  has(subSessionId: string): Promise<number[]>;
}

export interface RebuildIndex {
  has(subSessionId: string): Promise<number[]>;
}

export interface KnownUserIds {
  has(userId: number): boolean;
}

export interface ReplayModeInput {
  simMode: string | undefined;
  isReplayPlaying: boolean;
}

/**
 * The one place that decides what kind of source the sim is showing.
 * Assumes `WeekendInfo.SimMode` reads 'replay' only for a loaded replay file
 * (plan §4.1, not yet confirmed against real tapes).
 */
export const detectReplayMode = ({
  simMode,
  isReplayPlaying,
}: ReplayModeInput): ReplayMode => {
  if (simMode === 'replay') return 'replayFile';
  return isReplayPlaying ? 'spectating' : 'live';
};

const toUserId = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : null;

const toSessionNums = (values: readonly unknown[]): number[] =>
  [
    ...new Set(
      values.filter(
        (value): value is number =>
          typeof value === 'number' && Number.isInteger(value) && value >= 0
      )
    ),
  ].sort((a, b) => a - b);

const sameNums = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

const INITIAL: ReplayContextSnapshot = {
  mode: 'live',
  provenance: 'none',
  subSessionId: '',
  archivedSessionNums: [],
  version: 0,
};

/**
 * Tells live sessions, spectating and loaded replay files apart, and for a
 * replay file, where its event history can come from. Event-driven: the
 * snapshot only changes when the session identity, the replay flag or an
 * archive lookup changes it. Does no I/O; the archive and known users are
 * injected.
 */
export class ReplayContextProcessor implements TelemetryProcessor<
  ReplayContextSnapshot,
  'replay.context'
> {
  readonly channel = 'replay.context';
  readonly tickRateHz = 'event' as const;

  private simMode: string | undefined;
  private isReplayPlaying = false;
  private subSessionId = '';
  private userId: number | null = null;
  private archived: number[] = [];
  private archiveAllowed = true;
  private rebuilt: number[] = [];
  private showRebuilt = false;
  private lookupPending = false;
  /** Bumped per identity change so a late lookup cannot land on a new replay. */
  private lookupToken = 0;
  private latest: ReplayContextSnapshot = INITIAL;
  private readonly listeners = new Set<
    (snapshot: ReplayContextSnapshot) => void
  >();

  constructor(
    private readonly archive: ArchiveIndex,
    private readonly knownUserIds: KnownUserIds,
    private readonly isLiveSource: () => boolean = () => true,
    private readonly rebuildIndex?: RebuildIndex
  ) {}

  init(session: Session): void {
    const archiveAllowed = this.isLiveSource();
    const simMode = session?.WeekendInfo?.SimMode;
    const subSessionId = session?.WeekendInfo?.SubSessionID?.toString() ?? '';
    this.userId = toUserId(session?.DriverInfo?.DriverUserID);

    if (
      simMode !== this.simMode ||
      subSessionId !== this.subSessionId ||
      archiveAllowed !== this.archiveAllowed
    ) {
      this.archiveAllowed = archiveAllowed;
      this.simMode = simMode;
      this.subSessionId = subSessionId;
      this.startLookup();
    }
    this.update();
  }

  onFrame(frame: Telemetry): void {
    const isReplayPlaying = frame.IsReplayPlaying?.value?.[0] === true;
    if (isReplayPlaying === this.isReplayPlaying) return;
    this.isReplayPlaying = isReplayPlaying;
    this.update();
  }

  onLifecycle(event: SessionLifecycleEvent): void {
    if (event.type === 'sessionNumChange') return;
    this.simMode = undefined;
    this.isReplayPlaying = false;
    this.subSessionId = '';
    this.userId = null;
    this.archived = [];
    this.rebuilt = [];
    this.showRebuilt = false;
    this.lookupPending = false;
    this.lookupToken += 1;
    this.update();
  }

  /** Re-resolves provenance, for when the known user ids finish loading. */
  refresh(): void {
    this.update();
  }

  async reloadArchive(): Promise<void> {
    const lookup = this.startLookup(true);
    this.update();
    await lookup;
  }

  snapshot(): ReplayContextSnapshot {
    return this.latest;
  }

  onChange(listener: (snapshot: ReplayContextSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private mode(): ReplayMode {
    return detectReplayMode({
      simMode: this.simMode,
      isReplayPlaying: this.isReplayPlaying,
    });
  }

  selectCapture(version: number, rebuilt: boolean) {
    if (this.latest.version !== version || !this.latest.hasBothCaptures)
      throw new Error('Replay capture changed');
    this.showRebuilt = rebuilt;
    this.update();
  }

  private startLookup(preferRebuilt = false): Promise<void> | undefined {
    this.lookupToken += 1;
    this.archived = [];
    this.rebuilt = [];
    this.showRebuilt = false;
    this.lookupPending = false;
    if (!this.archiveAllowed || this.mode() !== 'replayFile') return;
    if (!isArchivableSubSessionId(this.subSessionId)) return;

    const token = this.lookupToken;
    this.lookupPending = true;
    const rebuildIndex = this.rebuildIndex;
    return Promise.all([
      this.archive.has(this.subSessionId).catch((err: unknown) => {
        logger.warn('[ReplayContext] Archive lookup failed:', err);
        return [] as number[];
      }),
      rebuildIndex
        ? rebuildIndex.has(this.subSessionId).catch((err: unknown) => {
            logger.warn('[ReplayContext] Rebuild lookup failed:', err);
            return [];
          })
        : Promise.resolve([]),
    ]).then(([sessionNums, rebuilt]) => {
      if (token !== this.lookupToken) return;
      this.lookupPending = false;
      this.archived = toSessionNums(
        Array.isArray(sessionNums) ? sessionNums : []
      );
      this.rebuilt = toSessionNums(rebuilt);
      this.showRebuilt = preferRebuilt || !this.archived.length;
      this.update();
    });
  }

  private provenance(mode: ReplayMode): ReplayProvenance {
    if (mode !== 'replayFile') return 'none';
    if (!this.archiveAllowed || this.lookupPending) return 'none';
    if (this.showRebuilt && this.rebuilt.length) return 'reconstructed';
    if (this.archived.length > 0) return 'archived';
    return this.userId !== null && this.knownUserIds.has(this.userId)
      ? 'localNotArchived'
      : 'foreign';
  }

  private update(): void {
    const mode = this.mode();
    const provenance = this.provenance(mode);
    const archivedSessionNums =
      provenance === 'reconstructed'
        ? this.rebuilt
        : provenance === 'archived'
          ? this.archived
          : INITIAL.archivedSessionNums;
    const hasBothCaptures =
      mode === 'replayFile' &&
      this.archived.length > 0 &&
      this.rebuilt.length > 0;
    const previous = this.latest;
    if (
      !!previous.hasBothCaptures === hasBothCaptures &&
      previous.mode === mode &&
      previous.provenance === provenance &&
      previous.subSessionId === this.subSessionId &&
      sameNums(previous.archivedSessionNums, archivedSessionNums)
    ) {
      return;
    }
    this.latest = {
      mode,
      provenance,
      subSessionId: this.subSessionId,
      archivedSessionNums,
      ...(hasBothCaptures && { hasBothCaptures }),
      version: previous.version + 1,
    };
    for (const listener of this.listeners) {
      try {
        listener(this.latest);
      } catch (err) {
        logger.error('[ReplayContext] Listener failed:', err);
      }
    }
  }
}
