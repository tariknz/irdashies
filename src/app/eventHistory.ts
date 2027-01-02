import type { LapHistorySnapshot, Session, Telemetry } from '@irdashies/types';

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
  private phase: number | null = null;
  private seeking = false;
  private practiceClock: number | null = null;
  private weekend = '';
  private currentId = '';

  get id(): string {
    return this.currentId;
  }

  reset(): void {
    this.currentId = '';
    this.weekend = '';
    this.resetPhase();
  }

  get temporary(): boolean {
    return this.weekend !== '';
  }

  resolve(session: Session): string {
    const info = session?.WeekendInfo;
    const raw = info?.SubSessionID?.toString() ?? '';
    if (isArchivableSubSessionId(raw) || !raw || info?.SimMode === 'replay') {
      this.weekend = '';
      this.currentId = raw;
      this.resetPhase();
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
   * The SDK lifecycle can still have the last weekend's phase when both
   * report ID zero. Only compare frames observed under this identity.
   */
  onFrame(
    frame: Telemetry
  ): 'record' | 'advance' | 'seek' | 'resume' | 'restart' {
    const current = frame.SessionNum?.value?.[0];
    if (current == null || current < 0) return 'seek';
    if (this.phase === null) {
      this.phase = current;
      return 'record';
    }
    if (current < this.phase) {
      const playing = frame.IsReplayPlaying?.value?.[0];
      const time = frame.SessionTime?.value?.[0];
      const practice =
        current === 0 && time != null && Number.isFinite(time) && time >= 0;
      if (playing) {
        // A new practice can start while spectating. Allow a first sample
        // just after zero and track the clock until playback stops.
        this.practiceClock =
          practice &&
          (time < 1 ||
            (this.practiceClock !== null && time >= this.practiceClock))
            ? time
            : null;
        this.seeking = true;
        return 'seek';
      }
      if (this.seeking) {
        // A stop at the same timestamp can be a pause. Only an advancing
        // clock observed from practice start is evidence of a new event.
        const restarted =
          playing === false &&
          practice &&
          this.practiceClock !== null &&
          time > this.practiceClock;
        this.practiceClock = null;
        if (!restarted) return 'seek';
      }
      this.restart();
      this.phase = current;
      return 'restart';
    }
    if (this.phase === current && !this.seeking) return 'record';
    const resumed = current === this.phase;
    this.resetPhase();
    this.phase = current;
    return resumed ? 'resume' : 'advance';
  }

  private resetPhase(): void {
    this.phase = null;
    this.seeking = false;
    this.practiceClock = null;
  }

  private restart(): void {
    this.resetPhase();
    this.currentId = `live:${++this.generation}`;
  }
}

/** A copy that no longer shares buffers with the live processor. */
export const copySnapshot = (
  snapshot: LapHistorySnapshot
): LapHistorySnapshot => ({
  ...snapshot,
  count: [...snapshot.count],
  ...(snapshot.dropped ? { dropped: [...snapshot.dropped] } : {}),
  start: [...snapshot.start],
  lap: [...snapshot.lap],
  sessionTime: [...snapshot.sessionTime],
  classPosition: [...snapshot.classPosition],
  ...(snapshot.position ? { position: [...snapshot.position] } : {}),
  flags: [...snapshot.flags],
});
