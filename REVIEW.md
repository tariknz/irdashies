# Independent review for irDashies

Compare the PR with its base. Verify the author's assumptions against callers,
tests and the [architecture rules](docs/ARCHITECTURE_RULES.md). Focus on risks
the diff introduces or exposes. Use only the checks that apply.

## What could fail?

- **Stability and security.** Can malformed SDK data crash native code or
  synchronous I/O stall the main process? Can renderer input bypass Electron
  isolation, IPC validation or file path restrictions?
- **Profiles and compatibility.** Load, edit and reopen an older dashboard.
  A boolean `compactMode` once crashed Faster Cars From Behind. Could a pending
  write land in the wrong profile after a switch or be lost on quit?
- **Telemetry and lifecycle.** Check precision in fuel, timing and lap samples.
  Trace disconnects, session changes and replay seeks. Two offline events with
  `SubSessionID` 0 must keep separate histories. Check curated replay results
  and trace changed values before accepting a new snapshot hash.
- **Frame cost and IPC.** Follow one frame through processing, delivery and
  rendering. Does each widget instance repeat calculations or writes? Can OBS
  join mid-session? Check that hidden windows stop unnecessary snapshots while
  Gantry still receives race events. For performance claims, compare before
  and after on the same workload. Simulator FPS claims need a live run.

## What to report

Lead with the highest impact. **Block** for a credible crash, freeze, data
loss or corruption, security breach, misleading race information or material
frame slowdown. Flag smaller, recoverable regressions as **non-blocking**.

For each finding, cite the changed line, trigger, expected behaviour and user
impact. Show a reproduction, failing test or code path that demonstrates the
failure. If uncertain, ask a focused question. Skip style preferences,
speculative refactors and duplicate CI output. Say when no issues were found.

After fixes, make at most one follow-up pass. Verify the fixes and check for
new risks in the changes since review. Leave settled points closed. Summarise
unresolved blockers or disputes with evidence for the maintainer to decide.
