// Skill 04: trader-news-catalyst
// Aggregates Yahoo Finance RSS headlines + SEC EDGAR 8-K/6-K filings,
// tags catalysts & critical risk items, deduplicates state, and computes
// recency-weighted sentiment (-100..+100) and normalized news_score (0..100).

import crypto from 'node:crypto';
import path from 'node:path';
import { DATA_DIR, STATE_DIR, readJson, writeJsonAtomic, getSecUserAgent, sleep } from '../lib/io.mjs';
import { getDemoDataset } from '../lib/demo_fixtures.mjs';

const BROWSER_UA = 'Mozilla/5.0 (compatible; gemini-trader-dashboard/1.0)';
const SEVERE_8K_ITEMS = new Set(['1.03', '1.05', '2.04', '2.06', '3.01', '3.02', '4.01', '4.02', '5.02']);
const POSITIVE_8K_ITEMS = new Set(['1.01', '2.01', '2.02', '7.01', '8.01']);

const TAG_RULES = [
  { tag: 'earnings_beat', polarity: 55, re: /\b(earnings beat|beats consensus|record roe|raises.*guidance|raised.*guidance|strong.*growth|profitability guidance)\b/i },
  { tag: 'contract_win', polarity: 60, re: /\b(contract win|awarded|multi-year|partnership|strategic.*agreement|milestone completed)\b/i },
  { tag: 'fda_approval', polarity: 65, re: /\b(fda approv|phase 4|faa.*milestone|clearance)\b/i },
  { tag: 'analyst_upgrade', polarity: 45, re: /\b(upgraded|outperform|price target raised|initiates.*buy)\b/i },
  { tag: 'buyback', polarity: 45, re: /\b(buyback|share repurchase|debt reduction)\b/i },
  { tag: 'offering_dilution', polarity: -80, re: /\b(atm equity offering|equity offering|public offering|dilut|unregistered sales|424b5|direct offering|equity raise)\b/i },
  { tag: 'delisting_risk', polarity: -90, re: /\b(delist|deficiency notice|continued listing|minimum bid)\b/i },
  { tag: 'restatement', polarity: -90, re: /\b(restatement|non-reliance|auditor resign)\b/i },
  { tag: 'bankruptcy_risk', polarity: -95, re: /\b(bankruptcy|chapter 11|insolvency|default)\b/i },
  { tag: 'lawsuit_sec_probe', polarity: -60, re: /\b(sec probe|sec charges|investigation|class action|lawsuit|sued)\b/i },
  { tag: 'analyst_downgrade', polarity: -50, re: /\b(downgrade|underperform|pricing pressure|slowing.*growth|cuts.*target)\b/i },
  { tag: 'exec_departure', polarity: -45, re: /\b(ceo resign|cfo resign|steps down|terminated)\b/i },
  { tag: 'retail_spike_caution', polarity: -25, re: /\b(surges over \d+%|meme|retail momentum traders pile)\b/i }
];

const RED_FLAG_TAGS = new Set(['offering_dilution', 'delisting_risk', 'restatement', 'bankruptcy_risk', 'lawsuit_sec_probe']);

function parseXmlTags(xml, blockTag) {
  const blocks = [];
  const re = new RegExp(`<${blockTag}[^>]*>([\\s\\S]*?)<\\/${blockTag}>`, 'gi');
  let m;
  while ((m = re.exec(xml)) !== null) blocks.push(m[1]);
  return blocks;
}

function getTagText(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  if (!m) return '';
  return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim();
}

function getLinkHref(block) {
  const atomLink = block.match(/<link[^>]+href=["']([^"']+)["']/i);
  if (atomLink) return atomLink[1];
  return getTagText(block, 'link');
}

function recencyWeight(publishedIso, refDateMs) {
  const ts = Date.parse(publishedIso);
  if (Number.isNaN(ts)) return 0.5;
  const ageDays = Math.max(0, (refDateMs - ts) / 86_400_000);
  if (ageDays <= 1) return 1.0;
  if (ageDays <= 3) return 0.75;
  if (ageDays <= 7) return 0.45;
  if (ageDays <= 14) return 0.25;
  return 0.1;
}

