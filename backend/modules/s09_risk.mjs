// Skill 09: trader-risk-sizer
// ATR & stop-loss position sizing + sequential PASS/BLOCK risk gatekeeper
// with SHA-256 order fingerprinting and paper-mode defaults.

import crypto from 'node:crypto';
import path from 'node:path';
import { DATA_DIR, loadConfig, readJson, writeJsonAtomic } from '../lib/io.mjs';

export function calculateTradePlan(top3Data, technicalsData, overrides = null) {
  const baseCfg = loadConfig('risk_config.json');
  const cfg = { ...baseCfg, ...(overrides || {}) };

  const budget = Number(cfg.account_budget_usd ?? 5000);
  const cashBufPct = Number(cfg.cash_buffer_pct ?? 20);
  const maxRiskPct = Number(cfg.max_risk_per_trade_pct ?? 1.5);
  const maxPosPct = Number(cfg.max_position_pct ?? 20);
  const minOrderUsd = Number(cfg.min_order_usd ?? 50);
  const maxOrderUsd = Number(cfg.max_order_usd ?? 1500);
  const maxOrdersDay = Number(cfg.max_orders_per_day ?? 5);
  const minRR = Number(cfg.min_risk_reward ?? 1.8);
  const blocked = new Set((cfg.blocked_tickers || []).map((t) => String(t).toUpperCase()));

  const cashBufferUsd = Number(((budget * cashBufPct) / 100).toFixed(2));
  const maxDollarRisk = (budget * maxRiskPct) / 100;
  const maxPositionUsd = Math.min(maxOrderUsd, (budget * maxPosPct) / 100);

  let remainingCash = budget;
  let passedCount = 0;
  const seenSymbols = new Set();
  const plans = [];

  for (const pick of top3Data.top3 || []) {
    const sym = pick.ticker;
    const tech = technicalsData?.tickers?.[sym];
    const atr = tech?.atr_14 ?? pick.price * 0.04;
    const entry = pick.setup_levels?.entry_trigger ?? pick.price;
    const rawStop = pick.setup_levels?.invalidation_stop ?? Number((entry - 1.5 * atr).toFixed(2));
    const target = pick.setup_levels?.measured_target ?? Number((entry + 3.0 * atr).toFixed(2));

    // Guard against noise shakeout (< 0.75 ATR) while respecting pattern invalidation
    const minStopDist = atr * 0.75;
    const stop = entry - rawStop < minStopDist ? Number((entry - minStopDist).toFixed(2)) : rawStop;
    const riskPerShare = Number((entry - stop).toFixed(4));
    const rewardPerShare = Number((target - entry).toFixed(4));
    const rr = riskPerShare > 0 ? Number((rewardPerShare / riskPerShare).toFixed(2)) : 0;

    const sharesByRisk = riskPerShare > 0 ? Math.floor(maxDollarRisk / riskPerShare) : 0;
    const sharesByCap = entry > 0 ? Math.floor(maxPositionUsd / entry) : 0;
    const shares = Math.max(0, Math.min(sharesByRisk, sharesByCap));
    const positionUsd = Number((shares * entry).toFixed(2));
    const positionPct = budget > 0 ? Number(((positionUsd / budget) * 100).toFixed(2)) : 0;
    const maxLossUsd = Number((shares * riskPerShare).toFixed(2));
    const maxLossPct = budget > 0 ? Number(((maxLossUsd / budget) * 100).toFixed(2)) : 0;
    const potentialGainUsd = Number((shares * rewardPerShare).toFixed(2));

    const blockReasons = [];
    if (entry < 1.0 || entry > 10.0) blockReasons.push(`Entry $${entry} outside $1-$10 price band`);
    if (pick.safety_badge !== 'SAFE_CANDIDATE') blockReasons.push(`Safety verdict is ${pick.safety_badge} (must be SAFE_CANDIDATE)`);
    if (blocked.has(sym)) blockReasons.push(`${sym} is on blocked tickers list`);
    if (seenSymbols.has(sym)) blockReasons.push(`Duplicate symbol ${sym} in order batch`);
    if (riskPerShare <= 0) blockReasons.push('Invalid stop-loss (stop >= entry)');
    if (rr < minRR) blockReasons.push(`Risk/Reward ${rr} below ${minRR} minimum`);
    if (shares <= 0 || positionUsd < minOrderUsd) blockReasons.push(`Sized position $${positionUsd} under minimum $${minOrderUsd}`);
    if (positionUsd > maxOrderUsd) blockReasons.push(`Order $${positionUsd} exceeds max order $${maxOrderUsd}`);
    if (positionPct > maxPosPct + 0.05) blockReasons.push(`Position ${positionPct}% exceeds ${maxPosPct}% cap`);
    if (remainingCash - positionUsd < cashBufferUsd) {
      blockReasons.push(`Would breach ${cashBufPct}% cash buffer ($${cashBufferUsd} required, $${(remainingCash - positionUsd).toFixed(2)} left)`);
    }
    if (passedCount >= maxOrdersDay) blockReasons.push(`Exceeds daily order cap (${maxOrdersDay})`);

    const verdict = blockReasons.length === 0 ? 'PASS' : 'BLOCK';
    if (verdict === 'PASS') {
      remainingCash = Number((remainingCash - positionUsd).toFixed(2));
      passedCount++;
      seenSymbols.add(sym);
    }

    const ticketPayload = {
      symbol: sym, side: 'buy', qty: String(shares),
      limit_price: String(entry), stop_loss: String(stop), take_profit: String(target),
      paper: Boolean(cfg.paper_mode ?? true)
    };
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(ticketPayload)).digest('hex').slice(0, 16);

    plans.push({
      rank: pick.rank,
      ticker: sym,
      verdict,
      block_reasons: blockReasons,
      est_horizon: pick.est_horizon || '2–4 weeks',
      entry_type: 'LIMIT_OR_BREAKOUT',
      entry_price: Number(entry.toFixed(2)),
      stop_loss: Number(stop.toFixed(2)),
      take_profit: Number(target.toFixed(2)),
      shares,
      position_usd: positionUsd,
      position_pct: positionPct,
      max_loss_usd: maxLossUsd,
      max_loss_pct: maxLossPct,
      potential_gain_usd: potentialGainUsd,
      risk_reward: rr,
      order_fingerprint: fingerprint
    });
  }

  return {
    as_of: top3Data.as_of || new Date().toISOString(),
    paper_mode: Boolean(cfg.paper_mode ?? true),
    account_budget_usd: budget,
    cash_buffer_pct: cashBufPct,
    cash_buffer_usd: cashBufferUsd,
    max_risk_per_trade_pct: maxRiskPct,
    max_position_pct: maxPosPct,
    plans,
    total_allocated_usd: Number((budget - remainingCash).toFixed(2)),
    cash_remaining_usd: remainingCash
  };
}

export function runRiskSizer(top3 = null, technicals = null, overrides = null) {
  const t3 = top3 || readJson(path.join(DATA_DIR, 'top3.json'), { top3: [] });
  const tech = technicals || readJson(path.join(DATA_DIR, 'technicals.json'), { tickers: {} });
  const out = calculateTradePlan(t3, tech, overrides);
  writeJsonAtomic(path.join(DATA_DIR, 'trade_plan.json'), out);
  return out;
}
