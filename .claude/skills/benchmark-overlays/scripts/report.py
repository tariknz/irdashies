"""Rebuild metrics from raw benchmark CSVs. Only matched r1/r2 pairs qualify."""

import argparse
import csv
import json
import math
import re
import statistics
import sys
from collections import Counter
from itertools import groupby
from pathlib import Path

KNOWN_OVERLAYS = {"irdashies", "ioverlay", "racelabapps"}


def load_plan(root):
    plan = json.loads((root / "plan.json").read_text(encoding="utf-8-sig"))
    if (
        not plan["layout"].strip()
        or not plan["environment"].strip()
        or not plan["setups"]
    ):
        raise ValueError("Describe the layout, machine and apps before capturing")
    for key, setup in plan["setups"].items():
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", key) or key == "none":
            raise ValueError(f"Invalid setup id: {key}. The none baseline is implicit.")
        names = setup["processes"]
        if (
            not setup["label"].strip()
            or not setup["layout"].strip()
            or not isinstance(names, list)
            or not names
        ):
            raise ValueError(
                f"Specify label, actual layout and root process names for {key}"
            )
        if any(
            not isinstance(n, str) or not n.strip() or n.lower().endswith(".exe")
            for n in names
        ):
            raise ValueError("Use Windows ProcessName values without .exe")
    return plan


def process_sets(plan, app):
    if plan is None:  # Original Road Atlanta captures used the process name as ID.
        return (set() if app == "none" else {app}), KNOWN_OVERLAYS
    by_app = {
        key: {n.lower() for n in setup["processes"]}
        for key, setup in plan["setups"].items()
    }
    expected = set() if app == "none" else by_app[app]
    return expected, KNOWN_OVERLAYS.union(*by_app.values())


def check_processes(rows, expected, monitored):
    found = {row[2].lower() for row in rows} & monitored
    if found != expected:
        raise ValueError(f"Expected {sorted(expected)}, found {sorted(found)}")
    pids = [pid for pid, _, name, *_ in rows if name.lower() == "iracingsim64dx11"]
    if len(pids) != 1:
        raise ValueError("Expected one iRacingSim64DX11 process")
    return pids[0]


def resource_sample(rows, expected):
    owned = {row[0] for row in rows if row[2].lower() in expected}
    while extra := {pid for pid, parent, *_ in rows if parent in owned} - owned:
        owned.update(extra)
    return [sum(float(row[i]) for row in rows if row[0] in owned) for i in (3, 6, 4)]


def read(path):
    with path.open(encoding="utf8", newline="") as f:
        yield from csv.DictReader(f)