export function scoreNewsItems(rawItems, refIso) {
  const refMs = Date.parse(refIso) || Date.now();
  const seenPath = path.join(STATE_DIR, 'news_seen.json');
  const seenState = readJson(seenPath, { ids: {} });
  const enriched = [];
  let weightedSum = 0;
  let weightTotal = 0;
  let redFlag = false;
  let positiveSources = new Set();

  for (const raw of rawItems) {
    const title = raw.title || '';
    const secItems = raw.sec_items || [];
    const tags = [];
    let polSum = 0;
    let polCount = 0;

    for (const rule of TAG_RULES) {
      if (rule.re.test(title)) {
        tags.push(rule.tag);
        polSum += rule.polarity;
        polCount++;
      }
    }

    let critical = false;
    for (const itemCode of secItems) {
      if (SEVERE_8K_ITEMS.has(itemCode)) {
        critical = true;
        redFlag = true;
        polSum -= 80;
        polCount++;
        if (itemCode === '3.01' && !tags.includes('delisting_risk')) tags.push('delisting_risk');
        if (itemCode === '3.02' && !tags.includes('offering_dilution')) tags.push('offering_dilution');
        if (itemCode === '4.02' && !tags.includes('restatement')) tags.push('restatement');
        if (itemCode === '1.03' && !tags.includes('bankruptcy_risk')) tags.push('bankruptcy_risk');
      } else if (POSITIVE_8K_ITEMS.has(itemCode)) {
        critical = true;
        if (polCount === 0) { polSum += 30; polCount++; }
      }
    }

    if (tags.length === 0) tags.push('general_press');
    if (tags.some((t) => RED_FLAG_TAGS.has(t))) redFlag = true;

    const polarity = polCount > 0 ? Math.max(-100, Math.min(100, Math.round(polSum / polCount))) : 5;
    // SEC filings carry 1.5x authority over headlines
    const sourceMult = raw.source === 'SEC_8K' ? 1.5 : 1.0;
    const w = recencyWeight(raw.published_at, refMs) * sourceMult;
    weightedSum += polarity * w;
    weightTotal += w;
    if (polarity >= 35) positiveSources.add(raw.source);

    const id = crypto.createHash('sha256').update(`${raw.source}|${title}|${raw.published_at}`).digest('hex').slice(0, 16);
    const isNew = !seenState.ids[id];
    seenState.ids[id] = refIso;

    enriched.push({
      id,
      source: raw.source,
      sec_items: secItems,
      critical,
      title,
      published_at: raw.published_at,
      url: raw.url || '',
      tags,
      polarity,
      is_new: isNew
    });
  }

  writeJsonAtomic(seenPath, seenState);

  const sentimentRaw = weightTotal > 0 ? Math.round(weightedSum / weightTotal) : 0;
  let newsScore = Math.round(50 + sentimentRaw * 0.45);
  if (positiveSources.size >= 2 && !redFlag) newsScore += 8;
  if (redFlag) newsScore = Math.min(newsScore, 22);
  newsScore = Math.max(0, Math.min(100, newsScore));

  const sentimentLabel = redFlag || sentimentRaw <= -25 ? 'BEARISH'
    : sentimentRaw >= 25 ? 'BULLISH' : 'NEUTRAL';

  const topItem = enriched[0];
  const summary = enriched.length === 0
    ? 'No recent headlines or 8-K filings in the 14-day window.'
    : `${enriched.length} item(s) analyzed. Latest: ${topItem.title}`;

  return {
    news_score: newsScore,
    sentiment_raw: sentimentRaw,
    sentiment_label: sentimentLabel,
    news_red_flag: redFlag,
    catalyst_summary: summary,
    items: enriched.sort((a, b) => Date.parse(b.published_at || 0) - Date.parse(a.published_at || 0))
  };
}

async function fetchLiveNewsForTicker(ticker, cik, secUa) {
  const items = [];
  // 1. Yahoo Finance RSS
  try {
    const res = await fetch(`https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(ticker)}&region=US&lang=en-US`, {
      headers: { 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(7000)
    });
    if (res.ok) {
      const xml = await res.text();
      for (const block of parseXmlTags(xml, 'item').slice(0, 8)) {
        const title = getTagText(block, 'title');
        const link = getLinkHref(block);
        const pub = getTagText(block, 'pubDate');
        const iso = pub ? new Date(pub).toISOString() : new Date().toISOString();
        if (title) items.push({ source: 'YAHOO_RSS', sec_items: [], title, published_at: iso, url: link });
      }
    }
  } catch { /* ignore individual feed error */ }

  // 2. SEC EDGAR 8-K Atom feed (if CIK + SEC_USER_AGENT present)
  if (cik && secUa) {
    try {
      const res = await fetch(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=8-K&count=6&output=atom`, {
        headers: { 'User-Agent': secUa },
        signal: AbortSignal.timeout(8000)
      });
      if (res.ok) {
        const xml = await res.text();
        for (const entry of parseXmlTags(xml, 'entry').slice(0, 5)) {
          const title = getTagText(entry, 'title');
          const summary = getTagText(entry, 'summary');
          const updated = getTagText(entry, 'updated') || new Date().toISOString();
          const link = getLinkHref(entry);
          const itemMatches = [...(`${title} ${summary}`.matchAll(/\b([1-9]\.\d{2})\b/g))].map((m) => m[1]);
          items.push({
            source: 'SEC_8K',
            sec_items: [...new Set(itemMatches)],
            title: `${title}${summary ? ' — ' + summary.slice(0, 120) : ''}`,
            published_at: updated,
            url: link
          });
        }
      }
    } catch { /* ignore SEC timeout */ }
    await sleep(160);
  }
  return items;
}

export async function runNewsCatalyst({ mode = 'demo', universe = null } = {}) {
  const uni = universe || readJson(path.join(DATA_DIR, 'universe.json'), { candidates: [] });
  const secUa = getSecUserAgent();
  const tickers = {};
  const asOf = uni.as_of || new Date().toISOString();

  if (mode === 'demo') {
    const demoMap = new Map(getDemoDataset().tickers.map((t) => [t.ticker, t]));
    for (const cand of uni.candidates || []) {
      const fixture = demoMap.get(cand.ticker);
      tickers[cand.ticker] = scoreNewsItems(fixture?.news || [], asOf);
    }
  } else {
    const cands = uni.candidates || [];
    let idx = 0;
    const workers = Array.from({ length: Math.min(5, Math.max(1, cands.length)) }, async () => {
      while (idx < cands.length) {
        const cand = cands[idx++];
        const liveItems = await fetchLiveNewsForTicker(cand.ticker, cand.cik, secUa);
        tickers[cand.ticker] = scoreNewsItems(liveItems, asOf);
        await sleep(90);
      }
    });
    await Promise.all(workers);
  }

  const out = {
    as_of: asOf,
    lookback_days: 14,
    sec_edgar_enabled: mode === 'demo' || Boolean(secUa),
    tickers
  };
  writeJsonAtomic(path.join(DATA_DIR, 'news.json'), out);
  return out;
}
