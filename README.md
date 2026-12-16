# GridSight — Energy Forecast Agent

GridSight is an end-to-end electricity demand forecasting and operations-planning starter. It combines an explainable hourly forecasting API with a responsive React dashboard for visualizing load, uncertainty, model quality, and recommended load-shifting actions.

## Capabilities

- Hourly forecasts for 1–168 hours with an 80% residual-based uncertainty band.
- Time-aware seasonal regression (daily, weekly, annual Fourier terms and trend) with held-out MAE/RMSE reporting.
- Peak, average load, projected energy, confidence, and upcoming-peak summaries.
- Practical recommendations to shift flexible loads, schedule charging in low-demand windows, and maintain reserve.
- CSV upload (`timestamp` plus `load_kw`, `load`, `consumption`, `demand`, `value`, or `energy`) with UTC parsing, duplicate timestamp aggregation, and validation.
- Ready-to-use seeded commercial-building sample data.
- SQLite-backed run history, health endpoints, optional bearer-token protection, and Prometheus-style metrics.
- Docker Compose deployment with persistent database volume.

## Run locally

### API

Python 3.10+ is recommended.

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn src.main:app --reload --port 8000
```

API documentation: <http://localhost:8000/docs>

Readiness: <http://localhost:8000/health/ready>

### Dashboard

```bash
cd web
npm install
npm run dev -- --port 5173
```

Open <http://localhost:5173>. The dashboard connects to `http://localhost:8000` by default; change it through **API settings** if needed. For local overrides, set `VITE_API_URL` before starting Vite.

## CSV format

Provide at least 48 hourly observations. The timestamp column may be called `timestamp`, `datetime`, `time`, or `date`; the demand column may be called `load_kw`, `load`, `consumption`, `demand`, `value`, or `energy`.

```csv
timestamp,load_kw
2026-06-01T00:00:00Z,214.3
2026-06-01T01:00:00Z,207.8
```

Timestamps are interpreted as UTC (naive values are treated as UTC). Duplicate timestamps are averaged. Values should represent hourly average power in kW for the displayed energy summaries to be meaningful.

## API

| Method | Endpoint | Description |
|---|---|---|
| GET | `/health/live` | Liveness check |
| GET | `/health/ready` | Database and data readiness |
| GET | `/v1/overview?horizon=48` | Current history, forecast, metrics and recommendations |
| POST | `/v1/forecast` | Calculate and save a forecast run (`{"horizon":48}`) |
| POST | `/v1/data/upload` | Load a CSV multipart upload |
| POST | `/v1/data/demo` | Restore seeded demo data |
| GET | `/v1/runs?limit=20` | Recent saved forecast runs |
| GET | `/metrics` | Simple Prometheus text metrics |

Set `ENERGY_API_KEY` to require `Authorization: Bearer <key>` for forecast creation and data changes. Leave it unset for local development. Configure allowed dashboard origins with `ENERGY_CORS_ORIGINS` and database location with `ENERGY_DATA_PATH`.

## Docker Compose

```bash
cp .env.example .env
docker compose up --build
```

Dashboard: <http://localhost:8080> · API docs: <http://localhost:8000/docs>. Uploaded hourly data and forecast history are persisted in the `energy-data` volume. The API is a single-process service in this starter; for multi-worker production deployments, move uploaded source data and forecast history into shared managed storage and add authentication/authorization appropriate to your organization.

## Forecast interpretation

This is a baseline forecasting agent intended to be adapted and validated for a particular meter, tariff, and operating context. The sample data is synthetic. The model reports a chronological holdout error and uses model residual spread for its interval; it does not account for all sources of uncertainty, weather, holidays, tariff structure, or equipment constraints. Do not treat recommendations as dispatch commands without site-specific validation.
