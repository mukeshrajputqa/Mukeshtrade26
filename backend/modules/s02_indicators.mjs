// Skill 02: trader-ohlcv-indicators
// Computes EMA 9/20/50/200, SMA 20/50/200, Wilder RSI(14), MACD(12,26,9),
// Wilder ATR(14), Bollinger Bands + Squeeze, ADX(14), OBV, RVOL, VWAP,
// and fractal support/resistance levels for every ticker in data/universe.json.

import path from 'node:path';
import { DATA_DIR, OHLCV_DIR, readJson, writeJsonAtomic } from '../lib/io.mjs';

export function calcSMA(values, period) {
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function calcEMA(values, period) {
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function calcRSI(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gainSum = 0, lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function calcATR(bars, period = 14) {
  const out = new Array(bars.length).fill(null);
  if (bars.length <= period) return out;
  const tr = bars.map((b, i) => {
    if (i === 0) return b.high - b.low;
    const pc = bars[i - 1].close;
    return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
  });
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  let atr = sum / period;
  out[period] = atr;
  for (let i = period + 1; i < bars.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = atr;
  }
  return out;
}

export function calcBollinger(closes, period = 20, mult = 2) {
  const mid = calcSMA(closes, period);
  const upper = new Array(closes.length).fill(null);
  const lower = new Array(closes.length).fill(null);
  const widthPct = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    const m = mid[i];
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - m;
      variance += d * d;
    }
    const sd = Math.sqrt(variance / period);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
    widthPct[i] = m > 0 ? ((upper[i] - lower[i]) / m) * 100 : 0;
  }
  return { mid, upper, lower, widthPct };
}

export function calcMACD(closes) {
  const e12 = calcEMA(closes, 12);
  const e26 = calcEMA(closes, 26);
  const macdLine = closes.map((_, i) => (e12[i] != null && e26[i] != null ? e12[i] - e26[i] : null));
  const validStart = macdLine.findIndex((v) => v != null);
  const signalLine = new Array(closes.length).fill(null);
  const hist = new Array(closes.length).fill(null);
  if (validStart >= 0) {
    const sig = calcEMA(macdLine.slice(validStart), 9);
    for (let i = 0; i < sig.length; i++) {
      if (sig[i] != null) {
        signalLine[validStart + i] = sig[i];
        hist[validStart + i] = macdLine[validStart + i] - sig[i];
      }
    }
  }
  return { macdLine, signalLine, hist };
}

export function calcADX(bars, period = 14) {
  if (bars.length < period * 2 + 2) return { adx: null, plusDI: null, minusDI: null };
  const tr = [], plusDM = [], minusDM = [];
  for (let i = 1; i < bars.length; i++) {
    const up = bars[i].high - bars[i - 1].high;
    const dn = bars[i - 1].low - bars[i].low;
    plusDM.push(up > dn && up > 0 ? up : 0);
    minusDM.push(dn > up && dn > 0 ? dn : 0);
    const pc = bars[i - 1].close;
    tr.push(Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - pc), Math.abs(bars[i].low - pc)));
  }
  let tr14 = tr.slice(0, period).reduce((a, b) => a + b, 0);
  let p14 = plusDM.slice(0, period).reduce((a, b) => a + b, 0);
  let m14 = minusDM.slice(0, period).reduce((a, b) => a + b, 0);
  const dxArr = [];
  let lastPlusDI = 0, lastMinusDI = 0;
  for (let i = period; i < tr.length; i++) {
    tr14 = tr14 - tr14 / period + tr[i];
    p14 = p14 - p14 / period + plusDM[i];
    m14 = m14 - m14 / period + minusDM[i];
    const pDI = tr14 > 0 ? (100 * p14) / tr14 : 0;
    const mDI = tr14 > 0 ? (100 * m14) / tr14 : 0;
    lastPlusDI = pDI;
    lastMinusDI = mDI;
    const sum = pDI + mDI;
    dxArr.push(sum > 0 ? (100 * Math.abs(pDI - mDI)) / sum : 0);
  }
  if (dxArr.length < period) return { adx: null, plusDI: lastPlusDI, minusDI: lastMinusDI };
  let adx = dxArr.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxArr.length; i++) {
    adx = (adx * (period - 1) + dxArr[i]) / period;
  }
  return { adx: Number(adx.toFixed(1)), plusDI: Number(lastPlusDI.toFixed(1)), minusDI: Number(lastMinusDI.toFixed(1)) };
}

