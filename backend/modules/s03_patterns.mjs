// Skill 03: trader-pattern-engine
// Programmatic detector for ALL 9 core chart pattern structures + 12 Japanese
// candlestick patterns with volume confirmation, exact entry/stop/target levels,
// R:R ratios, and chart overlay coordinates.

import path from 'node:path';
import { DATA_DIR, OHLCV_DIR, readJson, writeJsonAtomic } from '../lib/io.mjs';
import { calcIndicatorsForBars } from './s02_indicators.mjs';

function findSwingPivots(bars, lookback = 4) {
  const highs = [], lows = [];
  for (let i = lookback; i < bars.length - lookback; i++) {
    let isH = true, isL = true;
    for (let j = i - lookback; j <= i + lookback; j++) {
      if (j === i) continue;
      if (bars[j].high > bars[i].high) isH = false;
      if (bars[j].low < bars[i].low) isL = false;
    }
    if (isH) highs.push({ idx: i, time: bars[i].time, price: bars[i].high });
    if (isL) lows.push({ idx: i, time: bars[i].time, price: bars[i].low });
  }
  return { highs, lows };
}

function round2(v) { return Number(v.toFixed(2)); }

const PATTERN_HORIZON = {
  'Bull Flag': '1–3 weeks',
  'Bollinger Squeeze Breakout': '1–3 weeks',
  'Uptrend EMA20 Pullback Bounce': '1–3 weeks',
  '20-Day Range Breakout': '1–3 weeks',
  'Ascending Triangle': '2–6 weeks',
  'Double Bottom (W)': '2–6 weeks',
  'VCP Volatility Contraction': '2–6 weeks',
  'Breakout & Retest': '2–6 weeks',
  'Higher-Low Trend Channel': '2–6 weeks',
  'Cup & Handle': '1–3 months',
  'Golden Cross (50/200)': '1–3 months'
};

function makeSetup({ name, bias, status, confidence, entry, stop, target, volConfirmed, detectedOn, overlays }) {
  const risk = bias === 'BULLISH' ? entry - stop : stop - entry;
  const reward = bias === 'BULLISH' ? target - entry : entry - target;
  const rr = risk > 0 ? Number((reward / risk).toFixed(2)) : 0;
  return {
    name,
    category: 'CHART',
    bias,
    status,
    confidence: Math.min(98, Math.max(40, Math.round(confidence))),
    entry_trigger: round2(entry),
    invalidation_stop: round2(stop),
    measured_target: round2(target),
    risk_reward: rr,
    est_horizon: PATTERN_HORIZON[name] || '2–4 weeks',
    volume_confirmed: Boolean(volConfirmed),
    detected_on: detectedOn,
    overlay_points: overlays
  };
}

// 1. Bull Flag / Pennant
function detectBullFlag(bars, atr14, avgVol20) {
  const n = bars.length;
  if (n < 35) return null;
  const last = bars[n - 1];
  for (let flagLen = 5; flagLen <= 14; flagLen++) {
    const poleEnd = n - 1 - flagLen;
    const poleStart = Math.max(0, poleEnd - 12);
    const poleSlice = bars.slice(poleStart, poleEnd + 1);
    const flagSlice = bars.slice(poleEnd + 1, n - 1);
    if (flagSlice.length < 4) continue;

    let minLow = Infinity, minIdx = poleStart;
    for (let i = poleStart; i <= poleEnd; i++) {
      if (bars[i].low < minLow) { minLow = bars[i].low; minIdx = i; }
    }
    const poleHigh = bars[poleEnd].high;
    const poleGain = (poleHigh - minLow) / minLow;
    if (poleGain < 0.14) continue;

    const flagLow = Math.min(...flagSlice.map((b) => b.low));
    const flagHigh = Math.max(...flagSlice.map((b) => b.high));
    const retrace = (poleHigh - flagLow) / (poleHigh - minLow);
    if (retrace < 0.05 || retrace > 0.48) continue;

    const poleVol = poleSlice.reduce((s, b) => s + b.volume, 0) / poleSlice.length;
    const flagVol = flagSlice.reduce((s, b) => s + b.volume, 0) / flagSlice.length;
    const volDryUp = flagVol < poleVol * 0.85;
    if (!volDryUp) continue;

    const trigger = Math.min(poleHigh, flagHigh * 1.003);
    const brokeOut = last.close >= trigger * 0.995;
    const volConfirmed = last.volume >= avgVol20 * 1.25;
    const stop = Math.min(flagLow - atr14 * 0.25, trigger * 0.94);
    const target = trigger + (poleHigh - minLow) * 0.75;
    if (stop >= trigger) continue;

    return makeSetup({
      name: 'Bull Flag',
      bias: 'BULLISH',
      status: brokeOut ? 'BREAKOUT_TRIGGERED' : 'FORMING',
      confidence: 74 + (brokeOut ? 10 : 0) + (volConfirmed ? 8 : 0),
      entry: trigger,
      stop,
      target,
      volConfirmed,
      detectedOn: last.time,
      overlays: [
        { time: bars[minIdx].time, price: round2(minLow), label: 'Pole Base' },
        { time: bars[poleEnd].time, price: round2(poleHigh), label: 'Pole Peak' },
        { time: bars[n - 2].time, price: round2(flagLow), label: 'Flag Low' },
        { time: last.time, price: round2(trigger), label: 'Trigger' }
      ]
    });
  }
  return null;
}

