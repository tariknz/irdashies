import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LmuContactReports, type LmuContactCells } from '../contactReports';
import { lmuSessionClock } from '../sessionClock';
import type { LmuRawTelemetry } from '.';

/**
 * Covers the LMU tape end to end: the recorder's synthetic fixture, the
 * inspector, and playback through the replay addon.
 *
 * The replay addon is the production lmu_node.cc compiled against a
 * tape-backed source, so these also exercise the real snapshot-to-JS
 * conversion -- which is the whole reason the tape stores raw struct bytes
 * rather than already-mapped objects.
 *
 * Windows only: both artefacts are built from a gyp target that is gated on
 * OS=='win', and the struct they read is the sim's shared-memory layout.
 */

const release = path.resolve(process.cwd(), 'build', 'Release');
const exePath = path.join(release, 'lmu_replay.exe');
const addonPath = path.join(release, 'lmu_tape_node.node');
const built = fs.existsSync(exePath) && fs.existsSync(addonPath);

const describeIfBuilt = built ? describe : describe.skip;
const execFileAsync = promisify(execFile);

let workDir: string | undefined;
const tapeFor = (name: string) => {
  workDir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'lmu-tape-'));
  return path.join(workDir, `${name}.lmudt`);
};

const writeFixture = (tape: string, frames: number) =>
  execFileSync(
    exePath,
    ['fixture', '--output', tape, '--frames', String(frames)],
    { encoding: 'utf8' }
  );

interface TapeSdk {
  start(): boolean;
  stop(): boolean;
  isRunning(): boolean;
  read(): Record<string, unknown>;
  readSession(): Record<string, unknown>;
}

/**
 * Builds one addon instance. Each owns its own tape reader, so instances are
 * independent.
 *
 * **Only the first call in a process takes effect.** It sets the tape, speed
 * and loop through `process.env`, and the addon reads them through the CRT,
 * which on Windows does not see a write made after the process started. So
 * every later instance replays whatever the first call asked for, and a test
 * that needs a different tape has to run in its own process -- see
 * `replayedSession` in the anonymise block, which does exactly that.
 */
const openTape = (tape: string, speed = '100', loop = '0'): TapeSdk => {
  process.env.IRDASHIES_LMU_REPLAY = tape;
  process.env.IRDASHIES_LMU_REPLAY_SPEED = speed;
  process.env.IRDASHIES_LMU_REPLAY_LOOP = loop;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const module_ = require(addonPath) as {
    LmuSdkNode: new () => TapeSdk;
  };
  return new module_.LmuSdkNode();
};

afterAll(() => {
  delete process.env.IRDASHIES_LMU_REPLAY;
  delete process.env.IRDASHIES_LMU_REPLAY_SPEED;
  delete process.env.IRDASHIES_LMU_REPLAY_LOOP;
  if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
});

