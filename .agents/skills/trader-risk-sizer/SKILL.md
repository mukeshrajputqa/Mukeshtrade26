---
name: trader-risk-sizer
description: >-
  Calculates risk-capped position sizes and runs pre-trade safety gates for the
  Top 3 $1-$10 stock setups. Uses stop-loss distance and ATR volatility to cap
  per-trade account risk (default 1%-2%), enforces cash buffer, max position
  size, daily order limits, no margin/options, and paper-trading defaults, and
  outputs PASS or BLOCK verdicts with exact share counts and stop/target levels.
  Use when building the dashboard's Position Size Calculator, Risk Gatekeeper,
  or Paper Trade Simulator.
---

# trader-risk-sizer

Unifies and adapts the original repo's `trader-budget`, `trader-risk`, and `trader-broker` safety gates specifically for **`$1–$10` swing/momentum setups**, where volatility is higher than large-cap blue chips and fixed-dollar splits can accidentally expose too much capital.

## Pipeline Position

- **Reads**: `data/top3.json`, `data/technicals.json`, `config/risk_config.json`, `data/paper_portfolio.json` (optional)
- **Writes**: `data/trade_plan.json` (sized proposals + PASS/BLOCK risk verdicts + SHA-256 order fingerprints)
- **Feeds into**: `trader-alerts-scheduler`, `trader-dashboard-builder`.

## Risk Configuration (`config/risk_config.json`)

Default conservative rules for `$1–$10` trading (user-editable in dashboard settings, never loosened automatically by the agent):

```json
{
  "paper_mode": true,
  "account_budget_usd": 5000,
  "cash_buffer_pct": 20,
  "max_risk_per_trade_pct": 1.5,
  "max_position_pct": 20,
  "max_total_sub10_exposure_pct": 60,
  "min_order_usd": 50,
  "max_order_usd": 1500,
  "max_orders_per_day": 5,
  "min_risk_reward": 1.8,
  "allow_margin": false,
  "allow_options": false,
  "allow_short": false,
  "blocked_tickers": []
}
```

## Stop-Loss & Volatility-Aware Sizing Formula (`backend/risk/sizer.py`)

For each stock in `data/top3.json`:

1. **Determine Stop-Loss Price**:
   - Use the tighter-valid level between the pattern's `invalidation_stop` and `entry_trigger - 1.5 * ATR_14` (never tighter than `0.75 * ATR_14` to avoid normal noise shakeouts).
   - Compute `risk_per_share = entry_trigger - stop_price`. If `risk_per_share <= 0`, immediately **BLOCK**.
2. **Risk-Based Share Count**:
   - `max_dollar_risk = account_budget_usd * (max_risk_per_trade_pct / 100)` (e.g., `$75` on `$5,000` at `1.5%`).
   - `shares_by_risk = floor(max_dollar_risk / risk_per_share)`.
3. **Position Cap Enforcement**:
   - `max_position_usd = min(max_order_usd, account_budget_usd * (max_position_pct / 100))`.
   - `shares_by_cap = floor(max_position_usd / entry_trigger)`.
   - `final_shares = min(shares_by_risk, shares_by_cap)`.
   - `position_usd = round(final_shares * entry_trigger, 2)`.
   - `actual_dollar_risk = round(final_shares * risk_per_share, 2)`.

## Sequential Hard Risk Gate (`backend/risk/gate.py`)

Check proposed trades in order (simulating cumulative cash deduction so a batch cannot breach the cash buffer):

| Gate | BLOCK Condition |
| --- | --- |
| **Price Band** | `entry_trigger < 1.00` or `entry_trigger > 10.00` |
| **Safety Verdict** | Ticker not `SAFE_CANDIDATE` in `data/safety.json` |
| **Risk/Reward** | `risk_reward < min_risk_reward` (default `1.8`) |
| **Blocked List** | Ticker appears in `blocked_tickers` |
| **Order Bounds** | `position_usd < min_order_usd` or `position_usd > max_order_usd` |
| **Position Cap** | Post-fill position > `max_position_pct` of account |
| **Cash Buffer** | Remaining cash after fill < `account_budget_usd * cash_buffer_pct / 100` |
| **No Margin/Options** | Asset is option/crypto or requires margin while disallowed |
| **Duplicate / Daily Cap** | Duplicate ticker in batch or `orders_today >= max_orders_per_day` |

## Output Schema (`data/trade_plan.json`)

```json
{
  "as_of": "2026-12-11T14:33:10Z",
  "paper_mode": true,
  "account_budget_usd": 5000,
  "cash_buffer_usd": 1000,
  "plans": [
    {
      "rank": 1,
      "ticker": "SOFI",
      "verdict": "PASS",
      "block_reasons": [],
      "entry_type": "LIMIT_OR_BREAKOUT",
      "entry_price": 7.80,
      "stop_loss": 7.32,
      "take_profit": 8.85,
      "shares": 128,
      "position_usd": 998.40,
      "position_pct": 19.97,
      "max_loss_usd": 61.44,
      "max_loss_pct": 1.23,
      "potential_gain_usd": 134.40,
      "risk_reward": 2.19,
      "order_fingerprint": "sha256-of-exact-ticket"
    }
  ],
  "total_allocated_usd": 2840.50,
  "cash_remaining_usd": 2159.50
}
```

## Verification Checklist

- Unit test cumulative cash-buffer blocking (e.g., 3 orders each valid alone, 3rd order dips below 20% cash buffer -> 3rd order returns `BLOCK`).
- Verify `actual_dollar_risk <= max_dollar_risk` for every `PASS` plan.
- Verify paper trading defaults to `true` and zero broker execution calls exist inside this module.

## Guardrails

- **Never auto-execute orders.** This skill produces calculated **paper trade plans** and **risk verdicts** only.
- If the user later connects a brokerage API (e.g., Alpaca Paper), require **three explicit gates**: (1) same-day `PASS` fingerprint from this risk gate, (2) explicit user click/confirmation for that single ticket, and (3) broker credentials stored only in `.env` (never in chat or frontend code).
- Education and risk-sizing arithmetic only, not financial advice.
