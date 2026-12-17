// Skill 01: trader-universe-scanner
// Full-market live US equity scanner ($1.00 - $10.00):
// Pulls ALL ~7,300 US-listed stocks from Nasdaq's public screener API,
// filters strictly to liquid $1-$10 common equities (excluding OTC/ETFs/SPACs/warrants),
// selects top liquid leaders + high-momentum movers, and fetches 1-year daily OHLCV
// concurrently from Yahoo Finance.

import path from 'node:path';
import { DATA_DIR, OHLCV_DIR, loadConfig, writeJsonAtomic, getSecUserAgent, sleep } from '../lib/io.mjs';
import { getDemoDataset } from '../lib/demo_fixtures.mjs';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const EXCLUDE_NAME_RE = /\b(etf|etn|trust|fund|warrant|unit|rights|preferred|depositary|acquisition corp|spac|notes|debenture|proshares|direxion|ultrapro|2x|3x|income shares|yieldmax)\b/i;

function classifyLiquidity(dollarVol, mcap) {
  if (dollarVol >= 15_000_000 && mcap >= 300_000_000) return 'HIGH';
  if (dollarVol >= 5_000_000 && mcap >= 100_000_000) return 'MEDIUM';
  return 'LOW';
}

function parseNum(v) {
  if (typeof v === 'number') return v;
  if (!v) return NaN;
  return Number(String(v).replace(/[$,%\s,]/g, ''));
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function fetchSecCikMap() {
  const ua = getSecUserAgent();
  if (!ua) return {};
  try {
    const res = await fetch('https://www.sec.gov/files/company_tickers.json', {
      headers: { 'User-Agent': ua, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) return {};
    const data = await res.json();
    const map = {};
    for (const row of Object.values(data)) {
      if (row && row.ticker && row.cik_str != null) {
        map[String(row.ticker).toUpperCase()] = {
          cik: String(row.cik_str).padStart(10, '0'),
          title: row.title || ''
        };
      }
    }
    return map;
  } catch {
    return {};
  }
}

async function discoverLiveSub10FromNasdaq({ minP, maxP, minVol, minDVol, minMcap, blocked, maxCandidates }) {
  const allRows = [];
  let totalExchangeScanned = 0;
  const excluded = { out_of_price_band: 0, low_volume_or_mcap: 0, etf_warrant_spac_otc: 0, insufficient_history: 0 };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const url = 'https://api.nasdaq.com/api/screener/stocks?tableonly=true&download=true';
      const res = await fetch(url, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(18000)
      });
      if (!res.ok) continue;
      const json = await res.json();
      const rows = json?.data?.rows || json?.data?.table?.rows || [];
      if (!rows.length) continue;
      totalExchangeScanned = rows.length;

      for (const r of rows) {
        const sym = String(r.symbol || '').trim().toUpperCase();
        const name = String(r.name || '');
        if (!sym || /[\^/.]/.test(sym) || sym.length > 5 || blocked.has(sym) || EXCLUDE_NAME_RE.test(name)) {
          excluded.etf_warrant_spac_otc++;
          continue;
        }
        const price = parseNum(r.lastsale);
        if (!Number.isFinite(price) || price < minP || price > maxP) {
          excluded.out_of_price_band++;
          continue;
        }
        const vol = parseNum(r.volume);
        const mcap = parseNum(r.marketCap);
        const pctChg = parseNum(r.pctchange);
        const dvol = price * (Number.isFinite(vol) ? vol : 0);
        if (!Number.isFinite(vol) || vol < minVol || dvol < minDVol || !Number.isFinite(mcap) || mcap < minMcap) {
          excluded.low_volume_or_mcap++;
          continue;
        }
        allRows.push({
          ticker: sym,
          company_name: name,
          exchange: 'US',
          sector: r.sector && r.sector !== 'N/A' ? r.sector : 'US Equity',
          price,
          pct_change: Number.isFinite(pctChg) ? pctChg : 0,
          volume: Math.round(vol),
          dollar_vol: dvol,
          market_cap: mcap
        });
      }
      if (allRows.length > 0) break;
    } catch {
      await sleep(500);
    }
  }

  // Blend top liquid leaders (65%) + top healthy momentum movers +1.5%..+30% (35%)
  const byLiquidity = [...allRows].sort((a, b) => b.dollar_vol - a.dollar_vol);
  const byMomentum = [...allRows]
    .filter((r) => r.pct_change >= 1.5 && r.pct_change <= 30 && r.market_cap >= 100_000_000)
    .sort((a, b) => b.pct_change - a.pct_change);

  const liquidQuota = Math.ceil(maxCandidates * 0.65);
  const picked = [];
  const seen = new Set();

  for (const r of byLiquidity) {
    if (picked.length >= liquidQuota) break;
    picked.push(r);
    seen.add(r.ticker);
  }
  for (const r of byMomentum) {
    if (picked.length >= maxCandidates) break;
    if (!seen.has(r.ticker)) {
      picked.push(r);
      seen.add(r.ticker);
    }
  }
  for (const r of byLiquidity) {
    if (picked.length >= maxCandidates) break;
    if (!seen.has(r.ticker)) {
      picked.push(r);
      seen.add(r.ticker);
    }
  }

  return {
    discovered: picked,
    totalMatchingSub10: allRows.length,
    totalExchangeScanned,
    excluded
  };
}

