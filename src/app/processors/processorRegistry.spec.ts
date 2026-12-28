import { describe, expect, it } from 'vitest';
import { channelRegistry } from '@irdashies/types';
import { createProcessorDefinitions } from './processorRegistry';

/**
 * Snapshot channels owned by a standalone runtime instead of the host.
 * LapHistoryRuntime and PitStopRuntime record outside demand gating so an enabled
 * Gantry keeps recording with its window closed; registering them here as well
 * would run a second processor and publish a competing snapshot.
 * ReplayContextRuntime is read by the incident and lap-history runtimes, so it
 * must run whether or not a window subscribes.
 * StreamChatService holds the Twitch and YouTube connections and reads no
 * telemetry, so it has nothing to do with the frame loop.
 */
const RUNTIME_OWNED_CHANNELS = [
  'lap-history.snapshot',
  'pit-stops.snapshot',
  'tyre-history.snapshot',
  'replay.context',
  'replay.rebuild',
  'replay.timecode',
  'streamchat.messages',
  'streamchat.emotes',
  'grid.playback',
];

describe('processor registry', () => {
  it('registers every host-owned snapshot channel exactly once', () => {
    const definitions = createProcessorDefinitions({
      referenceLapPersistence: {
        load: () => null,
        save: () => undefined,
      },
    });
    const snapshotChannels = Object.entries(channelRegistry)
      .filter(([, channel]) => channel.kind === 'snapshot')
      .map(([channel]) => channel)
      .filter((channel) => !RUNTIME_OWNED_CHANNELS.includes(channel))
      .sort();

    expect(definitions.map(({ channel }) => channel).sort()).toEqual(
      snapshotChannels
    );
    expect(new Set(definitions.map(({ channel }) => channel)).size).toBe(
      definitions.length
    );
  });

  it('leaves runtime-owned channels out of the host registry', () => {
    const definitions = createProcessorDefinitions({
      referenceLapPersistence: {
        load: () => null,
        save: () => undefined,
      },
    });
    const channels = definitions.map(({ channel }) => channel);

    for (const runtimeOwned of RUNTIME_OWNED_CHANNELS) {
      expect(channels).not.toContain(runtimeOwned);
    }
  });

  it('keeps recording the session best while Lap Trace is hidden', () => {
    const definitions = createProcessorDefinitions({
      referenceLapPersistence: {
        load: () => null,
        save: () => undefined,
      },
    });
    const sessionBest = definitions.find(
      ({ channel }) => channel === 'lap-trace.session-best'
    );

    expect(sessionBest?.processWhileHidden).toBe(true);
    expect(sessionBest?.processWhileUnsubscribed).toBeFalsy();
  });

  it('retains race-long state when the last subscriber switches profile', () => {
    const definitions = createProcessorDefinitions({
      referenceLapPersistence: {
        load: () => null,
        save: () => undefined,
      },
    });
    const retained = new Set(
      definitions
        .filter(
          ({ retainWhenInactive, processWhileUnsubscribed }) =>
            retainWhenInactive || processWhileUnsubscribed
        )
        .map(({ channel }) => channel)
    );

    for (const channel of [
      'lap-times.snapshot',
      'standings.snapshot',
      'session-timing.snapshot',
      'race-plan.progress',
      'fuel.projection',
    ]) {
      expect(retained).toContain(channel);
    }
  });

  it('declares the processor dependency graph explicitly', () => {
    const definitions = createProcessorDefinitions({
      referenceLapPersistence: {
        load: () => null,
        save: () => undefined,
      },
    });
    const dependencies = Object.fromEntries(
      definitions.map(({ channel, dependencies: required = [] }) => [
        channel,
        required,
      ])
    );

    expect(dependencies['relative-gaps.snapshot']).toEqual([
      'reference-laps.snapshot',
    ]);
    expect(dependencies['session-timing.snapshot']).toEqual([
      'lap-times.snapshot',
    ]);
  });
});

it('ships a regression suite for every concrete processor', () => {
  const implementations = Object.keys(import.meta.glob('./*Processor.ts'));
  const suites = import.meta.glob('./*Processor.spec.ts');
  for (const file of implementations.filter(
    (file) => file !== './TelemetryProcessor.ts'
  )) {
    expect(suites, file).toHaveProperty([file.replace(/\.ts$/, '.spec.ts')]);
  }
});
