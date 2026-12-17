// Skill 08: trader-top3-ranker
// Enforces hard safety, liquidity, trend, pattern, and news gates, then computes
// the weighted Composite Score to select the exact Top 3 $1-$10 setups.

import path from 'node:path';
import { DATA_DIR, loadConfig, readJson, writeJsonAtomic } from '../lib/io.mjs';

export function rankUniverse({ universe, technicals, patterns, news, fundamentals, safety, smartMoney, weights = null }) {
  const cfg = weights || loadConfig('ranker_weights.json');
  const wSafety = Math.max(0.25, cfg.safety ?? 0.30);
  const wPattern = cfg.pattern ?? 0.25;
  const wTech = cfg.technical ?? 0.15;
  const wNews = cfg.news ?? 0.15;
  const wFund = cfg.fundamentals ?? 0.10;
  const wFlow = cfg.smart_money ?? 0.05;
  const wTotal = wSafety + wPattern + wTech + wNews + wFund + wFlow;

  const topN = Number(cfg.top_n ?? 5);
  const minSafety = cfg.min_safety_score ?? 70;
  const minNews = cfg.min_news_score ?? 45;
  const minRR = cfg.min_risk_reward ?? 1.8;
  const maxSameSector = cfg.max_same_sector_in_top ?? cfg.max_same_sector_in_top3 ?? 2;

  const eligible = [];
  const rejected = [];

  for (const cand of universe.candidates || []) {
    const sym = cand.ticker;
    const t = technicals.tickers?.[sym];
    const p = patterns.tickers?.[sym];
    const n = news.tickers?.[sym];
    const f = fundamentals.tickers?.[sym];
    const s = safety.tickers?.[sym];
    const m = smartMoney.tickers?.[sym];

    const scores = {
      safety: s?.safety_score ?? 0,
      pattern: p?.pattern_score ?? 0,
      technical: t?.technical_score ?? 0,
      news: n?.news_score ?? 50,
      fundamentals: f?.fundamental_score ?? 50,
      smart_money: m?.smart_money_score ?? 50
    };

    const composite = Number((
      (wSafety * scores.safety +
        wPattern * scores.pattern +
        wTech * scores.technical +
        wNews * scores.news +
        wFund * scores.fundamentals +
        wFlow * scores.smart_money) / wTotal
    ).toFixed(1));

    const gateFailures = [];
    if (cand.price < 1.0 || cand.price > 10.0) gateFailures.push(`Price $${cand.price} outside $1-$10 band`);
    if (cand.avg_dollar_vol_20d < 2_000_000) gateFailures.push('Liquidity below $2M daily dollar volume');
    if (s?.hard_disqualified) {
      gateFailures.push(...(s.hard_flags || []).map((hf) => `SAFETY BLOCK: ${hf.detail}`));
    } else if (scores.safety < minSafety) {
      gateFailures.push(`Safety Score ${scores.safety}/100 below ${minSafety} minimum`);
    }
    if (t?.trend_regime === 'DOWNTREND') gateFailures.push('Primary trend is DOWNTREND (below EMA20 & EMA50)');
    if (p?.bearish_warning) gateFailures.push('Bearish chart/candlestick warning active');
    const primary = p?.primary_pattern_obj;
    if (!primary || primary.bias !== 'BULLISH') {
      gateFailures.push('No confirmed bullish chart pattern detected');
    } else if (primary.risk_reward < minRR) {
      gateFailures.push(`Pattern R:R (${primary.risk_reward}) below ${minRR} minimum`);
    }
    if (n?.news_red_flag || scores.news < minNews) {
      gateFailures.push(`News/8-K gate failed (score ${scores.news}/100, red flag: ${Boolean(n?.news_red_flag)})`);
    }

    const setupLevels = primary && primary.bias === 'BULLISH' ? {
      entry_trigger: primary.entry_trigger,
      invalidation_stop: primary.invalidation_stop,
      measured_target: primary.measured_target,
      risk_pct: Number((((primary.entry_trigger - primary.invalidation_stop) / primary.entry_trigger) * 100).toFixed(2)),
      reward_pct: Number((((primary.measured_target - primary.entry_trigger) / primary.entry_trigger) * 100).toFixed(2)),
      risk_reward: primary.risk_reward
    } : null;

    const whySelected = [
      `Safety ${scores.safety}/100 (${s?.verdict || 'N/A'}): ${s?.summary || ''}`,
      `Pattern ${scores.pattern}/100: ${p?.primary_setup || 'None'}${primary?.volume_confirmed ? ' (Vol Confirmed)' : ''} • Candle: ${p?.candlestick_signal || 'Neutral'}`,
      `Catalyst ${scores.news}/100 (${n?.sentiment_label || 'NEUTRAL'}): ${n?.catalyst_summary || 'No recent news'}`
    ];

    const invalidationRisks = [];
    if (setupLevels) {
      invalidationRisks.push(`Daily close below $${setupLevels.invalidation_stop.toFixed(2)} invalidates the ${p.primary_setup} structure (-${setupLevels.risk_pct}%).`);
    }
    for (const cf of s?.caution_flags || []) {
      invalidationRisks.push(`${cf.code}: ${cf.detail}`);
    }
    if (invalidationRisks.length < 2) {
      invalidationRisks.push(`Sub-$10 stocks carry elevated gap risk (current ATR ${t?.atr_pct?.toFixed(1) ?? 'N/A'}%/day); honor stop-loss strictly.`);
    }

    const row = {
      ticker: sym,
      company_name: cand.company_name,
      exchange: cand.exchange,
      sector: cand.sector,
      price: cand.price,
      change_pct: cand.change_pct,
      rvol: cand.rvol,
      avg_dollar_vol_20d: cand.avg_dollar_vol_20d,
      liquidity_tier: cand.liquidity_tier,
      composite_score: composite,
      safety_badge: s?.verdict || 'HIGH_RISK',
      hard_disqualified: Boolean(s?.hard_disqualified),
      scores,
      trend_regime: t?.trend_regime || 'UNKNOWN',
      primary_pattern: primary ? `${primary.name} (${primary.status.replace('_', ' ')})` : 'None',
      est_horizon: primary?.est_horizon || '2–4 weeks',
      candlestick_signal: p?.candlestick_signal || 'Neutral',
      news_sentiment: n?.sentiment_label || 'NEUTRAL',
      setup_levels: setupLevels,
      why_selected: whySelected,
      invalidation_risks: invalidationRisks,
      gate_failures: gateFailures,
      data_timestamps: {
        quote_as_of: universe.as_of,
        sec_period_end: f?.latest_period_end || null
      }
    };

    if (gateFailures.length === 0) eligible.push(row);
    else rejected.push(row);
  }

  // Sort eligible: Composite desc, tie-break within 1.5 pts by higher Safety, then Dollar Vol
  eligible.sort((a, b) => {
    if (Math.abs(a.composite_score - b.composite_score) <= 1.5) {
      if (b.scores.safety !== a.scores.safety) return b.scores.safety - a.scores.safety;
      return b.avg_dollar_vol_20d - a.avg_dollar_vol_20d;
    }
    return b.composite_score - a.composite_score;
  });

  rejected.sort((a, b) => {
    if (a.hard_disqualified !== b.hard_disqualified) return a.hard_disqualified ? 1 : -1;
    return b.composite_score - a.composite_score;
  });

  // Select Top N (default 5) prioritizing sector diversity first, then filling remaining
  // slots from other strictly eligible safe stocks without ever lowering safety gates!
  const topPicks = [];
  const overflowEligible = [];
  const sectorCounts = {};

  for (const item of eligible) {
    const secCount = sectorCounts[item.sector] || 0;
    if (topPicks.length < topN && secCount < maxSameSector) {
      topPicks.push({ rank: topPicks.length + 1, ...item });
      sectorCounts[item.sector] = secCount + 1;
    } else {
      overflowEligible.push(item);
    }
  }
  // Pass 2: if still fewer than topN and additional safe stocks exist, fill up to topN
  const runnerUps = [];
  for (const item of overflowEligible) {
    if (topPicks.length < topN) {
      topPicks.push({ rank: topPicks.length + 1, ...item });
    } else {
      runnerUps.push(item);
    }
  }

  const hardDisq = rejected.filter((r) => r.hard_disqualified);
  const softRejected = rejected.filter((r) => !r.hard_disqualified);

  const note = topPicks.length >= topN
    ? `${universe.passed_count} liquid $1-$10 stocks scanned • ${eligible.length} passed all safety & pattern gates • Top ${topN} selected • ${hardDisq.length} traps blocked.`
    : `Only ${topPicks.length} of ${universe.passed_count} scanned stocks met all strict safety & pattern gates today — cash is a position.`;

  return {
    as_of: universe.as_of || new Date().toISOString(),
    top_n: topN,
    market_regime_note: note,
    weights_used: {
      safety: wSafety, pattern: wPattern, technical: wTech,
      news: wNews, fundamentals: wFund, smart_money: wFlow
    },
    counts: {
      total_scanned_exchange: universe.total_scanned,
      liquid_sub10: universe.passed_count,
      eligible_safe: eligible.length,
      top_n_target: topN,
      top3_selected: topPicks.length,
      soft_filtered: softRejected.length,
      hard_disqualified_traps: hardDisq.length
    },
    top3: topPicks,
    runner_ups: [...runnerUps, ...softRejected],
    disqualified: hardDisq
  };
}

export function runTop3Ranker(inputs = {}) {
  const universe = inputs.universe || readJson(path.join(DATA_DIR, 'universe.json'), { candidates: [] });
  const technicals = inputs.technicals || readJson(path.join(DATA_DIR, 'technicals.json'), { tickers: {} });
  const patterns = inputs.patterns || readJson(path.join(DATA_DIR, 'patterns.json'), { tickers: {} });
  const news = inputs.news || readJson(path.join(DATA_DIR, 'news.json'), { tickers: {} });
  const fundamentals = inputs.fundamentals || readJson(path.join(DATA_DIR, 'fundamentals.json'), { tickers: {} });
  const safety = inputs.safety || readJson(path.join(DATA_DIR, 'safety.json'), { tickers: {} });
  const smartMoney = inputs.smartMoney || readJson(path.join(DATA_DIR, 'smart_money.json'), { tickers: {} });

  const out = rankUniverse({ universe, technicals, patterns, news, fundamentals, safety, smartMoney });
  writeJsonAtomic(path.join(DATA_DIR, 'top3.json'), out);
  return out;
}