export function calcIndicatorsForBars(bars) {
  const n = bars.length;
  const closes = bars.map((b) => b.close);
  const vols = bars.map((b) => b.volume);

  const ema9 = calcEMA(closes, 9);
  const ema20 = calcEMA(closes, 20);
  const ema50 = calcEMA(closes, 50);
  const ema200 = calcEMA(closes, 200);
  const sma20 = calcSMA(closes, 20);
  const sma50 = calcSMA(closes, 50);
  const sma200 = calcSMA(closes, 200);
  const rsi = calcRSI(closes, 14);
  const atr = calcATR(bars, 14);
  const bb = calcBollinger(closes, 20, 2);
  const macd = calcMACD(closes);
  const adxRes = calcADX(bars, 14);
  const volSma20 = calcSMA(vols, 20);

  // OBV & 20-day slope
  const obv = [0];
  for (let i = 1; i < n; i++) {
    const prev = obv[i - 1];
    obv.push(closes[i] > closes[i - 1] ? prev + vols[i] : closes[i] < closes[i - 1] ? prev - vols[i] : prev);
  }
  const obvDelta20 = n > 20 ? obv[n - 1] - obv[n - 21] : 0;
  const obvTrend = obvDelta20 > 0 ? 'RISING' : obvDelta20 < 0 ? 'FALLING' : 'FLAT';

  // 20-day Anchored VWAP
  const recent20 = bars.slice(-20);
  let pvSum = 0, vSum = 0;
  for (const b of recent20) {
    const tp = (b.high + b.low + b.close) / 3;
    pvSum += tp * b.volume;
    vSum += b.volume;
  }
  const vwap20 = vSum > 0 ? pvSum / vSum : closes[n - 1];

  const last = n - 1;
  const close = closes[last];
  const e9 = ema9[last], e20 = ema20[last], e50 = ema50[last];
  const s50 = sma50[last], s200 = sma200[last] ?? ema200[last];
  const rsi14 = rsi[last] ?? 50;
  const atr14 = atr[last] ?? close * 0.04;
  const atrPct = (atr14 / Math.max(0.01, close)) * 100;
  const rvol20 = volSma20[last] > 0 ? vols[last] / volSma20[last] : 1;

  // Bollinger Squeeze check (width in bottom 25% of past 120 bars)
  const recentWidths = bb.widthPct.slice(Math.max(0, n - 120)).filter((v) => v != null);
  const sortedW = [...recentWidths].sort((a, b) => a - b);
  const q25 = sortedW[Math.floor(sortedW.length * 0.25)] ?? 10;
  const bbSqueeze = bb.widthPct[last] != null && bb.widthPct[last] <= q25;

  // Support / Resistance fractal pivots in last 90 bars
  const look = bars.slice(-90);
  const supports = [], resistances = [];
  for (let i = 3; i < look.length - 3; i++) {
    const isLow = look[i].low <= Math.min(look[i - 1].low, look[i - 2].low, look[i - 3].low, look[i + 1].low, look[i + 2].low, look[i + 3].low);
    const isHigh = look[i].high >= Math.max(look[i - 1].high, look[i - 2].high, look[i - 3].high, look[i + 1].high, look[i + 2].high, look[i + 3].high);
    if (isLow && look[i].low < close) supports.push(look[i].low);
    if (isHigh && look[i].high > close) resistances.push(look[i].high);
  }
  const dedupLevels = (arr, desc) => {
    const sorted = [...arr].sort((a, b) => (desc ? b - a : a - b));
    const res = [];
    for (const lv of sorted) {
      if (!res.some((x) => Math.abs(x - lv) / lv < 0.02)) res.push(Number(lv.toFixed(2)));
      if (res.length === 3) break;
    }
    return res;
  };

  // 52-week High / Low & 5-day return
  const high52w = Math.max(...bars.map((b) => b.high));
  const low52w = Math.min(...bars.map((b) => b.low));
  const ret5dPct = n >= 6 ? ((close - closes[n - 6]) / closes[n - 6]) * 100 : 0;

  // Trend Regime
  const ema50Rising = e50 != null && ema50[last - 10] != null && e50 > ema50[last - 10];
  let trendRegime = 'CONSOLIDATING';
  if (e20 != null && e50 != null && close > e20 && e20 > e50 && ema50Rising) {
    trendRegime = 'STRONG_UPTREND';
  } else if (e20 != null && e50 != null && close > e20 && close > e50) {
    trendRegime = 'EARLY_RECOVERY';
  } else if (e20 != null && e50 != null && close < e20 && e20 < e50) {
    trendRegime = 'DOWNTREND';
  }

  // Technical Health Sub-Score (0-100)
  let techScore = 0;
  // Trend structure (up to 35)
  if (e20 && close > e20) techScore += 12;
  if (e50 && close > e50) techScore += 12;
  if (s200 && close > s200) techScore += 6;
  if (e9 && e20 && e50 && e9 > e20 && e20 > e50) techScore += 5;

  // Momentum (up to 25)
  if (rsi14 >= 45 && rsi14 <= 70) techScore += 15;
  else if (rsi14 > 70 && rsi14 <= 78) techScore += 8;
  else if (rsi14 >= 35 && rsi14 < 45) techScore += 6;
  const mh = macd.hist[last] ?? 0;
  const mhPrev = macd.hist[last - 1] ?? 0;
  if (mh > 0 && mh >= mhPrev) techScore += 10;
  else if (mh > mhPrev) techScore += 6;

  // Volume accumulation (up to 25)
  const upDay = close >= bars[last].open;
  if (rvol20 >= 1.2 && upDay) techScore += 13;
  else if (rvol20 >= 1.0 && upDay) techScore += 8;
  if (obvTrend === 'RISING') techScore += 12;
  else if (obvTrend === 'FLAT') techScore += 5;

  // Controlled volatility (up to 15)
  if (atrPct <= 6.5) techScore += 15;
  else if (atrPct <= 9.5) techScore += 10;
  else if (atrPct <= 14.0) techScore += 5;

  const r = (v, d = 2) => (v == null ? null : Number(v.toFixed(d)));

  return {
    snapshot: {
      close: r(close),
      ema_9: r(e9),
      ema_20: r(e20),
      ema_50: r(e50),
      sma_50: r(s50),
      sma_200: r(s200),
      vwap_20d: r(vwap20),
      rsi_14: r(rsi14, 1),
      macd: r(macd.macdLine[last], 3),
      macd_signal: r(macd.signalLine[last], 3),
      macd_hist: r(macd.hist[last], 3),
      atr_14: r(atr14, 3),
      atr_pct: r(atrPct, 2),
      bb_upper: r(bb.upper[last]),
      bb_lower: r(bb.lower[last]),
      bb_width_pct: r(bb.widthPct[last], 2),
      bb_squeeze: bbSqueeze,
      adx_14: adxRes.adx,
      plus_di: adxRes.plusDI,
      minus_di: adxRes.minusDI,
      rvol_20d: r(rvol20, 2),
      obv_trend: obvTrend,
      support_levels: dedupLevels(supports, true),
      resistance_levels: dedupLevels(resistances, false),
      high_52w: r(high52w),
      low_52w: r(low52w),
      pct_from_52w_high: r(((close - high52w) / high52w) * 100, 1),
      pct_above_52w_low: r(((close - low52w) / low52w) * 100, 1),
      return_5d_pct: r(ret5dPct, 2),
      trend_regime: trendRegime,
      technical_score: Math.min(100, Math.max(0, Math.round(techScore)))
    },
    series: { ema9, ema20, ema50, sma200, rsi, bb, macd, volSma20, atr }
  };
}

export function runIndicators(universe = null) {
  const uni = universe || readJson(path.join(DATA_DIR, 'universe.json'), { candidates: [] });
  const tickers = {};

  for (const cand of uni.candidates || []) {
    const ohlcv = readJson(path.join(OHLCV_DIR, `${cand.ticker}.json`));
    if (!ohlcv || !ohlcv.bars || ohlcv.bars.length < 30) continue;
    const { snapshot } = calcIndicatorsForBars(ohlcv.bars);
    tickers[cand.ticker] = snapshot;
  }

  const out = { as_of: uni.as_of || new Date().toISOString(), tickers };
  writeJsonAtomic(path.join(DATA_DIR, 'technicals.json'), out);
  return out;
}
