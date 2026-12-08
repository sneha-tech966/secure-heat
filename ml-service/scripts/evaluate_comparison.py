"""Phase 2 evaluation on the held-out synthetic TEST split (drift parameters are chosen on VALIDATION only). Writes models/comparison.json.
Compares: Isolation Forest, supervised local, supervised regional (cross-sensor), IF with regional context, and the combined rule."""
import json, pathlib, sys, warnings
import joblib, numpy as np, pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import average_precision_score, roc_auc_score

ROOT = pathlib.Path(__file__).resolve().parents[1]; sys.path.insert(0, str(ROOT))
from app.drift import DRIFT_COLS, run_offline
from app.model import event_ids, score_df
from app.supervised import LOCAL_FEATURES, NBR_COLS, NBR_DEVS, REGIONAL_FEATURES, build_supervised_features, corroborated
warnings.filterwarnings("ignore")
P_FLAG, P_QUAR = 0.5, 0.9


def prf(y, pred):
    tp = int((pred & (y == 1)).sum()); fp = int((pred & (y == 0)).sum()); fn = int((~pred & (y == 1)).sum())
    p = tp / max(tp + fp, 1); r = tp / max(tp + fn, 1); return dict(precision=round(p, 3), recall=round(r, 3), f1=round(2 * p * r / max(p + r, 1e-9), 3), tp=tp, fp=fp, fn=fn)


def event_recall(df, pred):
    e = event_ids(df).values; t = df["anomaly_type"].values; y = df["is_anomaly"].values; out = {}
    for ty in sorted(set(t[y == 1])):
        ids = np.unique(e[(t == ty) & (y == 1)]); out[ty] = [int(sum(pred[e == i].any() for i in ids)), len(ids)]
    return out


def drift_eval(df, resid, mask_normal, k, h):
    df = df.reset_index(drop=True); alarm = run_offline(df["sensor_id"].values, resid, k, h); y = df["is_anomaly"].values; types = df["anomaly_type"].values
    e = event_ids(df).values; near = np.zeros(len(df), bool)
    delays, detected, total = [], 0, 0
    for ev in np.unique(e[(types == "sensor_drift") & (y == 1)]):
        idx = np.where(e == ev)[0]; start = idx[0]; total += 1; near[max(0, start - 100):start] = True      # the unlabelled first half of the ramp
        win = np.arange(max(0, start - 100), idx[-1] + 1); hit = win[alarm[win]]
        if len(hit): detected += 1; delays.append(int(hit[0] - start))
    normal = mask_normal & ~near; fa = float(alarm[normal].mean() * 1000) if normal.any() else 0.0
    return dict(k=k, h=h, drift_events_detected=[detected, total], median_delay_rows_vs_label_start=(float(np.median(delays)) if delays else None), false_alarms_per_1000_normal_rows=round(fa, 2))


