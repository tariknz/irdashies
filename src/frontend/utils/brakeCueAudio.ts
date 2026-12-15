/**
 * Synthesised brake-countdown tones.
 *
 * Oscillator-based rather than sample-based: three beeps and a tone need no
 * asset, so there is nothing to bundle, nothing to resolve out of the asar, and
 * nothing for a future Content-Security-Policy to block.
 *
 * All three countdown beeps are the SAME pitch. A rising melody sounds nicer in
 * isolation but forces the driver to decode pitch to know which beep they just
 * heard; one pitch turns the countdown into a metronome, and rhythm is what
 * actually helps timing when you are busy. The brake tone is then unmistakable
 * because it differs in pitch, timbre and length at once.
 *
 * Note for the overlay: its windows are click-through when locked, so they never
 * receive a user gesture and Chromium would keep the context suspended. That is
 * handled by `autoplayPolicy` on the overlay BrowserWindow (see overlayManager),
 * not here.
 */

import {
  DEFAULT_AUDIO_OUTPUT_DEVICE_ID,
  type BrakeCueSound,
  type LapTraceSound,
} from '@irdashies/types';
import logger from './logger';

/**
 * Ceiling applied to the configured volume. A square wave at full scale is
 * genuinely painful on a headset, and this is an assist, not an alarm.
 */
const MASTER_HEADROOM = 0.35;

const ATTACK_SEC = 0.008;
const RELEASE_SEC = 0.05;

/**
 * exponentialRampToValueAtTime cannot reach zero, so the envelope ramps to a
 * near-silent floor instead. Ramping to 0 throws; jumping to 0 clicks.
 */
const SILENCE = 0.0001;

interface CueSpec {
  frequency: number;
  type: OscillatorType;
  durationSec: number;
  /** Relative level, before the master gain. */
  peak: number;
}

const CUES: Record<BrakeCueSound, CueSpec> = {
  count3: { frequency: 880, type: 'sine', durationSec: 0.07, peak: 1 },
  count2: { frequency: 880, type: 'sine', durationSec: 0.07, peak: 1 },
  count1: { frequency: 880, type: 'sine', durationSec: 0.07, peak: 1 },
  // Square/Triangle at an equal peak is perceptibly much louder, hence the lower level.
  brake: { frequency: 1100, type: 'triangle', durationSec: 0.18, peak: 0.6 },
};

interface CuePlayer {
  context: AudioContext | null;
  master: GainNode | null;
  sinkId: string;
  appliedSinkId: string | null;
  pendingSinkId: string | null;
  playedAt: Map<string, number>;
}

const newPlayer = (sinkId: string): CuePlayer => ({
  context: null,
  master: null,
  sinkId,
  appliedSinkId: null,
  pendingSinkId: null,
  playedAt: new Map(),
});

/**
 * The output device the cues should use, and the one the live context is
 * already on. Kept as module state rather than a parameter of playBrakeCue:
 * switching sinks is asynchronous and per-context, so it must not happen on the
 * path of a cue that is meant to sound right now.
 */
let routed = newPlayer(DEFAULT_AUDIO_OUTPUT_DEVICE_ID);
const devicePlayers = new Map<string, CuePlayer>();
let warnedSuspended = false;
let warnedFailed = false;

const SAME_CUE_WINDOW_MS = 50;

const playerOn = (deviceId: string | undefined): CuePlayer => {
  const sinkId = deviceId || DEFAULT_AUDIO_OUTPUT_DEVICE_ID;
  let player = devicePlayers.get(sinkId);
  if (!player) {
    player = newPlayer(sinkId);
    devicePlayers.set(sinkId, player);
  }
  return player;
};

/** AudioContext.setSinkId is Chromium 110+; typings lag in some TS libs. */
type SinkCapableContext = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

/**
 * Route the live context at the selected device. A no-op until a context
 * exists — the desired id is remembered and applied when one is opened, so
 * enabling cues on a specific headset does not itself open an audio device.
 */
const applySinkId = (player: CuePlayer): void => {
  const ctx = player.context as SinkCapableContext | null;
  if (!ctx || typeof ctx.setSinkId !== 'function') return;
  const target = player.sinkId;
  if (player.pendingSinkId === target) return;
  if (player.pendingSinkId === null && player.appliedSinkId === target) return;
  // A brand-new context is already on the default device; only an explicit
  // switch away from it, or back to it, is worth a setSinkId call.
  if (
    player.appliedSinkId === null &&
    player.pendingSinkId === null &&
    target === DEFAULT_AUDIO_OUTPUT_DEVICE_ID
  ) {
    player.appliedSinkId = target;
    return;
  }

  const failed = (error: unknown) => {
    if (player.pendingSinkId === target) player.pendingSinkId = null;
    // A device that has been unplugged since it was chosen. Chromium keeps
    // the previous sink, so the cues stay audible on the default device.
    logger.warn(
      '[LapTrace] Could not route brake cues to the selected audio device',
      error
    );
  };
  player.pendingSinkId = target;
  // Web Audio spells "the system default device" as the empty string.
  const sinkId = target === DEFAULT_AUDIO_OUTPUT_DEVICE_ID ? '' : target;
  try {
    void ctx.setSinkId(sinkId).then(() => {
      if (player.pendingSinkId !== target) return;
      player.pendingSinkId = null;
      player.appliedSinkId = target;
    }, failed);
  } catch (error) {
    failed(error);
  }
};