describeIfBuilt('lmu_replay tape', () => {
  it('records a tape far smaller than the frames it holds', () => {
    // A snapshot is 324,820 bytes and the sim publishes at 100 Hz, so storing
    // frames verbatim would cost ~31 MB a second. The run-length coding is
    // what makes a raw-struct tape viable at all.
    const tape = tapeFor('sized');
    writeFixture(tape, 600);

    const bytes = fs.statSync(tape).size;
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThan(600 * 324820 * 0.01);
  });

  it('reports what the tape holds', () => {
    const tape = tapeFor('inspected');
    writeFixture(tape, 300);

    const report = execFileSync(exePath, ['inspect', '--input', tape], {
      encoding: 'utf8',
    });

    expect(report).toContain('Snapshot size:   324820 bytes');
    // 300 snapshots, the End record, and the REST responses the fixture
    // interleaves -- the count is not just the frame count, and it moves
    // whenever the fixture gains an endpoint.
    expect(report).toMatch(/Records: *3[0-9][0-9]/);
    // One keyframe at the start, then one per interval.
    expect(report).toMatch(/Keyframes: *[1-9]/);
    expect(report).toMatch(/Deltas: *[1-9]/);
    // REST responses ride in the same tape, and the inspector names the paths
    // so a recording can be checked for what it actually captured.
    expect(report).toMatch(/REST records: *[1-9]/);
    expect(report).toContain('/rest/strategy/pitstop-estimate');
    expect(report).toContain('/rest/garage/UIScreen/RepairAndRefuel');
    expect(report).toContain('/rest/garage/UIScreen/CarSetupOverview');
  });

  it('refuses a file that is not a tape', () => {
    const notATape = tapeFor('bogus');
    fs.writeFileSync(notATape, 'definitely not a tape');

    expect(() =>
      execFileSync(exePath, ['inspect', '--input', notATape], {
        encoding: 'utf8',
        stdio: 'pipe',
      })
    ).toThrow();
  });

  it('plays back through the real snapshot conversion', () => {
    const tape = tapeFor('played');
    writeFixture(tape, 400);
    const sdk = openTape(tape);

    expect(sdk.start()).toBe(true);
    expect(sdk.isRunning()).toBe(true);

    let frames = 0;
    let latest: Record<string, unknown> | undefined;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && frames < 40) {
      const frame = sdk.read();
      if (frame?.running) {
        frames += 1;
        latest = frame;
      }
    }
    sdk.stop();

    expect(frames).toBeGreaterThan(0);
    // The player half of the frame is only populated when the addon finds a
    // player car, so these prove the conversion ran, not just that bytes moved.
    expect(latest?.playerHasVehicle).toBe(true);
    expect(latest?.trackName).toBe('Synthetic Circuit');
    expect(latest?.gear).toBe(4);
    expect(latest?.fuelCapacity).toBe(110);
    expect(latest?.numVehicles).toBe(2);
  });

  it('reports the end of the session on the frame that ends it only', () => {
    const tape = tapeFor('ended');
    writeFixture(tape, 400);
    const sdk = openTape(tape);
    sdk.start();

    const seen = new Map<number, unknown>();
    const lastFrame = 399;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !seen.has(lastFrame)) {
      const frame = sdk.read();
      if (frame?.running)
        seen.set(
          Math.round((frame.elapsedTime as number) * 100),
          frame.sessionEnded
        );
    }
    sdk.stop();

    // EndSession is event 7, so a counter would report it on frame 7.
    for (const ordinary of [6, 7, 8, lastFrame - 1])
      expect(seen.get(ordinary)).toBe(false);
    expect(
      [...seen].filter(([, ended]) => ended).map(([frame]) => frame)
    ).toEqual([lastFrame]);
  });

  it("passes on LMU's contact reports for both cars", () => {
    const tape = tapeFor('contacts');
    writeFixture(tape, 400);
    const sdk = openTape(tape);
    sdk.start();

    const reports = new LmuContactReports();
    let sawEmpty = false;
    let latest: LmuContactCells | undefined;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !(sawEmpty && latest)) {
      const frame = sdk.read() as unknown as LmuRawTelemetry;
      if (!frame?.running) continue;
      if (frame.resultsStream === undefined) sawEmpty = true;
      const contacts = reports.update({
        sessionId: 1,
        currentET: frame.currentET,
        sessionTime: lmuSessionClock(frame),
        resultsStream: frame.resultsStream,
      });
      if (contacts.time.value[0] >= 0) latest = contacts;
    }
    sdk.stop();

    expect(sawEmpty).toBe(true);
    expect(latest?.strength.value.slice(0, 3)).toEqual([1750.25, 1750.25, -1]);
  });

  it('advances the recorded clock as it plays', () => {
    const tape = tapeFor('clock');
    writeFixture(tape, 400);
    const sdk = openTape(tape);
    sdk.start();

    const times: number[] = [];
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && times.length < 20) {
      const frame = sdk.read();
      if (frame?.running) times.push(frame.elapsedTime as number);
    }
    sdk.stop();

    expect(times.length).toBeGreaterThan(1);
    expect(times[times.length - 1]).toBeGreaterThan(times[0]);
  });

  it('hands back the same damage arrays while nothing is damaged further', () => {
    const tape = tapeFor('damage');
    writeFixture(tape, 400);
    const sdk = openTape(tape);
    sdk.start();

    const frames: Record<string, unknown>[] = [];
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && frames.length < 2) {
      const frame = sdk.read();
      if (frame?.running && frame.playerHasVehicle) frames.push(frame);
    }
    sdk.stop();

    expect(frames).toHaveLength(2);
    const [first, second] = frames;
    expect(first.dentSeverity).toBeInstanceOf(Uint8Array);
    expect(second.dentSeverity).toBe(first.dentSeverity);
    expect(second.wheelDetached).toBe(first.wheelDetached);
    expect(second.lastImpactPos).toBe(first.lastImpactPos);
  });

  it('refills the same per-car arrays on every read', () => {
    const tape = tapeFor('vehicle-arrays');
    writeFixture(tape, 400);
    const sdk = openTape(tape);
    sdk.start();

    const frames: Record<string, unknown>[] = [];
    const elapsed: number[] = [];
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && frames.length < 2) {
      const frame = sdk.read();
      if (!frame?.running || !frame.playerHasVehicle) continue;
      if (elapsed.length > 0 && frame.elapsedTime === elapsed[0]) continue;
      frames.push(frame);
      elapsed.push(frame.elapsedTime as number);
    }
    sdk.stop();

    expect(frames).toHaveLength(2);
    const [first, second] = frames;
    const player = second.playerVehicleIdx as number;
    expect(second.vehIds).toBe(first.vehIds);
    expect(second.vehElapsedTime).toBe(first.vehElapsedTime);
    expect(second.vehWheelCompounds).toBe(first.vehWheelCompounds);
    expect(Array.from(second.vehIds as Int32Array)).toEqual([0, 1]);
    expect((second.vehElapsedTime as Float64Array)[player]).toBe(elapsed[1]);
    expect((second.vehLapDistPct as Float64Array).length).toBe(2);
  });

  it('serves a session snapshot with its drivers and classes', () => {
    const tape = tapeFor('session');
    writeFixture(tape, 200);
    const sdk = openTape(tape);
    sdk.start();
    // Let at least one frame land so the reader holds a snapshot.
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !sdk.read()?.running) {
      /* wait for the first frame */
    }

    const session = sdk.readSession();
    sdk.stop();

    expect(session.trackName).toBe('Synthetic Circuit');
    expect((session.drivers as unknown[])?.length).toBe(2);
  });
  /**
   * Auto-detection builds a probe to answer "is LMU running?" while the bridge
   * builds its own reader once a sim is chosen, so two instances are routinely
   * alive at once. While the source state was file-scope, releasing either one
   * detached the other: the live addon lost its shared-memory view when V8
   * collected the discarded probe, and the bridge reported LMU gone one
   * disconnect grace period later.
   */
  it('keeps an instance attached when another one is released', () => {
    const tape = tapeFor('isolation');
    writeFixture(tape, 300);
    // No tape, speed or loop asked for: openTape cannot honour any of them
    // after the first call in the process -- see the note on it -- so these
    // instances replay whatever that call selected. This test does not depend
    // on which tape that is. It asked for loop '1' before, to stop an
    // exhausted reader faking the detachment it checks, and that request was
    // silently inert; sizing a tape here instead was inert for the same
    // reason, and merely slower.
    const probe = openTape(tape);
    const bridge = openTape(tape);
    expect(probe.start()).toBe(true);
    expect(bridge.start()).toBe(true);

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !bridge.read()?.running) {
      /* wait for the first frame */
    }
    expect(bridge.read().running).toBe(true);

    probe.stop();
    expect(bridge.read().running).toBe(true);

    bridge.stop();
  });
});

