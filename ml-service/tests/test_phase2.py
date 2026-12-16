from __future__ import annotations
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import joblib
import numpy as np
import pandas as pd

from app.anomaly_detector import AnomalyDetector
from app.supervised import LOCAL_FEATURES, REGIONAL_FEATURES, build_supervised_features

FEATURES = ("temperature", "humidity", "pressure", "wind_speed", "wind_direction", "rainfall", "solar_radiation")

ROOT = Path(__file__).resolve().parents[1]
MODEL_PATH = ROOT / "models" / "isolation_forest.joblib"
SUP_PATH = ROOT / "models" / "supervised.joblib"


class Phase2Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.test_df = pd.read_csv(ROOT / "data" / "test.csv", parse_dates=["timestamp"])
        cls.sup_bundle = joblib.load(SUP_PATH)

    def _row_dict(self, row: pd.Series) -> dict:
        return {k: float(row[k]) for k in FEATURES}

    def test_online_vs_batch_supervised_parity(self):
        det = AnomalyDetector(MODEL_PATH)
        sid = self.test_df["sensor_id"].iloc[0]
        sdf = self.test_df[self.test_df["sensor_id"] == sid].sort_values("timestamp").reset_index(drop=True)
        idx = 20
        row = sdf.iloc[idx]
        ts = row["timestamp"]

        # Build batch features on the full test dataframe
        batch_df = build_supervised_features(self.test_df, det.bundle["baselines"])
        batch_row = batch_df.loc[row.name]

        # Build history and neighbours for online call
        hist = [self._row_dict(sdf.iloc[i]) for i in range(idx)]
        win = self.test_df[
            (self.test_df["sensor_id"] != sid)
            & (self.test_df["timestamp"] >= ts - pd.Timedelta(seconds=120))
            & (self.test_df["timestamp"] <= ts)
        ]
        # Feed latest reading per neighbour into det so its neighbour cache is populated
        nbr_sids = set()
        for n_sid, grp in win.groupby("sensor_id"):
            last = grp.sort_values("timestamp").iloc[-1]
            n_id = str(n_sid)
            nbr_sids.add(n_id)
            det.predict(n_id, self._row_dict(last), timestamp=last["timestamp"])

        res = det.predict(sid, self._row_dict(row), timestamp=ts, history=hist)
        self.assertIsNotNone(res["supervised_probability"])

        if len(nbr_sids) >= 2:
            model_key = "regional"
            cols = REGIONAL_FEATURES
        else:
            model_key = "local"
            cols = LOCAL_FEATURES
        self.assertEqual(res["supervised_model"], model_key)

        expected_prob = float(self.sup_bundle["models"][model_key].predict_proba(batch_row[cols].to_frame().T)[0, 1])
        self.assertAlmostEqual(res["supervised_probability"], expected_prob, places=4)

    def test_live_drift_detection_on_ramp(self):
        det = AnomalyDetector(MODEL_PATH)
        sid = self.test_df["sensor_id"].iloc[0]
        sdf = self.test_df[self.test_df["sensor_id"] == sid].sort_values("timestamp").reset_index(drop=True)
        # Pick a clean slice
        clean = sdf[sdf["anomaly_type"] == "normal"].iloc[:35].copy().reset_index(drop=True)
        drift_flags = []
        for i, row in clean.iterrows():
            r = self._row_dict(row)
            if i >= 10:
                r["temperature"] += (i - 9) * 1.5
            res = det.predict(sid, r, timestamp=row["timestamp"])
            drift_flags.append(res["drift_active"])
        self.assertFalse(any(drift_flags[:8]))
        self.assertTrue(any(drift_flags[15:]))

    def test_regional_front_corroboration_vs_disagreement(self):
        det = AnomalyDetector(MODEL_PATH)
        row = self.test_df.iloc[0]
        sid = str(row["sensor_id"])
        ts = row["timestamp"]
        r = self._row_dict(row)
        hist = [self._row_dict(row) for _ in range(5)]
        r["temperature"] += 4.5
        corr_nbrs = {
            "WS-NBR-1": {"temp_dev": 4.5, "hum_dev": 0.0, "pres_dev": 0.0, "wind_dev": 0.0},
            "WS-NBR-2": {"temp_dev": 4.5, "hum_dev": 0.0, "pres_dev": 0.0, "wind_dev": 0.0},
        }
        res_corr = det.predict(sid, r, timestamp=ts, history=hist, neighbours=corr_nbrs)
        self.assertTrue(res_corr["regional_corroborated"])
        self.assertNotIn("SENSOR_DISAGREES_WITH_NEIGHBOURS", res_corr["rules_triggered"])

        calm_nbrs = {
            "WS-NBR-1": {"temp_dev": 0.0, "hum_dev": 0.0, "pres_dev": 0.0, "wind_dev": 0.0},
            "WS-NBR-2": {"temp_dev": 0.0, "hum_dev": 0.0, "pres_dev": 0.0, "wind_dev": 0.0},
        }
        res_disagree = det.predict(sid, r, timestamp=ts, history=hist, neighbours=calm_nbrs)
        self.assertEqual(res_disagree["prediction"], "ANOMALY")
        self.assertIn("SENSOR_DISAGREES_WITH_NEIGHBOURS", res_disagree["rules_triggered"])

    def test_missing_supervised_joblib_graceful(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_if = Path(tmp) / "isolation_forest.joblib"
            shutil.copy2(MODEL_PATH, tmp_if)
            det = AnomalyDetector(tmp_if)
            self.assertIsNone(det.supervised)
            row = self.test_df.iloc[0]
            res = det.predict(str(row["sensor_id"]), self._row_dict(row), timestamp=row["timestamp"])
            self.assertIsNone(res["supervised_probability"])
            self.assertIn(res["prediction"], ("NORMAL", "ANOMALY"))

    def test_fewer_than_two_neighbours_uses_local_model(self):
        det = AnomalyDetector(MODEL_PATH)
        row = self.test_df.iloc[0]
        sid = str(row["sensor_id"])
        res = det.predict(sid, self._row_dict(row), timestamp=row["timestamp"], history=[], neighbours={"other-1": self._row_dict(row)})
        self.assertEqual(res["supervised_model"], "local")
        self.assertEqual(res["neighbours_used"], 1)

    def test_drift_detection_disabled_by_env(self):
        with mock.patch.dict(os.environ, {"DRIFT_DETECTION": "false"}):
            det = AnomalyDetector(MODEL_PATH)
            sid = self.test_df["sensor_id"].iloc[0]
            sdf = self.test_df[self.test_df["sensor_id"] == sid].sort_values("timestamp").reset_index(drop=True)
            for i in range(25):
                r = self._row_dict(sdf.iloc[i])
                r["temperature"] += i * 1.5
                res = det.predict(sid, r, timestamp=sdf.iloc[i]["timestamp"])
                self.assertFalse(res["drift_active"])


if __name__ == "__main__":
    unittest.main()
