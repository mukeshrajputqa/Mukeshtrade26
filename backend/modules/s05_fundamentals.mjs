// Skill 05: trader-fundamentals-sec
// Evaluates SEC EDGAR XBRL company facts (revenue growth, margins, cash vs. debt,
// operating cash flow, cash runway in months, and YoY share count dilution).

import path from 'node:path';
import { DATA_DIR, readJson, writeJsonAtomic, getSecUserAgent, sleep } from '../lib/io.mjs';
import { getDemoDataset } from '../lib/demo_fixtures.mjs';

export function computeFundamentalScore(f) {
  if (!f) {
    return {
      cash_runway_months: null,
      fundamental_score: 50,
      is_profitable: null
    };
  }

  let cashRunway = 'SELF_FUNDING';
  let runwayNumeric = 999;
  if (f.operating_cash_flow_ttm != null && f.operating_cash_flow_ttm < 0) {
    const monthlyBurn = Math.abs(f.operating_cash_flow_ttm) / 12;
    runwayNumeric = monthlyBurn > 0 && f.cash_and_equivalents != null
      ? Number((f.cash_and_equivalents / monthlyBurn).toFixed(1))
      : 0;
    cashRunway = runwayNumeric;
  } else if (f.operating_cash_flow_ttm == null) {
    cashRunway = null;
    runwayNumeric = null;
  }

  let score = 0;
  // 1. Cash Survival / Runway (30 pts)
  if (cashRunway === 'SELF_FUNDING') score += 30;
  else if (runwayNumeric != null && runwayNumeric >= 24) score += 24;
  else if (runwayNumeric != null && runwayNumeric >= 12) score += 15;
  else if (runwayNumeric != null && runwayNumeric >= 6) score += 5;
  else if (runwayNumeric == null) score += 14;

  // 2. Revenue Trend (25 pts)
  const revG = f.revenue_growth_yoy;
  if (revG != null) {
    if (revG >= 20) score += 25;
    else if (revG >= 5) score += 18;
    else if (revG >= 0) score += 10;
    else if (revG >= -10) score += 4;
  } else {
    score += 10;
  }

  // 3. Profitability / Margins (20 pts)
  const isProfitable = (f.net_margin_pct != null && f.net_margin_pct > 0) || (f.operating_cash_flow_ttm != null && f.operating_cash_flow_ttm > 0);
  if (isProfitable) score += 20;
  else if (f.operating_margin_pct != null && f.operating_margin_pct > -15) score += 11;
  else if (f.operating_margin_pct != null && f.operating_margin_pct > -40) score += 5;

  // 4. Balance Sheet Leverage (15 pts)
  const cr = f.current_ratio;
  const netCash = f.cash_and_equivalents != null && f.total_debt != null && f.cash_and_equivalents >= f.total_debt;
  if (cr != null && cr >= 1.5 && netCash) score += 15;
  else if ((cr != null && cr >= 1.2) || netCash) score += 10;
  else if (cr == null) score += 7;
  else score += 3;

  // 5. Share Count Discipline (10 pts)
  const dil = f.share_dilution_yoy_pct;
  if (dil != null) {
    if (dil <= 5) score += 10;
    else if (dil <= 15) score += 5;
    else if (dil <= 25) score += 2;
  } else {
    score += 5;
  }

  return {
    cash_runway_months: cashRunway,
    is_profitable: isProfitable,
    fundamental_score: Math.min(100, Math.max(0, Math.round(score)))
  };
}

function latestFactValue(facts, tagList, unit = 'USD') {
  const usGaap = facts?.facts?.['us-gaap'] || {};
  for (const tag of tagList) {
    const arr = usGaap[tag]?.units?.[unit];
    if (!arr || !arr.length) continue;
    const filed = arr.filter((x) => x.val != null && x.end).sort((a, b) => String(b.end).localeCompare(String(a.end)));
    if (filed.length) return { val: filed[0].val, end: filed[0].end, filed: filed[0].filed };
  }
  return null;
}

async function fetchLiveSecFacts(cik, secUa) {
  if (!cik || !secUa) return null;
  try {
    const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;
    const res = await fetch(url, {
      headers: { 'User-Agent': secUa, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) return null;
    const json = await res.json();
    const rev = latestFactValue(json, ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'SalesRevenueNet']);
    const netInc = latestFactValue(json, ['NetIncomeLoss']);
    const cash = latestFactValue(json, ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsAndShortTermInvestments']);
    const debt = latestFactValue(json, ['LongTermDebt', 'DebtCurrent']);
    const ocf = latestFactValue(json, ['NetCashProvidedByUsedInOperatingActivities']);
    const curA = latestFactValue(json, ['AssetsCurrent']);
    const curL = latestFactValue(json, ['LiabilitiesCurrent']);

    return {
      cik,
      latest_period_end: rev?.end || cash?.end || null,
      latest_filing_date: rev?.filed || cash?.filed || null,
      filing_url: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=10-Q`,
      xbrl_lag_warning: false,
      q4_derived: false,
      revenue_ttm: rev?.val ?? null,
      revenue_growth_yoy: null,
      gross_margin_pct: null,
      operating_margin_pct: null,
      net_margin_pct: rev?.val && netInc?.val ? Number(((netInc.val / rev.val) * 100).toFixed(1)) : null,
      eps_diluted_ttm: null,
      cash_and_equivalents: cash?.val ?? null,
      total_debt: debt?.val ?? null,
      current_ratio: curA?.val && curL?.val > 0 ? Number((curA.val / curL.val).toFixed(2)) : null,
      operating_cash_flow_ttm: ocf?.val ?? null,
      share_dilution_yoy_pct: null,
      non_operating_gain_flag: false
    };
  } catch {
    return null;
  }
}

export async function runFundamentals({ mode = 'demo', universe = null } = {}) {
  const uni = universe || readJson(path.join(DATA_DIR, 'universe.json'), { candidates: [] });
  const secUa = getSecUserAgent();
  const tickers = {};
  const asOf = uni.as_of || new Date().toISOString();

  if (mode === 'demo') {
    const demoMap = new Map(getDemoDataset().tickers.map((t) => [t.ticker, t]));
    for (const cand of uni.candidates || []) {
      const f = demoMap.get(cand.ticker)?.fundamentals;
      const scored = computeFundamentalScore(f);
      tickers[cand.ticker] = { cik: cand.cik, ...f, ...scored };
    }
  } else {
    for (const cand of uni.candidates || []) {
      const liveF = await fetchLiveSecFacts(cand.cik, secUa);
      const scored = computeFundamentalScore(liveF);
      tickers[cand.ticker] = {
        cik: cand.cik,
        ...(liveF || {
          latest_period_end: null,
          latest_filing_date: null,
          filing_url: cand.cik ? `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cand.cik}` : null,
          revenue_ttm: null,
          revenue_growth_yoy: null,
          cash_and_equivalents: null,
          total_debt: null,
          operating_cash_flow_ttm: null,
          share_dilution_yoy_pct: null
        }),
        ...scored
      };
      if (secUa) await sleep(160);
    }
  }

  const out = { as_of: asOf, tickers };
  writeJsonAtomic(path.join(DATA_DIR, 'fundamentals.json'), out);
  return out;
}
