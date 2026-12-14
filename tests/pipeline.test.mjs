// Comprehensive unit tests for all 10 analytical trader skills + orchestrator
import test from 'node:test';
import assert from 'node:assert/strict';

import { runFullPipeline } from '../backend/pipeline.mjs';
import { calcIndicatorsForBars } from '../backend/modules/s02_indicators.mjs';
import { analyzePatternsForBars } from '../backend/modules/s03_patterns.mjs';
import { evaluateSafetyForTicker } from '../backend/modules/s06_safety.mjs';
import { rankUniverse } from '../backend/modules/s08_ranker.mjs';
import { calculateTradePlan } from '../backend/modules/s09_risk.mjs';
import { getNyseClock, evaluateAlerts } from '../backend/modules/s10_alerts.mjs';

test('Full Demo Pipeline runs end-to-end and selects strictly $1-$10 SAFE Top 3', async () => {
  const res = await runFullPipeline({ mode: 'demo' });

  assert.ok(res.universe.candidates.length >= 10, 'Should scan at least 10 liquid sub-$10 stocks');
  for (const c of res.universe.candidates) {
    assert.ok(c.price >= 1.0 && c.price <= 10.0, `${c.ticker} price $${c.price} must be in [$1, $10]`);
    assert.ok(c.avg_dollar_vol_20d >= 2_000_000, `${c.ticker} must meet $2M dollar volume floor`);
  }

  assert.equal(res.top3.top3.length, 3, 'Should pick exactly 3 safe setups in demo dataset');
  for (const pick of res.top3.top3) {
    assert.equal(pick.safety_badge, 'SAFE_CANDIDATE');
    assert.equal(pick.hard_disqualified, false);
    assert.ok(pick.scores.safety >= 70);
    assert.ok(pick.setup_levels.invalidation_stop < pick.setup_levels.entry_trigger);
    assert.ok(pick.setup_levels.risk_reward >= 1.8);
  }

  // All 4 real-world traps (PLUG 424B5, CHPT 8-K 3.01, BBAI +96% pump, LCID reverse split) MUST be disqualified
  const disqTickers = new Set(res.top3.disqualified.map((d) => d.ticker));
  for (const trap of ['PLUG', 'CHPT', 'BBAI', 'LCID']) {
    assert.ok(disqTickers.has(trap), `Trap ticker ${trap} MUST be hard-disqualified`);
  }

  // SNAP (Bull Trap) must never enter Top 3
  assert.ok(!res.top3.top3.some((p) => p.ticker === 'SNAP'), 'SNAP bull trap must not enter Top 3');
});

test('Skill 06 Dilution Safety hard-disqualifies 424B5, 8-K 3.01, <6m cash cliff, and parabolic spike', () => {
  const base = {
    candidate: { ticker: 'TEST', price: 4.2, liquidity_tier: 'HIGH' },
    technical: { atr_pct: 5.0, return_5d_pct: 8.0, trend_regime: 'STRONG_UPTREND' },
    news: { items: [] },
    fundamental: { cash_runway_months: 'SELF_FUNDING', share_dilution_yoy_pct: 2.0 },
    asOf: '2026-12-11T14:30:00Z'
  };

  // 1. Fresh 424B5 ATM offering 10 days ago
  const r1 = evaluateSafetyForTicker({
    ...base,
    recentFilings: [{ form: '424B5', date: '2026-12-01', items: [], title: 'ATM Offering' }]
  });
  assert.equal(r1.hard_disqualified, true);
  assert.equal(r1.verdict, 'DISQUALIFIED');

  // 2. SEC 8-K Item 3.01 Delisting notice
  const r2 = evaluateSafetyForTicker({
    ...base,
    recentFilings: [{ form: '8-K', date: '2026-11-20', items: ['3.01'], title: 'Delisting notice' }]
  });
  assert.equal(r2.hard_disqualified, true);
  assert.ok(r2.hard_flags.some((f) => f.code === 'DELISTING_NOTICE'));

  // 3. Imminent cash cliff (< 6 months runway)
  const r3 = evaluateSafetyForTicker({
    ...base,
    fundamental: { cash_runway_months: 4.2, share_dilution_yoy_pct: 10.0 }
  });
  assert.equal(r3.hard_disqualified, true);
  assert.ok(r3.hard_flags.some((f) => f.code === 'IMMINENT_CASH_CLIFF'));

  // 4. Parabolic pump spike > 80% in 5 days without Tier-1 SEC catalyst
  const r4 = evaluateSafetyForTicker({
    ...base,
    technical: { atr_pct: 19.0, return_5d_pct: 94.5, trend_regime: 'STRONG_UPTREND' }
  });
  assert.equal(r4.hard_disqualified, true);
  assert.ok(r4.hard_flags.some((f) => f.code === 'PARABOLIC_PUMP_SPIKE'));
});

