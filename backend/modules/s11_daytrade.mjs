// Optional Day-Trade Module (5-Minute Intraday Scanner)
// Keeps the existing Daily Swing-Trade engine completely untouched while adding
// optional same-day intraday setups (ORB 30m, VWAP Reclaim & Hold, 5m Bull Flag,
// Prev-Day High Breakout) with Session VWAP, tight intraday stops, and the exact
// same $1-$10 dilution/safety hard-disqualification guard.

import path from 'node:path';
import { DATA_DIR, readJson, writeJsonAtomic, sleep } from '../lib/io.mjs';
import { calcEMA, calcATR, calcRSI } from './s02_indicators.mjs';
import { calculateTradePlan } from './s09_risk.mjs';

export const OHLCV_5M_DIR = path.join(DATA_DIR, 'ohlcv_5m');
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const DAY_HORIZON = 'Same Day (<3:50 PM ET)';

function round2(v) { return Number(v.toFixed(2)); }

async function runPool(items, concurrency, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

// Compute session-resetting VWAP across intraday bars (resets whenever YYYY-MM-DD changes)
export function calcSessionVWAP(bars) {
  const vwap = new Array(bars.length).fill(null);
  let curDay = null;
  let cumPV = 0;
  let cumV = 0;
  for (let i = 0; i < bars.length; i++) {
    const day = String(bars[i].time).slice(0, 10);
    if (day !== curDay) {
      curDay = day;
      cumPV = 0;
      cumV = 0;
    }
    const tp = (bars[i].high + bars[i].low + bars[i].close) / 3;
    cumPV += tp * bars[i].volume;
    cumV += bars[i].volume;
    vwap[i] = cumV > 0 ? cumPV / cumV : bars[i].close;
  }
  return vwap;
}

function buildDemoIntradayBars(ticker, basePrice, style = 'orb') {
  // 2 sessions x 60 5m bars (09:30 -> 14:25)
  const bars = [];
  const days = ['2026-12-10', '2026-12-11'];
  let seed = ticker.split('').reduce((s, c) => s + c.charCodeAt(0) * 31, 7);
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  // Session 1 (previous day): steady range ending slightly below basePrice
  let p = basePrice * 0.965;
  for (let b = 0; b < 54; b++) {
    const mins = 9 * 60 + 30 + b * 5;
    const hh = String(Math.floor(mins / 60)).padStart(2, '0');
    const mm = String(mins % 60).padStart(2, '0');
    const open = p;
    const delta = (rand() - 0.48) * basePrice * 0.006;
    const close = Math.max(1.0, open + delta);
    const high = Math.max(open, close) + basePrice * (0.002 + rand() * 0.003);
    const low = Math.min(open, close) - basePrice * (0.002 + rand() * 0.003);
    p = close;
    bars.push({
      time: `${days[0]} ${hh}:${mm}`,
      open: round2(open), high: round2(high), low: round2(low), close: round2(close),
      volume: Math.round(180000 * (0.7 + rand() * 0.6))
    });
  }

  // Session 2 (today): craft specific intraday pattern ending near basePrice
  const startP = basePrice * 0.972;
  const count = 48; // 09:30 -> 13:25
  for (let b = 0; b < count; b++) {
    const mins = 9 * 60 + 30 + b * 5;
    const hh = String(Math.floor(mins / 60)).padStart(2, '0');
    const mm = String(mins % 60).padStart(2, '0');
    let targetP = startP;
    let volMult = 1.0;

    if (style === 'orb') {
      // Consolidate inside opening 30m range (b 0..5), then break cleanly above ORB high
      if (b < 6) targetP = startP * (1 + (b % 2 === 0 ? 0.004 : -0.003));
      else if (b < 32) targetP = startP * (1.002 + (b - 6) * 0.0005);
      else if (b < 42) targetP = startP * (1.015 + (b - 32) * 0.0012);
      else { targetP = startP * (1.028 + (b - 42) * 0.0015); volMult = 2.2; }
    } else if (style === 'vwap_reclaim') {
      // Dip below VWAP mid-morning, then strong reclaim & higher-low hold
      if (b < 14) targetP = startP * (1.005 - b * 0.0014);
      else if (b < 28) targetP = startP * (0.986 + (b - 14) * 0.0018);
      else if (b < 40) targetP = startP * (1.011 + (b - 28) * 0.0006);
      else { targetP = startP * (1.019 + (b - 40) * 0.0014); volMult = 1.9; }
    } else if (style === 'flag5m') {
      // Morning impulse + tight low-vol pullback + breakout
      if (b < 24) targetP = startP * (1.0 + b * 0.0004);
      else if (b < 36) { targetP = startP * (1.010 + (b - 24) * 0.0032); volMult = 1.9; }
      else if (b < 45) { targetP = startP * (1.047 - (b - 36) * 0.0012); volMult = 0.55; }
      else { targetP = startP * (1.038 + (b - 45) * 0.0055); volMult = 2.3; }
    } else {
      // Choppy / below VWAP (non-qualifying)
      targetP = startP * (1.005 - b * 0.0008 + Math.sin(b * 0.5) * 0.005);
    }

    const prevClose = bars[bars.length - 1].close;
    const open = b === 0 ? startP : prevClose;
    const close = b === count - 1 && style !== 'choppy' ? basePrice : targetP;
    const spread = basePrice * 0.0035;
    const high = Math.max(open, close) + spread * (0.4 + rand() * 0.5);
    const low = Math.min(open, close) - spread * (0.4 + rand() * 0.5);
    bars.push({
      time: `${days[1]} ${hh}:${mm}`,
      open: round2(open), high: round2(high), low: round2(low), close: round2(close),
      volume: Math.round(240000 * volMult * (0.8 + rand() * 0.4))
    });
  }
  return bars;
}

async function fetchYahoo5m(ticker) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=5d&interval=5m`;
  const res = await fetch(url, {
    headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(9000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const result = json?.chart?.result?.[0];
  if (!result) throw new Error('Empty 5m chart');
  const ts = result.timestamp || [];
  const q = result.indicators?.quote?.[0] || {};
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i];
    if ([o, h, l, c].some((x) => x == null || Number.isNaN(x))) continue;
    // Format in US Eastern approx (UTC-5 standard / UTC-4 DST)
    const d = new Date(ts[i] * 1000 - 5 * 3600_000);
    const timeStr = `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)}`;
    bars.push({
      time: timeStr,
      open: round2(o), high: round2(h), low: round2(l), close: round2(c),
      volume: Math.max(0, Math.round(v || 0))
    });
  }
  return bars;
}

export function analyzeIntraday5m(bars) {
  if (!bars || bars.length < 25) return null;
  const n = bars.length;
  const closes = bars.map((b) => b.close);
  const vols = bars.map((b) => b.volume);
  const vwap = calcSessionVWAP(bars);
  const ema9 = calcEMA(closes, 9);
  const ema20 = calcEMA(closes, 20);
  const rsi14 = calcRSI(closes, 14);
  const atr14 = calcATR(bars, 14);

  // Split latest trading session vs prior session
  const lastDay = bars[n - 1].time.slice(0, 10);
  const sessionStart = bars.findIndex((b) => b.time.slice(0, 10) === lastDay);
  const sessionBars = bars.slice(sessionStart);
  const priorBars = bars.slice(0, sessionStart);
  if (sessionBars.length < 8) return null;

  const last = bars[n - 1];
  const curVwap = vwap[n - 1];
  const curEma9 = ema9[n - 1];
  const curEma20 = ema20[n - 1];
  const curAtr = atr14[n - 1] || last.close * 0.008;
  const curRsi = rsi14[n - 1] ?? 55;

  const recent20Vols = vols.slice(Math.max(0, n - 21), n - 1);
  const avgBarVol = recent20Vols.reduce((a, b) => a + b, 0) / Math.max(1, recent20Vols.length);
  const barRvol = avgBarVol > 0 ? last.volume / avgBarVol : 1;

  // Opening Range (first 6 x 5m bars = first 30 mins of latest session)
  const orbSlice = sessionBars.slice(0, Math.min(6, sessionBars.length));
  const orbHigh = Math.max(...orbSlice.map((b) => b.high));
  const orbLow = Math.min(...orbSlice.map((b) => b.low));
  const prevDayHigh = priorBars.length ? Math.max(...priorBars.slice(-78).map((b) => b.high)) : null;

  const aboveVwap = curVwap != null && last.close >= curVwap * 0.998;
  const patterns = [];

  const pushPattern = ({ name, status, confidence, entry, stop, target, volConfirmed, overlays }) => {
    const risk = entry - stop;
    const reward = target - entry;
    if (risk <= 0 || reward <= 0) return;
    const rr = Number((reward / risk).toFixed(2));
    if (rr < 1.5) return;
    patterns.push({
      name,
      category: 'INTRADAY_5M',
      bias: 'BULLISH',
      status,
      confidence: Math.min(96, Math.max(50, Math.round(confidence))),
      entry_trigger: round2(entry),
      invalidation_stop: round2(stop),
      measured_target: round2(target),
      risk_reward: rr,
      est_horizon: DAY_HORIZON,
      volume_confirmed: Boolean(volConfirmed),
      detected_on: last.time,
      overlay_points: overlays
    });
  };

  // 1. 5m Intraday Bull Flag
  if (aboveVwap && sessionBars.length >= 14) {
    const poleSlice = sessionBars.slice(-14, -5);
    const flagSlice = sessionBars.slice(-5, -1);
    const poleLow = Math.min(...poleSlice.map((b) => b.low));
    const poleHigh = Math.max(...poleSlice.map((b) => b.high));
    const poleGain = (poleHigh - poleLow) / poleLow;
    const flagLow = Math.min(...flagSlice.map((b) => b.low));
    const flagHigh = Math.max(...flagSlice.map((b) => b.high));
    const retrace = poleHigh > poleLow ? (poleHigh - flagLow) / (poleHigh - poleLow) : 1;
    const poleVol = poleSlice.reduce((s, b) => s + b.volume, 0) / poleSlice.length;
    const flagVol = flagSlice.reduce((s, b) => s + b.volume, 0) / flagSlice.length;

    if (poleGain >= 0.022 && retrace >= 0.05 && retrace <= 0.52 && flagVol < poleVol * 0.9 && last.close >= flagHigh * 0.995) {
      const entry = Math.max(last.close, flagHigh);
      const stop = Math.min(flagLow - curAtr * 0.25, entry - curAtr * 1.1);
      const target = entry + Math.max(poleHigh - poleLow, (entry - stop) * 2.1);
      pushPattern({
        name: '5m Intraday Bull Flag',
        status: last.close >= flagHigh ? 'BREAKOUT_TRIGGERED' : 'FORMING',
        confidence: 76 + (barRvol >= 1.3 ? 10 : 0) + (curEma9 > curEma20 ? 5 : 0),
        entry, stop, target,
        volConfirmed: barRvol >= 1.25,
        overlays: [
          { time: poleSlice[0].time, price: round2(poleLow), label: '5m Pole' },
          { time: poleSlice[poleSlice.length - 1].time, price: round2(poleHigh), label: 'Peak' },
          { time: flagSlice[flagSlice.length - 1].time, price: round2(flagLow), label: 'Flag Low' },
          { time: last.time, price: round2(entry), label: 'Break' }
        ]
      });
    }
  }

  // 2. Opening Range Breakout (ORB 30m)
  if (aboveVwap && sessionBars.length >= 8 && last.close >= orbHigh * 0.996 && last.close <= orbHigh * 1.045) {
    const entry = Math.max(orbHigh, last.close);
    const stop = Math.min(Math.max(curVwap - curAtr * 0.4, (orbHigh + orbLow) / 2), entry - curAtr * 1.2);
    const range = Math.max(orbHigh - orbLow, curAtr * 2.5);
    const target = entry + Math.max(range * 1.3, (entry - stop) * 2.0);
    pushPattern({
      name: 'Opening Range Breakout (ORB 30m)',
      status: last.close > orbHigh ? 'BREAKOUT_TRIGGERED' : 'FORMING',
      confidence: 74 + (barRvol >= 1.3 ? 9 : 0) + (curEma9 > curEma20 ? 6 : 0),
      entry, stop, target,
      volConfirmed: barRvol >= 1.2,
      overlays: [
        { time: orbSlice[0].time, price: round2(orbHigh), label: 'ORB Start' },
        { time: orbSlice[orbSlice.length - 1].time, price: round2(orbHigh), label: 'ORB High' },
        { time: last.time, price: round2(last.close), label: 'Break' }
      ]
    });
  }

  // 3. VWAP Reclaim & Hold
  if (aboveVwap && sessionBars.length >= 10) {
    let dippedBelowIdx = -1;
    for (let i = sessionStart + 1; i < n - 3; i++) {
      if (bars[i].close < vwap[i] * 0.996) dippedBelowIdx = i;
    }
    const heldAboveLast3 = bars.slice(n - 3).every((b, k) => b.close >= vwap[n - 3 + k] * 0.998);
    if (dippedBelowIdx >= 0 && heldAboveLast3 && curEma9 >= curVwap * 0.998) {
      const entry = last.close;
      const stop = Math.min(curVwap - curAtr * 0.5, entry - curAtr * 1.2);
      const target = entry + (entry - stop) * 2.1;
      pushPattern({
        name: 'VWAP Reclaim & Hold',
        status: 'RETESTING',
        confidence: 73 + (barRvol >= 1.2 ? 9 : 0) + (curRsi >= 50 && curRsi <= 72 ? 5 : 0),
        entry, stop, target,
        volConfirmed: barRvol >= 1.2,
        overlays: [
          { time: bars[dippedBelowIdx].time, price: round2(bars[dippedBelowIdx].low), label: 'Dip' },
          { time: bars[n - 3].time, price: round2(vwap[n - 3]), label: 'VWAP Hold' },
          { time: last.time, price: round2(last.close), label: 'Push' }
        ]
      });
    }
  }

  // 4. Previous-Day High Breakout
  if (aboveVwap && prevDayHigh != null && last.close >= prevDayHigh * 0.997 && last.close <= prevDayHigh * 1.04) {
    const entry = Math.max(prevDayHigh, last.close);
    const stop = Math.min(prevDayHigh - curAtr * 0.8, curVwap - curAtr * 0.3, entry - curAtr * 1.2);
    const target = entry + (entry - stop) * 2.1;
    pushPattern({
      name: 'Prev-Day High Breakout',
      status: last.close > prevDayHigh ? 'BREAKOUT_TRIGGERED' : 'FORMING',
      confidence: 72 + (barRvol >= 1.3 ? 10 : 0),
      entry, stop, target,
      volConfirmed: barRvol >= 1.25,
      overlays: [
        { time: sessionBars[0].time, price: round2(prevDayHigh), label: 'PDH' },
        { time: last.time, price: round2(last.close), label: 'Break' }
      ]
    });
  }

  // 5. 5m EMA9 / VWAP Trend Continuation Pullback (strong intraday uptrend above VWAP)
  if (aboveVwap && curEma9 && curEma20 && curEma9 > curEma20 && last.close >= curEma9 * 0.996 && sessionBars.length >= 10) {
    const recent4Low = Math.min(...sessionBars.slice(-5).map((b) => b.low));
    const pulledNearEma = recent4Low <= curEma9 * 1.008 && recent4Low >= curVwap * 0.994;
    if (pulledNearEma && curRsi >= 48 && curRsi <= 74) {
      const entry = last.close;
      const stop = Math.min(recent4Low - curAtr * 0.3, curVwap - curAtr * 0.3, entry - curAtr * 1.1);
      const target = entry + (entry - stop) * 2.05;
      pushPattern({
        name: '5m EMA9/VWAP Trend Pullback',
        status: last.close > last.open ? 'RETESTING' : 'FORMING',
        confidence: 70 + (barRvol >= 1.15 ? 8 : 0),
        entry, stop, target,
        volConfirmed: barRvol >= 1.15,
        overlays: [
          { time: sessionBars[Math.max(0, sessionBars.length - 6)].time, price: round2(curVwap), label: 'VWAP' },
          { time: sessionBars[sessionBars.length - 2].time, price: round2(recent4Low), label: 'EMA9 Dip' },
          { time: last.time, price: round2(last.close), label: 'Bounce' }
        ]
      });
    }
  }

  patterns.sort((a, b) => b.confidence - a.confidence);
  const primary = patterns[0] || null;

  let techScore = 30;
  if (aboveVwap) techScore += 25;
  if (curEma9 && curEma20 && last.close > curEma9 && curEma9 > curEma20) techScore += 20;
  if (curRsi >= 48 && curRsi <= 72) techScore += 15;
  if (barRvol >= 1.3) techScore += 10;

  return {
    snapshot: {
      close: last.close,
      vwap: round2(curVwap),
      above_vwap: aboveVwap,
      ema_9: curEma9 ? round2(curEma9) : null,
      ema_20: curEma20 ? round2(curEma20) : null,
      rsi_14: Number(curRsi.toFixed(1)),
      atr_14: Number(curAtr.toFixed(3)),
      atr_pct: Number(((curAtr / Math.max(0.01, last.close)) * 100).toFixed(2)),
      orb_high: round2(orbHigh),
      orb_low: round2(orbLow),
      prev_day_high: prevDayHigh ? round2(prevDayHigh) : null,
      bar_rvol: Number(barRvol.toFixed(2)),
      technical_score: Math.min(100, techScore)
    },
    patterns: {
      pattern_score: primary ? Math.min(98, primary.confidence + (patterns.length > 1 ? 6 : 0)) : 20,
      bearish_warning: !aboveVwap,
      primary_setup: primary ? primary.name : (aboveVwap ? 'Above VWAP (No Trigger)' : 'Below VWAP'),
      primary_pattern_obj: primary,
      candlestick_signal: aboveVwap ? 'Above Session VWAP' : 'Below Session VWAP',
      patterns
    },
    chart: {
      bars: bars.slice(-90),
      vwap: vwap.slice(-90),
      ema9: ema9.slice(-90),
      ema20: ema20.slice(-90),
      ema50: new Array(Math.min(90, bars.length)).fill(null),
      sma200: new Array(Math.min(90, bars.length)).fill(null)
    }
  };
}

export async function runDayTradeScanner({ mode = 'demo', universe = null, safety = null, news = null, onProgress = null } = {}) {
  const uni = universe || readJson(path.join(DATA_DIR, 'universe.json'), { candidates: [] });
  const saf = safety || readJson(path.join(DATA_DIR, 'safety.json'), { tickers: {} });
  const nws = news || readJson(path.join(DATA_DIR, 'news.json'), { tickers: {} });
  const asOf = new Date().toISOString();

  // Select top 40 most active $1-$10 candidates for 5m intraday scan (keep traps in audit too!)
  const pool = [...(uni.candidates || [])]
    .sort((a, b) => (b.rvol * Math.log10(Math.max(10, b.avg_dollar_vol_20d))) - (a.rvol * Math.log10(Math.max(10, a.avg_dollar_vol_20d))))
    .slice(0, 40);

  const demoStyles = { SOFI: 'orb', RKLB: 'flag5m', NU: 'vwap_reclaim', GRAB: 'orb', BTG: 'flag5m', NOK: 'vwap_reclaim', ACHR: 'orb' };
  const eligible = [];
  const runnerUps = [];
  const disqualified = [];
  const intradayTechMap = {};

  let done = 0;
  await runPool(pool, 6, async (cand) => {
    const sym = cand.ticker;
    let bars = null;
    try {
      if (mode === 'demo') {
        bars = buildDemoIntradayBars(sym, cand.price, demoStyles[sym] || 'choppy');
      } else {
        bars = await fetchYahoo5m(sym);
        await sleep(80);
      }
      done++;
      if (onProgress && (done % 5 === 0 || done === pool.length)) {
        onProgress(`Analyzed 5m intraday candles for ${done}/${pool.length} stocks...`);
      }
    } catch {
      return;
    }

    const analysis = analyzeIntraday5m(bars);
    if (!analysis) return;

    writeJsonAtomic(path.join(OHLCV_5M_DIR, `${sym}.json`), {
      ticker: sym,
      as_of: asOf,
      timeframe: '5m',
      chart: analysis.chart,
      technicals: analysis.snapshot,
      patterns: analysis.patterns
    });

    const s = saf.tickers?.[sym];
    const n = nws.tickers?.[sym];
    const safetyScore = s?.safety_score ?? 50;
    const newsScore = n?.news_score ?? 50;
    const patScore = analysis.patterns.pattern_score;
    const techScore = analysis.snapshot.technical_score;
    const primary = analysis.patterns.primary_pattern_obj;

    // Intraday Day-Trade Composite Score: Safety 30% + 5m Pattern 30% + VWAP/Momentum 25% + News 15%
    const composite = Number((0.30 * safetyScore + 0.30 * patScore + 0.25 * techScore + 0.15 * newsScore).toFixed(1));

    const gateFailures = [];
    if (s?.hard_disqualified) {
      gateFailures.push(...(s.hard_flags || []).map((hf) => `SAFETY BLOCK: ${hf.detail}`));
    } else if (safetyScore < 70) {
      gateFailures.push(`Safety Score ${safetyScore}/100 below 70 minimum`);
    }
    if (!analysis.snapshot.above_vwap) gateFailures.push(`Trading below Session VWAP ($${analysis.snapshot.vwap.toFixed(2)})`);
    if (!primary) gateFailures.push('No active 5m intraday breakout/VWAP setup');
    else if (primary.risk_reward < 1.6) gateFailures.push(`Intraday R:R (${primary.risk_reward}x) below 1.6x minimum`);
    if (n?.news_red_flag) gateFailures.push('Negative SEC 8-K / news red flag active');

    const setupLevels = primary ? {
      entry_trigger: primary.entry_trigger,
      invalidation_stop: primary.invalidation_stop,
      measured_target: primary.measured_target,
      risk_pct: Number((((primary.entry_trigger - primary.invalidation_stop) / primary.entry_trigger) * 100).toFixed(2)),
      reward_pct: Number((((primary.measured_target - primary.entry_trigger) / primary.entry_trigger) * 100).toFixed(2)),
      risk_reward: primary.risk_reward
    } : null;

    intradayTechMap[sym] = { atr_14: analysis.snapshot.atr_14 };

    const row = {
      ticker: sym,
      company_name: cand.company_name,
      exchange: cand.exchange,
      sector: cand.sector,
      price: analysis.snapshot.close,
      change_pct: cand.change_pct,
      rvol: cand.rvol,
      avg_dollar_vol_20d: cand.avg_dollar_vol_20d,
      liquidity_tier: cand.liquidity_tier,
      composite_score: composite,
      safety_badge: s?.verdict || 'HIGH_RISK',
      hard_disqualified: Boolean(s?.hard_disqualified),
      scores: {
        safety: safetyScore,
        pattern: patScore,
        technical: techScore,
        news: newsScore,
        fundamentals: 50,
        smart_money: 50
      },
      trend_regime: analysis.snapshot.above_vwap ? 'ABOVE_VWAP' : 'BELOW_VWAP',
      primary_pattern: primary ? `${primary.name} (${primary.status.replace('_', ' ')})` : analysis.patterns.primary_setup,
      est_horizon: DAY_HORIZON,
      candlestick_signal: `VWAP $${analysis.snapshot.vwap.toFixed(2)} • 5m RVOL ${analysis.snapshot.bar_rvol}x`,
      news_sentiment: n?.sentiment_label || 'NEUTRAL',
      setup_levels: setupLevels,
      why_selected: [
        `Intraday 5m Setup (${patScore}/100): ${primary?.name || 'None'} above Session VWAP ($${analysis.snapshot.vwap.toFixed(2)}).`,
        `Safety ${safetyScore}/100 (${s?.verdict || 'N/A'}): Protected from 424B5 dilution & delisting traps.`,
        `Exit Discipline: Same-day trade only — close position before 3:50 PM ET (stop $${setupLevels?.invalidation_stop?.toFixed(2) ?? 'N/A'}).`
      ],
      invalidation_risks: [
        `5m close below $${setupLevels?.invalidation_stop?.toFixed(2) ?? analysis.snapshot.vwap.toFixed(2)} or loss of Session VWAP invalidates the day trade.`,
        `Verify real-time bid/ask spread on your broker before entering; never hold a day-trade setup overnight.`
      ],
      gate_failures: gateFailures,
      data_timestamps: { quote_as_of: asOf, timeframe: '5m' }
    };

    if (s?.hard_disqualified) disqualified.push(row);
    else if (gateFailures.length === 0) eligible.push(row);
    else runnerUps.push(row);
  });

  eligible.sort((a, b) => b.composite_score - a.composite_score);
  runnerUps.sort((a, b) => b.composite_score - a.composite_score);

  const topN = 5;
  const topPicks = eligible.slice(0, topN).map((r, idx) => ({ rank: idx + 1, ...r }));
  const rest = [...eligible.slice(topN), ...runnerUps];

  const note = topPicks.length >= topN
    ? `Day Trade (5m): ${pool.length} liquid $1-$10 stocks scanned intraday • ${eligible.length} active VWAP/ORB/5m-Flag setups • Top ${topN} selected • ${disqualified.length} traps blocked.`
    : `Day Trade (5m): Only ${topPicks.length} of ${pool.length} stocks met strict VWAP + Safety + 5m pattern rules — wait for clean intraday triggers.`;

  const daytradeOut = {
    as_of: asOf,
    top_n: topN,
    strategy: 'daytrade',
    timeframe: '5m',
    market_regime_note: note,
    counts: {
      total_scanned_exchange: uni.total_scanned,
      liquid_sub10: pool.length,
      eligible_safe: eligible.length,
      top_n_target: topN,
      top3_selected: topPicks.length,
      soft_filtered: runnerUps.length,
      hard_disqualified_traps: disqualified.length
    },
    top3: topPicks,
    runner_ups: rest,
    disqualified
  };

  // Compute tight intraday risk plan (min_risk_reward 1.6 for 5m intraday)
  const dayPlan = calculateTradePlan(daytradeOut, { tickers: intradayTechMap }, { min_risk_reward: 1.6 });

  writeJsonAtomic(path.join(DATA_DIR, 'daytrade.json'), daytradeOut);
  writeJsonAtomic(path.join(DATA_DIR, 'daytrade_plan.json'), dayPlan);
  return { daytrade: daytradeOut, tradePlan: dayPlan };
}
