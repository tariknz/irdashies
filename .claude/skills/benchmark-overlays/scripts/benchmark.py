"""Measure one setup at a time, with the actual simulator and packaged overlays."""

import argparse
import csv
import ctypes
import hashlib
import json
import subprocess
import time
from contextlib import closing, contextmanager
from pathlib import Path

from report import check_processes, load_plan, process_sets, summarize

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
BASE = ROOT / "perf-results" / "road-atlanta"
PRESET = HERE.parent / "assets/dashboard.json"
DIGESTS = {
    ".rpy": "1ccfa78f8b234cb26872bc98ef34aa6c598f7f5985452bde4f9a4b0abb7743ef",
    ".irdt": "b10c21f5395f7f22095c23d19e27bd4d7068a3ab18be11185d2c8000b84804ba",
}


def verify(path):
    with path.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    if digest != DIGESTS.get(path.suffix.lower()):
        raise ValueError(f"Wrong benchmark file or incomplete download: {path}")
    print(f"Verified {path.name} {digest}")


def profile(directory, layout):
    dashboard = json.loads(layout.read_text(encoding="utf-8-sig"))
    if not any(w["enabled"] for w in dashboard["widgets"]):
        raise ValueError("Enable the target widgets in the dashboard first")
    # The app appends missing widgets with their default enabled state.
    configured = {w["id"] for w in dashboard["widgets"]}
    for item in json.loads(PRESET.read_text(encoding="utf8"))["widgets"]:
        if item["id"] not in configured:
            dashboard["widgets"].append({"id": item["id"], "enabled": False})
    dashboard["generalSettings"].update(
        enableAutoStart=False, enableNetworkAccess=False, enableWebServer=False
    )
    directory.mkdir(parents=True, exist_ok=False)
    now = int(time.time() * 1000)
    config = {
        "profiles": {
            "default": {
                "id": "default",
                "name": "Default",
                "createdAt": now,
                "lastModified": now,
            }
        },
        "currentProfile": "default",
        "dashboards": {"default": dashboard},
        "trayNotificationShown": True,
        "referenceLapsCleared_2026_5": True,
    }
    (directory / "config.json").write_text(json.dumps(config), encoding="utf8")
    print(f'--user-data-dir="{directory.resolve()}"')


