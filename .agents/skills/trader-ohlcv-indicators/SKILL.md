---
name: trader-ohlcv-indicators
description: >-
  Fetches historical daily and intraday OHLCV candlestick data for $1-$10
  scanner candidates and computes core technical indicators (EMA 9/20/50/200,
  SMA, VWAP, RSI 14, MACD, ATR 14, Bollinger Bands, ADX, OBV, Relative Volume,
  and support/resistance pivot levels). Use when implementing market data
  ingestion, technical indicator calculations, or chart series APIs for the
  trading dashboard.
---

# trader-ohlcv-indicators

Provides clean, validated OHLCV time series and standardized technical indicators for every ticker in `data/universe.json`. All downstream pattern detection and risk sizing rely on the exact fields defined here.

## Pipeline Position

- **Reads**: `data/universe.json`
- **Writes**: `data/ohlcv/<TICKER>.json` (cached candle history) and `data/technicals.json` (latest indicator snapshot per ticker)
- **Feeds into**: `trader-pattern-engine`, `trader-top3-ranker`, `trader-risk-sizer`, `trader-dashboard-builder`.

## Timeframes & Data Fetching

Implement in `backend/indicators/engine.py`:

1. **Primary timeframe (Daily)**: Minimum `220` trading days (`1y` range, `1d` interval) so `EMA_200` / `SMA_200` and multi-month chart patterns (Cup & Handle, Double Bottom) calculate accurately.
2. **Secondary timeframe (Intraday, optional/on-demand)**: `15m` or `1h` bars over last `5d` for VWAP and intraday breakout timing.
3. **Free data sources**:
   - Primary: Yahoo Finance chart JSON (`https://query1.finance.yahoo.com/v8/finance/chart/<TICKER>?range=1y&interval=1d`).
   - Optional broker upgrade: Alpaca Market Data Bars API when `ALPACA_API_KEY` is present.
4. **Data hygiene**:
   - Drop null/NaN OHLCV rows; sort ascending by timestamp.
   - Verify `high >= max(open, close)` and `low <= min(open, close)` and `volume >= 0`.
   - Use adjusted close for long-term MAs when splits occurred; flag any split in the last 90 days for `trader-dilution-safety`.

## Required Indicators & Formulas

Compute deterministically using Python (`numpy`/`pandas` or pure Python):

| Indicator | Parameters | Purpose in Dashboard |
| --- | --- | --- |
| **EMAs** | `EMA 9`, `EMA 20`, `EMA 50`, `EMA 200` | Trend alignment & dynamic support |
| **SMAs** | `SMA 20`, `SMA 50`, `SMA 200` | Institutional levels & Golden/Death Cross |
| **RSI** | Wilder `RSI(14)` | Momentum health (`45–68` sweet spot; `>78` overbought warning) |
| **MACD** | `(12, 26, 9)` line, signal, histogram | Momentum inflection & bullish crossover |
| **ATR** | Wilder `ATR(14)` and `ATR% = ATR / close * 100` | Volatility gauge & stop-loss distance (`trader-risk-sizer`) |
| **Bollinger Bands** | `SMA(20) ± 2*std(20)` + `BB_width` + `squeeze_flag` | Volatility contraction / breakout energy |
| **ADX** | `ADX(14)`, `+DI`, `-DI` | Trend strength (`ADX >= 20` with `+DI > -DI`) |
| **Volume / RVOL** | `vol / SMA(vol, 20)` + `OBV` + 20d OBV slope | Accumulation vs distribution confirmation |
| **VWAP** | Session VWAP (intraday) or 20-day Anchored VWAP | Institutional fair-value benchmark |
| **Key Levels** | 20d/52w High & Low, Pivot Support & Resistance (fractal swings) | Pattern neckline, breakout trigger, invalidation |

### Trend Regime Classification
- `STRONG_UPTREND`: `close > EMA_20 > EMA_50` and `EMA_50` rising over last 10 bars.
- `EARLY_RECOVERY`: `close > EMA_20` and `close > EMA_50`, still below `SMA_200` (common in $1–$10 turnarounds).
- `CONSOLIDATING`: `close` within `±4%` of `EMA_20` and `BB_width` in bottom 25th percentile of past 120 days.
- `DOWNTREND`: `close < EMA_20 < EMA_50` (penalized heavily in Top-3 ranking).

### Technical Health Sub-Score (`0–100`)
- Trend structure (above EMA20/50/200 alignment): up to `35 pts`
- Momentum (RSI in `45–70`, positive/rising MACD histogram): up to `25 pts`
- Volume accumulation (RVOL >= 1.2 on up days, positive OBV slope): up to `25 pts`
- Controlled volatility (`ATR% <= 8%` earns full points; `>15%` penalized as erratic): up to `15 pts`

## Output Schema (`data/technicals.json`)

```json
{
  "as_of": "2026-12-11T14:32:00Z",
  "tickers": {
    "SOFI": {
      "close": 7.84,
      "ema_9": 7.62,
      "ema_20": 7.41,
      "ema_50": 7.05,
      "sma_200": 6.82,
      "rsi_14": 61.4,
      "macd": 0.18,
      "macd_signal": 0.12,
      "macd_hist": 0.06,
      "atr_14": 0.34,
      "atr_pct": 4.34,
      "bb_upper": 8.05,
      "bb_lower": 6.77,
      "bb_width_pct": 17.27,
      "bb_squeeze": false,
      "adx_14": 26.8,
      "rvol_20d": 1.59,
      "obv_trend": "RISING",
      "support_levels": [7.40, 7.05, 6.65],
      "resistance_levels": [8.10, 8.75],
      "pct_from_52w_high": -14.2,
      "pct_above_52w_low": 48.5,
      "trend_regime": "STRONG_UPTREND",
      "technical_score": 84
    }
  }
}
```

## Verification Checklist

- Confirm indicator math against unit tests using known OHLCV fixtures (verify RSI stays `[0, 100]`, `bb_upper >= bb_lower`, `atr_14 > 0`).
- Confirm stocks with `< 60` candles are flagged as `insufficient_history` rather than raising runtime exceptions.
- Confirm cached OHLCV files (`data/ohlcv/<TICKER>.json`) return chart-ready arrays (`{time, open, high, low, close, volume}`) directly consumable by TradingView Lightweight Charts.

## Guardrails

- Never interpolate missing trading days with fake candles.
- Indicators describe past price behavior; never present RSI/MACD readings as guaranteed future outcomes.
