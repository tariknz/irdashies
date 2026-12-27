import type { Telemetry } from '@irdashies/types';
import type { ReplayTimecodeSnapshot, ProgramState } from '@irdashies/types';

export const LIVE_EDGE_FRAMES = 60;

const FPS_MIN_WINDOW_SECONDS = 2;
const FPS_DEFAULT = 60;
const RETURN_TIMEOUT_SECONDS = 10;
const SEEK_THRESHOLD_SECONDS = 3;

interface ReplayCue {
  id: number;
  frame: number;
  sessionNum: number;
  sessionTime: number;
  playSpeed: number;
  slowMotion: boolean;
  camCarIdx: number;
  camGroupNum: number;
  camCameraNum: number;
  wasLive: boolean;
}

interface PendingReturn {
  restoreCamera: boolean;
  applyCamera?: () => void;
  sessionNum: number;
  sessionTime: number;
  playSpeed: number;
  slowMotion: boolean;
  wallMs: number;
}

const effectiveSpeed = (speed: {
  playSpeed: number;
  slowMotion: boolean;
}): number =>
  speed.slowMotion && speed.playSpeed !== 0
    ? 1 / speed.playSpeed
    : speed.playSpeed;

export class ReplayTimecodeProcessor {
  private cue: ReplayCue | null = null;

  private active = false;
  private sessionNum = 0;
  private sessionTime = 0;
  private frame = 0;
  private programStartMs = 0;
  private liveSessionTime: number | undefined;
  private liveSessionNum: number | undefined;
  private playSpeed = 1;
  private slowMotion = false;
  private atLiveEdge = false;
  private pendingReturn: PendingReturn | null = null;
  private lastFrameWallMs: number | null = null;
  private nextCutId = 1;
  private programState: ProgramState = 'onProgram';
  private programSessionNum = 0;
  private programSessionTime = 0;

  private fps = FPS_DEFAULT;
  private fpsBaseFrame: number | null = null;
  private fpsBaseSessionTime: number | null = null;

