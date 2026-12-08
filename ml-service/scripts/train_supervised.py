"""Train the supervised classifiers (local + regional) on the separate labelled set data/sup_train.csv.
Random Forest, fixed hyper-parameters (no tuning, so there is nothing to over-fit to the test set); probabilities calibrated with isotonic
regression using GROUPED cross-validation (sensor x 2-day blocks) so calibration is not fitted on neighbouring, near-identical rows."""
import datetime as dt, json, pathlib, sys
import joblib, numpy as np, pandas as pd
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import GroupKFold

ROOT = pathlib.Path(__file__).resolve().parents[1]; sys.path.insert(0, str(ROOT))
from app.supervised import LOCAL_FEATURES, REGIONAL_FEATURES, build_supervised_features

RF = dict(n_estimators=300, min_samples_leaf=2, max_features="sqrt", class_weight="balanced_subsample", n_jobs=-1, random_state=42)


def fit_calibrated(X: pd.DataFrame, y: np.ndarray, groups) -> CalibratedClassifierCV:
    cv = list(GroupKFold(n_splits=4).split(X, y, groups))
    return CalibratedClassifierCV(RandomForestClassifier(**RF), method="isotonic", cv=cv).fit(X.values, y)


def groups_of(df: pd.DataFrame):
    return df["sensor_id"].astype(str) + "-" + (pd.to_datetime(df["timestamp"]).dt.dayofyear // 2).astype(str)


def main():
    if_bundle = joblib.load(ROOT / "models" / "isolation_forest.joblib")          # reuse the CLEAN-data baselines so features are identical everywhere
    df = pd.read_csv(ROOT / "data" / "sup_train.csv", parse_dates=["timestamp"]); y = df["is_anomaly"].values
    X = build_supervised_features(df, if_bundle["baselines"]); g = groups_of(df)
    models = {"local": fit_calibrated(X[LOCAL_FEATURES], y, g), "regional": fit_calibrated(X[REGIONAL_FEATURES], y, g)}
    bundle = dict(models=models, features={"local": LOCAL_FEATURES, "regional": REGIONAL_FEATURES}, trained_at=dt.datetime.now(dt.timezone.utc).isoformat(),
                  train_rows=len(df), train_anomalies=int(y.sum()), algorithm="RandomForest(300) + isotonic calibration (grouped CV)",
                  dataset_version=json.loads((ROOT / "data" / "dataset_meta.json").read_text())["version"] + "+sup_train")
    joblib.dump(bundle, ROOT / "models" / "supervised.joblib")
    print(f"trained local ({len(LOCAL_FEATURES)} features) and regional ({len(REGIONAL_FEATURES)} features) on {len(df)} rows, {int(y.sum())} anomalous")


if __name__ == "__main__":
    main()
