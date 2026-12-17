// Master Pipeline Orchestrator (Skills 01 -> 10)
// Runs the full $1-$10 scan, technical indicators, all-pattern recognition,
// news/8-K catalyst analysis, SEC XBRL fundamentals, dilution safety audit,
// smart-money flow, Top-3 composite ranker, risk sizer, and NYSE alerts.

import { fileURLToPath } from 'node:url';
import { runUniverseScanner } from './modules/s01_universe.mjs';
import { runIndicators } from './modules/s02_indicators.mjs';
import { runPatternEngine } from './modules/s03_patterns.mjs';
import { runNewsCatalyst } from './modules/s04_news.mjs';
import { runFundamentals } from './modules/s05_fundamentals.mjs';
import { runDilutionSafety } from './modules/s06_safety.mjs';
import { runSmartMoney } from './modules/s07_smart_money.mjs';
import { runTop3Ranker } from './modules/s08_ranker.mjs';
import { runRiskSizer } from './modules/s09_risk.mjs';
import { runAlertsScheduler } from './modules/s10_alerts.mjs';
import { runDayTradeScanner } from './modules/s11_daytrade.mjs';

export async function runFullPipeline({ mode = 'demo', customWatchlist = null, maxCandidates = null, includeDayTrade = true, onStage = null } = {}) {
  const totalSteps = includeDayTrade ? 11 : 10;
  const emit = (step, label) => { if (onStage) onStage({ step, total: totalSteps, label }); };
  const started = Date.now();

  emit(1, 'Scanning $1-$10 US equity universe & liquidity filters...');
  const universe = await runUniverseScanner({
    mode,
    customWatchlist,
    maxCandidates,
    onProgress: (msg) => emit(1, msg)
  });

  emit(2, 'Computing OHLCV technical indicators (EMA, VWAP, RSI, MACD, ATR, BB, ADX, OBV)...');
  const technicals = runIndicators(universe);

  emit(3, 'Running all chart & candlestick pattern detectors...');
  const patterns = runPatternEngine(universe);

  emit(4, 'Analyzing Yahoo RSS headlines & SEC EDGAR 8-K catalysts...');
  const news = await runNewsCatalyst({ mode, universe });

  emit(5, 'Evaluating SEC XBRL fundamentals & cash runway...');
  const fundamentals = await runFundamentals({ mode, universe });

  emit(6, 'Auditing dilution, 424B5 offerings, delisting & pump traps...');
  const safety = await runDilutionSafety({ mode, universe, technicals, news, fundamentals });

  emit(7, 'Checking SEC Form 4 insider buys, 13F & Congressional PTR flow...');
  const smartMoney = await runSmartMoney({ mode, universe });

  emit(8, 'Enforcing hard safety gates & ranking Top 3 $1-$10 setups...');
  const top3 = runTop3Ranker({ universe, technicals, patterns, news, fundamentals, safety, smartMoney });

  emit(9, 'Sizing positions with ATR stops & pre-trade PASS/BLOCK risk gate...');
  const tradePlan = runRiskSizer(top3, technicals);

  emit(10, 'Updating NYSE clock & breakout/8-K alerts...');
  const alerts = runAlertsScheduler(top3, news);

  let daytrade = null;
  let daytradePlan = null;
  if (includeDayTrade) {
    emit(11, 'Scanning 5m intraday candles for optional Day-Trade setups (ORB, VWAP, 5m Flag)...');
    const dt = await runDayTradeScanner({
      mode,
      universe,
      safety,
      news,
      onProgress: (msg) => emit(11, msg)
    });
    daytrade = dt.daytrade;
    daytradePlan = dt.tradePlan;
  }

  return {
    mode,
    duration_ms: Date.now() - started,
    universe,
    technicals,
    patterns,
    news,
    fundamentals,
    safety,
    smartMoney,
    top3,
    tradePlan,
    alerts,
    daytrade,
    daytradePlan
  };
}

// CLI execution: `node backend/pipeline.mjs --mode demo|live`
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const modeIdx = process.argv.indexOf('--mode');
  const mode = modeIdx >= 0 && process.argv[modeIdx + 1] ? process.argv[modeIdx + 1] : 'demo';
  console.log(`\nRunning 11-Skill $1-$10 Trader Pipeline [mode=${mode}]...\n`);
  runFullPipeline({
    mode,
    onStage: ({ step, total, label }) => console.log(`  [${step}/${total}] ${label}`)
  }).then((res) => {
    console.log(`\nDone in ${res.duration_ms}ms.`);
    console.log(res.top3.market_regime_note);
    console.log('\nTOP 5 SAFE $1-$10 SWING SETUPS (1-6 WEEKS):');
    for (const p of res.top3.top3) {
      console.log(`  #${p.rank} ${p.ticker} ($${p.price.toFixed(2)}) | Score ${p.composite_score}/100 | Safety ${p.scores.safety} | Pattern: ${p.primary_pattern} | ${p.est_horizon} | R:R ${p.setup_levels?.risk_reward}x`);
    }
    if (res.daytrade) {
      console.log('\nOPTIONAL TOP 5 DAY-TRADE SETUPS (5m INTRADAY • SAME DAY):');
      for (const p of res.daytrade.top3) {
        console.log(`  #${p.rank} ${p.ticker} ($${p.price.toFixed(2)}) | Score ${p.composite_score}/100 | Safety ${p.scores.safety} | Pattern: ${p.primary_pattern} | R:R ${p.setup_levels?.risk_reward}x`);
      }
    }
    console.log(`\nBLOCKED TRAPS (${res.top3.disqualified.length}): ${res.top3.disqualified.map((d) => d.ticker).join(', ')}\n`);
  }).catch((err) => {
    console.error('Pipeline failed:', err);
    process.exit(1);
  });
}
