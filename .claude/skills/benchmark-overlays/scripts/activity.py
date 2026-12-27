import collections
import ctypes as c
import os
import time

pdh = c.WinDLL("pdh")
u = c.c_uint32
ptr = c.c_void_p


class Item(c.Structure):
    _fields_ = [("name", c.c_wchar_p), ("status", u), ("value", c.c_double)]


def check(r):
    if r:
        raise RuntimeError(hex(r & 0xFFFFFFFF))


def read(h):
    n = u()
    size = u()
    f = pdh.PdhGetFormattedCounterArrayW
    r = f(h, 0x8200, c.byref(size), c.byref(n), None)
    if (r & 0xFFFFFFFF) != 0x800007D2:
        check(r)
    buf = c.create_string_buffer(size.value)
    check(f(h, 0x8200, c.byref(size), c.byref(n), buf))
    counts = collections.Counter()
    data = {}
    for v in (Item * n.value).from_buffer(buf):
        name = v.name
        counts[name] += 1
        if v.status <= 1:
            data[name + "#" + str(counts[name]) if name[:4] != "pid_" else name] = (
                v.value
            )
    return data


class Activity:
    def __init__(self):
        self.q = ptr()
        check(pdh.PdhOpenQueryW(None, 0, c.byref(self.q)))
        self.hs = []
        for path in [
            r"\Process(*)\ID Process",
            r"\Process(*)\Creating Process ID",
            r"\Process(*)\% Processor Time",
            r"\Process(*)\Working Set - Private",
            r"\Process(*)\Private Bytes",
            r"\GPU Engine(*)\Utilization Percentage",
            r"\GPU Process Memory(*)\Dedicated Usage",
        ]:
            h = ptr()
            check(pdh.PdhAddEnglishCounterW(self.q, path, 0, c.byref(h)))
            self.hs.append(h)
        check(pdh.PdhCollectQueryData(self.q))

    def sample(self):
        for i in range(3):
            try:
                return self._sample_once()
            except RuntimeError as exc:
                if i == 2 or str(exc) not in ("0xc0000bba", "0x800007d2"):
                    raise
                print(
                    "Retrying invalid PDH sample", time.perf_counter(), exc, flush=True
                )
                time.sleep(0.25)

    def _sample_once(self):
        check(pdh.PdhCollectQueryData(self.q))
        ids, parents, cpu, ram, commit, gpu, mem = map(read, self.hs)
        g = collections.Counter()
        m = collections.Counter()
        for k, v in gpu.items():
            if k.endswith("_3D"):
                g[int(k.split("_")[1])] += v
        for k, v in mem.items():
            m[int(k.split("_")[1])] += v
        return [
            (
                int(pid),
                int(parents.get(k, 0)),
                k.split("#")[0],
                round(cpu.get(k, 0) / os.cpu_count(), 4),
                round(ram.get(k, 0) / 1048576, 2),
                round(commit.get(k, 0) / 1048576, 2),
                round(g[pid], 4),
                round(m[pid] / 1048576, 2),
            )
            for k, pid in ids.items()
            if pid
        ]

    def close(self):
        pdh.PdhCloseQuery(self.q)
