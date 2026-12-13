---
name: trader-dashboard-builder
description: >-
  Master full-stack blueprint and pipeline orchestrator for building the
  interactive $1-$10 Stock Scanner, News & Pattern Analysis, and Top-3 Safe
  Picks Dashboard. Connects all 10 upstream trader skills via a Python FastAPI
  backend and a modern React/Next.js (or Vite + Tailwind) frontend featuring
  Top-3 Podium Cards, interactive candlestick charts with pattern overlays,
  safety/dilution audit panels, live news/8-K sentiment feeds, full scanner
  tables, and a paper-trade position sizer. Use when scaffolding, building,
  styling, or integrating the complete trading dashboard application.
---

# trader-dashboard-builder

This is the **orchestrator & UI/API architecture skill**. When asked to build the dashboard, Gemini uses this skill to wire Skills 01–10 into a single cohesive, runnable full-stack application.

## Recommended Tech Stack (Fast, Clean, Local-First)

- **Backend (`backend/`)**: Python 3.10+ with **FastAPI** + **Uvicorn** + **APScheduler** (or background async tasks). Runs all 10 pipeline modules (`scanner`, `indicators`, `patterns`, `news`, `fundamentals`, `safety`, `smart_money`, `ranker`, `risk`, `scheduler`) and persists clean JSON artifacts in `data/` (plus optional SQLite for scan history).
- **Frontend (`frontend/`)**: **React + TypeScript + Vite + Tailwind CSS** (dark financial terminal aesthetic) + **TradingView Lightweight Charts** (`lightweight-charts`) for smooth interactive candlesticks, EMA/VWAP overlays, volume histogram, and exact pattern trendlines/entry/stop/target price lines.
- **Alternative Rapid Prototype**: If the user prefers pure Python with zero Node setup, render the exact same layout via **Streamlit + Plotly** backed by the same `backend/pipeline.py` orchestrator.

## Directory Blueprint

```text
trader-dashboard/
├── config/
│   ├── app_config.json         # sec_user_agent, optional API keys ref
│   ├── scanner_config.json     # price_range [1, 10], liquidity floors
│   ├── ranker_weights.json     # Safety 30%, Pattern 25%, Tech 15%, News 15%, Fund 10%, Flow 5%
│   └── risk_config.json        # budget, 1.5% risk/trade, 20% cash buffer, paper_mode: true
├── data/                       # Generated JSON pipeline artifacts (gitignored)
│   ├── universe.json
│   ├── ohlcv/<TICKER>.json
│   ├── technicals.json
│   ├── patterns.json
│   ├── news.json
│   ├── fundamentals.json
│   ├── safety.json
│   ├── smart_money.json
│   ├── top3.json
│   ├── trade_plan.json
│   ├── alerts.json
│   └── state/
├── backend/
│   ├── main.py                 # FastAPI app + CORS + static serve
│   ├── pipeline.py             # Sequential/parallel orchestrator running Skills 01 -> 10
│   ├── scanner/                # Skill 01
│   ├── indicators/             # Skill 02
│   ├── patterns/               # Skill 03
│   ├── news/                   # Skill 04
│   ├── fundamentals/           # Skill 05
│   ├── safety/                 # Skill 06
│   ├── smart_money/            # Skill 07
│   ├── ranker/                 # Skill 08
│   ├── risk/                   # Skill 09
│   └── scheduler/              # Skill 10
├── frontend/
│   └── src/
│       ├── components/
│       │   ├── HeaderBar.tsx           # NYSE Clock pill, Scan Now button, Paper Mode badge
│       │   ├── Top3Podium.tsx          # Hero Top-3 $1-$10 Safe Picks cards
│       │   ├── PatternChart.tsx        # Lightweight Charts candlestick + overlays + levels
│       │   ├── SafetyAuditDrawer.tsx   # Dilution/8-K/Runway breakdown per ticker
│       │   ├── ScannerTable.tsx        # Full filterable $1-$10 leaderboard & disqualified tab
│       │   ├── NewsCatalystFeed.tsx    # Yahoo RSS + SEC 8-K sentiment timeline
│       │   └── RiskCalculatorModal.tsx # Interactive budget & stop-loss sizer
│       └── App.tsx
└── tests/                      # Offline unit tests + fixture data so UI works even offline/after-hours
```

## REST API Contract (`backend/main.py`)

