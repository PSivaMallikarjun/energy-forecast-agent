import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, BatteryCharging, Bolt, BrainCircuit, CalendarClock, Check, ChevronDown, CircleHelp, Clock3, CloudUpload, Download, Gauge, Leaf, LoaderCircle, Menu, RefreshCw, Settings2, SlidersHorizontal, Sparkles, Zap } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const apiDefault = localStorage.getItem('gridsight-api') || import.meta.env.VITE_API_URL || 'http://localhost:8000';
const format = (num, digits = 0) => Number(num || 0).toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });
const shortTime = (value) => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dateTime = (value) => new Date(value).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });

function MetricCard({ icon: Icon, label, value, unit, note, direction, tone = '' }) {
  return <article className="metric-card"><div className="metric-top"><div className={`metric-icon ${tone}`}><Icon size={17}/></div><span className="metric-label">{label}</span><button className="icon-button subtle" title={`About ${label}`}><CircleHelp size={14}/></button></div><div className="metric-number">{value}<small>{unit}</small></div><div className="metric-note">{direction && <span className={direction === 'up' ? 'trend-up' : 'trend-down'}>{direction === 'up' ? <ArrowUpRight size={13}/> : <ArrowDownRight size={13}/>} {note}</span>}{!direction && <span>{note}</span>}</div></article>;
}

