---
name: trader-dilution-safety
description: >-
  Audits $1-$10 stocks for sub-$10 retail traps: active S-3/F-3 shelf
  registrations, 424B5 ATM equity offerings, toxic warrants, reverse stock
  splits, Nasdaq $1 minimum bid delisting notices (8-K Item 3.01), going-concern
  or cash-runway cliffs (<6 months), financial restatements (Item 4.02), and
  parabolic pump-and-dump spikes. Computes a 0-100 Safety Score and assigns
  SAFE, CAUTION, or DISQUALIFIED verdicts. Use when implementing the safety
  filter that protects the dashboard's Top-3 picks from high-risk traps.
---

# trader-dilution-safety

This is the **most important skill for `$1–$10` stocks**. Many stocks trading under `$10` look bullish on a chart right before an overnight ATM share offering, reverse split, or delisting notice wipes out 40%. This skill systematically audits SEC filings, cash runway, and abnormal price spikes to produce an objective **Safety Score (`0–100`)** and hard disqualifications.

## Pipeline Position

- **Reads**: `data/universe.json`, `data/technicals.json`, `data/news.json`, `data/fundamentals.json`, SEC EDGAR Submissions API (`recent.form` history for the last 12 months).
- **Writes**: `data/safety.json`
- **Feeds into**: `trader-top3-ranker` (hard gate!), `trader-risk-sizer`, `trader-dashboard-builder`.

## Hard Disqualification Rules (`status = "DISQUALIFIED"`)

Any ticker triggering **even one** hard red flag is **automatically banned from the Top 3** (still shown in the scanner table with a red badge so the user sees why it was rejected):

1. **Bankruptcy / Liquidation**: SEC 8-K Item `1.03` or `2.04` (debt acceleration/default) in last 180 days.
2. **Accounting Restatement / Auditor Resignation**: SEC 8-K Item `4.02` (non-reliance on financials) or `4.01` (adverse auditor departure) in last 180 days.
3. **Active Delisting Risk**: SEC 8-K Item `3.01` (Nasdaq/NYSE deficiency or delisting notice) in last 180 days, OR price `< $1.25` with a downward 50-day trend (imminent `$1.00` bid compliance risk).
4. **Imminent Cash Cliff**: `cash_runway_months < 6` AND negative operating cash flow (high probability of emergency dilutive offering).
5. **Fresh Toxic Dilution**: Filed `424B5` (prospectus supplement / ATM offering), `S-1/A`, `F-1`, or 8-K Item `3.02` (unregistered share sale) within the **last 30 days**, OR `share_dilution_yoy_pct > 35%`.
6. **Recent Reverse Split**: Any reverse split detected in the last 180 days (statistically extreme failure rate in sub-$10 equities).
7. **Parabolic Pump-and-Dump Spike**: Price surged `> +80%` over the last 5 trading days on extreme volatility (`ATR% > 18%`) without a verified Tier-1 SEC earnings/contract catalyst — prevents chasing blow-off tops.

## Caution Flags (Score Deductions, Not Instant Ban)

Start every non-disqualified stock at **`100` Safety Points** and deduct transparently:

| Risk Factor | Deduction | Detection Source |
| --- | --- | --- |
| **Active S-3 / F-3 Shelf on File** (last 12m, no recent 424B5 takedown) | `-15` | SEC submissions (`S-3`, `F-3`, `S-3ASR`) |
| **Moderate Cash Runway** (`6–12` months, cash-burning) | `-20` | `data/fundamentals.json` |
| **Moderate Share Dilution** (`15%–35%` YoY share count growth) | `-15` | `data/fundamentals.json` |
| **High Daily Volatility** (`ATR%` between `9%` and `15%`) | `-15` | `data/technicals.json` |
| **Sub-$2.00 Compliance Proximity** (price `$1.00–$1.99`) | `-10` | `data/universe.json` |
| **Lower Liquidity Tier** (`liquidity_tier == "LOW"`) | `-10` | `data/universe.json` |
| **Executive Churn / Legal Probe** (8-K Item `5.02` CFO/CEO exit or `lawsuit_sec_probe` tag) | `-15` | `data/news.json` |
| **Earnings Imminent** (confirmed earnings within next 3 trading days — binary gap risk) | `-10` | SEC/calendar feed |

### Safety Verdict Tiers
- **`SAFE_CANDIDATE`** (Green badge): Zero hard flags AND `safety_score >= 70`. *(Eligible for Top 3)*
- **`MODERATE_CAUTION`** (Amber badge): Zero hard flags AND `55 <= safety_score < 70`. *(Eligible only if user enables "Moderate Risk" toggle; clearly flagged)*
- **`HIGH_RISK` / `DISQUALIFIED`** (Red badge): Any hard flag OR `safety_score < 55`. *(Blocked from Top 3)*

## Output Schema (`data/safety.json`)

```json
{
  "as_of": "2026-12-11T14:32:40Z",
  "tickers": {
    "SOFI": {
      "safety_score": 90,
      "verdict": "SAFE_CANDIDATE",
      "hard_disqualified": false,
      "hard_flags": [],
      "caution_flags": [
        {
          "code": "EARNINGS_PROXIMITY",
          "deduction": -10,
          "detail": "Quarterly filing window approaching within 10 days"
        }
      ],
      "recent_offering_filings": [],
      "dilution_risk_level": "LOW",
      "volatility_risk_level": "LOW",
      "summary": "No recent offering/delisting filings, self-funding OCF, high liquidity ($189M/day), controlled ATR (4.3%)."
    }
  }
}
```

## Verification Checklist

- Unit test every hard-disqualification trigger: mock a `424B5` filed 10 days ago, an 8-K Item `3.01`, a `<6m` runway company, and a `+95%` 5-day spike — confirm all four return `hard_disqualified: true` and `verdict: "DISQUALIFIED"`.
- Confirm every point deduction is itemized in `caution_flags` so the dashboard can render an exact Safety Audit Breakdown.

## Guardrails

- **Honest labeling**: No `$1–$10` stock is ever 100% "risk-free." In the UI, label green verdicts **"Low-Trap / Risk-Filtered"** or **"High Safety Score"** — never "Guaranteed Safe" or "Risk-Free."
- Never silently drop disqualified tickers without recording the reason in `data/safety.json`.
