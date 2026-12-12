# irDashies architecture rules

Use these rules when changing how the app processes, delivers or stores data.
The [architecture archive](archive/architecture-2026/) records earlier decisions.

## Telemetry and rendering

- Derive shared values once in a main-process processor. Declare dependencies
  and cadence in the existing processor and channel registries. Choose the
  lowest rate that preserves the required response time. Use event delivery
  for discrete changes and reserve frame-rate updates for smooth motion or
  frame-sensitive calculations.
- Send the smallest useful typed snapshot through the channel bus. Share
  subscriptions per window and release them on unmount, reload or destruction.
  Stop delivery to hidden windows. The enabled Gantry keeps receiving session
  data while hidden so it can retain the whole race.
- Widgets consume selectors from their own folder or `src/frontend/domain/`.
  Select only the fields that affect rendering. Use the channel selector's
  equality and rate controls to avoid waking React for invisible changes.
  Subscribe recorders directly to the store. Keep props stable for repeated
  rows and expensive children.

### Telemetry precision

Use full-precision inputs for standings order, reference lap interpolation,
frame deltas, speed calculations, control animation, recorded lap samples,
fuel projections and time thresholds.

Display selectors can compare rounded values to suppress redundant renders.
For example, compare map positions at three decimal places of lap fraction
and gap times at two decimal places of a second when displaying tenths.
Apply these thresholds only to the selector's equality check. Format the
displayed value separately.

## Session and snapshot ownership

- Use the existing main-process session lifecycle and typed renderer events.
  Register new session-derived stores in `useResetOnDisconnect`. Bound histories
  and clear state at the appropriate session, driver or profile boundary.
- Distinguish live, demo, mock and replay sources. Handle a backwards clock,
  seeks, restarts and reconnects. Test switching profiles mid-race and restoring
  a hidden widget when its state needs to survive a gap in demand.
- Reuse processor buffers. Consumers retaining historical samples must own
  their copies. Copy at the point of retention so later frames and resets
  cannot rewrite history.
- Test new processors with representative frame sequences, lifecycle events
  and assertions on snapshot values. Test shared selector logic and cover
  changes to subscription rates or visibility with deterministic counts of
  deliveries, evaluations or renders.

## Storage and process boundaries

- Use asynchronous I/O after startup, including in bridge handlers. Inject
  persistence into processors. Debounce and bound writes, flush on quit and
  preserve the last valid data on failure.
- Resolve the active dashboard with `getDashboard(getCurrentProfileId())`.
  Validate saved data before merging. Add defaults in the widget manifest and
  test migrations of renamed, removed or retyped settings with older dashboards.
- Put contracts in `src/types/`. Keep renderer and main-process imports separate.
  Use `defineBridge` for preload APIs. Validate IPC arguments in main, allowlist
  dispatch names and switches, and confine resolved paths to their allowed root.
- Keep Electron isolation and the renderer CSP enabled. Apply `hardenWindow` to
  new windows. Use the project logger and remove identifying paths from analytics.
- Check native argument counts, types, index bounds and pointers before use.
  Regenerate the SDK types when native telemetry variables change. Run
  `bash tools/test-native-capture.sh` for capture or tape changes.

## Performance and review

For telemetry or lifecycle changes, run `npm run test:replay:curated`. Fetch
the recording with `git lfs pull --include="test-data/telemetry/ai-race-10min.irdt"`.
Explain any changed field or hash before updating the expected output. Inspect
the regenerated diff and run validation again.

Routine PRs can leave Performance blank. For changes to SDK polling, per-frame
processing, IPC delivery, channel subscriptions or frequent rendering, explain
the expected impact and how you limit the cost. Cover new allocations, update
rates or subscription churn where relevant. Instrument new high-frequency work
with the existing performance metrics.

When claiming a performance improvement, select that change type and link a
report or give a relevant before/after measurement under the same workload.
For example, compare row render counts over the same replay segment. The PR
check requires evidence for a `perf:` title or the Performance improvement box.

Contributors do not need to run a full benchmark. Maintainers can run the
[ABBA branch comparison](../tools/perf/README.md#compare-two-branches) for
suspected regressions or release validation. Use the same machine, tape,
playback speed, full-grid profile, build target and analysis window. Report
app CPU, private memory growth, telemetry processing p99, the share of renderer
frames over 50 ms and affected channel delivery rates.

Apply the [benchmark thresholds](PERFORMANCE_BENCHMARKS.md) and repeat failed
or inconclusive comparisons before attributing a regression. Verify claims
about simulator FPS in a live session. A recording contains the original FPS.
