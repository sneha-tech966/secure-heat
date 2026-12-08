"""Loads the trained models once at startup and scores single readings.

Signals combined per reading
  * Isolation Forest percentile score (unsupervised; trained on clean data only)
  * supervised Random Forest probability (calibrated; `regional` model when >=2 neighbours reported recently, else `local`)
  * cross-sensor context: do the OTHER stations show the same shift? (regional weather vs a single sensor)
  * CUSUM drift advisory (label-free; accumulates small persistent deviations)
  * rule engine (physical limits, sudden change, repeated readings)
The backend makes the final decision; this module only reports the evidence (and an explanation).

State: per-sensor deques. `recent` = last raw readings (rules, repeat count); `trusted` = last readings that nothing flagged (delta features, so a
short attack cannot shift its own baseline). Anti-lockout: if the newest trusted reading is older than TRUSTED_MAX_AGE_MIN the delta features fall back
to `recent`. `_latest` = most recent deviations per sensor, used as the neighbour context for the others.
"""
from __future__ import annotations
import datetime as dt
import json
import math
import os
import threading
from collections import defaultdict, deque
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from .drift import CusumDrift
from .preprocessing import ALL_FEATURES, DELTA_COLS, build_features
from .rules import FIELDS, RuleConfig, evaluate_rules
from .supervised import LOCAL_FEATURES, NBR_COLS, NBR_DEVS, REGIONAL_FEATURES, corroborated

HUMAN = {"temp_dev": "temperature", "hum_dev": "humidity", "pres_dev": "pressure", "wind_dev": "wind speed", "solar_dev": "solar radiation"}
HUMAN_D = {"d_temperature": "temperature", "d_humidity": "humidity", "d_pressure": "pressure", "d_wind_speed": "wind speed"}
NOTE = "A statistical anomaly is not by itself evidence of tampering; unusual but real weather can trigger it."


class ModelNotLoaded(RuntimeError):
    pass


def _rule(rule, category, severity, message):
    return dict(rule=rule, category=category, severity=severity, hard=False, message=message)