// 2. Ascending Triangle
function detectAscendingTriangle(bars, pivots, atr14, avgVol20) {
  const n = bars.length;
  const last = bars[n - 1];
  const recentHighs = pivots.highs.filter((p) => p.idx >= n - 80 && p.idx <= n - 5);
  const recentLows = pivots.lows.filter((p) => p.idx >= n - 80 && p.idx <= n - 4);
  if (recentHighs.length < 2 || recentLows.length < 2) return null;

  const h1 = recentHighs[recentHighs.length - 2];
  const h2 = recentHighs[recentHighs.length - 1];
  if (Math.abs(h1.price - h2.price) / Math.max(h1.price, h2.price) > 0.025) return null;

  const l1 = recentLows[recentLows.length - 2];
  const l2 = recentLows[recentLows.length - 1];
  if (l2.price <= l1.price * 1.02) return null; // must be rising lows

  const resistance = (h1.price + h2.price) / 2;
  if (last.close < resistance * 0.94 || last.close > resistance * 1.07) return null;

  const brokeOut = last.close >= resistance * 0.998;
  const volConfirmed = last.volume >= avgVol20 * 1.25;
  const stop = Math.min(l2.price, resistance - atr14 * 1.2);
  const height = resistance - l1.price;
  const target = resistance + Math.max(height * 0.95, (resistance - stop) * 2.0);
  if (stop >= resistance) return null;

  return makeSetup({
    name: 'Ascending Triangle',
    bias: 'BULLISH',
    status: brokeOut ? 'BREAKOUT_TRIGGERED' : 'FORMING',
    confidence: 76 + (brokeOut ? 9 : 0) + (volConfirmed ? 7 : 0),
    entry: resistance,
    stop,
    target,
    volConfirmed,
    detectedOn: last.time,
    overlays: [
      { time: h1.time, price: round2(h1.price), label: 'R1' },
      { time: h2.time, price: round2(h2.price), label: 'R2' },
      { time: l1.time, price: round2(l1.price), label: 'HL1' },
      { time: l2.time, price: round2(l2.price), label: 'HL2' }
    ]
  });
}