def summarize(folder, metadata):
    replay = list(read(folder / "replay.csv"))
    if (metadata["seconds"], metadata["warm"]) != (420, 30) or not replay:
        raise ValueError(f"Incomplete benchmark {folder}")
    if replay[-1]["cmd"] != "restore":
        raise ValueError(f"Incomplete benchmark {folder}")
    first = next(row for row in replay if row["cmd"] == "play")
    start = int(first["qpc"]) / 1e7 - (int(first["ReplayFrameNum"]) - 110000) / 60

    def measured(qpc):
        return 30 <= int(qpc) / 1e7 - start < 420

    for state in replay:
        if [
            int(state[k])
            for k in ("SessionNum", "CamCarIdx", "CamGroupNumber", "CamCameraNumber")
        ] != [2, 21, 9, 1]:
            raise ValueError("Camera or session changed")
        if measured(state["qpc"]):
            error = (int(state["ReplayFrameNum"]) - 110000) / 60 - (
                int(state["qpc"]) / 1e7 - start
            )
            if int(state["ReplayPlaySpeed"]) != 1 or abs(error) > 0.5:
                raise ValueError("Replay drift during measurement")
    samples = []
    app = metadata["app"]
    expected, monitored = process_sets(metadata.get("plan"), app)
    sim = metadata.get("sim_pid")
    with (folder / "activity.csv").open(encoding="utf8", newline="") as f:
        rows = csv.reader(f)
        next(rows)
        for tick, group in groupby(rows, key=lambda row: row[0]):
            if not measured(tick):
                continue
            sample = [row[1:] for row in group]
            pid = check_processes(sample, expected, monitored)
            if sim is not None and str(sim) != pid:
                raise ValueError("Simulator changed")
            sim = pid
            samples.append(resource_sample(sample, expected))
    if len(samples) < 193:
        raise ValueError("Missing process samples")
    cpu, gpu, ram = (
        map(statistics.mean, zip(*samples)) if app != "none" else (None, None, None)
    )
    frames = list(read(folder / "frames.csv"))
    chain = Counter(row["SWAP_CHAIN_ADDRESS"] for row in frames).most_common(1)[0][0]
    window = [
        r
        for r in frames
        if r["SWAP_CHAIN_ADDRESS"] == chain and measured(r["PRESENT_START_QPC"])
    ]
    times = sorted((float(r["BETWEEN_PRESENTS"]) for r in window), reverse=True)
    gaps = [float(r["BETWEEN_DISPLAY_CHANGE"]) for r in window]
    gaps = [g for g in gaps if math.isfinite(g) and g > 0]
    if (
        not times
        or not gaps
        or not all(math.isfinite(t) and t > 0 for t in times)
        or any(abs(sum(intervals) / 390000 - 1) > 0.003 for intervals in (times, gaps))
    ):
        raise ValueError(f"Incomplete PresentMon capture {folder}")
    n = len(times)

    def fps(fraction):
        return 1000 / statistics.mean(times[: math.ceil(n * fraction)])

    values = dict(
        measured_seconds=390,
        frames=n,
        avg_fps=fps(1),
        **{"1pct_low_fps": fps(0.01), "0.1pct_low_fps": fps(0.001)},
        p99_frame_ms=times[n - math.ceil(0.99 * n)],
        overlay_cpu_pct=cpu,
        overlay_gpu_3d_pct=gpu,
        overlay_private_ram_mib=ram,
        **{"frames_over_16.67ms": sum(t > 1000 / 60 for t in times)},
        frames_over_25ms=sum(t > 25 for t in times),
        max_frame_ms=times[0],
        display_gaps_over_25ms=sum(g > 25 for g in gaps),
        max_display_gap_ms=max(gaps),
    )
    return {
        key: round(value, 3) if isinstance(value, float) else value
        for key, value in values.items()
    }


def report(root):
    plan = load_plan(root) if (root / "plan.json").exists() else None
    files = sorted(root.glob("r[12]-*/result.json"))
    if not files:
        raise ValueError(f"No completed runs under {root}")
    runs = {}
    for file in files:
        meta = json.loads(file.read_text(encoding="utf8"))
        app, tag = meta["app"], meta["tag"]
        if meta.get("plan") != plan:
            raise ValueError(f"Comparison plan changed since {file}")
        if file.parent.name != f"{tag}-{app}":
            raise ValueError(f"Incorrect setup label in {file}")
        setup = plan["setups"].get(app) if plan else None
        label = setup["label"] if setup else app
        runs.setdefault(app, []).append(
            dict(
                setup=label,
                run=int(tag[1:]),
                layout=setup["layout"] if setup else "",
                **summarize(file.parent, meta),
            )
        )
    if "none" not in runs:
        raise ValueError("Include a matching no-overlay baseline")
    if plan and set(runs) != set(plan["setups"]) | {"none"}:
        raise ValueError("Missing planned setups")
    for app, pair in runs.items():
        if len(pair) != 2 or pair[0]["setup"] != pair[1]["setup"]:
            raise ValueError(f"Expected two matching runs for {app}")
    rows = [r for pair in runs.values() for r in pair]
    writer = csv.DictWriter(sys.stdout, fieldnames=rows[0].keys())
    writer.writeheader()
    writer.writerows(rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    report(parser.parse_args().directory)