test('Skill 08 Top-3 Ranker never lowers gates when fewer than 3 stocks qualify', () => {
  const mini = rankUniverse({
    universe: {
      as_of: '2026-12-11T14:30:00Z', total_scanned: 2, passed_count: 2,
      candidates: [
        { ticker: 'GOOD', company_name: 'Good Co', exchange: 'NASDAQ', sector: 'Tech', price: 5.5, change_pct: 3, rvol: 1.8, avg_dollar_vol_20d: 10_000_000, liquidity_tier: 'MEDIUM' },
        { ticker: 'TRAP', company_name: 'Trap Co', exchange: 'NASDAQ', sector: 'Tech', price: 4.5, change_pct: 12, rvol: 3.1, avg_dollar_vol_20d: 12_000_000, liquidity_tier: 'MEDIUM' }
      ]
    },
    technicals: { tickers: { GOOD: { technical_score: 85, trend_regime: 'STRONG_UPTREND', atr_pct: 4.1 }, TRAP: { technical_score: 95, trend_regime: 'STRONG_UPTREND', atr_pct: 12 } } },
    patterns: {
      tickers: {
        GOOD: { pattern_score: 88, bearish_warning: false, primary_setup: 'Bull Flag', candlestick_signal: 'Hammer', primary_pattern_obj: { name: 'Bull Flag', bias: 'BULLISH', status: 'BREAKOUT_TRIGGERED', entry_trigger: 5.5, invalidation_stop: 5.0, measured_target: 6.7, risk_reward: 2.4, volume_confirmed: true } },
        TRAP: { pattern_score: 98, bearish_warning: false, primary_setup: 'Bull Flag', candlestick_signal: 'Hammer', primary_pattern_obj: { name: 'Bull Flag', bias: 'BULLISH', status: 'BREAKOUT_TRIGGERED', entry_trigger: 4.5, invalidation_stop: 4.1, measured_target: 5.6, risk_reward: 2.75, volume_confirmed: true } }
      }
    },
    news: { tickers: { GOOD: { news_score: 75, sentiment_label: 'BULLISH', news_red_flag: false }, TRAP: { news_score: 95, sentiment_label: 'BULLISH', news_red_flag: false } } },
    fundamentals: { tickers: { GOOD: { fundamental_score: 80 }, TRAP: { fundamental_score: 70 } } },
    safety: {
      tickers: {
        GOOD: { safety_score: 90, verdict: 'SAFE_CANDIDATE', hard_disqualified: false, hard_flags: [], caution_flags: [] },
        TRAP: { safety_score: 25, verdict: 'DISQUALIFIED', hard_disqualified: true, hard_flags: [{ code: 'FRESH_OFFERING_424B5', detail: '424B5 filed yesterday' }], caution_flags: [] }
      }
    },
    smartMoney: { tickers: { GOOD: { smart_money_score: 65 }, TRAP: { smart_money_score: 60 } } }
  });

  assert.equal(mini.top3.length, 1, 'Must return only 1 pick rather than backfilling an unsafe stock');
  assert.equal(mini.top3[0].ticker, 'GOOD');
  assert.match(mini.market_regime_note, /cash is a position/i);
});

