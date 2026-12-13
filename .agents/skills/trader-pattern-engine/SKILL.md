---
name: trader-pattern-engine
description: >-
  Runs systematic chart pattern and candlestick pattern detection across all
  $1-$10 candidates using OHLCV series and swing pivots. Detects Bull Flags,
  Cup & Handle, Ascending Triangles, Double Bottoms, VCP/Volatility Squeezes,
  Breakout-Retests, Golden Crosses, and major bullish/bearish candlestick
  signals with exact trigger, invalidation, measured target, and confidence
  scores. Use when building the pattern scanner engine or rendering pattern
  overlays on dashboard charts.
---

# trader-pattern-engine

Runs **all major technical chart patterns and candlestick patterns** deterministically on every candidate in `data/universe.json` and outputs structured setups with exact price geometry so the dashboard can draw overlays and rank the cleanest setups.

## Pipeline Position

- **Reads**: `data/ohlcv/<TICKER>.json`, `data/technicals.json`
- **Writes**: `data/patterns.json`
- **Feeds into**: `trader-top3-ranker`, `trader-risk-sizer`, `trader-dashboard-builder`.

## Architecture (`backend/patterns/`)

Split into three clean modules:
1. `pivots.py` — ZigZag / fractal swing-high & swing-low detector (configurable lookback `k=3` and `k=5`, plus ATR-normalized noise filter).
2. `chart_patterns.py` — Multi-bar structural chart pattern detectors.
3. `candlesticks.py` — 1-bar, 2-bar, and 3-bar Japanese candlestick detectors + volume confirmation.

## Chart Patterns to Detect (All 9 Core Structures)

Each detector must output: `pattern_name`, `category` (`CHART`), `bias` (`BULLISH` | `BEARISH`), `status` (`FORMING` | `BREAKOUT_TRIGGERED` | `RETESTING`), `confidence` (`0–100`), `entry_trigger`, `invalidation_stop`, `measured_target`, `risk_reward`, `volume_confirmed` (`bool`), and `overlay_points` (`[{time, price, label}]` for plotting on the chart).

1. **Bull Flag / Pennant** (`BULLISH`):
   - Flagpole gain `>= 15%` within `5–15` bars on above-average volume (`RVOL >= 1.5`).
   - Tight pullback channel of `4–15` bars retracing `<= 38.2%` (max `50%`) of flagpole with contracting volume (`avg_flag_vol < 0.75 * flagpole_vol`).
   - Trigger: Close above upper flag trendline. Stop: Low of flag.
2. **Cup & Handle** (`BULLISH`):
   - U-shaped base spanning `25–120` bars with cup depth `12%–38%` (not V-shaped; bottom duration >= 25% of cup length).
   - Handle pullback `<= 12%` in upper half of cup on declining volume.
   - Trigger: Right rim breakout. Stop: Handle low.
3. **Ascending Triangle** (`BULLISH`):
   - Horizontal resistance touched `>= 2` times within `±1.5%` tolerance.
   - Rising support trendline with `>= 2` higher swing lows.
   - Trigger: Break above horizontal resistance on `RVOL >= 1.3`. Stop: Most recent higher low.
4. **Double Bottom (W-Pattern)** (`BULLISH`):
   - Two swing lows within `±3%` separated by `10–60` bars, with intermediate peak (neckline) `>= 8%` above lows.
   - Bonus confidence if RSI shows bullish divergence (higher RSI on second low).
   - Trigger: Break above neckline. Stop: Below second bottom (`-0.5 * ATR`).
5. **Volatility Contraction Pattern (VCP / Minervini Base)** (`BULLISH`):
   - 2 to 4 successive price contractions where each pullback depth is tighter than the last (e.g., `-20% -> -10% -> -4%`) and volume dries up on the tightest contraction (`< 60%` of 20d avg).
   - Trigger: Breakout above tight pivot. Stop: Low of final contraction.
6. **Bollinger Squeeze Breakout** (`BULLISH` / `NEUTRAL`):
   - `BB_width` at 60-day low (or Bollinger inside Keltner Channel), followed by close outside upper band with `RVOL >= 1.4` and `MACD_hist > 0`.
