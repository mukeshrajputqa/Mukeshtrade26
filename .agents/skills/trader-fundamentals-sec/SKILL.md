---
name: trader-fundamentals-sec
description: >-
  Pulls official SEC EDGAR XBRL company facts (10-Q/10-K) and latest earnings
  8-K press releases for $1-$10 candidates to measure revenue growth, margins,
  EPS, balance sheet cash vs. debt, operating cash flow, cash runway in months,
  and share-count dilution trend. Use when building the fundamental health
  analyzer or balance-sheet screener in the trading dashboard.
---

# trader-fundamentals-sec

Upgrades the repo's `trader-analyst` for **$1–$10 small- and mid-cap stocks** by pairing SEC EDGAR XBRL income metrics with **balance-sheet survivability metrics** (cash runway, debt-to-cash ratio, and YoY share count dilution) — the exact fundamentals that separate real turnaround companies from failing penny traps.

## Pipeline Position

- **Reads**: `data/universe.json` (uses pre-resolved CIKs)
- **Writes**: `data/fundamentals.json`
- **Feeds into**: `trader-dilution-safety`, `trader-top3-ranker`, `trader-dashboard-builder`.

## SEC EDGAR Data Sources (Free, No API Key)

Requires valid `SEC_USER_AGENT` (`"Your Name email@domain.com"`); rate-limit to `<= 6 req/sec` and cache each CIK's JSON locally for `24 hours` in `data/cache/sec/`.

1. **XBRL Company Facts**: `https://data.sec.gov/api/xbrl/companyfacts/CIK<10-digit>.json`
2. **Submissions Index**: `https://data.sec.gov/submissions/CIK<10-digit>.json` (used to verify latest 10-Q/10-K date and locate latest Item 2.02 8-K earnings press release `EX-99.1`).

## Metrics Extracted (`backend/fundamentals/sec_xbrl.py`)

Extract from US-GAAP (`us-gaap`) or IFRS (`ifrs-full`) tags with deterministic fallback lists:

### 1. Growth & Profitability (Trailing 4 Quarters + Latest Quarter YoY)
- `revenue_ttm`, `revenue_growth_yoy` (same quarter prior year to avoid seasonality distortion).
- `gross_margin_pct`, `operating_margin_pct`, `net_margin_pct` (leave `null` for banks/insurers where gross margin is undefined — never fill `0`).
- `net_income_ttm`, `eps_diluted_ttm`, `is_profitable` (`net_income_ttm > 0` or `operating_cash_flow_ttm > 0`).
- **One-off flag**: Flag `non_operating_gain_flag: true` whenever `net_income > operating_income` (signals one-time accounting/investment gains).

### 2. Balance Sheet & Survival (Critical for $1–$10 Stocks)
- `cash_and_equivalents` (Cash + Short-Term Investments).
- `total_debt` (Short-Term + Long-Term Debt).
- `current_ratio` (`current_assets / current_liabilities`).
- `operating_cash_flow_ttm` and `quarterly_cash_burn` (if OCF < 0).
- **`cash_runway_months`**:
  - If `operating_cash_flow_ttm >= 0`: `"SELF_FUNDING"` (treated as `999` months for scoring).
  - Else: `cash_and_equivalents / (abs(operating_cash_flow_ttm) / 12)`.
- **`share_dilution_yoy_pct`**: `(shares_latest - shares_1y_ago) / shares_1y_ago * 100`.

### 3. Data Freshness & Lag Transparency
- Always record `latest_period_end` and `latest_filing_date`.
- If `submissions` shows a newer 10-Q/10-K than XBRL facts, set `xbrl_lag_warning: true` and include the direct filing link.
- Mark Q4 numbers derived as `10-K minus Q1..Q3` with `q4_derived: true`.

## Fundamental Health Sub-Score (`0–100`)

| Dimension | Max Points | Scoring Logic |
| --- | --- | --- |
| **Cash Survival / Runway** | `30` | Self-funding (`30`), Runway >= 24m (`24`), 12–24m (`15`), 6–12m (`5`), < 6m (`0`) |
| **Revenue Trend** | `25` | YoY growth >= +20% (`25`), +5% to +20% (`18`), flat 0% to +5% (`10`), declining (`0–5`) |
| **Profitability / Margins** | `20` | Positive net income or OCF (`20`), improving operating margin (`12`), deep widening losses (`0`) |
| **Balance Sheet Leverage** | `15` | `current_ratio >= 1.5` and `cash >= total_debt` (`15`), manageable debt (`8`), distressed (`0`) |
| **Share Count Discipline** | `10` | `share_dilution_yoy_pct <= 5%` (`10`), 5%–15% (`5`), > 25% (`0`) |

## Output Schema (`data/fundamentals.json`)

```json
{
  "as_of": "2026-12-11T14:32:30Z",
  "tickers": {
    "SOFI": {
      "cik": "0001818874",
      "latest_period_end": "2026-09-30",
      "latest_filing_date": "2026-11-04",
      "filing_url": "https://www.sec.gov/Archives/edgar/data/...",
      "xbrl_lag_warning": false,
      "revenue_ttm": 2650000000,
      "revenue_growth_yoy": 26.4,
      "gross_margin_pct": null,
      "operating_margin_pct": 14.2,
      "net_margin_pct": 9.8,
      "eps_diluted_ttm": 0.24,
      "cash_and_equivalents": 3100000000,
      "total_debt": 2400000000,
      "current_ratio": 1.85,
      "operating_cash_flow_ttm": 410000000,
      "cash_runway_months": "SELF_FUNDING",
      "share_dilution_yoy_pct": 3.1,
      "non_operating_gain_flag": false,
      "fundamental_score": 88
    }
  }
}
```

## Verification Checklist

- Test offline against real SEC XBRL fixture JSONs (both standard tech/industrial companies and banks with null gross margin).
- Verify missing XBRL tags return `null` (never fabricated zeros) and reduce confidence transparently.
- Verify Q4 derivation arithmetic and `xbrl_lag_warning` detection.

## Guardrails

- Never invent or estimate missing SEC numbers.
- Report exact filing period dates in the dashboard UI so users know how fresh the financial statements are.
- Education and tooling only, not financial advice.