def main():
    ifb = joblib.load(ROOT / "models" / "isolation_forest.joblib"); sup = joblib.load(ROOT / "models" / "supervised.joblib")
    test = pd.read_csv(ROOT / "data" / "test.csv", parse_dates=["timestamp"]); val = pd.read_csv(ROOT / "data" / "val.csv", parse_dates=["timestamp"])
    y = test["is_anomaly"].values; types = test["anomaly_type"].values; front = types == "regional_front"; normal_only = types == "normal"
    X = build_supervised_features(test, ifb["baselines"])
    raw, _ = score_df(ifb, test); if_flag = raw >= ifb["flag_threshold_raw"]
    p_loc = sup["models"]["local"].predict_proba(X[LOCAL_FEATURES].values)[:, 1]; p_reg = sup["models"]["regional"].predict_proba(X[REGIONAL_FEATURES].values)[:, 1]
    corr = corroborated(X[NBR_DEVS].values, X[NBR_COLS].values)
    variants = {
        "isolation_forest": if_flag, "isolation_forest_with_regional_context": if_flag & ~corr,
        "supervised_local": p_loc >= P_FLAG, "supervised_regional": p_reg >= P_FLAG,
        "combined (regional RF OR unexplained IF flag)": (p_reg >= P_FLAG) | (if_flag & ~corr)}
    scores = {"isolation_forest": raw, "supervised_local": p_loc, "supervised_regional": p_reg}
    table = {}
    for name, pred in variants.items():
        table[name] = {**prf(y, pred), "front_rows_flagged": [int(pred[front].sum()), int(front.sum())], "normal_rows_flagged": int(pred[normal_only].sum()),
                       "event_recall": event_recall(test, pred), **({"roc_auc": round(float(roc_auc_score(y, scores[name])), 3), "average_precision": round(float(average_precision_score(y, scores[name])), 3)} if name in scores else {})}
    # --- generalisation to attack types the supervised model has NEVER seen (leave-one-type-out) ---
    sdf = pd.read_csv(ROOT / "data" / "sup_train.csv", parse_dates=["timestamp"]); SX = build_supervised_features(sdf, ifb["baselines"]); loto = {}
    for ty in sorted(set(sdf[sdf.is_anomaly == 1].anomaly_type)):
        keep = (sdf.anomaly_type != ty).values
        rf = RandomForestClassifier(n_estimators=200, min_samples_leaf=2, class_weight="balanced_subsample", n_jobs=-1, random_state=42).fit(SX.loc[keep, REGIONAL_FEATURES].values, sdf.loc[keep, "is_anomaly"].values)
        pr = rf.predict_proba(X[REGIONAL_FEATURES].values)[:, 1] >= P_FLAG
        e = event_ids(test).values; ids = np.unique(e[(types == ty) & (y == 1)])
        loto[ty] = dict(events=len(ids), supervised_never_saw_this_type=int(sum(pr[e == i].any() for i in ids)), isolation_forest=int(sum(if_flag[e == i].any() for i in ids)))
    # --- drift: choose (k, h, residual type) on VALIDATION only, then report on TEST ---
    # Rule: every validation drift event detected AND <= 15 false alarms per 1000 normal rows (fronts included); then the earliest median detection.
    # (Tightened from 30 after the looser budget picked a borderline configuration with many false alarms: every alarm holds a reading for human review.)
    def residuals(df, base):
        F = build_supervised_features(df, base).reset_index(drop=True)
        return F, {"neighbour": {c: F[f"lone_{c}"].values for c in DRIFT_COLS}, "plain": {c: F[c].values for c in DRIFT_COLS}}
    _, res_v = residuals(val, ifb["baselines"]); vnorm = val.reset_index(drop=True).anomaly_type.isin(["normal", "regional_front"]).values
    grid = [dict(residual=r, **drift_eval(val, res_v[r], vnorm, k, h)) for r in ("plain", "neighbour") for k in (2, 3, 4) for h in (10, 20, 40)]
    ok = [g for g in grid if g["false_alarms_per_1000_normal_rows"] <= 15 and g["drift_events_detected"][0] == g["drift_events_detected"][1]]
    best = min(ok or grid, key=lambda g: (abs(g["median_delay_rows_vs_label_start"]) if g["median_delay_rows_vs_label_start"] is not None else 1e9, g["false_alarms_per_1000_normal_rows"]))
    Ft, res_t = residuals(test, ifb["baselines"]); T = test.reset_index(drop=True); tnorm = T.anomaly_type.isin(["normal", "regional_front"]).values; tfront = (T.anomaly_type == "regional_front").values
    drift = dict(rule="all validation drift events detected, <=15 false alarms per 1000 normal rows, then smallest |median delay|", chosen_on_validation=best, validation_grid=grid)
    for r in ("plain", "neighbour"):
        d = drift_eval(test, res_t[r], tnorm, best["k"], best["h"]); a_ = run_offline(T["sensor_id"].values, res_t[r], best["k"], best["h"]); d["alarms_during_regional_fronts"] = [int(a_[tfront].sum()), int(tfront.sum())]; drift[f"test_{r}_residual"] = d
    drift_alarm = run_offline(T["sensor_id"].values, res_t[best["residual"]], best["k"], best["h"])
    # timing comparison on test drift events: first detection (rows from the labelled start; the ramp itself begins ~half an event earlier)
    ev = event_ids(T).values; ty = T.anomaly_type.values; yy = T.is_anomaly.values; timing = {"isolation_forest": [], "supervised_regional": [], "cusum": []}
    for e_ in np.unique(ev[(ty == "sensor_drift") & (yy == 1)]):
        idx = np.where(ev == e_)[0]; s0 = idx[0]; win = np.arange(max(0, s0 - 100), idx[-1] + 1)
        for name, arr in (("isolation_forest", if_flag), ("supervised_regional", p_reg >= P_FLAG), ("cusum", drift_alarm)):
            timing[name].append(int(win[arr[win]][0] - s0) if arr[win].any() else None)
    drift["test_first_detection_rows_vs_label_start"] = timing
    variants_c = (p_reg >= P_FLAG) | (if_flag & ~corr) | drift_alarm
    table["combined + drift advisory"] = {**prf(y, variants_c), "front_rows_flagged": [int(variants_c[front].sum()), int(front.sum())], "normal_rows_flagged": int(variants_c[normal_only].sum()), "event_recall": event_recall(test, variants_c)}
    pathlib.Path(ROOT / "models" / "drift_config.json").write_text(json.dumps(dict(k=best["k"], h=best["h"], residual=best["residual"], chosen_on="validation"), indent=2))
    out = dict(dataset_version=ifb["dataset_version"], supervised=dict(algorithm=sup["algorithm"], train_rows=sup["train_rows"], train_anomalies=sup["train_anomalies"], dataset_version=sup["dataset_version"], trained_at=sup["trained_at"],
               thresholds=dict(flag=P_FLAG, quarantine=P_QUAR)), test_rows=len(test), test_anomaly_rows=int(y.sum()), test_front_rows=int(front.sum()),
               variants=table, leave_one_type_out=loto, drift=drift, corroboration=dict(min_abs_deviation=2.0, neighbour_ratio=0.5, corroborated_flagged_front_rows=int((if_flag & corr & front).sum()), corroborated_flagged_anomaly_rows=int((if_flag & corr & (y == 1)).sum())),
               notes=["The drift false-alarm budget was tightened from 30 to 15 per 1000 after inspecting validation results (every alarm holds a reading for review).", "All data is synthetic. The supervised model is trained on the same generator as the test set, so its in-distribution scores are optimistic; leave_one_type_out shows how it does on attack types it never saw."])
    (ROOT / "models" / "comparison.json").write_text(json.dumps(out, indent=2)); return out


if __name__ == "__main__":
    o = main(); print("== variants (test)")
    for n, v in o["variants"].items(): print(f"{n:48s} P={v['precision']:.3f} R={v['recall']:.3f} F1={v['f1']:.3f}  fronts flagged {v['front_rows_flagged'][0]}/{v['front_rows_flagged'][1]}  normal flagged {v['normal_rows_flagged']}  AUC={v.get('roc_auc','-')}")
    print("== event recall (events caught / total)")
    for n, v in o["variants"].items(): print(f"{n[:40]:40s}", {k: f"{a}/{b}" for k, (a, b) in v["event_recall"].items()})
    print("== leave-one-type-out (events caught: supervised never saw type | isolation forest)")
    for t, v in o["leave_one_type_out"].items(): print(f"{t:24s} {v['supervised_never_saw_this_type']}/{v['events']}  |  {v['isolation_forest']}/{v['events']}")
    print("== drift"); d = o["drift"]; print("chosen:", d["chosen_on_validation"]); print("test plain:", d["test_plain_residual"]); print("test neighbour:", d["test_neighbour_residual"]); print("timing:", d["test_first_detection_rows_vs_label_start"])
    print("== corroboration", o["corroboration"])