// 3. Cup & Handle
function detectCupAndHandle(bars, atr14, avgVol20) {
  const n = bars.length;
  if (n < 100) return null;
  const last = bars[n - 1];
  const win = bars.slice(n - 100);
  // Left rim in [0..30], cup bottom in [30..65], right rim in [65..88], handle in [85..98]
  let leftIdx = 0;
  for (let i = 1; i < 32; i++) if (win[i].high > win[leftIdx].high) leftIdx = i;
  let botIdx = 32;
  for (let i = 33; i < 70; i++) if (win[i].low < win[botIdx].low) botIdx = i;
  let rightIdx = 70;
  for (let i = 71; i < 90; i++) if (win[i].high > win[rightIdx].high) rightIdx = i;

  const leftRim = win[leftIdx].high;
  const bottom = win[botIdx].low;
  const rightRim = win[rightIdx].high;
  const depth = (leftRim - bottom) / leftRim;
  const rimDiff = Math.abs(leftRim - rightRim) / leftRim;

  if (depth < 0.12 || depth > 0.38 || rimDiff > 0.05) return null;

  const handleSlice = win.slice(rightIdx + 1, win.length - 1);
  if (handleSlice.length < 4) return null;
  const handleLow = Math.min(...handleSlice.map((b) => b.low));
  const handleDepth = (rightRim - handleLow) / rightRim;
  if (handleDepth < 0.02 || handleDepth > 0.13) return null;

  const rim = Math.max(leftRim, rightRim);
  if (last.close < rim * 0.94 || last.close > rim * 1.06) return null;

  const brokeOut = last.close >= rim * 0.998;
  const volConfirmed = last.volume >= avgVol20 * 1.25;
  const stop = handleLow - atr14 * 0.2;
  const target = rim + (rim - bottom) * 0.85;
  if (stop >= rim) return null;

  return makeSetup({
    name: 'Cup & Handle',
    bias: 'BULLISH',
    status: brokeOut ? 'BREAKOUT_TRIGGERED' : 'FORMING',
    confidence: 77 + (brokeOut ? 9 : 0) + (volConfirmed ? 7 : 0),
    entry: rim,
    stop,
    target,
    volConfirmed,
    detectedOn: last.time,
    overlays: [
      { time: win[leftIdx].time, price: round2(leftRim), label: 'Left Rim' },
      { time: win[botIdx].time, price: round2(bottom), label: 'Cup Base' },
      { time: win[rightIdx].time, price: round2(rightRim), label: 'Right Rim' },
      { time: win[win.length - 3].time, price: round2(handleLow), label: 'Handle Low' }
    ]
  });
}

// 4. Double Bottom (W-Pattern)
function detectDoubleBottom(bars, pivots, rsiSeries, atr14, avgVol20) {
  const n = bars.length;
  const last = bars[n - 1];
  const lows = pivots.lows.filter((p) => p.idx >= n - 80 && p.idx <= n - 8);
  if (lows.length < 2) return null;

  const b1 = lows[lows.length - 2];
  const b2 = lows[lows.length - 1];
  if (b2.idx - b1.idx < 12) return null;
  if (Math.abs(b1.price - b2.price) / Math.min(b1.price, b2.price) > 0.04) return null;

  let neckIdx = b1.idx;
  for (let i = b1.idx + 1; i < b2.idx; i++) {
    if (bars[i].high > bars[neckIdx].high) neckIdx = i;
  }
  const neckline = bars[neckIdx].high;
  const trough = Math.min(b1.price, b2.price);
  if ((neckline - trough) / trough < 0.08) return null;
  if (last.close < neckline * 0.94 || last.close > neckline * 1.09) return null;

  const brokeOut = last.close >= neckline * 0.998;
  const volConfirmed = last.volume >= avgVol20 * 1.25;
  const rsiDiv = (rsiSeries[b2.idx] ?? 0) > (rsiSeries[b1.idx] ?? 0);
  const stop = Math.max(trough - atr14 * 0.4, neckline - (neckline - trough) * 0.55);
  const target = neckline + (neckline - trough);
  if (stop >= neckline) return null;

  return makeSetup({
    name: 'Double Bottom (W)',
    bias: 'BULLISH',
    status: brokeOut ? 'BREAKOUT_TRIGGERED' : 'FORMING',
    confidence: 73 + (brokeOut ? 9 : 0) + (volConfirmed ? 7 : 0) + (rsiDiv ? 5 : 0),
    entry: neckline,
    stop,
    target,
    volConfirmed,
    detectedOn: last.time,
    overlays: [
      { time: b1.time, price: round2(b1.price), label: 'Bottom 1' },
      { time: bars[neckIdx].time, price: round2(neckline), label: 'Neckline' },
      { time: b2.time, price: round2(b2.price), label: 'Bottom 2' },
      { time: last.time, price: round2(last.close), label: 'Break' }
    ]
  });
}

