import {
  execFile,
  spawn,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { statSync } from 'node:fs';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { INativeSDK } from './index';

const execFileAsync = promisify(execFile);
const describeOnWindows =
  process.platform === 'win32' ? describe : describe.skip;

class ProcessOutput {
  private output = '';
  private waiters = new Set<{
    pattern: RegExp;
    resolve: (line: string) => void;
  }>();

  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    const append = (chunk: Buffer): void => {
      this.output += chunk.toString();
      for (const waiter of this.waiters) {
        const match = this.output.match(waiter.pattern);
        if (match) {
          this.waiters.delete(waiter);
          waiter.resolve(match[0]);
        }
      }
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
  }

  waitFor(pattern: RegExp, timeoutMs = 5000): Promise<string> {
    const existing = this.output.match(pattern);
    if (existing) return Promise.resolve(existing[0]);

    return new Promise((resolve, reject) => {
      const waiter = { pattern, resolve };
      this.waiters.add(waiter);
      const timeout = setTimeout(() => {
        this.waiters.delete(waiter);
        reject(
          new Error(
            `Timed out waiting for ${pattern}. Process output:\n${this.output}`
          )
        );
      }, timeoutMs);
      const originalResolve = waiter.resolve;
      waiter.resolve = (line): void => {
        clearTimeout(timeout);
        originalResolve(line);
      };
    });
  }

  all(): string {
    return this.output;
  }
}

const floatValue = (value: unknown): number =>
  new Float32Array(value as ArrayBuffer)[0];

const doubleValue = (value: unknown): number =>
  new Float64Array(value as ArrayBuffer)[0];

const intValue = (value: unknown): number =>
  new Int32Array(value as ArrayBuffer)[0];

const sendCommand = (
  child: ChildProcessWithoutNullStreams,
  command: string
): Promise<void> =>
  new Promise((resolve, reject) => {
    child.stdin.write(`${command}\n`, (error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });

describeOnWindows('iRacing native record/replay boundary', () => {
  let publisher: ChildProcessWithoutNullStreams | undefined;
  let temporaryDirectory: string | undefined;

  afterEach(async () => {
    if (publisher && publisher.exitCode === null) {
      const closed = once(publisher, 'close');
      publisher.kill();
      await closed;
    }
    publisher = undefined;
    if (temporaryDirectory) {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
    temporaryDirectory = undefined;
  });

  async function openWaiter(input?: string) {
    const release = path.resolve('build', 'Release');
    const executable = path.join(release, 'irsdk_replay.exe');
    if (!input) {
      temporaryDirectory = await mkdtemp(
        path.join(tmpdir(), 'irdashies-waiter-')
      );
      input = path.join(temporaryDirectory, 'fixture.irdt');
      await execFileAsync(executable, ['fixture', '--output', input]);
    }
    const tape = input;
    async function startPublisher() {
      const child = spawn(executable, ['play', '--input', tape, '--step'], {
        stdio: 'pipe',
      });
      publisher = child;
      const output = new ProcessOutput(child);
      await output.waitFor(/READY/);
      const next = async (frame: number) => {
        await sendCommand(child, 'next');
        await output.waitFor(new RegExp(`FRAME ${frame} `));
      };
      await next(1);
      return { next, child, output };
    }
    const playback = await startPublisher();
    const addon = createRequire(import.meta.url)(
      path.join(release, 'irsdk_node_replay.node')
    ) as {
      iRacingSdkNode: new () => Required<INativeSDK>;
    };
    const sdk = new addon.iRacingSdkNode();
    sdk.startSDK();
    return { sdk, ...playback, startPublisher };
  }

  it('reports a disconnect when the publisher exits between detection and the first waiter frame', async () => {
    const { sdk, child } = await openWaiter();
    try {
      expect(sdk.waitForData(0)).toBe(true);
      expect(sdk.isRunning()).toBe(true);
      const closed = once(child, 'close');
      await sendCommand(child, 'quit');
      await closed;

      const wake = vi.fn();
      expect(sdk.startFrameWaiter(60, wake)).toBe(true);
      await vi.waitFor(() => expect(wake).toHaveBeenCalledOnce());
      expect(sdk.readFrame()).toBe(-1);
      expect(sdk.readFrame()).toBe(0);
      expect(sdk.isRunning()).toBe(false);
      expect(sdk.takeFrameStats()?.captured).toBe(0);
    } finally {
      sdk.stopSDK();
    }
  });

  it('retains queued frames and their session revisions across a delayed drain and disconnect', async () => {
    const { sdk, next, child, output } = await openWaiter();
    let wakes = 0;
    try {
      expect(sdk.startFrameWaiter(0, () => undefined)).toBe(false);
      expect(sdk.startFrameWaiter(60, () => wakes++)).toBe(true);
      expect(sdk.startFrameWaiter(60, () => wakes++)).toBe(false);
      await vi.waitFor(() => expect(wakes).toBe(1));
      await next(2);
      await vi.waitFor(() => expect(wakes).toBe(2));
      await next(3);
      await vi.waitFor(() => expect(wakes).toBe(3));
      await sendCommand(child, 'next');
      await output.waitFor(/DONE 3/);
      await vi.waitFor(() => expect(sdk.isRunning()).toBe(false));
      for (const tick of [100, 101, 102]) {
        expect(sdk.readFrame()).toBe(1);
        expect(intValue(sdk.getTelemetryData().SessionTick.value)).toBe(tick);
        expect(sdk.getSessionData()).toContain('Replay Test Track');
        expect(sdk.currDataVersion).toBe(tick === 102 ? 2 : 1);
      }
      expect(sdk.readFrame()).toBe(-1);
      expect(sdk.getTelemetryData()).toEqual({});
      expect(sdk.readFrame()).toBe(0);
      expect(sdk.takeFrameStats()).toEqual({
        captured: 3,
        skipped: 0,
        sampledOut: 0,
        overflow: 0,
      });
      expect(sdk.takeFrameStats()?.captured).toBe(0);
    } finally {
      sdk.stopSDK();
      sdk.stopSDK();
    }
  });

  it('keeps a paused publisher connected and clears its stale mapping after it exits', async () => {
    const { sdk, child, startPublisher } = await openWaiter();
    try {
      const wake = vi.fn();
      expect(sdk.startFrameWaiter(60, wake)).toBe(true);
      await vi.waitFor(() => expect(wake).toHaveBeenCalledOnce());
      expect(sdk.readFrame()).toBe(1);

      // Stepped playback leaves the header connected without advancing ticks.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(sdk.isRunning()).toBe(true);
      expect(sdk.readFrame()).toBe(0);

      // Terminate the process without clearing the connected bit. The reader
      // still owns a view, so Windows keeps the mapping and its last frame alive.
      const closed = once(child, 'close');
      expect(child.kill()).toBe(true);
      await closed;
      publisher = undefined;
      await vi.waitFor(() => expect(wake).toHaveBeenCalledTimes(2), {
        timeout: 3500,
      });
      expect(sdk.isRunning()).toBe(false);
      expect(sdk.readFrame()).toBe(-1);
      expect(sdk.readFrame()).toBe(0);

      await startPublisher();
      await vi.waitFor(() => expect(wake).toHaveBeenCalledTimes(3));
      expect(sdk.isRunning()).toBe(true);
      expect(sdk.readFrame()).toBe(1);
    } finally {
      sdk.stopSDK();
    }
  }, 10000);

  const curated = path.resolve('test-data/telemetry/ai-race-10min.irdt');
  it.skipIf((statSync(curated, { throwIfNoEntry: false })?.size ?? 0) < 1024)(
    'carries 25 Hz deadlines, changes demand and bounds a stalled reader',
    { timeout: 15000 },
    async () => {
      const { sdk, next } = await openWaiter(curated);
      let wakes = 0;
      try {
        expect(sdk.startFrameWaiter(25, () => wakes++)).toBe(true);
        await vi.waitFor(() => expect(wakes).toBe(1));
        expect(sdk.readFrame()).toBe(1);
        sdk.setFrameRate(60);
        for (let frame = 2; frame <= 19; frame++) {
          await next(frame);
          await vi.waitFor(() => expect(wakes).toBe(frame), { interval: 5 });
        }
        expect(sdk.takeFrameStats()).toEqual({
          captured: 19,
          skipped: 0,
          sampledOut: 0,
          overflow: 2,
        });
        for (let i = 0; i < 16; i++) expect(sdk.readFrame()).toBe(1);
        expect(sdk.readFrame()).toBe(0);
        sdk.setFrameRate(25);
        let captured = 0;
        const delivered: number[] = [];
        for (let frame = 20; frame <= 32; frame++) {
          await next(frame);
          await vi.waitFor(
            () => {
              captured += sdk.takeFrameStats()?.captured ?? 0;
              expect(captured).toBe(frame - 19);
            },
            { interval: 5 }
          );
          if (sdk.readFrame() === 1) delivered.push(frame - 20);
        }
        expect(delivered).toEqual([0, 3, 5, 8, 10, 12]);
        await vi.waitFor(() => expect(wakes).toBe(25));
        sdk.stopSDK();
        expect(sdk.startFrameWaiter(60, () => wakes++)).toBe(true);
        await vi.waitFor(() => expect(wakes).toBe(26));
        expect(sdk.readFrame()).toBe(1);
      } finally {
        sdk.stopSDK();
      }
    }
  );

  it(
    'replays raw frames through the isolated N-API test addon',
    { timeout: 20_000 },
    async () => {
      const executable = path.resolve(
        process.cwd(),
        'build',
        'Release',
        'irsdk_replay.exe'
      );
      temporaryDirectory = await mkdtemp(
        path.join(tmpdir(), 'irdashies-irsdk-replay-')
      );
      const tapePath = path.join(temporaryDirectory, 'synthetic.irdt');

      await execFileAsync(executable, ['fixture', '--output', tapePath]);

      publisher = spawn(executable, ['play', '--input', tapePath, '--step'], {
        stdio: 'pipe',
      });
      const output = new ProcessOutput(publisher);
      await output.waitFor(/READY/);

      const require = createRequire(import.meta.url);
      const replayAddon = require(
        path.resolve(
          process.cwd(),
          'build',
          'Release',
          'irsdk_node_replay.node'
        )
      ) as {
        iRacingSdkNode: new () => INativeSDK;
      };
      const sdk = new replayAddon.iRacingSdkNode();
      try {
        expect(sdk.startSDK()).toBe(true);

        // The current buffer is delivered immediately so connecting while a
        // replay is paused does not require playback to advance first.
        await sendCommand(publisher, 'next');
        await output.waitFor(/FRAME 1 100/, 15_000);
        expect(sdk.waitForData(100)).toBe(true);

        const initialTelemetry = sdk.getTelemetryData();
        expect(doubleValue(initialTelemetry.SessionTime.value)).toBeCloseTo(
          10,
          8
        );
        expect(intValue(initialTelemetry.SessionTick.value)).toBe(100);
        expect(floatValue(initialTelemetry.Speed.value)).toBeCloseTo(50);

        // The replay test addon uses a two-second connection timeout. Polling
        // the same paused tick beyond that timeout must keep it connected.
        const pauseUntil = performance.now() + 2_200;
        while (performance.now() < pauseUntil) {
          expect(sdk.waitForData(100)).toBe(false);
          expect(sdk.isRunning()).toBe(true);
        }

        await sendCommand(publisher, 'next');
        await output.waitFor(/FRAME 2 101/, 15_000);
        expect(sdk.waitForData(100)).toBe(true);

        const telemetry = sdk.getTelemetryData();
        expect(doubleValue(telemetry.SessionTime.value)).toBeCloseTo(
          10 + 1 / 60,
          8
        );
        expect(intValue(telemetry.SessionTick.value)).toBe(101);
        expect(floatValue(telemetry.Speed.value)).toBeCloseTo(51);
        expect(
          Array.from(
            new Float32Array(
              telemetry.CarIdxLapDistPct.value as unknown as ArrayBuffer
            )
          )
        ).toEqual([
          expect.closeTo(0.11, 5),
          expect.closeTo(0.21, 5),
          expect.closeTo(0.31, 5),
        ]);

        const firstSession = sdk.getSessionData();
        expect(firstSession).toContain('TrackName: Replay Test Track');
        expect(sdk.currDataVersion).toBe(1);

        await sendCommand(publisher, 'next');
        await output.waitFor(/FRAME 3 102/, 15_000);
        expect(sdk.waitForData(100)).toBe(true);
        expect(floatValue(sdk.getTelemetryData().Speed.value)).toBeCloseTo(52);
        expect(sdk.getSessionData()).toContain('SessionNum: 0');
        expect(sdk.currDataVersion).toBe(2);

        await sendCommand(publisher, 'next');
        await output.waitFor(/DONE 3/);
        expect(sdk.waitForData(100)).toBe(false);
        expect(sdk.isRunning()).toBe(false);
      } catch (error) {
        throw new Error(
          `${String(error)}\nPublisher output:\n${output.all()}`,
          { cause: error }
        );
      } finally {
        sdk.stopSDK();
      }
    }
  );
});