7. **Resistance Breakout + Retest** (`BULLISH`):
   - Prior 60-day resistance broken cleanly on `RVOL >= 1.5`, followed within `2–10` bars by a low-volume pullback holding within `±1.5%` of former resistance (now support).
8. **Golden Cross / EMA Ribbon Expansion** (`BULLISH`):
   - `SMA_50` crossing above `SMA_200` within last 10 bars, OR `EMA_9 > EMA_20 > EMA_50` fan-out from compressed state.
9. **Bearish Warning Structures** (`BEARISH` — used to **penalize/veto** unsafe bets):
   - **Head & Shoulders Top**, **Double Top (M-Pattern)**, **Descending Triangle Breakdown**, **Death Cross (`SMA_50 < SMA_200`)**, **Failed Breakout / Bull Trap** (breakout closed back inside range within 2 bars on heavy volume).

## Candlestick Patterns to Detect (Last 5 Bars)

- **Bullish**: `Bullish Engulfing`, `Hammer` (at support), `Morning Star`, `Piercing Line`, `Three White Soldiers`, `Inside Bar Upward Break`, `Dragonfly Doji` (at support).
- **Bearish Warnings**: `Bearish Engulfing`, `Shooting Star` (at resistance), `Evening Star`, `Dark Cloud Cover`, `Gravestone Doji`.
- Every candlestick pattern requires context: bullish candles at support/breakout with `RVOL >= 1.2` get higher confidence (`+15`); isolated candles mid-range get lower weight.

## Pattern Confluence Score (`0–100`)

For each ticker, calculate `pattern_score`:
- Highest-confidence active `BULLISH` chart pattern contributes up to `60 pts`.
- Confluence bonus (`+15 pts` for second aligned chart pattern, `+15 pts` for aligned bullish candlestick on breakout/support, `+10 pts` for `volume_confirmed == true` and `risk_reward >= 2.0`).
- **Bearish penalty**: Active `BEARISH` chart pattern or `Bull Trap` subtracts `35–50 pts` and sets `bearish_warning: true`.

## Output Schema (`data/patterns.json`)

```json
{
  "as_of": "2026-12-11T14:32:10Z",
  "tickers": {
    "SOFI": {
      "pattern_score": 88,
      "bearish_warning": false,
      "primary_setup": "Ascending Triangle",
      "patterns": [
        {
          "name": "Ascending Triangle",
          "category": "CHART",
          "bias": "BULLISH",
          "status": "BREAKOUT_TRIGGERED",
          "confidence": 86,
          "entry_trigger": 7.80,
          "invalidation_stop": 7.32,
          "measured_target": 8.85,
          "risk_reward": 2.19,
          "volume_confirmed": true,
          "detected_on": "2026-12-11",
          "overlay_points": [
            {"time": "2026-10-18", "price": 7.78, "label": "R1"},
            {"time": "2026-11-12", "price": 7.80, "label": "R2"},
            {"time": "2026-10-29", "price": 6.85, "label": "S1"},
            {"time": "2026-11-26", "price": 7.32, "label": "S2"}
          ]
        },
        {
          "name": "Bullish Engulfing",
          "category": "CANDLESTICK",
          "bias": "BULLISH",
          "status": "CONFIRMED",
          "confidence": 78,
          "volume_confirmed": true,
          "detected_on": "2026-12-11"
        }
      ]
    }
  }
}
```

## Verification Checklist

- Include synthetic OHLCV unit tests for every chart pattern (e.g., synthetic Bull Flag, Double Bottom, Ascending Triangle, Bearish Bull Trap) asserting exact detection and `risk_reward > 0`.
- Verify no pattern outputs `invalidation_stop >= entry_trigger` for a `BULLISH` setup.
- Verify `overlay_points` timestamps match actual bar dates in `data/ohlcv/<TICKER>.json`.

## Guardrails

- Patterns represent probabilistic price structures, never certainties. Always show `invalidation_stop` alongside `measured_target` in the UI.
- Never hide detected bearish patterns; always surface `bearish_warning` prominently.
