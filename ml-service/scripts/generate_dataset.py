"""Generate a SYNTHETIC weather-station dataset (NOT real meteorological data).

5 stations x 30 days x 10-minute interval, with REGIONAL weather fronts (normal, shared by all stations). Time-ordered split: 0-50% clean train, 50-70% validation, 70-100% test;
val and test contain labelled injected anomalies (one event per 120-row slot).
Usage: python scripts/generate_dataset.py [--seed 42]
"""
import argparse, json, pathlib
import numpy as np, pandas as pd

SENSORS = {"WS-001": (24, 3, 1012), "WS-002": (21, 4, 1009), "WS-003": (27, 2, 1014),
           "WS-004": (18, 5, 1005), "WS-005": (25, 3, 1011)}
DAYS, STEP_MIN = 30, 10
ATYPES = ["temp_spike", "humidity_inconsistent", "out_of_range", "pressure_jump",
          "repeated_readings", "wind_spike", "sensor_drift", "multi_variable"]
COLS7 = ["temperature", "humidity", "pressure", "wind_speed", "wind_direction", "rainfall", "solar_radiation"]


def ar1(n, phi, sigma, rng):
    x = np.zeros(n)
    for i in range(1, n):
        x[i] = phi * x[i - 1] + rng.normal(0, sigma)
    return x


def gen_sensor(sid, base_t, amp, base_p, rng):
    n = DAYS * 24 * 60 // STEP_MIN
    ts = pd.date_range("2026-01-01", periods=n, freq=f"{STEP_MIN}min")
    hr = ts.hour.values + ts.minute.values / 60
    day = np.sin((hr - 9) / 24 * 2 * np.pi)
    temp = base_t + amp * 2 * day + ar1(n, 0.98, 0.15, rng)
    hum = np.clip(65 - 3.0 * (temp - base_t) + ar1(n, 0.97, 0.8, rng), 15, 99)
    pres = base_p + 1.2 * np.sin(hr / 12 * 2 * np.pi) + ar1(n, 0.995, 0.12, rng)
    wind = np.clip(4 + 2.5 * np.maximum(day, 0) + ar1(n, 0.95, 0.6, rng), 0, None)
    wdir = (180 + np.cumsum(rng.normal(0, 4, n))) % 360
    cloud = np.clip(0.75 + ar1(n, 0.99, 0.04, rng), 0.15, 1)
    solar = np.clip(900 * np.sin((hr - 6) / 12 * np.pi), 0, None) * (hr > 6) * (hr < 18) * cloud
    rain = np.zeros(n)
    for s in rng.choice(n, size=18, replace=False):
        L = int(rng.integers(3, 18)); e = min(s + L, n)
        rain[s:e] = np.abs(rng.normal(1.5, 0.8, e - s))
        hum[s:e] = np.clip(hum[s:e] + 12, 0, 99); solar[s:e] *= 0.3
    df = pd.DataFrame(dict(sensor_id=sid, timestamp=ts, temperature=temp.round(2), humidity=hum.round(1),
                           pressure=pres.round(2), wind_speed=wind.round(2), wind_direction=wdir.round(0),
                           rainfall=rain.round(2), solar_radiation=solar.round(0)))
    df["is_anomaly"], df["anomaly_type"] = 0, "normal"
    return df


FRONT_LEN = 18


def apply_front(df, p, front_seed, sensor_idx):
    """A REGIONAL weather front: the same shape hits every station at the same time (label stays NORMAL, type 'regional_front').
    Per station it looks alarming (temperature and pressure drop, wind rises) but it is real weather, and neighbours agree."""
    g = np.random.default_rng(front_seed)
    a_t, a_p, a_w, a_h = g.uniform(4, 8), g.uniform(6, 11), g.uniform(6, 12), g.uniform(8, 15)
    scale = g.uniform(0.8, 1.2, size=len(SENSORS))[sensor_idx]
    bump = np.sin(np.linspace(0, np.pi, FRONT_LEN)) ** 2 * scale; sl = df.index[p:p + FRONT_LEN]
    df.loc[sl, "temperature"] -= a_t * bump; df.loc[sl, "pressure"] -= a_p * bump; df.loc[sl, "wind_speed"] += a_w * bump
    df.loc[sl, "humidity"] = np.clip(df.loc[sl, "humidity"] + a_h * bump, 0, 99); df.loc[sl, "anomaly_type"] = "regional_front"


