import { describe, expect, it } from 'vitest';
import type { Telemetry } from '@irdashies/types';
import recordedReplayStart from '../../../test-data/1763227688917/telemetry.json';
import recordedReplayLater from '../../../test-data/1763228431951/telemetry.json';
import recordedReplayStopped from '../../../test-data/1763241199586/telemetry.json';
import {
  ReplayTimecodeProcessor,
  LIVE_EDGE_FRAMES,
} from './ReplayTimecodeProcessor';

const frame = (overrides: Record<string, unknown> = {}): Telemetry => {
  const defaults: Record<string, unknown> = {
    IsReplayPlaying: true,
    ReplayFrameNum: 1000,
    ReplayFrameNumEnd: 10000,
    ReplayPlaySpeed: 1,
    ReplayPlaySlowMotion: false,
    ReplaySessionTime: 100.0,
    ReplaySessionNum: 0,
    CamCarIdx: 0,
    CamGroupNumber: 1,
    CamCameraNumber: 1,
  };
  const merged = { ...defaults, ...overrides };
  const telemetry: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(merged)) {
    telemetry[k] = { value: [v] };
  }
  return telemetry as unknown as Telemetry;
};

describe('ReplayTimecodeProcessor', () => {
  it('processes recorded replay frames through playback and stopping', () => {
    let nowMs = 0;
    const p = new ReplayTimecodeProcessor(() => nowMs);
    for (const recorded of [recordedReplayStart, recordedReplayLater]) {
      nowMs = recorded.ReplaySessionTime.value[0] * 1000;
      p.onFrame(recorded as unknown as Telemetry);
      expect(p.snapshot()).toMatchObject({
        active: true,
        sessionNum: recorded.ReplaySessionNum.value[0],
        sessionTime: Math.floor(recorded.ReplaySessionTime.value[0]),
        atLiveEdge: true,
        program: { state: 'onProgram' },
      });
      expect(p.getCue()).toBeNull();
    }
    expect(p.measuredFps()).toBeCloseTo(60, 1);
    p.onFrame(recordedReplayStopped as unknown as Telemetry);
    expect(p.snapshot().active).toBe(false);
  });

  it.each([
    { playSpeed: 1, slowMotion: false, delayMs: 0, advance: 0 },
    { playSpeed: 1, slowMotion: false, delayMs: 2000, advance: 2 },
    { playSpeed: 4, slowMotion: false, delayMs: 2000, advance: 8 },
    { playSpeed: 4, slowMotion: true, delayMs: 8000, advance: 2 },
    { playSpeed: 0, slowMotion: false, delayMs: 2000, advance: 0 },
    { playSpeed: -1, slowMotion: false, delayMs: 2000, advance: -2 },
  ])(
    'acknowledges returned playback at observation time: %j',
    ({ playSpeed, slowMotion, delayMs, advance }) => {
      let nowMs = 0;
      const p = new ReplayTimecodeProcessor(() => nowMs);
      p.onFrame(
        frame({
          ReplayFrameNum: 6000,
          ReplaySessionTime: 100,
          ReplayPlaySpeed: playSpeed,
          ReplayPlaySlowMotion: slowMotion,
        })
      );
      p.cut();
      p.requestReturn({
        restoreCamera: false,
        sessionNum: 0,
        sessionTime: 100,
        playSpeed,
        slowMotion,
      });
      nowMs = delayMs;
      p.onFrame(
        frame({
          ReplayFrameNum: 6000 + advance * 60,
          ReplaySessionTime: 100 + advance,
          ReplayPlaySpeed: playSpeed,
          ReplayPlaySlowMotion: slowMotion,
        })
      );
      expect(p.getCue()).toBeNull();
      nowMs += 100;
      p.onFrame(frame({ ReplayFrameNum: 3000, ReplaySessionTime: 50 }));
      expect(p.getCue()?.sessionTime).toBe(100 + advance);
      expect(p.snapshot().program.state).toBe('cutAway');
    }
  );

  it('detects a manual jump back and keeps the previous program position', () => {
    let nowMs = 0;
    const p = new ReplayTimecodeProcessor(() => nowMs);
    p.onFrame(frame({ ReplayFrameNum: 6000, ReplaySessionTime: 100 }));
    nowMs = 1000;
    p.onFrame(frame({ ReplayFrameNum: 6060, ReplaySessionTime: 101 }));
    nowMs = 2000;
    p.onFrame(frame({ ReplayFrameNum: 3000, ReplaySessionTime: 50 }));

    expect(p.snapshot().program.state).toBe('cutAway');
    expect(p.snapshot().sessionTime).toBe(50);
    expect(p.snapshot().program.sessionTime).toBe(102);
    expect(p.snapshot().program.cutawaySessionTime).toBe(101);
    expect(p.getCue()?.frame).toBe(6060);
    nowMs = 5000;
    p.onFrame(frame({ ReplayFrameNum: 3180, ReplaySessionTime: 53 }));
    expect(p.snapshot().program.sessionTime).toBe(105);
    expect(p.snapshot().program.cutawaySessionTime).toBe(101);
  });

  it('detects a manual jump forward', () => {
    let nowMs = 0;
    const p = new ReplayTimecodeProcessor(() => nowMs);
    p.onFrame(frame({ ReplayFrameNum: 3000, ReplaySessionTime: 50 }));
    nowMs = 1000;
    p.onFrame(frame({ ReplayFrameNum: 6000, ReplaySessionTime: 100 }));

    expect(p.snapshot().program.state).toBe('cutAway');
    expect(p.getCue()?.sessionTime).toBe(50);
  });

  it('detects a jump into a different replay session', () => {
    let nowMs = 0;
    const p = new ReplayTimecodeProcessor(() => nowMs);
    p.onFrame(frame({ ReplayFrameNum: 6000, ReplaySessionTime: 100 }));
    nowMs = 1000;
    p.onFrame(
      frame({
        ReplayFrameNum: 3000,
        ReplaySessionTime: 50,
        ReplaySessionNum: 1,
      })
    );

    expect(p.snapshot().program.state).toBe('cutAway');
    expect(p.snapshot().program.sessionNum).toBe(0);
  });

  it('does not mistake normal playback or a delayed frame for a jump', () => {
    let nowMs = 0;
    const p = new ReplayTimecodeProcessor(() => nowMs);
    p.onFrame(frame({ ReplayFrameNum: 6000, ReplaySessionTime: 100 }));
    nowMs = 10_000;
    p.onFrame(frame({ ReplayFrameNum: 6600, ReplaySessionTime: 110 }));

    expect(p.getCue()).toBeNull();
    expect(p.snapshot().program.state).toBe('onProgram');
  });

  it('keeps the original cue through unrelated jumps and expired requests', () => {
    let nowMs = 0;
    const p = new ReplayTimecodeProcessor(() => nowMs);
    p.onFrame(frame());
    p.cut();
    const cue = p.getCue();
    p.requestReturn({
      sessionNum: 0,
      sessionTime: 100,
      playSpeed: 1,
      slowMotion: false,
      restoreCamera: false,
    });
    for (const overrides of [
      { ReplaySessionNum: 1 },
      { ReplaySessionTime: 50 },
      { ReplayPlaySpeed: 0 },
      { ReplayPlaySlowMotion: true },
      { ReplayPlaySpeed: undefined },
    ]) {
      p.onFrame(frame({ ReplayFrameNum: 3000, ...overrides }));
      expect(p.getCue()).toBe(cue);
      expect(p.stayHere()).toBe(false);
    }
    nowMs = 11000;
    p.onFrame(frame({ ReplaySessionTime: 111 }));
    expect(p.getCue()).toBe(cue);
    expect(p.stayHere()).toBe(true);
  });

  it('returning to cutaway resets Live to the frozen departure and clears Cutaway', () => {
    let nowMs = 0;
    const p = new ReplayTimecodeProcessor(() => nowMs);
    p.onFrame(frame({ ReplayFrameNum: 6000, ReplaySessionTime: 100 }));
    p.cut();
    nowMs = 10_000;
    p.onFrame(frame({ ReplayFrameNum: 3000, ReplaySessionTime: 50 }));
    expect(p.snapshot().program.sessionTime).toBe(110);
    expect(p.snapshot().program.cutawaySessionTime).toBe(100);

    p.requestReturn({
      restoreCamera: true,
      sessionNum: 0,
      sessionTime: 100,
      playSpeed: 1,
      slowMotion: false,
    });
    nowMs = 11_000;
    p.onFrame(frame({ ReplayFrameNum: 3060, ReplaySessionTime: 51 }));
    expect(p.snapshot().program.cutawaySessionTime).toBe(100);
    for (const camera of [
      { CamCarIdx: 2 },
      { CamGroupNumber: 2 },
      { CamCameraNumber: 2 },
    ]) {
      p.onFrame(
        frame({ ReplayFrameNum: 6060, ReplaySessionTime: 101, ...camera })
      );
      expect(p.snapshot().program.cutawaySessionTime).toBe(100);
    }
    p.onFrame(frame({ ReplayFrameNum: 6060, ReplaySessionTime: 101 }));
    expect(p.snapshot().program.cutawaySessionTime).toBeNull();
    expect(p.snapshot().program.sessionTime).toBe(101);
  });

  it('scrub follows on program', () => {
    const p = new ReplayTimecodeProcessor();
    p.onFrame(frame({ ReplaySessionTime: 60.0 }));
    const snap = p.snapshot();
    expect(snap.active).toBe(true);
    expect(snap.sessionTime).toBe(60);
    expect(snap.program.state).toBe('onProgram');
    expect(snap.program.sessionTime).toBe(60);
  });

  it('30s at 1x advances program 30s', () => {
    let nowMs = 0;
    const p = new ReplayTimecodeProcessor(() => nowMs);
    p.onFrame(frame({ ReplaySessionTime: 100.0 }));
    p.cut();
    nowMs = 30_000;
    p.onFrame(frame({ ReplaySessionTime: 50.0 }));
    const snap = p.snapshot();
    expect(snap.program.state).toBe('cutAway');
    expect(snap.program.sessionTime).toBe(130);
  });

  it('Live keeps ticking while the replay playhead is paused', () => {
    let nowMs = 0;
    const p = new ReplayTimecodeProcessor(() => nowMs);
    p.onFrame(frame({ ReplayPlaySpeed: 0 }));
    p.cut();
    nowMs = 10_000;
    p.onFrame(frame({ ReplayPlaySpeed: 0 }));
    const snap = p.snapshot();
    expect(snap.program.sessionTime).toBe(110);
  });

  it('Live advances at real time while the replay plays at 4x', () => {
    let nowMs = 0;
    const p = new ReplayTimecodeProcessor(() => nowMs);
    p.onFrame(frame({ ReplayPlaySpeed: 4 }));
    p.cut();
    nowMs = 10_000;
    p.onFrame(frame());
    const snap = p.snapshot();
    expect(snap.program.sessionTime).toBe(110);
  });

  it('Live advances at real time while the replay plays in slow motion', () => {
    let nowMs = 0;
    const p = new ReplayTimecodeProcessor(() => nowMs);
    p.onFrame(frame({ ReplayPlaySpeed: 4, ReplayPlaySlowMotion: true }));
    p.cut();
    nowMs = 8_000;
    p.onFrame(frame({ ReplayPlaySpeed: 4, ReplayPlaySlowMotion: true }));
    const snap = p.snapshot();
    expect(snap.program.sessionTime).toBe(108);
  });

  it('second cut keeps the first cue', () => {
    const p = new ReplayTimecodeProcessor();
    p.onFrame(frame({ ReplayFrameNum: 1000 }));
    p.cut();
    const cue1 = p.getCue();
    p.onFrame(frame({ ReplayFrameNum: 2000 }));
    p.cut();
    const cue2 = p.getCue();
    expect(cue2?.frame).toBe(cue1?.frame);
  });

  it.each([0, 1])(
    'advances the target across session %i while retaining the departure',
    (sessionNum) => {
      let nowMs = 0;
      const p = new ReplayTimecodeProcessor(() => nowMs);
      p.onFrame(frame({ ReplaySessionNum: sessionNum }));
      p.cut();
      nowMs = 1000;
      p.onFrame(
        frame({
          ReplaySessionNum: sessionNum + 1,
          ReplaySessionTime: 0,
          ReplayFrameNum: 1060,
        })
      );
      expect(p.snapshot().program).toMatchObject({
        sessionNum: sessionNum + 1,
        sessionTime: 0,
        cutawaySessionTime: 100,
      });
      nowMs = 3000;
      expect(p.programTarget()).toEqual({
        sessionNum: sessionNum + 1,
        sessionTime: 2,
      });
      expect(p.getCue()).toMatchObject({ sessionNum, sessionTime: 100 });
    }
  );

  it('follows the live session rollover while the playhead stays behind', () => {
    const p = new ReplayTimecodeProcessor(() => 0);
    p.onFrame(frame({ SessionNum: 0, SessionTime: 100 }));
    p.cut();
    p.onFrame(
      frame({
        SessionNum: 1,
        SessionTime: 3,
        ReplaySessionTime: 50,
        ReplayFrameNum: 100,
      })
    );
    expect(p.programTarget()).toEqual({ sessionNum: 1, sessionTime: 3 });
    expect(p.getCue()?.sessionNum).toBe(0);
  });

  it('atLiveEdge in the final second', () => {
    const p = new ReplayTimecodeProcessor();
    p.onFrame(frame({ ReplayFrameNum: 9941, ReplayFrameNumEnd: 60 }));
    expect(p.snapshot().atLiveEdge).toBe(true);
  });

  it('not atLiveEdge when further back', () => {
    const p = new ReplayTimecodeProcessor();
    p.onFrame(frame({ ReplayFrameNum: 9000, ReplayFrameNumEnd: 61 }));
    expect(p.snapshot().atLiveEdge).toBe(false);
  });

  it('keeps a delayed program in its own session when live rolls over', () => {
    const p = new ReplayTimecodeProcessor(() => 0);
    p.onFrame(frame({ SessionNum: 0, SessionTime: 1000 }));
    p.cut();
    p.onFrame(frame({ SessionNum: 1, SessionTime: 1 }));
    expect(p.programTarget()?.sessionNum).toBe(0);
  });

  it('does not follow the simulator clock during a saved replay seek', () => {
    const p = new ReplayTimecodeProcessor(() => 0);
    p.onFrame(frame({ SessionNum: 0, SessionTime: 100 }));
    p.onFrame(
      frame({
        SessionNum: 1,
        SessionTime: 80,
        ReplaySessionNum: 1,
        ReplaySessionTime: 80,
        ReplayFrameNum: 5000,
      })
    );
    expect(p.programTarget()?.sessionNum).toBe(0);
  });

  it('restarts FPS measurement across a continuous session boundary', () => {
    let now = 0;
    const p = new ReplayTimecodeProcessor(() => now);
    p.onFrame(frame());
    now = 1000;
    p.onFrame(
      frame({ ReplaySessionNum: 1, ReplaySessionTime: 0, ReplayFrameNum: 1060 })
    );
    now = 103000;
    p.onFrame(
      frame({
        ReplaySessionNum: 1,
        ReplaySessionTime: 102,
        ReplayFrameNum: 7180,
      })
    );
    expect(p.measuredFps()).toBe(60);
  });

  it('allows adopting the playhead if a return expires without telemetry', () => {
    let now = 0;
    const p = new ReplayTimecodeProcessor(() => now);
    p.onFrame(frame());
    p.cut();
    p.requestReturn({
      sessionNum: 0,
      sessionTime: 100,
      playSpeed: 1,
      slowMotion: false,
      restoreCamera: false,
    });
    now = 11000;
    expect(p.stayHere()).toBe(true);
  });

  it('LIVE_EDGE_FRAMES boundary check', () => {
    expect(LIVE_EDGE_FRAMES).toBe(60);
  });

  it('fps converges after 2s window', () => {
    const p = new ReplayTimecodeProcessor();
    for (let i = 0; i < 10; i++) {
      p.onFrame(frame({ ReplayFrameNum: i * 30, ReplaySessionTime: i * 0.5 }));
    }
    expect(p.measuredFps()).toBeCloseTo(60, 0);
  });

  it('reset clears the cue and deactivates the processor', () => {
    const p = new ReplayTimecodeProcessor();
    p.onFrame(frame());
    p.cut();
    p.reset();
    expect(p.getCue()).toBeNull();
    expect(p.snapshot().active).toBe(false);
  });

  it('stayHere clears cue and restores onProgram', () => {
    const p = new ReplayTimecodeProcessor();
    p.onFrame(frame());
    p.cut();
    p.stayHere();
    expect(p.getCue()).toBeNull();
    expect(p.snapshot().program.state).toBe('onProgram');
    expect(p.snapshot().program.sessionTime).toBe(p.snapshot().sessionTime);
  });

  it('snapshot inactive when not playing', () => {
    const p = new ReplayTimecodeProcessor();
    p.onFrame(frame({ IsReplayPlaying: false }));
    expect(p.snapshot().active).toBe(false);
  });

  it('offsetSeconds is negative when scrubbed behind advancing program', () => {
    let nowMs = 0;
    const p = new ReplayTimecodeProcessor(() => nowMs);
    p.onFrame(frame({ ReplaySessionTime: 100.0 }));
    p.cut();
    nowMs = 20_000;
    p.onFrame(frame({ ReplaySessionTime: 50.0 }));
    const snap = p.snapshot();
    // viewer is at 50s, program advanced to 120s → offset = 50 - 120 = -70
    expect(snap.program.offsetSeconds).toBeLessThan(0);
  });
});
