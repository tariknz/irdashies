import type { LapHistorySnapshot, Session, Telemetry } from '@irdashies/types';
import type { SessionNumChange } from './sessionLifecycle';

export const MAX_HISTORY_SESSIONS = 16;
export const MAX_INCIDENTS_PER_SESSION = 2_000;

export const isArchivableSubSessionId = (id: string): boolean =>
  /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));

export const isTemporaryEvent = (id: string): boolean => id.startsWith('live:');

/**
 * Offline events share SubSessionID 0. Give the renderer a fresh identity
 * on each entry, even at the same track. SessionNum is a phase within it.
 * Track and weekend changes can also identify a new event without a disconnect.
 * These keys are never filenames or replay lookup keys.
 */
export class HistoryEvent {
  private generation = 0;
  private seekFrom: number | null = null;
  private weekend = '';
  private currentId = '';

  get id(): string {
    return this.currentId;
  }

  reset(): void {
    this.currentId = '';
    this.weekend = '';
    this.seekFrom = null;
  }

  resolve(session: Session): string {
    const info = session?.WeekendInfo;
    const raw = info?.SubSessionID?.toString() ?? '';
    if (isArchivableSubSessionId(raw) || !raw || info?.SimMode === 'replay') {
      this.weekend = '';
      this.currentId = raw;
      this.seekFrom = null;
    } else {
      const weekend = `${info?.SessionID}|${info?.TrackID ?? info?.TrackName}`;
      if (this.weekend !== weekend) {
        this.weekend = weekend;
        this.restart();
      }
    }
    return this.id;
  }

  /**
   * A backwards jump while watching could be a seek or another event.
   * Keep the live phase intact while the cursor visits earlier phases.
   */
  onPhaseChange(
    change: SessionNumChange
  ): 'advance' | 'seek' | 'resume' | 'restart' {
    if (!isTemporaryEvent(this.id)) return 'advance';
    const livePhase = this.seekFrom ?? change.previous;
    if (change.current >= 0 && change.current < livePhase) {
      if (change.isReplayPlaying) {
        this.seekFrom = livePhase;
        return 'seek';
      }
      this.restart();
      return 'restart';
    }
    const resumed = change.current === this.seekFrom;
    this.seekFrom = null;
    return resumed ? 'resume' : 'advance';
  }

  get seeking(): boolean {
    return this.seekFrom !== null;
  }

  /** Going live below the old phase confirms a restart without another SessionNum change. */
  confirmRestart(frame: Telemetry): boolean {
    if (this.seekFrom === null || frame.IsReplayPlaying?.value?.[0] !== false)
      return false;
    this.restart();
    return true;
  }

  private restart(): void {
    this.seekFrom = null;
    this.currentId = `live:${++this.generation}`;
  }
}

/** A copy that no longer shares buffers with the live processor. */
export const copySnapshot = (
  snapshot: LapHistorySnapshot
): LapHistorySnapshot => ({
  ...snapshot,
  count: [...snapshot.count],
  start: [...snapshot.start],
  lap: [...snapshot.lap],
  sessionTime: [...snapshot.sessionTime],
  classPosition: [...snapshot.classPosition],
  flags: [...snapshot.flags],
});