describeIfBuilt('lmu_replay live REST capture', () => {
  /**
   * Records against a stub standing in for LMU's REST API.
   *
   * On an ephemeral port via --rest-port, so this never contends for 6397 and
   * never depends on the sim being installed. Shared memory is absent, so the
   * tape is REST records only -- which is exactly the half under test.
   */
  const withStubApi = async (
    handler: http.RequestListener,
    args: string[]
  ): Promise<string> => {
    // execFile, not execFileSync: the stub runs in this process, and a
    // synchronous child would block the event loop so the server could never
    // accept the recorder's connections. Every request would time out and the
    // tape would come back empty for the wrong reason.
    const server = http.createServer(handler);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    const tape = tapeFor(`live-${port}`);
    try {
      await execFileAsync(
        exePath,
        [
          'record',
          '--output',
          tape,
          '--duration',
          '1',
          '--rest-host',
          '127.0.0.1',
          '--rest-port',
          String(port),
          '--rest-interval',
          '50',
          ...args,
        ],
        { encoding: 'utf8', timeout: 30_000 }
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    return tape;
  };

  const json =
    (body: unknown): http.RequestListener =>
    (_, res) => {
      const text = JSON.stringify(body);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(text),
      });
      res.end(text);
    };

  it('records REST responses alongside shared memory', async () => {
    const tape = await withStubApi(json({ total: 30, damage: 12 }), []);

    const report = execFileSync(exePath, ['inspect', '--input', tape], {
      encoding: 'utf8',
    });

    expect(report).toMatch(/REST records: *[1-9]/);
    expect(report).toContain('/rest/strategy/pitstop-estimate');
  });

  it('stores a changed body but not an unchanged one', async () => {
    // At a 50 ms poll over four paths most responses repeat, and storing them
    // all would bloat a tape for nothing.
    let tick = 0;
    const changing = await withStubApi((req, res) => {
      tick += 1;
      const text = JSON.stringify(
        req.url === '/rest/strategy/pitstop-estimate'
          ? { total: 30 + tick }
          : { total: 30 }
      );
      res.writeHead(200, { 'Content-Length': Buffer.byteLength(text) });
      res.end(text);
    }, []);

    const report = execFileSync(exePath, ['inspect', '--input', changing], {
      encoding: 'utf8',
    });
    const count = Number(/REST records: *(\d+)/.exec(report)?.[1] ?? 0);

    // The changing path contributes many; the three static ones contribute
    // one apiece rather than one per poll.
    expect(count).toBeGreaterThan(3);
    expect(count).toBeLessThan(60);
  });

  it('records nothing from REST with --no-rest', async () => {
    const tape = await withStubApi(json({ total: 30 }), ['--no-rest']);

    const report = execFileSync(exePath, ['inspect', '--input', tape], {
      encoding: 'utf8',
    });

    expect(report).toMatch(/REST records: *0 /);
  });

  it('finishes the tape even though nothing answers the port', async () => {
    // The capture thread used to outlive the loop on a --duration exit, so
    // join blocked and the tape was never finished -- a zero-byte file.
    const tape = tapeFor('no-api');
    execFileSync(
      exePath,
      [
        'record',
        '--output',
        tape,
        '--duration',
        '1',
        '--rest-port',
        // Nothing listening here.
        '6399',
      ],
      { encoding: 'utf8', timeout: 30_000 }
    );

    expect(fs.statSync(tape).size).toBeGreaterThan(0);
    const report = execFileSync(exePath, ['inspect', '--input', tape], {
      encoding: 'utf8',
    });
    expect(report).toMatch(/REST records: *0 /);
  });
});

