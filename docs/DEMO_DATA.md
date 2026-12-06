# Demo data

Demo Mode lets people try irDashies without a sim running. This page explains
where demo data comes from and the one rule widget authors must follow.

## The rule: widgets have no demo code

A widget reads its data through the same hooks in demo and live. It never asks
whether demo mode is on.

Do not, in a widget under `src/frontend/components/`:

- read `isDemoMode` from `useDashboard()`;
- use `useDemoFrame` or `steppedDemoFrame`;
- add a `demoData.ts` with made-up values for the widget to show.

If a widget looks empty or wrong in Demo Mode, the demo world is missing
something. Fix the demo world (see below), not the widget.

ESLint enforces the rule with `no-restricted-syntax` in `eslint.config.mjs`.
The Settings window, which holds the Demo Mode switch and the previews, and
`OverlayContainer`, which hosts the widgets, are exempt. Specs and stories are
exempt too.

Some widgets still break the rule. They are listed in `DEMO_BRANCH_ALLOWLIST`
in `eslint.config.mjs` while they are moved over. Never add a file to that
list. When you remove the last demo branch from a file, delete its entry.

## The demo world

Demo data is made in the main process and sent to the windows over the same
channels as live sim data. Every processor runs on it, so every channel a
widget reads is filled in demo too.

- **The switch.** `src/app/bridge/iracingSdk/setup.ts` holds the demo flag
  (`toggleDemoMode` IPC, `demoModeChanged` broadcast). When it is on, setup
  loads `mock-data/mockSdkBridge.ts` in place of the sim bridge. No simulator
  is active in demo, so widgets behave as they do before a sim is detected.
- **Three hosts, one source.** The overlays in Demo Mode, the widget previews
  in the Settings window (`src/app/bridge/widgetPreviewRuntime.ts`) and the
  browser sources all read from the generator in `src/app/demo/`. Storybook's
  telemetry decorators use it too.

The demo world lives in `src/app/demo/`:

- `generateMockData.ts` is the generator. It animates one recorded snapshot
  (`src/app/irsdk/node/utils/mock-data/telemetry.json` and `session.json`) at
  60 frames a second: cars circling, RPM and gears, fuel, tyres, flags and
  weather.
- `demoSession.ts` builds the session: the recorded multiclass field (three
  classes, every driver with an iRating and a licence) with team names added.
  The player drives a BMW M4 GT4. Display units are metric.
- `timeline.ts` defines beats and applies them to frames.
- `demoScenario.ts` is the scenario: the loop length and the list of beats.

### The scenario timeline

The scenario is a loop of a few minutes (`DEMO_LOOP_SECONDS`) that starts when
the generator starts. A **beat** is one thing that happens in the loop:

```ts
interface DemoBeat {
  id: string;
  start: number; // seconds into the loop
  duration: number; // seconds; the beat must end within the loop
  telemetry?: (
    frame: Readonly<Telemetry>,
    context: DemoBeatContext
  ) => DemoTelemetryPatch;
  session?: (session: Session, context: DemoBeatContext) => Session;
}
```

- `telemetry` returns the values to change, for example
  `{ WindDir: [1.2] }`. Each value is the variable's `value` array. Variables
  the beat does not return keep their generated values.
- `session` returns a changed copy of the session. The session is published
  every two seconds, so use it for slow changes only.
- `context` says where the beat is: `beatTime` (seconds since it started),
  `progress` (0 at the start, 1 at the end), `loopTime` and `loop`.

While a beat plays, the generator applies it to each frame it publishes. When
the beat ends, its values are gone: beats never change the generator's own
state. When several beats play at once, they apply in order of `start`, and
each one sees the frame as the beats before it left it. A later beat wins
when two beats set the same variable.

Today the scenario has one beat, `wind-shift`: for the first minute of the loop
the wind veers up to 90 degrees each way and gusts.

### Adding a beat

To make a widget show something in demo, give the demo world the telemetry or
session fields the widget's live path already reads:

1. Find the processor or hook the widget uses, and the raw fields it reads.
2. Write a `DemoBeat` that sets those fields, and add it to the list in
   `demoScenario.ts`. `defineDemoTimeline` rejects a beat that does not fit
   in the loop or reuses an id.
3. Add a spec that runs the generator through the processor and checks the
   value the widget receives. `src/app/demo/demoWorld.spec.ts` has examples.

Keep beats short and apart from each other: every widget shares one world, so
a beat for one widget can disturb another. For example, a pit stop takes the
player off the racing line that the radar shows.

## Adding a demo source for a non-sim bridge

Some widgets get data from somewhere other than the sim, such as a heart-rate
monitor, stream chat or the race plan. Give such a bridge a demo source in the
main process:

1. Write the source next to the bridge in `src/app/`. It publishes the same
   messages, with the same types, as the live source.
2. Swap it in from the demo toggle in `setup.ts`, the same way the mock SDK
   bridge is swapped in, and swap the live source back when demo turns off.
3. Never read or write the user's files from a demo source.

The widget keeps calling the same hook and does not change.
