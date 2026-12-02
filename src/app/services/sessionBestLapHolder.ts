import type { SessionBestLap } from '@irdashies/types';

export class SessionBestLapHolder {
  private key: string | null = null;
  private lap: SessionBestLap | null = null;
  private changes = 0;

  enterSession(key: string): boolean {
    if (key === this.key) return false;
    this.key = key;
    const dropped = this.lap !== null;
    this.lap = null;
    if (dropped) this.changes += 1;
    return dropped;
  }

  bestFor(key: string): SessionBestLap | null {
    return key === this.key ? this.lap : null;
  }

  offer(key: string, lap: SessionBestLap): boolean {
    if (key !== this.key) return false;
    if (this.lap && this.lap.lapTimeSec <= lap.lapTimeSec) return false;
    this.lap = lap;
    this.changes += 1;
    return true;
  }

  current(): SessionBestLap | null {
    return this.lap;
  }

  revision(): number {
    return this.changes;
  }

  clear(): void {
    this.key = null;
    if (this.lap) this.changes += 1;
    this.lap = null;
  }
}

export const sessionBestLapHolder = new SessionBestLapHolder();
