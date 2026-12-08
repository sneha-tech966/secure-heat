"""Supervised anomaly classifier (Random Forest + isotonic probability calibration) and the cross-sensor features it can use.

Two models are trained so the value of cross-sensor context is measurable (and so the service degrades gracefully):
  local     uses only the sensor's own features
  regional  additionally sees how the OTHER stations deviate at the same time (median of neighbours' deviations)
A real weather front moves every station; a spoofed or drifting sensor moves alone. That difference is what `lone_*` encodes.
"""
from __future__ import annotations
import warnings
import numpy as np
import pandas as pd
from .preprocessing import FEATURE_SETS, RAW, build_features, repeat_runs

NBR_DEVS = ["temp_dev", "hum_dev", "pres_dev", "wind_dev"]
NBR_COLS = [f"nbr_{c}" for c in NBR_DEVS]
LONE_COLS = [f"lone_{c}" for c in NBR_DEVS]
LOCAL_FEATURES = FEATURE_SETS["compact"] + RAW + ["repeat_run"]
REGIONAL_FEATURES = LOCAL_FEATURES + NBR_COLS + LONE_COLS


def neighbour_devs(df: pd.DataFrame, feats: pd.DataFrame) -> pd.DataFrame:
    """Leave-one-out median of the other stations' deviations at the SAME timestamp (batch version). NaN where no neighbour reported."""
    ts = pd.to_datetime(df["timestamp"]).values; sid = df["sensor_id"].values; out = pd.DataFrame(index=df.index)
    for c in NBR_DEVS:
        piv = pd.DataFrame({"ts": ts, "sid": sid, "v": feats[c].values}).pivot(index="ts", columns="sid", values="v")
        arr = piv.values; med = np.full(arr.shape, np.nan)
        for j in range(arr.shape[1]):
            with warnings.catch_warnings():
                warnings.simplefilter("ignore"); med[:, j] = np.nanmedian(np.delete(arr, j, axis=1), axis=1)
        out[f"nbr_{c}"] = med[piv.index.get_indexer(ts), piv.columns.get_indexer(sid)]
    return out


def with_cross_features(feats: pd.DataFrame, nbr: pd.DataFrame) -> pd.DataFrame:
    """Append neighbour medians and the sensor-vs-network residuals (`lone_*`). Missing neighbours -> 0 (callers must not use the regional model then)."""
    f = feats.copy()
    for c in NBR_DEVS:
        f[f"nbr_{c}"] = nbr[f"nbr_{c}"].fillna(0.0).values; f[f"lone_{c}"] = f[c].values - f[f"nbr_{c}"].values
    return f


def build_supervised_features(df: pd.DataFrame, baselines: dict) -> pd.DataFrame:
    """All candidate columns for both models (batch/offline path)."""
    f = build_features(df, baselines, FEATURE_SETS["compact"]).copy()
    for c in RAW: f[c] = df[c].values
    f["repeat_run"] = repeat_runs(df).values
    return with_cross_features(f, neighbour_devs(df, f))


def corroborated(dev: np.ndarray, nbr: np.ndarray, min_abs: float = 2.0, ratio: float = 0.5) -> np.ndarray:
    """True where the sensor's LARGEST deviation is shared by its neighbours (same sign, at least `ratio` of the magnitude):
    the signature of real regional weather. dev / nbr: arrays of shape (n, 4) in NBR_DEVS order."""
    dev = np.atleast_2d(dev); nbr = np.atleast_2d(nbr); idx = np.arange(len(dev)); j = np.argmax(np.abs(dev), axis=1)
    d, nb = dev[idx, j], nbr[idx, j]
    return (np.abs(d) >= min_abs) & (np.sign(nb) == np.sign(d)) & (np.abs(nb) >= ratio * np.abs(d))