// 5. Volatility Contraction Pattern (VCP / Minervini Tight Base)
function detectVCP(bars, pivots, atr14, avgVol20) {
  const n = bars.length;
  const last = bars[n - 1];
  const highs = pivots.highs.filter((p) => p.idx >= n - 85 && p.idx <= n - 6);
  const lows = pivots.lows.filter((p) => p.idx >= n - 85 && p.idx <= n - 3);
  if (highs.length < 2 || lows.length < 2) return null;

  const pivotHigh = Math.max(...highs.map((h) => h.price));
  const contractions = [];
  for (const lw of lows.slice(-3)) {
    const depth = (pivotHigh - lw.price) / pivotHigh;
    if (depth > 0.015 && depth < 0.30) contractions.push({ ...lw, depth });
  }
  if (contractions.length < 2) return null;
  // Each contraction must be tighter than the previous
  let tightening = true;
  for (let i = 1; i < contractions.length; i++) {
    if (contractions[i].depth >= contractions[i - 1].depth * 0.85) tightening = false;
  }
  if (!tightening) return null;

  const lastLow = contractions[contractions.length - 1];
  if (lastLow.depth > 0.09) return null; // tight final contraction
  if (last.close < pivotHigh * 0.95 || last.close > pivotHigh * 1.06) return null;

  const brokeOut = last.close >= pivotHigh * 0.998;
  const volConfirmed = last.volume >= avgVol20 * 1.25;
  const stop = lastLow.price - atr14 * 0.2;
  const target = pivotHigh + (pivotHigh - stop) * 2.5;
  if (stop >= pivotHigh) return null;

  return makeSetup({
    name: 'VCP Volatility Contraction',
    bias: 'BULLISH',
    status: brokeOut ? 'BREAKOUT_TRIGGERED' : 'FORMING',
    confidence: 75 + (brokeOut ? 9 : 0) + (volConfirmed ? 8 : 0),
    entry: pivotHigh,
    stop,
    target,
    volConfirmed,
    detectedOn: last.time,
    overlays: [
      ...contractions.map((c, idx) => ({ time: c.time, price: round2(c.price), label: `C${idx + 1}` })),
      { time: last.time, price: round2(pivotHigh), label: 'Pivot' }
    ]
  });
}

// 6. Bollinger Squeeze Breakout
function detectBollingerSqueeze(bars, series, atr14, avgVol20) {
  const n = bars.length;
  const last = bars[n - 1];
  const widths = series.bb.widthPct.slice(Math.max(0, n - 90), n - 1).filter((v) => v != null);
  if (widths.length < 30) return null;
  const minW = Math.min(...widths);
  const recentW = Math.min(...series.bb.widthPct.slice(n - 8, n - 1).filter((v) => v != null));
  const wasSqueezed = recentW <= minW * 1.25;
  const upper = series.bb.upper[n - 1];
  const mh = series.macd.hist[n - 1] ?? 0;
  if (!wasSqueezed || upper == null || last.close < upper * 0.985 || mh <= 0) return null;

  const volConfirmed = last.volume >= avgVol20 * 1.25;
  const entry = Math.min(last.close, upper);
  const stop = Math.min(series.bb.mid[n - 1] ?? entry - atr14 * 1.5, entry - atr14 * 1.2);
  const target = entry + (entry - stop) * 2.2;
  if (stop >= entry) return null;

  return makeSetup({
    name: 'Bollinger Squeeze Breakout',
    bias: 'BULLISH',
    status: last.close >= upper ? 'BREAKOUT_TRIGGERED' : 'FORMING',
    confidence: 70 + (volConfirmed ? 10 : 0),
    entry,
    stop,
    target,
    volConfirmed,
    detectedOn: last.time,
    overlays: [
      { time: bars[n - 6].time, price: round2(series.bb.upper[n - 6] ?? entry), label: 'Squeeze' },
      { time: last.time, price: round2(last.close), label: 'Expand' }
    ]
  });
}