class AnomalyDetector:
    def __init__(self, model_path, flag_pct: float = 0.99, quarantine_pct: float = 0.999, history_len: int = 24,
                 trusted_max_age_min: float | None = None, supervised_path=None, drift_config_path=None,
                 cross_window_seconds: float | None = None, enable_supervised: bool | None = None, enable_drift: bool | None = None):
        self.model_path, self.flag_pct, self.quarantine_pct = Path(model_path), flag_pct, quarantine_pct
        base = self.model_path.parent
        self.supervised_path = Path(supervised_path or os.getenv("SUPERVISED_MODEL_PATH", base / "supervised.joblib"))
        self.drift_config_path = Path(drift_config_path or os.getenv("DRIFT_CONFIG_PATH", base / "drift_config.json"))
        self.trusted_max_age = pd.Timedelta(minutes=trusted_max_age_min if trusted_max_age_min is not None else float(os.getenv("TRUSTED_MAX_AGE_MIN", 60)))
        self.cross_window = pd.Timedelta(seconds=cross_window_seconds if cross_window_seconds is not None else float(os.getenv("CROSS_WINDOW_SECONDS", 900)))
        flag = lambda name, arg: arg if arg is not None else os.getenv(name, "true").lower() == "true"
        self.enable_supervised, self.enable_drift = flag("ENABLE_SUPERVISED", enable_supervised), flag("DRIFT_DETECTION", enable_drift)
        self.sup_flag, self.sup_quarantine = float(os.getenv("SUPERVISED_FLAG_THRESHOLD", 0.5)), float(os.getenv("SUPERVISED_QUARANTINE_THRESHOLD", 0.9))
        self.bundle, self.error, self.supervised, self.supervised_error = None, None, None, None
        self.drift_cfg = dict(k=3.0, h=20.0, residual="plain"); self.cusum = CusumDrift(3.0, 20.0)
        self.rule_cfg = RuleConfig()
        self._recent = defaultdict(lambda: deque(maxlen=history_len))
        self._trusted = defaultdict(lambda: deque(maxlen=history_len))
        self._latest: dict[str, tuple[pd.Timestamp, dict]] = {}
        self._lock = threading.Lock()
        self.load()

    @property
    def loaded(self) -> bool:
        return self.bundle is not None

    def load(self) -> bool:
        try:
            b = joblib.load(self.model_path)
            b["flag_raw"] = float(np.quantile(b["calib_scores"], self.flag_pct))
            b["quarantine_raw"] = float(np.quantile(b["calib_scores"], self.quarantine_pct))
            self.bundle, self.error = b, None
        except FileNotFoundError:
            self.bundle, self.error = None, f"model file not found: {self.model_path}"
        except Exception as e:                       # corrupt / incompatible artifact
            self.bundle, self.error = None, f"model failed to load: {type(e).__name__}"
        self.supervised, self.supervised_error = None, None                  # the supervised model is OPTIONAL: its absence degrades, never breaks
        if self.enable_supervised:
            try: self.supervised = joblib.load(self.supervised_path)
            except FileNotFoundError: self.supervised_error = f"supervised model not found: {self.supervised_path}"
            except Exception as e: self.supervised_error = f"supervised model failed to load: {type(e).__name__}"
        try:
            self.drift_cfg = {**self.drift_cfg, **json.loads(self.drift_config_path.read_text())}
            self.cusum = CusumDrift(float(self.drift_cfg["k"]), float(self.drift_cfg["h"]))
        except (FileNotFoundError, ValueError, KeyError):
            pass                                                              # defaults (k=3, h=20)
        return self.loaded

    # ------------------------------------------------------------------
    @staticmethod
    def validate(reading: dict) -> dict:
        clean = {}
        for f in FIELDS:
            if f not in reading or reading[f] is None:
                raise ValueError(f"missing field: {f}")
            try:
                v = float(reading[f])
            except (TypeError, ValueError):
                raise ValueError(f"field {f} must be numeric")
            if not math.isfinite(v):
                raise ValueError(f"field {f} must be finite")
            clean[f] = v
        return clean

    def _features(self, sensor_id, reading, ts, trusted):
        rows, n = [], len(trusted)
        for i, h in enumerate(trusted):
            hts = h.get("timestamp") or (ts - dt.timedelta(minutes=10 * (n - i)))
            rows.append({**{f: h[f] for f in FIELDS}, "sensor_id": sensor_id, "timestamp": hts})
        rows.append({**reading, "sensor_id": sensor_id, "timestamp": ts})
        return build_features(pd.DataFrame(rows), self.bundle["baselines"], ALL_FEATURES).iloc[-1]

    def _neighbours(self, sensor_id, ts, override):
        """Median deviation of the OTHER stations that reported within the window. Needs >= 2 neighbours, else (None, n)."""
        if override is not None: devs = [d for s, d in override.items() if s != sensor_id]
        else: devs = [d for s, (t, d) in self._latest.items() if s != sensor_id and abs(ts - t) <= self.cross_window]
        if len(devs) < 2: return None, len(devs)
        return {c: float(np.median([d[c] for d in devs])) for c in NBR_DEVS}, len(devs)

    def predict(self, sensor_id: str, reading: dict, timestamp=None, history: list[dict] | None = None,
                update_state: bool = True, neighbours: dict | None = None) -> dict:
        """history (optional, oldest first) overrides stored state for rules/model (tests, replay). neighbours (optional) maps other sensor ids to their
        deviation dicts and overrides the live neighbour store. Drift state advances only on the live path (history is None and update_state)."""
        if not self.loaded:
            raise ModelNotLoaded(self.error or "model not loaded")
        reading = self.validate(reading); live = history is None and update_state
        ts = pd.Timestamp(timestamp) if timestamp is not None else pd.Timestamp(dt.datetime.now(dt.timezone.utc))
        with self._lock:
            recent = list(history) if history is not None else list(self._recent[sensor_id])
            trusted = list(history) if history is not None else list(self._trusted[sensor_id])
            if history is None and trusted and ts - pd.Timestamp(trusted[-1]["timestamp"]) > self.trusted_max_age:
                trusted = list(recent)                      # stale trusted baseline -> anti-lockout fallback
            nbr, n_nbr = self._neighbours(sensor_id, ts, neighbours)
        rules = evaluate_rules(reading, recent, self.rule_cfg)
        row = self._features(sensor_id, reading, ts, trusted); b = self.bundle
        raw = float(-b["model"].score_samples(row[b["features"]].values.reshape(1, -1))[0])
        score = float(np.searchsorted(b["calib_scores"], raw, side="right") / len(b["calib_scores"]))
        if_sev = "STRONG" if raw >= b["quarantine_raw"] else "MODERATE" if raw >= b["flag_raw"] else "NONE"
        hard = any(r["hard"] for r in rules)

        devs = {c: float(row[c]) for c in NBR_DEVS}
        corr = bool(nbr is not None and corroborated(np.array([[devs[c] for c in NBR_DEVS]]), np.array([[nbr[c] for c in NBR_DEVS]]))[0])
        # supervised probability: regional model when neighbours exist, otherwise the local model
        p, kind = None, None
        if self.supervised is not None:
            rr = 0
            for r in reversed(recent):
                if tuple(r[f] for f in FIELDS) == tuple(reading[f] for f in FIELDS): rr += 1
                else: break
            vals = {**{c: float(row[c]) for c in ALL_FEATURES}, "repeat_run": float(rr)}
            kind = "regional" if nbr is not None else "local"
            if nbr is not None:
                for c in NBR_DEVS: vals[f"nbr_{c}"] = nbr[c]; vals[f"lone_{c}"] = devs[c] - nbr[c]
            cols = self.supervised["features"][kind]
            p = float(self.supervised["models"][kind].predict_proba(np.array([[vals[c] for c in cols]]))[0, 1])
        lone = bool(nbr is not None and not corr and max(abs(devs[c]) for c in NBR_DEVS) >= 3 and max(abs(nbr[c]) for c in NBR_DEVS) < 1.5)
        flagged_by_ml = if_sev != "NONE" or (p is not None and p >= self.sup_flag)

        # CUSUM drift advisory (live path only: it needs the sensor's own continuous history)
        drift_alarms = []
        if live and self.enable_drift:
            resid = {c: devs[c] - (nbr[c] if (self.drift_cfg.get("residual") == "neighbour" and nbr is not None) else 0.0) for c in ("temp_dev", "hum_dev", "pres_dev")}
            with self._lock: drift_alarms = self.cusum.update(sensor_id, resid)
        if drift_alarms:
            top = max(drift_alarms, key=lambda a: a["score"])
            rules = rules + [_rule("SENSOR_DRIFT", "drift", "MEDIUM", f"slow {'upward' if top['direction'] == 'up' else 'downward'} drift in {HUMAN[top['variable']]} "
                                   f"(cumulative deviation {top['score']:.0f} > {self.drift_cfg['h']:g})")]
        if lone and flagged_by_ml:
            rules = rules + [_rule("SENSOR_DISAGREES_WITH_NEIGHBOURS", "crosssensor", "MEDIUM", f"{n_nbr} neighbouring stations do not show this deviation")]

        # the service's own opinion (the backend recomputes the final decision from the raw evidence and its own thresholds)
        sup_quarantine = p is not None and p >= self.sup_quarantine
        strong = sup_quarantine or (if_sev == "STRONG" and not corr)
        ml_flag = (if_sev != "NONE" and not corr) or (p is not None and p >= self.sup_flag) or bool(drift_alarms) or (if_sev == "STRONG")
        severity = "STRONG" if strong else "MODERATE" if ml_flag else "NONE"

        if live:
            with self._lock:
                entry = {**reading, "timestamp": ts}
                self._recent[sensor_id].append(entry); self._latest[sensor_id] = (ts, devs)
                if if_sev == "NONE" and not hard and not drift_alarms and not (p is not None and p >= self.sup_flag):
                    self._trusted[sensor_id].append(entry)
        return dict(anomaly_score=round(score, 4), raw_score=round(raw, 4), prediction="ANOMALY" if severity != "NONE" else "NORMAL", ml_severity=severity,
                    supervised_probability=None if p is None else round(p, 4), supervised_model=kind, regional_corroborated=corr, neighbours_used=n_nbr,
                    drift_active=bool(drift_alarms), rules_triggered=[r["rule"] for r in rules], rule_details=rules, hard_rule_violation=hard,
                    baseline_known=sensor_id in b["baselines"]["hourly"], explanation=self._explain(row, if_sev, rules, p, kind, corr, n_nbr, lone, severity))

    def _explain(self, row, if_sev, rules, p, kind, corr, n_nbr, lone, severity) -> str:
        parts = []
        dz = {n: abs(row[n]) / self.bundle["baselines"]["delta_std"][n] for n in DELTA_COLS.values() if n in row.index}
        for n, label in HUMAN.items():
            if n in row.index and abs(row[n]) >= 3:
                parts.append((abs(row[n]), f"{label} deviates {row[n]:+.1f}σ from this sensor's typical value for this hour"))
        for n, z in dz.items():
            if z >= 4:
                parts.append((z, f"abrupt change in {HUMAN_D[n]} ({z:.0f}σ vs recent readings)"))
        parts = [t for _, t in sorted(parts, reverse=True)[:3]]
        if if_sev == "NONE" and severity == "NONE":
            msg = "Reading is consistent with this sensor's learned normal behaviour"
        elif parts:
            msg = "; ".join(parts)
        elif if_sev != "NONE":
            msg = "The combination of readings is jointly unusual for this sensor and time of day"
        else:
            msg = "The supervised classifier recognises a known anomaly pattern in this reading"
        if corr and if_sev != "NONE":
            msg += ". Neighbouring stations show a similar shift, which points to regional weather rather than a single-sensor fault"
        elif lone and if_sev != "NONE":
            msg += f". {n_nbr} neighbouring stations do not show this shift"
        if p is not None and (p >= 0.1 or severity != "NONE"):
            msg += f". Supervised classifier ({kind}): {p:.2f} anomaly probability"
        if rules:
            msg += ". Rules: " + "; ".join(r["message"] for r in rules)
        return msg + ". " + (NOTE if severity != "NONE" or if_sev != "NONE" else "")
