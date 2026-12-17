import { TradingPatternChart } from './chart.js';

const state = {
  health: null,
  strategy: 'swing', // 'swing' (Daily 1d) | 'daytrade' (Intraday 5m)
  swingPayload: null,
  daytradePayload: null,
  top3Payload: null,
  scannerPayload: null,
  alertsPayload: null,
  selectedTicker: null,
  selectedDetail: null,
  activeIntelTab: 'safety',
  activeScanTab: 'eligible',
  chart: null
};

const $ = (id) => document.getElementById(id);
const fmtUsd = (n) => (n == null ? '—' : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const fmtCompact = (n) => {
  if (n == null) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  return `${sign}$${abs.toLocaleString()}`;
};

function safetyPillHtml(verdict, score) {
  if (verdict === 'SAFE_CANDIDATE') return `<span class="pill pill-green">🛡 SAFE ${score}/100</span>`;
  if (verdict === 'MODERATE_CAUTION') return `<span class="pill pill-amber">⚠ CAUTION ${score}/100</span>`;
  return `<span class="pill pill-rose">🚫 ${verdict} ${score}/100</span>`;
}

function sentimentPillHtml(label, score) {
  if (label === 'BULLISH') return `<span class="pill pill-green">📰 Bullish (${score})</span>`;
  if (label === 'BEARISH') return `<span class="pill pill-rose">📰 Bearish (${score})</span>`;
  return `<span class="pill">📰 Neutral (${score})</span>`;
}

function scoreRingHtml(score) {
  const r = 25;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - Math.min(100, Math.max(0, score)) / 100);
  const color = score >= 80 ? '#10b981' : score >= 65 ? '#38bdf8' : '#f59e0b';
  return `
    <div class="score-ring">
      <svg viewBox="0 0 62 62">
        <circle cx="31" cy="31" r="${r}" fill="none" stroke="#1e2d4a" stroke-width="5"></circle>
        <circle cx="31" cy="31" r="${r}" fill="none" stroke="${color}" stroke-width="5"
          stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" stroke-linecap="round"></circle>
      </svg>
      <div class="score-ring-text">
        <span class="score-ring-num" style="color:${color}">${score}</span>
        <span class="score-ring-lbl">Score</span>
      </div>
    </div>
  `;
}

async function apiGet(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  return res.json();
}