function App() {
  const [apiUrl, setApiUrl] = useState(apiDefault);
  const [apiKey, setApiKey] = useState(sessionStorage.getItem('gridsight-key') || '');
  const [data, setData] = useState(null);
  const [runs, setRuns] = useState([]);
  const [horizon, setHorizon] = useState(48);
  const [status, setStatus] = useState('connecting');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uploadName, setUploadName] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);

  const request = useCallback(async (path, options = {}) => {
    const headers = new Headers(options.headers || {});
    if (apiKey) headers.set('Authorization', `Bearer ${apiKey}`);
    const response = await fetch(`${apiUrl.replace(/\/$/, '')}${path}`, { ...options, headers });
    if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.detail || `API error (${response.status})`); }
    return response.json();
  }, [apiUrl, apiKey]);

  const load = useCallback(async () => {
    try {
      const [overview, history] = await Promise.all([request(`/v1/overview?horizon=${horizon}`), request('/v1/runs?limit=5')]);
      setData(overview); setRuns(history); setStatus('online'); setError('');
    } catch (e) { setStatus('offline'); setError(e.message); }
  }, [request, horizon]);

  useEffect(() => { load(); const id = setInterval(load, 60000); return () => clearInterval(id); }, [load]);

  const chartData = useMemo(() => {
    if (!data) return [];
    const history = data.history.slice(-96).map((row) => ({ time: row.timestamp, actual: row.load_kw, forecast: null, rangeBase: null, rangeWidth: null }));
    const predictions = data.forecast.map((row) => ({ time: row.timestamp, actual: null, forecast: row.load_kw, rangeBase: row.lower_kw, rangeWidth: row.upper_kw - row.lower_kw }));
    return [...history, ...predictions];
  }, [data]);

  const generate = async () => {
    setBusy(true); setError('');
    try {
      await request('/v1/forecast', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ horizon }) });
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const onUpload = async (event) => {
    const file = event.target.files?.[0]; if (!file) return;
    setBusy(true); setError('');
    try {
      const form = new FormData(); form.append('file', file);
      await request('/v1/data/upload', { method: 'POST', body: form });
      setUploadName(file.name); await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); event.target.value = ''; }
  };

  const resetDemo = async () => { setBusy(true); try { await request('/v1/data/demo', { method: 'POST' }); setUploadName(''); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const saveApi = () => { localStorage.setItem('gridsight-api', apiUrl); sessionStorage.setItem('gridsight-key', apiKey); setShowSettings(false); load(); };
  const metrics = data?.metrics || {};
  const peakTime = data?.forecast?.reduce((max, item) => item.load_kw > (max?.load_kw || 0) ? item : max, null)?.timestamp;

  return <div className="app-shell">
    <aside className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`}>
      <a className="brand" href="#overview"><span className="brand-mark"><Zap size={21} fill="currentColor"/></span><span>grid<span className="brand-light">sight</span><small>ENERGY INTELLIGENCE</small></span></a>
      <div className="workspace-label">WORKSPACE <ChevronDown size={13}/></div>
      <div className="site-select"><span className="site-avatar">N</span><span><b>Northstar Campus</b><small>Commercial · 1.2 MW</small></span><ChevronDown size={14}/></div>
      <div className="nav-label">OPERATIONS</div>
      <nav><a className="nav-item active" href="#overview"><Activity size={17}/> Overview <span className="nav-dot"/></a><a className="nav-item" href="#forecast"><BrainCircuit size={17}/> Forecast studio</a><a className="nav-item" href="#recommendations"><Sparkles size={17}/> Recommendations <span className="nav-count">3</span></a><a className="nav-item" href="#history"><Clock3 size={17}/> Run history</a></nav>
      <div className="nav-label data-label">DATA & MODELS</div>
      <button className="nav-item" onClick={() => document.getElementById('csv-file')?.click()}><CloudUpload size={17}/> Import data</button><button className="nav-item" onClick={() => setShowSettings(true)}><Settings2 size={17}/> API settings</button>
      <div className="sidebar-spacer"/>
      <div className="grid-status"><div className="pulse"/><span><b>Grid connection</b><small>{status === 'online' ? 'All systems operational' : status === 'connecting' ? 'Connecting to forecast API' : 'API connection unavailable'}</small></span><span className={`status-pill ${status}`}>{status === 'online' ? 'LIVE' : status === 'connecting' ? 'WAIT' : 'OFF'}</span></div>
      <div className="profile"><div className="profile-avatar">PS</div><span><b>Parvatham Siva</b><small>Energy analyst</small></span><button className="icon-button"><Menu size={17}/></button></div>
    </aside>

    <main className="main-content" id="overview">
      <header className="topbar"><button className="icon-button mobile-toggle" onClick={() => setMobileMenu(!mobileMenu)}><Menu size={20}/></button><div className="breadcrumbs">Operations <span>/</span> <b>Load forecast</b></div><div className="top-actions"><div className="live-indicator"><i/> Live data</div><span className="top-divider"/><span className="top-date"><CalendarClock size={15}/> {new Date().toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</span><button className="icon-button settings-trigger" onClick={() => setShowSettings(true)} aria-label="Settings"><Settings2 size={18}/></button></div></header>
      <section className="page-heading"><div><div className="eyebrow"><span className="eyebrow-line"/> ENERGY OPERATIONS <span className="source-chip">{data?.source === 'demo' ? 'DEMO DATA' : data?.source || 'LOADING'}</span></div><h1>Load forecast</h1><p>See what’s coming. Make better energy decisions.</p></div><div className="heading-actions"><button className="button secondary" onClick={() => document.getElementById('csv-file')?.click()} disabled={busy}><CloudUpload size={16}/> Import CSV</button><input id="csv-file" type="file" accept=".csv,text/csv" onChange={onUpload} hidden/><button className="button primary" onClick={generate} disabled={busy || status !== 'online'}>{busy ? <LoaderCircle className="spin" size={16}/> : <Sparkles size={16}/>} Generate forecast</button></div></section>
      {error && <div className="alert"><AlertTriangle size={16}/><span>{error}</span><button onClick={load}>Retry</button></div>}

      <section className="metric-grid">
        <MetricCard icon={Gauge} label="Forecast peak" value={format(metrics.peak_kw)} unit="kW" note={peakTime ? dateTime(peakTime) : 'Next 48 hours'} direction="up" tone="mint"/>
        <MetricCard icon={Activity} label="Average demand" value={format(metrics.average_kw)} unit="kW" note="Across forecast window" tone="blue"/>
        <MetricCard icon={Leaf} label="Projected energy" value={format(metrics.energy_mwh, 1)} unit="MWh" note={`Next ${horizon} hours`} tone="lime"/>
        <MetricCard icon={BrainCircuit} label="Model accuracy" value={format(metrics.confidence_pct, 1)} unit="%" note={`MAE ${format(metrics.mae_kw, 1)} kW`} tone="violet"/>
      </section>

      <section className="content-grid">
        <article className="panel forecast-panel" id="forecast"><div className="panel-header"><div><div className="panel-kicker">DEMAND OUTLOOK</div><h2>Load profile <span className="panel-period">· Next {horizon}h</span></h2><p className="panel-subtitle">Observed demand and model projection <span className="confidence-key"><i/> 80% confidence range</span></p></div><div className="chart-controls"><label className="select-wrap"><SlidersHorizontal size={14}/><select value={horizon} onChange={(e) => setHorizon(Number(e.target.value))}><option value="24">24 hours</option><option value="48">48 hours</option><option value="72">3 days</option><option value="168">7 days</option></select><ChevronDown size={13}/></label><button className="icon-button chart-refresh" onClick={load} title="Refresh"><RefreshCw size={16}/></button></div></div>
          <div className="chart-legend"><span><i className="legend-dot actual"/>Actual load</span><span><i className="legend-dot prediction"/>Forecast</span><span className="legend-updated">UPDATED {metrics.updated_at ? new Date(metrics.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}</span></div>
          <div className="chart-wrap">{data ? <ResponsiveContainer width="100%" height="100%"><AreaChart data={chartData} margin={{ top: 8, right: 12, left: -15, bottom: 0 }}><defs><linearGradient id="actualFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#90e6bf" stopOpacity={0.2}/><stop offset="95%" stopColor="#90e6bf" stopOpacity={0}/></linearGradient><linearGradient id="forecastFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#c7f36b" stopOpacity={0.14}/><stop offset="95%" stopColor="#c7f36b" stopOpacity={0}/></linearGradient></defs><CartesianGrid stroke="#283332" strokeDasharray="3 5" vertical={false}/><XAxis dataKey="time" tickFormatter={shortTime} interval={Math.max(1, Math.floor(chartData.length / 8))} tick={{ fill: '#899795', fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={18}/><YAxis tickFormatter={(v) => `${v}`} tick={{ fill: '#899795', fontSize: 11 }} axisLine={false} tickLine={false} domain={[0, 'dataMax + 25']}/><Tooltip labelFormatter={(v) => new Date(v).toLocaleString()} formatter={(v, name) => [`${format(v, 1)} kW`, name === 'actual' ? 'Actual load' : name === 'forecast' ? 'Forecast' : name]} contentStyle={{ background: '#17211f', border: '1px solid #34423e', borderRadius: 10, color: '#f0f7f1', fontSize: 12 }} labelStyle={{ color: '#aab7b2' }}/><Area type="monotone" dataKey="actual" stroke="#86d9b0" strokeWidth={2} fill="url(#actualFill)" connectNulls={false} dot={false}/><Area type="monotone" dataKey="rangeBase" stackId="interval" stroke="none" fill="transparent" fillOpacity={0} connectNulls={false} dot={false}/><Area type="monotone" dataKey="rangeWidth" stackId="interval" stroke="none" fill="#c7f36b" fillOpacity={0.13} connectNulls={false} dot={false}/><Area type="monotone" dataKey="forecast" stroke="#c7f36b" strokeWidth={2.5} strokeDasharray="6 4" fill="url(#forecastFill)" connectNulls={false} dot={false}/></AreaChart></ResponsiveContainer> : <div className="loading-state"><LoaderCircle className="spin" size={22}/> Connecting to energy API…</div>}</div>
          <div className="chart-footer"><span><i className="footer-bar"/> Hourly interval</span><span>Forecast horizon <b>{horizon} hours</b></span><span>Model <b>Seasonal Ridge v1.0</b></span></div>
        </article>
        <aside className="panel insight-panel" id="recommendations"><div className="insight-heading"><div className="insight-icon"><Sparkles size={17}/></div><div><div className="panel-kicker">AI ENERGY ADVISOR</div><h2>Recommended actions</h2></div><span className="rec-count">{data?.recommendations?.length || 0}</span></div><p className="insight-intro">Actions based on your latest demand forecast.</p><div className="recommendation-list">{data?.recommendations?.map((rec, i) => <article className="recommendation" key={rec.title}><div className={`rec-priority ${rec.priority.toLowerCase()}`}>{rec.priority === 'High' ? <Zap size={14}/> : rec.priority === 'Medium' ? <BatteryCharging size={14}/> : <Activity size={14}/>}</div><div className="rec-copy"><div className="rec-topline"><span className={`priority-label ${rec.priority.toLowerCase()}`}>{rec.priority} priority</span><span className="rec-number">0{i + 1}</span></div><h3>{rec.title}</h3><p>{rec.detail}</p><div className="rec-impact"><span>{rec.impact}</span><ArrowUpRight size={13}/></div></div></article>) || <div className="empty-rec">Forecast recommendations will appear here.</div>}</div><button className="advisor-link" onClick={() => document.getElementById('history')?.scrollIntoView({ behavior: 'smooth' })}>View forecast runs <span>→</span></button></aside>
      </section>

      <section className="bottom-grid"><article className="panel peak-panel"><div className="panel-header compact"><div><div className="panel-kicker">UPCOMING PEAK WINDOW</div><h2>Plan before demand rises</h2></div><span className="peak-badge"><Activity size={13}/> {peakTime ? 'NEXT ' + Math.max(1, Math.ceil(horizon / 24)) + ' DAYS' : 'AWAITING DATA'}</span></div><div className="peak-content"><div className="peak-value"><span>{format(metrics.peak_kw)}</span><small>kW forecast peak</small></div><div className="peak-divider"/><div className="peak-time"><div className="mini-icon"><Clock3 size={16}/></div><span><small>EXPECTED AT</small><b>{peakTime ? dateTime(peakTime) : '—'}</b></span></div><div className="peak-advice"><div className="mini-icon lime"><BatteryCharging size={16}/></div><span><small>OPPORTUNITY</small><b>Shift flexible load before peak</b></span></div></div></article>
        <article className="panel source-panel"><div className="source-top"><div className="source-icon"><Activity size={17}/></div><span className="source-online"><i/> {status === 'online' ? 'Connected' : status}</span></div><div className="panel-kicker">FORECAST SOURCE</div><h2>{uploadName || (data?.source === 'demo' ? 'Northstar sample meter' : data?.source || 'Waiting for data')}</h2><p>{format(metrics.observations)} hourly records · {metrics.confidence_pct ? `${format(metrics.confidence_pct, 1)}% confidence` : 'No forecast yet'}</p><div className="source-actions"><button onClick={() => document.getElementById('csv-file')?.click()}><CloudUpload size={14}/> Import data</button><button onClick={resetDemo}><RefreshCw size={13}/> Use demo</button></div></article>
      </section>

      <section className="panel history-panel" id="history"><div className="panel-header history-heading"><div><div className="panel-kicker">RECENT ACTIVITY</div><h2>Forecast runs</h2></div><button className="text-button" onClick={load}>Refresh <RefreshCw size={13}/></button></div>{runs.length ? <div className="table-scroll"><table><thead><tr><th>RUN</th><th>CREATED</th><th>HORIZON</th><th>PEAK</th><th>AVG. LOAD</th><th>MAE</th><th>STATUS</th></tr></thead><tbody>{runs.map((run) => <tr key={run.id}><td><span className="run-icon"><BrainCircuit size={14}/></span> <b>FC-{String(run.id).padStart(4, '0')}</b></td><td>{new Date(run.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td><td>{run.horizon}h</td><td>{format(run.peak_kw)} kW</td><td>{format(run.average_kw)} kW</td><td>{format(run.mae_kw, 1)} kW</td><td><span className="run-status"><Check size={12}/> Complete</span></td></tr>)}</tbody></table></div> : <div className="no-runs"><span className="empty-icon"><BrainCircuit size={18}/></span><span><b>No saved forecast runs yet</b><small>Generate a forecast to add the first run to your history.</small></span><button className="button secondary small" onClick={generate} disabled={busy || status !== 'online'}><Sparkles size={14}/> Run forecast</button></div>}</section>
      <footer className="footer"><span>GRIDSIGHT <i>·</i> ENERGY INTELLIGENCE PLATFORM</span><span>Models are advisory; validate actions against site operating limits.</span></footer>
    </main>
    {showSettings && <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setShowSettings(false)}><section className="settings-modal"><button className="modal-close icon-button" onClick={() => setShowSettings(false)}>×</button><div className="settings-symbol"><Settings2 size={19}/></div><div className="panel-kicker">CONNECTION SETTINGS</div><h2>Connect your forecast API</h2><p>Set the base address for your GridSight backend. Default: http://localhost:8000</p><label className="api-input-label">API BASE URL<input value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} placeholder="http://localhost:8000"/></label><label className="api-input-label token-label">BEARER TOKEN <span>(optional)</span><input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="Leave blank for local development" autoComplete="off"/></label><div className="modal-actions"><button className="button secondary" onClick={() => setShowSettings(false)}>Cancel</button><button className="button primary" onClick={saveApi}><Check size={15}/> Save connection</button></div></section></div>}
  </div>;
}

export default App;
