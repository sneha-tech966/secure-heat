"""CUSUM drift detector. Accumulates small, persistent deviations that a point-anomaly model ignores.

Input is a standardised residual z per variable. When neighbours are available the residual is the sensor's deviation MINUS the
neighbours' median deviation, so a regional weather front (which moves everyone) cancels out and only a sensor-specific drift remains.
S+ and S- are one-sided cumulative sums; the alarm stays active while a sum exceeds h and clears by itself once readings recover.
"""
from __future__ import annotations
import numpy as np

DRIFT_COLS = ("temp_dev", "hum_dev", "pres_dev")


class CusumDrift:
    def __init__(self, k: float = 0.5, h: float = 5.0, clip: float = 4.0, cap_factor: float = 1.25):
        self.k, self.h, self.clip, self.cap = k, h, clip, cap_factor * h
        self.state: dict[str, dict[str, list[float]]] = {}

    def update(self, sensor: str, residuals: dict[str, float]) -> list[dict]:
        st = self.state.setdefault(sensor, {c: [0.0, 0.0] for c in DRIFT_COLS}); alarms = []
        for c in DRIFT_COLS:
            z = float(np.clip(residuals.get(c, 0.0), -self.clip, self.clip))     # clipping: one spike cannot trigger a drift alarm
            sp, sn = st[c]
            sp = min(self.cap, max(0.0, sp + z - self.k)); sn = min(self.cap, max(0.0, sn - z - self.k)); st[c] = [sp, sn]
            if sp > self.h: alarms.append(dict(variable=c, direction="up", score=sp))
            if sn > self.h: alarms.append(dict(variable=c, direction="down", score=sn))
        return alarms

    def reset(self, sensor: str | None = None) -> None:
        self.state.pop(sensor, None) if sensor else self.state.clear()


def run_offline(sensor_ids, residuals: dict[str, np.ndarray], k: float, h: float) -> np.ndarray:
    """Sequentially apply the detector to time-ordered rows (batch evaluation). Returns a boolean alarm per row."""
    det = CusumDrift(k, h); n = len(sensor_ids); out = np.zeros(n, dtype=bool)
    for i in range(n):
        out[i] = bool(det.update(sensor_ids[i], {c: residuals[c][i] for c in DRIFT_COLS}))
    return out
