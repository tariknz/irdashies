---
name: benchmark-overlays
description: Benchmark compiled irDashies builds against other overlay apps or a no-overlay baseline on the Road Atlanta iRacing replay. Use for matched layouts, PresentMon frame pacing, CPU, GPU, memory, and reanalysis of saved captures.
---

# Benchmark iRacing overlays

Use a real iRacing replay to compare the simulator with no overlay, a packaged irDashies build and any requested overlay apps. For an existing capture, go straight to **Report**. Run commands from the repository root in Windows PowerShell.

## Recordings

Both files are from Road Atlanta session 88317143. Keep downloads outside Git.

- [road-atlanta-88317143.rpy](https://drive.google.com/file/d/1a_pw3jWF6qDY3AFYj94oF-C-L9f1wKTI/view?usp=drivesdk) is the simulator replay. Put it in the iRacing replay directory under Documents. The original filename `subses88317143.rpy` also works.
- [fuel-test.irdt](https://drive.google.com/file/d/12TmHWmhKi4ZQDr21tnRSmR00nLwCTM6m/view?usp=drivesdk) is the optional matching SDK recording for processor tests. It does not render iRacing or measure the impact of overlays on game frames. The curated tape in Git is a different race.

Verify each download using the SHA-256 checks in [benchmark.py](scripts/benchmark.py). For a tape-only test, set `IRDASHIES_FUEL_TEST_TAPE` to the absolute tape path and run `npx.cmd vitest run --no-coverage tools/telemetry-replay/average-lap-time.replay.spec.tsx`. This test needs no running simulator.

```powershell
$scripts = '.claude/skills/benchmark-overlays/scripts'
$replay = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'iRacing/replay/road-atlanta-88317143.rpy'
python "$scripts/benchmark.py" verify $replay
```

## Match the workload first

1. Identify the requested apps, exact versions or build SHAs, subscription tiers and target layout. Use the target app's available features to choose a common configuration. If unspecified, start with Standings and Relative. Use one series per layout. Include a fresh no-overlay baseline for each series.
2. **Check what is actually visible in each app at the same paused frame.** Match widget types, displayed rows and columns, gaps, class filters, dimensions, placement, scale, opacity, refresh rate and auto-hide behavior as closely as possible. Check live values during playback. Disable unrelated widgets, settings windows and unused integrations. Record unavoidable differences in the plan and disclose them with the results. If a feature has no equivalent, omit it from the matched layout or run a separately labelled comparison.
3. Keep resolution, graphics settings, FPS cap, display refresh, camera, focus and background load consistent. Leave idle background apps alone. Avoid updates, downloads or another game during a run. Keep the same warm/cold launch policy for each app and record whether it was restarted between passes.
4. Use 64-bit Python 3.11+, Node, the Intel PresentMon service and SDK under `%ProgramFiles%\Intel\PresentMon\SDK`, and the repository's native addon. Run `npm.cmd run irsdk:build` if `build/Release/irsdk_node.node` is missing. Use a packaged executable for irDashies. Keep regular dashboards untouched.

## Prepare a series

Create a new directory for the comparison. The example uses a single target. Edit the copied plan for the actual machine, layout and apps **before the first capture**.

```powershell
$series = 'comparison-01'
$root = "perf-results/road-atlanta/$series"
New-Item -ItemType Directory -Path $root
Copy-Item "$scripts/../assets/plan.json" "$root/plan.json"
Copy-Item "$scripts/../assets/dashboard.json" "$root/layout.json"
```

In [plan.json](assets/plan.json), use a distinct lowercase setup ID for each app or build. Add or remove setups as needed. The baseline ID `none` is automatic. For each setup list its dedicated Windows `ProcessName` values without `.exe`. Include independently launched helper processes. Descendants are counted automatically. Do not use shared process names such as a browser hosting unrelated tabs. If two builds use the same process name, verify the executable path and version separately. Inspect `Get-Process | Select-Object ProcessName,Id,Path` to identify the actual processes.

[dashboard.json](assets/dashboard.json) is a starting point for Standings and Relative. For a different layout, edit the local copy or supply a dashboard object containing `widgets` and `generalSettings`. Generate an isolated profile in a **new** directory, then launch the chosen executable with the printed user-data flag. Finish any changes in the isolated settings UI before measuring. Verify only the intended widgets are active. Preserve the final layout locally alongside the plan.

```powershell
python "$scripts/benchmark.py" profile "$root/profile" --layout "$root/layout.json"
# When testing irDashies, with $exe set to the packaged executable
$profileDir = (Resolve-Path "$root/profile").Path
& $exe "--user-data-dir=$profileDir"
```

## Capture

Open the replay in iRacing, select the race session and pause on the player in cockpit view (session 2, car index 21, camera group 9, camera 1). Keep the simulator and overlay visible. Switch apps between captures, including tray processes. Run only the selected setup. Avoid changing the replay or interacting with the desktop during a measurement.

```powershell
# With all overlay apps closed
python "$scripts/benchmark.py" capture none $series 1 --check
python "$scripts/benchmark.py" capture none $series 1
# After starting just the configured irDashies build
python "$scripts/benchmark.py" capture irdashies $series 1 --check
python "$scripts/benchmark.py" capture irdashies $series 1
```

- Substitute each setup ID for `irdashies`. Use `--check` to verify the simulator, counters, PresentMon and process selection without moving the replay. Run each setup twice, reversing the order on pass 2 and ending with baseline 2. Allow about 14 minutes per setup including the baseline. Do not add a third run to a matched pair.
- The controller seeks to frame 110000, plays at 1×, measures 30–420 seconds and attempts to restore the initial paused frame. The final two seconds let PresentMon drain. Camera changes, timing drift, missing samples and unexpected monitored apps invalidate the run. Investigate failures and move the failed run directory aside before retrying that run. Start a fresh series if the plan changes.
- Keep raw process lists, recordings and local profiles private. Share only requested reports. Do not bundle recordings in a commit.

## Report

Run `python "$scripts/report.py" $root`. [report.py](scripts/report.py) recomputes per-run CSV metrics from the raw logs, including the older `r1-*` and `r2-*` directory format. Keep different series separate. Review `activity.csv` for background spikes and `replay.csv` for continuity.

Report the two-run mean and spread for FPS, 1% and 0.1% lows, CPU, GPU 3D and private working set. Compare FPS with the same series' baseline. Show the sum of display gaps over 25 ms and the longest displayed gap across the pair. Distinguish those from frame submission intervals and avoid attributing individual gaps to an app without evidence. Include build, hardware, actual layout differences and launch conditions. Treat differences smaller than run-to-run variation as inconclusive.

The [original results](../../../site/public/road-atlanta-benchmark-2026-12-20.csv) used a Ryzen 7 9800X3D, RTX 5070 Ti, 7680 × 1440, 60 Hz and uncapped FPS. irDashies and iOverlay showed 11 Standings rows and nine Relative rows. RaceLab showed 13 and seven. Exclude rows marked `in_comparison=no` from that comparison.
