# Gemini 11-Skill Trader Dashboard Pack (`$1–$10` Safe Setup Scanner)

A complete, Gemini-ready suite of **11 modular `SKILL.md` files** redesigned from `trader-skill-main` specifically to build and operate an interactive **$1–$10 Stock Scanner, News/8-K Catalyst Analyzer, All-Pattern Recognition Engine, Dilution Safety Guard, and Top-3 Picks Dashboard**.

---

## 1. Review of Uploaded Repo (`trader-skill-main`)

### What the Original Repo Does Well (Kept & Upgraded)
- **Zero-API-key public data ethos**: Uses free SEC EDGAR (XBRL, 13F, 8-K), Yahoo Finance RSS & Chart JSON, and House Clerk PTR disclosures.
- **Clean file-based pipeline**: Each skill reads/writes structured JSON files so modules stay testable and decoupled.
- **Strong safety discipline**: Paper trading by default, hard pre-trade risk gates, explicit human approval, zero fabricated numbers, and transparent filing-lag disclosures.

### Key Gaps vs. Your `$1–$10` Dashboard Objective (Solved Here)
1. **Claude-specific packaging**: Original skills used `${CLAUDE_SKILL_DIR}`, `.claude-plugin/`, and Claude Desktop MCP settings. All 11 files here follow **Gemini / Antigravity `.agents/skills/<name>/SKILL.md`** standards.
2. **Large-cap 13F copycat focus**: Original skills focused on copying Berkshire Hathaway, tax-loss harvesting, and quarterly rebalancing — none of them scanned `$1–$10` stocks or analyzed technical patterns.
3. **Missing `$1–$10` Safety / Dilution Guard**: Sub-`$10` stocks carry unique blow-up risks (overnight `424B5` ATM offerings, active `S-3` shelves, reverse splits, Nasdaq `$1` delisting notices, `<6m` cash cliffs, and parabolic pump-and-dumps). We added a dedicated hard-disqualification safety engine.
4. **No OHLCV / Pattern Engine**: Added full technical indicators (`EMA/SMA/VWAP/RSI/MACD/ATR/BB/ADX/OBV`) plus programmatic detection across **9 chart pattern structures** and **12 candlestick signals**.
5. **No Dashboard UI**: Added a complete full-stack FastAPI + React/Lightweight Charts dashboard blueprint skill (`trader-dashboard-builder`).

---

## 2. The 11 Gemini Trader Skills

All 11 skills live in `.agents/skills/<skill-name>/SKILL.md` and interoperate through shared JSON schemas in `data/`:

| # | Skill Name | Role in Pipeline | Output Artifact |
| --- | --- | --- | --- |
| 01 | [`trader-universe-scanner`](./.agents/skills/trader-universe-scanner/SKILL.md) | Filters US NYSE/NASDAQ stocks strictly `$1.00–$10.00` with liquidity, dollar-volume, and non-OTC/ETF/SPAC gates | `data/universe.json` |
| 02 | [`trader-ohlcv-indicators`](./.agents/skills/trader-ohlcv-indicators/SKILL.md) | Fetches 220d daily + intraday OHLCV and computes EMA/SMA, VWAP, RSI, MACD, ATR, Bollinger Bands, ADX, OBV, RVOL | `data/technicals.json` |
| 03 | [`trader-pattern-engine`](./.agents/skills/trader-pattern-engine/SKILL.md) | Runs all chart patterns (Bull Flag, Cup & Handle, Ascending Triangle, Double Bottom, VCP, Squeeze, Breakout+Retest, Golden Cross, Bearish Traps) & candlestick patterns with chart overlay points | `data/patterns.json` |
| 04 | [`trader-news-catalyst`](./.agents/skills/trader-news-catalyst/SKILL.md) | Analyzes Yahoo RSS + SEC EDGAR 8-K/6-K filings, tags catalysts & severe risk items, computes recency-weighted `-100..+100` sentiment | `data/news.json` |
| 05 | [`trader-fundamentals-sec`](./.agents/skills/trader-fundamentals-sec/SKILL.md) | Pulls SEC XBRL 10-Q/10-K revenue growth, margins, cash vs. debt, operating cash flow, cash runway months, and YoY share dilution | `data/fundamentals.json` |
| 06 | [`trader-dilution-safety`](./.agents/skills/trader-dilution-safety/SKILL.md) | Audits `$1–$10` traps (`424B5` offerings, `S-3` shelves, 8-K `3.01`/`4.02`/`1.03`, reverse splits, `<6m` cash cliff, parabolic spikes) into a `0–100` Safety Score & hard disqualifications | `data/safety.json` |
| 07 | [`trader-smart-money`](./.agents/skills/trader-smart-money/SKILL.md) | Tracks SEC Form 4 open-market insider cluster buys, 13F institutional changes, and House PTR filings with honest lag reporting | `data/smart_money.json` |
| 08 | [`trader-top3-ranker`](./.agents/skills/trader-top3-ranker/SKILL.md) | Enforces hard safety/trend/liquidity gates and computes weighted Composite Score (`Safety 30% + Pattern 25% + Tech 15% + News 15% + Fund 10% + Flow 5%`) to pick the exact **Top 3** | `data/top3.json` |
| 09 | [`trader-risk-sizer`](./.agents/skills/trader-risk-sizer/SKILL.md) | ATR & stop-loss position sizing (`1.5%` max risk/trade, `20%` cash buffer, PASS/BLOCK risk gate, paper-mode default) | `data/trade_plan.json` |
| 10 | [`trader-alerts-scheduler`](./.agents/skills/trader-alerts-scheduler/SKILL.md) | NYSE market calendar (`2026–2027`), rate-limit-safe refresh schedule, and deduplicated breakout/stop/8-K alerts | `data/alerts.json` |
| 11 | [`trader-dashboard-builder`](./.agents/skills/trader-dashboard-builder/SKILL.md) | Full-stack FastAPI + React/Tailwind + TradingView Lightweight Charts orchestrator tying Skills 01–10 into the live dashboard | Full App |

### Data Flow

```text
[01 Universe $1-$10]
   ├──> [02 OHLCV & Indicators] ──> [03 All-Pattern Engine] ──┐
   ├──> [04 News & SEC 8-K] ──────────────────────────────────┤
   ├──> [05 SEC XBRL Fundamentals] ──> [06 Dilution Safety] ──┼──> [08 Top-3 Ranker] ──> [09 Risk Sizer]
   └──> [07 Smart Money Flow] ────────────────────────────────┘            │                     │
                                                                           ▼                     ▼
                                                                 [10 NYSE Clock & Alerts] ──> [11 Dashboard UI]
```

---

## 3. How to Plug These 11 Skills Into Gemini

### Option A: Antigravity / Gemini Workspace (Automatic Discovery — Recommended)
1. Open or set this folder (`gemini-trader-dashboard-skills`) as your **active workspace** — Antigravity automatically discovers all 11 skills in `.agents/skills/*/SKILL.md`.
2. Or copy `.agents/skills/trader-*` into any existing project's `.agents/skills/` folder.

### Option B: Install Globally Across All Your Projects
Run in PowerShell:
```powershell
New-Item -ItemType Directory -Force -Path "$HOME\.gemini\config\skills" | Out-Null
Copy-Item -Recurse -Force ".\.agents\skills\trader-*" "$HOME\.gemini\config\skills\"
```

### Option C: Google Gemini Web / Gemini Gems
- Create a new **Gem** (e.g., *"Sub-$10 Trader Dashboard Architect"*).
- Attach/upload the 11 `SKILL.md` files as Knowledge files (or paste `trader-dashboard-builder/SKILL.md` in Instructions and upload Skills 01–10 as Knowledge).

---

## 4. Starter Prompt to Build the Dashboard

Once plugged in, send Gemini this prompt:

> *"Using all 11 installed `trader-*` skills, build the complete `$1–$10` Stock Scanner & Top-3 Safe Setup Dashboard in this workspace (`backend/` with Python FastAPI + `frontend/` with React, Tailwind, and TradingView Lightweight Charts). Include a `--demo` offline fixture mode so I can test the full UI immediately, plus live SEC EDGAR + Yahoo Finance mode using my `SEC_USER_AGENT` from `.env`. Run all unit tests (especially dilution disqualification, pattern detection, and risk gate checks) before finishing."*