def inject(df, rng, lo, hi, offset, seg_seed, sensor_idx):
    """Place one labelled event per 120-row slot inside rows [lo*n, hi*n); event types rotate from a random offset."""
    n = len(df); a, b, k = int(n * lo), int(n * hi), offset
    for j, s0 in enumerate(range(a, b - 120, 120)):
        if j % 4 == 3:                                   # every 4th slot is a regional front shared by all stations
            apply_front(df, s0 + 20, seg_seed * 100 + j, sensor_idx); continue
        p = s0 + int(rng.integers(0, 16)); t = ATYPES[k % len(ATYPES)]; k += 1
        def lab(x, y): df.loc[df.index[x:y], ["is_anomaly", "anomaly_type"]] = [1, t]
        if t == "temp_spike":
            L = int(rng.integers(1, 4)); df.loc[df.index[p:p+L], "temperature"] += rng.uniform(14, 24); lab(p, p+L)
        elif t == "humidity_inconsistent":
            L = int(rng.integers(2, 6)); df.loc[df.index[p:p+L], "humidity"] = rng.choice([8, 98]) + rng.normal(0, 1); lab(p, p+L)
        elif t == "out_of_range":
            col, val = [("temperature", 85), ("humidity", 150), ("pressure", 540), ("wind_speed", -12)][int(rng.integers(0, 4))]
            df.loc[df.index[p], col] = val; lab(p, p+1)
        elif t == "pressure_jump":
            L = int(rng.integers(2, 5)); df.loc[df.index[p:p+L], "pressure"] += rng.choice([-1, 1]) * rng.uniform(22, 35); lab(p, p+L)
        elif t == "repeated_readings":
            L = int(rng.integers(8, 14)); df.loc[df.index[p:p+L], COLS7] = df.loc[df.index[p], COLS7].values; lab(p+1, p+L)
        elif t == "wind_spike":
            L = int(rng.integers(1, 4)); df.loc[df.index[p:p+L], "wind_speed"] += rng.uniform(28, 45); lab(p, p+L)
        elif t == "sensor_drift":
            L = int(rng.integers(60, 100)); ramp = np.linspace(0, rng.uniform(9, 14), L); sl = df.index[p:p+L]
            df.loc[sl, "temperature"] += ramp; df.loc[sl, "humidity"] -= ramp * 2.5
            lab(p + L // 2, p + L)          # only the clearly-drifted second half is labelled anomalous
        elif t == "multi_variable":
            L = int(rng.integers(2, 5)); sl = df.index[p:p+L]
            df.loc[sl, "temperature"] -= 12; df.loc[sl, "solar_radiation"] += 650
            df.loc[sl, "pressure"] -= 14; df.loc[sl, "wind_speed"] += 15; lab(p, p+L)
    df["humidity"] = df["humidity"].round(1)
    return df


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--seed", type=int, default=42); ap.add_argument("--supervised-train", action="store_true", help="write data/sup_train.csv: a separate, fully labelled training set (different random realisation)")
    a = ap.parse_args()
    out = pathlib.Path(__file__).resolve().parents[1] / "data"; out.mkdir(exist_ok=True)
    if a.supervised_train:      # labelled anomalies and fronts across the WHOLE period; independent noise, so the test split stays unseen
        rng = np.random.default_rng(a.seed + 1000); parts = []
        for si, (s_, v) in enumerate(SENSORS.items()):
            d = gen_sensor(s_, *v, rng); parts.append(inject(d, rng, 0.0, 1.0, int(rng.integers(0, 8)), 3, si))
        sup = pd.concat(parts, ignore_index=True); sup.to_csv(out / "sup_train.csv", index=False)
        print(json.dumps(dict(file="sup_train.csv", rows=len(sup), anomalous_rows=int(sup.is_anomaly.sum()), front_rows=int((sup.anomaly_type == "regional_front").sum()), by_type=sup[sup.is_anomaly == 1].anomaly_type.value_counts().to_dict()), indent=1)); raise SystemExit(0)
    rng = np.random.default_rng(a.seed)
    tr, va, te = [], [], []
    for si, (s, v) in enumerate(SENSORS.items()):
        df = gen_sensor(s, *v, rng); off = int(rng.integers(0, 8)); n0 = len(df)
        for frac, fid in ((0.18, 1), (0.38, 2)): apply_front(df, int(n0 * frac), 9000 + fid, si)     # two fronts in the clean training period
        df = inject(df, rng, 0.5, 0.7, off, 1, si); df = inject(df, rng, 0.7, 1.0, off + 3, 2, si)
        n = len(df); tr.append(df.iloc[:int(.5 * n)]); va.append(df.iloc[int(.5 * n):int(.7 * n)]); te.append(df.iloc[int(.7 * n):])
    tr, va, te = [pd.concat(x, ignore_index=True) for x in (tr, va, te)]
    for name, d in [("train", tr), ("val", va), ("test", te)]:
        d.to_csv(out / f"{name}.csv", index=False)
    counts = lambda d: d.anomaly_type.value_counts().to_dict()
    meta = dict(synthetic=True, note="Synthetic data, NOT real meteorological observations.", seed=a.seed,
                version=f"synthetic-v3-seed{a.seed}",
                splits=dict(train=dict(rows=len(tr), anomalies=int(tr.is_anomaly.sum()), purpose="clean; fit + calibrate"),
                            val=dict(rows=len(va), anomalies=int(va.is_anomaly.sum()), by_type=counts(va), purpose="model selection only"),
                            test=dict(rows=len(te), anomalies=int(te.is_anomaly.sum()), by_type=counts(te), purpose="final report only")))
    (out / "dataset_meta.json").write_text(json.dumps(meta, indent=2)); print(json.dumps(meta, indent=2))
