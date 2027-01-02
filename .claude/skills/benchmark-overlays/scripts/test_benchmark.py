import csv
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from benchmark import profile, save
from report import check_processes, load_plan, process_sets, report, resource_sample


class BenchmarkTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.plan = {
            "environment": "Test",
            "layout": "Radar only",
            "setups": {
                "custom": {
                    "label": "Custom overlay v1",
                    "layout": "Radar, 300px",
                    "processes": ["OtherHUD", "OtherService"],
                }
            },
        }
        (self.root / "plan.json").write_text(json.dumps(self.plan))

    def test_custom_profile_is_isolated(self):
        layout = self.root / "layout.json"
        dashboard = {
            "generalSettings": {"enableWebServer": True},
            "widgets": [{"id": "radar", "enabled": True, "layout": {"x": 25}}],
        }
        layout.write_text(json.dumps(dashboard))
        dest = self.root / "isolated"
        profile(dest, layout)
        actual = json.loads((dest / "config.json").read_text())["dashboards"]["default"]
        self.assertEqual(
            [w for w in actual["widgets"] if w["enabled"]], dashboard["widgets"]
        )
        self.assertIn("standings", [w["id"] for w in actual["widgets"]])
        self.assertFalse(actual["generalSettings"]["enableWebServer"])
        self.assertTrue(
            json.loads(layout.read_text())["generalSettings"]["enableWebServer"]
        )
        with self.assertRaises(FileExistsError):
            profile(dest, layout)

    def test_isolation_and_child_accounting(self):
        expected, monitored = process_sets(load_plan(self.root), "custom")
        rows = [
            (33, 0, "iRacingSim64DX11", 10, 20, 0, 30),
            (44, 0, "OtherHUD", 1, 2, 0, 3),
            (45, 44, "helper", 2, 4, 0, 6),
            (46, 45, "worker", 3, 6, 0, 9),
            (47, 0, "otherservice", 4, 8, 0, 12),
        ]
        self.assertEqual(check_processes(rows, expected, monitored), 33)
        self.assertEqual(resource_sample(rows, expected), [10, 30, 20])
        for sample in (rows[:-1], rows + [(48, 0, "irDashies")]):
            with self.assertRaises(ValueError):
                check_processes(sample, expected, monitored)
        with self.assertRaises(ValueError):
            check_processes(rows, *process_sets(self.plan, "none"))

    def make_capture(self, setup, tag):
        folder = self.root / f"{tag}-{setup}"
        folder.mkdir()
        meta = {
            "app": setup,
            "tag": tag,
            "plan": self.plan,
            "seconds": 420,
            "warm": 30,
            "sim_pid": 77,
        }
        (folder / "result.json").write_text(json.dumps(meta))
        save(
            folder / "replay.csv",
            [
                "cmd",
                "qpc",
                "SessionNum",
                "CamCarIdx",
                "CamGroupNumber",
                "CamCameraNumber",
                "ReplayFrameNum",
                "ReplayPlaySpeed",
            ],
            [
                ("play", 0, 2, 21, 9, 1, 110000, 1),
                ("restore", 4240000000, 2, 21, 9, 1, 137609, 0),
            ],
        )
        rows = []
        for t in range(30, 420, 2):
            tick = t * 10000000
            rows.append((tick, 77, 0, "iRacingSim64DX11", 1, 2, 0, 3))
            if setup != "none":
                rows.extend(
                    [
                        (tick, 88, 0, "OtherHUD", 1, 2, 0, 3),
                        (tick, 89, 0, "OtherService", 2, 4, 0, 6),
                    ]
                )
        save(
            folder / "activity.csv",
            ["qpc", "pid", "parent", "process", "cpu", "ram", "commit", "gpu"],
            rows,
        )
        save(
            folder / "frames.csv",
            [
                "SWAP_CHAIN_ADDRESS",
                "PRESENT_START_QPC",
                "BETWEEN_PRESENTS",
                "BETWEEN_DISPLAY_CHANGE",
            ],
            ((1, i * 200000, 20, 30 if i == 2000 else 20) for i in range(21001)),
        )

    def test_report_requires_matched_pairs_and_excludes_warmup(self):
        for key in ["none", "custom"]:
            self.make_capture(key, "r1")
        with self.assertRaises(ValueError):
            report(self.root)
        for key in ["none", "custom"]:
            self.make_capture(key, "r2")
        output = io.StringIO()
        with redirect_stdout(output):
            report(self.root)
        rows = list(csv.DictReader(io.StringIO(output.getvalue())))
        self.assertEqual(len(rows), 4)
        self.assertEqual({r["frames"] for r in rows}, {"19500"})
        self.assertEqual({r["display_gaps_over_25ms"] for r in rows}, {"1"})
        self.assertEqual(
            {float(r["overlay_cpu_pct"]) for r in rows if r["setup"] != "none"}, {3}
        )
        self.plan["layout"] = "Changed"
        (self.root / "plan.json").write_text(json.dumps(self.plan))
        with self.assertRaisesRegex(ValueError, "plan changed"):
            report(self.root)


if __name__ == "__main__":
    unittest.main()
