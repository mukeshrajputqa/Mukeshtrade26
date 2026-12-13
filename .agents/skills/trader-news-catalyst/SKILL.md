---
name: trader-news-catalyst
description: >-
  Aggregates and analyzes breaking headlines (Yahoo Finance RSS) and official
  SEC EDGAR 8-K/6-K filings for $1-$10 candidates. Classifies catalysts
  (earnings, contracts, FDA/regulatory, upgrades, M&A, insider activity vs.
  lawsuits, offerings, delisting), scores recency-weighted news sentiment from
  -100 to +100, and deduplicates alerts. Use when building the news feed,
  catalyst scoring engine, or SEC 8-K monitor for the dashboard.
---

# trader-news-catalyst

Upgrades the classic `trader-news` monitor into a **structured catalyst & sentiment engine** tailored for `$1–$10` stocks, where a single SEC 8-K (earnings beat, major contract, FDA approval, or surprise equity offering) moves price far more than routine commentary.

## Pipeline Position

- **Reads**: `data/universe.json`, `data/state/news_seen.json`
- **Writes**: `data/news.json`, `data/state/news_seen.json`
- **Feeds into**: `trader-dilution-safety`, `trader-top3-ranker`, `trader-dashboard-builder`.

## Free Data Sources & Politeness Rules

1. **Yahoo Finance Ticker RSS** (no key):
   - `https://feeds.finance.yahoo.com/rss/2.0/headline?s=<TICKER>&region=US&lang=en-US`
2. **SEC EDGAR Company Atom Feed** (requires `SEC_USER_AGENT` env var or `config/app_config.json` `"sec_user_agent": "Your Name email@domain.com"`):
   - `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=<CIK>&type=8-K&count=10&output=atom`
   - Also check `6-K` for foreign private issuers if applicable.
   - Respect SEC's fair-access limit: stay well below 10 req/sec (pause `>= 0.15s` between SEC calls).
3. **Optional News APIs**: Finnhub / NewsAPI / Alpaca News if user adds keys in `.env` (never required).

## Priority Hierarchy & Rules

1. **SEC Filings beat headlines**: If a headline contradicts an 8-K, trust the 8-K.
2. **High-Impact 8-K Item Mapping** (flag with `critical: true`):
   - **Positive / Neutral-Catalyst Items**: `1.01` (Material Agreement), `2.01` (Acquisition/Asset Sale), `2.02` (Earnings Results), `7.01` (Reg FD Update), `8.01` (Other Events).
   - **Severe Risk Items** (forward directly to `trader-dilution-safety`): `1.03` (Bankruptcy), `1.05` (Cyber Incident), `2.04` (Debt Acceleration), `2.06` (Impairment), `3.01` (Delisting Notice), `3.02` (Unregistered Share Sale / Dilution), `4.01` (Auditor Resignation/Change), `4.02` (Non-Reliance on Past Financials / Restatement), `5.02` (CEO/CFO Departure).
3. **Catalyst Tagging**: Tag every item with one or more categories:
   - Positive-leaning: `earnings_beat`, `guidance_raise`, `contract_win`, `fda_approval`, `partnership`, `analyst_upgrade`, `buyback`, `debt_reduction`.
   - Negative-leaning: `offering_dilution`, `earnings_miss`, `guidance_cut`, `delisting_risk`, `lawsuit_sec_probe`, `exec_departure`, `restatement`, `bankruptcy_risk`, `analyst_downgrade`.
   - Neutral: `general_press`, `conference`, `sector_mention`.
4. **No hallucinated summaries**: Only summarize text actually fetched from the RSS description, SEC filing summary, or opened article. Mark paywalled links as `paywalled: true` and score headline-only with lower weight.

## Sentiment & Catalyst Scoring (`backend/news/analyzer.py`)

Compute two metrics per ticker over a rolling `14-day` window (with exponential recency decay: `<24h = 1.0x`, `1-3d = 0.75x`, `4-7d = 0.45x`, `8-14d = 0.20x`):

- **`sentiment_raw`** (`-100` to `+100`): Weighted average of item polarity (hybrid rule-based finance lexicon + optional Gemini LLM structured JSON classification when `GEMINI_API_KEY` is configured).
- **`news_score`** (`0` to `100` normalized for `trader-top3-ranker`):
  - Baseline `50` when there is no news (neutral, no penalty).
  - Verified positive catalyst (earnings beat, contract, guidance raise, upgrade): `+15 to +40`.
  - Multiple independent positive sources (e.g., 8-K + analyst upgrade): `+10` confirmation bonus.
  - Material negative event (`offering_dilution`, `delisting_risk`, `restatement`, `lawsuit_sec_probe`): `-35 to -50` and sets `news_red_flag: true`.

## Output Schema (`data/news.json`)

```json
{
  "as_of": "2026-12-11T14:32:20Z",
  "lookback_days": 14,
  "tickers": {
    "SOFI": {
      "news_score": 82,
      "sentiment_raw": 64,
      "sentiment_label": "BULLISH",
      "news_red_flag": false,
      "catalyst_summary": "8-K Item 1.01 major fintech partnership + analyst upgrade to $10 PT within 48h.",
      "items": [
        {
          "id": "sha256-hash",
          "source": "SEC_8K",
          "sec_items": ["1.01"],
          "critical": true,
          "title": "Form 8-K — Entry into a Material Definitive Agreement",
          "published_at": "2026-12-10T13:15:00Z",
          "url": "https://www.sec.gov/Archives/...",
          "tags": ["contract_win", "partnership"],
          "polarity": 75,
          "is_new": true
        }
      ]
    }
  }
}
```

## Verification Checklist

- Test offline XML fixtures for both Yahoo RSS and SEC 8-K Atom feeds (including 8-K Item 3.01, 3.02, 4.02 red-flag detection).
- Confirm deduplication via `data/state/news_seen.json` keeps 30-day history and never duplicates items on repeated dashboard refreshes.
- Confirm missing `SEC_USER_AGENT` degrades gracefully (logs a visible dashboard banner and still runs headlines).

## Guardrails

- Always show clickable source URLs and publication timestamps in the dashboard news panel.
- Headlines are leads, not guaranteed facts; never predict price movement from a single headline.
