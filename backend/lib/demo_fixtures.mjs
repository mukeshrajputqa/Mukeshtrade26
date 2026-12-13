// Deterministic, realistic $1-$10 equity fixtures for Demo/Offline mode & tests.
// Every ticker gets 220 authentic trading bars shaped into true chart structures
// so the REAL indicator, pattern, news, fundamental, safety, ranker, and risk
// engines compute every score dynamically (zero hardcoded scores!).

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function getTradingDates(count = 220, endIso = '2026-12-11') {
  const holidays = new Set([
    '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
    '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25'
  ]);
  const dates = [];
  const d = new Date(`${endIso}T12:00:00Z`);
  while (dates.length < count) {
    const dow = d.getUTCDay();
    const iso = d.toISOString().slice(0, 10);
    if (dow !== 0 && dow !== 6 && !holidays.has(iso)) {
      dates.push(iso);
    }
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return dates.reverse();
}

function buildCandles(dates, closeSeries, volSeries, seed = 42, lastCandleType = 'bull_engulf') {
  const rand = seededRand(seed);
  const bars = [];
  for (let i = 0; i < dates.length; i++) {
    const close = Number(closeSeries[i].toFixed(2));
    const prev = i > 0 ? closeSeries[i - 1] : close * 0.995;
    let open = Number((prev * (1 + (rand() - 0.5) * 0.012)).toFixed(2));
    const spread = Math.max(0.03, close * (0.012 + rand() * 0.016));
    let high = Number((Math.max(open, close) + spread * (0.4 + rand() * 0.6)).toFixed(2));
    let low = Number((Math.min(open, close) - spread * (0.4 + rand() * 0.6)).toFixed(2));
    let volume = Math.round(volSeries[i]);

    // Craft exact realistic candlestick signature on final 2 bars
    if (i === dates.length - 2 && lastCandleType === 'bull_engulf') {
      open = Number((close * 1.014).toFixed(2));
      high = Number((open * 1.006).toFixed(2));
      low = Number((close * 0.992).toFixed(2));
    } else if (i === dates.length - 1 && lastCandleType === 'bull_engulf') {
      const prevBar = bars[i - 1];
      open = Number((prevBar.close * 0.995).toFixed(2));
      high = Number((close * 1.007).toFixed(2));
      low = Number((open * 0.993).toFixed(2));
      volume = Math.round(volSeries[i] * 1.15);
    } else if (i === dates.length - 1 && lastCandleType === 'hammer') {
      open = Number((close * 0.994).toFixed(2));
      high = Number((close * 1.004).toFixed(2));
      low = Number((open * 0.955).toFixed(2));
    } else if (i === dates.length - 1 && lastCandleType === 'shooting_star') {
      open = Number((close * 1.006).toFixed(2));
      high = Number((open * 1.065).toFixed(2));
      low = Number((close * 0.996).toFixed(2));
    }

    if (low > Math.min(open, close)) low = Math.min(open, close);
    if (high < Math.max(open, close)) high = Math.max(open, close);
    bars.push({ time: dates[i], open, high, low, close, volume });
  }
  return bars;
}

// Helper to interpolate anchor points smoothly with gentle noise
function curveFromAnchors(length, anchors, noiseAmp, seed) {
  const rand = seededRand(seed);
  const out = new Array(length);
  for (let seg = 0; seg < anchors.length - 1; seg++) {
    const [i0, p0] = anchors[seg];
    const [i1, p1] = anchors[seg + 1];
    for (let i = i0; i <= i1; i++) {
      const t = i1 === i0 ? 0 : (i - i0) / (i1 - i0);
      const base = p0 + (p1 - p0) * t;
      const noise = (i === i0 || i === i1 || i >= length - 3) ? 0 : (rand() - 0.5) * 2 * noiseAmp * base;
      out[i] = Math.max(0.5, base + noise);
    }
  }
  return out;
}

function makeVol(length, baseVol, spikes = [], quietRange = null, seed = 9) {
  const rand = seededRand(seed);
  const vols = [];
  for (let i = 0; i < length; i++) {
    let v = baseVol * (0.78 + rand() * 0.44);
    if (quietRange && i >= quietRange[0] && i <= quietRange[1]) {
      v *= 0.52;
    }
    for (const [s, e, mult] of spikes) {
      if (i >= s && i <= e) v *= mult;
    }
    vols.push(v);
  }
  return vols;
}

export function getDemoDataset() {
  const dates = getTradingDates(220, '2026-12-11');
  const N = dates.length; // 220 (indices 0..219)

  // 1. SOFI — Ascending Triangle Breakout + Bullish Engulfing ($7.84) — SAFE
  const sofiClose = curveFromAnchors(N, [
    [0, 5.10], [60, 5.95], [110, 6.40], [150, 7.10],
    [168, 7.72], [180, 6.88], [194, 7.74], [206, 7.28], [216, 7.66], [218, 7.62], [219, 7.88]
  ], 0.008, 101);
  const sofiVol = makeVol(N, 22000000, [[217, 219, 1.75]], [203, 215], 102);

  // 2. RKLB — Bull Flag Breakout after strong flagpole ($8.42) — SAFE
  const rklbClose = curveFromAnchors(N, [
    [0, 4.35], [70, 5.20], [130, 5.95], [175, 6.40],
    [196, 6.60], [208, 8.28], [212, 8.05], [215, 7.92], [218, 8.12], [219, 8.46]
  ], 0.007, 201);
  const rklbVol = makeVol(N, 14500000, [[197, 208, 1.85], [219, 219, 1.95]], [209, 217], 202);

  // 3. NU — Cup & Handle Breakout ($9.18) — SAFE
  const nuClose = curveFromAnchors(N, [
    [0, 6.80], [90, 7.90], [130, 9.05], [150, 7.85],
    [168, 7.35], [182, 7.45], [202, 8.98], [210, 8.58], [217, 8.85], [218, 8.88], [219, 9.22]
  ], 0.006, 301);
  const nuVol = makeVol(N, 29000000, [[218, 219, 1.65]], [204, 216], 302);

  // 4. GRAB — Double Bottom (W-Pattern) Neckline Breakout ($4.86) — SAFE
  const grabClose = curveFromAnchors(N, [
    [0, 3.60], [80, 4.25], [140, 4.55], [162, 3.82],
    [182, 4.58], [198, 3.86], [214, 4.52], [218, 4.60], [219, 4.86]
  ], 0.008, 401);
  const grabVol = makeVol(N, 18500000, [[218, 219, 1.7]], [204, 215], 402);

  // 5. BTG — Volatility Contraction Pattern (VCP) + Squeeze ($3.64) — SAFE
  const btgClose = curveFromAnchors(N, [
    [0, 2.55], [90, 3.05], [145, 3.60], [160, 2.95],
    [176, 3.55], [188, 3.22], [202, 3.56], [210, 3.41], [217, 3.53], [218, 3.51], [219, 3.66]
  ], 0.005, 501);
  const btgVol = makeVol(N, 12200000, [[219, 219, 1.8]], [204, 217], 502);

  // 6. ACHR — Resistance Breakout + Retest + Hammer ($6.15) — MODERATE/SAFE
  const achrClose = curveFromAnchors(N, [
    [0, 3.40], [90, 4.10], [140, 5.85], [165, 5.10],
    [188, 5.82], [202, 5.45], [212, 6.28], [216, 5.90], [218, 5.92], [219, 6.15]
  ], 0.009, 601);
  const achrVol = makeVol(N, 16000000, [[211, 213, 1.9], [219, 219, 1.45]], [214, 218], 602);

  // 7. NOK — Golden Cross + Consolidation ($4.92) — SAFE
  const nokClose = curveFromAnchors(N, [
    [0, 4.65], [80, 4.30], [140, 4.05], [175, 4.45],
    [200, 4.72], [212, 4.80], [218, 4.82], [219, 4.92]
  ], 0.005, 701);
  const nokVol = makeVol(N, 15000000, [[219, 219, 1.35]], [206, 216], 702);

  // 8. UEC — Ascending Base but Active S-3 Shelf + Moderate Volatility ($6.78) — CAUTION
  const uecClose = curveFromAnchors(N, [
    [0, 4.80], [100, 5.60], [155, 6.72], [172, 5.70],
    [192, 6.70], [206, 6.18], [218, 6.62], [219, 6.78]
  ], 0.015, 801);
  const uecVol = makeVol(N, 6200000, [[219, 219, 1.4]], null, 802);

  // 9. PLUG — DISQUALIFIED: Fresh 424B5 ATM Offering + Cash Cliff ($2.34)
  const plugClose = curveFromAnchors(N, [
    [0, 3.80], [90, 3.10], [150, 2.65], [190, 2.20], [212, 2.52], [218, 2.40], [219, 2.34]
  ], 0.018, 901);
  const plugVol = makeVol(N, 31000000, [[215, 219, 1.6]], null, 902);

  // 10. CHPT — DISQUALIFIED: 8-K Item 3.01 Nasdaq Delisting Notice ($1.18)
  const chptClose = curveFromAnchors(N, [
    [0, 2.45], [90, 1.95], [150, 1.60], [195, 1.32], [215, 1.21], [219, 1.18]
  ], 0.016, 1001);
  const chptVol = makeVol(N, 11000000, [], null, 1002);

  // 11. BBAI — DISQUALIFIED: Parabolic +96% 5-Day Pump-and-Dump Spike ($5.42)
  const bbaiClose = curveFromAnchors(N, [
    [0, 1.90], [100, 2.15], [180, 2.45], [214, 2.76], [216, 3.85], [217, 4.75], [218, 5.55], [219, 5.42]
  ], 0.025, 1101);
  const bbaiVol = makeVol(N, 9000000, [[214, 219, 4.5]], null, 1102);

  // 12. LCID — DISQUALIFIED: Recent Reverse Split + Heavy YoY Dilution ($2.95)
  const lcidClose = curveFromAnchors(N, [
    [0, 4.10], [100, 3.55], [160, 3.20], [200, 3.05], [218, 2.98], [219, 2.95]
  ], 0.014, 1201);
  const lcidVol = makeVol(N, 26000000, [], null, 1202);

  // 13. SNAP — Bearish Failed Breakout / Bull Trap ($8.95) — Penalized by Pattern Engine
  const snapClose = curveFromAnchors(N, [
    [0, 9.80], [90, 9.40], [150, 9.10], [195, 9.55], [214, 9.60], [216, 9.92], [217, 9.45], [218, 9.12], [219, 8.95]
  ], 0.011, 1301);
  const snapVol = makeVol(N, 19500000, [[216, 219, 2.1]], null, 1302);

  const tickers = [
    {
      ticker: 'SOFI', cik: '0001818874', company_name: 'SoFi Technologies, Inc.',
      exchange: 'NASDAQ', sector: 'Financial Services', market_cap: 8420000000, float_shares: 985000000,
      bars: buildCandles(dates, sofiClose, sofiVol, 103, 'bull_engulf'),
      fundamentals: {
        latest_period_end: '2026-09-30', latest_filing_date: '2026-11-04',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001818874&type=10-Q',
        xbrl_lag_warning: false, q4_derived: false,
        revenue_ttm: 2680000000, revenue_growth_yoy: 27.4, gross_margin_pct: null,
        operating_margin_pct: 14.8, net_margin_pct: 10.2, eps_diluted_ttm: 0.26,
        cash_and_equivalents: 3180000000, total_debt: 2350000000, current_ratio: 1.88,
        operating_cash_flow_ttm: 435000000, share_dilution_yoy_pct: 2.8, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: '8-K', date: '2026-12-09', items: ['1.01'], title: 'Form 8-K — Strategic Bank-Tech Platform Agreement ($180M Multi-Year)' },
        { form: '10-Q', date: '2026-11-04', items: [], title: 'Quarterly Report for period ended 2026-09-30' }
      ],
      news: [
        { source: 'SEC_8K', sec_items: ['1.01'], title: 'SoFi signs $180M multi-year Galileo core banking partnership with regional bank consortium', published_at: '2026-12-09T14:20:00Z', url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001818874&type=8-K' },
        { source: 'YAHOO_RSS', sec_items: [], title: 'SoFi Technologies upgraded to Outperform with $10.50 price target on strong deposit growth', published_at: '2026-12-10T13:10:00Z', url: 'https://finance.yahoo.com/quote/SOFI/news' },
        { source: 'YAHOO_RSS', sec_items: [], title: 'SoFi raises FY2026 GAAP profitability guidance after Q3 earnings beat', published_at: '2026-12-06T16:00:00Z', url: 'https://finance.yahoo.com/quote/SOFI/news' }
      ],
      smart_money: {
        form4_buys: [{ insider: 'Anthony Noto (CEO)', code: 'P', shares: 45000, usd: 335000, date: '2026-11-26' }, { insider: 'Director M. Harvey', code: 'P', shares: 15000, usd: 112000, date: '2026-12-02' }],
        form4_sells: [],
        institutional_13f_note: '3 tracked funds increased stakes as of 2026-09-30 (filed 2026-11-14, 45d lag).',
        congress_ptr_hits: []
      },
      reverse_split_180d: false, earnings_in_3d: false
    },
    {
      ticker: 'RKLB', cik: '0001819994', company_name: 'Rocket Lab USA, Inc.',
      exchange: 'NASDAQ', sector: 'Industrials', market_cap: 4210000000, float_shares: 430000000,
      bars: buildCandles(dates, rklbClose, rklbVol, 203, 'bull_engulf'),
      fundamentals: {
        latest_period_end: '2026-09-30', latest_filing_date: '2026-11-12',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001819994&type=10-Q',
        xbrl_lag_warning: false, q4_derived: false,
        revenue_ttm: 462000000, revenue_growth_yoy: 48.2, gross_margin_pct: 31.4,
        operating_margin_pct: -8.5, net_margin_pct: -9.8, eps_diluted_ttm: -0.09,
        cash_and_equivalents: 615000000, total_debt: 380000000, current_ratio: 2.65,
        operating_cash_flow_ttm: -92000000, share_dilution_yoy_pct: 4.1, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: '8-K', date: '2026-12-10', items: ['1.01', '8.01'], title: 'Form 8-K — $145M Multi-Launch Electron & Space Systems Contract Award' },
        { form: '10-Q', date: '2026-11-12', items: [], title: 'Quarterly Report for period ended 2026-09-30' }
      ],
      news: [
        { source: 'SEC_8K', sec_items: ['1.01'], title: 'Rocket Lab awarded $145M contract win for 10 dedicated Electron missions and satellite buses', published_at: '2026-12-10T11:30:00Z', url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001819994&type=8-K' },
        { source: 'YAHOO_RSS', sec_items: [], title: 'Rocket Lab completes 58th successful Electron launch ahead of Neutron milestone', published_at: '2026-12-08T15:40:00Z', url: 'https://finance.yahoo.com/quote/RKLB/news' }
      ],
      smart_money: {
        form4_buys: [{ insider: 'Director J. Merline', code: 'P', shares: 12000, usd: 92000, date: '2026-11-21' }],
        form4_sells: [],
        institutional_13f_note: '2 aerospace/growth funds added shares as of 2026-09-30 (filed 2026-11-14, 45d lag).',
        congress_ptr_hits: [{ member: 'Rep. Josh Gottheimer', owner: 'Self', action: 'Purchase', range: '$15,001 - $50,000', trade_date: '2026-11-12', filed_date: '2026-12-01', delay_days: 19 }]
      },
      reverse_split_180d: false, earnings_in_3d: false
    },
    {
      ticker: 'NU', cik: '0001691493', company_name: 'Nu Holdings Ltd.',
      exchange: 'NYSE', sector: 'Financial Services', market_cap: 44100000000, float_shares: 3500000000,
      bars: buildCandles(dates, nuClose, nuVol, 303, 'bull_engulf'),
      fundamentals: {
        latest_period_end: '2026-09-30', latest_filing_date: '2026-11-13',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001691493&type=6-K',
        xbrl_lag_warning: false, q4_derived: false,
        revenue_ttm: 11850000000, revenue_growth_yoy: 34.6, gross_margin_pct: null,
        operating_margin_pct: 28.1, net_margin_pct: 19.4, eps_diluted_ttm: 0.47,
        cash_and_equivalents: 9400000000, total_debt: 3100000000, current_ratio: 2.15,
        operating_cash_flow_ttm: 2640000000, share_dilution_yoy_pct: 1.2, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: '6-K', date: '2026-12-08', items: ['2.02'], title: 'Form 6-K — Q3 Customer Growth Crosses 115M Across Brazil, Mexico & Colombia' }
      ],
      news: [
        { source: 'SEC_8K', sec_items: ['2.02'], title: 'Nu Holdings earnings beat as Mexico deposit base doubles YoY with record ROE', published_at: '2026-12-08T21:05:00Z', url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001691493&type=6-K' },
        { source: 'YAHOO_RSS', sec_items: [], title: 'Nu Holdings price target raised to $12 on accelerating LatAm credit expansion', published_at: '2026-12-10T12:00:00Z', url: 'https://finance.yahoo.com/quote/NU/news' }
      ],
      smart_money: {
        form4_buys: [],
        form4_sells: [],
        institutional_13f_note: 'Held by Berkshire & Baillie Gifford as of 2026-09-30 (filed 2026-11-14, 45d lag).',
        congress_ptr_hits: []
      },
      reverse_split_180d: false, earnings_in_3d: false
    },
    {
      ticker: 'GRAB', cik: '0001855612', company_name: 'Grab Holdings Limited',
      exchange: 'NASDAQ', sector: 'Technology', market_cap: 19200000000, float_shares: 3400000000,
      bars: buildCandles(dates, grabClose, grabVol, 403, 'bull_engulf'),
      fundamentals: {
        latest_period_end: '2026-09-30', latest_filing_date: '2026-11-11',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001855612&type=6-K',
        xbrl_lag_warning: false, q4_derived: false,
        revenue_ttm: 2980000000, revenue_growth_yoy: 18.9, gross_margin_pct: 41.2,
        operating_margin_pct: 5.4, net_margin_pct: 4.1, eps_diluted_ttm: 0.03,
        cash_and_equivalents: 5850000000, total_debt: 780000000, current_ratio: 3.12,
        operating_cash_flow_ttm: 410000000, share_dilution_yoy_pct: -1.4, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: '6-K', date: '2026-12-07', items: ['8.01'], title: 'Form 6-K — $500M Share Buyback Program Execution Update' }
      ],
      news: [
        { source: 'SEC_8K', sec_items: ['8.01'], title: 'Grab announces accelerated share buyback and raised FY adjusted EBITDA guidance', published_at: '2026-12-07T12:30:00Z', url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001855612&type=6-K' },
        { source: 'YAHOO_RSS', sec_items: [], title: 'Grab mobility and delivery GMV beats consensus in Southeast Asia', published_at: '2026-12-10T09:15:00Z', url: 'https://finance.yahoo.com/quote/GRAB/news' }
      ],
      smart_money: {
        form4_buys: [],
        form4_sells: [],
        institutional_13f_note: '2 institutional funds added positions as of 2026-09-30 (filed 2026-11-14, 45d lag).',
        congress_ptr_hits: []
      },
      reverse_split_180d: false, earnings_in_3d: false
    },
    {
      ticker: 'BTG', cik: '0001429937', company_name: 'B2Gold Corp.',
      exchange: 'AMEX', sector: 'Basic Materials', market_cap: 4780000000, float_shares: 1290000000,
      bars: buildCandles(dates, btgClose, btgVol, 503, 'bull_engulf'),
      fundamentals: {
        latest_period_end: '2026-09-30', latest_filing_date: '2026-11-06',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001429937&type=6-K',
        xbrl_lag_warning: false, q4_derived: false,
        revenue_ttm: 2140000000, revenue_growth_yoy: 21.5, gross_margin_pct: 46.8,
        operating_margin_pct: 31.2, net_margin_pct: 18.7, eps_diluted_ttm: 0.31,
        cash_and_equivalents: 640000000, total_debt: 290000000, current_ratio: 2.35,
        operating_cash_flow_ttm: 780000000, share_dilution_yoy_pct: 0.8, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: '6-K', date: '2026-12-05', items: ['8.01'], title: 'Form 6-K — Goose Project Commercial Production Ahead of Schedule' }
      ],
      news: [
        { source: 'YAHOO_RSS', sec_items: [], title: 'B2Gold Goose mine hits full ramp rate with debt reduction ahead of forecast', published_at: '2026-12-09T11:00:00Z', url: 'https://finance.yahoo.com/quote/BTG/news' }
      ],
      smart_money: {
        form4_buys: [{ insider: 'Clive Johnson (CEO)', code: 'P', shares: 35000, usd: 124000, date: '2026-11-19' }],
        form4_sells: [],
        institutional_13f_note: 'Stable institutional ownership as of 2026-09-30 (filed 2026-11-14, 45d lag).',
        congress_ptr_hits: []
      },
      reverse_split_180d: false, earnings_in_3d: false
    },
    {
      ticker: 'ACHR', cik: '0001824502', company_name: 'Archer Aviation Inc.',
      exchange: 'NYSE', sector: 'Industrials', market_cap: 2350000000, float_shares: 310000000,
      bars: buildCandles(dates, achrClose, achrVol, 603, 'hammer'),
      fundamentals: {
        latest_period_end: '2026-09-30', latest_filing_date: '2026-11-08',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001824502&type=10-Q',
        xbrl_lag_warning: false, q4_derived: false,
        revenue_ttm: 12000000, revenue_growth_yoy: 45.0, gross_margin_pct: 12.0,
        operating_margin_pct: -240.0, net_margin_pct: -250.0, eps_diluted_ttm: -1.15,
        cash_and_equivalents: 685000000, total_debt: 72000000, current_ratio: 4.9,
        operating_cash_flow_ttm: -360000000, share_dilution_yoy_pct: 13.5, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: '8-K', date: '2026-12-06', items: ['8.01'], title: 'Form 8-K — FAA Phase 4 Flight Test Milestone Completed' },
        { form: 'S-3', date: '2026-06-14', items: [], title: 'Form S-3 — Universal Shelf Registration Statement' }
      ],
      news: [
        { source: 'SEC_8K', sec_items: ['8.01'], title: 'Archer Aviation completes FAA Phase 4 test milestone and expands UAE partnership', published_at: '2026-12-06T14:00:00Z', url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001824502&type=8-K' }
      ],
      smart_money: {
        form4_buys: [],
        form4_sells: [],
        institutional_13f_note: 'Stellantis & ARK increased stakes as of 2026-09-30 (filed 2026-11-14, 45d lag).',
        congress_ptr_hits: []
      },
      reverse_split_180d: false, earnings_in_3d: false
    },
    {
      ticker: 'NOK', cik: '0000924613', company_name: 'Nokia Oyj',
      exchange: 'NYSE', sector: 'Technology', market_cap: 27400000000, float_shares: 5400000000,
      bars: buildCandles(dates, nokClose, nokVol, 703, 'bull_engulf'),
      fundamentals: {
        latest_period_end: '2026-09-30', latest_filing_date: '2026-10-29',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0000924613&type=6-K',
        xbrl_lag_warning: false, q4_derived: false,
        revenue_ttm: 21800000000, revenue_growth_yoy: 6.8, gross_margin_pct: 44.1,
        operating_margin_pct: 10.6, net_margin_pct: 7.4, eps_diluted_ttm: 0.29,
        cash_and_equivalents: 8900000000, total_debt: 4200000000, current_ratio: 1.72,
        operating_cash_flow_ttm: 1950000000, share_dilution_yoy_pct: -2.1, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: '6-K', date: '2026-12-03', items: ['8.01'], title: 'Form 6-K — Optical AI Data Center Interconnect Partnership' }
      ],
      news: [
        { source: 'YAHOO_RSS', sec_items: [], title: 'Nokia wins AI hyperscaler optical networking partnership contract', published_at: '2026-12-08T10:25:00Z', url: 'https://finance.yahoo.com/quote/NOK/news' }
      ],
      smart_money: { form4_buys: [], form4_sells: [], institutional_13f_note: 'No notable 13F change as of 2026-09-30.', congress_ptr_hits: [] },
      reverse_split_180d: false, earnings_in_3d: false
    },
    {
      ticker: 'UEC', cik: '0001334933', company_name: 'Uranium Energy Corp.',
      exchange: 'AMEX', sector: 'Energy', market_cap: 2840000000, float_shares: 398000000,
      bars: buildCandles(dates, uecClose, uecVol, 803, 'bull_engulf'),
      fundamentals: {
        latest_period_end: '2026-07-31', latest_filing_date: '2026-09-25',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001334933&type=10-K',
        xbrl_lag_warning: true, q4_derived: true,
        revenue_ttm: 78000000, revenue_growth_yoy: 15.2, gross_margin_pct: 36.0,
        operating_margin_pct: -12.4, net_margin_pct: -10.8, eps_diluted_ttm: -0.04,
        cash_and_equivalents: 185000000, total_debt: 0, current_ratio: 6.2,
        operating_cash_flow_ttm: -48000000, share_dilution_yoy_pct: 17.5, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: 'S-3ASR', date: '2026-08-19', items: [], title: 'Form S-3ASR — Automatic Shelf Registration Statement' }
      ],
      news: [
        { source: 'YAHOO_RSS', sec_items: [], title: 'Uranium spot prices steady as utilities review 2027 fuel supply agreements', published_at: '2026-12-09T16:10:00Z', url: 'https://finance.yahoo.com/quote/UEC/news' }
      ],
      smart_money: { form4_buys: [], form4_sells: [], institutional_13f_note: 'No notable 13F change as of 2026-09-30.', congress_ptr_hits: [] },
      reverse_split_180d: false, earnings_in_3d: true
    },
    {
      ticker: 'SNAP', cik: '0001564408', company_name: 'Snap Inc.',
      exchange: 'NYSE', sector: 'Technology', market_cap: 14900000000, float_shares: 1350000000,
      bars: buildCandles(dates, snapClose, snapVol, 1303, 'shooting_star'),
      fundamentals: {
        latest_period_end: '2026-09-30', latest_filing_date: '2026-10-31',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001564408&type=10-Q',
        xbrl_lag_warning: false, q4_derived: false,
        revenue_ttm: 5210000000, revenue_growth_yoy: 11.4, gross_margin_pct: 53.2,
        operating_margin_pct: -9.8, net_margin_pct: -11.2, eps_diluted_ttm: -0.35,
        cash_and_equivalents: 3150000000, total_debt: 3720000000, current_ratio: 3.4,
        operating_cash_flow_ttm: 310000000, share_dilution_yoy_pct: 3.4, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: '10-Q', date: '2026-10-31', items: [], title: 'Quarterly Report for period ended 2026-09-30' }
      ],
      news: [
        { source: 'YAHOO_RSS', sec_items: [], title: 'Snap faces analyst downgrade citing ad pricing pressure and slowing North America growth', published_at: '2026-12-10T14:05:00Z', url: 'https://finance.yahoo.com/quote/SNAP/news' }
      ],
      smart_money: {
        form4_buys: [],
        form4_sells: [{ insider: 'Executive Officer', code: 'S', shares: 150000, usd: 1420000, date: '2026-12-03', plan_10b5_1: false }],
        institutional_13f_note: 'Mixed institutional flows as of 2026-09-30.',
        congress_ptr_hits: []
      },
      reverse_split_180d: false, earnings_in_3d: false
    },
    // --- 4 REALISTIC SUB-$10 TRAPS (MUST BE HARD-DISQUALIFIED BY SKILL 06) ---
    {
      ticker: 'PLUG', cik: '0001093691', company_name: 'Plug Power Inc.',
      exchange: 'NASDAQ', sector: 'Industrials', market_cap: 1980000000, float_shares: 810000000,
      bars: buildCandles(dates, plugClose, plugVol, 903, 'normal'),
      fundamentals: {
        latest_period_end: '2026-09-30', latest_filing_date: '2026-11-12',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001093691&type=10-Q',
        xbrl_lag_warning: false, q4_derived: false,
        revenue_ttm: 690000000, revenue_growth_yoy: -14.2, gross_margin_pct: -38.5,
        operating_margin_pct: -112.0, net_margin_pct: -128.0, eps_diluted_ttm: -1.32,
        cash_and_equivalents: 210000000, total_debt: 680000000, current_ratio: 1.05,
        operating_cash_flow_ttm: -590000000, share_dilution_yoy_pct: 41.2, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: '424B5', date: '2026-12-02', items: [], title: 'Form 424B5 — $250M At-The-Market (ATM) Equity Offering Prospectus Supplement' },
        { form: '8-K', date: '2026-12-02', items: ['3.02'], title: 'Form 8-K — Unregistered Sales of Equity Securities' }
      ],
      news: [
        { source: 'SEC_8K', sec_items: ['3.02'], title: 'Plug Power files $250M ATM equity offering diluting existing shareholders', published_at: '2026-12-02T20:45:00Z', url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001093691&type=424B5' }
      ],
      smart_money: { form4_buys: [], form4_sells: [], institutional_13f_note: 'Net institutional selling as of 2026-09-30.', congress_ptr_hits: [] },
      reverse_split_180d: false, earnings_in_3d: false
    },
    {
      ticker: 'CHPT', cik: '0001777393', company_name: 'ChargePoint Holdings, Inc.',
      exchange: 'NYSE', sector: 'Industrials', market_cap: 515000000, float_shares: 390000000,
      bars: buildCandles(dates, chptClose, chptVol, 1003, 'normal'),
      fundamentals: {
        latest_period_end: '2026-07-31', latest_filing_date: '2026-09-09',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001777393&type=10-Q',
        xbrl_lag_warning: false, q4_derived: false,
        revenue_ttm: 418000000, revenue_growth_yoy: -18.5, gross_margin_pct: 22.1,
        operating_margin_pct: -64.0, net_margin_pct: -71.0, eps_diluted_ttm: -0.71,
        cash_and_equivalents: 195000000, total_debt: 285000000, current_ratio: 1.4,
        operating_cash_flow_ttm: -245000000, share_dilution_yoy_pct: 16.0, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: '8-K', date: '2026-11-18', items: ['3.01'], title: 'Form 8-K — Notice of Delisting or Failure to Satisfy Continued Listing Rule' }
      ],
      news: [
        { source: 'SEC_8K', sec_items: ['3.01'], title: 'ChargePoint receives NYSE continued listing deficiency notice after trading near $1', published_at: '2026-11-18T21:15:00Z', url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001777393&type=8-K' }
      ],
      smart_money: { form4_buys: [], form4_sells: [], institutional_13f_note: 'Reduced institutional exposure as of 2026-09-30.', congress_ptr_hits: [] },
      reverse_split_180d: false, earnings_in_3d: false
    },
    {
      ticker: 'BBAI', cik: '0001836981', company_name: 'BigBear.ai Holdings, Inc.',
      exchange: 'NYSE', sector: 'Technology', market_cap: 1350000000, float_shares: 195000000,
      bars: buildCandles(dates, bbaiClose, bbaiVol, 1103, 'shooting_star'),
      fundamentals: {
        latest_period_end: '2026-09-30', latest_filing_date: '2026-11-05',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001836981&type=10-Q',
        xbrl_lag_warning: false, q4_derived: false,
        revenue_ttm: 158000000, revenue_growth_yoy: 4.1, gross_margin_pct: 25.0,
        operating_margin_pct: -28.0, net_margin_pct: -34.0, eps_diluted_ttm: -0.27,
        cash_and_equivalents: 88000000, total_debt: 196000000, current_ratio: 1.5,
        operating_cash_flow_ttm: -42000000, share_dilution_yoy_pct: 24.0, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: 'S-3', date: '2026-09-12', items: [], title: 'Form S-3 — Shelf Registration Statement' }
      ],
      news: [
        { source: 'YAHOO_RSS', sec_items: [], title: 'Retail momentum traders pile into AI micro-caps as BBAI surges over 90% in 5 sessions', published_at: '2026-12-10T18:30:00Z', url: 'https://finance.yahoo.com/quote/BBAI/news' }
      ],
      smart_money: { form4_buys: [], form4_sells: [], institutional_13f_note: 'No notable 13F change.', congress_ptr_hits: [] },
      reverse_split_180d: false, earnings_in_3d: false
    },
    {
      ticker: 'LCID', cik: '0001811210', company_name: 'Lucid Group, Inc.',
      exchange: 'NASDAQ', sector: 'Consumer Cyclical', market_cap: 7200000000, float_shares: 950000000,
      bars: buildCandles(dates, lcidClose, lcidVol, 1203, 'normal'),
      fundamentals: {
        latest_period_end: '2026-09-30', latest_filing_date: '2026-11-07',
        filing_url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001811210&type=10-Q',
        xbrl_lag_warning: false, q4_derived: false,
        revenue_ttm: 785000000, revenue_growth_yoy: 22.0, gross_margin_pct: -96.0,
        operating_margin_pct: -310.0, net_margin_pct: -325.0, eps_diluted_ttm: -1.12,
        cash_and_equivalents: 3800000000, total_debt: 2150000000, current_ratio: 3.2,
        operating_cash_flow_ttm: -2400000000, share_dilution_yoy_pct: 38.4, non_operating_gain_flag: false
      },
      recent_filings: [
        { form: '8-K', date: '2026-10-15', items: ['5.03'], title: 'Form 8-K — Reverse Stock Split Ratio Amendment' }
      ],
      news: [
        { source: 'YAHOO_RSS', sec_items: [], title: 'Lucid Group completes equity raise and reverse split adjustment amid heavy EV cash burn', published_at: '2026-12-05T15:00:00Z', url: 'https://finance.yahoo.com/quote/LCID/news' }
      ],
      smart_money: { form4_buys: [], form4_sells: [], institutional_13f_note: 'PIF majority stake unchanged.', congress_ptr_hits: [] },
      reverse_split_180d: true, earnings_in_3d: false
    }
  ];

  return { as_of: '2026-12-11T14:35:00Z', tickers };
}
