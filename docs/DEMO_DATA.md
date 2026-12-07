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
- `demoSession.ts` builds the session: the recorded multiclass field (four
  classes, every driver with an iRating and a licence) with team names added.
  The player drives a BMW M4 GT4 (class GT4). Cars 20 to 27 are moved from the
  GR86 class to a faster GT3 class (`DEMO_GT3_CLASS`), so faster cars come
  from behind. Every driver of a class has the class lap time estimate.
  Display units are metric.
- `demoMotion.ts` moves the cars. Each car laps at its class lap time
  estimate, give or take 3 per cent, so speeds are real: about 166 km/h for
  the GT4s at Virginia. The player laps at the GT4 estimate.
- `demoSpotter.ts` sets `CarLeftRight` from where the cars are: a car less
  than 5 m along the track from the player is alongside, on the side its last
  command gave, or on a side picked from its car index.
- `timeline.ts` defines beats and applies them to frames.
- `demoScenario.ts` is the scenario: the loop length and the list of beats.
  The beats live in their own modules: `demoTraffic.ts`, `demoDamage.ts`,
  `demoWreck.ts` and `demoPlayerOff.ts`.

Every car on track is on the racing surface and off pit road unless a beat
says otherwise. The world also always carries undamaged LMU damage channels
(`LmuDentSeverity`, `LmuSuspensionDamage`, `LmuWheelDetached`,
`LmuAeroDamage`), so the Damage widget draws its panels before and after the
damage beat.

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
  playerPace?: (context: DemoBeatContext) => number;
  cars?: (
    world: DemoWorld,
    context: DemoBeatContext
  ) => readonly DemoCarCommand[];
}
```

- `telemetry` returns the values to change, for example
  `{ WindDir: [1.2] }`. Each value is the variable's `value` array. Variables
  the beat does not return keep their generated values.
- `session` returns a changed copy of the session. The session is published
  every two seconds, so use it for slow changes only.
- `playerPace` scales the player's speed: 1 is racing pace, 0 stops the car.
  The beats that play multiply their paces. `Speed` follows the pace.
- `cars` gives commands to cars. A `DemoCarCommand` names a `carIdx` and any
  of:
  - `offset`: metres along the track from the player to steer to, positive
    ahead. The car speeds up or slows down towards it, between `minPace`
    (default 0) and `maxPace` (default 1.03) times its own racing speed.
  - `pace`: without an offset, the fraction of its own racing speed to drive
    at.
  - `side`: the side the spotter calls the car on while it overlaps the
    player.
  - `surface`: its `CarIdxTrackSurface`, for example
    `TrackLocation.OffTrack`. This works for the player too.

  A later beat's command for the same car wins.

- `context` says where the beat is: `beatTime` (seconds since it started),
  `progress` (0 at the start, 1 at the end), `loopTime` and `loop`.

While a beat plays, the generator applies it to each frame it publishes. When
the beat ends, its telemetry and session values are gone. Pace and car
commands are different: they move cars, and a car stays where it was moved,
so the world never jumps. When several beats play at once, they apply in
order of `start`, and each one sees the frame as the beats before it left it.
A later beat wins when two beats set the same variable.

A beat that needs memory, such as which car it picked this loop, is created
by a function: `createDemoTimeline()` builds a fresh timeline for each
generator.

#### Scripted cars

Three cars are scripted around the player (`DEMO_ESCORT_STATIONS` in
`demoTraffic.ts`): each has a station, a distance from the player along the
track. While no beat commands one, it holds its distance from the player, so
it slows down and speeds up with the player. Beats steer them, and must bring
them back to their stations before the loop starts again:

| Car | Who                       | Station     |
| --- | ------------------------- | ----------- |
| 10  | `DEMO_RIVAL`, a GT4 rival | 15 m ahead  |
| 20  | `DEMO_DIVER`, a GT3       | 26 m behind |
| 21  | `DEMO_CHASER`, a GT3      | 70 m behind |

All other cars run free at their own pace.

#### The beats

| Beat             | Loop time (s) | What happens                                                                                                                                                                                                                                                                   | Widgets                                                 |
| ---------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `wind-shift`     | 0 to 60       | The wind veers up to 90 degrees each way and gusts.                                                                                                                                                                                                                            | Wind, Weather                                           |
| `gt3-dive`       | 5 to 22       | The diver closes from behind, comes alongside on the left (about 11.5 to 15.5 s) and touches the player at 13.5 s (`DEMO_CONTACT_AT`), then drops back, damaged, to its station.                                                                                               | FasterCarsFromBehind, BlindSpotMonitor, Radar           |
| `contact-damage` | 13.5 to 172   | Dents, suspension and aero damage, repair times (`PitRepairLeft`, `PitOptRepairLeft`) and a water temperature warning from the contact. Between `DEMO_DAMAGE_REPAIR_START` (150 s) and `DEMO_DAMAGE_REPAIRED_AT` (172 s) the repair times count down; then the damage is gone. | Damage                                                  |
| `three-wide`     | 16 to 50      | The chaser closes on the right while the rival backs off on the left: three wide from 30 to 34 s. At 34 s the chaser spins off and drops back to 250 m behind; the rival returns to its station.                                                                               | BlindSpotMonitor, Radar, FasterCarsFromBehind           |
| `wreck-ahead`    | 42 to 64      | The free car nearest ahead between 150 and 700 m stops on track. The player lifts for it. Within 70 m it crawls off the track, the player passes, and it rejoins.                                                                                                              | SlowCarAhead, Radar hazards                             |
| `player-off`     | 66 to 80      | The player runs off track and slows below 20 km/h for about 6 s. The damaged diver and the rival drive past; the chaser closes to 45 m behind and lifts.                                                                                                                       | RejoinIndicator, FasterCarsFromBehind, BlindSpotMonitor |
| `regroup`        | 80 to 120     | The damaged diver limps and the player passes it on the right; the rival backs off; all three return to their stations.                                                                                                                                                        | BlindSpotMonitor, Radar                                 |

From 120 s the scripted cars hold their stations. A GT3 is then within 1.5 s
behind the player, the rival is just ahead on the radar, and the player
carries the damage until the repair.

### Adding a beat

To make a widget show something in demo, give the demo world the telemetry or
session fields the widget's live path already reads:

1. Find the processor or hook the widget uses, and the raw fields it reads.
2. Write a `DemoBeat` that sets those fields, and add it to the list in
   `demoScenario.ts`. `defineDemoTimeline` rejects a beat that does not fit
   in the loop or reuses an id.
3. Add a spec that runs the generator through the processor and checks the
   value the widget receives. `src/app/demo/demoWorld.spec.ts` and
   `src/app/demo/demoBeats.spec.ts` have examples.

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
