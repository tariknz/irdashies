# irDashies

- Node.js 24+; install exactly with `npm ci`.
- Electron main process is `src/main.ts`; renderer routing starts at `src/frontend/App.tsx`.
- Main telemetry derivation is the processor registry/channel system in `src/app/processors/processorRegistry.ts`; contracts live in `src/types/`, shared renderer logic in `src/frontend/domain/`.
- Before a non-trivial data/render/storage change, read `docs/ARCHITECTURE_RULES.md` and follow it.
- Preserve iRacing replay and LMU live/replay behavior; lifecycle changes must cover disconnect, simulator/session switches, replay seek/restart, and profile switches.
- Use typed channels and narrow selectors. Keep full precision internally; round only display formatting at the display boundary and display-selector equality checks.
- Keep synchronous I/O out of startup/frame paths. Processor histories must be bounded and owned copies; use async/debounced persistence and flush writes on quit.
- For native, SDK, processor, IPC, subscription, or frequent-render changes, explain the expected frame/render/IPC cost and the rate/visibility control. Back performance claims with the existing replay/perf tooling.

## Key Abstractions

- **Session** (`src/types/session.ts`): Unified state for current sim sessions.
- **Telemetry** (`src/types/telemetry.ts`): Live telemetry schema.
- **useDashboard()** (`src/frontend/context/DashboardContext/DashboardContext.tsx`): Main layout controller.
- **useSessionStore** (`src/frontend/context/SessionStore/SessionStore.tsx`): Live session state hook.
- **Avoid Circular Imports**: Watch out for dependency cycles in `src/types/` (e.g., `types/enum.ts -> types/irSdk/enums.ts -> types/irSdkBridge.ts -> types/index.ts -> types/enum.ts`).

## Commands

- `npm start` — run Electron; Windows live telemetry needs a simulator, macOS uses mocked data.
- `npm run storybook` — isolated renderer/settings development.
- `npm run lint` — TypeScript, ESLint, architecture lint; run this first for ordinary changes.
- `npx vitest run --no-coverage <file-or-pattern>` — run focused Vitest tests.
- `npm run verify` — standard lint plus core type/shared/processor/widget tests.
- `npm run verify:telemetry` — processor/session/tape replay-focused validation.
- `npm run verify:ui` — renderer tests plus Storybook build.
- `npm run test:replay:curated` — required telemetry verification; update snapshots only after inspecting the mismatch and field/hash diff.
- `npm run verify:replay` — curated replay validation plus replay snapshot verifier.
- `npm run verify:full` — lint, full tests, replay, Storybook, and platform checks.
- `npm run build-storybook` for renderer-only Storybook changes.

## UI work

- Follow `DESIGN_SYSTEM.md` for settings. Reuse existing settings primitives and semantic tokens; do not restyle overlays through settings styles.
- Show UI changes to the requester. Existing UI needs Before/After screenshots in PRs; new UI needs After only.
- Pre-commit formatting/lint is staged-file based via `.lintstagedrc.js`.

## Native/telemetry

- Native addon build: `npm run irsdk:build`.
- Replay recordings need Git LFS: `git lfs pull --include="test-data/telemetry/ai-race-10min.irdt"`.
- Native capture/tape changes: `bash tools/test-native-capture.sh`.
- LMU and iRacing replay tools are Windows executables under `build/Release/`; app replay launchers are in `tools/`.

## Repository-specific workflows

- Independent code reviews follow `REVIEW.md`.
- PR publication, PR babysitting, and release notes follow `.agents/skills/` workflows.
- Feature branches are required; preserve existing dashboards and profiles.
- CI executes lint, Storybook, tests, replay, and native/release checks under `.github/workflows/ci.yml`; do not assume replay or native validation ran if only `npm run lint` or unit tests ran.