@contextmanager
def controller():
    with subprocess.Popen(
        ["node", str(HERE / "replay.cjs")],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as proc:

        def command(cmd):
            proc.stdin.write(cmd + "\n")
            proc.stdin.flush()
            for line in proc.stdout:
                if line.startswith("DATA"):
                    state = json.loads(line[4:])
                    return {
                        **state,
                        "cmd": cmd.split()[0],
                        "qpc": time.perf_counter_ns() // 100,
                    }
            raise RuntimeError("Replay controller stopped")

        try:
            yield command
        finally:
            proc.stdin.close()


def save(path, header, rows):
    with path.open("x", newline="", encoding="utf8") as f:
        writer = csv.writer(f)
        writer.writerow(header)
        writer.writerows(rows)


def run(args):
    root = BASE / args.series
    plan = load_plan(root)
    if args.app != "none" and args.app not in plan["setups"]:
        raise ValueError("Choose a setup from plan.json or none")
    expected, monitored = process_sets(plan, args.app)
    for file in root.glob("r[12]-*/result.json"):
        if json.loads(file.read_text(encoding="utf8"))["plan"] != plan:
            raise ValueError(
                "Plan changed. Start a new series to keep comparisons consistent."
            )
    from activity import Activity
    from pm import Capture, fields

    frequency = ctypes.c_longlong()
    if (
        not ctypes.windll.kernel32.QueryPerformanceFrequency(ctypes.byref(frequency))
        or frequency.value != 10_000_000
    ):
        raise RuntimeError("This PresentMon clock alignment requires 10 MHz QPC")
    folder = root / f"r{args.run}-{args.app}"
    if folder.exists() and not args.check:
        raise FileExistsError(
            f"Keep existing results. Use a fresh series or run number: {folder}"
        )
    activity, frames, replay = [], [], []
    with closing(Activity()) as counters, controller() as command:
        initial = command("check")
        if initial["ReplayPlaySpeed"] != 0:
            raise RuntimeError("Pause the replay in the race before starting")
        time.sleep(0.5)
        pid = check_processes(counters.sample(), expected, monitored)

        def log():
            tick = time.perf_counter_ns() // 100
            rows = counters.sample()
            if check_processes(rows, expected, monitored) != pid:
                raise RuntimeError("Simulator restarted")
            activity.extend((tick, *r) for r in rows)

        with closing(Capture(pid)) as cap:
            if args.check:
                print("Ready", pid, initial)
                return
            folder.mkdir(parents=True, exist_ok=False)
            replay.append(initial)
            try:
                replay.append(command("seek"))
                for _ in range(10):
                    time.sleep(0.2)
                    cap.read()
                log()
                first = command("play")
                replay.append(first)
                start = first["qpc"] / 1e7 - (first["ReplayFrameNum"] - 110000) / 60
                next_log = start + 2
                print("Running", folder, flush=True)
                while time.perf_counter() - start < 422:
                    time.sleep(0.2)
                    frames.extend(cap.read())
                    if time.perf_counter() >= next_log:
                        state = command("check")
                        replay.append(state)
                        log()
                        error = (state["ReplayFrameNum"] - 110000) / 60 - (
                            state["qpc"] / 1e7 - start
                        )
                        if state["ReplayPlaySpeed"] != 1 or abs(error) > 0.5:
                            raise RuntimeError(
                                f"Replay interrupted or drifted: {error:.3f}s"
                            )
                        next_log += 2
            finally:
                restore = f"restore {initial['ReplayFrameNum']}"
                try:
                    replay.append(command(restore))
                except (BrokenPipeError, RuntimeError):
                    # A failed SDK check can terminate the original controller.
                    with controller() as retry:
                        replay.append(retry(restore))
    save(folder / "replay.csv", replay[0].keys(), (r.values() for r in replay))
    save(folder / "frames.csv", fields, frames)
    save(
        folder / "activity.csv",
        [
            "qpc",
            "pid",
            "parent",
            "process",
            "cpu_pct",
            "private_working_set_mib",
            "private_commit_mib",
            "gpu_3d_pct",
            "dedicated_gpu_mib",
        ],
        activity,
    )
    metadata = {
        "app": args.app,
        "tag": f"r{args.run}",
        "plan": plan,
        "sim_pid": pid,
        "seconds": 420,
        "warm": 30,
    }
    metrics = summarize(folder, metadata)
    (folder / "result.json").write_text(
        json.dumps({**metadata, **metrics}, indent=2), encoding="utf8"
    )
    print(json.dumps(metrics, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmds = parser.add_subparsers(dest="command", required=True)
    cmds.add_parser("verify").add_argument("file", type=Path, nargs="+")
    init = cmds.add_parser("profile")
    init.add_argument("directory", type=Path)
    init.add_argument("--layout", type=Path, default=PRESET)
    capture = cmds.add_parser("capture")
    capture.add_argument("app", help="Setup ID in plan.json or none for the baseline")
    capture.add_argument(
        "series", help="Fresh subdirectory name under perf-results/road-atlanta"
    )
    capture.add_argument("run", type=int, choices=[1, 2])
    capture.add_argument(
        "--check", action="store_true", help="Check readiness without moving the replay"
    )
    args = parser.parse_args()
    if args.command == "verify":
        for path in args.file:
            verify(path)
    elif args.command == "profile":
        profile(args.directory, args.layout)
    else:
        if not args.series.replace("-", "").replace("_", "").isalnum():
            parser.error("Use letters, digits, hyphens or underscores in series")
        run(args)


if __name__ == "__main__":
    main()