/**
 * Covers `anonymise`, which rewrites a tape with every driver name replaced.
 *
 * The fixture carries "Synthetic Player" and "Sébastien Rival", plus the
 * player name, the .PLR filename and the server name -- so a tape built from
 * it holds one of everything the tool is meant to scrub.
 */
describeIfBuilt('lmu_replay anonymise', () => {
  const namesFileFor = (name: string, contents: string) => {
    const file = path.join(path.dirname(tapeFor(name)), `${name}.txt`);
    fs.writeFileSync(file, contents);
    return file;
  };

  const anonymise = (
    source: string,
    names: string,
    output: string,
    extra: string[] = []
  ): { status: number; output: string } => {
    try {
      return {
        status: 0,
        output: execFileSync(
          exePath,
          [
            'anonymise',
            '--input',
            source,
            '--output',
            output,
            '--names',
            names,
            ...extra,
          ],
          { encoding: 'utf8' }
        ),
      };
    } catch (error) {
      const failure = error as { status?: number; stderr?: string };
      return { status: failure.status ?? 1, output: failure.stderr ?? '' };
    }
  };

  /** A tape with names in it, plus a names file, ready to anonymise. */
  const scenario = (
    name: string,
    pool = 'Lewis Hamilton\nFernando Alonso\n'
  ) => {
    const source = tapeFor(`${name}-source`);
    writeFixture(source, 120);
    return {
      source,
      names: namesFileFor(name, pool),
      output: tapeFor(`${name}-anon`),
    };
  };

  /**
   * Replays in a child process, with the tape path in the environment the
   * process starts with.
   *
   * openTape cannot be used here. It assigns process.env and the addon reads
   * the variable through the CRT, which on Windows does not see a write made
   * after the process started -- so an instance built later in the run replays
   * whichever tape the process saw first. Every other test in this file opens
   * one tape and asserts things true of any fixture, so none of them notices;
   * this one is the only place two tapes differ, so it is the only place that
   * does.
   */
  const replayedSession = (tape: string) => {
    const script = [
      'const { LmuSdkNode } = require(process.argv[1]);',
      'const sdk = new LmuSdkNode();',
      'sdk.start();',
      'const deadline = Date.now() + 5000;',
      'while (Date.now() < deadline && !sdk.read()?.running) {}',
      'const session = sdk.readSession();',
      'sdk.stop();',
      'process.stdout.write(JSON.stringify(session));',
    ].join(' ');
    const out = execFileSync(process.execPath, ['-e', script, addonPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        IRDASHIES_LMU_REPLAY: tape,
        IRDASHIES_LMU_REPLAY_SPEED: '100',
        IRDASHIES_LMU_REPLAY_LOOP: '0',
      },
    });
    return JSON.parse(out) as {
      running?: boolean;
      playerName?: string;
      serverName?: string;
      drivers?: { name: string; isPlayer: boolean; steamId: string }[];
    };
  };

  /** One REST body as the addon serves it, in its own process for the same reason. */
  const replayedRest = (tape: string, restPath: string) => {
    const script = [
      'const { LmuSdkNode } = require(process.argv[1]);',
      'const sdk = new LmuSdkNode();',
      'sdk.start();',
      'const deadline = Date.now() + 5000;',
      'while (Date.now() < deadline && !sdk.read()?.running) {}',
      'const body = sdk.readRest(process.argv[2]);',
      'sdk.stop();',
      'process.stdout.write(body || "");',
    ].join(' ');
    return execFileSync(process.execPath, ['-e', script, addonPath, restPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        IRDASHIES_LMU_REPLAY: tape,
        IRDASHIES_LMU_REPLAY_SPEED: '100',
        IRDASHIES_LMU_REPLAY_LOOP: '0',
      },
    });
  };

  /** A driver-rating cache file shaped like the app's own. */
  const ratingsFileFor = (name: string, entries: string) => {
    const file = path.join(path.dirname(tapeFor(name)), `${name}-ratings.json`);
    fs.writeFileSync(file, `{"version":2,"entries":{${entries}}}`);
    return file;
  };

  /**
   * The fixture's two Steam ids. Real-shaped, and the whole point of the
   * tests below is that neither survives into an anonymised tape.
   */
  const PLAYER_ID = '76561198000000111';
  const RIVAL_ID = '76561198000000222';

  /**
   * The fixture's player name, which is what the rating cache is keyed by.
   *
   * Ratings join on driver name rather than Steam id: the sim reports 0 for
   * every id it publishes, in shared memory and over its own REST API alike.
   */
  const PLAYER_NAME = 'Synthetic Player';

  it('keeps the contact reports, without the names in them', () => {
    // The incident list is built from these, so a shared tape has to keep them.
    const { source, names, output } = scenario('contacts');
    expect(anonymise(source, names, output).status).toBe(0);

    const script = [
      'const { LmuSdkNode } = require(process.argv[1]);',
      'const sdk = new LmuSdkNode();',
      'sdk.start();',
      'const deadline = Date.now() + 5000;',
      'let text;',
      'while (Date.now() < deadline && !text) text = sdk.read()?.resultsStream;',
      'sdk.stop();',
      'process.stdout.write(text || "");',
    ].join(' ');
    const text = execFileSync(process.execPath, ['-e', script, addonPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        IRDASHIES_LMU_REPLAY: output,
        IRDASHIES_LMU_REPLAY_SPEED: '100',
        IRDASHIES_LMU_REPLAY_LOOP: '0',
      },
    });

    expect(text).toMatch(
      /^<Incident et="[\d.]+">Driver\(0\) reported contact \(1750\.25\) with another vehicle Driver\(1\)<\/Incident>\n$/
    );
    const { strength } = new LmuContactReports().update({
      sessionId: 1,
      currentET: 1,
      sessionTime: 1,
      resultsStream: text,
    });
    expect(strength.value.slice(0, 3)).toEqual([1750.25, 1750.25, -1]);
  });

  it('replaces every Steam id with a synthetic one', () => {
    // A Steam id resolves publicly to an account, so leaving it next to a
    // pseudonym makes the pseudonym decorative. Mapped rather than zeroed
    // because the app keys driver ratings by it, and a zeroed tape would lose
    // its badges along with the identity.
    const { source, names, output } = scenario('steam-ids');

    expect(anonymise(source, names, output).status).toBe(0);

    const session = replayedSession(output);
    const ids = (session.drivers ?? []).map((driver) => driver.steamId);
    expect(ids).not.toContain(PLAYER_ID);
    expect(ids).not.toContain(RIVAL_ID);
    // Distinct, so two drivers do not collapse into one identity, and
    // well-formed, because the app drops an id that cannot be real.
    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach((id) => expect(id).toMatch(/^[1-9][0-9]{16}$/));
  });

  it('bakes cached ratings in under the pseudonymised names', () => {
    // A replay cannot look anything up for itself -- the ticket that would
    // authorise it is deliberately never recorded -- so the ratings have to
    // travel in the tape. They are keyed by name, and the keys go through the
    // same substitution as every other recorded body, which is what keeps
    // them matching the snapshots without a second mapping to maintain.
    const { source, names, output } = scenario('bakes');
    const ratings = ratingsFileFor(
      'bakes',
      `"${PLAYER_NAME}":{"rating":{"driverRank":"Gold"},"at":1}`
    );

    const result = anonymise(source, names, output, ['--ratings', ratings]);

    expect(result.status).toBe(0);
    expect(result.output).toMatch(/ratings baked in/);

    const baked = replayedRest(output, '/irdashies/replay/driver-ratings');
    const parsed = JSON.parse(baked) as Record<string, { driverRank: string }>;
    const session = replayedSession(output);
    const player = (session.drivers ?? []).find((driver) => driver.isPlayer);

    // The join the replay depends on: the key is the name the snapshots now
    // carry, not the real one the cache was written with.
    expect(Object.keys(parsed)).toEqual([player?.name]);
    expect(parsed[player?.name ?? '']?.driverRank).toBe('Gold');
    expect(baked).not.toContain(PLAYER_NAME);
  });

  it('leaves a remembered miss out of the baked ratings', () => {
    // An entry with no "rating" is a driver the service had nothing for.
    // Baking it would turn a known miss into a driver with an empty badge.
    const { source, names, output } = scenario('miss');
    const ratings = ratingsFileFor('miss', `"${PLAYER_NAME}":{"at":1}`);

    const result = anonymise(source, names, output, ['--ratings', ratings]);

    expect(result.status).toBe(0);
    expect(result.output).toMatch(/no badges/);
    expect(replayedRest(output, '/irdashies/replay/driver-ratings')).toBe('');
  });

  it('bakes nothing when told not to', () => {
    const { source, names, output } = scenario('no-ratings');
    const ratings = ratingsFileFor(
      'no-ratings',
      `"${PLAYER_NAME}":{"rating":{"driverRank":"Gold"},"at":1}`
    );

    const result = anonymise(source, names, output, [
      '--ratings',
      ratings,
      '--no-ratings',
    ]);

    expect(result.status).toBe(0);
    expect(result.output).toMatch(/\(no ratings\)/);
    expect(replayedRest(output, '/irdashies/replay/driver-ratings')).toBe('');
  });

  it('replaces every driver name with one from the file', () => {
    const { source, names, output } = scenario('replaces');

    const result = anonymise(source, names, output);

    expect(result.status).toBe(0);
    expect(result.output).toMatch(/Synthetic Player -> Lewis Hamilton/);
    expect(result.output).toMatch(/Sébastien Rival -> Fernando Alonso/);

    const session = replayedSession(output);

    expect(session.running).toBe(true);
    expect(session.drivers?.map((driver) => driver.name)).toEqual([
      'Lewis Hamilton',
      'Fernando Alonso',
    ]);
    // The coherence that matters: the sim carries the same string in
    // mPlayerName and in the player's own scoring entry, so they must still
    // agree after the rewrite.
    expect(session.playerName).toBe('Lewis Hamilton');
    expect(session.drivers?.[0].isPlayer).toBe(true);
    expect(session.serverName).toBe('SERVER');
  });

  it('leaves no original name anywhere in the file', () => {
    // The point of the whole tool. Payloads are run-length encoded, so a name
    // survives as a literal run -- a byte search is the honest check.
    const { source, names, output } = scenario('scrubbed');

    anonymise(source, names, output);

    const before = fs.readFileSync(source);
    const after = fs.readFileSync(output);
    for (const original of [
      'Synthetic Player',
      'Sébastien Rival',
      'Synthetic Player.PLR',
      'Synthetic Server',
    ]) {
      expect(before.includes(original)).toBe(true);
      expect(after.includes(original)).toBe(false);
    }
    // A track is not a person, and a tape that forgot where it was recorded
    // would be useless.
    expect(after.includes('Synthetic Circuit')).toBe(true);
  });

  it('joins a first and last name split by a comma or a tab', () => {
    const { source, names, output } = scenario(
      'joined',
      '# a pool\n\nFernando,Alonso\nKamui\tKobayashi\n'
    );

    const result = anonymise(source, names, output);

    expect(result.output).toMatch(/Synthetic Player -> Fernando Alonso/);
    expect(result.output).toMatch(/Sébastien Rival -> Kamui Kobayashi/);
  });

  it('numbers a repeat rather than giving two drivers one name', () => {
    // Two drivers reading the same name in the standings looks like a fault in
    // the app rather than a names file that ran out.
    const { source, names, output } = scenario('short', 'Solo Driver\n');

    const result = anonymise(source, names, output);

    expect(result.output).toMatch(/Synthetic Player -> Solo Driver/);
    expect(result.output).toMatch(/Sébastien Rival -> Solo Driver 2/);
  });

  it('gives the same answer every time', () => {
    // Assignment is by first appearance rather than by anything random, so an
    // anonymised tape can be reproduced and compared.
    const { source, names, output } = scenario('stable');
    const second = tapeFor('stable-again');

    anonymise(source, names, output);
    anonymise(source, names, second);

    expect(fs.readFileSync(output).equals(fs.readFileSync(second))).toBe(true);
  });

  it('replaces names inside the REST bodies too', () => {
    // The garage screens carry names as ordinary content: the fixture's
    // CarSetupOverview holds a setup named after the player and a
    // driver-swap list, which is the shape a real capture turned out to have.
    const { source, names, output } = scenario('rest-names');

    const result = anonymise(source, names, output);

    expect(result.status).toBe(0);
    // Reported, so a run says how many bodies it touched rather than leaving
    // it to be inferred.
    expect(result.output).toMatch(/REST records: *\d+ \([1-9]\d* rewritten\)/);
    expect(result.output).not.toMatch(/WARNING/);

    const after = fs.readFileSync(output);
    expect(after.includes('Synthetic Player trim')).toBe(false);
    expect(after.includes('Lewis Hamilton trim')).toBe(true);
  });

  it('finds a name however the JSON spelled it', () => {
    // The fixture writes one name literally and the accented one as é,
    // which are the two forms a JSON writer produces. Matching only the bytes
    // from the scoring block would leave the escaped one in the tape.
    const { source, names, output } = scenario('rest-escaped');

    anonymise(source, names, output);

    const before = fs.readFileSync(source);
    const after = fs.readFileSync(output);
    const escaped = 'S\\u00e9bastien Rival';
    const literal = 'Sébastien Rival';

    expect(before.includes(escaped)).toBe(true);
    expect(before.includes(literal)).toBe(true);
    expect(after.includes(escaped)).toBe(false);
    expect(after.includes(literal)).toBe(false);
    expect(after.includes('Fernando Alonso')).toBe(true);
  });

  /** The pit menu's DRIVER: entry, as the addon serves it back. */
  const pitMenuDriver = (tape: string) => {
    const body = replayedRest(tape, '/rest/garage/UIScreen/RepairAndRefuel');
    const parsed = JSON.parse(body) as {
      pitMenu?: {
        pitMenu?: { name?: string; settings?: { text?: string }[] }[];
      };
    };
    const entry = parsed.pitMenu?.pitMenu?.find(
      (item) => item.name === 'DRIVER:'
    );
    return entry?.settings?.[0]?.text;
  };

  it('replaces the name abbreviated the way LMU abbreviates it', () => {
    // The pit menu spells the driver as an initial and a surname while the
    // scoring block holds the full name, so this is a different string rather
    // than a different encoding -- no amount of escape handling reaches it. A
    // real capture carried it 999 times after a full-name-only pass.
    const { source, names, output } = scenario('abbreviated');

    anonymise(source, names, output);

    expect(pitMenuDriver(source)).toBe('S Rival');
    // Abbreviated in turn, so the menu still reads like a pit menu rather
    // than suddenly carrying a full name.
    expect(pitMenuDriver(output)).toBe('F Alonso');
    expect(fs.readFileSync(output).includes('S Rival')).toBe(false);
  });

  it('abbreviates around the number on a repeated pool name', () => {
    // "Keep Unused 2" has to abbreviate to "K Unused 2": the trailing number
    // disambiguates a pool that ran out, so taking it as the surname gave the
    // menu a driver called "K 2".
    const { source, names, output } = scenario(
      'abbrev-numbered',
      'Keep Unused\n'
    );

    anonymise(source, names, output);

    expect(pitMenuDriver(output)).toBe('K Unused 2');
  });

  it('scrubs a literal given on the command line', () => {
    // For a spelling this does not predict, and for a tape whose snapshots are
    // already anonymised: there the original name is gone, so nothing can be
    // derived from it and the literal is the only way in.
    const { source, names, output } = scenario('also-scrub');
    const second = tapeFor('also-scrub-again');

    anonymise(source, names, output);
    const result = anonymise(
      output,
      namesFileFor('also-scrub-pool', 'Keep Unused\n'),
      second,
      ['--also-scrub', 'F Alonso=X Driver']
    );

    expect(result.status).toBe(0);
    expect(pitMenuDriver(second)).toBe('X Driver');
    expect(fs.readFileSync(second).includes('F Alonso')).toBe(false);
  });

  it('lets the command line beat a spelling it worked out itself', () => {
    // Both would replace "F Alonso". The explicit one has to win, or the
    // replacement asked for is silently dropped.
    const { source, names, output } = scenario('also-scrub-wins');
    const second = tapeFor('also-scrub-wins-again');

    anonymise(source, names, output);
    anonymise(output, names, second, ['--also-scrub', 'F Alonso=X Driver']);

    expect(pitMenuDriver(second)).toBe('X Driver');
  });

  it('leaves the rewritten bodies parseable', () => {
    // A body is rewritten as text, so the one thing that could go wrong is
    // producing something the poller can no longer parse.
    const { source, names, output } = scenario('rest-valid');

    anonymise(source, names, output);
    const body = replayedRest(output, '/rest/garage/UIScreen/CarSetupOverview');

    expect(() => JSON.parse(body) as unknown).not.toThrow();
    const parsed = JSON.parse(body) as {
      SETUP_OVERVIEW?: { setupName?: string; VM_FUEL_LEVEL?: unknown };
      driverSwap?: string[];
    };
    expect(parsed.SETUP_OVERVIEW?.setupName).toBe('Lewis Hamilton trim');
    expect(parsed.driverSwap).toEqual(['Lewis Hamilton', 'Fernando Alonso']);
    // The values the app actually reads are untouched.
    expect(parsed.SETUP_OVERVIEW?.VM_FUEL_LEVEL).toEqual({
      stringValue: '0.83',
      maxValue: 110,
    });
  });

  it('carries the REST records through', () => {
    const { source, names, output } = scenario('rest');

    anonymise(source, names, output);

    const report = execFileSync(exePath, ['inspect', '--input', output], {
      encoding: 'utf8',
    });
    expect(report).not.toMatch(/REST records: *0 /);
  });

  it('refuses to write over the tape it is reading', () => {
    // The writer truncates on open, so this would destroy the only copy.
    const { source, names } = scenario('inplace');

    const result = anonymise(source, names, source);

    expect(result.status).not.toBe(0);
    expect(result.output).toMatch(/--output must differ from --input/);
    expect(fs.readFileSync(source).includes('Synthetic Player')).toBe(true);
  });

  it('refuses a names file with nothing usable in it', () => {
    const { source, names, output } = scenario(
      'empty',
      '# every line a comment\n\n'
    );

    const result = anonymise(source, names, output);

    expect(result.status).not.toBe(0);
    expect(result.output).toMatch(/No usable names/);
    expect(fs.existsSync(output)).toBe(false);
  });

  it('refuses a names file that is not there', () => {
    const { source, output } = scenario('missing');

    const result = anonymise(source, 'no-such-file.txt', output);

    expect(result.status).not.toBe(0);
    expect(result.output).toMatch(/Failed to open names file/);
  });
});

