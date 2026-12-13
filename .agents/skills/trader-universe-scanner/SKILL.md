---
name: trader-universe-scanner
description: >-
  Scans US-listed equities strictly priced between $1.00 and $10.00 to build a
  clean, liquid, non-OTC candidate universe for the trading dashboard. Filters
  out penny/OTC stocks, leveraged ETFs, SPAC units, illiquid traps, and extreme
  spread tickers, while flagging relative volume surges. Use when building or
  running the stock scanner module, refreshing the $1-$10 watchlist, or filtering
  US equities by price, exchange, liquidity, and float.
---

# trader-universe-scanner

Builds the clean candidate pool of US equities trading between **$1.00 and $10.00** so downstream technical, pattern, news, and safety modules only analyze tradeable, exchange-listed stocks rather than illiquid OTC junk.

## Pipeline Position

- **Reads**: `config/scanner_config.json` (optional overrides), public symbol listings / screener feeds.
- **Writes**: `data/universe.json`
- **Feeds into**: `trader-ohlcv-indicators`, `trader-news-catalyst`, `trader-fundamentals-sec`, `trader-dilution-safety`.

## Hard Inclusion & Exclusion Rules

Implement these exact filters in the dashboard backend (`backend/scanner/universe.py`):

### Must Pass (Inclusion)
1. **Price band**: Last close or current price strictly `$1.00 <= price <= $10.00` (configurable, default `[1.00, 10.00]`).
2. **Primary US exchanges only**: `NYSE`, `NASDAQ`, or `NYSE American` (`AMEX`).
3. **Liquidity floor**:
   - 20-day Average Daily Volume (`avg_vol_20d`) >= `500,000` shares.
   - 20-day Average Dollar Volume (`avg_dollar_vol_20d = price * avg_vol_20d`) >= `$2,000,000`.
4. **Market cap floor**: `market_cap >= $50,000,000` (eliminates micro-shell manipulation targets).
5. **History requirement**: At least `60` trading days of OHLCV history (required for moving averages and pattern detection).

### Auto-Exclude (Disqualification)
- OTC, Pink Sheets, Grey Market (`OTCMKTS`, `OTCQB`, `OTCQX`).
- ETFs, ETNs, Leveraged/Inverse funds, Closed-End Funds, Preferred Shares, Warrants (`W`, `WS`), Units (`U`), Rights (`R`), and blank-check SPACs.
- Tickers on `config/blocked_tickers.json`.
- Stocks with bid-ask spread > `1.5%` (when live quote data is available).

## Public Data Sources (No Paid Key Required)

1. **Symbol directory**:
   - Nasdaq Trader official symbol files (`nasdaqlisted.txt` and `otherlisted.txt` via `https://www.nasdaqtrader.com/dynamic/SymDir/`), cached daily.
   - SEC `https://www.sec.gov/files/company_tickers.json` for CIK mapping (requires `SEC_USER_AGENT` header: `"Your Name email@domain.com"`).
2. **Price & volume snapshots**:
   - Yahoo Finance chart endpoint (`query1.finance.yahoo.com/v8/finance/chart/<TICKER>`) or free screener / broker snapshot (Alpaca Data API if `ALPACA_API_KEY` is configured).
   - Always throttle free requests (`>= 0.25s–0.5s` spacing, batch/cache results to disk with TTL = 15 minutes during market hours, 12 hours after close).

## Output Schema (`data/universe.json`)

```json
{
  "as_of": "2026-12-11T14:30:00Z",
  "price_range": [1.0, 10.0],
  "total_scanned": 4200,
  "passed_count": 48,
  "candidates": [
    {
      "ticker": "SOFI",
      "cik": "0001818874",
      "company_name": "SoFi Technologies, Inc.",
      "exchange": "NASDAQ",
      "sector": "Financial Services",
      "price": 7.84,
      "prev_close": 7.45,
      "change_pct": 5.23,
      "volume": 38420000,
      "avg_vol_20d": 24100000,
      "rvol": 1.59,
      "avg_dollar_vol_20d": 188944000,
      "market_cap": 8200000000,
      "float_shares": 980000000,
      "liquidity_tier": "HIGH"
    }
  ],
  "excluded_summary": {
    "out_of_price_band": 3650,
    "low_volume_or_mcap": 412,
    "etf_warrant_spac_otc": 90
  }
}
```

### Liquidity Tier Classification
- `HIGH`: `avg_dollar_vol_20d >= $15M` and `market_cap >= $300M`
- `MEDIUM`: `avg_dollar_vol_20d >= $5M` and `market_cap >= $100M`
- `LOW`: Passes minimum floor (`$2M` dollar vol, `$50M` mcap)

## Implementation Steps

1. Download/load cached NASDAQ/NYSE symbol lists and strip test issues, ETFs, warrants, units, and preferreds.
2. Enrich with CIK from SEC `company_tickers.json` so downstream SEC skills never re-query mappings.
3. Pull latest price, volume, 20-day average volume, and market cap; apply the `$1.00–$10.00` and liquidity rules.
4. Rank candidates preliminarily by liquidity + RVOL surge and cap active deep-scan batch (default top `50–100` liquid names) to keep full-pipeline latency under 60 seconds.
5. Write `data/universe.json` atomically and log exclusion counts for dashboard transparency.

## Verification Checklist

- Confirm zero tickers in `data/universe.json` have `price < 1.00` or `price > 10.00`.
- Confirm zero OTC tickers, ETFs, warrants, or missing CIKs leak into `candidates` (warn if CIK missing).
- Confirm `avg_dollar_vol_20d >= 2000000` for every candidate.

## Guardrails

- Never fabricate prices, volume, or market caps when a feed times out; skip and log the ticker under `errors`.
- Clearly label delayed free quotes in the dashboard UI (`"Quotes delayed ~15m"` unless connected to a real-time feed).
- Filtering into the universe is a data screen, not a buy recommendation.
