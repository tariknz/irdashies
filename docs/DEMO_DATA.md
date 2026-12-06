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
The Settings window and `OverlayContainer` are exempt, because they own the
Demo Mode switch.

Some widgets still break the rule. They are listed in `DEMO_BRANCH_ALLOWLIST`
in `eslint.config.mjs` while they are moved over. Never add a file to that
list. When you remove the last demo branch from a file, delete its entry.

## The demo world

Demo data is made in the main process and sent to the windows over the same
channels as live sim data. Every processor runs on it, so every channel a
widget reads is filled in demo too.

- **The switch.** `src/app/bridge/iracingSdk/setup.ts` holds the demo flag
  (`toggleDemoMode` IPC, `demoModeChanged` broadcast). When it is on, setup
  loads `mock-data/mockSdkBridge.ts` in place of the sim bridge.
- **The source.** `src/app/demo/generateMockData.ts` animates one recorded
  snapshot (`src/app/irsdk/node/utils/mock-data/telemetry.json` and
  `session.json`) at 60 frames a second: cars circling, RPM and gears, fuel,
  tyres, flags and weather.
- **Three hosts, one source.** The overlays in Demo Mode, the widget previews
  in the Settings window (`src/app/bridge/widgetPreviewRuntime.ts`) and the
  browser sources all read from this generator.

## Adding something to the demo world

To make a widget show something in demo, give the demo world the telemetry or
session fields the widget's live path already reads:

1. Find the processor or hook the widget uses, and the raw fields it reads.
2. Set those fields in the generator's outgoing frame or session.
3. Add a spec that runs the generator through the processor and checks the
   value the widget receives.

Keep changes short in time and separate from each other: every widget shares
one world, so a change for one widget can disturb another.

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