  private version = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  onFrame(telemetry: Telemetry): boolean {
    const isReplayPlaying =
      (telemetry.IsReplayPlaying?.value?.[0] as boolean | undefined) ?? false;

    // iRacing briefly reports no session while loading a frame seek.
    if (
      telemetry.ReplaySessionNum?.value?.[0] === -1 &&
      telemetry.SessionNum?.value?.[0] === -1 &&
      (telemetry.ReplayFrameNumEnd?.value?.[0] ?? 0) > 0
    )
      return false;

    if (!isReplayPlaying) {
      if (this.active) {
        this.reset();
        return true;
      }
      return false;
    }

    const rawFrame =
      (telemetry.ReplayFrameNum?.value?.[0] as number | undefined) ?? -1;
    const rawFrameEnd =
      (telemetry.ReplayFrameNumEnd?.value?.[0] as number | undefined) ??
      Infinity;
    const rawPlaySpeed =
      (telemetry.ReplayPlaySpeed?.value?.[0] as number | undefined) ?? 1;
    const rawSlowMotion =
      (telemetry.ReplayPlaySlowMotion?.value?.[0] as boolean | undefined) ??
      false;
    const rawSessionTimeF =
      (telemetry.ReplaySessionTime?.value?.[0] as number | undefined) ?? 0;
    const displaySeconds = Math.floor(rawSessionTimeF);
    const rawSessionNum =
      (telemetry.ReplaySessionNum?.value?.[0] as number | undefined) ?? 0;
    const camCarIdx =
      (telemetry.CamCarIdx?.value?.[0] as number | undefined) ?? 0;
    const camGroupNum =
      (telemetry.CamGroupNumber?.value?.[0] as number | undefined) ?? 0;
    const camCameraNum =
      (telemetry.CamCameraNumber?.value?.[0] as number | undefined) ?? 0;

    const wallMs = this.now();
    const elapsedSeconds =
      this.lastFrameWallMs === null
        ? 0
        : Math.max(0, (wallMs - this.lastFrameWallMs) / 1000);
    const expectedAdvance =
      elapsedSeconds *
      effectiveSpeed({
        playSpeed: this.playSpeed,
        slowMotion: this.slowMotion,
      });
    const frameDelta = rawFrame - this.frame;
    const seekThreshold = SEEK_THRESHOLD_SECONDS * this.fps;
    const isSeek =
      this.active &&
      this.lastFrameWallMs !== null &&
      Math.abs(frameDelta - expectedAdvance * this.fps) > seekThreshold &&
      (rawSessionNum !== this.sessionNum ||
        Math.abs(rawSessionTimeF - this.sessionTime - expectedAdvance) >
          SEEK_THRESHOLD_SECONDS);

    const pending = this.pendingReturn;
    const cue = this.cue;
    let confirmed = false;
    if (pending && cue) {
      const elapsed = Math.max(0, (wallMs - pending.wallMs) / 1000);
      const expectedTime =
        pending.sessionTime + elapsed * effectiveSpeed(pending);
      if (elapsed > RETURN_TIMEOUT_SECONDS) {
        this.pendingReturn = null;
      } else if (
        telemetry.ReplaySessionNum?.value?.[0] === pending.sessionNum &&
        telemetry.ReplaySessionTime?.value?.[0] != null &&
        Math.abs(rawSessionTimeF - expectedTime) < 1 &&
        (!pending.restoreCamera ||
          cue.playSpeed !== 0 ||
          cue.frame < 0 ||
          rawFrame === cue.frame) &&
        telemetry.ReplayPlaySpeed?.value?.[0] === pending.playSpeed &&
        telemetry.ReplayPlaySlowMotion?.value?.[0] === pending.slowMotion
      ) {
        // A frame seek can overwrite a camera command sent in the same tick.
        if (pending.applyCamera) {
          pending.applyCamera();
          pending.applyCamera = undefined;
        } else if (
          !pending.restoreCamera ||
          (telemetry.CamCarIdx?.value?.[0] === cue.camCarIdx &&
            telemetry.CamGroupNumber?.value?.[0] === cue.camGroupNum &&
            telemetry.CamCameraNumber?.value?.[0] === cue.camCameraNum)
        ) {
          this.pendingReturn = null;
          this.cue = null;
          confirmed = true;
        }
      }
    }
    if (isSeek || rawSessionNum !== this.sessionNum) {
      this.fpsBaseFrame = null;
      this.fpsBaseSessionTime = null;
      if (isSeek && !confirmed) this.cut(this.lastFrameWallMs ?? wallMs);
    }
    this.lastFrameWallMs = wallMs;
    this.measureFps(rawFrame, rawSessionTimeF);

    const atLiveEdge = rawFrameEnd >= 0 && rawFrameEnd <= LIVE_EDGE_FRAMES;
    const liveSessionNum = telemetry.SessionNum?.value?.[0];
    const liveSessionTime = telemetry.SessionTime?.value?.[0];
    let newProgramSessionNum: number;
    let newProgramSessionTime: number;
    if (this.cue === null) {
      newProgramSessionNum = rawSessionNum;
      newProgramSessionTime = displaySeconds;
    } else {
      newProgramSessionNum = this.programSessionNum;
      if (
        !isSeek &&
        rawSessionNum > this.programSessionNum &&
        this.sessionNum === this.programSessionNum &&
        rawFrame >= this.frame &&
        Math.abs(Math.floor(this.sessionTime) - this.programSessionTime) <= 1
      ) {
        newProgramSessionNum = rawSessionNum;
        this.programStartMs = wallMs - rawSessionTimeF * 1000;
      } else if (
        liveSessionNum !== undefined &&
        liveSessionTime !== undefined &&
        this.liveSessionNum === this.programSessionNum &&
        this.liveSessionTime !== undefined &&
        Math.abs(Math.floor(this.liveSessionTime) - this.programSessionTime) <=
          1 &&
        // In a saved replay a seek also moves the simulator session clock.
        liveSessionNum !== rawSessionNum &&
        liveSessionNum > this.programSessionNum
      ) {
        newProgramSessionNum = liveSessionNum;
        this.programStartMs = wallMs - liveSessionTime * 1000;
      }
      newProgramSessionTime = Math.floor((wallMs - this.programStartMs) / 1000);
    }

    const newProgramState: ProgramState =
      this.cue === null ? 'onProgram' : 'cutAway';

    const wasActive = this.active;
    const changed =
      confirmed ||
      !wasActive ||
      displaySeconds !== Math.floor(this.sessionTime) ||
      rawSessionNum !== this.sessionNum ||
      atLiveEdge !== this.atLiveEdge ||
      newProgramState !== this.programState ||
      newProgramSessionNum !== this.programSessionNum ||
      newProgramSessionTime !== this.programSessionTime;

    this.active = true;
    this.sessionNum = rawSessionNum;
    this.sessionTime = rawSessionTimeF;
    this.frame = rawFrame;
    this.liveSessionNum = liveSessionNum;
    this.liveSessionTime = liveSessionTime;
    this.playSpeed = rawPlaySpeed;
    this.slowMotion = rawSlowMotion;
    this.atLiveEdge = atLiveEdge;
    this.programState = newProgramState;
    this.programSessionNum = newProgramSessionNum;
    this.programSessionTime = newProgramSessionTime;

    if (changed) {
      this.version++;
      this.camCarIdx = camCarIdx;
      this.camGroupNum = camGroupNum;
      this.camCameraNum = camCameraNum;
      return true;
    }

    this.camCarIdx = camCarIdx;
    this.camGroupNum = camGroupNum;
    this.camCameraNum = camCameraNum;
    return false;
  }