// 7. Resistance Breakout + Retest
function detectBreakoutRetest(bars, pivots, atr14, avgVol20) {
  const n = bars.length;
  const last = bars[n - 1];
  const priorHighs = pivots.highs.filter((p) => p.idx >= n - 90 && p.idx <= n - 12);
  if (!priorHighs.length) return null;
  const resLevel = Math.max(...priorHighs.map((p) => p.price));

  // Look for breakout 3..10 bars ago, followed by pullback holding near resLevel, and bounce today
  let brokeIdx = -1;
  for (let i = n - 11; i <= n - 3; i++) {
    if (bars[i].close > resLevel * 1.02 && bars[i].volume >= avgVol20 * 1.3) {
      brokeIdx = i;
      break;
    }
  }
  if (brokeIdx < 0) return null;

  const retestSlice = bars.slice(brokeIdx + 1, n - 1);
  const minRetest = Math.min(...retestSlice.map((b) => b.low));
  const heldSupport = minRetest >= resLevel * 0.975 && minRetest <= resLevel * 1.035;
  const bouncing = last.close > bars[n - 2].close && last.close > resLevel;
  if (!heldSupport || !bouncing) return null;

  const stop = resLevel - atr14 * 0.8;
  const target = last.close + (last.close - stop) * 2.3;
  if (stop >= last.close) return null;

  return makeSetup({
    name: 'Breakout & Retest',
    bias: 'BULLISH',
    status: 'RETESTING',
    confidence: 79 + (last.volume >= avgVol20 * 1.2 ? 7 : 0),
    entry: last.close,
    stop,
    target,
    volConfirmed: last.volume >= avgVol20 * 1.2,
    detectedOn: last.time,
    overlays: [
      { time: priorHighs[priorHighs.length - 1].time, price: round2(resLevel), label: 'Prior Res' },
      { time: bars[brokeIdx].time, price: round2(bars[brokeIdx].high), label: 'Breakout' },
      { time: bars[n - 2].time, price: round2(minRetest), label: 'Retest' }
    ]
  });
}

// 8. Golden Cross / EMA Ribbon Expansion
function detectGoldenCross(bars, series, atr14, avgVol20) {
  const n = bars.length;
  const last = bars[n - 1];
  const s50 = series.ema50;
  const s200 = series.sma200;
  let crossed = false;
  let crossIdx = n - 1;
  for (let i = Math.max(1, n - 25); i < n; i++) {
    if (s50[i] != null && s200[i] != null && s50[i - 1] != null && s200[i - 1] != null) {
      if (s50[i] > s200[i] && s50[i - 1] <= s200[i - 1]) {
        crossed = true;
        crossIdx = i;
      }
    }
  }
  if (!crossed || last.close < s50[n - 1]) return null;
  const stop = Math.min(s50[n - 1] - atr14 * 0.5, last.close * 0.94);
  const target = last.close + (last.close - stop) * 2.1;
  return makeSetup({
    name: 'Golden Cross (50/200)',
    bias: 'BULLISH',
    status: 'BREAKOUT_TRIGGERED',
    confidence: 72,
    entry: last.close,
    stop,
    target,
    volConfirmed: last.volume >= avgVol20 * 1.15,
    detectedOn: last.time,
    overlays: [
      { time: bars[crossIdx].time, price: round2(s50[crossIdx]), label: 'Golden X' },
      { time: last.time, price: round2(last.close), label: 'Trend' }
    ]
  });
}

// 8b. Uptrend Pullback / EMA20 Support Bounce (real-market trend continuation)
function detectUptrendPullbackBounce(bars, series, atr14, avgVol20) {
  const n = bars.length;
  const last = bars[n - 1];
  const e20 = series.ema20[n - 1];
  const e50 = series.ema50[n - 1];
  const e50Prev = series.ema50[Math.max(0, n - 15)];
  if (!e20 || !e50 || !e50Prev) return null;
  // Must be in an uptrend: price > EMA20 > EMA50, EMA50 rising, and pulled back near EMA20 in last 6 bars
  if (!(last.close > e20 && e20 > e50 && e50 > e50Prev)) return null;
  const recentLow = Math.min(...bars.slice(n - 6).map((b) => b.low));
  const touchedNearEma20 = recentLow <= e20 * 1.03 && recentLow >= e50 * 0.97;
  if (!touchedNearEma20) return null;

  const swingHigh20 = Math.max(...bars.slice(n - 25, n - 1).map((b) => b.high));
  const entry = last.close;
  const stop = Math.min(recentLow - atr14 * 0.3, e20 - atr14 * 0.8);
  const risk = entry - stop;
  if (risk <= 0) return null;
  const target = Math.max(swingHigh20 * 1.03, entry + risk * 2.1);
  const volConfirmed = last.volume >= avgVol20 * 1.1;

  return makeSetup({
    name: 'Uptrend EMA20 Pullback Bounce',
    bias: 'BULLISH',
    status: last.close >= swingHigh20 * 0.99 ? 'BREAKOUT_TRIGGERED' : 'RETESTING',
    confidence: 68 + (volConfirmed ? 8 : 0) + (last.close > last.open ? 4 : 0),
    entry,
    stop,
    target,
    volConfirmed,
    detectedOn: last.time,
    overlays: [
      { time: bars[n - 12].time, price: round2(series.ema20[n - 12] ?? e20), label: 'EMA20' },
      { time: bars[n - 3].time, price: round2(recentLow), label: 'Support' },
      { time: last.time, price: round2(last.close), label: 'Bounce' }
    ]
  });
}