async function fetchYahooChart(ticker) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1y&interval=1d`;
  const res = await fetch(url, {
    headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(9000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const result = json?.chart?.result?.[0];
  if (!result) throw new Error('Empty chart payload');
  const meta = result.meta || {};
  const ts = result.timestamp || [];
  const q = result.indicators?.quote?.[0] || {};
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i];
    if ([o, h, l, c].some((x) => x == null || Number.isNaN(x))) continue;
    bars.push({
      time: new Date(ts[i] * 1000).toISOString().slice(0, 10),
      open: Number(o.toFixed(2)),
      high: Number(h.toFixed(2)),
      low: Number(l.toFixed(2)),
      close: Number(c.toFixed(2)),
      volume: Math.max(0, Math.round(v || 0))
    });
  }
  return { meta, bars };
}

export async function runUniverseScanner({ mode = 'demo', customWatchlist = null, maxCandidates = null, onProgress = null } = {}) {
  const cfg = loadConfig('scanner_config.json');
  const appCfg = loadConfig('app_config.json');
  const minP = cfg.price_min ?? 1.0;
  const maxP = cfg.price_max ?? 10.0;
  const minVol = cfg.min_avg_vol_20d ?? 500_000;
  const minDVol = cfg.min_avg_dollar_vol_20d ?? 2_000_000;
  const minMcap = cfg.min_market_cap ?? 50_000_000;
  const minBars = cfg.min_history_bars ?? 60;
  const maxLive = Number(maxCandidates || appCfg.max_live_candidates || 80);
  const blocked = new Set((cfg.blocked_tickers || []).map((t) => t.toUpperCase()));

  const candidates = [];
  let excluded = { out_of_price_band: 0, low_volume_or_mcap: 0, etf_warrant_spac_otc: 0, insufficient_history: 0 };
  const errors = [];
  let totalScanned = 0;
  let totalMatchingSub10 = 0;
  let asOf = new Date().toISOString();

  if (mode === 'demo') {
    const demo = getDemoDataset();
    asOf = demo.as_of;
    totalScanned = demo.tickers.length + 382;
    totalMatchingSub10 = demo.tickers.length;
    excluded.out_of_price_band = 318;
    excluded.low_volume_or_mcap = 49;
    excluded.etf_warrant_spac_otc = 15;

    for (const item of demo.tickers) {
      const bars = item.bars;
      const last = bars[bars.length - 1];
      const prev = bars[bars.length - 2];
      const last20 = bars.slice(-20);
      const avgVol20 = Math.round(last20.reduce((s, b) => s + b.volume, 0) / last20.length);
      const avgDVol20 = Math.round(avgVol20 * last.close);

      if (blocked.has(item.ticker) || last.close < minP || last.close > maxP) {
        excluded.out_of_price_band++;
        continue;
      }
      if (bars.length < minBars) {
        excluded.insufficient_history++;
        continue;
      }
      if (avgVol20 < minVol || avgDVol20 < minDVol || item.market_cap < minMcap) {
        excluded.low_volume_or_mcap++;
        continue;
      }

      writeJsonAtomic(path.join(OHLCV_DIR, `${item.ticker}.json`), {
        ticker: item.ticker,
        as_of: asOf,
        source: 'DEMO_FIXTURE',
        bars
      });

      candidates.push({
        ticker: item.ticker,
        cik: item.cik,
        company_name: item.company_name,
        exchange: item.exchange,
        sector: item.sector,
        price: last.close,
        prev_close: prev.close,
        change_pct: Number((((last.close - prev.close) / prev.close) * 100).toFixed(2)),
        volume: last.volume,
        avg_vol_20d: avgVol20,
        rvol: Number((last.volume / Math.max(1, avgVol20)).toFixed(2)),
        avg_dollar_vol_20d: avgDVol20,
        market_cap: item.market_cap,
        float_shares: item.float_shares,
        liquidity_tier: classifyLiquidity(avgDVol20, item.market_cap)
      });
    }
  } else {
    const isCustom = Array.isArray(customWatchlist) && customWatchlist.length > 0;
    const cikMap = await fetchSecCikMap();
    let targets = [];

    if (isCustom) {
      targets = [...new Set(customWatchlist.map((s) => String(s).trim().toUpperCase()).filter(Boolean))]
        .map((sym) => ({ ticker: sym }));
      totalScanned = targets.length;
      totalMatchingSub10 = targets.length;
    } else {
      if (onProgress) onProgress('Querying live NASDAQ/NYSE/AMEX listings (~7,300 stocks) for $1-$10 universe...');
      const nq = await discoverLiveSub10FromNasdaq({
        minP, maxP, minVol, minDVol, minMcap, blocked, maxCandidates: maxLive
      });
      if (nq.discovered.length > 0) {
        targets = nq.discovered;
        totalScanned = nq.totalExchangeScanned;
        totalMatchingSub10 = nq.totalMatchingSub10;
        excluded = nq.excluded;
      } else {
        targets = (appCfg.default_live_watchlist || []).map((s) => ({ ticker: s }));
        totalScanned = targets.length;
        totalMatchingSub10 = targets.length;
      }
    }

    let doneCount = 0;
    await runPool(targets, 6, async (t) => {
      const sym = t.ticker;
      if (!sym || blocked.has(sym)) return;
      try {
        const { meta, bars } = await fetchYahooChart(sym);
        doneCount++;
        if (onProgress && (doneCount % 5 === 0 || doneCount === targets.length)) {
          onProgress(`Fetched live OHLCV for ${doneCount}/${targets.length} stocks...`);
        }
        if (bars.length < minBars) {
          excluded.insufficient_history++;
          return;
        }
        const last = bars[bars.length - 1];
        const prev = bars[bars.length - 2] || last;
        const livePrice = Number((meta.regularMarketPrice || last.close).toFixed(2));
        const prevClose = Number((prev.close || last.close).toFixed(2));

        // Strict $1-$10 gate (custom watchlist still respects [$1, $10] unless bypassed)
        if (livePrice < minP || livePrice > maxP) {
          excluded.out_of_price_band++;
          return;
        }

        bars[bars.length - 1] = {
          ...last,
          close: livePrice,
          high: Math.max(last.high, livePrice),
          low: Math.min(last.low, livePrice)
        };

        const exchRaw = String(meta.exchangeName || t.exchange || 'NASDAQ').toUpperCase();
        const exchange = exchRaw.includes('NYQ') || exchRaw === 'NYSE' ? 'NYSE'
          : exchRaw.includes('ASE') || exchRaw === 'AMEX' ? 'AMEX'
          : 'NASDAQ';

        const last20 = bars.slice(-20);
        const avgVol20 = Math.round(last20.reduce((s, b) => s + b.volume, 0) / last20.length);
        const avgDVol20 = Math.round(avgVol20 * livePrice);
        const mcapEst = t.market_cap || meta.marketCap || Math.max(minMcap, avgDVol20 * 25);

        if (!isCustom && (avgVol20 < minVol || avgDVol20 < minDVol)) {
          excluded.low_volume_or_mcap++;
          return;
        }

        writeJsonAtomic(path.join(OHLCV_DIR, `${sym}.json`), {
          ticker: sym,
          as_of: asOf,
          source: 'YAHOO_FINANCE_LIVE',
          bars
        });

        const secInfo = cikMap[sym] || {};
        candidates.push({
          ticker: sym,
          cik: secInfo.cik || null,
          company_name: t.company_name || meta.longName || meta.shortName || secInfo.title || sym,
          exchange,
          sector: t.sector || 'US Equity',
          price: livePrice,
          prev_close: prevClose,
          change_pct: Number((((livePrice - prevClose) / Math.max(0.01, prevClose)) * 100).toFixed(2)),
          volume: meta.regularMarketVolume || last.volume,
          avg_vol_20d: avgVol20,
          rvol: Number(((meta.regularMarketVolume || last.volume) / Math.max(1, avgVol20)).toFixed(2)),
          avg_dollar_vol_20d: avgDVol20,
          market_cap: mcapEst,
          float_shares: null,
          liquidity_tier: classifyLiquidity(avgDVol20, mcapEst)
        });
      } catch (err) {
        errors.push({ ticker: sym, error: err.message });
      }
      await sleep(80);
    });
  }

  candidates.sort((a, b) => b.avg_dollar_vol_20d - a.avg_dollar_vol_20d);

  const output = {
    as_of: asOf,
    mode,
    price_range: [minP, maxP],
    total_scanned: totalScanned,
    total_matching_sub10: totalMatchingSub10,
    passed_count: candidates.length,
    candidates,
    excluded_summary: excluded,
    errors
  };

  writeJsonAtomic(path.join(DATA_DIR, 'universe.json'), output);
  return output;
}
