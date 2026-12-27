import ctypes as c
import os
import re
import struct
from pathlib import Path

sdk = Path(os.environ["ProgramFiles"]) / "Intel/PresentMon/SDK"
pm = c.CDLL(str(sdk / "PresentMonAPI2Loader.dll"))
hdr = (sdk / "PresentMonAPI.h").read_text(encoding="utf8")


def values(prefix):
    src = re.sub("//.*", "", hdr).split("enum PM_" + prefix)[1].split("}")[0]
    return re.findall("PM_" + prefix + "_([A-Z0-9_]+)", src)


metrics = values("METRIC")
statuses = values("STATUS")


class Entry(c.Structure):
    _fields_ = [
        ("metric", c.c_int),
        ("stat", c.c_int),
        ("device", c.c_uint),
        ("index", c.c_uint),
        ("offset", c.c_ulonglong),
        ("size", c.c_ulonglong),
    ]


def run(f, *args):
    err = f(*args)
    if err:
        raise RuntimeError(
            (f.__name__, err, statuses[err] if 0 <= err < len(statuses) else "?")
        )


fields = {
    "SWAP_CHAIN_ADDRESS": "Q",
    "PRESENT_START_QPC": "Q",
    "BETWEEN_PRESENTS": "d",
    "BETWEEN_DISPLAY_CHANGE": "d",
    "PRESENT_MODE": "i",
    "GPU_BUSY": "d",
    "CPU_START_QPC": "Q",
    "CPU_FRAME_TIME": "d",
}


class Capture:
    def __init__(self, pid):
        self.pid = pid
        self.s = c.c_void_p()
        self.q = c.c_void_p()
        run(pm.pmOpenSession, c.byref(self.s))
        run(pm.pmStartTrackingProcess, self.s, pid)
        self.e = (Entry * len(fields))(*(Entry(metrics.index(k)) for k in fields))
        size = c.c_uint()
        run(
            pm.pmRegisterFrameQuery,
            self.s,
            c.byref(self.q),
            self.e,
            c.c_uint64(len(fields)),
            c.byref(size),
        )
        self.size = size.value
        self.buf = c.create_string_buffer(2048 * self.size)
        self.fmt = [
            (e.offset, struct.Struct("<" + t)) for e, t in zip(self.e, fields.values())
        ]
        if any(
            e.size != s.size or e.offset + e.size > self.size
            for e, (_, s) in zip(self.e, self.fmt)
        ):
            self.close()
            raise RuntimeError(
                "Unexpected PresentMon frame layout. Check the SDK version."
            )

    def read(self):
        count = c.c_uint(2048)
        run(pm.pmConsumeFrames, self.q, self.pid, self.buf, c.byref(count))
        return [
            tuple(s.unpack_from(self.buf, i * self.size + k)[0] for k, s in self.fmt)
            for i in range(count.value)
        ]

    def close(self):
        pm.pmFreeFrameQuery(self.q)
        pm.pmStopTrackingProcess(self.s, self.pid)
        pm.pmCloseSession(self.s)
