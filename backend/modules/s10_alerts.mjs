// Skill 10: trader-alerts-scheduler
// Accurate pure-JS NYSE 2026/2027 holiday & DST clock + deduplicated breakout,
// stop-loss, and critical SEC 8-K alert generator.

import path from 'node:path';
import { DATA_DIR, STATE_DIR, readJson, writeJsonAtomic } from '../lib/io.mjs';

const NYSE_HOLIDAYS = {
  '2026-01-01': "New Year's Day",
  '2026-01-19': 'Martin Luther King, Jr. Day',
  '2026-02-16': "Washington's Birthday",
  '2026-04-03': 'Good Friday',
  '2026-05-25': 'Memorial Day',
  '2026-06-19': 'Juneteenth National Independence Day',
  '2026-07-03': 'Independence Day (observed)',
  '2026-09-07': 'Labor Day',
  '2026-11-26': 'Thanksgiving Day',
  '2026-12-25': 'Christmas Day',
  '2027-01-01': "New Year's Day",
  '2027-01-18': 'Martin Luther King, Jr. Day',
  '2027-02-15': "Washington's Birthday",
  '2027-03-26': 'Good Friday',
  '2027-05-31': 'Memorial Day',
  '2027-06-18': 'Juneteenth National Independence Day (observed)',
  '2027-07-05': 'Independence Day (observed)',
  '2027-09-06': 'Labor Day',
  '2027-11-25': 'Thanksgiving Day',
  '2027-12-24': 'Christmas Day (observed)'
};

const NYSE_EARLY_CLOSE = {
  '2026-11-27': 'Day after Thanksgiving (1:00 PM ET)',
  '2026-12-24': 'Christmas Eve (1:00 PM ET)',
  '2027-11-26': 'Day after Thanksgiving (1:00 PM ET)'
};

function nthSundayUtc(year, month0, n) {
  const first = new Date(Date.UTC(year, month0, 1));
  const offset = (7 - first.getUTCDay()) % 7;
  return 1 + offset + (n - 1) * 7;
}

export function getNyseClock(nowDate = new Date()) {
  const y = nowDate.getUTCFullYear();
  const dstStart = Date.UTC(y, 2, nthSundayUtc(y, 2, 2), 7, 0); // 2nd Sun Mar 02:00 EST
  const dstEnd = Date.UTC(y, 10, nthSundayUtc(y, 10, 1), 6, 0); // 1st Sun Nov 02:00 EDT
  const isDst = nowDate.getTime() >= dstStart && nowDate.getTime() < dstEnd;
  const offsetHours = isDst ? -4 : -5;
  const tzLabel = isDst ? 'EDT' : 'EST';

  const etMs = nowDate.getTime() + offsetHours * 3600_000;
  const et = new Date(etMs);
  const dateStr = et.toISOString().slice(0, 10);
  const timeStr = et.toISOString().slice(11, 19);
  const dow = et.getUTCDay();
  const mins = et.getUTCHours() * 60 + et.getUTCMinutes();

  const holidayName = NYSE_HOLIDAYS[dateStr] || null;
  const earlyCloseNote = NYSE_EARLY_CLOSE[dateStr] || null;
  const closeMins = earlyCloseNote ? 13 * 60 : 16 * 60;
  const openMins = 9 * 60 + 30;

  let marketState = 'CLOSED';
  let nextEvent = 'Opens next trading day at 09:30 ' + tzLabel;

  if (dow === 0 || dow === 6) {
    marketState = 'CLOSED_WEEKEND';
  } else if (holidayName) {
    marketState = 'CLOSED_HOLIDAY';
    nextEvent = `Closed for ${holidayName}`;
  } else if (mins >= openMins && mins < closeMins) {
    marketState = 'OPEN';
    const left = closeMins - mins;
    nextEvent = `Closes in ${Math.floor(left / 60)}h ${left % 60}m (${earlyCloseNote ? '13:00' : '16:00'} ${tzLabel})`;
  } else if (mins >= 4 * 60 && mins < openMins) {
    marketState = 'PRE_MARKET';
    const left = openMins - mins;
    nextEvent = `Opening bell in ${Math.floor(left / 60)}h ${left % 60}m`;
  } else if (mins >= closeMins && mins < 20 * 60) {
    marketState = 'AFTER_HOURS';
    nextEvent = `After-hours session until 20:00 ${tzLabel}`;
  }

  return {
    as_of: nowDate.toISOString(),
    eastern_time: `${dateStr} ${timeStr} ${tzLabel}`,
    date_et: dateStr,
    market_state: marketState,
    is_open: marketState === 'OPEN',
    is_early_close: Boolean(earlyCloseNote),
    holiday_name: holidayName,
    holiday_calendar_known: y === 2026 || y === 2027,
    next_event: nextEvent
  };
}

