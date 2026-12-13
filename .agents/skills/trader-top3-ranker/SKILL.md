---
name: trader-top3-ranker
description: >-
  Combines outputs from the $1-$10 universe scanner, technical indicators,
  chart/candlestick pattern engine, news/8-K catalyst analyzer, SEC XBRL
  fundamentals, dilution safety guard, and smart-money flow to enforce hard
  safety gates and rank the exact Top 3 highest-conviction, lowest-trap-risk
  stocks between $1 and $10. Outputs transparent score breakdowns, entry/stop/
  target levels, and invalidation risks. Use when building the composite
  scoring engine or Top-3 selector API for the dashboard.
---

# trader-top3-ranker

Upgrades the repo's `trader-screener` into the **master multi-factor scoring and Top-3 selection engine**. It ingests every upstream JSON file, rejects unsafe/broken setups via hard gates, and produces the **Top 3 `$1–$10` candidates** with complete scorecards and plain-English trade theses.

## Pipeline Position

- **Reads**:
  - `data/universe.json`
  - `data/technicals.json`
  - `data/patterns.json`
  - `data/news.json`
  - `data/fundamentals.json`
  - `data/safety.json`
  - `data/smart_money.json`
  - `config/ranker_weights.json` (optional user weight customization)
- **Writes**: `data/top3.json` (Top 3 picks + full ranked leaderboard + disqualified audit log)
- **Feeds into**: `trader-risk-sizer`, `trader-alerts-scheduler`, `trader-dashboard-builder`.

## Stage 1: Mandatory Eligibility Gates (Must Pass ALL to Enter Top 3)

A stock **cannot** be placed in the Top 3 unless every gate passes:

1. **Price gate**: `$1.00 <= price <= $10.00`.
2. **Safety gate**: `safety.hard_disqualified == false` AND `safety.safety_score >= 70` (strictly `SAFE_CANDIDATE`).
3. **Trend & Pattern gate**: `technicals.trend_regime != "DOWNTREND"` AND `patterns.bearish_warning == false` AND at least one active `BULLISH` chart or confirmed breakout pattern with `risk_reward >= 1.8`.
4. **News gate**: `news.news_red_flag == false` AND `news.news_score >= 45` (no unresolved negative 8-K shock).
5. **Liquidity gate**: `universe.avg_dollar_vol_20d >= $2,000,000`.

*Edge case — fewer than 3 stocks pass*: **Never lower standards just to fill 3 slots.** If only 1 or 2 stocks pass all safety gates (e.g., during a broad market selloff), return only those passing stocks and explicitly state `"Only N of M scanned stocks met all safety & pattern criteria today — cash is a position."`

## Stage 2: Composite Score Formula (`0–100`)

Default safety-first weights (customizable via dashboard slider while enforcing `safety_weight >= 0.25`):

$$\text{CompositeScore} = 0.30 \cdot S_{\text{safety}} + 0.25 \cdot S_{\text{pattern}} + 0.15 \cdot S_{\text{tech}} + 0.15 \cdot S_{\text{news}} + 0.10 \cdot S_{\text{fund}} + 0.05 \cdot S_{\text{flow}}$$

- **Safety Score (`30%`)**: From `data/safety.json` (dilution, delisting, runway, volatility protection).
- **Pattern Score (`25%`)**: From `data/patterns.json` (chart + candlestick confluence & volume confirmation).
- **Technical Health (`15%`)**: From `data/technicals.json` (trend alignment, RSI sweet spot, OBV).
- **News & 8-K Catalyst (`15%`)**: From `data/news.json` (recency-weighted verified catalysts).
- **SEC Fundamentals (`10%`)**: From `data/fundamentals.json` (cash runway, revenue growth, margins).
- **Smart-Money Flow (`5%`)**: From `data/smart_money.json` (Form 4 insider buys, 13F/PTR).

### Tie-Breaking & Diversification Rule
- If two candidates are within `1.5` points, prefer the one with **higher `safety_score`**, then **higher `avg_dollar_vol_20d`**.
- **Sector diversification (optional default ON)**: Limit Top 3 to at most `2` tickers from the same sector so all 3 picks aren't correlated to one sector headline.

## Output Schema (`data/top3.json`)

```json
{
  "as_of": "2026-12-11T14:33:00Z",
  "market_regime_note": "48 tickers scanned in $1-$10 range; 11 passed all safety & pattern gates.",
  "top3": [
    {
      "rank": 1,
      "ticker": "SOFI",
      "company_name": "SoFi Technologies, Inc.",
      "exchange": "NASDAQ",
      "sector": "Financial Services",
      "price": 7.84,
      "composite_score": 85.8,
      "safety_badge": "SAFE_CANDIDATE",
      "scores": {
        "safety": 90,
        "pattern": 88,
        "technical": 84,
        "news": 82,
        "fundamentals": 88,
        "smart_money": 78
      },
      "primary_pattern": "Ascending Triangle (Breakout Triggered)",
      "candlestick_signal": "Bullish Engulfing (Vol Confirmed)",
      "setup_levels": {
        "entry_trigger": 7.80,
        "invalidation_stop": 7.32,
        "measured_target": 8.85,
        "risk_pct": 6.15,
        "reward_pct": 13.46,
        "risk_reward": 2.19
      },
      "why_selected": [
        "Safety 90/100: Self-funding cash flow, zero recent offering/delisting filings, $189M daily dollar volume.",
        "Pattern 88/100: Volume-confirmed Ascending Triangle breakout (RVOL 1.59x) with Bullish Engulfing candle.",
        "Catalyst 82/100: SEC 8-K Item 1.01 partnership + analyst upgrade within 48 hours."
      ],
      "invalidation_risks": [
        "Close below $7.32 invalidates the ascending triangle higher-low structure.",
        "Upcoming quarterly filing window could introduce earnings gap volatility."
      ],
      "data_timestamps": {
        "quote_as_of": "2026-12-11T14:30:00Z",
        "sec_period_end": "2026-09-30"
      }
    }
  ],
  "runner_ups": [],
  "disqualified": []
}
```

## Verification Checklist

- Unit test the hard-gate logic: verify a stock with `pattern=98` and `news=95` but `hard_disqualified=true` (e.g., recent 424B5 offering) is **never** included in `top3`.
- Unit test the `<3 passing` edge case: verify `top3` returns length `0`, `1`, or `2` cleanly without crashing or backfilling unsafe stocks.
- Verify `composite_score` matches exact weighted sum within `±0.1`.

## Guardrails

- Always frame Top 3 results as **"Top 3 Risk-Filtered Technical + Catalyst Setups"** — never guaranteed winners or personalized financial advice.
- Never hide `invalidation_risks`; every Top-3 card in the dashboard must display both the bull case and what breaks the thesis.
