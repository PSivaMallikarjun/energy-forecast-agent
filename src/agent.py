"""Small, explainable load forecasting and operational recommendation agent."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Iterable

import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler


@dataclass
class ForecastResult:
    history: list[dict]
    forecast: list[dict]
    metrics: dict
    recommendations: list[dict]


def _features(times: Iterable[pd.Timestamp]) -> np.ndarray:
    ix = pd.DatetimeIndex(times)
    hour = ix.hour + ix.minute / 60
    dow = ix.dayofweek
    day = ix.dayofyear
    return np.column_stack([
        ix.asi8.astype(float) / 3.6e12,
        np.sin(2 * np.pi * hour / 24), np.cos(2 * np.pi * hour / 24),
        np.sin(4 * np.pi * hour / 24), np.cos(4 * np.pi * hour / 24),
        np.sin(2 * np.pi * dow / 7), np.cos(2 * np.pi * dow / 7),
        np.sin(2 * np.pi * day / 365.25), np.cos(2 * np.pi * day / 365.25),
        (ix.hour >= 8).astype(float) * (ix.hour < 19).astype(float),
    ])


def demo_history(periods: int = 24 * 35, seed: int = 19) -> pd.DataFrame:
    """Repeatable realistic commercial-facility hourly load profile (kW)."""
    end = pd.Timestamp.now(tz="UTC").floor("h")
    times = pd.date_range(end=end, periods=periods, freq="h")
    rng = np.random.default_rng(seed)
    hour, dow = times.hour.to_numpy(), times.dayofweek.to_numpy()
    business = ((hour >= 7) & (hour < 19) & (dow < 5)).astype(float)
    evening = ((hour >= 17) & (hour < 22)).astype(float)
    trend = np.linspace(-9, 6, periods)
    load = 248 + 84 * business + 26 * np.sin(2 * np.pi * (hour - 7) / 24) + 21 * evening + trend
    load += np.where(dow >= 5, -29, 0) + rng.normal(0, 7, periods)
    return pd.DataFrame({"timestamp": times, "load_kw": np.maximum(load, 80)})


def _clean(frame: pd.DataFrame) -> pd.DataFrame:
    names = {str(c).strip().lower(): c for c in frame.columns}
    tcol = next((names[k] for k in ("timestamp", "datetime", "time", "date") if k in names), None)
    vcol = next((names[k] for k in ("load_kw", "load", "consumption", "demand", "value", "energy") if k in names), None)
    if tcol is None or vcol is None:
        raise ValueError("CSV needs a timestamp column and a load_kw (or load/consumption) column")
    out = pd.DataFrame({"timestamp": pd.to_datetime(frame[tcol], utc=True, errors="coerce"), "load_kw": pd.to_numeric(frame[vcol], errors="coerce")})
    out = out.dropna().groupby("timestamp", as_index=False)["load_kw"].mean().sort_values("timestamp")
    if len(out) < 48:
        raise ValueError("At least 48 valid hourly observations are required")
    return out.reset_index(drop=True)


def forecast(history: pd.DataFrame, horizon: int = 48) -> ForecastResult:
    data = _clean(history)
    if not 1 <= horizon <= 168:
        raise ValueError("horizon must be between 1 and 168 hours")
    y = data.load_kw.to_numpy(dtype=float)
    train_n = max(24, int(len(y) * .85))
    validation_start = min(train_n, max(24, len(y) - 24))
    # Keep the split chronological so validation uses only earlier observations.
    valid_times = pd.DatetimeIndex(data.timestamp.iloc[validation_start:])
    if len(valid_times) >= 6:
        validation_model = make_pipeline(StandardScaler(), Ridge(alpha=8.0))
        validation_model.fit(_features(data.timestamp.iloc[:validation_start]), y[:validation_start])
        validation_pred = validation_model.predict(_features(valid_times))
        mae = float(mean_absolute_error(y[validation_start:], validation_pred))
        rmse = float(np.sqrt(mean_squared_error(y[validation_start:], validation_pred)))
    else:
        mae, rmse = float(np.std(y) * .12), float(np.std(y) * .16)

    model = make_pipeline(StandardScaler(), Ridge(alpha=8.0))
    model.fit(_features(data.timestamp), y)
    last = pd.Timestamp(data.timestamp.iloc[-1])
    next_times = pd.date_range(start=last + pd.Timedelta(hours=1), periods=horizon, freq="h")
    predicted = model.predict(_features(next_times))
    residual = max(float(np.std(y - model.predict(_features(data.timestamp)))), mae, 2.0)
    predicted = np.maximum(predicted, 0)
    forecast_rows = [{"timestamp": t.isoformat(), "load_kw": round(float(v), 2), "lower_kw": round(float(max(0, v - 1.28 * residual)), 2), "upper_kw": round(float(v + 1.28 * residual), 2)} for t, v in zip(next_times, predicted)]
    history_rows = [{"timestamp": pd.Timestamp(t).isoformat(), "load_kw": round(float(v), 2)} for t, v in zip(data.timestamp.iloc[-168:], y[-168:])]
    peak_idx = int(np.argmax(predicted))
    peak = float(predicted[peak_idx])
    mean = float(np.mean(predicted))
    peak_time = next_times[peak_idx]
    low_hours = [i for i, v in enumerate(predicted) if v < mean * .82]
    recs = [{"priority": "High", "title": "Shift flexible loads away from forecast peak", "detail": f"Peak demand is expected near {peak_time.strftime('%a %H:%M UTC')} at {peak:.0f} kW. Pre-cool or defer non-critical loads by 1–2 hours.", "impact": "Peak reduction opportunity"}]
    if low_hours:
        i = low_hours[0]
        recs.append({"priority": "Medium", "title": "Schedule batch charging overnight", "detail": f"A lower-load window begins around {next_times[i].strftime('%a %H:%M UTC')}; schedule EVs and thermal storage there.", "impact": "Use off-peak capacity"})
    recs.append({"priority": "Info", "title": "Keep reserve for forecast uncertainty", "detail": f"Typical validation error is about {mae:.1f} kW. Keep dispatchable reserve available around the evening ramp.", "impact": f"Forecast MAE {mae:.1f} kW"})
    return ForecastResult(history_rows, forecast_rows, {"mae_kw": round(mae, 2), "rmse_kw": round(rmse, 2), "peak_kw": round(peak, 2), "average_kw": round(mean, 2), "energy_mwh": round(float(predicted.sum() / 1000), 2), "confidence_pct": round(float(np.clip(100 * (1 - mae / max(mean, 1)), 60, 98)), 1), "observations": len(y), "updated_at": datetime.now(timezone.utc).isoformat()}, recs)
