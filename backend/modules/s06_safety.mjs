// Skill 06: trader-dilution-safety
// Audits $1-$10 candidates for retail traps: fresh 424B5 ATM offerings, S-3 shelves,
// 8-K Item 3.01 delisting notices, 4.02 restatements, 1.03 bankruptcy, <6m cash cliffs,
// recent reverse splits, and parabolic >80% 5-day pump-and-dump spikes.

import path from 'node:path';
import { DATA_DIR, readJson, writeJsonAtomic, getSecUserAgent, sleep } from '../lib/io.mjs';
import { getDemoDataset } from '../lib/demo_fixtures.mjs';

function daysBetween(isoA, isoB) {
  const a = Date.parse(isoA);
  const b = Date.parse(isoB);
  if (Number.isNaN(a) || Number.isNaN(b)) return 9999;
  return Math.abs(b - a) / 86_400_000;
}

export function evaluateSafetyForTicker({ candidate, technical, news, fundamental, recentFilings = [], reverseSplit180d = false, earningsIn3d = false, asOf }) {
  const hardFlags = [];
  const cautionFlags = [];
  const recentOfferings = [];
  let score = 100;

  // Check SEC filings history
  let hasActiveShelf = false;
  for (const f of recentFilings) {
    const form = String(f.form || '').toUpperCase();
    const ageDays = daysBetween(f.date, asOf);
    const items = f.items || [];

    if ((form === '8-K' || form === '8-K/A') && ageDays <= 180) {
      if (items.includes('1.03') || items.includes('2.04')) {
        hardFlags.push({ code: 'BANKRUPTCY_OR_DEFAULT', detail: `SEC 8-K Item ${items.join(',')} filed ${f.date}: ${f.title}` });
      }
      if (items.includes('4.02') || items.includes('4.01')) {
        hardFlags.push({ code: 'RESTATEMENT_OR_AUDITOR', detail: `SEC 8-K Item ${items.join(',')} filed ${f.date}: ${f.title}` });
      }
      if (items.includes('3.01')) {
        hardFlags.push({ code: 'DELISTING_NOTICE', detail: `SEC 8-K Item 3.01 listing deficiency notice filed ${f.date}` });
      }
      if (items.includes('3.02') && ageDays <= 30) {
        recentOfferings.push(f);
        hardFlags.push({ code: 'FRESH_TOXIC_DILUTION', detail: `Unregistered share sale (8-K 3.02) filed ${Math.round(ageDays)}d ago (${f.date})` });
      }
      if (items.includes('5.02') && ageDays <= 60) {
        cautionFlags.push({ code: 'EXEC_CHURN', deduction: -15, detail: `Executive/Director change (8-K 5.02) on ${f.date}` });
        score -= 15;
      }
    }

    if ((form === '424B5' || form === 'S-1' || form === 'S-1/A' || form === 'F-1') && ageDays <= 30) {
      recentOfferings.push(f);
      hardFlags.push({ code: 'FRESH_OFFERING_424B5', detail: `${form} equity offering filed ${Math.round(ageDays)}d ago (${f.date}): ${f.title}` });
    }
    if ((form === 'S-3' || form === 'F-3' || form === 'S-3ASR') && ageDays <= 365) {
      hasActiveShelf = true;
    }
  }

  // Delisting proximity check (<$1.25 in downtrend)
  if (candidate.price < 1.25 && technical?.trend_regime === 'DOWNTREND') {
    hardFlags.push({ code: 'MIN_BID_COMPLIANCE_RISK', detail: `Price $${candidate.price.toFixed(2)} is dangerously close to $1.00 exchange minimum bid in a downtrend` });
  }

  // Imminent Cash Cliff (< 6 months runway while burning cash)
  const runway = fundamental?.cash_runway_months;
  if (typeof runway === 'number' && runway < 6) {
    hardFlags.push({ code: 'IMMINENT_CASH_CLIFF', detail: `Estimated cash runway is only ${runway} months — high emergency offering risk` });
  } else if (typeof runway === 'number' && runway < 12) {
    cautionFlags.push({ code: 'MODERATE_CASH_RUNWAY', deduction: -20, detail: `Cash-burning with ${runway} months estimated runway` });
    score -= 20;
  }

  // Heavy YoY share dilution (>35% hard disqualify; 15-35% caution)
  const dil = fundamental?.share_dilution_yoy_pct;
  if (dil != null && dil > 35) {
    hardFlags.push({ code: 'SEVERE_YOY_DILUTION', detail: `Share count expanded +${dil}% YoY (>35% threshold)` });
  } else if (dil != null && dil >= 15) {
    cautionFlags.push({ code: 'MODERATE_DILUTION', deduction: -15, detail: `Share count grew +${dil}% YoY` });
    score -= 15;
  }

  // Recent Reverse Split
  if (reverseSplit180d) {
    hardFlags.push({ code: 'RECENT_REVERSE_SPLIT', detail: 'Reverse stock split detected within the last 180 days' });
  }

  // Parabolic Pump-and-Dump Spike (>80% in 5 trading days without Tier-1 SEC earnings/contract 8-K)
  const ret5d = technical?.return_5d_pct ?? 0;
  const hasTier1SecCatalyst = (news?.items || []).some((it) => it.source === 'SEC_8K' && (it.sec_items?.includes('1.01') || it.sec_items?.includes('2.02')));
  if (ret5d > 80 && !hasTier1SecCatalyst) {
    hardFlags.push({ code: 'PARABOLIC_PUMP_SPIKE', detail: `Surged +${ret5d.toFixed(1)}% in 5 trading days with no verified Tier-1 SEC contract/earnings filing` });
  }

  // Caution deductions
  if (hasActiveShelf) {
    cautionFlags.push({ code: 'ACTIVE_S3_SHELF', deduction: -15, detail: 'Active S-3/F-3 shelf registration on file within last 12 months (latent dilution overhang)' });
    score -= 15;
  }

  const atrPct = technical?.atr_pct ?? 4;
  if (atrPct > 15) {
    cautionFlags.push({ code: 'EXTREME_VOLATILITY', deduction: -20, detail: `High daily ATR volatility (${atrPct.toFixed(1)}%)` });
    score -= 20;
  } else if (atrPct >= 9) {
    cautionFlags.push({ code: 'ELEVATED_VOLATILITY', deduction: -15, detail: `Elevated daily ATR volatility (${atrPct.toFixed(1)}%)` });
    score -= 15;
  }

  if (candidate.price < 2.0) {
    cautionFlags.push({ code: 'SUB_2_DOLLAR_PROXIMITY', deduction: -10, detail: `Trading below $2.00 ($${candidate.price.toFixed(2)}) carries higher listing volatility` });
    score -= 10;
  }

  if (candidate.liquidity_tier === 'LOW') {
    cautionFlags.push({ code: 'LOWER_LIQUIDITY_TIER', deduction: -10, detail: 'Lower daily dollar volume tier ($2M-$5M/day)' });
    score -= 10;
  }

  if (earningsIn3d) {
    cautionFlags.push({ code: 'EARNINGS_IMMINENT', deduction: -10, detail: 'Earnings release window imminent — binary overnight gap risk' });
    score -= 10;
  }

  const hardDisqualified = hardFlags.length > 0;
  if (hardDisqualified) score = Math.min(score, 25);
  score = Math.max(0, Math.min(100, Math.round(score)));

  const verdict = hardDisqualified ? 'DISQUALIFIED'
    : score >= 70 ? 'SAFE_CANDIDATE'
    : score >= 55 ? 'MODERATE_CAUTION'
    : 'HIGH_RISK';

  const dilutionRisk = hardFlags.some((h) => h.code.includes('DILUTION') || h.code.includes('OFFERING') || h.code.includes('CASH')) ? 'HIGH'
    : (hasActiveShelf || (dil != null && dil >= 15)) ? 'MODERATE' : 'LOW';
  const volRisk = atrPct >= 12 ? 'HIGH' : atrPct >= 7.5 ? 'MODERATE' : 'LOW';

  const summary = hardDisqualified
    ? `BLOCKED: ${hardFlags.map((h) => h.detail).join(' | ')}`
    : cautionFlags.length === 0
      ? `Clean audit: zero offering/delisting flags, ${runway === 'SELF_FUNDING' ? 'self-funding cash flow' : `${runway ?? 'N/A'}m runway`}, controlled ATR (${atrPct.toFixed(1)}%).`
      : `Passed hard gates with ${cautionFlags.length} caution note(s): ${cautionFlags.map((c) => c.code).join(', ')}.`;

  return {
    safety_score: score,
    verdict,
    hard_disqualified: hardDisqualified,
    hard_flags: hardFlags,
    caution_flags: cautionFlags,
    recent_offering_filings: recentOfferings,
    dilution_risk_level: dilutionRisk,
    volatility_risk_level: volRisk,
    summary
  };
}

