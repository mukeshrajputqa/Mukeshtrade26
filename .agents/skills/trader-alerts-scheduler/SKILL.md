---
name: trader-alerts-scheduler
description: >-
  Manages the NYSE trading calendar (regular hours, DST, 2026/2027 holidays,
  early closes), automated dashboard scan refresh schedules, and deduplicated
  real-time alerts for Top-3 breakout triggers, stop-loss breaches, relative
  volume surges, and breaking critical SEC 8-K filings. Use when building the
  market clock widget, background scan scheduler, or alert notification center
  in the trading dashboard.
---

# trader-alerts-scheduler

Upgrades the repo's `trader-alerts` module into the **dashboard's heartbeat**: an accurate NYSE market clock, polite refresh scheduler, and non-spamming alert engine for Top-3 entry triggers, invalidation stops, and breaking SEC filings.

## Pipeline Position

- **Reads**: `data/top3.json`, `data/trade_plan.json`, `data/news.json`, `data/state/alerts_fired.json`
- **Writes**: `data/clock.json`, `data/alerts.json`, `data/state/alerts_fired.json`
- **Feeds into**: `trader-dashboard-builder` (Header Market Status Pill, Alert Toast Drawer, Auto-Refresh Worker).

## NYSE Market Clock (`backend/scheduler/nyse_clock.py`)

Implement pure-Python US Eastern time (`EST`/`EDT` DST calculation without external timezone DB dependencies) with official NYSE schedule:
- **Regular Session**: `09:30` – `16:00` ET (Mon–Fri, excluding holidays).
- **Pre-Market**: `04:00` – `09:30` ET; **After-Hours**: `16:00` – `20:00` ET.
- **2026 Holidays**: Jan 1, Jan 19, Feb 16, Apr 3, May 25, Jun 19, Jul 3, Sep 7, Nov 26, Dec 25. Early close `13:00` ET: Nov 27, Dec 24.
- **2027 Holidays**: Jan 1, Jan 18, Feb 15, Mar 26, May 31, Jun 18, Jul 5, Sep 6, Nov 25, Dec 24. Early close `13:00` ET: Nov 26.
- Output `market_state` (`PRE_MARKET`, `OPEN`, `AFTER_HOURS`, `CLOSED_WEEKEND`, `CLOSED_HOLIDAY`), `next_open_et`, `minutes_to_close`, and `holiday_calendar_known` (`bool`).

## Recommended Scan Cadence (Polite to Free Endpoints)

Prevent rate-limit bans on Yahoo Finance and SEC EDGAR by scheduling tiered refreshes in the backend worker:

| Job | Schedule (Market Days) | Scope |
| --- | --- | --- |
| **Full Universe + SEC Fundamentals + Dilution Audit** | `08:30` ET (Pre-market) & `16:30` ET (Post-close) | Refreshes `universe.json`, `fundamentals.json`, `safety.json`, `smart_money.json` |
| **Intraday Technicals + Patterns + Top-3 Re-Rank** | Every `15 min` during `09:30–16:00` ET | Refreshes OHLCV, indicators, patterns, and `top3.json` for active universe |
| **Breaking News & 8-K Watch** | Every `10 min` during `08:00–17:00` ET | Checks RSS + 8-K for Top 3 + top 15 runner-ups |
| **Price Trigger & Stop Check** | Every `2–5 min` during `09:30–16:00` ET | Checks only Top-3 & watched tickers against trigger/stop rules |
| **Manual Refresh Button** | On-demand via `POST /api/scan/run` | Enforces 60-second cooldown lock so UI clicks cannot hammer upstream APIs |

## Alert Rule Types & Deduplication

Auto-generate watch alerts for the current Top 3 (plus user-added custom rules):
1. `BREAKOUT_TRIGGER`: Last price >= `setup_levels.entry_trigger` with `RVOL >= 1.2`.
2. `STOP_BREACH`: Last price <= `setup_levels.invalidation_stop` (high priority warning).
3. `TARGET_HIT`: Last price >= `setup_levels.measured_target`.
4. `CRITICAL_8K_ALERT`: New SEC 8-K with Item `1.03`, `2.02`, `3.01`, `3.02`, `4.02`, or `5.02` on any watched/Top-3 ticker.
5. `OPENING_BELL`: Fires once per trading day at `09:30` ET with morning Top-3 summary.

**Deduplication Rule**: Record `{rule_id, fired_at, trigger_value}` in `data/state/alerts_fired.json`. Each alert fires **once** per state transition (or once per day for `OPENING_BELL`) unless manually reset or configured `"rearm": true`.

## Output Schema (`data/alerts.json` & `data/clock.json`)

```json
{
  "as_of": "2026-12-11T14:35:00Z",
  "clock": {
    "market_state": "OPEN",
    "eastern_time": "2026-12-11 09:35:00 EST",
    "is_early_close": false,
    "next_event": "Market closes at 16:00 EST"
  },
  "active_alerts": [
    {
      "id": "sofi-breakout-7.80",
      "ticker": "SOFI",
      "type": "BREAKOUT_TRIGGER",
      "severity": "INFO",
      "level": 7.80,
      "current_price": 7.84,
      "status": "TRIGGERED",
      "triggered_at": "2026-12-11T14:35:00Z",
      "message": "SOFI crossed Ascending Triangle entry trigger $7.80 (current $7.84, RVOL 1.59x)."
    }
  ]
}
```

## Verification Checklist

- Unit test NYSE clock across DST boundaries, 2026 Good Friday (`2026-04-03` -> closed), 2026 Christmas Eve (`2026-12-24` -> early close at `13:00` ET), and weekends.
- Unit test deduplication: running `check_alerts()` twice on the same price must emit the alert on run 1 and suppress it on run 2.

## Guardrails

- Alerts are **informational notifications only** — a stop alert or breakout alert never triggers an automated order.
- Always state quote delay (`~15m delayed` on free feeds) in the alert banner.
