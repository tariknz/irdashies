# Demo data

Demo Mode lets people try irDashies without a sim running. This page explains
where demo data comes from and the one rule widget authors must follow.

## The rule: widgets have no demo code

A widget reads its data through the same hooks in demo and live. It never asks
whether demo mode is on.

Do not, in a widget component under `src/frontend/components/`:

- read `isDemoMode` from `useDashboard()`;
- use `useDemoFrame` or `steppedDemoFrame`;
- swap in made-up values when demo mode is on;
- skip a show condition when demo mode is on. Use
  [`useWidgetVisibility`](#showing-a-widget-in-demo) instead.

Demo data reaches a widget in one of two ways:

1. **The demo world** (below) is a simulated session in the main process. It
   feeds every widget through the real telemetry, session and processors.
   Start here: most widgets need nothing else.
2. **Widget-specific demo data** (see
   [Widget-specific demo data](#widget-specific-demo-data)) replaces what one
   of a widget's own hooks returns, for that widget only. Use it when the
   widget should show something the shared world cannot, such as a fixed
   showcase state.

ESLint enforces the rule with `no-restricted-syntax` in `eslint.config.mjs`.
The Settings window, which holds the Demo Mode switch and the previews, and
`OverlayContainer`, which hosts the widgets, are exempt. Specs, stories and
`widgetDemo.ts` files are exempt too.

## Showing a widget in demo

Demo Mode and the Settings previews show every widget, so it can be placed in
Edit Layout and styled, whatever the demo world is doing. A widget that hides
itself in some conditions (a session type, off track, undamaged, not on pit
road) asks `useWidgetVisibility` whether to show, from
`@irdashies/domain/widgetPresentation/useWidgetVisibility`:

```ts
const visible = useWidgetVisibility(
  settings.sessionVisibility,
  !settings.showOnlyWhenOnTrack || isOnTrack,
  !settings.showOnlyWhenDamaged || hasCarDamage(data)
);
if (!visible) return null;
```

It returns true when the session visibility setting and every condition allow
the widget, and always in demo. The widget keeps its real data while shown:
BroadcastPodium shows the current standings.
A condition about the data itself, such as having no car behind to show, is
not a show condition: leave it out, so the widget stays empty rather than
inventing data.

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
  60 frames a second: cars circling, RPM and gears, fuel and tyres. The
  weather is steady (dry, 22 °C air, 31 °C track, `DEMO_WEATHER` in
  `demoWeather.ts`) and the flags are calm (green, no car flagged) until a
  beat changes them. The pace car is parked in the pit lane near the exit.
- `demoSession.ts` builds the session: the recorded multiclass field (four
  classes, every driver with an iRating and a licence) with team names added.
  The player drives a BMW M4 GT4 (class GT4). Cars 20 to 27 are moved from the
  GR86 class to a faster GT3 class (`DEMO_GT3_CLASS`), so faster cars come
  from behind. Every driver of a class has the class lap time estimate.
  Display units are metric.
- `demoMotion.ts` moves the cars. Each car laps at its class lap time
  estimate, give or take 3 per cent, so speeds are real: about 166 km/h for
  the GT4s at Virginia. The player laps at the GT4 estimate. Each lap a car
  also picks a pace within half a per cent of its own (`demoLapPace`), so its
  lap times differ from lap to lap.
- The demo world runs `DEMO_SPEED` (4) times faster than the wall clock:
  each 60 Hz frame advances `SessionTime` by 4/60 s, so a 114 s lap passes in
  about 28 s. Lap times, speeds and beat timings stay in session seconds.
  Specs that time beats against the wall clock pass `{ speed: 1 }` to
  `generateMockData`.
- `demoResults.ts` keeps the race session's `ResultsPositions` with the demo
  race, as iRacing does: a car's laps, last and fastest lap change when it
  crosses the line, and the order is laps completed, then who crossed first.
  The recorded finishing order is not used. The same lap times go out as
  `CarIdxLastLapTime`, `CarIdxBestLapTime`, `CarIdxBestLapNum`,
  `LapLastLapTime`, `LapBestLapTime` and `LapBestLap`. Every car on track
  starts with the laps it has already done timed, so the columns are filled
  from the first frame.
- `demoSpotter.ts` sets `CarLeftRight` from where the cars are: a car less
  than 5 m along the track from the player is alongside, on the side its last
  command gave, or on a side picked from its car index.
- `timeline.ts` defines beats and applies them to frames.
- `demoPitLane.ts` is the pit lane: entry at 0.955 of the lap, the player's
  box at the session's `DriverPitTrkPct` (0.987), exit at 0.035, a 60 km/h
  limit. `DemoPitRun` drives one car through it: approach, braking to the
  entry, the limiter, the box, service and the exit.
- `demoScenario.ts` is the scenario: the loop length and the list of beats.
  The beats live in their own modules: `demoTraffic.ts`, `demoDamage.ts`,
  `demoWreck.ts`, `demoPlayerOff.ts`, `demoPitStop.ts`, `demoRaceControl.ts`
  and `demoWeather.ts`.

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
  playerRefuel?: (context: DemoBeatContext) => number;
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
- `playerRefuel` adds fuel to the player's tank, in litres per second, up to
  a full tank. The beats that play add their rates.
- `cars` gives commands to cars. A `DemoCarCommand` names a `carIdx` and any
  of:
  - `offset`: metres along the track from the player to steer to, positive
    ahead. The car speeds up or slows down towards it, between `minPace`
    (default 0) and `maxPace` (default 1.03) times its own racing speed.
  - `speed`: without an offset, the speed in metres per second to drive at,
    never faster than its own racing speed.
  - `pace`: without an offset or a speed, the fraction of its own racing
    speed to drive at.
  - `side`: the side the spotter calls the car on while it overlaps the
    player.
  - `surface`: its `CarIdxTrackSurface`, for example
    `TrackLocation.OffTrack`. This works for the player too.
  - `onPitRoad`: its `CarIdxOnPitRoad`. This works for the player too.

  A later beat's command for the same car wins.

- `context` says where the beat is: `beatTime` (seconds since it started),
  `progress` (0 at the start, 1 at the end), `loopTime` and `loop`.
- `world`, given to `cars`, holds every car's lap position, track surface,
  pit road state and lap time estimate, the track length and the scripted
  cars' stations.

While a beat plays, the generator applies it to each frame it publishes. When
the beat ends, its telemetry and session values are gone. Pace and car
commands are different: they move cars, and a car stays where it was moved,
so the world never jumps. When several beats play at once, they apply in
order of `start`, and each one sees the frame as the beats before it left it.
A later beat wins when two beats set the same variable.

A beat that needs memory, such as which car it picked this loop, is created
by a function: `createDemoTimeline()` builds a fresh timeline for each
generator. Beats that pick a free car share a set of reserved cars, so two
beats never script the same car at once.

The loop lasts 300 seconds (`DEMO_LOOP_SECONDS`): the player covers exactly
two laps in it, one of them through the pit lane, so the player is at the
same place on the lap at the start of every loop and reaches the pit lane at
the same loop time. The pit stop ends at a fixed loop time
(`DEMO_PACK_LEAVES_BOX_AT`); a loop that arrives a little early or late spends
a little more or less time in the box.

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

The three scripted cars pit with the player: they follow the player down the
pit lane, stop in their own boxes (15 m ahead, 26 m and 70 m behind the
player's) while the player is serviced, and leave with the player, so they
come out at their stations.

#### The beats

| Beat               | Loop time (s) | What happens                                                                                                                                                                                                                                                                                                          | Widgets                                                                  |
| ------------------ | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `wind-shift`       | 0 to 60       | The wind veers up to 90 degrees each way and gusts.                                                                                                                                                                                                                                                                   | Wind, Weather                                                            |
| `early-pit-stop`   | 2 to 100      | The free car nearest the pit approach (100 to 1200 m away) pits: it brakes, drives down the pit lane at the limit, stops in a box 60 m past the entry for 14 s and rejoins.                                                                                                                                           | GantryPitStops, GantryIncidents (pit entry), BroadcastEvents (pit stop)  |
| `gt3-dive`         | 5 to 22       | The diver closes from behind, comes alongside on the left (about 11.5 to 15.5 s) and touches the player at 13.5 s (`DEMO_CONTACT_AT`), then drops back, damaged, to its station.                                                                                                                                      | FasterCarsFromBehind, BlindSpotMonitor, Radar                            |
| `contact-damage`   | 13.5 to 257   | Dents, suspension and aero damage, repair times (`PitRepairLeft`, `PitOptRepairLeft`) and a water temperature warning from the contact. Between `DEMO_DAMAGE_REPAIR_START` (240 s) and `DEMO_DAMAGE_REPAIRED_AT` (257 s), while the player is in the box, the repair times count down; then the damage is gone.       | Damage                                                                   |
| `diver-meatball`   | 15 to 257     | The damaged diver carries the meatball (`GlobalFlags.Repair` in `CarIdxSessionFlags`) until its repair in the pits.                                                                                                                                                                                                   | BroadcastEvents (meatball), Standings                                    |
| `three-wide`       | 16 to 50      | The chaser closes on the right while the rival backs off on the left: three wide from 30 to 34 s. At 34 s the chaser spins off and drops back to 250 m behind; the rival returns to its station.                                                                                                                      | BlindSpotMonitor, Radar, FasterCarsFromBehind, GantryIncidents (crash)   |
| `wreck-ahead`      | 42 to 64      | The free car nearest ahead between 150 and 700 m stops on track. The player lifts for it. Within 70 m it crawls off the track, the player passes, and it rejoins.                                                                                                                                                     | SlowCarAhead, Radar hazards, GantryIncidents (crash, off track)          |
| `wreck-yellow`     | 45 to 59      | A local yellow (`Yellow` and `YellowWaving` in `SessionFlags`) for the wreck.                                                                                                                                                                                                                                         | Flag, BroadcastEvents (yellow)                                           |
| `player-off`       | 66 to 80      | The player runs off track and slows below 20 km/h for about 6 s. The damaged diver and the rival drive past; the chaser closes to 45 m behind and lifts.                                                                                                                                                              | RejoinIndicator, FasterCarsFromBehind, BlindSpotMonitor, GantryIncidents |
| `regroup`          | 80 to 120     | The damaged diver limps and the player passes it on the right; the rival backs off; all three return to their stations.                                                                                                                                                                                               | BlindSpotMonitor, Radar                                                  |
| `rain-shower`      | 125 to 300    | Rain from 135 s (heaviest 165 to 190 s) to 212 s. The track gets wetter at 155 and 180 s and dries at 235 and 270 s; the track cools by 5 °C and the air by 2.5 °C, then both warm back by 290 s.                                                                                                                     | BroadcastWeather (WeatherCard), Weather                                  |
| `slowdown-penalty` | 125 to 149    | A free car 400 to 2500 m ahead runs wide off track for 2.7 s, then serves a slowdown (`GlobalFlags.Furled`) for 18 s.                                                                                                                                                                                                 | GantryIncidents (off track, slowdown), BroadcastEvents                   |
| `black-flag`       | 140 to 215    | A free car 600 to 1800 m before the pit approach is shown the black flag and serves a drive-through; the flag clears at the pit exit.                                                                                                                                                                                 | GantryIncidents (black flag, pit entry), GantryPitStops, BroadcastEvents |
| `pit-stop`         | 200 to 300    | The player and the scripted cars pit: pit approach from about 220 s, the entry line at 62.5 km/h with the limiter off for 2.5 s, then 59 km/h to the box (about 237 s). Tyres and fuel are requested, the tank is filled, the damage is repaired, and the pack leaves at 270.6 s and rejoins at racing pace by 299 s. | PitlaneHelper, GantryPitStops, GantryIncidents, BroadcastEvents, Damage  |

From 120 to 220 s the scripted cars hold their stations. A GT3 is then
within 1.5 s behind the player, the rival is just ahead on the radar, and the
player carries the damage until the repair in the pits.

While the demo data runs, the pit lane bridge serves the demo world's pit lane
(`DEMO_PIT_LANE`) for the demo track and drops what the overlays learn, and
pit stops, incidents and lap history are neither saved nor read, so the demo
never touches the user's pit lane calibration, pit stop history, incident log
or lap history archive. This follows the running source (`getIsMockSource()`),
not the switch: a live session that ends for Demo Mode still saves its last
laps, and a build without a sim runs the demo data and saves nothing either. A
live session whose pit stop history was still loading when Demo Mode turned on
still saves the stops it was holding back. A session that has run under the
demo saves no pit stops, even after Demo Mode ends, until a live session loads
its history again. When the source changes, the pit lane bridge at once
refuses saves the windows made under the previous source, then republishes
every calibration they know, so none keeps the other source's values. The
Settings previews run the pit stop and incident detection on their own demo
world, like the overlays.

Some widget states are not part of the loop: a full course yellow, a
disqualification, the final lap and the checkered flag. The checkered flag
would end the race for every widget, so BroadcastPodium shows in Demo Mode
through `useWidgetVisibility` instead.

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

## Data that does not come from the sim

Some widgets get data from somewhere other than the sim, such as a heart-rate
monitor, stream chat or the race plan. The demo world has no such data, and the
Settings previews have no bridge for it. Give these widgets
[widget-specific demo data](#widget-specific-demo-data) instead. The same
applies to history built over many laps (fuel use, lap times, stints), which
the demo world does not build up before the widget is shown.

Never read or write the user's files from demo data.

## Widget-specific demo data

A widget can have its own demo data, without any demo code in the widget
itself:

1. Wrap the hook that gives the widget its data with `demoable`, from
   `@irdashies/frontend/widgetDemo/demoable`:

   ```ts
   const useLiveDamage = (): DamageSnapshot => {
     /* the live hook, unchanged */
   };

   export const useDamage = demoable(useLiveDamage);
   ```

   Outside demo, and in every other widget, the hook behaves exactly as
   before.

2. Add `widgetDemo.ts` to the widget's folder. Its default export names the
   widget ids it serves and, for each wrapped hook, a demo hook with the same
   arguments and result:

   ```ts
   const useDemoDamage = (): DamageSnapshot =>
     useDemoFrame(true, getDemoDamage) ?? getDemoDamage();

   export default defineWidgetDemo('damage', [
     demoValue(useDamage, useDemoDamage),
   ]);
   ```

   A demo hook is an ordinary hook: it can read settings, animate with
   `useDemoFrame` or `steppedDemoFrame` from
   `@irdashies/frontend/widgetDemo/demoFrame`, or start from the live value with
   `useDamage.live()`.

How it works: `WidgetRuntimeProvider`, which wraps every widget in the
overlays, the Settings previews, browser sources and the Gantry dock, adds a
`WidgetDemoProvider`. In Demo Mode it loads the `widgetDemo.ts` files, once,
and gives the widget the values of its own file. Turning Demo Mode on or off
remounts the widget, so hooks are never swapped while it is mounted. The files
are only loaded in Demo Mode.

When a hook has widget-specific demo data, that widget shows it instead of
what the demo world produces for that hook. Other widgets reading the same
hook keep the demo world's data.

These widgets have widget-specific demo data:

| Widget           | Hook                                   | Demo data                                                  |
| ---------------- | -------------------------------------- | ---------------------------------------------------------- |
| BlindSpotMonitor | `useBlindSpotMonitor`                  | A car on the left and two on the right                     |
| BroadcastEvents  | `useEventQueue`                        | A made-up event on a real car every few seconds            |
| BroadcastWeather | `useWeatherPopup`                      | The weather card always up                                 |
| Damage           | `useDamage`, `useDamageCar`            | Animated damage, repairs and warnings on a mid-engined car |
| DeltaSpeed       | `useDeltaSpeed`                        | A speed delta swinging between faster and slower           |
| FasterCars       | `useCarBehind`                         | Ten GTP and LMP2 cars behind                               |
| Fuel             | `useFuelCalculation`, `useFuelHistory` | A full fuel strategy and a labelled sample history         |
| Gantry           | `usePitStopData`, `useIncidentFeed`    | A cycling pit stop log and a growing incident feed         |
| GarageCover      | `useGarageState`                       | In the garage 5 s out of every 8                           |
| HeartRate        | `useHeartRateSource`                   | A sample heart rate instead of the HypeRate embed          |
| LapTimeLog       | `useLapTimeLog`                        | A running lap, a live delta and 20 laps of history         |
| LapTrace         | `useReferenceLap`                      | A synthetic reference lap while no real one is loaded      |
| PitlaneHelper    | `usePitlaneHelperView`                 | On pit road 45 m before the box, slightly too fast         |
| Radar            | `useRadarScene`                        | The scripted pack and wreck of the Radar settings preview  |
| RejoinIndicator  | `useCarBehindGap`                      | A car 1.5 s behind                                         |
| SectorDelta      | `useSectorDeltaData`                   | Sample sector times cycling through the colours            |
| SlowCarAhead     | `useSlowCarAhead`                      | A car ahead closing, stopping and going off track          |
| StintHistory     | `useStintLaps`                         | Three stints of laps                                       |
| StintPlan        | `useStintPlanData`                     | A team race plan in progress                               |
| StrategyTimeline | `useStrategyTimelineData`              | The same race plan, seen by the second driver              |
| StreamChat       | `useStreamChatFeed`                    | Sample Twitch and YouTube messages                         |
| Weather, Wind    | `useThrottledWeather`                  | Wind cycling through five speeds and directions            |

`src/frontend/widgetDemo/widgetDemos.spec.ts` checks every `widgetDemo.ts`:
it must name registered widgets and replace only `demoable` hooks.
