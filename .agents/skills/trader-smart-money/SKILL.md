---
name: trader-smart-money
description: >-
  Tracks SEC Form 4 open-market insider purchases (CEO/CFO/Director cluster
  buying), quarterly 13F institutional accumulation, and public US House
  Congressional PTR filings for $1-$10 candidates. Adds smart-money conviction
  scoring while strictly reporting disclosure dates and filing delays. Use when
  building the insider buying, institutional ownership, or Congressional flow
  module of the dashboard.
---

# trader-smart-money

Distills and adapts the original repo's `trader-copycat` (13F) and `trader-pelosi` (House PTR) skills — plus **SEC Form 4 insider buying** (which is far more actionable for `$1–$10` stocks than large-cap 13Fs!) — into a unified smart-money confirmation engine.

## Pipeline Position

- **Reads**: `data/universe.json`, SEC EDGAR Form 4 & 13F feeds, House Clerk PTR index (`<YEAR>FD.zip`).
- **Writes**: `data/smart_money.json`
- **Feeds into**: `trader-top3-ranker`, `trader-dashboard-builder`.

## Three Public Signals (Zero Paid APIs)

Implement in `backend/smart_money/flow.py`:

### 1. SEC Form 4 Insider Transactions (Highest Signal for $1–$10 Stocks)
- Source: SEC EDGAR `submissions/CIK<10-digit>.json` filtered for `form == "4"` in the last `90 days`, parsing the Form 4 XML transaction codes.
- **Strictly separate signal from noise**:
  - **Count as bullish signal**: Transaction Code **`P`** (Open-Market Purchase) by CEO, CFO, President, or Directors — especially **Cluster Buying** (2+ distinct insiders buying on the open market within 30 days) or purchases `>= $50,000`.
  - **Ignore as neutral**: Code `A` (stock grant/award), `M` (option exercise), `F` (tax withholding).
  - **Flag as caution**: Large unscheduled Code **`S`** (Open-Market Sale) by CEO/CFO > 25% of their direct stake (note whether filed under a pre-planned `10b5-1` plan).
- Filing delay: Form 4 is due within **2 business days** — fast and high-signal.

### 2. Institutional 13F Ownership Trend (Quarterly Confirmation)
- Source: SEC EDGAR 13F-HR filings / tracked institutional watchlist (reusing the repo's `filers.json` & CUSIP-to-ticker mapping logic).
- Track whether notable institutions initiated or increased stakes in the most recent quarter.
- **Mandatory lag disclosure**: Always display `"13F holdings as of <quarter_end>, filed <filing_date> (up to 45 days delayed)"`.

### 3. Congressional PTR Disclosures (House Clerk STOCK Act)
- Source: `https://disclosures-clerk.house.gov/public_disc/financial-pdfs/<YEAR>FD.zip` and `ptr-pdfs/<YEAR>/<DocID>.pdf` (reusing the repo's `ptr.py` parser logic).
- Cross-reference tickers in `data/universe.json` against recent House PTR purchases/sales.
- Always show amount as the exact filed range (e.g., `"$15,001 - $50,000"`), owner (`SP`/`JT`/member), trade date, filing date, and disclosure delay in days.
- Never automate Senate EFD agreement checkboxes (keep manual lookup note only).

## Smart-Money Sub-Score (`0–100`)

- Baseline neutral score: **`50`** (no recent insider/institutional activity does not penalize a stock).
- Open-market insider buy (Code `P`, `$25k+`) within 60 days: `+15`
- **Cluster insider buying** (2+ insiders buying Code `P` in 30 days): `+25`
- Notable 13F institutional accumulation or Congressional PTR purchase in last 60 days: `+10`
- Heavy non-10b5-1 insider cluster selling (Code `S`): `-20` (sets `insider_selling_warning: true`).
- Clamp final score to `[0, 100]`.

## Output Schema (`data/smart_money.json`)

```json
{
  "as_of": "2026-12-11T14:32:50Z",
  "tickers": {
    "SOFI": {
      "smart_money_score": 78,
      "insider_cluster_buy": true,
      "insider_selling_warning": false,
      "form4_summary": {
        "open_market_buys_90d": 2,
        "open_market_buy_usd_90d": 425000,
        "open_market_sells_90d": 0,
        "latest_filing_date": "2026-11-28",
        "filing_urls": ["https://www.sec.gov/Archives/..."]
      },
      "institutional_13f_note": "2 tracked funds increased positions as of 2026-09-30 (filed 2026-11-14, 45d lag).",
      "congress_ptr_hits": []
    }
  }
}
```

## Verification Checklist

- Unit test Form 4 XML parser to verify Code `P` is counted as a buy while Codes `A`/`M`/`F` are excluded from buy totals.
- Confirm every 13F and PTR entry displays exact disclosure lag days and source links.

## Guardrails

- Congressional PTRs and Form 4s are **public disclosures**, never inside information. State this plainly in the UI tooltip.
- Never convert PTR dollar ranges into fake midpoint numbers.
- Never claim copying insiders or politicians guarantees profits.