test('Skill 09 Risk Sizer enforces max risk per trade and sequential cash buffer gate', () => {
  const fakeTop3 = {
    as_of: '2026-12-11T14:30:00Z',
    top3: [
      { rank: 1, ticker: 'AAA', price: 5.0, safety_badge: 'SAFE_CANDIDATE', setup_levels: { entry_trigger: 5.0, invalidation_stop: 4.75, measured_target: 5.8 } },
      { rank: 2, ticker: 'BBB', price: 6.0, safety_badge: 'SAFE_CANDIDATE', setup_levels: { entry_trigger: 6.0, invalidation_stop: 5.7, measured_target: 6.9 } },
      { rank: 3, ticker: 'CCC', price: 8.0, safety_badge: 'SAFE_CANDIDATE', setup_levels: { entry_trigger: 8.0, invalidation_stop: 7.6, measured_target: 9.2 } }
    ]
  };
  const fakeTech = { tickers: { AAA: { atr_14: 0.2 }, BBB: { atr_14: 0.25 }, CCC: { atr_14: 0.3 } } };

  // With 65% cash buffer on $5,000 ($3,250 must stay in cash -> max $1,750 spendable),
  // 2 orders of ~$1,000 each would breach the buffer on order #2!
  const plan = calculateTradePlan(fakeTop3, fakeTech, {
    account_budget_usd: 5000,
    cash_buffer_pct: 65,
    max_risk_per_trade_pct: 2.0,
    max_position_pct: 25,
    max_order_usd: 1500
  });

  assert.equal(plan.plans[0].verdict, 'PASS');
  assert.ok(plan.plans[0].max_loss_usd <= 100.01, 'Max loss must stay within 2% of $5,000');
  assert.equal(plan.plans[1].verdict, 'BLOCK', 'Second order must be BLOCKED by cumulative cash buffer');
  assert.ok(plan.cash_remaining_usd >= 3250, 'Remaining cash must never dip below cash buffer');
});

test('Skill 10 NYSE Clock detects 2026 Good Friday holiday and Christmas Eve early close', () => {
  const goodFriday = getNyseClock(new Date('2026-04-03T15:00:00Z')); // 11:00 AM EDT
  assert.equal(goodFriday.market_state, 'CLOSED_HOLIDAY');
  assert.equal(goodFriday.holiday_name, 'Good Friday');

  const xmasEveOpen = getNyseClock(new Date('2026-12-24T17:00:00Z')); // 12:00 PM EST
  assert.equal(xmasEveOpen.market_state, 'OPEN');
  assert.equal(xmasEveOpen.is_early_close, true);

  const xmasEveAfterEarlyClose = getNyseClock(new Date('2026-12-24T18:30:00Z')); // 1:30 PM EST
  assert.equal(xmasEveAfterEarlyClose.market_state, 'AFTER_HOURS');
});

test('Optional Day Trade (5m Intraday) produces VWAP-gated setups, Est. Horizon, and still blocks traps', async () => {
  const res = await runFullPipeline({ mode: 'demo', includeDayTrade: true });

  // Swing picks keep their Est. Horizon (weeks/months)
  assert.equal(res.top3.top3.length, 3);
  for (const sw of res.top3.top3) {
    assert.ok(sw.est_horizon && /week|month/i.test(sw.est_horizon), `Swing pick ${sw.ticker} must include Est. Horizon`);
  }

  // Day Trade picks exist alongside Swing, have Same Day horizon, and still block all 4 traps!
  assert.ok(res.daytrade, 'Day Trade payload should be generated');
  assert.ok(res.daytrade.top3.length >= 1, 'Demo Day Trade mode should find intraday setups');
  const dtDisq = new Set(res.daytrade.disqualified.map((d) => d.ticker));
  for (const trap of ['PLUG', 'CHPT', 'BBAI', 'LCID']) {
    assert.ok(dtDisq.has(trap), `Day Trade mode must STILL disqualify trap ${trap}`);
  }
  for (const dtPick of res.daytrade.top3) {
    assert.equal(dtPick.safety_badge, 'SAFE_CANDIDATE');
    assert.match(dtPick.est_horizon, /Same Day/i);
    assert.ok(dtPick.setup_levels.risk_reward >= 1.6);
  }
});