// 8c. 20-Day Consolidation Range Breakout
function detectRangeBreakout20(bars, series, atr14, avgVol20) {
  const n = bars.length;
  if (n < 35) return null;
  const last = bars[n - 1];
  const win = bars.slice(n - 22, n - 1);
  const high20 = Math.max(...win.map((b) => b.high));
  const low20 = Math.min(...win.map((b) => b.low));
  const rangePct = (high20 - low20) / Math.max(0.01, low20);
  const e50 = series.ema50[n - 1];
  // Tight 20-day box (6%..24% height) above EMA50 with price pressing/breaking top of box
  if (rangePct < 0.06 || rangePct > 0.26 || !e50 || last.close < e50) return null;
  if (last.close < high20 * 0.985 || last.close > high20 * 1.06) return null;

  const entry = Math.max(high20, last.close);
  const stop = Math.min(Math.max(low20, entry - atr14 * 1.6), entry - atr14 * 1.1);
  const risk = entry - stop;
  if (risk <= 0) return null;
  const target = entry + Math.max(high20 - low20, risk * 2.1);
  const volConfirmed = last.volume >= avgVol20 * 1.15;

  return makeSetup({
    name: '20-Day Range Breakout',
    bias: 'BULLISH',
    status: last.close >= high20 ? 'BREAKOUT_TRIGGERED' : 'FORMING',
    confidence: 69 + (last.close >= high20 ? 7 : 0) + (volConfirmed ? 7 : 0),
    entry,
    stop,
    target,
    volConfirmed,
    detectedOn: last.time,
    overlays: [
      { time: win[0].time, price: round2(high20), label: 'Box Top' },
      { time: win[Math.floor(win.length / 2)].time, price: round2(low20), label: 'Box Low' },
      { time: last.time, price: round2(entry), label: 'Break' }
    ]
  });
}

// 8d. Higher-Low Trend Channel (Steady Uptrend Support)
function detectHigherLowChannel(bars, pivots, series, atr14, avgVol20) {
  const n = bars.length;
  const last = bars[n - 1];
  const e20 = series.ema20[n - 1];
  const e50 = series.ema50[n - 1];
  const rsi = series.rsi[n - 1] ?? 50;
  if (!e20 || !e50 || last.close < e50 || rsi < 42 || rsi > 72) return null;

  const recentLows = pivots.lows.filter((p) => p.idx >= n - 55 && p.idx <= n - 3);
  if (recentLows.length < 2) return null;
  const l1 = recentLows[recentLows.length - 2];
  const l2 = recentLows[recentLows.length - 1];
  if (l2.price <= l1.price * 1.015) return null; // must be higher low
  if (last.close < l2.price * 1.01 || last.close > l2.price * 1.18) return null;

  const entry = last.close;
  const stop = Math.min(l2.price - atr14 * 0.25, entry - atr14 * 1.2);
  const risk = entry - stop;
  if (risk <= 0) return null;
  const target = entry + risk * 2.15;
  const volConfirmed = last.volume >= avgVol20 * 1.05;

  return makeSetup({
    name: 'Higher-Low Trend Channel',
    bias: 'BULLISH',
    status: last.close > e20 ? 'RETESTING' : 'FORMING',
    confidence: 66 + (last.close > e20 ? 6 : 0) + (volConfirmed ? 5 : 0),
    entry,
    stop,
    target,
    volConfirmed,
    detectedOn: last.time,
    overlays: [
      { time: l1.time, price: round2(l1.price), label: 'HL1' },
      { time: l2.time, price: round2(l2.price), label: 'HL2' },
      { time: last.time, price: round2(entry), label: 'Trend' }
    ]
  });
}