async function fetchLiveRecentFilings(cik, secUa) {
  if (!cik || !secUa) return [];
  try {
    const res = await fetch(`https://data.sec.gov/submissions/CIK${cik}.json`, {
      headers: { 'User-Agent': secUa, Accept: 'application/json' },
      signal: AbortSignal.timeout(9000)
    });
    if (!res.ok) return [];
    const data = await res.json();
    const rec = data?.filings?.recent;
    if (!rec || !rec.form) return [];
    const filings = [];
    const maxN = Math.min(40, rec.form.length);
    for (let i = 0; i < maxN; i++) {
      filings.push({
        form: rec.form[i],
        date: rec.filingDate?.[i] || '',
        items: rec.items?.[i] ? (Array.isArray(rec.items[i]) ? rec.items[i] : String(rec.items[i]).split(',')) : [],
        title: rec.primaryDocDescription?.[i] || rec.form[i]
      });
    }
    return filings;
  } catch {
    return [];
  }
}

export async function runDilutionSafety({ mode = 'demo', universe = null, technicals = null, news = null, fundamentals = null } = {}) {
  const uni = universe || readJson(path.join(DATA_DIR, 'universe.json'), { candidates: [] });
  const tech = technicals || readJson(path.join(DATA_DIR, 'technicals.json'), { tickers: {} });
  const nws = news || readJson(path.join(DATA_DIR, 'news.json'), { tickers: {} });
  const fund = fundamentals || readJson(path.join(DATA_DIR, 'fundamentals.json'), { tickers: {} });
  const secUa = getSecUserAgent();
  const asOf = uni.as_of || new Date().toISOString();
  const tickers = {};

  if (mode === 'demo') {
    const demoMap = new Map(getDemoDataset().tickers.map((t) => [t.ticker, t]));
    for (const cand of uni.candidates || []) {
      const fx = demoMap.get(cand.ticker);
      tickers[cand.ticker] = evaluateSafetyForTicker({
        candidate: cand,
        technical: tech.tickers?.[cand.ticker],
        news: nws.tickers?.[cand.ticker],
        fundamental: fund.tickers?.[cand.ticker],
        recentFilings: fx?.recent_filings || [],
        reverseSplit180d: Boolean(fx?.reverse_split_180d),
        earningsIn3d: Boolean(fx?.earnings_in_3d),
        asOf
      });
    }
  } else {
    for (const cand of uni.candidates || []) {
      const filings = await fetchLiveRecentFilings(cand.cik, secUa);
      const res = evaluateSafetyForTicker({
        candidate: cand,
        technical: tech.tickers?.[cand.ticker],
        news: nws.tickers?.[cand.ticker],
        fundamental: fund.tickers?.[cand.ticker],
        recentFilings: filings,
        asOf
      });
      if (!secUa && !res.hard_disqualified) {
        res.safety_score = Math.min(res.safety_score, 85);
        res.caution_flags.push({
          code: 'SEC_AUDIT_UNCONFIGURED',
          deduction: -15,
          detail: 'SEC EDGAR 424B5/S-3/8-K audit not yet active — add your SEC User-Agent in the top bar to enable full filing verification.'
        });
        res.summary = `Price/volatility/news audit passed (SEC filing audit pending SEC User-Agent setup).`;
      }
      tickers[cand.ticker] = res;
      if (secUa) await sleep(150);
    }
  }

  const out = { as_of: asOf, tickers };
  writeJsonAtomic(path.join(DATA_DIR, 'safety.json'), out);
  return out;
}
