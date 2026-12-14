// Skill 11 Backend: REST API + Static SPA Server
// Zero external dependencies (pure Node.js http/fs/url).
// Serves the interactive $1-$10 Trader Dashboard and all pipeline API endpoints.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_DIR, DATA_DIR, OHLCV_DIR, ROOT_DIR, loadConfig, readJson, writeJsonAtomic, getSecUserAgent } from './lib/io.mjs';
import { runFullPipeline } from './pipeline.mjs';
import { calcIndicatorsForBars } from './modules/s02_indicators.mjs';
import { calculateTradePlan, runRiskSizer } from './modules/s09_risk.mjs';
import { getNyseClock } from './modules/s10_alerts.mjs';
import { OHLCV_5M_DIR, runDayTradeScanner } from './modules/s11_daytrade.mjs';

const FRONTEND_DIR = path.join(ROOT_DIR, 'frontend');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

let scanState = {
  running: false,
  mode: 'demo',
  step: 0,
  total: 10,
  label: 'Idle',
  last_live_run_ms: 0,
  last_completed_at: null,
  last_duration_ms: null,
  last_error: null
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) { reject(new Error('Body too large')); req.destroy(); }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

function serveStatic(reqPath, res) {
  const clean = reqPath === '/' ? '/index.html' : reqPath.split('?')[0];
  const full = path.normalize(path.join(FRONTEND_DIR, clean));
  if (!full.startsWith(FRONTEND_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    const idx = path.join(FRONTEND_DIR, 'index.html');
    if (fs.existsSync(idx)) {
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      return fs.createReadStream(idx).pipe(res);
    }
    res.writeHead(404);
    return res.end('Not found');
  }
  const ext = path.extname(full).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(full).pipe(res);
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  // GET /api/health
  if (req.method === 'GET' && pathname === '/api/health') {
    const uni = readJson(path.join(DATA_DIR, 'universe.json'));
    return sendJson(res, 200, {
      status: 'ok',
      clock: getNyseClock(new Date()),
      data_mode: uni?.mode || scanState.mode,
      last_scan_as_of: uni?.as_of || scanState.last_completed_at,
      sec_user_agent_configured: Boolean(getSecUserAgent()),
      scan_state: scanState
    });
  }

  // POST /api/config/sec
  if (req.method === 'POST' && pathname === '/api/config/sec') {
    if (process.env.SEC_USER_AGENT && process.env.SEC_USER_AGENT.includes('@')) {
      return sendJson(res, 403, { error: 'SEC_USER_AGENT is managed by server environment variables.' });
    }
    const body = await readBody(req);
    const ua = String(body.sec_user_agent || '').trim();
    if (!ua || !ua.includes('@') || ua.includes('you@example.com') || ua.length < 6) {
      return sendJson(res, 400, { error: 'Please provide your real name and email, e.g. "Alex Smith alex@domain.com".' });
    }
    const cfgPath = path.join(CONFIG_DIR, 'app_config.json');
    const cfg = loadConfig('app_config.json');
    cfg.sec_user_agent = ua;
    writeJsonAtomic(cfgPath, cfg);
    return sendJson(res, 200, { ok: true, sec_user_agent_configured: true });
  }

  // POST /api/scan/run
  if (req.method === 'POST' && pathname === '/api/scan/run') {
    if (scanState.running) {
      return sendJson(res, 409, { error: 'Scan already in progress', scan_state: scanState });
    }
    const body = await readBody(req);
    const mode = urlObj.searchParams.get('mode') || body.mode || 'live';
    const maxCandidates = Number(urlObj.searchParams.get('limit') || body.limit || 0) || null;
    const appCfg = loadConfig('app_config.json');
    const cooldownMs = (appCfg.live_scan_cooldown_sec ?? 15) * 1000;

    if (mode === 'live' && Date.now() - scanState.last_live_run_ms < cooldownMs) {
      const waitSec = Math.ceil((cooldownMs - (Date.now() - scanState.last_live_run_ms)) / 1000);
      return sendJson(res, 429, { error: `Live scan rate-limit cooldown: wait ${waitSec}s before re-querying free feeds.` });
    }

    scanState = {
      ...scanState,
      running: true,
      mode,
      step: 0,
      label: 'Starting scan...',
      last_error: null
    };

    try {
      const customWatchlist = Array.isArray(body.watchlist) && body.watchlist.length ? body.watchlist : null;
      const result = await runFullPipeline({
        mode,
        customWatchlist,
        maxCandidates,
        onStage: ({ step, total, label }) => {
          scanState.step = step;
          scanState.total = total;
          scanState.label = label;
        }
      });
      scanState.running = false;
      scanState.label = 'Complete';
      scanState.last_completed_at = new Date().toISOString();
      scanState.last_duration_ms = result.duration_ms;
      if (mode === 'live') scanState.last_live_run_ms = Date.now();

      return sendJson(res, 200, {
        ok: true,
        mode,
        duration_ms: result.duration_ms,
        counts: result.top3.counts,
        market_regime_note: result.top3.market_regime_note,
        top3: result.top3.top3
      });
    } catch (err) {
      scanState.running = false;
      scanState.last_error = err.message;
      return sendJson(res, 500, { error: err.message });
    }
  }

  // GET /api/top3
  if (req.method === 'GET' && pathname === '/api/top3') {
    const top3 = readJson(path.join(DATA_DIR, 'top3.json'));
    const tradePlan = readJson(path.join(DATA_DIR, 'trade_plan.json'));
    const universe = readJson(path.join(DATA_DIR, 'universe.json'));
    if (!top3) return sendJson(res, 404, { error: 'No scan data yet. Run POST /api/scan/run first.' });
    return sendJson(res, 200, { mode: universe?.mode || 'demo', top3, trade_plan: tradePlan });
  }

  // GET /api/daytrade (Optional 5m Intraday Day-Trade Recommendations)
  if (req.method === 'GET' && pathname === '/api/daytrade') {
    const daytrade = readJson(path.join(DATA_DIR, 'daytrade.json'));
    const dayPlan = readJson(path.join(DATA_DIR, 'daytrade_plan.json'));
    const universe = readJson(path.join(DATA_DIR, 'universe.json'));
    if (!daytrade) return sendJson(res, 404, { error: 'No intraday day-trade scan yet. Click Run Scan.' });
    return sendJson(res, 200, { mode: universe?.mode || 'demo', top3: daytrade, trade_plan: dayPlan });
  }

  // POST /api/daytrade/run (Quick 5m intraday refresh without re-running full daily universe)
  if (req.method === 'POST' && pathname === '/api/daytrade/run') {
    const body = await readBody(req);
    const universe = readJson(path.join(DATA_DIR, 'universe.json'));
    const mode = urlObj.searchParams.get('mode') || body.mode || universe?.mode || 'live';
    try {
      const dt = await runDayTradeScanner({ mode });
      return sendJson(res, 200, { ok: true, mode, top3: dt.daytrade, trade_plan: dt.tradePlan });
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  // GET /api/scanner
  if (req.method === 'GET' && pathname === '/api/scanner') {
    const top3 = readJson(path.join(DATA_DIR, 'top3.json'));
    if (!top3) return sendJson(res, 404, { error: 'No scan data yet.' });
    const minSafety = Number(urlObj.searchParams.get('min_safety') || 0);
    const sector = urlObj.searchParams.get('sector') || '';
    const patternQ = (urlObj.searchParams.get('pattern') || '').toLowerCase();

    const filterList = (list) => (list || []).filter((r) => {
      if (minSafety && (r.scores?.safety ?? 0) < minSafety) return false;
      if (sector && sector !== 'ALL' && r.sector !== sector) return false;
      if (patternQ && !(r.primary_pattern || '').toLowerCase().includes(patternQ)) return false;
      return true;
    });

    const eligibleAndRunner = [...(top3.top3 || []), ...(top3.runner_ups || [])];
    return sendJson(res, 200, {
      as_of: top3.as_of,
      counts: top3.counts,
      eligible: filterList(eligibleAndRunner),
      disqualified: filterList(top3.disqualified || [])
    });
  }

  // GET /api/ticker/:symbol (supports ?tf=5m for Day Trade intraday chart & patterns)
  const tickerMatch = pathname.match(/^\/api\/ticker\/([A-Za-z0-9._-]+)$/);
  if (req.method === 'GET' && tickerMatch) {
    const sym = tickerMatch[1].toUpperCase();
    const tf = urlObj.searchParams.get('tf') || '1d';
    const uni = readJson(path.join(DATA_DIR, 'universe.json'), { candidates: [] });
    const candidate = (uni.candidates || []).find((c) => c.ticker === sym);
    if (!candidate) return sendJson(res, 404, { error: `Ticker ${sym} not found in current scan` });

    const ohlcv = readJson(path.join(OHLCV_DIR, `${sym}.json`), { bars: [] });
    let technicals = readJson(path.join(DATA_DIR, 'technicals.json'), { tickers: {} }).tickers?.[sym] || null;
    let patterns = readJson(path.join(DATA_DIR, 'patterns.json'), { tickers: {} }).tickers?.[sym] || null;
    const news = readJson(path.join(DATA_DIR, 'news.json'), { tickers: {} }).tickers?.[sym] || null;
    const fundamentals = readJson(path.join(DATA_DIR, 'fundamentals.json'), { tickers: {} }).tickers?.[sym] || null;
    const safety = readJson(path.join(DATA_DIR, 'safety.json'), { tickers: {} }).tickers?.[sym] || null;
    const smartMoney = readJson(path.join(DATA_DIR, 'smart_money.json'), { tickers: {} }).tickers?.[sym] || null;
    const tradePlan = readJson(path.join(DATA_DIR, tf === '5m' ? 'daytrade_plan.json' : 'trade_plan.json'), { plans: [] });
    const plan = (tradePlan.plans || []).find((p) => p.ticker === sym) || null;

    let chartSeries = null;
    if (tf === '5m') {
      const intra = readJson(path.join(OHLCV_5M_DIR, `${sym}.json`));
      if (intra && intra.chart) {
        chartSeries = { ...intra.chart, timeframe: '5m' };
        technicals = { ...(technicals || {}), ...(intra.technicals || {}), trend_regime: intra.technicals?.above_vwap ? 'ABOVE_VWAP' : 'BELOW_VWAP' };
        patterns = intra.patterns || patterns;
      }
    }
    if (!chartSeries && ohlcv.bars && ohlcv.bars.length >= 30) {
      const { series } = calcIndicatorsForBars(ohlcv.bars);
      const sliceFrom = Math.max(0, ohlcv.bars.length - 130);
      chartSeries = {
        timeframe: '1d',
        bars: ohlcv.bars.slice(sliceFrom),
        ema9: series.ema9.slice(sliceFrom),
        ema20: series.ema20.slice(sliceFrom),
        ema50: series.ema50.slice(sliceFrom),
        sma200: series.sma200.slice(sliceFrom)
      };
    }

    return sendJson(res, 200, {
      ticker: sym,
      timeframe: chartSeries?.timeframe || '1d',
      candidate,
      chart: chartSeries,
      technicals,
      patterns,
      news,
      fundamentals,
      safety,
      smart_money: smartMoney,
      trade_plan: plan
    });
  }

  // POST /api/risk/calculate
  if (req.method === 'POST' && pathname === '/api/risk/calculate') {
    const body = await readBody(req);
    const strategy = body.strategy || 'swing';
    const isDay = strategy === 'daytrade';
    const sourceData = readJson(path.join(DATA_DIR, isDay ? 'daytrade.json' : 'top3.json'), { top3: [] });
    const technicals = readJson(path.join(DATA_DIR, 'technicals.json'), { tickers: {} });
    const overrides = {
      account_budget_usd: Number(body.account_budget_usd ?? 5000),
      max_risk_per_trade_pct: Number(body.max_risk_per_trade_pct ?? 1.5),
      cash_buffer_pct: Number(body.cash_buffer_pct ?? 20),
      max_position_pct: Number(body.max_position_pct ?? 20),
      max_order_usd: Number(body.max_order_usd ?? 1500),
      ...(isDay ? { min_risk_reward: 1.6 } : {})
    };
    const plan = !isDay && body.persist
      ? runRiskSizer(sourceData, technicals, overrides)
      : calculateTradePlan(sourceData, technicals, overrides);
    if (isDay && body.persist) writeJsonAtomic(path.join(DATA_DIR, 'daytrade_plan.json'), plan);
    return sendJson(res, 200, plan);
  }

  // GET /api/alerts
  if (req.method === 'GET' && pathname === '/api/alerts') {
    const alerts = readJson(path.join(DATA_DIR, 'alerts.json'), { active_alerts: [] });
    return sendJson(res, 200, { ...alerts, clock: getNyseClock(new Date()) });
  }

  return sendJson(res, 404, { error: 'Unknown API route' });
}

export async function startServer(portOverride = null) {
  const appCfg = loadConfig('app_config.json');
  const port = Number(portOverride || process.env.PORT || appCfg.port || 3000);
  const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');

  // Auto-bootstrap instant fallback data on fresh cloud boot so health check passes immediately
  const hadData = fs.existsSync(path.join(DATA_DIR, 'top3.json'));
  if (!hadData) {
    await runFullPipeline({ mode: 'demo' });
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://localhost:${port}`);
    if (urlObj.pathname.startsWith('/api/')) {
      return handleApi(req, res, urlObj);
    }
    return serveStatic(urlObj.pathname, res);
  });

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      console.log(`$1-$10 Trader Dashboard running at http://${host}:${port}`);
      // On fresh cloud boot with default_mode=live, automatically kick off a real live scan in background
      if (!hadData && appCfg.default_mode === 'live' && !portOverride) {
        scanState.running = true;
        scanState.mode = 'live';
        scanState.label = 'Running initial live market scan...';
        runFullPipeline({
          mode: 'live',
          onStage: ({ step, total, label }) => {
            scanState.step = step;
            scanState.total = total;
            scanState.label = label;
          }
        }).then((res) => {
          scanState.running = false;
          scanState.label = 'Complete';
          scanState.last_completed_at = new Date().toISOString();
          scanState.last_duration_ms = res.duration_ms;
          scanState.last_live_run_ms = Date.now();
          console.log(`Initial live scan complete in ${res.duration_ms}ms (${res.top3.top3.length} Top-3 picks).`);
        }).catch((err) => {
          scanState.running = false;
          scanState.last_error = err.message;
          console.error('Initial live scan failed (demo fallback active):', err.message);
        });
      }
      resolve(server);
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  startServer();
}