| Endpoint | Method | Returns / Does |
| --- | --- | --- |
| `/api/health` | `GET` | Server status, NYSE clock (`data/clock.json`), last scan timestamp, SEC UA configured flag |
| `/api/scan/run` | `POST` | Runs `pipeline.py` (with 60s rate-limit lock; supports `?mode=demo` using offline fixtures or `?mode=live`) |
| `/api/top3` | `GET` | `data/top3.json` + matched `trade_plan.json` sizing |
| `/api/scanner` | `GET` | Full merged `$1–$10` table (`passed`, `runner_ups`, `disqualified`) with query filters (`min_safety`, `pattern`, `sector`) |
| `/api/ticker/{symbol}` | `GET` | Deep-dive bundle: OHLCV candles, technicals, all detected patterns + `overlay_points`, news/8-K items, XBRL fundamentals, dilution audit, smart money |
| `/api/risk/calculate` | `POST` | Recalculates `trade_plan.json` live when user edits budget or max risk % |
| `/api/alerts` | `GET` | `data/alerts.json` active & historical triggered alerts |

## Dashboard UX & Layout Requirements

Design a crisp, institutional-grade dark terminal UI (avoid clutter; put the **Top 3 Safe Picks** front and center):

1. **Top Status Bar**:
   - App title + `"$1–$10 Safe Setup Scanner"` + live **NYSE Market Clock pill** (`OPEN` / `PRE-MARKET` / `CLOSED`) + **Last Scan timestamp** + **`Run Full Scan`** button (with live stage progress bar: *Scanning Universe -> Indicators -> Patterns -> News/8-K -> SEC Fundamentals -> Dilution Audit -> Ranking Top 3*) + prominent **`PAPER / RESEARCH MODE`** badge.
2. **Hero Section — Top 3 $1–$10 Picks (3-Column Podium)**:
   - Each card displays: Rank badge (`#1`, `#2`, `#3`), Ticker + Exchange + Sector, Live/Delayed Price (`$1.00–$10.00`), **Composite Score ring (`0–100`)**, **Green Safety Score pill (`SAFE_CANDIDATE`)**, Primary Pattern badge (e.g., `Ascending Triangle • Vol Confirmed`), News Sentiment pill, **Entry / Stop / Target / R:R bar**, 3 bulleted `"Why Selected"` reasons, and an expandable `"What Invalidates This"` warning box.
   - If fewer than 3 stocks pass safety gates, display empty slot(s) cleanly as `"No Additional Safe Setup — Strict Safety Gate Active (Cash is a Position)"`.
3. **Interactive Deep-Dive Split View (Click any Top-3 or Scanner Row)**:
   - **Left (65%) — TradingView Lightweight Chart**: Daily candlesticks + Volume + toggleable `EMA 9 / 20 / 50 / 200` + **drawn pattern trendlines from `overlay_points`** + horizontal dashed lines for **Entry Trigger (blue)**, **Invalidation Stop (red)**, and **Measured Target (green)** + candlestick signal markers.
   - **Right (35%) — Tabbed Intelligence Panel**:
     - **Tab 1: Safety & Dilution Audit** — Itemized 100-point safety breakdown, cash runway gauge, recent SEC filing list (`S-3`, `424B5`, `8-K`), dilution status.
     - **Tab 2: Pattern Matrix** — Every chart & candlestick pattern scanned (pass/detected + confidence + R:R).
     - **Tab 3: News & SEC 8-K Feed** — Sentiment meter, tagged headlines & 8-K filings with clickable source links.
     - **Tab 4: Fundamentals & Smart Money** — Quarterly revenue/margin/cash table + Form 4 insider buys / 13F / PTR disclosures with lag notes.
4. **Full `$1–$10` Scanner & Disqualified Audit Table**:
   - Filterable/sortable table with tabs: **`Eligible Candidates`** vs **`Disqualified Traps (Protected)`** so the user can inspect exactly which volatile/dilutive stocks were blocked and why.
5. **Interactive Risk & Position Sizer Widget**:
   - User types their account budget (e.g., `$5,000`) and max risk per trade (`1.5%`) -> instantly displays PASS/BLOCK verdicts, exact share count, dollar cost, max dollar loss at stop, and remaining cash buffer.

## Build Execution Order (When Gemini Builds the App)

1. Scaffold `config/`, `data/`, `backend/`, and `frontend/` directories.
2. Implement `backend/` modules in pipeline order (`01` through `10`) + `pipeline.py` orchestrator.
3. Build an offline **Demo Fixture Mode** (`--demo`) using realistic `$1–$10` sample data so the entire dashboard and unit tests can be verified immediately even when markets are closed or offline.
4. Run `pytest` / `unittest` covering hard safety disqualifications, pattern detectors, Top-3 `<3 passing` edge case, and risk buffer blocking.
5. Build `frontend/` components wired to the FastAPI endpoints; verify live rendering, chart overlays, filter interactions, and zero console errors.

## Mandatory Dashboard Footer & Compliance Disclaimer

Always render a subtle persistent footer:
> *"For educational and research tooling only — not financial advice. Stocks priced between $1 and $10 carry elevated volatility and risk of loss. 'Safety Score' measures historical filing, dilution, and liquidity risk filters and does not guarantee future performance. Free market quotes may be delayed."*