async function apiPost(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function renderModeBanner(mode, asOf, secConfigured) {
  const el = $('modeBanner');
  if (!el) return;
  el.style.display = 'flex';
  if (mode === 'live') {
    el.style.background = 'rgba(16, 185, 129, 0.10)';
    el.style.border = '1px solid rgba(16, 185, 129, 0.35)';
    el.style.color = '#a7f3d0';
    const secNote = secConfigured
      ? 'SEC EDGAR 8-K/XBRL/424B5 audit ACTIVE'
      : 'SEC EDGAR filing audit optional (add sec_user_agent in config/app_config.json for 424B5/XBRL)';
    el.innerHTML = `
      <div><strong>🟢 LIVE MARKET DATA</strong> — Real NASDAQ/NYSE/AMEX $1–$10 scan + Yahoo Finance OHLCV & RSS • Updated <span class="mono">${(asOf || '').replace('T', ' ').slice(0, 19)} UTC</span></div>
      <div style="font-size:11.5px;opacity:0.9">${secNote}</div>
    `;
  } else {
    el.style.background = 'rgba(245, 158, 11, 0.12)';
    el.style.border = '1px solid rgba(245, 158, 11, 0.45)';
    el.style.color = '#fde68a';
    el.innerHTML = `
      <div><strong>⚠️ DEMO MODE (Synthetic Fixture Prices — Not Real Market Quotes)</strong> — Switch to Live Mode for real today's $1–$10 market prices.</div>
      <button class="btn btn-primary" style="padding:4px 12px;font-size:12px" id="switchToLiveBtn">Switch to Real Live Prices ▶</button>
    `;
    const btn = $('switchToLiveBtn');
    if (btn) btn.addEventListener('click', () => { $('scanModeSelect').value = 'live'; triggerScan(); });
  }
}

function renderClock(clock) {
  if (!clock) return;
  const el = $('clockPill');
  el.className = 'pill ' + (clock.is_open ? 'pill-green' : clock.market_state === 'PRE_MARKET' ? 'pill-amber' : 'pill-cyan');
  el.innerHTML = `<span class="dot ${clock.is_open ? 'dot-pulse' : ''}"></span> NYSE ${clock.market_state.replace('_', ' ')} • ${clock.eastern_time.slice(11)}`;
  el.title = clock.next_event;
}

function renderKpis() {
  const counts = state.top3Payload?.top3?.counts;
  const plan = state.top3Payload?.trade_plan;
  if (!counts) return;

  const modeBadge = state.top3Payload.mode === 'live' ? 'LIVE FEEDS' : 'DEMO FIXTURES';
  $('kpiStrip').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Liquid $1–$10 Scanned</div>
      <div class="kpi-val">${counts.liquid_sub10}</div>
      <div class="kpi-sub">From ${counts.total_scanned_exchange} screened • ${modeBadge}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Passed All Safety Gates</div>
      <div class="kpi-val" style="color:var(--cyan)">${counts.eligible_safe}</div>
      <div class="kpi-sub">Safety ≥ 70 • Bullish Pattern • R:R ≥ 1.8</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Top ${state.top3Payload?.top3?.top_n || 5} Picks Selected</div>
      <div class="kpi-val" style="color:var(--emerald)">${counts.top3_selected} / ${counts.top_n_target || 5}</div>
      <div class="kpi-sub">Safety-first highest composite setups</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Traps Hard-Blocked</div>
      <div class="kpi-val" style="color:var(--rose)">${counts.hard_disqualified_traps}</div>
      <div class="kpi-sub">424B5 dilution, delisting, splits & pumps</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Paper Allocation Ready</div>
      <div class="kpi-val">${fmtUsd(plan?.total_allocated_usd || 0)}</div>
      <div class="kpi-sub">Cash buffer kept: ${fmtUsd(plan?.cash_remaining_usd || 0)}</div>
    </div>
  `;
}

function renderTop3() {
  const top3 = state.top3Payload?.top3;
  if (!top3) return;
  $('regimeNote').textContent = top3.market_regime_note;

  const targetSlots = top3.top_n || 5;
  const picks = top3.top3 || [];
  // Show all found picks, plus at most 1 clean empty safety-gate card if fewer than targetSlots qualified
  const renderCount = picks.length >= targetSlots ? targetSlots : Math.max(1, picks.length + (picks.length < targetSlots ? 1 : 0));
  const cards = [];
  for (let slot = 0; slot < renderCount; slot++) {
    const p = picks[slot];
    if (!p) {
      const remaining = targetSlots - picks.length;
      cards.push(`
        <div class="podium-card empty-slot">
          <div style="font-size:28px">🛡️</div>
          <strong>${remaining} Open Slot${remaining > 1 ? 's' : ''} — Strict Safety Gate Active</strong>
          <p style="font-size:12px;color:var(--text-muted);max-width:270px">
            Only ${picks.length} of ${targetSlots} slots filled because remaining stocks failed dilution, trend, VWAP, or R:R safety gates. Cash is a position.
          </p>
        </div>
      `);
      continue;
    }

    const lv = p.setup_levels;
    const isSel = state.selectedTicker === p.ticker;
    const miniBar = (label, val, color) => `
      <div class="mini-bar-item">
        <div class="mini-bar-head"><span>${label}</span><span>${val}</span></div>
        <div class="mini-bar-track"><div class="mini-bar-fill" style="width:${val}%;background:${color}"></div></div>
      </div>
    `;

    cards.push(`
      <article class="podium-card ${isSel ? 'selected' : ''}" data-ticker="${p.ticker}">
        <div class="podium-top">
          <div>
            <div class="ticker-title">
              <span class="rank-badge rank-${p.rank}">#${p.rank}</span>
              <span class="ticker-sym">${p.ticker}</span>
              <span class="pill" style="padding:2px 7px;font-size:10.5px">${p.exchange}</span>
            </div>
            <div class="ticker-meta">${p.company_name} • ${p.sector}</div>
            <div class="price-block">
              <span class="price-main">$${p.price.toFixed(2)}</span>
              <span class="${p.change_pct >= 0 ? 'chg-pos' : 'chg-neg'}">${p.change_pct >= 0 ? '+' : ''}${p.change_pct.toFixed(2)}%</span>
              <span style="font-size:11.5px;color:var(--text-muted)" class="mono">RVOL ${p.rvol}x</span>
            </div>
          </div>
          ${scoreRingHtml(p.composite_score)}
        </div>

        <div class="badge-row">
          ${safetyPillHtml(p.safety_badge, p.scores.safety)}
          <span class="pill pill-cyan">📐 ${p.primary_pattern}</span>
          <span class="pill ${state.strategy === 'daytrade' ? 'pill-amber' : 'pill-violet'}">⏱ ${p.est_horizon || (state.strategy === 'daytrade' ? 'Same Day (<3:50 PM ET)' : '2–4 weeks')}</span>
          ${sentimentPillHtml(p.news_sentiment, p.scores.news)}
        </div>

        ${lv ? `
          <div class="levels-grid">
            <div class="lv-item"><span class="lv-lbl">Entry</span><span class="lv-val lv-entry">$${lv.entry_trigger.toFixed(2)}</span></div>
            <div class="lv-item"><span class="lv-lbl">Stop</span><span class="lv-val lv-stop">$${lv.invalidation_stop.toFixed(2)}</span></div>
            <div class="lv-item"><span class="lv-lbl">Target</span><span class="lv-val lv-target">$${lv.measured_target.toFixed(2)}</span></div>
            <div class="lv-item"><span class="lv-lbl">R:R</span><span class="lv-val lv-rr">${lv.risk_reward}x</span></div>
          </div>
        ` : ''}

        <div class="mini-bars">
          ${miniBar('Safety', p.scores.safety, '#10b981')}
          ${miniBar('Pattern', p.scores.pattern, '#38bdf8')}
          ${miniBar('Tech', p.scores.technical, '#a78bfa')}
          ${miniBar('News', p.scores.news, '#fbbf24')}
          ${miniBar('Fund', p.scores.fundamentals, '#2dd4bf')}
          ${miniBar('Flow', p.scores.smart_money, '#f472b6')}
        </div>

        <ul class="why-list">
          ${(p.why_selected || []).map((w) => `<li>${w}</li>`).join('')}
        </ul>

        <div class="invalidation-box">
          <strong>What invalidates this:</strong> ${(p.invalidation_risks || [])[0] || 'Close below stop-loss.'}
        </div>
      </article>
    `);
  }

  $('top3Podium').innerHTML = cards.join('');
  document.querySelectorAll('.podium-card[data-ticker]').forEach((el) => {
    el.addEventListener('click', () => selectTicker(el.dataset.ticker));
  });
}

function renderIntelTab() {
  const d = state.selectedDetail;
  const box = $('intelContent');
  if (!d) {
    box.innerHTML = '<div style="color:var(--text-muted)">Click any stock to inspect its safety audit, patterns, news/8-Ks, and SEC financials.</div>';
    return;
  }

  if (state.activeIntelTab === 'safety') {
    const s = d.safety;
    const hardHtml = (s.hard_flags || []).map((f) => `<div class="flag-item flag-hard"><strong>🚫 ${f.code}</strong><br>${f.detail}</div>`).join('');
    const cautionHtml = (s.caution_flags || []).map((f) => `<div class="flag-item flag-caution"><strong>⚠ ${f.code} (${f.deduction} pts)</strong><br>${f.detail}</div>`).join('');
    const cleanHtml = (!hardHtml && !cautionHtml)
      ? `<div class="flag-item flag-ok"><strong>✅ Clean Sub-$10 Safety Audit</strong><br>${s.summary}</div>` : '';

    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        ${safetyPillHtml(s.verdict, s.safety_score)}
        <span class="mono" style="font-size:12px;color:var(--text-secondary)">Dilution: <strong>${s.dilution_risk_level}</strong> • Vol: <strong>${s.volatility_risk_level}</strong></span>
      </div>
      <div class="stat-grid">
        <div class="stat-box"><div class="stat-k">Daily Dollar Vol</div><div class="stat-v">${fmtCompact(d.candidate.avg_dollar_vol_20d)}</div></div>
        <div class="stat-box"><div class="stat-k">Cash Runway</div><div class="stat-v">${d.fundamentals?.cash_runway_months === 'SELF_FUNDING' ? 'Self-Funding' : `${d.fundamentals?.cash_runway_months ?? 'N/A'} mo`}</div></div>
        <div class="stat-box"><div class="stat-k">Daily ATR Volatility</div><div class="stat-v">${d.technicals?.atr_pct?.toFixed(2) ?? '—'}%</div></div>
        <div class="stat-box"><div class="stat-k">YoY Share Dilution</div><div class="stat-v">${d.fundamentals?.share_dilution_yoy_pct != null ? `${d.fundamentals.share_dilution_yoy_pct}%` : '—'}</div></div>
      </div>
      ${hardHtml}${cautionHtml}${cleanHtml}
      <p style="font-size:11px;color:var(--text-muted);margin-top:8px">${s.summary}</p>
    `;
    return;
  }

  if (state.activeIntelTab === 'patterns') {
    const p = d.patterns;
    const t = d.technicals;
    const list = (p?.patterns || []).map((pat) => {
      const cls = pat.bias === 'BULLISH' ? 'flag-ok' : 'flag-hard';
      return `
        <div class="flag-item ${cls}">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <strong>${pat.bias === 'BULLISH' ? '📈' : '📉'} ${pat.name}</strong>
            <span class="mono">${pat.confidence}% conf • ${pat.category}</span>
          </div>
          <div style="font-size:11.5px;margin-top:4px;opacity:0.9">
            Status: <strong>${pat.status}</strong> • Vol Confirmed: <strong>${pat.volume_confirmed ? 'YES' : 'No'}</strong>
            ${pat.entry_trigger ? `<br>Entry $${pat.entry_trigger} • Stop $${pat.invalidation_stop} • Target $${pat.measured_target} (R:R ${pat.risk_reward}x)` : ''}
          </div>
        </div>
      `;
    }).join('');

    box.innerHTML = `
      <div class="stat-grid">
        <div class="stat-box"><div class="stat-k">Pattern Score</div><div class="stat-v">${p?.pattern_score ?? 0} / 100</div></div>
        <div class="stat-box"><div class="stat-k">Trend Regime</div><div class="stat-v" style="font-size:12px">${t?.trend_regime ?? '—'}</div></div>
        <div class="stat-box"><div class="stat-k">RSI (14)</div><div class="stat-v">${t?.rsi_14 ?? '—'}</div></div>
        <div class="stat-box"><div class="stat-k">ADX / OBV</div><div class="stat-v" style="font-size:12px">${t?.adx_14 ?? '—'} / ${t?.obv_trend ?? '—'}</div></div>
      </div>
      ${list || '<div class="flag-item">No strong chart or candlestick pattern detected on current bars.</div>'}
    `;
    return;
  }

  if (state.activeIntelTab === 'news') {
    const n = d.news;
    const items = (n?.items || []).map((it) => `
      <div class="news-item">
        <a class="news-title" href="${it.url || '#'}" target="_blank" rel="noopener noreferrer">${it.title}</a>
        <div class="news-meta">
          <span class="pill ${it.source === 'SEC_8K' ? 'pill-violet' : ''}" style="padding:1px 6px;font-size:10px">${it.source}${it.sec_items?.length ? ' ' + it.sec_items.join(',') : ''}</span>
          <span class="pill ${it.polarity >= 25 ? 'pill-green' : it.polarity <= -25 ? 'pill-rose' : ''}" style="padding:1px 6px;font-size:10px">Polarity ${it.polarity > 0 ? '+' : ''}${it.polarity}</span>
          ${(it.tags || []).map((tg) => `<span>#${tg}</span>`).join('')}
          <span>• ${(it.published_at || '').slice(0, 10)}</span>
        </div>
      </div>
    `).join('');

    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        ${sentimentPillHtml(n?.sentiment_label, n?.news_score ?? 50)}
        <span class="mono" style="font-size:12px">Raw Sentiment: ${n?.sentiment_raw > 0 ? '+' : ''}${n?.sentiment_raw ?? 0}</span>
      </div>
      ${items || '<div style="color:var(--text-muted)">No headlines or 8-K filings in the last 14 days.</div>'}
    `;
    return;
  }

  if (state.activeIntelTab === 'fundamentals') {
    const f = d.fundamentals || {};
    const sm = d.smart_money || {};
    const buys = (sm.form4_summary?.buyers || []).map((b) => `<div class="flag-item flag-ok">Form 4 Code P Buy: <strong>${b.insider}</strong> — ${fmtUsd(b.usd)} (${b.shares.toLocaleString()} sh) on ${b.date}</div>`).join('');
    const ptrs = (sm.congress_ptr_hits || []).map((c) => `<div class="flag-item flag-caution">House PTR (${c.delay_days}d delay): <strong>${c.member}</strong> ${c.action} ${c.range} (traded ${c.trade_date}, filed ${c.filed_date})</div>`).join('');

    box.innerHTML = `
      <div class="stat-grid">
        <div class="stat-box"><div class="stat-k">Revenue TTM</div><div class="stat-v">${fmtCompact(f.revenue_ttm)}</div></div>
        <div class="stat-box"><div class="stat-k">Rev Growth YoY</div><div class="stat-v">${f.revenue_growth_yoy != null ? `${f.revenue_growth_yoy}%` : '—'}</div></div>
        <div class="stat-box"><div class="stat-k">Cash & Equiv</div><div class="stat-v">${fmtCompact(f.cash_and_equivalents)}</div></div>
        <div class="stat-box"><div class="stat-k">Total Debt</div><div class="stat-v">${fmtCompact(f.total_debt)}</div></div>
        <div class="stat-box"><div class="stat-k">Operating Cash Flow</div><div class="stat-v">${fmtCompact(f.operating_cash_flow_ttm)}</div></div>
        <div class="stat-box"><div class="stat-k">Operating Margin</div><div class="stat-v">${f.operating_margin_pct != null ? `${f.operating_margin_pct}%` : '—'}</div></div>
      </div>
      <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:10px">
        Latest SEC period end: <strong class="mono">${f.latest_period_end || 'N/A'}</strong>
        ${f.filing_url ? ` • <a href="${f.filing_url}" target="_blank" rel="noopener">View on SEC EDGAR ↗</a>` : ''}
      </div>
      <h4 style="font-size:12px;text-transform:uppercase;color:var(--text-muted);margin:10px 0 6px">Smart Money Flow (Score ${sm.smart_money_score ?? 50}/100)</h4>
      ${buys}${ptrs}
      <div class="flag-item">${sm.institutional_13f_note || 'No recent institutional 13F update.'}</div>
      <p style="font-size:11px;color:var(--text-muted)">${sm.disclosure_note || ''}</p>
    `;
  }
}

async function selectTicker(sym) {
  state.selectedTicker = sym;
  renderTop3();
  renderScannerTable();

  try {
    const tfParam = state.strategy === 'daytrade' ? '?tf=5m' : '?tf=1d';
    const detail = await apiGet(`/api/ticker/${encodeURIComponent(sym)}${tfParam}`);
    state.selectedDetail = detail;
    const tfTag = detail.timeframe === '5m' ? '5m Intraday + VWAP' : 'Daily 1d';
    $('chartTitle').textContent = `${detail.ticker} — $${detail.candidate.price.toFixed(2)}`;
    $('chartSubtitle').textContent = `${detail.candidate.company_name} (${detail.candidate.exchange}) • ${tfTag} • ${detail.patterns?.primary_setup || 'Scanning'}`;

    const primary = detail.patterns?.primary_pattern_obj;
    const setupLevels = primary && primary.bias === 'BULLISH' ? {
      entry_trigger: primary.entry_trigger,
      invalidation_stop: primary.invalidation_stop,
      measured_target: primary.measured_target
    } : null;

    state.chart.setData({ chart: detail.chart, patterns: detail.patterns, setupLevels });
    renderIntelTab();
  } catch (err) {
    console.error(err);
  }
}

function renderRiskPlan(plan) {
  if (!plan) return;
  const passCnt = (plan.plans || []).filter((p) => p.verdict === 'PASS').length;
  $('riskSummaryPill').className = `pill ${passCnt > 0 ? 'pill-green' : 'pill-amber'}`;
  $('riskSummaryPill').textContent = `${passCnt} PASS • Cash Left ${fmtUsd(plan.cash_remaining_usd)} (Buffer ${fmtUsd(plan.cash_buffer_usd)})`;

  const rows = (plan.plans || []).map((p) => `
    <tr onclick="window.__selectTicker('${p.ticker}')">
      <td class="mono"><strong>#${p.rank} ${p.ticker}</strong></td>
      <td><span class="pill ${p.verdict === 'PASS' ? 'pill-green' : 'pill-rose'}" style="padding:2px 8px;font-size:11px">${p.verdict}</span></td>
      <td><span class="pill ${state.strategy === 'daytrade' ? 'pill-amber' : 'pill-violet'}" style="padding:2px 7px;font-size:10.5px">${p.est_horizon || (state.strategy === 'daytrade' ? 'Same Day' : '2–4 weeks')}</span></td>
      <td class="mono">${p.shares}</td>
      <td class="mono">$${p.entry_price.toFixed(2)}</td>
      <td class="mono" style="color:var(--rose)">$${p.stop_loss.toFixed(2)}</td>
      <td class="mono" style="color:var(--emerald)">$${p.take_profit.toFixed(2)}</td>
      <td class="mono">${fmtUsd(p.position_usd)} (${p.position_pct}%)</td>
      <td class="mono" style="color:var(--rose)">-${fmtUsd(p.max_loss_usd)} (${p.max_loss_pct}%)</td>
      <td class="mono" style="color:var(--emerald)">+${fmtUsd(p.potential_gain_usd)} (${p.risk_reward}x)</td>
      <td style="font-size:11px;color:var(--text-muted)">${p.block_reasons.length ? p.block_reasons.join('; ') : `fp:${p.order_fingerprint}`}</td>
    </tr>
  `).join('');

  $('riskPlanTable').innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Pick</th><th>Gate</th><th>Est. Horizon</th><th>Shares</th><th>Entry</th><th>Stop</th><th>Target</th>
          <th>Position</th><th>Max Risk</th><th>Target Gain</th><th>Audit / Reason</th>
        </tr>
      </thead>
      <tbody>${rows || '<tr><td colspan="11" style="color:var(--text-muted)">No eligible Top-3 setups to size in this mode.</td></tr>'}</tbody>
    </table>
  `;
}

function renderScannerTable() {
  const sp = state.scannerPayload;
  if (!sp) return;
  $('cntEligible').textContent = sp.eligible.length;
  $('cntDisq').textContent = sp.disqualified.length;

  const q = ($('searchInput').value || '').trim().toLowerCase();
  const sec = $('sectorFilter').value;
  const minSafe = Number($('minSafetyFilter').value || 0);

  const list = (state.activeScanTab === 'eligible' ? sp.eligible : sp.disqualified).filter((r) => {
    if (q && !r.ticker.toLowerCase().includes(q) && !(r.primary_pattern || '').toLowerCase().includes(q) && !r.company_name.toLowerCase().includes(q)) return false;
    if (sec !== 'ALL' && r.sector !== sec) return false;
    if (state.activeScanTab === 'eligible' && (r.scores?.safety ?? 0) < minSafe) return false;
    return true;
  });

  const rows = list.map((r) => `
    <tr class="${state.selectedTicker === r.ticker ? 'row-selected' : ''}" data-row-ticker="${r.ticker}">
      <td>
        <strong class="mono">${r.rank ? `#${r.rank} ` : ''}${r.ticker}</strong>
        <div style="font-size:11px;color:var(--text-muted)">${r.company_name}</div>
      </td>
      <td class="mono">
        <strong>$${r.price.toFixed(2)}</strong>
        <div class="${r.change_pct >= 0 ? 'chg-pos' : 'chg-neg'}" style="font-size:11px">${r.change_pct >= 0 ? '+' : ''}${r.change_pct.toFixed(2)}%</div>
      </td>
      <td class="mono"><strong>${r.composite_score}</strong></td>
      <td>${safetyPillHtml(r.safety_badge, r.scores.safety)}</td>
      <td>
        <div>${r.primary_pattern}</div>
        <div style="font-size:11px;color:var(--text-muted)">Candle: ${r.candlestick_signal} • Pattern ${r.scores.pattern}</div>
      </td>
      <td>${sentimentPillHtml(r.news_sentiment, r.scores.news)}</td>
      <td class="mono">${r.rvol}x<div style="font-size:11px;color:var(--text-muted)">${fmtCompact(r.avg_dollar_vol_20d)}</div></td>
      <td style="font-size:11.5px;max-width:260px;color:${r.gate_failures.length ? '#fda4af' : '#6ee7b7'}">
        ${r.gate_failures.length ? r.gate_failures[0] : 'Passed all safety, liquidity & pattern gates'}
      </td>
    </tr>
  `).join('');

  $('scannerTableWrap').innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Stock</th><th>Price</th><th>Score</th><th>Safety Audit</th>
          <th>Primary Pattern</th><th>News / 8-K</th><th>RVOL / $Vol</th><th>Gate Status</th>
        </tr>
      </thead>
      <tbody>${rows || '<tr><td colspan="8" style="color:var(--text-muted);text-align:center;padding:24px">No stocks match the current filter.</td></tr>'}</tbody>
    </table>
  `;

  document.querySelectorAll('tr[data-row-ticker]').forEach((tr) => {
    tr.addEventListener('click', () => selectTicker(tr.dataset.rowTicker));
  });
}

function renderAlerts() {
  const list = state.alertsPayload?.active_alerts || [];
  $('alertsCount').textContent = list.length;
  $('alertsBody').innerHTML = list.map((a) => {
    const cls = a.severity === 'SUCCESS' ? 'flag-ok' : a.severity === 'DANGER' ? 'flag-hard' : a.severity === 'WARNING' ? 'flag-caution' : '';
    return `
      <div class="flag-item ${cls}" style="cursor:pointer" onclick="window.__selectTicker('${a.ticker}')">
        <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:4px">
          <strong>${a.type.replace(/_/g, ' ')} • ${a.ticker}</strong>
          <span class="mono">${(a.triggered_at || '').slice(0, 10)}</span>
        </div>
        <div>${a.message}</div>
      </div>
    `;
  }).join('') || '<div style="color:var(--text-muted)">No active alerts yet.</div>';
}

function populateSectors() {
  const all = [...(state.scannerPayload?.eligible || []), ...(state.scannerPayload?.disqualified || [])];
  const sectors = [...new Set(all.map((r) => r.sector).filter(Boolean))].sort();
  const sel = $('sectorFilter');
  const prev = sel.value;
  sel.innerHTML = '<option value="ALL">All Sectors</option>' + sectors.map((s) => `<option value="${s}">${s}</option>`).join('');
  if (sectors.includes(prev)) sel.value = prev;
}

function applyActiveStrategy() {
  const isDay = state.strategy === 'daytrade';
  $('stratSwingBtn').className = `strategy-btn ${!isDay ? 'active-swing' : ''}`;
  $('stratDayBtn').className = `strategy-btn ${isDay ? 'active-day' : ''}`;
  $('daytradeNotice').classList.toggle('active', isDay);
  $('refreshDayBtn').style.display = isDay ? 'inline-flex' : 'none';
  $('podiumHeading').textContent = isDay
    ? '⚡ Optional Top 5 Intraday $1–$10 Day-Trade Setups (5m)'
    : '🏆 Top 5 Risk-Filtered $1–$10 Swing Setups (Daily)';
  $('strategyMeta').textContent = isDay
    ? '5m intraday candles • ORB 30m, VWAP Reclaim, 5m Bull Flag, PDH Break • Same-day exit'
    : 'Daily candlestick patterns • Hold 1–6 weeks (1–3 mos for Cup & Handle)';

  const active = isDay && state.daytradePayload ? state.daytradePayload : state.swingPayload;
  state.top3Payload = active;

  if (isDay && state.daytradePayload?.top3) {
    const dt = state.daytradePayload.top3;
    state.scannerPayload = {
      as_of: dt.as_of,
      counts: dt.counts,
      eligible: [...(dt.top3 || []), ...(dt.runner_ups || [])],
      disqualified: dt.disqualified || []
    };
  } else if (state.swingScannerPayload) {
    state.scannerPayload = state.swingScannerPayload;
  }

  renderKpis();
  renderTop3();
  renderRiskPlan(state.top3Payload?.trade_plan);
  populateSectors();
  renderScannerTable();

  const firstSym = state.top3Payload?.top3?.top3?.[0]?.ticker || state.scannerPayload?.eligible?.[0]?.ticker;
  if (firstSym) selectTicker(firstSym);
}

async function loadAllData() {
  const [health, swingPayload, swingScanner, alertsPayload, daytradePayload] = await Promise.all([
    apiGet('/api/health'),
    apiGet('/api/top3'),
    apiGet('/api/scanner'),
    apiGet('/api/alerts'),
    apiGet('/api/daytrade').catch(() => null)
  ]);
  state.health = health;
  state.swingPayload = swingPayload;
  state.swingScannerPayload = swingScanner;
  state.daytradePayload = daytradePayload;
  state.alertsPayload = alertsPayload;

  $('scanModeSelect').value = swingPayload.mode || 'live';
  renderModeBanner(swingPayload.mode, swingPayload.top3?.as_of, health.sec_user_agent_configured);
  if (health.sec_user_agent_configured && $('secSetupWrap')) {
    $('secSetupWrap').innerHTML = '<span class="pill pill-green">✓ SEC EDGAR 8-K / XBRL / 424B5 Active</span>';
  }
  renderClock(health.clock);
  renderAlerts();
  applyActiveStrategy();
}

async function refreshDayTradeOnly() {
  const btn = $('refreshDayBtn');
  btn.disabled = true;
  btn.textContent = 'Refreshing 5m...';
  try {
    const mode = $('scanModeSelect').value;
    const res = await apiPost(`/api/daytrade/run?mode=${encodeURIComponent(mode)}`, { mode });
    state.daytradePayload = { mode: res.mode, top3: res.top3, trade_plan: res.trade_plan };
    applyActiveStrategy();
  } catch (err) {
    alert(`Intraday refresh error: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '⚡ Refresh 5m Intraday';
  }
}

async function triggerScan() {
  const mode = $('scanModeSelect').value;
  const limit = Number($('scanDepthSelect')?.value || 100);
  const rawTickers = ($('customTickersInput')?.value || '').trim();
  const watchlist = rawTickers
    ? rawTickers.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean)
    : [];

  const btn = $('runScanBtn');
  btn.disabled = true;
  btn.textContent = mode === 'live' ? 'Scanning Live Market...' : 'Running Scan...';
  $('progressWrap').classList.add('active');
  $('progressLabel').textContent = mode === 'live'
    ? (watchlist.length
      ? `Fetching live Yahoo Finance + SEC data for ${watchlist.join(', ')}...`
      : `Scanning ~7,300 US stocks -> deep analyzing Top ${limit} live $1–$10 equities...`)
    : 'Running 10-stage pipeline on Demo fixtures...';
  $('progressFill').style.width = '20%';
  $('progressPct').textContent = '20%';

  const poller = setInterval(async () => {
    try {
      const h = await apiGet('/api/health');
      if (h.scan_state?.running) {
        const pct = Math.max(10, Math.round((h.scan_state.step / Math.max(1, h.scan_state.total)) * 100));
        $('progressLabel').textContent = `[${h.scan_state.step}/${h.scan_state.total}] ${h.scan_state.label}`;
        $('progressFill').style.width = `${pct}%`;
        $('progressPct').textContent = `${pct}%`;
      }
    } catch { /* ignore */ }
  }, 450);

  try {
    await apiPost(`/api/scan/run?mode=${encodeURIComponent(mode)}&limit=${limit}`, { mode, limit, watchlist });
    $('progressFill').style.width = '100%';
    $('progressPct').textContent = '100%';
    $('progressLabel').textContent = 'Scan complete! Refreshing Top-3 leaderboard...';
    state.selectedTicker = null;
    await loadAllData();
  } catch (err) {
    alert(`Scan notice: ${err.message}`);
  } finally {
    clearInterval(poller);
    setTimeout(() => $('progressWrap').classList.remove('active'), 700);
    btn.disabled = false;
    btn.textContent = mode === 'live' ? '▶ Run Live Scan' : '▶ Run Demo Scan';
  }
}

async function saveSecUa() {
  const input = $('secUaInput');
  const val = (input?.value || '').trim();
  if (!val) return alert('Enter your name and email, e.g. "Alex Smith alex@gmail.com"');
  try {
    await apiPost('/api/config/sec', { sec_user_agent: val });
    $('secSetupWrap').innerHTML = '<span class="pill pill-green">✓ SEC EDGAR Active — Running Live Scan...</span>';
    $('scanModeSelect').value = 'live';
    await triggerScan();
  } catch (err) {
    alert(err.message);
  }
}

async function recalcRisk() {
  const budget = Number($('inBudget').value || 5000);
  const riskPct = Number($('inRiskPct').value || 1.5);
  const cashBuf = Number($('inCashBuf').value || 20);
  const posCap = Number($('inPosCap').value || 20);
  $('lblBudget').textContent = fmtUsd(budget);
  $('lblRisk').textContent = `${riskPct}%`;
  $('lblBuffer').textContent = `${cashBuf}%`;
  $('lblPosCap').textContent = `${posCap}%`;

  const plan = await apiPost('/api/risk/calculate', {
    strategy: state.strategy,
    account_budget_usd: budget,
    max_risk_per_trade_pct: riskPct,
    cash_buffer_pct: cashBuf,
    max_position_pct: posCap,
    persist: true
  });
  if (state.strategy === 'daytrade' && state.daytradePayload) state.daytradePayload.trade_plan = plan;
  else if (state.swingPayload) state.swingPayload.trade_plan = plan;
  state.top3Payload.trade_plan = plan;
  renderRiskPlan(plan);
  renderKpis();
}

function initEvents() {
  window.__selectTicker = (sym) => {
    closeDrawer();
    selectTicker(sym);
  };

  $('runScanBtn').addEventListener('click', triggerScan);
  $('recalcRiskBtn').addEventListener('click', recalcRisk);
  if ($('refreshDayBtn')) $('refreshDayBtn').addEventListener('click', refreshDayTradeOnly);
  document.querySelectorAll('.strategy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.strategy = btn.dataset.strategy;
      if (state.strategy === 'daytrade' && !state.daytradePayload) {
        await refreshDayTradeOnly();
      } else {
        applyActiveStrategy();
      }
    });
  });
  if ($('saveSecUaBtn')) $('saveSecUaBtn').addEventListener('click', saveSecUa);
  if ($('customTickersInput')) {
    $('customTickersInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { $('scanModeSelect').value = 'live'; triggerScan(); }
    });
  }
  let autoTimer = null;
  if ($('autoRefreshToggle')) {
    $('autoRefreshToggle').addEventListener('change', (e) => {
      if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
      if (e.target.checked) {
        autoTimer = setInterval(() => {
          if ($('scanModeSelect').value === 'live' && !$('runScanBtn').disabled) triggerScan();
        }, 5 * 60 * 1000);
      }
    });
  }

  // Chart toggles
  document.querySelectorAll('.chip-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.classList.toggle('active');
      state.chart.setOptions({ [btn.dataset.opt]: btn.classList.contains('active') });
    });
  });
  $('barCountSelect').addEventListener('change', (e) => {
    state.chart.setOptions({ barCount: Number(e.target.value) });
  });

  // Intelligence tabs
  document.querySelectorAll('#intelTabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#intelTabs .tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.activeIntelTab = btn.dataset.tab;
      renderIntelTab();
    });
  });

  // Scanner tabs & filters
  document.querySelectorAll('#scannerTabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#scannerTabs .tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.activeScanTab = btn.dataset.scanTab;
      renderScannerTable();
    });
  });
  ['searchInput', 'sectorFilter', 'minSafetyFilter'].forEach((id) => {
    $(id).addEventListener('input', renderScannerTable);
    $(id).addEventListener('change', renderScannerTable);
  });

  // Alerts drawer
  const openDrawer = () => { $('drawerBackdrop').classList.add('open'); $('alertsDrawer').classList.add('open'); };
  const closeDrawer = () => { $('drawerBackdrop').classList.remove('open'); $('alertsDrawer').classList.remove('open'); };
  $('alertsBtn').addEventListener('click', openDrawer);
  $('closeDrawerBtn').addEventListener('click', closeDrawer);
  $('drawerBackdrop').addEventListener('click', closeDrawer);
}

// Boot
state.chart = new TradingPatternChart($('priceChartCanvas'), $('crosshairReadout'));
initEvents();
loadAllData().catch((err) => console.error('Initial load error:', err));
