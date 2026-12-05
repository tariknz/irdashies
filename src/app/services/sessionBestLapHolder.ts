import type { SessionBestKey, SessionBestLap } from '@irdashies/types';

export interface SessionBestLapPersistence {
  load(trackId: number, carRef: string): Promise<SessionBestLap | null>;
  save(trackId: number, carRef: string, lap: SessionBestLap): void;
  remove(trackId: number, carRef: string): Promise<void> | void;
}

export class SessionBestLapHolder {
  private key: SessionBestKey | null = null;
  private lap: SessionBestLap | null = null;
  private changes = 0;
  private loads = 0;
  private resets = 0;

  constructor(private readonly persistence?: SessionBestLapPersistence) {}

  enterSession(key: SessionBestKey): boolean {
    if (key.id === this.key?.id) return false;
    this.key = key;
    const dropped = this.lap !== null;
    this.lap = null;
    if (dropped) this.changes += 1;
    this.restore(key);
    return dropped;
  }

  bestFor(keyId: string): SessionBestLap | null {
    return keyId === this.key?.id ? this.lap : null;
  }

  offer(keyId: string, lap: SessionBestLap): boolean {
    const key = this.key;
    if (!key || keyId !== key.id) return false;
    if (this.lap && this.lap.lapTimeSec <= lap.lapTimeSec) return false;
    this.lap = lap;
    this.changes += 1;
    this.persistence?.save(key.trackId, key.carRef, lap);
    return true;
  }

  current(): SessionBestLap | null {
    return this.lap;
  }

  keyId(): string | null {
    return this.key?.id ?? null;
  }

  revision(): number {
    return this.changes;
  }

  async reset(): Promise<boolean> {
    const key = this.key;
    if (!key) return false;
    this.loads += 1;
    const reset = ++this.resets;
    const lap = this.lap;
    this.lap = null;
    if (lap) this.changes += 1;
    try {
      await this.persistence?.remove(key.trackId, key.carRef);
    } catch (error) {
      if (
        lap &&
        this.resets === reset &&
        this.key === key &&
        this.lap === null
      ) {
        this.lap = lap;
        this.changes += 1;
      }
      throw error;
    }
    return lap !== null;
  }

  clear(): void {
    this.key = null;
    this.loads += 1;
    if (this.lap) this.changes += 1;
    this.lap = null;
  }

  private restore(key: SessionBestKey): void {
    if (!this.persistence) return;
    const load = ++this.loads;
    this.persistence.load(key.trackId, key.carRef).then(
      (stored) => {
        if (!stored || this.key !== key || this.loads !== load) return;
        if (this.lap && this.lap.lapTimeSec <= stored.lapTimeSec) return;
        const replacesSavedLap = this.lap !== null;
        this.lap = { ...stored, restored: true };
        this.changes += 1;
        if (replacesSavedLap) {
          this.persistence?.save(key.trackId, key.carRef, stored);
        }
      },
      () => undefined
    );
  }
}
