"""HTTP API for electricity demand forecasts and operational recommendations."""

from __future__ import annotations

import io
import os
import secrets
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .agent import demo_history, forecast

APP_DIR = Path(__file__).resolve().parent.parent
DATA_PATH = Path(os.getenv("ENERGY_DATA_PATH", str(APP_DIR / "data" / "energy.sqlite3")))
API_KEY = os.getenv("ENERGY_API_KEY", "")
origins = [x.strip() for x in os.getenv("ENERGY_CORS_ORIGINS", "http://localhost:5173,http://localhost:5174").split(",") if x.strip()]
app = FastAPI(title="GridSight Energy Forecast API", version="1.0.0", description="Hourly electricity load forecasting and operational recommendations.")
app.add_middleware(CORSMiddleware, allow_origins=origins or ["*"], allow_methods=["*"], allow_headers=["*"])
history_data = demo_history()
data_source = "demo"


def db() -> sqlite3.Connection:
    DATA_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DATA_PATH)
    con.row_factory = sqlite3.Row
    con.execute("CREATE TABLE IF NOT EXISTS forecast_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, horizon INTEGER NOT NULL, mae_kw REAL NOT NULL, peak_kw REAL NOT NULL, average_kw REAL NOT NULL, energy_mwh REAL NOT NULL)")
    con.execute("CREATE TABLE IF NOT EXISTS energy_series (timestamp TEXT PRIMARY KEY, load_kw REAL NOT NULL)")
    con.execute("CREATE TABLE IF NOT EXISTS energy_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    return con


@app.on_event("startup")
def restore_uploaded_series():
    global history_data, data_source
    with db() as con:
        rows = con.execute("SELECT timestamp, load_kw FROM energy_series ORDER BY timestamp").fetchall()
        meta = con.execute("SELECT value FROM energy_meta WHERE key='source'").fetchone()
    if len(rows) >= 48:
        history_data = pd.DataFrame([dict(row) for row in rows])
        history_data["timestamp"] = pd.to_datetime(history_data["timestamp"], utc=True)
        data_source = meta["value"] if meta else "uploaded CSV"


def auth(authorization: str | None = Header(default=None)) -> None:
    if API_KEY and not secrets.compare_digest(authorization or "", f"Bearer {API_KEY}"):
        raise HTTPException(status_code=401, detail="A valid bearer token is required")


class ForecastRequest(BaseModel):
    horizon: int = Field(default=48, ge=1, le=168)


def result_payload(horizon: int):
    try:
        return forecast(history_data, horizon)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def record(result, horizon: int) -> int:
    with db() as con:
        cursor = con.execute("INSERT INTO forecast_runs(created_at,horizon,mae_kw,peak_kw,average_kw,energy_mwh) VALUES(?,?,?,?,?,?)", (datetime.now(timezone.utc).isoformat(), horizon, result.metrics["mae_kw"], result.metrics["peak_kw"], result.metrics["average_kw"], result.metrics["energy_mwh"]))
        return int(cursor.lastrowid)


@app.get("/health/live", tags=["operations"])
def live():
    return {"status": "ok", "service": "gridsight-energy-forecast"}


@app.get("/health/ready", tags=["operations"])
def ready():
    try:
        with db() as con:
            con.execute("SELECT 1")
        return {"status": "ok", "observations": len(history_data), "source": data_source}
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Database unavailable") from exc


@app.get("/v1/overview", tags=["forecast"])
def overview(horizon: int = 48):
    r = result_payload(horizon)
    return {"history": r.history, "forecast": r.forecast, "metrics": r.metrics, "recommendations": r.recommendations, "source": data_source}


@app.post("/v1/forecast", dependencies=[Depends(auth)], tags=["forecast"])
def create_forecast(request: ForecastRequest):
    r = result_payload(request.horizon)
    run_id = record(r, request.horizon)
    return {"id": run_id, "history": r.history, "forecast": r.forecast, "metrics": r.metrics, "recommendations": r.recommendations}


@app.post("/v1/data/upload", dependencies=[Depends(auth)], tags=["data"])
async def upload_csv(file: UploadFile = File(...)):
    global history_data, data_source
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=415, detail="Upload a .csv file")
    raw = await file.read(10_000_001)
    if len(raw) > 10_000_000:
        raise HTTPException(status_code=413, detail="CSV must be smaller than 10 MB")
    try:
        parsed = pd.read_csv(io.BytesIO(raw))
        # Validate before replacing active data.
        forecast(parsed, 1)
        from .agent import _clean
        history_data = _clean(parsed)
        data_source = file.filename
        with db() as con:
            con.execute("DELETE FROM energy_series")
            con.executemany("INSERT INTO energy_series(timestamp,load_kw) VALUES(?,?)", [(pd.Timestamp(row.timestamp).isoformat(), float(row.load_kw)) for row in history_data.itertuples(index=False)])
            con.execute("INSERT INTO energy_meta(key,value) VALUES('source',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (data_source,))
    except Exception as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"status": "loaded", "observations": len(history_data), "start": history_data.timestamp.iloc[0].isoformat(), "end": history_data.timestamp.iloc[-1].isoformat()}


@app.post("/v1/data/demo", dependencies=[Depends(auth)], tags=["data"])
def reset_demo():
    global history_data, data_source
    history_data = demo_history()
    data_source = "demo"
    with db() as con:
        con.execute("DELETE FROM energy_series")
        con.execute("DELETE FROM energy_meta WHERE key='source'")
    return {"status": "loaded", "observations": len(history_data), "source": "demo"}


@app.get("/v1/runs", tags=["history"])
def runs(limit: int = 20):
    with db() as con:
        rows = con.execute("SELECT * FROM forecast_runs ORDER BY id DESC LIMIT ?", (max(1, min(limit, 100)),)).fetchall()
    return [dict(row) for row in rows]


@app.get("/metrics", include_in_schema=False)
def metrics():
    with db() as con:
        count = con.execute("SELECT COUNT(*) FROM forecast_runs").fetchone()[0]
    return f"energy_observations {len(history_data)}\nenergy_forecast_runs_total {count}\n"