/**
 * Choose which system playback device the cues use.
 * `DEFAULT_AUDIO_OUTPUT_DEVICE_ID` follows Windows' own default.
 */
export const setBrakeCueOutputDevice = (deviceId?: string): void => {
  const next = deviceId || DEFAULT_AUDIO_OUTPUT_DEVICE_ID;
  if (next === routed.sinkId) return;
  routed.sinkId = next;
  applySinkId(routed);
};

const clampVolume = (volume: number): number => {
  if (!Number.isFinite(volume)) return 0;
  return Math.min(Math.max(volume, 0), 1);
};

/**
 * The shared context, created on first use so a user who never enables cues
 * never opens an audio device. Null when Web Audio is unavailable (jsdom).
 */
const ensureContext = (player: CuePlayer): AudioContext | null => {
  if (player.context) return player.context;
  if (typeof AudioContext === 'undefined') return null;
  try {
    const context = new AudioContext({ latencyHint: 'interactive' });
    const master = context.createGain();
    master.gain.value = MASTER_HEADROOM;
    master.connect(context.destination);
    player.context = context;
    player.master = master;
    applySinkId(player);
    return context;
  } catch (error) {
    if (!warnedFailed) {
      warnedFailed = true;
      logger.warn(
        '[LapTrace] Could not open an audio context for brake cues',
        error
      );
    }
    return null;
  }
};

const prime = (player: CuePlayer): void => {
  const ctx = ensureContext(player);
  if (!ctx) return;
  applySinkId(player);
  if (ctx.state !== 'running') void ctx.resume();
};

const cueKey = (sound: BrakeCueSound, spec: CueSpec, level: number) =>
  `${sound}|${spec.type}|${spec.frequency}|${spec.durationSec}|${spec.peak}|${level}`;

const play = (
  player: CuePlayer,
  sound: BrakeCueSound,
  volume: number,
  cues?: LapTraceSound
): void => {
  const level = clampVolume(volume);
  if (level <= 0) return;
  // Fall back to the built-in tones when the caller passes no config.
  const spec = cues?.[sound] ?? CUES[sound];
  if (!(spec.peak > 0)) return;

  const ctx = ensureContext(player);
  const master = player.master;
  if (!ctx || !master) return;

  const now = performance.now();
  const key = cueKey(sound, spec, level);
  const playedAt = player.playedAt.get(key);
  if (playedAt !== undefined && now - playedAt < SAME_CUE_WINDOW_MS) return;

  // Resume without awaiting: awaiting would push the cue past the moment it is
  // meant to mark. If it lands in time the note plays, and if not we have lost
  // one beep rather than delayed every one of them.
  if (ctx.state !== 'running') {
    void ctx.resume();
    if (!warnedSuspended) {
      warnedSuspended = true;
      logger.warn(
        '[LapTrace] Brake cue audio context is suspended; the first cue may not sound'
      );
    }
  }

  try {
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = spec.type;
    oscillator.frequency.value = spec.frequency;

    const peak = Math.max(spec.peak * level, SILENCE);
    const startAt = ctx.currentTime + 0.001;
    const endAt = startAt + spec.durationSec;
    envelope.gain.setValueAtTime(SILENCE, startAt);
    envelope.gain.exponentialRampToValueAtTime(peak, startAt + ATTACK_SEC);
    envelope.gain.setValueAtTime(
      peak,
      Math.max(startAt + ATTACK_SEC, endAt - RELEASE_SEC)
    );
    envelope.gain.exponentialRampToValueAtTime(SILENCE, endAt);

    oscillator.connect(envelope);
    envelope.connect(master);
    oscillator.start(startAt);
    oscillator.stop(endAt + 0.02);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
    for (const [other, at] of player.playedAt) {
      if (now - at >= SAME_CUE_WINDOW_MS) player.playedAt.delete(other);
    }
    player.playedAt.set(key, now);
  } catch (error) {
    if (!warnedFailed) {
      warnedFailed = true;
      logger.warn('[LapTrace] Failed to play a brake cue', error);
    }
  }
};

/**
 * Open and resume the context ahead of the first real cue, so the first beep of
 * a session is never the one paying for it.
 */
export const primeBrakeCueAudio = (): void => prime(routed);

export const primeBrakeCueAudioOn = (deviceId: string | undefined): void =>
  prime(playerOn(deviceId));

/**
 * Play one cue. Never throws — this is called from a rAF loop, and a device that
 * was unplugged mid-session must not be able to take the render loop with it.
 */
export const playBrakeCue = (
  sound: BrakeCueSound,
  volume: number,
  cues?: LapTraceSound
): void => play(routed, sound, volume, cues);

export const playBrakeCueOn = (
  deviceId: string | undefined,
  sound: BrakeCueSound,
  volume: number,
  cues?: LapTraceSound
): void => play(playerOn(deviceId), sound, volume, cues);

/** Testing helper: drop the context so each spec starts clean. */
export const __resetBrakeCueAudioForTests = (): void => {
  routed = newPlayer(DEFAULT_AUDIO_OUTPUT_DEVICE_ID);
  devicePlayers.clear();
  warnedSuspended = false;
  warnedFailed = false;
};
