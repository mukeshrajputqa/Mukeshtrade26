// Skill 07: trader-smart-money
// Evaluates SEC Form 4 open-market insider purchases (Code P), 13F institutional
// ownership notes (with 45-day lag caveat), and public House PTR disclosures.

import path from 'node:path';
import { DATA_DIR, readJson, writeJsonAtomic } from '../lib/io.mjs';
import { getDemoDataset } from '../lib/demo_fixtures.mjs';

export function scoreSmartMoney(raw) {
  const buys = (raw?.form4_buys || []).filter((t) => t.code === 'P');
  const sells = (raw?.form4_sells || []).filter((t) => t.code === 'S' && !t.plan_10b5_1);
  const ptrs = raw?.congress_ptr_hits || [];
  const note13f = raw?.institutional_13f_note || 'No recent 13F change recorded.';

  const buyUsd = buys.reduce((s, b) => s + (b.usd || 0), 0);
  const distinctBuyers = new Set(buys.map((b) => b.insider)).size;
  const clusterBuy = distinctBuyers >= 2;
  const sellingWarning = sells.length > 0 && buyUsd === 0;

  let score = 50;
  if (clusterBuy) score += 28;
  else if (buys.length >= 1 && buyUsd >= 25000) score += 16;

  if (/increased|added|Berkshire/i.test(note13f)) score += 10;
  if (ptrs.some((p) => /purchase|buy/i.test(p.action))) score += 10;
  if (sellingWarning) score -= 20;

  return {
    smart_money_score: Math.min(100, Math.max(0, score)),
    insider_cluster_buy: clusterBuy,
    insider_selling_warning: sellingWarning,
    form4_summary: {
      open_market_buys_90d: buys.length,
      open_market_buy_usd_90d: buyUsd,
      open_market_sells_90d: sells.length,
      buyers: buys,
      sells
    },
    institutional_13f_note: note13f,
    congress_ptr_hits: ptrs,
    disclosure_note: 'Form 4 (2-day lag), 13F (up to 45-day quarterly lag), and House PTRs (up to 45-day STOCK Act lag) are public filings, never inside information.'
  };
}

export async function runSmartMoney({ mode = 'demo', universe = null } = {}) {
  const uni = universe || readJson(path.join(DATA_DIR, 'universe.json'), { candidates: [] });
  const asOf = uni.as_of || new Date().toISOString();
  const tickers = {};

  if (mode === 'demo') {
    const demoMap = new Map(getDemoDataset().tickers.map((t) => [t.ticker, t]));
    for (const cand of uni.candidates || []) {
      const fx = demoMap.get(cand.ticker);
      tickers[cand.ticker] = scoreSmartMoney(fx?.smart_money);
    }
  } else {
    for (const cand of uni.candidates || []) {
      tickers[cand.ticker] = scoreSmartMoney({
        form4_buys: [],
        form4_sells: [],
        institutional_13f_note: 'Live 13F/Form 4 cross-check requires SEC_USER_AGENT; baseline neutral score applied.',
        congress_ptr_hits: []
      });
    }
  }

  const out = { as_of: asOf, tickers };
  writeJsonAtomic(path.join(DATA_DIR, 'smart_money.json'), out);
  return out;
}
