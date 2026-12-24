import type { TelemetryVar } from '@irdashies/types';

/** As many car slots as the native reader fills. */
const MAX_CARS = 128;

/** Names can hold brackets too. The car's id is the last one before the text. */
const CONTACT =
  /^<Incident .*\((\d+)\) reported contact \(([\d.]+)\) with (?:another vehicle .*\((\d+)\))?/;

export interface LmuContactCells {
  /** Session time LMU reported each car's latest contact, -1 without one. */
  time: TelemetryVar<number[]>;
  /** How hard it was, in LMU's own unitless scale. */
  strength: TelemetryVar<number[]>;
}

interface ContactSample {
  /** The id given to this session, which a dropout does not change. */
  sessionId: number;
  /** Scoring's clock, which moves with each block of results text. */
  currentET: number;
  resultsStream?: string;
}

/**
 * Keeps the latest contact LMU reported for each car.
 *
 * The results text lists contacts for every car, online too, where the impact
 * fields in telemetry are mostly empty for other drivers. Each scoring update
 * replaces the text, so a block is read once, by its scoring time. That is
 * also the time kept: the ones in the text can repeat between two blocks.
 */
export class LmuContactReports {
  private sessionId: number | null = null;
  private readET = Number.NEGATIVE_INFINITY;
  private latest = noContacts();

  update(sample: ContactSample): LmuContactCells {
    if (sample.sessionId !== this.sessionId || sample.currentET < this.readET) {
      this.sessionId = sample.sessionId;
      this.readET = Number.NEGATIVE_INFINITY;
      this.latest = noContacts();
    }
    if (sample.currentET === this.readET) return this.latest;
    this.readET = sample.currentET;
    if (sample.resultsStream?.includes('<Incident')) {
      this.read(sample.resultsStream, sample.currentET);
    }
    return this.latest;
  }

  private read(text: string, now: number): void {
    // Copied, since what was handed out before may still be in use.
    const time = [...this.latest.time.value];
    const strength = [...this.latest.strength.value];
    for (const line of text.split('\n')) {
      const match = CONTACT.exec(line);
      if (!match) continue;
      const force = Number(match[2]);
      // Both cars were hit, and LMU often lists the contact under one only.
      for (const id of [match[1], match[3]]) {
        const carIdx = id === undefined ? MAX_CARS : Number(id);
        if (carIdx >= MAX_CARS || !Number.isFinite(force)) continue;
        if (time[carIdx] === now && strength[carIdx] >= force) continue;
        time[carIdx] = now;
        strength[carIdx] = force;
      }
    }
    this.latest = { time: { value: time }, strength: { value: strength } };
  }
}

function noContacts(): LmuContactCells {
  return {
    time: { value: new Array<number>(MAX_CARS).fill(-1) },
    strength: { value: new Array<number>(MAX_CARS).fill(-1) },
  };
}