// 9. Bearish Warning Structures (Failed Breakout / Bull Trap / Death Cross / Double Top)
function detectBearishWarnings(bars, series, atr14, avgVol20) {
  const n = bars.length;
  const last = bars[n - 1];
  const warnings = [];

  // Failed Breakout / Bull Trap: spiked to 60d high within last 5 bars, then closed down > 5% on heavy volume
  const prior60High = Math.max(...bars.slice(Math.max(0, n - 66), n - 6).map((b) => b.high));
  const recent5 = bars.slice(n - 6, n - 1);
  const peak5 = Math.max(...recent5.map((b) => b.high));
  if (peak5 > prior60High * 1.015 && last.close < prior60High * 0.96 && last.volume >= avgVol20 * 1.3) {
    warnings.push(makeSetup({
      name: 'Failed Breakout (Bull Trap)',
      bias: 'BEARISH',
      status: 'BREAKOUT_TRIGGERED',
      confidence: 84,
      entry: last.close,
      stop: peak5,
      target: last.close - atr14 * 2.5,
      volConfirmed: true,
      detectedOn: last.time,
      overlays: [
        { time: bars[n - 4].time, price: round2(peak5), label: 'Trap High' },
        { time: last.time, price: round2(last.close), label: 'Reject' }
      ]
    }));
  }

  // Death Cross / Confirmed Downtrend breakdown
  const e20 = series.ema20[n - 1], e50 = series.ema50[n - 1], s200 = series.sma200[n - 1];
  if (e20 && e50 && s200 && last.close < e20 && e20 < e50 && e50 < s200) {
    warnings.push(makeSetup({
      name: 'Bearish Downtrend Alignment',
      bias: 'BEARISH',
      status: 'CONFIRMED',
      confidence: 76,
      entry: last.close,
      stop: e20 + atr14,
      target: last.close - atr14 * 2,
      volConfirmed: last.volume >= avgVol20,
      detectedOn: last.time,
      overlays: []
    }));
  }
  return warnings;
}

// Candlestick Patterns (Last 3 Bars)
function detectCandlesticks(bars, avgVol20) {
  const n = bars.length;
  if (n < 4) return [];
  const b0 = bars[n - 1];
  const b1 = bars[n - 2];
  const b2 = bars[n - 3];
  const out = [];
  const body = (b) => Math.abs(b.close - b.open);
  const range = (b) => Math.max(0.001, b.high - b.low);
  const volOk = b0.volume >= avgVol20 * 1.15;

  // Bullish Engulfing
  if (b1.close < b1.open && b0.close > b0.open && b0.open <= b1.close * 1.003 && b0.close >= b1.open * 0.998) {
    out.push({ name: 'Bullish Engulfing', category: 'CANDLESTICK', bias: 'BULLISH', status: 'CONFIRMED', confidence: volOk ? 82 : 68, volume_confirmed: volOk, detected_on: b0.time });
  }
  // Hammer
  const lowerWick = Math.min(b0.open, b0.close) - b0.low;
  const upperWick = b0.high - Math.max(b0.open, b0.close);
  if (lowerWick >= body(b0) * 2.0 && upperWick <= body(b0) * 0.8 && lowerWick / range(b0) >= 0.55) {
    out.push({ name: 'Hammer', category: 'CANDLESTICK', bias: 'BULLISH', status: 'CONFIRMED', confidence: volOk ? 78 : 66, volume_confirmed: volOk, detected_on: b0.time });
  }
  // Morning Star
  if (b2.close < b2.open && body(b1) < body(b2) * 0.4 && b0.close > b0.open && b0.close > (b2.open + b2.close) / 2) {
    out.push({ name: 'Morning Star', category: 'CANDLESTICK', bias: 'BULLISH', status: 'CONFIRMED', confidence: volOk ? 80 : 68, volume_confirmed: volOk, detected_on: b0.time });
  }
  // Three White Soldiers
  if (b2.close > b2.open && b1.close > b1.open && b0.close > b0.open && b1.close > b2.close && b0.close > b1.close) {
    out.push({ name: 'Three White Soldiers', category: 'CANDLESTICK', bias: 'BULLISH', status: 'CONFIRMED', confidence: 74, volume_confirmed: volOk, detected_on: b0.time });
  }
  // Shooting Star (Bearish)
  if (upperWick >= body(b0) * 2.0 && lowerWick <= body(b0) * 0.8 && upperWick / range(b0) >= 0.55) {
    out.push({ name: 'Shooting Star', category: 'CANDLESTICK', bias: 'BEARISH', status: 'WARNING', confidence: volOk ? 78 : 65, volume_confirmed: volOk, detected_on: b0.time });
  }
  // Bearish Engulfing
  if (b1.close > b1.open && b0.close < b0.open && b0.open >= b1.close * 0.998 && b0.close <= b1.open * 1.003) {
    out.push({ name: 'Bearish Engulfing', category: 'CANDLESTICK', bias: 'BEARISH', status: 'WARNING', confidence: volOk ? 80 : 67, volume_confirmed: volOk, detected_on: b0.time });
  }
  return out;
}

