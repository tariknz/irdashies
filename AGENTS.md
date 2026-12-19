# irDashies

Protect simulator frame time and telemetry correctness. Before a non-trivial
change, read the relevant [architecture rules](docs/ARCHITECTURE_RULES.md).
Use a feature branch and preserve existing dashboards and profiles.
For independent code reviews, follow [REVIEW.md](REVIEW.md).

- Use typed channels and narrow selectors. Keep full precision for control
  animation, frame deltas, lap recording and fuel calculations. Limit display
  updates to the precision and rate the widget needs.
- Keep synchronous I/O out of the frame loop and main process after startup.
  Reuse buffers, bound histories and flush pending writes on quit.
- Test lifecycle changes across disconnects, session switches and replay seeks.
  Run `npm run test:replay:curated` for telemetry changes. Investigate mismatches
  before updating expected snapshots.
- For per-frame work, IPC delivery or frequent rendering, explain the expected
  impact and how you limit the cost. Support performance improvement claims
  with relevant before/after measurements or a report. Full benchmarks are optional.

Follow [the design system](DESIGN_SYSTEM.md) for settings. Show UI changes to
the requester. Attach Before and After screenshots to the PR for existing UI,
and After only for new UI. Check only validation you performed.

For PR publication, babysitting, or release notes, follow the matching repository workflow in `.agents/skills/`.