  private camCarIdx = 0;
  private camGroupNum = 0;
  private camCameraNum = 0;

  private measureFps(frame: number, sessionTimeF: number): void {
    if (
      this.fpsBaseFrame === null ||
      this.fpsBaseSessionTime === null ||
      frame < this.fpsBaseFrame
    ) {
      this.fpsBaseFrame = frame;
      this.fpsBaseSessionTime = sessionTimeF;
      return;
    }

    const dFrames = frame - this.fpsBaseFrame;
    const dTime = sessionTimeF - this.fpsBaseSessionTime;

    if (dTime < FPS_MIN_WINDOW_SECONDS || dFrames === 0) return;

    const measured = dFrames / dTime;
    if (measured > 0 && Number.isFinite(measured)) {
      this.fps = measured;
    }

    this.fpsBaseFrame = frame;
    this.fpsBaseSessionTime = sessionTimeF;
  }

  cut(wallMs = this.now()): void {
    if (this.cue !== null) return;
    if (!this.active) return;
    this.programState = 'cutAway';
    this.version++;
    this.programStartMs = wallMs - this.sessionTime * 1000;
    this.cue = {
      id: this.nextCutId++,
      frame: this.frame,
      sessionNum: this.sessionNum,
      sessionTime: this.sessionTime,
      playSpeed: this.playSpeed,
      slowMotion: this.slowMotion,
      camCarIdx: this.camCarIdx,
      camGroupNum: this.camGroupNum,
      camCameraNum: this.camCameraNum,
      wasLive: this.atLiveEdge,
    };
  }

  programTarget(): { sessionNum: number; sessionTime: number } | null {
    if (!this.cue) return null;
    return {
      sessionNum: this.programSessionNum,
      sessionTime: (this.now() - this.programStartMs) / 1000,
    };
  }

  getCue(): Readonly<ReplayCue> | null {
    return this.cue;
  }

  requestReturn(target: Omit<PendingReturn, 'wallMs'>): void {
    if (this.cue) this.pendingReturn = { ...target, wallMs: this.now() };
  }

  stayHere(): boolean {
    if (!this.cue) return false;
    if (
      this.pendingReturn &&
      this.now() - this.pendingReturn.wallMs <= RETURN_TIMEOUT_SECONDS * 1000
    )
      return false;
    this.pendingReturn = null;
    this.cue = null;
    this.programState = 'onProgram';
    this.programSessionNum = this.sessionNum;
    this.programSessionTime = Math.floor(this.sessionTime);
    this.version++;
    return true;
  }

  reset(): void {
    this.cue = null;
    this.lastFrameWallMs = null;
    this.pendingReturn = null;
    this.programState = 'onProgram';
    this.active = false;
    this.liveSessionNum = undefined;
    this.liveSessionTime = undefined;
    this.fps = FPS_DEFAULT;
    this.fpsBaseFrame = null;
    this.fpsBaseSessionTime = null;
    this.version++;
  }

  snapshot(): ReplayTimecodeSnapshot {
    if (!this.active) {
      return {
        active: false,
        sessionNum: 0,
        sessionTime: 0,
        atLiveEdge: false,
        program: {
          state: 'onProgram',
          sessionNum: 0,
          sessionTime: 0,
          cutId: null,
          cutawaySessionTime: null,
          offsetSeconds: 0,
          wasLive: false,
        },
        version: this.version,
      };
    }

    const sessionTime = Math.floor(this.sessionTime);
    const offsetSeconds = sessionTime - this.programSessionTime;

    return {
      active: true,
      sessionNum: this.sessionNum,
      sessionTime,
      atLiveEdge: this.atLiveEdge,
      program: {
        state: this.programState,
        sessionNum: this.programSessionNum,
        sessionTime: this.programSessionTime,
        cutId: this.cue?.id ?? null,
        cutawaySessionTime: this.cue ? Math.floor(this.cue.sessionTime) : null,
        offsetSeconds,
        wasLive: this.cue?.wasLive ?? false,
      },
      version: this.version,
    };
  }

  measuredFps(): number {
    return this.fps;
  }
}