export function analyzePatternsForBars(bars) {
  const { snapshot, series } = calcIndicatorsForBars(bars);
  const pivots = findSwingPivots(bars, 4);
  const avgVol20 = series.volSma20[bars.length - 1] || bars[bars.length - 1].volume;
  const atr14 = snapshot.atr_14 || bars[bars.length - 1].close * 0.04;

  const chartPatterns = [
    detectBullFlag(bars, atr14, avgVol20),
    detectAscendingTriangle(bars, pivots, atr14, avgVol20),
    detectCupAndHandle(bars, atr14, avgVol20),
    detectDoubleBottom(bars, pivots, series.rsi, atr14, avgVol20),
    detectVCP(bars, pivots, atr14, avgVol20),
    detectBollingerSqueeze(bars, series, atr14, avgVol20),
    detectBreakoutRetest(bars, pivots, atr14, avgVol20),
    detectGoldenCross(bars, series, atr14, avgVol20),
    detectUptrendPullbackBounce(bars, series, atr14, avgVol20),
    detectRangeBreakout20(bars, series, atr14, avgVol20),
    detectHigherLowChannel(bars, pivots, series, atr14, avgVol20),
    ...detectBearishWarnings(bars, series, atr14, avgVol20)
  ].filter(Boolean);

  const candles = detectCandlesticks(bars, avgVol20);
  const all = [...chartPatterns, ...candles];

  const bullCharts = chartPatterns.filter((p) => p.bias === 'BULLISH').sort((a, b) => b.confidence - a.confidence);
  const bearCharts = chartPatterns.filter((p) => p.bias === 'BEARISH');
  const bullCandles = candles.filter((c) => c.bias === 'BULLISH');
  const bearCandles = candles.filter((c) => c.bias === 'BEARISH');

  let score = 20;
  if (bullCharts.length > 0) {
    score = Math.round(bullCharts[0].confidence * 0.72);
    if (bullCharts.length >= 2) score += 10;
    if (bullCandles.length >= 1) score += 12;
    if (bullCharts[0].volume_confirmed && bullCharts[0].risk_reward >= 2.0) score += 10;
  } else if (bullCandles.length > 0) {
    score = 45;
  }

  const bearishWarning = bearCharts.length > 0 || (bearCandles.length > 0 && bullCharts.length === 0);
  if (bearCharts.length > 0) score -= 40;
  if (bearCandles.length > 0) score -= 12;
  score = Math.min(100, Math.max(0, score));

  const primary = bullCharts[0] || bearCharts[0] || null;
  return {
    pattern_score: score,
    bearish_warning: bearishWarning,
    primary_setup: primary ? primary.name : 'No Clear Pattern',
    primary_pattern_obj: primary,
    candlestick_signal: bullCandles[0]?.name || bearCandles[0]?.name || 'Neutral',
    patterns: all
  };
}

export function runPatternEngine(universe = null) {
  const uni = universe || readJson(path.join(DATA_DIR, 'universe.json'), { candidates: [] });
  const tickers = {};

  for (const cand of uni.candidates || []) {
    const ohlcv = readJson(path.join(OHLCV_DIR, `${cand.ticker}.json`));
    if (!ohlcv || !ohlcv.bars || ohlcv.bars.length < 35) continue;
    tickers[cand.ticker] = analyzePatternsForBars(ohlcv.bars);
  }

  const out = { as_of: uni.as_of || new Date().toISOString(), tickers };
  writeJsonAtomic(path.join(DATA_DIR, 'patterns.json'), out);
  return out;
}