export function evaluateAlerts({ top3, news, nowDate = new Date(), persistState = true }) {
  const clock = getNyseClock(nowDate);
  const statePath = path.join(STATE_DIR, 'alerts_fired.json');
  const firedState = persistState ? readJson(statePath, { fired: {} }) : { fired: {} };
  const alerts = [];

  for (const pick of top3?.top3 || []) {
    const sym = pick.ticker;
    const lv = pick.setup_levels;
    if (lv) {
      if (pick.price >= lv.entry_trigger) {
        const id = `${sym.toLowerCase()}-breakout-${lv.entry_trigger}`;
        const alreadyFired = Boolean(firedState.fired[id]);
        if (!alreadyFired) firedState.fired[id] = clock.as_of;
        alerts.push({
          id, ticker: sym, type: 'BREAKOUT_TRIGGER', severity: 'SUCCESS',
          level: lv.entry_trigger, current_price: pick.price,
          status: 'TRIGGERED', is_new: !alreadyFired,
          triggered_at: firedState.fired[id],
          message: `#${pick.rank} ${sym} crossed ${pick.primary_pattern} trigger $${lv.entry_trigger.toFixed(2)} (current $${pick.price.toFixed(2)}, RVOL ${pick.rvol}x).`
        });
      }
      if (pick.price <= lv.invalidation_stop) {
        const id = `${sym.toLowerCase()}-stop-${lv.invalidation_stop}`;
        const alreadyFired = Boolean(firedState.fired[id]);
        if (!alreadyFired) firedState.fired[id] = clock.as_of;
        alerts.push({
          id, ticker: sym, type: 'STOP_BREACH', severity: 'DANGER',
          level: lv.invalidation_stop, current_price: pick.price,
          status: 'TRIGGERED', is_new: !alreadyFired,
          triggered_at: firedState.fired[id],
          message: `${sym} hit invalidation stop $${lv.invalidation_stop.toFixed(2)} (current $${pick.price.toFixed(2)}). Review setup immediately.`
        });
      }
    }

    // Critical SEC 8-K alert on Top 3
    const nItems = news?.tickers?.[sym]?.items || [];
    for (const item of nItems) {
      if (item.source === 'SEC_8K' && item.critical) {
        const id = `${sym.toLowerCase()}-8k-${item.id}`;
        const alreadyFired = Boolean(firedState.fired[id]);
        if (!alreadyFired) firedState.fired[id] = item.published_at || clock.as_of;
        alerts.push({
          id, ticker: sym, type: 'CRITICAL_8K_ALERT',
          severity: item.polarity >= 0 ? 'INFO' : 'WARNING',
          level: null, current_price: pick.price,
          status: 'TRIGGERED', is_new: !alreadyFired,
          triggered_at: item.published_at,
          message: `SEC 8-K (Item ${item.sec_items.join(', ')}) on ${sym}: ${item.title}`
        });
      }
    }
  }

  // Also alert on any hard-disqualified traps blocked today
  for (const trap of top3?.disqualified || []) {
    alerts.push({
      id: `trap-${trap.ticker.toLowerCase()}`,
      ticker: trap.ticker,
      type: 'SAFETY_BLOCK',
      severity: 'WARNING',
      level: null,
      current_price: trap.price,
      status: 'PROTECTED',
      is_new: false,
      triggered_at: clock.as_of,
      message: `Blocked ${trap.ticker} ($${trap.price.toFixed(2)}) from Top 3: ${trap.gate_failures[0] || 'High dilution/trap risk'}`
    });
  }

  if (persistState) writeJsonAtomic(statePath, firedState);
  return { as_of: clock.as_of, clock, active_alerts: alerts };
}

export function runAlertsScheduler(top3 = null, news = null) {
  const t3 = top3 || readJson(path.join(DATA_DIR, 'top3.json'), { top3: [], disqualified: [] });
  const nws = news || readJson(path.join(DATA_DIR, 'news.json'), { tickers: {} });
  const res = evaluateAlerts({ top3: t3, news: nws });
  writeJsonAtomic(path.join(DATA_DIR, 'clock.json'), res.clock);
  writeJsonAtomic(path.join(DATA_DIR, 'alerts.json'), res);
  return res;
}