describeIfBuilt('REST records across sessions of a tape', () => {
  const SESSIONS = '/rest/sessions';
  const HEADER_SIZE = 80;
  const RECORD_HEADER_SIZE = 32;
  const KEYFRAME = 1;
  const END = 4;
  const REST = 5;

  const varint = (value: number): Buffer => {
    const bytes: number[] = [];
    let rest = value;
    while (rest >= 0x80) {
      bytes.push((rest & 0x7f) | 0x80);
      rest >>>= 7;
    }
    bytes.push(rest);
    return Buffer.from(bytes);
  };

  const fnv1a = (bytes: Buffer): number => {
    let hash = 2166136261;
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
    return hash >>> 0;
  };

  const tapeRecord = (
    kind: number,
    elapsedMicros: number,
    payload: Buffer,
    flags = 0
  ): Buffer => {
    const header = Buffer.alloc(RECORD_HEADER_SIZE);
    header.writeUInt32LE(kind, 0);
    header.writeUInt32LE(RECORD_HEADER_SIZE, 4);
    header.writeUInt32LE(payload.length, 8);
    header.writeUInt32LE(flags, 12);
    header.writeBigUInt64LE(BigInt(elapsedMicros), 16);
    header.writeUInt32LE(payload.length > 0 ? fnv1a(payload) : 0, 24);
    return Buffer.concat([header, payload]);
  };

  /** Undoes the recorder's run encoding for one keyframe. */
  const decodeKeyframe = (payload: Buffer, size: number): Buffer => {
    const out = Buffer.alloc(size);
    let offset = 0;
    let written = 0;
    const next = () => {
      let value = 0;
      let shift = 0;
      let byte: number;
      do {
        byte = payload[offset++];
        value |= (byte & 0x7f) << shift;
        shift += 7;
      } while (byte & 0x80);
      return value;
    };
    while (offset < payload.length) {
      written += next();
      const literals = next();
      payload.copy(out, written, offset, offset + literals);
      offset += literals;
      written += literals;
    }
    return out;
  };

  type Step = { server: string } | { body: string; session: number };

  /**
   * A tape of whole snapshots that differ only in their server, which is one
   * of the session boundaries, with REST records between them.
   */
  const writeSteps = (name: string, steps: Step[]): string => {
    const fixture = tapeFor(`${name}-fixture`);
    writeFixture(fixture, 1);
    const source = fs.readFileSync(fixture);
    const snapshot = decodeKeyframe(
      source.subarray(
        HEADER_SIZE + RECORD_HEADER_SIZE,
        HEADER_SIZE + RECORD_HEADER_SIZE + source.readUInt32LE(HEADER_SIZE + 8)
      ),
      source.readUInt32LE(24)
    );
    const serverAt = snapshot.indexOf('Synthetic Server');
    expect(serverAt).toBeGreaterThan(0);

    const parts: Buffer[] = [source.subarray(0, HEADER_SIZE)];
    steps.forEach((step, index) => {
      const elapsed = index * 1_000_000;
      if ('server' in step) {
        const frame = Buffer.from(snapshot);
        frame.fill(0, serverAt, serverAt + 'Synthetic Server'.length);
        frame.write(step.server, serverAt);
        const payload = Buffer.concat([varint(0), varint(frame.length), frame]);
        parts.push(tapeRecord(KEYFRAME, elapsed, payload));
        return;
      }
      const sizes = Buffer.alloc(8);
      sizes.writeUInt32LE(SESSIONS.length, 0);
      sizes.writeUInt32LE(step.body.length, 4);
      const payload = Buffer.concat([
        sizes,
        Buffer.from(SESSIONS),
        Buffer.from(step.body),
      ]);
      parts.push(tapeRecord(REST, elapsed, payload, step.session));
    });
    parts.push(tapeRecord(END, steps.length * 1_000_000, Buffer.alloc(0)));

    const tape = tapeFor(name);
    fs.writeFileSync(tape, Buffer.concat(parts));
    return tape;
  };

  /** What the addon served for the path on the tape's last snapshot. */
  const lastServed = (tape: string) => {
    const script = [
      'const { LmuSdkNode } = require(process.argv[1]);',
      'const path = process.argv[2];',
      'const sdk = new LmuSdkNode();',
      'sdk.start();',
      'let last = null;',
      'const deadline = Date.now() + 5000;',
      'while (Date.now() < deadline) {',
      '  const raw = sdk.read();',
      '  if (raw?.running) last = { server: raw.serverName,',
      '    body: sdk.readRest(path), session: sdk.readRestSession(path) };',
      '  else if (last) break;',
      '}',
      'sdk.stop();',
      'process.stdout.write(JSON.stringify(last));',
    ].join('\n');
    return JSON.parse(
      execFileSync(process.execPath, ['-e', script, addonPath, SESSIONS], {
        encoding: 'utf8',
        env: {
          ...process.env,
          IRDASHIES_LMU_REPLAY: tape,
          IRDASHIES_LMU_REPLAY_SPEED: '100',
          IRDASHIES_LMU_REPLAY_LOOP: '0',
        },
      })
    ) as { server: string; body: string | null; session: number };
  };

  it('keeps serving an older tape a body its recorder wrote only once', () => {
    // No provenance on the record: the recorder that wrote it dropped an
    // unchanged body whatever session it came from.
    const tape = writeSteps('legacy-sessions', [
      { server: 'A' },
      { body: '{"n":1}', session: 0 },
      { server: 'A' },
      { server: 'B' },
      { server: 'B' },
    ]);

    expect(lastServed(tape)).toEqual({
      server: 'B',
      body: '{"n":1}',
      session: 0,
    });
  });

  it('starts a new session for another server named after a blank one', () => {
    const tape = writeSteps('blank-server', [
      { server: 'A' },
      { body: '{"n":1}', session: 1 },
      { server: 'A' },
      { server: '' },
      { server: 'B' },
      { server: 'B' },
    ]);

    expect(lastServed(tape)).toEqual({ server: 'B', body: null, session: 0 });
  });
});
